window.__ModuleLoader__.load({
  id: 'dsh-plugin-keymap-presets',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Menu,
      Toast,
      IconChevronDownOutlineRegular,
      IconCheckOutlineRegular,
      IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const LOCALE_NAMESPACE = 'settings.keymapPresets';
    const PRESET_IDS = Object.freeze(['dsh', 'vscode', 'jetbrains']);

    const en = {
      title: 'Keymap preset',
      description: 'Switch all supported shortcuts between DSH Classic, VS Code / Codex, and JetBrains styles. Individual edits in Shortcuts stay compatible.',
      'preset.dsh': 'DSH Classic',
      'preset.vscode': 'VS Code / Codex',
      'preset.jetbrains': 'JetBrains',
      'preset.custom': 'Custom',
      'preset.customBasedOn': 'Custom (based on {preset})',
      'selector.ariaLabel': 'Keymap preset: {value}',
      'caption.webAdapted': 'Web automatically adapts browser-reserved shortcuts to safe combinations.',
      'caption.notReady': 'Shortcuts are still loading. Please try again shortly.',
      'toast.applied': 'Switched keymap preset to {preset}',
      'toast.appliedWithSkipped': 'Switched to {preset} ({skipped} unavailable shortcut(s) kept unchanged)',
      'toast.failed': 'Could not apply keymap preset. Previous shortcuts were restored.',
      'toast.notReady': 'Shortcuts are not ready yet. Please try again.',
    };

    const zh = {
      title: '快捷键方案',
      description: '一键在 DSH 经典键位、VS Code / Codex 与 JetBrains 风格之间切换整套快捷键，同时兼容原生「快捷键」中的逐条自定义。',
      'preset.dsh': 'DSH 经典键位',
      'preset.vscode': 'VS Code / Codex',
      'preset.jetbrains': 'JetBrains',
      'preset.custom': '自定义',
      'preset.customBasedOn': '基于 {preset} 的自定义',
      'selector.ariaLabel': '快捷键方案：{value}',
      'caption.webAdapted': '浏览器端会自动避开 Chrome / 系统保留键，改用安全组合。',
      'caption.notReady': '快捷键配置正在加载，请稍后重试。',
      'toast.applied': '已切换为「{preset}」快捷键方案',
      'toast.appliedWithSkipped': '已切换为「{preset}」（跳过 {skipped} 项当前浏览器不支持或存在外部冲突的键位）',
      'toast.failed': '切换快捷键方案失败，已恢复原有快捷键。',
      'toast.notReady': '快捷键尚未就绪，请稍后重试。',
    };

    const b = (code, ...modifiers) => Object.freeze({ code, modifiers: Object.freeze(modifiers) });

    // Data-driven mapping table for all DSH 0.3.0-rc.4 editable commands (+ commandPalette.open if installed).
    // 'dsh' resets mapped commands back to DSH native defaults.
    // 'vscode' and 'jetbrains' specify explicit { web, desktop } bindings per command.
    const PRESET_MAPPINGS = Object.freeze({
      vscode: Object.freeze({
        'shortcuts.open': { web: b('Slash', 'primary'), desktop: b('Slash', 'primary') },
        'commandPalette.open': { web: b('KeyK', 'primary', 'shift'), desktop: b('KeyP', 'primary', 'shift') },
        'worktreeFlow.open': { web: b('KeyT', 'primary', 'alt'), desktop: b('KeyG', 'primary', 'shift') },
        'session.new': { web: b('KeyN', 'primary', 'alt'), desktop: b('KeyN', 'primary') },
        'session.search': { web: b('KeyF', 'primary', 'shift'), desktop: b('KeyF', 'primary', 'shift') },
        'workspace.files': { web: b('KeyP', 'primary', 'alt'), desktop: b('KeyP', 'primary') },
        'sidebar.left.toggle': { web: b('KeyB', 'primary', 'alt'), desktop: b('KeyB', 'primary') },
        'sidebar.right.toggle': { web: b('KeyB', 'primary', 'shift'), desktop: b('KeyB', 'primary', 'alt') },
        'workspace.add': { web: b('KeyO', 'primary', 'alt'), desktop: b('KeyO', 'primary') },
        'workspace.openLocal': { web: b('KeyO', 'primary', 'shift'), desktop: b('KeyO', 'primary', 'alt') },
        'session.rename': { web: b('KeyR', 'primary', 'alt'), desktop: b('KeyR', 'primary', 'alt') },
        'session.fork': { web: b('KeyG', 'primary', 'alt'), desktop: b('KeyF', 'primary', 'alt') },
        'session.archive': { web: b('KeyA', 'primary', 'alt'), desktop: b('KeyA', 'primary', 'shift') },
        'session.toggleRead': { web: b('KeyU', 'primary', 'shift'), desktop: b('KeyU', 'primary', 'shift') },
        'settings.open': { web: b('Comma', 'primary', 'alt'), desktop: b('Comma', 'primary') },
        'terminal.new': { web: b('Backquote', 'control'), desktop: b('Backquote', 'control') },
        'pane.split': { web: b('Backslash', 'primary'), desktop: b('Backslash', 'primary') },
        'pane.fullscreen.toggle': { web: b('Enter', 'primary', 'alt'), desktop: b('Enter', 'primary', 'alt') },
        'page.close': { web: b('KeyW', 'primary', 'alt'), desktop: b('KeyW', 'primary') },
      }),
      jetbrains: Object.freeze({
        'shortcuts.open': { web: b('Slash', 'primary'), desktop: b('Slash', 'primary') },
        'commandPalette.open': { web: b('KeyA', 'primary', 'shift'), desktop: b('KeyA', 'primary', 'shift') },
        'worktreeFlow.open': { web: b('KeyT', 'primary', 'alt'), desktop: b('KeyT', 'primary', 'alt') },
        'session.new': { web: b('KeyN', 'primary', 'alt'), desktop: b('KeyN', 'primary') },
        'session.search': { web: b('KeyF', 'primary', 'shift'), desktop: b('KeyF', 'primary', 'shift') },
        'workspace.files': { web: b('KeyO', 'primary', 'shift'), desktop: b('KeyO', 'primary', 'shift') },
        'sidebar.left.toggle': { web: b('Digit1', 'primary', 'shift'), desktop: b('Digit1', 'primary') },
        'sidebar.right.toggle': { web: b('Digit2', 'primary', 'shift'), desktop: b('Digit2', 'primary') },
        'workspace.add': { web: b('KeyO', 'primary', 'alt'), desktop: b('KeyO', 'primary') },
        'workspace.openLocal': { web: b('KeyE', 'primary', 'shift'), desktop: b('KeyO', 'primary', 'alt') },
        'session.rename': { web: b('F6', 'primary', 'shift'), desktop: b('F6', 'primary', 'shift') },
        'session.fork': { web: b('KeyG', 'primary', 'alt'), desktop: b('KeyF', 'primary', 'alt') },
        'session.archive': { web: b('KeyA', 'primary', 'alt'), desktop: b('KeyA', 'primary', 'alt') },
        'session.toggleRead': { web: b('KeyU', 'primary', 'shift'), desktop: b('KeyU', 'primary', 'shift') },
        'settings.open': { web: b('KeyS', 'primary', 'alt'), desktop: b('KeyS', 'primary', 'alt') },
        'terminal.new': { web: b('F12', 'primary', 'alt'), desktop: b('F12', 'alt') },
        'pane.split': { web: b('Backslash', 'primary'), desktop: b('Backslash', 'primary') },
        'pane.fullscreen.toggle': { web: b('F12', 'primary', 'shift'), desktop: b('F12', 'primary', 'shift') },
        'page.close': { web: b('KeyW', 'primary', 'alt'), desktop: b('KeyW', 'primary') },
      }),
    });

    const MAPPED_COMMAND_IDS = Object.freeze(
      Array.from(new Set([
        ...Object.keys(PRESET_MAPPINGS.vscode),
        ...Object.keys(PRESET_MAPPINGS.jetbrains),
      ])),
    );
    const MAPPED_COMMAND_SET = new Set(MAPPED_COMMAND_IDS);
    const MODIFIER_ORDER = Object.freeze(['control', 'alt', 'shift', 'meta']);

    function normalizeBindingForPlatform(binding, platform) {
      if (!binding) return null;
      const expanded = new Set(
        (binding.modifiers ?? []).map((mod) => (mod === 'primary' ? (platform === 'macos' ? 'meta' : 'control') : mod)),
      );
      const modifiers = MODIFIER_ORDER.filter((m) => expanded.has(m));
      const out = { code: binding.code, modifiers };
      if (binding.secondCode) out.secondCode = binding.secondCode;
      return out;
    }

    function bindingKey(binding, platform) {
      if (!binding) return 'unbound';
      const norm = normalizeBindingForPlatform(binding, platform);
      const codes = norm.secondCode ? [norm.code, norm.secondCode].sort() : [norm.code];
      return [...norm.modifiers, ...codes].join('+');
    }

    function getTargetBinding(presetId, commandId, runtime) {
      const table = PRESET_MAPPINGS[presetId];
      if (!table || !table[commandId]) return undefined;
      return runtime === 'desktop' ? table[commandId].desktop : table[commandId].web;
    }

    function describeSafe(shortcuts, binding) {
      if (!binding) return { binding: null, issue: null, conflicts: [] };
      try {
        return shortcuts.describeBinding(binding);
      } catch {
        return { binding: null, issue: 'unsupported-key', conflicts: [] };
      }
    }

    function detectPresetState({ catalog, shortcuts, lastAppliedPreset }) {
      const rows = Array.isArray(catalog) ? catalog : [];
      const runtime = shortcuts?.runtime ?? 'web';
      const platform = shortcuts?.platform ?? 'macos';
      const mappedRows = rows.filter((row) => row && MAPPED_COMMAND_SET.has(row.id));

      if (mappedRows.length === 0) {
        return { kind: 'exact', presetId: 'dsh' };
      }

      // Check DSH Classic first: all mapped installed commands unmodified.
      if (mappedRows.every((row) => !row.modified)) {
        return { kind: 'exact', presetId: 'dsh' };
      }

      // Check VS Code / JetBrains exact match over all applicable (valid-on-platform) commands.
      const scores = { dsh: 0, vscode: 0, jetbrains: 0 };
      const totals = { dsh: mappedRows.length, vscode: 0, jetbrains: 0 };

      for (const row of mappedRows) {
        if (!row.modified) scores.dsh += 1;
      }

      for (const presetId of ['vscode', 'jetbrains']) {
        let matched = 0;
        let applicable = 0;
        for (const row of mappedRows) {
          const target = getTargetBinding(presetId, row.id, runtime);
          if (!target) continue;
          const desc = describeSafe(shortcuts, target);
          if (desc.issue !== null) continue;
          applicable += 1;
          if (bindingKey(row.binding, platform) === bindingKey(target, platform)) {
            matched += 1;
          }
        }
        scores[presetId] = matched;
        totals[presetId] = applicable;
        if (applicable > 0 && matched === applicable) {
          return { kind: 'exact', presetId };
        }
      }

      // Determine best base preset for "Custom (based on X)".
      if (lastAppliedPreset && PRESET_IDS.includes(lastAppliedPreset)) {
        return { kind: 'custom', basePresetId: lastAppliedPreset };
      }

      let bestId = null;
      let bestRatio = 0;
      for (const id of PRESET_IDS) {
        const total = totals[id];
        if (total <= 0) continue;
        const ratio = scores[id] / total;
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestId = id;
        }
      }
      return { kind: 'custom', basePresetId: bestRatio >= 0.5 ? bestId : null };
    }

    function createPresetController(ctx) {
      const stateStore = createSnapshotStore({
        busy: false,
        lastAppliedPreset: null,
        toast: null,
        toastSeq: 0,
      });

      const update = (patch) => {
        const prev = stateStore.getSnapshot();
        stateStore.set({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) });
      };

      const notify = (text, tone = 'success') => {
        update((prev) => ({
          toast: { text, tone },
          toastSeq: prev.toastSeq + 1,
        }));
      };

      const dismissToast = () => {
        update({ toast: null });
      };

      const rollback = async (snapshots, startRevision) => {
        let rev = startRevision;
        // Phase 1: clear all touched commands to avoid displacement conflicts during restore.
        for (const snap of snapshots) {
          const res = await ctx.shortcuts.edit({ type: 'set', id: snap.id, binding: null }, rev);
          if (res?.snapshot?.revision) rev = res.snapshot.revision;
        }
        // Phase 2: restore each command to its exact pre-change state.
        for (const snap of snapshots) {
          const op = snap.wasModified
            ? { type: 'set', id: snap.id, binding: snap.previousBinding }
            : { type: 'reset', id: snap.id };
          const res = await ctx.shortcuts.edit(op, rev);
          if (res?.snapshot?.revision) rev = res.snapshot.revision;
        }
      };

      const applyPreset = async (presetId, t) => {
        if (!PRESET_IDS.includes(presetId)) return { status: 'invalid' };
        if (stateStore.getSnapshot().busy) return { status: 'busy' };

        const config = ctx.shortcuts.config.getSnapshot();
        if (config.status !== 'ready') {
          notify(t('toast.notReady'), 'error');
          return { status: 'not-ready' };
        }

        const catalog = ctx.shortcuts.catalog.getSnapshot();
        const runtime = ctx.shortcuts.runtime;
        const platform = ctx.shortcuts.platform;
        const mappedRows = catalog.filter((row) => row && MAPPED_COMMAND_SET.has(row.id));

        if (mappedRows.length === 0) {
          update({ lastAppliedPreset: presetId });
          return { status: 'saved', applied: 0, skipped: 0 };
        }

        const profileKey = `${runtime}:${platform}`;
        const rawOverrides = config.document?.profiles?.[profileKey] ?? {};

        update({ busy: true });
        let revision = config.revision;
        const touchedSnapshots = [];

        try {
          if (presetId === 'dsh') {
            const modifiedMapped = mappedRows.filter((row) => row.modified);
            for (const row of modifiedMapped) {
              touchedSnapshots.push({
                id: row.id,
                wasModified: true,
                previousBinding: Object.hasOwn(rawOverrides, row.id) ? rawOverrides[row.id] : row.binding,
              });
            }
            // Phase 1: clear modified mapped commands so resets never collide with swapped keys.
            for (const row of modifiedMapped) {
              const res = await ctx.shortcuts.edit({ type: 'set', id: row.id, binding: null }, revision);
              if (res.status !== 'saved') throw new Error(`clear failed: ${res.status}`);
              revision = res.snapshot.revision;
            }
            // Phase 2: reset each mapped command back to official DSH default.
            for (const row of modifiedMapped) {
              const res = await ctx.shortcuts.edit({ type: 'reset', id: row.id }, revision);
              if (res.status !== 'saved') throw new Error(`reset failed: ${res.status}`);
              revision = res.snapshot.revision;
            }
            update({ busy: false, lastAppliedPreset: 'dsh' });
            notify(t('toast.applied', { preset: t('preset.dsh') }), 'success');
            return { status: 'saved', applied: modifiedMapped.length, skipped: 0 };
          }

          // Pre-check target bindings for 'vscode' or 'jetbrains'.
          const planned = [];
          const skipped = [];
          const seenTargetKeys = new Set();

          for (const row of mappedRows) {
            const target = getTargetBinding(presetId, row.id, runtime);
            if (!target) continue;
            const desc = describeSafe(ctx.shortcuts, target);
            if (desc.issue !== null) {
              skipped.push({ id: row.id, reason: desc.issue });
              continue;
            }
            // Protect unmapped third-party plugin commands from being displaced.
            const externalConflict = (desc.conflicts ?? []).some((cid) => !MAPPED_COMMAND_SET.has(cid));
            if (externalConflict) {
              skipped.push({ id: row.id, reason: 'external-conflict' });
              continue;
            }
            const tKey = bindingKey(target, platform);
            if (seenTargetKeys.has(tKey)) {
              skipped.push({ id: row.id, reason: 'duplicate-target' });
              continue;
            }
            seenTargetKeys.add(tKey);

            const currentKey = bindingKey(row.binding, platform);
            if (currentKey === tKey) continue;

            planned.push({ row, target, tKey });
          }

          for (const entry of planned) {
            touchedSnapshots.push({
              id: entry.row.id,
              wasModified: Boolean(entry.row.modified),
              previousBinding: Object.hasOwn(rawOverrides, entry.row.id) ? rawOverrides[entry.row.id] : entry.row.binding,
            });
          }

          // Phase 1: clear all changing mapped commands first so swaps never hit displacement conflicts.
          for (const entry of planned) {
            const res = await ctx.shortcuts.edit({ type: 'set', id: entry.row.id, binding: null }, revision);
            if (res.status !== 'saved') throw new Error(`clear ${entry.row.id} failed: ${res.status}`);
            revision = res.snapshot.revision;
          }

          // Phase 2: write target bindings sequentially with latest revision.
          for (const entry of planned) {
            const res = await ctx.shortcuts.edit({ type: 'set', id: entry.row.id, binding: entry.target }, revision);
            if (res.status !== 'saved') throw new Error(`set ${entry.row.id} failed: ${res.status}`);
            revision = res.snapshot.revision;
          }

          update({ busy: false, lastAppliedPreset: presetId });
          const presetLabel = t(`preset.${presetId}`);
          if (skipped.length > 0) {
            notify(t('toast.appliedWithSkipped', { preset: presetLabel, skipped: skipped.length }), 'success');
          } else {
            notify(t('toast.applied', { preset: presetLabel }), 'success');
          }
          return { status: 'saved', applied: planned.length, skipped: skipped.length };
        } catch {
          if (touchedSnapshots.length > 0) {
            try {
              await rollback(touchedSnapshots, ctx.shortcuts.config.getSnapshot().revision);
            } catch {
              // Best-effort rollback.
            }
          }
          update({ busy: false });
          notify(t('toast.failed'), 'error');
          return { status: 'failed' };
        }
      };

      return {
        state: stateStore,
        applyPreset,
        dismissToast,
      };
    }

    function KeymapPresetsRow({ usePresetState, useCatalog, useConfig, controller, shortcuts, t }) {
      const uiState = usePresetState((v) => v);
      const catalog = useCatalog((v) => v);
      const config = useConfig((v) => v);
      const [open, setOpen] = React.useState(false);

      const detected = React.useMemo(
        () => detectPresetState({ catalog, shortcuts, lastAppliedPreset: uiState.lastAppliedPreset }),
        [catalog, shortcuts, uiState.lastAppliedPreset],
      );

      const disabled = uiState.busy || config.status !== 'ready';
      const currentLabel = detected.kind === 'exact'
        ? t(`preset.${detected.presetId}`)
        : detected.basePresetId
          ? t('preset.customBasedOn', { preset: t(`preset.${detected.basePresetId}`) })
          : t('preset.custom');

      const menuItems = PRESET_IDS.map((id) => ({
        id,
        label: t(`preset.${id}`),
      }));

      const caption = config.status !== 'ready'
        ? t('caption.notReady')
        : shortcuts.runtime === 'web'
          ? t('caption.webAdapted')
          : null;

      return React.createElement(
        'div',
        { className: 'dsh-kp-row', 'data-testid': 'keymap-presets-row' },
        React.createElement(
          'div',
          { className: 'dsh-kp-text' },
          React.createElement('div', { className: 'dsh-kp-title' }, t('title')),
          React.createElement('div', { className: 'dsh-kp-description' }, t('description')),
          caption ? React.createElement('div', { className: 'dsh-kp-caption' }, caption) : null,
        ),
        React.createElement(Menu, {
          open: open && !disabled,
          onClose: () => setOpen(false),
          align: 'end',
          portal: true,
          items: menuItems,
          selectedId: detected.kind === 'exact' ? detected.presetId : undefined,
          onSelect: (id) => {
            setOpen(false);
            if (!disabled) void controller.applyPreset(id, t);
          },
          anchor: React.createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-kp-selector',
              'data-testid': 'keymap-presets-selector',
              disabled,
              'aria-haspopup': 'menu',
              'aria-expanded': open && !disabled,
              'aria-label': t('selector.ariaLabel', { value: currentLabel }),
              onClick: () => {
                if (!disabled) setOpen((v) => !v);
              },
            },
            React.createElement('span', { className: 'dsh-kp-selector-label' }, currentLabel),
            IconChevronDownOutlineRegular
              ? React.createElement(IconChevronDownOutlineRegular, { className: 'dsh-kp-chevron', size: 14 })
              : null,
          ),
        }),
      );
    }

    function KeymapPresetsToast({ usePresetState, controller }) {
      const uiState = usePresetState((v) => v);
      if (!uiState.toast?.text || typeof Toast !== 'function') return null;
      const icon = uiState.toast.tone === 'error'
        ? (IconWarningOutlineRegular ? React.createElement(IconWarningOutlineRegular) : undefined)
        : (IconCheckOutlineRegular ? React.createElement(IconCheckOutlineRegular) : undefined);
      return React.createElement(Toast, {
        key: uiState.toastSeq,
        text: uiState.toast.text,
        onDone: () => controller.dismissToast(),
        icon,
      });
    }

    const inject = ['slots', 'locale', 'shortcuts'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), 'keymap-presets: locales');
      const controller = createPresetController(ctx);
      const shortcutsFace = {
        get runtime() { return ctx.shortcuts.runtime; },
        get platform() { return ctx.shortcuts.platform; },
        describeBinding: (binding) => ctx.shortcuts.describeBinding(binding),
      };

      ctx.effect(() => ctx.slots.inject('settings.general.group.interaction.item', () => ctx.slots.register({
        name: 'settings.general.group.interaction.item',
        id: 'keymap-presets',
        order: 15,
        locale: LOCALE_NAMESPACE,
        inject: () => ({
          controller,
          shortcuts: shortcutsFace,
          hooks: {
            presetState: controller.state,
            catalog: ctx.shortcuts.catalog,
            config: ctx.shortcuts.config,
          },
        }),
      }, KeymapPresetsRow)), 'keymap-presets: settings row');

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'keymap-presets-toast',
        locale: LOCALE_NAMESPACE,
        inject: () => ({
          controller,
          hooks: {
            presetState: controller.state,
          },
        }),
      }, KeymapPresetsToast)), 'keymap-presets: toast');
    }

    Object.assign(exports, {
      inject,
      apply,
      LOCALE_NAMESPACE,
      PRESET_IDS,
      PRESET_MAPPINGS,
      MAPPED_COMMAND_IDS,
      en,
      zh,
      normalizeBindingForPlatform,
      bindingKey,
      getTargetBinding,
      detectPresetState,
      createPresetController,
      KeymapPresetsRow,
      KeymapPresetsToast,
    });
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () =>
          `.dsh-kp-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:60px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);box-sizing:border-box}` +
          `.dsh-kp-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}` +
          `@media (max-width:767px){html:not([data-windows-titlebar]):not([data-platform='darwin']) .dsh-kp-text{padding-right:16px}}` +
          `.dsh-kp-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-kp-description{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-kp-caption{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}` +
          `.dsh-kp-selector{display:inline-flex;align-items:center;justify-content:space-between;gap:10px;height:36px;max-width:280px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer;flex:none}` +
          `.dsh-kp-selector-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
          `.dsh-kp-selector:disabled{opacity:.5;cursor:not-allowed}` +
          `@media (hover:hover){.dsh-kp-selector:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}` +
          `.dsh-kp-chevron{flex:none;color:var(--dsw-alias-label-secondary)}`,
      },
    },
  }),
});
