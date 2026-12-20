// macOS native system notification adapter.
//
// Primary provider (plugin-owned, zero Homebrew / third-party dependencies):
//   1. `macos-dsh-notifier`: Objective-C + NSUserNotificationCenter + Cocoa helper
//      packaged inside this plugin (`native/macos/dsh-notifier.m` + `Info.plist.template`),
//      automatically compiled into a `.app` bundle with the installed DSH `icon.icns`,
//      ad-hoc signed, and registered with LaunchServices (`lsregister`).
//      Returns a JSON ack line immediately after delivery so Node detaches without
//      blocking on click-linger or triggering false fallbacks, while bounding lingering
//      helper processes so they never accumulate.
//
// Emergency fallback (only when `macos-dsh-notifier` cannot be built/executed):
//   2. `macos-osascript`: built-in macOS AppleScript `display notification` via `on run argv`.

import { execFile as nodeExecFile, spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync as nodeCopyFileSync,
  existsSync as nodeExistsSync,
  mkdirSync as nodeMkdirSync,
  readFileSync as nodeReadFileSync,
  statSync as nodeStatSync,
  writeFileSync as nodeWriteFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DSH_APP_NAME,
  sanitizeNotificationPayload,
} from '../protocol.mjs';

const defaultExecFileAsync = promisify(nodeExecFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const MACOS_ASSETS_DIR = join(THIS_DIR, '..', 'macos');

export const MACOS_NOTIFIER_PROVIDER_ID = 'macos-dsh-notifier';
export const MACOS_FALLBACK_PROVIDER_ID = 'macos-osascript';
export const MACOS_NOTIFIER_BUNDLE_ID = 'com.lanterncx.dsh.notifier';
export const MACOS_NOTIFIER_APP_NAME = 'DeepSeek Harness Notifier.app';
export const MACOS_NOTIFIER_EXECUTABLE = 'dsh-notifier';
export const MACOS_NOTIFIER_VERSION = '1.0.0';
export const MACOS_BUILD_TIMEOUT_MS = 30_000;
export const MACOS_DEFAULT_LINGER_SECONDS = 20;
export const MACOS_MAX_LINGERING_HELPERS = 4;

const MACOS_TOOL_SEARCH_PATHS = Object.freeze({
  clang: ['/usr/bin/clang'],
  lsregister: [
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
  ],
  codesign: ['/usr/bin/codesign'],
  sips: ['/usr/bin/sips'],
  osascript: ['/usr/bin/osascript'],
});

// Track recently detached helper PIDs so lingering click-handler processes stay bounded.
const activeLingeringPids = [];

export function getMacOsSourcePaths() {
  return {
    sourcePath: join(MACOS_ASSETS_DIR, 'dsh-notifier.m'),
    plistTemplatePath: join(MACOS_ASSETS_DIR, 'Info.plist.template'),
  };
}

export function getMacOsRuntimeDir(options = {}) {
  if (typeof options.runtimeDir === 'string' && options.runtimeDir.trim()) {
    return options.runtimeDir.trim();
  }
  const env = options.env || process.env;
  const home = options.homeDir || env?.HOME || homedir();
  const dshHome = env?.DSH_HOME || (home ? join(home, '.dsh') : '');
  return join(dshHome || '.', 'runtime', 'task-completion-notify');
}

export function getMacOsBundlePaths(options = {}) {
  const runtimeDir = getMacOsRuntimeDir(options);
  const appBundlePath = join(runtimeDir, MACOS_NOTIFIER_APP_NAME);
  const contentsDir = join(appBundlePath, 'Contents');
  const macosDir = join(contentsDir, 'MacOS');
  const resourcesDir = join(contentsDir, 'Resources');
  return {
    runtimeDir,
    appBundlePath,
    contentsDir,
    macosDir,
    resourcesDir,
    binaryPath: join(macosDir, MACOS_NOTIFIER_EXECUTABLE),
    plistPath: join(contentsDir, 'Info.plist'),
    iconDestPath: join(resourcesDir, 'icon.icns'),
    manifestPath: join(resourcesDir, 'manifest.json'),
  };
}

export function findMacOsTool(toolName, options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const env = options.env || process.env;

  const candidates = [...(MACOS_TOOL_SEARCH_PATHS[toolName] || [])];
  const pathEnv = typeof env?.PATH === 'string' ? env.PATH : '';
  for (const dir of pathEnv.split(':')) {
    if (!dir) continue;
    const candidate = `${dir.replace(/\/+$/, '')}/${toolName}`;
    if (!candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }

  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible directories.
    }
  }
  return null;
}

export function getMacOsDshIconCandidates(options = {}) {
  const env = options.env || process.env;
  const home = options.homeDir || env?.HOME || homedir();
  const dshHome = env?.DSH_HOME || (home ? join(home, '.dsh') : '');
  const dshAppEnv = typeof env?.DSH_APP_PATH === 'string' ? env.DSH_APP_PATH.trim() : '';

  const candidates = [];
  const push = (path, format, source) => {
    if (!path) return;
    if (!candidates.some((c) => c.path === path)) {
      candidates.push({ path, format, source });
    }
  };

  if (typeof options.iconPath === 'string' && options.iconPath.trim()) {
    const p = options.iconPath.trim();
    push(p, p.toLowerCase().endsWith('.icns') ? 'icns' : 'png', 'custom');
  }

  if (dshAppEnv) {
    const base = dshAppEnv.replace(/\/+$/, '');
    push(`${base}/Contents/Resources/icon.icns`, 'icns', 'dsh-app-icns');
    push(`${base}/Contents/Resources/icon.png`, 'png', 'dsh-app-png');
  }

  // Prefer .icns from installed DeepSeek Harness.app so macOS Notification Center
  // renders the native multi-resolution bundle icon cleanly.
  push('/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns', 'icns', 'dsh-app-icns');
  if (home) {
    push(`${home}/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns`, 'icns', 'dsh-app-icns');
  }
  push('/Applications/DeepSeek Harness.app/Contents/Resources/icon.png', 'png', 'dsh-app-png');
  if (home) {
    push(`${home}/Applications/DeepSeek Harness.app/Contents/Resources/icon.png`, 'png', 'dsh-app-png');
  }
  if (dshHome) {
    push(
      `${dshHome}/profiles/web/node_modules/@deepseek-ai/dsh-web-frontend/dist/icon-192.png`,
      'png',
      'web-frontend-icon',
    );
    push(
      `${dshHome}/profiles/web/node_modules/@deepseek-ai/dsh-web-frontend/dist/apple-touch-icon.png`,
      'png',
      'web-frontend-icon',
    );
  }

  return candidates;
}

export function resolveMacOsDshIcon(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  for (const candidate of getMacOsDshIconCandidates(options)) {
    try {
      if (existsSync(candidate.path)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible paths.
    }
  }
  return null;
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderMacOsInfoPlist(template, values = {}) {
  const map = {
    APP_NAME: escapeXml(values.appName || DSH_APP_NAME),
    EXECUTABLE_NAME: escapeXml(values.executableName || MACOS_NOTIFIER_EXECUTABLE),
    ICON_FILE: escapeXml(values.iconFile || 'icon.icns'),
    BUNDLE_ID: escapeXml(values.bundleId || MACOS_NOTIFIER_BUNDLE_ID),
    VERSION: escapeXml(values.version || MACOS_NOTIFIER_VERSION),
  };
  return String(template).replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key) =>
    key in map ? map[key] : '',
  );
}

function computeBuildStamp({ source, plistContent, iconPath, iconMeta, bundleId, arch }) {
  return createHash('sha256')
    .update(String(source || ''))
    .update('\0')
    .update(String(plistContent || ''))
    .update('\0')
    .update(String(iconPath || ''))
    .update('\0')
    .update(String(iconMeta || ''))
    .update('\0')
    .update(String(bundleId || ''))
    .update('\0')
    .update(String(arch || process.arch))
    .digest('hex');
}

export function readMacOsNotifierStatus(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const readFileSync = options.readFileSync || nodeReadFileSync;
  const paths = getMacOsBundlePaths(options);

  const binaryExists = safeExists(existsSync, paths.binaryPath);
  const plistExists = safeExists(existsSync, paths.plistPath);
  const manifestExists = safeExists(existsSync, paths.manifestPath);

  let manifest = null;
  if (manifestExists) {
    try {
      manifest = JSON.parse(readFileSync(paths.manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
  }

  const built = Boolean(binaryExists && plistExists);
  const registered = Boolean(built && manifest?.registered === true);
  const hasIcon = Boolean(
    built &&
      (safeExists(existsSync, paths.iconDestPath) ||
        safeExists(existsSync, join(paths.resourcesDir, 'icon.png')) ||
        manifest?.hasIcon === true),
  );

  return {
    providerId: MACOS_NOTIFIER_PROVIDER_ID,
    state: built && registered ? 'ready' : built ? 'degraded' : 'unbuilt',
    built,
    registered,
    hasIcon,
    iconSource: manifest?.iconSource || null,
    bundleId: manifest?.bundleId || options.bundleId || MACOS_NOTIFIER_BUNDLE_ID,
    appBundlePath: paths.appBundlePath,
    binaryPath: paths.binaryPath,
    manifest,
    error: manifest?.error || null,
  };
}

function safeExists(existsSync, targetPath) {
  try {
    return Boolean(targetPath && existsSync(targetPath));
  } catch {
    return false;
  }
}

export async function ensureMacOsNotifierReady(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const readFileSync = options.readFileSync || nodeReadFileSync;
  const writeFileSync = options.writeFileSync || nodeWriteFileSync;
  const mkdirSync = options.mkdirSync || nodeMkdirSync;
  const copyFileSync = options.copyFileSync || nodeCopyFileSync;
  const statSync = options.statSync || nodeStatSync;
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const bundleId = options.bundleId || MACOS_NOTIFIER_BUNDLE_ID;
  const buildTimeoutMs = options.buildTimeoutMs ?? MACOS_BUILD_TIMEOUT_MS;

  const { sourcePath, plistTemplatePath } = getMacOsSourcePaths();
  const paths = getMacOsBundlePaths(options);

  let source;
  let plistTemplate;
  try {
    source = readFileSync(sourcePath, 'utf8');
    plistTemplate = readFileSync(plistTemplatePath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      providerId: MACOS_NOTIFIER_PROVIDER_ID,
      state: 'unavailable',
      built: false,
      rebuilt: false,
      registered: false,
      hasIcon: false,
      iconSource: null,
      bundleId,
      appBundlePath: paths.appBundlePath,
      binaryPath: paths.binaryPath,
      reason: 'source-missing',
      error: `bundled macOS notifier sources unreadable: ${err?.message || String(err)}`,
    };
  }

  const icon = resolveMacOsDshIcon(options);
  let iconMeta = 'none';
  if (icon) {
    try {
      const st = statSync(icon.path);
      iconMeta = `${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      iconMeta = icon.path;
    }
  }

  const iconFileName = icon?.format === 'png' && !findMacOsTool('sips', options) ? 'icon.png' : 'icon.icns';
  const plistContent = renderMacOsInfoPlist(plistTemplate, {
    appName: DSH_APP_NAME,
    executableName: MACOS_NOTIFIER_EXECUTABLE,
    iconFile: iconFileName,
    bundleId,
    version: MACOS_NOTIFIER_VERSION,
  });

  const stamp = computeBuildStamp({
    source,
    plistContent,
    iconPath: icon?.path || '',
    iconMeta,
    bundleId,
    arch: options.arch || process.arch,
  });

  const current = readMacOsNotifierStatus(options);
  if (
    !options.forceRebuild &&
    current.built &&
    current.registered &&
    current.manifest?.stamp === stamp
  ) {
    return {
      ok: true,
      providerId: MACOS_NOTIFIER_PROVIDER_ID,
      state: 'ready',
      built: true,
      rebuilt: false,
      registered: true,
      hasIcon: current.hasIcon,
      iconSource: current.iconSource || icon?.source || null,
      bundleId,
      appBundlePath: paths.appBundlePath,
      binaryPath: paths.binaryPath,
      reason: 'cached',
      error: null,
    };
  }

  const clangPath = findMacOsTool('clang', options);
  if (!clangPath) {
    return {
      ok: false,
      providerId: MACOS_NOTIFIER_PROVIDER_ID,
      state: 'unavailable',
      built: false,
      rebuilt: false,
      registered: false,
      hasIcon: false,
      iconSource: icon?.source || null,
      bundleId,
      appBundlePath: paths.appBundlePath,
      binaryPath: paths.binaryPath,
      reason: 'clang-missing',
      error: 'clang compiler not found (install Xcode Command Line Tools to build native notifier)',
    };
  }

  try {
    mkdirSync(paths.macosDir, { recursive: true });
    mkdirSync(paths.resourcesDir, { recursive: true });

    let hasIcon = false;
    if (icon) {
      if (icon.format === 'icns') {
        copyFileSync(icon.path, paths.iconDestPath);
        hasIcon = true;
      } else {
        const sipsPath = findMacOsTool('sips', options);
        if (sipsPath) {
          try {
            await execFileAsync(sipsPath, ['-s', 'format', 'icns', icon.path, '--out', paths.iconDestPath], {
              timeout: buildTimeoutMs,
            });
            hasIcon = true;
          } catch {
            copyFileSync(icon.path, join(paths.resourcesDir, 'icon.png'));
            hasIcon = true;
          }
        } else {
          copyFileSync(icon.path, join(paths.resourcesDir, 'icon.png'));
          hasIcon = true;
        }
      }
    }

    writeFileSync(paths.plistPath, plistContent, 'utf8');

    await execFileAsync(
      clangPath,
      [
        '-fobjc-arc',
        '-framework',
        'Cocoa',
        '-Wno-deprecated-declarations',
        sourcePath,
        '-o',
        paths.binaryPath,
      ],
      { timeout: buildTimeoutMs },
    );

    const codesignPath = findMacOsTool('codesign', options);
    let signed = false;
    if (codesignPath) {
      try {
        await execFileAsync(codesignPath, ['--force', '--deep', '--sign', '-', paths.appBundlePath], {
          timeout: buildTimeoutMs,
        });
        signed = true;
      } catch {
        // Ad-hoc signing is best-effort; lsregister still registers the bundle.
      }
    }

    const lsregisterPath = findMacOsTool('lsregister', options);
    let registered = false;
    let registerError = null;
    if (lsregisterPath) {
      try {
        await execFileAsync(lsregisterPath, ['-f', paths.appBundlePath], {
          timeout: buildTimeoutMs,
        });
        registered = true;
      } catch (err) {
        registerError = `lsregister failed: ${err?.message || String(err)}`;
      }
    } else {
      registerError = 'lsregister binary not found';
    }

    const manifest = {
      stamp,
      bundleId,
      version: MACOS_NOTIFIER_VERSION,
      arch: options.arch || process.arch,
      hasIcon,
      iconSource: icon?.source || null,
      signed,
      registered,
      error: registerError,
      builtAt: new Date().toISOString(),
    };
    writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    return {
      ok: true,
      providerId: MACOS_NOTIFIER_PROVIDER_ID,
      state: registered ? 'ready' : 'degraded',
      built: true,
      rebuilt: true,
      registered,
      signed,
      hasIcon,
      iconSource: icon?.source || null,
      bundleId,
      appBundlePath: paths.appBundlePath,
      binaryPath: paths.binaryPath,
      reason: registered ? 'built-and-registered' : 'built-unregistered',
      error: registerError,
    };
  } catch (err) {
    return {
      ok: false,
      providerId: MACOS_NOTIFIER_PROVIDER_ID,
      state: 'unavailable',
      built: false,
      rebuilt: false,
      registered: false,
      hasIcon: false,
      iconSource: icon?.source || null,
      bundleId,
      appBundlePath: paths.appBundlePath,
      binaryPath: paths.binaryPath,
      reason: 'build-failed',
      error: `failed to build macOS notifier bundle: ${err?.message || String(err)}`,
    };
  }
}

export function probeMacOsProviders(options = {}) {
  const providers = [];
  const status = options.macosStatus || readMacOsNotifierStatus(options);
  const clangAvailable = Boolean(findMacOsTool('clang', options));

  if (status.built || clangAvailable) {
    providers.push({
      id: MACOS_NOTIFIER_PROVIDER_ID,
      command: status.binaryPath,
      pluginOwned: true,
      fallback: false,
      built: status.built,
      registered: status.registered,
      state: status.built ? status.state : 'pending-build',
      supportsCustomIcon: Boolean(status.hasIcon || resolveMacOsDshIcon(options)),
      supportsAppIdentity: true,
      supportsBundleSender: true,
      supportsActionUrl: true,
    });
  }

  const osascriptPath = findMacOsTool('osascript', options);
  if (osascriptPath) {
    providers.push({
      id: MACOS_FALLBACK_PROVIDER_ID,
      command: osascriptPath,
      pluginOwned: false,
      fallback: true,
      built: true,
      registered: true,
      state: 'fallback',
      supportsCustomIcon: false,
      supportsAppIdentity: false,
      supportsBundleSender: false,
      supportsActionUrl: false,
    });
  }

  return providers;
}

export function buildMacOsNotifierArgs(payload, options = {}) {
  const clean = sanitizeNotificationPayload(payload);
  const args = [
    '--title',
    clean.title || DSH_APP_NAME,
    '--message',
    clean.body || clean.title || DSH_APP_NAME,
  ];
  if (clean.subtitle) {
    args.push('--subtitle', clean.subtitle);
  }
  if (clean.tag) {
    args.push('--group', clean.tag);
  }
  if (clean.url) {
    args.push('--open', clean.url);
  }
  if (clean.silent) {
    args.push('--silent');
  }
  const lingerSeconds =
    typeof options.lingerSeconds === 'number'
      ? Math.max(0, Math.min(120, options.lingerSeconds))
      : clean.url
        ? MACOS_DEFAULT_LINGER_SECONDS
        : 0;
  args.push('--linger', String(lingerSeconds));
  return args;
}

export function buildOsascriptArgs(payload) {
  const clean = sanitizeNotificationPayload(payload);
  const title = clean.title || DSH_APP_NAME;
  const body = clean.body || clean.title || DSH_APP_NAME;
  const subtitle = clean.subtitle || '';

  const displayLine = clean.silent
    ? 'display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)'
    : 'display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv) sound name "default"';

  return [
    '-e',
    'on run argv',
    '-e',
    displayLine,
    '-e',
    'end run',
    '--',
    title,
    body,
    subtitle,
  ];
}

function trackLingeringPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  activeLingeringPids.push(pid);
  while (activeLingeringPids.length > MACOS_MAX_LINGERING_HELPERS) {
    const oldestPid = activeLingeringPids.shift();
    if (oldestPid && oldestPid !== pid) {
      try {
        process.kill(oldestPid, 'SIGTERM');
      } catch {
        // Process already exited.
      }
    }
  }
}

export function parseHelperAckLine(raw) {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && 'ok' in parsed) {
        return parsed;
      }
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return null;
}

export function runMacOsNotifierHelper(binaryPath, args, options = {}) {
  const spawn = options.spawn || nodeSpawn;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';
    let timer = null;

    let child;
    try {
      child = spawn(binaryPath, args, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(err);
      return;
    }

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const finishSuccess = (ack) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ack.lingerSeconds > 0 && Number.isInteger(ack.pid || child.pid)) {
        trackLingeringPid(ack.pid || child.pid);
      }
      try {
        child.stdout?.removeAllListeners();
        child.stderr?.removeAllListeners();
        child.removeAllListeners();
        child.stdout?.destroy();
        child.stderr?.destroy();
        if (typeof child.unref === 'function') {
          child.unref();
        }
      } catch {
        // Ignore cleanup errors.
      }
      resolve(ack);
    };

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore if already exited.
      }
      reject(err);
    };

    timer = setTimeout(() => {
      finishError(
        new Error(
          `macos-dsh-notifier timed out waiting for delivery ack (${timeoutMs}ms)${stderrBuf ? `: ${stderrBuf.trim()}` : ''}`,
        ),
      );
    }, timeoutMs);
    if (typeof timer?.unref === 'function') {
      timer.unref();
    }

    child.stdout?.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.includes('\n')) {
        const ack = parseHelperAckLine(stdoutBuf);
        if (ack) {
          if (ack.ok && (ack.mode !== 'deliver' || ack.found !== false)) {
            finishSuccess(ack);
          } else {
            finishError(
              new Error(
                ack.error ||
                  (ack.mode === 'deliver' && ack.found === false
                    ? 'delivery-not-confirmed'
                    : 'macos-dsh-notifier returned ok:false'),
              ),
            );
          }
        }
      }
    });

    child.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      finishError(err);
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      const ack = parseHelperAckLine(stdoutBuf);
      if (ack && ack.ok && (ack.mode !== 'deliver' || ack.found !== false)) {
        finishSuccess(ack);
        return;
      }
      if (ack && (!ack.ok || ack.found === false)) {
        finishError(new Error(ack.error || 'delivery-not-confirmed'));
        return;
      }
      finishError(
        new Error(
          `macos-dsh-notifier exited without ack (code=${code}, signal=${signal})${stderrBuf ? `: ${stderrBuf.trim()}` : ''}`,
        ),
      );
    });
  });
}

export async function clearMacOsDeliveredNotifications(options = {}) {
  const paths = getMacOsBundlePaths(options);
  const existsSync = options.existsSync || nodeExistsSync;
  if (!safeExists(existsSync, paths.binaryPath)) {
    return { ok: false, removed: 0, error: 'macos-dsh-notifier binary not found' };
  }
  const args =
    typeof options.identifier === 'string' && options.identifier.trim()
      ? ['--remove', options.identifier.trim()]
      : ['--clear-delivered'];
  try {
    const ack = await runMacOsNotifierHelper(paths.binaryPath, args, {
      spawn: options.spawn,
      timeoutMs: options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
    });
    return {
      ok: Boolean(ack.ok),
      mode: ack.mode || args[0].slice(2),
      removed: typeof ack.removed === 'number' ? ack.removed : 0,
      bundleId: ack.bundleId || options.bundleId || MACOS_NOTIFIER_BUNDLE_ID,
    };
  } catch (err) {
    return {
      ok: false,
      removed: 0,
      error: err?.message || String(err),
    };
  }
}

export async function sendMacOsNotification(payload, options = {}) {
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const providers = options.providers || probeMacOsProviders(options);

  if (!providers.length) {
    return {
      ok: false,
      provider: null,
      fallbackUsed: false,
      error: 'no macOS notification provider available',
    };
  }

  const errors = [];
  for (const provider of providers) {
    if (provider.id === MACOS_NOTIFIER_PROVIDER_ID) {
      let binaryPath = provider.command;
      let hasIcon = Boolean(provider.supportsCustomIcon);
      let registered = Boolean(provider.registered);

      if (!provider.built && options.autoProvision !== false) {
        const ready = await ensureMacOsNotifierReady(options);
        if (!ready.ok) {
          errors.push(`${provider.id}: ${ready.error || ready.reason}`);
          continue;
        }
        binaryPath = ready.binaryPath;
        hasIcon = ready.hasIcon;
        registered = ready.registered;
      }

      const args = buildMacOsNotifierArgs(payload, options);
      try {
        const ack = await runMacOsNotifierHelper(binaryPath, args, {
          spawn: options.spawn,
          timeoutMs,
        });
        return {
          ok: true,
          provider: MACOS_NOTIFIER_PROVIDER_ID,
          pluginOwned: true,
          fallbackUsed: false,
          usedIcon: hasIcon,
          registered,
          found: ack.found === true,
          delivered: typeof ack.delivered === 'number' ? ack.delivered : undefined,
          identifier: ack.identifier || undefined,
          bundleId: ack.bundleId || options.bundleId || MACOS_NOTIFIER_BUNDLE_ID,
        };
      } catch (err) {
        errors.push(`${provider.id}: ${err?.message || String(err)}`);
      }
    } else if (provider.id === MACOS_FALLBACK_PROVIDER_ID) {
      const args = buildOsascriptArgs(payload);
      try {
        await execFileAsync(provider.command, args, {
          timeout: timeoutMs,
          windowsHide: true,
        });
        return {
          ok: true,
          provider: MACOS_FALLBACK_PROVIDER_ID,
          pluginOwned: false,
          fallbackUsed: true,
          fallbackReason: errors.join('; ') || 'plugin-owned notifier unavailable',
          usedIcon: false,
        };
      } catch (err) {
        errors.push(`${provider.id}: ${err?.message || String(err)}`);
      }
    }
  }

  return {
    ok: false,
    provider: providers[providers.length - 1]?.id || null,
    fallbackUsed: false,
    error: errors.join('; ') || 'macOS notification failed',
  };
}
