import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'force-interrupt';
export const inject = ['agents', 'sessionController'];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  waitIdleTimeoutMs: 5000,
});

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.boolean === 'function' &&
    typeof z.natural === 'function' &&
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
    const candidates = [hostEntry];
    try {
      const real = realpathSync(hostEntry);
      if (real !== hostEntry) candidates.unshift(real);
    } catch {}
    for (const entry of candidates) {
      try {
        const resolved = createRequire(entry).resolve('@deepseek-ai/schemastery');
        const mod = await import(pathToFileURL(resolved).href);
        if (isCompatibleSchemastery(mod?.default)) return mod.default;
      } catch {}
    }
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
  const waitIdleTimeoutMs = {
    type: 'natural',
    meta: { default: DEFAULT_SETTINGS.waitIdleTimeoutMs, volatile: true },
    toJSON() {
      return { type: 'natural', meta: { default: DEFAULT_SETTINGS.waitIdleTimeoutMs, volatile: true } };
    },
  };
  const schema = (input = {}) => ({
    enabled: createVolatileFallback(
      typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_SETTINGS.enabled,
    ),
    waitIdleTimeoutMs: createVolatileFallback(
      Number.isInteger(input?.waitIdleTimeoutMs) && input.waitIdleTimeoutMs >= 0
        ? input.waitIdleTimeoutMs
        : DEFAULT_SETTINGS.waitIdleTimeoutMs,
    ),
  });
  schema.type = 'object';
  schema.meta = {};
  schema.dict = { enabled, waitIdleTimeoutMs };
  schema.toJSON = () => ({
    type: 'object',
    meta: {},
    dict: {
      enabled: enabled.toJSON(),
      waitIdleTimeoutMs: waitIdleTimeoutMs.toJSON(),
    },
  });
  return schema;
}

export function createConfigSchema(z) {
  if (!isCompatibleSchemastery(z)) return createFallbackConfigSchema();
  return z.object({
    enabled: z.boolean().default(DEFAULT_SETTINGS.enabled).volatile(),
    waitIdleTimeoutMs: z.natural().default(DEFAULT_SETTINGS.waitIdleTimeoutMs).volatile(),
  });
}

const schemastery = await loadSchemastery();
export const Config = createConfigSchema(schemastery);

function getService(ctx, key) {
  if (typeof ctx?.get === 'function') {
    try {
      const svc = ctx.get(key);
      if (svc !== undefined) return svc;
    } catch {}
  }
  return ctx?.[key];
}

function readEnabled(config) {
  const entry = config?.enabled;
  if (entry && typeof entry.get === 'function') return Boolean(entry.get());
  if (typeof entry === 'boolean') return entry;
  return DEFAULT_SETTINGS.enabled;
}

function readWaitIdleTimeoutMs(config) {
  const entry = config?.waitIdleTimeoutMs;
  const value = entry && typeof entry.get === 'function' ? entry.get() : entry;
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_SETTINGS.waitIdleTimeoutMs;
}

function isSubagentOrigin(session) {
  const origin = session?.header?.origin;
  const kind = typeof origin === 'string' ? origin : origin?.kind;
  return kind === 'subagent';
}

function isContinuableSubagent(ctx, agent) {
  const session = agent?.session;
  if (!session || !isSubagentOrigin(session)) return false;
  const projections = getService(ctx, 'sessionProjections');
  if (!projections || typeof projections.getProjections !== 'function') return false;
  try {
    const snap = projections.getProjections(session, ['subagent']);
    if (!snap || 'error' in snap) return false;
    const identity = snap.values?.subagent;
    if (identity?.mode !== 'continuable') return false;
    if (typeof session.isOwnSeq === 'function') {
      return Boolean(session.isOwnSeq(identity.seq));
    }
    return true;
  } catch {
    return false;
  }
}

function hasNonEmptyContent(content) {
  return Array.isArray(content) && content.length > 0;
}

function createAbortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

export async function waitForAgentIdle(agent, timeoutMs, signal) {
  if (signal?.aborted) throw createAbortError(signal);
  if (!agent || agent.status !== 'running') return true;
  if (typeof agent.whenIdle !== 'function') return false;
  if (timeoutMs <= 0) return agent.status === 'idle';

  let timer;
  let onAbort;
  try {
    const idlePromise = Promise.resolve(agent.whenIdle()).then(() => true, () => agent.status === 'idle');
    const racers = [idlePromise];

    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    racers.push(timeoutPromise);

    if (signal && typeof signal.addEventListener === 'function') {
      const abortPromise = new Promise((_, reject) => {
        onAbort = () => reject(createAbortError(signal));
        signal.addEventListener('abort', onAbort, { once: true });
      });
      racers.push(abortPromise);
    }

    return await Promise.race(racers);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort && signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function findInsertedMessage(inbox, requestId) {
  if (!inbox || !requestId) return undefined;
  const nextStep = Array.isArray(inbox.nextStep) ? inbox.nextStep : [];
  for (let i = nextStep.length - 1; i >= 0; i -= 1) {
    if (nextStep[i]?.source?.rpcId === requestId) return { target: 'next-step', message: nextStep[i] };
  }
  const nextTurn = Array.isArray(inbox.nextTurn) ? inbox.nextTurn : [];
  for (let i = nextTurn.length - 1; i >= 0; i -= 1) {
    if (nextTurn[i]?.source?.rpcId === requestId) return { target: 'next-turn', message: nextTurn[i] };
  }
  return undefined;
}

function canPrioritizeWithMaintenance(agent) {
  return Boolean(
    agent &&
    agent.status === 'idle' &&
    typeof agent.runMaintenance === 'function' &&
    agent.inbox &&
    Array.isArray(agent.inbox.nextTurn) &&
    agent.inbox.nextTurn.length > 0 &&
    typeof agent.inbox.remove === 'function' &&
    typeof agent.inbox.prepend === 'function',
  );
}

async function submitWithQueuePriority(agent, requestId, invokeOriginal) {
  if (!canPrioritizeWithMaintenance(agent)) {
    return await invokeOriginal();
  }

  let enteredMaintenance = false;
  try {
    return await agent.runMaintenance(async () => {
      enteredMaintenance = true;
      const result = await invokeOriginal();
      const inserted = findInsertedMessage(agent.inbox, requestId);
      if (inserted && !(inserted.target === 'next-turn' && agent.inbox.nextTurn[0]?.id === inserted.message.id)) {
        if (agent.inbox.remove(inserted.message.id)) {
          agent.inbox.prepend('next-turn', inserted.message);
        }
      }
      return result;
    });
  } catch (error) {
    // Only fall back if runMaintenance rejected synchronously before entering
    // because another activity claimed the agent in the meantime.
    if (!enteredMaintenance) {
      return await invokeOriginal();
    }
    throw error;
  }
}

function wrapMethod(target, methodName, createWrapper) {
  if (!target || typeof target[methodName] !== 'function') return () => {};
  const original = target[methodName];
  const hadOwn = Object.prototype.hasOwnProperty.call(target, methodName);
  const wrapped = createWrapper(original);
  target[methodName] = wrapped;

  return () => {
    if (target[methodName] !== wrapped) return;
    if (hadOwn) {
      target[methodName] = original;
    } else {
      delete target[methodName];
    }
  };
}

export function apply(ctx, config) {
  let disposed = false;
  const sessionChains = new Map();
  const handledRequestIds = new Set();

  function rememberRequestId(requestId) {
    if (!requestId) return;
    handledRequestIds.add(requestId);
    if (handledRequestIds.size > 256) {
      const oldest = handledRequestIds.values().next().value;
      if (oldest !== undefined) handledRequestIds.delete(oldest);
    }
  }

  if (typeof ctx?.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      child.effect?.(() => child.settings.configure({ auto: false }, ctx.fiber));
    });
  } else if (ctx?.settings && typeof ctx.settings.configure === 'function') {
    ctx.effect?.(() => ctx.settings.configure({ auto: false }, ctx.fiber));
  }

  function runSerialized(sessionId, task) {
    const prev = sessionChains.get(sessionId) ?? Promise.resolve();
    const current = prev.catch(() => {}).then(task);
    const tracked = current.finally(() => {
      if (sessionChains.get(sessionId) === tracked) {
        sessionChains.delete(sessionId);
      }
    });
    sessionChains.set(sessionId, tracked);
    return current;
  }

  async function handleSteerInterrupt({
    sessionId,
    requestId,
    signal,
    allowSubagent,
    invokeOriginal,
  }) {
    if (disposed || !readEnabled(config) || signal?.aborted) {
      return await invokeOriginal();
    }
    if (requestId && handledRequestIds.has(requestId)) {
      return await invokeOriginal();
    }

    const agents = getService(ctx, 'agents');
    const initialAgent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined;
    if (!initialAgent || initialAgent.status !== 'running') {
      return await invokeOriginal();
    }

    if (allowSubagent) {
      if (!isContinuableSubagent(ctx, initialAgent)) {
        return await invokeOriginal();
      }
    } else if (isSubagentOrigin(initialAgent.session)) {
      return await invokeOriginal();
    }

    return await runSerialized(sessionId, async () => {
      if (signal?.aborted) throw createAbortError(signal);

      const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined;
      if (agent && agent.status === 'running') {
        const eligible = allowSubagent
          ? isContinuableSubagent(ctx, agent)
          : !isSubagentOrigin(agent.session);

        if (eligible && typeof agent.cancel === 'function') {
          rememberRequestId(requestId);
          agent.cancel({ kind: 'user' }, { keepInbox: true });
          const timeoutMs = readWaitIdleTimeoutMs(config);
          await waitForAgentIdle(agent, timeoutMs, signal);
        }
      }

      if (signal?.aborted) throw createAbortError(signal);
      const currentAgent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined;
      return await submitWithQueuePriority(currentAgent, requestId, invokeOriginal);
    });
  }

  const sessionController = getService(ctx, 'sessionController');
  const restoreSessionPrompt = wrapMethod(sessionController, 'prompt', (originalPrompt) => {
    return async function wrappedSessionPrompt(request, signal) {
      if (!request || request.mode !== 'steer' || !hasNonEmptyContent(request.content)) {
        return await originalPrompt.call(this, request, signal);
      }
      return await handleSteerInterrupt({
        sessionId: request.sessionId,
        requestId: request.requestId,
        signal,
        allowSubagent: false,
        invokeOriginal: () => originalPrompt.call(this, request, signal),
      });
    };
  });

  ctx.effect?.(() => () => {
    disposed = true;
    restoreSessionPrompt();
    sessionChains.clear();
    handledRequestIds.clear();
  }, 'force-interrupt: sessionController.prompt');

  const installSubagentHook = (scope) => {
    const subagents = getService(scope, 'subagents');
    if (!subagents || typeof subagents.prompt !== 'function') return;
    const restoreSubagentPrompt = wrapMethod(subagents, 'prompt', (originalPrompt) => {
      return async function wrappedSubagentPrompt(request, signal) {
        if (!request || request.delivery !== 'steer' || !hasNonEmptyContent(request.content)) {
          return await originalPrompt.call(this, request, signal);
        }
        return await handleSteerInterrupt({
          sessionId: request.childSessionId,
          requestId: request.requestId,
          signal,
          allowSubagent: true,
          invokeOriginal: () => originalPrompt.call(this, request, signal),
        });
      };
    });
    scope.effect?.(() => restoreSubagentPrompt, 'force-interrupt: subagents.prompt');
  };

  if (typeof ctx?.inject === 'function') {
    ctx.inject(['subagents'], installSubagentHook);
  } else if (getService(ctx, 'subagents')) {
    installSubagentHook(ctx);
  }
}
