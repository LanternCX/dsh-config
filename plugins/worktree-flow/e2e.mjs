// Real Chrome CDP E2E test & capture script for redesigned dsh-plugin-worktree-flow.
// Spins up an isolated DSH Web 0.4.0-rc.1 instance (temp DSH_HOME loading this repo's plugin)
// pointed at a temporary Git repository, drives real Google Chrome via CDP to verify:
// 1. Codex-aligned placement in conversation.composer.dock (no header pill / hero clutter)
// 2. Working-tree diff (uncommitted/unstaged/staged) strictly separated from branch comparison
// 3. Worktree create / switch / handoff (merge + cleanup) safety guards & end-to-end flow
// 4. Saves real Chinese UI close-up screenshots & interactive GIF to CAPTURE_DIR.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CAPTURE_DIR = process.env.CAPTURE_DIR || '/tmp/worktree-flow-redesign-captures';
const SAVE_CAPTURES = process.env.SAVE_CAPTURES !== '0';
const DSH_BIN = process.env.DSH_BIN || 'dsh';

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
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 1 };
    const { data } = await this.send('Page.captureScreenshot', params);
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }
  close() {
    this.ws.close();
  }
}

function buildGif(framePaths, outGifPath, fps = 0.75) {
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
      '-vf', 'scale=1080:-1:flags=lanczos,palettegen=stats_mode=diff',
      palette,
    ], { stdio: 'ignore' });
    execFileSync('ffmpeg', [
      '-y', '-framerate', String(fps),
      '-i', path.join(listDir, 'frame_%03d.png'),
      '-i', palette,
      '-lavfi', 'scale=1080:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3',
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

async function waitFor(fn, timeoutMs = 15_000, intervalMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  return null;
}

function setupIsolatedProfile(tempHome) {
  const realProfiles = path.join(os.homedir(), '.dsh', 'profiles');
  const tempProfiles = path.join(tempHome, 'profiles');
  const tempWeb = path.join(tempProfiles, 'web');
  const realWeb = path.join(realProfiles, 'web');
  fs.mkdirSync(tempWeb, { recursive: true });

  // Symlink shared profiles/node_modules
  if (fs.existsSync(path.join(realProfiles, 'node_modules'))) {
    fs.symlinkSync(path.join(realProfiles, 'node_modules'), path.join(tempProfiles, 'node_modules'));
  }

  // Copy config files from ~/.dsh/profiles/web without modifying ~/.dsh
  for (const entry of fs.readdirSync(realWeb)) {
    if (entry === 'node_modules') continue;
    const src = path.join(realWeb, entry);
    const dst = path.join(tempWeb, entry);
    const st = fs.lstatSync(src);
    if (st.isDirectory()) {
      fs.cpSync(src, dst, { recursive: true });
    } else {
      fs.copyFileSync(src, dst);
    }
  }

  // Replicate node_modules symlinks, pointing dsh-plugin-worktree-flow to THIS repo's plugin dir
  const realNm = path.join(realWeb, 'node_modules');
  const tempNm = path.join(tempWeb, 'node_modules');
  fs.mkdirSync(tempNm, { recursive: true });
  if (fs.existsSync(realNm)) {
    for (const entry of fs.readdirSync(realNm)) {
      if (entry === 'dsh-plugin-worktree-flow') continue;
      const resolved = fs.realpathSync(path.join(realNm, entry));
      fs.symlinkSync(resolved, path.join(tempNm, entry));
    }
  }
  fs.symlinkSync(DIR, path.join(tempNm, 'dsh-plugin-worktree-flow'));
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
    }, 30_000);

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

  if (SAVE_CAPTURES) {
    fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  }

  // 1. Initialize temporary Git repo with clean main first (we'll add edits during test)
  git(repoDir, 'init', '-b', 'main');
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo Repo\nInitial line\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'app.js'), 'export const version = 1;\n', 'utf8');
  git(repoDir, 'add', '.');
  git(repoDir, 'commit', '-m', 'chore: initial commit');
  fs.writeFileSync(path.join(repoDir, 'local-notes.txt'), 'main untracked note\n', 'utf8');

  // 2. Seed isolated DSH_HOME with our workspace's worktree-flow plugin
  setupIsolatedProfile(tempHome);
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
  const gifFrames = [];

  const captureFrame = async (tag, clip = { x: 240, y: 0, width: 1040, height: 820 }) => {
    const fp = path.join(framesDir, `${String(++frameCounter).padStart(3, '0')}_${tag}.png`);
    await cdp.screenshot(fp, clip);
    gifFrames.push(fp);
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
      '--lang=zh-CN',
      '--accept-lang=zh-CN,zh',
      '--no-first-run',
      '--no-default-browser-check',
      started.url,
    ], {
      stdio: 'ignore',
      env: { ...process.env, LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8' },
    });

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

    // Ensure Chinese locale is active
    await cdp.eval(`localStorage.setItem('dsh.locale', 'zh');`);

    // Wait for UI to hydrate (either already showing demo-repo composer or sidebar workspace row)
    const openedOrReady = await waitFor(() => cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => /New session in demo-repo|新建会话|demo-repo/i.test(b.getAttribute('aria-label') || ''));
      if (btn) { btn.click(); return 'clicked-aria'; }
      const wsEl = [...document.querySelectorAll('button, [role="button"], span, div')].find(el => el.children.length === 0 && el.textContent?.trim() === 'demo-repo');
      if (wsEl) { wsEl.click(); return 'clicked-text'; }
      if (document.querySelector('textarea') && document.body.innerText.includes('demo-repo')) return 'already-open';
      return null;
    })()`), 12_000);
    if (!openedOrReady) {
      const dbg = await cdp.eval(`({ url: location.href, title: document.title, text: document.body?.innerText?.slice(0, 400), buttons: [...document.querySelectorAll('button')].slice(0, 12).map(b => ({ t: b.textContent?.trim(), a: b.getAttribute('aria-label') })) })`);
      console.error('DEBUG_PAGE:', JSON.stringify(dbg), 'CONSOLE_ERRORS:', cdp.consoleErrors);
    }
    assert.ok(openedOrReady, 'Opened new session in demo-repo');
    await sleep(1500);

    // Verify NO clunky header pill and NO yellow dock banner
    const cleanBlankCheck = await cdp.eval(`({
      hasOldHeaderPill: Boolean(document.querySelector('[data-worktree-flow-pill]')),
      hasOldDirtyNotice: Boolean(document.querySelector('[data-worktree-flow-dirty-notice]')),
    })`);
    assert.equal(cleanBlankCheck.hasOldHeaderPill, false, 'Old clunky header pill must be gone');
    assert.equal(cleanBlankCheck.hasOldDirtyNotice, false, 'Old yellow dock banner must be gone');

    // Focus the composer editor (textarea or contenteditable textbox) and submit a prompt to enter active composer view
    const focused = await waitFor(() => cdp.eval(`(() => {
      const el = document.querySelector('textarea, [role="textbox"], [contenteditable="true"]');
      if (!el) return false;
      el.focus();
      return el.tagName;
    })()`), 6000);
    if (!focused) {
      const dbg = await cdp.eval(`document.body?.innerText?.slice(0, 400)`);
      console.error('NO_COMPOSER_FOUND:', dbg);
    }
    assert.ok(focused, 'Focused composer input');
    await cdp.send('Input.insertText', { text: 'hello worktree' });
    await sleep(300);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });

    // Wait for Codex-aligned composer footer dock below the composer card
    const dockSessionId = await waitFor(() => cdp.eval(`document.querySelector('[data-worktree-flow-dock]')?.getAttribute('data-worktree-flow-dock')`), 10_000);
    if (!dockSessionId) {
      const dbg = await cdp.eval(`({
        hasComposerDock: Boolean(document.querySelector('[data-composer-dock]')),
        composerDockHtml: document.querySelector('[data-composer-dock]')?.innerHTML?.slice(0, 300) || null,
        hasHeroOptions: Boolean(document.querySelector('[data-forge-worktree]')),
        bodyText: document.body?.innerText?.slice(0, 500),
      })`);
      console.error('DOCK_DEBUG:', JSON.stringify(dbg), 'CONSOLE_ERRORS:', cdp.consoleErrors);
    }
    assert.ok(dockSessionId, 'Codex-aligned composer dock appeared below composer');
    await sleep(1200);

    const initialDockText = await cdp.eval(`document.querySelector('[data-worktree-flow-dock]')?.textContent?.trim() || ''`);
    console.log('INITIAL_DOCK:', initialDockText);

    // Check current status via API
    let st = await cdp.eval(`fetch('/api/worktree-flow/status?sessionId=' + encodeURIComponent(${JSON.stringify(dockSessionId)})).then(r => r.json())`);
    console.log('STATUS_AFTER_START:', { isMain: st.current?.isMain, branch: st.current?.branch, ahead: st.current?.ahead, dirty: st.current?.dirty });

    // If still on main (e.g. forge worktree wasn't auto-created), create an isolated worktree from the menu
    await cdp.eval(`document.querySelector('[data-worktree-flow-trigger]')?.click()`);
    const menuOpened = await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-menu]'))`), 5000);
    assert.equal(menuOpened, true, 'Upward-opening worktree menu opened');
    await sleep(500);

    if (SAVE_CAPTURES) {
      await cdp.screenshot(path.join(CAPTURE_DIR, '01-composer-dock-and-menu.png'), { x: 240, y: 380, width: 820, height: 440 });
      await captureFrame('menu_open');
    }

    if (st.current?.isMain) {
      await cdp.eval(`document.querySelector('[data-worktree-flow-create]')?.click()`);
      const enteredWt = await waitFor(() => cdp.eval(`fetch('/api/worktree-flow/status?sessionId=' + encodeURIComponent(${JSON.stringify(dockSessionId)})).then(r => r.json()).then(d => d.current && !d.current.isMain)`), 12_000);
      assert.equal(enteredWt, true, 'Created and switched to isolated worktree');
      await sleep(800);
      st = await cdp.eval(`fetch('/api/worktree-flow/status?sessionId=' + encodeURIComponent(${JSON.stringify(dockSessionId)})).then(r => r.json())`);
    } else {
      // Close menu
      await cdp.eval(`document.querySelector('[data-worktree-flow-trigger]')?.click()`);
      await sleep(300);
    }

    const wtPath = st.current.path;
    const wtBranch = st.current.branch;
    assert.ok(wtPath && !st.current.isMain, 'Session is inside an isolated worktree');

    // Scenario A: 0 commits ahead of main, but uncommitted edits (modified + untracked with space) in worktree!
    fs.writeFileSync(path.join(wtPath, 'app.js'), 'export const version = 2;\nexport const feature = true;\n', 'utf8');
    fs.writeFileSync(path.join(wtPath, 'draft notes.txt'), 'uncommitted working tree note\n', 'utf8');

    // Click Changes button in composer dock -> opens right-sidebar Changes tab directly on Uncommitted scope
    await cdp.eval(`document.querySelector('[data-worktree-flow-changes-trigger]')?.click()`);
    const uncommittedLoaded = await waitFor(() => cdp.eval(`(() => {
      const view = document.querySelector('[data-worktree-flow-changes-view]');
      if (!view || view.getAttribute('data-scope') !== 'uncommitted') return false;
      const files = [...view.querySelectorAll('[data-worktree-flow-diff-file]')].map(el => el.getAttribute('data-worktree-flow-diff-file'));
      return files.includes('app.js') && files.includes('draft notes.txt') ? files : null;
    })()`), 10_000);
    assert.ok(uncommittedLoaded, 'Working-tree diff tab shows modified & untracked files even with 0 commits ahead of main');
    console.log('UNCOMMITTED_FILES_0_AHEAD:', uncommittedLoaded);
    await sleep(600);

    if (SAVE_CAPTURES) {
      await cdp.screenshot(path.join(CAPTURE_DIR, '02-working-tree-uncommitted-diff.png'), { x: 640, y: 0, width: 640, height: 820 });
      await captureFrame('uncommitted_diff');
    }

    // Scenario B: Commit app.js so branch is 1 commit ahead of main, while draft notes.txt stays uncommitted!
    git(wtPath, 'add', 'app.js');
    git(wtPath, 'commit', '-m', 'feat: bump app version to 2');

    // Refresh uncommitted view -> MUST ONLY show draft notes.txt, NOT committed app.js!
    await cdp.eval(`document.querySelector('[data-worktree-flow-diff-refresh]')?.click()`);
    const onlyUncommitted = await waitFor(() => cdp.eval(`(() => {
      const view = document.querySelector('[data-worktree-flow-changes-view]');
      if (!view || view.getAttribute('data-scope') !== 'uncommitted') return null;
      const files = [...view.querySelectorAll('[data-worktree-flow-diff-file]')].map(el => el.getAttribute('data-worktree-flow-diff-file'));
      return files.length === 1 && files[0] === 'draft notes.txt' ? files : null;
    })()`), 8000);
    assert.deepEqual(onlyUncommitted, ['draft notes.txt'], 'Uncommitted scope excludes committed branch changes');

    // Switch to Branch compare tab -> MUST ONLY show committed app.js + commit list, NOT draft notes.txt!
    await cdp.eval(`document.querySelector('[data-worktree-flow-scope="branch"]')?.click()`);
    const onlyBranchCompare = await waitFor(() => cdp.eval(`(() => {
      const view = document.querySelector('[data-worktree-flow-changes-view]');
      if (!view || view.getAttribute('data-scope') !== 'branch') return null;
      const files = [...view.querySelectorAll('[data-worktree-flow-diff-file]')].map(el => el.getAttribute('data-worktree-flow-diff-file'));
      const hasCommits = Boolean(view.querySelector('[data-worktree-flow-commits]'));
      return hasCommits && files.length === 1 && files[0] === 'app.js' ? { files, hasCommits } : null;
    })()`), 8000);
    assert.ok(onlyBranchCompare, 'Branch compare scope shows only committed branch diff + commits');
    console.log('BRANCH_COMPARE_SEPARATED:', onlyBranchCompare);
    await sleep(600);

    if (SAVE_CAPTURES) {
      await cdp.screenshot(path.join(CAPTURE_DIR, '03-branch-compare-separated.png'), { x: 640, y: 0, width: 640, height: 820 });
      await captureFrame('branch_compare');
    }

    // Scenario C: Open Bring changes back (Handoff) modal -> verify main-dirty guard -> clean main -> merge & cleanup
    await cdp.eval(`document.querySelector('[data-worktree-flow-changes-handoff]')?.click()`);
    const modalOpen = await waitFor(() => cdp.eval(`Boolean(document.querySelector('[data-worktree-flow-handoff-modal]'))`), 5000);
    assert.equal(modalOpen, true, 'Handoff modal opened');
    await sleep(600);

    const guardCheck = await cdp.eval(`({
      mergeDisabled: Boolean(document.querySelector('[data-worktree-flow-merge-btn]')?.disabled),
      cleanupDisabled: Boolean(document.querySelector('[data-worktree-flow-cleanup-btn]')?.disabled),
    })`);
    assert.equal(guardCheck.mergeDisabled, true, 'Merge blocked while local main checkout is dirty');
    assert.equal(guardCheck.cleanupDisabled, true, 'Delete requires confirmation while worktree is dirty/ahead');

    if (SAVE_CAPTURES) {
      await cdp.screenshot(path.join(CAPTURE_DIR, '04-handoff-modal.png'), { x: 300, y: 60, width: 680, height: 700 });
      await captureFrame('handoff_modal');
    }

    // Clean main untracked file & remove draft notes.txt so merge+cleanup can complete cleanly
    fs.rmSync(path.join(repoDir, 'local-notes.txt'), { force: true });
    fs.rmSync(path.join(wtPath, 'draft notes.txt'), { force: true });
    // Close modal via Escape and reopen to refresh status
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitFor(() => cdp.eval(`!document.querySelector('[data-worktree-flow-handoff-modal]')`), 4000);
    await sleep(300);
    await cdp.eval(`document.querySelector('[data-worktree-flow-changes-handoff]')?.click()`);
    const mergeEnabled = await waitFor(() => cdp.eval(`(() => {
      const btn = document.querySelector('[data-worktree-flow-merge-btn]');
      return btn && !btn.disabled;
    })()`), 8000);
    assert.equal(mergeEnabled, true, 'Merge enabled once main checkout and worktree are clean');

    await cdp.eval(`document.querySelector('[data-worktree-flow-merge-btn]')?.click()`);
    const backToLocal = await waitFor(() => cdp.eval(`fetch('/api/worktree-flow/status?sessionId=' + encodeURIComponent(${JSON.stringify(dockSessionId)})).then(r => r.json()).then(d => Boolean(d.current?.isMain))`), 10_000);
    assert.equal(backToLocal, true, 'Returned to local main checkout after merge & cleanup');
    assert.equal(fs.existsSync(wtPath), false, 'Worktree directory cleaned up');
    assert.ok(fs.readFileSync(path.join(repoDir, 'app.js'), 'utf8').includes('version = 2'), 'Merged commit landed in main');
    await sleep(600);

    if (SAVE_CAPTURES) {
      await captureFrame('merged_back_local');
      buildGif(gifFrames, path.join(CAPTURE_DIR, 'worktree-flow-codex-interaction.gif'), 0.7);
    }

    assert.equal(cdp.consoleErrors.length, 0, `Zero console errors expected, got: ${cdp.consoleErrors.join('; ')}`);
    console.log('ALL REAL DSH 0.4.0-rc.1 CHROME E2E CHECKS PASSED!', { dockSessionId, wtBranch, captureDir: CAPTURE_DIR });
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
