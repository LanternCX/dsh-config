import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import {
  name, Config, apply, API_SEND_PATH, DEFAULT_POLICY,
  createConfigSchema, createSendHandler, isLoopbackRequest, isRemoteHostEnv, sendNativeNotification,
} from './index.mjs';
import { ensureMacosHelper, sendMacosNotification } from './native/macos.mjs';
import { sendWindowsNotification, resetWindowsRegistrationCache, WINDOWS_AUMID } from './native/windows.mjs';

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_SRC = fs.readFileSync(path.join(PLUGIN_DIR, 'client.js'), 'utf8');

function createSnapshotStore(initial) {
  let state = structuredClone(initial);
  const subs = new Set();
  return {
    getSnapshot: () => state,
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    update: (fn) => {
      const draft = structuredClone(state);
      fn(draft);
      state = draft;
      for (const s of subs) s();
    },
  };
}

function loadClient(env = {}) {
  const listeners = { win: new Map(), doc: new Map() };
  const add = (map, ev, fn) => { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); };
  const rem = (map, ev, fn) => map.get(ev)?.delete(fn);
  const emit = (map, ev) => { for (const fn of [...(map.get(ev) || [])]) fn(); };

  let focused = env.focused ?? true;
  let visibilityState = env.visibilityState ?? (focused ? 'visible' : 'hidden');
  const win = {
    focus: () => { env.onWindowFocus?.(); },
    addEventListener: (ev, fn) => add(listeners.win, ev, fn),
    removeEventListener: (ev, fn) => rem(listeners.win, ev, fn),
    __ModuleLoader__: { load: (def) => { loaded = def; } },
    ...(env.window || {}),
  };
  const doc = {
    get visibilityState() { return visibilityState; },
    hasFocus: () => focused,
    baseURI: env.href || 'http://127.0.0.1:4173/sessions/s1',
    querySelector: (sel) => (sel.includes('apple-touch-icon') && env.iconHref ? { href: env.iconHref } : null),
    addEventListener: (ev, fn) => add(listeners.doc, ev, fn),
    removeEventListener: (ev, fn) => rem(listeners.doc, ev, fn),
    documentElement: { hasAttribute: (a) => Boolean(env.docAttrs?.[a]) },
  };
  const storageMap = env.storageMap || new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  let loaded = null;
  const hooks = [];
  let hookIdx = 0;
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (init) => {
      const i = hookIdx++;
      if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init;
      return [hooks[i], (v) => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }];
    },
    useEffect: (fn) => { fn(); },
  };
  const Primitives = {
    Button: 'Button', Menu: 'Menu', Toast: 'Toast', FishLogo: function FishLogo() {},
    IconChevronDownOutlineRegular: 'Chevron', IconWarningOutlineRegular: 'Warn',
  };
  const sandbox = {
    URL, Map, Set, Date, JSON, Math, Object, Array, String, Number, Boolean, Promise, Error,
    setTimeout, clearTimeout, setInterval, clearInterval,
    window: win, document: doc, localStorage,
    location: new URL(env.href || 'http://127.0.0.1:4173/sessions/s1'),
    navigator: { platform: env.platform ?? 'MacIntel', userAgent: env.userAgent ?? 'Chrome/120', locks: env.locks },
    Notification: env.Notification,
    fetch: env.fetch,
    __ModuleLoader__: { load: (def) => { loaded = def; } },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(CLIENT_SRC, sandbox, { filename: 'client.js' });
  const mod = loaded.factory((id) => {
    if (id === 'react') return React;
    if (id === '@deepseek-ai/dsh-client-store') return { createSnapshotStore };
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return Primitives;
    throw new Error(`Unexpected require: ${id}`);
  });
  return {
    mod, sandbox, storageMap,
    resetHooks: () => { hookIdx = 0; },
    setFocus: (f, vis) => { focused = f; visibilityState = vis ?? (f ? 'visible' : 'hidden'); },
    emitWin: (ev) => emit(listeners.win, ev),
    emitDoc: (ev) => emit(listeners.doc, ev),
  };
}

function createHarness(opts = {}) {
  const listStore = createSnapshotStore(opts.list || { ids: ['s1'], byId: { s1: { title: 'Refactor API' } } });
  let statusMap = new Map(Object.entries(opts.status || { s1: { running: false } }));
  const statusSubs = new Set();
  const statusStore = {
    getSnapshot: () => statusMap,
    subscribe: (fn) => { statusSubs.add(fn); return () => statusSubs.delete(fn); },
    setStatus: (id, st) => { statusMap = new Map(statusMap); statusMap.set(id, st); for (const s of statusSubs) s(); },
  };
  const bindings = new Map();
  const retained = new Map();
  const opened = [];
  const formState = createSnapshotStore({ status: 'ready', writable: true, value: { policy: opts.policy ?? 'unfocused' } });
  const form = {
    ...formState,
    set: async (k, v) => {
      if (opts.failSet) return false;
      formState.update((d) => { d.value[k] = v; });
      return true;
    },
  };
  const makeBinding = (id, entries = [], extra = {}) => {
    const evStore = createSnapshotStore({ entries });
    const b = { eventSource: evStore, session: { getSnapshot: () => extra.snap || {} } };
    bindings.set(id, b);
    return b;
  };
  for (const [id, entries] of Object.entries(opts.entries || {})) makeBinding(id, entries);

  const ctx = {
    locale: { bind: () => null, register: () => () => {} },
    sessions: {
      list: listStore,
      binding: (id) => bindings.get(id),
      subagentAddress: (id) => opts.subagents?.has(id) ? 'sub' : undefined,
      retain: (id) => {
        const entry = { released: false, ready: Promise.resolve(bindings.get(id)) };
        retained.set(id, entry);
        return { binding: bindings.get(id), ready: entry.ready, release: () => { entry.released = true; } };
      },
    },
    uiSession: { getBinding: (id) => bindings.get(id), sessionStatus: statusStore },
    uiWorkspace: { openSession: (id) => opened.push(id) },
  };
  return { ctx, form, listStore, statusStore, bindings, retained, opened, makeBinding };
}

test('Host exports volatile Config, hides auto settings, and enforces owner+loopback POST /send', async () => {
  assert.equal(name, 'task-completion-notify');
  assert.equal(Config({}).policy, DEFAULT_POLICY);
  assert.equal(Config({ policy: 'invalid' }).policy, DEFAULT_POLICY);
  assert.equal(createConfigSchema(null).dict.policy.meta.volatile, true);

  let configured = null;
  const routes = [];
  apply({
    fiber: { id: 'f1' },
    inject: (deps, fn) => {
      if (deps.includes('settings')) fn({ settings: { configure: (c) => { configured = c; } }, effect: (f) => f() });
      if (deps.includes('webServer')) fn({ webServer: { register: (r) => { routes.push(r); } }, effect: (f) => f() });
    },
  });
  assert.deepEqual(configured, { auto: false });
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, API_SEND_PATH);
  assert.equal(routes[0].auth, 'required');

  // Security checks on POST handler
  const received = [];
  const handler = createSendHandler({ sendNative: async (p) => { received.push(p); return { ok: true }; } });
  const call = async ({ method = 'POST', addr = '127.0.0.1', headers = { 'content-type': 'application/json' }, body = '{"title":"Done"}', peer = { principal: { kind: 'owner' } } } = {}) => {
    const req = Object.assign(new EventEmitter(), { method, headers, socket: { remoteAddress: addr }, [Symbol.asyncIterator]: async function* () { yield Buffer.from(body); } });
    let status = 0, out = '';
    const res = { writeHead: (s) => { status = s; }, end: (d) => { out = d; } };
    await handler(req, res, peer);
    return { status, json: JSON.parse(out) };
  };

  assert.equal((await call({ method: 'GET' })).status, 405);
  assert.equal((await call({ peer: { principal: { kind: 'guest' } } })).status, 403);
  assert.equal((await call({ addr: '10.0.0.5' })).status, 403);
  assert.equal((await call({ headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' } })).status, 403);
  assert.equal((await call({ headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await call({ body: '{bad' })).status, 400);
  assert.equal((await call()).status, 200);
  assert.equal(received[0].title, 'Done');
  assert.equal(isLoopbackRequest({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: {} }), true);
  assert.equal(isRemoteHostEnv({ SSH_CONNECTION: '1 2 3 4' }), true);
  assert.deepEqual(await sendNativeNotification({ title: 'x' }, { env: { DSH_REMOTE_HOST: '1' } }), { ok: false, error: 'remote-host' });
});

test('Policy matrix: always, unfocused, never across focused and unfocused states', async () => {
  const runCase = async (policy, focused) => {
    const notes = [];
    class FakeNote { constructor(t, o) { notes.push({ t, o }); } static permission = 'granted'; }
    const env = loadClient({ focused, platform: 'Linux', Notification: FakeNote });
    const h = createHarness({ policy, entries: { s1: [] } });
    const ctrl = new env.mod.TaskCompletionController(h.ctx, h.form, {}, { coordinatorOptions: { claimSettleMs: 0 } });
    const stop = ctrl.start();
    h.statusStore.setStatus('s1', { running: true });
    h.bindings.get('s1').eventSource.update((d) => { d.entries.push({ type: 'event', event: { type: 'turn/end', seq: 10, data: { reason: { kind: 'completed' } } } }); });
    h.statusStore.setStatus('s1', { running: false });
    await new Promise((r) => setTimeout(r, 15));
    stop();
    return { toast: ctrl.noticeState.getSnapshot().text, notes: notes.length };
  };

  assert.deepEqual(await runCase('unfocused', true), { toast: null, notes: 0 });
  assert.deepEqual(await runCase('unfocused', false), { toast: null, notes: 1 });
  assert.deepEqual(await runCase('always', true), { toast: 'Task completed: Refactor API', notes: 0 });
  assert.deepEqual(await runCase('always', false), { toast: null, notes: 1 });
  assert.deepEqual(await runCase('never', true), { toast: null, notes: 0 });
  assert.deepEqual(await runCase('never', false), { toast: null, notes: 0 });
});

test('Focus tracking and multi-tab deduplication (Web Locks + fallback + focused-tab suppression)', async () => {
  const storageMap = new Map();
  const held = new Set();
  const locks = { request: async (k, fn) => { while (held.has(k)) await new Promise((r) => setTimeout(r, 1)); held.add(k); try { return await fn(); } finally { held.delete(k); } } };

  const tabA = loadClient({ focused: false, storageMap, locks });
  const tabB = loadClient({ focused: false, storageMap, locks });
  const cA = new tabA.mod.CrossTabCoordinator({ tabId: 'A', claimSettleMs: 0 });
  const cB = new tabB.mod.CrossTabCoordinator({ tabId: 'B', claimSettleMs: 0 });
  const sA = cA.start(), sB = cB.start();

  // Two unfocused tabs claim the same turn/end -> only one wins
  let wins = 0;
  cA.claimCompletion('s1\x00seq\x001', () => { wins++; });
  cB.claimCompletion('s1\x00seq\x001', () => { wins++; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(wins, 1);

  // Focusing tabA suppresses unfocused tabB via focus lease
  tabA.setFocus(true, 'visible');
  tabA.emitWin('focus');
  assert.equal(cA.isOwnTabFocused(), true);
  assert.equal(cB.isAnyTabFocused(), true);

  tabA.setFocus(false, 'hidden');
  tabA.emitDoc('visibilitychange');
  assert.equal(cA.isOwnTabFocused(), false);
  assert.equal(cB.isAnyTabFocused(), false);
  sA(); sB();
});

test('Session and turn filtering skips non-root/failed/replayed and retains background running sessions', async () => {
  const env = loadClient({ focused: true });
  const h = createHarness({
    policy: 'always',
    list: {
      ids: ['root', 'fork1', 'side1', 'sub1', 'child1', 'blank1', 'bg1'],
      byId: {
        root: { title: 'Root' },
        fork1: { title: 'Fork', parentId: 'root', origin: 'fork' },
        side1: { title: 'Side', origin: 'side' },
        sub1: { title: 'Sub', origin: { kind: 'subagent' } },
        child1: { title: 'Child', parentId: 'root' },
        blank1: { title: 'Blank', blank: true },
        bg1: { title: 'Cron', origin: 'cron' },
      },
    },
    entries: { root: [{ type: 'event', event: { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } } }] },
  });

  assert.equal(env.mod.isOrdinaryRootClientSession('root', h.ctx.sessions), true);
  assert.equal(env.mod.isOrdinaryRootClientSession('fork1', h.ctx.sessions), true);
  for (const skip of ['side1', 'sub1', 'child1', 'blank1', 'bg1', 'unlisted']) {
    assert.equal(env.mod.isOrdinaryRootClientSession(skip, h.ctx.sessions), false, skip);
  }
  assert.equal(env.mod.isCompletedTurnEndEvent({ type: 'turn/end', data: { reason: { kind: 'completed' } } }), true);
  assert.equal(env.mod.isCompletedTurnEndEvent({ type: 'turn/end', replayed: true, data: { reason: { kind: 'completed' } } }), false);
  assert.equal(env.mod.isCompletedTurnEndEvent({ type: 'turn/end', data: { aborted: true, reason: { kind: 'completed' } } }), false);
  assert.equal(env.mod.isCompletedTurnEndEvent({ type: 'turn/end', data: { reason: { kind: 'error' } } }), false);

  // Baseline seeding suppresses seq 1; async turn/end seq 2 triggers after running -> false and releases retain
  const ctrl = new env.mod.TaskCompletionController(h.ctx, h.form, {});
  const stop = ctrl.start();
  h.statusStore.setStatus('root', { running: true });
  assert.equal(h.retained.has('root'), true);
  h.statusStore.setStatus('root', { running: false });
  assert.equal(ctrl.noticeState.getSnapshot().text, null);
  h.bindings.get('root').eventSource.update((d) => { d.entries.push({ type: 'event', event: { type: 'turn/end', seq: 2, data: { reason: { kind: 'completed' } } } }); });
  assert.equal(ctrl.noticeState.getSnapshot().text, 'Task completed: Root');
  assert.equal(h.retained.get('root').released, true);
  // Brand-new session starting blank:true -> blank:false while running still retains and notifies on completion
  h.listStore.update((d) => { d.ids.push('new1'); d.byId.new1 = { title: 'New Chat', blank: true }; });
  h.makeBinding('new1', []);
  h.statusStore.setStatus('new1', { running: true });
  h.listStore.update((d) => { d.byId.new1.blank = false; });
  h.statusStore.setStatus('new1', { running: true });
  assert.equal(h.retained.has('new1'), true);
  h.bindings.get('new1').eventSource.update((d) => { d.entries.push({ type: 'event', event: { type: 'turn/end', seq: 26, data: { turn: 1, reason: { kind: 'completed' } } } }); });
  h.statusStore.setStatus('new1', { running: false });
  assert.equal(ctrl.noticeState.getSnapshot().text, 'Task completed: New Chat');
  assert.equal(h.retained.get('new1').released, true);
  stop();
});

test('Settings UI row, Toast View action, Browser Notification click, and Local->Browser->Toast routing', async () => {
  // 1. Settings UI & Toast & Browser Notification onclick
  const clicked = [];
  class ClickNote {
    constructor(t, o) { this.t = t; this.o = o; clicked.push(this); }
    static permission = 'granted';
    close() { this.closed = true; }
  }
  let winFocused = false;
  const env = loadClient({ focused: false, platform: 'MacIntel', href: 'http://127.0.0.1:4173/s/s1', iconHref: 'http://127.0.0.1:4173/icon.png', Notification: ClickNote, onWindowFocus: () => { winFocused = true; } });
  const h = createHarness({ policy: 'unfocused' });
  const ctrl = new env.mod.TaskCompletionController(h.ctx, h.form, {});

  env.resetHooks();
  const row = env.mod.NotificationSettingsRow({
    useSettings: (s) => s(h.form.getSnapshot()),
    useMutation: (s) => s(ctrl.mutationState.getSnapshot()),
    setPolicy: (p) => ctrl.setPolicy(p),
    requestBrowserPermission: () => ctrl.requestBrowserPermission(),
    t: (k) => k,
  });
  const menu = row.children[1];
  assert.equal(menu.type, 'Menu');
  assert.equal(menu.props.selectedId, 'unfocused');
  await ctrl.setPolicy('always');
  assert.equal(h.form.getSnapshot().value.policy, 'always');

  // Toast View button opens session
  ctrl.showToast('Task completed: Refactor API', 'success', 4000, 's1');
  const toastEl = env.mod.TaskCompletionToast({
    useNotice: (s) => s(ctrl.noticeState.getSnapshot()),
    dismiss: () => ctrl.dismissNotice(),
    openSession: (id) => ctrl.openSession(id),
    canOpenSession: () => ctrl.canOpenSession(),
    t: (k) => k,
  });
  assert.equal(toastEl.props.actions[0].label, 'toast.view');
  toastEl.props.actions[0].onClick();
  assert.deepEqual(h.opened, ['s1']);

  // 2. Local Web calls Host POST -> fallback to Browser Notification -> fallback to Toast
  const fetchCalls = [];
  env.sandbox.fetch = async (url, init) => { fetchCalls.push({ url, body: JSON.parse(init.body) }); return { ok: false }; };
  await ctrl.dispatchUnfocusedAlert('Refactor API', 'Task completed: Refactor API', 's1', 's1\x00seq\x009');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, API_SEND_PATH);
  assert.equal(clicked.length, 1);
  assert.equal(clicked[0].o.icon, 'http://127.0.0.1:4173/icon.png');
  clicked[0].onclick();
  assert.equal(winFocused, true);
  assert.equal(clicked[0].closed, true);
  assert.deepEqual(h.opened, ['s1', 's1']);

  // Remote Web & Desktop never call Host POST
  const remoteEnv = loadClient({ focused: false, platform: 'MacIntel', href: 'https://dsh.example.com/', fetch: async () => { throw new Error('must not call host'); } });
  const rCtrl = new remoteEnv.mod.TaskCompletionController(h.ctx, h.form, {});
  await rCtrl.dispatchUnfocusedAlert('Remote done', 'Task completed: Remote done', 's1', 'id1');
  assert.equal(rCtrl.noticeState.getSnapshot().text, 'Task completed: Remote done');

  const deskEnv = loadClient({ focused: false, platform: 'MacIntel', window: { dshDesktopBoot: true }, fetch: async () => { throw new Error('must not call host'); } });
  assert.equal(deskEnv.mod.isLocalNativeSupported(), false);
});

test('macOS adapter builds .app with icon, skips rebuild when fresh, and handles Windows AUMID+Toast', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcn-test-'));
  try {
    // Mocked macOS build & cache
    const fakeApp = path.join(tmp, 'DSH.app');
    const fakeIcon = path.join(fakeApp, 'Contents', 'Resources', 'icon.icns');
    fs.mkdirSync(path.dirname(fakeIcon), { recursive: true });
    fs.writeFileSync(fakeIcon, 'ICNS');
    const cmds = [];
    const execFile = async (cmd, args) => {
      cmds.push([cmd, args]);
      if (cmd.endsWith('clang')) fs.writeFileSync(args[args.indexOf('-o') + 1], 'BIN');
      return { stdout: '', stderr: '' };
    };
    const paths = await ensureMacosHelper({ env: { DSH_HOME: tmp, DSH_APP_PATH: fakeApp }, execFile });
    assert.equal(fs.existsSync(paths.iconPath), true);
    assert.equal(fs.readFileSync(paths.plistPath, 'utf8').includes('icon.icns'), true);
    assert.equal(cmds.some(([c]) => c.endsWith('clang')), true);
    assert.equal(cmds.some(([c]) => c.endsWith('lsregister')), true);

    // Second call hits mtime cache (no clang)
    const before = cmds.length;
    await ensureMacosHelper({ env: { DSH_HOME: tmp, DSH_APP_PATH: fakeApp }, execFile });
    assert.equal(cmds.length, before);

    // Windows AUMID registration once + WinRT Toast env vars + failure path
    resetWindowsRegistrationCache();
    const winCalls = [];
    const winIcon = path.join(tmp, 'win-dsh', 'resources', 'icon.png');
    fs.mkdirSync(path.dirname(winIcon), { recursive: true });
    fs.writeFileSync(winIcon, 'PNG');
    const winEnv = { DSH_APP_PATH: path.join(tmp, 'win-dsh') };
    const winExec = async (cmd, args, opts) => { winCalls.push({ cmd, script: path.basename(args[args.length - 1]), env: opts.env }); return { stdout: '' }; };

    assert.deepEqual(await sendWindowsNotification({ title: 'Done', body: 'Body', url: 'http://127.0.0.1:4173/', tag: 't1' }, { env: winEnv, execFile: winExec }), { ok: true });
    assert.deepEqual(winCalls.map((c) => c.script), ['register-aumid.ps1', 'send-toast.ps1']);
    assert.equal(winCalls[1].env.DSH_NOTIFY_AUMID, WINDOWS_AUMID);
    assert.equal(winCalls[1].env.DSH_NOTIFY_ICON, winIcon);
    assert.equal(winCalls[1].env.DSH_NOTIFY_URL, 'http://127.0.0.1:4173/');

    await sendWindowsNotification({ title: 'Done 2', body: 'Body 2' }, { env: winEnv, execFile: winExec });
    assert.deepEqual(winCalls.map((c) => c.script), ['register-aumid.ps1', 'send-toast.ps1', 'send-toast.ps1']);

    assert.equal((await sendWindowsNotification({ title: 'Fail', body: 'B' }, { env: winEnv, execFile: async () => { throw new Error('boom'); } })).ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Real macOS UNUserNotificationCenter helper build, visibility gate, and HTTP POST', async () => {
  if (process.platform !== 'darwin') return;
  const { execFileSync } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcn-mac-'));
  let server;
  try {
    // 1. Visibility gate rejects acks where authorized or alertEnabled is false
    const fakeSpawn = (ackJson) => () => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), unref: () => {}, kill: () => {} });
      child.stdout.destroy = () => {};
      queueMicrotask(() => child.stdout.emit('data', Buffer.from(ackJson + '\n')));
      return child;
    };
    const paths = await ensureMacosHelper({ env: { ...process.env, DSH_HOME: tmp }, bundleId: 'com.lanterncx.dsh.notify.test' });
    assert.equal(fs.existsSync(paths.binaryPath), true);
    assert.equal(fs.readFileSync(paths.plistPath, 'utf8').includes('com.lanterncx.dsh.notify.test'), true);

    assert.equal((await sendMacosNotification({ title: 'T', body: 'B' }, { env: { ...process.env, DSH_HOME: tmp }, bundleId: 'com.lanterncx.dsh.notify.test', spawn: fakeSpawn('{"ok":true,"authorized":false,"alertEnabled":false}') })).ok, false);
    assert.equal((await sendMacosNotification({ title: 'T', body: 'B' }, { env: { ...process.env, DSH_HOME: tmp }, bundleId: 'com.lanterncx.dsh.notify.test', spawn: fakeSpawn('{"ok":true,"authorized":true,"alertEnabled":false}') })).ok, false);
    assert.equal((await sendMacosNotification({ title: 'T', body: 'B' }, { env: { ...process.env, DSH_HOME: tmp }, bundleId: 'com.lanterncx.dsh.notify.test', spawn: fakeSpawn('{"ok":true,"authorized":true,"alertEnabled":true}') })).ok, true);

    // 2. Real macOS UNUserNotificationCenter --check-auth returns real OS authorization status
    const raw = execFileSync(paths.binaryPath, ['--check-auth'], { encoding: 'utf8', timeout: 8000 }).trim();
    const auth = JSON.parse(raw);
    assert.equal(typeof auth.authStatus, 'number');
    assert.equal(typeof auth.alertSetting, 'number');
    assert.equal(auth.ok, auth.authorized && auth.alertEnabled);

    // 3. Real HTTP loopback round-trip via createSendHandler
    const handler = createSendHandler({
      sendNative: auth.ok
        ? (p) => sendMacosNotification(p, { env: { ...process.env, DSH_HOME: tmp } })
        : async () => ({ ok: false, error: 'not-authorized' }),
    });
    server = http.createServer((req, reply) => handler(req, reply, { principal: { kind: 'owner' } }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const reply = await fetch(`http://127.0.0.1:${port}${API_SEND_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'DeepSeek Harness', body: 'HTTP smoke test', tag: 'dsh-tcn-smoke' }),
    });
    assert.equal(reply.status, auth.ok ? 200 : 503);
    assert.equal((await reply.json()).ok, auth.ok);
  } finally {
    server?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
