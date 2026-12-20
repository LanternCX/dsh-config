// Host entry for the task-completion notification bundle.
//
// Policy evaluation, focus tracking, cross-tab deduplication, and scenario
// routing live in the Web client (client.js) so there are never unsolicited or
// duplicate Host notifications. The Host publishes the volatile Config schema,
// suppresses the auto-generated raw settings page, and (when `webServer` is
// present) registers two owner-only, loopback-only native notification endpoints
// (`GET /api/task-completion-notify/capabilities` and
// `POST /api/task-completion-notify/send`) so Local Web can prefer macOS/Windows
// native OS notifications while Desktop, Remote Web, and Pure Remote stay isolated.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHostDispatcher } from './native/dispatcher.mjs';
import { createRouteHandlers, isLoopbackRequest } from './native/http.mjs';
import { API_CAPABILITIES_PATH, API_SEND_PATH } from './native/protocol.mjs';

export const name = 'task-completion-notify';
export const inject = [];
export const SETTINGS_NAMESPACE = 'task-completion-notify';
export { API_CAPABILITIES_PATH, API_SEND_PATH, createHostDispatcher, createRouteHandlers, isLoopbackRequest };

/** Codex-style completion notification policies. */
export const NOTIFICATION_POLICIES = Object.freeze(['always', 'unfocused', 'never']);
export const DEFAULT_POLICY = 'unfocused';

export const DEFAULT_SETTINGS = Object.freeze({
  policy: DEFAULT_POLICY,
});

function isCompatibleSchemastery(z) {
  return Boolean(
    z &&
    typeof z.object === 'function' &&
    typeof z.union === 'function' &&
    typeof z.const === 'function' &&
    typeof z.const('x').volatile === 'function',
  );
}

async function loadSchemastery() {
  try {
    const mod = await import('@deepseek-ai/schemastery');
    if (isCompatibleSchemastery(mod?.default)) return mod.default;
  } catch {
    // Fall through to host entry resolution when loaded via --patch outside profile home.
  }

  const hostEntry = process.argv?.[1];
  if (typeof hostEntry === 'string' && hostEntry.length > 0) {
    try {
      const resolved = createRequire(hostEntry).resolve('@deepseek-ai/schemastery');
      const mod = await import(pathToFileURL(resolved).href);
      if (isCompatibleSchemastery(mod?.default)) return mod.default;
    } catch {
      // Fall through to standalone schema fallback (e.g., CI without DSH node_modules).
    }
  }

  return null;
}

export function normalizePolicy(value) {
  return NOTIFICATION_POLICIES.includes(value) ? value : DEFAULT_POLICY;
}

function createFallbackConfigSchema() {
  const policyMeta = { default: DEFAULT_POLICY, volatile: true };
  const policyJson = () => ({
    type: 'union',
    meta: { ...policyMeta },
    list: NOTIFICATION_POLICIES.map((value) => ({ type: 'const', value })),
  });
  const dict = {
    policy: { type: 'union', meta: policyMeta, toJSON: policyJson },
  };

  const schema = (input = {}) => {
    const raw = input && typeof input === 'object' ? input : {};
    return { ...raw, policy: normalizePolicy(raw.policy) };
  };

  schema.type = 'object';
  schema.meta = {};
  schema.dict = dict;
  schema.toJSON = () => ({ type: 'object', meta: {}, dict: { policy: policyJson() } });
  return schema;
}

export function createConfigSchema(z) {
  if (!isCompatibleSchemastery(z)) {
    return createFallbackConfigSchema();
  }
  return z.object({
    policy: z.union([...NOTIFICATION_POLICIES]).default(DEFAULT_POLICY).volatile(),
  });
}

const schemastery = await loadSchemastery();
export const Config = createConfigSchema(schemastery);

export function apply(ctx, _config = {}, options = {}) {
  const dispatcher = options.dispatcher || createHostDispatcher(options.dispatcherOptions);

  // Warm up (build/install/register) the platform's plugin-owned native provider
  // in the background on host startup unless explicitly disabled (e.g. unit tests).
  if (
    options.autoProvision !== false &&
    options.dispatcherOptions?.autoProvision !== false &&
    typeof dispatcher?.ensureReady === 'function'
  ) {
    void dispatcher.ensureReady().catch(() => {});
  }

  // Suppress the auto-generated raw plugin settings page: the Web client renders
  // a native General > Notifications row via configForms.whileServed.
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
      }
    });

    // Expose owner-only, loopback-only native OS notification endpoints on DSH webServer.
    ctx.inject(['webServer'], (child) => {
      if (typeof child?.webServer?.register !== 'function' || typeof child.effect !== 'function') {
        return;
      }
      const { handleCapabilities, handleSend } = createRouteHandlers(dispatcher);

      child.effect(
        () =>
          child.webServer.register({
            kind: 'exact',
            auth: 'required',
            path: API_CAPABILITIES_PATH,
            handler: handleCapabilities,
          }),
        `task-completion-notify: GET ${API_CAPABILITIES_PATH}`,
      );

      child.effect(
        () =>
          child.webServer.register({
            kind: 'exact',
            auth: 'required',
            path: API_SEND_PATH,
            handler: handleSend,
          }),
        `task-completion-notify: POST ${API_SEND_PATH}`,
      );
    });
  }

  return dispatcher;
}
