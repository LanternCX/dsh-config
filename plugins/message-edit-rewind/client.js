window.__ModuleLoader__.load({
  id: 'dsh-plugin-message-edit-rewind',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const h = React.createElement;
    const useSyncExternalStore = React.useSyncExternalStore;

    const PACKAGE_ID = 'dsh-plugin-message-edit-rewind';
    const NS = 'messageEditRewind';
    const SETTINGS_NAMESPACE = 'message-edit-rewind';
    const STORAGE_KEY = 'dsh:message-edit-rewind:enabled';

    const inject = [
      'remote',
      'slots',
      'locale',
      'commandUi',
      'conversation',
      'contextMenus',
    ];

    const UI_INJECT = ['remote.session', ...inject.slice(1)];

    const REMOTE_CONTRIBUTION = Object.freeze({
      package: PACKAGE_ID,
      descriptors: Object.freeze([]),
      methods: Object.freeze(Object.create(null)),
      resolve() {
        return { descriptors: this.descriptors, methods: this.methods };
      },
    });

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
        'error.emptyDraft': 'Edited message cannot be empty',
        'error.noTransport': 'Session transport is unavailable',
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
        'error.emptyDraft': '编辑后的消息不能为空',
        'error.noTransport': '当前会话发送通道不可用',
      },
    };

    function interpolate(template, params) {
      if (!params || typeof template !== 'string') return template;
      return template.replace(/\{(\w+)\}/g, (_, key) =>
        params[key] !== undefined ? String(params[key]) : `{${key}}`,
      );
    }

    function createTranslator(ctx) {
      if (ctx?.locale && typeof ctx.locale.bind === 'function') {
        return ctx.locale.bind(NS);
      }
      return (key, params) => interpolate(locales.en[key] ?? key, params);
    }

    function extractNodeText(node) {
      if (!node) return '';
      if (typeof node.text === 'string') return node.text.trim();
      if (typeof node.data?.text === 'string') return node.data.text.trim();
      const blocks =
        node.content ??
        node.blocks ??
        node.data?.content ??
        node.data?.blocks ??
        node.message?.content;
      if (Array.isArray(blocks)) {
        return blocks
          .filter((b) => (b?.type === 'text' || b?.kind === 'text') && typeof b.text === 'string')
          .map((b) => b.text)
          .join('\n')
          .trim();
      }
      return '';
    }

    function resolveUserMessageFromSnapshot(snapshot, messageId, seq) {
      const values = snapshot?.nodes instanceof Map
        ? snapshot.nodes.values()
        : Array.isArray(snapshot?.nodes)
          ? snapshot.nodes
          : null;
      if (!values) return null;

      let turnCounter = 0;
      for (const node of values) {
        if (!node) continue;
        const isUser =
          node.kind === 'user-message' ||
          node.kind === 'user' ||
          node.role === 'user' ||
          node.type === 'user/message';
        if (!isUser) continue;
        turnCounter += 1;
        const idMatch = messageId != null && (node.messageId === messageId || node.id === messageId);
        const seqMatch = seq != null && node.seq === seq;
        if (idMatch || seqMatch) {
          return {
            turnIndex: node.turnIndex ?? turnCounter,
            seq: node.seq ?? seq ?? null,
            text: extractNodeText(node),
          };
        }
      }
      return null;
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
      let snapshot = Object.freeze({ enabled });
      const listeners = new Set();

      try {
        const saved = window.localStorage?.getItem(STORAGE_KEY);
        if (saved === 'false') enabled = false;
        if (saved === 'true') enabled = true;
        snapshot = Object.freeze({ enabled });
      } catch {}

      const scope = typeof ctx?.settingsScope?.bind === 'function'
        ? ctx.settingsScope.bind({ namespace: SETTINGS_NAMESPACE })
        : null;

      function notify() {
        snapshot = Object.freeze({ enabled });
        for (const fn of listeners) {
          try { fn(snapshot); } catch {}
        }
      }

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

      return {
        getSnapshot: () => snapshot,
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

    function unwrapRemoteResult(result, commandText) {
      if (result && typeof result === 'object' && result.ok === false) {
        return {
          ok: false,
          code: result.error?.code ?? 'remote-error',
          message: result.error?.message ?? String(result.error ?? 'Failed to dispatch host command'),
        };
      }
      return { ok: true, transport: 'remote.session', command: commandText };
    }

    async function dispatchHostCommand(ctx, sessionId, mode, turnIndex, draftText) {
      const commandText = buildHostCommand(mode, turnIndex, draftText);
      if (!commandText) return { ok: false, code: 'empty-draft', message: 'Edited message cannot be empty' };

      const remoteSession = ctx?.remote?.session;
      if (remoteSession && typeof remoteSession.sendMessage === 'function') {
        const result = await remoteSession.sendMessage(sessionId, {
          content: [{ type: 'text', text: commandText }],
          source: { kind: 'user' },
        });
        return unwrapRemoteResult(result, commandText);
      }

      if (remoteSession && typeof remoteSession.send === 'function') {
        const result = await remoteSession.send({
          sessionId,
          content: [{ type: 'text', text: commandText }],
          source: { kind: 'user' },
        });
        return unwrapRemoteResult(result, commandText);
      }

      if (ctx?.conversation && typeof ctx.conversation.sendMessage === 'function') {
        await ctx.conversation.sendMessage(sessionId, {
          content: [{ type: 'text', text: commandText }],
        });
        return { ok: true, transport: 'conversation', command: commandText };
      }

      if (typeof ctx?.emit === 'function') {
        ctx.emit('message-edit-rewind/request', {
          sessionId,
          kind: mode,
          target: Number.isInteger(turnIndex) && turnIndex > 0 ? turnIndex : -1,
          ...(mode === 'edit' ? { text: String(draftText ?? '').trim() } : {}),
          command: commandText,
        });
        return { ok: true, transport: 'event', command: commandText };
      }

      return { ok: false, code: 'no-transport', message: 'Session transport is unavailable' };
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
          const updated = { ...cur, draftText: String(nextText ?? ''), error: null };
          drafts.set(sessionId, updated);
          notify();
          return updated;
        },
        cancelDraft: (sessionId) => {
          if (!drafts.has(sessionId)) return;
          drafts.delete(sessionId);
          notify();
        },
        submitDraft: async (sessionId) => {
          const cur = drafts.get(sessionId);
          if (!cur || cur.busy) return { ok: false, code: 'no-draft', message: 'No active draft' };
          if (cur.mode === 'edit' && !cur.draftText.trim()) {
            drafts.set(sessionId, { ...cur, error: 'Edited message cannot be empty' });
            notify();
            return { ok: false, code: 'empty-draft', message: 'Edited message cannot be empty' };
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
            const message = String(err?.message ?? err);
            drafts.set(sessionId, { ...cur, busy: false, error: message });
            notify();
            return { ok: false, code: 'submit-failed', message };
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
      const {
        sessionId,
        messageId,
        seq,
        turnIndex,
        text,
        node,
        useChat,
        controller,
        settings,
        t,
        fallbackT,
      } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      const fromChat = typeof useChat === 'function'
        ? useChat((snapshot) => resolveUserMessageFromSnapshot(snapshot, messageId, seq))
        : null;
      if (!pref.enabled) return null;

      const resolvedText = text ?? (extractNodeText(node) || fromChat?.text || '');
      const resolvedId = messageId ?? node?.id ?? node?.messageId ?? null;
      const resolvedSeq = seq ?? node?.seq ?? fromChat?.seq ?? null;
      const resolvedTurn = turnIndex ?? node?.turnIndex ?? fromChat?.turnIndex ?? null;
      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) => (typeof translate === 'function' ? translate(key) : fallback);

      return h(
        'span',
        { className: 'dsh-mer-actions', style: { display: 'inline-flex', gap: '6px', marginLeft: '8px', alignItems: 'center' } },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-mer-btn dsh-mer-edit',
            onClick: () => controller.openDraft(sessionId, {
              mode: 'edit',
              turnIndex: resolvedTurn,
              messageId: resolvedId,
              seq: resolvedSeq,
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
              turnIndex: resolvedTurn,
              messageId: resolvedId,
              seq: resolvedSeq,
              originalText: resolvedText,
            }),
            style: { fontSize: '12px', cursor: 'pointer', padding: '2px 6px' },
          },
          label('action.rewind', 'Rewind'),
        ),
      );
    }

    function RewindDraftDock(props) {
      const { sessionId, controller, settings, t, fallbackT } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      const draft = useStore(controller.subscribe, () => controller.getDraft(sessionId));
      if (!pref.enabled || !draft) return null;
      const isEdit = draft.mode === 'edit';
      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) =>
        (typeof translate === 'function'
          ? translate(key, { turn: draft.turnIndex ?? 'last' })
          : fallback);

      return h(
        'div',
        {
          className: 'dsh-mer-dock',
          style: {
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid var(--dsw-alias-border-l3, var(--border-color, #d0d7de))',
            background: 'var(--dsw-alias-bg-layer-1, transparent)',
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
              onKeyDown: (e) => {
                if (e.key === 'Escape' && !draft.busy) {
                  e.preventDefault();
                  controller.cancelDraft(sessionId);
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !draft.busy) {
                  e.preventDefault();
                  void controller.submitDraft(sessionId);
                }
              },
              style: { width: '100%', resize: 'vertical', padding: '6px 8px', fontFamily: 'inherit' },
            })
          : null,
        draft.error
          ? h(
              'div',
              {
                className: 'dsh-mer-error',
                role: 'alert',
                style: { color: 'var(--dsw-alias-state-error-primary, #cf222e)', fontSize: '12px' },
              },
              draft.error,
            )
          : null,
        h(
          'div',
          { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-mer-cancel',
              disabled: draft.busy,
              onClick: () => controller.cancelDraft(sessionId),
            },
            label('action.cancel', 'Cancel'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-mer-submit',
              disabled: draft.busy,
              onClick: () => void controller.submitDraft(sessionId),
            },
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
      const { settings, t, fallbackT } = props;
      const pref = useStore(settings.subscribe, settings.getSnapshot);
      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) => (typeof translate === 'function' ? translate(key) : fallback);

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

    function registerUi(ctx) {
      const settings = createSettingsStore(ctx);
      const controller = createController(ctx, settings);

      ctx.effect(() => ctx.locale.register(NS, locales), 'message-edit-rewind: dictionaries');
      const t = createTranslator(ctx);

      ctx.effect(() => () => {
        controller.dispose();
        settings.dispose();
      }, 'message-edit-rewind: state lifecycle');

      if (ctx.commandUi && typeof ctx.commandUi.register === 'function') {
        ctx.effect(() => ctx.commandUi.register({
          name: 'edit',
          label: () => t('action.edit'),
          description: () => t('command.editDesc'),
          available: () => settings.getSnapshot().enabled,
          ui: {
            kind: 'action',
            run: (session) => {
              const sessionId = session?.sessionId ?? session?.id;
              if (!sessionId) return;
              controller.openDraft(sessionId, {
                mode: 'edit',
                originalText: typeof session?.args === 'string' ? session.args : '',
              });
            },
          },
        }), 'message-edit-rewind: /edit command');

        ctx.effect(() => ctx.commandUi.register({
          name: 'rewind',
          label: () => t('action.rewind'),
          description: () => t('command.rewindDesc'),
          available: () => settings.getSnapshot().enabled,
          ui: {
            kind: 'action',
            run: (session) => {
              const sessionId = session?.sessionId ?? session?.id;
              if (!sessionId) return;
              const raw = typeof session?.args === 'string' ? session.args.trim() : '';
              const parsed = /^#?(\d+)$/.test(raw)
                ? Number.parseInt(raw.replace(/^#/, ''), 10)
                : null;
              controller.openDraft(sessionId, { mode: 'rewind', turnIndex: parsed });
            },
          },
        }), 'message-edit-rewind: /rewind command');
      }

      if (ctx.contextMenus && typeof ctx.contextMenus.register === 'function') {
        ctx.effect(() => ctx.contextMenus.register({
          id: 'message-edit-rewind',
          target: 'user-message',
          order: 100,
          observe: () => [ctx.locale, settings],
          resolve: (target) => {
            if (!settings.getSnapshot().enabled || !target?.sessionId) return [];
            return [
              {
                id: 'message-edit-rewind:edit',
                label: t('action.edit'),
                run: () => controller.openDraft(target.sessionId, {
                  mode: 'edit',
                  turnIndex: target.turnIndex ?? null,
                  messageId: target.messageId ?? null,
                  seq: target.seq ?? null,
                  originalText: target.text ?? extractNodeText(target.node),
                }),
              },
              {
                id: 'message-edit-rewind:rewind',
                label: t('action.rewind'),
                run: () => controller.openDraft(target.sessionId, {
                  mode: 'rewind',
                  turnIndex: target.turnIndex ?? null,
                  messageId: target.messageId ?? null,
                  seq: target.seq ?? null,
                  originalText: target.text ?? extractNodeText(target.node),
                }),
              },
            ];
          },
        }), 'message-edit-rewind: user message context menu');
      }

      if (ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
        ctx.effect(() => ctx.slots.inject('conversation.chat.user-actions', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.user-actions',
              id: 'message-edit-rewind',
              order: 10,
              locale: NS,
              inject: () => ({ controller, settings, fallbackT: t }),
            },
            UserMessageActions,
          ),
        ), 'message-edit-rewind: user message actions');

        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'message-edit-rewind-draft',
              order: 15,
              locale: NS,
              inject: () => ({ controller, settings, fallbackT: t }),
            },
            RewindDraftDock,
          ),
        ), 'message-edit-rewind: draft editor dock');

        ctx.effect(() => ctx.slots.inject('settings.general.item', () =>
          ctx.slots.register(
            {
              name: 'settings.general.item',
              id: 'message-edit-rewind',
              order: 45,
              locale: NS,
              inject: () => ({ settings, fallbackT: t }),
            },
            MessageEditRewindSettingRow,
          ),
        ), 'message-edit-rewind: settings toggle');
      }
    }

    async function disposeHandle(handle) {
      if (typeof handle === 'function') {
        await handle();
      } else if (handle && typeof handle.dispose === 'function') {
        await handle.dispose();
      }
    }

    async function mountClient(ctx, contribution) {
      const disposeRemote = await ctx.remote.$mount(contribution);
      const ui = ctx.inject(UI_INJECT, registerUi);
      try {
        await ui;
      } catch (error) {
        await disposeHandle(ui);
        await disposeHandle(disposeRemote);
        throw error;
      }
      return async () => {
        await disposeHandle(ui);
        await disposeHandle(disposeRemote);
      };
    }

    async function apply(ctx) {
      return await mountClient(ctx, REMOTE_CONTRIBUTION);
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
