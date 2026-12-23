window.__ModuleLoader__.load({
  id: 'dsh-plugin-command-palette',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Modal,
      ShortcutKeys,
      StateDot,
      Toast,
      closeTopModal,
      relativeTime,
      IconSearchOutlineRegular,
      IconCloseOutlineRegular,
      IconNewChatOutlineRegular,
      IconPanelLeftOutlineRegular,
      IconLayersOutlineRegular,
      IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const LOCALE_NAMESPACE = 'commandPalette';
    const SHORTCUT_COMMAND_ID = 'commandPalette.open';
    const SHORTCUT_MODAL_ID = 'command-palette';
    const LISTBOX_ID = 'dsh-command-palette-listbox';
    const DESKTOP_DEFAULT_SHORTCUT_BINDING = Object.freeze({ code: 'KeyP', modifiers: Object.freeze(['primary', 'shift']) });
    const WEB_DEFAULT_SHORTCUT_BINDING = Object.freeze({ code: 'KeyK', modifiers: Object.freeze(['primary', 'shift']) });
    const DEFAULT_SHORTCUT_BINDING = WEB_DEFAULT_SHORTCUT_BINDING;
    const DEFAULT_SHORTCUT_DEFAULTS = Object.freeze({
      'desktop:macos': DESKTOP_DEFAULT_SHORTCUT_BINDING,
      'desktop:windows': DESKTOP_DEFAULT_SHORTCUT_BINDING,
      'desktop:linux': DESKTOP_DEFAULT_SHORTCUT_BINDING,
      'web:macos': WEB_DEFAULT_SHORTCUT_BINDING,
      'web:windows': WEB_DEFAULT_SHORTCUT_BINDING,
    });
    const SHORTCUT_ALIASES = Object.freeze([
      'command palette',
      'quick jump',
      'quick open',
      'switch session',
      'commands',
      '命令面板',
      '快速跳转',
    ]);
    const EXCLUDED_ORIGINS = new Set(['subagent', 'side']);

    const en = {
      title: 'Command Palette',
      'shortcut.open': 'Command Palette',
      placeholder: 'Search conversations, workspaces, or commands...',
      searchLabel: 'Search conversations and commands',
      clearSearch: 'Clear search',
      close: 'Close command palette',
      resultsLabel: 'Command palette results',
      'section.sessions': 'Conversations',
      'section.commands': 'Commands',
      'section.workspaces': 'Workspaces',
      'badge.current': 'Current',
      'badge.pinned': 'Pinned',
      'badge.running': 'Running',
      'command.newSession': 'New conversation',
      'command.newSessionDesc': 'Start a new conversation',
      'command.toggleSidebar': 'Toggle left sidebar',
      'command.toggleSidebarDesc': 'Show or hide the navigation sidebar',
      'command.returnConversation': 'Return to conversation',
      'command.returnConversationDesc': 'Close the active panel and return to the current conversation',
      'command.worktreeMenu': 'Worktree menu',
      'command.worktreeMenuDesc': 'Switch, create, merge, or clean up Git worktrees',
      'workspace.openDesc': 'Open workspace',
      'state.loading': 'Loading conversations...',
      'state.emptySessions': 'No conversations yet',
      'state.noResults': 'No matching conversations or commands',
      'state.opening': 'Opening...',
      'error.actionFailed': 'Could not complete the action. Please try again.',
      'footer.navigate': 'Navigate',
      'footer.open': 'Open',
      'footer.close': 'Close',
      'time.justNow': 'Just now',
      'time.minutesAgo': '{count}m ago',
      'time.hoursAgo': '{count}h ago',
      'time.daysAgo': '{count}d ago',
    };

    const zh = {
      title: '命令面板',
      'shortcut.open': '命令面板',
      placeholder: '搜索对话、工作区或常用命令…',
      searchLabel: '搜索对话和命令',
      clearSearch: '清空搜索',
      close: '关闭命令面板',
      resultsLabel: '命令面板结果',
      'section.sessions': '对话',
      'section.commands': '命令',
      'section.workspaces': '工作区',
      'badge.current': '当前',
      'badge.pinned': '置顶',
      'badge.running': '运行中',
      'command.newSession': '新建对话',
      'command.newSessionDesc': '在当前或最近工作区发起新对话',
      'command.toggleSidebar': '切换左侧边栏',
      'command.toggleSidebarDesc': '显示或收起左侧导航栏',
      'command.returnConversation': '返回当前对话',
      'command.returnConversationDesc': '关闭当前主面板并回到对话视图',
      'command.worktreeMenu': '工作树菜单',
      'command.worktreeMenuDesc': '切换、新建、合回或清理 Git 工作树',
      'workspace.openDesc': '切换工作区',
      'state.loading': '正在加载对话…',
      'state.emptySessions': '暂无可跳转的对话',
      'state.noResults': '没有匹配的对话或命令',
      'state.opening': '正在打开…',
      'error.actionFailed': '操作未能完成，请重试。',
      'footer.navigate': '选择',
      'footer.open': '打开',
      'footer.close': '关闭',
      'time.justNow': '刚刚',
      'time.minutesAgo': '{count} 分钟前',
      'time.hoursAgo': '{count} 小时前',
      'time.daysAgo': '{count} 天前',
    };

    function cleanText(value) {
      return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function basenameOf(rawPath) {
      const text = cleanText(rawPath).replace(/[\\/]+$/u, '');
      if (!text) return '';
      const parts = text.split(/[\\/]/u);
      return parts[parts.length - 1] || text;
    }

    function formatRelativeTime(timestamp, t, now = Date.now()) {
      if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return '';
      if (typeof relativeTime === 'function') {
        try {
          const rel = relativeTime(timestamp, now);
          if (rel && typeof rel.value === 'number' && rel.unit) {
            if (rel.unit === 'just-now' || rel.value <= 0) return t('time.justNow');
            if (rel.unit === 'minute' || rel.unit === 'minutes') return t('time.minutesAgo', { count: rel.value });
            if (rel.unit === 'hour' || rel.unit === 'hours') return t('time.hoursAgo', { count: rel.value });
            if (rel.unit === 'day' || rel.unit === 'days') return t('time.daysAgo', { count: rel.value });
          }
        } catch {
          // Fall through to deterministic formatter below.
        }
      }
      const diffMs = Math.max(0, now - timestamp);
      const minutes = Math.floor(diffMs / 60000);
      if (minutes < 1) return t('time.justNow');
      if (minutes < 60) return t('time.minutesAgo', { count: minutes });
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return t('time.hoursAgo', { count: hours });
      const days = Math.floor(hours / 24);
      return t('time.daysAgo', { count: days });
    }

    function isOrdinarySession(session, currentSessionId, archivedSet) {
      if (!session || typeof session.id !== 'string' || !session.id) return false;
      if (session.origin && EXCLUDED_ORIGINS.has(session.origin)) return false;
      if (archivedSet && archivedSet.has(session.id)) return false;
      if (session.blank && session.id !== currentSessionId) return false;
      return true;
    }

    function scoreTokenInText(token, rawText) {
      const text = cleanText(rawText).toLowerCase();
      if (!token || !text) return -1;
      if (text === token) return 1200;
      const exactIdx = text.indexOf(token);
      if (exactIdx !== -1) {
        let score = 900 - Math.min(exactIdx, 200);
        if (exactIdx === 0) score += 160;
        else if (/[\s/_.:-]/u.test(text[exactIdx - 1])) score += 80;
        return score;
      }
      // Subsequence fuzzy match with consecutive and word-boundary bonuses.
      let ti = 0;
      let score = 0;
      let consecutive = 0;
      let firstMatch = -1;
      for (let i = 0; i < text.length && ti < token.length; i++) {
        if (text[i] === token[ti]) {
          if (firstMatch === -1) firstMatch = i;
          consecutive += 1;
          score += 18 + Math.min(consecutive * 8, 40);
          if (i === 0 || /[\s/_.:-]/u.test(text[i - 1])) score += 24;
          ti += 1;
        } else {
          consecutive = 0;
        }
      }
      if (ti !== token.length) return -1;
      return Math.max(1, 300 + score - firstMatch * 2 - (text.length - token.length));
    }

    function fuzzyMatch(query, fields) {
      const normalized = cleanText(query).toLowerCase();
      if (!normalized) return 0;
      const tokens = normalized.split(/\s+/u).filter(Boolean);
      if (tokens.length === 0) return 0;
      let total = 0;
      for (const token of tokens) {
        let best = -1;
        for (const field of fields) {
          if (!field || !field.text) continue;
          const raw = scoreTokenInText(token, field.text);
          if (raw > 0) {
            const weighted = raw * (field.weight ?? 1);
            if (weighted > best) best = weighted;
          }
        }
        if (best <= 0) return -1;
        total += best;
      }
      return total;
    }

    function getCurrentSessionId(sessionList) {
      if (!sessionList || !sessionList.byId) return null;
      const values = Object.values(sessionList.byId);
      const active = values.find((row) => row && (row.retainedBy?.mainView ?? 0) > 0);
      return active ? active.id : null;
    }

    function buildPaletteItems({
      sessionList,
      workspaceSnapshot,
      shortcutCatalog,
      panelInfo,
      capabilities = {},
      t,
      now = Date.now(),
    }) {
      const items = [];
      const archivedSet = new Set(workspaceSnapshot?.archivedSessionIds ?? []);
      const pinnedIds = workspaceSnapshot?.pinnedSessionIds ?? [];
      const pinnedRank = new Map(pinnedIds.map((id, idx) => [id, idx]));
      const workspaces = Array.isArray(workspaceSnapshot?.items) ? workspaceSnapshot.items : [];
      const workspaceBySession = new Map();
      for (const ws of workspaces) {
        if (!ws || !Array.isArray(ws.sessionIds)) continue;
        for (const sid of ws.sessionIds) {
          if (!workspaceBySession.has(sid)) workspaceBySession.set(sid, ws);
        }
      }

      const catalogById = new Map();
      if (Array.isArray(shortcutCatalog)) {
        for (const entry of shortcutCatalog) {
          if (entry && entry.id) catalogById.set(entry.id, entry);
        }
      }

      const currentSessionId = getCurrentSessionId(sessionList);
      const ids = Array.isArray(sessionList?.ids) ? sessionList.ids : [];
      const byId = sessionList?.byId ?? {};
      const sessionRows = [];
      const seenSessionIds = new Set();

      for (const id of ids) {
        const row = byId[id];
        if (!isOrdinarySession(row, currentSessionId, archivedSet)) continue;
        seenSessionIds.add(id);
        sessionRows.push(row);
      }
      if (currentSessionId && !seenSessionIds.has(currentSessionId) && isOrdinarySession(byId[currentSessionId], currentSessionId, archivedSet)) {
        sessionRows.push(byId[currentSessionId]);
      }

      sessionRows.sort((a, b) => {
        const aCurrent = a.id === currentSessionId ? 1 : 0;
        const bCurrent = b.id === currentSessionId ? 1 : 0;
        if (aCurrent !== bCurrent) return bCurrent - aCurrent;
        const aPin = pinnedRank.has(a.id) ? pinnedRank.get(a.id) : Number.POSITIVE_INFINITY;
        const bPin = pinnedRank.has(b.id) ? pinnedRank.get(b.id) : Number.POSITIVE_INFINITY;
        if (aPin !== bPin) return aPin - bPin;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });

      const canOpenSession = capabilities.openSession !== false;
      for (const row of sessionRows) {
        const ws = workspaceBySession.get(row.id);
        const wsLabel = cleanText(ws?.title || basenameOf(row.cwd));
        const timeLabel = formatRelativeTime(row.updatedAt, t, now);
        const subtitleParts = [wsLabel, timeLabel].filter(Boolean);
        const title = cleanText(row.displayTitle || row.title || row.id);
        const isCurrent = row.id === currentSessionId;
        const isPinned = pinnedRank.has(row.id);
        items.push({
          id: `session:${row.id}`,
          kind: 'session',
          section: 'sessions',
          sessionId: row.id,
          title,
          subtitle: subtitleParts.join(' · '),
          keywords: [row.title, row.displayTitle, wsLabel, row.cwd, row.id].filter(Boolean),
          isCurrent,
          isPinned,
          running: Boolean(row.running),
          updatedAt: row.updatedAt ?? 0,
          disabled: !canOpenSession,
        });
      }

      const newSessionShortcut = catalogById.get('session.new');
      items.push({
        id: 'command:new-session',
        kind: 'command',
        section: 'commands',
        action: 'new-session',
        title: t('command.newSession'),
        subtitle: t('command.newSessionDesc'),
        keywords: ['new', 'chat', 'session', 'conversation', '新建', '新对话', '会话'],
        shortcutKeys: newSessionShortcut?.keys ?? [],
        disabled: capabilities.startSession === false,
      });

      const sidebarShortcut = catalogById.get('sidebar.left.toggle');
      items.push({
        id: 'command:toggle-sidebar',
        kind: 'command',
        section: 'commands',
        action: 'toggle-sidebar',
        title: t('command.toggleSidebar'),
        subtitle: t('command.toggleSidebarDesc'),
        keywords: ['sidebar', 'navigation', 'toggle', 'panel', '侧边栏', '导航', '切换'],
        shortcutKeys: sidebarShortcut?.keys ?? [],
        disabled: capabilities.toggleSidebar === false,
      });

      const worktreeShortcut = catalogById.get('worktreeFlow.open');
      if (worktreeShortcut) {
        items.push({
          id: 'command:worktree-menu',
          kind: 'command',
          section: 'commands',
          action: 'worktree-menu',
          title: t('command.worktreeMenu'),
          subtitle: t('command.worktreeMenuDesc'),
          keywords: ['worktree', 'git', 'branch', 'merge', 'cleanup', '工作树', '分支', '合并', '清理'],
          shortcutKeys: worktreeShortcut.keys ?? [],
          disabled: false,
        });
      }

      if (panelInfo?.activePanelId != null) {
        items.push({
          id: 'command:return-conversation',
          kind: 'command',
          section: 'commands',
          action: 'return-conversation',
          title: t('command.returnConversation'),
          subtitle: t('command.returnConversationDesc'),
          keywords: ['conversation', 'chat', 'back', 'return', '返回', '对话'],
          shortcutKeys: [],
          disabled: capabilities.selectPanel === false,
        });
      }

      const canOpenWorkspace = capabilities.openWorkspace !== false;
      for (const ws of workspaces) {
        if (!ws || !ws.workspaceId) continue;
        const title = cleanText(ws.title || basenameOf(ws.path) || ws.workspaceId);
        items.push({
          id: `workspace:${ws.workspaceId}`,
          kind: 'workspace',
          section: 'workspaces',
          workspaceId: ws.workspaceId,
          title,
          subtitle: cleanText(ws.path) || t('workspace.openDesc'),
          keywords: [title, ws.path, 'workspace', 'folder', 'project', '工作区', '项目'].filter(Boolean),
          disabled: !canOpenWorkspace,
        });
      }

      return items;
    }

    function rankItems(items, query) {
      const normalized = cleanText(query);
      if (!normalized) return items;
      const scored = [];
      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const fields = [
          { text: item.title, weight: 1.5 },
          { text: item.subtitle, weight: 0.9 },
          ...(Array.isArray(item.keywords) ? item.keywords.map((k) => ({ text: k, weight: 1.0 })) : []),
        ];
        const score = fuzzyMatch(normalized, fields);
        if (score > 0) {
          const bonus = item.isCurrent ? 20 : item.isPinned ? 10 : 0;
          scored.push({ item, score: score + bonus, idx });
        }
      }
      scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
      return scored.map((entry) => entry.item);
    }

    function findNextEnabledIndex(items, currentIndex, delta) {
      if (!Array.isArray(items) || items.length === 0) return -1;
      const enabledCount = items.reduce((acc, item) => acc + (item.disabled ? 0 : 1), 0);
      if (enabledCount === 0) return -1;
      let idx = currentIndex;
      for (let step = 0; step < items.length; step++) {
        if (idx < 0 || idx >= items.length) {
          idx = delta >= 0 ? 0 : items.length - 1;
        } else {
          idx = (idx + delta + items.length) % items.length;
        }
        if (!items[idx].disabled) return idx;
      }
      return -1;
    }

    function findBoundaryEnabledIndex(items, fromEnd) {
      if (!Array.isArray(items) || items.length === 0) return -1;
      if (fromEnd) {
        for (let i = items.length - 1; i >= 0; i--) {
          if (!items[i].disabled) return i;
        }
      } else {
        for (let i = 0; i < items.length; i++) {
          if (!items[i].disabled) return i;
        }
      }
      return -1;
    }

    function isImeComposingEvent(event, composingFlag) {
      return Boolean(composingFlag || event?.isComposing || event?.nativeEvent?.isComposing || event?.keyCode === 229);
    }

    function getInitialState() {
      return {
        open: false,
        query: '',
        activeIndex: 0,
        busyItemId: null,
        error: null,
        errorSeq: 0,
        focusRequest: 0,
      };
    }

    function createPaletteController(ctx, deps = {}) {
      const doc = deps.document ?? globalThis.document;
      const raf = deps.requestAnimationFrame ?? ((fn) => (typeof globalThis.requestAnimationFrame === 'function' ? globalThis.requestAnimationFrame(fn) : setTimeout(fn, 0)));
      const stateStore = createSnapshotStore(getInitialState());
      let previousFocus = null;

      const update = (patch) => {
        const prev = stateStore.getSnapshot();
        stateStore.set({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) });
      };

      const restoreFocus = () => {
        const target = previousFocus;
        previousFocus = null;
        if (!target || typeof target.focus !== 'function') return;
        if (target.isConnected === false) return;
        raf(() => {
          try {
            if (target.isConnected !== false) target.focus({ preventScroll: true });
          } catch {
            // Best-effort focus restoration.
          }
        });
      };

      const open = (triggerElement) => {
        const current = stateStore.getSnapshot();
        if (!current.open) {
          previousFocus = triggerElement ?? doc?.activeElement ?? null;
        }
        update((prev) => ({
          open: true,
          query: '',
          activeIndex: 0,
          busyItemId: null,
          focusRequest: prev.focusRequest + 1,
        }));
      };

      const close = (options = {}) => {
        const shouldRestore = options.restoreFocus !== false;
        const current = stateStore.getSnapshot();
        if (!current.open) return;
        update({ open: false, query: '', activeIndex: 0, busyItemId: null });
        if (shouldRestore) restoreFocus();
        else previousFocus = null;
      };

      const setQuery = (query) => {
        update({ query: String(query ?? ''), activeIndex: 0 });
      };

      const setActiveIndex = (index) => {
        update({ activeIndex: index });
      };

      const dismissError = () => {
        update({ error: null });
      };

      const reportError = (message) => {
        update((prev) => ({
          busyItemId: null,
          error: message,
          errorSeq: prev.errorSeq + 1,
        }));
      };

      const executeItem = async (item, t) => {
        const snapshot = stateStore.getSnapshot();
        if (!item || item.disabled || snapshot.busyItemId) return false;
        try {
          if (item.kind === 'session') {
            if (typeof ctx.uiWorkspace?.openSession !== 'function') {
              throw new Error('openSession unavailable');
            }
            ctx.uiWorkspace.openSession(item.sessionId);
            if (ctx.layout?.panelInfo?.getSnapshot?.()?.activePanelId != null && typeof ctx.layout?.selectPanel === 'function') {
              ctx.layout.selectPanel(null);
            }
            close({ restoreFocus: false });
            return true;
          }
          if (item.kind === 'command') {
            if (item.action === 'new-session') {
              if (typeof ctx.uiWorkspace?.startSession !== 'function') throw new Error('startSession unavailable');
              ctx.uiWorkspace.startSession();
              close({ restoreFocus: false });
              return true;
            }
            if (item.action === 'toggle-sidebar') {
              if (typeof ctx.layout?.toggleSidebar !== 'function') throw new Error('toggleSidebar unavailable');
              ctx.layout.toggleSidebar();
              close({ restoreFocus: true });
              return true;
            }
            if (item.action === 'return-conversation') {
              if (typeof ctx.layout?.selectPanel !== 'function') throw new Error('selectPanel unavailable');
              ctx.layout.selectPanel(null);
              close({ restoreFocus: false });
              return true;
            }
            if (item.action === 'worktree-menu') {
              close({ restoreFocus: false });
              globalThis.window?.dispatchEvent?.(new CustomEvent('dsh-worktree-flow:open'));
              return true;
            }
            return false;
          }
          if (item.kind === 'workspace') {
            if (typeof ctx.uiWorkspace?.openWorkspace !== 'function') throw new Error('openWorkspace unavailable');
            update({ busyItemId: item.id });
            await ctx.uiWorkspace.openWorkspace(item.workspaceId);
            close({ restoreFocus: false });
            return true;
          }
          return false;
        } catch {
          reportError(typeof t === 'function' ? t('error.actionFailed') : en['error.actionFailed']);
          return false;
        }
      };

      const getCapabilities = () => ({
        openSession: typeof ctx.uiWorkspace?.openSession === 'function',
        startSession: typeof ctx.uiWorkspace?.startSession === 'function',
        openWorkspace: typeof ctx.uiWorkspace?.openWorkspace === 'function',
        toggleSidebar: typeof ctx.layout?.toggleSidebar === 'function',
        selectPanel: typeof ctx.layout?.selectPanel === 'function',
      });

      return {
        state: stateStore,
        open,
        close,
        setQuery,
        setActiveIndex,
        dismissError,
        executeItem,
        getCapabilities,
      };
    }

    function createShortcutCommand(controller, t, doc = globalThis.document) {
      return {
        id: SHORTCUT_COMMAND_ID,
        label: () => t('shortcut.open'),
        aliases: SHORTCUT_ALIASES,
        defaults: DEFAULT_SHORTCUT_DEFAULTS,
        regions: ['page', 'editable', 'terminal'],
        modals: [SHORTCUT_MODAL_ID, 'sidebar'],
        resolve: ({ modal, target }) => {
          if (modal !== null && modal !== SHORTCUT_MODAL_ID && modal !== 'sidebar') {
            return { status: 'blocked', reason: 'modal' };
          }
          return {
            status: 'handled',
            run: () => {
              if (modal === SHORTCUT_MODAL_ID || controller.state.getSnapshot().open) {
                if (typeof closeTopModal === 'function' && doc) {
                  closeTopModal(doc);
                }
                controller.close({ restoreFocus: true });
              } else {
                controller.open(target ?? doc?.activeElement ?? null);
              }
            },
          };
        },
      };
    }

    function renderItemIcon(item) {
      if (item.kind === 'command') {
        if (item.action === 'new-session' && IconNewChatOutlineRegular) {
          return React.createElement(IconNewChatOutlineRegular, { size: 15, 'aria-hidden': true });
        }
        if (item.action === 'toggle-sidebar' && IconPanelLeftOutlineRegular) {
          return React.createElement(IconPanelLeftOutlineRegular, { size: 15, 'aria-hidden': true });
        }
        if (IconLayersOutlineRegular) {
          return React.createElement(IconLayersOutlineRegular, { size: 15, 'aria-hidden': true });
        }
      }
      if (item.kind === 'workspace' && IconLayersOutlineRegular) {
        return React.createElement(IconLayersOutlineRegular, { size: 15, 'aria-hidden': true });
      }
      if (item.running && typeof StateDot === 'function') {
        return React.createElement(StateDot, { state: 'running' });
      }
      return React.createElement('span', { className: 'dsh-cp-dot', 'aria-hidden': true });
    }

    function CommandPaletteOverlay({
      usePalette,
      useSessions,
      useWorkspaces,
      useShortcuts,
      usePanelInfo,
      controller,
      t,
    }) {
      const state = usePalette((v) => v);
      const sessionList = useSessions((v) => v);
      const workspaceSnapshot = useWorkspaces((v) => v);
      const shortcutCatalog = useShortcuts((v) => v);
      const panelInfo = usePanelInfo((v) => v);

      const inputRef = React.useRef(null);
      const itemRefs = React.useRef(new Map());
      const composingRef = React.useRef(false);

      const capabilities = controller.getCapabilities();
      const allItems = React.useMemo(
        () => buildPaletteItems({
          sessionList,
          workspaceSnapshot,
          shortcutCatalog,
          panelInfo,
          capabilities,
          t,
        }),
        [sessionList, workspaceSnapshot, shortcutCatalog, panelInfo, t],
      );

      const visibleItems = React.useMemo(
        () => rankItems(allItems, state.query),
        [allItems, state.query],
      );

      const isLoading = sessionList?.phase === 'pending' && (!sessionList?.ids || sessionList.ids.length === 0);
      const hasQuery = cleanText(state.query).length > 0;
      const paletteShortcut = React.useMemo(
        () => (Array.isArray(shortcutCatalog) ? shortcutCatalog.find((row) => row.id === SHORTCUT_COMMAND_ID) : null),
        [shortcutCatalog],
      );

      // Ensure activeIndex always points to a valid enabled item when visibleItems changes.
      const resolvedActiveIndex = React.useMemo(() => {
        if (visibleItems.length === 0) return -1;
        if (state.activeIndex >= 0 && state.activeIndex < visibleItems.length && !visibleItems[state.activeIndex].disabled) {
          return state.activeIndex;
        }
        return findBoundaryEnabledIndex(visibleItems, false);
      }, [visibleItems, state.activeIndex]);

      React.useEffect(() => {
        if (!state.open) return;
        const el = inputRef.current;
        if (el && typeof el.focus === 'function') {
          el.focus({ preventScroll: true });
        }
      }, [state.open, state.focusRequest]);

      React.useEffect(() => {
        if (!state.open || resolvedActiveIndex < 0) return;
        const activeItem = visibleItems[resolvedActiveIndex];
        if (!activeItem) return;
        const node = itemRefs.current.get(activeItem.id);
        if (node && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' });
        }
      }, [state.open, resolvedActiveIndex, visibleItems]);

      const handleKeyDown = (event) => {
        if (isImeComposingEvent(event, composingRef.current)) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          const next = findNextEnabledIndex(visibleItems, resolvedActiveIndex, 1);
          if (next !== -1) controller.setActiveIndex(next);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          const next = findNextEnabledIndex(visibleItems, resolvedActiveIndex, -1);
          if (next !== -1) controller.setActiveIndex(next);
          return;
        }
        if (event.key === 'Home') {
          event.preventDefault();
          const first = findBoundaryEnabledIndex(visibleItems, false);
          if (first !== -1) controller.setActiveIndex(first);
          return;
        }
        if (event.key === 'End') {
          event.preventDefault();
          const last = findBoundaryEnabledIndex(visibleItems, true);
          if (last !== -1) controller.setActiveIndex(last);
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          const active = visibleItems[resolvedActiveIndex];
          if (active && !active.disabled) {
            void controller.executeItem(active, t);
          }
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          controller.close({ restoreFocus: true });
        }
      };

      const groupedSections = React.useMemo(() => {
        if (hasQuery) {
          return visibleItems.length > 0 ? [{ key: 'results', label: null, entries: visibleItems.map((item, idx) => ({ item, idx })) }] : [];
        }
        const sections = [
          { key: 'sessions', label: t('section.sessions'), entries: [] },
          { key: 'commands', label: t('section.commands'), entries: [] },
          { key: 'workspaces', label: t('section.workspaces'), entries: [] },
        ];
        const bySection = new Map(sections.map((s) => [s.key, s]));
        visibleItems.forEach((item, idx) => {
          const sec = bySection.get(item.section);
          if (sec) sec.entries.push({ item, idx });
        });
        return sections.filter((s) => s.entries.length > 0 || (s.key === 'sessions' && (isLoading || sessionList?.phase === 'ready')));
      }, [visibleItems, hasQuery, isLoading, sessionList?.phase, t]);

      const activeOptionId = resolvedActiveIndex >= 0 && visibleItems[resolvedActiveIndex]
        ? `dsh-cp-opt-${visibleItems[resolvedActiveIndex].id}`
        : undefined;

      const modalNode = React.createElement(
        Modal,
        {
          open: state.open,
          onClose: () => controller.close({ restoreFocus: true }),
          title: t('title'),
          headless: true,
          shortcutModal: SHORTCUT_MODAL_ID,
          className: 'dsh-cp-dialog',
        },
        React.createElement(
          'div',
          { className: 'dsh-cp-contents', 'data-testid': 'command-palette-dialog' },
          React.createElement(
            'div',
            { className: 'dsh-cp-search-row' },
            React.createElement(
              'div',
              { className: 'dsh-cp-search-field' },
              IconSearchOutlineRegular
                ? React.createElement(IconSearchOutlineRegular, { size: 15, className: 'dsh-cp-search-icon', 'aria-hidden': true })
                : null,
              React.createElement('input', {
                ref: inputRef,
                'data-modal-autofocus': true,
                'data-testid': 'command-palette-input',
                className: 'dsh-cp-input',
                type: 'text',
                role: 'combobox',
                'aria-autocomplete': 'list',
                'aria-expanded': true,
                'aria-controls': LISTBOX_ID,
                'aria-activedescendant': activeOptionId,
                'aria-label': t('searchLabel'),
                placeholder: t('placeholder'),
                value: state.query,
                onChange: (e) => controller.setQuery(e.target.value),
                onCompositionStart: () => { composingRef.current = true; },
                onCompositionEnd: () => { composingRef.current = false; },
                onKeyDown: handleKeyDown,
              }),
              state.query
                ? React.createElement(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-cp-clear',
                      'aria-label': t('clearSearch'),
                      onClick: () => {
                        controller.setQuery('');
                        inputRef.current?.focus({ preventScroll: true });
                      },
                    },
                    IconCloseOutlineRegular ? React.createElement(IconCloseOutlineRegular, { size: 12 }) : '×',
                  )
                : paletteShortcut?.keys?.length && typeof ShortcutKeys === 'function'
                  ? React.createElement(ShortcutKeys, { keys: paletteShortcut.keys, className: 'dsh-cp-kbd' })
                  : null,
            ),
          ),
          React.createElement(
            'div',
            {
              id: LISTBOX_ID,
              role: 'listbox',
              'aria-label': t('resultsLabel'),
              'aria-busy': isLoading || Boolean(state.busyItemId) || undefined,
              className: 'dsh-cp-list',
            },
            hasQuery && visibleItems.length === 0
              ? React.createElement('div', { className: 'dsh-cp-empty', role: 'status' }, t('state.noResults'))
              : groupedSections.map((section) => {
                  const groupId = `dsh-cp-group-${section.key}`;
                  return React.createElement(
                    'div',
                    {
                      key: section.key,
                      role: 'group',
                      'aria-labelledby': section.label ? groupId : undefined,
                      className: 'dsh-cp-group',
                    },
                    section.label
                      ? React.createElement('div', { id: groupId, className: 'dsh-cp-group-label' }, section.label)
                      : null,
                    section.entries.length === 0 && section.key === 'sessions'
                      ? React.createElement(
                          'div',
                          { className: 'dsh-cp-empty-inline', role: 'status' },
                          isLoading ? t('state.loading') : t('state.emptySessions'),
                        )
                      : section.entries.map(({ item, idx }) => {
                          const isActive = idx === resolvedActiveIndex;
                          const isBusy = state.busyItemId === item.id;
                          const optionId = `dsh-cp-opt-${item.id}`;
                          return React.createElement(
                            'div',
                            {
                              key: item.id,
                              id: optionId,
                              ref: (node) => {
                                if (node) itemRefs.current.set(item.id, node);
                                else itemRefs.current.delete(item.id);
                              },
                              role: 'option',
                              'aria-selected': isActive,
                              'aria-disabled': item.disabled || isBusy || undefined,
                              'data-testid': `command-palette-item-${item.id}`,
                              className: `dsh-cp-item${isActive ? ' is-active' : ''}${item.disabled ? ' is-disabled' : ''}`,
                              onMouseMove: () => {
                                if (!item.disabled && resolvedActiveIndex !== idx) {
                                  controller.setActiveIndex(idx);
                                }
                              },
                              onMouseDown: (e) => {
                                // Prevent input blur before click executes.
                                e.preventDefault();
                              },
                              onClick: () => {
                                if (!item.disabled && !isBusy) {
                                  void controller.executeItem(item, t);
                                }
                              },
                            },
                            React.createElement('span', { className: 'dsh-cp-item-icon' }, renderItemIcon(item)),
                            React.createElement(
                              'span',
                              { className: 'dsh-cp-item-body' },
                              React.createElement(
                                'span',
                                { className: 'dsh-cp-item-title-row' },
                                React.createElement('span', { className: 'dsh-cp-item-title' }, item.title),
                                item.isCurrent
                                  ? React.createElement('span', { className: 'dsh-cp-badge is-current' }, t('badge.current'))
                                  : null,
                                item.isPinned
                                  ? React.createElement('span', { className: 'dsh-cp-badge' }, t('badge.pinned'))
                                  : null,
                              ),
                              item.subtitle
                                ? React.createElement('span', { className: 'dsh-cp-item-subtitle' }, isBusy ? t('state.opening') : item.subtitle)
                                : isBusy
                                  ? React.createElement('span', { className: 'dsh-cp-item-subtitle' }, t('state.opening'))
                                  : null,
                            ),
                            item.shortcutKeys?.length && typeof ShortcutKeys === 'function'
                              ? React.createElement(ShortcutKeys, { keys: item.shortcutKeys, className: 'dsh-cp-kbd' })
                              : null,
                          );
                        }),
                  );
                }),
          ),
          React.createElement(
            'footer',
            { className: 'dsh-cp-footer' },
            React.createElement('span', { className: 'dsh-cp-footer-hint' }, React.createElement('kbd', { className: 'dsh-cp-hint-key' }, '↑↓'), ' ', t('footer.navigate')),
            React.createElement('span', { className: 'dsh-cp-footer-hint' }, React.createElement('kbd', { className: 'dsh-cp-hint-key' }, '↵'), ' ', t('footer.open')),
            React.createElement('span', { className: 'dsh-cp-footer-hint' }, React.createElement('kbd', { className: 'dsh-cp-hint-key' }, 'Esc'), ' ', t('footer.close')),
          ),
        ),
      );

      const toastNode = state.error && typeof Toast === 'function'
        ? React.createElement(Toast, {
            key: state.errorSeq,
            text: state.error,
            onDone: () => controller.dismissError(),
            icon: IconWarningOutlineRegular ? React.createElement(IconWarningOutlineRegular) : undefined,
          })
        : null;

      return React.createElement(React.Fragment, null, modalNode, toastNode);
    }

    const inject = ['slots', 'locale', 'shortcuts', 'sessions', 'workspaces', 'uiWorkspace', 'layout'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), 'command-palette: locales');
      const t = ctx.locale.bind(LOCALE_NAMESPACE);
      const controller = createPaletteController(ctx);

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => {
        const disposeShortcut = ctx.shortcuts.register(createShortcutCommand(controller, t));
        const disposeSlot = ctx.slots.register({
          name: 'shell.overlay',
          id: 'command-palette',
          locale: LOCALE_NAMESPACE,
          inject: () => ({
            controller,
            hooks: {
              palette: controller.state,
              sessions: ctx.sessions.list,
              workspaces: ctx.workspaces.list,
              shortcuts: ctx.shortcuts.catalog,
              panelInfo: ctx.layout.panelInfo,
            },
          }),
        }, CommandPaletteOverlay);
        return () => {
          disposeSlot();
          disposeShortcut();
        };
      }), 'command-palette: shell overlay');
    }

    Object.assign(exports, {
      inject,
      apply,
      LOCALE_NAMESPACE,
      SHORTCUT_COMMAND_ID,
      SHORTCUT_MODAL_ID,
      DEFAULT_SHORTCUT_BINDING,
      DEFAULT_SHORTCUT_DEFAULTS,
      SHORTCUT_ALIASES,
      en,
      zh,
      cleanText,
      basenameOf,
      formatRelativeTime,
      isOrdinarySession,
      fuzzyMatch,
      buildPaletteItems,
      rankItems,
      findNextEnabledIndex,
      findBoundaryEnabledIndex,
      isImeComposingEvent,
      createPaletteController,
      createShortcutCommand,
      CommandPaletteOverlay,
    });
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () =>
          `.dsh-cp-dialog{box-sizing:border-box;width:min(560px,calc(100vw - 32px));max-height:min(480px,calc(100dvh - 120px));padding:0;gap:0;border-radius:16px;box-shadow:0 0 1px rgba(0,0,0,.22),0 16px 40px rgba(0,0,0,.14);transform:translateY(-4vh);overflow:hidden}` +
          `.dsh-cp-dialog:focus{outline:none}` +
          `.dsh-cp-contents{display:flex;flex-direction:column;flex:1;min-height:0;max-height:inherit}` +
          `.dsh-cp-search-row{flex:none;padding:12px 14px;border-bottom:.5px solid var(--dsw-alias-border-l2)}` +
          `.dsh-cp-search-field{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:4px 6px}` +
          `.dsh-cp-search-icon{flex:none;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-cp-input{flex:1;min-width:0;padding:0;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:20px}` +
          `.dsh-cp-input::placeholder{color:var(--dsw-alias-label-tertiary);opacity:1}` +
          `.dsh-cp-clear{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;flex:none}` +
          `@media (hover:hover){.dsh-cp-clear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}` +
          `.dsh-cp-list{--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px}` +
          `.dsh-cp-group+.dsh-cp-group{margin-top:8px;padding-top:6px;border-top:.5px solid var(--dsw-alias-border-l2)}` +
          `.dsh-cp-group-label{padding:4px 10px 6px;font-size:11px;font-weight:500;line-height:16px;color:var(--dsw-alias-label-tertiary);user-select:none}` +
          `.dsh-cp-item{display:flex;align-items:center;gap:10px;min-height:40px;padding:7px 10px;border-radius:var(--dsw-radius-md,10px);color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none;box-sizing:border-box}` +
          `.dsh-cp-item.is-active{background:var(--dsw-alias-interactive-bg-hover)}` +
          `.dsh-cp-item.is-disabled{opacity:.45;cursor:not-allowed}` +
          `.dsh-cp-item-icon{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex:none;color:var(--dsw-alias-label-secondary)}` +
          `.dsh-cp-dot{display:inline-block;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-label-tertiary);opacity:.55}` +
          `.dsh-cp-item.is-active .dsh-cp-dot{background:var(--dsw-alias-state-business-primary,var(--dsw-alias-label-primary));opacity:1}` +
          `.dsh-cp-item-body{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}` +
          `.dsh-cp-item-title-row{display:flex;align-items:center;gap:6px;min-width:0}` +
          `.dsh-cp-item-title{font-size:13px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
          `.dsh-cp-item-subtitle{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
          `.dsh-cp-badge{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:11px;line-height:15px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);flex:none}` +
          `.dsh-cp-badge.is-current{color:var(--dsw-alias-state-business-primary,var(--dsw-alias-label-primary))}` +
          `.dsh-cp-kbd{flex:none}` +
          `.dsh-cp-empty{padding:36px 16px;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-cp-empty-inline{padding:10px 10px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-cp-footer{flex:none;display:flex;align-items:center;gap:14px;padding:8px 16px;border-top:.5px solid var(--dsw-alias-border-l2);font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-cp-footer-hint{display:inline-flex;align-items:center;gap:4px}` +
          `.dsh-cp-hint-key{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 4px;border-radius:4px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);font-family:inherit;font-size:11px;line-height:14px;color:var(--dsw-alias-label-secondary)}`,
      },
    },
  }),
});
