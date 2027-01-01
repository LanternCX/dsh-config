import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  name,
  inject,
  apply,
  PROGRESS_UPDATES_SECTION,
  PROGRESS_UPDATES_PROMPT,
} from './index.mjs';

const OFFICIAL_PROGRESS_TEXT =
  'Send the user a 1–2 sentence update before starting and at natural checkpoints so they can follow along. Say what you just found or finished, and what you\'re doing next.';

/**
 * Minimal faithful harness mirroring DSH SystemPrompt's scoped sections +
 * Cordis `system-prompt/assemble` waterfall and plugin load/unload lifecycle.
 */
function createMockHarness() {
  const globalSections = new Map();
  const scopedSections = new Map();
  const waterfallListeners = [];

  function registerSection(store, section) {
    const list = store.get(section.name) ?? [];
    store.set(section.name, list);
    list.push(section);
    return () => {
      const idx = list.indexOf(section);
      if (idx >= 0) list.splice(idx, 1);
      if (list.length === 0) store.delete(section.name);
    };
  }

  function createCtx(scope) {
    const disposers = [];
    const store =
      scope === undefined
        ? globalSections
        : (() => {
            if (!scopedSections.has(scope)) scopedSections.set(scope, new Map());
            return scopedSections.get(scope);
          })();

    const ctx = {
      systemPrompt: {
        section(section) {
          const dispose = registerSection(store, section);
          disposers.push(dispose);
          return dispose;
        },
      },
      on(event, listener) {
        if (event !== 'system-prompt/assemble') {
          throw new Error(`unexpected event: ${event}`);
        }
        const entry = { scope, listener };
        waterfallListeners.push(entry);
        const dispose = () => {
          const idx = waterfallListeners.indexOf(entry);
          if (idx >= 0) waterfallListeners.splice(idx, 1);
        };
        disposers.push(dispose);
        return dispose;
      },
    };

    return {
      ctx,
      dispose() {
        while (disposers.length > 0) disposers.pop()();
      },
    };
  }

  async function assemble({
    scope,
    extraSections = [],
    contexts = [{ name: 'working-directory', text: 'Current working directory: "/repo".' }],
    variables = { model: 'deepseek-chat' },
  } = {}) {
    const merged = new Map();
    for (const [key, list] of globalSections) {
      merged.set(key, list[list.length - 1]);
    }
    if (scope !== undefined && scopedSections.has(scope)) {
      for (const [key, list] of scopedSections.get(scope)) {
        merged.set(key, list[list.length - 1]);
      }
    }
    for (const section of extraSections) {
      merged.set(section.name, section);
    }

    const sections = [...merged.values()]
      .sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((s) => ({ ...s }));

    const initial = {
      sections,
      contexts: contexts.map((c) => ({ ...c })),
      variables: { ...variables },
    };

    const matching = waterfallListeners.filter(
      (entry) => entry.scope === undefined || entry.scope === scope,
    );

    const run = async (index, current) => {
      if (index >= matching.length) return current;
      const { listener } = matching[index];
      return listener(current, { scope }, () => run(index + 1, current));
    };

    const transformed = await run(0, initial);
    return {
      ...transformed,
      sections: [...transformed.sections].sort(
        (a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      ),
    };
  }

  return { createCtx, assemble };
}

test('exports expected plugin metadata and manifest consistency', () => {
  assert.equal(name, 'codex-progress-updates');
  assert.deepEqual(inject, ['systemPrompt']);
  assert.equal(PROGRESS_UPDATES_SECTION, 'behavior:progress-updates');
  assert.match(PROGRESS_UPDATES_PROMPT, /1–2 sentence/);
  assert.match(PROGRESS_UPDATES_PROMPT, /60 seconds/);
  assert.match(PROGRESS_UPDATES_PROMPT, /never pause or wait for user confirmation/i);
  assert.match(PROGRESS_UPDATES_PROMPT, /user's language/i);
  assert.match(PROGRESS_UPDATES_PROMPT, /simple, quick tasks/i);

  const dir = dirname(fileURLToPath(import.meta.url));
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const patch = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8');
  assert.equal(pkg.name, 'dsh-plugin-codex-progress-updates');
  assert.equal(pkg.main, './index.mjs');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.match(patch, /id:\s*codex-progress-updates/);
  assert.match(patch, /name:\s*dsh-plugin-codex-progress-updates/);
});

test('replaces official scoped behavior:progress-updates once and restores on unload', async () => {
  const harness = createMockHarness();
  const agentScope = Symbol('agent:standard');

  const globalHandle = harness.createCtx(undefined);
  globalHandle.ctx.systemPrompt.section({
    name: 'harness:identity',
    order: -1000,
    text: 'You are an AI agent powered by DeepSeek Harness.',
  });

  const agentHandle = harness.createCtx(agentScope);
  agentHandle.ctx.systemPrompt.section({
    name: 'deployment:persona-prefix',
    order: 0,
    text: 'You are a coding agent powered by the {{model}} model.',
  });
  agentHandle.ctx.systemPrompt.section({
    name: PROGRESS_UPDATES_SECTION,
    order: 100,
    text: OFFICIAL_PROGRESS_TEXT,
  });
  agentHandle.ctx.systemPrompt.section({
    name: 'tool:bash',
    order: 1000,
    text: 'Use bash carefully.',
  });

  // Before loading plugin: official text is present.
  const before = await harness.assemble({ scope: agentScope });
  assert.equal(
    before.sections.filter((s) => s.name === PROGRESS_UPDATES_SECTION).length,
    1,
  );
  assert.equal(
    before.sections.find((s) => s.name === PROGRESS_UPDATES_SECTION)?.text,
    OFFICIAL_PROGRESS_TEXT,
  );

  // Load plugin at global scope (same as cordis.patch.yml mount).
  const pluginHandle = harness.createCtx(undefined);
  apply(pluginHandle.ctx);

  const active = await harness.assemble({ scope: agentScope });
  const progressSections = active.sections.filter((s) => s.name === PROGRESS_UPDATES_SECTION);
  assert.equal(progressSections.length, 1);
  assert.equal(progressSections[0].order, 100);
  assert.equal(progressSections[0].text, PROGRESS_UPDATES_PROMPT);
  assert.equal(progressSections[0].interpolate, false);

  // Other sections, contexts, and variables remain untouched.
  assert.deepEqual(
    active.sections.map((s) => s.name),
    ['harness:identity', 'deployment:persona-prefix', PROGRESS_UPDATES_SECTION, 'tool:bash'],
  );
  assert.equal(
    active.sections.find((s) => s.name === 'harness:identity')?.text,
    'You are an AI agent powered by DeepSeek Harness.',
  );
  assert.equal(
    active.sections.find((s) => s.name === 'deployment:persona-prefix')?.text,
    'You are a coding agent powered by the {{model}} model.',
  );
  assert.equal(
    active.sections.find((s) => s.name === 'tool:bash')?.text,
    'Use bash carefully.',
  );
  assert.deepEqual(active.contexts, [
    { name: 'working-directory', text: 'Current working directory: "/repo".' },
  ]);
  assert.deepEqual(active.variables, { model: 'deepseek-chat' });

  // Unload plugin: official text is restored immediately.
  pluginHandle.dispose();
  const afterUnload = await harness.assemble({ scope: agentScope });
  assert.equal(
    afterUnload.sections.filter((s) => s.name === PROGRESS_UPDATES_SECTION).length,
    1,
  );
  assert.equal(
    afterUnload.sections.find((s) => s.name === PROGRESS_UPDATES_SECTION)?.text,
    OFFICIAL_PROGRESS_TEXT,
  );
});

test('leaves presets without behavior:progress-updates untouched', async () => {
  const harness = createMockHarness();
  const chatScope = Symbol('agent:chat');

  const chatHandle = harness.createCtx(chatScope);
  chatHandle.ctx.systemPrompt.section({
    name: 'deployment:persona-prefix',
    order: 0,
    text: '该助手为DeepSeek，由深度求索公司创造。',
    complete: true,
  });

  const pluginHandle = harness.createCtx(undefined);
  apply(pluginHandle.ctx);

  const assembled = await harness.assemble({ scope: chatScope });
  assert.equal(
    assembled.sections.filter((s) => s.name === PROGRESS_UPDATES_SECTION).length,
    0,
  );
  assert.deepEqual(assembled.sections, [
    {
      name: 'deployment:persona-prefix',
      order: 0,
      text: '该助手为DeepSeek，由深度求索公司创造。',
      complete: true,
    },
  ]);

  pluginHandle.dispose();
});

test('does not overwrite a retired behavior:progress-updates section', async () => {
  const harness = createMockHarness();
  const pluginHandle = harness.createCtx(undefined);
  apply(pluginHandle.ctx);

  const retiredNotice = 'The earlier instructions from behavior:progress-updates no longer apply.';
  const assembled = await harness.assemble({
    extraSections: [
      {
        name: PROGRESS_UPDATES_SECTION,
        order: 100,
        text: retiredNotice,
        interpolate: false,
        retire: true,
      },
    ],
  });

  assert.equal(assembled.sections.length, 1);
  assert.equal(assembled.sections[0].retire, true);
  assert.equal(assembled.sections[0].text, retiredNotice);

  pluginHandle.dispose();
});
