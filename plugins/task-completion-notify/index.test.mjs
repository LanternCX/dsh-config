import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

import {
  name,
  inject,
  Config,
  DEFAULT_POLICY,
  DEFAULT_SETTINGS,
  NOTIFICATION_POLICIES,
  SETTINGS_NAMESPACE,
  API_CAPABILITIES_PATH,
  API_SEND_PATH,
  normalizePolicy,
  createConfigSchema,
  createHostDispatcher,
  createRouteHandlers,
  apply,
} from './index.mjs';
import {
  MACOS_NOTIFIER_BUNDLE_ID,
  MACOS_NOTIFIER_PROVIDER_ID,
  buildMacOsNotifierArgs,
  buildOsascriptArgs,
  clearMacOsDeliveredNotifications,
  ensureMacOsNotifierReady,
  getMacOsBundlePaths,
  getMacOsSourcePaths,
  probeMacOsProviders,
  renderMacOsInfoPlist,
  sendMacOsNotification,
} from './native/adapters/macos.mjs';
import {
  WINDOWS_PLUGIN_AUMID,
  WINDOWS_TOAST_PROVIDER_ID,
  buildWindowsPowerShellInvocation,
  buildWindowsRegistrationInvocation,
  ensureWindowsNotifierReady,
  getWindowsScriptPaths,
  probeWindowsProviders,
  resolveWindowsShortcutIcon,
  resolveWindowsToastIcon,
  sendWindowsNotification,
} from './native/adapters/windows.mjs';
import { probeHostCapabilities, resolveDshIconPath, toPublicCapabilities } from './native/capabilities.mjs';

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(PLUGIN_DIR, '../..');

// Extract only the needed @deepseek-ai packages from an installed DSH app.asar
// into an isolated temp directory (cleaned up automatically on test completion).
let extractedDshTempDir = null;
let cachedDshPackagesDir;

function findInstalledDshAsar() {
  const home = process.env.HOME || process.env.USERPROFILE || homedir();
  const localAppData = process.env.LOCALAPPDATA || (home ? join(home, 'AppData', 'Local') : '');
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const candidates = [];

  if (process.env.DSH_APP_PATH) {
    const base = process.env.DSH_APP_PATH.replace(/[\\/]+$/, '');
    candidates.push(join(base, 'Contents', 'Resources', 'app.asar'));
    candidates.push(join(base, 'resources', 'app.asar'));
  }
  candidates.push('/Applications/DeepSeek Harness.app/Contents/Resources/app.asar');
  if (home) {
    candidates.push(join(home, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'app.asar'));
  }
  if (localAppData) {
    candidates.push(join(localAppData, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar'));
  }
  candidates.push(join(programFiles, 'DeepSeek Harness', 'resources', 'app.asar'));

  return candidates.find((p) => existsSync(p)) || null;
}

function extractAsarSubtree(fd, baseOffset, node, destDir) {
  if (node?.files) {
    mkdirSync(destDir, { recursive: true });
    for (const [entryName, child] of Object.entries(node.files)) {
      extractAsarSubtree(fd, baseOffset, child, join(destDir, entryName));
    }
    return;
  }
  if (node && typeof node.size === 'number' && node.offset !== undefined) {
    mkdirSync(dirname(destDir), { recursive: true });
    const buf = Buffer.alloc(node.size);
    if (node.size > 0) {
      readSync(fd, buf, 0, node.size, baseOffset + Number(node.offset));
    }
    writeFileSync(destDir, buf);
  }
}

function resolveInstalledDshPackages() {
  if (cachedDshPackagesDir !== undefined) return cachedDshPackagesDir;

  const asarPath = findInstalledDshAsar();
  if (!asarPath) {
    cachedDshPackagesDir = null;
    return null;
  }

  let fd;
  try {
    fd = openSync(asarPath, 'r');
    const hdr = Buffer.alloc(16);
    readSync(fd, hdr, 0, 16, 0);
    const headerSize = hdr.readUInt32LE(4);
    const jsonLen = hdr.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonLen);
    readSync(fd, jsonBuf, 0, jsonLen, 16);
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const baseOffset = 8 + headerSize;

    const scopeNode = tree?.files?.dsh?.files?.node_modules?.files?.['@deepseek-ai'];
    if (!scopeNode?.files?.schemastery || !scopeNode?.files?.cordis) {
      cachedDshPackagesDir = null;
      return null;
    }

    extractedDshTempDir = mkdtempSync(join(tmpdir(), 'dsh-tcn-asar-'));
    const outScopeDir = join(extractedDshTempDir, 'node_modules', '@deepseek-ai');
    for (const pkgName of ['schemastery', 'cordis', 'cosmokit']) {
      if (scopeNode.files[pkgName]) {
        extractAsarSubtree(fd, baseOffset, scopeNode.files[pkgName], join(outScopeDir, pkgName));
      }
    }
    cachedDshPackagesDir = outScopeDir;
    return cachedDshPackagesDir;
  } catch {
    cachedDshPackagesDir = null;
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

after(() => {
  if (extractedDshTempDir) {
    rmSync(extractedDshTempDir, { recursive: true, force: true });
    extractedDshTempDir = null;
  }
});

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

function createMemoryStorage() {
  const data = new Map();
  return {
    get length() {
      return data.size;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    },
    clear() {
      data.clear();
    },
  };
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = { type }) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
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
function loadClientBundle({
  NotificationMock,
  onWindowFocus,
  initialVisibilityState = 'visible',
  initialHasFocus = true,
  storage = createMemoryStorage(),
  appleTouchIconHref = null,
  baseURI = 'http://localhost:3000/',
  fetchMock = undefined,
  locationMock = undefined,
  navigatorMock = undefined,
  isSecureContext = true,
  desktopGlobals = {},
  localHelperUrl = undefined,
} = {}) {
  const clientCode = readFileSync(resolve(PLUGIN_DIR, 'client.js'), 'utf8');
  const registrations = [];
  const winEvents = createEventTarget();
  const docEvents = createEventTarget();
  let visibilityState = initialVisibilityState;
  let docHasFocus = initialHasFocus;
  let iconHref = appleTouchIconHref;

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
      addEventListener: (type, fn) => winEvents.addEventListener(type, fn),
      removeEventListener: (type, fn) => winEvents.removeEventListener(type, fn),
      ...desktopGlobals,
    },
    Notification: NotificationMock,
    fetch: fetchMock,
    location: locationMock,
    navigator: navigatorMock,
    isSecureContext,
    __DSH_LOCAL_NOTIFY_HELPER_URL__: localHelperUrl,
    localStorage: storage,
    document: {
      get visibilityState() {
        return visibilityState;
      },
      hasFocus() {
        return docHasFocus;
      },
      baseURI,
      querySelector(selector) {
        if (selector === 'link[rel="apple-touch-icon"]' && iconHref) {
          return { href: iconHref };
        }
        return null;
      },
      addEventListener: (type, fn) => docEvents.addEventListener(type, fn),
      removeEventListener: (type, fn) => docEvents.removeEventListener(type, fn),
    },
    URL,
    Date,
    Math,
    JSON,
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
    setInterval,
    clearInterval,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(clientCode, sandbox, { filename: resolve(PLUGIN_DIR, 'client.js') });
  assert.equal(registrations.length, 1, 'client.js must call window.__ModuleLoader__.load once');

  const reg = registrations[0];
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useCallback: (fn) => fn,
    useEffect: (effect) => {
      const cleanup = effect();
      if (typeof cleanup === 'function') fakeReact._effectCleanups.push(cleanup);
    },
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    _effectCleanups: [],
  };
  const fakePrimitives = {
    Button: function Button(props) { return props; },
    Menu: function Menu(props) { return props; },
    Toast: function Toast(props) { return props; },
    FishLogo: function FishLogo(props) { return props; },
    IconChevronDownOutlineRegular: function IconChevronDownOutlineRegular(props) { return props; },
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

  return {
    registration: reg,
    exports: clientExports,
    primitives: fakePrimitives,
    sandbox,
    storage,
    setFocusState({ visible = visibilityState === 'visible', hasFocus = docHasFocus, dispatch = true } = {}) {
      const nextVis = visible ? 'visible' : 'hidden';
      const visChanged = nextVis !== visibilityState;
      const focusChanged = hasFocus !== docHasFocus;
      visibilityState = nextVis;
      docHasFocus = hasFocus;
      if (dispatch) {
        if (visChanged) docEvents.dispatch('visibilitychange');
        if (focusChanged) winEvents.dispatch(hasFocus ? 'focus' : 'blur');
      }
    },
    dispatchWindowEvent(type) {
      winEvents.dispatch(type);
    },
    dispatchDocumentEvent(type) {
      docEvents.dispatch(type);
    },
    setAppleTouchIconHref(href) {
      iconHref = href;
    },
  };
}

function collectElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  if (node.props?.anchor && typeof node.props.anchor === 'object') {
    collectElements(node.props.anchor, predicate, out);
  }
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
  initialVisibilityState = 'visible',
  initialHasFocus = true,
  storage = createMemoryStorage(),
  appleTouchIconHref = null,
  baseURI = 'http://localhost:3000/',
  fetchMock = undefined,
  locationMock = undefined,
  navigatorMock = undefined,
  isSecureContext = true,
  desktopGlobals = {},
  localHelperUrl = undefined,
} = {}) {
  let windowFocusCalls = 0;
  const openSessionCalls = [];
  const loaded = loadClientBundle({
    NotificationMock,
    onWindowFocus: () => { windowFocusCalls += 1; },
    initialVisibilityState,
    initialHasFocus,
    storage,
    appleTouchIconHref,
    baseURI,
    fetchMock,
    locationMock,
    navigatorMock,
    isSecureContext,
    desktopGlobals,
    localHelperUrl,
  });
  const { registration, exports: clientMod, primitives, sandbox } = loaded;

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
          get(serviceName) {
            return serviceName === 'uiWorkspace' ? ctx.uiWorkspace : undefined;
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
    storage,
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
    setFocusState: loaded.setFocusState,
    dispatchWindowEvent: loaded.dispatchWindowEvent,
    dispatchDocumentEvent: loaded.dispatchDocumentEvent,
    setAppleTouchIconHref: loaded.setAppleTouchIconHref,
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
    setPolicy(policy) {
      formStore.update((draft) => {
        draft.status = 'ready';
        draft.value = { ...(draft.value || {}), policy };
      });
    },
    dispose() {
      for (const fn of cleanups) fn();
    },
  };
}

function waitClaimSettle(ms = 80) {
  return new Promise((r) => setTimeout(r, ms));
}

// ============================================================================
// 1. Package discovery, bundle contract, __ModuleLoader__, and Host schema
// ============================================================================

test('package.json declares DSH bundle + Web client contract and removes Host OS assets', () => {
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

  assert.equal(
    existsSync(resolve(PLUGIN_DIR, 'assets')),
    false,
    'Stale Host OS notification assets directory must be removed',
  );

  const bundlePatch = readFileSync(resolve(PLUGIN_DIR, 'cordis.patch.yml'), 'utf8');
  assert.match(bundlePatch, /- id:\s*task-completion-notify\s*\n\s*name:\s*dsh-plugin-task-completion-notify\b/);

  const clientCode = readFileSync(resolve(PLUGIN_DIR, 'client.js'), 'utf8');
  assert.doesNotMatch(clientCode, /\.reading\b/, 'client.js must not reference internal sessionStatusService.reading');

  const hostCode = readFileSync(resolve(PLUGIN_DIR, 'index.mjs'), 'utf8');
  assert.doesNotMatch(hostCode, /osascript|notify-send|powershell/i, 'Host must not send OS notifications');

  const { registration, exports: clientMod } = loadClientBundle();
  assert.equal(registration.id, pkg.name);
  assert.equal(typeof registration.factory, 'function');
  assert.equal(typeof registration.meta, 'function');

  const meta = registration.meta();
  assert.ok(meta?.stylesheets?.['client.css']);
  const cssText = meta.stylesheets['client.css'].text();
  assert.match(cssText, /\.dsh-tcn-row\{/);
  assert.match(cssText, /\.dsh-tcn-selector\{/);
  assert.match(cssText, /\.dsh-tcn-toast-logo\{[^}]*var\(--dsw-alias-toast-label\)/);
  assert.doesNotMatch(cssText, /\.dsh-tcn-row\{[^}]*border-bottom/, 'Settings row must not draw its own border-bottom (avoids double dividers)');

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

test('Host exports thin Cordis contract: volatile policy schema, settings auto:false, and no session listener', () => {
  assert.equal(name, 'task-completion-notify');
  assert.deepEqual(inject, []);
  assert.deepEqual(NOTIFICATION_POLICIES, ['always', 'unfocused', 'never']);
  assert.equal(DEFAULT_POLICY, 'unfocused');
  assert.deepEqual(DEFAULT_SETTINGS, { policy: 'unfocused' });
  assert.equal(normalizePolicy('always'), 'always');
  assert.equal(normalizePolicy('unfocused'), 'unfocused');
  assert.equal(normalizePolicy('never'), 'never');
  assert.equal(normalizePolicy('invalid'), 'unfocused');
  assert.equal(typeof apply, 'function');
  assert.equal(typeof Config, 'function');
  assert.equal(typeof Config.toJSON, 'function');

  const json = Config.toJSON();
  assert.equal(json.type, 'object');
  assert.equal(json.dict.policy.type, 'union');
  assert.equal(json.dict.policy.meta.volatile, true);
  assert.equal(json.dict.policy.meta.default, 'unfocused');
  assert.equal(json.dict.webEnabled, undefined);
  assert.equal(json.dict.browserNotification, undefined);
  assert.equal(json.dict.osEnabled, undefined);

  const settingsConfigureCalls = [];
  const eventSubscriptions = [];
  const ctx = {
    fiber: { uid: 1 },
    on(eventName, fn) {
      eventSubscriptions.push({ eventName, fn });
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
            return ef();
          },
        });
      }
    },
  };

  assert.doesNotThrow(() => apply(ctx));
  assert.equal(settingsConfigureCalls.length, 1);
  assert.deepEqual(settingsConfigureCalls[0].policy, { auto: false });
  assert.equal(eventSubscriptions.length, 0, 'Host must not attach any session/event listener');
});

test('validates against real installed DSH 0.3.0-rc.4 Schemastery when present', async (t) => {
  const dshPackages = resolveInstalledDshPackages();
  const schemasteryPath = dshPackages ? resolve(dshPackages, 'schemastery/lib/index.mjs') : '';
  if (!schemasteryPath || !existsSync(schemasteryPath)) {
    t.skip('Installed DSH app.asar not present in this environment');
    return;
  }

  const { default: realZ } = await import(pathToFileURL(schemasteryPath).href);
  const realSchema = createConfigSchema(realZ);
  const resolved = realSchema({});
  assert.equal(resolved.policy.get(), 'unfocused');
  assert.equal(realSchema.type, 'object');
  assert.equal(realSchema.dict.policy.meta.volatile, true);
  assert.equal(realSchema.dict.policy.meta.default, 'unfocused');
});

test('activates cleanly under real installed DSH 0.3.0-rc.4 Cordis and registers General Notifications settings', async (t) => {
  const dshPackages = resolveInstalledDshPackages();
  const cordisPath = dshPackages ? resolve(dshPackages, 'cordis/lib/index.js') : '';
  if (!cordisPath || !existsSync(cordisPath)) {
    t.skip('Installed DSH app.asar not present in this environment');
    return;
  }

  const { Context, Service } = await import(pathToFileURL(cordisPath).href);
  const { exports: clientMod } = loadClientBundle();

  const ctx = new Context();
  const registeredSlots = new Map();
  const statusStore = createMockSnapshotStore(new Map());
  const listStore = createMockSnapshotStore({ ids: [], byId: {}, phase: 'ready' });
  const formStore = createMockSnapshotStore({
    status: 'ready',
    value: { ...DEFAULT_SETTINGS },
    writable: true,
    revision: 1,
  });

  class MockUiSession extends Service {
    constructor(c) { super(c, 'uiSession', true); }
  }
  class MockUiSessionStatus extends Service {
    constructor(c) { super(c, 'uiSession.sessionStatus', true); }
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
    register: () => () => {},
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
  assert.ok(registeredSlots.has(`settings.general.group.notifications.item:${SETTINGS_NAMESPACE}`));
  assert.ok(registeredSlots.has(`shell.overlay:${SETTINGS_NAMESPACE}-toast`));

  await fiber.dispose();
  assert.equal(registeredSlots.size, 0, 'All slots should unregister on Cordis dispose');
});

// ============================================================================
// 2. Codex-aligned delivery policy matrix: always / unfocused / never x focus
// ============================================================================

test('Policy matrix: unfocused, always, never across focused and unfocused states (never double-notifies)', async () => {
  const notifications = [];
  class FakeNotification {
    static permission = 'granted';
    constructor(title, opts) {
      notifications.push({ title, opts });
    }
  }

  const binding = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialList: {
      ids: ['sess-1'],
      byId: { 'sess-1': { id: 'sess-1', displayTitle: 'Build feature', running: false, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-1', { running: false, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map([['sess-1', binding]]),
    NotificationMock: FakeNotification,
    initialVisibilityState: 'visible',
    initialHasFocus: true,
    appleTouchIconHref: 'http://localhost:4406/apple-touch-icon.png',
  });

  let seq = 1;
  const runTurn = () => {
    h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
    binding.setEntries([turnEndEntry('completed', { seq: seq++, turn: seq })]);
    h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  };

  // 1) policy = 'unfocused' + focused -> ZERO toast, ZERO Browser Notification
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 0, 'unfocused + focused must produce zero Toast');
  assert.equal(notifications.length, 0, 'unfocused + focused must produce zero Browser Notification');

  // 2) policy = 'unfocused' + unfocused -> ONE Browser Notification with DSH icon, ZERO Toast
  h.setFocusState({ visible: false, hasFocus: false });
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 0, 'unfocused + unfocused with granted Notification must NOT show Toast');
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, 'Build feature');
  assert.equal(notifications[0].opts.body, 'Your task has finished.');
  assert.equal(notifications[0].opts.icon, 'http://localhost:4406/apple-touch-icon.png');

  // 3) policy = 'unfocused' + unfocused + Notification permission denied -> falls back to Toast
  FakeNotification.permission = 'denied';
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 1, 'unfocused + denied permission falls back to Toast');
  assert.equal(h.getNotice().text, 'Task completed: Build feature');
  assert.equal(notifications.length, 1);

  // 4) policy = 'always' + focused -> ONE Toast, ZERO Browser Notification
  FakeNotification.permission = 'granted';
  h.setPolicy('always');
  h.setFocusState({ visible: true, hasFocus: true });
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 2, 'always + focused shows in-page Toast');
  assert.equal(notifications.length, 1, 'always + focused must NOT send Browser Notification');

  // 5) policy = 'always' + unfocused -> ONE Browser Notification, ZERO new Toast
  h.setFocusState({ visible: true, hasFocus: false }); // window blurred while visible
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 2, 'always + unfocused must NOT double-notify with Toast');
  assert.equal(notifications.length, 2);

  // 6) policy = 'never' + focused OR unfocused -> ZERO Toast, ZERO Browser Notification
  h.setPolicy('never');
  runTurn();
  h.setFocusState({ visible: true, hasFocus: true });
  runTurn();
  await waitClaimSettle();
  assert.equal(h.getNotice().sequence, 2, 'never must produce zero Toast');
  assert.equal(notifications.length, 2, 'never must produce zero Browser Notification');

  // Re-enabling after 'never' must NOT replay turns that finished while silenced
  h.setFocusState({ visible: false, hasFocus: false });
  h.setPolicy('unfocused');
  // Simulate status running toggling before the new turn's turn/end arrives
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle();
  assert.equal(notifications.length, 2, 'Silenced turn from never policy must not fire on re-enable');

  // Completing a real new turn fires exactly once
  runTurn();
  await waitClaimSettle();
  assert.equal(notifications.length, 3, 'New turn after re-enable fires exactly 1 Browser Notification');

  h.dispose();
});

test('Focus tracking responds to focus, blur, visibilitychange, pageshow, and pagehide', async () => {
  const notifications = [];
  class FakeNotification {
    static permission = 'granted';
    constructor(title, opts) {
      notifications.push({ title, opts });
    }
  }

  const binding = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialList: {
      ids: ['sess-1'],
      byId: { 'sess-1': { id: 'sess-1', displayTitle: 'Focus test', running: false, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([['sess-1', { running: false, completionUnread: false, completionFailed: false }]]),
    bindings: new Map([['sess-1', binding]]),
    NotificationMock: FakeNotification,
    initialVisibilityState: 'visible',
    initialHasFocus: true,
  });

  let seq = 10;
  const complete = () => {
    h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
    binding.setEntries([turnEndEntry('completed', { seq: seq++, turn: seq })]);
    h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  };

  // window blur marks unfocused even if document.visibilityState is still visible
  h.dispatchWindowEvent('blur');
  complete();
  await waitClaimSettle();
  assert.equal(notifications.length, 1);

  // window focus restores focused state
  h.dispatchWindowEvent('focus');
  complete();
  await waitClaimSettle();
  assert.equal(notifications.length, 1);

  // pagehide marks unfocused
  h.dispatchWindowEvent('pagehide');
  complete();
  await waitClaimSettle();
  assert.equal(notifications.length, 2);

  // pageshow restores focused state
  h.dispatchWindowEvent('pageshow');
  complete();
  await waitClaimSettle();
  assert.equal(notifications.length, 2);

  h.dispose();
});

test('Multi-tab coordination: another focused DSH tab suppresses alerts, and two unfocused tabs send only one notification', async () => {
  const sharedStorage = createMemoryStorage();
  const notificationsTabA = [];
  const notificationsTabB = [];

  class NotificationA {
    static permission = 'granted';
    constructor(title, opts) { notificationsTabA.push({ title, opts }); }
  }
  class NotificationB {
    static permission = 'granted';
    constructor(title, opts) { notificationsTabB.push({ title, opts }); }
  }

  const bindingA = makeBinding({ entries: [] });
  const bindingB = makeBinding({ entries: [] });

  const sharedList = {
    ids: ['sess-mt'],
    byId: { 'sess-mt': { id: 'sess-mt', displayTitle: 'Multi-tab job', running: false, blank: false } },
    phase: 'ready',
  };
  const idleStatus = new Map([['sess-mt', { running: false, completionUnread: false, completionFailed: false }]]);

  // Tab A is focused, Tab B is hidden/unfocused
  const tabA = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialList: sharedList,
    initialStatus: idleStatus,
    bindings: new Map([['sess-mt', bindingA]]),
    NotificationMock: NotificationA,
    initialVisibilityState: 'visible',
    initialHasFocus: true,
    storage: sharedStorage,
  });
  const tabB = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialList: sharedList,
    initialStatus: idleStatus,
    bindings: new Map([['sess-mt', bindingB]]),
    NotificationMock: NotificationB,
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    storage: sharedStorage,
  });

  let seq = 100;
  const completeBothTabs = () => {
    const s = seq++;
    tabA.statusStore.set(new Map([['sess-mt', { running: true, completionUnread: false, completionFailed: false }]]));
    tabB.statusStore.set(new Map([['sess-mt', { running: true, completionUnread: false, completionFailed: false }]]));
    bindingA.setEntries([turnEndEntry('completed', { seq: s, turn: s })]);
    bindingB.setEntries([turnEndEntry('completed', { seq: s, turn: s })]);
    tabA.statusStore.set(new Map([['sess-mt', { running: false, completionUnread: true, completionFailed: false }]]));
    tabB.statusStore.set(new Map([['sess-mt', { running: false, completionUnread: true, completionFailed: false }]]));
  };

  // 1) Tab A focused, Tab B unfocused, policy = 'unfocused' -> app counts as focused -> ZERO notifications in either tab
  completeBothTabs();
  await waitClaimSettle();
  assert.equal(notificationsTabA.length, 0);
  assert.equal(notificationsTabB.length, 0);
  assert.equal(tabA.getNotice().sequence, 0);
  assert.equal(tabB.getNotice().sequence, 0);

  // 2) Tab A focused, Tab B unfocused, policy = 'always' -> Toast ONLY in focused Tab A, zero Browser Notification
  tabA.setPolicy('always');
  tabB.setPolicy('always');
  completeBothTabs();
  await waitClaimSettle();
  assert.equal(tabA.getNotice().sequence, 1, 'Focused Tab A shows Toast under always policy');
  assert.equal(tabB.getNotice().sequence, 0, 'Unfocused Tab B must not show Toast while Tab A is focused');
  assert.equal(notificationsTabA.length, 0);
  assert.equal(notificationsTabB.length, 0);

  // 3) Both Tab A and Tab B unfocused, policy = 'unfocused' -> ONLY ONE Browser Notification across both tabs
  tabA.setPolicy('unfocused');
  tabB.setPolicy('unfocused');
  tabA.setFocusState({ visible: false, hasFocus: false });
  completeBothTabs();
  await waitClaimSettle();
  assert.equal(
    notificationsTabA.length + notificationsTabB.length,
    1,
    'Exactly one tab must win the cross-tab claim and send a single Browser Notification',
  );
  assert.equal(tabA.getNotice().sequence, 1, 'No extra Toast when Browser Notification succeeded');
  assert.equal(tabB.getNotice().sequence, 0);

  tabA.dispose();
  tabB.dispose();
});

test('CrossTabCoordinator uses Web Locks for immediate non-throttled atomic claims and falls back on lock failure', async () => {
  const { exports: mod } = loadClientBundle({});
  const storage = createMemoryStorage();

  // Serialized per-name lock manager matching navigator.locks.request semantics.
  const chains = new Map();
  const fakeLocks = {
    request(name, callback) {
      const prev = chains.get(name) || Promise.resolve();
      const next = prev.then(() => callback({ name }));
      chains.set(name, next.catch(() => {}));
      return next;
    },
  };

  // Use a huge claimSettleMs (60s) to prove Web Locks bypasses setTimeout entirely.
  const coordA = new mod.CrossTabCoordinator({
    tabId: 'tab-locks-a',
    getStorage: () => storage,
    getLocks: () => fakeLocks,
    claimSettleMs: 60_000,
  });
  const coordB = new mod.CrossTabCoordinator({
    tabId: 'tab-locks-b',
    getStorage: () => storage,
    getLocks: () => fakeLocks,
    claimSettleMs: 60_000,
  });

  const winners = [];
  coordA.claimCompletion('sess-1\u0000seq\u000042', () => winners.push('A'));
  coordB.claimCompletion('sess-1\u0000seq\u000042', () => winners.push('B'));

  // Microtask/promise turn only — no timer wait needed.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(winners, ['A'], 'Exactly one tab wins immediately via Web Locks without setTimeout');

  // If locks.request rejects, coordinator falls back cleanly to localStorage settle.
  const failingLocks = {
    request() {
      return Promise.reject(new Error('Lock unavailable'));
    },
  };
  const coordFallback = new mod.CrossTabCoordinator({
    tabId: 'tab-fallback',
    getStorage: () => storage,
    getLocks: () => failingLocks,
    claimSettleMs: 10,
  });
  let fallbackWon = 0;
  coordFallback.claimCompletion('sess-1\u0000seq\u000043', () => { fallbackWon += 1; });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(fallbackWon, 1, 'Falls back to localStorage settle when Web Locks rejects');
});

// ============================================================================
// 3. Settings UI: single Codex-style Menu selector & permission UX
// ============================================================================

test('Settings UI renders one native Menu selector row, handles policy persistence, and manages permission UX', async () => {
  let requestOutcome = 'denied';
  let requestCalls = 0;

  class PermissionMock {
    static permission = 'default';
    static async requestPermission() {
      requestCalls += 1;
      PermissionMock.permission = requestOutcome;
      return requestOutcome;
    }
  }

  const h = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    NotificationMock: PermissionMock,
  });

  // Mounted under settings.general.group.notifications.item only while served
  assert.ok(h.getSettingsSlot());
  assert.equal(h.getSettingsSlot().options.name, 'settings.general.group.notifications.item');
  h.setServed(false);
  assert.equal(h.getSettingsSlot(), undefined);
  h.setServed(true);
  assert.ok(h.getSettingsSlot());

  const settingsSlot = h.getSettingsSlot();
  const face = settingsSlot.options.inject();

  const renderRow = () =>
    settingsSlot.Component({
      useSettings: (sel) => sel(face.hooks.settings.getSnapshot()),
      useMutation: (sel) => sel(face.hooks.mutation.getSnapshot()),
      setPolicy: face.setPolicy,
      requestBrowserPermission: face.requestBrowserPermission,
      t: (k, p) => {
        const dict = h.localeRegistry.get(h.clientMod.LOCALE_NAMESPACE).en;
        let v = dict[k] ?? k;
        if (p) for (const [pk, pv] of Object.entries(p)) v = v.replaceAll(`{${pk}}`, String(pv));
        return v;
      },
    });

  // 1) Default state: one Menu with 3 Codex options, one subtle Allow Button, no caption
  const treeDefault = renderRow();
  const menus = collectElements(treeDefault, (el) => el.type === h.primitives.Menu);
  assert.equal(menus.length, 1, 'Must render exactly one Menu selector');
  assert.equal(menus[0].props.selectedId, 'unfocused');
  assert.deepEqual(
    Array.from(menus[0].props.items, (item) => item.id),
    ['always', 'unfocused', 'never'],
  );
  assert.equal(menus[0].props.align, 'end');
  assert.equal(menus[0].props.portal, true);

  const buttonsDefault = collectElements(treeDefault, (el) => el.type === h.primitives.Button);
  assert.equal(buttonsDefault.length, 1, 'Shows one subtle Allow button when policy != never and permission === default');
  assert.equal(buttonsDefault[0].props.variant, 'outline');
  assert.equal(buttonsDefault[0].props.size, 'sm');
  assert.equal(requestCalls, 0, 'Must never auto-request permission on mount');

  // 2) Clicking Allow button requests permission -> denied shows concise caption and hides button
  buttonsDefault[0].props.onClick();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(requestCalls, 1);

  const treeDenied = renderRow();
  assert.equal(collectElements(treeDenied, (el) => el.type === h.primitives.Button).length, 0);
  const captionsDenied = collectElements(treeDenied, (el) => el.props?.className === 'dsh-tcn-caption');
  assert.equal(captionsDenied.length, 1);
  assert.match(captionsDenied[0].children[0], /blocked/i);

  // 3) Granted hides both button and caption
  PermissionMock.permission = 'granted';
  const treeGranted = renderRow();
  assert.equal(collectElements(treeGranted, (el) => el.type === h.primitives.Button).length, 0);
  assert.equal(collectElements(treeGranted, (el) => el.props?.className === 'dsh-tcn-caption').length, 0);

  // 4) Selecting policy persists silently via form.set('policy', ...)
  assert.equal(await face.setPolicy('always'), true);
  assert.deepEqual(h.formSetCalls, [{ field: 'policy', value: 'always' }]);
  assert.equal(h.getNotice().sequence, 0, 'Successful policy save must be silent');

  // 5) Policy 'never' hides permission button & caption even when permission is default or denied
  PermissionMock.permission = 'default';
  assert.equal(await face.setPolicy('never'), true);
  const treeNever = renderRow();
  assert.equal(collectElements(treeNever, (el) => el.type === h.primitives.Button).length, 0);
  assert.equal(collectElements(treeNever, (el) => el.props?.className === 'dsh-tcn-caption').length, 0);

  h.dispose();

  // 6) Unsupported browser shows concise unsupported caption (and no Allow button)
  const hUnsup = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    NotificationMock: undefined,
  });
  const unsupSlot = hUnsup.getSettingsSlot();
  const unsupFace = unsupSlot.options.inject();
  const treeUnsup = unsupSlot.Component({
    useSettings: (sel) => sel(unsupFace.hooks.settings.getSnapshot()),
    useMutation: (sel) => sel(unsupFace.hooks.mutation.getSnapshot()),
    setPolicy: unsupFace.setPolicy,
    requestBrowserPermission: unsupFace.requestBrowserPermission,
    t: (k) => k,
  });
  assert.equal(collectElements(treeUnsup, (el) => el.type === hUnsup.primitives.Button).length, 0);
  const unsupCaptions = collectElements(treeUnsup, (el) => el.props?.className === 'dsh-tcn-caption');
  assert.equal(unsupCaptions.length, 1);
  assert.deepEqual(unsupCaptions[0].children, ['permission.unsupported']);
  hUnsup.dispose();

  // 7) Failed save shows localized error Toast with warning icon (no View action)
  const hFail = createClientHarness({
    formSetResult: false,
    activeLocale: 'zh',
  });
  const failFace = hFail.getSettingsSlot().options.inject();
  assert.equal(await failFace.setPolicy('never'), false);
  assert.equal(hFail.getNotice().sequence, 1);
  assert.equal(hFail.getNotice().tone, 'error');
  assert.equal(hFail.getNotice().text, '通知设置保存失败，请重试。');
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
  assert.equal(renderedFailToast.props.icon?.type, hFail.primitives.IconWarningOutlineRegular);
  assert.equal(renderedFailToast.props.actions, undefined);
  hFail.dispose();
});

// ============================================================================
// 4. Icons, click/View navigation, and zh/en i18n parity
// ============================================================================

test('Toast uses FishLogo + View action, Browser Notification uses DSH icon + onclick navigation, and zh/en keys match', async () => {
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
    initialSettings: { policy: 'always' },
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
    initialVisibilityState: 'visible',
    initialHasFocus: true,
  });

  // 1) Focused under 'always' -> Toast with FishLogo + "查看" action, zero Browser Notification
  binding.setEntries([turnEndEntry('completed', { seq: 9, turn: 1 })]);
  h.statusStore.set(new Map([
    ['sess-bg-42', { running: false, completionUnread: true, completionFailed: false }],
  ]));

  const notice = h.getNotice();
  assert.equal(notice.text, '任务已完成：生成发布说明');
  assert.equal(notice.sessionId, 'sess-bg-42');
  assert.equal(createdNotifications.length, 0);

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
  assert.equal(renderedToast.props.icon?.type, h.primitives.FishLogo);
  assert.equal(renderedToast.props.icon?.props.size, 20);
  assert.equal(renderedToast.props.icon?.props.className, 'dsh-tcn-toast-logo');
  assert.equal(renderedToast.props.actions.length, 1);
  assert.equal(renderedToast.props.actions[0].label, '查看');

  renderedToast.props.actions[0].onClick();
  assert.deepEqual(h.openSessionCalls, ['sess-bg-42']);
  assert.equal(h.getNotice().text, null);

  // 2) Unfocused -> Browser Notification with fallback ./apple-touch-icon.png URL, onclick focuses + opens + closes
  h.setFocusState({ visible: false, hasFocus: false });
  h.statusStore.set(new Map([['sess-bg-42', { running: true, completionUnread: false, completionFailed: false }]]));
  binding.setEntries([
    turnEndEntry('completed', { seq: 9, turn: 1 }),
    turnEndEntry('completed', { seq: 10, turn: 2 }),
  ]);
  h.statusStore.set(new Map([['sess-bg-42', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle();

  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0].title, '生成发布说明');
  assert.equal(createdNotifications[0].opts.body, '当前任务已完成。');
  assert.equal(createdNotifications[0].opts.icon, 'http://localhost:3000/apple-touch-icon.png');

  createdNotifications[0].onclick();
  assert.equal(h.getWindowFocusCalls(), 1);
  assert.deepEqual(h.openSessionCalls, ['sess-bg-42', 'sess-bg-42']);
  assert.equal(createdNotifications[0].closed, true);

  // 3) Full zh/en locale key parity and absence of internal jargon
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
// 5. Filtering, turn/end gating, dedupe, baseline seeding, background retention
// ============================================================================

test('Baseline seeding prevents alerts for pre-existing completed sessions', () => {
  const preBinding = makeBinding({ entries: [turnEndEntry('completed', { seq: 5, turn: 1 })] });
  const rootBinding = makeBinding({ entries: [] });

  const h = createClientHarness({
    initialSettings: { policy: 'always' },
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
    bindings: new Map([['sess-pre', preBinding], ['sess-root', rootBinding]]),
  });

  assert.equal(h.getNotice().sequence, 0);

  // Flicker on pre-existing session without a new turn/end must NOT notify
  h.statusStore.set(new Map([
    ['sess-pre', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-root', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  h.statusStore.set(new Map([
    ['sess-pre', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-root', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.getNotice().sequence, 0);

  // Ordinary root completes with new durable turn/end -> notifies
  rootBinding.setEntries([turnEndEntry('completed', { seq: 12, turn: 1 })]);
  h.statusStore.set(new Map([
    ['sess-pre', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-root', { running: false, completionUnread: true, completionFailed: false }],
  ]));
  assert.equal(h.getNotice().sequence, 1);
  assert.equal(h.getNotice().text, 'Task completed: Fix login bug');

  h.dispose();
});

test('Requires turn/end data.reason.kind === completed and blocks aborted/error/max-tokens/interrupted/missing turns', () => {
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
    if (c.entries !== null) bindings.set(c.id, makeBinding({ entries: c.entries }));
  }

  const h = createClientHarness({
    initialSettings: { policy: 'always' },
    initialList: { ids: cases.map((c) => c.id), byId, phase: 'ready' },
    initialStatus,
    bindings,
  });

  h.statusStore.set(nextStatus);
  assert.equal(h.getNotice().sequence, 0);
  h.dispose();
});

test('Excludes sidechat, subagent, child, blank, background/internal/cron/system, unlisted sessions while allowing forked and rewind roots', () => {
  const bindings = new Map();
  const subagentAddresses = new Map([['sess-sub-addr', { parentSessionId: 'sess-root', childSessionId: 'sess-sub-addr' }]]);

  const excludedIds = [
    'sess-side',
    'sess-sub-origin',
    'sess-child',
    'sess-blank',
    'sess-bg-origin',
    'sess-internal',
    'sess-cron',
    'sess-system',
    'sess-sub-addr',
    'sess-sub-snap',
    'sess-unlisted',
  ];

  const eligibleIds = ['sess-fork-new', 'sess-fork-historical', 'sess-rewind'];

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
    'sess-bg-origin': { id: 'sess-bg-origin', displayTitle: 'Bg', origin: 'background', running: true, blank: false },
    'sess-internal': { id: 'sess-internal', displayTitle: 'Internal', origin: 'internal', running: true, blank: false },
    'sess-cron': { id: 'sess-cron', displayTitle: 'Cron', origin: 'cron', running: true, blank: false },
    'sess-system': { id: 'sess-system', displayTitle: 'System', origin: 'system', running: true, blank: false },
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
    initialSettings: { policy: 'always' },
    initialList: { ids: listedIds, byId, phase: 'ready' },
    initialStatus,
    bindings,
    subagentAddresses,
  });

  for (const id of excludedIds) {
    bindings.get(id).setEntries([turnEndEntry('completed', { seq: seq++, turn: 1 })]);
  }
  const afterExcluded = new Map(initialStatus);
  for (const id of excludedIds) {
    afterExcluded.set(id, { running: false, completionUnread: true, completionFailed: false });
  }
  h.statusStore.set(afterExcluded);
  assert.equal(h.getNotice().sequence, 0);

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

test('Deduplicates strictly by durable turn/end identity', () => {
  const rootBinding = makeBinding({ entries: [] });
  const h = createClientHarness({
    initialSettings: { policy: 'always' },
    initialList: {
      ids: ['sess-1'],
      byId: { 'sess-1': { id: 'sess-1', displayTitle: 'Build app', running: true, blank: false } },
      phase: 'ready',
    },
    initialStatus: new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]),
    bindings: new Map([['sess-1', rootBinding]]),
  });

  rootBinding.setEntries([turnEndEntry('completed', { seq: 10, turn: 1 })]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 1);

  // Same seq: 10 must be deduped
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: true, completionFailed: false }]]));
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 1);

  // New seq: 25 notifies immediately
  h.statusStore.set(new Map([['sess-1', { running: true, completionUnread: false, completionFailed: false }]]));
  rootBinding.setEntries([
    turnEndEntry('completed', { seq: 10, turn: 1 }),
    turnEndEntry('completed', { seq: 25, turn: 2 }),
  ]);
  h.statusStore.set(new Map([['sess-1', { running: false, completionUnread: true, completionFailed: false }]]));
  assert.equal(h.getNotice().sequence, 2);

  h.dispose();
});

test('Retains background running sessions, waits for async turn/end, skips aborted/replayed/subagent, and releases', async () => {
  const bgBinding = makeBinding({ entries: [turnEndEntry('completed', { seq: 5, turn: 1 })] });
  const bgLateBinding = makeBinding({ entries: [] });
  const replayedBinding = makeBinding({ entries: [] });
  const subagentBinding = makeBinding({
    subagent: { address: { parentSessionId: 'sess-root', childSessionId: 'sess-bg-sub' } },
    entries: [turnEndEntry('completed', { seq: 30, turn: 1 })],
  });

  const h = createClientHarness({
    initialSettings: { policy: 'always' },
    initialList: {
      ids: ['sess-bg', 'sess-bg-late', 'sess-bg-replay', 'sess-bg-sub'],
      byId: {
        'sess-bg': { id: 'sess-bg', displayTitle: 'Background build', running: false, blank: false },
        'sess-bg-late': { id: 'sess-bg-late', displayTitle: 'Async stream task', running: false, blank: false },
        'sess-bg-replay': { id: 'sess-bg-replay', displayTitle: 'Replayed bg', running: false, blank: false },
        'sess-bg-sub': { id: 'sess-bg-sub', displayTitle: 'Late subagent', running: false, blank: false },
      },
      phase: 'ready',
    },
    initialStatus: new Map([
      ['sess-bg', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-late', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-replay', { running: false, completionUnread: false, completionFailed: false }],
      ['sess-bg-sub', { running: false, completionUnread: false, completionFailed: false }],
    ]),
    bindings: new Map(),
    retainableBindings: new Map([
      ['sess-bg', bgBinding],
      ['sess-bg-late', bgLateBinding],
      ['sess-bg-replay', replayedBinding],
      ['sess-bg-sub', subagentBinding],
    ]),
    retainReadyAsync: true,
  });

  h.statusStore.set(new Map([
    ['sess-bg', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-late', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-replay', { running: true, completionUnread: false, completionFailed: false }],
    ['sess-bg-sub', { running: true, completionUnread: false, completionFailed: false }],
  ]));
  assert.equal(h.retainCalls.length, 4);

  await Promise.resolve();
  await Promise.resolve();
  assert.ok(h.releaseCalls.includes('sess-bg-sub'));

  bgBinding.setEntries([
    turnEndEntry('completed', { seq: 5, turn: 1 }),
    turnEndEntry('completed', { seq: 14, turn: 2 }),
  ]);
  replayedBinding.setEntries([turnEndEntry('completed', { seq: 33, turn: 1, extraEvent: { replayed: true } })]);

  h.statusStore.set(new Map([
    ['sess-bg', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-late', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-replay', { running: false, completionUnread: true, completionFailed: false }],
    ['sess-bg-sub', { running: false, completionUnread: true, completionFailed: false }],
  ]));

  assert.equal(h.getNotice().sequence, 1);
  assert.equal(h.getNotice().text, 'Task completed: Background build');
  assert.equal(h.activeRetentions.has('sess-bg-late'), true);

  bgLateBinding.setEntries([turnEndEntry('completed', { seq: 21, turn: 1 })]);
  assert.equal(h.getNotice().sequence, 2);
  assert.equal(h.getNotice().text, 'Task completed: Async stream task');
  assert.equal(h.activeRetentions.size, 0);

  h.dispose();
});

// ============================================================================
// 6. Profile bundle wiring (no double mounting)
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
  assert.doesNotMatch(cordisPatch, /task-completion-notify/);

  const bundleDir = resolve(webProfileDir, '../../plugins/task-completion-notify');
  const pluginPkg = JSON.parse(readFileSync(resolve(bundleDir, 'package.json'), 'utf8'));
  assert.equal(pluginPkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pluginPkg.exports?.['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pluginPkg.dsh?.client?.platform, 'web');
  assert.ok(existsSync(resolve(bundleDir, pluginPkg.exports['./client'])));
  assert.ok(existsSync(resolve(bundleDir, pluginPkg.exports['./cordis.patch.yml'])));

  const loaded = await import(pathToFileURL(resolve(bundleDir, pluginPkg.main)).href);
  assert.equal(loaded.name, 'task-completion-notify');
  assert.deepEqual(loaded.inject, []);
  assert.equal(typeof loaded.Config, 'function');
  assert.equal(typeof loaded.apply, 'function');

  assert.doesNotThrow(() => loaded.apply({}, undefined, { autoProvision: false }));
  assert.doesNotThrow(() => loaded.apply({}, null, { autoProvision: false }));
});

// ============================================================================
// 7. End-to-end native-host-first layered notification integration
// ============================================================================

function createMockAckSpawn({ onSpawn, shouldFail = () => false, ackPayload } = {}) {
  return (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = 42420;
    child.stdout = new EventEmitter();
    child.stdout.destroy = () => {};
    child.stderr = new EventEmitter();
    child.stderr.destroy = () => {};
    child.killed = false;
    child.unreffed = false;
    child.kill = () => { child.killed = true; };
    child.unref = () => { child.unreffed = true; };

    onSpawn?.({ cmd, args, opts, child });

    queueMicrotask(() => {
      if (shouldFail()) {
        child.stderr.emit('data', Buffer.from('simulated helper failure\n'));
        child.emit('close', 1, null);
        return;
      }
      const ack =
        typeof ackPayload === 'function'
          ? ackPayload({ cmd, args })
          : {
              ok: true,
              mode: 'deliver',
              found: true,
              delivered: 1,
              identifier: 'test-id-1',
              bundleId: MACOS_NOTIFIER_BUNDLE_ID,
              pid: child.pid,
              lingerSeconds: 20,
            };
      child.stdout.emit('data', Buffer.from(`${JSON.stringify(ack)}\n`));
    });

    return child;
  };
}

test('E2E Local Web: turn/end dispatches through real HTTP webServer to plugin-owned macOS helper first, with Browser/Toast fallback', async () => {
  const nativeCalls = [];
  let shouldFailNative = false;
  const runtimeDir = mkdtempSync(join(tmpdir(), 'dsh-tcn-e2e-'));
  const bundlePaths = getMacOsBundlePaths({ runtimeDir });

  const dispatcher = createHostDispatcher({
    platform: 'darwin',
    mode: 'local',
    runtimeDir,
    env: { PATH: '/usr/bin', HOME: '/Users/tester' },
    existsSync: (p) =>
      p === '/usr/bin/clang' ||
      p === '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister' ||
      p === '/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns' ||
      existsSync(p),
    copyFileSync: () => {},
    execFileAsync: async (cmd, args) => {
      if (cmd === '/usr/bin/clang') {
        const outIdx = args.indexOf('-o');
        if (outIdx !== -1 && args[outIdx + 1]) {
          // Create stub executable marker
          const { writeFileSync } = await import('node:fs');
          writeFileSync(args[outIdx + 1], '#!/bin/sh\n', 'utf8');
        }
        return { stdout: '', stderr: '' };
      }
      if (shouldFailNative) {
        throw new Error('simulated native fallback failure');
      }
      return { stdout: '', stderr: '' };
    },
    spawn: createMockAckSpawn({
      onSpawn: ({ cmd, args, child }) => nativeCalls.push({ cmd, args, child }),
      shouldFail: () => shouldFailNative,
    }),
  });

  const registeredRoutes = new Map();
  apply(
    {
      fiber: { uid: 42 },
      inject(deps, cb) {
        if (deps.includes('webServer')) {
          cb({
            webServer: {
              register(route) {
                registeredRoutes.set(route.path, route);
                return () => registeredRoutes.delete(route.path);
              },
            },
            effect(fn) {
              fn();
            },
          });
        }
      },
    },
    {},
    { dispatcher },
  );

  assert.ok(registeredRoutes.has(API_CAPABILITIES_PATH));
  assert.ok(registeredRoutes.has(API_SEND_PATH));

  const server = createServer((req, res) => {
    const route = registeredRoutes.get(req.url);
    if (!route) {
      res.statusCode = 404;
      res.end();
      return;
    }
    void route.handler(req, res, { principal: { kind: 'owner' } });
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    const capsRes = await fetch(`${origin}${API_CAPABILITIES_PATH}`);
    const capsJson = await capsRes.json();
    assert.equal(capsJson.available, true);
    assert.equal(capsJson.preferredProvider, MACOS_NOTIFIER_PROVIDER_ID);
    assert.equal(capsJson.diagnostics.pluginOwned, true);
    assert.equal(capsJson.diagnostics.built, true);
    assert.equal(capsJson.diagnostics.registered, true);
    assert.equal(capsJson.diagnostics.state, 'ready');

    const browserNotifications = [];
    class MockNotification {
      static permission = 'granted';
      constructor(title, opts) {
        this.title = title;
        this.opts = opts;
        this.closed = false;
        this.close = () => { this.closed = true; };
        browserNotifications.push(this);
      }
    }

    const binding = makeBinding();
    const h = createClientHarness({
      initialSettings: { policy: 'unfocused' },
      initialVisibilityState: 'hidden',
      initialHasFocus: false,
      initialStatus: new Map([['sess-local', { running: true, completionUnread: false, completionFailed: false }]]),
      initialList: { ids: ['sess-local'], byId: { 'sess-local': { id: 'sess-local', title: 'Local Build' } }, phase: 'ready' },
      bindings: new Map([['sess-local', binding]]),
      NotificationMock: MockNotification,
      locationMock: { hostname: '127.0.0.1', href: `${origin}/session/sess-local` },
      navigatorMock: { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' },
      baseURI: `${origin}/`,
      appleTouchIconHref: `${origin}/apple-touch-icon.png`,
      fetchMock: (path, init) => fetch(path.startsWith('http') ? path : `${origin}${path}`, init),
    });

    // Wait for initial capability probe
    await waitClaimSettle(40);

    // 1. Unfocused turn/end -> Plugin-owned macOS helper succeeds -> NO duplicate Browser Notification or Toast
    binding.setEntries([turnEndEntry('completed', { seq: 10, turn: 1 })]);
    h.statusStore.set(new Map([['sess-local', { running: false, completionUnread: true, completionFailed: false }]]));
    await waitClaimSettle(120);

    assert.equal(nativeCalls.length, 1);
    assert.equal(nativeCalls[0].cmd, bundlePaths.binaryPath);
    assert.ok(nativeCalls[0].args.includes('--title'));
    assert.ok(nativeCalls[0].args.includes('Local Build'));
    assert.ok(nativeCalls[0].args.includes('--open'));
    assert.equal(nativeCalls[0].child.unreffed, true, 'Helper must be detached/unref after ack');
    assert.equal(browserNotifications.length, 0, 'Must not double-notify browser when Host native succeeds');
    assert.equal(h.getNotice().sequence, 0, 'Must not show Toast when Host native succeeds');

    // 2. Host native fails -> degrades cleanly to Browser Notification (with DSH icon & onclick -> openSession)
    shouldFailNative = true;
    h.statusStore.set(new Map([['sess-local', { running: true, completionUnread: false, completionFailed: false }]]));
    binding.setEntries([
      turnEndEntry('completed', { seq: 10, turn: 1 }),
      turnEndEntry('completed', { seq: 11, turn: 2 }),
    ]);
    h.statusStore.set(new Map([['sess-local', { running: false, completionUnread: true, completionFailed: false }]]));
    await waitClaimSettle(120);

    assert.equal(nativeCalls.length, 2);
    assert.equal(browserNotifications.length, 1);
    assert.equal(browserNotifications[0].title, 'Local Build');
    assert.equal(browserNotifications[0].opts.icon, `${origin}/apple-touch-icon.png`);
    browserNotifications[0].onclick();
    assert.deepEqual(h.openSessionCalls, ['sess-local']);
    assert.equal(browserNotifications[0].closed, true);

    // 3. Host native fails AND Browser Notification denied -> degrades cleanly to Toast with View
    MockNotification.permission = 'denied';
    h.statusStore.set(new Map([['sess-local', { running: true, completionUnread: false, completionFailed: false }]]));
    binding.setEntries([
      turnEndEntry('completed', { seq: 10, turn: 1 }),
      turnEndEntry('completed', { seq: 11, turn: 2 }),
      turnEndEntry('completed', { seq: 12, turn: 3 }),
    ]);
    h.statusStore.set(new Map([['sess-local', { running: false, completionUnread: true, completionFailed: false }]]));
    await waitClaimSettle(120);

    assert.equal(h.getNotice().sequence, 1);
    assert.equal(h.getNotice().text, 'Task completed: Local Build');
    assert.equal(h.getNotice().sessionId, 'sess-local');

    // 4. Reverse-proxied remote header is rejected by Host HTTP route
    const proxiedRes = await fetch(`${origin}${API_SEND_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
      body: JSON.stringify({ title: 'Blocked', body: 'Remote' }),
    });
    assert.equal(proxiedRes.status, 403);

    h.dispose();
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
    rmSync(runtimeDir, { recursive: true, force: true });
  }
});

test('E2E Multi-tab + Policy preservation in Local Web: two unfocused tabs send only one native notification, focused always shows Toast only', async () => {
  const nativeSends = [];
  const sharedStorage = createMemoryStorage();
  const mockFetch = async (url, init) => {
    if (url === API_CAPABILITIES_PATH) {
      return { ok: true, json: async () => ({ available: true, platform: 'darwin', remoteSession: false }) };
    }
    if (url === API_SEND_PATH) {
      nativeSends.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ ok: true, provider: 'macos-osascript' }) };
    }
    return { ok: false, status: 404 };
  };

  const binding1 = makeBinding();
  const binding2 = makeBinding();
  const common = {
    initialSettings: { policy: 'always' },
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    initialStatus: new Map([['sess-mt', { running: true, completionUnread: false, completionFailed: false }]]),
    initialList: { ids: ['sess-mt'], byId: { 'sess-mt': { id: 'sess-mt', title: 'Multi-tab Job' } }, phase: 'ready' },
    storage: sharedStorage,
    locationMock: { hostname: '127.0.0.1', href: 'http://127.0.0.1:3080/' },
    navigatorMock: { platform: 'MacIntel' },
    fetchMock: mockFetch,
  };

  const tab1 = createClientHarness({ ...common, bindings: new Map([['sess-mt', binding1]]) });
  const tab2 = createClientHarness({ ...common, bindings: new Map([['sess-mt', binding2]]) });
  await waitClaimSettle(30);

  // Both unfocused tabs observe the exact same turn/end -> cross-tab claim ensures ONLY 1 native send
  binding1.setEntries([turnEndEntry('completed', { seq: 40, turn: 1 })]);
  binding2.setEntries([turnEndEntry('completed', { seq: 40, turn: 1 })]);
  const doneStatus = new Map([['sess-mt', { running: false, completionUnread: true, completionFailed: false }]]);
  tab1.statusStore.set(doneStatus);
  tab2.statusStore.set(doneStatus);
  await waitClaimSettle(120);

  assert.equal(nativeSends.length, 1, 'Two unfocused tabs must emit only one Host native notification');
  assert.equal(nativeSends[0].title, 'Multi-tab Job');

  // Focus tab1 -> 'always' must show Toast ONLY in tab1 and NEVER send Host native
  tab1.setFocusState({ visible: true, hasFocus: true });
  tab1.statusStore.set(new Map([['sess-mt', { running: true, completionUnread: false, completionFailed: false }]]));
  tab2.statusStore.set(new Map([['sess-mt', { running: true, completionUnread: false, completionFailed: false }]]));
  binding1.setEntries([turnEndEntry('completed', { seq: 40, turn: 1 }), turnEndEntry('completed', { seq: 41, turn: 2 })]);
  binding2.setEntries([turnEndEntry('completed', { seq: 40, turn: 1 }), turnEndEntry('completed', { seq: 41, turn: 2 })]);
  tab1.statusStore.set(doneStatus);
  tab2.statusStore.set(doneStatus);
  await waitClaimSettle(120);

  assert.equal(nativeSends.length, 1, 'Focused always policy must not fire Host native notification');
  assert.equal(tab1.getNotice().sequence, 1);
  assert.equal(tab2.getNotice().sequence, 0);

  tab1.dispose();
  tab2.dispose();
});

test('E2E Scenario isolation: Desktop, Remote Web (with local helper & SSH tunnel), and Pure Remote never call remote Host native API', async () => {
  const unexpectedHostCalls = [];
  const helperCalls = [];

  class MockNotification {
    static permission = 'granted';
    static instances = [];
    constructor(title, opts) {
      this.title = title;
      this.opts = opts;
      MockNotification.instances.push(this);
    }
  }

  // 1. Desktop (Electron): uses Desktop Notification directly, never calls Host API
  const desktopBinding = makeBinding();
  const desktopH = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    initialStatus: new Map([['sess-d', { running: true, completionUnread: false, completionFailed: false }]]),
    initialList: { ids: ['sess-d'], byId: { 'sess-d': { id: 'sess-d', title: 'Desktop Task' } }, phase: 'ready' },
    bindings: new Map([['sess-d', desktopBinding]]),
    NotificationMock: MockNotification,
    desktopGlobals: { dshDesktopBoot: { ready: () => {} } },
    locationMock: { hostname: '127.0.0.1', href: 'http://127.0.0.1:3080/' },
    fetchMock: async (url) => {
      unexpectedHostCalls.push(url);
      throw new Error('Desktop must never call host native API');
    },
  });
  desktopBinding.setEntries([turnEndEntry('completed', { seq: 1, turn: 1 })]);
  desktopH.statusStore.set(new Map([['sess-d', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle(100);
  assert.equal(unexpectedHostCalls.length, 0);
  assert.equal(MockNotification.instances.length, 1);
  assert.equal(MockNotification.instances[0].title, 'Desktop Task');
  desktopH.dispose();

  // 2. Remote Web with loopback local helper: never calls remote host, delivers to local helper
  const remoteBinding = makeBinding();
  const remoteH = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    initialStatus: new Map([['sess-r', { running: true, completionUnread: false, completionFailed: false }]]),
    initialList: { ids: ['sess-r'], byId: { 'sess-r': { id: 'sess-r', title: 'Remote Job' } }, phase: 'ready' },
    bindings: new Map([['sess-r', remoteBinding]]),
    NotificationMock: MockNotification,
    locationMock: { hostname: 'dsh.company.internal', href: 'https://dsh.company.internal/' },
    localHelperUrl: 'http://127.0.0.1:47890/notify',
    fetchMock: async (url, init) => {
      if (url === 'http://127.0.0.1:47890/notify') {
        helperCalls.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ ok: true }) };
      }
      unexpectedHostCalls.push(url);
      throw new Error(`Unexpected remote host call: ${url}`);
    },
  });
  remoteBinding.setEntries([turnEndEntry('completed', { seq: 2, turn: 1 })]);
  remoteH.statusStore.set(new Map([['sess-r', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle(100);
  assert.equal(unexpectedHostCalls.length, 0);
  assert.equal(helperCalls.length, 1);
  assert.equal(helperCalls[0].title, 'Remote Job');
  remoteH.dispose();

  // 3. SSH tunnel guard (macOS browser on 127.0.0.1 talking to remote Linux host): falls back to Browser Notification, never calls POST /send
  const sshBinding = makeBinding();
  const sshSendCalls = [];
  const sshH = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    initialStatus: new Map([['sess-ssh', { running: true, completionUnread: false, completionFailed: false }]]),
    initialList: { ids: ['sess-ssh'], byId: { 'sess-ssh': { id: 'sess-ssh', title: 'SSH Tunnel Job' } }, phase: 'ready' },
    bindings: new Map([['sess-ssh', sshBinding]]),
    NotificationMock: MockNotification,
    locationMock: { hostname: '127.0.0.1', href: 'http://127.0.0.1:3080/' },
    navigatorMock: { platform: 'MacIntel' },
    fetchMock: async (url) => {
      if (url === API_CAPABILITIES_PATH) {
        return { ok: true, json: async () => ({ available: true, platform: 'linux', remoteSession: false }) };
      }
      sshSendCalls.push(url);
      return { ok: true, json: async () => ({ ok: true }) };
    },
  });
  await waitClaimSettle(30);
  sshBinding.setEntries([turnEndEntry('completed', { seq: 3, turn: 1 })]);
  sshH.statusStore.set(new Map([['sess-ssh', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle(100);
  assert.equal(sshSendCalls.length, 0, 'Platform mismatch over SSH tunnel must never call remote host /send');
  assert.equal(MockNotification.instances.at(-1).title, 'SSH Tunnel Job');
  sshH.dispose();

  // 4. Pure Remote (non-secure remote HTTP without Notification API): degrades cleanly to Toast
  const pureBinding = makeBinding();
  const pureH = createClientHarness({
    initialSettings: { policy: 'unfocused' },
    initialVisibilityState: 'hidden',
    initialHasFocus: false,
    initialStatus: new Map([['sess-pr', { running: true, completionUnread: false, completionFailed: false }]]),
    initialList: { ids: ['sess-pr'], byId: { 'sess-pr': { id: 'sess-pr', title: 'Pure Remote Task' } }, phase: 'ready' },
    bindings: new Map([['sess-pr', pureBinding]]),
    NotificationMock: undefined,
    isSecureContext: false,
    locationMock: { hostname: '192.168.1.88', href: 'http://192.168.1.88:3080/' },
  });
  pureBinding.setEntries([turnEndEntry('completed', { seq: 4, turn: 1 })]);
  pureH.statusStore.set(new Map([['sess-pr', { running: false, completionUnread: true, completionFailed: false }]]));
  await waitClaimSettle(100);
  assert.equal(pureH.getNotice().sequence, 1);
  assert.equal(pureH.getNotice().text, 'Task completed: Pure Remote Task');
  assert.equal(pureH.getNotice().sessionId, 'sess-pr');
  pureH.dispose();
});

test('macOS plugin-owned provider builds .app bundle, copies DSH icon.icns, registers via lsregister, caches, and degrades only on failure', async () => {
  assert.equal(MACOS_NOTIFIER_BUNDLE_ID, 'com.lanterncx.dsh.notifier');
  const { sourcePath, plistTemplatePath } = getMacOsSourcePaths();
  assert.ok(existsSync(sourcePath), 'native/macos/dsh-notifier.m must be packaged in plugin');
  assert.ok(existsSync(plistTemplatePath), 'native/macos/Info.plist.template must be packaged in plugin');
  const objcSource = readFileSync(sourcePath, 'utf8');
  assert.ok(objcSource.includes('delivery-not-confirmed'), 'helper must reject unconfirmed deliveries');
  assert.ok(objcSource.includes('--clear-delivered'), 'helper must support --clear-delivered cleanup');
  assert.ok(objcSource.includes('item.identifier isEqualToString:self.noteIdentifier'), 'helper must confirm exact noteIdentifier');

  const plistRendered = renderMacOsInfoPlist(readFileSync(plistTemplatePath, 'utf8'), {
    appName: 'DeepSeek Harness',
    executableName: 'dsh-notifier',
    iconFile: 'icon.icns',
    bundleId: MACOS_NOTIFIER_BUNDLE_ID,
  });
  assert.ok(plistRendered.includes(`<string>${MACOS_NOTIFIER_BUNDLE_ID}</string>`));
  assert.ok(plistRendered.includes('<string>icon.icns</string>'));
  assert.ok(plistRendered.includes('<key>LSUIElement</key>'));

  const runtimeDir = mkdtempSync(join(tmpdir(), 'dsh-tcn-macos-'));
  const bundlePaths = getMacOsBundlePaths({ runtimeDir });
  const execCalls = [];
  const copiedIcons = [];

  const mockOpts = {
    runtimeDir,
    env: { PATH: '/usr/bin', HOME: '/Users/dev' },
    existsSync: (p) =>
      p === '/usr/bin/clang' ||
      p === '/usr/bin/codesign' ||
      p === '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister' ||
      p === '/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns' ||
      existsSync(p),
    statSync: (p) =>
      p.endsWith('icon.icns') ? { size: 524779, mtimeMs: 1700000000 } : { size: 1, mtimeMs: 1 },
    copyFileSync: (src, dst) => {
      copiedIcons.push({ src, dst });
    },
    execFileAsync: async (cmd, args) => {
      execCalls.push({ cmd, args });
      if (cmd === '/usr/bin/clang') {
        const outIdx = args.indexOf('-o');
        const { writeFileSync } = await import('node:fs');
        writeFileSync(args[outIdx + 1], 'binary-stub', 'utf8');
      }
      return { stdout: '', stderr: '' };
    },
  };

  try {
    // 1. First run builds binary, copies icon.icns, writes Info.plist, signs, and calls lsregister
    const first = await ensureMacOsNotifierReady(mockOpts);
    assert.equal(first.ok, true);
    assert.equal(first.rebuilt, true);
    assert.equal(first.registered, true);
    assert.equal(first.hasIcon, true);
    assert.equal(first.iconSource, 'dsh-app-icns');
    assert.equal(copiedIcons.length, 1);
    assert.equal(copiedIcons[0].src, '/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns');
    assert.equal(copiedIcons[0].dst, bundlePaths.iconDestPath);
    assert.ok(execCalls.some((c) => c.cmd === '/usr/bin/clang' && c.args.includes('-framework') && c.args.includes('Cocoa')));
    assert.ok(execCalls.some((c) => c.cmd.endsWith('/lsregister') && c.args.includes(bundlePaths.appBundlePath)));
    assert.ok(existsSync(bundlePaths.plistPath));
    assert.ok(existsSync(bundlePaths.manifestPath));

    // 2. Second run hits manifest cache and skips recompilation
    const callCountBefore = execCalls.length;
    const second = await ensureMacOsNotifierReady(mockOpts);
    assert.equal(second.ok, true);
    assert.equal(second.rebuilt, false);
    assert.equal(second.reason, 'cached');
    assert.equal(execCalls.length, callCountBefore);

    // 3. Provider probing prioritizes plugin-owned macos-dsh-notifier, with no terminal-notifier
    const providers = probeMacOsProviders({
      ...mockOpts,
      existsSync: (p) => p === '/usr/bin/osascript' || mockOpts.existsSync(p),
    });
    assert.deepEqual(providers.map((p) => p.id), [MACOS_NOTIFIER_PROVIDER_ID, 'macos-osascript']);
    assert.equal(providers[0].pluginOwned, true);
    assert.equal(providers[0].registered, true);
    assert.equal(providers[1].fallback, true);

    // 4. Arg sanitization rejects non-http(s) URLs
    const safeArgs = buildMacOsNotifierArgs({ title: 'Hi', body: 'Done', url: 'http://127.0.0.1:4407/s/1' });
    assert.ok(safeArgs.includes('--open'));
    assert.ok(safeArgs.includes('http://127.0.0.1:4407/s/1'));
    const unsafeArgs = buildMacOsNotifierArgs({ title: 'Hi', body: 'Done', url: 'file:///etc/passwd' });
    assert.ok(!unsafeArgs.includes('--open'));

    // 5. Fallback to osascript ONLY when plugin-owned helper fails or returns delivery-not-confirmed
    const osaArgs = buildOsascriptArgs({ title: 'Quote " $(id)', body: 'Body' });
    assert.equal(osaArgs[1], 'on run argv');
    assert.ok(!osaArgs.slice(0, 6).join('\n').includes('id'));

    const unconfirmedRes = await sendMacOsNotification(
      { title: 'Done', body: 'ok' },
      {
        ...mockOpts,
        providers,
        spawn: createMockAckSpawn({
          ackPayload: () => ({
            ok: false,
            mode: 'deliver',
            found: false,
            delivered: 2,
            identifier: 'new-id',
            bundleId: MACOS_NOTIFIER_BUNDLE_ID,
            pid: 42420,
            lingerSeconds: 0,
            error: 'delivery-not-confirmed',
          }),
        }),
        execFileAsync: async () => ({ stdout: '', stderr: '' }),
      },
    );
    assert.equal(unconfirmedRes.ok, true);
    assert.equal(unconfirmedRes.provider, 'macos-osascript');
    assert.equal(unconfirmedRes.fallbackUsed, true);
    assert.ok(unconfirmedRes.fallbackReason.includes('delivery-not-confirmed'));

    // 6. clearMacOsDeliveredNotifications invokes --clear-delivered and --remove cleanly
    const clearCalls = [];
    const cleared = await clearMacOsDeliveredNotifications({
      ...mockOpts,
      spawn: createMockAckSpawn({
        onSpawn: ({ args }) => clearCalls.push(args),
        ackPayload: () => ({ ok: true, mode: 'clear-delivered', removed: 2, bundleId: MACOS_NOTIFIER_BUNDLE_ID }),
      }),
    });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.removed, 2);
    assert.deepEqual(clearCalls[0], ['--clear-delivered']);

    const removedOne = await clearMacOsDeliveredNotifications({
      ...mockOpts,
      identifier: 'dsh-test-id',
      spawn: createMockAckSpawn({
        onSpawn: ({ args }) => clearCalls.push(args),
        ackPayload: () => ({ ok: true, mode: 'remove', removed: 1, bundleId: MACOS_NOTIFIER_BUNDLE_ID }),
      }),
    });
    assert.equal(removedOne.ok, true);
    assert.equal(removedOne.removed, 1);
    assert.deepEqual(clearCalls[1], ['--remove', 'dsh-test-id']);
  } finally {
    rmSync(runtimeDir, { recursive: true, force: true });
  }
});

test('Windows plugin-owned provider registers AUMID + Start Menu shortcut, sends WinRT Toast via packaged scripts, and degrades gracefully', async () => {
  const { registerScriptPath, toastScriptPath, balloonScriptPath } = getWindowsScriptPaths();
  assert.ok(existsSync(registerScriptPath), 'native/windows/register-aumid.ps1 must be packaged');
  assert.ok(existsSync(toastScriptPath), 'native/windows/send-toast.ps1 must be packaged');
  assert.ok(existsSync(balloonScriptPath), 'native/windows/send-balloon.ps1 must be packaged');

  const registerPs = readFileSync(registerScriptPath, 'utf8');
  assert.ok(registerPs.includes('AppUserModelId'));
  assert.ok(registerPs.includes('System.AppUserModel.ID'));
  assert.ok(registerPs.includes('IPropertyStore'));

  const toastPs = readFileSync(toastScriptPath, 'utf8');
  assert.ok(toastPs.includes('ToastNotificationManager'));
  assert.ok(toastPs.includes('appLogoOverride'));
  assert.ok(toastPs.includes('CreateTextNode'));
  assert.ok(toastPs.includes('activationType'));

  const runtimeDir = mkdtempSync(join(tmpdir(), 'dsh-tcn-win-'));
  const psPath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const winPngIcon = 'C:\\Users\\dev\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\icon.png';
  const winIcoIcon = 'C:\\Users\\dev\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app.ico';
  const shortcutPath = 'C:\\Users\\dev\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\DeepSeek Harness Notifier.lnk';
  const psCalls = [];

  const winOpts = {
    runtimeDir,
    homeDir: 'C:\\Users\\dev',
    env: {
      SystemRoot: 'C:\\Windows',
      LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
      APPDATA: 'C:\\Users\\dev\\AppData\\Roaming',
    },
    existsSync: (p) => p === psPath || p === winPngIcon || p === winIcoIcon || p === shortcutPath || existsSync(p),
    execFileAsync: async (cmd, args, opts) => {
      psCalls.push({ cmd, args, env: opts?.env });
      if (args.includes(registerScriptPath)) {
        return {
          stdout: JSON.stringify({
            ok: true,
            registryOk: true,
            aumid: WINDOWS_PLUGIN_AUMID,
            registryPath: `HKCU:\\Software\\Classes\\AppUserModelId\\${WINDOWS_PLUGIN_AUMID}`,
            shortcutPath,
            shortcutAumidSet: true,
            iconPath: opts?.env?.DSH_NOTIFY_SHORTCUT_ICON || '',
            error: null,
          }),
          stderr: '',
        };
      }
      return {
        stdout: JSON.stringify({ ok: true, aumid: WINDOWS_PLUGIN_AUMID, usedIcon: true, hasActionUrl: true }),
        stderr: '',
      };
    },
  };

  try {
    // 1. DSH Desktop with both app.ico & icon.png: .ico for shortcut/AUMID, .png for WinRT Toast
    assert.equal(resolveWindowsShortcutIcon(winOpts)?.path, winIcoIcon);
    assert.equal(resolveWindowsToastIcon(winOpts)?.path, winPngIcon);
    assert.equal(resolveDshIconPath({ platform: 'win32', ...winOpts }), winPngIcon);

    // 1b. Incomplete registration (shortcutAumidSet: false) must NOT be treated as ready or cached
    const badReg = await ensureWindowsNotifierReady({
      ...winOpts,
      execFileAsync: async () => ({
        stdout: JSON.stringify({
          ok: false,
          registryOk: true,
          shortcutAumidSet: false,
          aumid: WINDOWS_PLUGIN_AUMID,
          shortcutPath,
          error: 'Start Menu shortcut AUMID setup failed: COM access denied',
        }),
        stderr: '',
      }),
    });
    assert.equal(badReg.ok, false);
    assert.equal(badReg.registered, false);
    assert.equal(badReg.shortcutAumidSet, false);
    assert.equal(badReg.state, 'degraded');
    assert.ok(badReg.error.includes('COM access denied'));
    assert.equal(existsSync(join(runtimeDir, 'windows-registration.json')), false, 'Failed registration must not cache ready manifest');

    // 2. Auto-registration invokes register-aumid.ps1 with .ico shortcut icon + plugin AUMID and caches
    const regInv = buildWindowsRegistrationInvocation(winOpts);
    assert.ok(regInv.args.includes('-File'));
    assert.ok(regInv.args.includes(registerScriptPath));
    assert.equal(regInv.env.DSH_NOTIFY_AUMID, WINDOWS_PLUGIN_AUMID);
    assert.equal(regInv.env.DSH_NOTIFY_SHORTCUT_ICON, winIcoIcon);

    const reg1 = await ensureWindowsNotifierReady(winOpts);
    assert.equal(reg1.ok, true);
    assert.equal(reg1.registered, true);
    assert.equal(reg1.registryOk, true);
    assert.equal(reg1.shortcutAumidSet, true);
    assert.equal(reg1.aumid, WINDOWS_PLUGIN_AUMID);
    assert.equal(reg1.hasIcon, true);
    assert.equal(psCalls.length, 1);
    assert.equal(psCalls[0].env.DSH_NOTIFY_SHORTCUT_ICON, winIcoIcon);

    const reg2 = await ensureWindowsNotifierReady(winOpts);
    assert.equal(reg2.ok, true);
    assert.equal(reg2.reason, 'cached');
    assert.equal(psCalls.length, 1, 'Cached Windows registration must not re-run PowerShell');

    // 3. Probing reports plugin-owned windows-dsh-toast first
    const winProviders = probeWindowsProviders({ ...winOpts, windowsStatus: reg1 });
    assert.deepEqual(winProviders.map((p) => p.id), [WINDOWS_TOAST_PROVIDER_ID, 'windows-winforms-balloon']);
    assert.equal(winProviders[0].pluginOwned, true);
    assert.equal(winProviders[0].registered, true);
    assert.equal(winProviders[0].aumid, WINDOWS_PLUGIN_AUMID);

    // 4. Invocation passes payload strictly via env (.png for WinRT Toast, .ico for WinForms Balloon)
    const { args: winArgs, env: winEnv } = buildWindowsPowerShellInvocation(
      WINDOWS_TOAST_PROVIDER_ID,
      { title: 'Done; calc', body: 'Body', url: 'http://127.0.0.1:4407/s/1' },
      { ...winOpts, baseEnv: {}, aumid: WINDOWS_PLUGIN_AUMID },
    );
    assert.ok(winArgs.includes(toastScriptPath));
    assert.ok(!winArgs.join(' ').includes('calc'));
    assert.equal(winEnv.DSH_NOTIFY_TITLE, 'Done; calc');
    assert.equal(winEnv.DSH_NOTIFY_ICON, winPngIcon);
    assert.equal(winEnv.DSH_NOTIFY_AUMID, WINDOWS_PLUGIN_AUMID);
    assert.equal(winEnv.DSH_NOTIFY_URL, 'http://127.0.0.1:4407/s/1');

    const { env: balloonEnv } = buildWindowsPowerShellInvocation(
      'windows-winforms-balloon',
      { title: 'Done', body: 'Body' },
      { ...winOpts, baseEnv: {} },
    );
    assert.equal(balloonEnv.DSH_NOTIFY_ICON, winIcoIcon);

    // 5. Primary WinRT Toast succeeds with registered AUMID and .png icon
    const toastRes = await sendWindowsNotification(
      { title: 'Done', body: 'ok', url: 'http://127.0.0.1:4407/s/1' },
      { ...winOpts, providers: winProviders },
    );
    assert.equal(toastRes.ok, true);
    assert.equal(toastRes.provider, WINDOWS_TOAST_PROVIDER_ID);
    assert.equal(toastRes.pluginOwned, true);
    assert.equal(toastRes.fallbackUsed, false);
    assert.equal(toastRes.aumid, WINDOWS_PLUGIN_AUMID);
    assert.equal(toastRes.usedIcon, true);
    assert.equal(psCalls.at(-1).env.DSH_NOTIFY_ICON, winPngIcon);

    // 6. WinRT Toast failure falls back to WinForms balloon with fallbackUsed: true
    let winAttempt = 0;
    const winFallback = await sendWindowsNotification(
      { title: 'Done', body: 'ok' },
      {
        ...winOpts,
        providers: winProviders,
        execFileAsync: async () => {
          winAttempt += 1;
          if (winAttempt === 1) throw new Error('WinRT blocked');
          return { stdout: '{"ok":true,"provider":"windows-winforms-balloon","usedIcon":true}', stderr: '' };
        },
      },
    );
    assert.equal(winFallback.ok, true);
    assert.equal(winFallback.provider, 'windows-winforms-balloon');
    assert.equal(winFallback.fallbackUsed, true);

    // 7. SSH host auto-disable + public capabilities strip local iconPath and include diagnostics
    const sshCaps = probeHostCapabilities({
      platform: 'darwin',
      env: { SSH_CONNECTION: '1.2.3.4 1111 5.6.7.8 22', PATH: '/usr/bin' },
      existsSync: () => true,
    });
    assert.equal(sshCaps.available, false);
    assert.equal(sshCaps.reason, 'remote-host-session');
    assert.equal(sshCaps.diagnostics.state, 'skipped');

    const localCaps = probeHostCapabilities({
      platform: 'win32',
      ...winOpts,
      providerSetup: reg1,
    });
    const pubCaps = toPublicCapabilities(localCaps);
    assert.equal(pubCaps.hasDshIcon, true);
    assert.equal(pubCaps.preferredProvider, WINDOWS_TOAST_PROVIDER_ID);
    assert.equal(pubCaps.diagnostics.state, 'ready');
    assert.equal(pubCaps.diagnostics.registered, true);
    assert.equal('iconPath' in pubCaps, false);
  } finally {
    rmSync(runtimeDir, { recursive: true, force: true });
  }
});
