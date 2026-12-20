import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import vm from 'node:vm';

import {
  API_CAPABILITIES_PATH,
  API_SEND_PATH,
  apply,
  createConfigSchema,
  createRouteHandlers,
  isLoopbackRequest,
  normalizeConfig,
} from './index.mjs';
import {
  DSH_BUNDLE_ID,
  SCENARIOS,
  isLoopbackAddress,
  normalizePlatform,
  sanitizeActionUrl,
  sanitizeNotificationPayload,
} from './lib/protocol.mjs';
import {
  buildAlerterArgs,
  buildOsascriptArgs,
  buildTerminalNotifierArgs,
  probeMacOsProviders,
  sendMacOsNotification,
} from './lib/adapters/macos.mjs';
import {
  FALLBACK_POWERSHELL_AUMID,
  buildWindowsPowerShellInvocation,
  encodePowerShellCommand,
  probeWindowsProviders,
  sendWindowsNotification,
} from './lib/adapters/windows.mjs';
import {
  isRemoteHostSession,
  probeHostCapabilities,
  resolveDshIconPath,
  toPublicCapabilities,
} from './lib/capabilities.mjs';
import { createHostDispatcher } from './lib/dispatcher.mjs';
import {
  createNotificationRouter,
  detectScenario,
  isValidLocalHelperUrl,
} from './lib/router.mjs';

describe('protocol helpers', () => {
  it('recognizes IPv4, IPv6, mapped IPv6, and localhost loopback addresses', () => {
    for (const addr of ['127.0.0.1', '127.0.1.1', '::1', '[::1]', '::ffff:127.0.0.1', 'localhost', 'dsh.localhost']) {
      assert.equal(isLoopbackAddress(addr), true, `expected ${addr} to be loopback`);
    }
    for (const addr of ['', '0.0.0.0', '192.168.1.10', '10.0.0.5', '127.0.0.999', 'dsh.example.com', '::ffff:192.168.1.1']) {
      assert.equal(isLoopbackAddress(addr), false, `expected ${addr} NOT to be loopback`);
    }
  });

  it('sanitizes notification payloads and restricts action URLs to http/https', () => {
    const clean = sanitizeNotificationPayload({
      title: '  Task\nCompleted\t!  ',
      body: 'Line1\u0000Line2',
      subtitle: 'Sub\r\nTitle',
      url: 'http://127.0.0.1:3080/session/123',
      silent: true,
    });
    assert.equal(clean.title, 'Task Completed !');
    assert.equal(clean.body, 'Line1 Line2');
    assert.equal(clean.subtitle, 'Sub Title');
    assert.equal(clean.url, 'http://127.0.0.1:3080/session/123');
    assert.equal(clean.silent, true);

    assert.equal(sanitizeActionUrl('file:///etc/passwd'), undefined);
    assert.equal(sanitizeActionUrl('javascript:alert(1)'), undefined);
    assert.equal(sanitizeActionUrl('https://example.com/ok'), 'https://example.com/ok');
  });

  it('normalizes platform strings accurately', () => {
    assert.equal(normalizePlatform('darwin'), 'darwin');
    assert.equal(normalizePlatform('MacIntel'), 'darwin');
    assert.equal(normalizePlatform('win32'), 'win32');
    assert.equal(normalizePlatform('Windows'), 'win32');
    assert.equal(normalizePlatform('Linux x86_64'), 'linux');
    assert.equal(normalizePlatform(''), 'unknown');
  });
});

describe('macOS native adapter', () => {
  it('probes providers in priority order: terminal-notifier -> alerter -> osascript', () => {
    const present = new Set([
      '/opt/homebrew/bin/terminal-notifier',
      '/opt/homebrew/bin/alerter',
      '/usr/bin/osascript',
      '/Applications/DeepSeek Harness.app',
    ]);
    const providers = probeMacOsProviders({
      existsSync: (p) => present.has(p),
      env: { PATH: '/usr/bin', HOME: '/Users/tester' },
    });
    assert.deepEqual(
      providers.map((p) => p.id),
      ['macos-terminal-notifier', 'macos-alerter', 'macos-osascript'],
    );
    assert.equal(providers[0].supportsBundleSender, true);
    assert.equal(providers[0].supportsCustomIcon, true);
    assert.equal(providers[2].supportsCustomIcon, false);
  });

  it('uses DSH bundle sender when app is installed and falls back to -appIcon otherwise', () => {
    const withSender = buildTerminalNotifierArgs(
      { title: 'Done', body: 'Build succeeded', tag: 'turn-1', url: 'http://127.0.0.1:3080/' },
      { useBundleSender: true, bundleId: DSH_BUNDLE_ID, iconPath: '/path/icon.png' },
    );
    assert.ok(withSender.includes('-sender'));
    assert.ok(withSender.includes(DSH_BUNDLE_ID));
    assert.ok(withSender.includes('-open'));
    assert.ok(!withSender.includes('-appIcon'));

    const withIcon = buildTerminalNotifierArgs(
      { title: 'Done', body: 'Build succeeded', silent: true },
      { useBundleSender: false, bundleId: DSH_BUNDLE_ID, iconPath: '/path/icon.png' },
    );
    assert.ok(withIcon.includes('-appIcon'));
    assert.ok(withIcon.includes('/path/icon.png'));
    assert.ok(!withIcon.includes('-sound'));

    const alerterArgs = buildAlerterArgs(
      { title: 'Done', body: 'Hello' },
      { useBundleSender: false, iconPath: '/path/icon.png' },
    );
    assert.ok(alerterArgs.includes('-appIcon'));
  });

  it('builds injection-safe osascript argv using on run argv', () => {
    const args = buildOsascriptArgs({
      title: 'Quote " and \\ test',
      body: 'Body " with $(whoami)',
      subtitle: 'Sub',
    });
    assert.equal(args[0], '-e');
    assert.equal(args[1], 'on run argv');
    assert.equal(args[6], '--');
    assert.equal(args[7], 'Quote " and \\ test');
    assert.equal(args[8], 'Body " with $(whoami)');
    assert.equal(args[9], 'Sub');
    // User payload must never appear in the AppleScript code segments before '--'
    const scriptText = args.slice(0, 6).join('\n');
    assert.ok(!scriptText.includes('whoami'));
  });

  it('falls back from failing terminal-notifier to osascript seamlessly', async () => {
    const calls = [];
    const providers = [
      { id: 'macos-terminal-notifier', command: '/opt/homebrew/bin/terminal-notifier', supportsCustomIcon: true, supportsBundleSender: true },
      { id: 'macos-osascript', command: '/usr/bin/osascript', supportsCustomIcon: false, supportsBundleSender: false },
    ];
    const result = await sendMacOsNotification(
      { title: 'Task completed', body: 'All tests passed' },
      {
        providers,
        iconPath: '/Applications/DeepSeek Harness.app/Contents/Resources/icon.png',
        execFileAsync: async (cmd, args) => {
          calls.push({ cmd, args });
          if (cmd.includes('terminal-notifier')) {
            throw new Error('terminal-notifier exited 1');
          }
          return { stdout: '', stderr: '' };
        },
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.provider, 'macos-osascript');
    assert.equal(result.usedIcon, false);
    assert.equal(calls.length, 2);
  });
});

describe('Windows native adapter', () => {
  it('probes PowerShell and exposes WinRT Toast then WinForms Balloon', () => {
    const psExe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const providers = probeWindowsProviders({
      existsSync: (p) => p === psExe,
      env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
    });
    assert.deepEqual(
      providers.map((p) => p.id),
      ['windows-winrt-toast', 'windows-winforms-balloon'],
    );
    assert.equal(providers[0].supportsCustomIcon, true);
    assert.equal(providers[1].supportsCustomIcon, false);
  });

  it('encodes PowerShell script as UTF-16LE Base64 and passes dynamic values via env vars only', () => {
    const { args, env } = buildWindowsPowerShellInvocation(
      'windows-winrt-toast',
      { title: 'Done; rm -rf /', body: 'Completed $(calc)', subtitle: 'DSH', silent: true },
      { baseEnv: {}, iconPath: 'C:\\DSH\\icon.png' },
    );
    assert.equal(args[0], '-NoProfile');
    assert.equal(args[4], '-EncodedCommand');
    const decoded = Buffer.from(args[5], 'base64').toString('utf16le');
    assert.ok(decoded.includes('ToastNotificationManager'));
    assert.ok(decoded.includes('appLogoOverride'));
    assert.ok(!decoded.includes('rm -rf'));
    assert.equal(env.DSH_NOTIFY_TITLE, 'Done; rm -rf /');
    assert.equal(env.DSH_NOTIFY_BODY, 'Completed $(calc)');
    assert.equal(env.DSH_NOTIFY_ICON, 'C:\\DSH\\icon.png');
    assert.equal(env.DSH_NOTIFY_AUMID, FALLBACK_POWERSHELL_AUMID);
    assert.equal(env.DSH_NOTIFY_SILENT, '1');
    assert.equal(encodePowerShellCommand('hi'), Buffer.from('hi', 'utf16le').toString('base64'));
  });

  it('falls back from WinRT Toast to WinForms Balloon if WinRT fails', async () => {
    const calls = [];
    const providers = [
      { id: 'windows-winrt-toast', command: 'powershell.exe', supportsCustomIcon: true },
      { id: 'windows-winforms-balloon', command: 'powershell.exe', supportsCustomIcon: false },
    ];
    const result = await sendWindowsNotification(
      { title: 'Task completed', body: 'Done' },
      {
        providers,
        iconPath: 'C:\\DSH\\icon.png',
        execFileAsync: async (cmd, args, opts) => {
          calls.push({ cmd, args, env: opts.env });
          if (calls.length === 1) throw new Error('WinRT unavailable');
          return { stdout: '', stderr: '' };
        },
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.provider, 'windows-winforms-balloon');
    assert.equal(calls.length, 2);
  });
});

describe('host capabilities & DSH icon discovery', () => {
  it('detects SSH/remote host sessions and disables auto mode safely', () => {
    assert.equal(isRemoteHostSession({ SSH_CONNECTION: '1.2.3.4 5555 5.6.7.8 22' }), true);
    assert.equal(isRemoteHostSession({ DSH_REMOTE_HOST: 'true' }), true);
    assert.equal(isRemoteHostSession({}), false);

    const caps = probeHostCapabilities({
      platform: 'darwin',
      env: { SSH_CONNECTION: '10.0.0.1 1234 10.0.0.2 22', PATH: '/usr/bin' },
      existsSync: () => true,
    });
    assert.equal(caps.available, false);
    assert.equal(caps.reason, 'remote-host-session');

    const forced = probeHostCapabilities({
      platform: 'darwin',
      mode: 'local',
      env: { SSH_CONNECTION: '10.0.0.1 1234 10.0.0.2 22', PATH: '/usr/bin' },
      existsSync: (p) => p === '/usr/bin/osascript',
    });
    assert.equal(forced.available, true);
    assert.equal(forced.preferredProvider, 'macos-osascript');
  });

  it('resolves DSH icon path on macOS and Windows and strips raw path in public capabilities', () => {
    const macIcon = '/Applications/DeepSeek Harness.app/Contents/Resources/icon.png';
    assert.equal(
      resolveDshIconPath({ platform: 'darwin', existsSync: (p) => p === macIcon }),
      macIcon,
    );

    const winIcon = 'C:\\Users\\dev\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\icon.png';
    assert.equal(
      resolveDshIconPath({
        platform: 'win32',
        homeDir: 'C:\\Users\\dev',
        env: { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' },
        existsSync: (p) => p === winIcon,
      }),
      winIcon,
    );

    const caps = probeHostCapabilities({
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      existsSync: (p) => p === macIcon || p === '/usr/bin/osascript',
    });
    const pub = toPublicCapabilities(caps);
    assert.equal(pub.hasDshIcon, true);
    assert.equal('iconPath' in pub, false);
    assert.equal('_resolvedProviders' in pub, false);
  });
});

describe('4-scenario router & policy preservation', () => {
  function createMockNotificationClass(permission = 'granted') {
    const shown = [];
    class MockNotification {
      static permission = permission;
      constructor(title, opts) {
        this.title = title;
        this.options = opts;
        shown.push({ title, opts });
      }
    }
    return { MockNotification, shown };
  }

  it('Scenario 1 (Desktop): uses Desktop native Notification and NEVER calls Host backend', async () => {
    const { MockNotification, shown } = createMockNotificationClass('granted');
    let fetchCalled = false;
    const router = createNotificationRouter({
      window: { dshDesktopBoot: { ready: () => {} } },
      hostname: '127.0.0.1',
      Notification: MockNotification,
      fetch: async () => {
        fetchCalled = true;
        throw new Error('must not call host backend in Desktop');
      },
    });

    assert.equal(router.detectScenario(), SCENARIOS.DESKTOP);
    const res = await router.notify(
      { title: 'Task finished', body: 'Ready to review' },
      { policy: 'unfocused', focused: false },
    );
    assert.equal(res.delivered, true);
    assert.equal(res.channel, 'desktop-native');
    assert.equal(res.scenario, SCENARIOS.DESKTOP);
    assert.equal(fetchCalled, false);
    assert.equal(shown.length, 1);
  });

  it('Scenario 2 (Local Web): prioritizes Host native OS notification, degrades to Browser -> Toast', async () => {
    const { MockNotification, shown } = createMockNotificationClass('granted');
    const fetchCalls = [];
    const toasts = [];

    const router = createNotificationRouter({
      window: {},
      navigator: { platform: 'MacIntel' },
      hostname: '127.0.0.1',
      Notification: MockNotification,
      document: { querySelector: () => ({ href: 'http://127.0.0.1:3080/apple-touch-icon.png' }) },
      fetch: async (url, init) => {
        fetchCalls.push({ url, method: init?.method });
        if (url === API_CAPABILITIES_PATH) {
          return {
            ok: true,
            json: async () => ({ available: true, platform: 'darwin', remoteSession: false }),
          };
        }
        return {
          ok: true,
          json: async () => ({ ok: true, provider: 'macos-terminal-notifier', usedIcon: true }),
        };
      },
    });

    const res = await router.notify(
      { title: 'Task finished', body: 'All green' },
      { policy: 'unfocused', focused: false, showToast: (p) => toasts.push(p) },
    );
    assert.equal(res.delivered, true);
    assert.equal(res.channel, 'host-native');
    assert.equal(res.provider, 'macos-terminal-notifier');
    assert.equal(res.usedIcon, true);
    assert.equal(res.scenario, SCENARIOS.LOCAL_WEB);
    // Must NOT duplicate into Browser Notification or Toast when Host native succeeded
    assert.equal(shown.length, 0);
    assert.equal(toasts.length, 0);
    assert.equal(fetchCalls.length, 2);

    // Now test graceful fallback: Host native fails -> Browser Notification with DSH icon
    const fallbackRouter = createNotificationRouter({
      window: {},
      navigator: { platform: 'MacIntel' },
      hostname: 'localhost',
      Notification: MockNotification,
      iconUrl: 'http://localhost:3080/apple-touch-icon.png',
      hostCapabilities: { available: true, platform: 'darwin', remoteSession: false },
      fetch: async () => ({ ok: false, status: 502 }),
    });

    const fbRes = await fallbackRouter.notify(
      { title: 'Task finished', body: 'Fallback check' },
      { policy: 'unfocused', focused: false, showToast: (p) => toasts.push(p) },
    );
    assert.equal(fbRes.delivered, true);
    assert.equal(fbRes.channel, 'browser-notification');
    assert.equal(fbRes.fallback, true);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].opts.icon, 'http://localhost:3080/apple-touch-icon.png');
  });

  it('Scenario 3 (Remote Web & SSH tunnel guard): never calls remote Host, supports loopback local helper or Browser', async () => {
    const { MockNotification, shown } = createMockNotificationClass('granted');
    const helperCalls = [];

    // Case A: Non-loopback remote web host with valid loopback local helper
    const remoteWithHelper = createNotificationRouter({
      window: {},
      navigator: { platform: 'MacIntel' },
      hostname: 'dsh.internal.example.com',
      Notification: MockNotification,
      localHelperUrl: 'http://127.0.0.1:47890/notify',
      fetch: async (url) => {
        helperCalls.push(url);
        return { ok: true, json: async () => ({ ok: true }) };
      },
    });
    assert.equal(remoteWithHelper.detectScenario(), SCENARIOS.REMOTE_WEB);
    const r1 = await remoteWithHelper.notify(
      { title: 'Remote done', body: 'Via helper' },
      { policy: 'unfocused', focused: false },
    );
    assert.equal(r1.delivered, true);
    assert.equal(r1.channel, 'local-helper');
    assert.deepEqual(helperCalls, ['http://127.0.0.1:47890/notify']);

    // Case B: SSH tunnel (loopback URL, but macOS browser connected to Linux host) -> classified as remote-web!
    const sshTunnelScenario = detectScenario({
      window: {},
      navigator: { platform: 'MacIntel' },
      hostname: '127.0.0.1',
      Notification: MockNotification,
      isSecureContext: true,
      hostCapabilities: { available: true, platform: 'linux', remoteSession: false },
    });
    assert.equal(sshTunnelScenario, SCENARIOS.REMOTE_WEB);

    // Non-loopback helper URLs must be rejected
    assert.equal(isValidLocalHelperUrl('http://192.168.1.5:47890/notify'), false);
    assert.equal(isValidLocalHelperUrl('http://127.0.0.1:47890/notify'), true);
    assert.equal(shown.length, 0);
  });

  it('Scenario 4 (Pure Remote): degrades cleanly to Toast when no local backend or Notification API', async () => {
    const toasts = [];
    const router = createNotificationRouter({
      window: {},
      hostname: '192.168.1.99',
      isSecureContext: false,
      Notification: undefined,
      fetch: async () => {
        throw new Error('must not call remote host');
      },
    });

    assert.equal(router.detectScenario(), SCENARIOS.PURE_REMOTE);
    const res = await router.notify(
      { title: 'Remote build', body: 'Done' },
      { policy: 'unfocused', focused: false, showToast: (p) => toasts.push(p) },
    );
    assert.equal(res.delivered, true);
    assert.equal(res.channel, 'toast');
    assert.equal(res.scenario, SCENARIOS.PURE_REMOTE);
    assert.equal(toasts.length, 1);
  });

  it('preserves Codex-aligned policies (always / unfocused / never) when focused', async () => {
    const toasts = [];
    let fetchCalled = false;
    const router = createNotificationRouter({
      window: {},
      hostname: '127.0.0.1',
      hostCapabilities: { available: true, platform: 'darwin', remoteSession: false },
      fetch: async () => {
        fetchCalled = true;
        return { ok: true, json: async () => ({ ok: true }) };
      },
    });

    const neverRes = await router.notify({ title: 'A' }, { policy: 'never', focused: false, showToast: (p) => toasts.push(p) });
    assert.equal(neverRes.delivered, false);
    assert.equal(neverRes.reason, 'policy-never');

    const unfocusedWhileFocused = await router.notify({ title: 'B' }, { policy: 'unfocused', focused: true, showToast: (p) => toasts.push(p) });
    assert.equal(unfocusedWhileFocused.delivered, false);
    assert.equal(unfocusedWhileFocused.reason, 'focused-unfocused-policy');

    const alwaysWhileFocused = await router.notify({ title: 'C' }, { policy: 'always', focused: true, showToast: (p) => toasts.push(p) });
    assert.equal(alwaysWhileFocused.delivered, true);
    assert.equal(alwaysWhileFocused.channel, 'toast');
    assert.equal(fetchCalled, false);
    assert.equal(toasts.length, 1);
  });
});

describe('host HTTP endpoints & plugin registration', () => {
  it('enforces loopback, reverse-proxy headers, owner auth, and content-type over real HTTP', async () => {
    const sent = [];
    const dispatcher = createHostDispatcher({
      platform: 'darwin',
      mode: 'local',
      env: { PATH: '/usr/bin' },
      existsSync: (p) => p === '/usr/bin/osascript',
      execFileAsync: async (cmd, args) => {
        sent.push({ cmd, args });
        return { stdout: '', stderr: '' };
      },
    });

    const { handleCapabilities, handleSend } = createRouteHandlers(dispatcher);
    let activePeer = { principal: { kind: 'owner' } };

    const server = createServer((req, res) => {
      if (req.url === API_CAPABILITIES_PATH) {
        void handleCapabilities(req, res, activePeer);
      } else if (req.url === API_SEND_PATH) {
        void handleSend(req, res, activePeer);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Loopback GET capabilities -> available
      const capRes = await fetch(`${baseUrl}${API_CAPABILITIES_PATH}`);
      assert.equal(capRes.status, 200);
      const capJson = await capRes.json();
      assert.equal(capJson.available, true);
      assert.equal(capJson.preferredProvider, 'macos-osascript');

      // 2. Reverse-proxied X-Forwarded-For remote IP -> unavailable on GET, 403 on POST
      const proxyCap = await fetch(`${baseUrl}${API_CAPABILITIES_PATH}`, {
        headers: { 'x-forwarded-for': '203.0.113.10' },
      });
      const proxyCapJson = await proxyCap.json();
      assert.equal(proxyCapJson.available, false);
      assert.equal(proxyCapJson.reason, 'non-loopback-client');

      const proxySend = await fetch(`${baseUrl}${API_SEND_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ title: 'Blocked', body: 'Remote' }),
      });
      assert.equal(proxySend.status, 403);

      // 3. Valid loopback POST -> 200 and dispatches native notification
      const okSend = await fetch(`${baseUrl}${API_SEND_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Hello DSH', body: 'Task completed' }),
      });
      assert.equal(okSend.status, 200);
      const okJson = await okSend.json();
      assert.equal(okJson.ok, true);
      assert.equal(okJson.provider, 'macos-osascript');
      assert.equal(sent.length, 1);

      // 4. Non-JSON content-type -> 415
      const badCt = await fetch(`${baseUrl}${API_SEND_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'hi',
      });
      assert.equal(badCt.status, 415);

      // 5. Non-owner peer -> 403
      activePeer = { principal: { kind: 'guest' } };
      const guestRes = await fetch(`${baseUrl}${API_CAPABILITIES_PATH}`);
      assert.equal(guestRes.status, 403);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('registers routes cleanly via Cordis ctx.inject(webServer) and normalizes config', () => {
    const registered = [];
    const disposers = [];
    const ctx = {
      fiber: {},
      inject(deps, cb) {
        if (deps.includes('webServer')) {
          cb({
            webServer: {
              register(route) {
                registered.push(route);
                const dispose = () => { route.disposed = true; };
                disposers.push(dispose);
                return dispose;
              },
            },
            effect(fn) {
              fn();
            },
          });
        }
      },
    };

    apply(ctx, { mode: 'auto', timeoutMs: 3000 });
    assert.deepEqual(
      registered.map((r) => `${r.kind}:${r.auth}:${r.path}`),
      [
        `exact:required:${API_CAPABILITIES_PATH}`,
        `exact:required:${API_SEND_PATH}`,
      ],
    );
    assert.equal(isLoopbackRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }), true);
    assert.equal(isLoopbackRequest({ socket: { remoteAddress: '10.0.0.8' }, headers: {} }), false);
    assert.deepEqual(normalizeConfig({ mode: 'invalid', timeoutMs: 999999 }), {
      mode: 'auto',
      iconPath: '',
      timeoutMs: 5000,
    });
    const fallbackSchema = createConfigSchema(null);
    assert.equal(fallbackSchema({ mode: 'local' }).mode, 'local');
  });

  it('loads client.js via window.__ModuleLoader__ and cleans up bridge on dispose', () => {
    const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
    let loaded = null;
    const sandbox = {
      window: {},
      globalThis: null,
      location: { hostname: '127.0.0.1' },
      navigator: { platform: 'MacIntel', userAgent: 'Mozilla/5.0' },
      URL,
    };
    sandbox.globalThis = sandbox;
    sandbox.window.__ModuleLoader__ = {
      load(def) {
        loaded = def;
      },
    };
    vm.runInNewContext(source, sandbox);
    assert.equal(loaded.id, 'dsh-plugin-native-notify');
    const mod = loaded.factory();
    let cleanup = null;
    mod.apply({
      effect(fn) {
        cleanup = fn();
      },
    });
    assert.equal(typeof sandbox.__DSH_NATIVE_NOTIFY__.notify, 'function');
    assert.equal(typeof sandbox.__DSH_NATIVE_NOTIFY__.detectScenario, 'function');
    cleanup();
    assert.equal(sandbox.__DSH_NATIVE_NOTIFY__, undefined);
  });
});
