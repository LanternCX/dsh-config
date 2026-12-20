// DSH Web client module for the thin layered notification adapter.
// Exposes `window.__DSH_NATIVE_NOTIFY__` for any Web plugin (including
// task-completion-notify) without modifying existing PR code or policies.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-native-notify',
  factory: () => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const API_CAPABILITIES_PATH = '/api/native-notify/capabilities';
    const API_SEND_PATH = '/api/native-notify/send';
    const SCENARIOS = Object.freeze({
      DESKTOP: 'desktop',
      LOCAL_WEB: 'local-web',
      REMOTE_WEB: 'remote-web',
      PURE_REMOTE: 'pure-remote',
    });
    const POLICIES = Object.freeze(['always', 'unfocused', 'never']);
    const DEFAULT_POLICY = 'unfocused';

    function normalizePolicy(value) {
      return POLICIES.includes(value) ? value : DEFAULT_POLICY;
    }

    function cleanText(value, max) {
      return String(value ?? '')
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    }

    function isLoopbackAddress(rawHost) {
      if (typeof rawHost !== 'string') return false;
      let host = rawHost.trim().toLowerCase();
      if (!host) return false;
      if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
      const zoneIdx = host.indexOf('%');
      if (zoneIdx !== -1) host = host.slice(0, zoneIdx);
      if (host === 'localhost' || host.endsWith('.localhost')) return true;
      if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
      if (host.startsWith('::ffff:')) host = host.slice(7);
      if (/^127(?:\.\d{1,3}){3}$/.test(host)) {
        return host.split('.').map(Number).every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
      }
      return false;
    }

    function normalizePlatform(raw) {
      const value = String(raw ?? '').trim().toLowerCase();
      if (!value) return 'unknown';
      if (value === 'darwin' || value.includes('mac') || value.includes('os x') || value.includes('macos')) return 'darwin';
      if (value === 'win32' || value.includes('win')) return 'win32';
      if (value === 'linux' || value.includes('linux')) return 'linux';
      return 'unknown';
    }

    function isDesktopRuntime() {
      const win = typeof globalThis !== 'undefined' ? globalThis.window : undefined;
      const nav = typeof globalThis !== 'undefined' ? globalThis.navigator : undefined;
      const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;
      if (win && (win.dshDesktopBoot || win.dshPlatform || win.__DSH_DESKTOP__)) return true;
      if (typeof nav?.userAgent === 'string' && /\bElectron\//i.test(nav.userAgent)) return true;
      if (doc?.documentElement?.hasAttribute?.('data-windows-titlebar')) return true;
      return false;
    }

    function detectClientPlatform() {
      const nav = typeof globalThis !== 'undefined' ? globalThis.navigator : undefined;
      for (const item of [nav?.userAgentData?.platform, nav?.platform, nav?.userAgent]) {
        const normalized = normalizePlatform(item);
        if (normalized !== 'unknown') return normalized;
      }
      return 'unknown';
    }

    function isValidLocalHelperUrl(rawUrl) {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
      try {
        const parsed = new URL(rawUrl.trim());
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && isLoopbackAddress(parsed.hostname);
      } catch {
        return false;
      }
    }

    function resolveBrowserIconUrl() {
      const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;
      if (!doc) return undefined;
      if (typeof doc.querySelector === 'function') {
        for (const selector of ['link[rel="apple-touch-icon"]', 'link[rel="icon"][sizes="192x192"]', 'link[rel="icon"]']) {
          const link = doc.querySelector(selector);
          if (link && typeof link.href === 'string' && link.href.length > 0) return link.href;
        }
      }
      try {
        if (typeof doc.baseURI === 'string' && doc.baseURI.length > 0) {
          return new URL('./apple-touch-icon.png', doc.baseURI).href;
        }
      } catch {
        // Ignore unresolvable baseURI.
      }
      return undefined;
    }

    function createClientBridge() {
      let cachedCapabilities = null;
      let capabilitiesLoaded = false;

      function detectScenario(overrides = {}) {
        if (isDesktopRuntime()) return SCENARIOS.DESKTOP;
        const hostname = typeof overrides.hostname === 'string'
          ? overrides.hostname
          : (typeof globalThis !== 'undefined' ? globalThis.location?.hostname || '' : '');
        const pageIsLoopback = isLoopbackAddress(hostname);
        const hostCaps = overrides.hostCapabilities !== undefined ? overrides.hostCapabilities : cachedCapabilities;
        const clientPlatform = detectClientPlatform();
        const hostPlatform = normalizePlatform(hostCaps?.platform);
        const platformMismatch =
          clientPlatform !== 'unknown' &&
          hostPlatform !== 'unknown' &&
          clientPlatform !== hostPlatform;

        if (pageIsLoopback && !platformMismatch && hostCaps && hostCaps.available === true && hostCaps.remoteSession !== true) {
          return SCENARIOS.LOCAL_WEB;
        }

        const hasBrowser = typeof globalThis !== 'undefined' && Boolean(globalThis.window);
        const hasNotificationApi = typeof globalThis !== 'undefined' && typeof globalThis.Notification === 'function';
        const isSecure = typeof globalThis !== 'undefined' && typeof globalThis.isSecureContext === 'boolean'
          ? globalThis.isSecureContext
          : true;
        const helperUrl = overrides.localHelperUrl;
        if (hasBrowser && (isValidLocalHelperUrl(helperUrl) || (hasNotificationApi && isSecure))) {
          return SCENARIOS.REMOTE_WEB;
        }
        return SCENARIOS.PURE_REMOTE;
      }

      async function probeCapabilities(force = false) {
        if (capabilitiesLoaded && !force) return cachedCapabilities;
        const hostname = typeof globalThis !== 'undefined' ? globalThis.location?.hostname || '' : '';
        if (isDesktopRuntime() || !isLoopbackAddress(hostname) || typeof globalThis.fetch !== 'function') {
          cachedCapabilities = null;
          capabilitiesLoaded = true;
          return cachedCapabilities;
        }
        try {
          const res = await globalThis.fetch(API_CAPABILITIES_PATH, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          });
          cachedCapabilities = res && res.ok ? await res.json() : null;
        } catch {
          cachedCapabilities = null;
        }
        capabilitiesLoaded = true;
        return cachedCapabilities;
      }

      async function sendNative(rawPayload) {
        if (typeof globalThis.fetch !== 'function') return { ok: false, channel: 'host-native' };
        const payload = {
          title: cleanText(rawPayload?.title, 120),
          body: cleanText(rawPayload?.body, 400),
          subtitle: cleanText(rawPayload?.subtitle, 120) || undefined,
          tag: cleanText(rawPayload?.tag, 128) || undefined,
          sessionId: cleanText(rawPayload?.sessionId, 128) || undefined,
          url: typeof rawPayload?.url === 'string' ? rawPayload.url : undefined,
          silent: rawPayload?.silent === true,
        };
        try {
          const res = await globalThis.fetch(API_SEND_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res || !res.ok) return { ok: false, channel: 'host-native', status: res?.status };
          const data = await res.json().catch(() => ({ ok: true }));
          return { ok: Boolean(data?.ok), channel: 'host-native', provider: data?.provider || null, usedIcon: Boolean(data?.usedIcon) };
        } catch {
          return { ok: false, channel: 'host-native' };
        }
      }

      function sendBrowserNotification(payload, onClick) {
        const NotificationApi = typeof globalThis !== 'undefined' && typeof globalThis.Notification === 'function'
          ? globalThis.Notification
          : undefined;
        if (!NotificationApi || NotificationApi.permission !== 'granted') return { ok: false };
        try {
          const opts = {};
          if (payload.body) opts.body = payload.body;
          if (payload.tag) opts.tag = payload.tag;
          if (payload.silent) opts.silent = true;
          const icon = resolveBrowserIconUrl();
          if (icon) opts.icon = icon;
          const notif = new NotificationApi(payload.title || 'DeepSeek Harness', opts);
          if (notif && typeof notif === 'object' && typeof onClick === 'function') {
            notif.onclick = () => onClick(notif);
          }
          return { ok: true, usedIcon: Boolean(icon) };
        } catch {
          return { ok: false };
        }
      }

      async function notify(rawPayload, deliveryOptions = {}) {
        const policy = normalizePolicy(deliveryOptions.policy);
        if (policy === 'never') {
          return { delivered: false, channel: 'none', reason: 'policy-never', scenario: detectScenario() };
        }
        if (!capabilitiesLoaded && deliveryOptions.skipProbe !== true) {
          await probeCapabilities();
        }
        const scenario = detectScenario({ localHelperUrl: deliveryOptions.localHelperUrl });
        const payload = {
          title: cleanText(rawPayload?.title, 120),
          body: cleanText(rawPayload?.body, 400),
          subtitle: cleanText(rawPayload?.subtitle, 120) || undefined,
          tag: cleanText(rawPayload?.tag, 128) || undefined,
          sessionId: cleanText(rawPayload?.sessionId, 128) || undefined,
          url: typeof rawPayload?.url === 'string' ? rawPayload.url : undefined,
          silent: rawPayload?.silent === true,
        };

        if (deliveryOptions.focused) {
          if (policy === 'always' && typeof deliveryOptions.showToast === 'function') {
            deliveryOptions.showToast(payload);
            return { delivered: true, channel: 'toast', scenario, reason: 'focused-always-toast' };
          }
          return { delivered: false, channel: 'none', scenario, reason: 'focused-unfocused-policy' };
        }

        if (scenario === SCENARIOS.DESKTOP) {
          const desktopRes = sendBrowserNotification(payload, deliveryOptions.onClick);
          if (desktopRes.ok) return { delivered: true, channel: 'desktop-native', scenario, usedIcon: desktopRes.usedIcon };
          if (typeof deliveryOptions.showToast === 'function') {
            deliveryOptions.showToast(payload);
            return { delivered: true, channel: 'toast', scenario, fallback: true };
          }
          return { delivered: false, channel: 'none', scenario, fallback: true };
        }

        if (scenario === SCENARIOS.LOCAL_WEB) {
          const nativeRes = await sendNative(payload);
          if (nativeRes.ok) {
            return { delivered: true, channel: 'host-native', provider: nativeRes.provider, usedIcon: nativeRes.usedIcon, scenario };
          }
        } else if (isValidLocalHelperUrl(deliveryOptions.localHelperUrl) && typeof globalThis.fetch === 'function') {
          try {
            const res = await globalThis.fetch(deliveryOptions.localHelperUrl, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(payload),
            });
            if (res && res.ok) return { delivered: true, channel: 'local-helper', scenario };
          } catch {
            // Fall through to browser notification / toast.
          }
        }

        const browserRes = sendBrowserNotification(payload, deliveryOptions.onClick);
        if (browserRes.ok) {
          return { delivered: true, channel: 'browser-notification', usedIcon: browserRes.usedIcon, scenario, fallback: scenario === SCENARIOS.LOCAL_WEB };
        }
        if (typeof deliveryOptions.showToast === 'function') {
          deliveryOptions.showToast(payload);
          return { delivered: true, channel: 'toast', scenario, fallback: true };
        }
        return { delivered: false, channel: 'none', scenario, fallback: true };
      }

      return {
        SCENARIOS,
        probeCapabilities,
        getCapabilities: () => cachedCapabilities,
        detectScenario,
        sendNative,
        notify,
      };
    }

    const inject = [];

    function apply(ctx) {
      const bridge = createClientBridge();
      if (typeof globalThis !== 'undefined') {
        globalThis.__DSH_NATIVE_NOTIFY__ = bridge;
      }
      void bridge.probeCapabilities();
      if (typeof ctx?.effect === 'function') {
        ctx.effect(() => () => {
          if (typeof globalThis !== 'undefined' && globalThis.__DSH_NATIVE_NOTIFY__ === bridge) {
            delete globalThis.__DSH_NATIVE_NOTIFY__;
          }
        });
      }
    }

    exports.inject = inject;
    exports.apply = apply;
    exports.SCENARIOS = SCENARIOS;
    exports.createClientBridge = createClientBridge;
    return module.exports;
  },
});
