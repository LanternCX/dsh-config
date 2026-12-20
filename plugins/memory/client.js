window.__ModuleLoader__.load({
  id: 'dsh-plugin-local-memory',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const { Switch, IconSparkleRegular, IconSparkleMedium } = primitives;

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
      description: '让 DSH 在不同会话之间记住你的长期偏好和项目约定。',
      'enabled.label': '启用记忆',
      'enabled.description': '在主会话中使用全局记忆和当前项目记忆，并响应“记住：”“全局记住：”和“忘记：”指令。',
      'autoExtract.label': '自动记录项目记忆',
      'autoExtract.description': '会话完成后，在后台整理值得保留的项目约定。关闭后仍可手动记住或忘记。',
      'autoExtract.disabledHint': '请先开启“启用记忆”。',
      loading: '正在加载设置…',
      saving: '正在保存…',
      readonly: '当前配置为只读状态，无法修改设置。',
      unavailable: '当前无法获取记忆设置。',
      saveFailed: '保存失败，请稍后重试。',
    };

    const en = {
      nav: 'Memory',
      title: 'Cross-Session Memory',
      description: 'Let DSH remember your long-term preferences and project conventions across sessions.',
      'enabled.label': 'Enable Memory',
      'enabled.description': 'Use global and current project memory in main sessions, and respond to explicit remember and forget commands.',
      'autoExtract.label': 'Auto-record Project Memory',
      'autoExtract.description': 'In the background after a session turn finishes, capture reusable project conventions. Manual remember and forget remain available when off.',
      'autoExtract.disabledHint': 'Enable Memory first to change this setting.',
      loading: 'Loading settings…',
      saving: 'Saving…',
      readonly: 'Settings are currently read-only.',
      unavailable: 'Memory settings are currently unavailable.',
      saveFailed: 'Failed to save settings. Please try again.',
    };

    function MemorySectionIcon({ size = 16, active = false } = {}) {
      const Icon = active
        ? IconSparkleMedium || IconSparkleRegular
        : IconSparkleRegular || IconSparkleMedium;
      if (typeof Icon !== 'function') return null;
      return React.createElement(Icon, { size });
    }

    function SettingRow({ id, title, description, hint, checked, disabled, settingKey, onChange }) {
      const descId = `${id}-${settingKey}-desc`;
      const hintId = `${id}-${settingKey}-hint`;
      const describedBy = hint ? `${descId} ${hintId}` : descId;

      return React.createElement(
        'div',
        {
          className: 'dsh-local-memory-row',
          'data-memory-setting': settingKey,
        },
        React.createElement(
          'div',
          { className: 'dsh-local-memory-row-text' },
          React.createElement('div', { className: 'dsh-local-memory-row-title' }, title),
          React.createElement('div', { id: descId, className: 'dsh-local-memory-row-description' }, description),
          hint
            ? React.createElement('div', { id: hintId, className: 'dsh-local-memory-row-hint' }, hint)
            : null,
        ),
        React.createElement(Switch, {
          checked,
          disabled,
          label: title,
          title: hint || undefined,
          describedBy,
          onChange,
        }),
      );
    }

    function MemorySettingsSection({ useMemoryForm, setField, t: slotT }) {
      const t = typeof slotT === 'function' ? slotT : (key) => en[key] || key;
      const baseId = typeof React.useId === 'function' ? React.useId() : 'local-memory';
      const snapshot = useMemoryForm((s) => s);
      const [savingField, setSavingField] = React.useState(null);
      const [error, setError] = React.useState(null);

      const mountedRef = React.useRef(true);
      const sectionRef = React.useRef(null);
      const restoreFocusFieldRef = React.useRef(null);
      React.useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
        };
      }, []);

      React.useEffect(() => {
        if (savingField !== null || !restoreFocusFieldRef.current) return;
        const field = restoreFocusFieldRef.current;
        restoreFocusFieldRef.current = null;
        const root = sectionRef.current;
        if (!root || typeof root.querySelector !== 'function') return;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        if (active && active !== document.body && !active.hasAttribute?.('data-shortcut-modal')) return;
        const btn = root.querySelector(`[data-memory-setting="${field}"] [role="switch"]`);
        if (btn && !btn.disabled && typeof btn.focus === 'function') {
          btn.focus();
        }
      }, [savingField]);

      const onToggleField = React.useCallback(
        (field, nextValue) => {
          const active = typeof document !== 'undefined' ? document.activeElement : null;
          if (active && active.closest?.(`[data-memory-setting="${field}"]`)) {
            restoreFocusFieldRef.current = field;
          } else {
            restoreFocusFieldRef.current = null;
          }
          setSavingField(field);
          setError(null);
          Promise.resolve()
            .then(() => setField(field, nextValue))
            .then((accepted) => {
              if (!mountedRef.current) return;
              if (accepted === false) {
                setError(t('saveFailed'));
              }
              setSavingField(null);
            })
            .catch(() => {
              if (!mountedRef.current) return;
              setError(t('saveFailed'));
              setSavingField(null);
            });
        },
        [setField, t],
      );

      const loading = !snapshot || snapshot.status === 'loading';
      const unavailable = snapshot?.status === 'unavailable';
      const readonly = snapshot?.status === 'ready' && snapshot.writable === false;
      const enabled = typeof snapshot?.value?.enabled === 'boolean' ? snapshot.value.enabled : DEFAULT_SETTINGS.enabled;
      const autoExtract =
        typeof snapshot?.value?.autoExtract === 'boolean' ? snapshot.value.autoExtract : DEFAULT_SETTINGS.autoExtract;
      const locked = loading || readonly || unavailable;
      const saving = savingField !== null;

      const enabledDisabled = locked || savingField === 'enabled';
      const autoExtractDisabled = locked || !enabled || savingField === 'enabled' || savingField === 'autoExtract';
      const autoExtractHint = !loading && !unavailable && !enabled ? t('autoExtract.disabledHint') : null;

      const noticeText = loading
        ? t('loading')
        : readonly
          ? t('readonly')
          : unavailable
            ? t('unavailable')
            : null;
      const noticeClassName = readonly
        ? 'dsh-local-memory-notice dsh-local-memory-notice-warn'
        : 'dsh-local-memory-notice';

      return React.createElement(
        'section',
        {
          ref: sectionRef,
          className: 'dsh-local-memory-section',
          'data-local-memory-settings': '',
        },
        React.createElement(
          'div',
          { className: 'dsh-local-memory-header' },
          React.createElement('h2', { className: 'dsh-local-memory-title' }, t('title')),
          React.createElement('p', { className: 'dsh-local-memory-intro' }, t('description')),
        ),
        noticeText
          ? React.createElement(
              'p',
              {
                className: noticeClassName,
                role: 'status',
                'aria-live': 'polite',
              },
              noticeText,
            )
          : null,
        React.createElement(
          'div',
          { className: 'dsh-local-memory-card' },
          React.createElement(SettingRow, {
            id: baseId,
            title: t('enabled.label'),
            description: t('enabled.description'),
            hint: null,
            checked: enabled,
            disabled: enabledDisabled,
            settingKey: 'enabled',
            onChange: (nextValue) => onToggleField('enabled', nextValue),
          }),
          React.createElement(SettingRow, {
            id: baseId,
            title: t('autoExtract.label'),
            description: t('autoExtract.description'),
            hint: autoExtractHint,
            checked: autoExtract,
            disabled: autoExtractDisabled,
            settingKey: 'autoExtract',
            onChange: (nextValue) => onToggleField('autoExtract', nextValue),
          }),
        ),
        saving
          ? React.createElement(
              'span',
              {
                className: 'dsh-local-memory-sr-only',
                role: 'status',
                'aria-live': 'polite',
              },
              t('saving'),
            )
          : null,
        error
          ? React.createElement(
              'p',
              {
                className: 'dsh-local-memory-error',
                role: 'alert',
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
          ctx.configForms.whileServed([ENTRY_ID], () => {
            const offSection = ctx.slots.inject('settings.section', () =>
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
            );
            const offIcon = ctx.slots.inject('settings.section.icon', () =>
              ctx.slots.register(
                {
                  name: 'settings.section.icon',
                  id: SETTINGS_SECTION_ID,
                  order: 65,
                  label: () => t('nav'),
                },
                MemorySectionIcon,
              ),
            );
            return () => {
              if (typeof offIcon === 'function') offIcon();
              if (typeof offSection === 'function') offSection();
            };
          }),
        'local-memory: settings section',
      );
    }

    exports.NS = NS;
    exports.ENTRY_ID = ENTRY_ID;
    exports.SETTINGS_SECTION_ID = SETTINGS_SECTION_ID;
    exports.inject = inject;
    exports.apply = apply;
    exports.MemorySectionIcon = MemorySectionIcon;
    exports.MemorySettingsSection = MemorySettingsSection;
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'src/client/MemorySettings.css': {
        text: () => `.dsh-local-memory-section{display:flex;flex-direction:column;gap:24px;width:100%;max-width:720px;min-width:0;padding:8px 0;color:var(--dsw-alias-label-primary)}.dsh-local-memory-header{display:flex;flex-direction:column;gap:6px;min-width:0}.dsh-local-memory-title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}.dsh-local-memory-intro{margin:0;font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-tertiary)}.dsh-local-memory-card{min-width:0;padding:0 16px;border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}.dsh-local-memory-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:16px 0}.dsh-local-memory-row+.dsh-local-memory-row{border-top:0.5px solid var(--dsw-alias-border-l2)}.dsh-local-memory-row-text{display:flex;flex-direction:column;flex:1;gap:4px;min-width:0;padding-right:48px}@media (max-width:767px){html:not([data-windows-titlebar]):not([data-platform='darwin']) .dsh-local-memory-row-text{padding-right:16px}}.dsh-local-memory-row-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}.dsh-local-memory-row-description,.dsh-local-memory-row-hint{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}.dsh-local-memory-notice{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}.dsh-local-memory-notice-warn{color:var(--dsw-alias-state-warn-label)}.dsh-local-memory-error{margin:0;padding:10px 12px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}.dsh-local-memory-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}`,
      },
    },
  }),
});
