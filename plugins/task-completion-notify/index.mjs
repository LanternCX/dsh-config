// Host entry for task-completion-notify.
// Publishes the volatile policy Config, hides the raw auto-generated settings page,
// and exposes a single owner-only, loopback-only POST endpoint for local macOS/Windows native alerts.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { sendMacosNotification } from './native/macos.mjs';
import { sendWindowsNotification } from './native/windows.mjs';

export const name = 'task-completion-notify';
export const inject = [];
export const SETTINGS_NAMESPACE = 'task-completion-notify';
export const API_SEND_PATH = '/api/task-completion-notify/send';
export const NOTIFICATION_POLICIES = Object.freeze(['always', 'unfocused', 'never']);
export const DEFAULT_POLICY = 'unfocused';

const MAX_BODY_BYTES = 16 * 1024;
const REMOTE_ENV_KEYS = ['DSH_REMOTE_HOST', 'SSH_CONNECTION', 'SSH_CLIENT', 'SSH_TTY'];

export function normalizePolicy(value) {
  return NOTIFICATION_POLICIES.includes(value) ? value : DEFAULT_POLICY;
}

export function isRemoteHostEnv(env = process.env) {
  return REMOTE_ENV_KEYS.some((key) => {
    const val = String(env?.[key] ?? '').trim().toLowerCase();
    return Boolean(val) && val !== '0' && val !== 'false';
  });
}

export function isLoopbackAddress(rawHost) {
  if (typeof rawHost !== 'string') return false;
  let host = rawHost.trim().toLowerCase();
  if (!host) return false;
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const zone = host.indexOf('%');
  if (zone !== -1) host = host.slice(0, zone);
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (host.startsWith('::ffff:')) host = host.slice(7);
  return /^127(?:\.\d{1,3}){3}$/.test(host) && host.split('.').every((n) => Number(n) >= 0 && Number(n) <= 255);
}

export function isLoopbackRequest(req) {
  const headers = req?.headers || {};
  if (headers['x-forwarded-for'] || headers['forwarded']) return false;
  return isLoopbackAddress(req?.socket?.remoteAddress || req?.connection?.remoteAddress || '');
}

function isCompatibleSchemastery(z) {
  return Boolean(z && typeof z.object === 'function' && typeof z.union === 'function' && typeof z.const === 'function' && typeof z.const('x').volatile === 'function');
}

async function loadSchemastery() {
  try {
    const mod = await import('@deepseek-ai/schemastery');
    if (isCompatibleSchemastery(mod?.default)) return mod.default;
  } catch { /* fall through */ }
  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    const candidates = [hostEntry];
    try {
      const real = realpathSync(hostEntry);
      if (real !== hostEntry) candidates.unshift(real);
    } catch { /* ignore */ }
    for (const entry of candidates) {
      try {
        const resolved = createRequire(entry).resolve('@deepseek-ai/schemastery');
        const mod = await import(pathToFileURL(resolved).href);
        if (isCompatibleSchemastery(mod?.default)) return mod.default;
      } catch { /* fall through */ }
    }
  }
  return null;
}

export function createConfigSchema(z) {
  if (isCompatibleSchemastery(z)) {
    return z.object({ policy: z.union([...NOTIFICATION_POLICIES]).default(DEFAULT_POLICY).volatile() });
  }
  const meta = { default: DEFAULT_POLICY, volatile: true };
  const policyJson = () => ({ type: 'union', meta: { ...meta }, list: NOTIFICATION_POLICIES.map((value) => ({ type: 'const', value })) });
  const schema = (input = {}) => ({ ...(input && typeof input === 'object' ? input : {}), policy: normalizePolicy(input?.policy) });
  schema.type = 'object';
  schema.meta = {};
  schema.dict = { policy: { type: 'union', meta, toJSON: policyJson } };
  schema.toJSON = () => ({ type: 'object', meta: {}, dict: { policy: policyJson() } });
  return schema;
}

export const Config = createConfigSchema(await loadSchemastery());

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sanitizeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw Object.assign(new Error('payload-too-large'), { status: 413 });
    chunks.push(buf);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid-json');
    return parsed;
  } catch {
    throw Object.assign(new Error('invalid-json'), { status: 400 });
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

export async function sendNativeNotification(payload, options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (isRemoteHostEnv(env)) return { ok: false, error: 'remote-host' };
  const normalized = {
    title: cleanText(payload?.title, 120) || 'DeepSeek Harness',
    body: cleanText(payload?.body, 240) || 'Task completed.',
    tag: cleanText(payload?.tag, 80) || undefined,
    url: sanitizeUrl(payload?.url),
  };
  if (platform === 'darwin') return sendMacosNotification(normalized, options);
  if (platform === 'win32') return sendWindowsNotification(normalized, options);
  return { ok: false, error: 'unsupported-platform' };
}

export function createSendHandler(options = {}) {
  const sender = options.sendNative || ((payload) => sendNativeNotification(payload, options));
  return async (req, res, peer) => {
    if (req?.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' });
    if (peer?.principal?.kind !== 'owner') return sendJson(res, 403, { ok: false, error: 'forbidden' });
    if (!isLoopbackRequest(req)) return sendJson(res, 403, { ok: false, error: 'local-only' });
    if (!String(req?.headers?.['content-type'] || '').toLowerCase().includes('application/json')) {
      return sendJson(res, 415, { ok: false, error: 'unsupported-media-type' });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { ok: false, error: err.message });
    }
    const result = await sender(body).catch((err) => ({ ok: false, error: err?.message || 'send-failed' }));
    sendJson(res, result?.ok ? 200 : 503, result?.ok ? { ok: true } : { ok: false, error: result?.error || 'send-failed' });
  };
}

export function apply(ctx, _config = {}, options = {}) {
  if (typeof ctx?.inject !== 'function') return;
  ctx.inject(['settings'], (child) => {
    if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
      child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
    }
  });
  ctx.inject(['webServer'], (child) => {
    if (typeof child?.webServer?.register !== 'function' || typeof child.effect !== 'function') return;
    child.effect(
      () => child.webServer.register({ kind: 'exact', auth: 'required', path: API_SEND_PATH, handler: createSendHandler(options) }),
      `task-completion-notify: POST ${API_SEND_PATH}`,
    );
  });
}
