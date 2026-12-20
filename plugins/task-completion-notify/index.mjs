// Host entry for the task-completion notification bundle.
//
// Delivery lives entirely in the Web client (client.js): in-page Toast plus the
// browser Notification API, which is the OS notification channel for DSH Web on
// macOS, Windows, and Linux alike. The Host only publishes the volatile Config
// schema (so the client can read and persist the policy through configForms)
// and opts out of the auto-generated raw settings page. It deliberately sends
// no Host OS notifications: the Host may run on a remote machine, and a second
// channel would duplicate the browser notification.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'task-completion-notify';
export const inject = [];
export const SETTINGS_NAMESPACE = 'task-completion-notify';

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

export function apply(ctx) {
  // Suppress the auto-generated raw plugin settings page: the Web client renders
  // a native General > Notifications row via configForms.whileServed.
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['settings'], (child) => {
      if (typeof child?.settings?.configure === 'function' && typeof child.effect === 'function') {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
      }
    });
  }
}
