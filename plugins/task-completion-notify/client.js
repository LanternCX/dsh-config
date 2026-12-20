window.__ModuleLoader__.load({
  id: 'dsh-plugin-task-completion-notify',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Switch,
      Toast,
      IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const SETTINGS_NAMESPACE = 'task-completion-notify';
    const LOCALE_NAMESPACE = 'settings.taskCompletionNotify';
    const MAX_DEDUPE_ENTRIES = 200;
    const TOAST_HOLD_MS = 4000;
    const ERROR_TOAST_HOLD_MS = 4000;
    const COMPLETION_WAIT_MS = 3000;
    const MAX_TITLE_CHARS = 80;
    const SKIPPED_ORIGINS = new Set(['side', 'subagent', 'child', 'background', 'internal', 'cron', 'system']);

    const en = {
      'web.title': 'Task completion',
      'web.description': 'Show an in-page notification when a task finishes.',
      'browser.title': 'Browser notifications',
      'browser.description': 'Send a browser notification when a task finishes.',
      'browser.permissionDenied': 'Blocked by browser settings. Allow notifications in your browser site settings.',
      'browser.unsupported': 'Not supported in this browser.',
      'browser.requiresWeb': 'Turn on Task completion first.',
      'os.title': 'System notifications',
      'os.description': 'Send a desktop notification when a task finishes.',
      'toast.completed': 'Task completed: {title}',
      'toast.completedFallback': 'Task completed',
      'toast.view': 'View',
      'toast.failed': 'Could not save notification preference. Please try again.',
      'browser.body': 'Your task has finished.',
    };

    const zh = {
      'web.title': '任务完成提示',
      'web.description': '任务完成时，在页面顶部显示提示。',
      'browser.title': '浏览器通知',
      'browser.description': '任务完成时发送浏览器桌面通知。',
      'browser.permissionDenied': '通知权限已被阻止，请在浏览器站点设置中重新允许。',
      'browser.unsupported': '当前浏览器不支持桌面通知。',
      'browser.requiresWeb': '请先开启“任务完成提示”。',
      'os.title': '系统通知',
      'os.description': '任务完成时发送系统桌面通知。',
      'toast.completed': '任务已完成：{title}',
      'toast.completedFallback': '任务已完成',
      'toast.view': '查看',
      'toast.failed': '通知设置保存失败，请重试。',
      'browser.body': '当前任务已完成。',
    };

    const CSS = {
      group: 'dsh-tcn-group',
      row: 'dsh-tcn-row',
      text: 'dsh-tcn-text',
      title: 'dsh-tcn-title',
      description: 'dsh-tcn-description',
      caption: 'dsh-tcn-caption',
      control: 'dsh-tcn-control',
    };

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

    function readSyncedBool(syncedConfig, field, fallback) {
      const ref = syncedConfig?.[field];
      const val = ref && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : ref;
      return typeof val === 'boolean' ? val : fallback;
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
      constructor(ctx, form, syncedConfig) {
        this.ctx = ctx;
        this.form = form;
        this.syncedConfig = syncedConfig;
        this.boundT = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(LOCALE_NAMESPACE) : null;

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

      readSetting(field, defaultValue) {
        const formSnap = this.form?.getSnapshot?.();
        if (formSnap?.status === 'ready' && typeof formSnap.value?.[field] === 'boolean') {
          return formSnap.value[field];
        }
        return readSyncedBool(this.syncedConfig, field, defaultValue);
      }

      isWebEnabled() {
        return this.readSetting('webEnabled', true);
      }

      isBrowserNotificationEnabled() {
        return this.readSetting('browserNotification', false);
      }

      isOsEnabled() {
        return this.readSetting('osEnabled', true);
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
        const statusService = this.ctx.uiSession?.sessionStatus;
        if (!statusService || typeof statusService.getSnapshot !== 'function' || typeof statusService.subscribe !== 'function') {
          return () => {};
        }

        // Seed baseline without notifying for pre-existing completed sessions.
        this.seedBaseline(statusService.getSnapshot());

        const unsubscribe = statusService.subscribe(() => {
          this.handleStatusSnapshot(statusService.getSnapshot());
        });

        return () => {
          this.disposed = true;
          unsubscribe();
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
            this.isWebEnabled() &&
            !this.excludedSessions.has(sessionId) &&
            isOrdinaryRootClientSession(sessionId, this.ctx.sessions, binding)
          ) {
            this.retainSession(sessionId);
          }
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
            if (
              this.isWebEnabled() &&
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

      evaluateBindingCompletion(sessionId, binding) {
        if (!binding) return 'waiting';
        if (
          !this.isWebEnabled() ||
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

        const title = resolveSessionTitle(sessionId, this.ctx.sessions);
        const toastText = title
          ? this.t('toast.completed', { title })
          : this.t('toast.completedFallback');

        this.showToast(toastText, 'success', TOAST_HOLD_MS, sessionId);
        this.maybeShowBrowserNotification(title || this.t('toast.completedFallback'), sessionId);
        return 'handled';
      }

      onRunningEnded(sessionId, status) {
        this.cancelPendingCheck(sessionId);

        if (!this.isWebEnabled() || !status || status.completionFailed === true) {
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

      maybeShowBrowserNotification(title, sessionId = null) {
        if (!this.isBrowserNotificationEnabled()) return false;
        const NotificationApi = getNotificationApi();
        if (!NotificationApi || NotificationApi.permission !== 'granted') return false;
        try {
          const notification = new NotificationApi(title, { body: this.t('browser.body') });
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

      async setField(field, value) {
        if (this.mutationState.getSnapshot().busy) return false;
        this.mutationState.update((draft) => { draft.busy = true; });
        let accepted = false;
        try {
          accepted = await this.form.set(field, value);
        } catch {
          accepted = false;
        }
        this.mutationState.update((draft) => { draft.busy = false; });
        if (!accepted) {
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

    function NotificationSettingsRows({
      useSettings,
      useMutation,
      setField,
      requestBrowserPermission,
      t,
    }) {
      const settings = useSettings((value) => value);
      const busy = useMutation((value) => value.busy);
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
      const webEnabled = settings.value?.webEnabled ?? true;
      const browserNotification = settings.value?.browserNotification ?? false;
      const osEnabled = settings.value?.osEnabled ?? true;

      const onToggleWeb = React.useCallback((next) => {
        void setField('webEnabled', next);
      }, [setField]);

      const onToggleBrowser = React.useCallback((next) => {
        if (next && permission === 'default') {
          setRequestingPermission(true);
          void requestBrowserPermission()
            .then((nextPermission) => {
              setPermission(nextPermission);
              if (nextPermission === 'granted') {
                return setField('browserNotification', true);
              }
              return false;
            })
            .finally(() => {
              setRequestingPermission(false);
            });
          return;
        }
        void setField('browserNotification', next);
      }, [permission, requestBrowserPermission, setField]);

      const onToggleOs = React.useCallback((next) => {
        void setField('osEnabled', next);
      }, [setField]);

      const browserUnavailable = permission === 'unsupported' || permission === 'denied';
      const browserCaption =
        permission === 'denied'
          ? t('browser.permissionDenied')
          : permission === 'unsupported'
            ? t('browser.unsupported')
            : null;
      const browserSwitchTitle =
        browserCaption || (!webEnabled ? t('browser.requiresWeb') : undefined);
      const browserChecked = browserNotification === true && permission === 'granted';

      return React.createElement(
        'div',
        { className: CSS.group },
        React.createElement(
          'div',
          { className: CSS.row },
          React.createElement(
            'div',
            { className: CSS.text },
            React.createElement('div', { className: CSS.title }, t('web.title')),
            React.createElement('div', { className: CSS.description }, t('web.description')),
          ),
          React.createElement(
            'div',
            { className: CSS.control },
            React.createElement(Switch, {
              checked: webEnabled === true,
              label: t('web.title'),
              disabled,
              onChange: onToggleWeb,
            }),
          ),
        ),
        React.createElement(
          'div',
          { className: CSS.row },
          React.createElement(
            'div',
            { className: CSS.text },
            React.createElement('div', { className: CSS.title }, t('browser.title')),
            React.createElement('div', { className: CSS.description }, t('browser.description')),
            browserCaption
              ? React.createElement('div', { className: CSS.caption }, browserCaption)
              : null,
          ),
          React.createElement(
            'div',
            { className: CSS.control },
            React.createElement(Switch, {
              checked: browserChecked,
              label: t('browser.title'),
              title: browserSwitchTitle,
              disabled: disabled || requestingPermission || !webEnabled || browserUnavailable,
              onChange: onToggleBrowser,
            }),
          ),
        ),
        React.createElement(
          'div',
          { className: CSS.row },
          React.createElement(
            'div',
            { className: CSS.text },
            React.createElement('div', { className: CSS.title }, t('os.title')),
            React.createElement('div', { className: CSS.description }, t('os.description')),
          ),
          React.createElement(
            'div',
            { className: CSS.control },
            React.createElement(Switch, {
              checked: osEnabled === true,
              label: t('os.title'),
              disabled,
              onChange: onToggleOs,
            }),
          ),
        ),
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
        toastProps.tone = 'success';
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
        setField: (field, value) => controller.setField(field, value),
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
              NotificationSettingsRows,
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
    exports.TaskCompletionController = TaskCompletionController;
    exports.NotificationSettingsRows = NotificationSettingsRows;
    exports.TaskCompletionToast = TaskCompletionToast;
    exports.isOrdinaryRootClientSession = isOrdinaryRootClientSession;
    exports.findLatestTurnEndEvent = findLatestTurnEndEvent;
    exports.isCompletedTurnEndEvent = isCompletedTurnEndEvent;
    exports.getTurnEndIdentity = getTurnEndIdentity;
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () =>
          `.dsh-tcn-group{display:flex;flex-direction:column}` +
          `.dsh-tcn-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}` +
          `.dsh-tcn-row:last-child{border-bottom:none}` +
          `.dsh-tcn-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}` +
          `@media (max-width:767px){.dsh-tcn-text{padding-right:16px}}` +
          `.dsh-tcn-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-tcn-description{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-tcn-caption{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary))}` +
          `.dsh-tcn-control{flex:none;display:inline-flex;align-items:center}`,
      },
    },
  }),
});
