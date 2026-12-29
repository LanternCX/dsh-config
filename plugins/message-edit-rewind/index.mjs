import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'message-edit-rewind';
export const inject = ['sessions'];
export const DEFAULT_SETTINGS = Object.freeze({ enabled: true });
export const RPC_CHANNEL = '/message-edit-rewind';

async function loadHostModule(specifier) {
  try {
    return await import(specifier);
  } catch {}

  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    try {
      const resolved = createRequire(hostEntry).resolve(specifier);
      return await import(pathToFileURL(resolved).href);
    } catch {}
  }
  return null;
}

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.boolean === 'function' &&
    typeof z.boolean().volatile === 'function',
  );
}

async function loadSchemastery() {
  const mod = await loadHostModule('@deepseek-ai/schemastery');
  return isCompatibleSchemastery(mod?.default) ? mod.default : null;
}

const agentModule = await loadHostModule('@deepseek-ai/dsh-agent');
const installModelSelectionFn = typeof agentModule?.installModelSelection === 'function'
  ? agentModule.installModelSelection
  : null;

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

function extractLatestTitle(events) {
  if (!Array.isArray(events)) return undefined;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev?.type === 'session/title' && typeof ev.data?.title === 'string' && ev.data.title.trim()) {
      return ev.data.title;
    }
  }
  return undefined;
}

function extractModelSelection(events) {
  if (!Array.isArray(events)) return undefined;
  let lastUsed = null;
  let pending = null;
  for (const ev of events) {
    if (ev?.type === 'model/selection' && ev.data?.provider && ev.data?.model) {
      pending = {
        provider: ev.data.provider,
        model: ev.data.model,
        ...(ev.data.reasoningEffort !== undefined ? { reasoningEffort: ev.data.reasoningEffort } : {}),
      };
    } else if (ev?.type === 'request/header' && ev.data?.header?.config?.provider && ev.data?.header?.config?.model) {
      const cfg = ev.data.header.config;
      const eff = ev.data.header.adapterDefaults?.reasoningEffort === true ? undefined : cfg.reasoningEffort;
      lastUsed = {
        provider: cfg.provider,
        model: cfg.model,
        ...(eff !== undefined ? { reasoningEffort: eff } : {}),
      };
      if (
        pending &&
        pending.provider === lastUsed.provider &&
        pending.model === lastUsed.model &&
        pending.reasoningEffort === lastUsed.reasoningEffort
      ) {
        pending = null;
      }
    }
  }
  return pending ?? lastUsed ?? undefined;
}

function isRunningSession(ctx, sessionId) {
  const agents = getService(ctx, 'agents');
  const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined;
  return agent?.status === 'running';
}

async function loadSessionSnapshot(ctx, session) {
  const query = getService(ctx, 'sessionQuery');
  if (query && typeof query.observeSession === 'function') {
    const observed = await query.observeSession(session.id);
    try {
      const events = typeof observed.data?.readEvents === 'function'
        ? await observed.data.readEvents(0, observed.persistedEventCount ?? ((observed.cursor ?? -1) + 1))
        : Array.isArray(observed.events)
          ? observed.events
          : [];
      return {
        fromQuery: true,
        header: observed.header ?? session.header ?? { id: session.id },
        events,
        persistedEventCount: observed.persistedEventCount,
        agentPreset: observed.projections?.values?.agentPreset ?? observed.header?.agentPreset,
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
      agentPreset: session.header?.agentPreset,
    };
  }

  return {
    fromQuery: false,
    header: session?.header ?? { id: session?.id },
    events: [],
    persistedEventCount: undefined,
    agentPreset: session?.header?.agentPreset,
  };
}

async function createFirstMessageRewindSession(ctx, sourceHeader, workspace, sourcePreset) {
  const agents = getService(ctx, 'agents');
  if (!agents || typeof agents.create !== 'function') {
    return {
      ok: false,
      code: 'create-unavailable',
      message: 'Host agents.create is unavailable for first-message rewind.',
    };
  }

  const registry = getService(ctx, 'workspaceRegistry');
  const cwd = sourceHeader.cwd
    ?? (workspace?.defaultEnvironmentId !== undefined
      ? registry?.environments?.mainDirectory?.(workspace.defaultEnvironmentId)
      : undefined)
    ?? process.cwd();

  const presets = getService(ctx, 'agentPresets');
  let resolvedPreset = typeof sourcePreset === 'string' && sourcePreset.length > 0 ? sourcePreset : undefined;
  if (presets && typeof presets.resolve === 'function') {
    const resolved = await presets.resolve(resolvedPreset);
    resolvedPreset = resolved?.id;
  }

  const defaults = getService(ctx, 'agentDefaultModel');
  const agentOptions = defaults && typeof defaults.currentSelection === 'function'
    ? {
        get provider() { return defaults.currentSelection().provider; },
        get model() { return defaults.currentSelection().model; },
        get reasoningEffort() { return defaults.currentSelection().reasoningEffort; },
      }
    : undefined;

  const childId = `session-${randomUUID()}`;
  const handle = await agents.create({
    sessionId: childId,
    ...(agentOptions ? { agentOptions } : {}),
    meta: {
      cwd,
      origin: 'rewind',
      parentSession: sourceHeader.id,
      ...(resolvedPreset ? { agentPreset: resolvedPreset } : {}),
    },
    setup: async (agentCtx) => {
      installModelSelectionFn?.(agentCtx);
      if (presets && resolvedPreset && typeof presets.mount === 'function') {
        await presets.mount(agentCtx, resolvedPreset);
      }
    },
  });

  const createdId = handle?.agent?.id ?? childId;
  if (workspace && typeof workspace.attachSession === 'function') {
    await workspace.attachSession(createdId);
  }
  return { ok: true, sessionId: createdId };
}

async function preserveTitle(ctx, childId, sourceTitle) {
  if (typeof sourceTitle !== 'string' || !sourceTitle.trim()) return;
  const sessions = getService(ctx, 'sessions');
  const agents = getService(ctx, 'agents');
  const childSession = (typeof sessions?.get === 'function' ? sessions.get(childId) : undefined)
    ?? (typeof agents?.get === 'function' ? agents.get(childId)?.session : undefined);
  const titles = getService(ctx, 'sessionTitle');
  if (titles && childSession) {
    const existing = typeof titles.get === 'function' ? titles.get(childSession)?.title : undefined;
    if (existing === sourceTitle) return;
    if (typeof titles.rename === 'function') {
      try {
        titles.rename(childSession, sourceTitle);
        return;
      } catch {
        // Fall through to controller.rename.
      }
    }
  }
  const controller = getService(ctx, 'sessionController');
  if (controller && typeof controller.rename === 'function') {
    try {
      await controller.rename({ sessionId: childId, title: sourceTitle });
    } catch {
      // Non-fatal if title service is unavailable.
    }
  }
}

async function preserveModelSelection(ctx, childId, sourceSelection) {
  if (!sourceSelection?.provider || !sourceSelection?.model) return;
  const agents = getService(ctx, 'agents');
  const childAgent = typeof agents?.get === 'function' ? agents.get(childId) : undefined;
  if (!childAgent?.model || typeof childAgent.model.select !== 'function') return;
  const current = typeof childAgent.model.current === 'function' ? childAgent.model.current() : undefined;
  if (
    current &&
    current.provider === sourceSelection.provider &&
    current.model === sourceSelection.model &&
    current.reasoningEffort === sourceSelection.reasoningEffort
  ) {
    return;
  }
  const llm = getService(ctx, 'llm');
  if (llm && typeof llm.resolveCallConfig === 'function') {
    try {
      await llm.resolveCallConfig(sourceSelection);
    } catch {
      return;
    }
  }
  childAgent.model.select(sourceSelection);
}

async function submitEditedPrompt(ctx, childSessionId, editedText, { signal, clientTimeZone } = {}) {
  const controller = getService(ctx, 'sessionController');
  if (controller && typeof controller.prompt === 'function') {
    const effectiveSignal = signal ?? new AbortController().signal;
    await controller.prompt(
      {
        requestId: randomUUID(),
        sessionId: childSessionId,
        mode: 'queue',
        content: [{ type: 'text', text: editedText }],
        ...(typeof clientTimeZone === 'string' && clientTimeZone.length > 0 ? { clientTimeZone } : {}),
      },
      effectiveSignal,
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
  const inflightSessions = new Set();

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

  const fail = (kind, sourceSessionId, code, message) => {
    const err = { kind, sourceSessionId, code, message };
    emitEvent('message-edit-rewind/error', err);
    return { ok: false, ...err };
  };

  async function executeRequest(session, request, options = {}) {
    if (disposed) return { ok: false, code: 'disposed', message: 'Plugin is unloading.' };
    if (!readEnabled(config)) {
      return fail(request?.kind ?? 'unknown', session?.id ?? null, 'disabled', 'Message edit/rewind is disabled in settings.');
    }
    if (!session?.id) return { ok: false, code: 'invalid-session', message: 'Session is required.' };
    if (isSubagentSession(session)) {
      return fail(request?.kind ?? 'unknown', session.id, 'subagent-unsupported', 'Message edit/rewind is not supported in subagent sessions.');
    }

    if (request?.kind === 'invalid') {
      return fail(request.command ?? 'invalid', session.id, 'invalid-command', request.reason);
    }

    if (request?.kind !== 'list' && request?.kind !== 'rewind' && request?.kind !== 'edit') {
      return fail(
        String(request?.kind ?? 'unknown'),
        session.id,
        'invalid-command',
        `Unsupported request kind: ${String(request?.kind ?? 'unknown')}`,
      );
    }

    if (request.kind === 'list') {
      let snapshot;
      try {
        snapshot = await loadSessionSnapshot(ctx, session);
      } catch (error) {
        return fail('list', session.id, 'target-not-found', error instanceof Error ? error.message : 'Could not read source session.');
      }
      if (isSubagentSession({ header: snapshot.header })) {
        return fail('list', session.id, 'subagent-unsupported', 'Message edit/rewind is not supported in subagent sessions.');
      }
      const turns = extractUserTurns(snapshot.events, snapshot.persistedEventCount);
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

    if (inflightSessions.has(session.id)) {
      return fail(request.kind, session.id, 'submitting', 'A rewind or edit is already in progress for this session.');
    }
    inflightSessions.add(session.id);

    try {
      let snapshot;
      try {
        snapshot = await loadSessionSnapshot(ctx, session);
      } catch (error) {
        return fail(request.kind, session.id, 'target-not-found', error instanceof Error ? error.message : 'Could not read source session.');
      }

      if (isSubagentSession({ header: snapshot.header })) {
        return fail(request.kind, session.id, 'subagent-unsupported', 'Message edit/rewind is not supported in subagent sessions.');
      }

      if (isRunningSession(ctx, session.id)) {
        return fail(request.kind, session.id, 'session-running', 'Cannot edit or rewind while the current session is running.');
      }

      const turns = extractUserTurns(snapshot.events, snapshot.persistedEventCount);
      let resolved = null;
      if (request.messageId !== undefined && request.messageId !== null) {
        const byId = turns.find((t) => t.id === request.messageId);
        if (byId) resolved = { index: byId.index, turn: byId };
      } else {
        resolved = resolveTargetTurn(turns, request.target ?? -1);
      }

      if (!resolved) {
        return fail(
          request.kind,
          session.id,
          'target-not-found',
          `Target turn ${String(request.messageId ?? request.target ?? -1)} not found (session has ${turns.length} user turn(s)).`,
        );
      }

      const { index: targetIndex, turn: targetTurn } = resolved;
      const editedText = request.kind === 'edit' ? String(request.text ?? '').trim() : undefined;
      if (request.kind === 'edit' && !editedText) {
        return fail('edit', session.id, 'empty-edit', 'Edited message text must be non-empty.');
      }

      const boundary = computeRewindBoundary(snapshot.events, targetTurn.eventIndex, snapshot.persistedEventCount);
      if (!boundary) {
        return fail(request.kind, session.id, 'boundary-failed', `Could not compute rewind boundary for turn #${targetIndex}.`);
      }

      const registry = getService(ctx, 'workspaceRegistry');
      if (!registry || typeof registry.archiveSession !== 'function') {
        return fail(request.kind, session.id, 'archive-unavailable', 'Host workspaceRegistry.archiveSession is unavailable.');
      }

      const sourceHeader = { id: session.id, ...snapshot.header };
      const sessionsSvc = getService(ctx, 'sessions');
      const liveSource = typeof sessionsSvc?.get === 'function' ? sessionsSvc.get(session.id) : undefined;
      const titleSvc = getService(ctx, 'sessionTitle');
      const sourceTitle = (liveSource && typeof titleSvc?.get === 'function' ? titleSvc.get(liveSource)?.title : undefined)
        ?? extractLatestTitle(snapshot.events);
      const agentsSvc = getService(ctx, 'agents');
      const liveSourceAgent = typeof agentsSvc?.get === 'function' ? agentsSvc.get(session.id) : undefined;
      const sourceModelSelection = (typeof liveSourceAgent?.model?.current === 'function' ? liveSourceAgent.model.current() : undefined)
        ?? extractModelSelection(snapshot.events);
      const presetsSvc = getService(ctx, 'agentPresets');
      const sourcePreset = (liveSource && typeof presetsSvc?.presetForSession === 'function'
        ? presetsSvc.presetForSession(liveSource)
        : undefined)
        ?? snapshot.agentPreset
        ?? sourceHeader.agentPreset;

      const workspace = await resolveWorkspace(ctx, sourceHeader);
      const wasPinned = Boolean(
        Array.isArray(registry.pinnedSessionIds) && registry.pinnedSessionIds.includes(session.id),
      );

      let childId;
      if (boundary.isFirstMessageBoundary) {
        try {
          const created = await createFirstMessageRewindSession(ctx, sourceHeader, workspace, sourcePreset);
          if (!created.ok) {
            return fail(request.kind, session.id, created.code, created.message);
          }
          childId = created.sessionId;
        } catch (error) {
          return fail(request.kind, session.id, 'fork-failed', error instanceof Error ? error.message : 'Failed to create rewind session.');
        }
      } else {
        const controller = getService(ctx, 'sessionController');
        if (!controller) {
          return fail(request.kind, session.id, 'controller-unavailable', 'Host sessionController service is unavailable.');
        }
        if (typeof controller.forkSession !== 'function') {
          return fail(request.kind, session.id, 'fork-unavailable', 'Host sessionController.forkSession is unavailable.');
        }
        try {
          const forked = await controller.forkSession(session.id, () => ({
            cut: { kind: 'exact', seq: boundary.boundarySeq },
            meta: {
              origin: 'rewind',
              parentSession: sourceHeader.id,
            },
          }));
          childId = forked?.sessionId;
        } catch (error) {
          return fail(request.kind, session.id, 'fork-failed', error instanceof Error ? error.message : 'Failed to fork rewind session.');
        }
      }

      if (!childId) {
        return fail(request.kind, session.id, 'child-creation-failed', 'Rewind did not return a child session ID.');
      }

      const rollbackChild = async () => {
        try {
          await registry.archiveSession(childId, { stopActivity: true });
          return null;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      };

      const failWithRollback = async (code, message) => {
        const rollbackError = await rollbackChild();
        return fail(
          request.kind,
          session.id,
          code,
          rollbackError ? `${message} (cleanup failed: ${rollbackError})` : message,
        );
      };

      try {
        await preserveTitle(ctx, childId, sourceTitle);
        await preserveModelSelection(ctx, childId, sourceModelSelection);

        if (workspace && typeof workspace.insertSessionBefore === 'function') {
          await workspace.insertSessionBefore(childId, session.id);
        }
        if (wasPinned && typeof registry.pinSession === 'function') {
          await registry.pinSession(childId);
        }
      } catch (error) {
        return failWithRollback('fork-failed', error instanceof Error ? error.message : 'Failed to configure rewind session.');
      }

      let submitted = false;
      if (request.kind === 'edit' && editedText) {
        try {
          submitted = await submitEditedPrompt(ctx, childId, editedText, options);
        } catch {
          submitted = false;
        }
        if (!submitted) {
          return failWithRollback('prompt-failed', 'Failed to submit the edited message to the rewind session.');
        }
      }

      try {
        await registry.archiveSession(session.id);
      } catch (error) {
        return failWithRollback('archive-failed', error instanceof Error ? error.message : 'Failed to archive source session.');
      }

      const result = {
        kind: request.kind,
        origin: 'rewind',
        parentSession: sourceHeader.id,
        sourceSessionId: session.id,
        archivedSource: true,
        preservedPin: wasPinned,
        title: sourceTitle ?? null,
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
    } finally {
      inflightSessions.delete(session.id);
    }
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
          text: `Rewound to session ${res.childSessionId} before turn #${res.targetIndex}${res.submitted ? ' and submitted the edited prompt.' : '.'}`,
        };
      }
      return {
        kind: 'success',
        text: `Rewound to session ${res.childSessionId} before turn #${res.targetIndex}.`,
      };
    };

    scope.effect(() => commands.register({
      definitionId: 'dsh-plugin-message-edit-rewind:rewind',
      name: 'rewind',
      description: 'Rewind current conversation to before a previous user message',
      input: { hint: '[list | <n> | -<k>]' },
      handler: async (invocation) => {
        const line = invocation.rawInput?.trim() ? `/rewind ${invocation.rawInput.trim()}` : '/rewind';
        const parsed = parseRewindCommand(line);
        const session = invocation.agent?.session ?? { id: invocation.agent?.id };
        const res = await executeRequest(session, parsed, { signal: invocation.signal });
        return toCommandResult(res);
      },
    }), 'message-edit-rewind: /rewind host command');

    scope.effect(() => commands.register({
      definitionId: 'dsh-plugin-message-edit-rewind:edit',
      name: 'edit',
      description: 'Edit a previous user message and continue from that turn',
      input: { hint: '[#<n> | -<k>] <new message>' },
      recordInput: false,
      handler: async (invocation) => {
        const line = invocation.rawInput?.trim() ? `/edit ${invocation.rawInput.trim()}` : '/edit';
        const parsed = parseRewindCommand(line);
        const session = invocation.agent?.session ?? { id: invocation.agent?.id };
        const res = await executeRequest(session, parsed, { signal: invocation.signal });
        return toCommandResult(res);
      },
    }), 'message-edit-rewind: /edit host command');
  }

  function registerRpc(scope) {
    const connection = getService(scope, 'connection');
    if (!connection?.rpc || typeof connection.rpc.handle !== 'function') return;
    connection.rpc.handle(RPC_CHANNEL, async (method, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        return {
          ok: false,
          error: {
            code: 'forbidden',
            message: 'Message edit/rewind requires owner access.',
            details: {},
          },
        };
      }
      if (method !== 'edit' && method !== 'rewind') {
        return {
          ok: false,
          error: {
            code: 'invalid-command',
            message: `Unknown RPC method: ${String(method)}`,
            details: {},
          },
        };
      }
      const res = await executeRequest(
        { id: payload?.sessionId },
        {
          kind: method,
          messageId: payload?.messageId ?? null,
          target: payload?.target ?? -1,
          text: payload?.text,
        },
        {
          signal,
          clientTimeZone: payload?.clientTimeZone,
        },
      );
      if (!res.ok) {
        return {
          ok: false,
          error: {
            code: res.code ?? 'submit-failed',
            message: res.message ?? 'Message edit/rewind failed.',
            details: {},
          },
        };
      }
      return { ok: true, value: res };
    });
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['commands'], registerHostCommands);
    ctx.inject(['connection', 'webServer'], registerRpc);
  } else {
    registerHostCommands(ctx);
    registerRpc(ctx);
  }

  ctx.effect?.(() => () => {
    disposed = true;
    inflightSessions.clear();
  }, 'message-edit-rewind: host lifecycle');
}
