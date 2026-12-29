// Host entry for dsh-plugin-worktree-flow.
// Codex-aligned Git worktree workflow & working-tree diff layer on top of DSH Forge.
import { execFile } from 'node:child_process';
import { closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const name = 'worktree-flow';
export const inject = [];
export const SETTINGS_NAMESPACE = 'worktree-flow';
export const API_STATUS_PATH = '/api/worktree-flow/status';
export const API_DIFF_PATH = '/api/worktree-flow/diff';
export const API_ACTION_PATH = '/api/worktree-flow/action';
export const DEFAULT_WORKTREE_DIR = '.agents/worktrees';
export const DEFAULT_SETTINGS = Object.freeze({
  defaultWorktree: true,
});

const EMPTY_TREE_HASH = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_BODY_BYTES = 32 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const MAX_UNTRACKED_FILE_BYTES = 256 * 1024;
const MAX_UNTRACKED_FILES = 100;
const BINARY_PROBE_BYTES = 8000;
const DIFF_BASE_ARGS = Object.freeze([
  '-c', 'core.quotePath=false',
  'diff',
  '--no-ext-diff',
  '--no-textconv',
  '--submodule=short',
  '--ignore-submodules=dirty',
  '--no-color',
  '-M',
  '--src-prefix=a/',
  '--dst-prefix=b/',
]);

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.boolean === 'function' &&
    typeof z.boolean().volatile === 'function',
  );
}

async function loadSchemastery() {
  try {
    const mod = await import('@deepseek-ai/schemastery');
    if (isCompatibleSchemastery(mod?.default)) return mod.default;
  } catch { /* fall through */ }
  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    const candidates = [hostEntry];
    try {
      const real = realpathSync(hostEntry);
      if (real !== hostEntry) candidates.unshift(real);
    } catch { /* ignore */ }
    for (const entry of candidates) {
      try {
        const resolved = createRequire(entry).resolve('@deepseek-ai/schemastery');
        const mod = await import(pathToFileURL(resolved).href);
        if (isCompatibleSchemastery(mod?.default)) return mod.default;
      } catch { /* fall through */ }
    }
  }
  return null;
}

export function createConfigSchema(z) {
  if (isCompatibleSchemastery(z)) {
    return z.object({
      defaultWorktree: z.boolean().default(DEFAULT_SETTINGS.defaultWorktree).volatile(),
    });
  }
  const meta = { default: DEFAULT_SETTINGS.defaultWorktree, volatile: true };
  const boolJson = () => ({ type: 'boolean', meta: { ...meta } });
  const schema = (input = {}) => ({
    ...(input && typeof input === 'object' ? input : {}),
    defaultWorktree: typeof input?.defaultWorktree === 'boolean' ? input.defaultWorktree : DEFAULT_SETTINGS.defaultWorktree,
  });
  schema.type = 'object';
  schema.meta = {};
  schema.dict = { defaultWorktree: { type: 'boolean', meta, toJSON: boolJson } };
  schema.toJSON = () => ({ type: 'object', meta: {}, dict: { defaultWorktree: boolJson() } });
  return schema;
}

export const Config = createConfigSchema(await loadSchemastery());

// --- Cross-platform path & Git parsing helpers ---

export function normalizeComparePath(rawPath, platform = process.platform) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '';
  let value = rawPath.trim();
  if (platform === 'win32') {
    value = value.replace(/\//g, '\\').replace(/\\+$/, '');
    if (/^[A-Za-z]:$/.test(value)) value += '\\';
    return value.toLowerCase();
  }
  value = value.replace(/\/+$/, '');
  return value || '/';
}

export function safeRealpath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return '';
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export function isPathWithin(rootPath, candidatePath, platform = process.platform) {
  const root = normalizeComparePath(rootPath, platform);
  const candidate = normalizeComparePath(candidatePath, platform);
  if (!root || !candidate) return false;
  if (root === candidate) return true;
  const sep = platform === 'win32' ? '\\' : '/';
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  return candidate.startsWith(prefix);
}

export function relativeSubpath(rootPath, candidatePath, platform = process.platform) {
  if (!isPathWithin(rootPath, candidatePath, platform)) return null;
  const root = normalizeComparePath(rootPath, platform);
  const candidate = normalizeComparePath(candidatePath, platform);
  if (root === candidate) return '';
  const sep = platform === 'win32' ? '\\' : '/';
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  const rawTrimmed = candidatePath.trim().replace(/[\\/]+$/, '');
  const sliceLen = prefix.length;
  const rawRel = rawTrimmed.length >= sliceLen ? rawTrimmed.slice(sliceLen) : candidate.slice(sliceLen);
  return rawRel.replace(/\\/g, '/');
}

export function parseWorktreeListPorcelain(stdout) {
  const entries = [];
  if (typeof stdout !== 'string' || !stdout) return entries;
  const tokens = stdout.split('\0');
  let current = null;
  for (const token of tokens) {
    if (!token) {
      if (current) {
        entries.push(current);
        current = null;
      }
      continue;
    }
    if (token.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = {
        path: token.slice('worktree '.length),
        head: null,
        branch: null,
        detached: false,
        bare: false,
        locked: false,
        prunable: false,
      };
    } else if (current) {
      if (token.startsWith('HEAD ')) current.head = token.slice('HEAD '.length);
      else if (token.startsWith('branch refs/heads/')) current.branch = token.slice('branch refs/heads/'.length);
      else if (token.startsWith('branch ')) current.branch = token.slice('branch '.length);
      else if (token === 'detached') current.detached = true;
      else if (token === 'bare') current.bare = true;
      else if (token === 'locked' || token.startsWith('locked ')) current.locked = true;
      else if (token === 'prunable' || token.startsWith('prunable ')) current.prunable = true;
    }
  }
  if (current) entries.push(current);
  return entries;
}

export function parseGitStatusPorcelainZ(stdout) {
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  const untrackedPaths = [];
  if (typeof stdout !== 'string' || !stdout) {
    return { staged: 0, unstaged: 0, untracked: 0, total: 0, untrackedPaths };
  }
  const tokens = stdout.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    if (x === '?' && y === '?') {
      untracked += 1;
      if (filePath) untrackedPaths.push(filePath);
    } else if (x === '!' && y === '!') {
      continue;
    } else {
      if (x !== ' ' && x !== '?') staged += 1;
      if (y !== ' ' && y !== '?') unstaged += 1;
      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') i += 1;
    }
  }
  return { staged, unstaged, untracked, total: staged + unstaged + untracked, untrackedPaths };
}

export function parseAheadBehind(stdout) {
  const parts = String(stdout || '').trim().split(/\s+/);
  if (parts.length < 2) return { behind: 0, ahead: 0 };
  const behind = Number.parseInt(parts[0], 10);
  const ahead = Number.parseInt(parts[1], 10);
  return {
    behind: Number.isFinite(behind) && behind >= 0 ? behind : 0,
    ahead: Number.isFinite(ahead) && ahead >= 0 ? ahead : 0,
  };
}

function parseDiffGitHeaderPaths(rest) {
  // Handle quoted form: "a/..." "b/..."
  if (rest.startsWith('"a/')) {
    const m = rest.match(/^"a\/((?:[^"\\]|\\.)*)" "b\/((?:[^"\\]|\\.)*)"$/);
    if (m) {
      const unescape = (s) => s.replace(/\\(["\\])/g, '$1');
      return { oldPath: unescape(m[1]), newPath: unescape(m[2]) };
    }
  }
  // Exact symmetric check for unquoted `a/<P> b/<P>` — immune to ` b/` inside <P>
  if (rest.startsWith('a/') && (rest.length - 1) % 2 === 0) {
    const mid = (rest.length - 1) / 2;
    if (rest[mid] === ' ' && rest.slice(mid + 1, mid + 3) === 'b/') {
      const left = rest.slice(2, mid);
      const right = rest.slice(mid + 3);
      if (left === right) return { oldPath: left, newPath: right };
    }
  }
  // Fallback for asymmetric headers (rename/copy headers below will override with exact paths)
  const sepIdx = rest.lastIndexOf(' b/');
  if (rest.startsWith('a/') && sepIdx !== -1) {
    return { oldPath: rest.slice(2, sepIdx), newPath: rest.slice(sepIdx + 3) };
  }
  const parts = rest.split(' ');
  return {
    oldPath: (parts[0] || '').replace(/^a\//, ''),
    newPath: (parts[parts.length - 1] || '').replace(/^b\//, ''),
  };
}

export function parseUnifiedDiff(diffText) {
  if (typeof diffText !== 'string' || !diffText.trim()) return [];
  const lines = diffText.split(/\r?\n/);
  const files = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    while (current.patchLines.length > 0 && current.patchLines[current.patchLines.length - 1] === '') {
      current.patchLines.pop();
    }
    files.push({
      path: current.path,
      oldPath: current.oldPath && current.oldPath !== current.path ? current.oldPath : null,
      status: current.status,
      binary: current.binary,
      oversized: false,
      symlink: false,
      special: false,
      additions: current.additions,
      deletions: current.deletions,
      patch: current.patchLines.join('\n'),
    });
    current = null;
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flush();
      const rest = line.slice('diff --git '.length);
      const { oldPath, newPath } = parseDiffGitHeaderPaths(rest);
      current = {
        path: newPath || oldPath,
        oldPath: oldPath || null,
        status: 'M',
        binary: false,
        additions: 0,
        deletions: 0,
        inHunk: false,
        patchLines: [],
      };
      continue;
    }
    if (!current) continue;

    if (!current.inHunk) {
      if (line.startsWith('new file mode ')) {
        current.status = 'A';
      } else if (line.startsWith('deleted file mode ')) {
        current.status = 'D';
      } else if (line.startsWith('rename from ')) {
        current.status = 'R';
        current.oldPath = line.slice('rename from '.length);
      } else if (line.startsWith('rename to ')) {
        current.status = 'R';
        current.path = line.slice('rename to '.length);
      } else if (line.startsWith('copy from ')) {
        current.status = 'C';
        current.oldPath = line.slice('copy from '.length);
      } else if (line.startsWith('copy to ')) {
        current.status = 'C';
        current.path = line.slice('copy to '.length);
      } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
        current.binary = true;
        const mNew = line.match(/^Binary files \/dev\/null and b\/(.+) differ$/);
        const mDel = line.match(/^Binary files a\/(.+) and \/dev\/null differ$/);
        if (mNew) current.path = mNew[1];
        else if (mDel) { current.oldPath = mDel[1]; current.path = mDel[1]; }
      } else if (line.startsWith('--- a/')) {
        current.oldPath = line.slice('--- a/'.length).replace(/\t$/, '');
      } else if (line.startsWith('+++ b/')) {
        current.path = line.slice('+++ b/'.length).replace(/\t$/, '');
      } else if (line.startsWith('@@ ')) {
        current.inHunk = true;
        current.patchLines.push(line);
      }
      continue;
    }

    current.patchLines.push(line);
    if (line.startsWith('+') && !line.startsWith('+++ ')) {
      current.additions += 1;
    } else if (line.startsWith('-') && !line.startsWith('--- ')) {
      current.deletions += 1;
    }
  }
  flush();
  return files;
}

export function buildUntrackedFileDiff(worktreeRoot, relPath) {
  const fullPath = path.join(worktreeRoot, relPath);
  const base = {
    path: relPath,
    oldPath: null,
    status: 'U',
    binary: false,
    oversized: false,
    symlink: false,
    special: false,
    additions: 0,
    deletions: 0,
    patch: '',
  };
  let stat;
  try {
    stat = lstatSync(fullPath);
  } catch {
    return base;
  }
  if (stat.isDirectory()) return null;
  if (stat.isSymbolicLink()) {
    let target = '';
    try {
      target = readlinkSync(fullPath, 'utf8');
    } catch { /* ignore */ }
    return {
      ...base,
      symlink: true,
      additions: target ? 1 : 0,
      patch: target ? `@@ -0,0 +1,1 @@\n+${target}` : '',
    };
  }
  if (!stat.isFile()) {
    return { ...base, special: true };
  }
  if (stat.size > MAX_UNTRACKED_FILE_BYTES) {
    return { ...base, oversized: true };
  }
  let buf;
  let fd;
  try {
    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
    fd = openSync(fullPath, flags);
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      return { ...base, special: true };
    }
    if (fdStat.size > MAX_UNTRACKED_FILE_BYTES) {
      return { ...base, oversized: true };
    }
    buf = readFileSync(fd);
  } catch {
    return { ...base, special: true };
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
  const probeLen = Math.min(buf.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < probeLen; i += 1) {
    if (buf[i] === 0) return { ...base, binary: true };
  }
  if (buf.length === 0) {
    return { ...base, patch: '@@ -0,0 +0,0 @@' };
  }
  const text = buf.toString('utf8');
  const rawLines = text.split(/\r?\n/);
  const endsWithNewline = text.endsWith('\n');
  const contentLines = endsWithNewline ? rawLines.slice(0, -1) : rawLines;
  const patchLines = [`@@ -0,0 +1,${contentLines.length} @@`];
  for (const line of contentLines) patchLines.push(`+${line}`);
  if (!endsWithNewline) patchLines.push('\\ No newline at end of file');
  return {
    ...base,
    additions: contentLines.length,
    patch: patchLines.join('\n'),
  };
}

export function defaultRunGit(cwd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
      {
        cwd,
        timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(options.env || {}) },
      },
      (error, stdout, stderr) => {
        const exitCode = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        const allowed = options.allowedExitCodes ?? [0];
        if (allowed.includes(exitCode)) {
          resolve({ exitCode, stdout: stdout ?? '', stderr: stderr ?? '' });
        } else {
          const msg = (stderr || stdout || error?.message || `git ${args[0]} failed`).trim();
          const err = new Error(msg);
          err.exitCode = exitCode;
          err.stdout = stdout ?? '';
          err.stderr = stderr ?? '';
          reject(err);
        }
      },
    );
  });
}

// --- Core Git workflow & diff operations (testable without Cordis) ---

export async function inspectRepositoryWorktrees(cwd, options = {}) {
  const runGit = options.runGit || defaultRunGit;
  const platform = options.platform || process.platform;
  const poolRelativeDir = options.poolDir || DEFAULT_WORKTREE_DIR;
  const sessionList = Array.isArray(options.sessions) ? options.sessions : [];

  if (!cwd || !existsSync(cwd)) {
    return { isGit: false, reason: 'missing-cwd' };
  }

  const top = await runGit(cwd, ['rev-parse', '--show-toplevel'], { allowedExitCodes: [0, 128] });
  if (top.exitCode !== 0 || !top.stdout.trim()) {
    return { isGit: false, reason: 'not-git' };
  }

  const currentTop = safeRealpath(top.stdout.trim());
  const listed = await runGit(currentTop, ['worktree', 'list', '--porcelain', '-z']);
  const rawEntries = parseWorktreeListPorcelain(listed.stdout);
  if (rawEntries.length === 0) {
    return { isGit: false, reason: 'no-worktrees' };
  }

  const mainEntry = rawEntries[0];
  const mainRoot = safeRealpath(mainEntry.path);
  const mainBranch = mainEntry.branch || null;
  const poolRoot = path.resolve(mainRoot, poolRelativeDir);
  const currentRealCwd = safeRealpath(cwd);

  const worktrees = [];
  for (let i = 0; i < rawEntries.length; i += 1) {
    const entry = rawEntries[i];
    const resolvedPath = safeRealpath(entry.path);
    const isMain = i === 0;
    const inPool = !isMain && isPathWithin(poolRoot, resolvedPath, platform);
    const relPoolName = inPool ? relativeSubpath(poolRoot, resolvedPath, platform) : null;
    const isCurrent = isPathWithin(resolvedPath, currentRealCwd, platform) &&
      (!isMain || !rawEntries.slice(1).some((other) => isPathWithin(safeRealpath(other.path), currentRealCwd, platform)));

    let dirty = { staged: 0, unstaged: 0, untracked: 0, total: 0 };
    let ahead = 0;
    let behind = 0;
    const dirExists = existsSync(resolvedPath);

    if (dirExists && !entry.bare) {
      const st = await runGit(resolvedPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'], {
        allowedExitCodes: [0, 128],
      });
      if (st.exitCode === 0) {
        const parsed = parseGitStatusPorcelainZ(st.stdout);
        dirty = { staged: parsed.staged, unstaged: parsed.unstaged, untracked: parsed.untracked, total: parsed.total };
      }

      if (!isMain && mainBranch && entry.head) {
        const rev = await runGit(resolvedPath, ['rev-list', '--left-right', '--count', `${mainBranch}...HEAD`], {
          allowedExitCodes: [0, 128],
        });
        if (rev.exitCode === 0) {
          const counts = parseAheadBehind(rev.stdout);
          ahead = counts.ahead;
          behind = counts.behind;
        }
      }
    }

    const linkedSessions = [];
    for (const s of sessionList) {
      if (!s?.cwd) continue;
      const sCwd = safeRealpath(s.cwd);
      const matches = isPathWithin(resolvedPath, sCwd, platform) &&
        (!isMain || !rawEntries.slice(1).some((other) => isPathWithin(safeRealpath(other.path), sCwd, platform)));
      if (matches) {
        linkedSessions.push({
          id: s.id,
          title: s.title || s.id,
          running: Boolean(s.running),
        });
      }
    }

    worktrees.push({
      path: resolvedPath,
      name: isMain ? path.basename(resolvedPath) : (relPoolName || path.basename(resolvedPath)),
      poolName: relPoolName,
      branch: entry.branch,
      head: entry.head ? entry.head.slice(0, 7) : null,
      detached: entry.detached,
      locked: entry.locked,
      prunable: entry.prunable || !dirExists,
      exists: dirExists,
      isMain,
      inPool,
      isCurrent,
      dirty,
      ahead,
      behind,
      linkedSessions,
    });
  }

  const current = worktrees.find((w) => w.isCurrent) || worktrees[0];
  const main = worktrees[0];

  return {
    isGit: true,
    mainRoot,
    mainBranch,
    poolRoot,
    current,
    main,
    worktrees,
  };
}

export async function inspectWorkingTreeDiff(cwd, options = {}) {
  const runGit = options.runGit || defaultRunGit;
  const platform = options.platform || process.platform;
  const poolDir = options.poolDir || DEFAULT_WORKTREE_DIR;
  const requestedScope = options.scope;
  const scope = ['uncommitted', 'unstaged', 'staged', 'branch'].includes(requestedScope)
    ? requestedScope
    : 'uncommitted';

  const repo = await inspectRepositoryWorktrees(cwd, { runGit, platform, poolDir });
  if (!repo.isGit) {
    return { isGit: false, reason: repo.reason || 'not-git' };
  }

  const worktreeRoot = repo.current.path;
  const headCheck = await runGit(worktreeRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowedExitCodes: [0, 1] });
  const hasHead = headCheck.exitCode === 0 && Boolean(headCheck.stdout.trim());
  const headBase = hasHead ? 'HEAD' : EMPTY_TREE_HASH;

  const stRes = await runGit(worktreeRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'], {
    allowedExitCodes: [0, 128],
  });
  const parsedStatus = stRes.exitCode === 0
    ? parseGitStatusPorcelainZ(stRes.stdout)
    : { staged: 0, unstaged: 0, untracked: 0, total: 0, untrackedPaths: [] };
  const workingTree = {
    staged: parsedStatus.staged,
    unstaged: parsedStatus.unstaged,
    untracked: parsedStatus.untracked,
    total: parsedStatus.total,
  };

  let mergeBase = null;
  const baseBranch = repo.mainBranch;
  if (!repo.current.isMain && baseBranch && hasHead) {
    const mb = await runGit(worktreeRoot, ['merge-base', baseBranch, 'HEAD'], { allowedExitCodes: [0, 1] });
    if (mb.exitCode === 0 && mb.stdout.trim()) mergeBase = mb.stdout.trim();
  }
  const branchCompare = {
    baseBranch,
    mergeBase,
    ahead: repo.current.ahead || 0,
    behind: repo.current.behind || 0,
    available: Boolean(!repo.current.isMain && baseBranch && mergeBase),
  };

  let files = [];
  let commits = [];
  let truncated = false;

  if (scope === 'uncommitted') {
    const diffRes = await runGit(worktreeRoot, [...DIFF_BASE_ARGS, headBase]);
    files = parseUnifiedDiff(diffRes.stdout);
    const untrackedList = parsedStatus.untrackedPaths.slice(0, MAX_UNTRACKED_FILES);
    if (parsedStatus.untrackedPaths.length > MAX_UNTRACKED_FILES) truncated = true;
    for (const relPath of untrackedList) {
      const entry = buildUntrackedFileDiff(worktreeRoot, relPath);
      if (entry) files.push(entry);
    }
  } else if (scope === 'unstaged') {
    const diffRes = await runGit(worktreeRoot, [...DIFF_BASE_ARGS]);
    files = parseUnifiedDiff(diffRes.stdout);
    const untrackedList = parsedStatus.untrackedPaths.slice(0, MAX_UNTRACKED_FILES);
    if (parsedStatus.untrackedPaths.length > MAX_UNTRACKED_FILES) truncated = true;
    for (const relPath of untrackedList) {
      const entry = buildUntrackedFileDiff(worktreeRoot, relPath);
      if (entry) files.push(entry);
    }
  } else if (scope === 'staged') {
    const diffRes = await runGit(worktreeRoot, [...DIFF_BASE_ARGS, '--cached', headBase]);
    files = parseUnifiedDiff(diffRes.stdout);
  } else if (scope === 'branch') {
    if (branchCompare.available && mergeBase) {
      const diffRes = await runGit(worktreeRoot, [...DIFF_BASE_ARGS, `${mergeBase}..HEAD`]);
      files = parseUnifiedDiff(diffRes.stdout);
      const logRes = await runGit(worktreeRoot, ['log', '--format=%H%x00%h%x00%s%x00%ar', '-n', '50', `${mergeBase}..HEAD`], {
        allowedExitCodes: [0, 128],
      });
      if (logRes.exitCode === 0 && logRes.stdout.trim()) {
        commits = logRes.stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const [hash, shortHash, subject, relativeDate] = line.split('\0');
            return { hash, shortHash, subject, relativeDate };
          });
      }
    }
  }

  let additions = 0;
  let deletions = 0;
  for (const f of files) {
    additions += f.additions || 0;
    deletions += f.deletions || 0;
  }

  return {
    isGit: true,
    scope,
    worktreePath: worktreeRoot,
    branch: repo.current.branch,
    head: repo.current.head,
    detached: repo.current.detached,
    isMain: repo.current.isMain,
    mainBranch: repo.mainBranch,
    workingTree,
    branchCompare,
    files,
    commits,
    totals: { files: files.length, additions, deletions },
    truncated,
  };
}

// --- HTTP helpers & Cordis integration ---

function getService(ctx, serviceName) {
  if (typeof ctx?.get === 'function') {
    const svc = ctx.get(serviceName);
    if (svc !== undefined) return svc;
  }
  return ctx?.[serviceName];
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('request-too-large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  return JSON.parse(text);
}

async function resolveSessionCwd(ctx, sessionId) {
  const sessions = getService(ctx, 'sessions');
  const agents = getService(ctx, 'agents');
  const workingDirectory = getService(ctx, 'workingDirectory');
  const live = sessions?.get?.(sessionId);
  const agent = agents?.get?.(sessionId);
  const running = agent?.status === 'running';
  if (live) {
    const cwd = workingDirectory?.get?.(live) ?? live.header?.cwd ?? null;
    if (cwd) return { cwd, session: live, running };
  }
  if (agent?.session) {
    const cwd = workingDirectory?.get?.(agent.session) ?? agent.session.header?.cwd ?? null;
    if (cwd) return { cwd, session: agent.session, running };
  }
  const query = getService(ctx, 'sessionQuery');
  if (query?.listSessions) {
    try {
      const list = await query.listSessions();
      const hit = list.find((r) => r?.header?.id === sessionId);
      if (hit?.header?.cwd) return { cwd: hit.header.cwd, session: null, running };
    } catch { /* ignore */ }
  }
  return { cwd: null, session: null, running };
}

async function collectActiveSessionSummaries(ctx) {
  const sessions = getService(ctx, 'sessions');
  const workingDirectory = getService(ctx, 'workingDirectory');
  const agents = getService(ctx, 'agents');
  const workspaceRegistry = getService(ctx, 'workspaceRegistry');
  const query = getService(ctx, 'sessionQuery');
  const archived = new Set(workspaceRegistry?.archivedSessionIds || []);
  const out = [];
  const seen = new Set();

  if (query?.listSessions) {
    try {
      const records = await query.listSessions();
      for (const rec of records) {
        const id = rec?.header?.id;
        if (!id || archived.has(id) || rec.header?.origin === 'subagent' || rec.header?.origin === 'side') continue;
        seen.add(id);
        const live = sessions?.get?.(id);
        const cwd = (live ? workingDirectory?.get?.(live) : null) ?? rec.header?.cwd ?? null;
        const agent = agents?.get?.(id);
        out.push({
          id,
          title: rec.header?.title || id,
          cwd,
          running: agent?.status === 'running',
        });
      }
    } catch { /* ignore */ }
  }

  if (sessions && typeof sessions.values === 'function') {
    for (const s of sessions.values()) {
      const id = s?.id;
      if (!id || seen.has(id) || archived.has(id)) continue;
      const agent = agents?.get?.(id);
      out.push({
        id,
        title: s.header?.title || id,
        cwd: workingDirectory?.get?.(s) ?? s.header?.cwd ?? null,
        running: agent?.status === 'running',
      });
    }
  }
  return out;
}

async function runWithAgentMaintenance(ctx, sessionId, work) {
  const agents = getService(ctx, 'agents');
  let agent = agents?.get?.(sessionId);
  if (!agent && typeof agents?.resume === 'function') {
    agent = await agents.resume(sessionId);
  }
  if (!agent) {
    return { ok: false, status: 409, code: 'session-not-loaded', error: 'Session is not active in memory. Open the session and try again.' };
  }
  if (agent.status === 'running') {
    return { ok: false, status: 409, code: 'session-running', error: 'Session is currently running. Wait or stop the current turn first.' };
  }
  if (typeof agent.runMaintenance === 'function') {
    try {
      let result;
      await agent.runMaintenance(async (signal) => {
        result = await work(agent, signal);
      });
      return result;
    } catch (err) {
      if (agent.status === 'running') {
        return { ok: false, status: 409, code: 'session-running', error: 'Session became busy. Try again when idle.' };
      }
      throw err;
    }
  }
  return await work(agent, new AbortController().signal);
}

export function createStatusHandler(ctx, options = {}) {
  const runGit = options.runGit || defaultRunGit;
  const platform = options.platform || process.platform;
  const poolDir = options.poolDir || DEFAULT_WORKTREE_DIR;

  return async (req, res, peer) => {
    if (req?.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
    if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { ok: false, error: 'forbidden' });

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const sessionId = url.searchParams.get('sessionId') || '';
    if (!sessionId) return sendJson(res, 400, { ok: false, error: 'missing-session-id' });

    try {
      const resolved = await resolveSessionCwd(ctx, sessionId);
      const cwd = resolved.cwd || url.searchParams.get('cwd') || '';
      if (!cwd) {
        return sendJson(res, 200, { ok: true, sessionId, isGit: false, reason: 'no-cwd', running: resolved.running });
      }
      const activeSessions = await collectActiveSessionSummaries(ctx);
      const repo = await inspectRepositoryWorktrees(cwd, { runGit, platform, poolDir, sessions: activeSessions });
      const worktreesSvc = getService(ctx, 'worktrees');
      let forgeRequested = false;
      if (resolved.session && typeof worktreesSvc?.sessionState === 'function') {
        try {
          const state = worktreesSvc.sessionState(resolved.session);
          forgeRequested = Boolean(state?.request);
        } catch { /* ignore */ }
      }
      return sendJson(res, 200, {
        ok: true,
        sessionId,
        running: resolved.running,
        forgeRequested,
        hasWorktreeService: Boolean(worktreesSvc),
        ...repo,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'status-failed' });
    }
  };
}

export function createDiffHandler(ctx, options = {}) {
  const runGit = options.runGit || defaultRunGit;
  const platform = options.platform || process.platform;
  const poolDir = options.poolDir || DEFAULT_WORKTREE_DIR;

  return async (req, res, peer) => {
    if (req?.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
    if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { ok: false, error: 'forbidden' });

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const sessionId = url.searchParams.get('sessionId') || '';
    const scope = url.searchParams.get('scope') || 'uncommitted';
    if (!sessionId) return sendJson(res, 400, { ok: false, error: 'missing-session-id' });

    try {
      const resolved = await resolveSessionCwd(ctx, sessionId);
      const cwd = resolved.cwd || url.searchParams.get('cwd') || '';
      if (!cwd) {
        return sendJson(res, 200, { ok: true, sessionId, isGit: false, reason: 'no-cwd' });
      }
      const diff = await inspectWorkingTreeDiff(cwd, { runGit, platform, poolDir, scope });
      return sendJson(res, 200, { ok: true, sessionId, ...diff });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'diff-failed' });
    }
  };
}

export function createActionHandler(ctx, options = {}) {
  const runGit = options.runGit || defaultRunGit;
  const platform = options.platform || process.platform;
  const poolDir = options.poolDir || DEFAULT_WORKTREE_DIR;

  return async (req, res, peer) => {
    if (req?.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
    if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { ok: false, error: 'forbidden' });
    if (!String(req?.headers?.['content-type'] || '').toLowerCase().includes('application/json')) {
      return sendJson(res, 415, { ok: false, error: 'unsupported-media-type' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { ok: false, error: err.message });
    }

    const { action, sessionId } = body;
    if (!sessionId || typeof sessionId !== 'string') {
      return sendJson(res, 400, { ok: false, error: 'missing-session-id' });
    }

    const worktrees = getService(ctx, 'worktrees');
    const workingDirectory = getService(ctx, 'workingDirectory');

    try {
      const outcome = await runWithAgentMaintenance(ctx, sessionId, async (agent, signal) => {
        const cwd = workingDirectory?.get?.(agent.session) ?? agent.session?.header?.cwd ?? null;
        if (!cwd) return { ok: false, status: 400, code: 'no-cwd', error: 'Session has no working directory.' };

        const activeSessions = await collectActiveSessionSummaries(ctx);
        const repo = await inspectRepositoryWorktrees(cwd, { runGit, platform, poolDir, sessions: activeSessions });
        if (!repo.isGit) return { ok: false, status: 400, code: 'not-git', error: 'Current workspace is not a Git repository.' };

        if (action === 'request') {
          const from = typeof body.from === 'string' && body.from.trim() ? body.from.trim() : null;
          const reqName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : null;
          try {
            if (typeof worktrees?.request === 'function') {
              await worktrees.request(agent.session, from, reqName, signal);
              return { ok: true, from, name: reqName };
            }
            const forgePanel = getService(ctx, 'forgePanel');
            if (!forgePanel || typeof forgePanel.requestWorktree !== 'function') {
              return { ok: false, status: 503, code: 'forge-unavailable', error: 'Forge panel service is not available.' };
            }
            if (forgePanel.requestWorktree.length <= 2) {
              await forgePanel.requestWorktree(agent.session, signal);
            } else {
              await forgePanel.requestWorktree(agent.session, from, reqName, signal);
            }
            return { ok: true, from, name: reqName };
          } catch (err) {
            return { ok: false, status: 409, code: err?.code || 'request-failed', error: err?.message || 'Could not request worktree.' };
          }
        }

        if (action === 'enter') {
          const targetPath = typeof body.path === 'string' && body.path ? safeRealpath(body.path) : '';
          const targetName = typeof body.name === 'string' ? body.name : '';
          const target = repo.worktrees.find((w) =>
            (targetName && w.poolName === targetName) ||
            (targetPath && normalizeComparePath(w.path, platform) === normalizeComparePath(targetPath, platform)),
          );
          if (!target) return { ok: false, status: 404, code: 'worktree-not-found', error: 'Target worktree not found.' };
          if (target.isMain) {
            if (typeof worktrees?.exit === 'function' && !repo.current.isMain) {
              try {
                await worktrees.exit(agent, signal);
              } catch {
                await workingDirectory.set(agent, repo.mainRoot, signal);
              }
            } else {
              await workingDirectory.set(agent, repo.mainRoot, signal);
            }
            return { ok: true, path: repo.mainRoot, branch: repo.mainBranch };
          }
          if (target.inPool && target.poolName && typeof worktrees?.enter === 'function') {
            try {
              if (!repo.current.isMain) {
                await workingDirectory.set(agent, repo.mainRoot, signal);
              }
              const entered = await worktrees.enter(agent, { name: target.poolName }, signal);
              return { ok: true, path: entered.path, branch: entered.branch ?? target.branch };
            } catch {
              await workingDirectory.set(agent, target.path, signal);
              return { ok: true, path: target.path, branch: target.branch };
            }
          }
          await workingDirectory.set(agent, target.path, signal);
          return { ok: true, path: target.path, branch: target.branch };
        }

        if (action === 'exit') {
          if (repo.current.isMain) return { ok: true, path: repo.mainRoot, branch: repo.mainBranch };
          if (typeof worktrees?.exit === 'function') {
            try {
              await worktrees.exit(agent, signal);
              return { ok: true, path: repo.mainRoot, branch: repo.mainBranch };
            } catch { /* fallback below */ }
          }
          await workingDirectory.set(agent, repo.mainRoot, signal);
          return { ok: true, path: repo.mainRoot, branch: repo.mainBranch };
        }

        if (action === 'create') {
          if (typeof worktrees?.create !== 'function') {
            return { ok: false, status: 503, code: 'worktrees-unavailable', error: 'Worktree service is not available.' };
          }
          if (!repo.current.isMain) {
            await workingDirectory.set(agent, repo.mainRoot, signal);
          }
          const reqObj = {};
          if (typeof body.name === 'string' && body.name.trim()) reqObj.name = body.name.trim();
          if (typeof body.from === 'string' && body.from.trim()) reqObj.from = body.from.trim();
          const created = await worktrees.create(agent, reqObj, signal);
          return { ok: true, worktree: created };
        }

        return { ok: false, status: 400, code: 'unknown-action', error: `Unsupported action: ${String(action)}` };
      });

      const status = outcome?.status || (outcome?.ok ? 200 : 400);
      if (outcome && 'status' in outcome) {
        const { status: _s, ...rest } = outcome;
        return sendJson(res, status, rest);
      }
      return sendJson(res, status, outcome || { ok: false, error: 'action-failed' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'action-failed' });
    }
  };
}

export function apply(ctx, _config = {}, options = {}) {
  if (typeof ctx?.inject !== 'function') return;
  ctx.inject(['settings'], (child) => {
    if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
      child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
    }
  });
  ctx.inject(['webServer'], (child) => {
    if (typeof child?.webServer?.register !== 'function' || typeof child.effect !== 'function') return;
    child.effect(
      () => child.webServer.register({
        kind: 'exact',
        auth: 'required',
        path: API_STATUS_PATH,
        handler: createStatusHandler(ctx, options),
      }),
      `worktree-flow: GET ${API_STATUS_PATH}`,
    );
    child.effect(
      () => child.webServer.register({
        kind: 'exact',
        auth: 'required',
        path: API_DIFF_PATH,
        handler: createDiffHandler(ctx, options),
      }),
      `worktree-flow: GET ${API_DIFF_PATH}`,
    );
    child.effect(
      () => child.webServer.register({
        kind: 'exact',
        auth: 'required',
        path: API_ACTION_PATH,
        handler: createActionHandler(ctx, options),
      }),
      `worktree-flow: POST ${API_ACTION_PATH}`,
    );
  });
}
