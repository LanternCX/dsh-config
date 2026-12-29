import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  API_ACTION_PATH,
  API_DIFF_PATH,
  API_STATUS_PATH,
  Config,
  DEFAULT_SETTINGS,
  buildUntrackedFileDiff,
  cleanupWorktree,
  commitWorktreeChanges,
  createActionHandler,
  createDiffHandler,
  createStatusHandler,
  inspectRepositoryWorktrees,
  inspectWorkingTreeDiff,
  isPathWithin,
  mergeOrApplyWorktree,
  normalizeComparePath,
  parseAheadBehind,
  parseGitStatusPorcelainZ,
  parseUnifiedDiff,
  parseWorktreeListPorcelain,
  relativeSubpath,
} from './index.mjs';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function createTempRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-wf-test-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(path.join(dir, 'README.md'), 'hello\n', 'utf8');
  writeFileSync(path.join(dir, 'keep.txt'), 'line1\nline2\n', 'utf8');
  writeFileSync(path.join(dir, 'remove-me.txt'), 'bye\n', 'utf8');
  writeFileSync(path.join(dir, 'old-name.txt'), 'rename body\n', 'utf8');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'init');
  return dir;
}

function addPoolWorktree(repoDir, branchName) {
  const poolDir = path.join(repoDir, '.agents', 'worktrees');
  mkdirSync(poolDir, { recursive: true });
  writeFileSync(path.join(poolDir, '.gitignore'), '*\n', 'utf8');
  const wtPath = path.join(poolDir, branchName);
  git(repoDir, 'worktree', 'add', '-b', branchName, wtPath, 'main');
  return wtPath;
}

function createMockReqRes({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const req = {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      if (body !== null) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    },
  };
  let statusCode = 200;
  let responseBody = '';
  const res = {
    writeHead(code) { statusCode = code; },
    end(chunk) { responseBody += chunk || ''; },
    json() { return JSON.parse(responseBody || '{}'); },
    get status() { return statusCode; },
  };
  return { req, res };
}

test('cross-platform path helpers handle macOS/Linux and Windows paths', () => {
  assert.equal(normalizeComparePath('C:/Users/Dev/Repo/', 'win32'), 'c:\\users\\dev\\repo');
  assert.equal(isPathWithin('C:\\Users\\Dev\\Repo', 'c:/users/dev/repo/.agents/worktrees/dsh-1', 'win32'), true);
  assert.equal(isPathWithin('C:\\Users\\Dev\\Repo', 'C:\\Users\\Dev\\Repo2', 'win32'), false);
  assert.equal(relativeSubpath('C:\\Repo\\.agents\\worktrees', 'c:\\repo\\.agents\\worktrees\\feat/a', 'win32'), 'feat/a');
  assert.equal(isPathWithin('/Users/dev/repo', '/Users/dev/repo/.agents/worktrees/wt1', 'darwin'), true);
  assert.equal(isPathWithin('/Users/dev/repo', '/Users/dev/repo-other', 'darwin'), false);
});

test('git porcelain parsers extract worktrees, dirty counts, untracked paths, and ahead/behind', () => {
  const porcelain = [
    'worktree /repo',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /repo/.agents/worktrees/dsh-abc',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/dsh-abc',
    '',
  ].join('\0');
  const list = parseWorktreeListPorcelain(porcelain);
  assert.equal(list.length, 2);
  assert.equal(list[0].branch, 'main');
  assert.equal(list[1].branch, 'dsh-abc');

  const status = parseGitStatusPorcelainZ('M  a.txt\0 M b.txt\0?? dir/my file.txt\0R  new.txt\0old.txt\0');
  assert.equal(status.staged, 2);
  assert.equal(status.unstaged, 1);
  assert.equal(status.untracked, 1);
  assert.equal(status.total, 4);
  assert.deepEqual(status.untrackedPaths, ['dir/my file.txt']);

  assert.deepEqual(parseAheadBehind('1\t3\n'), { behind: 1, ahead: 3 });
});

test('Config schema defaults defaultWorktree to true', () => {
  assert.equal(DEFAULT_SETTINGS.defaultWorktree, true);
  assert.ok(Config);
});

test('working-tree diff shows staged, unstaged, deleted, renamed, untracked (with spaces & binary) even with 0 commits ahead of main', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-wt-uncommitted');

    // 1. Staged new file
    writeFileSync(path.join(wt, 'staged-new.txt'), 'staged line\n', 'utf8');
    git(wt, 'add', 'staged-new.txt');

    // 2. Staged rename
    git(wt, 'mv', 'old-name.txt', 'renamed-file.txt');

    // 3. Unstaged modification
    writeFileSync(path.join(wt, 'keep.txt'), 'line1\nline2 edited\nline3\n', 'utf8');

    // 4. Unstaged deletion
    unlinkSync(path.join(wt, 'remove-me.txt'));

    // 5. Untracked text file with spaces in name
    writeFileSync(path.join(wt, 'new notes with space.txt'), 'alpha\nbeta\n', 'utf8');

    // 6. Untracked binary file
    writeFileSync(path.join(wt, 'pixel.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));

    // Snapshot git status before calling inspectWorkingTreeDiff to ensure index is NEVER mutated
    const statusBefore = git(wt, 'status', '--porcelain=v1');

    const uncommitted = await inspectWorkingTreeDiff(wt, { scope: 'uncommitted' });
    assert.equal(uncommitted.isGit, true);
    assert.equal(uncommitted.scope, 'uncommitted');
    assert.equal(uncommitted.branchCompare.ahead, 0);
    assert.equal(uncommitted.branchCompare.behind, 0);

    const byPath = new Map(uncommitted.files.map((f) => [f.path, f]));
    assert.equal(byPath.get('staged-new.txt')?.status, 'A');
    assert.equal(byPath.get('staged-new.txt')?.additions, 1);

    assert.equal(byPath.get('renamed-file.txt')?.status, 'R');
    assert.equal(byPath.get('renamed-file.txt')?.oldPath, 'old-name.txt');

    assert.equal(byPath.get('keep.txt')?.status, 'M');
    assert.equal(byPath.get('keep.txt')?.additions, 2);
    assert.equal(byPath.get('keep.txt')?.deletions, 1);

    assert.equal(byPath.get('remove-me.txt')?.status, 'D');
    assert.equal(byPath.get('remove-me.txt')?.deletions, 1);

    assert.equal(byPath.get('new notes with space.txt')?.status, 'U');
    assert.equal(byPath.get('new notes with space.txt')?.additions, 2);
    assert.ok(byPath.get('new notes with space.txt')?.patch.includes('+alpha'));

    assert.equal(byPath.get('pixel.bin')?.status, 'U');
    assert.equal(byPath.get('pixel.bin')?.binary, true);

    // Index must remain untouched
    assert.equal(git(wt, 'status', '--porcelain=v1'), statusBefore);

    // Staged scope: only staged-new.txt and renamed-file.txt
    const staged = await inspectWorkingTreeDiff(wt, { scope: 'staged' });
    const stagedPaths = staged.files.map((f) => f.path).sort();
    assert.deepEqual(stagedPaths, ['renamed-file.txt', 'staged-new.txt']);

    // Unstaged scope: keep.txt, remove-me.txt, and untracked files (not staged-new.txt)
    const unstaged = await inspectWorkingTreeDiff(wt, { scope: 'unstaged' });
    const unstagedPaths = unstaged.files.map((f) => f.path).sort();
    assert.deepEqual(unstagedPaths, ['keep.txt', 'new notes with space.txt', 'pixel.bin', 'remove-me.txt']);

    // Branch compare scope: 0 commits ahead of main -> 0 files (does NOT mix uncommitted edits!)
    const branchDiff = await inspectWorkingTreeDiff(wt, { scope: 'branch' });
    assert.equal(branchDiff.files.length, 0);
    assert.equal(branchDiff.commits.length, 0);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('working-tree diff and branch comparison remain strictly separated when branch has commits ahead of main', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-wt-ahead');

    // Commit a branch-only file
    writeFileSync(path.join(wt, 'committed-feature.js'), 'export const feature = true;\n', 'utf8');
    git(wt, 'add', 'committed-feature.js');
    git(wt, 'commit', '-m', 'feat: add committed feature');

    // Now make an uncommitted edit to a different file
    writeFileSync(path.join(wt, 'wip-uncommitted.txt'), 'still editing\n', 'utf8');

    // Working-tree diff (uncommitted) MUST ONLY show wip-uncommitted.txt, NOT committed-feature.js
    const wtDiff = await inspectWorkingTreeDiff(wt, { scope: 'uncommitted' });
    assert.deepEqual(wtDiff.files.map((f) => f.path), ['wip-uncommitted.txt']);
    assert.equal(wtDiff.branchCompare.ahead, 1);
    assert.equal(wtDiff.branchCompare.available, true);

    // Branch comparison MUST ONLY show committed-feature.js and its commit, NOT wip-uncommitted.txt
    const branchDiff = await inspectWorkingTreeDiff(wt, { scope: 'branch' });
    assert.deepEqual(branchDiff.files.map((f) => f.path), ['committed-feature.js']);
    assert.equal(branchDiff.commits.length, 1);
    assert.equal(branchDiff.commits[0].subject, 'feat: add committed feature');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('parseUnifiedDiff handles paths containing " b/", spaces, Unicode, renames, and binary entries', () => {
  const sample = [
    'diff --git a/foo b/中文 文件.txt b/foo b/中文 文件.txt',
    'index 111..222 100644',
    '--- a/foo b/中文 文件.txt',
    '+++ b/foo b/中文 文件.txt',
    '@@ -1 +1,2 @@',
    ' hi',
    '+world',
    'diff --git a/foo b/old name.txt b/bar b/新 名称.txt',
    'similarity index 100%',
    'rename from foo b/old name.txt',
    'rename to bar b/新 名称.txt',
    'diff --git a/foo b/img b.bin b/foo b/img b.bin',
    'new file mode 100644',
    'Binary files /dev/null and b/foo b/img b.bin differ',
  ].join('\n');
  const parsed = parseUnifiedDiff(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].path, 'foo b/中文 文件.txt');
  assert.equal(parsed[0].oldPath, null);
  assert.equal(parsed[0].additions, 1);
  assert.equal(parsed[1].path, 'bar b/新 名称.txt');
  assert.equal(parsed[1].oldPath, 'foo b/old name.txt');
  assert.equal(parsed[1].status, 'R');
  assert.equal(parsed[2].path, 'foo b/img b.bin');
  assert.equal(parsed[2].status, 'A');
  assert.equal(parsed[2].binary, true);
});

test('working-tree diff handles paths containing " b/" and Chinese characters in real git repo', async () => {
  const repo = createTempRepo();
  try {
    mkdirSync(path.join(repo, 'foo b'), { recursive: true });
    writeFileSync(path.join(repo, 'foo b', '中文 文件.txt'), '第一行\n', 'utf8');
    writeFileSync(path.join(repo, 'foo b', 'old b.txt'), 'move me\n', 'utf8');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'add special path files');

    writeFileSync(path.join(repo, 'foo b', '中文 文件.txt'), '第一行\n第二行\n', 'utf8');
    mkdirSync(path.join(repo, 'bar b'), { recursive: true });
    git(repo, 'mv', 'foo b/old b.txt', 'bar b/新 b 文件.txt');

    const diff = await inspectWorkingTreeDiff(repo, { scope: 'uncommitted' });
    const byPath = new Map(diff.files.map((f) => [f.path, f]));
    assert.equal(byPath.get('foo b/中文 文件.txt')?.status, 'M');
    assert.equal(byPath.get('foo b/中文 文件.txt')?.additions, 1);
    assert.equal(byPath.get('bar b/新 b 文件.txt')?.status, 'R');
    assert.equal(byPath.get('bar b/新 b 文件.txt')?.oldPath, 'foo b/old b.txt');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('untracked symlink never leaks external file contents and FIFO/special files never block', async () => {
  const repo = createTempRepo();
  const outsideDir = mkdtempSync(path.join(tmpdir(), 'dsh-wf-outside-'));
  try {
    const secretFile = path.join(outsideDir, 'secret.txt');
    writeFileSync(secretFile, 'TOP_SECRET_OUTSIDE_CONTENT_12345\n', 'utf8');

    // Create untracked symlink pointing outside the repo
    symlinkSync(secretFile, path.join(repo, 'leak-link.txt'));

    // Create an untracked FIFO on POSIX to verify non-regular files do not block
    let createdFifo = false;
    if (process.platform !== 'win32') {
      try {
        execFileSync('mkfifo', [path.join(repo, 'named-pipe')]);
        createdFifo = true;
      } catch { /* ignore if mkfifo unavailable */ }
    }

    const diff = await inspectWorkingTreeDiff(repo, { scope: 'uncommitted' });
    const linkEntry = diff.files.find((f) => f.path === 'leak-link.txt');
    assert.ok(linkEntry, 'Symlink entry present');
    assert.equal(linkEntry.symlink, true);
    assert.equal(linkEntry.patch.includes('TOP_SECRET_OUTSIDE_CONTENT_12345'), false, 'External secret content must never be read');
    assert.ok(linkEntry.patch.includes(secretFile), 'Only link target text is shown');

    if (createdFifo) {
      const fifoEntry = buildUntrackedFileDiff(repo, 'named-pipe');
      assert.ok(fifoEntry, 'FIFO entry safely handled without blocking');
      assert.equal(fifoEntry.special, true);
      assert.equal(fifoEntry.patch, '');
    }
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('inspectRepositoryWorktrees reports non-git, main dirty, pool worktrees, and ahead count', async () => {
  const nonGit = mkdtempSync(path.join(tmpdir(), 'dsh-wf-nongit-'));
  try {
    const res = await inspectRepositoryWorktrees(nonGit);
    assert.equal(res.isGit, false);
  } finally {
    rmSync(nonGit, { recursive: true, force: true });
  }

  const repo = createTempRepo();
  try {
    writeFileSync(path.join(repo, 'README.md'), 'dirty main\n', 'utf8');
    writeFileSync(path.join(repo, 'untracked.txt'), 'u\n', 'utf8');
    const wt = addPoolWorktree(repo, 'dsh-feature-1');
    writeFileSync(path.join(wt, 'feat.txt'), 'feat\n', 'utf8');
    git(wt, 'add', 'feat.txt');
    git(wt, 'commit', '-m', 'add feat');
    writeFileSync(path.join(wt, 'wip.txt'), 'wip\n', 'utf8');

    const inspected = await inspectRepositoryWorktrees(wt, {
      sessions: [{ id: 's1', title: 'Task 1', cwd: wt, running: false }],
    });
    assert.equal(inspected.isGit, true);
    assert.equal(inspected.main.dirty.total, 2);
    assert.equal(inspected.current.isMain, false);
    assert.equal(inspected.current.inPool, true);
    assert.equal(inspected.current.branch, 'dsh-feature-1');
    assert.equal(inspected.current.ahead, 1);
    assert.equal(inspected.current.dirty.untracked, 1);
    assert.equal(inspected.current.linkedSessions.length, 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('commit, merge into clean main, and cleanup remove worktree and branch', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-merge-ok');
    writeFileSync(path.join(wt, 'feature.js'), 'export const x = 1;\n', 'utf8');

    const committed = await commitWorktreeChanges(wt, 'feat: add feature.js');
    assert.equal(committed.ok, true);

    const merged = await mergeOrApplyWorktree({
      mainRoot: repo,
      worktreePath: wt,
      worktreeBranch: 'dsh-merge-ok',
      targetBranch: 'main',
      mode: 'merge',
    });
    assert.equal(merged.ok, true);
    assert.equal(readFileSync(path.join(repo, 'feature.js'), 'utf8'), 'export const x = 1;\n');

    const cleaned = await cleanupWorktree({
      mainRoot: repo,
      mainBranch: 'main',
      worktreePath: wt,
      branch: 'dsh-merge-ok',
      force: false,
      deleteBranch: true,
    });
    assert.equal(cleaned.ok, true);
    assert.equal(cleaned.branchDeleted, true);
    assert.equal(existsSync(wt), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('merge guards against dirty main checkout and aborts cleanly on conflict', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-conflict');
    writeFileSync(path.join(wt, 'README.md'), 'from worktree\n', 'utf8');
    git(wt, 'add', 'README.md');
    git(wt, 'commit', '-m', 'wt edit');

    // 1. Main checkout dirty guard
    writeFileSync(path.join(repo, 'temp.txt'), 'dirty\n', 'utf8');
    const dirtyRes = await mergeOrApplyWorktree({
      mainRoot: repo,
      worktreePath: wt,
      worktreeBranch: 'dsh-conflict',
      targetBranch: 'main',
      mode: 'merge',
    });
    assert.equal(dirtyRes.ok, false);
    assert.equal(dirtyRes.code, 'main-dirty');
    assert.equal(existsSync(path.join(repo, 'temp.txt')), true);
    rmSync(path.join(repo, 'temp.txt'));

    // 2. Conflicting commit on main -> merge aborts and keeps main clean
    writeFileSync(path.join(repo, 'README.md'), 'from main\n', 'utf8');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-m', 'main edit');

    const conflictRes = await mergeOrApplyWorktree({
      mainRoot: repo,
      worktreePath: wt,
      worktreeBranch: 'dsh-conflict',
      targetBranch: 'main',
      mode: 'merge',
    });
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.code, 'merge-conflict');
    assert.deepEqual(conflictRes.conflicts, ['README.md']);
    assert.equal(readFileSync(path.join(repo, 'README.md'), 'utf8'), 'from main\n');
    const mainStatus = git(repo, 'status', '--porcelain');
    assert.equal(mainStatus.trim(), '');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('apply mode applies worktree diff cleanly to main checkout', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-apply');
    writeFileSync(path.join(wt, 'README.md'), 'hello\napplied line\n', 'utf8');
    git(wt, 'add', 'README.md');
    git(wt, 'commit', '-m', 'apply change');

    const applied = await mergeOrApplyWorktree({
      mainRoot: repo,
      worktreePath: wt,
      worktreeBranch: 'dsh-apply',
      targetBranch: 'main',
      mode: 'apply',
    });
    assert.equal(applied.ok, true);
    assert.equal(readFileSync(path.join(repo, 'README.md'), 'utf8'), 'hello\napplied line\n');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('cleanup requires explicit force confirmation for dirty/untracked or unmerged worktrees', async () => {
  const repo = createTempRepo();
  try {
    const wt = addPoolWorktree(repo, 'dsh-dirty-wt');
    writeFileSync(path.join(wt, 'scratch.log'), 'untracked\n', 'utf8');

    const blocked = await cleanupWorktree({
      mainRoot: repo,
      mainBranch: 'main',
      worktreePath: wt,
      branch: 'dsh-dirty-wt',
      force: false,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'confirm-required');
    assert.equal(blocked.dirty.untracked, 1);
    assert.equal(existsSync(wt), true);

    const forced = await cleanupWorktree({
      mainRoot: repo,
      mainBranch: 'main',
      worktreePath: wt,
      branch: 'dsh-dirty-wt',
      force: true,
      deleteBranch: true,
    });
    assert.equal(forced.ok, true);
    assert.equal(existsSync(wt), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('HTTP handlers enforce owner auth, serve working-tree diff, and block actions while session is running', async () => {
  const repo = createTempRepo();
  try {
    writeFileSync(path.join(repo, 'README.md'), 'hello updated\n', 'utf8');
    let cwd = repo;
    const session = { id: 'sess-1', header: { cwd, title: 'S1' } };
    const agent = { status: 'running', session };
    const ctx = {
      sessions: new Map([['sess-1', session]]),
      agents: new Map([['sess-1', agent]]),
      workingDirectory: { get: () => cwd, set: async (_a, next) => { cwd = next; return next; } },
    };

    const statusHandler = createStatusHandler(ctx);
    const s1 = createMockReqRes({ method: 'GET', url: `${API_STATUS_PATH}?sessionId=sess-1` });
    await statusHandler(s1.req, s1.res, { principal: { kind: 'guest' } });
    assert.equal(s1.res.status, 403);

    const s2 = createMockReqRes({ method: 'GET', url: `${API_STATUS_PATH}?sessionId=sess-1` });
    await statusHandler(s2.req, s2.res, { principal: { kind: 'owner' } });
    assert.equal(s2.res.status, 200);
    assert.equal(s2.res.json().isGit, true);
    assert.equal(s2.res.json().running, true);

    const diffHandler = createDiffHandler(ctx);
    const d1 = createMockReqRes({ method: 'GET', url: `${API_DIFF_PATH}?sessionId=sess-1&scope=uncommitted` });
    await diffHandler(d1.req, d1.res, { principal: { kind: 'guest' } });
    assert.equal(d1.res.status, 403);

    const d2 = createMockReqRes({ method: 'GET', url: `${API_DIFF_PATH}?sessionId=sess-1&scope=uncommitted` });
    await diffHandler(d2.req, d2.res, { principal: { kind: 'owner' } });
    assert.equal(d2.res.status, 200);
    assert.equal(d2.res.json().scope, 'uncommitted');
    assert.deepEqual(d2.res.json().files.map((f) => f.path), ['README.md']);

    const actionHandler = createActionHandler(ctx);
    const a1 = createMockReqRes({
      method: 'POST',
      url: API_ACTION_PATH,
      headers: { 'content-type': 'application/json' },
      body: { action: 'create', sessionId: 'sess-1' },
    });
    await actionHandler(a1.req, a1.res, { principal: { kind: 'owner' } });
    assert.equal(a1.res.status, 409);
    assert.equal(a1.res.json().code, 'session-running');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('client.js registers Codex-aligned composer dock and right-sidebar changes tab without header/hero clutter', async () => {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  let loaded = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          loaded = spec;
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    },
    globalThis: {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.equal(loaded.id, 'dsh-plugin-worktree-flow');

  const fakeRequire = (id) => {
    if (id === 'react') {
      return {
        createElement: () => null,
        createContext: (v) => ({ Provider: () => null, _default: v }),
        Fragment: 'Fragment',
        useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
        useEffect: () => {},
        useLayoutEffect: () => {},
        useMemo: (fn) => fn(),
        useRef: () => ({ current: null }),
        useContext: () => null,
        useSyncExternalStore: (_sub, get) => get(),
      };
    }
    if (id === '@deepseek-ai/dsh-client-store') {
      return {
        createSnapshotStore: (init) => {
          let val = init;
          const listeners = new Set();
          return {
            getSnapshot: () => val,
            setState: (fn) => { val = typeof fn === 'function' ? fn(val) : fn; listeners.forEach((l) => l()); },
            subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
          };
        },
      };
    }
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') return {};
    throw new Error(`unexpected require: ${id}`);
  };

  const mod = loaded.factory(fakeRequire);
  assert.equal(mod.__internal.zh['changes.tabTitle'], '变更');
  assert.equal(mod.__internal.en['changes.tabTitle'], 'Changes');
  assert.equal(mod.__internal.formatChangesAddress('s/1'), 'dsh-resource://worktree-flow-changes/s%2F1');
  assert.equal(mod.__internal.parseChangesAddress('dsh-resource://worktree-flow-changes/s%2F1'), 's/1');

  const registeredSlots = [];
  const registeredTabs = [];
  const openedResources = [];
  const fetchedUrls = [];
  sandbox.fetch = async (url) => {
    fetchedUrls.push(String(url));
    return { ok: true, status: 200, json: async () => ({ ok: true, isGit: true, files: [] }) };
  };

  let statusSnap = { status: 'running' };
  const statusListeners = new Set();
  const ctx = {
    effect: (fn) => fn?.(),
    locale: { register: () => () => {}, bind: () => (k) => k },
    configForms: { get: () => ({ getSnapshot: () => ({ values: { defaultWorktree: true } }) }) },
    shortcuts: { register: () => () => {} },
    sessions: { get: () => ({ getSnapshot: () => ({ empty: true, cwd: '/tmp/repo' }) }) },
    uiSession: {
      adapter: { current: { subscribe: () => () => {}, getSnapshot: () => ({ key: 'sess-42' }) } },
      sessionStatus: {
        for: () => ({
          getSnapshot: () => statusSnap,
          subscribe: (fn) => { statusListeners.add(fn); return () => statusListeners.delete(fn); },
        }),
      },
    },
    sidebarRight: { openResourceIn: (sid, addr) => openedResources.push({ sid, addr }) },
    sidebarRightTabs: { register: (def) => { registeredTabs.push(def); return () => {}; } },
    slots: {
      inject: (_name, fn) => fn?.(),
      register: (meta) => { registeredSlots.push(meta.name); return () => {}; },
    },
  };

  mod.apply(ctx);

  assert.ok(registeredSlots.includes('conversation.composer.dock'));
  assert.ok(registeredSlots.includes('sidebar.right.pane.tab'));
  assert.ok(registeredSlots.includes('sidebar.right.pane.tab.title'));
  assert.ok(registeredSlots.includes('settings.general.item'));
  assert.ok(registeredSlots.includes('shell.overlay'));
  // Must NOT clutter header, hero, or input dock
  assert.equal(registeredSlots.includes('conversation.session.header.utilities'), false);
  assert.equal(registeredSlots.includes('conversation.hero.options'), false);
  assert.equal(registeredSlots.includes('conversation.input.dock'), false);

  assert.equal(registeredTabs.length, 1);
  assert.equal(registeredTabs[0].id, mod.__internal.CHANGES_TAB_ID);

  // Transition running -> idle triggers status refresh (and never loops on idle -> idle)
  const beforeTransition = fetchedUrls.length;
  statusSnap = { status: 'idle' };
  statusListeners.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 10));
  const afterIdle = fetchedUrls.length;
  assert.ok(afterIdle > beforeTransition, 'running -> idle refreshes status');
  statusListeners.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchedUrls.length, afterIdle, 'idle -> idle does not re-trigger refresh');

  // Verify openChanges opens our working-tree changes resource with the requested scope
  const ctrl = mod.__internal.createWorktreeController(ctx, (k) => k);
  ctrl.openChanges('sess-42', 'uncommitted');
  assert.equal(ctrl.store.getSnapshot().scopeBySession['sess-42'], 'uncommitted');
  assert.deepEqual(openedResources, [{ sid: 'sess-42', addr: 'dsh-resource://worktree-flow-changes/sess-42' }]);

  ctrl.openChanges('sess-42', 'branch');
  assert.equal(ctrl.store.getSnapshot().scopeBySession['sess-42'], 'branch');
});
