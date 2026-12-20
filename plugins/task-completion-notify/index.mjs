import { execFile as defaultExecFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export const name = 'task-completion-notify';
export const inject = ['sessions'];
export const SETTINGS_NAMESPACE = 'task-completion-notify';

const DEFAULT_TITLE = 'DSH Task Completed';
const DEFAULT_DEDUPE_WINDOW_MS = 2000;
const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;
const MAX_BODY_CHARS = 160;
const MAX_SUBTITLE_CHARS = 80;
const MAX_DEDUPE_ENTRIES = 200;

const SKIPPED_ORIGIN_KINDS = new Set(['side', 'subagent', 'child', 'background', 'internal', 'cron', 'system']);

export const DEFAULT_SETTINGS = Object.freeze({
  webEnabled: true,
  browserNotification: false,
  osEnabled: true,
});

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.boolean === 'function' &&
    typeof z.boolean().volatile === 'function',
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

function createFallbackConfigSchema() {
  const dict = {
    webEnabled: {
      type: 'boolean',
      meta: { default: DEFAULT_SETTINGS.webEnabled, volatile: true },
      toJSON: () => ({ type: 'boolean', meta: { default: DEFAULT_SETTINGS.webEnabled, volatile: true } }),
    },
    browserNotification: {
      type: 'boolean',
      meta: { default: DEFAULT_SETTINGS.browserNotification, volatile: true },
      toJSON: () => ({ type: 'boolean', meta: { default: DEFAULT_SETTINGS.browserNotification, volatile: true } }),
    },
    osEnabled: {
      type: 'boolean',
      meta: { default: DEFAULT_SETTINGS.osEnabled, volatile: true },
      toJSON: () => ({ type: 'boolean', meta: { default: DEFAULT_SETTINGS.osEnabled, volatile: true } }),
    },
  };

  const schema = (input = {}) => {
    const raw = input && typeof input === 'object' ? input : {};
    return {
      ...raw,
      webEnabled: typeof raw.webEnabled === 'boolean' ? raw.webEnabled : DEFAULT_SETTINGS.webEnabled,
      browserNotification:
        typeof raw.browserNotification === 'boolean'
          ? raw.browserNotification
          : DEFAULT_SETTINGS.browserNotification,
      osEnabled: typeof raw.osEnabled === 'boolean' ? raw.osEnabled : DEFAULT_SETTINGS.osEnabled,
    };
  };

  schema.type = 'object';
  schema.meta = {};
  schema.dict = dict;
  schema.toJSON = () => ({
    type: 'object',
    meta: {},
    dict: {
      webEnabled: dict.webEnabled.toJSON(),
      browserNotification: dict.browserNotification.toJSON(),
      osEnabled: dict.osEnabled.toJSON(),
    },
  });
  return schema;
}

export function createConfigSchema(z) {
  if (!isCompatibleSchemastery(z)) {
    return createFallbackConfigSchema();
  }
  return z.object({
    webEnabled: z.boolean().default(DEFAULT_SETTINGS.webEnabled).volatile(),
    browserNotification: z.boolean().default(DEFAULT_SETTINGS.browserNotification).volatile(),
    osEnabled: z.boolean().default(DEFAULT_SETTINGS.osEnabled).volatile(),
  });
}

const schemastery = await loadSchemastery();
export const Config = createConfigSchema(schemastery);

function readBoolConfig(field, defaultValue) {
  const value =
    field && typeof field === 'object' && typeof field.get === 'function'
      ? field.get()
      : field;
  return typeof value === 'boolean' ? value : defaultValue;
}

const cleanText = (value, max) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function extractText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export function isOrdinaryRootSession(session) {
  if (!session?.id) return false;
  const header = session.header;
  if (header?.ephemeral === true || header?.hidden === true) return false;
  if (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0) {
    return false;
  }
  const origin = header?.origin;
  const originKind = typeof origin === 'string' ? origin : origin?.kind;
  const normalizedOrigin = typeof originKind === 'string' ? originKind.toLowerCase() : '';
  if (normalizedOrigin && SKIPPED_ORIGIN_KINDS.has(normalizedOrigin)) {
    return false;
  }
  const hasParent = Boolean(
    header?.parentSession ||
    header?.parentSessionId ||
    header?.parentId ||
    session.parentSession ||
    session.parentSessionId ||
    session.parentId ||
    (origin && typeof origin === 'object' && (origin.parentSession || origin.parentSessionId || origin.parentId)),
  );
  const isForkOrRewind =
    normalizedOrigin === 'rewind' ||
    normalizedOrigin === 'fork' ||
    header?.isSeeded === true;
  if (hasParent && !isForkOrRewind) {
    return false;
  }
  return true;
}

export function isCompletedTurnEnd(event) {
  if (!event || event.type !== 'turn/end') return false;
  const data = event.data;
  if (!data || data.error || data.cancelled || data.canceled || data.aborted) return false;
  return data.reason?.kind === 'completed';
}

export function buildNotification(session, state, config = {}) {
  const cwd = session?.header?.cwd || '';
  const title = cleanText(config.title || DEFAULT_TITLE, MAX_SUBTITLE_CHARS) || DEFAULT_TITLE;
  const subtitle = cleanText(
    session?.header?.title || (cwd ? basename(cwd) : '') || session?.id || '',
    MAX_SUBTITLE_CHARS,
  );
  const body =
    cleanText(state?.assistantText, MAX_BODY_CHARS) ||
    cleanText(state?.userText, MAX_BODY_CHARS) ||
    'Turn completed.';

  return {
    sessionId: session.id,
    turnId: state?.turnId || null,
    cwd,
    title,
    subtitle,
    body,
  };
}

export function deliverOsNotification(payload, options = {}) {
  const platform = options.platform ?? process.platform;
  const execFile = options.execFile ?? defaultExecFile;
  const timeout =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_NOTIFY_TIMEOUT_MS;

  try {
    if (platform === 'darwin') {
      const soundClause =
        typeof options.sound === 'string' && options.sound.trim()
          ? ' sound name (item 4 of argv)'
          : '';
      const script =
        'on run argv\n' +
        `display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)${soundClause}\n` +
        'end run';
      const args = ['-e', script, '--', payload.body, payload.title, payload.subtitle];
      if (soundClause) args.push(cleanText(options.sound, 64));
      const child = execFile('osascript', args, { timeout, windowsHide: true }, () => {});
      child?.unref?.();
      return true;
    }

    if (platform === 'linux') {
      const summary = payload.subtitle ? `${payload.title} — ${payload.subtitle}` : payload.title;
      const child = execFile('notify-send', [summary, payload.body], { timeout, windowsHide: true }, () => {});
      child?.unref?.();
      return true;
    }
  } catch {
    // Safe failure: never block or crash the host session
  }
  return false;
}

function rememberKey(map, key, value, limit = MAX_DEDUPE_ENTRIES) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

export function apply(ctx, rawConfig = {}) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};

  // Suppress auto-generated raw plugin settings page because the Web client provides
  // a dedicated Notifications settings row via configForms.whileServed.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
      }
    });
  }

  const isOsEnabled = () =>
    readBoolConfig(config.osEnabled, DEFAULT_SETTINGS.osEnabled);

  const dedupeWindowMs =
    Number.isFinite(config.dedupeWindowMs) && config.dedupeWindowMs >= 0
      ? config.dedupeWindowMs
      : DEFAULT_DEDUPE_WINDOW_MS;
  const now = typeof config.now === 'function' ? config.now : () => Date.now();
  const notifyFn =
    typeof config.notify === 'function'
      ? config.notify
      : (payload) =>
          deliverOsNotification(payload, {
            platform: config.platform,
            execFile: config.execFile,
            timeoutMs: config.timeoutMs,
            sound: config.sound,
          });

  const states = new Map();
  const seenEventIds = new Map();
  const seenTurnIds = new Map();
  const seenFingerprints = new Map();
  let disposed = false;

  const getState = (sessionId) => {
    let st = states.get(sessionId);
    if (!st) {
      st = {
        hasOrdinaryUserTurn: false,
        turnId: null,
        userText: '',
        assistantText: '',
        hadError: false,
        cancelled: false,
      };
      states.set(sessionId, st);
    }
    return st;
  };

  const resetTurn = (st) => {
    st.hasOrdinaryUserTurn = false;
    st.turnId = null;
    st.userText = '';
    st.assistantText = '';
    st.hadError = false;
    st.cancelled = false;
  };

  const isDuplicate = (sessionId, eventId, turnId, fingerprint, ts) => {
    if (eventId) {
      const k = `${sessionId}\0e\0${eventId}`;
      if (seenEventIds.has(k)) return true;
      rememberKey(seenEventIds, k, ts);
    }
    if (turnId) {
      const k = `${sessionId}\0t\0${turnId}`;
      if (seenTurnIds.has(k)) return true;
      rememberKey(seenTurnIds, k, ts);
    }
    if (!eventId && !turnId && dedupeWindowMs > 0) {
      const prev = seenFingerprints.get(fingerprint);
      if (prev !== undefined && ts - prev <= dedupeWindowMs) return true;
    }
    rememberKey(seenFingerprints, fingerprint, ts);
    return false;
  };

  ctx.on('session/event', (session, event) => {
    try {
      if (
        disposed ||
        !event ||
        event.replayed ||
        event.data?.replayed ||
        session?.replaying ||
        !isOrdinaryRootSession(session)
      ) {
        return;
      }

      const st = getState(session.id);

      if (event.type === 'user/message') {
        if (event.data?.source?.kind !== 'user') return;
        const content = event.data?.content;
        const text = extractText(content);
        if (!text && (!Array.isArray(content) || content.length === 0)) return;
        st.hasOrdinaryUserTurn = true;
        st.turnId = event.data?.turnId ?? event.turnId ?? null;
        st.userText = text;
        st.assistantText = '';
        st.hadError = false;
        st.cancelled = false;
        return;
      }

      if (event.type === 'turn/start') {
        const turnId = event.data?.turnId ?? event.turnId ?? null;
        if (turnId) st.turnId = turnId;
        return;
      }

      if (event.type === 'assistant/message') {
        if (!st.hasOrdinaryUserTurn) return;
        const text = extractText(event.data?.message?.content ?? event.data?.content);
        if (text) st.assistantText = text;
        return;
      }

      if (event.type === 'turn/error' || event.type === 'session/error') {
        st.hadError = true;
        return;
      }

      if (event.type === 'turn/cancelled' || event.type === 'turn/canceled' || event.type === 'turn/aborted') {
        st.cancelled = true;
        return;
      }

      if (event.type === 'turn/end') {
        const snapshot = {
          hasOrdinaryUserTurn: st.hasOrdinaryUserTurn,
          turnId: event.data?.turn ?? event.data?.turnId ?? event.turnId ?? st.turnId ?? null,
          userText: st.userText,
          assistantText: st.assistantText,
          hadError: st.hadError,
          cancelled: st.cancelled,
        };
        resetTurn(st);

        if (
          !isOsEnabled() ||
          !snapshot.hasOrdinaryUserTurn ||
          snapshot.hadError ||
          snapshot.cancelled ||
          !isCompletedTurnEnd(event)
        ) {
          return;
        }

        const eventId = event.seq ?? event.id ?? event.data?.id ?? null;
        const fingerprint = `${session.id}\0${snapshot.userText}\0${snapshot.assistantText}`;
        if (isDuplicate(session.id, eventId, snapshot.turnId, fingerprint, now())) {
          return;
        }

        const payload = buildNotification(session, snapshot, config);
        notifyFn(payload);
      }
    } catch {
      // Safe failure: never interrupt host session lifecycle
    }
  });

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      disposed = true;
      states.clear();
      seenEventIds.clear();
      seenTurnIds.clear();
      seenFingerprints.clear();
    });
  }
}
