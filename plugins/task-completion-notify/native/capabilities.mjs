// Host capability probing, auto-provisioning, and DSH icon discovery for macOS and Windows.

import { DSH_APP_NAME, DSH_BUNDLE_ID, normalizePlatform } from './protocol.mjs';
import {
  MACOS_NOTIFIER_BUNDLE_ID,
  ensureMacOsNotifierReady,
  getMacOsDshIconCandidates,
  probeMacOsProviders,
  readMacOsNotifierStatus,
  resolveMacOsDshIcon,
} from './adapters/macos.mjs';
import {
  WINDOWS_PLUGIN_AUMID,
  ensureWindowsNotifierReady,
  getWindowsDshIconCandidates,
  probeWindowsProviders,
  readWindowsRegistrationStatus,
  resolveWindowsDshIcon,
} from './adapters/windows.mjs';

export function isRemoteHostSession(env = process.env) {
  if (!env || typeof env !== 'object') return false;
  if (env.DSH_REMOTE_HOST === '1' || env.DSH_REMOTE_HOST === 'true') return true;
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  return false;
}

export function getDshIconCandidates(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  if (platform === 'darwin') {
    return getMacOsDshIconCandidates(options).map((c) => c.path);
  }
  if (platform === 'win32') {
    return getWindowsDshIconCandidates(options).map((c) => c.path);
  }
  if (typeof options.iconPath === 'string' && options.iconPath.trim()) {
    return [options.iconPath.trim()];
  }
  return [];
}

export function resolveDshIconAsset(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  if (platform === 'darwin') {
    return resolveMacOsDshIcon(options);
  }
  if (platform === 'win32') {
    return resolveWindowsDshIcon(options);
  }
  return null;
}

export function resolveDshIconPath(options = {}) {
  return resolveDshIconAsset(options)?.path || null;
}

export async function ensureNativeProviderReady(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const env = options.env || process.env;
  const mode = options.mode === 'local' || options.mode === 'disabled' ? options.mode : 'auto';
  const remoteSession = isRemoteHostSession(env);

  if (mode === 'disabled') {
    return {
      ok: false,
      platform,
      state: 'disabled',
      reason: 'disabled-by-config',
      error: null,
    };
  }

  if (mode === 'auto' && remoteSession) {
    return {
      ok: false,
      platform,
      state: 'skipped',
      reason: 'remote-host-session',
      error: null,
    };
  }

  if (platform === 'darwin') {
    return {
      platform,
      ...(await ensureMacOsNotifierReady(options)),
    };
  }

  if (platform === 'win32') {
    return {
      platform,
      ...(await ensureWindowsNotifierReady(options)),
    };
  }

  return {
    ok: false,
    platform,
    state: 'unavailable',
    reason: 'unsupported-platform',
    error: null,
  };
}

export function probeHostCapabilities(options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const env = options.env || process.env;
  const mode = options.mode === 'local' || options.mode === 'disabled' ? options.mode : 'auto';
  const remoteSession = isRemoteHostSession(env);
  const setup = options.providerSetup || null;

  if (mode === 'disabled') {
    return {
      available: false,
      platform,
      reason: 'disabled-by-config',
      remoteSession,
      appName: DSH_APP_NAME,
      bundleId: platform === 'darwin' ? MACOS_NOTIFIER_BUNDLE_ID : DSH_BUNDLE_ID,
      aumid: platform === 'win32' ? WINDOWS_PLUGIN_AUMID : null,
      iconPath: null,
      iconSource: null,
      hasDshIcon: false,
      preferredProvider: null,
      diagnostics: {
        state: 'disabled',
        providerId: null,
        pluginOwned: false,
        built: false,
        registered: false,
        fallbackActive: false,
        reason: 'disabled-by-config',
        error: null,
      },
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
      bundleId: platform === 'darwin' ? MACOS_NOTIFIER_BUNDLE_ID : DSH_BUNDLE_ID,
      aumid: platform === 'win32' ? WINDOWS_PLUGIN_AUMID : null,
      iconPath: null,
      iconSource: null,
      hasDshIcon: false,
      preferredProvider: null,
      diagnostics: {
        state: 'skipped',
        providerId: null,
        pluginOwned: false,
        built: false,
        registered: false,
        fallbackActive: false,
        reason: 'remote-host-session',
        error: null,
      },
      providers: [],
    };
  }

  let providers = [];
  let diagnostics = {
    state: 'unavailable',
    providerId: null,
    pluginOwned: false,
    built: false,
    registered: false,
    fallbackActive: false,
    reason: 'unsupported-platform',
    error: null,
  };

  if (platform === 'darwin') {
    const macosStatus =
      setup && setup.providerId === 'macos-dsh-notifier'
        ? setup
        : readMacOsNotifierStatus(options);
    providers = probeMacOsProviders({ ...options, macosStatus });
    const preferred = providers[0] || null;
    diagnostics = {
      state:
        preferred?.pluginOwned && preferred.built && preferred.registered
          ? 'ready'
          : preferred
            ? 'degraded'
            : 'unavailable',
      providerId: preferred?.id || null,
      pluginOwned: Boolean(preferred?.pluginOwned),
      built: Boolean(macosStatus.built),
      registered: Boolean(macosStatus.registered),
      fallbackActive: Boolean(preferred?.fallback),
      reason: setup?.reason || (preferred?.pluginOwned ? macosStatus.state : preferred ? 'fallback-only' : 'no-provider'),
      error: setup?.error || macosStatus.error || null,
    };
  } else if (platform === 'win32') {
    const windowsStatus =
      setup && setup.providerId === 'windows-dsh-toast'
        ? setup
        : readWindowsRegistrationStatus(options);
    providers = probeWindowsProviders({ ...options, windowsStatus });
    const preferred = providers[0] || null;
    diagnostics = {
      state:
        preferred?.pluginOwned && preferred.registered
          ? 'ready'
          : preferred
            ? 'degraded'
            : 'unavailable',
      providerId: preferred?.id || null,
      pluginOwned: Boolean(preferred?.pluginOwned),
      built: Boolean(preferred),
      registered: Boolean(windowsStatus.registered),
      fallbackActive: Boolean(preferred?.fallback),
      reason: setup?.reason || (preferred?.pluginOwned ? windowsStatus.state : preferred ? 'fallback-only' : 'no-provider'),
      error: setup?.error || windowsStatus.error || null,
    };
  }

  const iconAsset = resolveDshIconAsset({ ...options, platform });
  const preferred = providers[0] || null;
  const available = providers.length > 0;
  const hasDshIcon = Boolean(iconAsset || setup?.hasIcon);

  return {
    available,
    platform,
    reason: available
      ? diagnostics.state === 'ready'
        ? 'ready'
        : 'degraded'
      : platform === 'darwin' || platform === 'win32'
        ? 'no-provider'
        : 'unsupported-platform',
    remoteSession,
    appName: DSH_APP_NAME,
    bundleId: platform === 'darwin' ? (options.bundleId || MACOS_NOTIFIER_BUNDLE_ID) : DSH_BUNDLE_ID,
    aumid: platform === 'win32' ? (setup?.aumid || options.aumid || WINDOWS_PLUGIN_AUMID) : null,
    iconPath: iconAsset?.path || null,
    iconSource: iconAsset?.source || setup?.iconSource || null,
    hasDshIcon,
    preferredProvider: preferred ? preferred.id : null,
    diagnostics,
    providers: providers.map((p) => ({
      id: p.id,
      pluginOwned: Boolean(p.pluginOwned),
      fallback: Boolean(p.fallback),
      built: Boolean(p.built),
      registered: Boolean(p.registered),
      state: p.state || 'unknown',
      supportsCustomIcon: Boolean(p.supportsCustomIcon),
      supportsAppIdentity: Boolean(p.supportsAppIdentity),
      supportsBundleSender: Boolean(p.supportsBundleSender),
      supportsActionUrl: Boolean(p.supportsActionUrl),
    })),
    _resolvedProviders: providers,
  };
}

export function toPublicCapabilities(capabilities) {
  if (!capabilities || typeof capabilities !== 'object') return null;
  const { _resolvedProviders, iconPath, ...rest } = capabilities;
  return {
    ...rest,
    hasDshIcon: Boolean(rest.hasDshIcon || iconPath),
  };
}
