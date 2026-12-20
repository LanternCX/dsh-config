import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { apply, Config, createMemoryManager, name as PLUGIN_ID } from './index.mjs';

const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write');

export const makeAgent = (provider = 'deepseek', model = 'deepseek-chat') => ({
  model: { current: () => ({ provider, model }) },
});

export const makeSession = (id, cwd, origin) => ({
  id,
  header: { cwd, ...(origin ? { origin } : {}) },
});

export const userMsg = (text, extra = {}) => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }], ...extra },
});

export const assistantMsg = (content) => ({
  type: 'assistant/message',
  data: { message: { content } },
});

export const turnEnd = (kind = 'completed') => ({
  type: 'turn/end',
  data: { reason: { kind } },
});

export const requestHeader = (provider, model, extraConfig = {}) => ({
  type: 'request/header',
  data: {
    header: {
      config: { provider, model, ...extraConfig },
    },
    reason: 'initial',
  },
});

export const requestContext = (provider, model) => ({
  type: 'request/context',
  data: { provider, model },
});

function resolvePluginConfig(rawConfig) {
  const result = Config['~standard'].validate(rawConfig ?? {});
  if (result.issues) {
    throw new TypeError(`Invalid local-memory config: ${JSON.stringify(result.issues)}`);
  }
  return result.value;
}

/**
 * Headless Cordis-compatible harness for validating the local-memory plugin
 * using the real DSH volatile Config + SettingsForms shapes.
 */
export function createMemoryHarness({
  home,
  llmImpl,
  config = { debounceMs: 15 },
  useStreamFallback = false,
} = {}) {
  const listeners = new Map();
  const cleanups = [];
  const services = new Map();
  const settingsPolicies = new Map();
  let promptSpec = null;
  const llmCalls = [];

  const fiber = { uid: 1, ctx: null };
  let rawConfig = { ...config };
  const effectiveConfig = resolvePluginConfig(rawConfig);
  let revision = 0;

  const defaultStream = async function* () {
    yield { type: 'text-delta', text: '{"memories":[]}' };
    yield { type: 'finish', reason: { kind: 'stop' } };
  };

  const llm = useStreamFallback
    ? {
        stream(req) {
          llmCalls.push({ req });
          return llmImpl ? llmImpl(req, llmCalls) : defaultStream();
        },
      }
    : {
        async prepareCall(opts, signal) {
          llmCalls.push({ opts, signal });
          if (llmImpl) return llmImpl(opts, signal, llmCalls);
          return {
            config: { provider: opts.provider, model: opts.model, maxTokens: opts.maxTokens },
            stream: defaultStream,
          };
        },
      };

  const ctx = {
    fiber,
    profileContext: { home },
    sessions: {},
    systemPrompt: {
      context(spec) {
        promptSpec = spec;
      },
    },
    settings: {
      configure(presentation, owner = fiber) {
        settingsPolicies.set(owner, { ...presentation });
        return () => {
          settingsPolicies.delete(owner);
        };
      },
    },
    provide(key, value) {
      services.set(key, value);
      ctx[key] = value;
    },
    set(key, value) {
      services.set(key, value);
      ctx[key] = value;
    },
    get(key) {
      return services.get(key) ?? ctx[key];
    },
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.every((dep) => ctx.get(dep) !== undefined)) {
        fn(ctx);
      }
      return { dispose: () => {} };
    },
    on(eventName, fn) {
      if (!listeners.has(eventName)) listeners.set(eventName, []);
      listeners.get(eventName).push(fn);
    },
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
    llm,
  };
  fiber.ctx = ctx;

  apply(ctx, effectiveConfig);

  const emitEvent = (eventName, ...args) => {
    for (const fn of listeners.get(eventName) || []) fn(...args);
  };

  const emit = (session, event) => {
    emitEvent('session/event', session, event);
  };

  const describeSettings = () => {
    const policy = settingsPolicies.get(fiber);
    const value = {
      enabled: effectiveConfig.enabled.get(),
      autoExtract: effectiveConfig.autoExtract.get(),
    };
    return {
      writable: true,
      namespaces: [
        {
          ns: PLUGIN_ID,
          autoGenerate: policy?.auto ?? true,
          schema: Config.toJSON(),
          value,
          base: { enabled: true, autoExtract: true },
          user: {
            ...(rawConfig.enabled !== undefined ? { enabled: rawConfig.enabled } : {}),
            ...(rawConfig.autoExtract !== undefined ? { autoExtract: rawConfig.autoExtract } : {}),
          },
          revision,
          applies: 'live',
        },
      ],
    };
  };

  const mutateSettings = (ops, expectedRevision) => {
    if (expectedRevision !== undefined && expectedRevision !== revision) {
      const err = new Error(`settings namespace "${PLUGIN_ID}" changed (expected ${expectedRevision}, now ${revision})`);
      err.code = 'SETTINGS_CONFLICT';
      throw err;
    }
    const nextRaw = { ...rawConfig };
    for (const op of ops) {
      if (!Array.isArray(op?.path) || op.path.length !== 1) {
        throw new TypeError('local-memory harness only supports top-level field paths');
      }
      const [field] = op.path;
      if (field !== 'enabled' && field !== 'autoExtract') {
        throw new Error(`Config field "${field}" is not volatile`);
      }
      if (op.op === 'set') nextRaw[field] = op.value;
      else if (op.op === 'unset') delete nextRaw[field];
    }
    const candidate = resolvePluginConfig(nextRaw);
    const changedPaths = [];
    for (const field of ['enabled', 'autoExtract']) {
      if (effectiveConfig[field].get() !== candidate[field].get()) {
        effectiveConfig[field][VOLATILE_WRITE](candidate[field].get());
        changedPaths.push([field]);
      }
    }
    rawConfig = nextRaw;
    revision += 1;
    if (changedPaths.length) {
      emitEvent('loader/volatile-update', changedPaths);
    }
    return describeSettings();
  };

  const getPrompt = (session, agent = makeAgent()) => {
    if (!promptSpec) return '';
    return promptSpec.text({ agent, session });
  };

  const runTurn = (session, { userText, assistantBlocks, reason = 'completed', agent = makeAgent() }) => {
    getPrompt(session, agent);
    emit(session, userMsg(userText));
    for (const blocks of assistantBlocks) emit(session, assistantMsg(blocks));
    emit(session, turnEnd(reason));
  };

  return {
    ctx,
    effectiveConfig,
    llmCalls,
    settingsPolicies,
    describeSettings,
    mutateSettings,
    getPromptSpec: () => promptSpec,
    emit,
    getPrompt,
    runTurn,
    dispose() {
      for (const fn of cleanups) fn();
    },
  };
}

export async function runSelfCheck() {
  const home = mkdtempSync(join(tmpdir(), 'dsh-mem-harness-'));
  const checks = [];
  try {
    const h = createMemoryHarness({
      home,
      config: { debounceMs: 20, timeoutMs: 2000 },
      llmImpl: async (opts) => ({
        config: { provider: opts.provider, model: opts.model, maxTokens: opts.maxTokens },
        async *stream() {
          yield {
            type: 'text-delta',
            text: JSON.stringify({
              memories: [
                { topic: 'test-runner', summary: 'Use node --test for zero-dependency tests' },
                { topic: 'bad-secret', summary: 'ghp_1234567890abcdef1234567890abcdef1234' },
              ],
            }),
          };
          yield { type: 'finish', reason: { kind: 'stop' } };
        },
      }),
    });

    const projA = '/tmp/dsh-harness-proj-a';
    const projB = '/tmp/dsh-harness-proj-b';
    const s1 = makeSession('sess-1', projA);
    const s2 = makeSession('sess-2', projA);
    const s3 = makeSession('sess-3', projB);
    const side = makeSession('sess-side', projA, 'side');

    // 1. Explicit global/project remember + cross-session injection
    h.emit(s1, userMsg('全局记住：风格：回答保持简洁中文'));
    h.emit(s1, userMsg('记住：构建：使用 zero-dep ESM'));
    h.emit(s1, userMsg('记住：api_key: sk-proj-1234567890abcdef123456'));
    const p2 = h.getPrompt(s2);
    const p3 = h.getPrompt(s3);
    assert.match(p2, /回答保持简洁中文/);
    assert.match(p2, /zero-dep ESM/);
    assert.doesNotMatch(p2, /sk-proj-/);
    assert.match(p3, /回答保持简洁中文/);
    assert.doesNotMatch(p3, /zero-dep ESM/);
    checks.push('cross-session-injection');

    // 2. Side session exclusion
    h.emit(side, userMsg('记住：side-leak：nope'));
    assert.equal(h.getPrompt(side), '');
    assert.doesNotMatch(h.getPrompt(s2), /side-leak/);
    checks.push('side-subagent-exclusion');

    // 3. Completed ordinary turn auto extraction + secret filtering
    h.runTurn(s1, {
      userText: 'We run node --test here',
      assistantBlocks: [[{ type: 'text', text: 'Confirmed node --test passes.' }]],
    });
    await delay(60);
    const afterAuto = h.getPrompt(s2);
    assert.match(afterAuto, /test-runner/);
    assert.doesNotMatch(afterAuto, /ghp_/);
    checks.push('auto-extraction-and-secret-filtering');

    // 4. Forget & atomic Markdown persistence
    h.emit(s2, userMsg('忘记：构建'));
    assert.doesNotMatch(h.getPrompt(s1), /zero-dep ESM/);
    const manager = createMemoryManager({ home });
    assert.equal(statSync(manager.globalPath).mode & 0o777, 0o600);
    const files = readdirSync(join(home, 'memories', 'projects'));
    assert.ok(files.every((f) => f.endsWith('.md')));
    checks.push('forget-and-atomic-persistence');

    // 5. Official volatile settings toggles control Host context injection, writes, and auto extraction
    const initial = h.describeSettings();
    assert.equal(initial.namespaces[0].autoGenerate, false);
    assert.deepEqual(initial.namespaces[0].value, { enabled: true, autoExtract: true });

    h.mutateSettings([{ op: 'set', path: ['enabled'], value: false }], 0);
    assert.equal(h.getPrompt(s2), '');
    h.emit(s2, userMsg('记住：disabled-write：must not be persisted'));
    const callsBeforeDisabled = h.llmCalls.length;
    h.runTurn(s1, {
      userText: 'should not extract while disabled',
      assistantBlocks: [[{ type: 'text', text: 'ignored' }]],
    });
    await delay(50);
    assert.equal(h.llmCalls.length, callsBeforeDisabled);

    h.mutateSettings(
      [
        { op: 'set', path: ['enabled'], value: true },
        { op: 'set', path: ['autoExtract'], value: false },
      ],
      1,
    );
    const reenabledPrompt = h.getPrompt(s2);
    assert.match(reenabledPrompt, /回答保持简洁中文/);
    assert.doesNotMatch(reenabledPrompt, /disabled-write/);
    h.runTurn(s1, {
      userText: 'should not auto extract when autoExtract is off',
      assistantBlocks: [[{ type: 'text', text: 'ignored' }]],
    });
    await delay(50);
    assert.equal(h.llmCalls.length, callsBeforeDisabled);
    checks.push('official-volatile-settings-toggles');

    h.dispose();
    return { ok: true, checks };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runSelfCheck();
  console.log(JSON.stringify(result));
}
