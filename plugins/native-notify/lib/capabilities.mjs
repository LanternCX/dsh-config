// Host capability probing & DSH icon discovery for macOS and Windows.

import { existsSync as nodeExistsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DSH_APP_NAME, DSH_BUNDLE_ID, normalizePlatform } from './protocol.mjs';
import { probeMacOsProviders } from './adapters/macos.mjs';
import { probeWindowsProviders } from './adapters/windows.mjs';

export function isRemoteHostSession(env = process.env) {
  if (!env || typeof env !== 'object') return false;
  if (env.DSH_REMOTE_HOST === '1' || env.DSH_REMOTE_HOST === 'true') return true;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  return false;
}

export function getDshIconCandidates(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const env = options.env || process.env;
  const home = options.homeDir || env?.HOME || env?.USERPROFILE || homedir();
  const dshHome = env?.DSH_HOME || (home ? join(home, '.dsh') : '');
  const candidates = [];

  if (typeof options.iconPath === 'string' && options.iconPath.trim()) {
    candidates.push(options.iconPath.trim());
  }

  if (platform === 'darwin') {
    candidates.push('/Applications/DeepSeek Harness.app/Contents/Resources/icon.png');
    if (home) {
      candidates.push(`${home}/Applications/DeepSeek Harness.app/Contents/Resources/icon.png`);
    }
    if (dshHome) {
      candidates.push(
        `${dshHome}/profiles/web/node_modules/@deepseek-ai/dsh-web-frontend/dist/icon-192.png`,
        `${dshHome}/profiles/web/node_modules/@deepseek-ai/dsh-web-frontend/dist/apple-touch-icon.png`,
      );
    }
  } else if (platform === 'win32') {
    const localAppData = env?.LOCALAPPDATA || (home ? `${home}\\AppData\\Local` : '');
    const programFiles = env?.ProgramFiles || 'C:\\Program Files';
    if (localAppData) {
      candidates.push(
        `${localAppData}\\Programs\\DeepSeek Harness\\resources\\icon.png`,
        `${localAppData}\\Programs\\DeepSeek Harness\\resources\\app.ico`,
      );
    }
    candidates.push(
      `${programFiles}\\DeepSeek Harness\\resources\\icon.png`,
      `${programFiles}\\DeepSeek Harness\\resources\\app.ico`,
    );
    if (dshHome) {
      candidates.push(
        `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\icon-192.png`,
        `${dshHome}\\profiles\\web\\node_modules\\@deepseek-ai\\dsh-web-frontend\\dist\\apple-touch-icon.png`,
      );
    }
  }

  return [...new Set(candidates)];
}

export function resolveDshIconPath(options = {}) {
  const existsSync = options.existsSync || nodeExistsSync;
  const candidates = getDshIconCandidates(options);
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible paths.
    }
  }
  return null;
}

/**
 * Probe local host notification capabilities.
 * mode:
 *   - 'auto'     (default): enabled on local macOS/Windows desktop sessions; disabled over SSH/remote-host
 *   - 'local'             : force-enabled if OS providers exist
 *   - 'disabled'          : explicitly disabled
 */
export function probeHostCapabilities(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const env = options.env || process.env;
  const mode = options.mode === 'local' || options.mode === 'disabled' ? options.mode : 'auto';
  const remoteSession = isRemoteHostSession(env);

  if (mode === 'disabled') {
    return {
      available: false,
      platform,
      reason: 'disabled-by-config',
      remoteSession,
      appName: DSH_APP_NAME,
      bundleId: DSH_BUNDLE_ID,
      iconPath: null,
      hasDshIcon: false,
      preferredProvider: null,
      providers: [],
    };
  }

  if (mode === 'auto' && remoteSession) {
    return {
      available: false,
      platform,
      reason: 'remote-host-session',
      remoteSession: true,
      appName: DSH_APP_NAME,
      bundleId: DSH_BUNDLE_ID,
      iconPath: null,
      hasDshIcon: false,
      preferredProvider: null,
      providers: [],
    };
  }

  let providers = [];
  if (platform === 'darwin') {
    providers = probeMacOsProviders(options);
  } else if (platform === 'win32') {
    providers = probeWindowsProviders(options);
  }

  const iconPath = resolveDshIconPath({ ...options, platform });
  const preferred = providers[0] || null;
  const available = providers.length > 0;
  const hasDshIcon = Boolean(
    iconPath || providers.some((p) => p.supportsBundleSender),
  );

  return {
    available,
    platform,
    reason: available
      ? 'ready'
      : platform === 'darwin' || platform === 'win32'
        ? 'no-provider'
        : 'unsupported-platform',
    remoteSession,
    appName: DSH_APP_NAME,
    bundleId: DSH_BUNDLE_ID,
    iconPath,
    hasDshIcon,
    preferredProvider: preferred ? preferred.id : null,
    providers: providers.map((p) => ({
      id: p.id,
      supportsCustomIcon: Boolean(p.supportsCustomIcon),
      supportsBundleSender: Boolean(p.supportsBundleSender),
      supportsActionUrl: Boolean(p.supportsActionUrl),
    })),
    // Internal resolved providers with executable paths (stripped before HTTP serialization)
    _resolvedProviders: providers,
  };
}

export function toPublicCapabilities(capabilities) {
  if (!capabilities || typeof capabilities !== 'object') return null;
  const { _resolvedProviders, iconPath, ...rest } = capabilities;
  return {
    ...rest,
    // Do not leak arbitrary local filesystem paths over HTTP; expose boolean readiness only.
    hasDshIcon: Boolean(rest.hasDshIcon || iconPath),
  };
}
