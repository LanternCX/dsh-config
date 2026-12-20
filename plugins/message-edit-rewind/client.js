window.__ModuleLoader__.load({
  id: 'dsh-plugin-message-edit-rewind',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const h = React.createElement;
    const useSyncExternalStore = React.useSyncExternalStore;

    const NS = 'messageEditRewind';
    const SETTINGS_NAMESPACE = 'message-edit-rewind';
    const STORAGE_KEY = 'dsh:message-edit-rewind:enabled';

    const inject = ['slots', 'locale'];

    const locales = {
      en: {
        'action.edit': 'Edit',
        'action.rewind': 'Rewind',
        'action.forkAndRerun': 'Fork & Rerun',
        'action.confirmRewind': 'Fork & Rewind',
        'action.cancel': 'Cancel',
        'dock.editTitle': 'Editing user message #{turn}',
        'dock.rewindTitle': 'Rewind before user message #{turn}',
        'dock.placeholder': 'Edit your message to fork and rerun from here...',
        'dock.submitting': 'Forking session...',
        'command.editDesc': 'Edit a previous user message and fork/rerun from that turn',
        'command.rewindDesc': 'Rewind conversation into a forked session before a user turn',
        'settings.title': 'Message Edit & Rewind',
        'settings.description': 'Show Edit and Rewind actions on user messages to fork and rerun from earlier turns',
        'settings.enabled': 'Enabled',
        'settings.disabled': 'Disabled',
      },
      zh: {
        'action.edit': '编辑',
        'action.rewind': '回退',
        'action.forkAndRerun': '分叉并重跑',
        'action.confirmRewind': '分叉并回退',
        'action.cancel': '取消',
        'dock.editTitle': '正在编辑第 #{turn} 条用户消息',
        'dock.rewindTitle': '回退到第 #{turn} 条用户消息之前',
        'dock.placeholder': '修改消息内容，将从此处分叉会话并重新运行...',
        'dock.submitting': '正在分叉会话...',
        'command.editDesc': '编辑历史用户消息并从该轮次分叉重跑',
        'command.rewindDesc': '回退到指定用户消息之前的新分叉会话',
        'settings.title': '消息编辑与回退',
        'settings.description': '在用户消息上显示「编辑 / 回退」按钮，支持修改草稿后分叉并重跑',
        'settings.enabled': '已开启',
        'settings.disabled': '已关闭',
      },
    };

    function extractNodeText(node) {
      if (!node) return '';
      if (typeof node.text === 'string') return node.text.trim();
      const blocks = node.content ?? node.data?.content ?? node.message?.content;
      if (Array.isArray(blocks)) {
        return blocks
          .filter((b) => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join('\n')
          .trim();
      }
      return '';
    }

    function buildHostCommand(mode, turnIndex, draftText) {
      const hasIndex = Number.isInteger(turnIndex) && turnIndex > 0;
      if (mode === 'edit') {
        const clean = String(draftText ?? '').trim();
        if (!clean) return null;
        return hasIndex ? `/edit #${turnIndex} ${clean}` : `/edit ${clean}`;
      }
      return hasIndex ? `/rewind ${turnIndex}` : '/rewind';
    }

    function createSettingsStore(ctx) {
      let enabled = true;
      const listeners = new Set();

      try {
        const saved = window.localStorage?.getItem(STORAGE_KEY);
        if (saved === 'false') enabled = false;
        if (saved === 'true') enabled = true;
      } catch {}

      const scope = typeof ctx?.settingsScope?.bind === 'function'
        ? ctx.settingsScope.bind({ namespace: SETTINGS_NAMESPACE })
        : null;

      let unbindScope = null;
      if (scope && typeof scope.subscribe === 'function') {
        const sync = () => {
          try {
            const snap = typeof scope.getSnapshot === 'function' ? scope.getSnapshot() : undefined;
            const val = snap?.values?.enabled ?? snap?.enabled;
            if (typeof val === 'boolean' && val !== enabled) {
              enabled = val;
              notify();
            }
          } catch {}
        };
        sync();
        unbindScope = scope.subscribe(sync);
      }

      function notify() {
        const snap = { enabled };
        for (const fn of listeners) {
          try { fn(snap); } catch {}
        }
      }

      return {
        getSnapshot: () => ({ enabled }),
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        setEnabled: (nextValue) => {
          const next = Boolean(nextValue);
          if (next === enabled) return next;
          enabled = next;
          try { window.localStorage?.setItem(STORAGE_KEY, String(next)); } catch {}
          if (scope) {
            try {
              if (typeof scope.set === 'function') scope.set('enabled', next);
              else if (typeof scope.patch === 'function') scope.patch({ enabled: next });
            } catch {}
          }
          notify();
          return next;
        },
        dispose: () => {
          if (typeof unbindScope === 'function') unbindScope();
          listeners.clear();
        },
      };
    }

    async function dispatchHostCommand(ctx, sessionId, mode, turnIndex, draftText) {
      const commandText = buildHostCommand(mode, turnIndex, draftText);
      if (!commandText) return { ok: false, message: 'Edited message cannot be empty' };

      if (ctx?.remote?.session && typeof ctx.remote.session.sendMessage === 'function') {
        await ctx.remote.session.sendMessage(sessionId, {
          content: [{ type: 'text', text: commandText }],
          source: { kind: 'user' },
        });
        return { ok: true, command: commandText };
      }

      if (ctx?.conversation && typeof ctx.conversation.sendMessage === 'function') {
        await ctx.conversation.sendMessage(sessionId, {
          content: [{ type: 'text', text: commandText }],
        });
        return { ok: true, command: commandText };
      }

      if (typeof ctx?.emit === 'function') {
        ctx.emit('message-edit-rewind/request', {
          sessionId,
          kind: mode,
          target: Number.isInteger(turnIndex) && turnIndex > 0 ? turnIndex : -1,
          ...(mode === 'edit' ? { text: String(draftText ?? '').trim() } : {}),
          command: commandText,
        });
        return { ok: true, command: commandText };
      }

      return { ok: false, message: 'Session transport is unavailable' };
    }

    function createController(ctx, settings) {
      const drafts = new Map();
      const listeners = new Set();
      const notify = () => {
        for (const fn of listeners) {
          try { fn(); } catch {}
        }
      };

      return {
        getDraft: (sessionId) => drafts.get(sessionId) ?? null,
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        openDraft: (sessionId, opts = {}) => {
          if (!sessionId || !settings.getSnapshot().enabled) return null;
          const draft = {
            sessionId,
            mode: opts.mode === 'rewind' ? 'rewind' : 'edit',
            turnIndex: opts.turnIndex ?? null,
            messageId: opts.messageId ?? null,
            seq: opts.seq ?? null,
            originalText: opts.originalText ?? '',
            draftText: opts.originalText ?? '',
            busy: false,
            error: null,
          };
          drafts.set(sessionId, draft);
          notify();
          return draft;
        },
        updateDraft: (sessionId, nextText) => {
          const cur = drafts.get(sessionId);
          if (!cur) return null;
          drafts.set(sessionId, { ...cur, draftText: String(nextText ?? ''), error: null });
          notify();
        },
        cancelDraft: (sessionId) => {
          if (!drafts.has(sessionId)) return;
          drafts.delete(sessionId);
          notify();
        },
        submitDraft: async (sessionId) => {
          const cur = drafts.get(sessionId);
          if (!cur || cur.busy) return { ok: false };
          if (cur.mode === 'edit' && !cur.draftText.trim()) {
            drafts.set(sessionId, { ...cur, error: 'Edited message cannot be empty' });
            notify();
            return { ok: false };
          }
          drafts.set(sessionId, { ...cur, busy: true, error: null });
          notify();
          try {
            const res = await dispatchHostCommand(ctx, sessionId, cur.mode, cur.turnIndex, cur.draftText);
            if (!res.ok) {
              drafts.set(sessionId, { ...cur, busy: false, error: res.message });
              notify();
              return res;
            }
            drafts.delete(sessionId);
            notify();
            return res;
          } catch (err) {
            drafts.set(sessionId, { ...cur, busy: false, error: String(err?.message ?? err) });
            notify();
            return { ok: false };
          }
        },
        dispose: () => {
          drafts.clear();
          listeners.clear();
        },
      };
    }

    const useStore = (subscribe, getSnapshot) => {
      if (typeof useSyncExternalStore === 'function') {
        return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      }
      const [val, setVal] = React.useState(getSnapshot);
      React.useEffect(() => subscribe(() => setVal(getSnapshot())), [subscribe, getSnapshot]);
      return val;
    };

    function UserMessageActions(props) {
      const { sessionId, messageId, seq, turnIndex, text, node, controller, settings, t } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      if (!pref.enabled) return null;
      const resolvedText = text ?? extractNodeText(node);
      const label = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);

      return h(
        'span',
        { className: 'dsh-mer-actions', style: { display: 'inline-flex', gap: '6px', marginLeft: '8px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-mer-btn dsh-mer-edit',
            onClick: () => controller.openDraft(sessionId, {
              mode: 'edit',
              turnIndex: turnIndex ?? node?.turnIndex ?? null,
              messageId: messageId ?? node?.id ?? null,
              seq: seq ?? node?.seq ?? null,
              originalText: resolvedText,
            }),
            style: { fontSize: '12px', cursor: 'pointer', padding: '2px 6px' },
          },
          label('action.edit', 'Edit'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-mer-btn dsh-mer-rewind',
            onClick: () => controller.openDraft(sessionId, {
              mode: 'rewind',
              turnIndex: turnIndex ?? node?.turnIndex ?? null,
              messageId: messageId ?? node?.id ?? null,
              seq: seq ?? node?.seq ?? null,
              originalText: resolvedText,
            }),
            style: { fontSize: '12px', cursor: 'pointer', padding: '2px 6px' },
          },
          label('action.rewind', 'Rewind'),
        ),
      );
    }

    function RewindDraftDock(props) {
      const { sessionId, controller, settings, t } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      const draft = useStore(controller.subscribe, () => controller.getDraft(sessionId));
      if (!pref.enabled || !draft) return null;
      const isEdit = draft.mode === 'edit';
      const label = (key, fallback) => (typeof t === 'function' ? t(key, { turn: draft.turnIndex ?? 'last' }) : fallback);

      return h(
        'div',
        {
          className: 'dsh-mer-dock',
          style: {
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid var(--border-color, #d0d7de)',
            marginBottom: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          },
        },
        h(
          'div',
          { style: { fontSize: '12px', fontWeight: 600 } },
          isEdit
            ? label('dock.editTitle', `Editing user message #${draft.turnIndex ?? 'last'}`)
            : label('dock.rewindTitle', `Rewind before user message #${draft.turnIndex ?? 'last'}`),
        ),
        isEdit
          ? h('textarea', {
              className: 'dsh-mer-textarea',
              rows: 3,
              value: draft.draftText,
              disabled: draft.busy,
              placeholder: label('dock.placeholder', 'Edit your message...'),
              onChange: (e) => controller.updateDraft(sessionId, e.target.value),
              style: { width: '100%', resize: 'vertical', padding: '6px 8px', fontFamily: 'inherit' },
            })
          : null,
        draft.error
          ? h('div', { style: { color: '#cf222e', fontSize: '12px' } }, draft.error)
          : null,
        h(
          'div',
          { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
          h(
            'button',
            { type: 'button', disabled: draft.busy, onClick: () => controller.cancelDraft(sessionId) },
            label('action.cancel', 'Cancel'),
          ),
          h(
            'button',
            { type: 'button', disabled: draft.busy, onClick: () => void controller.submitDraft(sessionId) },
            draft.busy
              ? label('dock.submitting', 'Forking session...')
              : isEdit
                ? label('action.forkAndRerun', 'Fork & Rerun')
                : label('action.confirmRewind', 'Fork & Rewind'),
          ),
        ),
      );
    }

    function MessageEditRewindSettingRow(props) {
      const { settings, t } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      const label = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);

      return h(
        'div',
        {
          className: 'dsh-mer-setting-row',
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '8px 0' },
        },
        h(
          'div',
          null,
          h('div', { style: { fontWeight: 500 } }, label('settings.title', 'Message Edit & Rewind')),
          h('div', { style: { fontSize: '12px', opacity: 0.75 } }, label('settings.description', 'Show Edit and Rewind actions on user messages')),
        ),
        h(
          'label',
          { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: pref.enabled,
            'aria-label': label('settings.title', 'Message Edit & Rewind'),
            onChange: (e) => settings.setEnabled(e.target.checked),
          }),
          h('span', { style: { fontSize: '12px' } }, pref.enabled ? label('settings.enabled', 'Enabled') : label('settings.disabled', 'Disabled')),
        ),
      );
    }

    function apply(ctx) {
      const settings = createSettingsStore(ctx);
      const controller = createController(ctx, settings);
      const disposers = [];

      if (ctx?.locale && typeof ctx.locale.register === 'function') {
        const d = ctx.locale.register(NS, locales);
        if (typeof d === 'function') disposers.push(d);
      }

      if (ctx?.commandUi && typeof ctx.commandUi.register === 'function') {
        const d1 = ctx.commandUi.register({
          name: 'edit',
          description: locales.en['command.editDesc'],
          run: ({ sessionId, args }) => {
            if (sessionId) controller.openDraft(sessionId, { mode: 'edit', originalText: typeof args === 'string' ? args : '' });
          },
        });
        const d2 = ctx.commandUi.register({
          name: 'rewind',
          description: locales.en['command.rewindDesc'],
          run: ({ sessionId, args }) => {
            if (!sessionId) return;
            const parsed = typeof args === 'string' && /^#?(\d+)$/.test(args.trim())
              ? Number.parseInt(args.trim().replace(/^#/, ''), 10)
              : null;
            controller.openDraft(sessionId, { mode: 'rewind', turnIndex: parsed });
          },
        });
        if (typeof d1 === 'function') disposers.push(d1);
        if (typeof d2 === 'function') disposers.push(d2);
      }

      if (ctx?.contextMenus && typeof ctx.contextMenus.register === 'function') {
        const d = ctx.contextMenus.register({
          id: 'message-edit-rewind',
          target: 'user-message',
          items: (target) => {
            if (!settings.getSnapshot().enabled || !target?.sessionId) return [];
            return [
              {
                id: 'message-edit-rewind:edit',
                label: locales.en['action.edit'],
                onSelect: () => controller.openDraft(target.sessionId, {
                  mode: 'edit',
                  turnIndex: target.turnIndex ?? null,
                  messageId: target.messageId ?? null,
                  seq: target.seq ?? null,
                  originalText: target.text ?? extractNodeText(target.node),
                }),
              },
              {
                id: 'message-edit-rewind:rewind',
                label: locales.en['action.rewind'],
                onSelect: () => controller.openDraft(target.sessionId, {
                  mode: 'rewind',
                  turnIndex: target.turnIndex ?? null,
                  messageId: target.messageId ?? null,
                  seq: target.seq ?? null,
                  originalText: target.text ?? extractNodeText(target.node),
                }),
              },
            ];
          },
        });
        if (typeof d === 'function') disposers.push(d);
      }

      if (ctx?.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
        disposers.push(
          ctx.slots.inject('conversation.chat.user-actions', () =>
            ctx.slots.register(
              {
                name: 'conversation.chat.user-actions',
                id: 'message-edit-rewind',
                order: 10,
                locale: NS,
                inject: () => ({ controller, settings }),
              },
              UserMessageActions,
            ),
          ),
        );
        disposers.push(
          ctx.slots.inject('conversation.input.dock', () =>
            ctx.slots.register(
              {
                name: 'conversation.input.dock',
                id: 'message-edit-rewind-draft',
                order: 15,
                locale: NS,
                inject: () => ({ controller, settings }),
              },
              RewindDraftDock,
            ),
          ),
        );
        disposers.push(
          ctx.slots.inject('settings.general.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.item',
                id: 'message-edit-rewind',
                order: 45,
                locale: NS,
                inject: () => ({ settings }),
              },
              MessageEditRewindSettingRow,
            ),
          ),
        );
      }

      ctx.effect(() => () => {
        for (const fn of disposers.splice(0)) {
          try { if (typeof fn === 'function') fn(); } catch {}
        }
        controller.dispose();
        settings.dispose();
      }, 'message-edit-rewind: client');
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
