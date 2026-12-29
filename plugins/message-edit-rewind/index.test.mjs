import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DSH_SCHEMASTERY_PATH = '/tmp/dsh-asar.pJ96DT/dsh/node_modules/@deepseek-ai/schemastery/lib/index.mjs';
if (existsSync(DSH_SCHEMASTERY_PATH)) {
  const { registerHooks } = await import('node:module');
  if (typeof registerHooks === 'function') {
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === '@deepseek-ai/schemastery') {
          return { url: pathToFileURL(DSH_SCHEMASTERY_PATH).href, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
    });
  }
}

const {
  name,
  inject,
  Config,
  apply,
  parseRewindCommand,
  resolveTargetTurn,
  extractUserTurns,
  computeRewindBoundary,
} = await import('./index.mjs');

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Minimal real-shape ChatNodeStore: NOT a Map and NOT an Array.
 * Exposes `.get(key)` and `.values()` matching DSH Web's ChatNodeStore contract.
 */
class FakeChatNodeStore {
  #entries;
  constructor(nodes) {
    this.#entries = new Map(nodes.map((n) => [n.key, n]));
  }
  get(key) {
    return this.#entries.get(key);
  }
  values() {
    return this.#entries.values();
  }
}

function makeChatSnapshot(nodes) {
  return {
    order: nodes.map((n) => n.key),
    nodes: new FakeChatNodeStore(nodes),
  };
}

function FakeSwitch(props) {
  return { type: 'Switch', props };
}

function FakeButton(props) {
  return { type: 'Button', props };
}

function FakeStateDot(props) {
  return { type: 'StateDot', props };
}

function FakeTooltip(props) {
  return { type: 'Tooltip', props };
}

function FakeEditIcon(props) {
  return { type: 'IconEditOutlineRegular', props };
}

function FakeBranchIcon(props) {
  return { type: 'IconBranchOutlineRegular', props };
}

function loadClientModule() {
  const code = readFileSync(join(PLUGIN_DIR, 'client.js'), 'utf8');
  let loaded = null;
  const fakeWindow = {
    __ModuleLoader__: {
      load(def) {
        loaded = def;
      },
    },
  };
  const fn = new Function('window', code);
  fn(fakeWindow);
  assert.ok(loaded, 'client.js must call window.__ModuleLoader__.load');
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useSyncExternalStore: (_sub, getSnap) => getSnap(),
    useRef: (initial) => ({ current: initial }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useId: () => 'test-id',
  };
  const mod = loaded.factory((dep) => {
    if (dep === 'react') return fakeReact;
    if (dep === '@deepseek-ai/dsh-client-ui-primitives/client') {
      return {
        Button: FakeButton,
        Switch: FakeSwitch,
        StateDot: FakeStateDot,
        Tooltip: FakeTooltip,
        IconEditOutlineRegular: FakeEditIcon,
        IconBranchOutlineRegular: FakeBranchIcon,
        observeComposition: () => ({ guards: () => false, dispose: () => {} }),
      };
    }
    throw new Error(`Unexpected require(${dep})`);
  });
  return { id: loaded.id, meta: loaded.meta, mod, code };
}

function createFakeConfigForm(initial = { status: 'ready', value: { enabled: true }, writable: true }) {
  let state = { ...initial, value: initial.value ? { ...initial.value } : undefined };
  const listeners = new Set();
  const setCalls = [];
  return {
    setCalls,
    getSnapshot: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async set(field, value) {
      setCalls.push({ field, value });
      state = { ...state, value: { ...(state.value ?? {}), [field]: value } };
      for (const fn of listeners) fn();
      return true;
    },
    setSnapshot(next) {
      state = next;
      for (const fn of listeners) fn();
    },
  };
}

function registerSlotsHelper(registeredSlots) {
  return {
    inject: (_name, factory) => {
      const result = factory();
      if (result && typeof result[Symbol.iterator] === 'function') {
        const disposers = [...result];
        return () => {
          for (const d of disposers) {
            if (typeof d === 'function') d();
          }
        };
      }
      return result;
    },
    register(opts, Component) {
      registeredSlots.push({ opts, Component });
      return () => {};
    },
  };
}

test('package.json, cordis.patch.yml, and client.js satisfy real DSH bundle discovery, contextMenus, and stylesheets contract', () => {
  const pkg = JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8'));
  const patchYml = readFileSync(join(PLUGIN_DIR, 'cordis.patch.yml'), 'utf8');
  const { id, meta, mod, code } = loadClientModule();

  assert.equal(pkg.name, 'dsh-plugin-message-edit-rewind');
  assert.equal(pkg.exports['.'], './index.mjs');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pkg.exports['./client-esm'], undefined);
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.ok(Array.isArray(pkg.dsh?.client?.inject));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-api-session-controller'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-context-menu'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-primitives'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'));
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-commands'), false);
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-chat'), false);
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'), false);
  assert.equal(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'), false);
  assert.match(patchYml, /id:\s*message-edit-rewind/);
  assert.match(patchYml, /name:\s*dsh-plugin-message-edit-rewind/);

  assert.equal(id, pkg.name);
  assert.equal(typeof meta, 'function');
  const css = meta().stylesheets?.['client.css']?.text?.();
  assert.equal(typeof css, 'string');
  assert.match(css, /conversation\.chat\.user\.before.*:has\(\[data-dsh-mer-editor\]\)\s*~\s*\*/);
  assert.match(css, /--dsw-/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}/, 'CSS must rely on theme tokens rather than hardcoded hex colors');

  assert.equal(typeof mod.apply, 'function');
  assert.ok(Array.isArray(mod.inject));
  assert.ok(mod.inject.includes('configForms'));
  assert.ok(mod.inject.includes('contextMenus'));
  assert.equal(mod.inject.includes('commandUi'), false);
  assert.equal(code.includes('conversation.chat.user-actions'), true);
  assert.equal(code.includes('conversation.input.dock'), false);
  assert.equal(code.includes('localStorage'), false);
  assert.equal(code.includes('settingsScope'), false);
});

test('host plugin exports volatile Config contract', () => {
  assert.equal(name, 'message-edit-rewind');
  assert.deepEqual(inject, ['sessions']);
  assert.equal(typeof apply, 'function');
  assert.ok(Config);
  assert.equal(Config.dict?.enabled?.meta?.default, true);
  assert.equal(Config.dict?.enabled?.meta?.volatile, true);

  const parsedDefault = Config({});
  assert.equal(parsedDefault.enabled.get(), true);
  const parsedDisabled = Config({ enabled: false });
  assert.equal(parsedDisabled.enabled.get(), false);
});

test('parseRewindCommand parses rewind, list, edit, and invalid forms', () => {
  assert.deepEqual(parseRewindCommand('/rewind'), { kind: 'rewind', target: -1 });
  assert.deepEqual(parseRewindCommand('/rewind 2'), { kind: 'rewind', target: 2 });
  assert.deepEqual(parseRewindCommand('/rewind #3'), { kind: 'rewind', target: 3 });
  assert.deepEqual(parseRewindCommand('/rewind -2'), { kind: 'rewind', target: -2 });
  assert.deepEqual(parseRewindCommand('/rewind list'), { kind: 'list' });
  assert.equal(parseRewindCommand('/rewind 0').kind, 'invalid');
  assert.equal(parseRewindCommand('/rewind foo').kind, 'invalid');

  assert.deepEqual(parseRewindCommand('/edit new prompt'), {
    kind: 'edit',
    target: -1,
    text: 'new prompt',
  });
  assert.deepEqual(parseRewindCommand('/edit #2 updated text'), {
    kind: 'edit',
    target: 2,
    text: 'updated text',
  });
  assert.deepEqual(parseRewindCommand('/edit -2 updated text'), {
    kind: 'edit',
    target: -2,
    text: 'updated text',
  });
  assert.equal(parseRewindCommand('/edit').kind, 'invalid');
  assert.equal(parseRewindCommand('/edit #0 nope').kind, 'invalid');
  assert.equal(parseRewindCommand('hello world'), null);
});

test('resolveTargetTurn resolves positive 1-based indices and negative offsets', () => {
  const turns = [
    { index: 1, seq: 1, text: 'first' },
    { index: 2, seq: 4, text: 'second' },
    { index: 3, seq: 7, text: 'third' },
  ];

  assert.deepEqual(resolveTargetTurn(turns, 1), { index: 1, turn: turns[0] });
  assert.deepEqual(resolveTargetTurn(turns, 3), { index: 3, turn: turns[2] });
  assert.deepEqual(resolveTargetTurn(turns, -1), { index: 3, turn: turns[2] });
  assert.deepEqual(resolveTargetTurn(turns, -2), { index: 2, turn: turns[1] });
  assert.equal(resolveTargetTurn(turns, 0), null);
  assert.equal(resolveTargetTurn(turns, 4), null);
  assert.equal(resolveTargetTurn([], -1), null);
});

test('computeRewindBoundary computes inclusive atSeq and first-message boundary', () => {
  const events = [
    { seq: 0, type: 'turn/start', data: {} },
    { seq: 1, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'first' }] } },
    { seq: 2, type: 'assistant/message', data: { content: [{ type: 'text', text: 'reply 1' }] } },
    { seq: 3, type: 'turn/start', data: {} },
    { seq: 4, type: 'user/message', data: { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: 'second' }] } },
    { seq: 5, type: 'assistant/message', data: { content: [{ type: 'text', text: 'reply 2' }] } },
  ];

  const turns = extractUserTurns(events);
  assert.equal(turns.length, 2);

  const second = computeRewindBoundary(events, turns[1].eventIndex);
  assert.equal(second.cutExclusive, 3);
  assert.equal(second.boundarySeq, 2);
  assert.equal(second.isFirstMessageBoundary, false);

  const first = computeRewindBoundary(events, turns[0].eventIndex);
  assert.equal(first.cutExclusive, 0);
  assert.equal(first.boundarySeq, -1);
  assert.equal(first.isFirstMessageBoundary, true);
});

function createHostHarness(initialSessions = {}, opts = {}) {
  const registeredCommands = [];
  const settingsConfigureCalls = [];
  const rpcHandlers = new Map();
  const forkSessionCalls = [];
  const agentsCreateCalls = [];
  const promptCalls = [];
  const archiveCalls = [];
  const renameCalls = [];
  const modelSelectCalls = [];
  const callOrder = [];
  const archivedSessionIds = [...(opts.archivedSessionIds ?? [])];
  const pinnedSessionIds = [...(opts.pinnedSessionIds ?? [])];
  const workspaceSessions = new Map();

  for (const [wsId, ids] of Object.entries(opts.workspaces ?? { 'ws-main': Object.keys(initialSessions) })) {
    workspaceSessions.set(wsId, [...ids]);
  }

  const sessionsMap = new Map();
  const agentsMap = new Map();
  const titlesMap = new Map();

  for (const [id, data] of Object.entries(initialSessions)) {
    const header = { id, cwd: '/repo', agentPreset: 'default', ...(data.header ?? {}) };
    const events = [...(data.events ?? [])];
    const session = {
      id,
      header,
      snapshotEvents: () => events,
      persistedEventCount: events.length,
    };
    sessionsMap.set(id, session);
    if (data.title) titlesMap.set(id, data.title);
    let currentModel = data.model ?? null;
    agentsMap.set(id, {
      id,
      session,
      status: data.running ? 'running' : 'idle',
      model: {
        current: () => currentModel,
        select: (sel) => {
          currentModel = sel;
          modelSelectCalls.push({ sessionId: id, selection: sel });
        },
      },
    });
  }

  let nextChildNum = 1;
  const makeWorkspace = (wsId) => ({
    id: wsId,
    defaultEnvironmentId: `env-${wsId}`,
    get sessionIds() {
      return workspaceSessions.get(wsId) ?? [];
    },
    async attachSession(sessionId) {
      const list = workspaceSessions.get(wsId) ?? [];
      if (!list.includes(sessionId)) {
        workspaceSessions.set(wsId, [sessionId, ...list]);
      }
    },
    async insertSessionBefore(sessionId, beforeSessionId) {
      const list = [...(workspaceSessions.get(wsId) ?? [])];
      const filtered = list.filter((x) => x !== sessionId);
      const idx = beforeSessionId === undefined ? filtered.length : filtered.indexOf(beforeSessionId);
      if (idx === -1) throw new Error(`anchor ${beforeSessionId} not found`);
      filtered.splice(idx, 0, sessionId);
      workspaceSessions.set(wsId, filtered);
    },
  });

  const state = {
    failFork: false,
    failCreate: false,
    failArchiveSource: false,
    failArchiveChild: false,
    failPrompt: false,
    promptDelay: null,
    unavailableModels: new Set(),
  };

  const services = {
    settings: {
      configure(cfg, fiber) {
        settingsConfigureCalls.push({ opts: cfg, fiber });
        return () => {};
      },
    },
    commands: {
      register(def) {
        registeredCommands.push(def);
        return () => {};
      },
    },
    connection: {
      rpc: {
        handle(channel, handler) {
          rpcHandlers.set(channel, handler);
          return () => rpcHandlers.delete(channel);
        },
      },
    },
    sessions: {
      get: (id) => sessionsMap.get(id),
    },
    agents: {
      get: (id) => agentsMap.get(id),
      async create(req) {
        if (state.failCreate) throw new Error('create failed');
        const id = `child-create-${nextChildNum++}`;
        agentsCreateCalls.push({ ...req, createdId: id });
        const header = { id, ...(req.meta ?? {}) };
        const session = { id, header, snapshotEvents: () => [], persistedEventCount: 0 };
        sessionsMap.set(id, session);
        let currentModel = null;
        const agent = {
          id,
          session,
          status: 'idle',
          model: {
            current: () => currentModel,
            select: (sel) => {
              currentModel = sel;
              modelSelectCalls.push({ sessionId: id, selection: sel });
            },
          },
        };
        agentsMap.set(id, agent);
        if (typeof req.setup === 'function') await req.setup({}, agent);
        return { agent, dispose: async () => {} };
      },
    },
    agentPresets: {
      async resolve(presetId) {
        return { id: presetId ?? 'default' };
      },
      async mount() {},
      presetForSession(session) {
        return session?.header?.agentPreset;
      },
    },
    agentDefaultModel: {
      currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    },
    llm: {
      async resolveCallConfig(sel) {
        if (state.unavailableModels.has(`${sel.provider}/${sel.model}`)) {
          throw new Error('model unavailable');
        }
        return sel;
      },
    },
    sessionTitle: {
      get(session) {
        const title = titlesMap.get(session.id);
        return title ? { title } : undefined;
      },
      rename(session, title) {
        titlesMap.set(session.id, title);
        renameCalls.push({ sessionId: session.id, title });
        return { title };
      },
    },
    sessionQuery: {
      async observeSession(sessionId) {
        const session = sessionsMap.get(sessionId);
        if (!session) throw new Error(`session ${sessionId} not found`);
        const events = session.snapshotEvents();
        return {
          header: session.header,
          events,
          data: { readEvents: async () => events },
          persistedEventCount: events.length,
          projections: { values: { agentPreset: session.header.agentPreset } },
          [Symbol.dispose]() {},
        };
      },
    },
    workspaceRegistry: {
      list: () => Array.from(workspaceSessions.keys()).map(makeWorkspace),
      get archivedSessionIds() {
        return archivedSessionIds;
      },
      get pinnedSessionIds() {
        return pinnedSessionIds;
      },
      async archiveSession(sessionId, archiveOpts) {
        archiveCalls.push({ sessionId, opts: archiveOpts });
        callOrder.push(`archive:${sessionId}`);
        if (state.failArchiveSource && !sessionId.startsWith('child-')) throw new Error('archive source refused');
        if (state.failArchiveChild && sessionId.startsWith('child-')) throw new Error('archive child refused');
        if (!archivedSessionIds.includes(sessionId)) archivedSessionIds.push(sessionId);
        const pinIdx = pinnedSessionIds.indexOf(sessionId);
        if (pinIdx !== -1) pinnedSessionIds.splice(pinIdx, 1);
      },
      async pinSession(sessionId) {
        if (!pinnedSessionIds.includes(sessionId)) pinnedSessionIds.unshift(sessionId);
      },
    },
    sessionController: {
      async forkSession(sessionId, planFn) {
        if (state.failFork) throw new Error('forkSession failed');
        const source = await services.sessionQuery.observeSession(sessionId);
        const plan = await planFn(source);
        const id = `child-fork-${nextChildNum++}`;
        const inheritedEvents = source.events.filter((e) => e.seq <= plan.cut.seq);
        const header = {
          id,
          cwd: source.header.cwd,
          agentPreset: source.header.agentPreset,
          ...(plan.meta ?? {}),
        };
        const session = { id, header, snapshotEvents: () => inheritedEvents, persistedEventCount: inheritedEvents.length };
        sessionsMap.set(id, session);
        const inheritedTitle = [...inheritedEvents].reverse().find((e) => e.type === 'session/title')?.data?.title;
        if (inheritedTitle) titlesMap.set(id, inheritedTitle);
        let currentModel = null;
        agentsMap.set(id, {
          id,
          session,
          status: 'idle',
          model: {
            current: () => currentModel,
            select: (sel) => {
              currentModel = sel;
              modelSelectCalls.push({ sessionId: id, selection: sel });
            },
          },
        });
        for (const [wsId, ids] of workspaceSessions.entries()) {
          if (ids.includes(sessionId)) {
            workspaceSessions.set(wsId, [id, ...ids]);
            break;
          }
        }
        forkSessionCalls.push({ sessionId, plan, childId: id, inheritedEvents });
        return { sessionId: id };
      },
      async prompt(req, signal) {
        callOrder.push(`prompt:${req.sessionId}`);
        if (state.promptDelay) await state.promptDelay;
        if (state.failPrompt) throw new Error('prompt failed');
        assert.ok(signal && typeof signal.throwIfAborted === 'function', 'sessionController.prompt must receive an AbortSignal');
        promptCalls.push({ req, signal });
        return { accepted: true };
      },
    },
  };

  const fakeFiber = { id: 'fiber-mer' };
  const ctx = {
    fiber: fakeFiber,
    sessions: services.sessions,
    settings: services.settings,
    get: (k) => services[k],
    inject: (_deps, cb) => cb(ctx),
    effect: (fn) => fn(),
    emit: () => {},
  };

  return {
    ctx,
    services,
    state,
    fakeFiber,
    registeredCommands,
    settingsConfigureCalls,
    rpcHandlers,
    forkSessionCalls,
    agentsCreateCalls,
    promptCalls,
    archiveCalls,
    callOrder,
    renameCalls,
    modelSelectCalls,
    archivedSessionIds,
    pinnedSessionIds,
    workspaceSessions,
    sessionsMap,
    agentsMap,
    titlesMap,
  };
}

test('host plugin replaces current session with origin: rewind, preserves title/position/pin/model, archives source, and handles errors cleanly', async () => {
  const events = [
    { seq: 0, type: 'turn/start', data: {} },
    { seq: 1, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'first msg' }] } },
    { seq: 2, type: 'assistant/message', data: { content: [{ type: 'text', text: 'reply 1' }] } },
    { seq: 3, type: 'turn/end', data: {} },
    { seq: 4, type: 'turn/start', data: {} },
    { seq: 5, type: 'user/message', data: { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: 'second msg' }] } },
    { seq: 6, type: 'session/title', data: { title: 'My Important Chat' } },
  ];

  const harness = createHostHarness(
    {
      s0: { events: [], title: 'Earlier Chat' },
      s1: {
        events,
        title: 'My Important Chat',
        header: { cwd: '/repo', agentPreset: 'coder' },
        model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      },
      s2: { events: [], title: 'Later Chat' },
    },
    {
      workspaces: { 'ws-main': ['s0', 's1', 's2'] },
      pinnedSessionIds: ['s1'],
    },
  );

  let liveEnabled = true;
  apply(harness.ctx, { enabled: { get: () => liveEnabled } });

  assert.deepEqual(harness.settingsConfigureCalls, [{ opts: { auto: false }, fiber: harness.fakeFiber }]);
  assert.deepEqual(harness.registeredCommands.map((c) => c.name), ['rewind', 'edit']);
  const rewindCmd = harness.registeredCommands.find((c) => c.name === 'rewind');
  const editCmd = harness.registeredCommands.find((c) => c.name === 'edit');
  assert.equal(editCmd.recordInput, false, '/edit must set recordInput: false to avoid duplicating edited text in old session log');

  const invocationBase = { agent: { id: 's1', session: harness.sessionsMap.get('s1') } };

  // /rewind list still works
  const listRes = await rewindCmd.handler({ ...invocationBase, rawInput: 'list' });
  assert.equal(listRes.kind, 'success');
  assert.match(listRes.text, /#1 \(seq 1\): first msg/);
  assert.match(listRes.text, /#2 \(seq 5\): second msg/);

  // /edit #2 creates origin: 'rewind' child, copies exact title (no "(1)"), preserves model/position/pin, archives source, submits prompt
  const editRes = await editCmd.handler({ ...invocationBase, rawInput: '#2 updated prompt' });
  assert.equal(editRes.kind, 'success');
  assert.match(editRes.text, /^Rewound to session child-fork-1 before turn #2/);
  assert.equal(harness.forkSessionCalls.length, 1);
  assert.deepEqual(harness.forkSessionCalls[0].plan, {
    cut: { kind: 'exact', seq: 3 },
    meta: { origin: 'rewind', parentSession: 's1' },
  });
  assert.equal(harness.sessionsMap.get('child-fork-1').header.origin, 'rewind');
  assert.equal(harness.sessionsMap.get('child-fork-1').header.parentSession, 's1');
  assert.equal(harness.titlesMap.get('child-fork-1'), 'My Important Chat');
  assert.deepEqual(harness.workspaceSessions.get('ws-main'), ['s0', 'child-fork-1', 's1', 's2']);
  assert.deepEqual(harness.archivedSessionIds, ['s1']);
  assert.deepEqual(harness.pinnedSessionIds, ['child-fork-1']);
  assert.deepEqual(harness.modelSelectCalls.at(-1), {
    sessionId: 'child-fork-1',
    selection: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
  });
  assert.equal(harness.promptCalls.length, 1);
  assert.equal(harness.promptCalls[0].req.sessionId, 'child-fork-1');
  assert.deepEqual(harness.promptCalls[0].req.content, [{ type: 'text', text: 'updated prompt' }]);
  assert.deepEqual(
    harness.callOrder,
    ['prompt:child-fork-1', 'archive:s1'],
    'edit must submit prompt to child BEFORE archiving source session',
  );

  // First-message /rewind creates fresh origin: 'rewind' session via agents.create, preserves title/cwd/preset/position, archives source
  const sFirst = {
    id: 's-first',
    header: { id: 's-first', cwd: '/repo', agentPreset: 'coder' },
    snapshotEvents: () => [
      { seq: 0, type: 'turn/start', data: {} },
      { seq: 1, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] } },
      { seq: 2, type: 'session/title', data: { title: 'First Turn Title' } },
    ],
    persistedEventCount: 3,
  };
  harness.sessionsMap.set('s-first', sFirst);
  harness.agentsMap.set('s-first', { id: 's-first', session: sFirst, status: 'idle', model: { current: () => null, select() {} } });
  harness.titlesMap.set('s-first', 'First Turn Title');
  harness.workspaceSessions.get('ws-main').push('s-first');

  const firstRewindRes = await rewindCmd.handler({ agent: { id: 's-first', session: sFirst }, rawInput: '1' });
  assert.equal(firstRewindRes.kind, 'success');
  assert.equal(harness.agentsCreateCalls.length, 1);
  assert.deepEqual(harness.agentsCreateCalls[0].meta, {
    cwd: '/repo',
    origin: 'rewind',
    parentSession: 's-first',
    agentPreset: 'coder',
  });
  const firstChildId = harness.agentsCreateCalls[0].createdId;
  assert.equal(harness.titlesMap.get(firstChildId), 'First Turn Title');
  assert.equal(harness.archivedSessionIds.includes('s-first'), true);
  assert.equal(harness.promptCalls.length, 1, 'rewind must not submit a prompt');

  // Running session is rejected without mutating anything
  harness.agentsMap.get('s-first').status = 'running';
  const runningRes = await rewindCmd.handler({ agent: { id: 's-first', session: sFirst }, rawInput: '1' });
  assert.equal(runningRes.kind, 'error');
  assert.match(runningRes.text, /running/i);
  harness.agentsMap.get('s-first').status = 'idle';

  // Disabled config blocks both commands immediately
  liveEnabled = false;
  const disabledRewind = await rewindCmd.handler({ ...invocationBase, rawInput: '' });
  assert.equal(disabledRewind.kind, 'error');
  assert.match(disabledRewind.text, /disabled/i);
  const disabledEdit = await editCmd.handler({ ...invocationBase, rawInput: 'should not run' });
  assert.equal(disabledEdit.kind, 'error');
  assert.match(disabledEdit.text, /disabled/i);
  assert.equal(harness.forkSessionCalls.length, 1);

  liveEnabled = true;
  const reenabledList = await rewindCmd.handler({ ...invocationBase, rawInput: 'list' });
  assert.equal(reenabledList.kind, 'success');

  // Subagent session is rejected
  const subRes = await rewindCmd.handler({
    agent: { id: 'sub1', session: { id: 'sub1', header: { id: 'sub1', origin: 'subagent' } } },
    rawInput: '',
  });
  assert.equal(subRes.kind, 'error');
  assert.match(subRes.text, /subagent/i);
});

test('host RPC enforces default-deny auth, safe archive order, archive availability, and per-session concurrency mutex', async () => {
  const events = [
    { seq: 0, type: 'turn/start', data: {} },
    { seq: 1, type: 'user/message', data: { id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: 'turn 1' }] } },
    { seq: 2, type: 'turn/end', data: {} },
    { seq: 3, type: 'turn/start', data: {} },
    { seq: 4, type: 'user/message', data: { id: 'm2', source: { kind: 'user' }, content: [{ type: 'text', text: 'turn 2' }] } },
    { seq: 5, type: 'turn/end', data: {} },
  ];
  const harness = createHostHarness(
    { s1: { events, title: 'Stable Chat' } },
    { workspaces: { 'ws-main': ['s1'] }, pinnedSessionIds: ['s1'] },
  );
  apply(harness.ctx, { enabled: { get: () => true } });
  const rpcHandler = harness.rpcHandlers.get('/message-edit-rewind');
  assert.ok(rpcHandler, 'Host must register /message-edit-rewind RPC handler');

  const signal = new AbortController().signal;
  const owner = { principal: { kind: 'owner' } };

  // Default-deny auth: missing peer, missing principal, or non-owner must all be rejected
  for (const badPeer of [undefined, {}, { principal: undefined }, { principal: { kind: 'guest' } }]) {
    const denied = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'hi' }, signal, badPeer);
    assert.equal(denied.ok, false);
    assert.equal(denied.error.code, 'forbidden');
  }
  assert.equal(harness.forkSessionCalls.length, 0);

  // Empty text rejected before fork
  const emptyRes = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: '   ' }, signal, owner);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.error.code, 'empty-edit');
  assert.equal(harness.forkSessionCalls.length, 0);
  assert.deepEqual(harness.archivedSessionIds, []);

  // Fork failure leaves source untouched
  harness.state.failFork = true;
  const forkFail = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'new' }, signal, owner);
  assert.equal(forkFail.ok, false);
  assert.equal(forkFail.error.code, 'fork-failed');
  assert.deepEqual(harness.archivedSessionIds, []);
  harness.state.failFork = false;

  // Prompt failure never archives source at all, and rolls back orphan child with stopActivity:true
  harness.state.failPrompt = true;
  const promptFail = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'new' }, signal, owner);
  assert.equal(promptFail.ok, false);
  assert.equal(promptFail.error.code, 'prompt-failed');
  assert.equal(harness.archiveCalls.some((c) => c.sessionId === 's1'), false, 'source must never be archived when prompt fails');
  assert.deepEqual(harness.archiveCalls.at(-1), { sessionId: 'child-fork-1', opts: { stopActivity: true } });
  assert.equal(harness.pinnedSessionIds.includes('s1'), true);
  harness.state.failPrompt = false;

  // Source archive failure rolls back child with stopActivity:true and leaves source active & pinned
  harness.state.failArchiveSource = true;
  const archiveFail = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'new' }, signal, owner);
  assert.equal(archiveFail.ok, false);
  assert.equal(archiveFail.error.code, 'archive-failed');
  assert.equal(harness.archivedSessionIds.includes('s1'), false);
  assert.equal(harness.pinnedSessionIds.includes('s1'), true);
  assert.deepEqual(harness.archiveCalls.at(-1), { sessionId: 'child-fork-2', opts: { stopActivity: true } });
  harness.state.failArchiveSource = false;

  // Unavailable workspaceRegistry.archiveSession fails fast without creating a child
  const origRegistry = harness.services.workspaceRegistry;
  harness.services.workspaceRegistry = { list: () => [] };
  const forkCountBeforeNoArchive = harness.forkSessionCalls.length;
  const noArchiveRes = await rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'new' }, signal, owner);
  assert.equal(noArchiveRes.ok, false);
  assert.equal(noArchiveRes.error.code, 'archive-unavailable');
  assert.equal(harness.forkSessionCalls.length, forkCountBeforeNoArchive);
  harness.services.workspaceRegistry = origRegistry;

  // Concurrent requests on the same source sessionId: second returns 'submitting', first succeeds
  let releasePrompt;
  harness.state.promptDelay = new Promise((r) => { releasePrompt = r; });
  const p1 = rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'first wins' }, signal, owner);
  const p2 = rpcHandler('edit', { sessionId: 's1', messageId: 'm2', text: 'second blocked' }, signal, owner);
  const r2 = await p2;
  assert.equal(r2.ok, false);
  assert.equal(r2.error.code, 'submitting');
  releasePrompt();
  harness.state.promptDelay = null;
  const r1 = await p1;
  assert.equal(r1.ok, true);
  assert.equal(r1.value.childSessionId, 'child-fork-3');
  assert.equal(harness.archivedSessionIds.includes('s1'), true);
});

test('web client.js registers native contextMenus + icons, uses Host RPC for edit, keeps ordinary fork for Fork from here, and navigates on /rewind /edit commands', async () => {
  const { mod } = loadClientModule();
  const registeredSlots = [];
  const registeredMenus = [];
  const notifications = [];
  const whileServedCalls = [];
  const forkSessionCalls = [];
  const sessionCreateCalls = [];
  const rpcCalls = [];
  const openSessionCalls = [];
  const commandExecutedListeners = [];
  const effects = [];

  let activeLocale = 'zh';
  let dictionaries = null;
  let sessionRunning = false;
  let rpcShouldFailCode = null;

  const form = createFakeConfigForm({ status: 'ready', value: { enabled: true }, writable: true });

  const ctx = {
    locale: {
      register: (_ns, dicts) => {
        dictionaries = dicts;
        return () => {};
      },
      bind: () => (key) => dictionaries?.[activeLocale]?.[key] ?? key,
      getSnapshot: () => activeLocale,
      subscribe: () => () => {},
    },
    configForms: {
      get(ns) {
        assert.equal(ns, 'message-edit-rewind');
        return form;
      },
      whileServed(namespaces, register) {
        whileServedCalls.push(namespaces);
        return register(new Set(namespaces));
      },
    },
    slots: registerSlotsHelper(registeredSlots),
    contextMenus: {
      register(contribution) {
        registeredMenus.push(contribution);
        return () => {};
      },
      open() {},
      notify(text, success) {
        notifications.push({ text, success });
      },
    },
    connection: {
      rpc: {
        async call(channel, method, payload, signal) {
          rpcCalls.push({ channel, method, payload, signal });
          if (rpcShouldFailCode) {
            return { ok: false, error: { code: rpcShouldFailCode, message: 'boom', details: {} } };
          }
          const childSessionId = payload.messageId === 'm1' ? 'child-rewind-first' : 'child-rewind-2';
          return {
            ok: true,
            value: {
              ok: true,
              origin: 'rewind',
              childSessionId,
              targetIndex: payload.messageId === 'm1' ? 1 : 2,
              boundarySeq: payload.messageId === 'm1' ? -1 : 2,
            },
          };
        },
      },
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            s1: { id: 's1', cwd: '/repo', running: sessionRunning, projectionValues: { agentPreset: 'default' } },
          },
        }),
      },
      async create(opts) {
        sessionCreateCalls.push(opts);
        return 'child-fork-first-msg';
      },
      async fork() {
        throw new Error('uiWorkspace.forkSession should be preferred when available');
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({
          items: [{ workspaceId: 'ws-1', sessionIds: ['s1'] }],
        }),
      },
    },
    uiWorkspace: {
      async forkSession(sessionId, onCreated, options) {
        forkSessionCalls.push({ sessionId, onCreated, options });
        return 'child-ordinary-fork';
      },
      openSession(childId) {
        openSessionCalls.push(childId);
      },
    },
    inject(_deps, cb) {
      cb({
        on(eventName, fn) {
          if (eventName === 'command/executed') commandExecutedListeners.push(fn);
          return () => {};
        },
      });
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
    },
  };

  mod.apply(ctx);

  assert.deepEqual(whileServedCalls, [['message-edit-rewind']]);
  assert.deepEqual(
    registeredSlots.map((s) => s.opts.name),
    [
      'contextMenu.icon',
      'contextMenu.icon',
      'conversation.chat.user-actions',
      'conversation.chat.user.before',
      'settings.general.group.interaction.item',
    ],
  );
  assert.equal(registeredMenus.length, 1);
  assert.equal(registeredMenus[0].target, 'dsh-user-message');

  const iconSlots = registeredSlots.filter((s) => s.opts.name === 'contextMenu.icon');
  assert.deepEqual(
    iconSlots.map((s) => [s.opts.key, s.Component]),
    [
      ['message-edit-rewind.edit', FakeEditIcon],
      ['message-edit-rewind.fork', FakeBranchIcon],
    ],
  );

  const editorSlot = registeredSlots.find((s) => s.opts.name === 'conversation.chat.user.before');
  const actionSlot = registeredSlots.find((s) => s.opts.name === 'conversation.chat.user-actions');
  const settingsSlot = registeredSlots.find((s) => s.opts.name === 'settings.general.group.interaction.item');
  assert.equal(editorSlot.opts.priority, 1000);
  assert.equal(editorSlot.opts.select({ kind: 'user', source: { kind: 'user' } }), true);
  assert.equal(editorSlot.opts.select({ kind: 'steering', source: { kind: 'user' } }), null);
  assert.equal(editorSlot.opts.select({ kind: 'user', source: { kind: 'user', principal: 'viewer' } }), null);

  const injected = editorSlot.opts.inject();
  const { controller, preference, fallbackT } = injected;

  const src1 = { kind: 'user' };
  const src2 = { kind: 'user' };
  const snapshot = makeChatSnapshot([
    {
      key: 'user:m1',
      kind: 'user',
      anchorSeq: 1,
      location: { kind: 'step', turn: { turn: 1, start: { seq: 0 } }, step: { step: 1 } },
      data: { messageId: 'm1', seq: 1, time: 1000, source: src1, content: [{ type: 'text', text: 'first prompt' }] },
    },
    {
      key: 'assistant:a1',
      kind: 'assistant-step',
      anchorSeq: 2,
      location: { kind: 'step', turn: { turn: 1, start: { seq: 0 } }, step: { step: 1 } },
      data: { seq: 2, blocks: [{ kind: 'text', text: 'first reply' }] },
    },
    {
      key: 'user:m2',
      kind: 'user',
      anchorSeq: 4,
      location: { kind: 'step', turn: { turn: 2, start: { seq: 3 } }, step: { step: 1 } },
      data: { messageId: 'm2', seq: 4, time: 2000, source: src2, content: [{ type: 'text', text: 'second prompt' }] },
    },
  ]);
  const useChat = (selector) => selector(snapshot);
  controller.rememberSnapshot('s1', snapshot);

  // Hover edit action
  const actionInjected = actionSlot.opts.inject();
  const actionTree = actionSlot.Component({
    ...actionInjected,
    sessionId: 's1',
    messageId: 'm2',
    useChat,
    t: fallbackT,
  });
  assert.equal(actionTree.type, FakeTooltip);
  assert.equal(actionTree.props.label, '编辑消息');
  const actionButton = actionTree.children[0];
  actionButton.props.onClick({ stopPropagation() {} });
  assert.equal(controller.getDraft('s1').messageId, 'm2');
  controller.cancelDraft('s1');

  // Context menu resolve returns localized zh & en items
  const zhActions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' });
  assert.equal(zhActions.length, 2);
  assert.equal(zhActions[0].label, '编辑消息');
  assert.equal(zhActions[1].label, '从此消息分叉');
  activeLocale = 'en';
  const enActions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' });
  assert.equal(enActions[0].label, 'Edit message');
  assert.equal(enActions[1].label, 'Fork from here');
  activeLocale = 'zh';

  // 1) Selecting Edit opens inline editor for m2
  zhActions[0].run();
  const editingSeat2 = editorSlot.Component({ ...injected, sessionId: 's1', source: src2, useChat, t: fallbackT });
  assert.equal(editingSeat2.props['data-dsh-mer-editor'], '');
  assert.equal(editingSeat2.children[1].children[0], null, 'editor footer must stay free of visible how-to copy');

  // Whitespace-only draft is rejected without calling Host RPC
  controller.updateDraft('s1', '   ');
  const emptyRes = await controller.submitDraft('s1', snapshot);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'empty-draft');
  assert.equal(rpcCalls.length, 0);

  // Host RPC failure stays in edit mode and preserves draft without navigating away
  rpcShouldFailCode = 'prompt-failed';
  controller.updateDraft('s1', 'edited second prompt');
  const failRes = await controller.submitDraft('s1', snapshot);
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'prompt-failed');
  assert.equal(controller.getDraft('s1').draftText, 'edited second prompt');
  assert.equal(controller.getDraft('s1').errorCode, 'prompt-failed');
  assert.equal(openSessionCalls.length, 0);

  // Retry succeeds via Host RPC, opens rewind child session, closes editor, never calls ordinary fork
  rpcShouldFailCode = null;
  const editResult = await controller.submitDraft('s1', snapshot);
  assert.equal(editResult.ok, true);
  assert.equal(editResult.origin, 'rewind');
  assert.equal(editResult.childSessionId, 'child-rewind-2');
  assert.equal(controller.getDraft('s1'), null);
  assert.equal(forkSessionCalls.length, 0, 'edit must not use ordinary fork');
  assert.equal(rpcCalls.at(-1).channel, '/message-edit-rewind');
  assert.equal(rpcCalls.at(-1).method, 'edit');
  assert.equal(rpcCalls.at(-1).payload.sessionId, 's1');
  assert.equal(rpcCalls.at(-1).payload.messageId, 'm2');
  assert.equal(rpcCalls.at(-1).payload.text, 'edited second prompt');
  assert.deepEqual(openSessionCalls, ['child-rewind-2']);

  // 2) Selecting "Fork from here" still uses ordinary fork (uiWorkspace.forkSession), never Host rewind RPC
  const rpcCountBeforeFork = rpcCalls.length;
  await zhActions[1].run();
  assert.equal(rpcCalls.length, rpcCountBeforeFork, 'Fork from here must not call rewind RPC');
  assert.equal(forkSessionCalls.length, 1);
  assert.deepEqual(forkSessionCalls[0], {
    sessionId: 's1',
    onCreated: undefined,
    options: { allowMigration: true, atSeq: 2 },
  });
  assert.deepEqual(openSessionCalls, ['child-rewind-2', 'child-ordinary-fork']);

  // 3) First-message edit also goes through Host rewind RPC (not client-side sessions.create)
  const m1Actions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm1' });
  m1Actions[0].run();
  controller.updateDraft('s1', 'brand new first prompt');
  const firstEditResult = await controller.submitDraft('s1', snapshot);
  assert.equal(firstEditResult.ok, true);
  assert.equal(firstEditResult.childSessionId, 'child-rewind-first');
  assert.equal(sessionCreateCalls.length, 0, 'first-message edit must use Host rewind RPC, not client sessions.create');
  assert.equal(openSessionCalls.at(-1), 'child-rewind-first');

  // 4) Slash command /rewind and /edit completion navigates to new childSessionId, while /rewind list does not
  assert.equal(commandExecutedListeners.length, 1);
  commandExecutedListeners[0]('s1', 'rewind', { kind: 'success', text: '#1 (seq 1): first prompt' });
  assert.equal(openSessionCalls.at(-1), 'child-rewind-first', '/rewind list must not navigate');
  commandExecutedListeners[0]('s1', 'rewind', { kind: 'success', text: 'Rewound to session child-cmd-1 before turn #2.' });
  assert.equal(openSessionCalls.at(-1), 'child-cmd-1');
  commandExecutedListeners[0]('s1', 'edit', { kind: 'success', text: 'Rewound to session child-cmd-2 before turn #1 and submitted the edited prompt.' });
  assert.equal(openSessionCalls.at(-1), 'child-cmd-2');

  // 5) Running session notifies with localized error
  sessionRunning = true;
  m1Actions[0].run();
  assert.equal(controller.getDraft('s1'), null);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].text, '当前对话正在运行，请等待完成后再操作');
  sessionRunning = false;

  // 6) Settings Switch disables menu + seat immediately
  const settingsTree = settingsSlot.Component({ preference, controller, t: fallbackT, fallbackT });
  const switchEl = settingsTree.children[1];
  switchEl.props.onChange(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(form.setCalls, [{ field: 'enabled', value: false }]);
  assert.deepEqual(registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' }), []);

  for (const dispose of effects) dispose();
});

test('web client.js Fork from here falls back to sessions.fork when uiWorkspace.forkSession is absent', async () => {
  const { mod } = loadClientModule();
  const registeredSlots = [];
  const sessionsForkCalls = [];
  const opened = [];

  const form = createFakeConfigForm({ status: 'ready', value: { enabled: true }, writable: true });

  const ctx = {
    locale: { register: () => () => {}, bind: () => (k) => k },
    configForms: {
      get: () => form,
      whileServed: (_ns, register) => register(new Set(_ns)),
    },
    slots: registerSlotsHelper(registeredSlots),
    contextMenus: { register: () => () => {}, open() {}, notify() {} },
    connection: { rpc: { async call() { throw new Error('Fork from here must not call rewind RPC'); } } },
    sessions: {
      list: { getSnapshot: () => ({ byId: { s1: { id: 's1' } } }) },
      async fork(opts) {
        sessionsForkCalls.push(opts);
        return 'child-fallback';
      },
    },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    uiWorkspace: {
      openSession(id) {
        opened.push(id);
      },
    },
    effect: (fn) => fn(),
  };

  mod.apply(ctx);
  const editorSlot = registeredSlots.find((s) => s.opts.name === 'conversation.chat.user.before');
  const { controller } = editorSlot.opts.inject();

  const snapshot = makeChatSnapshot([
    {
      key: 'u1',
      kind: 'user',
      anchorSeq: 1,
      data: { messageId: 'm1', seq: 1, time: 1000, source: { kind: 'user' }, content: [{ type: 'text', text: 'one' }] },
    },
    {
      key: 'u2',
      kind: 'user',
      anchorSeq: 4,
      data: { messageId: 'm2', seq: 4, time: 2000, source: { kind: 'user' }, content: [{ type: 'text', text: 'two' }] },
    },
  ]);

  const res = await controller.forkFromMessage('s1', 'm2', snapshot);

  assert.equal(res.ok, true);
  assert.equal(res.mode, 'fork');
  assert.equal(sessionsForkCalls.length, 1);
  assert.deepEqual(sessionsForkCalls[0], {
    sessionId: 's1',
    atSeq: 3,
    increaseTitle: true,
    allowMigration: true,
  });
  assert.equal('origin' in sessionsForkCalls[0], false);
  assert.deepEqual(opened, ['child-fallback']);
});

function foldInheritedInbox(events) {
  const queues = { 'next-turn': [], 'next-step': [] };
  for (const ev of events) {
    if (ev?.type !== 'agent/inbox/spliced') continue;
    const target = ev.data?.target ?? 'next-turn';
    const start = ev.data?.start ?? 0;
    const removedCount = ev.data?.removedCount ?? 0;
    const inserted = Array.isArray(ev.data?.inserted) ? ev.data.inserted : [];
    queues[target].splice(start, removedCount, ...inserted);
  }
  return queues;
}

function makeRealE2eEvents() {
  const m1 = { id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'original first prompt' }] };
  const m2 = { id: 'm2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'original second prompt' }] };
  return [
    { seq: 0, type: 'permission/preset', data: { preset: 'default' } },
    { seq: 1, type: 'approval/policy', data: { policy: 'on-request' } },
    { seq: 2, type: 'sandbox/mode', data: { mode: 'workspace-write' } },
    { seq: 3, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 0, inserted: [m1] } },
    { seq: 4, type: 'turn/start', data: { turn: 1 } },
    { seq: 5, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { seq: 6, type: 'step/start', data: { turn: 1, step: 1 } },
    { seq: 7, type: 'developer/message', data: { turn: 1, step: 1 } },
    { seq: 8, type: 'user/message', data: m1 },
    { seq: 15, type: 'assistant/message', data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'reply 1' }] } } },
    { seq: 19, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 20, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 0, inserted: [m2] } },
    { seq: 21, type: 'turn/start', data: { turn: 2 } },
    { seq: 22, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { seq: 23, type: 'step/start', data: { turn: 2, step: 1 } },
    { seq: 24, type: 'developer/message', data: { turn: 2, step: 1 } },
    { seq: 25, type: 'user/message', data: m2 },
    { seq: 30, type: 'assistant/message', data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'reply 2' }] } } },
    { seq: 35, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
  ];
}

test('regression: host computeRewindBoundary and /edit /rewind exclude agent/inbox/spliced before turn/start for 1st and 2nd messages', async () => {
  const events = makeRealE2eEvents();
  const turns = extractUserTurns(events);
  assert.equal(turns.length, 2);

  const firstBoundary = computeRewindBoundary(events, turns[0].eventIndex);
  assert.equal(firstBoundary.isFirstMessageBoundary, true);
  assert.equal(firstBoundary.boundarySeq, -1);

  const secondBoundary = computeRewindBoundary(events, turns[1].eventIndex);
  assert.equal(secondBoundary.isFirstMessageBoundary, false);
  assert.equal(secondBoundary.boundarySeq, 19);
  const inheritedForSecond = events.filter((e) => e.seq <= secondBoundary.boundarySeq);
  assert.deepEqual(foldInheritedInbox(inheritedForSecond)['next-turn'], []);
  assert.deepEqual(foldInheritedInbox(inheritedForSecond)['next-step'], []);

  const harness = createHostHarness(
    {
      's-e2e': { events, title: 'E2E Chat', header: { cwd: '/repo', agentPreset: 'coder' } },
    },
    { workspaces: { 'ws-e2e': ['s-e2e'] } },
  );
  apply(harness.ctx, { enabled: { get: () => true } });
  const rewindCmd = harness.registeredCommands.find((c) => c.name === 'rewind');
  const editCmd = harness.registeredCommands.find((c) => c.name === 'edit');
  const inv = { agent: { id: 's-e2e', session: harness.sessionsMap.get('s-e2e') } };

  const editFirst = await editCmd.handler({ ...inv, rawInput: '#1 edited first prompt' });
  assert.equal(editFirst.kind, 'success');
  assert.equal(harness.agentsCreateCalls.length, 1);
  assert.equal(harness.agentsCreateCalls[0].meta.origin, 'rewind');
  assert.equal(harness.agentsCreateCalls[0].meta.parentSession, 's-e2e');
  assert.equal(harness.promptCalls.at(-1).req.content[0].text, 'edited first prompt');

  const editSecond = await editCmd.handler({ ...inv, rawInput: '#2 edited second prompt' });
  assert.equal(editSecond.kind, 'success');
  assert.equal(harness.forkSessionCalls.length, 1);
  assert.deepEqual(harness.forkSessionCalls[0].plan.cut, { kind: 'exact', seq: 19 });
  assert.deepEqual(harness.forkSessionCalls[0].plan.meta, { origin: 'rewind', parentSession: 's-e2e' });
  assert.equal(harness.forkSessionCalls[0].inheritedEvents.at(-1).type, 'turn/end');
  assert.equal(harness.forkSessionCalls[0].inheritedEvents.some((e) => e.seq >= 20), false);
  assert.equal(harness.promptCalls.at(-1).req.content[0].text, 'edited second prompt');

  const rewindSecond = await rewindCmd.handler({ ...inv, rawInput: '2' });
  assert.equal(rewindSecond.kind, 'success');
  assert.equal(harness.forkSessionCalls.length, 2);
  assert.deepEqual(harness.forkSessionCalls[1].plan.cut, { kind: 'exact', seq: 19 });
});

test('regression: web client.js Fork from here inspects binding.eventSource for safe boundaries on 1st and 2nd messages without replaying inbox', async () => {
  const { mod } = loadClientModule();
  const events = makeRealE2eEvents();
  const registeredSlots = [];
  const registeredMenus = [];
  const children = new Map();
  const opened = [];
  let nextChildNum = 1;

  const form = createFakeConfigForm({ status: 'ready', value: { enabled: true }, writable: true });
  const eventEntries = events.map((event) => ({ type: 'event', event }));

  const ctx = {
    locale: { register: () => () => {}, bind: () => (k) => k },
    configForms: {
      get: () => form,
      whileServed: (_ns, register) => register(new Set(_ns)),
    },
    slots: registerSlotsHelper(registeredSlots),
    contextMenus: {
      register: (c) => {
        registeredMenus.push(c);
        return () => {};
      },
      open() {},
      notify() {},
    },
    connection: { rpc: { async call() { throw new Error('unexpected rpc'); } } },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            's-web': { id: 's-web', cwd: '/repo', projectionValues: { agentPreset: 'coder' } },
          },
        }),
      },
      binding(id) {
        if (id !== 's-web') return undefined;
        return {
          sessionId: id,
          session: {},
          eventSource: {
            getSnapshot: () => ({
              entries: eventEntries,
              hasMore: false,
              revision: 1,
              change: { kind: 'replace', entries: eventEntries },
            }),
          },
        };
      },
      async create(opts) {
        const childId = `web-create-${nextChildNum++}`;
        children.set(childId, { method: 'create', opts, inheritedEvents: [] });
        return childId;
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({
          items: [{ workspaceId: 'ws-web', sessionIds: ['s-web'] }],
        }),
      },
    },
    uiWorkspace: {
      async forkSession(sessionId, _onCreated, options) {
        const childId = `web-fork-${nextChildNum++}`;
        const inheritedEvents = events.filter((e) => e.seq <= options.atSeq);
        const inheritedInbox = foldInheritedInbox(inheritedEvents);
        assert.deepEqual(inheritedInbox['next-turn'], []);
        children.set(childId, { method: 'fork', sessionId, options, inheritedEvents });
        return childId;
      },
      openSession(childId) {
        opened.push(childId);
      },
    },
    effect: (fn) => fn(),
  };

  mod.apply(ctx);
  const editorSlot = registeredSlots.find((s) => s.opts.name === 'conversation.chat.user.before');
  const { controller } = editorSlot.opts.inject();

  const snapshot = makeChatSnapshot([
    {
      key: 'user:m1',
      kind: 'user',
      anchorSeq: 8,
      location: { kind: 'step', turn: { turn: 1, start: { seq: 4 } }, step: { step: 1 } },
      data: { messageId: 'm1', seq: 8, time: 1000, source: { kind: 'user' }, content: [{ type: 'text', text: 'original first prompt' }] },
    },
    {
      key: 'assistant:a1',
      kind: 'assistant-step',
      anchorSeq: 15,
      location: { kind: 'step', turn: { turn: 1, start: { seq: 4 } }, step: { step: 1 } },
      data: { seq: 15, blocks: [{ kind: 'text', text: 'reply 1' }] },
    },
    {
      key: 'user:m2',
      kind: 'user',
      anchorSeq: 25,
      location: { kind: 'step', turn: { turn: 2, start: { seq: 21 } }, step: { step: 1 } },
      data: { messageId: 'm2', seq: 25, time: 2000, source: { kind: 'user' }, content: [{ type: 'text', text: 'original second prompt' }] },
    },
  ]);
  controller.rememberSnapshot('s-web', snapshot);

  const m1Actions = registeredMenus[0].resolve({ sessionId: 's-web', messageId: 'm1' });
  await m1Actions[1].run();
  const wc1 = children.get(opened.at(-1));
  assert.equal(wc1.method, 'create');
  assert.deepEqual(wc1.opts, { workspaceId: 'ws-web', agentPreset: 'coder' });

  const m2Actions = registeredMenus[0].resolve({ sessionId: 's-web', messageId: 'm2' });
  await m2Actions[1].run();
  const wc2 = children.get(opened.at(-1));
  assert.equal(wc2.method, 'fork');
  assert.deepEqual(wc2.options, { allowMigration: true, atSeq: 19 });
  assert.equal(wc2.inheritedEvents.at(-1).type, 'turn/end');
});
