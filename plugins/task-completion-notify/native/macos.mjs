// macOS plugin-owned native notification helper (.app bundle with DSH icon.icns).
import { execFile as execFileCb, spawn as spawnCb } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFileCb);
const DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.join(DIR, 'macos', 'dsh-notifier.m');
const PLIST_TEMPLATE = path.join(DIR, 'macos', 'Info.plist.template');
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const DEFAULT_BUNDLE_ID = 'com.lanterncx.dsh.notify';
const APP_NAME = 'DeepSeek Harness';
const EXEC_NAME = 'dsh-notifier';

export function resolveMacosAppPaths(options = {}) {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? os.homedir();
  const dshHome = env.DSH_HOME || path.join(home, '.dsh');
  const appDir = path.join(dshHome, 'runtime', 'task-completion-notify', 'DeepSeek Harness Notifier.app');
  const contentsDir = path.join(appDir, 'Contents');
  return {
    appDir,
    contentsDir,
    macOSDir: path.join(contentsDir, 'MacOS'),
    resourcesDir: path.join(contentsDir, 'Resources'),
    binaryPath: path.join(contentsDir, 'MacOS', EXEC_NAME),
    plistPath: path.join(contentsDir, 'Info.plist'),
    iconPath: path.join(contentsDir, 'Resources', 'icon.icns'),
  };
}

export function findDshMacIcon(options = {}) {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? os.homedir();
  const exists = options.existsSync ?? fs.existsSync;
  const candidates = [];
  if (env.DSH_APP_PATH) {
    candidates.push(
      path.join(env.DSH_APP_PATH, 'Contents', 'Resources', 'icon.icns'),
      path.join(env.DSH_APP_PATH, 'icon.icns'),
    );
  }
  candidates.push(
    '/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns',
    path.join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'icon.icns'),
  );
  return candidates.find((p) => exists(p)) || null;
}

function mtimeMs(filePath) {
  try { return fs.statSync(filePath).mtimeMs; } catch { return 0; }
}

export async function ensureMacosHelper(options = {}) {
  const paths = resolveMacosAppPaths(options);
  const bundleId = options.bundleId || DEFAULT_BUNDLE_ID;
  const run = options.execFile ?? ((cmd, args, opts) => execFileAsync(cmd, args, opts));
  const binMtime = mtimeMs(paths.binaryPath);
  const srcMtime = Math.max(mtimeMs(SOURCE_PATH), mtimeMs(PLIST_TEMPLATE));
  const plistOk = fs.existsSync(paths.plistPath) && fs.readFileSync(paths.plistPath, 'utf8').includes(bundleId);
  if (binMtime > 0 && binMtime >= srcMtime && plistOk) return paths;

  fs.mkdirSync(paths.macOSDir, { recursive: true });
  fs.mkdirSync(paths.resourcesDir, { recursive: true });

  const dshIcon = findDshMacIcon(options);
  if (dshIcon) fs.copyFileSync(dshIcon, paths.iconPath);

  const plist = fs.readFileSync(PLIST_TEMPLATE, 'utf8')
    .replaceAll('{{APP_NAME}}', APP_NAME)
    .replaceAll('{{EXECUTABLE_NAME}}', EXEC_NAME)
    .replaceAll('{{ICON_FILE}}', dshIcon ? 'icon.icns' : '')
    .replaceAll('{{BUNDLE_ID}}', bundleId)
    .replaceAll('{{VERSION}}', '0.1.0');
  fs.writeFileSync(paths.plistPath, plist, 'utf8');

  await run('/usr/bin/clang', ['-fobjc-arc', '-framework', 'Cocoa', '-framework', 'UserNotifications', SOURCE_PATH, '-o', paths.binaryPath], { timeout: 30000 });
  fs.chmodSync(paths.binaryPath, 0o755);
  try { await run('/usr/bin/codesign', ['--force', '--sign', '-', paths.appDir], { timeout: 15000 }); } catch { /* best effort */ }
  try { await run(LSREGISTER, ['-f', paths.appDir], { timeout: 10000 }); } catch { /* best effort */ }
  return paths;
}

export async function sendMacosNotification(payload, options = {}) {
  let paths;
  try {
    paths = await ensureMacosHelper(options);
  } catch (err) {
    return { ok: false, error: err?.message || 'macos-build-failed' };
  }

  const args = ['--title', payload.title, '--message', payload.body];
  if (payload.tag) args.push('--group', payload.tag);
  if (payload.url) args.push('--open', payload.url);
  const spawnFn = options.spawn ?? spawnCb;

  return new Promise((resolve) => {
    const child = spawnFn(paths.binaryPath, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.removeAllListeners();
      child.removeAllListeners();
      if (result.ok) {
        child.stdout?.destroy?.();
        child.unref?.();
      }
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.stdout?.destroy?.();
      child.unref?.();
      done({ ok: false, error: 'macos-ack-timeout' });
    }, options.ackTimeoutMs ?? 5000);

    child.stdout?.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      try {
        const ack = JSON.parse(buf.slice(0, nl));
        const visible = ack?.ok === true && ack?.authorized === true && ack?.alertEnabled === true;
        done(visible ? { ok: true } : { ok: false, error: ack?.error || 'macos-not-authorized' });
      } catch {
        done({ ok: false, error: 'macos-invalid-ack' });
      }
    });
    child.on('error', (err) => done({ ok: false, error: err?.message || 'macos-spawn-failed' }));
    child.on('exit', (code) => done({ ok: false, error: `macos-exit-${code}` }));
  });
}
