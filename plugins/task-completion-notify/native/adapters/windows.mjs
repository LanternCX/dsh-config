// Windows native system notification adapter.
//
// Primary provider (plugin-owned, zero external npm dependencies):
//   1. `windows-dsh-toast`: Automatically registers a plugin-owned AppUserModelID
//      (`DeepSeek.Harness.WebNotify`) in HKCU and a Start Menu shortcut stamped with
//      `System.AppUserModel.ID` + DSH `.ico` icon (`native/windows/register-aumid.ps1`),
//      then delivers modern WinRT Toast notifications via `native/windows/send-toast.ps1`
//      with DSH `.png` `appLogoOverride` icon and optional `http(s)` click-to-open URL.
//
// Emergency fallback (only when WinRT Toast fails):
//   2. `windows-winforms-balloon`: `native/windows/send-balloon.ps1` via WinForms NotifyIcon.

import { execFile as nodeExecFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync as nodeExistsSync,
  mkdirSync as nodeMkdirSync,
  readFileSync as nodeReadFileSync,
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
const WINDOWS_SCRIPTS_DIR = join(THIS_DIR, '..', 'windows');

export const WINDOWS_TOAST_PROVIDER_ID = 'windows-dsh-toast';
export const WINDOWS_BALLOON_PROVIDER_ID = 'windows-winforms-balloon';
export const WINDOWS_PLUGIN_AUMID = 'DeepSeek.Harness.WebNotify';
export const WINDOWS_SHORTCUT_NAME = 'DeepSeek Harness Notifier.lnk';
export const FALLBACK_POWERSHELL_AUMID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
export const WINDOWS_REGISTER_TIMEOUT_MS = 15_000;

export function getWindowsScriptPaths() {
  return {
    registerScriptPath: join(WINDOWS_SCRIPTS_DIR, 'register-aumid.ps1'),
    toastScriptPath: join(WINDOWS_SCRIPTS_DIR, 'send-toast.ps1'),
    balloonScriptPath: join(WINDOWS_SCRIPTS_DIR, 'send-balloon.ps1'),
  };
}

export function getWindowsRuntimeDir(options = {}) {
  if (typeof options.runtimeDir === 'string' && options.runtimeDir.trim()) {
    return options.runtimeDir.trim();
  }
  const env = options.env || process.env;
  const home = options.homeDir || env?.USERPROFILE || env?.HOME || homedir();
  const dshHome = env?.DSH_HOME || (home ? join(home, '.dsh') : '');
  return join(dshHome || '.', 'runtime', 'task-completion-notify');
}

export function getWindowsRegistrationPaths(options = {}) {
  const env = options.env || process.env;
  const runtimeDir = getWindowsRuntimeDir(options);
  const appData = env?.APPDATA || (options.homeDir ? `${options.homeDir}\\AppData\\Roaming` : '');
  const shortcutPath =
    typeof options.shortcutPath === 'string' && options.shortcutPath.trim()
      ? options.shortcutPath.trim()
      : appData
        ? `${appData}\\Microsoft\\Windows\\Start Menu\\Programs\\${WINDOWS_SHORTCUT_NAME}`
        : '';
  return {
    runtimeDir,
    manifestPath: join(runtimeDir, 'windows-registration.json'),
    shortcutPath,
  };
}

function getWindowsAppBases(options = {}) {
  const env = options.env || process.env;
  const home = options.homeDir || env?.USERPROFILE || env?.HOME || homedir();
  const dshHome = env?.DSH_HOME || (home ? `${home}\\.dsh` : '');
  const localAppData = env?.LOCALAPPDATA || (home ? `${home}\\AppData\\Local` : '');
  const programFiles = env?.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = env?.['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const dshAppEnv = typeof env?.DSH_APP_PATH === 'string' ? env.DSH_APP_PATH.trim() : '';

  const appDirs = [];
  if (dshAppEnv) appDirs.push(dshAppEnv.replace(/[\\/]+$/, ''));
  if (localAppData) appDirs.push(`${localAppData}\\Programs\\DeepSeek Harness`);
  appDirs.push(`${programFiles}\\DeepSeek Harness`, `${programFilesX86}\\DeepSeek Harness`);

  return { appDirs, dshHome };
}

/**
 * Icon candidates for Start Menu shortcut / HKCU AppUserModelId registration:
 * prefers `.ico` (required by Windows `.lnk` IconLocation), falling back to `.png`
 * only when no `.ico` is installed.
 */
export function getWindowsShortcutIconCandidates(options = {}) {
  const { appDirs, dshHome } = getWindowsAppBases(options);
  const candidates = [];
  const push = (path, format, source) => {
    if (!path) return;
    if (!candidates.some((c) => c.path === path)) {
      candidates.push({ path, format, source });
    }
  };

  if (typeof options.shortcutIconPath === 'string' && options.shortcutIconPath.trim()) {
    const p = options.shortcutIconPath.trim();
    push(p, p.toLowerCase().endsWith('.ico') ? 'ico' : 'png', 'custom');
  }

  for (const dir of appDirs) {
    push(`${dir}\\resources\\app.ico`, 'ico', 'dsh-app-ico');
  }
  for (const dir of appDirs) {
    push(`${dir}\\resources\\icon.png`, 'png', 'dsh-app-png');
  }
  if (dshHome) {
    push(
      `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\icon-192.png`,
      'png',
      'web-frontend-icon',
    );
    push(
      `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\apple-touch-icon.png`,
      'png',
      'web-frontend-icon',
    );
  }

  return candidates;
}

/**
 * Icon candidates for WinRT Toast `appLogoOverride`:
 * prefers `.png` (natively supported by Windows Toast XML image elements),
 * falling back to `.ico` only if no `.png` exists.
 */
export function getWindowsToastIconCandidates(options = {}) {
  const { appDirs, dshHome } = getWindowsAppBases(options);
  const candidates = [];
  const push = (path, format, source) => {
    if (!path) return;
    if (!candidates.some((c) => c.path === path)) {
      candidates.push({ path, format, source });
    }
  };

  const explicit =
    typeof options.toastIconPath === 'string' && options.toastIconPath.trim()
      ? options.toastIconPath.trim()
      : typeof options.iconPath === 'string' && options.iconPath.trim()
        ? options.iconPath.trim()
        : '';
  if (explicit) {
    push(explicit, explicit.toLowerCase().endsWith('.ico') ? 'ico' : 'png', 'custom');
  }

  for (const dir of appDirs) {
    push(`${dir}\\resources\\icon.png`, 'png', 'dsh-app-png');
  }
  if (dshHome) {
    push(
      `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\icon-192.png`,
      'png',
      'web-frontend-icon',
    );
    push(
      `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\apple-touch-icon.png`,
      'png',
      'web-frontend-icon',
    );
  }
  for (const dir of appDirs) {
    push(`${dir}\\resources\\app.ico`, 'ico', 'dsh-app-ico');
  }

  return candidates;
}

export function getWindowsDshIconCandidates(options = {}) {
  return getWindowsToastIconCandidates(options);
}

function resolveFirstExisting(candidates, options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  for (const candidate of candidates) {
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

export function resolveWindowsShortcutIcon(options = {}) {
  return resolveFirstExisting(getWindowsShortcutIconCandidates(options), options);
}

export function resolveWindowsToastIcon(options = {}) {
  return resolveFirstExisting(getWindowsToastIconCandidates(options), options);
}

export function resolveWindowsDshIcon(options = {}) {
  return resolveWindowsToastIcon(options);
}

export function findWindowsPowerShell(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const env = options.env || process.env;
  const systemRoot = env?.SystemRoot || env?.WINDIR || 'C:\\Windows';
  const programFiles = env?.ProgramFiles || 'C:\\Program Files';

  const candidates = [
    `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    `${programFiles}\\PowerShell\\7\\pwsh.exe`,
  ];

  const pathEnv =
    typeof env?.PATH === 'string' ? env.PATH : typeof env?.Path === 'string' ? env.Path : '';
  for (const dir of pathEnv.split(';')) {
    if (!dir) continue;
    const base = dir.replace(/[\\/]+$/, '');
    candidates.push(`${base}\\powershell.exe`, `${base}\\pwsh.exe`);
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

export function readWindowsRegistrationStatus(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const readFileSync = options.readFileSync || nodeReadFileSync;
  const paths = getWindowsRegistrationPaths(options);

  let manifest = null;
  try {
    if (existsSync(paths.manifestPath)) {
      manifest = JSON.parse(readFileSync(paths.manifestPath, 'utf8'));
    }
  } catch {
    manifest = null;
  }

  const registryOk = Boolean(manifest?.registryOk !== false && manifest?.registered === true);
  const shortcutAumidSet = Boolean(manifest?.shortcutAumidSet === true);
  const registered = Boolean(manifest?.registered === true && registryOk && shortcutAumidSet);

  return {
    providerId: WINDOWS_TOAST_PROVIDER_ID,
    state: registered ? 'ready' : manifest ? 'degraded' : 'unregistered',
    registered,
    registryOk,
    shortcutAumidSet,
    aumid: registered ? manifest?.aumid || options.aumid || WINDOWS_PLUGIN_AUMID : options.aumid || WINDOWS_PLUGIN_AUMID,
    shortcutPath: manifest?.shortcutPath || paths.shortcutPath || null,
    hasIcon: Boolean(manifest?.hasIcon || resolveWindowsToastIcon(options) || resolveWindowsShortcutIcon(options)),
    iconSource: manifest?.iconSource || null,
    manifest,
    error: manifest?.error || null,
  };
}

function computeRegistrationStamp({ scriptContent, aumid, iconPath, shortcutPath }) {
  return createHash('sha256')
    .update(String(scriptContent || ''))
    .update('\0')
    .update(String(aumid || ''))
    .update('\0')
    .update(String(iconPath || ''))
    .update('\0')
    .update(String(shortcutPath || ''))
    .digest('hex');
}

function parseJsonOutput(raw) {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try {
      return JSON.parse(lines[i]);
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return null;
}

export function buildWindowsRegistrationInvocation(options = {}) {
  const { registerScriptPath } = getWindowsScriptPaths();
  const paths = getWindowsRegistrationPaths(options);
  const aumid = options.aumid || WINDOWS_PLUGIN_AUMID;
  const shortcutIconPath =
    typeof options.shortcutIconPath === 'string' && options.shortcutIconPath.trim()
      ? options.shortcutIconPath.trim()
      : resolveWindowsShortcutIcon(options)?.path || '';

  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    registerScriptPath,
  ];

  const env = {
    ...(options.baseEnv || options.env || process.env),
    DSH_NOTIFY_AUMID: aumid,
    DSH_NOTIFY_APP_NAME: options.appName || DSH_APP_NAME,
    DSH_NOTIFY_SHORTCUT_ICON: shortcutIconPath,
    DSH_NOTIFY_ICON: shortcutIconPath,
    DSH_NOTIFY_SHORTCUT_PATH: paths.shortcutPath || '',
    DSH_NOTIFY_TARGET_EXE: options.targetExe || '',
  };

  return { scriptPath: registerScriptPath, args, env };
}

export async function ensureWindowsNotifierReady(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const readFileSync = options.readFileSync || nodeReadFileSync;
  const writeFileSync = options.writeFileSync || nodeWriteFileSync;
  const mkdirSync = options.mkdirSync || nodeMkdirSync;
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const aumid = options.aumid || WINDOWS_PLUGIN_AUMID;
  const timeoutMs = options.registerTimeoutMs ?? WINDOWS_REGISTER_TIMEOUT_MS;

  const psPath = findWindowsPowerShell(options);
  if (!psPath) {
    return {
      ok: false,
      providerId: WINDOWS_TOAST_PROVIDER_ID,
      state: 'unavailable',
      registered: false,
      registryOk: false,
      shortcutAumidSet: false,
      aumid,
      hasIcon: false,
      iconSource: null,
      reason: 'powershell-missing',
      error: 'PowerShell executable not found',
    };
  }

  const { registerScriptPath } = getWindowsScriptPaths();
  let scriptContent;
  try {
    scriptContent = readFileSync(registerScriptPath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      providerId: WINDOWS_TOAST_PROVIDER_ID,
      state: 'unavailable',
      registered: false,
      registryOk: false,
      shortcutAumidSet: false,
      aumid,
      hasIcon: false,
      iconSource: null,
      reason: 'script-missing',
      error: `bundled Windows registration script unreadable: ${err?.message || String(err)}`,
    };
  }

  const shortcutIcon = resolveWindowsShortcutIcon(options);
  const toastIcon = resolveWindowsToastIcon(options);
  const paths = getWindowsRegistrationPaths(options);
  const stamp = computeRegistrationStamp({
    scriptContent,
    aumid,
    iconPath: shortcutIcon?.path || '',
    shortcutPath: paths.shortcutPath || '',
  });

  const current = readWindowsRegistrationStatus(options);
  if (
    !options.forceRegister &&
    current.registered &&
    current.shortcutAumidSet &&
    current.manifest?.stamp === stamp &&
    (!paths.shortcutPath || safeExists(existsSync, paths.shortcutPath))
  ) {
    return {
      ok: true,
      providerId: WINDOWS_TOAST_PROVIDER_ID,
      state: 'ready',
      registered: true,
      registryOk: true,
      shortcutAumidSet: true,
      aumid,
      shortcutPath: current.shortcutPath,
      hasIcon: Boolean(toastIcon || shortcutIcon || current.hasIcon),
      iconSource: toastIcon?.source || shortcutIcon?.source || current.iconSource || null,
      shortcutIconSource: shortcutIcon?.source || null,
      reason: 'cached',
      error: null,
    };
  }

  const { args, env } = buildWindowsRegistrationInvocation({
    ...options,
    aumid,
    shortcutIconPath: shortcutIcon?.path || '',
    targetExe: options.targetExe || psPath,
  });

  try {
    const out = await execFileAsync(psPath, args, {
      timeout: timeoutMs,
      windowsHide: true,
      env,
    });
    const parsed = parseJsonOutput(out?.stdout || '');
    const registryOk = Boolean(parsed && parsed.registryOk !== false && parsed.ok !== false);
    const shortcutAumidSet = Boolean(parsed && parsed.shortcutAumidSet === true);
    const registered = Boolean(parsed?.ok === true && registryOk && shortcutAumidSet);

    if (!registered) {
      const errorMsg =
        parsed?.error ||
        (!shortcutAumidSet
          ? 'Windows Start Menu shortcut AUMID (IPropertyStore) registration did not succeed'
          : 'Windows AUMID registration returned incomplete status');
      return {
        ok: false,
        providerId: WINDOWS_TOAST_PROVIDER_ID,
        state: 'degraded',
        registered: false,
        registryOk,
        shortcutAumidSet,
        aumid: FALLBACK_POWERSHELL_AUMID,
        shortcutPath: parsed?.shortcutPath || paths.shortcutPath || null,
        hasIcon: Boolean(toastIcon || shortcutIcon),
        iconSource: toastIcon?.source || shortcutIcon?.source || null,
        shortcutIconSource: shortcutIcon?.source || null,
        reason: 'registration-incomplete',
        error: errorMsg,
      };
    }

    mkdirSync(paths.runtimeDir, { recursive: true });
    const manifest = {
      stamp,
      aumid,
      registered: true,
      registryOk: true,
      shortcutAumidSet: true,
      shortcutPath: parsed?.shortcutPath || paths.shortcutPath || null,
      registryPath: parsed?.registryPath || `HKCU:\\Software\\Classes\\AppUserModelId\\${aumid}`,
      hasIcon: Boolean(toastIcon || shortcutIcon),
      iconSource: toastIcon?.source || shortcutIcon?.source || null,
      shortcutIconSource: shortcutIcon?.source || null,
      registeredAt: new Date().toISOString(),
      error: null,
    };
    writeFileSync(paths.manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    return {
      ok: true,
      providerId: WINDOWS_TOAST_PROVIDER_ID,
      state: 'ready',
      registered: true,
      registryOk: true,
      shortcutAumidSet: true,
      aumid,
      shortcutPath: manifest.shortcutPath,
      hasIcon: Boolean(toastIcon || shortcutIcon),
      iconSource: toastIcon?.source || shortcutIcon?.source || null,
      shortcutIconSource: shortcutIcon?.source || null,
      reason: 'registered',
      error: null,
    };
  } catch (err) {
    const errorMsg = `Windows AUMID registration failed: ${err?.message || String(err)}`;
    return {
      ok: false,
      providerId: WINDOWS_TOAST_PROVIDER_ID,
      state: 'degraded',
      registered: false,
      registryOk: false,
      shortcutAumidSet: false,
      aumid: FALLBACK_POWERSHELL_AUMID,
      shortcutPath: paths.shortcutPath || null,
      hasIcon: Boolean(toastIcon || shortcutIcon),
      iconSource: toastIcon?.source || shortcutIcon?.source || null,
      shortcutIconSource: shortcutIcon?.source || null,
      reason: 'registration-failed',
      error: errorMsg,
    };
  }
}

function safeExists(existsSync, targetPath) {
  try {
    return Boolean(targetPath && existsSync(targetPath));
  } catch {
    return false;
  }
}

export function probeWindowsProviders(options = {}) {
  const psPath = findWindowsPowerShell(options);
  if (!psPath) return [];

  const status = options.windowsStatus || readWindowsRegistrationStatus(options);
  const hasToastIcon = Boolean(resolveWindowsToastIcon(options) || status.hasIcon);

  return [
    {
      id: WINDOWS_TOAST_PROVIDER_ID,
      command: psPath,
      pluginOwned: true,
      fallback: false,
      built: true,
      registered: status.registered,
      state: status.registered ? 'ready' : status.error ? 'degraded' : 'pending-registration',
      aumid: status.registered ? status.aumid : WINDOWS_PLUGIN_AUMID,
      supportsCustomIcon: hasToastIcon,
      supportsAppIdentity: status.registered,
      supportsBundleSender: false,
      supportsActionUrl: true,
    },
    {
      id: WINDOWS_BALLOON_PROVIDER_ID,
      command: psPath,
      pluginOwned: false,
      fallback: true,
      built: true,
      registered: true,
      state: 'fallback',
      supportsCustomIcon: false,
      supportsAppIdentity: false,
      supportsBundleSender: false,
      supportsActionUrl: false,
    },
  ];
}

export function buildWindowsPowerShellInvocation(providerId, payload, options = {}) {
  const clean = sanitizeNotificationPayload(payload);
  const { toastScriptPath, balloonScriptPath } = getWindowsScriptPaths();
  const isBalloon = providerId === WINDOWS_BALLOON_PROVIDER_ID;
  const scriptPath = isBalloon ? balloonScriptPath : toastScriptPath;

  const iconPath = isBalloon
    ? (options.shortcutIconPath || resolveWindowsShortcutIcon(options)?.path || options.iconPath || '')
    : (options.toastIconPath || options.iconPath || resolveWindowsToastIcon(options)?.path || '');

  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
  ];

  const env = {
    ...(options.baseEnv || process.env),
    DSH_NOTIFY_TITLE: clean.title || DSH_APP_NAME,
    DSH_NOTIFY_SUBTITLE: clean.subtitle || '',
    DSH_NOTIFY_BODY: clean.body || clean.title || DSH_APP_NAME,
    DSH_NOTIFY_ICON: iconPath,
    DSH_NOTIFY_AUMID: options.aumid || WINDOWS_PLUGIN_AUMID,
    DSH_NOTIFY_SILENT: clean.silent ? '1' : '0',
    DSH_NOTIFY_TAG: clean.tag || '',
    DSH_NOTIFY_URL: clean.url || '',
  };

  return { scriptPath, args, env };
}

export async function sendWindowsNotification(payload, options = {}) {
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const providers = options.providers || probeWindowsProviders(options);
  const toastIcon = options.toastIconPath
    ? { path: options.toastIconPath }
    : options.iconPath
      ? { path: options.iconPath }
      : resolveWindowsToastIcon(options);
  const shortcutIcon = options.shortcutIconPath
    ? { path: options.shortcutIconPath }
    : resolveWindowsShortcutIcon(options);

  if (!providers.length) {
    return {
      ok: false,
      provider: null,
      fallbackUsed: false,
      error: 'no Windows notification provider available',
    };
  }

  const errors = [];
  for (const provider of providers) {
    let aumid = options.aumid || provider.aumid || WINDOWS_PLUGIN_AUMID;
    let registered = Boolean(provider.registered);

    if (provider.id === WINDOWS_TOAST_PROVIDER_ID && !registered && options.autoProvision !== false) {
      const reg = await ensureWindowsNotifierReady(options);
      if (reg.ok && reg.registered) {
        registered = true;
        aumid = reg.aumid;
      } else {
        aumid = FALLBACK_POWERSHELL_AUMID;
        if (reg.error) errors.push(`register-aumid: ${reg.error}`);
      }
    }

    const { args, env } = buildWindowsPowerShellInvocation(provider.id, payload, {
      ...options,
      baseEnv: options.env,
      toastIconPath: toastIcon?.path || '',
      shortcutIconPath: shortcutIcon?.path || '',
      aumid,
    });

    try {
      const out = await execFileAsync(provider.command, args, {
        timeout: timeoutMs,
        windowsHide: true,
        env,
      });
      const ack = parseJsonOutput(out?.stdout || '');
      const isFallback = provider.id === WINDOWS_BALLOON_PROVIDER_ID;
      return {
        ok: true,
        provider: provider.id,
        pluginOwned: !isFallback,
        fallbackUsed: isFallback,
        fallbackReason: isFallback ? errors.join('; ') || 'winrt toast failed' : undefined,
        usedIcon: ack ? Boolean(ack.usedIcon) : Boolean(provider.supportsCustomIcon && toastIcon?.path),
        aumid: isFallback ? undefined : ack?.aumid || aumid,
        registered: isFallback ? false : registered,
      };
    } catch (err) {
      errors.push(`${provider.id}: ${err?.message || String(err)}`);
    }
  }

  return {
    ok: false,
    provider: providers[providers.length - 1]?.id || null,
    fallbackUsed: false,
    error: errors.join('; ') || 'Windows notification failed',
  };
}
