window.__ModuleLoader__.load({
  id: 'dsh-plugin-task-completion-notify',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Button, Menu, Toast, FishLogo, IconChevronDownOutlineRegular, IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const SETTINGS_NAMESPACE = 'task-completion-notify';
    const LOCALE_NAMESPACE = 'settings.taskCompletionNotify';
    const NATIVE_SEND_PATH = '/api/task-completion-notify/send';
    const POLICIES = Object.freeze(['always', 'unfocused', 'never']);
    const DEFAULT_POLICY = 'unfocused';
    const SKIPPED_ORIGINS = new Set(['side', 'subagent', 'child', 'background', 'internal', 'cron', 'system']);
    const FOCUS_LEASE_KEY = 'dsh-tcn:focused-tab';
    const CLAIM_PREFIX = 'dsh-tcn:claim:';

    const en = {
      title: 'Turn completion notifications',
      description: 'Choose when to be notified that a turn has finished.',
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
      title: '任务完成提醒',
      description: '选择任务完成后何时提醒你。',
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
    const POLICY_OPTIONS = POLICIES.map((id) => ({ id, labelKey: `policy.${id}` }));

    const normalizePolicy = (v) => (POLICIES.includes(v) ? v : DEFAULT_POLICY);
    const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    const parseJson = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
    const getNotificationApi = () => (typeof globalThis.Notification === 'function' ? globalThis.Notification : undefined);
    const getBrowserPermission = () => {
      const api = getNotificationApi();
      return !api ? 'unsupported' : (typeof api.permission === 'string' ? api.permission : 'default');
    };

    function isLoopbackHost(raw) {
      let host = String(raw || '').trim().toLowerCase();
      if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
      if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
      return /^127(?:\.\d{1,3}){3}$/.test(host) && host.split('.').every((n) => Number(n) <= 255);
    }

    function isDesktopRuntime() {
      const { window: w, navigator: n, document: d } = globalThis;
      return Boolean(w?.dshDesktopBoot || w?.dshPlatform || w?.__DSH_DESKTOP__ || /\bElectron\//i.test(n?.userAgent || '') || d?.documentElement?.hasAttribute?.('data-windows-titlebar'));
    }

    function isLocalNativeSupported() {
      if (isDesktopRuntime()) return false;
      const host = globalThis.location?.hostname || (() => { try { return globalThis.document?.baseURI ? new URL(globalThis.document.baseURI).hostname : ''; } catch { return ''; } })();
      if (!isLoopbackHost(host)) return false;
      const nav = globalThis.navigator;
      const plat = [nav?.userAgentData?.platform, nav?.platform, nav?.userAgent].filter(Boolean).join(' ').toLowerCase();
      return plat.includes('mac') || plat.includes('darwin') || plat.includes('win');
    }

    function getPageHref() {
      try {
        const u = new URL(globalThis.location?.href || globalThis.document?.baseURI || '');
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
      } catch { return undefined; }
    }

    function getNotificationIconUrl() {
      const doc = globalThis.document;
      const href = doc?.querySelector?.('link[rel="apple-touch-icon"]')?.href;
      if (href) return href;
      try { return doc?.baseURI ? new URL('./apple-touch-icon.png', doc.baseURI).href : undefined; } catch { return undefined; }
    }

    function readDocumentFocused() {
      const doc = globalThis.document;
      if (!doc) return true;
      return (typeof doc.visibilityState !== 'string' || doc.visibilityState === 'visible') && (typeof doc.hasFocus !== 'function' || Boolean(doc.hasFocus()));
    }

    function rememberKey(map, key, val, limit = 200) {
      map.delete(key);
      map.set(key, val);
      while (map.size > limit) map.delete(map.keys().next().value);
    }

    class CrossTabCoordinator {
      constructor(opts = {}) {
        this.tabId = opts.tabId || `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        this.now = opts.now || (() => Date.now());
        this.leaseTtlMs = opts.leaseTtlMs ?? 15000;
        this.claimTtlMs = opts.claimTtlMs ?? 600000;
        this.claimSettleMs = opts.claimSettleMs ?? 50;
        this.getStorage = opts.getStorage || (() => { try { return globalThis.localStorage || null; } catch { return null; } });
        this.getLocks = opts.getLocks || (() => { try { return globalThis.navigator?.locks || null; } catch { return null; } });
        this.isFocusedFn = opts.isFocused || readDocumentFocused;
        this.forcedUnfocused = false;
        this.pendingClaims = new Set();
        this.refreshTimer = null;
        this.disposed = false;
      }
      isOwnTabFocused() {
        return !this.forcedUnfocused && Boolean(this.isFocusedFn());
      }
      writeFocusLease() {
        try { this.getStorage()?.setItem(FOCUS_LEASE_KEY, JSON.stringify({ tabId: this.tabId, expiresAt: this.now() + this.leaseTtlMs })); } catch {}
      }
      releaseFocusLease() {
        try {
          const s = this.getStorage();
          if (parseJson(s?.getItem(FOCUS_LEASE_KEY))?.tabId === this.tabId) s.removeItem(FOCUS_LEASE_KEY);
        } catch {}
      }
      syncFocusLease() {
        if (this.disposed) return;
        if (this.isOwnTabFocused()) this.writeFocusLease();
        else this.releaseFocusLease();
      }
      isAnyTabFocused() {
        if (this.isOwnTabFocused()) {
          this.writeFocusLease();
          return true;
        }
        this.releaseFocusLease();
        try {
          const lease = parseJson(this.getStorage()?.getItem(FOCUS_LEASE_KEY));
          return Boolean(lease && lease.tabId !== this.tabId && lease.expiresAt > this.now());
        } catch { return false; }
      }
      start() {
        this.disposed = false;
        const onFocus = () => { this.forcedUnfocused = false; this.syncFocusLease(); };
        const onBlur = () => { this.forcedUnfocused = true; this.releaseFocusLease(); };
        const onVis = () => {
          const vis = globalThis.document?.visibilityState;
          if (vis === 'hidden') this.forcedUnfocused = true;
          else if (vis === 'visible') this.forcedUnfocused = false;
          this.syncFocusLease();
        };
        this.syncFocusLease();
        const { window: win, document: doc } = globalThis;
        const bindings = [
          [win, 'focus', onFocus], [win, 'blur', onBlur],
          [win, 'pageshow', onFocus], [win, 'pagehide', onBlur], [win, 'beforeunload', onBlur],
          [doc, 'visibilitychange', onVis],
        ];
        for (const [el, ev, fn] of bindings) el?.addEventListener?.(ev, fn);
        this.refreshTimer = setInterval(() => this.syncFocusLease(), 5000);
        this.refreshTimer?.unref?.();
        return () => {
          this.disposed = true;
          clearInterval(this.refreshTimer);
          this.refreshTimer = null;
          for (const cancel of this.pendingClaims) cancel();
          this.pendingClaims.clear();
          for (const [el, ev, fn] of bindings) el?.removeEventListener?.(ev, fn);
          this.releaseFocusLease();
        };
      }
      claimCompletion(identity, onWon) {
        if (this.disposed) return false;
        const storage = this.getStorage();
        if (!storage || !identity) { onWon(); return true; }
        const key = `${CLAIM_PREFIX}${identity}`;
        const claimed = (t) => { const x = parseJson(storage.getItem(key)); return Boolean(x && x.expiresAt > t); };
        try { if (claimed(this.now())) return false; } catch { onWon(); return true; }
        const locks = this.getLocks();
        if (typeof locks?.request === 'function') {
          let active = true;
          const cancel = () => { active = false; this.pendingClaims.delete(cancel); };
          this.pendingClaims.add(cancel);
          try {
            const p = locks.request(key, () => {
              this.pendingClaims.delete(cancel);
              if (!active || this.disposed) return;
              const t = this.now();
              try { if (claimed(t)) return; storage.setItem(key, JSON.stringify({ tabId: this.tabId, expiresAt: t + this.claimTtlMs })); } catch {}
              onWon();
            });
            p?.catch?.(() => { this.pendingClaims.delete(cancel); if (active && !this.disposed) this.claimFallback(storage, key, onWon); });
            return true;
          } catch { this.pendingClaims.delete(cancel); }
        }
        return this.claimFallback(storage, key, onWon);
      }
      claimFallback(storage, key, onWon) {
        try { storage.setItem(key, JSON.stringify({ tabId: this.tabId, expiresAt: this.now() + this.claimTtlMs })); } catch { onWon(); return true; }
        const verify = () => {
          if (this.disposed) return;
          try { if (parseJson(storage.getItem(key))?.tabId !== this.tabId) return; } catch {}
          onWon();
        };
        if (this.claimSettleMs <= 0) { verify(); return true; }
        let timer = null;
        const cancel = () => { clearTimeout(timer); this.pendingClaims.delete(cancel); };
        this.pendingClaims.add(cancel);
        timer = setTimeout(() => { this.pendingClaims.delete(cancel); verify(); }, this.claimSettleMs);
        return true;
      }
    }

    function isOrdinaryRootClientSession(sessionId, sessions, bindingOverride) {
      if (!sessionId || !sessions?.list?.getSnapshot) return false;
      const list = sessions.list.getSnapshot();
      if (!list || (Array.isArray(list.ids) && !list.ids.includes(sessionId))) return false;
      const s = list.byId?.[sessionId];
      if (!s || s.blank === true || (typeof s.delegationDepth === 'number' && s.delegationDepth > 0)) return false;
      const origin = String(typeof s.origin === 'string' ? s.origin : (s.origin?.kind || '')).toLowerCase();
      if (origin && SKIPPED_ORIGINS.has(origin)) return false;
      if (sessions.subagentAddress?.(sessionId) !== undefined) return false;
      const binding = bindingOverride || sessions.binding?.(sessionId);
      if (binding?.session?.getSnapshot?.()?.subagent != null) return false;
      const hasParent = Boolean(s.parentId || s.parentSessionId || s.parentSession);
      return !hasParent || origin === 'rewind' || origin === 'fork' || s.isSeeded === true;
    }

    function findLatestTurnEndEvent(binding) {
      const entries = binding?.eventSource?.getSnapshot?.()?.entries;
      if (!Array.isArray(entries)) return undefined;
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]?.type === 'event' && entries[i].event?.type === 'turn/end') return entries[i].event;
      }
    }

    function isCompletedTurnEndEvent(ev) {
      const d = ev?.data;
      return Boolean(ev?.type === 'turn/end' && ev.replayed !== true && d?.replayed !== true && d && !d.error && !d.cancelled && !d.canceled && !d.aborted && d.reason?.kind === 'completed');
    }

    function getTurnEndIdentity(sessionId, ev) {
      if (!ev) return null;
      if (ev.seq != null) return `${sessionId}\0seq\0${ev.seq}`;
      if (ev.id != null) return `${sessionId}\0id\0${ev.id}`;
      return ev.data?.turn != null ? `${sessionId}\0turn\0${ev.data.turn}` : null;
    }

    class TaskCompletionController {
      constructor(ctx, form, syncedConfig, opts = {}) {
        this.ctx = ctx;
        this.form = form;
        this.syncedConfig = syncedConfig;
        this.boundT = ctx.locale?.bind?.(LOCALE_NAMESPACE) || null;
        this.coordinator = opts.coordinator || new CrossTabCoordinator(opts.coordinatorOptions);
        this.noticeState = createSnapshotStore({ text: null, tone: 'success', holdMs: 4000, sessionId: null, sequence: 0 });
        this.mutationState = createSnapshotStore({ busy: false });
        this.prevRunning = new Map();
        this.seenTurnEnds = new Map();
        this.retained = new Map();
        this.pendingChecks = new Map();
        this.disposed = false;
      }
      t(key, params) {
        try { const r = this.boundT?.(key, params); if (typeof r === 'string') return r; } catch {}
        let text = en[key] ?? key;
        if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v ?? ''));
        return text;
      }
      getPolicy() {
        const snap = this.form?.getSnapshot?.();
        if (snap?.status === 'ready' && POLICIES.includes(snap.value?.policy)) return snap.value.policy;
        const ref = this.syncedConfig?.policy;
        return normalizePolicy(typeof ref?.get === 'function' ? ref.get() : ref);
      }
      getBinding(id, entry = this.retained.get(id)) {
        if (entry?.binding) return entry.binding;
        try { if (entry?.ref?.binding) return entry.ref.binding; } catch {}
        return this.ctx.sessions?.binding?.(id) || this.ctx.uiSession?.getBinding?.(id);
      }
      seedSession(id, b) { const tid = getTurnEndIdentity(id, findLatestTurnEndEvent(b)); if (tid) rememberKey(this.seenTurnEnds, tid, true); }
      seedAll() { for (const id of this.ctx.sessions?.list?.getSnapshot?.()?.ids || []) this.seedSession(id, this.getBinding(id)); }
      retainSession(id) {
        if (this.disposed || this.retained.has(id) || typeof this.ctx.sessions?.retain !== 'function') return this.retained.get(id);
        let ref;
        try { ref = this.ctx.sessions.retain(id, { source: SETTINGS_NAMESPACE }); } catch { return undefined; }
        if (!ref) return undefined;
        const entry = { ref, binding: this.ctx.sessions.binding?.(id) || null };
        this.retained.set(id, entry);
        ref?.ready?.then?.((b) => {
          if (this.disposed || this.retained.get(id) !== entry) return;
          entry.binding = b || this.getBinding(id, entry);
          if (this.prevRunning.get(id) === true) this.seedSession(id, entry.binding);
        }, () => { if (this.retained.get(id) === entry) this.releaseRetained(id); });
        return entry;
      }
      retainRunningSessions() {
        if (this.getPolicy() === 'never') return;
        for (const [id, running] of this.prevRunning) {
          if (running === true && isOrdinaryRootClientSession(id, this.ctx.sessions)) this.retainSession(id);
        }
      }
      releaseRetained(id) {
        const e = this.retained.get(id);
        if (!e) return;
        this.retained.delete(id);
        try { e.ref?.release?.(); } catch {}
      }
      cancelPending(id) { const fn = this.pendingChecks.get(id); if (fn) { this.pendingChecks.delete(id); fn(); } }
      iterStatusEntries(snap) {
        if (!snap) return [];
        if (typeof snap[Symbol.iterator] === 'function') return [...snap];
        const byId = snap.byId && typeof snap.byId === 'object' ? snap.byId : snap;
        return typeof byId === 'object' ? Object.entries(byId) : [];
      }
      start() {
        this.disposed = false;
        const stopCoord = this.coordinator.start();
        const store = this.ctx.uiSession?.sessionStatus || this.ctx['uiSession:sessionStatus'] || this.ctx['uiSession.sessionStatus'];
        if (!store?.getSnapshot || !store?.subscribe) {
          return () => { this.disposed = true; stopCoord?.(); };
        }
        // Seed baseline without notifying for pre-existing completed sessions.
        this.prevRunning.clear();
        for (const [id, st] of this.iterStatusEntries(store.getSnapshot())) {
          const running = Boolean(st?.running);
          this.prevRunning.set(id, running);
          const b = this.getBinding(id);
          this.seedSession(id, b);
          if (running && this.getPolicy() !== 'never' && isOrdinaryRootClientSession(id, this.ctx.sessions, b)) {
            this.retainSession(id);
          }
        }
        const unsub = store.subscribe(() => {
          if (this.disposed) return;
          const entries = this.iterStatusEntries(store.getSnapshot());
          const currentIds = new Set();
          for (const [id, st] of entries) {
            currentIds.add(id);
            const running = Boolean(st?.running);
            const was = this.prevRunning.get(id) === true;
            this.prevRunning.set(id, running);
            if (running && !was) {
              this.cancelPending(id);
              this.seedSession(id, this.getBinding(id));
              if (this.getPolicy() !== 'never' && isOrdinaryRootClientSession(id, this.ctx.sessions)) this.retainSession(id);
            } else if (running && !this.retained.has(id) && this.getPolicy() !== 'never' && isOrdinaryRootClientSession(id, this.ctx.sessions)) {
              this.retainSession(id);
            } else if (!running && was) {
              this.onRunningEnded(id, st);
            }
          }
          for (const id of [...this.prevRunning.keys()]) {
            if (!currentIds.has(id)) { this.prevRunning.delete(id); this.releaseRetained(id); }
          }
        });
        return () => {
          this.disposed = true;
          unsub?.();
          stopCoord?.();
          for (const id of [...this.pendingChecks.keys()]) this.cancelPending(id);
          for (const id of [...this.retained.keys()]) this.releaseRetained(id);
        };
      }
      evaluateBinding(id, b) {
        if (!b) return 'waiting';
        if (this.getPolicy() === 'never' || !isOrdinaryRootClientSession(id, this.ctx.sessions, b)) return 'handled';
        const ev = findLatestTurnEndEvent(b);
        if (!ev) return 'waiting';
        const tid = getTurnEndIdentity(id, ev);
        if (!tid || this.seenTurnEnds.has(tid)) return 'waiting';
        rememberKey(this.seenTurnEnds, tid, true);
        if (!isCompletedTurnEndEvent(ev)) return 'handled';
        this.deliverCompletion(id, tid);
        return 'handled';
      }
      onRunningEnded(id, status) {
        this.cancelPending(id);
        if (this.getPolicy() === 'never' || status?.completionFailed === true || !isOrdinaryRootClientSession(id, this.ctx.sessions)) {
          this.seedSession(id, this.getBinding(id));
          this.releaseRetained(id);
          return;
        }
        let entry = this.retained.get(id);
        const immediate = this.getBinding(id, entry);
        if (immediate && this.evaluateBinding(id, immediate) === 'handled') { this.releaseRetained(id); return; }
        if (!entry && !immediate) entry = this.retainSession(id);
        const binding = this.getBinding(id, entry);
        if (!entry && !binding) return;
        let active = true, unsub = null, timer = null;
        const stop = () => { active = false; unsub?.(); unsub = null; clearTimeout(timer); timer = null; };
        const finish = () => { if (!active) return; stop(); if (this.pendingChecks.get(id) === stop) this.pendingChecks.delete(id); this.releaseRetained(id); };
        this.pendingChecks.set(id, stop);
        const watch = (b) => {
          if (!active || this.disposed || this.prevRunning.get(id) === true) return;
          if (!b || this.evaluateBinding(id, b) === 'handled' || typeof b.eventSource?.subscribe !== 'function') { finish(); return; }
          unsub = b.eventSource.subscribe(() => { if (active && !this.disposed && this.prevRunning.get(id) !== true && this.evaluateBinding(id, b) === 'handled') finish(); });
        };
        timer = setTimeout(finish, 3000);
        if (entry && !entry.binding && entry.ref?.ready?.then) entry.ref.ready.then((b) => watch(b || this.getBinding(id, entry)), finish);
        else watch(binding);
      }
      deliverCompletion(sessionId, identity) {
        const policy = this.getPolicy();
        if (policy === 'never') return;
        const focused = this.coordinator.isAnyTabFocused();
        if (focused && policy === 'unfocused') return;
        const s = this.ctx.sessions?.list?.getSnapshot?.()?.byId?.[sessionId];
        const title = cleanText(s?.displayTitle || s?.title || '', 80);
        const toastText = title ? this.t('toast.completed', { title }) : this.t('toast.completedFallback');
        const noteTitle = title || this.t('toast.completedFallback');
        if (focused) { if (this.coordinator.isOwnTabFocused()) this.showToast(toastText, 'success', 4000, sessionId); return; }
        this.coordinator.claimCompletion(identity, () => {
          if (this.disposed || this.getPolicy() === 'never') return;
          if (this.coordinator.isAnyTabFocused()) {
            if (this.getPolicy() === 'always' && this.coordinator.isOwnTabFocused()) this.showToast(toastText, 'success', 4000, sessionId);
            return;
          }
          void this.dispatchUnfocusedAlert(noteTitle, toastText, sessionId, identity);
        });
      }
      async dispatchUnfocusedAlert(noteTitle, toastText, sessionId, identity) {
        if (isLocalNativeSupported() && await this.sendHostNative(noteTitle, identity)) return;
        if (this.showBrowserNotification(noteTitle, sessionId)) return;
        this.showToast(toastText, 'success', 4000, sessionId);
      }
      async sendHostNative(title, identity) {
        if (typeof globalThis.fetch !== 'function') return false;
        try {
          const res = await globalThis.fetch(NATIVE_SEND_PATH, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ title, body: this.t('browser.body'), tag: identity || undefined, url: getPageHref() }),
          });
          return Boolean(res?.ok && (await res.json().catch(() => ({ ok: true })))?.ok === true);
        } catch { return false; }
      }
      showToast(text, tone = 'success', holdMs = 4000, sessionId = null) {
        this.noticeState.update((d) => { d.text = text; d.tone = tone; d.holdMs = holdMs; d.sessionId = sessionId; d.sequence += 1; });
      }
      dismissNotice() { this.noticeState.update((d) => { d.text = null; d.sessionId = null; }); }
      resolveWorkspace() { try { return this.ctx?.get?.('uiWorkspace') || this.ctx?.uiWorkspace; } catch { return this.ctx?.uiWorkspace; } }
      canOpenSession() { return typeof this.resolveWorkspace()?.openSession === 'function'; }
      openSession(id) { if (!id) return false; try { this.resolveWorkspace()?.openSession?.(id); return true; } catch { return false; } }
      showBrowserNotification(title, sessionId = null) {
        const Api = getNotificationApi();
        if (!Api || Api.permission !== 'granted') return false;
        try {
          const icon = getNotificationIconUrl();
          const note = new Api(title, icon ? { body: this.t('browser.body'), icon } : { body: this.t('browser.body') });
          if (note && typeof note === 'object') {
            note.onclick = () => { try { globalThis.window?.focus?.(); } catch {} if (sessionId) this.openSession(sessionId); try { note.close?.(); } catch {} };
          }
          return true;
        } catch { return false; }
      }
      async setPolicy(policy) {
        const next = normalizePolicy(policy);
        if (this.mutationState.getSnapshot().busy) return false;
        this.mutationState.update((d) => { d.busy = true; });
        let ok = false;
        try { ok = await this.form.set('policy', next); } catch {}
        this.mutationState.update((d) => { d.busy = false; });
        if (ok && next !== 'never') { this.seedAll(); this.retainRunningSessions(); }
        else if (!ok) this.showToast(this.t('toast.failed'), 'error', 4000, null);
        return ok;
      }
      async requestBrowserPermission() {
        const Api = getNotificationApi();
        if (!Api?.requestPermission) return 'unsupported';
        try { const r = await Api.requestPermission(); return typeof r === 'string' ? r : getBrowserPermission(); } catch { return getBrowserPermission(); }
      }
    }

    function NotificationSettingsRow({ useSettings, useMutation, setPolicy, requestBrowserPermission, t }) {
      const settings = useSettings((v) => v);
      const busy = useMutation((v) => v.busy);
      const [open, setOpen] = React.useState(false);
      const [permission, setPermission] = React.useState(getBrowserPermission);
      const [requesting, setRequesting] = React.useState(false);
      React.useEffect(() => {
        const refresh = () => setPermission(getBrowserPermission());
        refresh();
        globalThis.document?.addEventListener?.('visibilitychange', refresh);
        globalThis.window?.addEventListener?.('focus', refresh);
        return () => { globalThis.document?.removeEventListener?.('visibilitychange', refresh); globalThis.window?.removeEventListener?.('focus', refresh); };
      }, []);
      const disabled = busy || settings.status !== 'ready' || !settings.writable;
      const policy = normalizePolicy(settings.value?.policy);
      const label = t(`policy.${policy}`);
      const showPerm = policy !== 'never';
      const caption = showPerm && (permission === 'denied' || permission === 'unsupported') ? t(`permission.${permission}`) : null;
      return React.createElement(
        'div', { className: 'dsh-tcn-row' },
        React.createElement(
          'div', { className: 'dsh-tcn-text' },
          React.createElement('div', { className: 'dsh-tcn-title' }, t('title')),
          React.createElement('div', { className: 'dsh-tcn-description' }, t('description')),
          caption ? React.createElement('div', { className: 'dsh-tcn-caption' }, caption) : null,
          showPerm && permission === 'default'
            ? React.createElement('div', { className: 'dsh-tcn-permission-action' }, React.createElement(Button, {
                variant: 'outline', size: 'sm', disabled: requesting,
                onClick: () => { if (!requesting) { setRequesting(true); void requestBrowserPermission().then(setPermission).finally(() => setRequesting(false)); } },
              }, t('permission.allow')))
            : null,
        ),
        React.createElement(Menu, {
          open: open && !disabled, onClose: () => setOpen(false), align: 'end', portal: true,
          items: POLICY_OPTIONS.map((o) => ({ id: o.id, label: t(o.labelKey) })), selectedId: policy,
          onSelect: (id) => { setOpen(false); const next = normalizePolicy(id); if (next !== policy) void setPolicy(next); },
          anchor: React.createElement('button', {
            type: 'button', className: 'dsh-tcn-selector', disabled, 'aria-haspopup': 'menu',
            'aria-expanded': open && !disabled, 'aria-label': t('policy.ariaLabel', { value: label }),
            onClick: () => { if (!disabled) setOpen((v) => !v); },
          }, label, React.createElement(IconChevronDownOutlineRegular, { className: 'dsh-tcn-chevron' })),
        }),
      );
    }

    function TaskCompletionToast({ useNotice, dismiss, openSession, canOpenSession, t }) {
      const notice = useNotice((v) => v);
      if (!notice?.text) return null;
      const props = { key: notice.sequence, text: notice.text, holdMs: notice.holdMs, onDone: dismiss };
      if (notice.tone === 'success') {
        if (typeof FishLogo === 'function') props.icon = React.createElement(FishLogo, { size: 20, className: 'dsh-tcn-toast-logo' });
        else props.tone = 'success';
      } else if (IconWarningOutlineRegular) {
        props.icon = React.createElement(IconWarningOutlineRegular);
      }
      if (notice.sessionId && canOpenSession?.()) {
        props.actions = [{ label: t('toast.view'), prefix: ' ', onClick: () => { dismiss(); openSession?.(notice.sessionId); } }];
      }
      return React.createElement(Toast, props);
    }

    const inject = ['slots', 'locale', 'configForms', 'sessions', 'uiSession', 'uiSession:sessionStatus'];
    function apply(ctx, syncedConfig = {}) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }));
      const form = ctx.configForms.get(SETTINGS_NAMESPACE);
      const controller = new TaskCompletionController(ctx, form, syncedConfig);
      ctx.effect(() => controller.start());
      ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
        ctx.slots.inject('settings.general.group.notifications.item', () => ctx.slots.register({
          name: 'settings.general.group.notifications.item', id: SETTINGS_NAMESPACE, order: 50, locale: LOCALE_NAMESPACE,
          inject: () => ({ hooks: { settings: form, mutation: controller.mutationState }, setPolicy: (p) => controller.setPolicy(p), requestBrowserPermission: () => controller.requestBrowserPermission() }),
        }, NotificationSettingsRow)),
      ));
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: `${SETTINGS_NAMESPACE}-toast`, locale: LOCALE_NAMESPACE,
        inject: () => ({ hooks: { notice: controller.noticeState }, dismiss: () => controller.dismissNotice(), openSession: (id) => controller.openSession(id), canOpenSession: () => controller.canOpenSession() }),
      }, TaskCompletionToast)));
    }

    Object.assign(exports, {
      inject, apply, SETTINGS_NAMESPACE, LOCALE_NAMESPACE, NATIVE_SEND_PATH, POLICIES, DEFAULT_POLICY,
      normalizePolicy, isLoopbackHost, isDesktopRuntime, isLocalNativeSupported, readDocumentFocused,
      CrossTabCoordinator, TaskCompletionController, NotificationSettingsRow, TaskCompletionToast,
      isOrdinaryRootClientSession, findLatestTurnEndEvent, isCompletedTurnEndEvent, getTurnEndIdentity,
    });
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
          `.dsh-tcn-chevron{flex:none}.dsh-tcn-toast-logo{display:block;flex:none;color:var(--dsw-alias-toast-label)}`,
      },
    },
  }),
});
