// Host-side native notification dispatcher for task-completion-notify.
//
// Automatically provisions (builds/installs/registers) the platform's
// plugin-owned notification provider once per host lifetime (single-flight),
// exposes live capabilities & diagnostics, and routes delivery to macOS or Windows.

import { ensureNativeProviderReady, probeHostCapabilities } from './capabilities.mjs';
import { sendMacOsNotification } from './adapters/macos.mjs';
import { sendWindowsNotification } from './adapters/windows.mjs';
import { sanitizeNotificationPayload } from './protocol.mjs';

export function createHostDispatcher(options = {}) {
  let setupResult = null;
  let setupPromise = null;

  const ensureReady = async (overrideOptions = {}) => {
    const force = overrideOptions.force === true;
    if (options.autoProvision === false && !force) {
      return setupResult;
    }
    if (setupResult && !force) {
      return setupResult;
    }
    if (setupPromise && !force) {
      return setupPromise;
    }

    const run = ensureNativeProviderReady({ ...options, ...overrideOptions })
      .then((result) => {
        setupResult = result;
        setupPromise = null;
        return result;
      })
      .catch((err) => {
        setupResult = {
          ok: false,
          state: 'unavailable',
          reason: 'provision-error',
          error: err?.message || String(err),
        };
        setupPromise = null;
        return setupResult;
      });

    setupPromise = run;
    return run;
  };

  const probe = () =>
    probeHostCapabilities({
      ...options,
      providerSetup: setupResult,
    });

  const probeAsync = async (overrideOptions = {}) => {
    if (options.autoProvision !== false) {
      await ensureReady(overrideOptions);
    }
    return probe();
  };

  return {
    ensureReady,
    probe,
    probeAsync,
    async send(rawPayload, sendOptions = {}) {
      if (options.autoProvision !== false && sendOptions.autoProvision !== false) {
        await ensureReady();
      }

      const capabilities = probe();
      if (!capabilities.available) {
        return {
          ok: false,
          provider: null,
          platform: capabilities.platform,
          reason: capabilities.reason,
          diagnostics: capabilities.diagnostics,
          error: `native notifications unavailable (${capabilities.reason})`,
        };
      }

      const payload = sanitizeNotificationPayload(rawPayload);
      if (!payload.title && !payload.body) {
        return {
          ok: false,
          provider: null,
          platform: capabilities.platform,
          reason: 'invalid-payload',
          error: 'notification title or body is required',
        };
      }

      const adapterOptions = {
        ...options,
        ...sendOptions,
        providers: capabilities._resolvedProviders,
        iconPath: capabilities.iconPath,
        bundleId: capabilities.bundleId,
        aumid: capabilities.aumid || undefined,
      };

      let result;
      if (capabilities.platform === 'darwin') {
        result = await sendMacOsNotification(payload, adapterOptions);
      } else if (capabilities.platform === 'win32') {
        result = await sendWindowsNotification(payload, adapterOptions);
      } else {
        result = {
          ok: false,
          provider: null,
          error: `unsupported platform: ${capabilities.platform}`,
        };
      }

      return {
        ...result,
        platform: capabilities.platform,
        reason: result.ok ? 'sent' : 'provider-failed',
      };
    },
  };
}
