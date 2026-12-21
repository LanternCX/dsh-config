import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as hostPlugin from './index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createMockSnapshotStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    set: (next) => {
      value = next;
      for (const fn of listeners) fn();
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function loadClientModule(overrides = {}) {
  const code = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  let loaded = null;
  const closeTopModalCalls = [];
  const primitives = {
    Modal: () => null,
    ShortcutKeys: () => null,
    StateDot: () => null,
    Toast: () => null,
    closeTopModal: (doc) => closeTopModalCalls.push(doc),
    relativeTime: null,
    IconSearchOutlineRegular: () => null,
    IconCloseOutlineRegular: () => null,
    IconNewChatOutlineRegular: () => null,
    IconPanelLeftOutlineRegular: () => null,
    IconLayersOutlineRegular: () => null,
    IconWarningOutlineRegular: () => null,
    ...overrides.primitives,
  };
  const fakeRequire = (id) => {
    if (id === 'react') {
      return {
        Fragment: Symbol('Fragment'),
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
        useRef: (v) => ({ current: v }),
        useMemo: (fn) => fn(),
        useEffect: () => {},
      };
    }
    if (id === '@deepseek-ai/dsh-client-store') {
      return { createSnapshotStore: createMockSnapshotStore };
    }
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
      return primitives;
    }
    throw new Error(`Unexpected require: ${id}`);
  };

  const fakeWindow = {
    __ModuleLoader__: {
      load: (entry) => {
        loaded = entry;
      },
    },
  };
  const runner = new Function('window', code);
  runner(fakeWindow);
  assert.ok(loaded && typeof loaded.factory === 'function', 'client.js should register via __ModuleLoader__.load');
  const mod = loaded.factory(fakeRequire);
  return { mod, meta: loaded.meta(), closeTopModalCalls };
}

function makeTranslator(dict) {
  return (key, params = {}) => {
    let text = dict[key] ?? key;
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
    return text;
  };
}

test('host entry and manifest metadata are aligned', () => {
  assert.equal(hostPlugin.name, 'command-palette');
  assert.deepEqual(hostPlugin.inject, []);
  assert.equal(typeof hostPlugin.apply, 'function');
  assert.doesNotThrow(() => hostPlugin.apply());

  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-plugin-command-palette');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-shortcuts'));
  assert.ok(pkg.dsh.client.external.includes('@deepseek-ai/dsh-client-ui-primitives/client'));
});

test('i18n dictionaries have full zh/en parity and stylesheet uses DSH tokens', () => {
  const { mod, meta } = loadClientModule();
  const enKeys = Object.keys(mod.en).sort();
  const zhKeys = Object.keys(mod.zh).sort();
  assert.deepEqual(zhKeys, enKeys);
  for (const key of enKeys) {
    assert.ok(mod.en[key].trim().length > 0, `en.${key} should be non-empty`);
    assert.ok(mod.zh[key].trim().length > 0, `zh.${key} should be non-empty`);
  }
  const css = meta.stylesheets['client.css'].text();
  assert.ok(css.includes('--dsw-alias-label-primary'));
  assert.ok(css.includes('--dsw-alias-interactive-bg-hover'));
});

test('shortcut registration wires into DSH native shortcuts and toggles palette cleanly', () => {
  const { mod, closeTopModalCalls } = loadClientModule();
  const registeredLocales = [];
  const registeredShortcuts = [];
  const registeredSlots = [];
  const effects = [];

  const ctx = {
    effect: (fn) => {
      const dispose = fn();
      effects.push(dispose);
      return dispose;
    },
    locale: {
      register: (ns, dicts) => {
        registeredLocales.push({ ns, dicts });
        return () => {};
      },
      bind: () => makeTranslator(mod.zh),
    },
    shortcuts: {
      catalog: createMockSnapshotStore([]),
      register: (cmd) => {
        registeredShortcuts.push(cmd);
        return () => { cmd._disposed = true; };
      },
    },
    slots: {
      inject: (name, fn) => {
        assert.equal(name, 'shell.overlay');
        return fn();
      },
      register: (spec, comp) => {
        registeredSlots.push({ spec, comp });
        return () => { spec._disposed = true; };
      },
    },
    sessions: { list: createMockSnapshotStore({ ids: [], byId: {}, phase: 'ready' }) },
    workspaces: { list: createMockSnapshotStore({ items: [], archivedSessionIds: [], pinnedSessionIds: [], phase: 'ready' }) },
    uiWorkspace: { openSession: () => {}, startSession: () => {}, openWorkspace: async () => {} },
    layout: { panelInfo: createMockSnapshotStore({ activePanelId: null }), toggleSidebar: () => {}, selectPanel: () => {} },
  };

  mod.apply(ctx);
  assert.equal(registeredLocales.length, 1);
  assert.equal(registeredLocales[0].ns, 'commandPalette');
  assert.equal(registeredShortcuts.length, 1);
  assert.equal(registeredSlots.length, 1);

  const cmd = registeredShortcuts[0];
  assert.equal(cmd.id, 'commandPalette.open');
  assert.equal(cmd.label(), '命令面板');
  assert.deepEqual(cmd.defaults['desktop:macos'], { code: 'KeyP', modifiers: ['primary', 'shift'] });
  assert.deepEqual(cmd.defaults['desktop:windows'], { code: 'KeyP', modifiers: ['primary', 'shift'] });
  assert.deepEqual(cmd.defaults['desktop:linux'], { code: 'KeyP', modifiers: ['primary', 'shift'] });
  assert.deepEqual(cmd.defaults['web:macos'], { code: 'KeyK', modifiers: ['primary', 'shift'] });
  assert.deepEqual(cmd.defaults['web:windows'], { code: 'KeyK', modifiers: ['primary', 'shift'] });
  assert.equal(cmd.defaults['web:linux'], undefined);
  assert.ok(cmd.regions.includes('page'));
  assert.ok(cmd.regions.includes('editable'));
  assert.ok(cmd.modals.includes('command-palette'));

  // Blocked by unrelated modal (e.g. settings).
  assert.deepEqual(cmd.resolve({ modal: 'settings', target: null }), { status: 'blocked', reason: 'modal' });

  // Open on page, then toggle closed when modal is command-palette.
  const openRes = cmd.resolve({ modal: null, target: null });
  assert.equal(openRes.status, 'handled');
  openRes.run();
  const controller = registeredSlots[0].spec.inject().controller;
  assert.equal(controller.state.getSnapshot().open, true);

  const closeRes = cmd.resolve({ modal: 'command-palette', target: null });
  assert.equal(closeRes.status, 'handled');
  closeRes.run();
  assert.equal(controller.state.getSnapshot().open, false);
  assert.equal(closeTopModalCalls.length, 0); // no document in VM sandbox

  // Disposing effects cleans up both slot and shortcut.
  for (const dispose of effects) if (typeof dispose === 'function') dispose();
  assert.equal(cmd._disposed, true);
  assert.equal(registeredSlots[0].spec._disposed, true);
});

test('session filtering and item ranking prioritize current, pinned, then recent ordinary sessions', () => {
  const { mod } = loadClientModule();
  const t = makeTranslator(mod.en);
  const now = 1_700_000_000_000;
  const sessionList = {
    phase: 'ready',
    ids: ['s-old', 's-side', 's-sub', 's-archived', 's-blank-other', 's-pinned', 's-current', 's-recent'],
    byId: {
      's-old': { id: 's-old', displayTitle: 'Old Chat', updatedAt: now - 3_600_000, retainedBy: {} },
      's-side': { id: 's-side', displayTitle: 'Side Chat', origin: 'side', updatedAt: now - 1000, retainedBy: {} },
      's-sub': { id: 's-sub', displayTitle: 'Subagent', origin: 'subagent', updatedAt: now - 1000, retainedBy: {} },
      's-archived': { id: 's-archived', displayTitle: 'Archived Chat', updatedAt: now - 1000, retainedBy: {} },
      's-blank-other': { id: 's-blank-other', displayTitle: 'Blank', blank: true, updatedAt: now - 500, retainedBy: {} },
      's-pinned': { id: 's-pinned', displayTitle: 'Pinned Chat', updatedAt: now - 7_200_000, retainedBy: {} },
      's-current': { id: 's-current', displayTitle: 'Active Blank', blank: true, updatedAt: now - 9_000_000, retainedBy: { mainView: 1 } },
      's-recent': { id: 's-recent', displayTitle: 'Recent Auth Fix', cwd: '/Users/dev/my-app', updatedAt: now - 120_000, running: true, retainedBy: {} },
    },
  };
  const workspaceSnapshot = {
    items: [{ workspaceId: 'ws-1', title: 'My App', path: '/Users/dev/my-app', sessionIds: ['s-recent', 's-pinned'] }],
    archivedSessionIds: ['s-archived'],
    pinnedSessionIds: ['s-pinned'],
    phase: 'ready',
  };
  const shortcutCatalog = [
    { id: 'session.new', keys: ['⌘', '⌥', 'N'] },
    { id: 'sidebar.left.toggle', keys: ['⌘', '⌥', 'B'] },
  ];

  const items = mod.buildPaletteItems({
    sessionList,
    workspaceSnapshot,
    shortcutCatalog,
    panelInfo: { activePanelId: 'forge' },
    capabilities: { openSession: true, startSession: true, openWorkspace: true, toggleSidebar: true, selectPanel: true },
    t,
    now,
  });

  const sessionIds = items.filter((i) => i.kind === 'session').map((i) => i.sessionId);
  assert.deepEqual(sessionIds, ['s-current', 's-pinned', 's-recent', 's-old']);
  assert.equal(items[0].isCurrent, true);
  assert.equal(items[1].isPinned, true);
  assert.equal(items[2].running, true);
  assert.ok(items[2].subtitle.includes('My App'));

  const commandIds = items.filter((i) => i.kind === 'command').map((i) => i.id);
  assert.deepEqual(commandIds, ['command:new-session', 'command:toggle-sidebar', 'command:return-conversation']);
  assert.deepEqual(items.find((i) => i.id === 'command:new-session').shortcutKeys, ['⌘', '⌥', 'N']);

  // Fuzzy search: subsequence, multi-token, bilingual keywords, and no-results.
  const fuzzy = mod.rankItems(items, 'raf');
  assert.equal(fuzzy[0].id, 'session:s-recent');

  const multiToken = mod.rankItems(items, 'my app auth');
  assert.equal(multiToken[0].id, 'session:s-recent');

  const bilingualCmd = mod.rankItems(items, '新建');
  assert.equal(bilingualCmd[0].id, 'command:new-session');

  const noMatch = mod.rankItems(items, 'zzzz-not-found-123');
  assert.deepEqual(noMatch, []);
});

test('keyboard navigation skips disabled items and supports wrapping and Home/End', () => {
  const { mod } = loadClientModule();
  const items = [
    { id: 'a', disabled: true },
    { id: 'b', disabled: false },
    { id: 'c', disabled: true },
    { id: 'd', disabled: false },
  ];

  assert.equal(mod.findBoundaryEnabledIndex(items, false), 1);
  assert.equal(mod.findBoundaryEnabledIndex(items, true), 3);
  assert.equal(mod.findNextEnabledIndex(items, 1, 1), 3);
  assert.equal(mod.findNextEnabledIndex(items, 3, 1), 1);
  assert.equal(mod.findNextEnabledIndex(items, 1, -1), 3);
  assert.equal(mod.findNextEnabledIndex([], 0, 1), -1);
  assert.equal(mod.findNextEnabledIndex([{ id: 'x', disabled: true }], 0, 1), -1);
});

test('IME composition detection guards keyboard handling during composition', () => {
  const { mod } = loadClientModule();
  assert.equal(mod.isImeComposingEvent({ isComposing: true }, false), true);
  assert.equal(mod.isImeComposingEvent({ nativeEvent: { isComposing: true } }, false), true);
  assert.equal(mod.isImeComposingEvent({ keyCode: 229 }, false), true);
  assert.equal(mod.isImeComposingEvent({ key: 'Enter' }, true), true);
  assert.equal(mod.isImeComposingEvent({ key: 'Enter', isComposing: false, keyCode: 13 }, false), false);
});

test('controller dispatches jumps, handles failures, and restores focus on cancel close', async () => {
  const { mod } = loadClientModule();
  const t = makeTranslator(mod.en);
  const calls = [];
  let focusCalls = 0;
  const triggerEl = {
    isConnected: true,
    focus: () => { focusCalls += 1; },
  };
  let shouldFailWorkspace = false;

  const ctx = {
    uiWorkspace: {
      openSession: (target) => calls.push(['openSession', target]),
      startSession: () => calls.push(['startSession']),
      openWorkspace: async (id) => {
        calls.push(['openWorkspace', id]);
        if (shouldFailWorkspace) throw new Error('boom');
      },
    },
    layout: {
      panelInfo: createMockSnapshotStore({ activePanelId: 'panel-1' }),
      toggleSidebar: () => calls.push(['toggleSidebar']),
      selectPanel: (id) => calls.push(['selectPanel', id]),
    },
  };

  const controller = mod.createPaletteController(ctx, {
    document: { activeElement: triggerEl },
    requestAnimationFrame: (fn) => fn(),
  });

  // Cancel close restores previous focus.
  controller.open();
  assert.equal(controller.state.getSnapshot().open, true);
  controller.close();
  assert.equal(controller.state.getSnapshot().open, false);
  assert.equal(focusCalls, 1);

  // Opening a session navigates, clears activePanelId, and does not steal focus back.
  controller.open();
  const okSession = await controller.executeItem({ id: 'session:s1', kind: 'session', sessionId: 's1' }, t);
  assert.equal(okSession, true);
  assert.deepEqual(calls, [['openSession', 's1'], ['selectPanel', null]]);
  assert.equal(focusCalls, 1);

  // Toggle sidebar closes and restores focus.
  controller.open();
  await controller.executeItem({ id: 'command:toggle-sidebar', kind: 'command', action: 'toggle-sidebar' }, t);
  assert.equal(focusCalls, 2);
  assert.deepEqual(calls[2], ['toggleSidebar']);

  // New session dispatches startSession.
  controller.open();
  await controller.executeItem({ id: 'command:new-session', kind: 'command', action: 'new-session' }, t);
  assert.deepEqual(calls[3], ['startSession']);

  // Async workspace open failure reports error toast and clears busy state.
  shouldFailWorkspace = true;
  controller.open();
  const okWs = await controller.executeItem({ id: 'workspace:ws1', kind: 'workspace', workspaceId: 'ws1' }, t);
  assert.equal(okWs, false);
  assert.equal(controller.state.getSnapshot().busyItemId, null);
  assert.equal(controller.state.getSnapshot().error, mod.en['error.actionFailed']);
  controller.dismissError();
  assert.equal(controller.state.getSnapshot().error, null);
});
