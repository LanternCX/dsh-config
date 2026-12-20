window.__ModuleLoader__.load({
  id: 'dsh-plugin-task-completion-notify',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Button,
      Menu,
      Toast,
      FishLogo,
      IconChevronDownOutlineRegular,
      IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const SETTINGS_NAMESPACE = 'task-completion-notify';
    const LOCALE_NAMESPACE = 'settings.taskCompletionNotify';
    const POLICIES = Object.freeze(['always', 'unfocused', 'never']);
    const DEFAULT_POLICY = 'unfocused';
    const MAX_DEDUPE_ENTRIES = 200;
    const TOAST_HOLD_MS = 4000;
    const ERROR_TOAST_HOLD_MS = 4000;
    const COMPLETION_WAIT_MS = 3000;
    const MAX_TITLE_CHARS = 80;
    const SKIPPED_ORIGINS = new Set(['side', 'subagent', 'child', 'background', 'internal', 'cron', 'system']);

    // Cross-tab coordination (same-origin localStorage): the focused DSH tab
    // holds a short lease, and every background completion is claimed once by
    // its durable turn/end identity so multiple open tabs never alert twice.
    const FOCUS_LEASE_KEY = 'dsh-tcn:focused-tab';
    const CLAIM_PREFIX = 'dsh-tcn:claim:';
    const FOCUS_LEASE_TTL_MS = 15000;
    const FOCUS_LEASE_REFRESH_MS = 5000;
    const CLAIM_TTL_MS = 10 * 60 * 1000;
    const CLAIM_SETTLE_MS = 50;

    const en = {
      'title': 'Turn completion notifications',
      'description': 'Choose when to be notified that a turn has finished.',
      'policy.always': 'Always',
      'policy.unfocused': 'Only when unfocused',
      'policy.never': 'Never',
      'policy.ariaLabel': 'Turn completion notifications: {value}',
      'permission.allow': 'Allow notifications',
      'permission.denied': 'Browser notifications are blocked. In-page alerts will be used instead.',
      'permission.unsupported': 'Browser notifications are unavailable here. In-page alerts will be used instead.',
      'toast.completed': 'Task completed: {title}',
      'toast.completedFallback': 'Task completed',
      'toast.view': 'View',
      'toast.failed': 'Could not save notification preference. Please try again.',
      'browser.body': 'Your task has finished.',
    };

    const zh = {
      'title': '任务完成提醒',
      'description': '选择任务完成后何时提醒你。',
      'policy.always': '始终',
      'policy.unfocused': '仅未聚焦时',
      'policy.never': '从不',
      'policy.ariaLabel': '任务完成提醒：{value}',
      'permission.allow': '允许浏览器通知',
      'permission.denied': '浏览器已阻止系统通知，未聚焦时将改用页内提示。',
      'permission.unsupported': '当前浏览器不支持系统通知，未聚焦时将改用页内提示。',
      'toast.completed': '任务已完成：{title}',
      'toast.completedFallback': '任务已完成',
      'toast.view': '查看',
      'toast.failed': '通知设置保存失败，请重试。',
      'browser.body': '当前任务已完成。',
    };

    const CSS = {
      row: 'dsh-tcn-row',
      text: 'dsh-tcn-text',
      title: 'dsh-tcn-title',
      description: 'dsh-tcn-description',
      caption: 'dsh-tcn-caption',
      permissionAction: 'dsh-tcn-permission-action',
      selector: 'dsh-tcn-selector',
      chevron: 'dsh-tcn-chevron',
    };

    const POLICY_OPTIONS = [
      { id: 'always', labelKey: 'policy.always' },
      { id: 'unfocused', labelKey: 'policy.unfocused' },
      { id: 'never', labelKey: 'policy.never' },
    ];

    function normalizePolicy(value) {
      return POLICIES.includes(value) ? value : DEFAULT_POLICY;
    }

    function cleanText(value, max) {
      return String(value ?? '')
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    }

    function rememberKey(map, key, value, limit = MAX_DEDUPE_ENTRIES) {
      map.delete(key);
      map.set(key, value);
      while (map.size > limit) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
      }
    }

    function readSyncedPolicy(syncedConfig) {
      const ref = syncedConfig?.policy;
      const val = ref && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : ref;
      return normalizePolicy(val);
    }

    function getNotificationApi() {
      if (typeof globalThis === 'undefined') return undefined;
      return typeof globalThis.Notification === 'function' ? globalThis.Notification : undefined;
    }

    function getBrowserPermission() {
      const NotificationApi = getNotificationApi();
      if (!NotificationApi) return 'unsupported';
      return typeof NotificationApi.permission === 'string' ? NotificationApi.permission : 'default';
    }

    function getNotificationIconUrl() {
      if (typeof document === 'undefined' || document === null) return undefined;
      const link = typeof document.querySelector === 'function'
        ? document.querySelector('link[rel="apple-touch-icon"]')
        : null;
      if (link && typeof link.href === 'string' && link.href.length > 0) {
        return link.href;
      }
      try {
        if (typeof URL === 'function' && typeof document.baseURI === 'string' && document.baseURI.length > 0) {
          return new URL('./apple-touch-icon.png', document.baseURI).href;
        }
      } catch {
        // Fall through when no resolvable page URL is available.
      }
      return undefined;
    }

    function readDocumentFocused() {
      const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;
      if (!doc) return true;
      const visible = typeof doc.visibilityState === 'string' ? doc.visibilityState === 'visible' : true;
      const hasFocus = typeof doc.hasFocus === 'function' ? Boolean(doc.hasFocus()) : true;
      return visible && hasFocus;
    }

    function getSafeLocalStorage() {
      try {
        const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
        if (
          storage &&
          typeof storage.getItem === 'function' &&
          typeof storage.setItem === 'function' &&
          typeof storage.removeItem === 'function'
        ) {
          return storage;
        }
      } catch {
        // Storage access can throw in private/restricted browser modes.
      }
      return null;
    }

    function getSafeLocks() {
      try {
        const locks = typeof globalThis !== 'undefined' ? globalThis.navigator?.locks : undefined;
        if (locks && typeof locks.request === 'function') {
          return locks;
        }
      } catch {
        // Lock API access can throw in restricted browser modes.
      }
      return null;
    }

    function parseJson(raw) {
      if (typeof raw !== 'string' || raw.length === 0) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }

    function makeTabId() {
      return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    class CrossTabCoordinator {
      constructor(options = {}) {
        this.tabId = options.tabId || makeTabId();
        this.now = typeof options.now === 'function' ? options.now : () => Date.now();
        this.getStorage = typeof options.getStorage === 'function' ? options.getStorage : getSafeLocalStorage;
        this.getLocks = typeof options.getLocks === 'function' ? options.getLocks : getSafeLocks;
        this.focusLeaseTtlMs = options.focusLeaseTtlMs ?? FOCUS_LEASE_TTL_MS;
        this.focusLeaseRefreshMs = options.focusLeaseRefreshMs ?? FOCUS_LEASE_REFRESH_MS;
        this.claimTtlMs = options.claimTtlMs ?? CLAIM_TTL_MS;
        this.claimSettleMs = options.claimSettleMs ?? CLAIM_SETTLE_MS;

        this.forcedUnfocused = false;
        this.refreshTimer = null;
        this.pendingClaims = new Set();
        this.disposed = false;
      }

      isOwnTabFocused() {
        return !this.forcedUnfocused && readDocumentFocused();
      }

      readFocusLease() {
        const storage = this.getStorage();
        if (!storage) return null;
        try {
          const parsed = parseJson(storage.getItem(FOCUS_LEASE_KEY));
          if (!parsed || typeof parsed.tabId !== 'string' || typeof parsed.expiresAt !== 'number') {
            return null;
          }
          if (parsed.expiresAt <= this.now()) {
            return null;
          }
          return parsed;
        } catch {
          return null;
        }
      }

      writeFocusLease() {
        const storage = this.getStorage();
        if (!storage) return;
        try {
          storage.setItem(
            FOCUS_LEASE_KEY,
            JSON.stringify({
              tabId: this.tabId,
              expiresAt: this.now() + this.focusLeaseTtlMs,
            }),
          );
        } catch {
          // Ignore quota/security storage errors.
        }
      }

      releaseFocusLease() {
        const storage = this.getStorage();
        if (!storage) return;
        try {
          const parsed = parseJson(storage.getItem(FOCUS_LEASE_KEY));
          if (parsed && parsed.tabId === this.tabId) {
            storage.removeItem(FOCUS_LEASE_KEY);
          }
        } catch {
          // Ignore storage errors.
        }
      }

      syncFocusLease() {
        if (this.disposed) return;
        if (this.isOwnTabFocused()) {
          this.writeFocusLease();
        } else {
          this.releaseFocusLease();
        }
      }

      isAppFocused() {
        if (this.isOwnTabFocused()) {
          this.writeFocusLease();
          return true;
        }
        const lease = this.readFocusLease();
        return Boolean(lease && lease.tabId !== this.tabId);
      }

      start() {
        const onFocus = () => {
          this.forcedUnfocused = false;
          this.syncFocusLease();
        };
        const onBlur = () => {
          this.forcedUnfocused = true;
          this.releaseFocusLease();
        };
        const onVisibilityChange = () => {
          const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;
          if (doc && doc.visibilityState === 'visible') {
            this.forcedUnfocused = false;
          } else if (doc && doc.visibilityState === 'hidden') {
            this.forcedUnfocused = true;
          }
          this.syncFocusLease();
        };

        this.syncFocusLease();

        const win = typeof globalThis !== 'undefined' ? globalThis.window : undefined;
        const doc = typeof globalThis !== 'undefined' ? globalThis.document : undefined;

        if (win && typeof win.addEventListener === 'function') {
          win.addEventListener('focus', onFocus);
          win.addEventListener('blur', onBlur);
          win.addEventListener('pageshow', onFocus);
          win.addEventListener('pagehide', onBlur);
        }
        if (doc && typeof doc.addEventListener === 'function') {
          doc.addEventListener('visibilitychange', onVisibilityChange);
          doc.addEventListener('pageshow', onFocus);
          doc.addEventListener('pagehide', onBlur);
        }

        if (typeof setInterval === 'function' && this.focusLeaseRefreshMs > 0) {
          this.refreshTimer = setInterval(() => {
            if (this.isOwnTabFocused()) {
              this.writeFocusLease();
            }
          }, this.focusLeaseRefreshMs);
          if (typeof this.refreshTimer?.unref === 'function') {
            this.refreshTimer.unref();
          }
        }

        return () => {
          this.disposed = true;
          if (this.refreshTimer !== null) {
            clearInterval(this.refreshTimer);
            this.refreshTimer = null;
          }
          for (const cancel of this.pendingClaims) {
            cancel();
          }
          this.pendingClaims.clear();

          if (win && typeof win.removeEventListener === 'function') {
            win.removeEventListener('focus', onFocus);
            win.removeEventListener('blur', onBlur);
            win.removeEventListener('pageshow', onFocus);
            win.removeEventListener('pagehide', onBlur);
          }
          if (doc && typeof doc.removeEventListener === 'function') {
            doc.removeEventListener('visibilitychange', onVisibilityChange);
            doc.removeEventListener('pageshow', onFocus);
            doc.removeEventListener('pagehide', onBlur);
          }
          this.releaseFocusLease();
        };
      }

      pruneExpiredClaims(storage) {
        if (typeof storage.length !== 'number' || typeof storage.key !== 'function') return;
        const now = this.now();
        const expired = [];
        try {
          for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (typeof key !== 'string' || !key.startsWith(CLAIM_PREFIX)) continue;
            const parsed = parseJson(storage.getItem(key));
            if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= now) {
              expired.push(key);
            }
          }
          for (const key of expired) {
            storage.removeItem(key);
          }
        } catch {
          // Ignore storage iteration errors.
        }
      }

      claimCompletion(identity, onWon) {
        if (this.disposed) return false;
        const storage = this.getStorage();
        if (!storage || !identity) {
          onWon();
          return true;
        }

        const key = `${CLAIM_PREFIX}${identity}`;
        const now = this.now();

        try {
          const existing = parseJson(storage.getItem(key));
          if (existing && typeof existing.expiresAt === 'number' && existing.expiresAt > now) {
            return false;
          }
        } catch {
          onWon();
          return true;
        }

        // Prefer Web Locks API for atomic cross-tab claiming without setTimeout:
        // hidden/background browser tabs throttle setTimeout (>= 1s, up to 60s
        // under Chromium intensive throttling), whereas navigator.locks runs
        // immediately on arrival of the turn/end event.
        const locks = this.getLocks();
        if (locks) {
          let active = true;
          const cancel = () => {
            active = false;
            this.pendingClaims.delete(cancel);
          };
          this.pendingClaims.add(cancel);
          try {
            const promise = locks.request(key, () => {
              this.pendingClaims.delete(cancel);
              if (!active || this.disposed) return;
              const lockNow = this.now();
              try {
                const existing = parseJson(storage.getItem(key));
                if (existing && typeof existing.expiresAt === 'number' && existing.expiresAt > lockNow) {
                  return;
                }
                this.pruneExpiredClaims(storage);
                storage.setItem(
                  key,
                  JSON.stringify({
                    tabId: this.tabId,
                    expiresAt: lockNow + this.claimTtlMs,
                  }),
                );
              } catch {
                // Proceed if storage fails unexpectedly.
              }
              onWon();
            });
            if (promise && typeof promise.catch === 'function') {
              promise.catch(() => {
                this.pendingClaims.delete(cancel);
                if (!active || this.disposed) return;
                this.claimWithStorageSettle(storage, key, onWon);
              });
            }
            return true;
          } catch {
            this.pendingClaims.delete(cancel);
            // Fall through to localStorage settle fallback.
          }
        }

        return this.claimWithStorageSettle(storage, key, onWon);
      }

      claimWithStorageSettle(storage, key, onWon) {
        if (this.disposed) return false;
        const now = this.now();

        try {
          const existing = parseJson(storage.getItem(key));
          if (existing && typeof existing.expiresAt === 'number' && existing.expiresAt > now) {
            return false;
          }

          this.pruneExpiredClaims(storage);
          storage.setItem(
            key,
            JSON.stringify({
              tabId: this.tabId,
              expiresAt: now + this.claimTtlMs,
            }),
          );
        } catch {
          onWon();
          return true;
        }

        const verifyAndRun = () => {
          if (this.disposed) return;
          try {
            const current = parseJson(storage.getItem(key));
            if (current && current.tabId !== this.tabId) {
              return;
            }
          } catch {
            // Proceed if verification fails unexpectedly.
          }
          onWon();
        };

        if (this.claimSettleMs <= 0 || typeof setTimeout !== 'function') {
          verifyAndRun();
          return true;
        }

        let timer = null;
        const cancel = () => {
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          this.pendingClaims.delete(cancel);
        };
        this.pendingClaims.add(cancel);
        timer = setTimeout(() => {
          this.pendingClaims.delete(cancel);
          timer = null;
          verifyAndRun();
        }, this.claimSettleMs);

        return true;
      }
    }

    function isOrdinaryRootClientSession(sessionId, sessions, bindingOverride) {
      if (!sessionId || !sessions?.list?.getSnapshot) return false;
      const list = sessions.list.getSnapshot();
      if (!list || typeof list !== 'object') return false;

      if (Array.isArray(list.ids) && !list.ids.includes(sessionId)) {
        return false;
      }

      const summary = list.byId?.[sessionId];
      if (!summary) return false;
      if (summary.blank === true) return false;
      if (typeof summary.delegationDepth === 'number' && summary.delegationDepth > 0) {
        return false;
      }

      const origin = summary.origin;
      const originKind = typeof origin === 'string' ? origin : origin?.kind;
      const normalizedOrigin = typeof originKind === 'string' ? originKind.toLowerCase() : '';
      if (normalizedOrigin && SKIPPED_ORIGINS.has(normalizedOrigin)) {
        return false;
      }

      if (typeof sessions.subagentAddress === 'function' && sessions.subagentAddress(sessionId) !== undefined) {
        return false;
      }

      const binding =
        bindingOverride ||
        (typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined);
      const snap = binding?.session?.getSnapshot?.();
      if (snap?.subagent != null) return false;

      const hasParent = Boolean(summary.parentId || summary.parentSessionId || summary.parentSession);
      const isForkOrRewind =
        normalizedOrigin === 'rewind' ||
        normalizedOrigin === 'fork' ||
        summary.isSeeded === true;
      if (hasParent && !isForkOrRewind) {
        return false;
      }

      return true;
    }

    function findLatestTurnEndEvent(binding) {
      const entries = binding?.eventSource?.getSnapshot?.()?.entries;
      if (!Array.isArray(entries)) return undefined;
      for (let i = entries.length - 1; i >= 0; i--) {
        const item = entries[i];
        if (item?.type === 'event' && item.event?.type === 'turn/end') {
          return item.event;
        }
      }
      return undefined;
    }

    function isCompletedTurnEndEvent(event) {
      if (!event || event.type !== 'turn/end') return false;
      if (event.replayed === true || event.data?.replayed === true) return false;
      const data = event.data;
      if (!data || data.error || data.cancelled || data.canceled || data.aborted) return false;
      return data.reason?.kind === 'completed';
    }

    function getTurnEndIdentity(sessionId, turnEnd) {
      if (!turnEnd) return null;
      if (turnEnd.seq !== undefined && turnEnd.seq !== null) {
        return `${sessionId}\0seq\0${turnEnd.seq}`;
      }
      if (turnEnd.id !== undefined && turnEnd.id !== null) {
        return `${sessionId}\0id\0${turnEnd.id}`;
      }
      if (turnEnd.data?.turn !== undefined && turnEnd.data?.turn !== null) {
        return `${sessionId}\0turn\0${turnEnd.data.turn}`;
      }
      return null;
    }

    function resolveSessionTitle(sessionId, sessions) {
      const summary = sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
      return cleanText(summary?.displayTitle || summary?.title || '', MAX_TITLE_CHARS);
    }

    class TaskCompletionController {
      constructor(ctx, form, syncedConfig, options = {}) {
        this.ctx = ctx;
        this.form = form;
        this.syncedConfig = syncedConfig;
        this.boundT = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(LOCALE_NAMESPACE) : null;
        this.coordinator = options.coordinator || new CrossTabCoordinator(options.coordinatorOptions);

        this.noticeState = createSnapshotStore({
          text: null,
          tone: 'success',
          holdMs: TOAST_HOLD_MS,
          sessionId: null,
          sequence: 0,
        });
        this.mutationState = createSnapshotStore({
          busy: false,
        });

        this.prevRunning = new Map();
        this.seenTurnEnds = new Map();
        this.excludedSessions = new Map();
        this.retained = new Map();
        this.pendingChecks = new Map();
        this.disposed = false;
      }

      getPolicy() {
        const formSnap = this.form?.getSnapshot?.();
        if (formSnap?.status === 'ready' && POLICIES.includes(formSnap.value?.policy)) {
          return formSnap.value.policy;
        }
        return readSyncedPolicy(this.syncedConfig);
      }

      isNotificationEnabled() {
        return this.getPolicy() !== 'never';
      }

      t(key, params) {
        if (typeof this.boundT === 'function') {
          const translated = this.boundT(key, params);
          if (typeof translated === 'string' && translated.length > 0 && translated !== key) {
            return translated;
          }
        }
        let template = en[key] || key;
        if (params && typeof params === 'object') {
          for (const [k, v] of Object.entries(params)) {
            template = template.replaceAll(`{${k}}`, String(v));
          }
        }
        return template;
      }

      start() {
        const stopCoordinator = this.coordinator.start();
        const statusService = this.ctx.uiSession?.sessionStatus;
        if (!statusService || typeof statusService.getSnapshot !== 'function' || typeof statusService.subscribe !== 'function') {
          return () => {
            this.disposed = true;
            stopCoordinator();
          };
        }

        // Seed baseline without notifying for pre-existing completed sessions.
        this.seedBaseline(statusService.getSnapshot());

        const unsubscribe = statusService.subscribe(() => {
          this.handleStatusSnapshot(statusService.getSnapshot());
        });

        return () => {
          this.disposed = true;
          unsubscribe();
          stopCoordinator();
          for (const id of [...this.pendingChecks.keys()]) {
            this.cancelPendingCheck(id);
          }
          for (const id of [...this.retained.keys()]) {
            this.releaseRetained(id);
          }
          this.prevRunning.clear();
          this.seenTurnEnds.clear();
          this.excludedSessions.clear();
        };
      }

      seedSeenTurnEnd(sessionId, binding) {
        const identity = getTurnEndIdentity(sessionId, findLatestTurnEndEvent(binding));
        if (identity) {
          rememberKey(this.seenTurnEnds, identity, true);
        }
      }

      getBinding(sessionId, entry = this.retained.get(sessionId)) {
        if (entry?.binding) return entry.binding;
        try {
          if (entry?.ref?.binding) return entry.ref.binding;
        } catch {
          // Reference may already be released.
        }
        return typeof this.ctx.sessions?.binding === 'function'
          ? this.ctx.sessions.binding(sessionId)
          : undefined;
      }

      cancelPendingCheck(sessionId) {
        const cancel = this.pendingChecks.get(sessionId);
        if (cancel) {
          this.pendingChecks.delete(sessionId);
          cancel();
        }
      }

      releaseRetained(sessionId) {
        this.cancelPendingCheck(sessionId);
        const entry = this.retained.get(sessionId);
        if (!entry) return;
        this.retained.delete(sessionId);
        try {
          entry.ref?.release?.();
        } catch {
          // Safe failure on release.
        }
      }

      retainSession(sessionId) {
        if (this.disposed) return undefined;
        const existing = this.retained.get(sessionId);
        if (existing) return existing;
        if (typeof this.ctx.sessions?.retain !== 'function') return undefined;

        let ref;
        try {
          ref = this.ctx.sessions.retain(sessionId, { source: SETTINGS_NAMESPACE });
        } catch {
          return undefined;
        }
        if (!ref) return undefined;

        const entry = { ref, binding: undefined, ready: false };
        this.retained.set(sessionId, entry);

        const onReady = (resolvedBinding) => {
          if (this.disposed || this.retained.get(sessionId) !== entry) return;
          entry.binding = resolvedBinding || this.getBinding(sessionId, entry);
          entry.ready = true;
          if (this.prevRunning.get(sessionId) === true) {
            this.seedSeenTurnEnd(sessionId, entry.binding);
          }
          if (!isOrdinaryRootClientSession(sessionId, this.ctx.sessions, entry.binding)) {
            if (entry.binding?.session?.getSnapshot?.()?.subagent != null) {
              rememberKey(this.excludedSessions, sessionId, true);
            }
            this.releaseRetained(sessionId);
          }
        };

        const readyPromise = ref.ready;
        if (readyPromise && typeof readyPromise.then === 'function') {
          readyPromise.then(onReady, () => {
            if (this.retained.get(sessionId) === entry) {
              this.releaseRetained(sessionId);
            }
          });
        } else {
          onReady(this.getBinding(sessionId, entry));
        }

        return entry;
      }

      retainRunningSessions() {
        if (!this.isNotificationEnabled()) return;
        for (const [sessionId, running] of this.prevRunning) {
          if (
            running === true &&
            !this.excludedSessions.has(sessionId) &&
            isOrdinaryRootClientSession(sessionId, this.ctx.sessions)
          ) {
            this.retainSession(sessionId);
          }
        }
      }

      seedBaseline(snapshot) {
        this.prevRunning.clear();
        if (!snapshot || typeof snapshot[Symbol.iterator] !== 'function') return;
        for (const [sessionId, status] of snapshot) {
          const running = status?.running;
          this.prevRunning.set(sessionId, running);
          const binding = typeof this.ctx.sessions?.binding === 'function'
            ? this.ctx.sessions.binding(sessionId)
            : undefined;
          this.seedSeenTurnEnd(sessionId, binding);

          if (
            running === true &&
            this.isNotificationEnabled() &&
            !this.excludedSessions.has(sessionId) &&
            isOrdinaryRootClientSession(sessionId, this.ctx.sessions, binding)
          ) {
            this.retainSession(sessionId);
          }
        }
      }

      seedAllBoundTurnEnds() {
        if (typeof this.ctx.sessions?.binding !== 'function') return;
        for (const sessionId of this.prevRunning.keys()) {
          this.seedSeenTurnEnd(sessionId, this.getBinding(sessionId));
        }
      }

      handleStatusSnapshot(snapshot) {
        if (this.disposed || !snapshot || typeof snapshot[Symbol.iterator] !== 'function') return;

        const currentIds = new Set();
        for (const [sessionId, status] of snapshot) {
          currentIds.add(sessionId);
          const prev = this.prevRunning.get(sessionId);
          const curr = status?.running;
          this.prevRunning.set(sessionId, curr);

          if (curr === true && prev !== true) {
            this.cancelPendingCheck(sessionId);
            this.seedSeenTurnEnd(sessionId, this.getBinding(sessionId));
            if (
              this.isNotificationEnabled() &&
              !this.excludedSessions.has(sessionId) &&
              isOrdinaryRootClientSession(sessionId, this.ctx.sessions)
            ) {
              this.retainSession(sessionId);
            }
          } else if (prev === true && curr === false) {
            this.onRunningEnded(sessionId, status);
          }
        }

        for (const id of [...this.prevRunning.keys()]) {
          if (!currentIds.has(id)) {
            this.prevRunning.delete(id);
            this.releaseRetained(id);
          }
        }
      }

      deliverCompletion(sessionId, identity) {
        const policy = this.getPolicy();
        if (policy === 'never') return;

        const title = resolveSessionTitle(sessionId, this.ctx.sessions);
        const toastText = title
          ? this.t('toast.completed', { title })
          : this.t('toast.completedFallback');
        const notificationTitle = title || this.t('toast.completedFallback');

        const appFocused = this.coordinator.isAppFocused();

        if (appFocused) {
          // Focused: 'unfocused' sends nothing; 'always' shows the in-page Toast
          // only in the focused tab, never a Browser Notification.
          if (policy === 'always' && this.coordinator.isOwnTabFocused()) {
            this.showToast(toastText, 'success', TOAST_HOLD_MS, sessionId);
          }
          return;
        }

        // Unfocused ('unfocused' or 'always'): coordinate across open tabs so
        // only one tab delivers. Prefer Browser Notification; fall back to the
        // in-page Toast only if Browser Notification is unavailable.
        this.coordinator.claimCompletion(identity, () => {
          if (this.disposed) return;
          const sent = this.showBrowserNotification(notificationTitle, sessionId);
          if (!sent) {
            this.showToast(toastText, 'success', TOAST_HOLD_MS, sessionId);
          }
        });
      }

      evaluateBindingCompletion(sessionId, binding) {
        if (!binding) return 'waiting';
        if (
          !this.isNotificationEnabled() ||
          this.excludedSessions.has(sessionId) ||
          !isOrdinaryRootClientSession(sessionId, this.ctx.sessions, binding)
        ) {
          return 'handled';
        }
        const turnEnd = findLatestTurnEndEvent(binding);
        if (!turnEnd) return 'waiting';

        const identity = getTurnEndIdentity(sessionId, turnEnd);
        if (!identity || this.seenTurnEnds.has(identity)) return 'waiting';

        rememberKey(this.seenTurnEnds, identity, true);
        if (!isCompletedTurnEndEvent(turnEnd)) {
          return 'handled';
        }

        this.deliverCompletion(sessionId, identity);
        return 'handled';
      }

      onRunningEnded(sessionId, status) {
        this.cancelPendingCheck(sessionId);

        if (!this.isNotificationEnabled() || !status || status.completionFailed === true) {
          this.seedSeenTurnEnd(sessionId, this.getBinding(sessionId));
          this.releaseRetained(sessionId);
          return;
        }
        if (this.excludedSessions.has(sessionId) || !isOrdinaryRootClientSession(sessionId, this.ctx.sessions)) {
          this.releaseRetained(sessionId);
          return;
        }

        let entry = this.retained.get(sessionId);
        const immediateBinding = this.getBinding(sessionId, entry);

        if (immediateBinding && this.evaluateBindingCompletion(sessionId, immediateBinding) === 'handled') {
          this.releaseRetained(sessionId);
          return;
        }

        if (!entry && !immediateBinding) {
          entry = this.retainSession(sessionId);
        }

        const binding = this.getBinding(sessionId, entry);
        if (!entry && !binding) {
          return;
        }

        let active = true;
        let unsubEvents = null;
        let timer = null;

        const cleanupWait = () => {
          if (unsubEvents) {
            unsubEvents();
            unsubEvents = null;
          }
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
        };

        const cancelOnly = () => {
          if (!active) return;
          active = false;
          cleanupWait();
        };

        const finish = () => {
          if (!active) return;
          active = false;
          cleanupWait();
          if (this.pendingChecks.get(sessionId) === cancelOnly) {
            this.pendingChecks.delete(sessionId);
          }
          this.releaseRetained(sessionId);
        };

        this.pendingChecks.set(sessionId, cancelOnly);

        const watchBinding = (resolvedBinding) => {
          if (!active || this.disposed || this.prevRunning.get(sessionId) === true) return;
          if (!resolvedBinding) {
            finish();
            return;
          }
          if (this.evaluateBindingCompletion(sessionId, resolvedBinding) === 'handled') {
            finish();
            return;
          }
          if (typeof resolvedBinding.eventSource?.subscribe !== 'function') {
            finish();
            return;
          }
          unsubEvents = resolvedBinding.eventSource.subscribe(() => {
            if (!active || this.disposed || this.prevRunning.get(sessionId) === true) return;
            if (this.evaluateBindingCompletion(sessionId, resolvedBinding) === 'handled') {
              finish();
            }
          });
        };

        if (typeof setTimeout === 'function') {
          timer = setTimeout(() => {
            finish();
          }, COMPLETION_WAIT_MS);
        }

        if (entry && !entry.ready && entry.ref?.ready && typeof entry.ref.ready.then === 'function') {
          entry.ref.ready.then(
            (resolvedBinding) => {
              watchBinding(resolvedBinding || this.getBinding(sessionId, entry));
            },
            () => {
              finish();
            },
          );
        } else {
          watchBinding(binding);
        }
      }

      showToast(text, tone = 'success', holdMs = TOAST_HOLD_MS, sessionId = null) {
        this.noticeState.update((draft) => {
          draft.text = text;
          draft.tone = tone;
          draft.holdMs = holdMs;
          draft.sessionId = sessionId;
          draft.sequence += 1;
        });
      }

      dismissNotice() {
        this.noticeState.update((draft) => {
          draft.text = null;
          draft.sessionId = null;
        });
      }

      resolveWorkspace() {
        if (typeof this.ctx?.get === 'function') {
          try {
            const ws = this.ctx.get('uiWorkspace');
            if (ws) return ws;
          } catch {
            // Fall through to direct property access.
          }
        }
        return this.ctx?.uiWorkspace;
      }

      canOpenSession() {
        return typeof this.resolveWorkspace()?.openSession === 'function';
      }

      openSession(sessionId) {
        if (!sessionId) return false;
        const workspace = this.resolveWorkspace();
        if (typeof workspace?.openSession !== 'function') return false;
        try {
          workspace.openSession(sessionId);
          return true;
        } catch {
          return false;
        }
      }

      showBrowserNotification(title, sessionId = null) {
        const NotificationApi = getNotificationApi();
        if (!NotificationApi || NotificationApi.permission !== 'granted') return false;
        try {
          const options = { body: this.t('browser.body') };
          const icon = getNotificationIconUrl();
          if (icon) options.icon = icon;
          const notification = new NotificationApi(title, options);
          if (notification && typeof notification === 'object') {
            notification.onclick = () => {
              try {
                globalThis.window?.focus?.();
              } catch {
                // Ignore window focus failures in restricted contexts.
              }
              if (sessionId) {
                this.openSession(sessionId);
              }
              try {
                notification.close?.();
              } catch {
                // Ignore notification close failures.
              }
            };
          }
          return true;
        } catch {
          return false;
        }
      }

      async setPolicy(policy) {
        const normalized = normalizePolicy(policy);
        if (this.mutationState.getSnapshot().busy) return false;
        this.mutationState.update((draft) => { draft.busy = true; });
        let accepted = false;
        try {
          accepted = await this.form.set('policy', normalized);
        } catch {
          accepted = false;
        }
        this.mutationState.update((draft) => { draft.busy = false; });
        if (accepted) {
          if (normalized !== 'never') {
            this.seedAllBoundTurnEnds();
            this.retainRunningSessions();
          }
        } else {
          this.showToast(this.t('toast.failed'), 'error', ERROR_TOAST_HOLD_MS, null);
        }
        return accepted;
      }

      async requestBrowserPermission() {
        const NotificationApi = getNotificationApi();
        if (!NotificationApi || typeof NotificationApi.requestPermission !== 'function') {
          return 'unsupported';
        }
        try {
          const result = await NotificationApi.requestPermission();
          return typeof result === 'string' ? result : getBrowserPermission();
        } catch {
          return getBrowserPermission();
        }
      }
    }

    function NotificationSettingsRow({
      useSettings,
      useMutation,
      setPolicy,
      requestBrowserPermission,
      t,
    }) {
      const settings = useSettings((value) => value);
      const busy = useMutation((value) => value.busy);
      const [open, setOpen] = React.useState(false);
      const [permission, setPermission] = React.useState(() => getBrowserPermission());
      const [requestingPermission, setRequestingPermission] = React.useState(false);

      React.useEffect(() => {
        const refreshPermission = () => {
          setPermission(getBrowserPermission());
        };
        refreshPermission();
        if (typeof globalThis.document?.addEventListener === 'function') {
          globalThis.document.addEventListener('visibilitychange', refreshPermission);
        }
        if (typeof globalThis.window?.addEventListener === 'function') {
          globalThis.window.addEventListener('focus', refreshPermission);
        }
        return () => {
          if (typeof globalThis.document?.removeEventListener === 'function') {
            globalThis.document.removeEventListener('visibilitychange', refreshPermission);
          }
          if (typeof globalThis.window?.removeEventListener === 'function') {
            globalThis.window.removeEventListener('focus', refreshPermission);
          }
        };
      }, []);

      const disabled = busy || settings.status !== 'ready' || !settings.writable;
      const policy = normalizePolicy(settings.value?.policy);

      const closeMenu = React.useCallback(() => {
        setOpen(false);
      }, []);

      const toggleMenu = React.useCallback(() => {
        if (disabled) return;
        setOpen((value) => !value);
      }, [disabled]);

      const onSelectPolicy = React.useCallback((id) => {
        setOpen(false);
        const nextPolicy = normalizePolicy(id);
        if (nextPolicy !== policy) {
          void setPolicy(nextPolicy);
        }
      }, [policy, setPolicy]);

      const onAllowNotifications = React.useCallback(() => {
        if (requestingPermission) return;
        setRequestingPermission(true);
        void requestBrowserPermission()
          .then((nextPermission) => {
            setPermission(nextPermission);
          })
          .finally(() => {
            setRequestingPermission(false);
          });
      }, [requestingPermission, requestBrowserPermission]);

      const selectedOption = POLICY_OPTIONS.find((option) => option.id === policy) || POLICY_OPTIONS[1];
      const selectedLabel = t(selectedOption.labelKey);

      const showPermissionUi = policy !== 'never';
      const permissionCaption =
        showPermissionUi && permission === 'denied'
          ? t('permission.denied')
          : showPermissionUi && permission === 'unsupported'
            ? t('permission.unsupported')
            : null;
      const showPermissionAction = showPermissionUi && permission === 'default';

      return React.createElement(
        'div',
        { className: CSS.row },
        React.createElement(
          'div',
          { className: CSS.text },
          React.createElement('div', { className: CSS.title }, t('title')),
          React.createElement('div', { className: CSS.description }, t('description')),
          permissionCaption
            ? React.createElement('div', { className: CSS.caption }, permissionCaption)
            : null,
          showPermissionAction
            ? React.createElement(
                'div',
                { className: CSS.permissionAction },
                React.createElement(
                  Button,
                  {
                    variant: 'outline',
                    size: 'sm',
                    disabled: requestingPermission,
                    onClick: onAllowNotifications,
                  },
                  t('permission.allow'),
                ),
              )
            : null,
        ),
        React.createElement(Menu, {
          open: open && !disabled,
          onClose: closeMenu,
          items: POLICY_OPTIONS.map((option) => ({
            id: option.id,
            label: t(option.labelKey),
          })),
          selectedId: policy,
          onSelect: onSelectPolicy,
          align: 'end',
          portal: true,
          anchor: React.createElement(
            'button',
            {
              type: 'button',
              className: CSS.selector,
              disabled,
              'aria-haspopup': 'menu',
              'aria-expanded': open && !disabled,
              'aria-label': t('policy.ariaLabel', { value: selectedLabel }),
              onClick: toggleMenu,
            },
            selectedLabel,
            React.createElement(IconChevronDownOutlineRegular, { className: CSS.chevron }),
          ),
        }),
      );
    }

    function TaskCompletionToast({ useNotice, dismiss, openSession, canOpenSession, t }) {
      const notice = useNotice((value) => value);
      if (!notice || !notice.text) return null;

      const actions =
        notice.sessionId && typeof canOpenSession === 'function' && canOpenSession()
          ? [
              {
                label: t('toast.view'),
                prefix: ' ',
                onClick: () => {
                  dismiss();
                  if (typeof openSession === 'function') {
                    openSession(notice.sessionId);
                  }
                },
              },
            ]
          : undefined;

      const toastProps = {
        key: notice.sequence,
        text: notice.text,
        holdMs: notice.holdMs,
        onDone: dismiss,
      };
      if (notice.tone === 'success') {
        if (typeof FishLogo === 'function') {
          toastProps.icon = React.createElement(FishLogo, {
            size: 20,
            className: 'dsh-tcn-toast-logo',
          });
        } else {
          toastProps.tone = 'success';
        }
      } else if (IconWarningOutlineRegular) {
        toastProps.icon = React.createElement(IconWarningOutlineRegular);
      }
      if (actions) {
        toastProps.actions = actions;
      }
      return React.createElement(Toast, toastProps);
    }

    const inject = ['slots', 'locale', 'configForms', 'sessions', 'uiSession', 'uiSession.sessionStatus'];

    function apply(ctx, syncedConfig = {}) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }));

      const form = ctx.configForms.get(SETTINGS_NAMESPACE);
      const controller = new TaskCompletionController(ctx, form, syncedConfig);

      ctx.effect(() => controller.start());

      const settingsFace = () => ({
        hooks: { settings: form, mutation: controller.mutationState },
        setPolicy: (policy) => controller.setPolicy(policy),
        requestBrowserPermission: () => controller.requestBrowserPermission(),
      });

      ctx.effect(() =>
        ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
          ctx.slots.inject('settings.general.group.notifications.item', () =>
            ctx.slots.register(
              {
                name: 'settings.general.group.notifications.item',
                id: SETTINGS_NAMESPACE,
                order: 50,
                locale: LOCALE_NAMESPACE,
                inject: settingsFace,
              },
              NotificationSettingsRow,
            ),
          ),
        ),
      );

      const toastFace = () => ({
        hooks: { notice: controller.noticeState },
        dismiss: () => controller.dismissNotice(),
        openSession: (sessionId) => controller.openSession(sessionId),
        canOpenSession: () => controller.canOpenSession(),
      });

      ctx.effect(() =>
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            {
              name: 'shell.overlay',
              id: `${SETTINGS_NAMESPACE}-toast`,
              locale: LOCALE_NAMESPACE,
              inject: toastFace,
            },
            TaskCompletionToast,
          ),
        ),
      );
    }

    exports.inject = inject;
    exports.apply = apply;
    exports.SETTINGS_NAMESPACE = SETTINGS_NAMESPACE;
    exports.LOCALE_NAMESPACE = LOCALE_NAMESPACE;
    exports.POLICIES = POLICIES;
    exports.DEFAULT_POLICY = DEFAULT_POLICY;
    exports.normalizePolicy = normalizePolicy;
    exports.CrossTabCoordinator = CrossTabCoordinator;
    exports.TaskCompletionController = TaskCompletionController;
    exports.NotificationSettingsRow = NotificationSettingsRow;
    exports.TaskCompletionToast = TaskCompletionToast;
    exports.isOrdinaryRootClientSession = isOrdinaryRootClientSession;
    exports.findLatestTurnEndEvent = findLatestTurnEndEvent;
    exports.isCompletedTurnEndEvent = isCompletedTurnEndEvent;
    exports.getTurnEndIdentity = getTurnEndIdentity;
    exports.getNotificationIconUrl = getNotificationIconUrl;
    exports.readDocumentFocused = readDocumentFocused;
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () =>
          `.dsh-tcn-row{display:flex;align-items:center;gap:8px;padding:16px 0}` +
          `.dsh-tcn-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}` +
          `@media (max-width:767px){html:not([data-windows-titlebar]):not([data-platform='darwin']) .dsh-tcn-text{padding-right:16px}}` +
          `.dsh-tcn-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-tcn-description{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-tcn-caption{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}` +
          `.dsh-tcn-permission-action{display:flex;align-items:center;margin-top:4px}` +
          `.dsh-tcn-selector{display:inline-flex;align-items:center;gap:12px;height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer;flex:none}` +
          `.dsh-tcn-selector:disabled{opacity:.5;cursor:not-allowed}` +
          `@media (hover:hover){.dsh-tcn-selector:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}` +
          `.dsh-tcn-chevron{flex:none}` +
          `.dsh-tcn-toast-logo{display:block;flex:none;color:var(--dsw-alias-toast-label)}`,
      },
    },
  }),
});
