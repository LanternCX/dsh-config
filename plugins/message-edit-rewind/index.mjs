import { randomUUID } from 'node:crypto';

export const name = 'message-edit-rewind';
export const inject = ['sessions', 'systemPrompt'];

const DEFAULT_MAX_HISTORY = 200;
const MAX_PREVIEW_CHARS = 120;

const cleanText = (value, max = MAX_PREVIEW_CHARS) =>
  String(value ?? '')
    .replace(/<\/?message-edit-rewind[^>]*>/gi, '')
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
 * Parse a chat command for message edit / rewind.
 *
 * Supported forms:
 * - `/rewind` or `/rewind -1`     -> rewind to before the last user message
 * - `/rewind <n>`                 -> rewind to before 1-based user message #<n>
 * - `/rewind -<k>`                -> rewind <k> user messages back
 * - `/rewind list`                -> list tracked user messages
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
      return { kind: 'invalid', command: 'rewind', reason: 'Expected `/rewind`, `/rewind list`, `/rewind <n>`, or `/rewind -<k>`.' };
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
      return { kind: 'invalid', command: 'edit', reason: 'Expected `/edit <new text>` or `/edit #<n> <new text>`.' };
    }
    const indexedMatch = rest.match(/^(?:#(\d+)|-(\d+))\s+([\s\S]+)$/);
    if (indexedMatch) {
      const target = indexedMatch[1] !== undefined
        ? Number.parseInt(indexedMatch[1], 10)
        : -Number.parseInt(indexedMatch[2], 10);
      const editedText = indexedMatch[3].trim();
      if (!Number.isInteger(target) || target === 0 || !editedText) {
        return { kind: 'invalid', command: 'edit', reason: 'Turn index must be non-zero and replacement text must be non-empty.' };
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
 * Extract non-command user turns from a raw SessionEvent log.
 */
export function extractUserTurns(events, persistedEventCount) {
  if (!Array.isArray(events)) return [];
  const stored = persistedEventCount === undefined ? events : events.slice(0, persistedEventCount);
  const turns = [];
  for (let i = 0; i < stored.length; i += 1) {
    const ev = stored[i];
    if (ev?.type !== 'user/message' || ev.data?.source?.kind !== 'user') continue;
    const text = extractText(ev.data?.content);
    if (!text || parseRewindCommand(text) !== null) continue;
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

/**
 * Compute the inclusive cut index/seq right before the target user turn (and before
 * its immediately preceding `turn/start`, if any), and build the forked seed array.
 */
export function buildRewindSeed(events, targetEventIndex, persistedEventCount) {
  if (!Array.isArray(events)) return null;
  const stored = persistedEventCount === undefined ? events : events.slice(0, persistedEventCount);
  if (!Number.isInteger(targetEventIndex) || targetEventIndex < 0 || targetEventIndex >= stored.length) {
    return null;
  }

  let cutExclusive = targetEventIndex;
  if (cutExclusive > 0 && stored[cutExclusive - 1]?.type === 'turn/start') {
    cutExclusive -= 1;
  }

  const seed = stored.slice(0, cutExclusive);
  const lastKept = seed.at(-1);
  const boundarySeq = typeof lastKept?.seq === 'number' ? lastKept.seq : cutExclusive - 1;

  return {
    seed,
    cutExclusive,
    boundarySeq,
    inheritedEventCount: seed.length,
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

async function submitEditedText(ctx, childSessionId, editedText) {
  const controller = getService(ctx, 'sessionController');
  if (controller && typeof controller.sendMessage === 'function') {
    await controller.sendMessage(childSessionId, {
      content: [{ type: 'text', text: editedText }],
      source: { kind: 'user' },
    });
    return true;
  }
  const agents = getService(ctx, 'agents');
  const childAgent = typeof agents?.get === 'function' ? agents.get(childSessionId) : undefined;
  if (childAgent && typeof childAgent.submit === 'function') {
    await childAgent.submit({
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: editedText }],
    });
    return true;
  }
  if (childAgent?.inbox && typeof childAgent.inbox.push === 'function') {
    childAgent.inbox.push({
      id: randomUUID(),
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: editedText }],
    });
    return true;
  }
  return false;
}

function formatNotice(notice) {
  if (!notice) return '';
  const lines = [
    '<message-edit-rewind status="ephemeral">',
    'The user just invoked a message-edit-rewind host command. Report the result below concisely and do not execute unrelated tasks:',
    cleanText(notice, 1200),
    '</message-edit-rewind>',
  ];
  return lines.join('\n');
}

export function apply(ctx, config = {}) {
  const maxHistory = Number.isInteger(config.maxHistory) && config.maxHistory > 0
    ? config.maxHistory
    : DEFAULT_MAX_HISTORY;

  const sessionTurns = new Map();
  const sessionNotices = new Map();
  const sessionChains = new Map();
  let disposed = false;

  const emitEvent = (eventName, payload) => {
    if (typeof ctx?.emit === 'function') {
      try {
        ctx.emit(eventName, payload);
      } catch {
        // Never allow listener failures to break host execution.
      }
    }
  };

  const getTrackedTurns = (sessionId) => {
    let list = sessionTurns.get(sessionId);
    if (!list) {
      list = [];
      sessionTurns.set(sessionId, list);
    }
    return list;
  };

  const recordTurn = (sessionId, event) => {
    const text = extractText(event?.data?.content);
    if (!text || parseRewindCommand(text) !== null) return;
    const list = getTrackedTurns(sessionId);
    const seq = typeof event.seq === 'number' ? event.seq : list.length;
    const id = event.data?.id ?? null;
    if (list.some((t) => (id && t.id === id) || (typeof event.seq === 'number' && t.seq === seq))) {
      return;
    }
    list.push({
      index: list.length + 1,
      seq,
      eventIndex: list.length,
      id,
      text,
      preview: cleanText(text),
    });
    if (list.length > maxHistory) {
      list.splice(0, list.length - maxHistory);
      for (let i = 0; i < list.length; i += 1) list[i].index = i + 1;
    }
  };

  async function loadSessionSnapshot(session) {
    const query = getService(ctx, 'sessionQuery');
    if (query && typeof query.observeSession === 'function') {
      const observed = await query.observeSession(session.id);
      try {
        const end = (observed.cursor ?? -1) + 1;
        const events = end > 0 ? await observed.data.readEvents(0, end) : [];
        return {
          fromQuery: true,
          header: observed.header ?? session.header ?? { id: session.id },
          events,
          persistedEventCount: observed.persistedEventCount,
          projections: observed.projections,
        };
      } finally {
        observed?.[Symbol.dispose]?.();
      }
    }
    return {
      fromQuery: false,
      header: session.header ?? { id: session.id },
      events: null,
      persistedEventCount: undefined,
      projections: undefined,
    };
  }

  async function executeRequest(session, request) {
    if (disposed) return { ok: false, code: 'disposed', message: 'Plugin is unloading.' };
    if (!session?.id) return { ok: false, code: 'invalid-session', message: 'Session is required.' };
    if (isSubagentSession(session)) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'subagent-unsupported',
        message: 'Message edit/rewind is not supported in subagent sessions.',
      };
      sessionNotices.set(session.id, err.message);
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
      sessionNotices.set(session.id, err.message);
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
      sessionNotices.set(session.id, err.message);
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const snapshot = await loadSessionSnapshot(session);
    const turns = snapshot.fromQuery
      ? extractUserTurns(snapshot.events, snapshot.persistedEventCount)
      : getTrackedTurns(session.id);

    if (request.kind === 'list') {
      const summary = turns.length === 0
        ? 'No rewindable user messages recorded in this session.'
        : turns.map((t) => `#${t.index} (seq ${t.seq}): ${t.preview}`).join(' | ');
      const payload = {
        sourceSessionId: session.id,
        turns: turns.map(({ index, seq, id, preview }) => ({ index, seq, id, preview })),
      };
      sessionNotices.set(session.id, `Rewindable turns (${turns.length}): ${summary}`);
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
      sessionNotices.set(session.id, err.message);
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
      sessionNotices.set(session.id, err.message);
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const agents = getService(ctx, 'agents');
    const canFork = snapshot.fromQuery && agents && typeof agents.create === 'function';

    if (!canFork) {
      const result = {
        kind: request.kind,
        sourceSessionId: session.id,
        targetIndex,
        targetSeq: targetTurn.seq,
        boundarySeq: targetTurn.seq > 0 ? targetTurn.seq - 1 : -1,
        childSessionId: null,
        editedText: editedText ?? null,
        submitted: false,
        mode: 'plan-only',
        turnCount: turns.length,
      };
      sessionNotices.set(
        session.id,
        `Prepared ${request.kind} plan for turn #${targetIndex} (seq ${targetTurn.seq}), but host fork services (sessionQuery/agents) are unavailable in this runtime.`,
      );
      emitEvent('message-edit-rewind/completed', result);
      return { ok: true, ...result };
    }

    const built = buildRewindSeed(snapshot.events, targetTurn.eventIndex, snapshot.persistedEventCount);
    if (!built) {
      const err = {
        kind: request.kind,
        sourceSessionId: session.id,
        code: 'seed-build-failed',
        message: `Could not compute rewind boundary for turn #${targetIndex}.`,
      };
      sessionNotices.set(session.id, err.message);
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    }

    const childId = `session-${randomUUID()}`;
    const defaults = getService(ctx, 'agentDefaultModel');
    const agentOptions = defaults && typeof defaults.currentSelection === 'function'
      ? {
          get provider() { return defaults.currentSelection().provider; },
          get model() { return defaults.currentSelection().model; },
          get reasoningEffort() { return defaults.currentSelection().reasoningEffort; },
        }
      : undefined;

    const titlePrefix = request.kind === 'edit' ? 'Edited' : 'Rewound';
    const childTitle = `${titlePrefix} from #${targetIndex}`;
    const presets = getService(ctx, 'agentPresets');
    const agentPreset = presets && typeof presets.resolve === 'function'
      ? (await presets.resolve(snapshot.projections?.values?.agentPreset ?? undefined))?.id
      : undefined;

    await agents.create({
      sessionId: childId,
      seed: built.seed,
      parentSource: { sessionId: session.id, endSeq: built.cutExclusive },
      inheritedEventCount: built.inheritedEventCount,
      meta: {
        ...(snapshot.header?.cwd === undefined ? {} : { cwd: snapshot.header.cwd }),
        isSeeded: true,
        origin: 'rewind',
        parentSession: session.id,
        ...(agentPreset === undefined ? {} : { agentPreset }),
      },
      ...(agentOptions ? { agentOptions } : {}),
      setup: async (agentCtx, agent) => {
        agent?.inbox?.clear?.();
        const titles = getService(agentCtx, 'sessionTitle');
        if (titles && typeof titles.rename === 'function') {
          try {
            titles.rename(agent.session, childTitle);
          } catch {
            // Ignore title validation failures.
          }
        } else if (typeof agent?.session?.append === 'function') {
          agent.session.append('session/title', {
            title: childTitle,
            messageSeqs: [],
            source: { kind: 'user' },
          });
        }
        if (presets && agentPreset !== undefined && typeof presets.mount === 'function') {
          await presets.mount(agentCtx, agentPreset);
        }
      },
    });

    let workspaceAttached = false;
    try {
      const workspace = await resolveWorkspace(ctx, { id: session.id, ...snapshot.header });
      if (workspace && typeof workspace.attachSession === 'function') {
        await workspace.attachSession(childId);
        workspaceAttached = true;
      }
    } catch {
      // Fork already succeeded; workspace attachment failure is non-fatal.
    }

    let submitted = false;
    if (request.kind === 'edit' && editedText) {
      try {
        submitted = await submitEditedText(ctx, childId, editedText);
      } catch {
        submitted = false;
      }
    }

    const result = {
      kind: request.kind,
      sourceSessionId: session.id,
      targetIndex,
      targetSeq: targetTurn.seq,
      boundarySeq: built.boundarySeq,
      childSessionId: childId,
      editedText: editedText ?? null,
      submitted,
      workspaceAttached,
      mode: 'fork',
      turnCount: turns.length,
    };

    const noticeText = request.kind === 'edit'
      ? `Created rewound fork "${childId}" before turn #${targetIndex} (seq ${targetTurn.seq})${submitted ? ' and submitted the edited prompt.' : '. Open that session to send the edited prompt.'}`
      : `Created rewound fork "${childId}" before turn #${targetIndex} (seq ${targetTurn.seq}). Open that session to continue from the rewound state.`;
    sessionNotices.set(session.id, noticeText);
    emitEvent('message-edit-rewind/completed', result);
    return { ok: true, ...result };
  }

  function enqueue(session, request) {
    const prev = sessionChains.get(session.id) ?? Promise.resolve();
    const task = prev.then(() => executeRequest(session, request)).catch((error) => {
      const err = {
        kind: request.kind ?? 'unknown',
        sourceSessionId: session.id,
        code: 'internal-error',
        message: String(error?.message ?? error),
      };
      sessionNotices.set(session.id, `message-edit-rewind failed: ${err.message}`);
      emitEvent('message-edit-rewind/error', err);
      return { ok: false, ...err };
    });
    const settled = task.then(() => undefined, () => undefined);
    sessionChains.set(session.id, settled);
    void settled.finally(() => {
      if (sessionChains.get(session.id) === settled) sessionChains.delete(session.id);
    });
    return task;
  }

  ctx.systemPrompt.context({
    name: 'message-edit-rewind',
    order: 950,
    interpolate: false,
    text: ({ session }) => {
      try {
        if (!session?.id || isSubagentSession(session)) return '';
        return formatNotice(sessionNotices.get(session.id));
      } catch {
        return '';
      }
    },
  });

  const offSessionEvent = ctx.on('session/event', (session, event) => {
    try {
      if (disposed || !session?.id || !event) return;
      if (event.type !== 'user/message' || event.data?.source?.kind !== 'user') return;

      const text = extractText(event.data?.content);
      if (!text) return;

      const isReplayed = Boolean(event.replayed || event.data?.replayed || session.replaying);
      const parsed = parseRewindCommand(text);

      if (parsed === null) {
        if (!isReplayed) sessionNotices.delete(session.id);
        recordTurn(session.id, event);
        return;
      }

      if (isReplayed) return;
      void enqueue(session, parsed);
    } catch {
      // Safe failure: never break host event loop.
    }
  });

  const offRequest = ctx.on('message-edit-rewind/request', (request) => {
    try {
      if (disposed || !request?.sessionId) return;
      const session = ctx.sessions?.get?.(request.sessionId) ?? { id: request.sessionId, header: request.header ?? {} };
      const parsed = request.kind
        ? request
        : parseRewindCommand(request.command ?? '');
      if (!parsed) return;
      void enqueue(session, parsed);
    } catch {
      // Safe failure.
    }
  });

  ctx.effect(() => () => {
    disposed = true;
    if (typeof offSessionEvent === 'function') offSessionEvent();
    if (typeof offRequest === 'function') offRequest();
    sessionTurns.clear();
    sessionNotices.clear();
    sessionChains.clear();
  });
}
