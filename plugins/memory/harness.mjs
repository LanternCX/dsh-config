import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { apply, createMemoryManager, LOCAL_MEMORY_REMOTE_SERVICE } from './index.mjs';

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

export const requestHeader = (provider, model) => ({
  type: 'request/header',
  data: { provider, model },
});

/**
 * Headless Cordis-compatible harness for validating the local-memory plugin
 * without starting DSH Web or a browser.
 */
export function createMemoryHarness({
  home,
  llmImpl,
  config = { debounceMs: 15 },
  useStreamFallback = false,
  withTypert = false,
} = {}) {
  const listeners = new Map();
  const cleanups = [];
  const services = new Map();
  const typertContributions = [];
  let promptSpec = null;
  const llmCalls = [];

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
    profileContext: { home },
    sessions: {},
    systemPrompt: {
      context(spec) {
        promptSpec = spec;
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

  if (withTypert) {
    ctx.typert = {
      register(contribution) {
        typertContributions.push(contribution);
        let disposed = false;
        return () => {
          disposed = true;
        };
      },
    };
  }

  apply(ctx, config);

  const emit = (session, event) => {
    for (const fn of listeners.get('session/event') || []) fn(session, event);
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
    llmCalls,
    typertContributions,
    getRemote: () => ctx.get(LOCAL_MEMORY_REMOTE_SERVICE),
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

    // 5. Settings toggles control Host context injection and auto extraction
    const remote = h.getRemote();
    assert.deepEqual(await remote.getSettings(), { enabled: true, autoExtract: true });
    assert.deepEqual(await remote.updateSettings({ enabled: false }), { enabled: false, autoExtract: true });
    assert.equal(h.getPrompt(s2), '');
    const callsBeforeDisabled = h.llmCalls.length;
    h.runTurn(s1, {
      userText: 'should not extract while disabled',
      assistantBlocks: [[{ type: 'text', text: 'ignored' }]],
    });
    await delay(50);
    assert.equal(h.llmCalls.length, callsBeforeDisabled);

    assert.deepEqual(await remote.updateSettings({ enabled: true, autoExtract: false }), { enabled: true, autoExtract: false });
    assert.match(h.getPrompt(s2), /回答保持简洁中文/);
    h.runTurn(s1, {
      userText: 'should not auto extract when autoExtract is off',
      assistantBlocks: [[{ type: 'text', text: 'ignored' }]],
    });
    await delay(50);
    assert.equal(h.llmCalls.length, callsBeforeDisabled);
    checks.push('settings-toggles');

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
