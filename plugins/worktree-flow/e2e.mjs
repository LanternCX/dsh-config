// Real Chrome CDP E2E test & GIF recorder for dsh-plugin-worktree-flow.
// Spins up an isolated real DSH Web instance (temp DSH_HOME reusing installed web profile)
// pointed at a temporary Git repository, drives real Google Chrome via CDP to verify every
// Codex-aligned worktree flow & safety guard, optionally records real UI GIFs, and cleans up.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(DIR, '../..');
const GIFS_DIR = path.join(REPO_ROOT, 'docs', 'gifs');
const RECORD_GIFS = process.env.RECORD_GIFS === '1';
const DSH_BIN = process.env.DSH_BIN || '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=E2E Tester', '-c', 'user.email=e2e@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome not found');
  return found;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        this.consoleErrors.push(m.params.args?.map((a) => a.value || a.description).join(' '));
      } else if (m.method === 'Runtime.exceptionThrown') {
        this.consoleErrors.push(m.params.exceptionDetails?.text || 'exception');
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ''}`);
    }
    return r.result?.value;
  }
  async screenshot(filePath, clip = null) {
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 1 };
    const { data } = await this.send('Page.captureScreenshot', params);
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }
  close() {
    this.ws.close();
  }
}

function buildGif(framePaths, outGifPath, fps = 0.8) {
  if (!framePaths.length) return;
  fs.mkdirSync(path.dirname(outGifPath), { recursive: true });
  const listDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wf-gif-'));
  try {
    framePaths.forEach((fp, idx) => {
      fs.copyFileSync(fp, path.join(listDir, `frame_${String(idx).padStart(3, '0')}.png`));
    });
    fs.copyFileSync(framePaths.at(-1), path.join(listDir, `frame_${String(framePaths.length).padStart(3, '0')}.png`));

    const palette = path.join(listDir, 'palette.png');
    execFileSync('ffmpeg', [
      '-y', '-framerate', String(fps),
      '-i', path.join(listDir, 'frame_%03d.png'),
      '-vf', 'scale=960:-1:flags=lanczos,palettegen=stats_mode=diff',
      palette,
    ], { stdio: 'ignore' });
    execFileSync('ffmpeg', [
      '-y', '-framerate', String(fps),
      '-i', path.join(listDir, 'frame_%03d.png'),
      '-i', palette,
      '-lavfi', 'scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3',
      outGifPath,
    ], { stdio: 'ignore' });
    console.log(`Recorded GIF: ${outGifPath} (${fs.statSync(outGifPath).size} bytes)`);
  } finally {
    fs.rmSync(listDir, { recursive: true, force: true });
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 12_000, intervalMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  return null;
}

async function startIsolatedDshWeb(tempHome, port) {
  return new Promise((resolve, reject) => {
    const proc = spawn(DSH_BIN, ['web', '--no-open', '--port', String(port)], {
      env: { ...process.env, DSH_HOME: tempHome },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Timed out waiting for isolated dsh web. Output:\n${output}`));
    }, 25_000);

    const onData = (chunk) => {
      output += chunk.toString('utf8');
      const m = output.match(/dsh web:\s+(http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, url: m[1] });
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Isolated dsh web exited early with code ${code}. Output:\n${output}`));
    });
  });
}

async function main() {
  const repoDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wf-e2e-repo-')));
  const tempHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wf-e2e-home-')));
  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wf-frames-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wf-chrome-'));
  const webPort = 3090 + Math.floor(Math.random() * 40);
  const cdpPort = 9240 + Math.floor(Math.random() * 50);

  // 1. Initialize temporary Git repo with dirty & untracked files in main checkout
  git(repoDir, 'init', '-b', 'main');
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo Repo\nInitial line\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'export const version = 1;\n', 'utf8');
  git(repoDir, 'add', '.');
  git(repoDir, 'commit', '-m', 'chore: initial commit');
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo Repo\nInitial line\nLocal uncommitted note\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'local-notes.txt'), 'untracked note\n', 'utf8');

  // 2. Seed isolated DSH_HOME reusing existing installed web profile
  const realDshHome = path.join(os.homedir(), '.dsh');
  fs.symlinkSync(path.join(realDshHome, 'profiles'), path.join(tempHome, 'profiles'));
  fs.mkdirSync(path.join(tempHome, 'storages'), { recursive: true });
  const wsId = randomUUID();
  const nowIso = new Date().toISOString();
  fs.writeFileSync(path.join(tempHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: {
      initialized: true,
      defaultWorkspaceId: wsId,
      workspaceIds: [wsId],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    },
    tables: {
      workspaces: {
        [wsId]: {
          path: repoDir,
          title: 'demo-repo',
          sessionIds: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
    },
  }, null, 2));

  let dshProc = null;
  let chrome = null;
  let cdp = null;
  let frameCounter = 0;

  const snap = async (tag, clip = null) => {
    const fp = path.join(framesDir, `${String(++frameCounter).padStart(3, '0')}_${tag}.png`);
    await cdp.screenshot(fp, clip);
    return fp;
  };

  try {
    const started = await startIsolatedDshWeb(tempHome, webPort);
    dshProc = started.proc;
    console.log(`Isolated DSH Web ready on port ${webPort}`);

    chrome = spawn(findChrome(), [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1280,820',
      '--no-first-run',
      '--no-default-browser-check',
      started.url,
    ], { stdio: 'ignore' });

    let wsUrl = null;
    for (let i = 0; i < 40; i += 1) {
      await sleep(250);
      try {
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
        const page = list.find((t) => t.type === 'page' && t.url.includes(`127.0.0.1:${webPort}`));
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch { /* retry */ }
    }
    assert.ok(wsUrl, 'Chrome CDP target found');

    cdp = new CdpClient(wsUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await sleep(3000);

    // Click "New session in demo-repo" in the sidebar to open a blank session in our temporary Git repo
    const clickedNew = await waitFor(() => cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => /New session in demo-repo|demo-repo/i.test(b.getAttribute('aria-label') || ''));
      if (btn) { btn.click(); return true; }
      const wsBtn = [...document.querySelectorAll('button, [role="button"]')].find(el => el.textContent?.trim() === 'demo-repo');
      if (wsBtn) { wsBtn.click(); return true; }
      return false;
    })()`), 6000);
    assert.ok(clickedNew, 'Opened new session in demo-repo');

    // Scenario 1: Blank session in Git repo -> auto WorktreeToggle + dirty main notice + header pill
    const pillSessionId = await waitFor(() => cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.getAttribute('data-worktree-flow-pill')`), 12_000);
    assert.ok(pillSessionId, 'Header worktree pill appeared for Git repo session');
    await sleep(1500);

    const autoState = await cdp.eval(`(() => {
      const pill = document.querySelector('[data-worktree-flow-pill]');
      const wtCheckbox = document.querySelector('[data-forge-worktree] input[type="checkbox"]');
      const notice = document.querySelector('[data-worktree-flow-dirty-notice]');
      return {
        pillText: pill?.textContent?.trim() || '',
        worktreeChecked: Boolean(wtCheckbox?.checked),
        dirtyNoticeText: notice?.textContent?.trim() || '',
      };
    })()`);
    console.log('AUTO_STATE:', JSON.stringify(autoState));
    assert.equal(autoState.worktreeChecked, true, 'Official WorktreeToggle was auto-checked');
    assert.ok(autoState.dirtyNoticeText.length > 0, 'One-time dirty main checkout notice displayed');

    const autoFrames = [];
    if (RECORD_GIFS) {
      // Open Settings first to show toggle ON
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 5, key: ',', code: 'Comma', windowsVirtualKeyCode: 188 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 5, key: ',', code: 'Comma', windowsVirtualKeyCode: 188 });
      await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-setting]'))`), 5000);
      await cdp.eval(`document.querySelector('[data-worktree-flow-setting]')?.scrollIntoView({ block: 'center' })`);
      await sleep(400);
      autoFrames.push(await snap('settings_on', { x: 240, y: 0, width: 1020, height: 760 }));
      await cdp.eval(`[...document.querySelectorAll('button')].find(b => /Close|关闭/i.test(b.getAttribute('aria-label') || b.textContent || ''))?.click()`);
      await sleep(600);
      autoFrames.push(await snap('auto_worktree_dirty_notice', { x: 240, y: 0, width: 1020, height: 760 }));
      await cdp.eval(`document.querySelector('.dsh-wf-dock-dismiss')?.click()`);
      await sleep(500);
      autoFrames.push(await snap('dirty_notice_dismissed', { x: 240, y: 0, width: 1020, height: 760 }));
      buildGif(autoFrames, path.join(GIFS_DIR, 'worktree-auto-isolate.gif'), 0.75);
    }

    // Scenario 2: Popover, shortcut toggle, create worktree, switch, open official ChangesTab
    const switcherFrames = [];
    await cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.click()`);
    const popOpen = await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-popover]'))`), 5000);
    assert.equal(popOpen, true, 'Worktree popover opened');
    await sleep(600);
    if (RECORD_GIFS) switcherFrames.push(await snap('popover_main', { x: 600, y: 0, width: 680, height: 680 }));

    // Create worktree from popover
    await cdp.eval(`document.querySelector('[data-worktree-action="create"]')?.click()`);
    const switchedToWt = await waitFor(() => cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.getAttribute('data-worktree-mode') === 'worktree'`), 12_000);
    assert.equal(switchedToWt, true, 'Session created and switched into isolated worktree');
    await sleep(600);

    const wtStatus = await cdp.eval(`fetch('/api/worktree-flow/status?sessionId=' + encodeURIComponent(${JSON.stringify(pillSessionId)})).then(r => r.json())`);
    assert.equal(wtStatus.current.isMain, false);
    const wtPath = wtStatus.current.path;
    const wtBranch = wtStatus.current.branch;
    fs.writeFileSync(path.join(wtPath, 'app.js'), 'export const version = 2;\nexport const feature = true;\n', 'utf8');
    assert.equal(fs.existsSync(path.join(repoDir, 'local-notes.txt')), true, 'Main untracked file preserved');

    // Reopen popover -> shows 1 dirty in worktree
    await cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.click()`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-popover]'))`), 5000);
    await sleep(900);
    if (RECORD_GIFS) switcherFrames.push(await snap('popover_in_worktree', { x: 600, y: 0, width: 680, height: 680 }));

    // Open official ChangesTab
    await cdp.eval(`document.querySelector('[data-worktree-action="changes"]')?.click()`);
    await sleep(1200);
    if (RECORD_GIFS) {
      switcherFrames.push(await snap('changes_tab_open', { x: 600, y: 0, width: 680, height: 680 }));
      buildGif(switcherFrames, path.join(GIFS_DIR, 'worktree-switcher-popover.gif'), 0.75);
    }

    // Scenario 3: Finish Worktree Modal -> main-dirty guard -> commit -> merge conflict abort -> clean merge & cleanup
    const finishFrames = [];
    await cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.click()`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-popover]'))`), 5000);
    await sleep(400);
    await cdp.eval(`document.querySelector('[data-worktree-action="finish"]')?.click()`);
    const modalOpen = await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-finish-modal]'))`), 5000);
    assert.equal(modalOpen, true, 'Finish Worktree modal opened');
    await sleep(700);

    const mainGuard = await cdp.eval(`({
      status: document.querySelector('[data-worktree-main-status]')?.getAttribute('data-worktree-main-status'),
      mergeDisabled: Boolean(document.querySelector('[data-worktree-merge-btn]')?.disabled),
      cleanupDisabled: Boolean(document.querySelector('[data-worktree-cleanup-btn]')?.disabled),
      hasCleanupWarn: Boolean(document.querySelector('[data-worktree-cleanup-warn]')),
    })`);
    console.log('FINISH_GUARDS:', JSON.stringify(mainGuard));
    assert.equal(mainGuard.status, 'dirty', 'Main checkout dirty status detected');
    assert.equal(mainGuard.mergeDisabled, true, 'Merge button blocked when main checkout is dirty');
    assert.equal(mainGuard.cleanupDisabled, true, 'Cleanup button requires confirmation when dirty');
    assert.equal(mainGuard.hasCleanupWarn, true, 'Cleanup warning shown');
    if (RECORD_GIFS) finishFrames.push(await snap('finish_guards', { x: 300, y: 40, width: 680, height: 700 }));

    // Commit changes inside worktree
    await cdp.eval(`(() => {
      const inp = document.querySelector('[data-worktree-commit-input]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'feat: update app version to 2');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    await cdp.eval(`document.querySelector('[data-worktree-commit-btn]')?.click()`);
    await sleep(1200);
    if (RECORD_GIFS) finishFrames.push(await snap('finish_committed', { x: 300, y: 40, width: 680, height: 700 }));

    // Clean main checkout and create a conflicting commit on main -> verify merge --abort
    git(repoDir, 'checkout', '--', 'README.md');
    fs.rmSync(path.join(repoDir, 'local-notes.txt'), { force: true });
    fs.writeFileSync(path.join(repoDir, 'app.js'), 'export const version = 999;\n', 'utf8');
    git(repoDir, 'add', 'app.js');
    git(repoDir, 'commit', '-m', 'chore: conflicting edit on main');

    // Reopen finish modal to refresh main clean status
    await cdp.eval(`document.querySelector('[data-worktree-flow-finish-modal]')?.closest('[role="dialog"]')?.querySelector('button[aria-label="Close"], button[aria-label="关闭"]')?.click()`);
    await sleep(400);
    await cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.click()`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-popover]'))`), 4000);
    await cdp.eval(`document.querySelector('[data-worktree-action="finish"]')?.click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-worktree-main-status]')?.getAttribute('data-worktree-main-status') === 'clean'`), 5000);
    await sleep(400);

    // Click Merge -> triggers merge conflict + auto abort
    await cdp.eval(`document.querySelector('[data-worktree-merge-btn]')?.click()`);
    const conflictShown = await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-conflict-box]'))`), 5000);
    assert.equal(conflictShown, true, 'Merge conflict box rendered');
    assert.equal(git(repoDir, 'status', '--porcelain').trim(), '', 'Main checkout stayed clean after merge --abort');
    if (RECORD_GIFS) finishFrames.push(await snap('finish_conflict_aborted', { x: 300, y: 40, width: 680, height: 700 }));

    // Reset main back to pre-conflict commit -> clean merge + auto cleanup + return to main
    git(repoDir, 'reset', '--hard', 'HEAD~1');
    await cdp.eval(`document.querySelector('[data-worktree-merge-btn]')?.click()`);
    const backToMain = await waitFor(() => cdp.eval(`document.querySelector('[data-worktree-flow-pill]')?.getAttribute('data-worktree-mode') === 'main'`), 10_000);
    assert.equal(backToMain, true, 'Session returned to main checkout after merge & cleanup');
    assert.equal(fs.existsSync(wtPath), false, 'Worktree directory removed');
    assert.ok(fs.readFileSync(path.join(repoDir, 'app.js'), 'utf8').includes('version = 2'), 'Merged changes landed in main');
    await sleep(600);
    if (RECORD_GIFS) {
      finishFrames.push(await snap('finish_merged_back_main', { x: 300, y: 40, width: 680, height: 700 }));
      buildGif(finishFrames, path.join(GIFS_DIR, 'worktree-finish-merge-cleanup.gif'), 0.7);
    }

    assert.equal(cdp.consoleErrors.length, 0, `Zero console errors expected, got: ${cdp.consoleErrors.join('; ')}`);
    console.log('ALL REAL DSH WEB E2E CHECKS PASSED!', { pillSessionId, wtBranch });
  } finally {
    if (cdp) cdp.close();
    if (chrome) chrome.kill('SIGKILL');
    if (dshProc) dshProc.kill('SIGTERM');
    await sleep(500);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(framesDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(tempHome, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(repoDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
