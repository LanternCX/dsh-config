import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'message-edit-rewind';
export const inject = ['sessions'];
export const DEFAULT_SETTINGS = Object.freeze({ enabled: true });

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
  } catch {}

  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    try {
      const resolved = createRequire(hostEntry).resolve('@deepseek-ai/schemastery');
      const mod = await import(pathToFileURL(resolved).href);
      if (isCompatibleSchemastery(mod?.default)) return mod.default;
    } catch {}
  }
  return null;
}

function createVolatileFallback(initialValue) {
  let current = initialValue;
  return {
    get: () => current,
    [Symbol.for('cosmokit.volatile.write')]: (nextValue) => {
      current = nextValue;
    },
  };
}

function createFallbackConfigSchema() {
  const enabled = {
    type: 'boolean',
    meta: { default: DEFAULT_SETTINGS.enabled, volatile: true },
    toJSON() {
      return { type: 'boolean', meta: { default: DEFAULT_SETTINGS.enabled, volatile: true } };
    },
  };
  const schema = (input = {}) => ({
    enabled: createVolatileFallback(
      typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_SETTINGS.enabled,
    ),
  });
  schema.type = 'object';
  schema.meta = {};
  schema.dict = { enabled };
  schema.toJSON = () => ({
    type: 'object',
    meta: {},
    dict: { enabled: enabled.toJSON() },
  });
  return schema;
}

export function createConfigSchema(z) {
  if (!isCompatibleSchemastery(z)) return createFallbackConfigSchema();
  return z.object({
    enabled: z.boolean().default(DEFAULT_SETTINGS.enabled).volatile(),
  });
}

const schemastery = await loadSchemastery();
export const Config = createConfigSchema(schemastery);

const MAX_PREVIEW_CHARS = 120;

const cleanText = (value, max = MAX_PREVIEW_CHARS) =>
  String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function extractText(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export function isSubagentSession(session) {
  const origin = session?.header?.origin;
  const kind = typeof origin === 'string' ? origin : origin?.kind;
  return kind === 'subagent';
}

/**
 * Parse `/rewind` or `/edit` command text (or command name + rawInput).
 *
 * Supported forms:
 * - `/rewind` or `/rewind -1`     -> rewind to before the last user message
 * - `/rewind <n>`                 -> rewind to before 1-based user message #<n>
 * - `/rewind -<k>`                -> rewind <k> user messages back
 * - `/rewind list`                -> list user messages
 * - `/edit <new text>`            -> edit the last user message and rewind to it
 * - `/edit #<n> <new text>`       -> edit 1-based user message #<n>
 * - `/edit -<k> <new text>`       -> edit the user message <k> turns back
 */
export function parseRewindCommand(rawText) {
  if (typeof rawText !== 'string') return null;
  const text = rawText.trim();
  if (!text) return null;

  const rewindMatch = text.match(/^\/rewind(?:\s+(.+))?$/i);
  if (rewindMatch) {
    const arg = (rewindMatch[1] ?? '').trim();
    if (!arg) return { kind: 'rewind', target: -1 };
    if (/^list$/i.test(arg)) return { kind: 'list' };
    const numMatch = arg.match(/^#?(-?\d+)$/);
    if (!numMatch) {
      return {
        kind: 'invalid',
        command: 'rewind',
        reason: 'Expected `/rewind`, `/rewind list`, `/rewind <n>`, or `/rewind -<k>`.',
      };
    }
    const target = Number.parseInt(numMatch[1], 10);
    if (!Number.isInteger(target) || target === 0) {
      return { kind: 'invalid', command: 'rewind', reason: 'Turn index must be a non-zero integer.' };
    }
    return { kind: 'rewind', target };
  }

  const editMatch = text.match(/^\/edit(?:\s+([\s\S]+))?$/i);
  if (editMatch) {
    const rest = (editMatch[1] ?? '').trim();
    if (!rest) {
      return {
        kind: 'invalid',
        command: 'edit',
        reason: 'Expected `/edit <new text>` or `/edit #<n> <new text>`.',
      };
    }
    const indexedMatch = rest.match(/^(?:#(\d+)|-(\d+))\s+([\s\S]+)$/);
    if (indexedMatch) {
      const target = indexedMatch[1] !== undefined
        ? Number.parseInt(indexedMatch[1], 10)
        : -Number.parseInt(indexedMatch[2], 10);
      const editedText = indexedMatch[3].trim();
      if (!Number.isInteger(target) || target === 0 || !editedText) {
        return {
          kind: 'invalid',
          command: 'edit',
          reason: 'Turn index must be non-zero and replacement text must be non-empty.',
        };
      }
      return { kind: 'edit', target, text: editedText };
    }
    return { kind: 'edit', target: -1, text: rest };
  }

  return null;
}

/**
 * Resolve a 1-based positive index or negative offset against a list of user turns.
 */
export function resolveTargetTurn(turns, target = -1) {
  if (!Array.isArray(turns) || turns.length === 0) return null;
  if (!Number.isInteger(target) || target === 0) return null;
  const idx = target > 0 ? target - 1 : turns.length + target;
  if (idx < 0 || idx >= turns.length) return null;
  return { index: idx + 1, turn: turns[idx] };
}

/**
 * Extract durable user turns from a raw SessionEvent log.
 */
export function extractUserTurns(events, persistedEventCount) {
  if (!Array.isArray(events)) return [];
  const stored = persistedEventCount === undefined ? events : events.slice(0, persistedEventCount);
  const turns = [];
  for (let i = 0; i < stored.length; i += 1) {
    const ev = stored[i];
    if (ev?.type !== 'user/message' || ev.data?.source?.kind !== 'user') continue;
    const text = extractText(ev.data?.content);
    if (!text) continue;
    const seq = typeof ev.seq === 'number' ? ev.seq : i;
    turns.push({
      index: turns.length + 1,
      seq,
      eventIndex: i,
      id: ev.data?.id ?? null,
      text,
      preview: cleanText(text),
    });
  }
  return turns;
}

function isDurableUserMessageEvent(ev) {
  return (
    ev?.type === 'user/message' &&
    ev.data?.source?.kind === 'user' &&
    extractText(ev.data?.content).length > 0
  );
}

function spliceInsertsMessageId(ev, messageId) {
  if (ev?.type !== 'agent/inbox/spliced' || !messageId) return false;
  const inserted = ev.data?.inserted;
  return Array.isArray(inserted) && inserted.some((msg) => msg?.id === messageId);
}

/**
 * Compute the inclusive `atSeq` boundary right before the target user turn,
 * keeping only completed turns before the target and excluding any
 * `agent/inbox/spliced` / `turn/start` events belonging to the target turn.
 *
 * Returns `boundarySeq: -1` (and `isFirstMessageBoundary: true`) for the first
 * user message in the session (no earlier durable user message exists).
 */
export function computeRewindBoundary(events, targetEventIndex, persistedEventCount) {
  if (!Array.isArray(events)) return null;
  const stored = persistedEventCount === undefined ? events : events.slice(0, persistedEventCount);
  if (!Number.isInteger(targetEventIndex) || targetEventIndex < 0 || targetEventIndex >= stored.length) {
    return null;
  }

  let prevUserIdx = -1;
  for (let i = targetEventIndex - 1; i >= 0; i -= 1) {
    if (isDurableUserMessageEvent(stored[i])) {
      prevUserIdx = i;
      break;
    }
  }

  // First user message in the session: create a fresh empty session rather than
  // forking before turn 1 (which could inherit setup/inbox state).
  if (prevUserIdx < 0) {
    return {
      cutExclusive: 0,
      boundarySeq: -1,
      isFirstMessageBoundary: true,
      inheritedEventCount: 0,
    };
  }

  let turnStartIdx = -1;
  for (let i = targetEventIndex - 1; i > prevUserIdx; i -= 1) {
    const type = stored[i]?.type;
    if (type === 'turn/start') {
      turnStartIdx = i;
      break;
    }
    if (type === 'turn/end') {
      break;
    }
  }

  const turnBoundaryExclusive = turnStartIdx !== -1 ? turnStartIdx : targetEventIndex;

  let prevTurnEndIdx = -1;
  for (let i = turnBoundaryExclusive - 1; i >= prevUserIdx; i -= 1) {
    if (stored[i]?.type === 'turn/end') {
      prevTurnEndIdx = i;
      break;
    }
  }

  let cutExclusive;
  if (prevTurnEndIdx !== -1) {
    // Keep the previous completed turn and any non-turn/non-inbox standalone
    // events that follow it, stopping before any inbox splice or next turn start.
    cutExclusive = prevTurnEndIdx + 1;
    while (cutExclusive < turnBoundaryExclusive) {
      const type = stored[cutExclusive]?.type;
      if (type === 'agent/inbox/spliced' || type === 'turn/start' || type === 'user/message') {
        break;
      }
      cutExclusive += 1;
    }
  } else {
    // Fallback when no turn/end marker exists between the previous and target user messages.
    cutExclusive = turnBoundaryExclusive;
    while (cutExclusive > prevUserIdx + 1 && stored[cutExclusive - 1]?.type === 'agent/inbox/spliced') {
      cutExclusive -= 1;
    }
    const targetMessageId = stored[targetEventIndex]?.data?.id ?? null;
    if (targetMessageId) {
      for (let i = prevUserIdx + 1; i < cutExclusive; i += 1) {
        if (spliceInsertsMessageId(stored[i], targetMessageId)) {
          cutExclusive = i;
          break;
        }
      }
    }
  }

  const lastKept = cutExclusive > 0 ? stored[cutExclusive - 1] : undefined;
  const boundarySeq = lastKept !== undefined
    ? (typeof lastKept.seq === 'number' ? lastKept.seq : cutExclusive - 1)
    : -1;

  return {
    cutExclusive,
    boundarySeq,
    isFirstMessageBoundary: boundarySeq < 0,
    inheritedEventCount: cutExclusive,
  };
}

function getService(ctx, key) {
  if (typeof ctx?.get === 'function') {
    try {
      const svc = ctx.get(key);
      if (svc !== undefined) return svc;
    } catch {
      // Fall back to direct property lookup.
    }
  }
  return ctx?.[key];
}

async function resolveWorkspace(ctx, sourceHeader) {
  const registry = getService(ctx, 'workspaceRegistry');
  if (!registry || typeof registry.list !== 'function') return undefined;
  const workspaces = registry.list();
  const direct = workspaces.find((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sourceHeader.id));
  if (direct || !sourceHeader.parentSession) return direct;
  const query = getService(ctx, 'sessionQuery');
  if (query && typeof query.traceSession === 'function') {
    const lineage = await query.traceSession(sourceHeader.id);
    for (const ancestor of lineage?.ancestors ?? []) {
      const ws = workspaces.find((c) => Array.isArray(c.sessionIds) && c.sessionIds.includes(ancestor.header?.id));
      if (ws) return ws;
    }
  }
  return undefined;
}

async function loadSessionSnapshot(ctx, session) {
  const query = getService(ctx, 'sessionQuery');
  if (query && typeof query.observeSession === 'function') {
    const observed = await query.observeSession(session.id);
    try {
      const events = Array.isArray(observed.events)
        ? observed.events
        : typeof observed.data?.readEvents === 'function'
          ? await observed.data.readEvents(0, (observed.cursor ?? -1) + 1)
          : [];
      return {
        fromQuery: true,
        header: observed.header ?? session.header ?? { id: session.id },
        events,
        persistedEventCount: observed.persistedEventCount,
      };
    } finally {
      observed?.[Symbol.dispose]?.();
    }
  }

  if (typeof session?.snapshotEvents === 'function') {
    return {
      fromQuery: true,
      header: session.header ?? { id: session.id },
      events: session.snapshotEvents(),
      persistedEventCount: session.persistedEventCount,
    };
  }

  return {
    fromQuery: false,
    header: session?.header ?? { id: session?.id },
    events: [],
    persistedEventCount: undefined,
  };
}

async function submitEditedPrompt(ctx, childSessionId, editedText) {
  const controller = getService(ctx, 'sessionController');
  if (controller && typeof controller.prompt === 'function') {
    await controller.prompt(
      {
        requestId: randomUUID(),
        sessionId: childSessionId,
        mode: 'queue',
        content: [{ type: 'text', text: editedText }],
      },
      { kind: 'user' },
    );
    return true;
  }

  const agents = getService(ctx, 'agents');
  const childAgent = typeof agents?.get === 'function' ? agents.get(childSessionId) : undefined;
  if (childAgent && typeof childAgent.followup === 'function') {
    childAgent.followup({
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: editedText }],
    });
    return true;
  }

  return false;
}

function readEnabled(config) {
  const entry = config?.enabled;
  if (entry && typeof entry.get === 'function') return Boolean(entry.get());
  if (typeof entry === 'boolean') return entry;
  return true;
}

export function apply(ctx, config) {
  let disposed = false;

  if (typeof ctx?.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      child.effect?.(() => child.settings.configure({ auto: false }, ctx.fiber));
    });
  } else if (ctx?.settings && typeof ctx.settings.configure === 'function') {
    ctx.effect?.(() => ctx.settings.configure({ auto: false }, ctx.fiber));
  }

  const emitEvent = (eventName, payload) => {
    if (typeof ctx?.emit === 'function') {
      try {
        ctx.emit(eventName, payload);
      } catch {
        // Never allow listener failures to break host execution.
      }
    }
  };

  async function executeRequest(session, request) {
    if (disposed) return { ok: false, code: 'disposed', message: 'Plugin is unloading.' };
    if (!readEnabled(config)) {
      const err = {
        kind: request?.kind ?? 'unknown',
        sourceSessionId: session?.id ?? null,
        code: 'disabled',
        message: 'Message edit/rewind is disabled in settings.',
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }
    if (!session?.id) return { ok: false, code: 'invalid-session', message: 'Session is required.' };
    if (isSubagentSession(session)) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'subagent-unsupported',
        message: 'Message edit/rewind is not supported in subagent sessions.',
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    if (request.kind === 'invalid') {
      const err = {
        kind: request.command ?? 'invalid',
        sourceSessionId: session.id,
        code: 'invalid-command',
        message: request.reason,
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    if (request.kind !== 'list' && request.kind !== 'rewind' && request.kind !== 'edit') {
      const err = {
        kind: String(request.kind ?? 'unknown'),
        sourceSessionId: session.id,
        code: 'invalid-command',
        message: `Unsupported request kind: ${String(request.kind ?? 'unknown')}`,
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const snapshot = await loadSessionSnapshot(ctx, session);
    const turns = extractUserTurns(snapshot.events, snapshot.persistedEventCount);

    if (request.kind === 'list') {
      const summary = turns.length === 0
        ? 'No rewindable user messages in this session.'
        : turns.map((t) => `#${t.index} (seq ${t.seq}): ${t.preview}`).join('\n');
      const payload = {
        sourceSessionId: session.id,
        turns: turns.map(({ index, seq, id, preview }) => ({ index, seq, id, preview })),
        summary,
      };
      emitEvent('message-edit-rewind/listed', payload);
      return { ok: true, ...payload };
    }

    const resolved = resolveTargetTurn(turns, request.target ?? -1);
    if (!resolved) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'target-not-found',
        message: `Target turn ${String(request.target ?? -1)} not found (session has ${turns.length} user turn(s)).`,
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const { index: targetIndex, turn: targetTurn } = resolved;
    const editedText = request.kind === 'edit' ? String(request.text ?? '').trim() : undefined;
    if (request.kind === 'edit' && !editedText) {
      const err = {
        kind: 'edit',
        sourceSessionId: session.id,
        code: 'empty-edit',
        message: 'Edited message text must be non-empty.',
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const boundary = computeRewindBoundary(snapshot.events, targetTurn.eventIndex, snapshot.persistedEventCount);
    if (!boundary) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'boundary-failed',
        message: `Could not compute rewind boundary for turn #${targetIndex}.`,
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const controller = getService(ctx, 'sessionController');
    if (!controller) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'controller-unavailable',
        message: 'Host sessionController service is unavailable.',
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    let childId;
    if (boundary.isFirstMessageBoundary) {
      if (typeof controller.create !== 'function') {
        const err = {
          kind: request.kind,
          sourceSessionId: session.id,
          code: 'create-unavailable',
          message: 'Host sessionController.create is unavailable for first-message rewind.',
        };
        emitEvent('message-edit-rewind/error', err);
        return { ok: false, ...err };
      }
      const workspace = await resolveWorkspace(ctx, { id: session.id, ...snapshot.header });
      const createReq = {
        ...(workspace?.id !== undefined
          ? { workspaceId: workspace.id }
          : snapshot.header?.cwd !== undefined
            ? { cwd: snapshot.header.cwd }
            : {}),
        ...(typeof snapshot.header?.agentPreset === 'string' && snapshot.header.agentPreset.length > 0
          ? { agentPreset: snapshot.header.agentPreset }
          : {}),
      };
      const created = await controller.create(createReq);
      childId = created?.sessionId;
    } else {
      if (typeof controller.fork !== 'function') {
        const err = {
          kind: request.kind,
          sourceSessionId: session.id,
          code: 'fork-unavailable',
          message: 'Host sessionController.fork is unavailable.',
        };
        emitEvent('message-edit-rewind/error', err);
        return { ok: false, ...err };
      }
      // Omit `origin`: Host sessionController.fork accepts omitted origin or "side" only.
      const forked = await controller.fork({
        sessionId: session.id,
        atSeq: boundary.boundarySeq,
      });
      childId = forked?.sessionId;
    }

    if (!childId) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'child-creation-failed',
        message: 'Fork did not return a child session ID.',
      };
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    let submitted = false;
    if (request.kind === 'edit' && editedText) {
      submitted = await submitEditedPrompt(ctx, childId, editedText);
    }

    const result = {
      kind: request.kind,
      sourceSessionId: session.id,
      targetIndex,
      targetSeq: targetTurn.seq,
      boundarySeq: boundary.boundarySeq,
      isFirstMessageBoundary: boundary.isFirstMessageBoundary,
      childSessionId: childId,
      editedText: editedText ?? null,
      submitted,
      turnCount: turns.length,
    };

    emitEvent('message-edit-rewind/completed', result);
    return { ok: true, ...result };
  }

  function registerHostCommands(scope) {
    const commands = getService(scope, 'commands');
    if (!commands || typeof commands.register !== 'function') return;

    const toCommandResult = (res) => {
      if (!res.ok) {
        return { kind: 'error', text: res.message ?? 'Message edit/rewind failed.' };
      }
      if (res.turns) {
        return { kind: 'success', text: res.summary };
      }
      if (res.kind === 'edit') {
        return {
          kind: 'success',
          text: `Forked session ${res.childSessionId} before turn #${res.targetIndex}${res.submitted ? ' and submitted the edited prompt.' : '.'}`,
        };
      }
      return {
        kind: 'success',
        text: `Forked session ${res.childSessionId} before turn #${res.targetIndex}.`,
      };
    };

    scope.effect(() => commands.register({
      definitionId: 'dsh-plugin-message-edit-rewind:rewind',
      name: 'rewind',
      description: 'Rewind conversation into a forked session before a previous user message',
      input: { hint: '[list | <n> | -<k>]' },
      handler: async (invocation) => {
        const line = invocation.rawInput?.trim() ? `/rewind ${invocation.rawInput.trim()}` : '/rewind';
        const parsed = parseRewindCommand(line);
        const session = invocation.agent?.session ?? { id: invocation.agent?.id };
        const res = await executeRequest(session, parsed);
        return toCommandResult(res);
      },
    }), 'message-edit-rewind: /rewind host command');

    scope.effect(() => commands.register({
      definitionId: 'dsh-plugin-message-edit-rewind:edit',
      name: 'edit',
      description: 'Edit a previous user message in a forked session and rerun from that turn',
      input: { hint: '[#<n> | -<k>] <new message>' },
      handler: async (invocation) => {
        const line = invocation.rawInput?.trim() ? `/edit ${invocation.rawInput.trim()}` : '/edit';
        const parsed = parseRewindCommand(line);
        const session = invocation.agent?.session ?? { id: invocation.agent?.id };
        const res = await executeRequest(session, parsed);
        return toCommandResult(res);
      },
    }), 'message-edit-rewind: /edit host command');
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands'], registerHostCommands);
  } else {
    registerHostCommands(ctx);
  }

  ctx.effect?.(() => () => {
    disposed = true;
  }, 'message-edit-rewind: host lifecycle');
}
