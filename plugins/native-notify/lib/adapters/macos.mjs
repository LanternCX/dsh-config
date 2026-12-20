// macOS native system notification adapter.
// Priority order (capability-probed, zero external npm dependencies):
//   1. terminal-notifier (supports DSH bundle sender / custom icon / click URL / group)
//   2. alerter           (supports DSH bundle sender / custom icon / group)
//   3. osascript         (built-in macOS fallback; always available, no custom icon)

import { execFile as nodeExecFile } from 'node:child_process';
import { existsSync as nodeExistsSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  DEFAULT_COMMAND_TIMEOUT_MS,
  DSH_APP_NAME,
  DSH_BUNDLE_ID,
  sanitizeNotificationPayload,
} from '../protocol.mjs';

const defaultExecFileAsync = promisify(nodeExecFile);

const MACOS_TOOL_SEARCH_PATHS = Object.freeze({
  'terminal-notifier': [
    '/opt/homebrew/bin/terminal-notifier',
    '/usr/local/bin/terminal-notifier',
    '/usr/bin/terminal-notifier',
  ],
  alerter: [
    '/opt/homebrew/bin/alerter',
    '/usr/local/bin/alerter',
    '/usr/bin/alerter',
  ],
  osascript: ['/usr/bin/osascript'],
});

const MACOS_DSH_APP_PATHS = Object.freeze([
  '/Applications/DeepSeek Harness.app',
]);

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

export function isDshAppInstalledMacOs(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const env = options.env || process.env;
  const home = typeof env?.HOME === 'string' && env.HOME ? env.HOME : '';
  const candidates = [
    ...MACOS_DSH_APP_PATHS,
    ...(home ? [`${home}/Applications/DeepSeek Harness.app`] : []),
  ];
  return candidates.some((appPath) => {
    try {
      return existsSync(appPath);
    } catch {
      return false;
    }
  });
}

export function probeMacOsProviders(options = {}) {
  const providers = [];
  const dshAppInstalled = isDshAppInstalledMacOs(options);

  const terminalNotifierPath = findMacOsTool('terminal-notifier', options);
  if (terminalNotifierPath) {
    providers.push({
      id: 'macos-terminal-notifier',
      command: terminalNotifierPath,
      supportsCustomIcon: true,
      supportsBundleSender: dshAppInstalled,
      supportsActionUrl: true,
    });
  }

  const alerterPath = findMacOsTool('alerter', options);
  if (alerterPath) {
    providers.push({
      id: 'macos-alerter',
      command: alerterPath,
      supportsCustomIcon: true,
      supportsBundleSender: dshAppInstalled,
      supportsActionUrl: false,
    });
  }

  const osascriptPath = findMacOsTool('osascript', options);
  if (osascriptPath) {
    providers.push({
      id: 'macos-osascript',
      command: osascriptPath,
      supportsCustomIcon: false,
      supportsBundleSender: false,
      supportsActionUrl: false,
    });
  }

  return providers;
}

export function buildTerminalNotifierArgs(payload, options = {}) {
  const clean = sanitizeNotificationPayload(payload);
  const args = [
    '-title',
    clean.title || DSH_APP_NAME,
    '-message',
    clean.body || clean.title || DSH_APP_NAME,
  ];
  if (clean.subtitle) {
    args.push('-subtitle', clean.subtitle);
  }
  if (clean.tag) {
    args.push('-group', clean.tag);
  }
  if (!clean.silent) {
    args.push('-sound', 'default');
  }
  if (options.useBundleSender && options.bundleId) {
    args.push('-sender', options.bundleId);
  } else if (options.iconPath) {
    args.push('-appIcon', options.iconPath);
  }
  if (options.iconPath && options.useBundleSender) {
    // When -sender already supplies the DSH app icon, keep notification crisp without duplicating contentImage.
  }
  if (clean.url) {
    args.push('-open', clean.url);
  }
  return args;
}

export function buildAlerterArgs(payload, options = {}) {
  const clean = sanitizeNotificationPayload(payload);
  const args = [
    '-title',
    clean.title || DSH_APP_NAME,
    '-message',
    clean.body || clean.title || DSH_APP_NAME,
    '-timeout',
    '10',
  ];
  if (clean.subtitle) {
    args.push('-subtitle', clean.subtitle);
  }
  if (clean.tag) {
    args.push('-group', clean.tag);
  }
  if (!clean.silent) {
    args.push('-sound', 'default');
  }
  if (options.useBundleSender && options.bundleId) {
    args.push('-sender', options.bundleId);
  } else if (options.iconPath) {
    args.push('-appIcon', options.iconPath);
  }
  return args;
}

/**
 * Build safe osascript argv using `on run argv` so user/session text is never
 * interpolated into AppleScript source code.
 */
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

export async function sendMacOsNotification(payload, options = {}) {
  const execFileAsync = options.execFileAsync || defaultExecFileAsync;
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  const providers = options.providers || probeMacOsProviders(options);
  const iconPath = options.iconPath || null;
  const bundleId = options.bundleId || DSH_BUNDLE_ID;

  if (!providers.length) {
    return {
      ok: false,
      provider: null,
      error: 'no macOS notification provider available',
    };
  }

  const errors = [];
  for (const provider of providers) {
    let args;
    if (provider.id === 'macos-terminal-notifier') {
      args = buildTerminalNotifierArgs(payload, {
        iconPath,
        bundleId,
        useBundleSender: Boolean(provider.supportsBundleSender),
      });
    } else if (provider.id === 'macos-alerter') {
      args = buildAlerterArgs(payload, {
        iconPath,
        bundleId,
        useBundleSender: Boolean(provider.supportsBundleSender),
      });
    } else if (provider.id === 'macos-osascript') {
      args = buildOsascriptArgs(payload);
    } else {
      continue;
    }

    try {
      await execFileAsync(provider.command, args, {
        timeout: timeoutMs,
        windowsHide: true,
      });
      return {
        ok: true,
        provider: provider.id,
        usedIcon: Boolean(
          provider.supportsCustomIcon && (provider.supportsBundleSender || iconPath),
        ),
      };
    } catch (err) {
      errors.push(`${provider.id}: ${err?.message || String(err)}`);
    }
  }

  return {
    ok: false,
    provider: providers[providers.length - 1]?.id || null,
    error: errors.join('; ') || 'macOS notification failed',
  };
}
