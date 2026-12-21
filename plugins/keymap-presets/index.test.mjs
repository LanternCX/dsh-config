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

function loadClientModule() {
  const code = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  let loaded = null;
  const fakeRequire = (id) => {
    if (id === 'react') {
      return {
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
        useState: (init) => [init, () => {}],
        useMemo: (fn) => fn(),
      };
    }
    if (id === '@deepseek-ai/dsh-client-store') {
      return { createSnapshotStore: createMockSnapshotStore };
    }
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
      return {
        Menu: () => null,
        Toast: () => null,
        IconChevronDownOutlineRegular: () => null,
        IconCheckOutlineRegular: () => null,
        IconWarningOutlineRegular: () => null,
      };
    }
    throw new Error(`Unexpected require: ${id}`);
  };
  const fakeWindow = {
    __ModuleLoader__: {
      load: (entry) => { loaded = entry; },
    },
  };
  new Function('window', code)(fakeWindow);
  assert.ok(loaded && typeof loaded.factory === 'function');
  return { mod: loaded.factory(fakeRequire), meta: loaded.meta() };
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

// Mirrors DSH 0.3.0-rc.4 isWebBindingAllowed + Chrome macOS/Windows blocked menu shortcuts.
function isDshWebBindingAllowed(norm, platform) {
  if (!norm || norm.secondCode) return false;
  const primary = platform === 'macos' ? 'meta' : 'control';
  if (platform === 'macos' || platform === 'windows') {
    if (norm.modifiers.length >= 3) return true;
    if (norm.modifiers.length === 1 && (
      (['Comma', 'Backslash'].includes(norm.code) && norm.modifiers[0] === primary)
      || (norm.code === 'Backquote' && norm.modifiers[0] === 'control')
    )) return true;
    if (norm.modifiers.length === 2 && norm.modifiers.includes(primary)
      && (norm.modifiers.includes('alt') || norm.modifiers.includes('shift'))) return true;
  }
  return (norm.code === 'Slash' && norm.modifiers.length === 1 && norm.modifiers[0] === primary)
    || (['Comma', 'Period'].includes(norm.code) && norm.modifiers.length === 2 && norm.modifiers.includes(primary) && norm.modifiers.includes('shift'));
}

const CHROME_BLOCKED_WEB_KEYS = new Set([
  'shift+meta+KeyP', 'control+shift+KeyP',
  'shift+meta+KeyN', 'control+shift+KeyN',
  'shift+meta+KeyT', 'control+shift+KeyT',
  'shift+meta+KeyW', 'control+shift+KeyW',
  'shift+meta+KeyR', 'control+shift+KeyR',
  'alt+meta+KeyI', 'alt+meta+KeyJ', 'alt+meta+KeyC', 'alt+meta+KeyL', 'alt+meta+KeyF',
]);

function createFakeShortcutsService({ mod, runtime = 'web', platform = 'macos', defaultsById, failAtCall = -1 }) {
  const overrides = new Map();
  let rev = 1;
  let editCalls = 0;

  const computeCatalog = () => Object.entries(defaultsById).map(([id, def]) => {
    const modified = overrides.has(id);
    const raw = modified ? overrides.get(id) : def;
    const binding = raw ? mod.normalizeBindingForPlatform(raw, platform) : null;
    return { id, label: id, binding, modified, conflicts: [], issue: null };
  });

  const catalog = createMockSnapshotStore(computeCatalog());
  const makeConfigSnap = () => ({
    status: 'ready',
    revision: `rev-${rev}`,
    sequence: rev,
    document: {
      schemaVersion: 1,
      profiles: { [`${runtime}:${platform}`]: Object.fromEntries(overrides.entries()) },
    },
  });
  const config = createMockSnapshotStore(makeConfigSnap());

  const refresh = () => {
    rev += 1;
    catalog.set(computeCatalog());
    config.set(makeConfigSnap());
  };

  return {
    runtime,
    platform,
    catalog,
    config,
    describeBinding: (binding) => {
      if (!binding) return { binding: null, keys: [], issue: null, conflicts: [] };
      const norm = mod.normalizeBindingForPlatform(binding, platform);
      const issue = runtime === 'web' && !isDshWebBindingAllowed(norm, platform) ? 'unsupported-browser' : null;
      const key = mod.bindingKey(norm, platform);
      const conflicts = catalog.getSnapshot()
        .filter((row) => row.binding && mod.bindingKey(row.binding, platform) === key)
        .map((row) => row.id);
      return { binding: norm, keys: [], issue, conflicts };
    },
    edit: async (op, revision) => {
      editCalls += 1;
      if (revision !== config.getSnapshot().revision) {
        return { status: 'stale', snapshot: config.getSnapshot() };
      }
      if (failAtCall > 0 && editCalls === failAtCall) {
        return { status: 'write-failed', snapshot: config.getSnapshot() };
      }
      if (op.type === 'set') {
        if (op.binding !== null) {
          const tKey = mod.bindingKey(op.binding, platform);
          const displaced = catalog.getSnapshot().find(
            (row) => row.id !== op.id && row.binding && mod.bindingKey(row.binding, platform) === tKey,
          );
          if (displaced) {
            return { status: 'conflict', conflicts: [displaced.id], snapshot: config.getSnapshot() };
          }
        }
        overrides.set(op.id, op.binding);
      } else if (op.type === 'reset') {
        const def = defaultsById[op.id];
        if (def) {
          const dKey = mod.bindingKey(def, platform);
          const displaced = catalog.getSnapshot().find(
            (row) => row.id !== op.id && row.binding && mod.bindingKey(row.binding, platform) === dKey,
          );
          if (displaced) {
            return { status: 'conflict', conflicts: [displaced.id], snapshot: config.getSnapshot() };
          }
        }
        overrides.delete(op.id);
      } else if (op.type === 'reset-all') {
        overrides.clear();
      }
      refresh();
      return { status: 'saved', snapshot: config.getSnapshot() };
    },
  };
}

test('host entry, manifest, and i18n parity are aligned', () => {
  assert.equal(hostPlugin.name, 'keymap-presets');
  assert.deepEqual(hostPlugin.inject, []);
  assert.doesNotThrow(() => hostPlugin.apply());

  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-plugin-keymap-presets');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-shortcuts'));

  const { mod, meta } = loadClientModule();
  assert.deepEqual(Object.keys(mod.zh).sort(), Object.keys(mod.en).sort());
  const css = meta.stylesheets['client.css'].text();
  assert.ok(css.includes('--dsw-alias-label-primary'));
  assert.ok(css.includes('--dsw-alias-bg-module-platform'));
});

test('all vscode and jetbrains presets have unique, Web-valid, Chrome-safe bindings', () => {
  const { mod } = loadClientModule();
  for (const presetId of ['vscode', 'jetbrains']) {
    const table = mod.PRESET_MAPPINGS[presetId];
    for (const runtime of ['web', 'desktop']) {
      for (const platform of ['macos', 'windows']) {
        const seen = new Map();
        for (const [cmdId, entry] of Object.entries(table)) {
          const binding = entry[runtime];
          assert.ok(binding, `${presetId}.${cmdId}.${runtime} should exist`);
          const norm = mod.normalizeBindingForPlatform(binding, platform);
          const key = mod.bindingKey(norm, platform);
          assert.ok(!seen.has(key), `Duplicate binding ${key} in ${presetId} (${runtime}:${platform}): ${cmdId} vs ${seen.get(key)}`);
          seen.set(key, cmdId);
          if (runtime === 'web') {
            assert.equal(isDshWebBindingAllowed(norm, platform), true, `Web binding disallowed by DSH: ${presetId}.${cmdId} = ${key}`);
            assert.equal(CHROME_BLOCKED_WEB_KEYS.has(key), false, `Web binding blocked by Chrome: ${presetId}.${cmdId} = ${key}`);
          }
        }
      }
    }
  }
  assert.deepEqual(mod.PRESET_MAPPINGS.vscode['commandPalette.open'].web, { code: 'KeyK', modifiers: ['primary', 'shift'] });
  assert.deepEqual(mod.PRESET_MAPPINGS.vscode['commandPalette.open'].desktop, { code: 'KeyP', modifiers: ['primary', 'shift'] });
  assert.deepEqual(mod.PRESET_MAPPINGS.jetbrains['commandPalette.open'].web, { code: 'KeyA', modifiers: ['primary', 'shift'] });
});

test('two-phase preset switching handles key swaps, preserves third-party plugins, detects custom edits, and resets cleanly', async () => {
  const { mod } = loadClientModule();
  const t = makeTranslator(mod.en);
  const defaultsById = {
    'commandPalette.open': { code: 'KeyK', modifiers: ['primary', 'shift'] },
    'session.search': { code: 'KeyK', modifiers: ['primary', 'alt'] },
    'session.fork': { code: 'KeyF', modifiers: ['primary', 'shift'] },
    'session.rename': { code: 'KeyG', modifiers: ['primary', 'alt'] },
    'workspace.files': { code: 'KeyP', modifiers: ['primary', 'alt'] },
    'workspace.openLocal': { code: 'KeyO', modifiers: ['primary', 'shift'] },
    'thirdParty.custom': { code: 'KeyZ', modifiers: ['primary', 'shift'] },
  };
  const shortcuts = createFakeShortcutsService({ mod, runtime: 'web', platform: 'macos', defaultsById });

  // Customize third-party plugin before switching presets.
  await shortcuts.edit(
    { type: 'set', id: 'thirdParty.custom', binding: { code: 'KeyY', modifiers: ['primary', 'shift'] } },
    shortcuts.config.getSnapshot().revision,
  );

  const controller = mod.createPresetController({ shortcuts });

  // Initial state is DSH Classic even though unmapped thirdParty.custom is modified.
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: null }),
    { kind: 'exact', presetId: 'dsh' },
  );

  // Switch to VS Code / Codex (swaps session.search -> Cmd+Shift+F and session.fork -> Cmd+Alt+G and session.rename -> Cmd+Alt+R).
  const resVs = await controller.applyPreset('vscode', t);
  assert.equal(resVs.status, 'saved');
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: 'vscode' }),
    { kind: 'exact', presetId: 'vscode' },
  );
  // Third-party plugin customization is untouched.
  const tpRow = shortcuts.catalog.getSnapshot().find((r) => r.id === 'thirdParty.custom');
  assert.equal(mod.bindingKey(tpRow.binding, 'macos'), 'shift+meta+KeyY');

  // Switch to JetBrains (swaps workspace.files -> Cmd+Shift+O and workspace.openLocal -> Cmd+Shift+E).
  const resJb = await controller.applyPreset('jetbrains', t);
  assert.equal(resJb.status, 'saved');
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: 'jetbrains' }),
    { kind: 'exact', presetId: 'jetbrains' },
  );

  // Single manual edit -> detected as Custom based on JetBrains.
  await shortcuts.edit(
    { type: 'set', id: 'session.rename', binding: { code: 'KeyM', modifiers: ['primary', 'alt'] } },
    shortcuts.config.getSnapshot().revision,
  );
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: 'jetbrains' }),
    { kind: 'custom', basePresetId: 'jetbrains' },
  );

  // Restore DSH Classic -> all mapped commands back to defaults, third-party still untouched!
  const resDsh = await controller.applyPreset('dsh', t);
  assert.equal(resDsh.status, 'saved');
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: 'dsh' }),
    { kind: 'exact', presetId: 'dsh' },
  );
  const tpRowAfter = shortcuts.catalog.getSnapshot().find((r) => r.id === 'thirdParty.custom');
  assert.equal(mod.bindingKey(tpRowAfter.binding, 'macos'), 'shift+meta+KeyY');
});

test('mid-apply write failure rolls back all touched commands to pre-change state', async () => {
  const { mod } = loadClientModule();
  const t = makeTranslator(mod.en);
  const defaultsById = {
    'session.search': { code: 'KeyK', modifiers: ['primary', 'alt'] },
    'session.fork': { code: 'KeyF', modifiers: ['primary', 'shift'] },
    'session.rename': { code: 'KeyG', modifiers: ['primary', 'alt'] },
  };
  // Fail on the 4th edit call (middle of Phase 2).
  const shortcuts = createFakeShortcutsService({ mod, runtime: 'web', platform: 'macos', defaultsById, failAtCall: 4 });
  const controller = mod.createPresetController({ shortcuts });

  const res = await controller.applyPreset('vscode', t);
  assert.equal(res.status, 'failed');
  assert.equal(controller.state.getSnapshot().toast.tone, 'error');
  // All commands rolled back to exact DSH defaults.
  assert.deepEqual(
    mod.detectPresetState({ catalog: shortcuts.catalog.getSnapshot(), shortcuts, lastAppliedPreset: null }),
    { kind: 'exact', presetId: 'dsh' },
  );
});

test('apply registers settings row in interaction group and toast overlay without mutating bindings', () => {
  const { mod } = loadClientModule();
  const registeredSlots = [];
  let editCalled = false;
  const ctx = {
    effect: (fn) => fn(),
    locale: { register: () => () => {} },
    shortcuts: {
      runtime: 'web',
      platform: 'macos',
      catalog: createMockSnapshotStore([]),
      config: createMockSnapshotStore({ status: 'ready', revision: 'r1', document: { profiles: {} } }),
      describeBinding: () => ({ binding: null, issue: null, conflicts: [] }),
      edit: async () => { editCalled = true; return { status: 'saved' }; },
    },
    slots: {
      inject: (_name, fn) => fn(),
      register: (spec) => { registeredSlots.push(spec); return () => {}; },
    },
  };

  mod.apply(ctx);
  assert.equal(editCalled, false, 'apply must never auto-mutate user shortcuts on load');
  assert.ok(registeredSlots.some((s) => s.name === 'settings.general.group.interaction.item' && s.id === 'keymap-presets'));
  assert.ok(registeredSlots.some((s) => s.name === 'shell.overlay' && s.id === 'keymap-presets-toast'));
});
