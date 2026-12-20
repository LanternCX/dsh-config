// Windows plugin-owned native notification adapter (HKCU AUMID + WinRT Toast via PowerShell).
import { execFile as execFileCb } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFileCb);
const DIR = path.dirname(fileURLToPath(import.meta.url));
const REGISTER_SCRIPT = path.join(DIR, 'windows', 'register-aumid.ps1');
const TOAST_SCRIPT = path.join(DIR, 'windows', 'send-toast.ps1');
export const WINDOWS_AUMID = 'DeepSeek.Harness.WebNotify';

let registeredOnce = false;

export function resetWindowsRegistrationCache() {
  registeredOnce = false;
}

export function findDshWindowsIcon(options = {}) {
  const env = options.env ?? process.env;
  const exists = options.existsSync ?? fs.existsSync;
  const roots = [
    env.DSH_APP_PATH,
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness'),
    env.ProgramFiles && path.join(env.ProgramFiles, 'DeepSeek Harness'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'DeepSeek Harness'),
  ].filter(Boolean);

  for (const root of roots) {
    for (const rel of ['resources/icon.png', 'resources/app.ico', 'icon.png', 'app.ico']) {
      const full = path.join(root, rel);
      if (exists(full)) return full;
    }
  }
  return '';
}

function getShortcutPath(env = process.env) {
  if (!env.APPDATA) return '';
  return path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'DeepSeek Harness Notifier.lnk');
}

function psArgs(scriptPath) {
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath];
}

export async function ensureWindowsAumid(options = {}) {
  const env = options.env ?? process.env;
  const exists = options.existsSync ?? fs.existsSync;
  const shortcutPath = getShortcutPath(env);
  if (registeredOnce && (!shortcutPath || exists(shortcutPath))) return;

  const run = options.execFile ?? ((cmd, args, opts) => execFileAsync(cmd, args, opts));
  const icon = findDshWindowsIcon(options);
  await run('powershell.exe', psArgs(REGISTER_SCRIPT), {
    timeout: 15000,
    windowsHide: true,
    env: {
      ...env,
      DSH_NOTIFY_AUMID: WINDOWS_AUMID,
      DSH_NOTIFY_APP_NAME: 'DeepSeek Harness',
      DSH_NOTIFY_ICON: icon,
    },
  });
  registeredOnce = true;
}

export async function sendWindowsNotification(payload, options = {}) {
  const env = options.env ?? process.env;
  const run = options.execFile ?? ((cmd, args, opts) => execFileAsync(cmd, args, opts));
  const icon = findDshWindowsIcon(options);
  try {
    await ensureWindowsAumid(options);
    await run('powershell.exe', psArgs(TOAST_SCRIPT), {
      timeout: 10000,
      windowsHide: true,
      env: {
        ...env,
        DSH_NOTIFY_AUMID: WINDOWS_AUMID,
        DSH_NOTIFY_TITLE: payload.title,
        DSH_NOTIFY_BODY: payload.body,
        DSH_NOTIFY_ICON: icon,
        DSH_NOTIFY_TAG: payload.tag || '',
        DSH_NOTIFY_URL: payload.url || '',
      },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'windows-toast-failed' };
  }
}
