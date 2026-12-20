// Standalone runnable verification harness for plugins/native-notify.
// Usage:
//   node plugins/native-notify/harness.mjs          # dry-run + real loopback HTTP E2E check
//   node plugins/native-notify/harness.mjs --live   # also fires one real OS notification on this machine

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { API_CAPABILITIES_PATH, API_SEND_PATH, apply } from './index.mjs';
import { probeHostCapabilities, toPublicCapabilities } from './lib/capabilities.mjs';
import { createNotificationRouter } from './lib/router.mjs';
import { SCENARIOS } from './lib/protocol.mjs';

const live = process.argv.includes('--live');

const realCaps = probeHostCapabilities();
console.log('[harness] Host capabilities:', JSON.stringify(toPublicCapabilities(realCaps), null, 2));
console.log('[harness] Resolved DSH icon path:', realCaps.iconPath || '(none)');

// Wire up the real Host plugin against a local HTTP server mimicking DSH webServer.
const routes = new Map();
const fakeCtx = {
  fiber: {},
  inject(deps, cb) {
    if (deps.includes('webServer')) {
      cb({
        webServer: {
          register(route) {
            routes.set(route.path, route);
            return () => routes.delete(route.path);
          },
        },
        effect(fn) {
          fn();
        },
      });
    }
  },
};

const dispatcher = apply(fakeCtx, { mode: 'auto' });
assert.ok(routes.has(API_CAPABILITIES_PATH), 'capabilities route registered');
assert.ok(routes.has(API_SEND_PATH), 'send route registered');

const server = createServer((req, res) => {
  const route = routes.get(req.url);
  if (!route) {
    res.statusCode = 404;
    res.end();
    return;
  }
  void route.handler(req, res, { principal: { kind: 'owner' } });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // 1. Real HTTP capability probe
  const capRes = await fetch(`${baseUrl}${API_CAPABILITIES_PATH}`);
  assert.equal(capRes.status, 200);
  const capJson = await capRes.json();
  console.log('[harness] GET /api/native-notify/capabilities ->', capRes.status, capJson.reason, capJson.preferredProvider);

  // 2. Remote proxy rejection check
  const remoteRes = await fetch(`${baseUrl}${API_SEND_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.42' },
    body: JSON.stringify({ title: 'Should fail', body: 'Remote client' }),
  });
  assert.equal(remoteRes.status, 403);
  console.log('[harness] Reverse-proxied POST rejected with HTTP', remoteRes.status);

  // 3. Scenario routing verification against real HTTP server
  const desktopRouter = createNotificationRouter({
    window: { dshDesktopBoot: {} },
    hostname: '127.0.0.1',
    Notification: class { static permission = 'granted'; },
    fetch: () => { throw new Error('Desktop must not hit host endpoint'); },
  });
  const dRes = await desktopRouter.notify({ title: 'Desktop test', body: 'ok' }, { policy: 'unfocused', focused: false });
  assert.equal(dRes.scenario, SCENARIOS.DESKTOP);
  assert.equal(dRes.channel, 'desktop-native');

  const pureRemoteRouter = createNotificationRouter({
    window: {},
    hostname: '192.168.10.20',
    isSecureContext: false,
  });
  let toastCount = 0;
  const pRes = await pureRemoteRouter.notify(
    { title: 'Pure remote test', body: 'ok' },
    { policy: 'unfocused', focused: false, showToast: () => { toastCount += 1; } },
  );
  assert.equal(pRes.scenario, SCENARIOS.PURE_REMOTE);
  assert.equal(pRes.channel, 'toast');
  assert.equal(toastCount, 1);

  if (live && realCaps.available) {
    const liveRes = await fetch(`${baseUrl}${API_SEND_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'DeepSeek Harness',
        subtitle: 'Native Notify Harness',
        body: 'Local native notification layer verification succeeded.',
        tag: 'dsh-native-notify-harness',
      }),
    });
    const liveJson = await liveRes.json();
    console.log('[harness] Live OS notification result:', liveRes.status, JSON.stringify(liveJson));
    assert.equal(liveRes.status, 200);
    assert.equal(liveJson.ok, true);
  } else {
    // Exercise dispatcher error path cleanly without firing OS UI in non-live mode
    const invalidRes = await dispatcher.send({});
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.reason, 'invalid-payload');
    console.log('[harness] Dry-run completed (pass --live to trigger a real OS notification).');
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
