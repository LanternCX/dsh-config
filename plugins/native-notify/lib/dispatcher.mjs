// Thin host-side native notification dispatcher.
// Delegates to macOS or Windows adapters based on probed capabilities.

import { probeHostCapabilities } from './capabilities.mjs';
import { sendMacOsNotification } from './adapters/macos.mjs';
import { sendWindowsNotification } from './adapters/windows.mjs';
import { sanitizeNotificationPayload } from './protocol.mjs';

export function createHostDispatcher(options = {}) {
  const probe = () => probeHostCapabilities(options);

  return {
    probe,
    async send(rawPayload, sendOptions = {}) {
      const capabilities = probe();
      if (!capabilities.available) {
        return {
          ok: false,
          provider: null,
          platform: capabilities.platform,
          reason: capabilities.reason,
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
