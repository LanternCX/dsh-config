window.__ModuleLoader__.load({
  id: 'dsh-plugin-local-memory',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');

    const PACKAGE_ID = 'dsh-plugin-local-memory';
    const REMOTE_NAMESPACE = 'localMemory';
    const SETTINGS_SECTION_ID = 'local-memory';
    const NS = 'localMemory';

    const DEFAULT_SETTINGS = {
      enabled: true,
      autoExtract: true,
    };

    const zh = {
      nav: '记忆',
      title: '跨会话记忆',
      description: '控制本地 Markdown 跨会话记忆的上下文注入与自动提炼行为。',
      'enabled.label': '启用跨会话记忆',
      'enabled.description': '开启后，会将全局和当前项目的本地记忆注入到主会话上下文，并响应「全局记住：」「记住：」「忘记：」指令。',
      'autoExtract.label': '自动提炼项目记忆',
      'autoExtract.description': '在普通主会话轮次完成后，后台自动提炼可复用的项目级记忆。关闭后仍保留手动记住与忘记功能。',
      'autoExtract.disabledHint': '请先开启「启用跨会话记忆」。',
      loading: '正在读取记忆设置…',
      saving: '正在保存…',
      saveFailed: '保存设置失败，请稍后重试。',
      loadFailed: '读取记忆设置失败，已显示默认状态。',
    };

    const en = {
      nav: 'Memory',
      title: 'Cross-session Memory',
      description: 'Control local Markdown memory context injection and background auto-extraction.',
      'enabled.label': 'Enable Memory',
      'enabled.description': 'Inject global and project memory into main session context and handle explicit remember/forget commands.',
      'autoExtract.label': 'Auto-extract Project Memory',
      'autoExtract.description': 'Extract reusable project-only memories in the background after completed main turns. Explicit commands remain available when off.',
      'autoExtract.disabledHint': 'Enable Memory first to configure auto-extraction.',
      loading: 'Loading memory settings…',
      saving: 'Saving…',
      saveFailed: 'Failed to save memory settings. Please try again.',
      loadFailed: 'Failed to load memory settings. Showing defaults.',
    };

    function parseSettingsPatch(value) {
      if (value === undefined || value === null) return {};
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('localMemory: settings patch must be an object');
      }
      const patch = {};
      if (value.enabled !== undefined) {
        if (typeof value.enabled !== 'boolean') throw new TypeError('localMemory: enabled must be a boolean');
        patch.enabled = value.enabled;
      }
      if (value.autoExtract !== undefined) {
        if (typeof value.autoExtract !== 'boolean') throw new TypeError('localMemory: autoExtract must be a boolean');
        patch.autoExtract = value.autoExtract;
      }
      return patch;
    }

    function parseSettingsValue(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('localMemory: settings value must be an object');
      }
      if (typeof value.enabled !== 'boolean' || typeof value.autoExtract !== 'boolean') {
        throw new TypeError('localMemory: settings value must contain boolean enabled and autoExtract');
      }
      return { enabled: value.enabled, autoExtract: value.autoExtract };
    }

    function makeStrictCodec(typeSymbol, parseFn, jsonSchema) {
      const schema = Object.freeze({ parse: parseFn });
      return Object.freeze({
        mode: 'strict',
        typeSymbol,
        schema,
        create: () => schema,
        jsonSchema,
      });
    }

    const patchCodec = makeStrictCodec(
      `${PACKAGE_ID}#LocalMemorySettingsPatch`,
      parseSettingsPatch,
      {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          autoExtract: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    );

    const resultCodec = makeStrictCodec(
      `${PACKAGE_ID}#LocalMemorySettings`,
      parseSettingsValue,
      {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          autoExtract: { type: 'boolean' },
        },
        required: ['enabled', 'autoExtract'],
        additionalProperties: false,
      },
    );

    const getSettingsDescriptor = {
      id: `${PACKAGE_ID}#${REMOTE_NAMESPACE}/getSettings`,
      service: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
      method: 'getSettings',
      description: 'Read current local-memory enabled and autoExtract settings.',
      invocation: { kind: 'direct' },
      parameters: [],
      result: resultCodec,
    };

    const updateSettingsDescriptor = {
      id: `${PACKAGE_ID}#${REMOTE_NAMESPACE}/updateSettings`,
      service: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
      method: 'updateSettings',
      description: 'Update local-memory enabled and/or autoExtract settings.',
      invocation: { kind: 'direct' },
      parameters: [
        {
          name: 'patch',
          wire: 'patch',
          description: 'Partial settings patch.',
          source: 'json',
          acceptsUndefined: true,
          codec: patchCodec,
          strictCodec: patchCodec,
        },
      ],
      result: resultCodec,
    };

    const TYPERT_REMOTE = {
      package: PACKAGE_ID,
      descriptors: [getSettingsDescriptor, updateSettingsDescriptor],
      methods: {
        [`${REMOTE_NAMESPACE}/getSettings`]: getSettingsDescriptor,
        [`${REMOTE_NAMESPACE}/updateSettings`]: updateSettingsDescriptor,
      },
    };

    function unwrapRpcResult(result) {
      if (result && typeof result === 'object' && 'ok' in result) {
        if (!result.ok) {
          const message = result.error?.message || 'Remote call failed';
          throw new Error(message);
        }
        return parseSettingsValue(result.value);
      }
      return parseSettingsValue(result);
    }

    function SwitchControl({ checked, disabled, label, settingKey, onToggle }) {
      return React.createElement(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          'data-memory-setting': settingKey,
          disabled,
          onClick: () => {
            if (!disabled) onToggle(!checked);
          },
          style: {
            position: 'relative',
            flexShrink: 0,
            width: '40px',
            height: '22px',
            padding: 0,
            border: '1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.35))',
            borderRadius: '999px',
            background: checked
              ? 'var(--dsw-alias-brand-primary, #4d6bfe)'
              : 'var(--dsw-alias-bg-layer-2, rgba(128, 128, 128, 0.25))',
            cursor: disabled ? 'not-allowed' : 'pointer',
            opacity: disabled ? 0.5 : 1,
            transition: 'background 150ms ease, opacity 150ms ease',
          },
        },
        React.createElement('span', {
          'aria-hidden': 'true',
          style: {
            position: 'absolute',
            top: '2px',
            left: checked ? '20px' : '2px',
            width: '16px',
            height: '16px',
            borderRadius: '50%',
            background: '#ffffff',
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
            transition: 'left 150ms ease',
          },
        }),
      );
    }

    function SettingRow({ title, description, hint, checked, disabled, settingKey, onToggle }) {
      return React.createElement(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '16px',
            padding: '14px 16px',
            borderRadius: 'var(--dsw-radius-lg, 12px)',
            border: '0.5px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.25))',
            background: 'var(--dsw-alias-bg-layer-1, transparent)',
          },
        },
        React.createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 } },
          React.createElement(
            'div',
            {
              style: {
                fontSize: '14px',
                fontWeight: 500,
                lineHeight: '20px',
                color: 'var(--dsw-alias-label-primary, inherit)',
              },
            },
            title,
          ),
          React.createElement(
            'div',
            {
              style: {
                fontSize: '12px',
                lineHeight: '18px',
                color: 'var(--dsw-alias-label-secondary, #6b7280)',
              },
            },
            description,
          ),
          hint
            ? React.createElement(
                'div',
                {
                  style: {
                    fontSize: '12px',
                    lineHeight: '18px',
                    color: 'var(--dsw-alias-label-tertiary, #9ca3af)',
                  },
                },
                hint,
              )
            : null,
        ),
        React.createElement(SwitchControl, {
          checked,
          disabled,
          label: title,
          settingKey,
          onToggle,
        }),
      );
    }

    function MemorySettingsSection({ loadSettings, saveSettings, t: slotT }) {
      const t = typeof slotT === 'function' ? slotT : (key) => zh[key] || en[key] || key;
      const [settings, setSettings] = React.useState(DEFAULT_SETTINGS);
      const [loading, setLoading] = React.useState(true);
      const [saving, setSaving] = React.useState(false);
      const [error, setError] = React.useState(null);

      const mountedRef = React.useRef(true);
      React.useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
        };
      }, []);

      React.useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);
        Promise.resolve()
          .then(() => loadSettings())
          .then((next) => {
            if (!active || !mountedRef.current) return;
            setSettings(next);
            setLoading(false);
          })
          .catch(() => {
            if (!active || !mountedRef.current) return;
            setSettings(DEFAULT_SETTINGS);
            setError(t('loadFailed'));
            setLoading(false);
          });
        return () => {
          active = false;
        };
      }, [loadSettings]);

      const onUpdate = React.useCallback(
        (patch) => {
          setSaving(true);
          setError(null);
          Promise.resolve()
            .then(() => saveSettings(patch))
            .then((next) => {
              if (!mountedRef.current) return;
              setSettings(next);
              setSaving(false);
            })
            .catch(() => {
              if (!mountedRef.current) return;
              setError(t('saveFailed'));
              setSaving(false);
            });
        },
        [saveSettings],
      );

      const busy = loading || saving;

      return React.createElement(
        'section',
        {
          'data-local-memory-settings': '',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            padding: '4px 0',
          },
        },
        React.createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          React.createElement(
            'h2',
            {
              style: {
                margin: 0,
                fontSize: '16px',
                fontWeight: 600,
                lineHeight: '24px',
                color: 'var(--dsw-alias-label-primary, inherit)',
              },
            },
            t('title'),
          ),
          React.createElement(
            'p',
            {
              style: {
                margin: 0,
                fontSize: '13px',
                lineHeight: '20px',
                color: 'var(--dsw-alias-label-secondary, #6b7280)',
              },
            },
            t('description'),
          ),
        ),
        React.createElement(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          React.createElement(SettingRow, {
            title: t('enabled.label'),
            description: t('enabled.description'),
            checked: settings.enabled,
            disabled: busy,
            settingKey: 'enabled',
            onToggle: (nextValue) => onUpdate({ enabled: nextValue }),
          }),
          React.createElement(SettingRow, {
            title: t('autoExtract.label'),
            description: t('autoExtract.description'),
            hint: settings.enabled ? null : t('autoExtract.disabledHint'),
            checked: settings.autoExtract,
            disabled: busy || !settings.enabled,
            settingKey: 'autoExtract',
            onToggle: (nextValue) => onUpdate({ autoExtract: nextValue }),
          }),
        ),
        loading
          ? React.createElement(
              'div',
              {
                role: 'status',
                style: {
                  fontSize: '12px',
                  color: 'var(--dsw-alias-label-secondary, #6b7280)',
                },
              },
              t('loading'),
            )
          : null,
        saving
          ? React.createElement(
              'div',
              {
                role: 'status',
                style: {
                  fontSize: '12px',
                  color: 'var(--dsw-alias-label-secondary, #6b7280)',
                },
              },
              t('saving'),
            )
          : null,
        error
          ? React.createElement(
              'div',
              {
                role: 'alert',
                style: {
                  fontSize: '12px',
                  color: 'var(--dsw-alias-state-error-primary, #ef4444)',
                },
              },
              error,
            )
          : null,
      );
    }

    const inject = ['remote', 'slots', 'locale'];

    function registerUi(ctx) {
      if (typeof ctx.locale?.register === 'function') {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'local-memory: dictionaries');
      }
      const t =
        typeof ctx.locale?.bind === 'function'
          ? ctx.locale.bind(NS)
          : (key) => zh[key] || en[key] || key;

      const remoteApi = ctx.remote?.localMemory ?? ctx.get?.('remote.localMemory');
      const loadSettings = async () => unwrapRpcResult(await remoteApi.getSettings());
      const saveSettings = async (patch) => unwrapRpcResult(await remoteApi.updateSettings(patch));

      ctx.effect(
        () =>
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: SETTINGS_SECTION_ID,
                order: 65,
                label: () => t('nav'),
                locale: NS,
                inject: () => ({
                  loadSettings,
                  saveSettings,
                }),
              },
              MemorySettingsSection,
            ),
          ),
        'local-memory: settings section',
      );
    }

    async function apply(ctx) {
      const disposeRemote = await ctx.remote.$mount(TYPERT_REMOTE);
      const ui = ctx.inject(['remote.localMemory', ...inject.slice(1)], registerUi);
      try {
        await ui;
      } catch (error) {
        if (typeof ui?.dispose === 'function') await ui.dispose();
        if (typeof disposeRemote === 'function') await disposeRemote();
        throw error;
      }
      return async () => {
        if (typeof ui?.dispose === 'function') await ui.dispose();
        if (typeof disposeRemote === 'function') await disposeRemote();
      };
    }

    exports.inject = inject;
    exports.apply = apply;
    exports.TYPERT_REMOTE = TYPERT_REMOTE;
    exports.SETTINGS_SECTION_ID = SETTINGS_SECTION_ID;
    exports.MemorySettingsSection = MemorySettingsSection;
    return module.exports;
  },
});
