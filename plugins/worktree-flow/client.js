window.__ModuleLoader__.load({
  id: 'dsh-plugin-worktree-flow',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const ReactDOM = (() => {
      try { return require('react-dom'); } catch { return null; }
    })();
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store');
    const {
      Button,
      Checkbox,
      Input,
      Modal,
      Switch,
      Toast,
      Tooltip,
      IconBranchOutlineRegular,
      IconCheckOutlineRegular,
      IconChevronDownOutlineRegular,
      IconCloseOutlineRegular,
      IconFilesDiffOutlineRegular,
      IconPlusOutlineRegular,
      IconWarningTriangleOutlineRegular,
      IconWarningOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client');

    const SETTINGS_NAMESPACE = 'worktree-flow';
    const LOCALE_NAMESPACE = 'worktreeFlow';
    const SHORTCUT_COMMAND_ID = 'worktreeFlow.open';
    const OPEN_EVENT_NAME = 'dsh-worktree-flow:open';
    const API_STATUS_PATH = '/api/worktree-flow/status';
    const API_ACTION_PATH = '/api/worktree-flow/action';
    const CHANGES_PREFIX = 'dsh-resource://forge-changes/';

    const DEFAULT_SHORTCUT_BINDING = Object.freeze({ code: 'KeyT', modifiers: Object.freeze(['primary', 'alt']) });
    const DEFAULT_SHORTCUT_DEFAULTS = Object.freeze({
      'desktop:macos': DEFAULT_SHORTCUT_BINDING,
      'desktop:windows': DEFAULT_SHORTCUT_BINDING,
      'desktop:linux': DEFAULT_SHORTCUT_BINDING,
      'web:macos': DEFAULT_SHORTCUT_BINDING,
      'web:windows': DEFAULT_SHORTCUT_BINDING,
    });
    const SHORTCUT_ALIASES = Object.freeze([
      'worktree',
      'git worktree',
      'switch worktree',
      'finish worktree',
      '工作树',
      '切换工作树',
      '收尾工作树',
    ]);

    const en = {
      'shortcut.open': 'Worktree menu',
      'settings.defaultWorktree.title': 'Use worktree by default for new sessions',
      'settings.defaultWorktree.description': 'Automatically enable an isolated Git worktree for new sessions in Git repositories so the main checkout stays clean. Non-Git workspaces and existing sessions are unaffected.',
      'settings.saveFailed': 'Could not save worktree preference. Please try again.',
      'mode.worktree': 'Worktree',
      'mode.main': 'Main',
      'pill.aria': 'Worktree status: {mode}, branch {branch}',
      'pill.detached': 'detached',
      'pill.clean': 'clean',
      'pill.dirty': '{count} dirty',
      'pill.ahead': '↑{count}',
      'popover.title': 'Git Worktrees',
      'popover.copyPath': 'Copy path',
      'popover.refresh': 'Refresh',
      'popover.runningGuard': 'Session is running. Wait or stop the current turn before switching or creating a worktree.',
      'popover.sectionMain': 'Main checkout',
      'popover.sectionPool': 'Worktrees',
      'popover.emptyPool': 'No isolated worktrees yet.',
      'popover.current': 'Current',
      'popover.linkedSessions': '{count} session(s)',
      'popover.create': 'New worktree',
      'popover.changes': 'View changes',
      'popover.finish': 'Finish / Clean up',
      'popover.switchToMain': 'Return to main checkout',
      'popover.cleanupBtn': 'Remove worktree',
      'dock.mainDirty': 'Main checkout has {count} uncommitted/untracked file(s). They will stay in the main checkout and will not be copied into the new worktree.',
      'dock.dismiss': 'Dismiss',
      'finish.title': 'Finish Worktree',
      'finish.close': 'Close',
      'finish.branch': 'Worktree branch',
      'finish.statusClean': 'Working tree clean',
      'finish.statusDirty': '{staged} staged · {unstaged} modified · {untracked} untracked',
      'finish.ahead': '{count} commit(s) ahead of {base}',
      'finish.mainClean': 'Main checkout ({branch}) is clean',
      'finish.mainDirty': 'Main checkout ({branch}) has {count} uncommitted file(s)',
      'finish.commitSection': 'Commit uncommitted changes',
      'finish.commitPlaceholder': 'Commit message (e.g. feat: implement changes)',
      'finish.commitBtn': 'Commit',
      'finish.handoffSection': 'Hand off to main checkout',
      'finish.modeMerge': 'Merge into {branch}',
      'finish.modeApply': 'Apply patch to {branch}',
      'finish.cleanupAfter': 'Remove worktree after hand-off',
      'finish.deleteBranch': 'Also delete branch {branch}',
      'finish.mergeBtn': 'Merge to {branch}',
      'finish.applyBtn': 'Apply to {branch}',
      'finish.createPrBtn': 'Push & Create PR',
      'finish.cleanupSection': 'Clean up worktree',
      'finish.cleanupWarn': 'This worktree has {dirty} uncommitted file(s) and {ahead} unmerged commit(s). Removing it will discard uncommitted files.',
      'finish.cleanupConfirm': 'I understand and want to remove this worktree',
      'finish.cleanupBtn': 'Remove worktree',
      'finish.conflictTitle': 'Merge conflict — main checkout kept clean (merge aborted)',
      'finish.applyConflictTitle': 'Patch conflict — main checkout kept clean',
      'finish.prPrompt': 'Please push the current worktree branch and create a Pull Request for these changes.',
      'toast.copied': 'Path copied',
      'toast.switched': 'Switched to {branch}',
      'toast.created': 'Created worktree {branch}',
      'toast.committed': 'Committed ({commit})',
      'toast.merged': 'Merged {branch} into main checkout',
      'toast.applied': 'Applied changes to main checkout',
      'toast.cleaned': 'Worktree removed',
      'toast.notGit': 'Current session is not in a Git repository.',
      'toast.actionFailed': 'Worktree action failed: {message}',
      'toolbar.finish': 'Finish worktree',
    };

    const zh = {
      'shortcut.open': '工作树菜单',
      'settings.defaultWorktree.title': '新会话默认使用工作树',
      'settings.defaultWorktree.description': '在 Git 仓库新建对话时自动开启独立工作树，避免直接修改主工作区；非 Git 仓库与已有会话不受影响。',
      'settings.saveFailed': '工作树偏好保存失败，请重试。',
      'mode.worktree': '工作树',
      'mode.main': '主目录',
      'pill.aria': '工作树状态：{mode}，分支 {branch}',
      'pill.detached': '游离 HEAD',
      'pill.clean': '干净',
      'pill.dirty': '{count} 改动',
      'pill.ahead': '↑{count}',
      'popover.title': 'Git 工作树',
      'popover.copyPath': '复制路径',
      'popover.refresh': '刷新',
      'popover.runningGuard': '当前任务正在运行，请等待完成或先停止后再切换/创建工作树。',
      'popover.sectionMain': '主工作区',
      'popover.sectionPool': '独立工作树',
      'popover.emptyPool': '暂无独立工作树。',
      'popover.current': '当前',
      'popover.linkedSessions': '{count} 个会话',
      'popover.create': '新建工作树',
      'popover.changes': '查看变更',
      'popover.finish': '收尾 / 清理',
      'popover.switchToMain': '切回主目录',
      'popover.cleanupBtn': '清理工作树',
      'dock.mainDirty': '主目录有 {count} 处未提交或未跟踪改动，这些改动会保留在主目录中，不会带入新工作树。',
      'dock.dismiss': '知道了',
      'finish.title': '收尾工作树',
      'finish.close': '关闭',
      'finish.branch': '工作树分支',
      'finish.statusClean': '工作树干净',
      'finish.statusDirty': '{staged} 已暂存 · {unstaged} 已修改 · {untracked} 未跟踪',
      'finish.ahead': '领先 {base} {count} 个提交',
      'finish.mainClean': '主目录（{branch}）干净，可安全合回',
      'finish.mainDirty': '主目录（{branch}）有 {count} 处未提交改动，暂不可直接合回',
      'finish.commitSection': '提交当前改动',
      'finish.commitPlaceholder': '输入提交信息（例如 feat: 完成改动）',
      'finish.commitBtn': '提交改动',
      'finish.handoffSection': '合回主工作区',
      'finish.modeMerge': '合并回 {branch}（Merge）',
      'finish.modeApply': '应用补丁到 {branch}（Apply）',
      'finish.cleanupAfter': '合回成功后自动清理工作树',
      'finish.deleteBranch': '同时删除分支 {branch}',
      'finish.mergeBtn': '合并回 {branch}',
      'finish.applyBtn': '应用到 {branch}',
      'finish.createPrBtn': '推送并创建 PR',
      'finish.cleanupSection': '清理工作树',
      'finish.cleanupWarn': '该工作树有 {dirty} 处未提交改动、{ahead} 个未合入提交。删除将丢弃未提交文件。',
      'finish.cleanupConfirm': '我已确认，强制清理该工作树',
      'finish.cleanupBtn': '清理工作树',
      'finish.conflictTitle': '合并冲突 — 已自动执行 merge --abort，主目录未受影响',
      'finish.applyConflictTitle': '补丁应用冲突 — 主目录未受影响',
      'finish.prPrompt': '请将当前工作树分支推送到远端并创建变更请求（PR）。',
      'toast.copied': '已复制路径',
      'toast.switched': '已切换到 {branch}',
      'toast.created': '已创建工作树 {branch}',
      'toast.committed': '已提交（{commit}）',
      'toast.merged': '已将 {branch} 合并回主目录',
      'toast.applied': '已将改动应用到主目录',
      'toast.cleaned': '已清理工作树',
      'toast.notGit': '当前会话不在 Git 仓库中。',
      'toast.actionFailed': '工作树操作失败：{message}',
      'toolbar.finish': '收尾工作树',
    };

    function formatChangesAddress(sessionId) {
      return `${CHANGES_PREFIX}${encodeURIComponent(sessionId)}/local`;
    }

    function readDefaultWorktreeSetting(settingsSnapshot) {
      const val = settingsSnapshot?.value?.defaultWorktree;
      return typeof val === 'boolean' ? val : true;
    }

    function getForgePanelRemote(ctx) {
      try {
        return ctx?.remote?.forgePanel || ctx?.get?.('remote')?.forgePanel || null;
      } catch {
        return null;
      }
    }

    function getCurrentSessionId(ctx) {
      try {
        const ui = ctx?.uiSession?.current?.getSnapshot?.();
        if (typeof ui === 'string' && ui) return ui;
        if (ui?.sessionId) return ui.sessionId;
      } catch { /* ignore */ }
      try {
        const list = ctx?.sessions?.list?.getSnapshot?.();
        return list?.activeId || list?.currentId || list?.selectedId || null;
      } catch {
        return null;
      }
    }

    function isSessionRunning(ctx, sessionId) {
      if (!sessionId) return false;
      try {
        const statusMap = (ctx?.uiSession?.sessionStatus || ctx?.['uiSession:sessionStatus'] || ctx?.['uiSession.sessionStatus'])?.getSnapshot?.();
        if (statusMap && statusMap[sessionId] === 'running') return true;
      } catch { /* ignore */ }
      try {
        const list = ctx?.sessions?.list?.getSnapshot?.();
        if (list?.byId?.[sessionId]?.running) return true;
      } catch { /* ignore */ }
      return false;
    }

    function renderBranchIcon(size = 14) {
      if (typeof IconBranchOutlineRegular === 'function') {
        return React.createElement(IconBranchOutlineRegular, { size });
      }
      return React.createElement('span', { 'aria-hidden': 'true' }, '⎇');
    }

    class WorktreeFlowController {
      constructor(ctx, form, t) {
        this.ctx = ctx;
        this.form = form;
        this.t = t;
        this.forgePanel = null;
        this.statusBySession = new Map();
        this.autoAttempted = new Set();
        this.dismissedDirtyNotice = new Set();
        this.inFlightFetch = new Map();
        this.state = createSnapshotStore({
          popoverSessionId: null,
          popoverAnchorRect: null,
          finishModal: null, // { sessionId, targetWorktreePath? }
          busyAction: null,
          conflictError: null, // { code, conflicts, message }
          toast: null,
          toastSeq: 0,
          dirtyNoticeBySession: {}, // { [sessionId]: count }
          statusVersion: 0,
          savingSetting: false,
        });
      }

      update(patch) {
        const prev = this.state.getSnapshot();
        this.state.set({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) });
      }

      notify(text, tone = 'success') {
        this.update((prev) => ({
          toast: { text, tone },
          toastSeq: prev.toastSeq + 1,
        }));
      }

      dismissToast() {
        this.update({ toast: null });
      }

      getStatus(sessionId) {
        return this.statusBySession.get(sessionId) || null;
      }

      async fetchStatus(sessionId, options = {}) {
        if (!sessionId) return null;
        if (!options.force && this.inFlightFetch.has(sessionId)) {
          return this.inFlightFetch.get(sessionId);
        }
        const task = (async () => {
          try {
            const resp = await fetch(`${API_STATUS_PATH}?sessionId=${encodeURIComponent(sessionId)}`, {
              method: 'GET',
              credentials: 'same-origin',
              headers: { accept: 'application/json' },
            });
            if (!resp.ok) return null;
            const data = await resp.json();
            if (!data?.ok) return null;
            this.statusBySession.set(sessionId, data);
            this.update((prev) => ({ statusVersion: prev.statusVersion + 1 }));
            return data;
          } catch {
            return null;
          } finally {
            this.inFlightFetch.delete(sessionId);
          }
        })();
        this.inFlightFetch.set(sessionId, task);
        return task;
      }

      async postAction(payload) {
        const resp = await fetch(API_ACTION_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
        return data;
      }

      async setDefaultWorktree(enabled) {
        if (this.state.getSnapshot().savingSetting) return false;
        this.update({ savingSetting: true });
        let ok = false;
        try {
          ok = await this.form.set('defaultWorktree', Boolean(enabled));
        } catch { /* ignore */ }
        this.update({ savingSetting: false });
        if (!ok) this.notify(this.t('settings.saveFailed'), 'error');
        return ok;
      }

      setForgePanel(fp) {
        this.forgePanel = fp || null;
      }

      async maybeAutoRequestWorktree(sessionId) {
        if (!sessionId || this.autoAttempted.has(sessionId)) return;
        const enabled = readDefaultWorktreeSetting(this.form.getSnapshot?.());
        if (!enabled) return;

        // Only auto-request for brand-new blank sessions (no turns yet).
        const listSnap = this.ctx?.sessions?.list?.getSnapshot?.();
        const row = listSnap?.byId?.[sessionId];
        if (row) {
          const origin = typeof row.origin === 'string' ? row.origin : row.origin?.kind;
          if (origin === 'subagent' || origin === 'side') {
            this.autoAttempted.add(sessionId);
            return;
          }
          if (row.running || (typeof row.messageCount === 'number' && row.messageCount > 0) || (typeof row.turnCount === 'number' && row.turnCount > 0)) {
            this.autoAttempted.add(sessionId);
            return;
          }
        }

        const status = await this.fetchStatus(sessionId);
        if (!status?.isGit) return;
        // Already inside a worktree -> nothing to auto-request.
        if (status.current && !status.current.isMain) {
          this.autoAttempted.add(sessionId);
          return;
        }

        this.autoAttempted.add(sessionId);
        const fromRef = status.mainBranch ? `refs/heads/${status.mainBranch}` : null;
        let accepted = false;
        const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
        try {
          if (forgePanel && typeof forgePanel.requestWorktree === 'function') {
            const res = await forgePanel.requestWorktree(sessionId, fromRef, null);
            accepted = Boolean(res?.ok);
          } else {
            const res = await this.postAction({ action: 'request', sessionId, from: fromRef });
            accepted = Boolean(res?.ok);
          }
        } catch {
          // Session may already be started or blocked; gracefully ignore.
        }
        if (accepted && status.main?.dirty?.total > 0 && !this.dismissedDirtyNotice.has(sessionId)) {
          this.update((prev) => ({
            dirtyNoticeBySession: {
              ...prev.dirtyNoticeBySession,
              [sessionId]: status.main.dirty.total,
            },
          }));
        }
      }

      dismissDirtyNotice(sessionId) {
        this.dismissedDirtyNotice.add(sessionId);
        this.update((prev) => {
          const next = { ...prev.dirtyNoticeBySession };
          delete next[sessionId];
          return { dirtyNoticeBySession: next };
        });
      }

      openPopover(sessionId, anchorRect = null) {
        if (!sessionId) return;
        const prev = this.state.getSnapshot();
        if (prev.popoverSessionId === sessionId) {
          this.closePopover();
          return;
        }
        this.update({ popoverSessionId: sessionId, popoverAnchorRect: anchorRect });
        void this.fetchStatus(sessionId, { force: true });
      }

      closePopover() {
        if (this.state.getSnapshot().popoverSessionId !== null) {
          this.update({ popoverSessionId: null, popoverAnchorRect: null });
        }
      }

      openFinishModal(sessionId, targetWorktreePath = null) {
        this.closePopover();
        this.update({
          finishModal: { sessionId, targetWorktreePath },
          conflictError: null,
        });
        void this.fetchStatus(sessionId, { force: true });
      }

      closeFinishModal() {
        this.update({ finishModal: null, conflictError: null });
      }

      openChanges(sessionId) {
        this.closePopover();
        this.closeFinishModal();
        try {
          this.ctx?.sidebarRight?.openResourceIn?.(sessionId, formatChangesAddress(sessionId));
        } catch { /* ignore */ }
      }

      triggerCreatePr(sessionId) {
        this.closeFinishModal();
        this.closePopover();
        try {
          const scope = this.ctx?.sessions?.scope?.(sessionId);
          const binding = this.ctx?.sessions?.binding?.(sessionId);
          const conversation = scope?.get?.('conversation');
          if (scope && binding && conversation?.input?.requestDraftInitialization) {
            conversation.input.requestDraftInitialization(binding, {
              prompt: this.t('finish.prPrompt'),
              whenDraftExists: 'append',
            });
            conversation.input.for(scope)?.focus?.();
            return;
          }
        } catch { /* fallback to changes tab */ }
        this.openChanges(sessionId);
      }

      async runSwitch(sessionId, worktree) {
        if (this.state.getSnapshot().busyAction) return;
        this.update({ busyAction: 'switch' });
        try {
          const res = await this.postAction(
            worktree.isMain
              ? { action: 'exit', sessionId }
              : { action: 'enter', sessionId, path: worktree.path, name: worktree.poolName || undefined },
          );
          if (!res.ok) {
            this.notify(this.t('toast.actionFailed', { message: res.error || res.code || 'error' }), 'error');
            return;
          }
          await this.fetchStatus(sessionId, { force: true });
          const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
          void forgePanel?.revisit?.(sessionId);
          this.closePopover();
          this.notify(this.t('toast.switched', { branch: res.branch || worktree.branch || worktree.name }), 'success');
        } finally {
          this.update({ busyAction: null });
        }
      }

      async runCreate(sessionId) {
        if (this.state.getSnapshot().busyAction) return;
        this.update({ busyAction: 'create' });
        try {
          const res = await this.postAction({ action: 'create', sessionId });
          if (!res.ok) {
            this.notify(this.t('toast.actionFailed', { message: res.error || res.code || 'error' }), 'error');
            return;
          }
          await this.fetchStatus(sessionId, { force: true });
          const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
          void forgePanel?.revisit?.(sessionId);
          this.closePopover();
          this.notify(this.t('toast.created', { branch: res.worktree?.branch || 'worktree' }), 'success');
        } finally {
          this.update({ busyAction: null });
        }
      }

      async runCommit(sessionId, message) {
        if (this.state.getSnapshot().busyAction) return { ok: false };
        this.update({ busyAction: 'commit', conflictError: null });
        try {
          const res = await this.postAction({ action: 'commit', sessionId, message });
          if (!res.ok) {
            this.notify(this.t('toast.actionFailed', { message: res.error || res.code || 'error' }), 'error');
            return res;
          }
          await this.fetchStatus(sessionId, { force: true });
          const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
          void forgePanel?.revisit?.(sessionId);
          this.notify(this.t('toast.committed', { commit: res.commit || '' }), 'success');
          return res;
        } finally {
          this.update({ busyAction: null });
        }
      }

      async runMerge(sessionId, opts) {
        if (this.state.getSnapshot().busyAction) return { ok: false };
        this.update({ busyAction: 'merge', conflictError: null });
        try {
          const res = await this.postAction({ action: 'merge', sessionId, ...opts });
          if (!res.ok) {
            if (res.code === 'merge-conflict' || res.code === 'apply-conflict') {
              this.update({
                conflictError: {
                  code: res.code,
                  conflicts: Array.isArray(res.conflicts) ? res.conflicts : [],
                  message: res.error || '',
                },
              });
            } else {
              this.notify(this.t('toast.actionFailed', { message: res.error || res.code || 'error' }), 'error');
            }
            return res;
          }
          await this.fetchStatus(sessionId, { force: true });
          const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
          void forgePanel?.revisit?.(sessionId);
          this.closeFinishModal();
          this.notify(
            opts.mode === 'apply'
              ? this.t('toast.applied')
              : this.t('toast.merged', { branch: res.mergedBranch || '' }),
            'success',
          );
          return res;
        } finally {
          this.update({ busyAction: null });
        }
      }

      async runCleanup(sessionId, opts) {
        if (this.state.getSnapshot().busyAction) return { ok: false };
        this.update({ busyAction: 'cleanup' });
        try {
          const res = await this.postAction({ action: 'cleanup', sessionId, ...opts });
          if (!res.ok) {
            this.notify(this.t('toast.actionFailed', { message: res.error || res.code || 'error' }), 'error');
            return res;
          }
          await this.fetchStatus(sessionId, { force: true });
          const forgePanel = this.forgePanel || getForgePanelRemote(this.ctx);
          void forgePanel?.revisit?.(sessionId);
          this.closeFinishModal();
          this.closePopover();
          this.notify(this.t('toast.cleaned'), 'success');
          return res;
        } finally {
          this.update({ busyAction: null });
        }
      }

      toggleFromShortcut() {
        const sessionId = getCurrentSessionId(this.ctx);
        if (!sessionId) return;
        const cached = this.getStatus(sessionId);
        if (cached && !cached.isGit) {
          this.notify(this.t('toast.notGit'), 'error');
          return;
        }
        const anchorEl = globalThis.document?.querySelector?.(`[data-worktree-flow-pill="${sessionId}"]`);
        const rect = anchorEl?.getBoundingClientRect?.() || null;
        this.openPopover(sessionId, rect);
      }
    }

    function createShortcutCommand(controller, t) {
      return {
        id: SHORTCUT_COMMAND_ID,
        label: () => t('shortcut.open'),
        aliases: SHORTCUT_ALIASES,
        defaults: DEFAULT_SHORTCUT_DEFAULTS,
        regions: ['page', 'editable', 'terminal'],
        modals: ['sidebar'],
        resolve: ({ modal }) => {
          if (modal !== null && modal !== 'sidebar') {
            return { status: 'blocked', reason: 'modal' };
          }
          return {
            status: 'handled',
            run: () => {
              controller.toggleFromShortcut();
            },
          };
        },
      };
    }

    // --- UI Components ---

    function DefaultWorktreeSettingsRow({ useSettings, useStateSnap, setDefaultWorktree, t }) {
      const settings = useSettings((v) => v);
      const saving = useStateSnap((v) => v.savingSetting);
      const checked = readDefaultWorktreeSetting(settings);
      const disabled = saving || settings.status !== 'ready' || !settings.writable;

      return React.createElement(
        'div',
        { className: 'dsh-wf-setting-row', 'data-worktree-flow-setting': '' },
        React.createElement(
          'div',
          { className: 'dsh-wf-setting-text' },
          React.createElement('div', { className: 'dsh-wf-setting-title' }, t('settings.defaultWorktree.title')),
          React.createElement('div', { className: 'dsh-wf-setting-desc' }, t('settings.defaultWorktree.description')),
        ),
        React.createElement(Switch, {
          checked,
          disabled,
          label: t('settings.defaultWorktree.title'),
          onChange: (next) => { void setDefaultWorktree(next); },
        }),
      );
    }

    function WorktreeHeaderPill({ sessionId, controller, useFlow, useSessionStatus, t }) {
      const flow = useFlow((v) => v);
      const sessionStatus = useSessionStatus ? useSessionStatus((v) => v?.[sessionId]) : null;
      const btnRef = React.useRef(null);

      React.useEffect(() => {
        if (!sessionId) return;
        void controller.fetchStatus(sessionId);
        void controller.maybeAutoRequestWorktree(sessionId);
      }, [sessionId]);

      // Refresh status when session transitions from running to idle
      const prevStatusRef = React.useRef(sessionStatus);
      React.useEffect(() => {
        if (prevStatusRef.current === 'running' && sessionStatus !== 'running') {
          void controller.fetchStatus(sessionId, { force: true });
        }
        prevStatusRef.current = sessionStatus;
      }, [sessionId, sessionStatus]);

      const status = controller.getStatus(sessionId);
      if (!status?.isGit || !status.current) return null;

      const cur = status.current;
      const isWorktree = !cur.isMain;
      const branchLabel = cur.branch || cur.head || t('pill.detached');
      const dirtyTotal = cur.dirty?.total || 0;
      const ahead = cur.ahead || 0;
      const isOpen = flow.popoverSessionId === sessionId;
      const modeText = isWorktree ? t('mode.worktree') : t('mode.main');

      return React.createElement(
        'button',
        {
          ref: btnRef,
          type: 'button',
          className: `dsh-wf-pill${isWorktree ? ' is-worktree' : ''}${isOpen ? ' is-open' : ''}`,
          'data-worktree-flow-pill': sessionId,
          'data-worktree-mode': isWorktree ? 'worktree' : 'main',
          'aria-haspopup': 'dialog',
          'aria-expanded': isOpen,
          'aria-label': t('pill.aria', { mode: modeText, branch: branchLabel }),
          onClick: () => {
            const rect = btnRef.current?.getBoundingClientRect?.() || null;
            controller.openPopover(sessionId, rect);
          },
        },
        React.createElement('span', { className: 'dsh-wf-pill-icon' }, renderBranchIcon(13)),
        isWorktree
          ? React.createElement('span', { className: 'dsh-wf-pill-mode' }, t('mode.worktree'))
          : null,
        React.createElement('span', { className: 'dsh-wf-pill-branch' }, branchLabel),
        dirtyTotal > 0
          ? React.createElement('span', { className: 'dsh-wf-pill-badge is-dirty' }, `${dirtyTotal}M`)
          : null,
        ahead > 0
          ? React.createElement('span', { className: 'dsh-wf-pill-badge is-ahead' }, t('pill.ahead', { count: ahead }))
          : null,
        typeof IconChevronDownOutlineRegular === 'function'
          ? React.createElement(IconChevronDownOutlineRegular, { size: 11, className: 'dsh-wf-pill-chevron' })
          : null,
      );
    }

    function DirtyMainDockNotice({ sessionId, controller, useFlow, t }) {
      const count = useFlow((v) => v.dirtyNoticeBySession?.[sessionId] || 0);
      React.useEffect(() => {
        if (!sessionId) return;
        void controller.fetchStatus(sessionId);
        void controller.maybeAutoRequestWorktree(sessionId);
      }, [sessionId]);
      if (!count) return null;

      return React.createElement(
        'div',
        { className: 'dsh-wf-dock-notice', role: 'status', 'data-worktree-flow-dirty-notice': sessionId },
        React.createElement(
          'span',
          { className: 'dsh-wf-dock-icon' },
          typeof IconWarningTriangleOutlineRegular === 'function'
            ? React.createElement(IconWarningTriangleOutlineRegular, { size: 14 })
            : '!',
        ),
        React.createElement('span', { className: 'dsh-wf-dock-text' }, t('dock.mainDirty', { count })),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-wf-dock-dismiss',
            onClick: () => controller.dismissDirtyNotice(sessionId),
          },
          t('dock.dismiss'),
        ),
      );
    }

    function ChangesToolbarFinishButton({ target, controller, t }) {
      const sessionId = target?.sessionId;
      const status = sessionId ? controller.getStatus(sessionId) : null;
      if (!sessionId || !status?.isGit || !status.current || status.current.isMain) return null;

      return React.createElement(
        Tooltip,
        { label: t('toolbar.finish'), side: 'bottom', portal: true },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-wf-toolbar-btn',
            'aria-label': t('toolbar.finish'),
            'data-worktree-flow-toolbar-finish': '',
            onClick: () => controller.openFinishModal(sessionId),
          },
          renderBranchIcon(14),
        ),
      );
    }

    function WorktreePopover({ sessionId, anchorRect, controller, busyAction, t }) {
      const status = controller.getStatus(sessionId);
      const popRef = React.useRef(null);

      React.useEffect(() => {
        const onKeyDown = (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            controller.closePopover();
          }
        };
        const onPointerDown = (e) => {
          if (popRef.current && !popRef.current.contains(e.target)) {
            const pill = globalThis.document?.querySelector?.(`[data-worktree-flow-pill="${sessionId}"]`);
            if (pill && pill.contains(e.target)) return;
            controller.closePopover();
          }
        };
        globalThis.document?.addEventListener?.('keydown', onKeyDown, true);
        globalThis.document?.addEventListener?.('mousedown', onPointerDown, true);
        return () => {
          globalThis.document?.removeEventListener?.('keydown', onKeyDown, true);
          globalThis.document?.removeEventListener?.('mousedown', onPointerDown, true);
        };
      }, [sessionId, controller]);

      if (!status?.isGit) return null;

      const running = Boolean(status.session?.running) || isSessionRunning(controller.ctx, sessionId);
      const cur = status.current;
      const main = status.main;
      const poolList = (status.worktrees || []).filter((w) => !w.isMain);

      const style = {};
      if (anchorRect && typeof globalThis.window !== 'undefined') {
        const top = Math.min(anchorRect.bottom + 6, globalThis.window.innerHeight - 360);
        const right = Math.max(12, globalThis.window.innerWidth - anchorRect.right);
        style.top = `${Math.max(48, top)}px`;
        style.right = `${right}px`;
      } else {
        style.top = '52px';
        style.right = '24px';
      }

      const renderRow = (wt) => {
        const label = wt.branch || wt.head || wt.name;
        const dirtyTotal = wt.dirty?.total || 0;
        const disabled = running || Boolean(busyAction) || wt.isCurrent;
        return React.createElement(
          'div',
          {
            key: wt.path,
            className: `dsh-wf-wt-row${wt.isCurrent ? ' is-current' : ''}`,
            'data-worktree-row': wt.isMain ? 'main' : wt.name,
          },
          React.createElement(
            'button',
            {
              type: 'button',
              className: 'dsh-wf-wt-main-btn',
              disabled,
              onClick: () => { void controller.runSwitch(sessionId, wt); },
            },
            React.createElement(
              'span',
              { className: 'dsh-wf-wt-check' },
              wt.isCurrent && typeof IconCheckOutlineRegular === 'function'
                ? React.createElement(IconCheckOutlineRegular, { size: 13 })
                : null,
            ),
            React.createElement(
              'span',
              { className: 'dsh-wf-wt-info' },
              React.createElement(
                'span',
                { className: 'dsh-wf-wt-name-line' },
                React.createElement('span', { className: 'dsh-wf-wt-branch' }, label),
                wt.isCurrent ? React.createElement('span', { className: 'dsh-wf-tag is-current' }, t('popover.current')) : null,
              ),
              React.createElement(
                'span',
                { className: 'dsh-wf-wt-meta' },
                dirtyTotal > 0 ? t('pill.dirty', { count: dirtyTotal }) : t('pill.clean'),
                wt.ahead > 0 ? ` · ${t('pill.ahead', { count: wt.ahead })}` : '',
                wt.linkedSessions?.length ? ` · ${t('popover.linkedSessions', { count: wt.linkedSessions.length })}` : '',
              ),
            ),
          ),
          !wt.isMain && wt.inPool
            ? React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'dsh-wf-wt-trash',
                  title: t('popover.cleanupBtn'),
                  'aria-label': t('popover.cleanupBtn'),
                  'data-worktree-cleanup-trigger': wt.name,
                  disabled: running || Boolean(busyAction),
                  onClick: (e) => {
                    e.stopPropagation();
                    controller.openFinishModal(sessionId, wt.path);
                  },
                },
                typeof IconCloseOutlineRegular === 'function'
                  ? React.createElement(IconCloseOutlineRegular, { size: 12 })
                  : '×',
              )
            : null,
        );
      };

      const content = React.createElement(
        'div',
        {
          ref: popRef,
          className: 'dsh-wf-popover',
          style,
          role: 'dialog',
          'aria-label': t('popover.title'),
          'data-worktree-flow-popover': '',
        },
        React.createElement(
          'div',
          { className: 'dsh-wf-pop-header' },
          React.createElement('span', { className: 'dsh-wf-pop-title' }, t('popover.title')),
          React.createElement(
            'div',
            { className: 'dsh-wf-pop-header-actions' },
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-wf-link-btn',
                onClick: () => {
                  void navigator.clipboard?.writeText?.(cur.path).then(() => {
                    controller.notify(t('toast.copied'), 'success');
                  });
                },
              },
              t('popover.copyPath'),
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-wf-link-btn',
                onClick: () => { void controller.fetchStatus(sessionId, { force: true }); },
              },
              t('popover.refresh'),
            ),
          ),
        ),
        running
          ? React.createElement(
              'div',
              { className: 'dsh-wf-guard-banner', role: 'alert', 'data-worktree-running-guard': '' },
              t('popover.runningGuard'),
            )
          : null,
        React.createElement('div', { className: 'dsh-wf-section-label' }, t('popover.sectionMain')),
        main ? renderRow(main) : null,
        React.createElement('div', { className: 'dsh-wf-section-label' }, t('popover.sectionPool')),
        poolList.length === 0
          ? React.createElement('div', { className: 'dsh-wf-empty' }, t('popover.emptyPool'))
          : React.createElement('div', { className: 'dsh-wf-wt-list' }, poolList.map(renderRow)),
        React.createElement(
          'div',
          { className: 'dsh-wf-pop-footer' },
          React.createElement(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              disabled: running || Boolean(busyAction),
              'data-worktree-action': 'create',
              onClick: () => { void controller.runCreate(sessionId); },
            },
            typeof IconPlusOutlineRegular === 'function' ? React.createElement(IconPlusOutlineRegular, { size: 12 }) : '+',
            ' ',
            t('popover.create'),
          ),
          React.createElement(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              'data-worktree-action': 'changes',
              onClick: () => controller.openChanges(sessionId),
            },
            typeof IconFilesDiffOutlineRegular === 'function' ? React.createElement(IconFilesDiffOutlineRegular, { size: 12 }) : null,
            ' ',
            t('popover.changes'),
          ),
          !cur.isMain
            ? React.createElement(
                Button,
                {
                  variant: 'primary',
                  size: 'sm',
                  disabled: running || Boolean(busyAction),
                  'data-worktree-action': 'finish',
                  onClick: () => controller.openFinishModal(sessionId),
                },
                t('popover.finish'),
              )
            : null,
        ),
      );

      if (ReactDOM?.createPortal && globalThis.document?.body) {
        return ReactDOM.createPortal(content, globalThis.document.body);
      }
      return content;
    }

    function FinishWorktreeModal({ sessionId, targetWorktreePath, controller, busyAction, conflictError, t }) {
      const status = controller.getStatus(sessionId);
      const [commitMsg, setCommitMsg] = React.useState('');
      const [mode, setMode] = React.useState('merge');
      const [cleanupAfter, setCleanupAfter] = React.useState(true);
      const [deleteBranch, setDeleteBranch] = React.useState(true);
      const [confirmForce, setConfirmForce] = React.useState(false);

      if (!status?.isGit) return null;

      const target = (targetWorktreePath
        ? status.worktrees?.find((w) => w.path === targetWorktreePath)
        : status.current) || status.current;

      if (!target || target.isMain) return null;

      const main = status.main;
      const mainBranch = status.mainBranch || 'main';
      const wtBranch = target.branch || target.head || target.name;
      const dirty = target.dirty || { staged: 0, unstaged: 0, untracked: 0, total: 0 };
      const ahead = target.ahead || 0;
      const mainDirtyTotal = main?.dirty?.total || 0;
      const isCurrentWt = target.isCurrent;
      const needsConfirm = dirty.total > 0 || ahead > 0;
      const busy = Boolean(busyAction);

      return React.createElement(
        Modal,
        {
          open: true,
          onClose: () => controller.closeFinishModal(),
          title: t('finish.title'),
          closeLabel: t('finish.close'),
        },
        React.createElement(
          'div',
          { className: 'dsh-wf-modal-body', 'data-worktree-flow-finish-modal': '' },
          // Summary box
          React.createElement(
            'div',
            { className: 'dsh-wf-summary-card' },
            React.createElement(
              'div',
              { className: 'dsh-wf-summary-row' },
              React.createElement('strong', null, wtBranch),
              React.createElement('span', { className: 'dsh-wf-summary-muted' },
                dirty.total > 0
                  ? t('finish.statusDirty', dirty)
                  : t('finish.statusClean'),
              ),
            ),
            ahead > 0
              ? React.createElement('div', { className: 'dsh-wf-summary-sub' }, t('finish.ahead', { count: ahead, base: mainBranch }))
              : null,
            React.createElement(
              'div',
              { className: `dsh-wf-main-status${mainDirtyTotal > 0 ? ' is-dirty' : ' is-clean'}`, 'data-worktree-main-status': mainDirtyTotal > 0 ? 'dirty' : 'clean' },
              mainDirtyTotal > 0
                ? t('finish.mainDirty', { branch: mainBranch, count: mainDirtyTotal })
                : t('finish.mainClean', { branch: mainBranch }),
            ),
          ),

          // Conflict alert if any
          conflictError
            ? React.createElement(
                'div',
                { className: 'dsh-wf-conflict-box', role: 'alert', 'data-worktree-conflict-box': '' },
                React.createElement(
                  'div',
                  { className: 'dsh-wf-conflict-title' },
                  conflictError.code === 'apply-conflict' ? t('finish.applyConflictTitle') : t('finish.conflictTitle'),
                ),
                conflictError.conflicts?.length
                  ? React.createElement(
                      'ul',
                      { className: 'dsh-wf-conflict-list' },
                      conflictError.conflicts.map((f) => React.createElement('li', { key: f }, f)),
                    )
                  : React.createElement('div', { className: 'dsh-wf-conflict-msg' }, conflictError.message),
              )
            : null,

          // Commit section (only for current worktree when dirty)
          isCurrentWt && dirty.total > 0
            ? React.createElement(
                'div',
                { className: 'dsh-wf-section' },
                React.createElement('div', { className: 'dsh-wf-section-heading' }, t('finish.commitSection')),
                React.createElement(
                  'div',
                  { className: 'dsh-wf-commit-row' },
                  React.createElement(Input, {
                    value: commitMsg,
                    placeholder: t('finish.commitPlaceholder'),
                    'data-worktree-commit-input': '',
                    onChange: (e) => setCommitMsg(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === 'Enter' && !e.nativeEvent?.isComposing && commitMsg.trim() && !busy) {
                        e.preventDefault();
                        void controller.runCommit(sessionId, commitMsg).then((r) => {
                          if (r?.ok) setCommitMsg('');
                        });
                      }
                    },
                  }),
                  React.createElement(
                    Button,
                    {
                      variant: 'outline',
                      size: 'sm',
                      disabled: busy || !commitMsg.trim(),
                      'data-worktree-commit-btn': '',
                      onClick: () => {
                        void controller.runCommit(sessionId, commitMsg).then((r) => {
                          if (r?.ok) setCommitMsg('');
                        });
                      },
                    },
                    t('finish.commitBtn'),
                  ),
                ),
              )
            : null,

          // Hand-off section (merge / apply / PR)
          isCurrentWt
            ? React.createElement(
                'div',
                { className: 'dsh-wf-section' },
                React.createElement('div', { className: 'dsh-wf-section-heading' }, t('finish.handoffSection')),
                React.createElement(
                  'div',
                  { className: 'dsh-wf-mode-tabs' },
                  React.createElement(
                    'button',
                    {
                      type: 'button',
                      className: `dsh-wf-mode-tab${mode === 'merge' ? ' is-active' : ''}`,
                      onClick: () => setMode('merge'),
                    },
                    t('finish.modeMerge', { branch: mainBranch }),
                  ),
                  React.createElement(
                    'button',
                    {
                      type: 'button',
                      className: `dsh-wf-mode-tab${mode === 'apply' ? ' is-active' : ''}`,
                      onClick: () => setMode('apply'),
                    },
                    t('finish.modeApply', { branch: mainBranch }),
                  ),
                ),
                React.createElement(Checkbox, {
                  checked: cleanupAfter,
                  label: t('finish.cleanupAfter'),
                  onChange: setCleanupAfter,
                }),
                cleanupAfter
                  ? React.createElement(Checkbox, {
                      checked: deleteBranch,
                      label: t('finish.deleteBranch', { branch: wtBranch }),
                      onChange: setDeleteBranch,
                    })
                  : null,
                React.createElement(
                  'div',
                  { className: 'dsh-wf-action-row' },
                  React.createElement(
                    Button,
                    {
                      variant: 'primary',
                      size: 'sm',
                      disabled: busy || mainDirtyTotal > 0 || (mode === 'merge' && dirty.total > 0 && !commitMsg.trim()),
                      'data-worktree-merge-btn': '',
                      onClick: () => {
                        void controller.runMerge(sessionId, {
                          mode,
                          targetBranch: mainBranch,
                          commitMessage: commitMsg.trim() || undefined,
                          cleanup: cleanupAfter,
                          deleteBranch: cleanupAfter && deleteBranch,
                        });
                      },
                    },
                    mode === 'apply'
                      ? t('finish.applyBtn', { branch: mainBranch })
                      : t('finish.mergeBtn', { branch: mainBranch }),
                  ),
                  React.createElement(
                    Button,
                    {
                      variant: 'outline',
                      size: 'sm',
                      disabled: busy,
                      'data-worktree-pr-btn': '',
                      onClick: () => controller.triggerCreatePr(sessionId),
                    },
                    t('finish.createPrBtn'),
                  ),
                ),
              )
            : null,

          // Cleanup section
          React.createElement(
            'div',
            { className: 'dsh-wf-section dsh-wf-danger-section' },
            React.createElement('div', { className: 'dsh-wf-section-heading' }, t('finish.cleanupSection')),
            needsConfirm
              ? React.createElement(
                  'div',
                  { className: 'dsh-wf-warn-text', 'data-worktree-cleanup-warn': '' },
                  t('finish.cleanupWarn', { dirty: dirty.total, ahead }),
                )
              : null,
            needsConfirm
              ? React.createElement(Checkbox, {
                  checked: confirmForce,
                  label: t('finish.cleanupConfirm'),
                  'data-worktree-cleanup-confirm': '',
                  onChange: setConfirmForce,
                })
              : null,
            React.createElement(Checkbox, {
              checked: deleteBranch,
              label: t('finish.deleteBranch', { branch: wtBranch }),
              onChange: setDeleteBranch,
            }),
            React.createElement(
              'div',
              { className: 'dsh-wf-action-row' },
              React.createElement(
                Button,
                {
                  variant: 'outline',
                  size: 'sm',
                  disabled: busy || (needsConfirm && !confirmForce),
                  'data-worktree-cleanup-btn': '',
                  onClick: () => {
                    void controller.runCleanup(sessionId, {
                      worktreePath: target.path,
                      force: needsConfirm ? confirmForce : false,
                      deleteBranch,
                    });
                  },
                },
                t('finish.cleanupBtn'),
              ),
            ),
          ),
        ),
      );
    }

    function WorktreeFlowOverlay({ controller, useFlow, t }) {
      const flow = useFlow((v) => v);
      return React.createElement(
        React.Fragment,
        null,
        flow.popoverSessionId
          ? React.createElement(WorktreePopover, {
              sessionId: flow.popoverSessionId,
              anchorRect: flow.popoverAnchorRect,
              controller,
              busyAction: flow.busyAction,
              t,
            })
          : null,
        flow.finishModal
          ? React.createElement(FinishWorktreeModal, {
              sessionId: flow.finishModal.sessionId,
              targetWorktreePath: flow.finishModal.targetWorktreePath,
              controller,
              busyAction: flow.busyAction,
              conflictError: flow.conflictError,
              t,
            })
          : null,
        flow.toast && typeof Toast === 'function'
          ? React.createElement(Toast, {
              key: flow.toastSeq,
              text: flow.toast.text,
              tone: flow.toast.tone === 'success' ? 'success' : undefined,
              icon: flow.toast.tone !== 'success' && typeof IconWarningOutlineRegular === 'function'
                ? React.createElement(IconWarningOutlineRegular)
                : undefined,
              onDone: () => controller.dismissToast(),
            })
          : null,
      );
    }

    const inject = ['slots', 'locale', 'configForms', 'shortcuts', 'sessions', 'uiSession', 'uiSession:sessionStatus', 'sidebarRight'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), 'worktree-flow: locales');
      const t = ctx.locale.bind(LOCALE_NAMESPACE);
      const form = ctx.configForms.get(SETTINGS_NAMESPACE);
      const controller = new WorktreeFlowController(ctx, form, t);

      // Soft-inject official forgePanel remote when forge-bundle is active
      if (typeof ctx.inject === 'function') {
        ctx.inject(['remote:forgePanel'], (child) => {
          controller.setForgePanel(child.remote?.forgePanel || null);
          const curId = getCurrentSessionId(ctx);
          if (curId) void controller.maybeAutoRequestWorktree(curId);
          return () => { controller.setForgePanel(null); };
        });
      }

      // Listen for cross-plugin open event (e.g. from command-palette)
      ctx.effect(() => {
        const onOpen = () => controller.toggleFromShortcut();
        globalThis.window?.addEventListener?.(OPEN_EVENT_NAME, onOpen);
        return () => {
          globalThis.window?.removeEventListener?.(OPEN_EVENT_NAME, onOpen);
        };
      }, 'worktree-flow: custom event');

      // Settings row in General settings
      ctx.effect(() => ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: SETTINGS_NAMESPACE,
          order: 60,
          locale: LOCALE_NAMESPACE,
          inject: () => ({
            hooks: { settings: form, stateSnap: controller.state },
            setDefaultWorktree: (v) => controller.setDefaultWorktree(v),
          }),
        }, DefaultWorktreeSettingsRow)),
      ), 'worktree-flow: general settings');

      // Header utility pill (active sessions)
      ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: `${SETTINGS_NAMESPACE}.pill`,
        order: 15,
        locale: LOCALE_NAMESPACE,
        inject: (sessionId) => ({
          sessionId,
          controller,
          hooks: {
            flow: controller.state,
            ...((ctx.uiSession?.sessionStatus || ctx['uiSession:sessionStatus']) ? { sessionStatus: ctx.uiSession?.sessionStatus || ctx['uiSession:sessionStatus'] } : {}),
          },
        }),
      }, WorktreeHeaderPill)), 'worktree-flow: header pill');

      // Hero option pill (blank new sessions where header.utilities is hidden by DSH)
      ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
        name: 'conversation.hero.options',
        id: `${SETTINGS_NAMESPACE}.hero-pill`,
        order: 20,
        locale: LOCALE_NAMESPACE,
        inject: (sessionId) => ({
          sessionId,
          controller,
          hooks: {
            flow: controller.state,
            ...((ctx.uiSession?.sessionStatus || ctx['uiSession:sessionStatus']) ? { sessionStatus: ctx.uiSession?.sessionStatus || ctx['uiSession:sessionStatus'] } : {}),
          },
        }),
      }, WorktreeHeaderPill)), 'worktree-flow: hero pill');

      // One-time dirty main checkout notice above composer
      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: `${SETTINGS_NAMESPACE}.dirty-notice`,
        order: 6,
        locale: LOCALE_NAMESPACE,
        inject: (sessionId) => ({
          sessionId,
          controller,
          hooks: { flow: controller.state },
        }),
      }, DirtyMainDockNotice)), 'worktree-flow: dirty notice');

      // Optional compact button in official ChangesTab toolbar
      ctx.effect(() => ctx.slots.inject('forge.changes.toolbar', () => ctx.slots.register({
        name: 'forge.changes.toolbar',
        id: `${SETTINGS_NAMESPACE}.finish`,
        order: 90,
        locale: LOCALE_NAMESPACE,
        inject: () => ({ controller }),
      }, ChangesToolbarFinishButton)), 'worktree-flow: changes toolbar');

      // Shell overlay (Popover + Finish Modal + Toast) + Native Shortcut
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => {
        const disposeShortcut = ctx.shortcuts.register(createShortcutCommand(controller, t));
        const disposeSlot = ctx.slots.register({
          name: 'shell.overlay',
          id: SETTINGS_NAMESPACE,
          locale: LOCALE_NAMESPACE,
          inject: () => ({
            controller,
            hooks: { flow: controller.state },
          }),
        }, WorktreeFlowOverlay);
        return () => {
          disposeSlot();
          disposeShortcut();
        };
      }), 'worktree-flow: shell overlay');
    }

    Object.assign(exports, {
      inject,
      apply,
      SETTINGS_NAMESPACE,
      LOCALE_NAMESPACE,
      SHORTCUT_COMMAND_ID,
      OPEN_EVENT_NAME,
      DEFAULT_SHORTCUT_BINDING,
      DEFAULT_SHORTCUT_DEFAULTS,
      en,
      zh,
      formatChangesAddress,
      readDefaultWorktreeSetting,
      WorktreeFlowController,
      createShortcutCommand,
      DefaultWorktreeSettingsRow,
      WorktreeHeaderPill,
      DirtyMainDockNotice,
      WorktreePopover,
      FinishWorktreeModal,
      WorktreeFlowOverlay,
    });
    return module.exports;
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () =>
          `.dsh-wf-setting-row{display:flex;align-items:center;gap:8px;padding:16px 0}` +
          `.dsh-wf-setting-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px}` +
          `.dsh-wf-setting-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-wf-setting-desc{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-wf-pill{display:inline-flex;align-items:center;gap:5px;height:28px;max-width:240px;padding:0 9px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.22));border-radius:999px;background:var(--dsw-alias-bg-module-platform,transparent);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}` +
          `.dsh-wf-pill.is-worktree{border-color:var(--dsw-alias-accent-primary,#3b82f6);background:color-mix(in srgb,var(--dsw-alias-accent-primary,#3b82f6) 10%,transparent)}` +
          `.dsh-wf-pill:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}` +
          `.dsh-wf-pill-icon{display:inline-flex;align-items:center;flex:none;opacity:.85}` +
          `.dsh-wf-pill-mode{font-size:10px;font-weight:600;padding:1px 5px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-accent-primary,#3b82f6) 18%,transparent);color:var(--dsw-alias-accent-primary,#3b82f6);flex:none}` +
          `.dsh-wf-pill-branch{overflow:hidden;text-overflow:ellipsis;max-width:120px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}` +
          `.dsh-wf-pill-badge{font-size:11px;font-weight:500;flex:none}` +
          `.dsh-wf-pill-badge.is-dirty{color:var(--dsw-alias-status-warning,#d97706)}` +
          `.dsh-wf-pill-badge.is-ahead{color:var(--dsw-alias-accent-primary,#3b82f6)}` +
          `.dsh-wf-pill-chevron{flex:none;opacity:.65}` +
          `.dsh-wf-dock-notice{display:flex;align-items:center;gap:8px;margin:0 0 8px;padding:8px 12px;border-radius:var(--dsw-radius-md,8px);background:color-mix(in srgb,var(--dsw-alias-status-warning,#d97706) 10%,var(--dsw-alias-bg-module-platform,#fff));border:1px solid color-mix(in srgb,var(--dsw-alias-status-warning,#d97706) 30%,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-wf-dock-icon{display:inline-flex;color:var(--dsw-alias-status-warning,#d97706);flex:none}` +
          `.dsh-wf-dock-text{flex:1;min-width:0}` +
          `.dsh-wf-dock-dismiss{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;padding:2px 6px;border-radius:4px;flex:none}` +
          `.dsh-wf-dock-dismiss:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}` +
          `.dsh-wf-popover{position:fixed;z-index:1200;width:320px;max-width:calc(100vw - 24px);padding:10px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-popover,var(--dsw-alias-bg-module-platform,#fff));border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.22));box-shadow:0 12px 32px rgba(0,0,0,.18);display:flex;flex-direction:column;gap:8px;color:var(--dsw-alias-label-primary)}` +
          `.dsh-wf-pop-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 4px}` +
          `.dsh-wf-pop-title{font-size:13px;font-weight:600}` +
          `.dsh-wf-pop-header-actions{display:flex;gap:8px}` +
          `.dsh-wf-link-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;padding:2px 4px;border-radius:4px}` +
          `.dsh-wf-link-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}` +
          `.dsh-wf-guard-banner{padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-status-warning,#d97706) 12%,transparent);color:var(--dsw-alias-status-warning,#d97706);font-size:12px;line-height:17px}` +
          `.dsh-wf-section-label{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary);padding:2px 4px 0}` +
          `.dsh-wf-wt-list{display:flex;flex-direction:column;gap:2px;max-height:200px;overflow-y:auto}` +
          `.dsh-wf-wt-row{display:flex;align-items:center;gap:4px;border-radius:8px}` +
          `.dsh-wf-wt-row.is-current{background:color-mix(in srgb,var(--dsw-alias-accent-primary,#3b82f6) 10%,transparent)}` +
          `.dsh-wf-wt-main-btn{flex:1;min-width:0;display:flex;align-items:center;gap:6px;padding:6px 8px;border:none;border-radius:8px;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer}` +
          `.dsh-wf-wt-main-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}` +
          `.dsh-wf-wt-main-btn:disabled{cursor:default;opacity:.85}` +
          `.dsh-wf-wt-check{width:14px;display:inline-flex;justify-content:center;flex:none;color:var(--dsw-alias-accent-primary,#3b82f6)}` +
          `.dsh-wf-wt-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}` +
          `.dsh-wf-wt-name-line{display:flex;align-items:center;gap:6px;min-width:0}` +
          `.dsh-wf-wt-branch{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}` +
          `.dsh-wf-tag{font-size:10px;padding:1px 5px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.15));color:var(--dsw-alias-label-secondary);flex:none}` +
          `.dsh-wf-wt-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
          `.dsh-wf-wt-trash{width:24px;height:24px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:none;margin-right:4px}` +
          `.dsh-wf-wt-trash:hover:not(:disabled){color:var(--dsw-alias-status-danger,#dc2626);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}` +
          `.dsh-wf-wt-trash:disabled{opacity:.4;cursor:not-allowed}` +
          `.dsh-wf-empty{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:4px 8px}` +
          `.dsh-wf-pop-footer{display:flex;flex-wrap:wrap;gap:6px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.16))}` +
          `.dsh-wf-modal-body{display:flex;flex-direction:column;gap:14px;min-width:420px;max-width:520px}` +
          `.dsh-wf-summary-card{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(128,128,128,.08));display:flex;flex-direction:column;gap:4px}` +
          `.dsh-wf-summary-row{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px}` +
          `.dsh-wf-summary-muted{font-size:12px;color:var(--dsw-alias-label-secondary)}` +
          `.dsh-wf-summary-sub{font-size:12px;color:var(--dsw-alias-label-tertiary)}` +
          `.dsh-wf-main-status{font-size:12px;margin-top:2px}` +
          `.dsh-wf-main-status.is-clean{color:var(--dsw-alias-status-success,#16a34a)}` +
          `.dsh-wf-main-status.is-dirty{color:var(--dsw-alias-status-warning,#d97706)}` +
          `.dsh-wf-conflict-box{padding:10px 12px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-status-danger,#dc2626) 10%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-status-danger,#dc2626) 35%,transparent);color:var(--dsw-alias-status-danger,#dc2626);font-size:12px}` +
          `.dsh-wf-conflict-title{font-weight:600;margin-bottom:4px}` +
          `.dsh-wf-conflict-list{margin:0;padding-left:18px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}` +
          `.dsh-wf-section{display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.16))}` +
          `.dsh-wf-section-heading{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}` +
          `.dsh-wf-commit-row{display:flex;gap:8px;align-items:center}` +
          `.dsh-wf-mode-tabs{display:flex;gap:6px}` +
          `.dsh-wf-mode-tab{flex:1;padding:6px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.22));background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}` +
          `.dsh-wf-mode-tab.is-active{border-color:var(--dsw-alias-accent-primary,#3b82f6);color:var(--dsw-alias-accent-primary,#3b82f6);background:color-mix(in srgb,var(--dsw-alias-accent-primary,#3b82f6) 10%,transparent)}` +
          `.dsh-wf-action-row{display:flex;gap:8px;align-items:center;margin-top:2px}` +
          `.dsh-wf-warn-text{font-size:12px;color:var(--dsw-alias-status-warning,#d97706);line-height:18px}` +
          `.dsh-wf-toolbar-btn{width:28px;height:28px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}` +
          `.dsh-wf-toolbar-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary)}`,
      },
    },
  }),
});
