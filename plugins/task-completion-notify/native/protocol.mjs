// Shared protocol constants, scenario types, loopback/platform helpers,
// and strict payload sanitization for task-completion-notify's native layer.

export const API_CAPABILITIES_PATH = '/api/task-completion-notify/capabilities';
export const API_SEND_PATH = '/api/task-completion-notify/send';

export const SCENARIOS = Object.freeze({
  DESKTOP: 'desktop',
  LOCAL_WEB: 'local-web',
  REMOTE_WEB: 'remote-web',
  PURE_REMOTE: 'pure-remote',
});

export const DSH_APP_NAME = 'DeepSeek Harness';
export const DSH_BUNDLE_ID = 'com.deepseek.dsh';

export const MAX_TITLE_CHARS = 120;
export const MAX_SUBTITLE_CHARS = 120;
export const MAX_BODY_CHARS = 400;
export const MAX_TAG_CHARS = 128;
export const MAX_URL_CHARS = 1024;
export const MAX_REQUEST_BYTES = 16 * 1024;
export const DEFAULT_COMMAND_TIMEOUT_MS = 5000;

export function cleanText(value, maxLen) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Only http:// and https:// URLs are permitted so OS notification handlers
 * can never be tricked into invoking arbitrary URI schemes.
 */
export function sanitizeActionUrl(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, MAX_URL_CHARS);
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function sanitizeNotificationPayload(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const title = cleanText(input.title, MAX_TITLE_CHARS);
  const body = cleanText(input.body, MAX_BODY_CHARS);
  const subtitle = cleanText(input.subtitle, MAX_SUBTITLE_CHARS);
  const tag = cleanText(input.tag || input.group, MAX_TAG_CHARS);
  const sessionId = cleanText(input.sessionId, MAX_TAG_CHARS);
  const url = sanitizeActionUrl(input.url);
  const silent = input.silent === true;

  return {
    title,
    body,
    subtitle: subtitle || undefined,
    tag: tag || undefined,
    sessionId: sessionId || undefined,
    url,
    silent,
  };
}

export function isLoopbackAddress(rawHost) {
  if (typeof rawHost !== 'string') return false;
  let host = rawHost.trim().toLowerCase();
  if (!host) return false;

  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  const zoneIdx = host.indexOf('%');
  if (zoneIdx !== -1) {
    host = host.slice(0, zoneIdx);
  }

  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return true;
  }

  if (host.startsWith('::ffff:')) {
    host = host.slice(7);
  }

  if (/^127(?:\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
  }

  return false;
}

export function normalizePlatform(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return 'unknown';
  if (value === 'darwin' || value.includes('mac') || value.includes('os x') || value.includes('macos')) {
    return 'darwin';
  }
  if (value === 'win32' || value.includes('win')) {
    return 'win32';
  }
  if (value === 'linux' || value.includes('linux')) {
    return 'linux';
  }
  return 'unknown';
}
