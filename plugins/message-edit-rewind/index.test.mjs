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

test('host plugin configures settings({auto:false}), reads live enabled config, and uses real sessionController APIs', async () => {
  const registeredCommands = [];
  const settingsConfigureCalls = [];
  const forkCalls = [];
  const createCalls = [];
  const promptCalls = [];

  const events = [
    { seq: 0, type: 'turn/start', data: {} },
    { seq: 1, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'first msg' }] } },
    { seq: 2, type: 'assistant/message', data: { content: [{ type: 'text', text: 'reply 1' }] } },
    { seq: 3, type: 'turn/start', data: {} },
    { seq: 4, type: 'user/message', data: { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: 'second msg' }] } },
  ];

  const fakeFiber = { id: 'fiber-mer' };
  const services = {
    settings: {
      configure(opts, fiber) {
        settingsConfigureCalls.push({ opts, fiber });
        return () => {};
      },
    },
    commands: {
      register(def) {
        registeredCommands.push(def);
        return () => {};
      },
    },
    sessionQuery: {
      async observeSession(sessionId) {
        return {
          header: { id: sessionId, cwd: '/repo', agentPreset: 'default' },
          events,
          persistedEventCount: events.length,
          [Symbol.dispose]() {},
        };
      },
    },
    workspaceRegistry: {
      list: () => [{ id: 'ws-main', sessionIds: ['s1'] }],
    },
    sessionController: {
      async fork(req) {
        forkCalls.push(req);
        assert.equal('origin' in req, false, 'host fork must not pass origin: rewind');
        return { sessionId: 'child-fork-1' };
      },
      async create(req) {
        createCalls.push(req);
        return { sessionId: 'child-create-1' };
      },
      async prompt(req, source) {
        promptCalls.push({ req, source });
        return { accepted: true };
      },
    },
  };

  const ctx = {
    fiber: fakeFiber,
    sessions: new Map(),
    settings: services.settings,
    get: (k) => services[k],
    inject: (_deps, cb) => cb(ctx),
    effect: (fn) => fn(),
    emit: () => {},
  };

  let liveEnabled = true;
  const liveConfig = { enabled: { get: () => liveEnabled } };
  apply(ctx, liveConfig);

  assert.deepEqual(settingsConfigureCalls, [{ opts: { auto: false }, fiber: fakeFiber }]);
  assert.deepEqual(registeredCommands.map((c) => c.name), ['rewind', 'edit']);
  const rewindCmd = registeredCommands.find((c) => c.name === 'rewind');
  const editCmd = registeredCommands.find((c) => c.name === 'edit');
  const invocationBase = { agent: { id: 's1', session: { id: 's1', header: { id: 's1' } } } };

  const listRes = await rewindCmd.handler({ ...invocationBase, rawInput: 'list' });
  assert.equal(listRes.kind, 'success');
  assert.match(listRes.text, /#1 \(seq 1\): first msg/);
  assert.match(listRes.text, /#2 \(seq 4\): second msg/);

  const editRes = await editCmd.handler({ ...invocationBase, rawInput: '#2 updated prompt' });
  assert.equal(editRes.kind, 'success');
  assert.equal(forkCalls.length, 1);
  assert.deepEqual(forkCalls[0], { sessionId: 's1', atSeq: 2 });
  assert.equal(promptCalls.length, 1);
  assert.equal(promptCalls[0].req.sessionId, 'child-fork-1');
  assert.equal(promptCalls[0].req.mode, 'queue');
  assert.deepEqual(promptCalls[0].req.content, [{ type: 'text', text: 'updated prompt' }]);
  assert.equal(typeof promptCalls[0].req.requestId, 'string');

  const firstRewindRes = await rewindCmd.handler({ ...invocationBase, rawInput: '1' });
  assert.equal(firstRewindRes.kind, 'success');
  assert.equal(createCalls.length, 1);
  assert.deepEqual(createCalls[0], { workspaceId: 'ws-main', agentPreset: 'default' });
  assert.equal(promptCalls.length, 1, 'rewind must not submit a prompt');

  liveEnabled = false;
  const disabledRewind = await rewindCmd.handler({ ...invocationBase, rawInput: '' });
  assert.equal(disabledRewind.kind, 'error');
  assert.match(disabledRewind.text, /disabled/i);
  const disabledEdit = await editCmd.handler({ ...invocationBase, rawInput: 'should not run' });
  assert.equal(disabledEdit.kind, 'error');
  assert.match(disabledEdit.text, /disabled/i);
  assert.equal(forkCalls.length, 1);
  assert.equal(promptCalls.length, 1);

  liveEnabled = true;
  const reenabledList = await rewindCmd.handler({ ...invocationBase, rawInput: 'list' });
  assert.equal(reenabledList.kind, 'success');

  const subRes = await rewindCmd.handler({
    agent: { id: 'sub1', session: { id: 'sub1', header: { id: 'sub1', origin: 'subagent' } } },
    rawInput: '',
  });
  assert.equal(subRes.kind, 'error');
  assert.match(subRes.text, /subagent/i);
});

test('web client.js registers native contextMenus + icons, inline conversation.chat.user.before editor, and Switch setting', async () => {
  const { mod } = loadClientModule();
  const registeredSlots = [];
  const registeredMenus = [];
  const notifications = [];
  const whileServedCalls = [];
  const forkSessionCalls = [];
  const sessionCreateCalls = [];
  const promptCalls = [];
  const openSessionCalls = [];
  const effects = [];

  let activeLocale = 'zh';
  let dictionaries = null;
  let sessionRunning = false;
  let promptShouldFail = false;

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
        return 'child-first-msg';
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
        return 'child-fork-2';
      },
      openSession(childId) {
        openSessionCalls.push(childId);
      },
    },
    remote: {
      session: {
        async prompt(request, signal) {
          promptCalls.push({ request, signal });
          if (promptShouldFail) return { ok: false, error: { code: 'ERR', message: 'boom' } };
          return { ok: true, value: { accepted: true } };
        },
      },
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

  // The hover edit action sits in the native user action row with a Tooltip and pencil icon.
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
  assert.equal(actionTree.props.side, 'bottom');
  const actionButton = actionTree.children[0];
  assert.equal(actionButton.type, 'button');
  assert.equal(actionButton.props.className, 'dsh-mer-action');
  assert.equal(actionButton.props['data-dsh-mer-edit-action'], '');
  assert.equal(actionButton.props['aria-label'], '编辑消息');
  assert.equal(actionButton.children[0].type, FakeEditIcon);
  actionButton.props.onClick({ stopPropagation() {} });
  assert.equal(controller.getDraft('s1').messageId, 'm2');
  controller.cancelDraft('s1');

  // Idle state renders anchor span, not editor
  const idleSeat = editorSlot.Component({
    ...injected,
    sessionId: 's1',
    source: src2,
    useChat,
    t: fallbackT,
  });
  assert.equal(idleSeat.type, 'span');
  assert.equal(idleSeat.props['data-dsh-mer-anchor'], '');

  // Context menu resolve returns localized zh items with icon keys (no JSX)
  const zhActions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' });
  assert.equal(zhActions.length, 2);
  assert.equal(zhActions[0].id, 'edit');
  assert.equal(zhActions[0].label, '编辑消息');
  assert.deepEqual(zhActions[0].icon, { key: 'message-edit-rewind.edit' });
  assert.equal(zhActions[1].id, 'fork');
  assert.equal(zhActions[1].label, '从此消息分叉');
  assert.deepEqual(zhActions[1].icon, { key: 'message-edit-rewind.fork' });

  // Switch to en and verify localized labels
  activeLocale = 'en';
  const enActions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' });
  assert.equal(enActions[0].label, 'Edit message');
  assert.equal(enActions[1].label, 'Fork from here');
  const actionTreeEn = actionSlot.Component({
    ...actionInjected,
    sessionId: 's1',
    messageId: 'm2',
    useChat,
    t: fallbackT,
  });
  assert.equal(actionTreeEn.props.label, 'Edit message');
  activeLocale = 'zh';

  // 1) Selecting Edit opens inline editor for m2 only
  zhActions[0].run();
  const draft2 = controller.getDraft('s1');
  assert.equal(draft2.messageId, 'm2');
  assert.equal(draft2.turnIndex, 2);
  assert.equal(draft2.atSeq, 2);
  assert.equal(draft2.originalText, 'second prompt');

  const editingSeat2 = editorSlot.Component({
    ...injected,
    sessionId: 's1',
    source: src2,
    useChat,
    t: fallbackT,
  });
  assert.equal(editingSeat2.type, 'div');
  assert.equal(editingSeat2.props['data-dsh-mer-editor'], '');
  assert.equal(editingSeat2.props.role, 'region');
  assert.equal(editingSeat2.children[1].children[0], null, 'editor footer must stay free of visible how-to copy');

  // m1 still renders idle anchor
  const idleSeat1 = editorSlot.Component({
    ...injected,
    sessionId: 's1',
    source: src1,
    useChat,
    t: fallbackT,
  });
  assert.equal(idleSeat1.type, 'span');

  // Whitespace-only draft is rejected with errorCode 'empty-draft' and keeps editor open
  controller.updateDraft('s1', '   ');
  const emptyRes = await controller.submitDraft('s1', snapshot);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'empty-draft');
  assert.equal(controller.getDraft('s1').errorCode, 'empty-draft');

  // Prompt failure stays in edit mode and preserves draft without navigating away
  promptShouldFail = true;
  controller.updateDraft('s1', 'edited second prompt');
  const failRes = await controller.submitDraft('s1', snapshot);
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'prompt-failed');
  assert.equal(controller.getDraft('s1').draftText, 'edited second prompt');
  assert.equal(controller.getDraft('s1').errorCode, 'prompt-failed');
  assert.equal(openSessionCalls.length, 0);

  // Retry succeeds, opens child session, closes editor
  promptShouldFail = false;
  const editResult = await controller.submitDraft('s1', snapshot);
  assert.equal(editResult.ok, true);
  assert.equal(editResult.childSessionId, 'child-fork-2');
  assert.equal(controller.getDraft('s1'), null);
  assert.deepEqual(forkSessionCalls.at(-1), {
    sessionId: 's1',
    onCreated: undefined,
    options: { allowMigration: true, atSeq: 2 },
  });
  assert.equal(promptCalls.at(-1).request.sessionId, 'child-fork-2');
  assert.deepEqual(promptCalls.at(-1).request.content, [{ type: 'text', text: 'edited second prompt' }]);
  assert.deepEqual(openSessionCalls, ['child-fork-2']);

  // 2) Selecting Fork directly forks and opens without sending prompt
  const promptCountBeforeFork = promptCalls.length;
  await zhActions[1].run();
  assert.equal(promptCalls.length, promptCountBeforeFork, 'fork must not send a prompt');
  assert.deepEqual(openSessionCalls, ['child-fork-2', 'child-fork-2']);

  // 3) First-message boundary edit via context menu
  const m1Actions = registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm1' });
  m1Actions[0].run();
  assert.equal(controller.getDraft('s1').atSeq, -1);
  controller.updateDraft('s1', 'brand new first prompt');
  const firstEditResult = await controller.submitDraft('s1', snapshot);
  assert.equal(firstEditResult.ok, true);
  assert.equal(firstEditResult.forkMethod, 'create');
  assert.equal(sessionCreateCalls.length, 1);
  assert.deepEqual(sessionCreateCalls[0], { workspaceId: 'ws-1', agentPreset: 'default' });
  assert.equal(openSessionCalls.at(-1), 'child-first-msg');

  // 4) Running session notifies with localized error instead of silently failing
  sessionRunning = true;
  m1Actions[0].run();
  assert.equal(controller.getDraft('s1'), null);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].text, '当前对话正在运行，请等待完成后再操作');
  assert.equal(notifications[0].success, false);
  sessionRunning = false;

  // 5) Settings Switch saves via form.set('enabled', false) and disables menu + seat immediately
  const settingsTree = settingsSlot.Component({ preference, controller, t: fallbackT, fallbackT });
  assert.ok(settingsTree);
  assert.equal(settingsTree.props.className, 'dsh-mer-setting-row');
  assert.equal(settingsTree.children[0].children.length, 2, 'title and description rendered once each');
  const switchEl = settingsTree.children[1];
  assert.equal(switchEl.type, FakeSwitch);
  assert.equal(switchEl.props.checked, true);
  assert.equal(switchEl.props.disabled, false);

  switchEl.props.onChange(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(form.setCalls, [{ field: 'enabled', value: false }]);
  assert.deepEqual(registeredMenus[0].resolve({ sessionId: 's1', messageId: 'm2' }), []);
  assert.equal(
    editorSlot.Component({ ...injected, sessionId: 's1', source: src2, useChat, t: fallbackT }),
    null,
  );
  assert.equal(
    actionSlot.Component({ ...actionInjected, sessionId: 's1', messageId: 'm2', useChat, t: fallbackT }),
    null,
  );

  for (const dispose of effects) dispose();
});

test('web client.js falls back to sessions.fork and binding.session.prompt when uiWorkspace.forkSession/remote.session.prompt are absent', async () => {
  const { mod } = loadClientModule();
  const registeredSlots = [];
  const sessionsForkCalls = [];
  const boundPromptCalls = [];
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
    sessions: {
      list: { getSnapshot: () => ({ byId: { s1: { id: 's1' } } }) },
      async fork(opts) {
        sessionsForkCalls.push(opts);
        return 'child-fallback';
      },
      binding(id) {
        if (id !== 'child-fallback') return undefined;
        return {
          sessionId: id,
          session: {
            async prompt(content, mode, signal, requestId) {
              boundPromptCalls.push({ content, mode, signal, requestId });
              return { ok: true };
            },
          },
        };
      },
    },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    uiWorkspace: {
      openSession(id) {
        opened.push(id);
      },
    },
    remote: { session: {} },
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

  controller.openDraft('s1', { messageId: 'm2', originalText: 'two', draftText: 'two edited' });
  const res = await controller.submitDraft('s1', snapshot);

  assert.equal(res.ok, true);
  assert.equal(sessionsForkCalls.length, 1);
  assert.deepEqual(sessionsForkCalls[0], {
    sessionId: 's1',
    atSeq: 3,
    increaseTitle: true,
    allowMigration: true,
  });
  assert.equal('origin' in sessionsForkCalls[0], false);
  assert.equal(boundPromptCalls.length, 1);
  assert.deepEqual(boundPromptCalls[0].content, [{ type: 'text', text: 'two edited' }]);
  assert.equal(boundPromptCalls[0].mode, 'queue');
  assert.equal(typeof boundPromptCalls[0].requestId, 'string');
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
  assert.equal(firstBoundary.cutExclusive, 0);

  const secondBoundary = computeRewindBoundary(events, turns[1].eventIndex);
  assert.equal(secondBoundary.isFirstMessageBoundary, false);
  assert.equal(secondBoundary.boundarySeq, 19);
  const inheritedForSecond = events.filter((e) => e.seq <= secondBoundary.boundarySeq);
  assert.deepEqual(foldInheritedInbox(inheritedForSecond)['next-turn'], []);
  assert.deepEqual(foldInheritedInbox(inheritedForSecond)['next-step'], []);

  const eventsWithGap = [
    ...events.slice(0, 12),
    { seq: 21, type: 'model/selection', data: { model: 'deepseek-chat' } },
    { seq: 22, type: 'turn/start', data: { turn: 2 } },
    { seq: 23, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [] } },
    { seq: 25, type: 'user/message', data: events.find((e) => e.seq === 25).data },
  ];
  const gapTurns = extractUserTurns(eventsWithGap);
  const gapBoundary = computeRewindBoundary(eventsWithGap, gapTurns[1].eventIndex);
  assert.equal(gapBoundary.boundarySeq, 19);

  const registeredCommands = [];
  const children = new Map();
  let nextChildNum = 1;

  const services = {
    settings: { configure: () => () => {} },
    commands: {
      register(def) {
        registeredCommands.push(def);
        return () => {};
      },
    },
    sessionQuery: {
      async observeSession(sessionId) {
        return {
          header: { id: sessionId, cwd: '/repo', agentPreset: 'coder' },
          events,
          persistedEventCount: events.length,
          [Symbol.dispose]() {},
        };
      },
    },
    workspaceRegistry: {
      list: () => [{ id: 'ws-e2e', sessionIds: ['s-e2e'] }],
    },
    sessionController: {
      async create(req) {
        const sessionId = `child-create-${nextChildNum++}`;
        children.set(sessionId, {
          method: 'create',
          req,
          inheritedEvents: [],
          admittedPrompts: [],
        });
        return { sessionId };
      },
      async fork(req) {
        const sessionId = `child-fork-${nextChildNum++}`;
        const inheritedEvents = events.filter((e) => e.seq <= req.atSeq);
        const inheritedInbox = foldInheritedInbox(inheritedEvents);
        const admittedPrompts = inheritedInbox['next-turn'].map((m) => m.content[0].text);
        children.set(sessionId, {
          method: 'fork',
          req,
          inheritedEvents,
          admittedPrompts,
        });
        return { sessionId };
      },
      async prompt(req) {
        const child = children.get(req.sessionId);
        child.admittedPrompts.push(req.content[0].text);
        return { accepted: true };
      },
    },
  };

  const ctx = {
    fiber: { id: 'f-e2e' },
    sessions: new Map(),
    settings: services.settings,
    get: (k) => services[k],
    inject: (_deps, cb) => cb(ctx),
    effect: (fn) => fn(),
    emit: () => {},
  };

  apply(ctx, { enabled: { get: () => true } });
  const rewindCmd = registeredCommands.find((c) => c.name === 'rewind');
  const editCmd = registeredCommands.find((c) => c.name === 'edit');
  const inv = { agent: { id: 's-e2e', session: { id: 's-e2e', header: { id: 's-e2e' } } } };

  const editFirst = await editCmd.handler({ ...inv, rawInput: '#1 edited first prompt' });
  assert.equal(editFirst.kind, 'success');
  const c1 = children.get('child-create-1');
  assert.equal(c1.method, 'create');
  assert.deepEqual(c1.req, { workspaceId: 'ws-e2e', agentPreset: 'coder' });
  assert.equal(c1.inheritedEvents.length, 0);
  assert.deepEqual(c1.admittedPrompts, ['edited first prompt']);

  const rewindFirst = await rewindCmd.handler({ ...inv, rawInput: '1' });
  assert.equal(rewindFirst.kind, 'success');
  const c2 = children.get('child-create-2');
  assert.equal(c2.method, 'create');
  assert.deepEqual(c2.req, { workspaceId: 'ws-e2e', agentPreset: 'coder' });
  assert.equal(c2.inheritedEvents.length, 0);
  assert.deepEqual(c2.admittedPrompts, []);

  const editSecond = await editCmd.handler({ ...inv, rawInput: '#2 edited second prompt' });
  assert.equal(editSecond.kind, 'success');
  const c3 = children.get('child-fork-3');
  assert.equal(c3.method, 'fork');
  assert.deepEqual(c3.req, { sessionId: 's-e2e', atSeq: 19 });
  assert.equal(c3.inheritedEvents.at(-1).type, 'turn/end');
  assert.equal(c3.inheritedEvents.some((e) => e.seq >= 20), false);
  assert.deepEqual(c3.admittedPrompts, ['edited second prompt']);

  const rewindSecond = await rewindCmd.handler({ ...inv, rawInput: '2' });
  assert.equal(rewindSecond.kind, 'success');
  const c4 = children.get('child-fork-4');
  assert.equal(c4.method, 'fork');
  assert.deepEqual(c4.req, { sessionId: 's-e2e', atSeq: 19 });
  assert.deepEqual(c4.admittedPrompts, []);
});

test('regression: web client.js inspects binding.eventSource for safe boundaries on 1st and 2nd message edit/fork without replaying inbox', async () => {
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
        children.set(childId, {
          method: 'create',
          opts,
          inheritedEvents: [],
          admittedPrompts: [],
        });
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
        const admittedPrompts = inheritedInbox['next-turn'].map((m) => m.content[0].text);
        children.set(childId, {
          method: 'fork',
          sessionId,
          options,
          inheritedEvents,
          admittedPrompts,
        });
        return childId;
      },
      openSession(childId) {
        opened.push(childId);
      },
    },
    remote: {
      session: {
        async prompt(request) {
          const child = children.get(request.sessionId);
          child.admittedPrompts.push(request.content[0].text);
          return { ok: true, value: { accepted: true } };
        },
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
    {
      key: 'assistant:a2',
      kind: 'assistant-step',
      anchorSeq: 30,
      location: { kind: 'step', turn: { turn: 2, start: { seq: 21 } }, step: { step: 1 } },
      data: { seq: 30, blocks: [{ kind: 'text', text: 'reply 2' }] },
    },
  ]);
  controller.rememberSnapshot('s-web', snapshot);

  const m1Actions = registeredMenus[0].resolve({ sessionId: 's-web', messageId: 'm1' });
  m1Actions[0].run();
  assert.equal(controller.getDraft('s-web').atSeq, -1);
  controller.updateDraft('s-web', 'edited first prompt');
  const res1Edit = await controller.submitDraft('s-web', snapshot);
  assert.equal(res1Edit.ok, true);
  assert.equal(res1Edit.forkMethod, 'create');
  const wc1 = children.get(res1Edit.childSessionId);
  assert.deepEqual(wc1.opts, { workspaceId: 'ws-web', agentPreset: 'coder' });
  assert.equal(wc1.inheritedEvents.length, 0);
  assert.deepEqual(wc1.admittedPrompts, ['edited first prompt']);

  await m1Actions[1].run();
  const wc2Id = opened.at(-1);
  const wc2 = children.get(wc2Id);
  assert.equal(wc2.method, 'create');
  assert.equal(wc2.inheritedEvents.length, 0);
  assert.deepEqual(wc2.admittedPrompts, []);

  const m2Actions = registeredMenus[0].resolve({ sessionId: 's-web', messageId: 'm2' });
  m2Actions[0].run();
  assert.equal(controller.getDraft('s-web').atSeq, 19);
  controller.updateDraft('s-web', 'edited second prompt');
  const res2Edit = await controller.submitDraft('s-web', snapshot);
  assert.equal(res2Edit.ok, true);
  assert.equal(res2Edit.atSeq, 19);
  const wc3 = children.get(res2Edit.childSessionId);
  assert.deepEqual(wc3.options, { allowMigration: true, atSeq: 19 });
  assert.equal(wc3.inheritedEvents.at(-1).type, 'turn/end');
  assert.equal(wc3.inheritedEvents.some((e) => e.seq >= 20), false);
  assert.deepEqual(wc3.admittedPrompts, ['edited second prompt']);

  await m2Actions[1].run();
  const wc4Id = opened.at(-1);
  const wc4 = children.get(wc4Id);
  assert.equal(wc4.method, 'fork');
  assert.deepEqual(wc4.options, { allowMigration: true, atSeq: 19 });
  assert.deepEqual(wc4.admittedPrompts, []);

  assert.deepEqual(opened, [
    res1Edit.childSessionId,
    wc2Id,
    res2Edit.childSessionId,
    wc4Id,
  ]);
});
