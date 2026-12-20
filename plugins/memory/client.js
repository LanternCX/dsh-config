window.__ModuleLoader__.load({
  id: 'dsh-plugin-local-memory',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { Switch } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const ENTRY_ID = 'local-memory';
    const SETTINGS_SECTION_ID = 'local-memory';
    const NS = 'localMemory';

    const DEFAULT_SETTINGS = {
      enabled: true,
      autoExtract: true,
    };

    const zh = {
      nav: '记忆',
      title: '跨会话记忆',
      description: '控制本地 Markdown 跨会话记忆的上下文注入、显式记忆指令与自动提炼行为。',
      'enabled.label': '启用跨会话记忆',
      'enabled.description': '开启后，会将全局和当前项目的本地记忆注入到主会话上下文，并响应「全局记住：」「记住：」「忘记：」指令。',
      'autoExtract.label': '自动提炼项目记忆',
      'autoExtract.description': '在普通主会话轮次完成后，后台自动提炼可复用的项目级记忆。关闭后仍保留手动记住与忘记功能。',
      'autoExtract.disabledHint': '请先开启「启用跨会话记忆」。',
      loading: '正在读取记忆设置…',
      saving: '正在保存…',
      readonly: '当前配置文件不可写，设置处于只读状态。',
      unavailable: '当前未检测到本地记忆插件配置。',
      saveFailed: '保存设置失败，请稍后重试。',
    };

    const en = {
      nav: 'Memory',
      title: 'Cross-session Memory',
      description: 'Control local Markdown memory context injection, explicit commands, and background auto-extraction.',
      'enabled.label': 'Enable Memory',
      'enabled.description': 'Inject global and project memory into main session context and handle explicit remember/forget commands.',
      'autoExtract.label': 'Auto-extract Project Memory',
      'autoExtract.description': 'Extract reusable project-only memories in the background after completed main turns. Explicit commands remain available when off.',
      'autoExtract.disabledHint': 'Enable Memory first to configure auto-extraction.',
      loading: 'Loading memory settings…',
      saving: 'Saving…',
      readonly: 'Settings are currently read-only.',
      unavailable: 'Local memory settings are not available on this Host.',
      saveFailed: 'Failed to save memory settings. Please try again.',
    };

    function SettingRow({ id, title, description, hint, checked, disabled, settingKey, isLast, onChange }) {
      const descId = `${id}-${settingKey}-desc`;
      return React.createElement(
        'div',
        {
          'data-memory-setting': settingKey,
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '24px',
            padding: '16px 0',
            borderBottom: isLast ? 'none' : '0.5px solid var(--dsw-alias-border-l2)',
          },
        },
        React.createElement(
          'div',
          { style: { minWidth: 0 } },
          React.createElement(
            'div',
            {
              style: {
                fontSize: '14px',
                lineHeight: '20px',
                color: 'var(--dsw-alias-label-primary)',
              },
            },
            title,
          ),
          React.createElement(
            'div',
            {
              id: descId,
              style: {
                marginTop: '4px',
                fontSize: '12px',
                lineHeight: '18px',
                color: 'var(--dsw-alias-label-secondary)',
              },
            },
            description,
            hint
              ? React.createElement(
                  'div',
                  {
                    style: {
                      marginTop: '4px',
                      color: 'var(--dsw-alias-label-tertiary)',
                    },
                  },
                  hint,
                )
              : null,
          ),
        ),
        React.createElement(Switch, {
          checked,
          disabled,
          label: title,
          title: hint || undefined,
          describedBy: descId,
          onChange,
        }),
      );
    }

    function MemorySettingsSection({ useMemoryForm, setField, t: slotT }) {
      const t = typeof slotT === 'function' ? slotT : (key) => zh[key] || en[key] || key;
      const baseId = typeof React.useId === 'function' ? React.useId() : 'local-memory';
      const snapshot = useMemoryForm((s) => s);
      const [saving, setSaving] = React.useState(false);
      const [error, setError] = React.useState(null);

      const mountedRef = React.useRef(true);
      React.useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
        };
      }, []);

      const onToggleField = React.useCallback(
        (field, nextValue) => {
          setSaving(true);
          setError(null);
          Promise.resolve()
            .then(() => setField(field, nextValue))
            .then((accepted) => {
              if (!mountedRef.current) return;
              if (accepted === false) {
                setError(t('saveFailed'));
              }
              setSaving(false);
            })
            .catch(() => {
              if (!mountedRef.current) return;
              setError(t('saveFailed'));
              setSaving(false);
            });
        },
        [setField],
      );

      const loading = !snapshot || snapshot.status === 'loading';
      const unavailable = snapshot?.status === 'unavailable';
      const readonly = snapshot?.status === 'ready' && snapshot.writable === false;
      const enabled = typeof snapshot?.value?.enabled === 'boolean' ? snapshot.value.enabled : DEFAULT_SETTINGS.enabled;
      const autoExtract =
        typeof snapshot?.value?.autoExtract === 'boolean' ? snapshot.value.autoExtract : DEFAULT_SETTINGS.autoExtract;
      const busy = loading || saving || readonly || unavailable;

      const statusText = loading
        ? t('loading')
        : saving
          ? t('saving')
          : readonly
            ? t('readonly')
            : unavailable
              ? t('unavailable')
              : null;

      return React.createElement(
        'section',
        {
          'data-local-memory-settings': '',
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
            width: '100%',
            minWidth: 0,
            padding: '8px 0',
            color: 'var(--dsw-alias-label-primary)',
          },
        },
        React.createElement(
          'div',
          null,
          React.createElement(
            'h2',
            {
              style: {
                margin: 0,
                fontSize: '18px',
                fontWeight: 500,
                lineHeight: '28px',
              },
            },
            t('title'),
          ),
          React.createElement(
            'p',
            {
              style: {
                margin: '4px 0 0',
                fontSize: '13px',
                lineHeight: '20px',
                color: 'var(--dsw-alias-label-secondary)',
              },
            },
            t('description'),
          ),
        ),
        React.createElement(
          'div',
          {
            style: {
              minWidth: 0,
              padding: '0 16px',
              border: '0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2))',
              borderRadius: 'var(--dsw-radius-xl, 12px)',
              background: 'var(--dsw-alias-settings-card-fill, transparent)',
            },
          },
          React.createElement(SettingRow, {
            id: baseId,
            title: t('enabled.label'),
            description: t('enabled.description'),
            checked: enabled,
            disabled: busy,
            settingKey: 'enabled',
            isLast: false,
            onChange: (nextValue) => onToggleField('enabled', nextValue),
          }),
          React.createElement(SettingRow, {
            id: baseId,
            title: t('autoExtract.label'),
            description: t('autoExtract.description'),
            hint: enabled ? null : t('autoExtract.disabledHint'),
            checked: autoExtract,
            disabled: busy || !enabled,
            settingKey: 'autoExtract',
            isLast: true,
            onChange: (nextValue) => onToggleField('autoExtract', nextValue),
          }),
        ),
        statusText
          ? React.createElement(
              'div',
              {
                role: 'status',
                style: {
                  fontSize: '12px',
                  lineHeight: '18px',
                  color: 'var(--dsw-alias-label-secondary)',
                },
              },
              statusText,
            )
          : null,
        error
          ? React.createElement(
              'div',
              {
                role: 'alert',
                style: {
                  fontSize: '12px',
                  lineHeight: '18px',
                  color: 'var(--dsw-alias-state-error-primary, #ef4444)',
                },
              },
              error,
            )
          : null,
      );
    }

    const inject = ['slots', 'locale', 'configForms'];

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'local-memory: dictionaries');
      const form = ctx.configForms.get(ENTRY_ID);
      ctx.effect(
        () =>
          ctx.configForms.whileServed([ENTRY_ID], () =>
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: SETTINGS_SECTION_ID,
                  order: 65,
                  label: () => t('nav'),
                  locale: NS,
                  inject: () => ({
                    hooks: { memoryForm: form },
                    setField: (field, value) => form.set(field, value),
                  }),
                },
                MemorySettingsSection,
              ),
            ),
          ),
        'local-memory: settings section',
      );
    }

    exports.NS = NS;
    exports.ENTRY_ID = ENTRY_ID;
    exports.SETTINGS_SECTION_ID = SETTINGS_SECTION_ID;
    exports.inject = inject;
    exports.apply = apply;
    exports.MemorySettingsSection = MemorySettingsSection;
    return module.exports;
  },
});
