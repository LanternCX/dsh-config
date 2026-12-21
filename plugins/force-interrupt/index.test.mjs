import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { apply, Config, DEFAULT_SETTINGS, waitForAgentIdle } from './index.mjs';

/**
 * Faithful in-memory state machine mirroring DSH ReactLoopAgent + ReactLoopInbox
 * (dsh-agent-loop/src/agent.ts & inbox.ts):
 * - phase: idle | maintenance | running
 * - wakingAfterAbort captured BEFORE inbox splice
 * - claim('next-turn') claims ALL next-step + FIRST next-turn
 * - returnClaims() returns un-started step claims back to next-turn[0]
 * - runMaintenance() blocks wakeDriver until finally, then replays wakeRequested
 */
class FaithfulLoopAgent {
  constructor(id, { origin = 'ordinary', stepRunner }) {
    this.id = id;
    this.session = {
      id,
      header: { id, origin },
      isOwnSeq: () => true,
    };
    this.stepRunner = stepRunner;
    this.phase = { kind: 'idle', lastTurn: 0 };
    this.activityDone = Promise.resolve();
    this.events = [];
    this.turnHistory = [];
    this.cancelCalls = [];
    this._queues = { 'next-turn': [], 'next-step': [] };
    this._pendingClaim = [];
    this._claimDiscarded = false;

    const self = this;
    this.inbox = {
      get nextTurn() {
        return self._queues['next-turn'];
      },
      get nextStep() {
        return self._queues['next-step'];
      },
      get hasPending() {
        return self._queues['next-turn'].length > 0 || self._queues['next-step'].length > 0;
      },
      clear() {
        self._claimDiscarded = true;
        self._queues['next-step'] = [];
        self._queues['next-turn'] = [];
      },
      append(target, message) {
        self._queues[target] = [...self._queues[target], message];
      },
      prepend(target, message) {
        self._queues[target] = [message, ...self._queues[target]];
      },
      remove(messageId) {
        for (const target of ['next-turn', 'next-step']) {
          const idx = self._queues[target].findIndex((m) => m.id === messageId);
          if (idx >= 0) {
            const copy = self._queues[target].slice();
            copy.splice(idx, 1);
            self._queues[target] = copy;
            return true;
          }
        }
        return false;
      },
      splice(target, start, deleteCount, inserted) {
        const list = self._queues[target].slice();
        const actualStart = Math.min(Math.max(start, 0), list.length);
        const removed = list.splice(actualStart, deleteCount, ...inserted);
        self._queues[target] = list;
        return removed;
      },
    };
  }

  get status() {
    return this.phase.kind === 'idle' || this.phase.kind === 'maintenance' ? 'idle' : 'running';
  }

  send(message, target, wakeup) {
    const wakingAfterAbort = wakeup && this.phase.kind !== 'idle' && this.phase.abort.signal.aborted;
    const resolvedTarget = wakingAfterAbort ? 'next-turn' : target;
    this.inbox.splice(resolvedTarget, Infinity, 0, [message]);
    if (wakeup) this._wakeDriver(wakingAfterAbort);
  }

  followup(message) {
    this.send(message, 'next-turn', true);
  }

  steer(message) {
    this.send(message, 'next-step', true);
  }

  cancel(cause, options = {}) {
    this.cancelCalls.push({ cause, options });
    if (!options.keepInbox) this.inbox.clear();
    if (this.phase.kind !== 'idle') {
      if (!options.keepInbox) this.phase.wakeRequested = false;
      this.phase.abort.abort(cause);
    }
  }

  async whenIdle() {
    let activity;
    do {
      await (activity = this.activityDone);
    } while (activity !== this.activityDone);
  }

  runMaintenance(job) {
    if (this.phase.kind !== 'idle') {
      throw new Error(`agent "${this.id}" already has active work`);
    }
    let resolveDone;
    const donePromise = new Promise((r) => {
      resolveDone = r;
    });
    const maintenance = {
      kind: 'maintenance',
      abort: new AbortController(),
      lastTurn: this.phase.lastTurn,
      wakeRequested: false,
    };
    this.phase = maintenance;
    this.activityDone = donePromise;
    return (async () => {
      try {
        return await job(maintenance.abort.signal);
      } finally {
        this.phase = { kind: 'idle', lastTurn: maintenance.lastTurn };
        if (maintenance.wakeRequested && this.inbox.hasPending) {
          this._wakeDriver(false);
        }
        resolveDone();
      }
    })();
  }

  _wakeDriver(wakeAfterAbort = false) {
    if (this.phase.kind !== 'idle') {
      if (this.phase.kind === 'maintenance' || wakeAfterAbort) {
        this.phase.wakeRequested = true;
      }
      return;
    }
    let resolveDriver;
    const driverPromise = new Promise((r) => {
      resolveDriver = r;
    });
    this.activityDone = driverPromise;
    this.phase = {
      kind: 'running',
      abort: new AbortController(),
      turn: this.phase.lastTurn,
      step: 0,
      wakeRequested: false,
    };
    this._kick().then(resolveDriver, resolveDriver);
  }

  _claim(target) {
    this._claimDiscarded = false;
    const claimed = this.inbox.splice('next-step', 0, this.inbox.nextStep.length, []);
    if (target === 'next-turn' && this.inbox.nextTurn.length > 0) {
      claimed.push(...this.inbox.splice('next-turn', 0, 1, []));
    }
    this._pendingClaim = claimed.slice();
    return claimed;
  }

  _returnClaims() {
    if (!this._claimDiscarded && this._pendingClaim.length > 0) {
      this._queues['next-turn'] = [...this._pendingClaim, ...this._queues['next-turn']];
      this._pendingClaim = [];
    }
  }

  async _kick() {
    try {
      while (await this._turn()) {}
    } catch {} finally {
      if (this.phase.kind === 'running') {
        const { turn, wakeRequested } = this.phase;
        this.phase = { kind: 'idle', lastTurn: turn };
        if (wakeRequested && this.inbox.hasPending) {
          this._wakeDriver(false);
        }
      }
    }
  }

  async _turn() {
    const phase = this.phase;
    const { signal } = phase.abort;
    if (signal.aborted) throw signal.reason;
    const turn = phase.turn + 1;
    phase.turn = turn;
    this.events.push({ type: 'turn/start', turn });
    let reason = { kind: 'completed' };
    let target = 'next-turn';
    try {
      while (true) {
        if (signal.aborted) throw signal.reason;
        const step = phase.step + 1;
        const claimed = this._claim(target);
        if (phase.step === 0 && claimed.length === 0) {
          reason = { kind: 'completed' };
          return false;
        }
        // Step start clears pending claim
        this._pendingClaim = [];
        phase.step = step;
        this.events.push({ type: 'step/start', turn, step, messages: claimed });
        const stepOutcome = await this.stepRunner({
          agent: this,
          turn,
          step,
          messages: claimed,
          signal,
        });
        this.events.push({ type: 'step/end', turn, step });
        this.turnHistory.push({ turn, step, texts: claimed.map((m) => m.content[0]?.text ?? '') });
        if (signal.aborted) throw signal.reason;
        if (stepOutcome?.continueStep) {
          target = 'next-step';
          continue;
        }
        if (this.inbox.nextStep.length > 0) {
          target = 'next-step';
          continue;
        }
        break;
      }
    } catch (err) {
      if (signal.aborted) {
        reason = { kind: 'aborted', reason: signal.reason };
        this._returnClaims();
        throw err;
      }
      reason = { kind: 'error', error: String(err) };
      throw err;
    } finally {
      this.events.push({ type: 'turn/end', turn, reason });
    }
    if (!this.inbox.hasPending) return false;
    phase.abort = new AbortController();
    phase.wakeRequested = false;
    phase.step = 0;
    return true;
  }
}

function createHarness({ subagentMode = 'continuable', waitIdleTimeoutMs = 2000 } = {}) {
  const agentsMap = new Map();
  const disposers = [];
  const subagentCallbacks = [];
  const acceptedRequestIds = new Map();

  class FakeSessionController {
    async prompt(request, signal) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      const agent = agentsMap.get(request.sessionId);
      if (!agent) throw new Error(`session "${request.sessionId}" not found`);
      const seen = acceptedRequestIds.get(request.sessionId) ?? new Set();
      if (request.requestId && seen.has(request.requestId)) {
        return { accepted: true };
      }
      seen.add(request.requestId);
      acceptedRequestIds.set(request.sessionId, seen);
      if (request.content.length === 0 && agent.status === 'running') {
        throw new Error('session/agent-busy');
      }
      const msg = {
        id: randomUUID(),
        role: 'user',
        source: { kind: request.content.length === 0 ? 'retry' : 'user', rpcId: request.requestId },
        content: request.content,
      };
      if (request.mode === 'steer') agent.steer(msg);
      else agent.followup(msg);
      return { accepted: true };
    }
  }

  class FakeSubagents {
    async prompt(request, signal) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      const agent = agentsMap.get(request.childSessionId);
      if (!agent) throw new Error(`subagent "${request.childSessionId}" not found`);
      if (subagentMode !== 'continuable') {
        throw new Error('subagent is not continuable');
      }
      if (request.content.length === 0 && agent.status === 'running') {
        throw new Error('session/agent-busy');
      }
      const msg = {
        id: randomUUID(),
        role: 'user',
        source: { kind: 'user', rpcId: request.requestId },
        content: request.content,
      };
      if (request.delivery === 'steer') agent.steer(msg);
      else agent.followup(msg);
      return { messageId: msg.id };
    }
  }

  const sessionController = new FakeSessionController();
  const subagents = new FakeSubagents();
  const sessionProjections = {
    getProjections(session) {
      if (session.header.origin !== 'subagent') return { values: {} };
      return { values: { subagent: { mode: subagentMode, seq: 1 } } };
    },
  };
  const services = {
    agents: { get: (id) => agentsMap.get(id) },
    sessionController,
    subagents,
    sessionProjections,
  };

  const ctx = {
    ...services,
    get(key) {
      return services[key];
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    inject(deps, cb) {
      if (deps.includes('subagents')) {
        subagentCallbacks.push(cb);
        cb(ctx);
      }
    },
  };

  const config = Config({ enabled: true, waitIdleTimeoutMs });
  apply(ctx, config);

  return {
    agentsMap,
    sessionController,
    subagents,
    ctx,
    config,
    dispose() {
      while (disposers.length > 0) disposers.pop()();
    },
  };
}

function makeAbortableStep() {
  const started = [];
  const aborted = [];
  const stepRunner = ({ turn, step, messages, signal }) => new Promise((resolve, reject) => {
    const text = messages.map((m) => m.content[0]?.text ?? '').join('|');
    const entry = { turn, step, text, resolve, reject, signal };
    started.push(entry);
    if (signal.aborted) {
      aborted.push(entry);
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => {
      aborted.push(entry);
      // Simulate realistic async cleanup delay (e.g. stream close / tool drain)
      setTimeout(() => reject(signal.reason), 15);
    }, { once: true });
  });
  return { started, aborted, stepRunner };
}

test('steer mode while running immediately cancels active turn and starts new turn', async () => {
  const harness = createHarness();
  const { started, aborted, stepRunner } = makeAbortableStep();
  const agent = new FaithfulLoopAgent('s1', { stepRunner });
  harness.agentsMap.set('s1', agent);

  // Start turn 1
  await harness.sessionController.prompt({
    requestId: 'req-1',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'first task' }],
  });
  assert.equal(agent.status, 'running');
  assert.equal(started.length, 1);
  assert.equal(started[0].text, 'first task');

  // Send steer while turn 1 is still running
  await harness.sessionController.prompt({
    requestId: 'req-2',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'urgent interrupt' }],
  });

  // Turn 1 must have been aborted with { kind: 'user' } and keepInbox: true
  assert.equal(agent.cancelCalls.length, 1);
  assert.deepEqual(agent.cancelCalls[0], { cause: { kind: 'user' }, options: { keepInbox: true } });
  assert.equal(aborted.length, 1);
  assert.equal(aborted[0].turn, 1);

  // Turn 2 must have started immediately with 'urgent interrupt'
  assert.equal(started.length, 2);
  assert.equal(started[1].turn, 2);
  assert.equal(started[1].text, 'urgent interrupt');

  // Complete turn 2
  started[1].resolve({});
  await agent.whenIdle();

  const turnEnds = agent.events.filter((e) => e.type === 'turn/end');
  assert.equal(turnEnds.length, 2);
  assert.deepEqual(turnEnds[0].reason, { kind: 'aborted', reason: { kind: 'user' } });
  assert.deepEqual(turnEnds[1].reason, { kind: 'completed' });
  harness.dispose();
});

test('queue mode while running does NOT cancel active turn', async () => {
  const harness = createHarness();
  const { started, aborted, stepRunner } = makeAbortableStep();
  const agent = new FaithfulLoopAgent('s1', { stepRunner });
  harness.agentsMap.set('s1', agent);

  await harness.sessionController.prompt({
    requestId: 'req-1',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'turn 1' }],
  });

  await harness.sessionController.prompt({
    requestId: 'req-2',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'queued turn 2' }],
  });

  assert.equal(agent.cancelCalls.length, 0);
  assert.equal(aborted.length, 0);
  assert.equal(started.length, 1);
  assert.equal(agent.inbox.nextTurn.length, 1);

  started[0].resolve({});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(started.length, 2);
  assert.equal(started[1].text, 'queued turn 2');
  started[1].resolve({});
  await agent.whenIdle();
  harness.dispose();
});

test('steer with existing next-turn queue prioritizes new message without losing queued items', async () => {
  const harness = createHarness();
  const { started, stepRunner } = makeAbortableStep();
  const agent = new FaithfulLoopAgent('s1', { stepRunner });
  harness.agentsMap.set('s1', agent);

  // Turn 1 running
  await harness.sessionController.prompt({
    requestId: 'req-1',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'running 1' }],
  });

  // Queue Q1 behind turn 1
  await harness.sessionController.prompt({
    requestId: 'req-q1',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'queued Q1' }],
  });
  assert.equal(agent.inbox.nextTurn.length, 1);

  // Now force-interrupt with urgent message B
  await harness.sessionController.prompt({
    requestId: 'req-b',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'interrupt B' }],
  });

  // Turn 2 must run ONLY 'interrupt B' (NOT merged with Q1, NOT behind Q1)
  assert.equal(started.length, 2);
  assert.equal(started[1].text, 'interrupt B');
  // Q1 must still be preserved in next-turn
  assert.equal(agent.inbox.nextTurn.length, 1);
  assert.equal(agent.inbox.nextTurn[0].content[0].text, 'queued Q1');

  // Complete turn 2 -> turn 3 must run Q1
  started[1].resolve({});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(started.length, 3);
  assert.equal(started[2].text, 'queued Q1');

  started[2].resolve({});
  await agent.whenIdle();
  harness.dispose();
});

test('idle session and empty retry pass straight through without cancelling', async () => {
  const harness = createHarness();
  const { started, stepRunner } = makeAbortableStep();
  const agent = new FaithfulLoopAgent('s1', { stepRunner });
  harness.agentsMap.set('s1', agent);

  // Idle steer
  await harness.sessionController.prompt({
    requestId: 'req-idle',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'hello idle' }],
  });
  assert.equal(agent.cancelCalls.length, 0);
  assert.equal(started.length, 1);

  // Empty content (retry) while running should NOT trigger cancel (falls through to originalPrompt rejection)
  await assert.rejects(
    () => harness.sessionController.prompt({
      requestId: 'req-empty',
      sessionId: 's1',
      mode: 'steer',
      content: [],
    }),
    /session\/agent-busy/,
  );
  assert.equal(agent.cancelCalls.length, 0);

  started[0].resolve({});
  await agent.whenIdle();
  harness.dispose();
});

test('multi-session isolation: interrupting session A does not affect session B', async () => {
  const harness = createHarness();
  const a = makeAbortableStep();
  const b = makeAbortableStep();
  const agentA = new FaithfulLoopAgent('session-a', { stepRunner: a.stepRunner });
  const agentB = new FaithfulLoopAgent('session-b', { stepRunner: b.stepRunner });
  harness.agentsMap.set('session-a', agentA);
  harness.agentsMap.set('session-b', agentB);

  await harness.sessionController.prompt({
    requestId: 'a1',
    sessionId: 'session-a',
    mode: 'queue',
    content: [{ type: 'text', text: 'A1' }],
  });
  await harness.sessionController.prompt({
    requestId: 'b1',
    sessionId: 'session-b',
    mode: 'queue',
    content: [{ type: 'text', text: 'B1' }],
  });

  await harness.sessionController.prompt({
    requestId: 'a2',
    sessionId: 'session-a',
    mode: 'steer',
    content: [{ type: 'text', text: 'A2' }],
  });

  assert.equal(agentA.cancelCalls.length, 1);
  assert.equal(agentB.cancelCalls.length, 0);
  assert.equal(b.aborted.length, 0);
  assert.equal(a.started[1].text, 'A2');

  a.started[1].resolve({});
  b.started[0].resolve({});
  await Promise.all([agentA.whenIdle(), agentB.whenIdle()]);
  harness.dispose();
});

test('rapid consecutive steer triggers serialize cleanly without losing or duplicating messages', async () => {
  const harness = createHarness();
  const { started, stepRunner } = makeAbortableStep();
  const agent = new FaithfulLoopAgent('s1', { stepRunner });
  harness.agentsMap.set('s1', agent);

  await harness.sessionController.prompt({
    requestId: 'r1',
    sessionId: 's1',
    mode: 'queue',
    content: [{ type: 'text', text: 'T1' }],
  });

  // Fire two rapid steers concurrently
  const p2 = harness.sessionController.prompt({
    requestId: 'r2',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'T2' }],
  });
  const p3 = harness.sessionController.prompt({
    requestId: 'r3',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'T3' }],
  });

  await Promise.all([p2, p3]);
  // T1 was aborted by T2, then T2 was aborted by T3, leaving T3 running
  assert.equal(started.at(-1).text, 'T3');
  // Retry of same requestId r3 must not re-cancel T3
  const cancelCountBeforeRetry = agent.cancelCalls.length;
  await harness.sessionController.prompt({
    requestId: 'r3',
    sessionId: 's1',
    mode: 'steer',
    content: [{ type: 'text', text: 'T3' }],
  });
  assert.equal(agent.cancelCalls.length, cancelCountBeforeRetry);

  started.at(-1).resolve({});
  await agent.whenIdle();
  harness.dispose();
});

test('continuable subagent is interrupted on steer; non-continuable subagent is untouched', async () => {
  // Continuable subagent
  const h1 = createHarness({ subagentMode: 'continuable' });
  const s1 = makeAbortableStep();
  const sub1 = new FaithfulLoopAgent('sub-1', { origin: 'subagent', stepRunner: s1.stepRunner });
  h1.agentsMap.set('sub-1', sub1);

  await h1.subagents.prompt({
    requestId: 'sub-r1',
    childSessionId: 'sub-1',
    delivery: 'queue',
    content: [{ type: 'text', text: 'sub task 1' }],
  });
  await h1.subagents.prompt({
    requestId: 'sub-r2',
    childSessionId: 'sub-1',
    delivery: 'steer',
    content: [{ type: 'text', text: 'sub interrupt 2' }],
  });

  assert.equal(sub1.cancelCalls.length, 1);
  assert.equal(s1.started[1].text, 'sub interrupt 2');
  s1.started[1].resolve({});
  await sub1.whenIdle();
  h1.dispose();

  // Non-continuable subagent
  const h2 = createHarness({ subagentMode: 'one-shot' });
  const s2 = makeAbortableStep();
  const sub2 = new FaithfulLoopAgent('sub-2', { origin: 'subagent', stepRunner: s2.stepRunner });
  h2.agentsMap.set('sub-2', sub2);
  sub2.followup({ id: 'seed', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'initial' }] });

  await assert.rejects(
    () => h2.subagents.prompt({
      requestId: 'sub-r3',
      childSessionId: 'sub-2',
      delivery: 'steer',
      content: [{ type: 'text', text: 'should reject' }],
    }),
    /not continuable/,
  );
  assert.equal(sub2.cancelCalls.length, 0);
  s2.started[0].resolve({});
  await sub2.whenIdle();
  h2.dispose();
});

test('timeout during slow tool drain still hands off via wakingAfterAbort without losing message', async () => {
  const harness = createHarness({ waitIdleTimeoutMs: 25 });
  let releaseStuckTool;
  const started = [];
  const agent = new FaithfulLoopAgent('s-slow', {
    stepRunner: ({ turn, messages }) => new Promise((resolve, reject) => {
      const text = messages.map((m) => m.content[0]?.text ?? '').join('|');
      started.push({ turn, text, resolve, reject });
      if (turn === 1) {
        // Ignore signal for 80ms (> 25ms timeout)
        releaseStuckTool = () => reject(new Error('late abort'));
      }
    }),
  });
  harness.agentsMap.set('s-slow', agent);

  await harness.sessionController.prompt({
    requestId: 'slow-1',
    sessionId: 's-slow',
    mode: 'queue',
    content: [{ type: 'text', text: 'slow tool' }],
  });

  // Steer times out waiting for idle after 25ms, then calls original prompt while aborted
  await harness.sessionController.prompt({
    requestId: 'slow-2',
    sessionId: 's-slow',
    mode: 'steer',
    content: [{ type: 'text', text: 'after slow tool' }],
  });

  assert.equal(agent.cancelCalls.length, 1);
  // Release the slow tool now -> wakingAfterAbort latch must start turn 2 automatically!
  releaseStuckTool();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(started.length, 2);
  assert.equal(started[1].text, 'after slow tool');
  started[1].resolve({});
  await agent.whenIdle();
  harness.dispose();
});

test('Cordis dispose cleanly restores original prompt methods', () => {
  const harness = createHarness();
  const protoPrompt = Object.getPrototypeOf(harness.sessionController).prompt;
  const protoSubPrompt = Object.getPrototypeOf(harness.subagents).prompt;

  assert.notEqual(harness.sessionController.prompt, protoPrompt);
  assert.notEqual(harness.subagents.prompt, protoSubPrompt);

  harness.dispose();

  assert.equal(Object.prototype.hasOwnProperty.call(harness.sessionController, 'prompt'), false);
  assert.equal(harness.sessionController.prompt, protoPrompt);
  assert.equal(Object.prototype.hasOwnProperty.call(harness.subagents, 'prompt'), false);
  assert.equal(harness.subagents.prompt, protoSubPrompt);
});

test('waitForAgentIdle respects caller abort signal and defaults', async () => {
  assert.equal(DEFAULT_SETTINGS.enabled, true);
  assert.equal(DEFAULT_SETTINGS.waitIdleTimeoutMs, 5000);
  const ac = new AbortController();
  const neverIdleAgent = {
    status: 'running',
    whenIdle: () => new Promise(() => {}),
  };
  setTimeout(() => ac.abort(new Error('caller cancelled')), 10);
  await assert.rejects(
    () => waitForAgentIdle(neverIdleAgent, 5000, ac.signal),
    /caller cancelled/,
  );

  // Regression guard for Node 20: timeout timer must stay ref'd so the event loop
  // does not exit prematurely before waitForAgentIdle resolves to false.
  const moduleUrl = new URL('./index.mjs', import.meta.url).href;
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { waitForAgentIdle } from ${JSON.stringify(moduleUrl)};
const idle = await waitForAgentIdle({ status: 'running', whenIdle: () => new Promise(() => {}) }, 25);
process.stdout.write(String(idle));`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(output, 'false');
});
