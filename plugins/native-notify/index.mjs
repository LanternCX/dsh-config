// DSH Host plugin for layered native OS notifications (macOS & Windows).
//
// Exposes two owner-only, loopback-only endpoints on DSH's official `webServer` service:
//   - GET  /api/native-notify/capabilities
//   - POST /api/native-notify/send
//
// Deliberately does NOT subscribe to turn/end on the Host: focus state, policy
// ('always' | 'unfocused' | 'never'), and cross-tab deduplication remain owned by
// the Web/Desktop client so existing PR behavior and policies are preserved with
// zero duplicate alerts.

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHostDispatcher } from './lib/dispatcher.mjs';
import { toPublicCapabilities } from './lib/capabilities.mjs';
import {
  API_CAPABILITIES_PATH,
  API_SEND_PATH,
  DEFAULT_COMMAND_TIMEOUT_MS,
  MAX_REQUEST_BYTES,
  isLoopbackAddress,
} from './lib/protocol.mjs';

export const name = 'native-notify';
export const inject = [];

export const MODES = Object.freeze(['auto', 'local', 'disabled']);
export const DEFAULT_CONFIG = Object.freeze({
  mode: 'auto',
  iconPath: '',
  timeoutMs: DEFAULT_COMMAND_TIMEOUT_MS,
});

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.union === 'function' &&
    typeof z.const === 'function' &&
    typeof z.string === 'function' &&
    typeof z.number === 'function',
  );
}

async function loadSchemastery() {
  try {
    const mod = await import('@deepseek-ai/schemastery');
    if (isCompatibleSchemastery(mod?.default)) return mod.default;
  } catch {
    // Fall through to host entry resolution when loaded via --patch outside profile home.
  }

  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    try {
      const resolved = createRequire(hostEntry).resolve('@deepseek-ai/schemastery');
      const mod = await import(pathToFileURL(resolved).href);
      if (isCompatibleSchemastery(mod?.default)) return mod.default;
    } catch {
      // Fall through to standalone schema fallback (e.g., CI without DSH node_modules).
    }
  }

  return null;
}

export function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const mode = MODES.includes(input.mode) ? input.mode : DEFAULT_CONFIG.mode;
  const iconPath = typeof input.iconPath === 'string' ? input.iconPath.trim() : '';
  const timeoutMs =
    typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) && input.timeoutMs >= 500 && input.timeoutMs <= 30000
      ? Math.floor(input.timeoutMs)
      : DEFAULT_CONFIG.timeoutMs;
  return { mode, iconPath, timeoutMs };
}

export function createConfigSchema(z) {
  if (!isCompatibleSchemastery(z)) {
    const schema = (input = {}) => normalizeConfig(input);
    schema.type = 'object';
    schema.meta = {};
    schema.toJSON = () => ({ type: 'object', meta: {}, dict: {} });
    return schema;
  }
  return z.object({
    mode: z.union(MODES.map((m) => z.const(m))).default(DEFAULT_CONFIG.mode),
    iconPath: z.string().default(DEFAULT_CONFIG.iconPath),
    timeoutMs: z.number().min(500).max(30000).default(DEFAULT_CONFIG.timeoutMs),
  });
}

const schemastery = await loadSchemastery();
export const Config = createConfigSchema(schemastery);

export function isLoopbackRequest(req) {
  const remoteAddress = req?.socket?.remoteAddress;
  if (!isLoopbackAddress(remoteAddress)) {
    return false;
  }

  // Reject reverse-proxied remote requests (e.g. nginx/caddy on 127.0.0.1 forwarding a remote client).
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    const hops = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.some((hop) => !isLoopbackAddress(hop))) {
      return false;
    }
  }

  const forwarded = req?.headers?.forwarded;
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const matches = [...forwarded.matchAll(/for=([^;,\s]+)/gi)];
    if (matches.length > 0) {
      for (const m of matches) {
        const cleaned = m[1].replace(/^"|"$/g, '').replace(/:\d+$/, '');
        if (!isLoopbackAddress(cleaned)) {
          return false;
        }
      }
    }
  }

  return true;
}

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req, maxBytes = MAX_REQUEST_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('request body too large');
      err.code = 'PAYLOAD_TOO_LARGE';
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export function createRouteHandlers(dispatcher) {
  const handleCapabilities = async (req, res, peer) => {
    if (peer && peer.principal?.kind !== 'owner') {
      sendJson(res, 403, { ok: false, code: 'forbidden', error: 'owner access required' });
      return;
    }
    if (req.method !== 'GET') {
      res.setHeader('allow', 'GET');
      sendJson(res, 405, { ok: false, code: 'method-not-allowed', error: 'GET required' });
      return;
    }

    const capabilities = toPublicCapabilities(dispatcher.probe());
    if (!isLoopbackRequest(req)) {
      sendJson(res, 200, {
        ...capabilities,
        available: false,
        reason: 'non-loopback-client',
        providers: [],
        preferredProvider: null,
      });
      return;
    }

    sendJson(res, 200, capabilities);
  };

  const handleSend = async (req, res, peer) => {
    if (peer && peer.principal?.kind !== 'owner') {
      sendJson(res, 403, { ok: false, code: 'forbidden', error: 'owner access required' });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      sendJson(res, 405, { ok: false, code: 'method-not-allowed', error: 'POST required' });
      return;
    }
    if (!isLoopbackRequest(req)) {
      sendJson(res, 403, {
        ok: false,
        code: 'local-only',
        error: 'native host notifications are restricted to local loopback clients',
      });
      return;
    }

    const contentType = String(req.headers?.['content-type'] || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (contentType !== 'application/json') {
      sendJson(res, 415, {
        ok: false,
        code: 'unsupported-media-type',
        error: 'content-type must be application/json',
      });
      return;
    }

    let payload;
    try {
      payload = await readJsonBody(req);
    } catch (err) {
      if (err?.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { ok: false, code: 'payload-too-large', error: 'request body too large' });
        return;
      }
      sendJson(res, 400, { ok: false, code: 'invalid-json', error: 'invalid JSON body' });
      return;
    }

    const result = await dispatcher.send(payload);
    if (result.ok) {
      sendJson(res, 200, result);
      return;
    }

    const status =
      result.reason === 'invalid-payload'
        ? 400
        : result.reason === 'provider-failed'
          ? 502
          : 503;
    sendJson(res, status, result);
  };

  return { handleCapabilities, handleSend };
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  const dispatcher = createHostDispatcher({
    mode: config.mode,
    iconPath: config.iconPath || undefined,
    timeoutMs: config.timeoutMs,
  });

  if (typeof ctx?.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
      }
    });

    ctx.inject(['webServer'], (child) => {
      if (typeof child?.webServer?.register !== 'function' || typeof child.effect !== 'function') {
        return;
      }
      const { handleCapabilities, handleSend } = createRouteHandlers(dispatcher);

      child.effect(
        () =>
          child.webServer.register({
            kind: 'exact',
            auth: 'required',
            path: API_CAPABILITIES_PATH,
            handler: handleCapabilities,
          }),
        `native-notify: GET ${API_CAPABILITIES_PATH}`,
      );

      child.effect(
        () =>
          child.webServer.register({
            kind: 'exact',
            auth: 'required',
            path: API_SEND_PATH,
            handler: handleSend,
          }),
        `native-notify: POST ${API_SEND_PATH}`,
      );
    });
  }

  return dispatcher;
}

export {
  API_CAPABILITIES_PATH,
  API_SEND_PATH,
  createHostDispatcher,
  toPublicCapabilities,
};
