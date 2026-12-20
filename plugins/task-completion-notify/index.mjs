import { execFile as defaultExecFile } from 'node:child_process';
import { basename } from 'node:path';

export const name = 'task-completion-notify';
export const inject = ['sessions'];

const DEFAULT_TITLE = 'DSH Task Completed';
const DEFAULT_DEDUPE_WINDOW_MS = 2000;
const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;
const MAX_BODY_CHARS = 160;
const MAX_SUBTITLE_CHARS = 80;
const MAX_DEDUPE_ENTRIES = 200;

const SKIPPED_ORIGIN_KINDS = new Set(['side', 'subagent', 'child', 'background', 'internal', 'cron', 'system']);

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
  if (
    header?.parentSessionId ||
    header?.parentId ||
    session.parentSessionId ||
    session.parentId
  ) {
    return false;
  }
  const origin = header?.origin;
  if (origin && typeof origin === 'object' && (origin.parentSessionId || origin.parentId)) {
    return false;
  }
  const kind = typeof origin === 'string' ? origin : origin?.kind;
  if (typeof kind === 'string' && SKIPPED_ORIGIN_KINDS.has(kind.toLowerCase())) {
    return false;
  }
  return true;
}

export function isCompletedTurnEnd(event) {
  if (!event || event.type !== 'turn/end') return false;
  const data = event.data;
  if (!data || data.error || data.cancelled || data.canceled || data.aborted) return false;
  const reason = data.reason;
  const kind = typeof reason === 'string' ? reason : reason?.kind;
  return kind === 'completed';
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
  if (config.enabled === false) return;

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
          turnId: event.data?.turnId ?? event.turnId ?? st.turnId ?? null,
          userText: st.userText,
          assistantText: st.assistantText,
          hadError: st.hadError,
          cancelled: st.cancelled,
        };
        resetTurn(st);

        if (
          !snapshot.hasOrdinaryUserTurn ||
          snapshot.hadError ||
          snapshot.cancelled ||
          !isCompletedTurnEnd(event)
        ) {
          return;
        }

        const eventId = event.id ?? event.data?.id ?? null;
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
