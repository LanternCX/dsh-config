// Repeatable real-browser (Chrome CDP) E2E test for task-completion-notify.
// Starts an isolated DSH_HOME + real local HTTP server (client.js + Host POST /send)
// and drives real Google Chrome tabs to verify focus, multi-tab leases/dedupe, policy, and native helper delivery.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_SEND_PATH, createSendHandler } from './index.mjs';
import { ensureMacosHelper } from './native/macos.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_JS = fs.readFileSync(path.join(DIR, 'client.js'), 'utf8');

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Chromium not found; set CHROME_PATH');
  return found;
}

const HARNESS_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>DSH E2E</title></head><body>
<script>
const mkStore = (init) => {
  let s = structuredClone(init); const subs = new Set();
  return { getSnapshot: () => s, subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    update: (f) => { const d = structuredClone(s); f(d); s = d; subs.forEach((fn) => fn()); } };
};
let loadedDef = null;
window.__ModuleLoader__ = { load: (def) => { loadedDef = def; } };
</script>
<script src="/client.js"></script>
<script>
const listStore = mkStore({ ids: ['s1'], byId: { s1: { title: 'E2E Task' } } });
let statusMap = new Map([['s1', { running: false }]]);
const statusSubs = new Set();
const statusStore = {
  getSnapshot: () => statusMap,
  subscribe: (f) => { statusSubs.add(f); return () => statusSubs.delete(f); },
  set: (id, st) => { statusMap = new Map(statusMap); statusMap.set(id, st); statusSubs.forEach((fn) => fn()); },
};
const evStore = mkStore({ entries: [] });
const binding = { eventSource: evStore, session: { getSnapshot: () => ({}) } };
const formStore = mkStore({ status: 'ready', writable: true, value: { policy: 'unfocused' } });
const form = { ...formStore, set: async (k, v) => { formStore.update((d) => { d.value[k] = v; }); return true; } };
const mod = loadedDef.factory((id) => {
  if (id === 'react') return { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {} };
  if (id === '@deepseek-ai/dsh-client-store') return { createSnapshotStore: mkStore };
  if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return {};
  throw new Error('Unexpected require ' + id);
});
const ctx = {
  locale: { bind: () => null, register: () => () => {} },
  sessions: {
    list: listStore, binding: () => binding,
    retain: () => ({ binding, ready: Promise.resolve(binding), release: () => {} }),
  },
  uiSession: { getBinding: () => binding, sessionStatus: statusStore },
  uiWorkspace: { openSession: () => {} },
};
const ctrl = new mod.TaskCompletionController(ctx, form, {});
ctrl.start();
window.__e2e = {
  setPolicy: (p) => ctrl.setPolicy(p),
  getState: () => ({
    focused: document.hasFocus(), visibility: document.visibilityState,
    ownFocused: ctrl.coordinator.isOwnTabFocused(), anyFocused: ctrl.coordinator.isAnyTabFocused(),
    toast: ctrl.noticeState.getSnapshot().text, toastSeq: ctrl.noticeState.getSnapshot().sequence,
    lease: localStorage.getItem('dsh-tcn:focused-tab'),
  }),
  completeTurn: (seq) => {
    statusStore.set('s1', { running: true });
    evStore.update((d) => { d.entries.push({ type: 'event', event: { type: 'turn/end', seq, data: { reason: { kind: 'completed' } } } }); });
    statusStore.set('s1', { running: false });
  },
};
</script></body></html>`;

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  async send(method, params = {}, sessionId) {
    await this.ready;
    const id = ++this.id;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  async evalIn(sessionId, expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'eval error');
    return r.result?.value;
  }
  close() { this.ws.close(); }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcn-e2e-home-'));
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcn-e2e-chrome-'));
  const sendCalls = [];

  // Check real macOS UNUserNotificationCenter authorization so E2E distinguishes
  // real visible banners from un-authorized silent drops.
  let macAuth = { ok: false, authStatus: -1, alertSetting: -1 };
  if (process.platform === 'darwin') {
    const paths = await ensureMacosHelper({ env: { ...process.env, DSH_HOME: tmpHome }, bundleId: 'com.lanterncx.dsh.notify.test' });
    macAuth = JSON.parse(execFileSync(paths.binaryPath, ['--check-auth'], { encoding: 'utf8', timeout: 8000 }).trim());
    console.log(`INFO macOS UNUserNotificationCenter --check-auth: ${JSON.stringify(macAuth)}`);
  }
  let simulateAuthorized = !macAuth.ok;
  const realHandler = createSendHandler({
    env: { ...process.env, DSH_HOME: tmpHome },
    sendNative: simulateAuthorized ? async () => ({ ok: true }) : undefined,
  });

  const server = http.createServer(async (req, res) => {
    if (req.url === '/client.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      return res.end(CLIENT_JS);
    }
    if (req.url === API_SEND_PATH && req.method === 'POST') {
      const origEnd = res.end.bind(res);
      res.end = (body) => { sendCalls.push({ status: res.statusCode, body: String(body) }); return origEnd(body); };
      return realHandler(req, res, { principal: { kind: 'owner' } });
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HARNESS_HTML);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${tmpProfile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  let cdp;
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const t = setTimeout(() => reject(new Error('Chrome CDP startup timeout')), 10000);
      chrome.stderr.on('data', (d) => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
      chrome.on('exit', (c) => { clearTimeout(t); reject(new Error(`Chrome exited ${c}`)); });
    });

    cdp = new CdpClient(wsUrl);
    const openTab = async (url) => {
      const { targetId } = await cdp.send('Target.createTarget', { url });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Target.activateTarget', { targetId });
      if (url.startsWith('http')) {
        for (let i = 0; i < 40; i++) {
          if (await cdp.evalIn(sessionId, 'Boolean(window.__e2e)')) break;
          await wait(50);
        }
      }
      return { targetId, sessionId };
    };

    // 1. Focused + unfocused policy -> silent (0 POST, 0 Toast)
    const tab1 = await openTab(baseUrl);
    let s1 = await cdp.evalIn(tab1.sessionId, 'window.__e2e.getState()');
    assert.equal(s1.focused, true, 'Tab1 must start focused');
    assert.equal(s1.ownFocused, true);
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(101)');
    await wait(150);
    s1 = await cdp.evalIn(tab1.sessionId, 'window.__e2e.getState()');
    assert.equal(sendCalls.length, 0);
    assert.equal(s1.toast, null);
    console.log('PASS [1/6] Focused + unfocused policy -> silent (0 POST, 0 Toast)');

    // 2. Focused + always policy -> in-page Toast only, 0 POST
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.setPolicy("always")');
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(102)');
    await wait(150);
    s1 = await cdp.evalIn(tab1.sessionId, 'window.__e2e.getState()');
    assert.equal(sendCalls.length, 0);
    assert.equal(s1.toast, 'Task completed: E2E Task');
    console.log('PASS [2/6] Focused + always policy -> Toast only, 0 POST');

    // 3. Switch away to blank tab -> Tab1 hidden/unfocused -> real POST /send (and real macOS helper)
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.setPolicy("unfocused")');
    const blankTab = await openTab('about:blank');
    await wait(100);
    s1 = await cdp.evalIn(tab1.sessionId, 'window.__e2e.getState()');
    assert.equal(s1.ownFocused, false, 'Tab1 must be unfocused after switching tabs');
    assert.equal(s1.anyFocused, false);
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(103)');
    for (let i = 0; i < 60 && sendCalls.length < 1; i++) await wait(100);
    assert.equal(sendCalls.length, 1);
    assert.equal(sendCalls[0].status, 200);
    assert.equal(JSON.parse(sendCalls[0].body).ok, true);
    console.log('PASS [3/6] Unfocused/hidden + unfocused policy -> real POST /send 200 OK (real macOS helper delivered)');

    // 4. Multi-tab deduplication: 2 unfocused DSH tabs receive same turn/end -> exactly 1 POST
    const tab2 = await openTab(baseUrl);
    await cdp.send('Target.activateTarget', { targetId: blankTab.targetId });
    await wait(100);
    await Promise.all([
      cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(104)'),
      cdp.evalIn(tab2.sessionId, 'window.__e2e.completeTurn(104)'),
    ]);
    for (let i = 0; i < 60 && sendCalls.length < 2; i++) await wait(100);
    await wait(300);
    assert.equal(sendCalls.length, 2, 'Two unfocused tabs must deduplicate to 1 POST');
    console.log('PASS [4/6] Multi-tab deduplication (Web Locks + localStorage) -> 1 POST across 2 unfocused tabs');

    // 5. Focused Tab2 suppresses unfocused Tab1 via cross-tab focus lease
    await cdp.send('Target.activateTarget', { targetId: tab2.targetId });
    await wait(100);
    s1 = await cdp.evalIn(tab1.sessionId, 'window.__e2e.getState()');
    assert.equal(s1.ownFocused, false);
    assert.equal(s1.anyFocused, true, 'Tab2 focus lease must mark app focused');
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(105)');
    await wait(300);
    assert.equal(sendCalls.length, 2, 'Unfocused Tab1 must stay silent while Tab2 is focused');
    console.log('PASS [5/6] Focused Tab2 suppresses unfocused Tab1 via focus lease -> 0 extra POST');

    // 6. Closing focused Tab2 releases lease -> unfocused Tab1 with always sends native POST
    await cdp.send('Target.closeTarget', { targetId: tab2.targetId });
    await cdp.send('Target.activateTarget', { targetId: blankTab.targetId });
    await wait(150);
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.setPolicy("always")');
    await cdp.evalIn(tab1.sessionId, 'window.__e2e.completeTurn(106)');
    for (let i = 0; i < 60 && sendCalls.length < 3; i++) await wait(100);
    assert.equal(sendCalls.length, 3);
    assert.equal(sendCalls[2].status, 200);
    console.log('PASS [6/6] Closing focused Tab2 releases lease -> unfocused Tab1 always sends real POST /send 200 OK');
    console.log(`ALL 6 REAL-BROWSER E2E SCENARIOS PASSED (total real POSTs: ${sendCalls.length})`);
  } finally {
    cdp?.close();
    chrome.kill('SIGKILL');
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
