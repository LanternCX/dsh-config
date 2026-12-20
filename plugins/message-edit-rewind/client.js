window.__ModuleLoader__.load({
  id: 'dsh-plugin-message-edit-rewind',
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () => `
[data-slot="conversation.chat.user.before"]:has([data-dsh-mer-editor]) ~ * {
  display: none !important;
}

.dsh-mer-anchor {
  display: none;
}

.dsh-mer-action {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}

.dsh-mer-action svg {
  flex: none;
  width: calc(15px + var(--dsh-content-font-delta, 0px));
  height: calc(15px + var(--dsh-content-font-delta, 0px));
}

@media (hover: hover) {
  .dsh-mer-action:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}

[data-message-bubble][data-dsh-mer-bubble]:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}

.dsh-mer-editor {
  align-self: flex-end;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(100%, min(calc(var(--dsh-chat-content-width, 748px) * 0.78), 580px));
  max-width: 100%;
  box-sizing: border-box;
  padding: 12px 14px 10px;
  border-radius: var(--dsw-radius-xl, 16px);
  border: 1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-bg-layer-1, var(--dsw-specific-bubble));
  color: var(--dsw-alias-label-primary);
  box-shadow: var(--dsw-elevation-soft);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.dsh-mer-editor:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
  box-shadow: 0 0 0 var(--dsw-focus-ring-width, 2px) var(--dsw-focus-ring-color, color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent));
}

.dsh-mer-editor[data-error] {
  border-color: var(--dsw-alias-state-error-primary);
}

.dsh-mer-editor[data-error]:focus-within {
  box-shadow: 0 0 0 var(--dsw-focus-ring-width, 2px) color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent);
}

.dsh-mer-textarea {
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: var(--dsh-content-font-size, 14px);
  line-height: calc(22px + var(--dsh-content-font-delta, 0px));
  min-height: calc(22px + var(--dsh-content-font-delta, 0px));
  max-height: 40vh;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-mer-textarea::placeholder {
  color: var(--dsw-alias-label-tertiary);
}

.dsh-mer-textarea:disabled {
  opacity: 0.7;
  cursor: wait;
}

.dsh-mer-editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.dsh-mer-editor-status {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
  overflow-wrap: anywhere;
}

.dsh-mer-editor-status[data-error] {
  color: var(--dsw-alias-state-error-primary);
}

.dsh-mer-editor-actions {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.dsh-mer-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 16px 0;
}

.dsh-mer-setting-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 48px;
}

.dsh-mer-setting-title {
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
}

.dsh-mer-setting-desc {
  font-size: 12px;
  font-weight: 400;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}

@media (max-width: 767px) {
  .dsh-mer-editor {
    width: 100%;
  }

  .dsh-mer-editor-footer {
    flex-wrap: wrap;
  }

  .dsh-mer-editor-actions {
    margin-left: auto;
  }

  .dsh-mer-setting-text {
    padding-right: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-mer-editor {
    transition: none;
  }
}
`,
      },
    },
  }),
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const {
      Button,
      Switch,
      StateDot,
      Tooltip,
      IconEditOutlineRegular,
      IconBranchOutlineRegular,
      observeComposition,
    } = primitives;

    const h = React.createElement;
    const useSyncExternalStore = React.useSyncExternalStore;

    const NS = 'messageEditRewind';
    const SETTINGS_NAMESPACE = 'message-edit-rewind';
    const TARGET_KIND = 'dsh-user-message';
    const ICON_EDIT_KEY = 'message-edit-rewind.edit';
    const ICON_FORK_KEY = 'message-edit-rewind.fork';

    const inject = [
      'remote',
      'remote.session',
      'slots',
      'locale',
      'contextMenus',
      'sessions',
      'workspaces',
      'uiWorkspace',
      'configForms',
    ];

    const locales = {
      en: {
        'menu.edit': 'Edit message',
        'menu.fork': 'Fork from here',
        'action.send': 'Send',
        'action.cancel': 'Cancel',
        'editor.sending': 'Sending…',
        'editor.placeholder': 'Edit your message…',
        'editor.regionLabel': 'Edit user message',
        'editor.textareaLabel': 'Edit message content',
        'editor.hint': 'Enter to send · Shift+Enter for new line · Esc to cancel',
        'settings.title': 'Message editing and forking',
        'settings.description': 'Hover a sent message to edit it, or right-click to edit or fork a new chat from that point',
        'error.disabled': 'Message editing and forking is turned off in Settings',
        'error.emptyDraft': 'Message cannot be empty',
        'error.targetNotFound': 'Could not find the selected user message',
        'error.subagentUnsupported': 'Editing or forking messages is not supported in subagent chats',
        'error.sessionRunning': 'Wait for the current response to finish before editing or forking',
        'error.submitting': 'Sending edited message, please wait',
        'error.forkUnavailable': 'Could not create a forked chat right now',
        'error.forkFailed': 'Failed to create a forked chat. Please try again.',
        'error.promptUnavailable': 'Could not send the edited message right now',
        'error.promptFailed': 'Failed to send the edited message. Please try again.',
        'error.submitFailed': 'Something went wrong. Please try again.',
      },
      zh: {
        'menu.edit': '编辑消息',
        'menu.fork': '从此消息分叉',
        'action.send': '发送',
        'action.cancel': '取消',
        'editor.sending': '发送中…',
        'editor.placeholder': '修改消息内容…',
        'editor.regionLabel': '编辑用户消息',
        'editor.textareaLabel': '编辑消息内容',
        'editor.hint': 'Enter 发送 · Shift+Enter 换行 · Esc 取消',
        'settings.title': '消息编辑与分叉',
        'settings.description': '悬停已发送的消息可直接编辑，右键可编辑或从该处分叉新对话',
        'error.disabled': '消息编辑与分叉已在设置中关闭',
        'error.emptyDraft': '消息内容不能为空',
        'error.targetNotFound': '无法定位该条用户消息',
        'error.subagentUnsupported': '子智能体对话不支持编辑或分叉消息',
        'error.sessionRunning': '当前对话正在运行，请等待完成后再操作',
        'error.submitting': '正在发送修改后的消息，请稍候',
        'error.forkUnavailable': '当前无法创建分叉对话',
        'error.forkFailed': '创建分叉对话失败，请稍后重试',
        'error.promptUnavailable': '当前无法发送修改后的消息',
        'error.promptFailed': '发送修改后的消息失败，请稍后重试',
        'error.submitFailed': '操作失败，请稍后重试',
      },
    };

    const ERROR_CODE_KEYS = {
      disabled: 'error.disabled',
      'empty-draft': 'error.emptyDraft',
      'target-not-found': 'error.targetNotFound',
      'subagent-unsupported': 'error.subagentUnsupported',
      'session-running': 'error.sessionRunning',
      submitting: 'error.submitting',
      'fork-unavailable': 'error.forkUnavailable',
      'invalid-boundary': 'error.forkFailed',
      'fork-failed': 'error.forkFailed',
      'prompt-unavailable': 'error.promptUnavailable',
      'prompt-failed': 'error.promptFailed',
      'submit-failed': 'error.submitFailed',
    };

    function errorKeyForCode(code) {
      return ERROR_CODE_KEYS[code] ?? 'error.submitFailed';
    }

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

    function mintId() {
      if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
      }
      return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    function resolvedClientTimeZone() {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return typeof tz === 'string' && tz.length > 0 ? tz : undefined;
      } catch {
        return undefined;
      }
    }

    function fromOtherCaller(source) {
      return source?.principal !== undefined;
    }

    function extractContentText(content) {
      if (!Array.isArray(content)) return '';
      return content
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
    }

    function isDurableUserNode(node) {
      return (
        node != null &&
        node.kind === 'user' &&
        node.data != null &&
        node.data.messageId !== undefined &&
        node.data.messageId !== null &&
        !fromOtherCaller(node.data.source)
      );
    }

    function nodeSeqOf(node) {
      if (typeof node?.data?.seq === 'number' && Number.isSafeInteger(node.data.seq)) {
        return node.data.seq;
      }
      if (typeof node?.anchorSeq === 'number' && Number.isSafeInteger(node.anchorSeq)) {
        return node.anchorSeq;
      }
      return null;
    }

    function collectOrderedNodes(snapshot) {
      const store = snapshot?.nodes;
      if (!store) return [];
      if (Array.isArray(snapshot.order) && typeof store.get === 'function') {
        const out = [];
        for (const key of snapshot.order) {
          const node = store.get(key);
          if (node != null) out.push(node);
        }
        return out;
      }
      if (typeof store.values === 'function') {
        return Array.from(store.values()).filter((n) => n != null);
      }
      return [];
    }

    function findUserNodeBySource(snapshot, source, explicitMessageId) {
      const ordered = collectOrderedNodes(snapshot);
      if (explicitMessageId !== undefined && explicitMessageId !== null) {
        const byId = ordered.find(
          (node) => isDurableUserNode(node) && node.data.messageId === explicitMessageId,
        );
        if (byId) return byId;
      }
      if (source === undefined || source === null) return null;
      const matches = ordered.filter(
        (node) => isDurableUserNode(node) && node.data.source === source,
      );
      return matches.length === 1 ? matches[0] : matches[0] ?? null;
    }

    function isDurableUserEvent(ev) {
      return (
        ev?.type === 'user/message' &&
        (ev.data?.source === undefined || ev.data?.source?.kind === 'user') &&
        !fromOtherCaller(ev.data?.source) &&
        extractContentText(ev.data?.content).length > 0
      );
    }

    function spliceInsertsMessageId(ev, messageId) {
      if (ev?.type !== 'agent/inbox/spliced' || !messageId) return false;
      const inserted = ev.data?.inserted;
      return Array.isArray(inserted) && inserted.some((msg) => msg?.id === messageId);
    }

    function readDurableEventWindow(ctx, sessionId) {
      const binding = typeof ctx?.sessions?.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined;
      const eventSource = binding?.eventSource;
      if (!eventSource || typeof eventSource.getSnapshot !== 'function') return null;
      const snap = eventSource.getSnapshot();
      const entries = snap?.entries;
      if (!Array.isArray(entries)) return null;
      const events = [];
      for (const entry of entries) {
        if (entry?.type === 'event' && entry.event && typeof entry.event.seq === 'number') {
          events.push(entry.event);
        }
      }
      return {
        events,
        hasMore: Boolean(snap.hasMore),
        binding,
      };
    }

    function findTargetEventIndex(events, targetMessageId, targetSeq) {
      if (!Array.isArray(events) || events.length === 0) return -1;
      if (targetMessageId !== undefined && targetMessageId !== null) {
        const byId = events.findIndex(
          (ev) => ev?.type === 'user/message' && ev.data?.id === targetMessageId,
        );
        if (byId !== -1) return byId;
      }
      if (typeof targetSeq === 'number' && Number.isSafeInteger(targetSeq)) {
        const bySeq = events.findIndex(
          (ev) => ev?.type === 'user/message' && ev.seq === targetSeq,
        );
        if (bySeq !== -1) return bySeq;
      }
      return -1;
    }

    function computeBoundaryFromRawEvents(events, targetEventIndex, hasMore = false) {
      if (!Array.isArray(events) || targetEventIndex < 0 || targetEventIndex >= events.length) {
        return null;
      }

      let prevUserIdx = -1;
      for (let i = targetEventIndex - 1; i >= 0; i -= 1) {
        if (isDurableUserEvent(events[i])) {
          prevUserIdx = i;
          break;
        }
      }

      if (prevUserIdx < 0) {
        if (hasMore) return null;
        return { atSeq: -1, isFirstMessageBoundary: true };
      }

      let turnStartIdx = -1;
      for (let i = targetEventIndex - 1; i > prevUserIdx; i -= 1) {
        const type = events[i]?.type;
        if (type === 'turn/start') {
          turnStartIdx = i;
          break;
        }
        if (type === 'turn/end') {
          break;
        }
      }

      const turnBoundaryExclusive = turnStartIdx !== -1 ? turnStartIdx : targetEventIndex;

      let prevTurnEndIdx = -1;
      for (let i = turnBoundaryExclusive - 1; i >= prevUserIdx; i -= 1) {
        if (events[i]?.type === 'turn/end') {
          prevTurnEndIdx = i;
          break;
        }
      }

      let cutExclusive;
      if (prevTurnEndIdx !== -1) {
        cutExclusive = prevTurnEndIdx + 1;
        while (cutExclusive < turnBoundaryExclusive) {
          const type = events[cutExclusive]?.type;
          if (type === 'agent/inbox/spliced' || type === 'turn/start' || type === 'user/message') {
            break;
          }
          cutExclusive += 1;
        }
      } else {
        cutExclusive = turnBoundaryExclusive;
        while (cutExclusive > prevUserIdx + 1 && events[cutExclusive - 1]?.type === 'agent/inbox/spliced') {
          cutExclusive -= 1;
        }
        const targetMessageId = events[targetEventIndex]?.data?.id ?? null;
        if (targetMessageId) {
          for (let i = prevUserIdx + 1; i < cutExclusive; i += 1) {
            if (spliceInsertsMessageId(events[i], targetMessageId)) {
              cutExclusive = i;
              break;
            }
          }
        }
      }

      const lastKept = cutExclusive > 0 ? events[cutExclusive - 1] : undefined;
      const atSeq = lastKept !== undefined && typeof lastKept.seq === 'number' ? lastKept.seq : -1;
      return {
        atSeq,
        isFirstMessageBoundary: atSeq < 0,
      };
    }

    async function ensureHistoryBeforeTarget(ctx, sessionId, targetMessageId, targetSeq) {
      let window = readDurableEventWindow(ctx, sessionId);
      if (!window || !window.hasMore) return window;
      const session = window.binding?.session;
      if (!session || typeof session.loadOlder !== 'function') return window;

      for (let step = 0; step < 8; step += 1) {
        const targetIdx = findTargetEventIndex(window.events, targetMessageId, targetSeq);
        if (targetIdx !== -1 && computeBoundaryFromRawEvents(window.events, targetIdx, window.hasMore) !== null) {
          return window;
        }
        const earliestBefore = window.events[0]?.seq ?? Number.POSITIVE_INFINITY;
        await session.loadOlder();
        window = readDurableEventWindow(ctx, sessionId);
        if (!window || !window.hasMore) return window;
        const earliestAfter = window.events[0]?.seq ?? Number.POSITIVE_INFINITY;
        if (earliestAfter >= earliestBefore) return window;
      }
      return window;
    }

    function resolveTargetFromEventWindow(eventWindow, { messageId = null } = {}) {
      if (!eventWindow || !Array.isArray(eventWindow.events) || eventWindow.events.length === 0) return null;
      const userEvents = [];
      for (let i = 0; i < eventWindow.events.length; i += 1) {
        const ev = eventWindow.events[i];
        if (isDurableUserEvent(ev)) {
          userEvents.push({ eventIndex: i, ev });
        }
      }
      if (userEvents.length === 0) return null;
      const idx = messageId !== null && messageId !== undefined
        ? userEvents.findIndex(({ ev }) => ev.data?.id === messageId)
        : userEvents.length - 1;
      if (idx < 0) return null;
      const { eventIndex, ev } = userEvents[idx];
      const boundary = computeBoundaryFromRawEvents(
        eventWindow.events,
        eventIndex,
        Boolean(eventWindow.hasMore),
      );
      if (!boundary) return null;
      return {
        messageId: ev.data?.id ?? messageId,
        turnIndex: idx + 1,
        seq: ev.seq,
        atSeq: boundary.atSeq,
        isFirstMessageBoundary: boundary.isFirstMessageBoundary,
        text: extractContentText(ev.data?.content),
        time: ev.time ?? null,
      };
    }

    function resolveTargetFromSnapshot(snapshot, { messageId = null, turnIndex = null } = {}, eventWindow = null) {
      const ordered = collectOrderedNodes(snapshot);
      const userNodes = ordered.filter(isDurableUserNode);
      if (userNodes.length === 0) {
        return resolveTargetFromEventWindow(eventWindow, { messageId });
      }

      let targetIdx = -1;
      if (messageId !== undefined && messageId !== null) {
        targetIdx = userNodes.findIndex((n) => n.data.messageId === messageId);
      } else if (Number.isInteger(turnIndex) && turnIndex > 0) {
        if (turnIndex <= userNodes.length) targetIdx = turnIndex - 1;
      } else if (Number.isInteger(turnIndex) && turnIndex < 0) {
        const idx = userNodes.length + turnIndex;
        if (idx >= 0 && idx < userNodes.length) targetIdx = idx;
      } else {
        targetIdx = userNodes.length - 1;
      }

      if (targetIdx < 0 || targetIdx >= userNodes.length) return null;
      const node = userNodes[targetIdx];
      const seq = nodeSeqOf(node);
      if (seq === null) return null;

      let atSeq = null;

      if (eventWindow && Array.isArray(eventWindow.events) && eventWindow.events.length > 0) {
        const rawTargetIdx = findTargetEventIndex(eventWindow.events, node.data.messageId, seq);
        if (rawTargetIdx !== -1) {
          const computed = computeBoundaryFromRawEvents(
            eventWindow.events,
            rawTargetIdx,
            Boolean(eventWindow.hasMore),
          );
          if (computed !== null) {
            atSeq = computed.atSeq;
          }
        }
      }

      if (atSeq === null && targetIdx === 0 && !eventWindow?.hasMore) {
        atSeq = -1;
      }

      if (atSeq === null) {
        const loc = node.location;
        const turnStartSeq =
          (loc?.kind === 'turn' || loc?.kind === 'step') &&
          typeof loc.turn?.start?.seq === 'number' &&
          Number.isSafeInteger(loc.turn.start.seq) &&
          loc.turn.start.seq <= seq
            ? loc.turn.start.seq
            : null;

        if (turnStartSeq !== null) {
          const hasEarlierUserInSameTurn = userNodes
            .slice(0, targetIdx)
            .some((prev) => {
              const prevSeq = nodeSeqOf(prev);
              return prevSeq !== null && prevSeq >= turnStartSeq && prevSeq < seq;
            });
          atSeq = hasEarlierUserInSameTurn ? seq - 1 : turnStartSeq - 1;
        } else {
          atSeq = seq - 1;
        }
      }

      return {
        messageId: node.data.messageId,
        turnIndex: targetIdx + 1,
        seq,
        atSeq,
        isFirstMessageBoundary: atSeq < 0,
        text: extractContentText(node.data.content),
        time: node.data.time ?? null,
      };
    }

    function isSubagentSession(ctx, sessionId) {
      if (!sessionId) return false;
      if (typeof ctx?.sessions?.subagentAddress === 'function' && ctx.sessions.subagentAddress(sessionId) !== undefined) {
        return true;
      }
      const sourceRow = ctx?.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
      return sourceRow?.origin === 'subagent';
    }

    function isSessionRunning(ctx, sessionId) {
      if (!sessionId) return false;
      const binding = typeof ctx?.sessions?.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined;
      if (binding?.session && typeof binding.session.getSnapshot === 'function') {
        const snap = binding.session.getSnapshot();
        if (typeof snap?.running === 'boolean') return snap.running;
      }
      const row = ctx?.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
      return Boolean(row?.running);
    }

    function isEnabledFromForm(formSnapshot) {
      return formSnapshot?.value?.enabled !== false;
    }

    function createPreference(form) {
      let busy = false;
      let busySnapshot = Object.freeze({ busy });
      const listeners = new Set();

      const notify = () => {
        busySnapshot = Object.freeze({ busy });
        for (const fn of listeners) {
          try { fn(); } catch {}
        }
      };

      return {
        isEnabled: () => isEnabledFromForm(form?.getSnapshot?.()),
        getFormSnapshot: () => form?.getSnapshot?.() ?? { status: 'loading', value: undefined, writable: false },
        subscribeForm: (fn) => (typeof form?.subscribe === 'function' ? form.subscribe(fn) : () => {}),
        getMutationSnapshot: () => busySnapshot,
        subscribeMutation: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        setEnabled: async (nextValue) => {
          if (busy || typeof form?.set !== 'function') return false;
          busy = true;
          notify();
          try {
            return Boolean(await form.set('enabled', Boolean(nextValue)));
          } catch {
            return false;
          } finally {
            busy = false;
            notify();
          }
        },
        dispose: () => {
          listeners.clear();
        },
      };
    }

    function findOwningWorkspaceId(ctx, sessionId) {
      const items = ctx?.workspaces?.list?.getSnapshot?.()?.items;
      if (!Array.isArray(items)) return undefined;
      return items.find((ws) => Array.isArray(ws?.sessionIds) && ws.sessionIds.includes(sessionId))?.workspaceId;
    }

    async function forkBeforeTarget(ctx, sessionId, atSeq) {
      if (isSubagentSession(ctx, sessionId)) {
        return { ok: false, code: 'subagent-unsupported' };
      }

      const sourceRow = ctx?.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];

      // First-message boundary: create a fresh session in the same workspace/cwd preserving preset.
      if (atSeq < 0) {
        if (typeof ctx?.sessions?.create !== 'function') {
          return { ok: false, code: 'fork-unavailable' };
        }
        const workspaceId = findOwningWorkspaceId(ctx, sessionId);
        const agentPreset = sourceRow?.agentPreset ?? sourceRow?.projectionValues?.agentPreset;
        const createOpts = {
          ...(workspaceId !== undefined
            ? { workspaceId }
            : sourceRow?.cwd !== undefined
              ? { cwd: sourceRow.cwd }
              : {}),
          ...(typeof agentPreset === 'string' && agentPreset.length > 0 ? { agentPreset } : {}),
        };
        const childId = await ctx.sessions.create(createOpts);
        if (!childId) return { ok: false, code: 'fork-failed' };
        return { ok: true, childId, method: 'create' };
      }

      if (!Number.isSafeInteger(atSeq) || atSeq < 0) {
        return { ok: false, code: 'invalid-boundary' };
      }

      // Official fork paths: omit `origin` so Host creates an ordinary session.
      if (typeof ctx?.uiWorkspace?.forkSession === 'function') {
        const childId = await ctx.uiWorkspace.forkSession(sessionId, undefined, {
          allowMigration: true,
          atSeq,
        });
        if (!childId) return { ok: false, code: 'fork-failed' };
        return { ok: true, childId, method: 'uiWorkspace.forkSession' };
      }

      if (typeof ctx?.sessions?.fork === 'function') {
        const childId = await ctx.sessions.fork({
          sessionId,
          atSeq,
          increaseTitle: true,
          allowMigration: true,
        });
        if (!childId) return { ok: false, code: 'fork-failed' };
        return { ok: true, childId, method: 'sessions.fork' };
      }

      return { ok: false, code: 'fork-unavailable' };
    }

    async function sendPromptToChild(ctx, childId, text, signal) {
      const requestId = mintId();
      const content = [{ type: 'text', text }];
      const clientTimeZone = resolvedClientTimeZone();

      if (typeof ctx?.remote?.session?.prompt === 'function') {
        const result = await ctx.remote.session.prompt(
          {
            requestId,
            sessionId: childId,
            mode: 'queue',
            content,
            ...(clientTimeZone !== undefined ? { clientTimeZone } : {}),
          },
          signal,
        );
        if (result && typeof result === 'object' && result.ok === false) {
          return { ok: false, code: 'prompt-failed' };
        }
        return { ok: true, transport: 'remote.session.prompt', requestId };
      }

      const binding = typeof ctx?.sessions?.binding === 'function' ? ctx.sessions.binding(childId) : undefined;
      if (binding?.session && typeof binding.session.prompt === 'function') {
        const result = await binding.session.prompt(content, 'queue', signal, requestId);
        if (result && typeof result === 'object' && result.ok === false) {
          return { ok: false, code: 'prompt-failed' };
        }
        return { ok: true, transport: 'session.prompt', requestId };
      }

      return { ok: false, code: 'prompt-unavailable' };
    }

    function openChildSession(ctx, childId) {
      if (typeof ctx?.uiWorkspace?.openSession === 'function') {
        ctx.uiWorkspace.openSession(childId);
        return true;
      }
      return false;
    }

    function createController(ctx, preference) {
      const drafts = new Map();
      const snapshots = new Map();
      const inflight = new Map();
      const listeners = new Set();

      const notify = () => {
        for (const fn of listeners) {
          try { fn(); } catch {}
        }
      };

      const abortInflight = (sessionId) => {
        const pending = inflight.get(sessionId);
        if (!pending) return;
        inflight.delete(sessionId);
        try { pending.abortController.abort(); } catch {}
      };

      const resolveTarget = (sessionId, snapshot, opts = {}) => {
        const effectiveSnapshot = snapshot ?? snapshots.get(sessionId) ?? null;
        return resolveTargetFromSnapshot(effectiveSnapshot, opts, readDurableEventWindow(ctx, sessionId));
      };

      const validateSessionAction = (sessionId) => {
        if (!preference.isEnabled()) return { ok: false, code: 'disabled' };
        if (isSubagentSession(ctx, sessionId)) return { ok: false, code: 'subagent-unsupported' };
        if (inflight.has(sessionId)) return { ok: false, code: 'submitting' };
        if (isSessionRunning(ctx, sessionId)) return { ok: false, code: 'session-running' };
        return { ok: true };
      };

      return {
        getDraft: (sessionId) => drafts.get(sessionId) ?? null,
        rememberSnapshot: (sessionId, snapshot) => {
          if (!sessionId) return;
          if (snapshot) snapshots.set(sessionId, snapshot);
          else snapshots.delete(sessionId);
        },
        getRememberedSnapshot: (sessionId) => snapshots.get(sessionId) ?? null,
        resolveTarget,
        validateSessionAction,
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        openDraft: (sessionId, opts = {}) => {
          const check = validateSessionAction(sessionId);
          if (!check.ok || !sessionId) return null;
          const draft = {
            sessionId,
            messageId: opts.messageId ?? null,
            turnIndex: opts.turnIndex ?? null,
            seq: opts.seq ?? null,
            atSeq: typeof opts.atSeq === 'number' ? opts.atSeq : null,
            originalText: opts.originalText ?? '',
            draftText: opts.draftText ?? opts.originalText ?? '',
            busy: false,
            errorCode: null,
            pendingChildId: null,
            pendingForkMethod: null,
          };
          drafts.set(sessionId, draft);
          notify();
          return draft;
        },
        updateDraft: (sessionId, nextText) => {
          const cur = drafts.get(sessionId);
          if (!cur || cur.busy) return cur ?? null;
          const updated = { ...cur, draftText: String(nextText ?? ''), errorCode: null };
          drafts.set(sessionId, updated);
          notify();
          return updated;
        },
        cancelDraft: (sessionId) => {
          const cur = drafts.get(sessionId);
          if (cur?.busy || inflight.has(sessionId)) return false;
          if (!drafts.has(sessionId)) return false;
          drafts.delete(sessionId);
          notify();
          return true;
        },
        cancelAllDrafts: () => {
          for (const sessionId of Array.from(inflight.keys())) abortInflight(sessionId);
          if (drafts.size === 0) return;
          drafts.clear();
          notify();
        },
        forkFromMessage: async (sessionId, messageId, snapshot) => {
          const check = validateSessionAction(sessionId);
          if (!check.ok) return check;

          const effectiveSnapshot = snapshot ?? snapshots.get(sessionId) ?? null;
          const initial = resolveTarget(sessionId, effectiveSnapshot, { messageId });
          const eventWindow = await ensureHistoryBeforeTarget(ctx, sessionId, messageId, initial?.seq ?? null);
          const resolved = resolveTargetFromSnapshot(effectiveSnapshot, { messageId }, eventWindow);

          if (!resolved || typeof resolved.atSeq !== 'number' || !Number.isSafeInteger(resolved.atSeq)) {
            return { ok: false, code: 'target-not-found' };
          }

          try {
            const forked = await forkBeforeTarget(ctx, sessionId, resolved.atSeq);
            if (!forked.ok || !forked.childId) {
              return { ok: false, code: forked.code ?? 'fork-failed' };
            }
            const opened = openChildSession(ctx, forked.childId);
            return {
              ok: true,
              mode: 'fork',
              sourceSessionId: sessionId,
              childSessionId: forked.childId,
              messageId: resolved.messageId,
              turnIndex: resolved.turnIndex,
              atSeq: resolved.atSeq,
              forkMethod: forked.method,
              promptTransport: null,
              opened,
            };
          } catch {
            return { ok: false, code: 'fork-failed' };
          }
        },
        submitDraft: async (sessionId, snapshot) => {
          const check = validateSessionAction(sessionId);
          if (!check.ok) {
            const cur = drafts.get(sessionId);
            if (cur) {
              drafts.set(sessionId, { ...cur, busy: false, errorCode: check.code });
              notify();
            }
            return check;
          }
          const cur = drafts.get(sessionId);
          if (!cur || cur.busy) return { ok: false, code: 'no-draft' };

          const editedText = cur.draftText.trim();
          if (!editedText) {
            drafts.set(sessionId, { ...cur, errorCode: 'empty-draft' });
            notify();
            return { ok: false, code: 'empty-draft' };
          }

          const token = Symbol('submit');
          const abortController = typeof AbortController === 'function' ? new AbortController() : { signal: undefined, abort() {} };
          inflight.set(sessionId, { token, abortController });
          const isCurrent = () => inflight.get(sessionId)?.token === token;

          drafts.set(sessionId, { ...cur, busy: true, errorCode: null });
          notify();

          try {
            let atSeq = cur.atSeq;
            let targetMessageId = cur.messageId;
            let targetTurnIndex = cur.turnIndex;

            const effectiveSnapshot = snapshot ?? snapshots.get(sessionId) ?? null;
            const eventWindow = await ensureHistoryBeforeTarget(ctx, sessionId, cur.messageId, cur.seq);
            if (!isCurrent()) return { ok: false, code: 'cancelled' };

            if (effectiveSnapshot) {
              const resolved = resolveTargetFromSnapshot(
                effectiveSnapshot,
                { messageId: cur.messageId, turnIndex: cur.turnIndex },
                eventWindow,
              );
              if (resolved) {
                atSeq = resolved.atSeq;
                targetMessageId = resolved.messageId;
                targetTurnIndex = resolved.turnIndex;
              }
            } else if (eventWindow && eventWindow.events.length > 0) {
              const rawTargetIdx = findTargetEventIndex(eventWindow.events, cur.messageId, cur.seq);
              if (rawTargetIdx !== -1) {
                const computed = computeBoundaryFromRawEvents(
                  eventWindow.events,
                  rawTargetIdx,
                  Boolean(eventWindow.hasMore),
                );
                if (computed !== null) atSeq = computed.atSeq;
              }
            }

            if (typeof atSeq !== 'number' || !Number.isSafeInteger(atSeq)) {
              if (isCurrent()) {
                inflight.delete(sessionId);
                drafts.set(sessionId, { ...cur, busy: false, errorCode: 'target-not-found' });
                notify();
              }
              return { ok: false, code: 'target-not-found' };
            }

            let childId = cur.pendingChildId ?? null;
            let forkMethod = cur.pendingForkMethod ?? null;

            if (!childId) {
              const forked = await forkBeforeTarget(ctx, sessionId, atSeq);
              if (!isCurrent()) return { ok: false, code: 'cancelled' };
              if (!forked.ok || !forked.childId) {
                const code = forked.code ?? 'fork-failed';
                inflight.delete(sessionId);
                drafts.set(sessionId, { ...cur, busy: false, errorCode: code });
                notify();
                return { ok: false, code };
              }
              childId = forked.childId;
              forkMethod = forked.method;
            }

            const sent = await sendPromptToChild(ctx, childId, editedText, abortController.signal);
            if (!isCurrent()) return { ok: false, code: 'cancelled' };
            if (!sent.ok) {
              inflight.delete(sessionId);
              drafts.set(sessionId, {
                ...cur,
                busy: false,
                errorCode: sent.code ?? 'prompt-failed',
                pendingChildId: childId,
                pendingForkMethod: forkMethod,
              });
              notify();
              return { ok: false, code: sent.code ?? 'prompt-failed', childId };
            }

            inflight.delete(sessionId);
            const opened = openChildSession(ctx, childId);
            drafts.delete(sessionId);
            notify();
            return {
              ok: true,
              mode: 'edit',
              sourceSessionId: sessionId,
              childSessionId: childId,
              messageId: targetMessageId,
              turnIndex: targetTurnIndex,
              atSeq,
              forkMethod,
              promptTransport: sent.transport ?? null,
              opened,
            };
          } catch {
            if (isCurrent()) {
              inflight.delete(sessionId);
              drafts.set(sessionId, { ...cur, busy: false, errorCode: 'submit-failed' });
              notify();
            }
            return { ok: false, code: 'submit-failed' };
          }
        },
        dispose: () => {
          for (const sessionId of Array.from(inflight.keys())) abortInflight(sessionId);
          drafts.clear();
          snapshots.clear();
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

    function isInteractiveOrExcludedTarget(target, bubble) {
      if (!target || typeof target.closest !== 'function') return false;
      const hit = target.closest('a[href], button, input, textarea, select, [contenteditable="true"], [data-context-menu-trigger]');
      return hit !== null && hit !== bubble;
    }

    function hasSelectedTextIn(bubble) {
      if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return false;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.toString().trim().length === 0) return false;
      return (
        (sel.anchorNode != null && bubble.contains(sel.anchorNode)) ||
        (sel.focusNode != null && bubble.contains(sel.focusNode))
      );
    }

    function isComposingEvent(event, composingGuard) {
      if (typeof composingGuard === 'function' && composingGuard(event.nativeEvent ?? event)) return true;
      return Boolean(event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229);
    }

    function UserMessageEditAction(props) {
      const {
        messageId,
        sessionId,
        useChat,
        preference,
        fallbackT,
        openEdit,
        t,
      } = props;
      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      const chatSnapshot = typeof useChat === 'function' ? useChat((s) => s) : null;

      if (!isEnabledFromForm(formState) || !sessionId || messageId === undefined || messageId === null) {
        return null;
      }
      const targetNode = findUserNodeBySource(chatSnapshot, undefined, messageId);
      if (!targetNode) return null;

      const translate = typeof t === 'function' ? t : fallbackT;
      const title = typeof translate === 'function' ? translate('menu.edit') : 'Edit message';
      const button = h(
        'button',
        {
          type: 'button',
          className: 'dsh-mer-action',
          'data-dsh-mer-edit-action': '',
          'aria-label': title,
          onClick: (event) => {
            event.stopPropagation();
            if (typeof openEdit === 'function') {
              openEdit(sessionId, messageId, chatSnapshot);
            }
          },
        },
        h(IconEditOutlineRegular),
      );

      return typeof Tooltip === 'function'
        ? h(Tooltip, { label: title, side: 'bottom' }, button)
        : button;
    }

    function MessageEditSeat(props) {
      const {
        source,
        messageId: explicitMessageId,
        sessionId,
        useChat,
        controller,
        preference,
        contextMenus,
        composingGuard,
        isSubagent,
        t,
        fallbackT,
      } = props;

      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      const draft = useStore(controller.subscribe, () => controller.getDraft(sessionId));
      const chatSnapshot = typeof useChat === 'function' ? useChat((s) => s) : null;
      const anchorRef = React.useRef(null);
      const textareaRef = React.useRef(null);
      const errorId = typeof React.useId === 'function' ? React.useId() : 'dsh-mer-editor-error';

      const subagent = typeof isSubagent === 'function' && Boolean(isSubagent(sessionId));
      const enabled = isEnabledFromForm(formState) && !subagent;
      const targetNode = findUserNodeBySource(chatSnapshot, source, explicitMessageId);
      const messageId = targetNode?.data?.messageId ?? null;
      const isEditingThis = Boolean(enabled && draft && messageId !== null && draft.messageId === messageId);

      React.useEffect(() => {
        if (sessionId && chatSnapshot) {
          controller.rememberSnapshot(sessionId, chatSnapshot);
        }
      }, [controller, sessionId, chatSnapshot]);

      // Attach right-click and keyboard ContextMenu / Shift+F10 directly to this message's native bubble.
      React.useEffect(() => {
        if (!enabled || isEditingThis || !sessionId || messageId === null || !contextMenus) return undefined;
        const anchor = anchorRef.current;
        const slotEl = anchor?.closest?.('[data-slot="conversation.chat.user.before"]');
        const row = slotEl?.parentElement ?? anchor?.parentElement;
        const bubble = row?.querySelector?.('[data-message-bubble]');
        if (!bubble) return undefined;

        const addedTabIndex = !bubble.hasAttribute('tabindex');
        if (addedTabIndex) bubble.setAttribute('tabindex', '0');
        bubble.setAttribute('data-dsh-mer-bubble', 'true');

        const openMenuAt = (x, y) => {
          contextMenus.open({ kind: TARGET_KIND, value: { sessionId, messageId } }, { x, y });
        };

        const onContextMenu = (event) => {
          if (event.defaultPrevented) return;
          if (isInteractiveOrExcludedTarget(event.target, bubble)) return;
          if (hasSelectedTextIn(bubble)) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.clientX === 0 && event.clientY === 0 ? bubble.getBoundingClientRect() : null;
          openMenuAt(rect ? rect.left : event.clientX, rect ? rect.bottom : event.clientY);
        };

        const onKeyDown = (event) => {
          if (
            event.defaultPrevented ||
            event.repeat ||
            event.isComposing ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
          ) return;
          if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return;
          if (isInteractiveOrExcludedTarget(event.target, bubble)) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = bubble.getBoundingClientRect();
          openMenuAt(rect.left, rect.bottom);
        };

        bubble.addEventListener('contextmenu', onContextMenu);
        bubble.addEventListener('keydown', onKeyDown);

        return () => {
          bubble.removeEventListener('contextmenu', onContextMenu);
          bubble.removeEventListener('keydown', onKeyDown);
          bubble.removeAttribute('data-dsh-mer-bubble');
          if (addedTabIndex) bubble.removeAttribute('tabindex');
        };
      }, [enabled, isEditingThis, sessionId, messageId, contextMenus]);

      // Focus textarea and place caret at end when entering edit mode.
      React.useLayoutEffect(() => {
        if (!isEditingThis) return;
        const el = textareaRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        try {
          el.setSelectionRange(el.value.length, el.value.length);
        } catch {}
      }, [isEditingThis, messageId]);

      // Auto-resize textarea height with content, bounded by CSS max-height.
      React.useLayoutEffect(() => {
        if (!isEditingThis) return undefined;
        const el = textareaRef.current;
        if (!el) return undefined;
        const fit = () => {
          el.style.height = 'auto';
          el.style.height = `${el.scrollHeight}px`;
        };
        fit();
        if (typeof ResizeObserver === 'function') {
          const observer = new ResizeObserver(fit);
          observer.observe(el);
          return () => observer.disconnect();
        }
        return undefined;
      }, [isEditingThis, draft?.draftText]);

      if (!enabled || !sessionId || messageId === null) return null;

      if (!isEditingThis) {
        return h('span', {
          ref: anchorRef,
          className: 'dsh-mer-anchor',
          'data-dsh-mer-anchor': '',
          'aria-hidden': 'true',
        });
      }

      const translate = typeof t === 'function' ? t : fallbackT;
      const tr = (key) => (typeof translate === 'function' ? translate(key) : key);

      const textValue = draft.draftText ?? '';
      const isEmpty = textValue.trim().length === 0;
      const errorMessage = draft.errorCode ? tr(errorKeyForCode(draft.errorCode)) : null;

      const handleCancel = () => {
        if (draft.busy) return;
        controller.cancelDraft(sessionId);
      };

      const handleSubmit = () => {
        if (draft.busy || isEmpty) return;
        void controller.submitDraft(sessionId, chatSnapshot);
      };

      return h(
        'div',
        {
          className: 'dsh-mer-editor',
          'data-dsh-mer-editor': '',
          'data-busy': draft.busy ? '' : undefined,
          'data-error': errorMessage ? '' : undefined,
          role: 'region',
          'aria-label': tr('editor.regionLabel'),
          'aria-busy': draft.busy || undefined,
        },
        h('textarea', {
          ref: textareaRef,
          className: 'dsh-mer-textarea',
          rows: 1,
          value: textValue,
          disabled: draft.busy,
          placeholder: tr('editor.placeholder'),
          'aria-label': tr('editor.textareaLabel'),
          'aria-invalid': errorMessage ? true : undefined,
          'aria-describedby': errorMessage ? errorId : undefined,
          onChange: (event) => controller.updateDraft(sessionId, event.currentTarget.value),
          onKeyDown: (event) => {
            if (isComposingEvent(event, composingGuard)) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              handleCancel();
              return;
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (!event.repeat) handleSubmit();
            }
          },
        }),
        h(
          'div',
          { className: 'dsh-mer-editor-footer' },
          h(
            'div',
            {
              id: errorMessage ? errorId : undefined,
              className: 'dsh-mer-editor-status',
              'data-error': errorMessage ? '' : undefined,
              role: errorMessage ? 'alert' : undefined,
            },
            errorMessage ?? tr('editor.hint'),
          ),
          h(
            'div',
            { className: 'dsh-mer-editor-actions' },
            h(
              Button,
              {
                variant: 'ghost',
                size: 'sm',
                className: 'dsh-mer-cancel',
                disabled: draft.busy,
                onClick: handleCancel,
              },
              tr('action.cancel'),
            ),
            h(
              Button,
              {
                variant: 'primary',
                size: 'sm',
                className: 'dsh-mer-submit',
                disabled: draft.busy || isEmpty,
                icon: draft.busy && StateDot ? h(StateDot, { state: 'ongoing', size: 13 }) : undefined,
                onClick: handleSubmit,
              },
              draft.busy ? tr('editor.sending') : tr('action.send'),
            ),
          ),
        ),
      );
    }

    function MessageEditRewindSettingRow(props) {
      const { preference, controller, t, fallbackT } = props;
      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      const mutation = useStore(preference.subscribeMutation, preference.getMutationSnapshot);
      const translate = typeof t === 'function' ? t : fallbackT;
      const tr = (key) => (typeof translate === 'function' ? translate(key) : key);
      const title = tr('settings.title');
      const description = tr('settings.description');
      const checked = isEnabledFromForm(formState);
      const disabled = mutation.busy || formState?.status !== 'ready' || !formState?.writable;

      return h(
        'div',
        { className: 'dsh-mer-setting-row' },
        h(
          'div',
          { className: 'dsh-mer-setting-text' },
          h('div', { className: 'dsh-mer-setting-title' }, title),
          h('div', { className: 'dsh-mer-setting-desc' }, description),
        ),
        h(Switch, {
          checked,
          label: title,
          disabled,
          onChange: (next) => {
            if (!next) controller?.cancelAllDrafts?.();
            void preference.setEnabled(next);
          },
        }),
      );
    }

    function isObservable(source) {
      return Boolean(source && typeof source.subscribe === 'function' && typeof source.getSnapshot === 'function');
    }

    function apply(ctx) {
      const form = ctx.configForms.get(SETTINGS_NAMESPACE);
      const preference = createPreference(form);
      const controller = createController(ctx, preference);

      ctx.effect(() => ctx.locale.register(NS, locales), 'message-edit-rewind: dictionaries');
      const t = createTranslator(ctx);

      const composition = typeof observeComposition === 'function' && typeof document !== 'undefined'
        ? observeComposition(document)
        : null;
      if (composition && typeof composition.dispose === 'function') {
        ctx.effect(() => () => composition.dispose(), 'message-edit-rewind: composition guard');
      }
      const composingGuard = composition ? (ev) => composition.guards(ev) : null;

      ctx.effect(() => preference.subscribeForm(() => {
        if (!preference.isEnabled()) {
          controller.cancelAllDrafts();
        }
      }), 'message-edit-rewind: close drafts when disabled');

      ctx.effect(() => () => {
        controller.dispose();
        preference.dispose();
      }, 'message-edit-rewind: state lifecycle');

      const notifyError = (code) => {
        const message = t(errorKeyForCode(code));
        if (typeof ctx.contextMenus?.notify === 'function') {
          ctx.contextMenus.notify(message, false);
        }
      };

      const openEditForMessage = (sessionId, messageId, snapshot = null) => {
        const check = controller.validateSessionAction(sessionId);
        if (!check.ok) {
          notifyError(check.code);
          return false;
        }
        const resolved = controller.resolveTarget(sessionId, snapshot, { messageId });
        if (!resolved) {
          notifyError('target-not-found');
          return false;
        }
        controller.openDraft(sessionId, {
          messageId: resolved.messageId,
          turnIndex: resolved.turnIndex,
          seq: resolved.seq,
          atSeq: resolved.atSeq,
          originalText: resolved.text,
        });
        return true;
      };

      if (ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
        ctx.effect(() => ctx.slots.inject('contextMenu.icon', function* () {
          if (IconEditOutlineRegular) {
            yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_EDIT_KEY }, IconEditOutlineRegular);
          }
          if (IconBranchOutlineRegular) {
            yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_FORK_KEY }, IconBranchOutlineRegular);
          }
        }), 'message-edit-rewind: context menu icons');

        ctx.effect(() => ctx.slots.inject('conversation.chat.user-actions', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.user-actions',
              id: 'message-edit-rewind',
              order: 10,
              locale: NS,
              inject: () => ({
                preference,
                openEdit: openEditForMessage,
                fallbackT: t,
              }),
            },
            UserMessageEditAction,
          ),
        ), 'message-edit-rewind: hover edit action');

        ctx.effect(() => ctx.slots.inject('conversation.chat.user.before', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.user.before',
              priority: 1000,
              locale: NS,
              select: (owner) => (owner?.kind === 'user' && !fromOtherCaller(owner?.source) ? true : null),
              inject: () => ({
                controller,
                preference,
                contextMenus: ctx.contextMenus,
                composingGuard,
                isSubagent: (id) => isSubagentSession(ctx, id),
                fallbackT: t,
              }),
            },
            MessageEditSeat,
          ),
        ), 'message-edit-rewind: inline message editor');

        ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
          ctx.slots.inject('settings.general.group.interaction.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.group.interaction.item',
                id: SETTINGS_NAMESPACE,
                order: 45,
                locale: NS,
                inject: () => ({ preference, controller, fallbackT: t }),
              },
              MessageEditRewindSettingRow,
            ),
          ),
        ), 'message-edit-rewind: settings toggle');
      }

      if (ctx.contextMenus && typeof ctx.contextMenus.register === 'function') {
        ctx.effect(() => ctx.contextMenus.register({
          id: 'message-edit-rewind.user-message',
          target: TARGET_KIND,
          order: 100,
          observe: () => [ctx.locale, form].filter(isObservable),
          resolve: (target) => {
            const sessionId = target?.sessionId;
            const messageId = target?.messageId;
            if (!sessionId || messageId === undefined || messageId === null) return [];
            if (!preference.isEnabled() || isSubagentSession(ctx, sessionId)) return [];

            const resolved = controller.resolveTarget(sessionId, null, { messageId });
            if (!resolved) return [];

            return [
              {
                id: 'edit',
                label: t('menu.edit'),
                icon: { key: ICON_EDIT_KEY },
                failureLabel: t('error.submitFailed'),
                run: () => {
                  openEditForMessage(sessionId, messageId);
                },
              },
              {
                id: 'fork',
                label: t('menu.fork'),
                icon: { key: ICON_FORK_KEY },
                failureLabel: t('error.forkFailed'),
                run: async () => {
                  const res = await controller.forkFromMessage(sessionId, messageId);
                  if (!res.ok) {
                    notifyError(res.code);
                  }
                },
              },
            ];
          },
        }), 'message-edit-rewind: user message context menu');
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
