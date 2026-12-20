// Client-side scenario classifier & layered notification delivery router.
// Distinguishes four runtime scenarios without conflicts:
//   1. desktop     (DSH Desktop Electron app: local or remote backend -> Desktop native Notification -> Toast)
//   2. local-web   (Browser on same machine as DSH Web host -> Host native OS Notification -> Browser Notification -> Toast)
//   3. remote-web  (Browser accessing remote DSH Web host -> optional loopback Local Helper -> Browser Notification -> Toast)
//   4. pure-remote (Remote/headless without local backend or local helper -> Browser Notification if available -> Toast)
//
// Preserves existing policies ('always' | 'unfocused' | 'never') and Web fallback behavior.

import {
  API_CAPABILITIES_PATH,
  API_SEND_PATH,
  SCENARIOS,
  isLoopbackAddress,
  normalizePlatform,
  normalizePolicy,
  sanitizeNotificationPayload,
} from './protocol.mjs';

export function isDesktopRuntime(env = {}) {
  const win = env.window ?? (typeof globalThis !== 'undefined' ? globalThis.window : undefined);
  const nav = env.navigator ?? (typeof globalThis !== 'undefined' ? globalThis.navigator : undefined);
  const doc = env.document ?? (typeof globalThis !== 'undefined' ? globalThis.document : undefined);

  if (win) {
    if (win.dshDesktopBoot || win.dshPlatform || win.__DSH_DESKTOP__) {
      return true;
    }
  }
  if (typeof nav?.userAgent === 'string' && /\bElectron\//i.test(nav.userAgent)) {
    return true;
  }
  if (doc?.documentElement?.hasAttribute?.('data-windows-titlebar')) {
    return true;
  }
  return false;
}

export function detectClientPlatform(env = {}) {
  if (typeof env.clientPlatform === 'string' && env.clientPlatform) {
    return normalizePlatform(env.clientPlatform);
  }
  const nav = env.navigator ?? (typeof globalThis !== 'undefined' ? globalThis.navigator : undefined);
  const candidates = [
    nav?.userAgentData?.platform,
    nav?.platform,
    nav?.userAgent,
  ];
  for (const item of candidates) {
    const normalized = normalizePlatform(item);
    if (normalized !== 'unknown') return normalized;
  }
  return 'unknown';
}

export function getPageHostname(env = {}) {
  if (typeof env.hostname === 'string') return env.hostname;
  const loc = env.location ?? (typeof globalThis !== 'undefined' ? globalThis.location : undefined);
  return typeof loc?.hostname === 'string' ? loc.hostname : '';
}

export function isValidLocalHelperUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isLoopbackAddress(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Classify the current runtime into one of the four mutually exclusive scenarios.
 */
export function detectScenario(env = {}) {
  if (isDesktopRuntime(env)) {
    return SCENARIOS.DESKTOP;
  }

  const hostname = getPageHostname(env);
  const pageIsLoopback = isLoopbackAddress(hostname);
  const hostCaps = env.hostCapabilities || null;
  const clientPlatform = detectClientPlatform(env);
  const hostPlatform = normalizePlatform(hostCaps?.platform);

  // Guard against SSH port-forwarding (e.g. macOS browser -> ssh -L -> remote Linux host):
  // if both platforms are known and differ, the backend is definitely remote.
  const platformMismatch =
    clientPlatform !== 'unknown' &&
    hostPlatform !== 'unknown' &&
    clientPlatform !== hostPlatform;

  const hasLocalBackend =
    pageIsLoopback &&
    !platformMismatch &&
    Boolean(hostCaps && hostCaps.available === true && hostCaps.remoteSession !== true);

  if (hasLocalBackend) {
    return SCENARIOS.LOCAL_WEB;
  }

  // No usable local backend: distinguish remote-web (browser with remote web UI / Notification API
  // or explicit loopback local helper) vs pure-remote (no browser UI Notification API / headless / non-secure remote).
  const hasBrowserRuntime = Boolean(
    env.window ?? (typeof globalThis !== 'undefined' ? globalThis.window : undefined),
  );
  const notificationApi =
    env.Notification ??
    (typeof globalThis !== 'undefined' && typeof globalThis.Notification === 'function'
      ? globalThis.Notification
      : undefined);
  const isSecureContext =
    typeof env.isSecureContext === 'boolean'
      ? env.isSecureContext
      : typeof globalThis !== 'undefined' && typeof globalThis.isSecureContext === 'boolean'
        ? globalThis.isSecureContext
        : true;
  const hasLocalHelper = isValidLocalHelperUrl(env.localHelperUrl);

  if (hasBrowserRuntime && (hasLocalHelper || (Boolean(notificationApi) && isSecureContext))) {
    return SCENARIOS.REMOTE_WEB;
  }

  return SCENARIOS.PURE_REMOTE;
}

export function resolveBrowserIconUrl(env = {}) {
  if (typeof env.iconUrl === 'string' && env.iconUrl) return env.iconUrl;
  const doc = env.document ?? (typeof globalThis !== 'undefined' ? globalThis.document : undefined);
  if (!doc) return undefined;
  if (typeof doc.querySelector === 'function') {
    const selectors = [
      'link[rel="apple-touch-icon"]',
      'link[rel="icon"][sizes="192x192"]',
      'link[rel="icon"]',
    ];
    for (const selector of selectors) {
      const link = doc.querySelector(selector);
      if (link && typeof link.href === 'string' && link.href.length > 0) {
        return link.href;
      }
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

export function createNotificationRouter(options = {}) {
  const fetchFn = options.fetch || (typeof globalThis !== 'undefined' ? globalThis.fetch?.bind(globalThis) : undefined);
  let cachedCapabilities = options.hostCapabilities ?? null;
  let capabilitiesLoaded = options.hostCapabilities !== undefined;

  function getEnv(overrides = {}) {
    return {
      window: options.window,
      navigator: options.navigator,
      document: options.document,
      location: options.location,
      hostname: options.hostname,
      clientPlatform: options.clientPlatform,
      Notification: options.Notification,
      isSecureContext: options.isSecureContext,
      localHelperUrl: options.localHelperUrl,
      iconUrl: options.iconUrl,
      hostCapabilities: cachedCapabilities,
      ...overrides,
    };
  }

  async function probeCapabilities(force = false) {
    if (capabilitiesLoaded && !force) {
      return cachedCapabilities;
    }
    const env = getEnv();
    // Never probe remote hosts or Desktop host backend for native OS dispatch.
    if (isDesktopRuntime(env) || !isLoopbackAddress(getPageHostname(env)) || typeof fetchFn !== 'function') {
      cachedCapabilities = null;
      capabilitiesLoaded = true;
      return cachedCapabilities;
    }
    try {
      const res = await fetchFn(options.capabilitiesPath || API_CAPABILITIES_PATH, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!res || !res.ok) {
        cachedCapabilities = null;
      } else {
        cachedCapabilities = await res.json();
      }
    } catch {
      cachedCapabilities = null;
    }
    capabilitiesLoaded = true;
    return cachedCapabilities;
  }

  async function sendViaHostNative(payload) {
    if (typeof fetchFn !== 'function') return { ok: false, channel: 'host-native', error: 'fetch unavailable' };
    try {
      const res = await fetchFn(options.sendPath || API_SEND_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { ok: false, channel: 'host-native', status: res?.status };
      }
      const data = await res.json().catch(() => ({ ok: true }));
      return {
        ok: Boolean(data?.ok),
        channel: 'host-native',
        provider: data?.provider || null,
        usedIcon: Boolean(data?.usedIcon),
      };
    } catch (err) {
      return { ok: false, channel: 'host-native', error: err?.message || String(err) };
    }
  }

  async function sendViaLocalHelper(payload, helperUrl) {
    if (!isValidLocalHelperUrl(helperUrl) || typeof fetchFn !== 'function') {
      return { ok: false, channel: 'local-helper', error: 'local helper unavailable' };
    }
    try {
      const res = await fetchFn(helperUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res || !res.ok) {
        return { ok: false, channel: 'local-helper', status: res?.status };
      }
      return { ok: true, channel: 'local-helper' };
    } catch (err) {
      return { ok: false, channel: 'local-helper', error: err?.message || String(err) };
    }
  }

  function sendViaBrowserNotification(payload, env, onClick) {
    const NotificationApi =
      env.Notification ??
      (typeof globalThis !== 'undefined' && typeof globalThis.Notification === 'function'
        ? globalThis.Notification
        : undefined);
    if (!NotificationApi || NotificationApi.permission !== 'granted') {
      return { ok: false, channel: 'browser-notification', error: 'permission not granted or unsupported' };
    }
    try {
      const notifOptions = {};
      if (payload.body) notifOptions.body = payload.body;
      if (payload.tag) notifOptions.tag = payload.tag;
      if (payload.silent) notifOptions.silent = true;
      const icon = resolveBrowserIconUrl(env);
      if (icon) notifOptions.icon = icon;
      const instance = new NotificationApi(payload.title || 'DeepSeek Harness', notifOptions);
      if (instance && typeof instance === 'object' && typeof onClick === 'function') {
        instance.onclick = () => {
          onClick(instance);
        };
      }
      return { ok: true, channel: 'browser-notification', usedIcon: Boolean(icon) };
    } catch (err) {
      return { ok: false, channel: 'browser-notification', error: err?.message || String(err) };
    }
  }

  function sendViaToast(payload, showToast) {
    if (typeof showToast !== 'function') {
      return { ok: false, channel: 'toast', error: 'toast handler not provided' };
    }
    try {
      showToast(payload);
      return { ok: true, channel: 'toast' };
    } catch (err) {
      return { ok: false, channel: 'toast', error: err?.message || String(err) };
    }
  }

  /**
   * Deliver a notification respecting existing policy ('always' | 'unfocused' | 'never'),
   * focus state, and the 4-scenario layering strategy.
   */
  async function notify(rawPayload, deliveryOptions = {}) {
    const policy = normalizePolicy(deliveryOptions.policy);
    if (policy === 'never') {
      return { delivered: false, channel: 'none', reason: 'policy-never', scenario: detectScenario(getEnv()) };
    }

    const focused = Boolean(deliveryOptions.focused);
    const payload = sanitizeNotificationPayload(rawPayload);

    if (!capabilitiesLoaded && deliveryOptions.skipProbe !== true) {
      await probeCapabilities();
    }

    const env = getEnv(deliveryOptions.env);
    const scenario = detectScenario(env);

    // Preserve existing Codex-aligned policy semantics:
    // - When focused + 'unfocused' -> suppress
    // - When focused + 'always'    -> in-page Toast only, never OS notification
    if (focused) {
      if (policy === 'always') {
        const toastRes = sendViaToast(payload, deliveryOptions.showToast);
        return {
          delivered: toastRes.ok,
          channel: toastRes.ok ? 'toast' : 'none',
          scenario,
          reason: toastRes.ok ? 'focused-always-toast' : 'toast-unavailable',
        };
      }
      return { delivered: false, channel: 'none', scenario, reason: 'focused-unfocused-policy' };
    }

    // Unfocused delivery: strictly ordered by scenario to avoid conflicts.
    if (scenario === SCENARIOS.DESKTOP) {
      const desktopRes = sendViaBrowserNotification(payload, env, deliveryOptions.onClick);
      if (desktopRes.ok) {
        return { delivered: true, channel: 'desktop-native', scenario, usedIcon: desktopRes.usedIcon };
      }
      const toastRes = sendViaToast(payload, deliveryOptions.showToast);
      return {
        delivered: toastRes.ok,
        channel: toastRes.ok ? 'toast' : 'none',
        scenario,
        fallback: true,
      };
    }

    if (scenario === SCENARIOS.LOCAL_WEB) {
      const hostRes = await sendViaHostNative(payload);
      if (hostRes.ok) {
        return {
          delivered: true,
          channel: 'host-native',
          provider: hostRes.provider,
          usedIcon: hostRes.usedIcon,
          scenario,
        };
      }
      const browserRes = sendViaBrowserNotification(payload, env, deliveryOptions.onClick);
      if (browserRes.ok) {
        return {
          delivered: true,
          channel: 'browser-notification',
          usedIcon: browserRes.usedIcon,
          scenario,
          fallback: true,
        };
      }
      const toastRes = sendViaToast(payload, deliveryOptions.showToast);
      return {
        delivered: toastRes.ok,
        channel: toastRes.ok ? 'toast' : 'none',
        scenario,
        fallback: true,
      };
    }

    // REMOTE_WEB or PURE_REMOTE: NEVER call remote host native OS notification!
    // Try optional loopback local helper first, then Browser Notification, then Toast.
    const helperUrl = deliveryOptions.localHelperUrl ?? env.localHelperUrl;
    if (isValidLocalHelperUrl(helperUrl)) {
      const helperRes = await sendViaLocalHelper(payload, helperUrl);
      if (helperRes.ok) {
        return { delivered: true, channel: 'local-helper', scenario };
      }
    }

    const browserRes = sendViaBrowserNotification(payload, env, deliveryOptions.onClick);
    if (browserRes.ok) {
      return {
        delivered: true,
        channel: 'browser-notification',
        usedIcon: browserRes.usedIcon,
        scenario,
      };
    }

    const toastRes = sendViaToast(payload, deliveryOptions.showToast);
    return {
      delivered: toastRes.ok,
      channel: toastRes.ok ? 'toast' : 'none',
      scenario,
      fallback: true,
    };
  }

  return {
    probeCapabilities,
    getCapabilities: () => cachedCapabilities,
    detectScenario: (overrides) => detectScenario(getEnv(overrides)),
    notify,
  };
}
