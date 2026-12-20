import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

import {
  name,
  inject,
  Config,
  DEFAULT_SETTINGS,
  SETTINGS_NAMESPACE,
  createConfigSchema,
  apply,
  isOrdinaryRootSession,
  isCompletedTurnEnd,
  deliverOsNotification,
} from './index.mjs';

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(PLUGIN_DIR, '../..');
const REAL_DSH_PACKAGES = '/tmp/dsh-asar.pJ96DT/dsh/node_modules/@deepseek-ai';

// --- Shared lightweight store matching @deepseek-ai/dsh-client-store ---
function createMockSnapshotStore(initial) {
  let state = initial;
  const listeners = new Set();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next) {
      state = next;
      notify();
    },
    update(mutator) {
      const draft = structuredClone(state);
      mutator(draft);
      state = draft;
      notify();
    },
  };
}

function makeBinding({ subagent = null, entries = [] } = {}) {
  const sessionStore = createMockSnapshotStore({ subagent });
  const eventStore = createMockSnapshotStore({ entries });
  return {
    session: sessionStore,
    eventSource: eventStore,
    setEntries(nextEntries) {
      eventStore.set({ entries: nextEntries });
    },
  };
}

function turnEndEntry(kind = 'completed', { seq = 1, turn = 1, extraData = {}, extraEvent = {} } = {}) {
  return {
    type: 'event',
    event: {
      type: 'turn/end',
      seq,
      ...extraEvent,
      data: {
        turn,
        reason: { kind },
        ...extraData,
      },
    },
  };
}

// --- Load real client.js through window.__ModuleLoader__.load ---
function loadClientBundle({ NotificationMock, onWindowFocus } = {}) {
  const clientCode = readFileSync(resolve(PLUGIN_DIR, 'client.js'), 'utf8');
  const registrations = [];

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(registration) {
          registrations.push(registration);
        },
      },
      focus() {
        onWindowFocus?.();
      },
    },
    Notification: NotificationMock,
    Date,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Symbol,
    Promise,
    Error,
    TypeError,
    structuredClone,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(clientCode, sandbox, { filename: resolve(PLUGIN_DIR, 'client.js') });
  assert.equal(registrations.length, 1, 'client.js must call window.__ModuleLoader__.load once');

  const reg = registrations[0];
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  };
  const fakePrimitives = {
    Button: function Button(props) { return props; },
    Switch: function Switch(props) { return props; },
    Toast: function Toast(props) { return props; },
    IconWarningOutlineRegular: function IconWarningOutlineRegular(props) { return props; },
  };
  const fakeStore = {
    createSnapshotStore: createMockSnapshotStore,
  };

  const modules = {
    react: fakeReact,
    '@deepseek-ai/dsh-client-store': fakeStore,
    '@deepseek-ai/dsh-client-ui-primitives/client': fakePrimitives,
  };

  const clientExports = reg.factory((specifier) => {
    if (!(specifier in modules)) {
      throw new Error(`Unexpected require("${specifier}") in client.js`);
    }
    return modules[specifier];
  });

  return { registration: reg, exports: clientExports, primitives: fakePrimitives, sandbox };
}

function collectElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectElements(child, predicate, out);
  }
  return out;
}

function createClientHarness({
  initialSettings = { ...DEFAULT_SETTINGS },
  served = true,
  writable = true,
  formSetResult = true,
  formSetThrows = false,
  syncedConfig = {},
  initialStatus = new Map(),
  initialList = { ids: [], byId: {}, phase: 'ready' },
  bindings = new Map(),
  retainableBindings = new Map(),
  retainReadyAsync = false,
  subagentAddresses = new Map(),
  NotificationMock = undefined,
  includeUiWorkspace = true,
  activeLocale = 'en',
} = {}) {
  let windowFocusCalls = 0;
  const openSessionCalls = [];
  const { registration, exports: clientMod, primitives, sandbox } = loadClientBundle({
    NotificationMock,
    onWindowFocus: () => { windowFocusCalls += 1; },
  });

  const statusStore = createMockSnapshotStore(initialStatus);
  const listStore = createMockSnapshotStore(initialList);
  const formStore = createMockSnapshotStore({
    status: served ? 'ready' : 'unavailable',
    value: served ? { ...initialSettings } : undefined,
    writable,
    revision: 1,
  });

  const cleanups = [];
  const localeRegistry = new Map();
  const slotRegistrations = new Map();
  const formSetCalls = [];
  const servedListeners = new Set();
  const retainCalls = [];
  const releaseCalls = [];
  const activeRetentions = new Map();
  let isServed = served;
  let currentLocale = activeLocale;

  const form = {
    getSnapshot: () => formStore.getSnapshot(),
    subscribe: (fn) => formStore.subscribe(fn),
    async set(field, value) {
      formSetCalls.push({ field, value });
      if (formSetThrows) throw new Error('Simulated save failure');
      if (formSetResult === false) return false;
      formStore.update((draft) => {
        draft.status = 'ready';
        draft.value = { ...(draft.value || {}), [field]: value };
        draft.revision = (draft.revision || 0) + 1;
      });
      return true;
    },
  };

  // Enforce at runtime that client.js NEVER accesses internal sessionStatus.reading
  const sessionStatusService = {
    getSnapshot: () => statusStore.getSnapshot(),
    subscribe: (fn) => statusStore.subscribe(fn),
  };
  Object.defineProperty(sessionStatusService, 'reading', {
    enumerable: false,
    get() {
      throw new Error('Internal sessionStatus.reading must not be accessed');
    },
  });

  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') cleanups.push(dispose);
      return dispose;
    },
    locale: {
      register(ns, dicts) {
        localeRegistry.set(ns, dicts);
        return () => { localeRegistry.delete(ns); };
      },
      bind(ns) {
        return (key, params) => {
          const dict = localeRegistry.get(ns)?.[currentLocale] || localeRegistry.get(ns)?.en || {};
          let text = dict[key] ?? key;
          if (params) {
            for (const [k, v] of Object.entries(params)) {
              text = text.replaceAll(`{${k}}`, String(v));
            }
          }
          return text;
        };
      },
    },
    configForms: {
      get(ns) {
        assert.equal(ns, SETTINGS_NAMESPACE);
        return form;
      },
      whileServed(namespaces, register) {
        let off;
        const sync = () => {
          const active = isServed && namespaces.includes(SETTINGS_NAMESPACE);
          if (active && !off) {
            off = register(new Set([SETTINGS_NAMESPACE]));
          } else if (!active && off) {
            off();
            off = undefined;
          }
        };
        servedListeners.add(sync);
        sync();
        return () => {
          servedListeners.delete(sync);
          off?.();
          off = undefined;
        };
      },
    },
    slots: {
      inject(_slotName, fn) {
        return fn();
      },
      register(options, Component) {
        const key = `${options.name}:${options.id}`;
        slotRegistrations.set(key, { options, Component });
        return () => { slotRegistrations.delete(key); };
      },
    },
    sessions: {
      list: listStore,
      binding: (id) => bindings.get(id) ?? activeRetentions.get(id)?.binding,
      retain(id, options) {
        retainCalls.push({ id, options });
        const targetBinding = bindings.get(id) ?? retainableBindings.get(id);
        if (!targetBinding) {
          throw new Error(`No binding available for ${id}`);
        }
        let released = false;
        const record = { binding: targetBinding };
        activeRetentions.set(id, record);
        const ready = retainReadyAsync
          ? Promise.resolve().then(() => {
              if (released) throw new Error(`Session reference "${id}" is released`);
              return targetBinding;
            })
          : Promise.resolve(targetBinding);
        void ready.catch(() => {});
        return {
          sessionId: id,
          ready,
          get binding() {
            if (released) throw new Error(`Session reference "${id}" is released`);
            return targetBinding;
          },
          release() {
            if (released) return;
            released = true;
            releaseCalls.push(id);
            if (activeRetentions.get(id) === record) {
              activeRetentions.delete(id);
            }
          },
        };
      },
      subagentAddress: (id) => subagentAddresses.get(id),
    },
    uiSession: {
      sessionStatus: sessionStatusService,
    },
    ...(includeUiWorkspace
      ? {
          uiWorkspace: {
            openSession(sessionId) {
              openSessionCalls.push(sessionId);
            },
          },
          get(name) {
            return name === 'uiWorkspace' ? ctx.uiWorkspace : undefined;
          },
        }
      : {
          get() {
            return undefined;
          },
        }),
  };

  clientMod.apply(ctx, syncedConfig);

  const getToastSlot = () => slotRegistrations.get(`shell.overlay:${SETTINGS_NAMESPACE}-toast`);
  const getSettingsSlot = () => slotRegistrations.get(`settings.general.group.notifications.item:${SETTINGS_NAMESPACE}`);
  const getNotice = () => getToastSlot().options.inject().hooks.notice.getSnapshot();

  return {
    registration,
    clientMod,
    primitives,
    sandbox,
    statusStore,
    listStore,
    formStore,
    formSetCalls,
    retainCalls,
    releaseCalls,
    activeRetentions,
    slotRegistrations,
    localeRegistry,
    bindings,
    openSessionCalls,
    getWindowFocusCalls: () => windowFocusCalls,
    setLocale(next) {
      currentLocale = next;
    },
    getToastSlot,
    getSettingsSlot,
    getNotice,
    setServed(next) {
      isServed = next;
      formStore.update((draft) => {
        draft.status = next ? 'ready' : 'unavailable';
      });
      for (const fn of servedListeners) fn();
    },
    setSetting(field, value) {
      formStore.update((draft) => {
        draft.status = 'ready';
        draft.value = { ...(draft.value || {}), [field]: value };
      });
    },
    dispose() {
      for (const fn of cleanups) fn();
    },
  };
}

// --- Host helpers ---
const makeSession = (id, cwd = '/tmp/repo-alpha', headerExtra = {}) => ({
  id,
  header: { cwd, ...headerExtra },
});

const userMsg = (text, extra = {}) => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }], ...extra },
});

const assistantMsg = (text) => ({
  type: 'assistant/message',
  data: { message: { content: [{ type: 'text', text }] } },
});

const turnEnd = (kind = 'completed', extraData = {}, extraEvent = {}) => ({
  type: 'turn/end',
  ...extraEvent,
  data: { reason: { kind }, ...extraData },
});

function createHostHarness(config = {}) {
  const listeners = new Map();
  const cleanups = [];
  const notifications = [];
  const settingsConfigureCalls = [];

  const ctx = {
    fiber: { uid: 1 },
    sessions: {},
    on(eventName, fn) {
      if (!listeners.has(eventName)) listeners.set(eventName, []);
      listeners.get(eventName).push(fn);
    },
    inject(deps, fn) {
      if (deps.includes('settings')) {
        fn({
          settings: {
            configure(policy, fiber) {
              settingsConfigureCalls.push({ policy, fiber });
              return () => {};
            },
          },
          effect(ef) {
            const cleanup = ef();
            if (typeof cleanup === 'function') cleanups.push(cleanup);
          },
        });
      }
    },
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
  };

  apply(ctx, {
    notify: (payload) => notifications.push(payload),
    ...config,
  });

  const emit = (session, event) => {
    for (const fn of listeners.get('session/event') || []) fn(session, event);
  };

  const runCompletedTurn = (session, { userText = 'Fix bug', assistantText = 'Fixed the bug.', turnId, eventId, seq } = {}) => {
    emit(session, userMsg(userText, turnId ? { turnId } : {}));
    if (assistantText) emit(session, assistantMsg(assistantText));
    emit(
      session,
      turnEnd(
        'completed',
        turnId ? { turnId } : {},
        { ...(eventId ? { id: eventId } : {}), ...(seq !== undefined ? { seq } : {}) },
      ),
    );
  };

  return {
    notifications,
    settingsConfigureCalls,
    emit,
    runCompletedTurn,
    dispose() {
      for (const fn of cleanups) fn();
    },
  };
}

// ============================================================================
// 1. Package discovery, bundle contract, __ModuleLoader__, and Config schema
// ============================================================================

test('package.json declares DSH bundle + Web client contract and client.js avoids internal reading state', () => {
  const pkg = JSON.parse(readFileSync(resolve(PLUGIN_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-plugin-task-completion-notify');
  assert.equal(pkg.exports['.'], './index.mjs');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.ok(Array.isArray(pkg.dsh.client.inject));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-api-session-controller'));

  const bundlePatch = readFileSync(resolve(PLUGIN_DIR, 'cordis.patch.yml'), 'utf8');
  assert.match(bundlePatch, /- id:\s*task-completion-notify\s*\n\s*name:\s*dsh-plugin-task-completion-notify\b/);

  const clientCode = readFileSync(resolve(PLUGIN_DIR, 'client.js'), 'utf8');
  assert.doesNotMatch(clientCode, /\.reading\b/, 'client.js must not reference internal sessionStatusService.reading');

  const { registration, exports: clientMod } = loadClientBundle();
  assert.equal(registration.id, pkg.name);
  assert.equal(typeof registration.factory, 'function');
  assert.equal(typeof registration.meta, 'function');

  const meta = registration.meta();
  assert.ok(meta?.stylesheets?.['client.css']);
  assert.match(meta.stylesheets['client.css'].text(), /\.dsh-tcn-row\{/);

  assert.deepEqual(Array.from(clientMod.inject), [
    'slots',
    'locale',
    'configForms',
    'sessions',
    'uiSession',
    'uiSession.sessionStatus',
  ]);
  assert.equal(typeof clientMod.apply, 'function');
});

test('activates cleanly under real installed DSH 0.3.0-rc.4 Cordis and registers General Notifications settings', async (t) => {
  const cordisPath = resolve(REAL_DSH_PACKAGES, 'cordis/lib/index.js');
  if (!existsSync(cordisPath)) {
    t.skip('Installed DSH 0.3.0-rc.4 Cordis not present in this environment');
    return;
  }

  const { Context, Service } = await import(pathToFileURL(cordisPath).href);
  const { exports: clientMod } = loadClientBundle();

  const ctx = new Context();
  const registeredSlots = new Map();
  const registeredLocales = new Map();
  const statusStore = createMockSnapshotStore(new Map());
  const listStore = createMockSnapshotStore({ ids: [], byId: {}, phase: 'ready' });
  const formStore = createMockSnapshotStore({
    status: 'ready',
    value: { ...DEFAULT_SETTINGS },
    writable: true,
    revision: 1,
  });

  class MockUiSession extends Service {
    constructor(c) {
      super(c, 'uiSession', true);
    }
  }
  class MockUiSessionStatus extends Service {
    constructor(c) {
      super(c, 'uiSession.sessionStatus', true);
    }
    getSnapshot = () => statusStore.getSnapshot();
    subscribe = (fn) => statusStore.subscribe(fn);
  }

  ctx.provide('slots');
  ctx.slots = {
    inject: (_name, fn) => fn(),
    register: (opts, Comp) => {
      const key = `${opts.name}:${opts.id}`;
      registeredSlots.set(key, { opts, Comp });
      return () => { registeredSlots.delete(key); };
    },
  };
  ctx.provide('locale');
  ctx.locale = {
    register: (ns, dicts) => {
      registeredLocales.set(ns, dicts);
      return () => { registeredLocales.delete(ns); };
    },
    bind: () => (k) => k,
  };
  ctx.provide('configForms');
  ctx.configForms = {
    get: () => ({
      getSnapshot: () => formStore.getSnapshot(),
      subscribe: (fn) => formStore.subscribe(fn),
      set: async () => true,
    }),
    whileServed: (_ns, register) => register(new Set([SETTINGS_NAMESPACE])),
  };
  ctx.provide('sessions');
  ctx.sessions = {
    list: listStore,
    binding: () => undefined,
    retain: () => { throw new Error('unexpected retain'); },
    subagentAddress: () => undefined,
  };
  ctx.plugin(MockUiSession);
  ctx.plugin(MockUiSessionStatus);

  const fiber = ctx.plugin(clientMod, {});
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(fiber.state, 2, 'client plugin fiber should be ACTIVE under real Cordis');
  assert.ok(
    registeredSlots.has(`settings.general.group.notifications.item:${SETTINGS_NAMESPACE}`),
    'Notifications settings slot must register in General settings under real Cordis',
  );
  assert.ok(
    registeredSlots.has(`shell.overlay:${SETTINGS_NAMESPACE}-toast`),
    'Toast overlay slot must register under real Cordis',
  );

  await fiber.dispose();
  assert.equal(registeredSlots.size, 0, 'All slots should unregister on Cordis dispose');
});

test('Host exports Cordis contract, volatile Config schema, and configures settings auto:false', () => {
  assert.equal(name, 'task-completion-notify');
  assert.deepEqual(inject, ['sessions']);
  assert.equal(typeof apply, 'function');
  assert.equal(typeof Config, 'function');
  assert.equal(typeof Config.toJSON, 'function');

  const json = Config.toJSON();
  assert.equal(json.type, 'object');
  assert.equal(json.dict.webEnabled.meta.volatile, true);
  assert.equal(json.dict.webEnabled.meta.default, true);
  assert.equal(json.dict.browserNotification.meta.volatile, true);
  assert.equal(json.dict.browserNotification.meta.default, false);
  assert.equal(json.dict.osEnabled.meta.volatile, true);
  assert.equal(json.dict.osEnabled.meta.default, true);
  assert.equal(json.dict.enabled, undefined, 'Config schema must not define a nonexistent enabled field');

  const h = createHostHarness();
  assert.equal(h.settingsConfigureCalls.length, 1);
  assert.deepEqual(h.settingsConfigureCalls[0].policy, { auto: false });
  h.dispose();
});

test('validates against real installed DSH 0.3.0-rc.4 Schemastery when present', async (t) => {
  const schemasteryPath = resolve(REAL_DSH_PACKAGES, 'schemastery/lib/index.mjs');
  if (!existsSync(schemasteryPath)) {
    t.skip('Installed DSH 0.3.0-rc.4 packages not present in this environment');
    return;
  }

  const { default: realZ } = await import(pathToFileURL(schemasteryPath).href);
  const realSchema = createConfigSchema(realZ);
  const resolved = realSchema({});
  assert.equal(resolved.webEnabled.get(), true);
  assert.equal(resolved.browserNotification.get(), false);
  assert.equal(resolved.osEnabled.get(), true);

  assert.equal(realSchema.type, 'object');
  assert.equal(realSchema.dict.webEnabled.meta.volatile, true);
  assert.equal(realSchema.dict.browserNotification.meta.volatile, true);
  assert.equal(realSchema.dict.osEnabled.meta.volatile, true);
  const json = realSchema.toJSON();
  assert.equal(typeof json.uid, 'number');
  assert.ok(json.refs && typeof json.refs === 'object');
});

// ============================================================================
// 2. Web Client: transitions, turn/end reason gating, filtering, dedupe, UI
// ============================================================================

test('Web client shows DSH Toast on ordinary root running -> completed transition and ignores baseline', () => {
  const preBinding = makeBinding({ entries: [turnEndEntry('completed', { seq: 5, turn: 1 })] });
  const rootBinding = makeBinding({ entries: [] });
  const bindings = new Map([
    ['sess-pre', preBinding],
    ['sess-root', rootBinding],
  ]);

  const h = createClientHarness({
    initialList: {
      ids: ['sess-pre', 'sess-root'],
      byId: {
        'sess-pre': { id: 'sess-pre', displayTitle: 'Pre-existing', running: false, blank: false },
        'sess-root': { id: 'sess-root', displayTitle: 'Fix login bug', running: false, blank: false },
      },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-pre', { running: false, completionUnread: true, completionFailed: false }],
      ['sess-root', { running: false, completionUnread: false, completionFailed: false }],
    ]),
    bindings,
  });

  // Baseline must NOT fire a toast
  assert.equal(h.getNotice().text, null);
  assert.equal(h.getNotice().sequence, 0);

  // Flicker on pre-existing session without a new turn/end must NOT fire (seeded turn/end seq: 5)
  h.statusStore.set(new Map([
    ['sess-pre', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-root', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  h.statusStore.set(new Map([
    ['sess-pre', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-root', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.getNotice().sequence, 0);

  // Ordinary root completes with durable turn/end reason.kind === 'completed'
  rootBinding.setEntries([turnEndEntry('completed', { seq: 12, turn: 1 })]);
  h.statusStore.set(new Map([
    ['sess-pre', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-root', { running: false, completionUnread: true, completionFailed: false }],
  ]));

  assert.equal(h.getNotice().sequence, 1);
  assert.equal(h.getNotice().tone, 'success');
  assert.equal(h.getNotice().text, 'Task completed: Fix login bug');

  // Toast component renders DSH Toast primitive with public props contract
  const toastSlot = h.getToastSlot();
  assert.equal(toastSlot.options.name, 'shell.overlay');
  const face = toastSlot.options.inject();
  const rendered = toastSlot.Component({
    useNotice: (sel) => sel(face.hooks.notice.getSnapshot()),
    dismiss: face.dismiss,
  });
  assert.equal(rendered.type, h.primitives.Toast);
  assert.equal(rendered.props.text, 'Task completed: Fix login bug');
  assert.equal(rendered.props.tone, 'success');
  assert.equal(typeof rendered.props.holdMs, 'number');
  assert.equal(typeof rendered.props.onDone, 'function');

  // Dismiss clears toast and dispose unregisters shell.overlay slot
  face.dismiss();
  assert.equal(h.getNotice().text, null);

  h.dispose();
  assert.equal(h.getToastSlot(), undefined, 'shell.overlay slot should unregister on dispose');
});

test('Web client requires turn/end data.reason.kind === completed and blocks aborted/error/max-tokens/interrupted/missing turns', () => {
  const cases = [
    { id: 'sess-aborted', entries: [turnEndEntry('aborted', { seq: 1, extraData: { reason: { kind: 'aborted', reason: 'user' } } })] },
    { id: 'sess-error', entries: [turnEndEntry('error', { seq: 2, extraData: { reason: { kind: 'error', error: { message: 'boom' } } } })] },
    { id: 'sess-max-tokens', entries: [turnEndEntry('max-tokens', { seq: 3 })] },
    { id: 'sess-interrupted', entries: [turnEndEntry('interrupted', { seq: 4 })] },
    { id: 'sess-blocked', entries: [turnEndEntry('blocked', { seq: 5 })] },
    { id: 'sess-forked', entries: [turnEndEntry('forked', { seq: 6 })] },
    { id: 'sess-no-turn-end', entries: [] },
    { id: 'sess-unretained', entries: null },
    { id: 'sess-status-failed', entries: [turnEndEntry('completed', { seq: 7 })], completionFailed: true },
  ];

  const bindings = new Map();
  const byId = {};
  const initialStatus = new Map();
  const nextStatus = new Map();

  for (const c of cases) {
    byId[c.id] = { id: c.id, displayTitle: c.id, running: true, blank: false };
    initialStatus.set(c.id, { running: true, completionUnread: false, completionFailed: false });
    nextStatus.set(c.id, { running: false, completionUnread: true, completionFailed: Boolean(c.completionFailed) });
    if (c.entries !== null) {
      bindings.set(c.id, makeBinding({ entries: c.entries }));
    }
  }

  const h = createClientHarness({
    initialList: { ids: cases.map((c) => c.id), byId, phase: 'ready' },
    initialStatus,
    bindings,
  });

  h.statusStore.set(nextStatus);
  assert.equal(h.getNotice().sequence, 0, 'Non-completed or missing turn/end outcomes must never notify');
  assert.equal(h.getNotice().text, null);
  h.dispose();
});

test('Web client excludes sidechat, subagent, child, blank, unlisted sessions while allowing forked and rewind root sessions', () => {
  const bindings = new Map();
  const subagentAddresses = new Map([['sess-sub-addr', { parentSessionId: 'sess-root', childSessionId: 'sess-sub-addr' }]]);

  const excludedIds = [
    'sess-side',
    'sess-sub-origin',
    'sess-child',
    'sess-blank',
    'sess-sub-addr',
    'sess-sub-snap',
    'sess-unlisted',
  ];

  const eligibleIds = [
    'sess-fork-new',
    'sess-fork-historical',
    'sess-rewind',
  ];

  let seq = 10;
  for (const id of [...excludedIds, ...eligibleIds]) {
    bindings.set(
      id,
      makeBinding({
        subagent: id === 'sess-sub-snap' ? { address: { childSessionId: id } } : null,
        entries: [],
      }),
    );
  }

  const byId = {
    'sess-side': { id: 'sess-side', displayTitle: 'Side', origin: 'side', parentId: 'sess-root', running: true, blank: false },
    'sess-sub-origin': { id: 'sess-sub-origin', displayTitle: 'Sub', origin: 'subagent', parentId: 'sess-root', running: true, blank: false },
    'sess-child': { id: 'sess-child', displayTitle: 'Child', parentId: 'sess-root', running: true, blank: false },
    'sess-blank': { id: 'sess-blank', displayTitle: 'Blank', running: true, blank: true },
    'sess-sub-addr': { id: 'sess-sub-addr', displayTitle: 'SubAddr', running: true, blank: false },
    'sess-sub-snap': { id: 'sess-sub-snap', displayTitle: 'SubSnap', running: true, blank: false },
    'sess-unlisted': { id: 'sess-unlisted', displayTitle: 'Unlisted', running: true, blank: false },
    'sess-fork-new': { id: 'sess-fork-new', displayTitle: 'Forked task', isSeeded: true, running: true, blank: false },
    'sess-fork-historical': { id: 'sess-fork-historical', displayTitle: 'Historical fork', isSeeded: true, parentId: 'sess-root', running: true, blank: false },
    'sess-rewind': { id: 'sess-rewind', displayTitle: 'Rewound task', origin: 'rewind', parentId: 'sess-archived', running: true, blank: false },
  };

  const listedIds = Object.keys(byId).filter((id) => id !== 'sess-unlisted');
  const initialStatus = new Map(Object.keys(byId).map((id) => [id, { running: true, completionUnread: false, completionFailed: false }]));

  const h = createClientHarness({
    initialList: { ids: listedIds, byId, phase: 'ready' },
    initialStatus,
    bindings,
    subagentAddresses,
  });

  // Complete all excluded sessions -> zero notifications
  for (const id of excludedIds) {
    bindings.get(id).setEntries([turnEndEntry('completed', { seq: seq++, turn: 1 })]);
  }
  const afterExcluded = new Map(initialStatus);
  for (const id of excludedIds) {
    afterExcluded.set(id, { running: false, completionUnread: true, completionFailed: false });
  }
  h.statusStore.set(afterExcluded);
  assert.equal(h.getNotice().sequence, 0, 'Excluded sessions must never notify');

  // Complete each eligible forked / rewind root session -> notifies
  const expectedTitles = ['Forked task', 'Historical fork', 'Rewound task'];
  let count = 0;
  for (let i = 0; i < eligibleIds.length; i++) {
    const id = eligibleIds[i];
    bindings.get(id).setEntries([turnEndEntry('completed', { seq: seq++, turn: 1 })]);
    const next = new Map(h.statusStore.getSnapshot());
    next.set(id, { running: false, completionUnread: true, completionFailed: false });
    h.statusStore.set(next);
    count += 1;
    assert.equal(h.getNotice().sequence, count);
    assert.equal(h.getNotice().text, `Task completed: ${expectedTitles[i]}`);
  }

  h.dispose();
});

test('Web client deduplicates strictly by durable turn/end identity', () => {
  const rootBinding = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialList: {
      ids: ['sess-1'],
      byId: { 'sess-1': { id: 'sess-1', displayTitle: 'Build app', running: true, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-1', { running: true, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map([['sess-1', rootBinding]]),
  });

  // Turn 1 (seq: 10) completes -> notifies
  rootBinding.setEntries([turnEndEntry('completed', { seq: 10, turn: 1 })]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 1);

  // Flicker running true -> false with the SAME durable turn/end seq: 10 -> deduped
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: true, completionFailed: false }]]));
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 1);

  // Immediate Turn 2 (seq: 25) completes -> notifies (not blocked by a time window)
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
  rootBinding.setEntries([
    turnEndEntry('completed', { seq: 10, turn: 1 }),
    turnEndEntry('completed', { seq: 25, turn: 2 }),
  ]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 2);

  h.dispose();
});

test('Web client retains background running sessions, toasts on completed turn/end (sync or async), and releases', async () => {
  const bgBinding = makeBinding({
    entries: [turnEndEntry('completed', { seq: 5, turn: 1 })],
  });
  const bgLateBinding = makeBinding({ entries: [] });

  const h = createClientHarness({
    initialList: {
      ids: ['sess-bg', 'sess-bg-late'],
      byId: {
        'sess-bg': { id: 'sess-bg', displayTitle: 'Background build', running: false, blank: false },
        'sess-bg-late': { id: 'sess-bg-late', displayTitle: 'Async stream task', running: false, blank: false },
      },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-bg', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-late', { running: false, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map(), // Neither session is retained by mainView
    retainableBindings: new Map([
      ['sess-bg', bgBinding],
      ['sess-bg-late', bgLateBinding],
    ]),
    retainReadyAsync: true,
  });

  // Not retained while idle
  assert.equal(h.retainCalls.length, 0);

  // 1) sess-bg starts running in background -> retained with plugin source (not mainView)
  h.statusStore.set(new Map([
    ['sess-bg', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-late', { running: false, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.retainCalls.length, 1);
  assert.equal(h.retainCalls[0].id, 'sess-bg');
  assert.equal(h.retainCalls[0].options?.source, SETTINGS_NAMESPACE);

  // Wait for async retain.ready to seed prior turn/end (seq: 5)
  await Promise.resolve();
  await Promise.resolve();

  // Turn 2 completes on background session -> shows Toast and releases retention
  bgBinding.setEntries([
    turnEndEntry('completed', { seq: 5, turn: 1 }),
    turnEndEntry('completed', { seq: 14, turn: 2 }),
  ]);
  h.statusStore.set(new Map([
    ['sess-bg', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-late', { running: false, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.getNotice().sequence, 1);
  assert.equal(h.getNotice().text, 'Task completed: Background build');
  assert.deepEqual(h.releaseCalls, ['sess-bg']);
  assert.equal(h.activeRetentions.size, 0);

  // 2) sess-bg-late starts running, then running -> false arrives BEFORE turn/end arrives on eventSource
  h.statusStore.set(new Map([
    ['sess-bg', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-late', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.retainCalls.length, 2);
  assert.equal(h.retainCalls[1].id, 'sess-bg-late');

  h.statusStore.set(new Map([
    ['sess-bg', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-late', { running: false, completionUnread: true, completionFailed: false }],
  ]));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.getNotice().sequence, 1, 'Must wait for turn/end before toasting');
  assert.equal(h.activeRetentions.has('sess-bg-late'), true);

  // Late turn/end arrives on retained eventSource -> toasts and releases
  bgLateBinding.setEntries([turnEndEntry('completed', { seq: 21, turn: 1 })]);
  assert.equal(h.getNotice().sequence, 2);
  assert.equal(h.getNotice().text, 'Task completed: Async stream task');
  assert.deepEqual(h.releaseCalls, ['sess-bg', 'sess-bg-late']);
  assert.equal(h.activeRetentions.size, 0);

  h.dispose();
});

test('Web client background retention skips aborted, failed, replayed, and subagent sessions and always releases', async () => {
  const abortedBinding = makeBinding({ entries: [] });
  const errorBinding = makeBinding({ entries: [] });
  const replayedBinding = makeBinding({ entries: [] });
  const subagentBinding = makeBinding({
    subagent: { address: { parentSessionId: 'sess-root', childSessionId: 'sess-bg-sub' } },
    entries: [turnEndEntry('completed', { seq: 30, turn: 1 })],
  });

  const h = createClientHarness({
    initialList: {
      ids: ['sess-bg-abort', 'sess-bg-err', 'sess-bg-replay', 'sess-bg-sub', 'sess-bg-side'],
      byId: {
        'sess-bg-abort': { id: 'sess-bg-abort', displayTitle: 'Aborted bg', running: false, blank: false },
        'sess-bg-err': { id: 'sess-bg-err', displayTitle: 'Errored bg', running: false, blank: false },
        'sess-bg-replay': { id: 'sess-bg-replay', displayTitle: 'Replayed bg', running: false, blank: false },
        'sess-bg-sub': { id: 'sess-bg-sub', displayTitle: 'Late subagent', running: false, blank: false },
        'sess-bg-side': { id: 'sess-bg-side', displayTitle: 'Side bg', origin: 'side', parentId: 'sess-root', running: false, blank: false },
      },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-bg-abort', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-err', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-replay', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-sub', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-side', { running: false, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map(),
    retainableBindings: new Map([
      ['sess-bg-abort', abortedBinding],
      ['sess-bg-err', errorBinding],
      ['sess-bg-replay', replayedBinding],
      ['sess-bg-sub', subagentBinding],
    ]),
    retainReadyAsync: true,
  });

  // Start all running -> side chat must NOT even be retained
  h.statusStore.set(new Map([
    ['sess-bg-abort', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-err', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-replay', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-sub', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-side', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  assert.deepEqual(
    h.retainCalls.map((c) => c.id),
    ['sess-bg-abort', 'sess-bg-err', 'sess-bg-replay', 'sess-bg-sub'],
  );

  // Once retain.ready resolves, sess-bg-sub is detected as subagent and released immediately
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(h.releaseCalls.includes('sess-bg-sub'));

  // Populate non-completed / replayed turn/end events and end running
  abortedBinding.setEntries([turnEndEntry('aborted', { seq: 31, turn: 1 })]);
  errorBinding.setEntries([turnEndEntry('error', { seq: 32, turn: 1 })]);
  replayedBinding.setEntries([turnEndEntry('completed', { seq: 33, turn: 1, extraEvent: { replayed: true } })]);

  h.statusStore.set(new Map([
    ['sess-bg-abort', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-err', { running: false, completionUnread: true, completionFailed: true }],
    ['sess-bg-replay', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-sub', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-side', { running: false, completionUnread: true, completionFailed: false }],
  ]));

  assert.equal(h.getNotice().sequence, 0, 'Non-completed, replayed, side, and subagent background sessions must never toast');
  assert.equal(h.activeRetentions.size, 0, 'All retained background references must be released');

  h.dispose();
});

test('Web settings via configForms.whileServed render official Switch rows, enable/disable Toast, and gate browser Notification', async () => {
  const browserCalls = [];
  let requestPermissionCalls = 0;

  class FakeNotification {
    static permission = 'default';
    static async requestPermission() {
      requestPermissionCalls += 1;
      FakeNotification.permission = 'granted';
      return 'granted';
    }
    constructor(title, opts) {
      browserCalls.push({ title, opts });
    }
  }

  const binding1 = makeBinding({ entries: [] });
  const binding2 = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialSettings: { webEnabled: false, browserNotification: true, osEnabled: true },
    initialList: {
      ids: ['sess-1'],
      byId: { 'sess-1': { id: 'sess-1', displayTitle: 'Deploy', running: true, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-1', { running: true, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map([['sess-1', binding1], ['sess-2', binding2]]),
    NotificationMock: FakeNotification,
  });

  // Settings slot is mounted under settings.general.group.notifications.item when served
  assert.ok(h.getSettingsSlot(), 'settings slot should be registered when served');
  assert.equal(h.getSettingsSlot().options.name, 'settings.general.group.notifications.item');
  h.setServed(false);
  assert.equal(h.getSettingsSlot(), undefined, 'settings slot should unmount when not served');
  h.setServed(true);
  assert.ok(h.getSettingsSlot(), 'settings slot should remount when served again');

  // Verify official Switch primitives contract (3 single switches, no redundant permission button)
  const settingsSlot = h.getSettingsSlot();
  const settingsFace = settingsSlot.options.inject();
  const renderedRows = settingsSlot.Component({
    useSettings: (sel) => sel(settingsFace.hooks.settings.getSnapshot()),
    useMutation: (sel) => sel(settingsFace.hooks.mutation.getSnapshot()),
    setField: settingsFace.setField,
    requestBrowserPermission: settingsFace.requestBrowserPermission,
    t: (k) => k,
  });
  const switches = collectElements(renderedRows, (el) => el.type === h.primitives.Switch);
  assert.equal(switches.length, 3, 'Should render 3 Switch controls for webEnabled, browserNotification, osEnabled');
  assert.equal(switches[0].props.checked, false);
  assert.equal(switches[1].props.checked, false, 'Browser switch appears unchecked until browser permission is granted');
  assert.equal(switches[2].props.checked, true);
  for (const sw of switches) {
    assert.equal(typeof sw.props.label, 'string');
    assert.equal(typeof sw.props.onChange, 'function');
  }
  const buttons = collectElements(renderedRows, (el) => el.type === h.primitives.Button);
  assert.equal(buttons.length, 0, 'Must not render a redundant Allow notifications button');

  // Permission must NEVER be requested automatically on mount
  assert.equal(requestPermissionCalls, 0);

  // With webEnabled: false, completion produces NO toast and NO browser notification
  binding1.setEntries([turnEndEntry('completed', { seq: 1, turn: 1 })]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 0);
  assert.equal(browserCalls.length, 0);
  assert.equal(requestPermissionCalls, 0);

  // Enable webEnabled through settings UI face (persists via form.set)
  const saved = await settingsFace.setField('webEnabled', true);
  assert.equal(saved, true);
  assert.deepEqual(h.formSetCalls[0], { field: 'webEnabled', value: true });

  // Completion with permission still 'default': Toast shows, browser Notification does NOT fire or request permission
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
  binding1.setEntries([
    turnEndEntry('completed', { seq: 1, turn: 1 }),
    turnEndEntry('completed', { seq: 2, turn: 2 }),
  ]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().text, 'Task completed: Deploy');
  assert.equal(browserCalls.length, 0);
  assert.equal(requestPermissionCalls, 0);

  // Explicit permission request from settings UI
  const perm = await settingsFace.requestBrowserPermission();
  assert.equal(perm, 'granted');
  assert.equal(requestPermissionCalls, 1);

  // Next completion with permission === 'granted' and browserNotification === true fires BOTH Toast and Notification
  h.listStore.set({
    ids: ['sess-1', 'sess-2'],
    byId: {
      'sess-1': { id: 'sess-1', displayTitle: 'Deploy', running: false, blank: false },
      'sess-2': { id: 'sess-2', displayTitle: 'Release v2', running: true, blank: false },
    },
    phase: 'ready',
  });
  h.statusStore.set(new Map([
    ['sess-1', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-2', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  binding2.setEntries([turnEndEntry('completed', { seq: 3, turn: 1 })]);
  h.statusStore.set(new Map([
    ['sess-1', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-2', { running: false, completionUnread: true, completionFailed: false }],
  ]));
  assert.equal(h.getNotice().text, 'Task completed: Release v2');
  assert.equal(browserCalls.length, 1);
  assert.equal(browserCalls[0].title, 'Release v2');

  // Persisting browserNotification and osEnabled through settings UI updates form state
  assert.equal(await settingsFace.setField('browserNotification', false), true);
  assert.equal(await settingsFace.setField('osEnabled', false), true);
  assert.deepEqual(h.formSetCalls.slice(1), [
    { field: 'browserNotification', value: false },
    { field: 'osEnabled', value: false },
  ]);
  assert.deepEqual(h.formStore.getSnapshot().value, {
    webEnabled: true,
    browserNotification: false,
    osEnabled: false,
  });

  h.dispose();
});

test('Web settings: silent save on success, error toast on failure, and single-Switch browser permission flow', async () => {
  // 1) Silent save on success
  let permissionOutcome = 'denied';
  let requestCalls = 0;
  class PermissionMock {
    static permission = 'default';
    static async requestPermission() {
      requestCalls += 1;
      PermissionMock.permission = permissionOutcome;
      return permissionOutcome;
    }
  }

  const h = createClientHarness({
    initialSettings: { webEnabled: true, browserNotification: false, osEnabled: true },
    NotificationMock: PermissionMock,
  });

  const settingsSlot = h.getSettingsSlot();
  const settingsFace = settingsSlot.options.inject();
  assert.equal(await settingsFace.setField('osEnabled', false), true);
  assert.equal(h.getNotice().sequence, 0, 'Successful settings save must be silent (no toast)');

  // 2) Toggling Browser notifications from default -> denied does NOT persist browserNotification: true
  const renderRows = () => settingsSlot.Component({
    useSettings: (sel) => sel(settingsFace.hooks.settings.getSnapshot()),
    useMutation: (sel) => sel(settingsFace.hooks.mutation.getSnapshot()),
    setField: settingsFace.setField,
    requestBrowserPermission: settingsFace.requestBrowserPermission,
    t: (k) => k,
  });
  const rowsDefault = renderRows();
  const browserSwitchDefault = collectElements(rowsDefault, (el) => el.type === h.primitives.Switch)[1];
  assert.equal(browserSwitchDefault.props.disabled, false);
  browserSwitchDefault.props.onChange(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(requestCalls, 1);
  assert.equal(h.formSetCalls.filter((c) => c.field === 'browserNotification').length, 0);

  // 3) Denied state disables the Browser notifications switch and shows caption
  const rowsDenied = renderRows();
  const browserSwitchDenied = collectElements(rowsDenied, (el) => el.type === h.primitives.Switch)[1];
  assert.equal(browserSwitchDenied.props.disabled, true);
  assert.equal(browserSwitchDenied.props.checked, false);
  const captionsDenied = collectElements(rowsDenied, (el) => el.props?.className === 'dsh-tcn-caption');
  assert.equal(captionsDenied.length, 1);
  assert.deepEqual(captionsDenied[0].children, ['browser.permissionDenied']);

  // 4) Default -> granted persists browserNotification: true
  PermissionMock.permission = 'default';
  permissionOutcome = 'granted';
  const rowsDefaultAgain = renderRows();
  const browserSwitchGrant = collectElements(rowsDefaultAgain, (el) => el.type === h.primitives.Switch)[1];
  browserSwitchGrant.props.onChange(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(requestCalls, 2);
  assert.deepEqual(
    h.formSetCalls.filter((c) => c.field === 'browserNotification'),
    [{ field: 'browserNotification', value: true }],
  );
  assert.equal(h.getNotice().sequence, 0, 'Silent save after granting permission');
  h.dispose();

  // 5) Unsupported browser disables switch and shows unsupported caption
  const hUnsupported = createClientHarness({
    initialSettings: { webEnabled: true, browserNotification: false, osEnabled: true },
    NotificationMock: undefined,
  });
  const unsupSlot = hUnsupported.getSettingsSlot();
  const unsupFace = unsupSlot.options.inject();
  const rowsUnsup = unsupSlot.Component({
    useSettings: (sel) => sel(unsupFace.hooks.settings.getSnapshot()),
    useMutation: (sel) => sel(unsupFace.hooks.mutation.getSnapshot()),
    setField: unsupFace.setField,
    requestBrowserPermission: unsupFace.requestBrowserPermission,
    t: (k) => k,
  });
  const browserSwitchUnsup = collectElements(rowsUnsup, (el) => el.type === hUnsupported.primitives.Switch)[1];
  assert.equal(browserSwitchUnsup.props.disabled, true);
  const captionsUnsup = collectElements(rowsUnsup, (el) => el.props?.className === 'dsh-tcn-caption');
  assert.equal(captionsUnsup.length, 1);
  assert.deepEqual(captionsUnsup[0].children, ['browser.unsupported']);
  hUnsupported.dispose();

  // 6) Failed save shows error Toast with warning icon (no View action)
  const hFail = createClientHarness({
    formSetResult: false,
    activeLocale: 'zh',
  });
  const failFace = hFail.getSettingsSlot().options.inject();
  assert.equal(await failFace.setField('webEnabled', false), false);
  assert.equal(hFail.getNotice().sequence, 1);
  assert.equal(hFail.getNotice().tone, 'error');
  assert.equal(hFail.getNotice().text, '通知设置保存失败，请重试。');
  assert.equal(hFail.getNotice().sessionId, null);

  const failToastSlot = hFail.getToastSlot();
  const failToastFace = failToastSlot.options.inject();
  const renderedFailToast = failToastSlot.Component({
    useNotice: (sel) => sel(failToastFace.hooks.notice.getSnapshot()),
    dismiss: failToastFace.dismiss,
    openSession: failToastFace.openSession,
    canOpenSession: failToastFace.canOpenSession,
    t: (k) => hFail.localeRegistry.get(hFail.clientMod.LOCALE_NAMESPACE).zh[k] ?? k,
  });
  assert.equal(renderedFailToast.type, hFail.primitives.Toast);
  assert.equal(renderedFailToast.props.tone, undefined);
  assert.equal(renderedFailToast.props.icon?.type, hFail.primitives.IconWarningOutlineRegular);
  assert.equal(renderedFailToast.props.actions, undefined);
  hFail.dispose();
});

test('Completion Toast View action and Browser Notification onclick open target session and respect i18n', () => {
  const createdNotifications = [];
  class ClickableNotification {
    static permission = 'granted';
    constructor(title, opts) {
      this.title = title;
      this.opts = opts;
      this.closed = false;
      this.onclick = null;
      createdNotifications.push(this);
    }
    close() {
      this.closed = true;
    }
  }

  const binding = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialSettings: { webEnabled: true, browserNotification: true, osEnabled: true },
    initialList: {
      ids: ['sess-bg-42'],
      byId: { 'sess-bg-42': { id: 'sess-bg-42', displayTitle: '生成发布说明', running: true, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-bg-42', { running: true, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map([['sess-bg-42', binding]]),
    NotificationMock: ClickableNotification,
    activeLocale: 'zh',
  });

  binding.setEntries([turnEndEntry('completed', { seq: 9, turn: 1 })]);
  h.statusStore.set(new Map([
    ['sess-bg-42', { running: false, completionUnread: true, completionFailed: false }],
  ]));

  // Verify Chinese Toast copy + View action
  const notice = h.getNotice();
  assert.equal(notice.text, '任务已完成：生成发布说明');
  assert.equal(notice.sessionId, 'sess-bg-42');

  const toastSlot = h.getToastSlot();
  const toastFace = toastSlot.options.inject();
  const zhDict = h.localeRegistry.get(h.clientMod.LOCALE_NAMESPACE).zh;
  const renderedToast = toastSlot.Component({
    useNotice: (sel) => sel(toastFace.hooks.notice.getSnapshot()),
    dismiss: toastFace.dismiss,
    openSession: toastFace.openSession,
    canOpenSession: toastFace.canOpenSession,
    t: (k) => zhDict[k] ?? k,
  });
  assert.equal(renderedToast.type, h.primitives.Toast);
  assert.equal(renderedToast.props.tone, 'success');
  assert.equal(renderedToast.props.actions.length, 1);
  assert.equal(renderedToast.props.actions[0].label, '查看');

  // Clicking Toast "查看" dismisses the toast and navigates to sess-bg-42
  renderedToast.props.actions[0].onClick();
  assert.deepEqual(h.openSessionCalls, ['sess-bg-42']);
  assert.equal(h.getNotice().text, null);

  // Verify Browser Notification copy and onclick focuses window, opens session, and closes notification
  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0].title, '生成发布说明');
  assert.equal(createdNotifications[0].opts.body, '当前任务已完成。');
  assert.equal(typeof createdNotifications[0].onclick, 'function');

  createdNotifications[0].onclick();
  assert.equal(h.getWindowFocusCalls(), 1);
  assert.deepEqual(h.openSessionCalls, ['sess-bg-42', 'sess-bg-42']);
  assert.equal(createdNotifications[0].closed, true);

  // Verify full zh/en locale key parity and absence of internal jargon
  const locales = h.localeRegistry.get(h.clientMod.LOCALE_NAMESPACE);
  assert.deepEqual(Object.keys(locales.zh).sort(), Object.keys(locales.en).sort());
  for (const [key, value] of Object.entries(locales.zh)) {
    assert.equal(/\b(Host|macOS|Linux|Web)\b/i.test(value), false, `zh["${key}"] should not contain technical jargon: ${value}`);
  }
  for (const [key, value] of Object.entries(locales.en)) {
    assert.equal(/\b(Host|macOS|Linux|Web)\b/i.test(value), false, `en["${key}"] should not contain technical jargon: ${value}`);
  }

  h.dispose();
});

// ============================================================================
// 3. Host OS notification tests (independent osEnabled, filtering, dedupe)
// ============================================================================

test('Host notifies on ordinary root completed turn and dynamically respects independent volatile osEnabled', () => {
  let osEnabledValue = true;
  const h = createHostHarness({
    webEnabled: { get: () => false },
    osEnabled: { get: () => osEnabledValue },
  });
  const root = makeSession('sess-root', '/tmp/my-project');

  h.emit(root, userMsg('Run tests\nand check lint', { turnId: 't-1' }));
  h.emit(root, assistantMsg('Intermediate reply'));
  h.emit(root, assistantMsg('All 12 tests passed.\nNo warnings.'));
  h.emit(root, turnEnd('completed', { turnId: 't-1' }));

  assert.equal(h.notifications.length, 1);
  assert.deepEqual(h.notifications[0], {
    sessionId: 'sess-root',
    turnId: 't-1',
    cwd: '/tmp/my-project',
    title: 'DSH Task Completed',
    subtitle: 'my-project',
    body: 'All 12 tests passed. No warnings.',
  });

  // Live toggle osEnabled -> false disables Host OS notifications immediately
  osEnabledValue = false;
  h.runCompletedTurn(root, { turnId: 't-2' });
  assert.equal(h.notifications.length, 1);

  // Live toggle osEnabled -> true re-enables Host OS notifications immediately
  osEnabledValue = true;
  h.runCompletedTurn(root, { turnId: 't-3' });
  assert.equal(h.notifications.length, 2);

  h.dispose();
});

test('Host osEnabled is independent and ignores nonexistent config.enabled', () => {
  const hIgnoredEnabled = createHostHarness({ enabled: false, osEnabled: true });
  hIgnoredEnabled.runCompletedTurn(makeSession('s-indep', '/tmp/p'), { turnId: 't-1' });
  assert.equal(hIgnoredEnabled.notifications.length, 1, 'nonexistent config.enabled must not gate osEnabled');
  hIgnoredEnabled.dispose();

  const hOsDisabled = createHostHarness({ osEnabled: false });
  hOsDisabled.runCompletedTurn(makeSession('s-off', '/tmp/p'), { turnId: 't-1' });
  assert.equal(hOsDisabled.notifications.length, 0);
  hOsDisabled.dispose();

  const h = createHostHarness();
  const root = makeSession('s-dispose', '/tmp/p');
  h.runCompletedTurn(root, { turnId: 't-before' });
  assert.equal(h.notifications.length, 1);

  h.dispose();
  h.runCompletedTurn(root, { turnId: 't-after' });
  assert.equal(h.notifications.length, 1);
});

test('Host skips side, subagent, child, ephemeral sessions while allowing forked and rewind root sessions', () => {
  const h = createHostHarness();
  const skippedSessions = [
    makeSession('s-side-str', '/tmp/p', { origin: 'side', parentSession: 'sess-root' }),
    makeSession('s-side-obj', '/tmp/p', { origin: { kind: 'side' } }),
    makeSession('s-sub-str', '/tmp/p', { origin: 'subagent', parentSession: 'sess-root', delegationDepth: 1 }),
    makeSession('s-sub-obj', '/tmp/p', { origin: { kind: 'subagent' } }),
    makeSession('s-sub-depth', '/tmp/p', { delegationDepth: 1 }),
    makeSession('s-child-0', '/tmp/p', { parentSession: 'sess-root' }),
    makeSession('s-child-1', '/tmp/p', { parentSessionId: 'sess-root' }),
    makeSession('s-child-2', '/tmp/p', { origin: { kind: 'user', parentSessionId: 'sess-root' } }),
    makeSession('s-ephemeral', '/tmp/p', { ephemeral: true }),
    { id: '', header: { cwd: '/tmp/p' } },
  ];

  for (const s of skippedSessions) {
    assert.equal(isOrdinaryRootSession(s), false, `Expected ${s.id || '<empty>'} to be excluded`);
    h.runCompletedTurn(s);
  }
  assert.equal(h.notifications.length, 0);

  const eligibleSessions = [
    makeSession('s-root-user', '/tmp/p', { origin: { kind: 'user' } }),
    makeSession('s-fork-new', '/tmp/p', { isSeeded: true }),
    makeSession('s-fork-historical', '/tmp/p', { isSeeded: true, parentSession: 'sess-root' }),
    makeSession('s-rewind', '/tmp/p', { origin: 'rewind', isSeeded: true, parentSession: 'sess-archived' }),
  ];

  for (const s of eligibleSessions) {
    assert.equal(isOrdinaryRootSession(s), true, `Expected ${s.id} to be eligible`);
    h.runCompletedTurn(s);
  }
  assert.equal(h.notifications.length, eligibleSessions.length);

  h.dispose();
});

test('Host skips error, aborted, max-tokens, interrupted, blocked, forked, replayed, and non-user turns', () => {
  const h = createHostHarness();
  const root = makeSession('sess-skip', '/tmp/p');

  for (const reasonKind of ['error', 'failed', 'cancelled', 'canceled', 'aborted', 'interrupted', 'max-tokens', 'blocked', 'forked', 'timeout']) {
    h.emit(root, userMsg(`Attempt ${reasonKind}`));
    h.emit(root, assistantMsg('Partial output'));
    h.emit(root, turnEnd(reasonKind));
  }

  assert.equal(isCompletedTurnEnd(turnEnd('completed', { error: { message: 'boom' } })), false);
  h.emit(root, userMsg('With error flag'));
  h.emit(root, turnEnd('completed', { error: true }));

  h.emit(root, userMsg('Error event during turn'));
  h.emit(root, { type: 'turn/error', data: { message: 'network error' } });
  h.emit(root, turnEnd('completed'));

  h.emit(root, userMsg('Cancel event during turn'));
  h.emit(root, { type: 'turn/cancelled', data: {} });
  h.emit(root, turnEnd('completed'));

  h.emit(root, userMsg('Auto resume', { source: { kind: 'plugin' } }));
  h.emit(root, assistantMsg('Resumed'));
  h.emit(root, turnEnd('completed'));

  h.emit(root, turnEnd('completed'));

  h.emit(root, { ...userMsg('Replayed'), replayed: true });
  h.emit(root, { ...turnEnd('completed'), replayed: true });
  h.emit({ ...root, replaying: true }, userMsg('During replay'));
  h.emit({ ...root, replaying: true }, turnEnd('completed'));

  assert.equal(h.notifications.length, 0);
  h.dispose();
});

test('Host dedupes duplicate turn/end events by seq, eventId, turnId, and time window', () => {
  let clock = 10_000;
  const h = createHostHarness({ dedupeWindowMs: 2000, now: () => clock });
  const root = makeSession('sess-dedupe', '/tmp/p');

  h.emit(root, userMsg('Task 1', { turnId: 'turn-1' }));
  h.emit(root, assistantMsg('Done 1'));
  h.emit(root, turnEnd('completed', { turnId: 'turn-1' }, { id: 'evt-1' }));
  h.emit(root, turnEnd('completed', { turnId: 'turn-1' }, { id: 'evt-2' }));
  assert.equal(h.notifications.length, 1);

  h.runCompletedTurn(root, { userText: 'Task 1', assistantText: 'Done 1', turnId: 'turn-1', eventId: 'evt-3' });
  assert.equal(h.notifications.length, 1);

  h.runCompletedTurn(root, { userText: 'Task 2', assistantText: 'Done 2', eventId: 'evt-1' });
  assert.equal(h.notifications.length, 1);

  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  assert.equal(h.notifications.length, 2);

  clock += 2500;
  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  assert.equal(h.notifications.length, 3);

  h.runCompletedTurn(root, { userText: 'Task 4', assistantText: 'Done 4', seq: 40 });
  h.runCompletedTurn(root, { userText: 'Task 4 dup', assistantText: 'Done 4 dup', seq: 40 });
  assert.equal(h.notifications.length, 4);

  h.dispose();
});

test('OS notification delivery uses osascript on macOS, notify-send on Linux, and fails safely', () => {
  const calls = [];
  const fakeExecFile = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { unref() {} };
  };

  const payload = {
    title: 'DSH "Done"',
    subtitle: 'repo',
    body: 'Finished "task" safely',
  };

  assert.equal(
    deliverOsNotification(payload, { platform: 'darwin', sound: 'Glass', execFile: fakeExecFile }),
    true,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'osascript');
  assert.equal(calls[0].args[0], '-e');
  assert.match(calls[0].args[1], /on run argv/);
  assert.match(calls[0].args[1], /sound name \(item 4 of argv\)/);
  assert.deepEqual(calls[0].args.slice(2), ['--', 'Finished "task" safely', 'DSH "Done"', 'repo', 'Glass']);

  assert.equal(
    deliverOsNotification(payload, { platform: 'linux', execFile: fakeExecFile }),
    true,
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].cmd, 'notify-send');
  assert.deepEqual(calls[1].args, ['DSH "Done" — repo', 'Finished "task" safely']);

  assert.equal(
    deliverOsNotification(payload, { platform: 'win32', execFile: fakeExecFile }),
    false,
  );

  const hThrow = createHostHarness({
    notify() {
      throw new Error('notifier unavailable');
    },
  });
  assert.doesNotThrow(() => {
    hThrow.runCompletedTurn(makeSession('sess-err', '/tmp/p'));
  });
  hThrow.dispose();
});

// ============================================================================
// 4. Profile bundle and patch wiring tests (no double mounting)
// ============================================================================

test('registered as an installable bundle in profiles/web without double mounting in cordis.patch.yml', async () => {
  const webProfileDir = resolve(REPO_ROOT, 'profiles/web');

  const pkg = JSON.parse(readFileSync(resolve(webProfileDir, 'package.json'), 'utf8'));
  assert.equal(
    pkg.dependencies?.['dsh-plugin-task-completion-notify'],
    'file:../../plugins/task-completion-notify',
  );
  assert.ok(Array.isArray(pkg.dsh?.profile?.bundles));
  assert.ok(pkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-base'));
  assert.ok(pkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-web-app'));
  assert.ok(pkg.dsh.profile.bundles.includes('dsh-plugin-task-completion-notify'));

  const cordisPatch = readFileSync(resolve(webProfileDir, 'cordis.patch.yml'), 'utf8');
  assert.doesNotMatch(
    cordisPatch,
    /task-completion-notify/,
    'profiles/web/cordis.patch.yml must not manually insert task-completion-notify (mounted via bundle patch)',
  );

  const bundleDir = resolve(webProfileDir, '../../plugins/task-completion-notify');
  const pluginPkg = JSON.parse(readFileSync(resolve(bundleDir, 'package.json'), 'utf8'));
  assert.equal(pluginPkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pluginPkg.exports?.['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pluginPkg.dsh?.client?.platform, 'web');
  assert.ok(existsSync(resolve(bundleDir, pluginPkg.exports['./client'])));
  assert.ok(existsSync(resolve(bundleDir, pluginPkg.exports['./cordis.patch.yml'])));

  const loaded = await import(pathToFileURL(resolve(bundleDir, pluginPkg.main)).href);
  assert.equal(loaded.name, 'task-completion-notify');
  assert.deepEqual(loaded.inject, ['sessions']);
  assert.equal(typeof loaded.Config, 'function');
  assert.equal(typeof loaded.apply, 'function');

  // Cordis may invoke apply with undefined or null config when omitted
  const listeners = [];
  const ctx = {
    sessions: {},
    on(eventName, fn) {
      if (eventName === 'session/event') listeners.push(fn);
    },
    effect() {},
  };
  assert.doesNotThrow(() => loaded.apply(ctx));
  assert.doesNotThrow(() => loaded.apply(ctx, null));
  assert.equal(listeners.length, 2);
});
