window.__ModuleLoader__.load({
  id: 'dsh-plugin-message-edit-rewind',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { Switch } = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const h = React.createElement;
    const useSyncExternalStore = React.useSyncExternalStore;

    const NS = 'messageEditRewind';
    const SETTINGS_NAMESPACE = 'message-edit-rewind';

    const inject = [
      'remote',
      'remote.session',
      'slots',
      'locale',
      'sessions',
      'workspaces',
      'uiWorkspace',
      'configForms',
    ];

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
        'settings.title': 'Message Edit & Rewind',
        'settings.description': 'Show Edit and Rewind actions on user messages to fork and rerun from earlier turns',
        'error.disabled': 'Message edit/rewind is disabled in settings',
        'error.emptyDraft': 'Edited message cannot be empty',
        'error.targetNotFound': 'Could not resolve the target user message',
        'error.subagentUnsupported': 'Message edit/rewind is not supported in subagent sessions',
        'error.forkUnavailable': 'Session fork service is unavailable',
        'error.promptUnavailable': 'Session prompt service is unavailable',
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
        'settings.title': '消息编辑与回退',
        'settings.description': '在用户消息上显示「编辑 / 回退」按钮，支持修改草稿后分叉并重跑',
        'error.disabled': '消息编辑与回退已在设置中关闭',
        'error.emptyDraft': '编辑后的消息不能为空',
        'error.targetNotFound': '无法定位目标用户消息',
        'error.subagentUnsupported': '子智能体会话不支持消息编辑或回退',
        'error.forkUnavailable': '当前会话分叉服务不可用',
        'error.promptUnavailable': '当前会话发送服务不可用',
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
        node.data.messageId !== null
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

    function findUserNodeByMessageId(snapshot, messageId) {
      if (messageId === undefined || messageId === null) return null;
      const store = snapshot?.nodes;
      if (!store || typeof store.values !== 'function') return null;
      for (const node of store.values()) {
        if (isDurableUserNode(node) && node.data.messageId === messageId) {
          return node;
        }
      }
      return null;
    }

    function isDurableUserEvent(ev) {
      return (
        ev?.type === 'user/message' &&
        (ev.data?.source === undefined || ev.data?.source?.kind === 'user') &&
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

    /**
     * Compute a safe inclusive `atSeq` boundary from raw durable SessionEvents
     * (from `binding.eventSource`), keeping only completed turns before the target
     * and excluding any `agent/inbox/spliced` / `turn/start` events belonging to
     * the target turn.
     *
     * Returns `{ atSeq: -1, isFirstMessageBoundary: true }` for the first user
     * message in the session (when `!hasMore` and no earlier user message exists).
     */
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

    /**
     * Resolve a durable user message target from a real `useChat` snapshot
     * (`snapshot.nodes` is a ChatNodeStore with `.values()` / `.get()`, `snapshot.order` gives order)
     * and, when available, the raw durable events from `binding.eventSource`.
     *
     * Computes the inclusive `atSeq` boundary right before the target user turn,
     * excluding any `agent/inbox/spliced` / `turn/start` events belonging to the target turn.
     * Returns `atSeq: -1` (and `isFirstMessageBoundary: true`) for the first user message.
     */
    function resolveTargetFromSnapshot(snapshot, { messageId = null, turnIndex = null } = {}, eventWindow = null) {
      const ordered = collectOrderedNodes(snapshot);
      const userNodes = ordered.filter(isDurableUserNode);
      if (userNodes.length === 0) return null;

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

      // Primary path: inspect raw durable events from `binding.eventSource`.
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

      // First user message in the session always creates a fresh empty session
      // rather than forking at turnStart - 1 (which could inherit setup/inbox events).
      if (atSeq === null && targetIdx === 0 && !eventWindow?.hasMore) {
        atSeq = -1;
      }

      // Fallback when `binding.eventSource` is unavailable.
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
      const sourceRow = ctx?.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
      if (sourceRow?.origin === 'subagent') {
        return { ok: false, code: 'subagent-unsupported', message: 'Message edit/rewind is not supported in subagent sessions' };
      }

      // First-message boundary: create a fresh session in the same workspace/cwd preserving preset.
      if (atSeq < 0) {
        if (typeof ctx?.sessions?.create !== 'function') {
          return { ok: false, code: 'fork-unavailable', message: 'Session create service is unavailable for first-message rewind' };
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
        return { ok: true, childId, method: 'create' };
      }

      if (!Number.isSafeInteger(atSeq) || atSeq < 0) {
        return { ok: false, code: 'invalid-boundary', message: 'Invalid rewind sequence boundary' };
      }

      // Official fork paths: omit `origin` so Host creates an ordinary session (origin: 'rewind' is rejected).
      if (typeof ctx?.uiWorkspace?.forkSession === 'function') {
        const childId = await ctx.uiWorkspace.forkSession(sessionId, undefined, {
          allowMigration: true,
          atSeq,
        });
        return { ok: true, childId, method: 'uiWorkspace.forkSession' };
      }

      if (typeof ctx?.sessions?.fork === 'function') {
        const childId = await ctx.sessions.fork({
          sessionId,
          atSeq,
          increaseTitle: true,
          allowMigration: true,
        });
        return { ok: true, childId, method: 'sessions.fork' };
      }

      return { ok: false, code: 'fork-unavailable', message: 'Session fork service is unavailable' };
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
          return {
            ok: false,
            code: result.error?.code ?? 'prompt-failed',
            message: result.error?.message ?? String(result.error ?? 'Failed to send edited prompt'),
          };
        }
        return { ok: true, transport: 'remote.session.prompt', requestId };
      }

      const binding = typeof ctx?.sessions?.binding === 'function' ? ctx.sessions.binding(childId) : undefined;
      if (binding?.session && typeof binding.session.prompt === 'function') {
        const result = await binding.session.prompt(content, 'queue', signal, requestId);
        if (result && typeof result === 'object' && result.ok === false) {
          return {
            ok: false,
            code: result.error?.code ?? 'prompt-failed',
            message: result.error?.message ?? String(result.error ?? 'Failed to send edited prompt'),
          };
        }
        return { ok: true, transport: 'session.prompt', requestId };
      }

      return { ok: false, code: 'prompt-unavailable', message: 'Session prompt service is unavailable' };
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
      const listeners = new Set();
      const notify = () => {
        for (const fn of listeners) {
          try { fn(); } catch {}
        }
      };

      return {
        getDraft: (sessionId) => drafts.get(sessionId) ?? null,
        resolveTarget: (sessionId, snapshot, opts = {}) =>
          resolveTargetFromSnapshot(snapshot, opts, readDurableEventWindow(ctx, sessionId)),
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        openDraft: (sessionId, opts = {}) => {
          if (!sessionId || !preference.isEnabled()) return null;
          const draft = {
            sessionId,
            mode: opts.mode === 'rewind' ? 'rewind' : 'edit',
            messageId: opts.messageId ?? null,
            turnIndex: opts.turnIndex ?? null,
            seq: opts.seq ?? null,
            atSeq: typeof opts.atSeq === 'number' ? opts.atSeq : null,
            originalText: opts.originalText ?? '',
            draftText: opts.draftText ?? opts.originalText ?? '',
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
        submitDraft: async (sessionId, snapshot) => {
          if (!preference.isEnabled()) {
            return { ok: false, code: 'disabled', message: 'Message edit/rewind is disabled in settings' };
          }
          const cur = drafts.get(sessionId);
          if (!cur || cur.busy) return { ok: false, code: 'no-draft', message: 'No active draft' };

          const editedText = cur.draftText.trim();
          if (cur.mode === 'edit' && !editedText) {
            drafts.set(sessionId, { ...cur, error: 'Edited message cannot be empty' });
            notify();
            return { ok: false, code: 'empty-draft', message: 'Edited message cannot be empty' };
          }

          let atSeq = cur.atSeq;
          let targetMessageId = cur.messageId;
          let targetTurnIndex = cur.turnIndex;

          const eventWindow = await ensureHistoryBeforeTarget(ctx, sessionId, cur.messageId, cur.seq);
          if (snapshot) {
            const resolved = resolveTargetFromSnapshot(
              snapshot,
              {
                messageId: cur.messageId,
                turnIndex: cur.turnIndex,
              },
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
              if (computed !== null) {
                atSeq = computed.atSeq;
              }
            }
          }

          if (typeof atSeq !== 'number' || !Number.isSafeInteger(atSeq)) {
            const message = 'Could not resolve the target user message';
            drafts.set(sessionId, { ...cur, error: message });
            notify();
            return { ok: false, code: 'target-not-found', message };
          }

          drafts.set(sessionId, { ...cur, busy: true, error: null });
          notify();

          try {
            const forked = await forkBeforeTarget(ctx, sessionId, atSeq);
            if (!forked.ok || !forked.childId) {
              const message = forked.message ?? 'Session fork failed';
              drafts.set(sessionId, { ...cur, busy: false, error: message });
              notify();
              return { ok: false, code: forked.code ?? 'fork-failed', message };
            }

            const childId = forked.childId;
            let sent = null;
            if (cur.mode === 'edit') {
              sent = await sendPromptToChild(ctx, childId, editedText);
              if (!sent.ok) {
                openChildSession(ctx, childId);
                drafts.set(sessionId, { ...cur, busy: false, error: sent.message });
                notify();
                return { ok: false, code: sent.code, message: sent.message, childId };
              }
            }

            const opened = openChildSession(ctx, childId);
            drafts.delete(sessionId);
            notify();
            return {
              ok: true,
              mode: cur.mode,
              sourceSessionId: sessionId,
              childSessionId: childId,
              messageId: targetMessageId,
              turnIndex: targetTurnIndex,
              atSeq,
              forkMethod: forked.method,
              promptTransport: sent?.transport ?? null,
              opened,
            };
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
        useChat,
        controller,
        preference,
        t,
        fallbackT,
      } = props;
      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      // Select the snapshot reference itself (stable in useSyncExternalStore) to avoid infinite re-renders.
      const chatSnapshot = typeof useChat === 'function' ? useChat((s) => s) : null;
      if (!isEnabledFromForm(formState) || !sessionId || messageId === undefined || messageId === null) return null;

      const targetNode = findUserNodeByMessageId(chatSnapshot, messageId);
      if (!targetNode) return null;

      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) => (typeof translate === 'function' ? translate(key) : fallback);

      const openAction = (mode) => {
        const resolved = controller.resolveTarget(sessionId, chatSnapshot, { messageId });
        if (!resolved) return;
        controller.openDraft(sessionId, {
          mode,
          messageId: resolved.messageId,
          turnIndex: resolved.turnIndex,
          seq: resolved.seq,
          atSeq: resolved.atSeq,
          originalText: resolved.text,
        });
      };

      return h(
        'span',
        { className: 'dsh-mer-actions', style: { display: 'inline-flex', gap: '6px', marginLeft: '8px', alignItems: 'center' } },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-mer-btn dsh-mer-edit',
            onClick: () => openAction('edit'),
            style: { fontSize: '12px', cursor: 'pointer', padding: '2px 6px' },
          },
          label('action.edit', 'Edit'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-mer-btn dsh-mer-rewind',
            onClick: () => openAction('rewind'),
            style: { fontSize: '12px', cursor: 'pointer', padding: '2px 6px' },
          },
          label('action.rewind', 'Rewind'),
        ),
      );
    }

    function RewindDraftDock(props) {
      const { sessionId, useChat, controller, preference, t, fallbackT } = props;
      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      const draft = useStore(controller.subscribe, () => controller.getDraft(sessionId));
      const chatSnapshot = typeof useChat === 'function' ? useChat((s) => s) : null;
      if (!isEnabledFromForm(formState) || !draft) return null;

      const resolved = draft.atSeq === null && chatSnapshot
        ? controller.resolveTarget(sessionId, chatSnapshot, {
            messageId: draft.messageId,
            turnIndex: draft.turnIndex,
          })
        : null;

      const displayTurn = draft.turnIndex ?? resolved?.turnIndex ?? 'last';
      const displayText = draft.draftText || (draft.originalText === '' && resolved ? resolved.text : draft.draftText);
      const isEdit = draft.mode === 'edit';
      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) =>
        (typeof translate === 'function'
          ? translate(key, { turn: displayTurn })
          : fallback);

      const handleSubmit = () => {
        if (isEdit && !draft.draftText && resolved?.text) {
          controller.updateDraft(sessionId, resolved.text);
        }
        void controller.submitDraft(sessionId, chatSnapshot);
      };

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
            ? label('dock.editTitle', `Editing user message #${displayTurn}`)
            : label('dock.rewindTitle', `Rewind before user message #${displayTurn}`),
        ),
        isEdit
          ? h('textarea', {
              className: 'dsh-mer-textarea',
              rows: 3,
              value: displayText,
              disabled: draft.busy,
              placeholder: label('dock.placeholder', 'Edit your message...'),
              onChange: (e) => controller.updateDraft(sessionId, e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Escape' && !draft.busy) {
                  e.preventDefault();
                  controller.cancelDraft(sessionId);
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !draft.busy) {
                  e.preventDefault();
                  handleSubmit();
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
              onClick: handleSubmit,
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
      const { preference, t, fallbackT } = props;
      const formState = useStore(preference.subscribeForm, preference.getFormSnapshot);
      const mutation = useStore(preference.subscribeMutation, preference.getMutationSnapshot);
      const translate = typeof t === 'function' ? t : fallbackT;
      const label = (key, fallback) => (typeof translate === 'function' ? translate(key) : fallback);
      const title = label('settings.title', 'Message Edit & Rewind');
      const description = label('settings.description', 'Show Edit and Rewind actions on user messages');
      const checked = isEnabledFromForm(formState);
      const disabled = mutation.busy || formState?.status !== 'ready' || !formState?.writable;

      return h(
        'div',
        {
          className: 'dsh-mer-setting-row',
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '24px', padding: '16px 0' },
        },
        h(
          'div',
          null,
          h('div', { style: { fontSize: '14px', lineHeight: '20px' } }, title),
          h('div', { style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', marginTop: '4px' } }, description),
        ),
        h(Switch, {
          checked,
          label: title,
          disabled,
          onChange: (next) => {
            void preference.setEnabled(next);
          },
        }),
      );
    }

    function apply(ctx) {
      const form = ctx.configForms.get(SETTINGS_NAMESPACE);
      const preference = createPreference(form);
      const controller = createController(ctx, preference);

      ctx.effect(() => ctx.locale.register(NS, locales), 'message-edit-rewind: dictionaries');
      const t = createTranslator(ctx);

      ctx.effect(() => () => {
        controller.dispose();
        preference.dispose();
      }, 'message-edit-rewind: state lifecycle');

      if (ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
        ctx.effect(() => ctx.slots.inject('conversation.chat.user-actions', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.user-actions',
              id: 'message-edit-rewind',
              order: 10,
              locale: NS,
              inject: () => ({ controller, preference, fallbackT: t }),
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
              inject: () => ({ controller, preference, fallbackT: t }),
            },
            RewindDraftDock,
          ),
        ), 'message-edit-rewind: draft editor dock');

        ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
          ctx.slots.inject('settings.general.group.interaction.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.group.interaction.item',
                id: SETTINGS_NAMESPACE,
                order: 45,
                locale: NS,
                inject: () => ({ preference, fallbackT: t }),
              },
              MessageEditRewindSettingRow,
            ),
          ),
        ), 'message-edit-rewind: settings toggle');
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
