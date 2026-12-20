import test from 'node:test';
import assert from 'node:assert/strict';

import {
  name,
  inject,
  apply,
  parseRewindCommand,
  resolveTargetTurn,
  extractUserTurns,
  buildRewindSeed,
} from './index.mjs';

test('plugin exports contract', () => {
  assert.equal(name, 'message-edit-rewind');
  assert.deepEqual(inject, ['sessions', 'systemPrompt']);
  assert.equal(typeof apply, 'function');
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
  assert.equal(parseRewindCommand('/rewinding'), null);
  assert.equal(parseRewindCommand('/editor test'), null);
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
  assert.equal(resolveTargetTurn(turns, -4), null);
  assert.equal(resolveTargetTurn([], -1), null);
});

test('buildRewindSeed cuts before target user message and preceding turn/start', () => {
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
  assert.equal(turns[1].eventIndex, 4);

  const built = buildRewindSeed(events, turns[1].eventIndex);
  assert.equal(built.cutExclusive, 3);
  assert.equal(built.boundarySeq, 2);
  assert.equal(built.inheritedEventCount, 3);
  assert.deepEqual(built.seed.map((e) => e.seq), [0, 1, 2]);

  const builtFirst = buildRewindSeed(events, turns[0].eventIndex);
  assert.equal(builtFirst.cutExclusive, 0);
  assert.equal(builtFirst.boundarySeq, -1);
  assert.deepEqual(builtFirst.seed, []);

  assert.equal(buildRewindSeed(events, 99), null);
  assert.equal(buildRewindSeed(null, 0), null);
});

test('apply handles /rewind list and plan-only /rewind via session/event', async () => {
  const listeners = new Map();
  const emitted = [];
  let promptSpec = null;
  let cleanup = null;

  const ctx = {
    sessions: new Map(),
    systemPrompt: {
      context(spec) {
        promptSpec = spec;
      },
    },
    on(event, fn) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
      return () => {
        const cur = listeners.get(event) ?? [];
        listeners.set(event, cur.filter((f) => f !== fn));
      };
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    effect(fn) {
      cleanup = fn();
    },
  };

  apply(ctx);
  assert.equal(promptSpec.name, 'message-edit-rewind');

  const session = { id: 's1', header: { id: 's1' } };
  const fire = (ev) => {
    for (const fn of listeners.get('session/event') ?? []) fn(session, ev);
  };

  fire({ seq: 1, type: 'user/message', data: { id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] } });
  fire({ seq: 2, type: 'user/message', data: { id: 'm2', source: { kind: 'user' }, content: [{ type: 'text', text: '/rewind list' }] } });
  fire({ seq: 3, type: 'user/message', data: { id: 'm3', source: { kind: 'user' }, content: [{ type: 'text', text: '/rewind' }] } });

  await new Promise((r) => setTimeout(r, 20));

  const listed = emitted.find((e) => e.event === 'message-edit-rewind/listed');
  assert.ok(listed);
  assert.equal(listed.payload.turns.length, 1);

  const completed = emitted.find((e) => e.event === 'message-edit-rewind/completed');
  assert.ok(completed);
  assert.equal(completed.payload.mode, 'plan-only');
  assert.equal(completed.payload.targetIndex, 1);
  assert.match(promptSpec.text({ session }), /<message-edit-rewind status="ephemeral">/);

  cleanup();
});

test('client plugin mounts via remote.$mount + ctx.inject, registers slots/commands/menus, and forks via remote.session', async () => {
  const clientMod = await import('./client.mjs');
  const injectedSlots = [];
  const registeredSlots = [];
  const registeredCommands = [];
  const registeredMenus = [];
  const sentMessages = [];
  const effects = [];
  let mountedContribution = null;
  let remoteDisposed = false;
  let uiDisposed = false;
  let injectedDeps = null;
  let localeReg = null;

  assert.deepEqual(clientMod.inject, [
    'remote',
    'slots',
    'locale',
    'commandUi',
    'conversation',
    'contextMenus',
  ]);

  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useSyncExternalStore: (_sub, getSnap) => getSnap(),
  };

  const scopedCtx = {
    locale: {
      register(ns, dicts) {
        localeReg = { ns, dicts };
        return () => {};
      },
      bind: () => (key) => key,
    },
    commandUi: {
      register(cmd) {
        registeredCommands.push(cmd);
        return () => {};
      },
    },
    contextMenus: {
      register(menu) {
        registeredMenus.push(menu);
        return () => {};
      },
    },
    slots: {
      inject(slotName, factory) {
        injectedSlots.push(slotName);
        return factory();
      },
      register(opts, Component) {
        registeredSlots.push({ opts, Component });
        return () => {};
      },
    },
    remote: {
      session: {
        async sendMessage(sessionId, payload) {
          sentMessages.push({ sessionId, payload });
          return { ok: true };
        },
      },
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
    },
  };

  const rootCtx = {
    remote: {
      async $mount(contribution) {
        mountedContribution = contribution;
        return async () => {
          remoteDisposed = true;
        };
      },
    },
    inject(deps, callback) {
      injectedDeps = deps;
      const promise = Promise.resolve().then(() => callback(scopedCtx));
      promise.dispose = async () => {
        uiDisposed = true;
        for (const dispose of effects.splice(0)) dispose();
      };
      return promise;
    },
  };

  const dispose = await clientMod.apply(rootCtx, { React: fakeReact });

  assert.equal(mountedContribution?.package, 'dsh-plugin-message-edit-rewind');
  assert.deepEqual(injectedDeps, [
    'remote.session',
    'slots',
    'locale',
    'commandUi',
    'conversation',
    'contextMenus',
  ]);
  assert.equal(localeReg.ns, 'messageEditRewind');
  assert.deepEqual(
    registeredCommands.map((c) => c.name),
    ['edit', 'rewind'],
  );
  assert.equal(registeredMenus.length, 1);
  assert.deepEqual(injectedSlots, [
    'conversation.chat.user-actions',
    'conversation.input.dock',
    'settings.general.item',
  ]);
  assert.deepEqual(
    registeredSlots.map((s) => s.opts.name),
    ['conversation.chat.user-actions', 'conversation.input.dock', 'settings.general.item'],
  );

  const actionsSlot = registeredSlots.find((s) => s.opts.name === 'conversation.chat.user-actions');
  const dockSlot = registeredSlots.find((s) => s.opts.name === 'conversation.input.dock');
  const settingsSlot = registeredSlots.find((s) => s.opts.name === 'settings.general.item');
  const { controller, settings, fallbackT } = actionsSlot.opts.inject();

  // Render user actions and click Edit using snapshot fallback text
  const actionsTree = actionsSlot.Component({
    sessionId: 's1',
    messageId: 'm2',
    controller,
    settings,
    fallbackT,
    useChat: (selector) =>
      selector({
        nodes: [
          { kind: 'user-message', messageId: 'm1', seq: 1, text: 'first prompt' },
          { kind: 'user-message', messageId: 'm2', seq: 4, text: 'old prompt' },
        ],
      }),
  });
  assert.equal(actionsTree.children.length, 2);
  actionsTree.children[0].props.onClick();

  const dockTree = dockSlot.Component({ sessionId: 's1', controller, settings, fallbackT });
  assert.ok(dockTree);
  assert.equal(controller.getDraft('s1')?.originalText, 'old prompt');
  assert.equal(controller.getDraft('s1')?.turnIndex, 2);

  controller.updateDraft('s1', 'updated prompt');
  const res = await controller.submitDraft('s1');
  assert.equal(res.ok, true);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].sessionId, 's1');
  assert.equal(sentMessages[0].payload.content[0].text, '/edit #2 updated prompt');
  assert.equal(controller.getDraft('s1'), null);

  // Settings toggle renders and disables opening drafts + hides user actions
  const settingsTree = settingsSlot.Component({ settings, fallbackT });
  assert.ok(settingsTree);
  settings.setEnabled(false);
  assert.equal(controller.openDraft('s1', { mode: 'rewind', turnIndex: 1 }), null);
  assert.equal(
    actionsSlot.Component({ sessionId: 's1', controller, settings, text: 'hi' }),
    null,
  );

  await dispose();
  assert.equal(uiDisposed, true);
  assert.equal(remoteDisposed, true);
});

test('mountClient rolls back remote and ui handles if ctx.inject fails', async () => {
  const clientMod = await import('./client.mjs');
  let remoteDisposed = false;
  let uiDisposed = false;

  const ctx = {
    remote: {
      async $mount() {
        return async () => {
          remoteDisposed = true;
        };
      },
    },
    inject() {
      const rejected = Promise.reject(new Error('inject failed'));
      rejected.dispose = async () => {
        uiDisposed = true;
      };
      return rejected;
    },
  };

  await assert.rejects(() => clientMod.apply(ctx), /inject failed/);
  assert.equal(uiDisposed, true);
  assert.equal(remoteDisposed, true);
});

test('browser client.js registers module via window.__ModuleLoader__.load and honors mount/inject contract', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const clientPath = join(dirname(fileURLToPath(import.meta.url)), 'client.js');
  const code = readFileSync(clientPath, 'utf8');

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

  assert.equal(loaded.id, 'dsh-plugin-message-edit-rewind');
  const mod = loaded.factory(() => ({
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useSyncExternalStore: (_s, g) => g(),
  }));
  assert.equal(typeof mod.apply, 'function');
  assert.deepEqual(mod.inject, [
    'remote',
    'slots',
    'locale',
    'commandUi',
    'conversation',
    'contextMenus',
  ]);

  const slotNames = [];
  let mountedPkg = null;
  let injectedDeps = null;
  let remoteDisposed = false;
  let uiDisposed = false;

  const scopedCtx = {
    locale: { register: () => () => {}, bind: () => (k) => k },
    commandUi: { register: () => () => {} },
    contextMenus: { register: () => () => {} },
    slots: {
      inject: (_name, factory) => factory(),
      register: (opts) => {
        slotNames.push(opts.name);
        return () => {};
      },
    },
    remote: {
      session: { sendMessage: async () => ({ ok: true }) },
    },
    effect: (cb) => cb(),
  };

  const dispose = await mod.apply({
    remote: {
      async $mount(contribution) {
        mountedPkg = contribution.package;
        return async () => {
          remoteDisposed = true;
        };
      },
    },
    inject(deps, cb) {
      injectedDeps = deps;
      const p = Promise.resolve().then(() => cb(scopedCtx));
      p.dispose = async () => {
        uiDisposed = true;
      };
      return p;
    },
  });

  assert.equal(mountedPkg, 'dsh-plugin-message-edit-rewind');
  assert.deepEqual(injectedDeps, [
    'remote.session',
    'slots',
    'locale',
    'commandUi',
    'conversation',
    'contextMenus',
  ]);
  assert.deepEqual(slotNames, [
    'conversation.chat.user-actions',
    'conversation.input.dock',
    'settings.general.item',
  ]);

  await dispose();
  assert.equal(uiDisposed, true);
  assert.equal(remoteDisposed, true);
});
