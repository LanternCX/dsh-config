// Owner-only, loopback-only HTTP route handlers for DSH webServer.

import { toPublicCapabilities } from './capabilities.mjs';
import { MAX_REQUEST_BYTES, isLoopbackAddress } from './protocol.mjs';

export function isLoopbackRequest(req) {
  const remoteAddress = req?.socket?.remoteAddress;
  if (!isLoopbackAddress(remoteAddress)) {
    return false;
  }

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

    if (!isLoopbackRequest(req)) {
      const capabilities = toPublicCapabilities(dispatcher.probe());
      sendJson(res, 200, {
        ...capabilities,
        available: false,
        reason: 'non-loopback-client',
        providers: [],
        preferredProvider: null,
      });
      return;
    }

    const rawCaps =
      typeof dispatcher.probeAsync === 'function'
        ? await dispatcher.probeAsync()
        : dispatcher.probe();
    sendJson(res, 200, toPublicCapabilities(rawCaps));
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
