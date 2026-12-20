import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  name,
  inject,
  apply,
  isOrdinaryRootSession,
  isCompletedTurnEnd,
  deliverOsNotification,
} from './index.mjs';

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

function createHarness(config = {}) {
  const listeners = new Map();
  const cleanups = [];
  const notifications = [];

  const ctx = {
    sessions: {},
    on(eventName, fn) {
      if (!listeners.has(eventName)) listeners.set(eventName, []);
      listeners.get(eventName).push(fn);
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

  const runCompletedTurn = (session, { userText = 'Fix bug', assistantText = 'Fixed the bug.', turnId, eventId } = {}) => {
    emit(session, userMsg(userText, turnId ? { turnId } : {}));
    if (assistantText) emit(session, assistantMsg(assistantText));
    emit(
      session,
      turnEnd('completed', turnId ? { turnId } : {}, eventId ? { id: eventId } : {}),
    );
  };

  return {
    notifications,
    emit,
    runCompletedTurn,
    dispose() {
      for (const fn of cleanups) fn();
    },
  };
}

test('exports Cordis plugin contract', () => {
  assert.equal(name, 'task-completion-notify');
  assert.deepEqual(inject, ['sessions']);
  assert.equal(typeof apply, 'function');
});

test('notifies on ordinary root completed turn with sanitized payload', () => {
  const h = createHarness();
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

  h.dispose();
});

test('skips side, subagent, child, ephemeral, and non-root sessions', () => {
  const h = createHarness();
  const skippedSessions = [
    makeSession('s-side-str', '/tmp/p', { origin: 'side' }),
    makeSession('s-side-obj', '/tmp/p', { origin: { kind: 'side' } }),
    makeSession('s-sub-str', '/tmp/p', { origin: 'subagent' }),
    makeSession('s-sub-obj', '/tmp/p', { origin: { kind: 'subagent' } }),
    makeSession('s-child-1', '/tmp/p', { parentSessionId: 'sess-root' }),
    makeSession('s-child-2', '/tmp/p', { origin: { kind: 'user', parentSessionId: 'sess-root' } }),
    makeSession('s-ephemeral', '/tmp/p', { ephemeral: true }),
    { id: '', header: { cwd: '/tmp/p' } },
  ];

  for (const s of skippedSessions) {
    assert.equal(isOrdinaryRootSession(s), false);
    h.runCompletedTurn(s);
  }

  assert.equal(h.notifications.length, 0);

  // Ordinary root session with explicit user origin still notifies
  const rootWithOrigin = makeSession('s-root-user', '/tmp/p', { origin: { kind: 'user' } });
  assert.equal(isOrdinaryRootSession(rootWithOrigin), true);
  h.runCompletedTurn(rootWithOrigin);
  assert.equal(h.notifications.length, 1);

  h.dispose();
});

test('skips error, cancelled, aborted, replayed, and non-user turns', () => {
  const h = createHarness();
  const root = makeSession('sess-skip', '/tmp/p');

  // Non-completed turn/end reasons
  for (const reasonKind of ['error', 'failed', 'cancelled', 'canceled', 'aborted', 'interrupted', 'timeout']) {
    h.emit(root, userMsg(`Attempt ${reasonKind}`));
    h.emit(root, assistantMsg('Partial output'));
    h.emit(root, turnEnd(reasonKind));
  }

  // Completed turn/end with error flag
  assert.equal(isCompletedTurnEnd(turnEnd('completed', { error: { message: 'boom' } })), false);
  h.emit(root, userMsg('With error flag'));
  h.emit(root, turnEnd('completed', { error: true }));

  // Turn that saw turn/error or turn/cancelled before turn/end
  h.emit(root, userMsg('Error event during turn'));
  h.emit(root, { type: 'turn/error', data: { message: 'network error' } });
  h.emit(root, turnEnd('completed'));

  h.emit(root, userMsg('Cancel event during turn'));
  h.emit(root, { type: 'turn/cancelled', data: {} });
  h.emit(root, turnEnd('completed'));

  // Non-user source message
  h.emit(root, userMsg('Auto resume', { source: { kind: 'plugin' } }));
  h.emit(root, assistantMsg('Resumed'));
  h.emit(root, turnEnd('completed'));

  // Orphan turn/end with no user/message
  h.emit(root, turnEnd('completed'));

  // Replayed events and replaying session
  h.emit(root, { ...userMsg('Replayed'), replayed: true });
  h.emit(root, { ...turnEnd('completed'), replayed: true });
  h.emit({ ...root, replaying: true }, userMsg('During replay'));
  h.emit({ ...root, replaying: true }, turnEnd('completed'));

  assert.equal(h.notifications.length, 0);
  h.dispose();
});

test('dedupes duplicate turn/end events by state, eventId, turnId, and time window', () => {
  let clock = 10_000;
  const h = createHarness({ dedupeWindowMs: 2000, now: () => clock });
  const root = makeSession('sess-dedupe', '/tmp/p');

  // 1. Duplicate turn/end without intervening user/message
  h.emit(root, userMsg('Task 1', { turnId: 'turn-1' }));
  h.emit(root, assistantMsg('Done 1'));
  h.emit(root, turnEnd('completed', { turnId: 'turn-1' }, { id: 'evt-1' }));
  h.emit(root, turnEnd('completed', { turnId: 'turn-1' }, { id: 'evt-2' }));
  assert.equal(h.notifications.length, 1);

  // 2. Duplicate delivery with same turnId even if user/message is re-emitted
  h.runCompletedTurn(root, { userText: 'Task 1', assistantText: 'Done 1', turnId: 'turn-1', eventId: 'evt-3' });
  assert.equal(h.notifications.length, 1);

  // 3. Duplicate delivery with same eventId
  h.runCompletedTurn(root, { userText: 'Task 2', assistantText: 'Done 2', eventId: 'evt-1' });
  assert.equal(h.notifications.length, 1);

  // 4. Distinct turn without IDs: immediate duplicate within window is deduped
  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  assert.equal(h.notifications.length, 2);

  // 5. Same text after dedupeWindowMs notifies again
  clock += 2500;
  h.runCompletedTurn(root, { userText: 'Task 3', assistantText: 'Done 3' });
  assert.equal(h.notifications.length, 3);

  // 6. Distinct turnId immediately notifies
  h.runCompletedTurn(root, { userText: 'Task 4', assistantText: 'Done 4', turnId: 'turn-4' });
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

  // Throwing execFile / notify callback must not crash plugin
  const hThrow = createHarness({
    notify() {
      throw new Error('notifier unavailable');
    },
  });
  assert.doesNotThrow(() => {
    hThrow.runCompletedTurn(makeSession('sess-err', '/tmp/p'));
  });
  hThrow.dispose();
});

test('supports enabled: false and stops notifying after dispose', () => {
  const hDisabled = createHarness({ enabled: false });
  hDisabled.runCompletedTurn(makeSession('s-1', '/tmp/p'));
  assert.equal(hDisabled.notifications.length, 0);
  hDisabled.dispose();

  const h = createHarness();
  const root = makeSession('s-2', '/tmp/p');
  h.runCompletedTurn(root, { turnId: 't-before' });
  assert.equal(h.notifications.length, 1);

  h.dispose();
  h.runCompletedTurn(root, { turnId: 't-after' });
  assert.equal(h.notifications.length, 1);
});

test('registered in DSH Web profile patches and loads cleanly with default config', async () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const webProfileDir = resolve(repoRoot, 'profiles/web');

  const pkg = JSON.parse(readFileSync(resolve(webProfileDir, 'package.json'), 'utf8'));
  assert.ok(Array.isArray(pkg.dsh?.profile?.bundles));
  assert.ok(pkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-base'));
  assert.ok(pkg.dsh.profile.bundles.includes('@deepseek-ai/dsh-web-app'));

  const cordisPatch = readFileSync(resolve(webProfileDir, 'cordis.patch.yml'), 'utf8');
  assert.match(
    cordisPatch,
    /- id:\s*task-completion-notify\s*\n\s*name:\s*\.\/plugins\/task-completion-notify\/index\.mjs\b/,
  );

  const standalonePatch = readFileSync(
    resolve(webProfileDir, 'task-completion-notify.patch.yml'),
    'utf8',
  );
  const match = standalonePatch.match(
    /- id:\s*task-completion-notify\s*\n\s*name:\s*(\S+)/,
  );
  assert.ok(match, 'standalone patch should register task-completion-notify');

  const resolvedPluginPath = resolve(webProfileDir, match[1]);
  const loaded = await import(pathToFileURL(resolvedPluginPath).href);
  assert.equal(loaded.name, 'task-completion-notify');
  assert.deepEqual(loaded.inject, ['sessions']);
  assert.equal(typeof loaded.apply, 'function');

  // Cordis may invoke apply with undefined or null config when omitted in cordis.patch.yml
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
