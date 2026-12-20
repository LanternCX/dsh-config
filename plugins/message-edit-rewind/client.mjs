export const name = 'message-edit-rewind-client';
export const NS = 'messageEditRewind';
export const SETTINGS_NAMESPACE = 'message-edit-rewind';
export const STORAGE_KEY = 'dsh:message-edit-rewind:enabled';

export const inject = ['slots', 'locale'];

export const locales = {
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

export function extractNodeText(node) {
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

export function buildHostCommand(mode, turnIndex, draftText) {
  const hasIndex = Number.isInteger(turnIndex) && turnIndex > 0;
  if (mode === 'edit') {
    const clean = String(draftText ?? '').trim();
    if (!clean) return null;
    return hasIndex ? `/edit #${turnIndex} ${clean}` : `/edit ${clean}`;
  }
  return hasIndex ? `/rewind ${turnIndex}` : '/rewind';
}

export function createSettingsStore(ctx) {
  let enabled = true;
  const listeners = new Set();

  try {
    if (typeof globalThis.localStorage?.getItem === 'function') {
      const saved = globalThis.localStorage.getItem(STORAGE_KEY);
      if (saved === 'false') enabled = false;
      if (saved === 'true') enabled = true;
    }
  } catch {
    // Ignore storage access errors.
  }

  const scope = typeof ctx?.settingsScope?.bind === 'function'
    ? ctx.settingsScope.bind({ namespace: SETTINGS_NAMESPACE })
    : null;

  let unbindScope = null;
  if (scope && typeof scope.subscribe === 'function') {
    const syncFromScope = () => {
      try {
        const snap = typeof scope.getSnapshot === 'function' ? scope.getSnapshot() : undefined;
        const val = snap?.values?.enabled ?? snap?.enabled;
        if (typeof val === 'boolean' && val !== enabled) {
          enabled = val;
          notify();
        }
      } catch {
        // Ignore scope read errors.
      }
    };
    syncFromScope();
    unbindScope = scope.subscribe(syncFromScope);
  }

  function notify() {
    const snapshot = { enabled };
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        // Never break listener loop.
      }
    }
  }

  return {
    getSnapshot() {
      return { enabled };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setEnabled(nextValue) {
      const next = Boolean(nextValue);
      if (next === enabled) return next;
      enabled = next;
      try {
        if (typeof globalThis.localStorage?.setItem === 'function') {
          globalThis.localStorage.setItem(STORAGE_KEY, String(next));
        }
      } catch {
        // Ignore storage errors.
      }
      if (scope) {
        try {
          if (typeof scope.set === 'function') scope.set('enabled', next);
          else if (typeof scope.patch === 'function') scope.patch({ enabled: next });
        } catch {
          // Ignore scope write errors.
        }
      }
      notify();
      return next;
    },
    dispose() {
      if (typeof unbindScope === 'function') unbindScope();
      listeners.clear();
    },
  };
}

async function dispatchHostCommand(ctx, sessionId, mode, turnIndex, draftText) {
  const commandText = buildHostCommand(mode, turnIndex, draftText);
  if (!commandText) {
    return { ok: false, code: 'empty-draft', message: 'Edited message cannot be empty' };
  }

  const remoteSession = ctx?.remote?.session;
  if (remoteSession && typeof remoteSession.sendMessage === 'function') {
    await remoteSession.sendMessage(sessionId, {
      content: [{ type: 'text', text: commandText }],
      source: { kind: 'user' },
    });
    return { ok: true, transport: 'remote.session', command: commandText };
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

export function createRewindClientController(ctx, settingsStore) {
  const drafts = new Map();
  const listeners = new Set();

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Safe listener notification.
      }
    }
  };

  return {
    getDraft(sessionId) {
      return drafts.get(sessionId) ?? null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    openDraft(sessionId, { mode = 'edit', turnIndex = null, messageId = null, seq = null, originalText = '' } = {}) {
      if (!sessionId) return null;
      if (settingsStore && !settingsStore.getSnapshot().enabled) return null;
      const draft = {
        sessionId,
        mode: mode === 'rewind' ? 'rewind' : 'edit',
        turnIndex,
        messageId,
        seq,
        originalText,
        draftText: originalText,
        busy: false,
        error: null,
      };
      drafts.set(sessionId, draft);
      notify();
      return draft;
    },
    updateDraft(sessionId, nextText) {
      const current = drafts.get(sessionId);
      if (!current) return null;
      const updated = { ...current, draftText: String(nextText ?? ''), error: null };
      drafts.set(sessionId, updated);
      notify();
      return updated;
    },
    cancelDraft(sessionId) {
      if (!drafts.has(sessionId)) return;
      drafts.delete(sessionId);
      notify();
    },
    async submitDraft(sessionId) {
      const current = drafts.get(sessionId);
      if (!current || current.busy) {
        return { ok: false, code: 'no-draft', message: 'No active draft' };
      }
      if (current.mode === 'edit' && !current.draftText.trim()) {
        drafts.set(sessionId, { ...current, error: 'Edited message cannot be empty' });
        notify();
        return { ok: false, code: 'empty-draft', message: 'Edited message cannot be empty' };
      }

      drafts.set(sessionId, { ...current, busy: true, error: null });
      notify();

      try {
        const res = await dispatchHostCommand(
          ctx,
          sessionId,
          current.mode,
          current.turnIndex,
          current.draftText,
        );
        if (!res.ok) {
          drafts.set(sessionId, { ...current, busy: false, error: res.message });
          notify();
          return res;
        }
        drafts.delete(sessionId);
        notify();
        return res;
      } catch (err) {
        const message = String(err?.message ?? err);
        drafts.set(sessionId, { ...current, busy: false, error: message });
        notify();
        return { ok: false, code: 'submit-failed', message };
      }
    },
    dispose() {
      drafts.clear();
      listeners.clear();
    },
  };
}

export function createClientComponents(React) {
  const h = React.createElement;
  const useSyncExternalStore = React.useSyncExternalStore;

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
    const resolvedId = messageId ?? node?.id ?? node?.messageId ?? null;
    const resolvedSeq = seq ?? node?.seq ?? null;
    const resolvedTurn = turnIndex ?? node?.turnIndex ?? null;
    const label = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);

    return h(
      'span',
      {
        className: 'dsh-mer-actions',
        style: { display: 'inline-flex', gap: '6px', marginLeft: '8px', alignItems: 'center' },
      },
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
    const { sessionId, controller, settings, t } = props;
    const pref = useStore(settings.subscribe, settings.getSnapshot);
    const draft = useStore(
      controller.subscribe,
      () => controller.getDraft(sessionId),
    );
    if (!pref.enabled || !draft) return null;

    const label = (key, fallback) => (typeof t === 'function' ? t(key, { turn: draft.turnIndex ?? 'last' }) : fallback);
    const isEdit = draft.mode === 'edit';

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
        ? h('div', { className: 'dsh-mer-error', style: { color: '#cf222e', fontSize: '12px' } }, draft.error)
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
    const { settings, t } = props;
    const pref = useStore(settings.subscribe, settings.getSnapshot);
    const label = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);

    return h(
      'div',
      {
        className: 'dsh-mer-setting-row',
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          padding: '8px 0',
        },
      },
      h(
        'div',
        null,
        h('div', { style: { fontWeight: 500 } }, label('settings.title', 'Message Edit & Rewind')),
        h(
          'div',
          { style: { fontSize: '12px', opacity: 0.75 } },
          label('settings.description', 'Show Edit and Rewind actions on user messages'),
        ),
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
        h(
          'span',
          { style: { fontSize: '12px' } },
          pref.enabled ? label('settings.enabled', 'Enabled') : label('settings.disabled', 'Disabled'),
        ),
      ),
    );
  }

  return {
    UserMessageActions,
    RewindDraftDock,
    MessageEditRewindSettingRow,
  };
}

export function apply(ctx, options = {}) {
  const React = options.React ?? globalThis.React;
  const settings = createSettingsStore(ctx);
  const controller = createRewindClientController(ctx, settings);
  const disposers = [];

  if (ctx?.locale && typeof ctx.locale.register === 'function') {
    const disposeLocale = ctx.locale.register(NS, locales);
    if (typeof disposeLocale === 'function') disposers.push(disposeLocale);
  }

  if (ctx?.commandUi && typeof ctx.commandUi.register === 'function') {
    const disposeEditCmd = ctx.commandUi.register({
      name: 'edit',
      description: locales.en['command.editDesc'],
      run: ({ sessionId, args }) => {
        if (!sessionId) return;
        controller.openDraft(sessionId, {
          mode: 'edit',
          originalText: typeof args === 'string' ? args : '',
        });
      },
    });
    if (typeof disposeEditCmd === 'function') disposers.push(disposeEditCmd);

    const disposeRewindCmd = ctx.commandUi.register({
      name: 'rewind',
      description: locales.en['command.rewindDesc'],
      run: ({ sessionId, args }) => {
        if (!sessionId) return;
        const parsed = typeof args === 'string' && /^#?(\d+)$/.test(args.trim())
          ? Number.parseInt(args.trim().replace(/^#/, ''), 10)
          : null;
        controller.openDraft(sessionId, {
          mode: 'rewind',
          turnIndex: parsed,
        });
      },
    });
    if (typeof disposeRewindCmd === 'function') disposers.push(disposeRewindCmd);
  }

  if (ctx?.contextMenus && typeof ctx.contextMenus.register === 'function') {
    const disposeMenu = ctx.contextMenus.register({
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
    if (typeof disposeMenu === 'function') disposers.push(disposeMenu);
  }

  if (React && ctx?.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
    const { UserMessageActions, RewindDraftDock, MessageEditRewindSettingRow } = createClientComponents(React);

    // 1. Per-message action strip on user messages (if declared by host conversation UI).
    const disposeUserActions = ctx.slots.inject('conversation.chat.user-actions', () =>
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
    );
    if (typeof disposeUserActions === 'function') disposers.push(disposeUserActions);

    // 2. Composer dock for editing the draft & clicking Fork & Rerun / Fork & Rewind.
    const disposeDock = ctx.slots.inject('conversation.input.dock', () =>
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
    );
    if (typeof disposeDock === 'function') disposers.push(disposeDock);

    // 3. Visible Settings -> General toggle row.
    const disposeSettings = ctx.slots.inject('settings.general.item', () =>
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
    );
    if (typeof disposeSettings === 'function') disposers.push(disposeSettings);
  }

  const cleanup = () => {
    for (const fn of disposers.splice(0)) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors.
      }
    }
    controller.dispose();
    settings.dispose();
  };

  if (typeof ctx?.effect === 'function') {
    ctx.effect(() => cleanup, 'message-edit-rewind: client');
  }

  return { controller, settings, dispose: cleanup };
}
