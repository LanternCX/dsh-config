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
    const API_DIFF_PATH = '/api/worktree-flow/diff';
    const API_ACTION_PATH = '/api/worktree-flow/action';
    const CHANGES_TAB_ID = 'dsh-plugin-worktree-flow/changes';
    const CHANGES_KIND = 'worktree-flow-changes';
    const CHANGES_PREFIX = 'dsh-resource://worktree-flow-changes/';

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
      'changes',
      'working tree diff',
      '工作树',
      '切换工作树',
      '工作区变更',
    ]);

    const en = {
      'shortcut.open': 'Worktree menu',
      'settings.defaultWorktree.title': 'Use worktree by default for new sessions',
      'settings.defaultWorktree.description': 'Start new Git sessions in an isolated worktree by default. Non-Git workspaces and existing sessions are unaffected.',
      'settings.saveFailed': 'Could not save worktree preference.',
      'dock.local': 'Local',
      'dock.worktree': 'Worktree',
      'dock.detached': 'detached',
      'dock.changes': 'Changes',
      'dock.changesDirty': '{count} uncommitted',
      'dock.compareMain': '↑{ahead} vs {base}',
      'dock.compareMainBoth': '↑{ahead} ↓{behind} vs {base}',
      'dock.compareMainBehind': '↓{behind} vs {base}',
      'dock.ariaLocation': 'Workspace environment: {mode}, branch {branch}',
      'dock.ariaChanges': 'View uncommitted working-tree changes',
      'dock.ariaCompare': 'Compare branch commits with {base}',
      'menu.title': 'Worktrees',
      'menu.copyPath': 'Copy path',
      'menu.refresh': 'Refresh',
      'menu.runningGuard': 'Wait for the current response to finish before switching or creating a worktree.',
      'menu.sectionLocal': 'Local checkout',
      'menu.sectionWorktrees': 'Worktrees',
      'menu.emptyPool': 'No worktrees yet',
      'menu.current': 'Current',
      'menu.dirtyCount': '{count} uncommitted',
      'menu.aheadCount': '↑{count}',
      'menu.linkedSessions': '{count} chat(s)',
      'menu.newWorktree': 'New worktree',
      'menu.changes': 'Uncommitted changes',
      'menu.handoff': 'Bring changes back',
      'menu.returnLocal': 'Switch to local checkout',
      'menu.remove': 'Delete worktree',
      'changes.tabTitle': 'Changes',
      'changes.loading': 'Loading diff…',
      'changes.refresh': 'Refresh',
      'changes.handoff': 'Bring changes back',
      'changes.groupWorking': 'Working tree',
      'changes.groupBranch': 'Branch compare',
      'changes.scope.uncommitted': 'Uncommitted',
      'changes.scope.unstaged': 'Unstaged',
      'changes.scope.staged': 'Staged',
      'changes.scope.branch': 'Compare {base}',
      'changes.scopeHint.uncommitted': 'Working tree vs HEAD (staged, unstaged, untracked)',
      'changes.scopeHint.unstaged': 'Working tree vs index (unstaged & untracked)',
      'changes.scopeHint.staged': 'Staged index vs HEAD',
      'changes.scopeHint.branch': 'Committed changes on {branch} since {base}',
      'changes.empty.uncommitted': 'No uncommitted changes in this working tree.',
      'changes.empty.unstaged': 'No unstaged or untracked changes.',
      'changes.empty.staged': 'No staged changes.',
      'changes.empty.branch': 'No committed differences from {base}.',
      'changes.branchUnavailable': 'Branch comparison is only available on a worktree branch.',
      'changes.binary': 'Binary file',
      'changes.oversized': 'File too large to preview',
      'changes.special': 'Special file (not previewed)',
      'changes.symlink': 'Symbolic link',
      'changes.truncated': 'Some untracked files were omitted.',
      'changes.commitsTitle': 'Commits ({count})',
      'changes.filesSummary': '{count} file(s)',
      'handoff.title': 'Bring changes back',
      'handoff.close': 'Close',
      'handoff.branch': 'Worktree branch',
      'handoff.workingClean': 'Working tree clean',
      'handoff.workingDirty': 'Working tree: {staged} staged · {unstaged} unstaged · {untracked} untracked',
      'handoff.branchAhead': 'Branch: ↑{ahead} ahead · ↓{behind} behind {base}',
      'handoff.mainClean': 'Local checkout ({branch}) is clean',
      'handoff.mainDirty': 'Local checkout ({branch}) has {count} uncommitted file(s) — stash or commit them first',
      'handoff.commitSection': 'Commit working-tree changes',
      'handoff.commitPlaceholder': 'Commit message',
      'handoff.commitBtn': 'Commit',
      'handoff.applySection': 'Hand off to local checkout',
      'handoff.modeMerge': 'Merge into {branch}',
      'handoff.modeApply': 'Apply patch to {branch}',
      'handoff.cleanupAfter': 'Delete worktree after hand-off',
      'handoff.deleteBranch': 'Also delete branch {branch}',
      'handoff.mergeBtn': 'Merge into {branch}',
      'handoff.applyBtn': 'Apply to {branch}',
      'handoff.createPrBtn': 'Push & Create PR',
      'handoff.cleanupSection': 'Delete worktree',
      'handoff.cleanupWarn': 'This worktree has {dirty} uncommitted file(s) and {ahead} unmerged commit(s). Deleting it discards uncommitted files.',
      'handoff.cleanupConfirm': 'Confirm deleting this worktree',
      'handoff.cleanupBtn': 'Delete worktree',
      'handoff.conflictTitle': 'Merge conflict — local checkout kept clean (merge aborted)',
      'handoff.applyConflictTitle': 'Patch conflict — local checkout kept clean',
      'handoff.prPrompt': 'Please push the current worktree branch and create a Pull Request for these changes.',
      'toast.copied': 'Path copied',
      'toast.switched': 'Switched to {branch}',
      'toast.created': 'Created worktree {branch}',
      'toast.committed': 'Committed ({commit})',
      'toast.merged': 'Merged {branch} into local checkout',
      'toast.applied': 'Applied changes to local checkout',
      'toast.cleaned': 'Worktree deleted',
      'toast.notGit': 'Current session is not in a Git repository.',
      'toast.actionFailed': 'Worktree action failed: {message}',
    };

    const zh = {
      'shortcut.open': '工作树菜单',
      'settings.defaultWorktree.title': '新会话默认使用工作树',
      'settings.defaultWorktree.description': '在 Git 仓库新建对话时默认开启独立工作树；非 Git 仓库与已有会话不受影响。',
      'settings.saveFailed': '工作树偏好保存失败。',
      'dock.local': '本地',
      'dock.worktree': '工作树',
      'dock.detached': '游离 HEAD',
      'dock.changes': '变更',
      'dock.changesDirty': '{count} 处未提交',
      'dock.compareMain': '领先 {base} {ahead}',
      'dock.compareMainBoth': '↑{ahead} ↓{behind} 对比 {base}',
      'dock.compareMainBehind': '落后 {base} {behind}',
      'dock.ariaLocation': '工作区环境：{mode}，分支 {branch}',
      'dock.ariaChanges': '查看当前工作区未提交变更',
      'dock.ariaCompare': '查看分支提交与 {base} 的对比',
      'menu.title': 'Git 工作树',
      'menu.copyPath': '复制路径',
      'menu.refresh': '刷新',
      'menu.runningGuard': '当前回复正在运行，请等待完成后再切换或新建工作树。',
      'menu.sectionLocal': '本地主目录',
      'menu.sectionWorktrees': '独立工作树',
      'menu.emptyPool': '暂无独立工作树',
      'menu.current': '当前',
      'menu.dirtyCount': '{count} 未提交',
      'menu.aheadCount': '↑{count}',
      'menu.linkedSessions': '{count} 个会话',
      'menu.newWorktree': '新建工作树',
      'menu.changes': '未提交变更',
      'menu.handoff': '合回主目录',
      'menu.returnLocal': '切回本地主目录',
      'menu.remove': '删除工作树',
      'changes.tabTitle': '变更',
      'changes.loading': '正在加载变更…',
      'changes.refresh': '刷新',
      'changes.handoff': '合回主目录',
      'changes.groupWorking': '工作区改动',
      'changes.groupBranch': '分支对比',
      'changes.scope.uncommitted': '未提交',
      'changes.scope.unstaged': '未暂存',
      'changes.scope.staged': '已暂存',
      'changes.scope.branch': '对比 {base}',
      'changes.scopeHint.uncommitted': '当前工作区相对 HEAD（已暂存 + 未暂存 + 未跟踪）',
      'changes.scopeHint.unstaged': '工作区相对暂存区（未暂存 + 未跟踪）',
      'changes.scopeHint.staged': '暂存区相对 HEAD',
      'changes.scopeHint.branch': '分支 {branch} 相对 {base} 的已提交差异',
      'changes.empty.uncommitted': '当前工作区没有未提交的改动。',
      'changes.empty.unstaged': '没有未暂存或未跟踪的改动。',
      'changes.empty.staged': '没有已暂存的改动。',
      'changes.empty.branch': '当前分支与 {base} 没有已提交差异。',
      'changes.branchUnavailable': '仅在独立工作树分支上提供分支对比。',
      'changes.binary': '二进制文件',
      'changes.oversized': '文件过大，暂不预览',
      'changes.special': '特殊文件，暂不预览',
      'changes.symlink': '符号链接',
      'changes.truncated': '部分未跟踪文件已省略。',
      'changes.commitsTitle': '分支提交（{count}）',
      'changes.filesSummary': '{count} 个文件',
      'handoff.title': '合回主目录',
      'handoff.close': '关闭',
      'handoff.branch': '工作树分支',
      'handoff.workingClean': '工作区干净',
      'handoff.workingDirty': '工作区：{staged} 已暂存 · {unstaged} 未暂存 · {untracked} 未跟踪',
      'handoff.branchAhead': '分支对比：领先 {base} {ahead} 个提交 · 落后 {behind} 个提交',
      'handoff.mainClean': '本地主目录（{branch}）干净，可安全合回',
      'handoff.mainDirty': '本地主目录（{branch}）有 {count} 处未提交改动，请先提交或暂存',
      'handoff.commitSection': '提交工作区改动',
      'handoff.commitPlaceholder': '输入提交信息',
      'handoff.commitBtn': '提交',
      'handoff.applySection': '合回本地主目录',
      'handoff.modeMerge': '合并到 {branch}',
      'handoff.modeApply': '以补丁应用到 {branch}',
      'handoff.cleanupAfter': '合回后删除该工作树',
      'handoff.deleteBranch': '同时删除分支 {branch}',
      'handoff.mergeBtn': '合并到 {branch}',
      'handoff.applyBtn': '应用到 {branch}',
      'handoff.createPrBtn': '推送并创建 PR',
      'handoff.cleanupSection': '删除工作树',
      'handoff.cleanupWarn': '该工作树还有 {dirty} 处未提交改动和 {ahead} 个未合并提交，删除将丢弃未提交文件。',
      'handoff.cleanupConfirm': '确认删除此工作树',
      'handoff.cleanupBtn': '删除工作树',
      'handoff.conflictTitle': '合并发生冲突 — 本地主目录已自动回滚保持干净',
      'handoff.applyConflictTitle': '补丁应用冲突 — 本地主目录已保持干净',
      'handoff.prPrompt': '请将当前工作树分支推送到远端，并为这些改动创建 Pull Request。',
      'toast.copied': '已复制路径',
      'toast.switched': '已切换到 {branch}',
      'toast.created': '已创建工作树 {branch}',
      'toast.committed': '已提交（{commit}）',
      'toast.merged': '已将 {branch} 合并到本地主目录',
      'toast.applied': '已将改动应用到本地主目录',
      'toast.cleaned': '已删除工作树',
      'toast.notGit': '当前会话不在 Git 仓库中。',
      'toast.actionFailed': '工作树操作失败：{message}',
    };

    function formatChangesAddress(sessionId) {
      return `${CHANGES_PREFIX}${encodeURIComponent(sessionId)}`;
    }

    function parseChangesAddress(address) {
      if (typeof address !== 'string' || !address.startsWith(CHANGES_PREFIX)) return null;
      const raw = address.slice(CHANGES_PREFIX.length);
      if (!raw) return null;
      try {
        return decodeURIComponent(raw);
      } catch {
        return null;
      }
    }

    function getSessionCwd(ctx, sessionId) {
      try {
        const snap = ctx?.sessions?.get?.(sessionId)?.getSnapshot?.();
        return snap?.workingDirectory || snap?.cwd || snap?.header?.cwd || '';
      } catch {
        return '';
      }
    }

    function isSessionBlank(ctx, sessionId) {
      try {
        const snap = ctx?.sessions?.get?.(sessionId)?.getSnapshot?.();
        if (!snap) return false;
        if (typeof snap.empty === 'boolean') return snap.empty;
        if (typeof snap.hasMessages === 'boolean') return !snap.hasMessages;
        if (Array.isArray(snap.events)) return snap.events.length === 0;
        if (typeof snap.lastSeq === 'number') return snap.lastSeq <= 1;
        return false;
      } catch {
        return false;
      }
    }

    function isSessionRunning(ctx, sessionId) {
      try {
        const snap = ctx?.uiSession?.sessionStatus?.for?.(sessionId)?.getSnapshot?.();
        if (snap && typeof snap.status === 'string') return snap.status !== 'idle';
        if (snap && typeof snap.running === 'boolean') return snap.running;
      } catch { /* ignore */ }
      return false;
    }

    function copyTextToClipboard(text) {
      if (!text) return Promise.resolve(false);
      if (navigator?.clipboard?.writeText) {
        return navigator.clipboard.writeText(text).then(() => true, () => false);
      }
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(el);
        return Promise.resolve(ok);
      } catch {
        return Promise.resolve(false);
      }
    }

    function createWorktreeController(ctx, t) {
      const store = createSnapshotStore({
        bySession: {},
        diffBySession: {},
        scopeBySession: {},
        menuSessionId: null,
        handoffSessionId: null,
        busy: false,
        toast: null,
      });

      function setState(updater) {
        const prev = store.getSnapshot();
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (typeof store.set === 'function') store.set(next);
        else if (typeof store.setState === 'function') store.setState(next);
      }

      const autoRequested = new Set();
      let toastTimer = null;

      function getDefaultWorktreeSetting() {
        try {
          const val = ctx?.configForms?.get?.(SETTINGS_NAMESPACE)?.getSnapshot?.()?.values?.defaultWorktree;
          if (typeof val === 'boolean') return val;
        } catch { /* ignore */ }
        return true;
      }

      function showToast(text, tone = 'success') {
        if (toastTimer) clearTimeout(toastTimer);
        setState((prev) => ({ ...prev, toast: { text, tone, id: Date.now() } }));
        toastTimer = setTimeout(() => {
          setState((prev) => ({ ...prev, toast: null }));
        }, 3200);
      }

      async function fetchStatus(sessionId, { force = false } = {}) {
        if (!sessionId) return null;
        const current = store.getSnapshot().bySession[sessionId];
        if (!force && current?.loading) return current.data;

        setState((prev) => ({
          ...prev,
          bySession: {
            ...prev.bySession,
            [sessionId]: { ...(prev.bySession[sessionId] || {}), loading: true, error: null },
          },
        }));

        try {
          const cwd = getSessionCwd(ctx, sessionId);
          const qs = new URLSearchParams({ sessionId });
          if (cwd) qs.set('cwd', cwd);
          const resp = await fetch(`${API_STATUS_PATH}?${qs.toString()}`, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          });
          const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
          if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
          }
          setState((prev) => ({
            ...prev,
            bySession: {
              ...prev.bySession,
              [sessionId]: { loading: false, error: null, data, updatedAt: Date.now() },
            },
          }));
          void maybeAutoRequestWorktree(sessionId, data);
          return data;
        } catch (err) {
          setState((prev) => ({
            ...prev,
            bySession: {
              ...prev.bySession,
              [sessionId]: {
                ...(prev.bySession[sessionId] || {}),
                loading: false,
                error: err?.message || 'status-failed',
              },
            },
          }));
          return null;
        }
      }

      async function fetchDiff(sessionId, scope) {
        if (!sessionId) return null;
        const resolvedScope = scope || store.getSnapshot().scopeBySession[sessionId] || 'uncommitted';
        setState((prev) => ({
          ...prev,
          scopeBySession: { ...prev.scopeBySession, [sessionId]: resolvedScope },
          diffBySession: {
            ...prev.diffBySession,
            [sessionId]: {
              ...(prev.diffBySession[sessionId] || {}),
              scope: resolvedScope,
              loading: true,
              error: null,
            },
          },
        }));

        try {
          const cwd = getSessionCwd(ctx, sessionId);
          const qs = new URLSearchParams({ sessionId, scope: resolvedScope });
          if (cwd) qs.set('cwd', cwd);
          const resp = await fetch(`${API_DIFF_PATH}?${qs.toString()}`, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          });
          const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
          if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
          }
          setState((prev) => ({
            ...prev,
            diffBySession: {
              ...prev.diffBySession,
              [sessionId]: { scope: resolvedScope, loading: false, error: null, data, updatedAt: Date.now() },
            },
          }));
          return data;
        } catch (err) {
          setState((prev) => ({
            ...prev,
            diffBySession: {
              ...prev.diffBySession,
              [sessionId]: {
                ...(prev.diffBySession[sessionId] || {}),
                scope: resolvedScope,
                loading: false,
                error: err?.message || 'diff-failed',
              },
            },
          }));
          return null;
        }
      }

      async function runAction(sessionId, action, payload = {}) {
        setState((prev) => ({ ...prev, busy: true }));
        try {
          const resp = await fetch(API_ACTION_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action, sessionId, ...payload }),
          });
          const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
          if (!resp.ok || !data?.ok) {
            return { ok: false, ...data, error: data?.error || `HTTP ${resp.status}` };
          }
          await fetchStatus(sessionId, { force: true });
          const openDiff = store.getSnapshot().diffBySession[sessionId];
          if (openDiff?.data) {
            void fetchDiff(sessionId, openDiff.scope);
          }
          return data;
        } catch (err) {
          return { ok: false, error: err?.message || 'network-error' };
        } finally {
          setState((prev) => ({ ...prev, busy: false }));
        }
      }

      async function maybeAutoRequestWorktree(sessionId, statusData) {
        if (!sessionId || autoRequested.has(sessionId)) return;
        if (!getDefaultWorktreeSetting()) return;
        if (!statusData?.isGit || !statusData?.current?.isMain) return;
        if (statusData.forgeRequested) {
          autoRequested.add(sessionId);
          return;
        }
        if (!isSessionBlank(ctx, sessionId)) return;
        autoRequested.add(sessionId);
        try {
          await fetch(API_ACTION_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ action: 'request', sessionId }),
          });
        } catch { /* ignore */ }
      }

      function openChanges(sessionId, scope = 'uncommitted') {
        if (!sessionId) return;
        setState((prev) => ({
          ...prev,
          menuSessionId: null,
          scopeBySession: { ...prev.scopeBySession, [sessionId]: scope },
        }));
        void fetchDiff(sessionId, scope);
        try {
          ctx?.sidebarRight?.openResourceIn?.(sessionId, formatChangesAddress(sessionId));
        } catch { /* ignore */ }
      }

      function openHandoff(sessionId) {
        if (!sessionId) return;
        setState((prev) => ({ ...prev, menuSessionId: null, handoffSessionId: sessionId }));
        void fetchStatus(sessionId, { force: true });
      }

      function fillPrDraft(sessionId) {
        try {
          const conversation = ctx?.get?.('conversation') ?? ctx?.conversation;
          const prompt = t('handoff.prPrompt');
          const scope = ctx?.sessions?.scope?.(sessionId);
          if (conversation?.input?.for && scope) {
            const handle = conversation.input.for(scope);
            if (handle?.setText) {
              handle.setText(prompt);
              handle.focus?.();
              return true;
            }
          }
          if (conversation?.input?.requestDraftInitialization) {
            conversation.input.requestDraftInitialization({ sessionId }, { text: prompt });
            return true;
          }
        } catch { /* ignore */ }
        void copyTextToClipboard(t('handoff.prPrompt'));
        showToast(t('toast.copied'));
        return false;
      }

      return {
        store,
        t,
        fetchStatus,
        fetchDiff,
        runAction,
        showToast,
        openChanges,
        openHandoff,
        fillPrDraft,
        toggleMenu(sessionId) {
          setState((prev) => {
            const next = prev.menuSessionId === sessionId ? null : sessionId;
            if (next) void fetchStatus(next, { force: true });
            return { ...prev, menuSessionId: next };
          });
        },
        closeMenu() {
          setState((prev) => (prev.menuSessionId ? { ...prev, menuSessionId: null } : prev));
        },
        closeHandoff() {
          setState((prev) => (prev.handoffSessionId ? { ...prev, handoffSessionId: null } : prev));
        },
      };
    }

    function useStore(store, selector) {
      return React.useSyncExternalStore(
        store.subscribe,
        () => selector(store.getSnapshot()),
        () => selector(store.getSnapshot()),
      );
    }

    // --- Settings item (General settings) ---

    function WorktreeDefaultSetting({ t }) {
      const form = React.useContext(FormContext);
      const [saving, setSaving] = React.useState(false);
      const [error, setError] = React.useState(null);
      const [checked, setChecked] = React.useState(() => {
        try {
          const v = form?.getSnapshot?.()?.values?.defaultWorktree;
          return typeof v === 'boolean' ? v : true;
        } catch {
          return true;
        }
      });

      React.useEffect(() => {
        if (!form?.subscribe) return undefined;
        return form.subscribe(() => {
          const v = form.getSnapshot?.()?.values?.defaultWorktree;
          if (typeof v === 'boolean') setChecked(v);
        });
      }, [form]);

      const onChange = async (nextVal) => {
        setChecked(nextVal);
        setSaving(true);
        setError(null);
        try {
          if (typeof form?.setField === 'function') form.setField('defaultWorktree', nextVal);
          if (typeof form?.save === 'function') await form.save();
        } catch {
          setChecked(!nextVal);
          setError(t('settings.saveFailed'));
        } finally {
          setSaving(false);
        }
      };

      return React.createElement(
        'div',
        { className: 'dsh-wf-setting-row', 'data-worktree-flow-setting': '' },
        React.createElement(
          'div',
          { className: 'dsh-wf-setting-copy' },
          React.createElement('div', { className: 'dsh-wf-setting-title' }, t('settings.defaultWorktree.title')),
          React.createElement('div', { className: 'dsh-wf-setting-desc' }, t('settings.defaultWorktree.description')),
          error ? React.createElement('div', { className: 'dsh-wf-setting-err' }, error) : null,
        ),
        React.createElement(Switch, { checked, disabled: saving, onChange }),
      );
    }

    const FormContext = React.createContext(null);

    // --- Composer Footer Dock (Codex-aligned placement below composer card) ---

    function createComposerDockComponent(controller, ctx) {
      return function WorktreeComposerDock(props) {
        const sessionId = props.sessionId;
        const t = props.t || controller.t;
        const anchorRef = React.useRef(null);
        const entry = useStore(controller.store, (s) => s.bySession[sessionId]);
        const menuOpen = useStore(controller.store, (s) => s.menuSessionId === sessionId);
        const busy = useStore(controller.store, (s) => s.busy);

        React.useEffect(() => {
          if (!sessionId) return undefined;
          void controller.fetchStatus(sessionId);
          const onFocus = () => { void controller.fetchStatus(sessionId); };
          const onOpen = (ev) => {
            if (!ev?.detail?.sessionId || ev.detail.sessionId === sessionId) {
              controller.toggleMenu(sessionId);
            }
          };
          window.addEventListener('focus', onFocus);
          window.addEventListener(OPEN_EVENT_NAME, onOpen);
          return () => {
            window.removeEventListener('focus', onFocus);
            window.removeEventListener(OPEN_EVENT_NAME, onOpen);
          };
        }, [sessionId]);

        const data = entry?.data;
        if (!data || !data.isGit) return null;

        const current = data.current || data.main;
        const isMain = Boolean(current?.isMain);
        const branchLabel = current?.branch || (current?.detached ? `${t('dock.detached')} ${current.head || ''}`.trim() : 'HEAD');
        const modeLabel = isMain ? t('dock.local') : t('dock.worktree');
        const dirtyTotal = current?.dirty?.total || 0;
        const ahead = current?.ahead || 0;
        const behind = current?.behind || 0;
        const mainBranch = data.mainBranch || 'main';
        const showBranchCompare = !isMain && (ahead > 0 || behind > 0);
        const compareLabel = ahead > 0 && behind > 0
          ? t('dock.compareMainBoth', { ahead, behind, base: mainBranch })
          : ahead > 0
            ? t('dock.compareMain', { ahead, base: mainBranch })
            : t('dock.compareMainBehind', { behind, base: mainBranch });

        return React.createElement(
          'div',
          { className: 'dsh-wf-dock', 'data-worktree-flow-dock': sessionId },
          React.createElement(
            'button',
            {
              ref: anchorRef,
              type: 'button',
              className: `dsh-wf-dock-btn ${isMain ? '' : 'is-worktree'}`,
              'aria-label': t('dock.ariaLocation', { mode: modeLabel, branch: branchLabel }),
              'aria-expanded': menuOpen,
              'data-worktree-flow-trigger': '',
              disabled: busy,
              onClick: () => controller.toggleMenu(sessionId),
            },
            React.createElement(IconBranchOutlineRegular, { size: 13 }),
            React.createElement('span', { className: 'dsh-wf-dock-mode' }, modeLabel),
            React.createElement('span', { className: 'dsh-wf-dock-sep' }, '·'),
            React.createElement('span', { className: 'dsh-wf-dock-branch' }, branchLabel),
            React.createElement(IconChevronDownOutlineRegular, { size: 11 }),
          ),
          React.createElement('span', { className: 'dsh-wf-dock-divider', 'aria-hidden': true }),
          React.createElement(
            'button',
            {
              type: 'button',
              className: `dsh-wf-dock-btn ${dirtyTotal > 0 ? 'is-dirty' : ''}`,
              'aria-label': t('dock.ariaChanges'),
              'data-worktree-flow-changes-trigger': '',
              onClick: () => controller.openChanges(sessionId, 'uncommitted'),
            },
            React.createElement(IconFilesDiffOutlineRegular, { size: 13 }),
            React.createElement(
              'span',
              null,
              dirtyTotal > 0 ? t('dock.changesDirty', { count: dirtyTotal }) : t('dock.changes'),
            ),
          ),
          showBranchCompare
            ? React.createElement(
                React.Fragment,
                null,
                React.createElement('span', { className: 'dsh-wf-dock-divider', 'aria-hidden': true }),
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-wf-dock-btn is-ahead',
                    'aria-label': t('dock.ariaCompare', { base: mainBranch }),
                    'data-worktree-flow-compare-trigger': '',
                    onClick: () => controller.openChanges(sessionId, 'branch'),
                  },
                  compareLabel,
                ),
              )
            : null,
          menuOpen
            ? React.createElement(WorktreeMenuPopover, {
                anchorRef,
                sessionId,
                data,
                controller,
                ctx,
                t,
              })
            : null,
        );
      };
    }

    // --- Portaled Upward-Opening Codex-style Menu ---

    function WorktreeMenuPopover({ anchorRef, sessionId, data, controller, ctx, t }) {
      const popRef = React.useRef(null);
      const [pos, setPos] = React.useState({ left: 16, bottom: 56 });
      const busy = useStore(controller.store, (s) => s.busy);
      const running = Boolean(data.running) || isSessionRunning(ctx, sessionId);

      React.useLayoutEffect(() => {
        const update = () => {
          const rect = anchorRef.current?.getBoundingClientRect?.();
          if (!rect) return;
          const width = 320;
          const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
          const bottom = Math.max(12, window.innerHeight - rect.top + 8);
          setPos({ left, bottom });
        };
        update();
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
      }, [anchorRef]);

      React.useEffect(() => {
        const onDown = (ev) => {
          if (popRef.current?.contains(ev.target)) return;
          if (anchorRef.current?.contains(ev.target)) return;
          controller.closeMenu();
        };
        const onKey = (ev) => {
          if (ev.key === 'Escape') controller.closeMenu();
        };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
          document.removeEventListener('mousedown', onDown);
          document.removeEventListener('keydown', onKey);
        };
      }, [anchorRef, controller]);

      const current = data.current || data.main;
      const poolWorktrees = (data.worktrees || []).filter((w) => !w.isMain);

      const handleSwitch = async (wt) => {
        if (running || busy || wt.isCurrent) return;
        const res = await controller.runAction(sessionId, 'enter', { path: wt.path, name: wt.poolName || '' });
        if (res.ok) {
          controller.closeMenu();
          controller.showToast(t('toast.switched', { branch: wt.branch || wt.name }));
        } else {
          controller.showToast(t('toast.actionFailed', { message: res.error || res.code || '' }), 'error');
        }
      };

      const handleCreate = async () => {
        if (running || busy) return;
        const res = await controller.runAction(sessionId, 'create', {});
        if (res.ok) {
          controller.closeMenu();
          controller.showToast(t('toast.created', { branch: res.worktree?.branch || '' }));
        } else {
          controller.showToast(t('toast.actionFailed', { message: res.error || res.code || '' }), 'error');
        }
      };

      const renderRow = (wt) => {
        const label = wt.branch || (wt.detached ? `${t('dock.detached')} ${wt.head || ''}`.trim() : wt.name);
        const dirtyTotal = wt.dirty?.total || 0;
        const ahead = wt.ahead || 0;
        const linked = wt.linkedSessions?.length || 0;
        return React.createElement(
          'button',
          {
            key: wt.path,
            type: 'button',
            className: `dsh-wf-menu-row ${wt.isCurrent ? 'is-current' : ''}`,
            disabled: running || busy || wt.isCurrent,
            'data-worktree-flow-item': wt.isMain ? 'main' : (wt.branch || wt.name),
            onClick: () => handleSwitch(wt),
          },
          React.createElement(
            'span',
            { className: 'dsh-wf-menu-row-main' },
            React.createElement(
              'span',
              { className: 'dsh-wf-menu-check' },
              wt.isCurrent ? React.createElement(IconCheckOutlineRegular, { size: 13 }) : null,
            ),
            React.createElement('span', { className: 'dsh-wf-menu-branch' }, label),
          ),
          React.createElement(
            'span',
            { className: 'dsh-wf-menu-badges' },
            dirtyTotal > 0 ? React.createElement('span', { className: 'dsh-wf-badge is-dirty' }, t('menu.dirtyCount', { count: dirtyTotal })) : null,
            !wt.isMain && ahead > 0 ? React.createElement('span', { className: 'dsh-wf-badge is-ahead' }, t('menu.aheadCount', { count: ahead })) : null,
            linked > 1 ? React.createElement('span', { className: 'dsh-wf-badge' }, t('menu.linkedSessions', { count: linked })) : null,
          ),
        );
      };

      const content = React.createElement(
        'div',
        {
          ref: popRef,
          className: 'dsh-wf-menu',
          role: 'dialog',
          'aria-label': t('menu.title'),
          'data-worktree-flow-menu': '',
          style: { left: `${pos.left}px`, bottom: `${pos.bottom}px` },
        },
        React.createElement(
          'div',
          { className: 'dsh-wf-menu-header' },
          React.createElement('span', { className: 'dsh-wf-menu-title' }, t('menu.title')),
          React.createElement(
            'div',
            { className: 'dsh-wf-menu-header-actions' },
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-wf-link-btn',
                onClick: async () => {
                  const ok = await copyTextToClipboard(current?.path || '');
                  if (ok) controller.showToast(t('toast.copied'));
                },
              },
              t('menu.copyPath'),
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'dsh-wf-link-btn',
                onClick: () => void controller.fetchStatus(sessionId, { force: true }),
              },
              t('menu.refresh'),
            ),
          ),
        ),
        running
          ? React.createElement(
              'div',
              { className: 'dsh-wf-menu-guard', role: 'status' },
              React.createElement(IconWarningOutlineRegular, { size: 14 }),
              React.createElement('span', null, t('menu.runningGuard')),
            )
          : null,
        React.createElement('div', { className: 'dsh-wf-menu-section' }, t('menu.sectionLocal')),
        data.main ? renderRow(data.main) : null,
        React.createElement('div', { className: 'dsh-wf-menu-section' }, t('menu.sectionWorktrees')),
        poolWorktrees.length > 0
          ? poolWorktrees.map(renderRow)
          : React.createElement('div', { className: 'dsh-wf-menu-empty' }, t('menu.emptyPool')),
        React.createElement(
          'div',
          { className: 'dsh-wf-menu-footer' },
          React.createElement(
            Button,
            {
              size: 'sm',
              variant: 'outline',
              disabled: running || busy || !data.hasWorktreeService,
              'data-worktree-flow-create': '',
              onClick: handleCreate,
            },
            React.createElement(IconPlusOutlineRegular, { size: 13 }),
            ' ',
            t('menu.newWorktree'),
          ),
          React.createElement(
            Button,
            {
              size: 'sm',
              variant: 'outline',
              'data-worktree-flow-menu-changes': '',
              onClick: () => controller.openChanges(sessionId, 'uncommitted'),
            },
            t('menu.changes'),
          ),
          !current?.isMain
            ? React.createElement(
                Button,
                {
                  size: 'sm',
                  variant: 'primary',
                  disabled: running || busy,
                  'data-worktree-flow-handoff': '',
                  onClick: () => controller.openHandoff(sessionId),
                },
                t('menu.handoff'),
              )
            : null,
        ),
      );

      return ReactDOM?.createPortal ? ReactDOM.createPortal(content, document.body) : content;
    }

    // --- Right-Sidebar Changes Tab (Working-tree diff separated from Branch compare) ---

    function ChangesTabTitle({ t }) {
      return React.createElement(
        React.Fragment,
        null,
        React.createElement('span', { className: 'dsh-wf-tab-icon' }, React.createElement(IconFilesDiffOutlineRegular, { size: 15 })),
        React.createElement('span', null, t('changes.tabTitle')),
      );
    }

    function DiffFileCard({ file, t }) {
      const [collapsed, setCollapsed] = React.useState(false);
      const lines = React.useMemo(() => (file.patch ? file.patch.split('\n') : []), [file.patch]);

      return React.createElement(
        'div',
        { className: 'dsh-wf-diff-card', 'data-worktree-flow-diff-file': file.path, 'data-status': file.status },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-wf-diff-file-head',
            onClick: () => setCollapsed((v) => !v),
          },
          React.createElement('span', { className: `dsh-wf-status-badge status-${file.status}` }, file.status),
          React.createElement(
            'span',
            { className: 'dsh-wf-diff-path', title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path },
            file.oldPath ? `${file.oldPath} → ${file.path}` : file.path,
          ),
          React.createElement(
            'span',
            { className: 'dsh-wf-diff-counts' },
            file.additions > 0 ? React.createElement('span', { className: 'is-add' }, `+${file.additions}`) : null,
            file.deletions > 0 ? React.createElement('span', { className: 'is-del' }, `-${file.deletions}`) : null,
          ),
        ),
        collapsed
          ? null
          : file.special
            ? React.createElement('div', { className: 'dsh-wf-diff-note' }, t('changes.special'))
            : file.binary
              ? React.createElement('div', { className: 'dsh-wf-diff-note' }, t('changes.binary'))
              : file.oversized
                ? React.createElement('div', { className: 'dsh-wf-diff-note' }, t('changes.oversized'))
                : React.createElement(
                    'pre',
                    { className: 'dsh-wf-diff-body' },
                    file.symlink ? React.createElement('div', { className: 'dsh-wf-diff-line is-hunk' }, t('changes.symlink')) : null,
                    lines.map((line, idx) => {
                      const cls = line.startsWith('@@')
                        ? 'is-hunk'
                        : line.startsWith('+')
                          ? 'is-add'
                          : line.startsWith('-')
                            ? 'is-del'
                            : '';
                      return React.createElement('div', { key: idx, className: `dsh-wf-diff-line ${cls}` }, line || ' ');
                    }),
                  ),
      );
    }

    function createChangesTabComponent(controller) {
      return function WorktreeChangesTab(props) {
        const t = props.t || controller.t;
        const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
        const sessionId = props.sessionId || parseChangesAddress(tabInfo?.tab?.contentId);
        const scope = useStore(controller.store, (s) => s.scopeBySession[sessionId] || 'uncommitted');
        const diffEntry = useStore(controller.store, (s) => s.diffBySession[sessionId]);

        React.useEffect(() => {
          if (!sessionId) return undefined;
          void controller.fetchDiff(sessionId, scope);
          let lastRefreshAt = Date.now();
          const refreshOnReturn = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            const now = Date.now();
            if (now - lastRefreshAt < 800) return;
            const snap = controller.store.getSnapshot().diffBySession[sessionId];
            if (snap?.loading) return;
            lastRefreshAt = now;
            void controller.fetchDiff(sessionId, scope);
          };
          window.addEventListener('focus', refreshOnReturn);
          if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', refreshOnReturn);
          }
          return () => {
            window.removeEventListener('focus', refreshOnReturn);
            if (typeof document !== 'undefined') {
              document.removeEventListener('visibilitychange', refreshOnReturn);
            }
          };
        }, [sessionId, scope]);

        const data = diffEntry?.data;
        const loading = Boolean(diffEntry?.loading);
        const baseBranch = data?.branchCompare?.baseBranch || data?.mainBranch || 'main';
        const wtCounts = data?.workingTree || { staged: 0, unstaged: 0, untracked: 0, total: 0 };
        const bc = data?.branchCompare || { ahead: 0, behind: 0, available: false };

        const scopeHint = scope === 'branch'
          ? t('changes.scopeHint.branch', { branch: data?.branch || 'HEAD', base: baseBranch })
          : t(`changes.scopeHint.${scope}`);

        const emptyText = scope === 'branch'
          ? (bc.available ? t('changes.empty.branch', { base: baseBranch }) : t('changes.branchUnavailable'))
          : t(`changes.empty.${scope}`);

        const selectScope = (nextScope) => {
          if (!sessionId) return;
          void controller.fetchDiff(sessionId, nextScope);
        };

        return React.createElement(
          'div',
          { className: 'dsh-wf-changes', 'data-worktree-flow-changes-view': sessionId || '', 'data-scope': scope },
          React.createElement(
            'div',
            { className: 'dsh-wf-changes-header' },
            React.createElement(
              'div',
              { className: 'dsh-wf-changes-title-row' },
              React.createElement(
                'div',
                { className: 'dsh-wf-changes-branch' },
                React.createElement(IconBranchOutlineRegular, { size: 14 }),
                React.createElement('span', null, data?.branch || data?.head || 'HEAD'),
                data?.totals
                  ? React.createElement(
                      'span',
                      { className: 'dsh-wf-changes-totals' },
                      t('changes.filesSummary', { count: data.totals.files }),
                      data.totals.additions > 0 ? React.createElement('span', { className: 'is-add' }, ` +${data.totals.additions}`) : null,
                      data.totals.deletions > 0 ? React.createElement('span', { className: 'is-del' }, ` -${data.totals.deletions}`) : null,
                    )
                  : null,
              ),
              React.createElement(
                'div',
                { className: 'dsh-wf-changes-actions' },
                React.createElement(
                  Button,
                  {
                    size: 'sm',
                    variant: 'outline',
                    disabled: loading,
                    'data-worktree-flow-diff-refresh': '',
                    onClick: () => void controller.fetchDiff(sessionId, scope),
                  },
                  t('changes.refresh'),
                ),
                data && !data.isMain
                  ? React.createElement(
                      Button,
                      {
                        size: 'sm',
                        variant: 'primary',
                        'data-worktree-flow-changes-handoff': '',
                        onClick: () => controller.openHandoff(sessionId),
                      },
                      t('changes.handoff'),
                    )
                  : null,
              ),
            ),
            React.createElement(
              'div',
              { className: 'dsh-wf-scope-bar', role: 'tablist' },
              React.createElement(
                'div',
                { className: 'dsh-wf-scope-group' },
                ['uncommitted', 'unstaged', 'staged'].map((id) => {
                  const count = id === 'uncommitted'
                    ? wtCounts.total
                    : id === 'unstaged'
                      ? wtCounts.unstaged + wtCounts.untracked
                      : wtCounts.staged;
                  return React.createElement(
                    'button',
                    {
                      key: id,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': scope === id,
                      'data-worktree-flow-scope': id,
                      className: `dsh-wf-scope-tab ${scope === id ? 'is-active' : ''}`,
                      onClick: () => selectScope(id),
                    },
                    t(`changes.scope.${id}`),
                    count > 0 ? React.createElement('span', { className: 'dsh-wf-scope-count' }, String(count)) : null,
                  );
                }),
              ),
              bc.available
                ? React.createElement(
                    'div',
                    { className: 'dsh-wf-scope-group is-branch-group' },
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': scope === 'branch',
                        'data-worktree-flow-scope': 'branch',
                        className: `dsh-wf-scope-tab ${scope === 'branch' ? 'is-active' : ''}`,
                        onClick: () => selectScope('branch'),
                      },
                      t('changes.scope.branch', { base: baseBranch }),
                      bc.ahead > 0 ? React.createElement('span', { className: 'dsh-wf-scope-count is-ahead' }, `↑${bc.ahead}`) : null,
                    ),
                  )
                : null,
            ),
            React.createElement('div', { className: 'dsh-wf-scope-hint' }, scopeHint),
          ),
          React.createElement(
            'div',
            { className: 'dsh-wf-changes-body' },
            loading && !data
              ? React.createElement('div', { className: 'dsh-wf-changes-empty' }, t('changes.loading'))
              : diffEntry?.error
                ? React.createElement('div', { className: 'dsh-wf-changes-empty is-error' }, diffEntry.error)
                : scope === 'branch' && Array.isArray(data?.commits) && data.commits.length > 0
                  ? React.createElement(
                      React.Fragment,
                      null,
                      React.createElement(
                        'div',
                        { className: 'dsh-wf-commits-box', 'data-worktree-flow-commits': '' },
                        React.createElement('div', { className: 'dsh-wf-commits-title' }, t('changes.commitsTitle', { count: data.commits.length })),
                        data.commits.map((c) =>
                          React.createElement(
                            'div',
                            { key: c.hash, className: 'dsh-wf-commit-row' },
                            React.createElement('code', { className: 'dsh-wf-commit-sha' }, c.shortHash),
                            React.createElement('span', { className: 'dsh-wf-commit-subj' }, c.subject),
                            React.createElement('span', { className: 'dsh-wf-commit-date' }, c.relativeDate),
                          ),
                        ),
                      ),
                      data.files.map((f) => React.createElement(DiffFileCard, { key: `${f.status}:${f.path}`, file: f, t })),
                    )
                  : data?.files?.length > 0
                    ? React.createElement(
                        React.Fragment,
                        null,
                        data.truncated ? React.createElement('div', { className: 'dsh-wf-diff-note' }, t('changes.truncated')) : null,
                        data.files.map((f) => React.createElement(DiffFileCard, { key: `${f.status}:${f.path}`, file: f, t })),
                      )
                    : React.createElement('div', { className: 'dsh-wf-changes-empty', 'data-worktree-flow-diff-empty': '' }, emptyText),
          ),
        );
      };
    }

    // --- Handoff / Finish Modal (Codex "Bring changes back") ---

    function WorktreeHandoffModal({ sessionId, controller, t }) {
      const entry = useStore(controller.store, (s) => s.bySession[sessionId]);
      const busy = useStore(controller.store, (s) => s.busy);
      const data = entry?.data;
      const current = data?.current;
      const main = data?.main;

      const [commitMsg, setCommitMsg] = React.useState('');
      const [mode, setMode] = React.useState('merge');
      const [cleanupAfter, setCleanupAfter] = React.useState(true);
      const [deleteBranch, setDeleteBranch] = React.useState(true);
      const [cleanupConfirmed, setCleanupConfirmed] = React.useState(false);
      const [conflictState, setConflictState] = React.useState(null);
      const [actionError, setActionError] = React.useState(null);

      if (!data || !current || current.isMain) return null;

      const dirty = current.dirty || { staged: 0, unstaged: 0, untracked: 0, total: 0 };
      const mainDirtyTotal = main?.dirty?.total || 0;
      const mainBranch = data.mainBranch || 'main';
      const ahead = current.ahead || 0;
      const behind = current.behind || 0;
      const needsConfirm = dirty.total > 0 || ahead > 0;

      const handleCommit = async () => {
        setActionError(null);
        const res = await controller.runAction(sessionId, 'commit', { message: commitMsg });
        if (res.ok) {
          setCommitMsg('');
          controller.showToast(t('toast.committed', { commit: res.commit || '' }));
        } else {
          setActionError(res.error || res.code);
        }
      };

      const handleHandoff = async () => {
        setActionError(null);
        setConflictState(null);
        const res = await controller.runAction(sessionId, 'merge', {
          mode,
          targetBranch: mainBranch,
          commitMessage: commitMsg.trim() || undefined,
          cleanup: cleanupAfter,
          deleteBranch: cleanupAfter && deleteBranch,
        });
        if (res.ok) {
          controller.closeHandoff();
          controller.showToast(mode === 'apply' ? t('toast.applied') : t('toast.merged', { branch: current.branch || '' }));
        } else if (res.code === 'merge-conflict' || res.code === 'apply-conflict') {
          setConflictState({ code: res.code, conflicts: res.conflicts || [], error: res.error });
        } else {
          setActionError(res.error || res.code);
        }
      };

      const handleCleanup = async () => {
        setActionError(null);
        const res = await controller.runAction(sessionId, 'cleanup', {
          worktreePath: current.path,
          force: needsConfirm ? cleanupConfirmed : false,
          deleteBranch,
        });
        if (res.ok) {
          controller.closeHandoff();
          controller.showToast(t('toast.cleaned'));
        } else {
          setActionError(res.error || res.code);
        }
      };

      return React.createElement(
        Modal,
        { open: true, onClose: () => controller.closeHandoff(), title: t('handoff.title') },
        React.createElement(
          'div',
          { className: 'dsh-wf-modal', 'data-worktree-flow-handoff-modal': '' },
          React.createElement(
            'div',
            { className: 'dsh-wf-summary-box' },
            React.createElement('div', { className: 'dsh-wf-summary-line' }, `${t('handoff.branch')}: ${current.branch || current.head || 'HEAD'}`),
            React.createElement(
              'div',
              { className: 'dsh-wf-summary-line' },
              dirty.total > 0
                ? t('handoff.workingDirty', { staged: dirty.staged, unstaged: dirty.unstaged, untracked: dirty.untracked })
                : t('handoff.workingClean'),
            ),
            React.createElement(
              'div',
              { className: 'dsh-wf-summary-line' },
              t('handoff.branchAhead', { ahead, behind, base: mainBranch }),
            ),
            React.createElement(
              'div',
              { className: `dsh-wf-summary-line ${mainDirtyTotal > 0 ? 'is-warn' : 'is-ok'}` },
              mainDirtyTotal > 0
                ? t('handoff.mainDirty', { branch: mainBranch, count: mainDirtyTotal })
                : t('handoff.mainClean', { branch: mainBranch }),
            ),
          ),
          conflictState
            ? React.createElement(
                'div',
                { className: 'dsh-wf-error-box', role: 'alert' },
                React.createElement('div', { className: 'dsh-wf-error-title' }, conflictState.code === 'apply-conflict' ? t('handoff.applyConflictTitle') : t('handoff.conflictTitle')),
                conflictState.conflicts.length > 0
                  ? React.createElement('ul', { className: 'dsh-wf-conflict-list' }, conflictState.conflicts.map((f) => React.createElement('li', { key: f }, f)))
                  : React.createElement('div', null, conflictState.error),
              )
            : null,
          actionError ? React.createElement('div', { className: 'dsh-wf-error-box', role: 'alert' }, actionError) : null,
          dirty.total > 0
            ? React.createElement(
                'div',
                { className: 'dsh-wf-section' },
                React.createElement('div', { className: 'dsh-wf-section-title' }, t('handoff.commitSection')),
                React.createElement(
                  'div',
                  { className: 'dsh-wf-row' },
                  React.createElement(Input, {
                    value: commitMsg,
                    onChange: (e) => setCommitMsg(e?.target ? e.target.value : String(e || '')),
                    placeholder: t('handoff.commitPlaceholder'),
                    'data-worktree-flow-commit-input': '',
                  }),
                  React.createElement(
                    Button,
                    {
                      size: 'sm',
                      variant: 'outline',
                      disabled: busy || !commitMsg.trim(),
                      'data-worktree-flow-commit-btn': '',
                      onClick: handleCommit,
                    },
                    t('handoff.commitBtn'),
                  ),
                ),
              )
            : null,
          React.createElement(
            'div',
            { className: 'dsh-wf-section' },
            React.createElement('div', { className: 'dsh-wf-section-title' }, t('handoff.applySection')),
            React.createElement(
              'div',
              { className: 'dsh-wf-mode-tabs' },
              React.createElement(
                'button',
                { type: 'button', className: `dsh-wf-mode-tab ${mode === 'merge' ? 'is-active' : ''}`, onClick: () => setMode('merge') },
                t('handoff.modeMerge', { branch: mainBranch }),
              ),
              React.createElement(
                'button',
                { type: 'button', className: `dsh-wf-mode-tab ${mode === 'apply' ? 'is-active' : ''}`, onClick: () => setMode('apply') },
                t('handoff.modeApply', { branch: mainBranch }),
              ),
            ),
            React.createElement(
              'label',
              { className: 'dsh-wf-check-row' },
              React.createElement(Checkbox, { checked: cleanupAfter, onChange: (v) => setCleanupAfter(Boolean(v)) }),
              React.createElement('span', null, t('handoff.cleanupAfter')),
            ),
            cleanupAfter && current.branch
              ? React.createElement(
                  'label',
                  { className: 'dsh-wf-check-row' },
                  React.createElement(Checkbox, { checked: deleteBranch, onChange: (v) => setDeleteBranch(Boolean(v)) }),
                  React.createElement('span', null, t('handoff.deleteBranch', { branch: current.branch })),
                )
              : null,
            React.createElement(
              'div',
              { className: 'dsh-wf-row' },
              React.createElement(
                Button,
                {
                  size: 'sm',
                  variant: 'primary',
                  disabled: busy || mainDirtyTotal > 0 || (mode === 'merge' && dirty.total > 0 && !commitMsg.trim()),
                  'data-worktree-flow-merge-btn': '',
                  onClick: handleHandoff,
                },
                mode === 'apply' ? t('handoff.applyBtn', { branch: mainBranch }) : t('handoff.mergeBtn', { branch: mainBranch }),
              ),
              React.createElement(
                Button,
                {
                  size: 'sm',
                  variant: 'outline',
                  disabled: busy,
                  onClick: () => {
                    controller.closeHandoff();
                    controller.fillPrDraft(sessionId);
                  },
                },
                t('handoff.createPrBtn'),
              ),
            ),
          ),
          React.createElement(
            'div',
            { className: 'dsh-wf-section is-danger' },
            React.createElement('div', { className: 'dsh-wf-section-title' }, t('handoff.cleanupSection')),
            needsConfirm
              ? React.createElement(
                  React.Fragment,
                  null,
                  React.createElement('div', { className: 'dsh-wf-warn-text' }, t('handoff.cleanupWarn', { dirty: dirty.total, ahead })),
                  React.createElement(
                    'label',
                    { className: 'dsh-wf-check-row' },
                    React.createElement(Checkbox, { checked: cleanupConfirmed, onChange: (v) => setCleanupConfirmed(Boolean(v)) }),
                    React.createElement('span', null, t('handoff.cleanupConfirm')),
                  ),
                )
              : null,
            React.createElement(
              Button,
              {
                size: 'sm',
                variant: 'outline',
                disabled: busy || (needsConfirm && !cleanupConfirmed),
                'data-worktree-flow-cleanup-btn': '',
                onClick: handleCleanup,
              },
              t('handoff.cleanupBtn'),
            ),
          ),
        ),
      );
    }

    function createOverlayComponent(controller) {
      return function WorktreeOverlay({ t }) {
        const toast = useStore(controller.store, (s) => s.toast);
        const handoffSessionId = useStore(controller.store, (s) => s.handoffSessionId);
        return React.createElement(
          React.Fragment,
          null,
          handoffSessionId
            ? React.createElement(WorktreeHandoffModal, { sessionId: handoffSessionId, controller, t: t || controller.t })
            : null,
          toast
            ? React.createElement(Toast, { key: toast.id, open: true, message: toast.text, tone: toast.tone })
            : null,
        );
      };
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
              window.dispatchEvent(new CustomEvent(OPEN_EVENT_NAME, { detail: {} }));
            },
          };
        },
      };
    }

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById('dsh-worktree-flow-styles')) return;
      const style = document.createElement('style');
      style.id = 'dsh-worktree-flow-styles';
      style.textContent = [
        '.dsh-wf-dock{display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-dock-btn{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 6px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;white-space:nowrap;max-width:220px}',
        '.dsh-wf-dock-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-dock-btn:disabled{opacity:.55;cursor:default}',
        '.dsh-wf-dock-btn.is-worktree{color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-dock-btn.is-dirty{color:var(--dsw-alias-status-warning,#d97706)}',
        '.dsh-wf-dock-btn.is-ahead{color:var(--dsw-alias-brand-primary,#2563eb)}',
        '.dsh-wf-dock-branch{overflow:hidden;text-overflow:ellipsis;max-width:130px}',
        '.dsh-wf-dock-sep{opacity:.5}',
        '.dsh-wf-dock-divider{width:1px;height:11px;background:var(--dsw-alias-border-default,rgba(128,128,128,.24))}',
        '.dsh-wf-menu{position:fixed;z-index:1200;width:320px;max-height:70vh;overflow-y:auto;padding:8px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-module-platform,#fff);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.2));box-shadow:0 12px 32px rgba(0,0,0,.18);display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-menu-header{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 4px}',
        '.dsh-wf-menu-title{font-weight:600;font-size:12px}',
        '.dsh-wf-menu-header-actions{display:flex;gap:8px}',
        '.dsh-wf-link-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;padding:2px 4px;border-radius:4px}',
        '.dsh-wf-link-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}',
        '.dsh-wf-menu-guard{display:flex;align-items:flex-start;gap:6px;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-status-warning,#d97706) 12%,transparent);color:var(--dsw-alias-status-warning,#d97706);line-height:16px}',
        '.dsh-wf-menu-section{font-size:11px;font-weight:500;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));padding:4px 6px 2px}',
        '.dsh-wf-menu-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:6px 8px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}',
        '.dsh-wf-menu-row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}',
        '.dsh-wf-menu-row.is-current{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1));font-weight:500}',
        '.dsh-wf-menu-row:disabled:not(.is-current){opacity:.55;cursor:not-allowed}',
        '.dsh-wf-menu-row-main{display:flex;align-items:center;gap:6px;min-width:0;flex:1}',
        '.dsh-wf-menu-check{width:14px;display:inline-flex;justify-content:center;flex:none}',
        '.dsh-wf-menu-branch{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dsh-wf-menu-badges{display:inline-flex;align-items:center;gap:4px;flex:none}',
        '.dsh-wf-badge{font-size:11px;padding:1px 5px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-badge.is-dirty{color:var(--dsw-alias-status-warning,#d97706)}',
        '.dsh-wf-badge.is-ahead{color:var(--dsw-alias-brand-primary,#2563eb)}',
        '.dsh-wf-menu-empty{padding:4px 8px 6px;color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-menu-footer{display:flex;flex-wrap:wrap;gap:6px;padding-top:6px;margin-top:2px;border-top:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.16))}',
        '.dsh-wf-tab-icon{display:inline-flex;margin-right:4px;vertical-align:middle}',
        '.dsh-wf-changes{display:flex;flex-direction:column;height:100%;min-height:0;font-size:12px;color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-changes-header{padding:10px 12px 8px;border-bottom:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.16));display:flex;flex-direction:column;gap:8px;flex:none}',
        '.dsh-wf-changes-title-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
        '.dsh-wf-changes-branch{display:inline-flex;align-items:center;gap:6px;font-weight:600;min-width:0}',
        '.dsh-wf-changes-totals{font-weight:400;color:var(--dsw-alias-label-secondary);margin-left:4px}',
        '.dsh-wf-changes-totals .is-add,.dsh-wf-diff-counts .is-add{color:#16a34a}',
        '.dsh-wf-changes-totals .is-del,.dsh-wf-diff-counts .is-del{color:#dc2626}',
        '.dsh-wf-changes-actions{display:flex;align-items:center;gap:6px}',
        '.dsh-wf-scope-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
        '.dsh-wf-scope-group{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1))}',
        '.dsh-wf-scope-tab{display:inline-flex;align-items:center;gap:4px;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:3px 8px;cursor:pointer}',
        '.dsh-wf-scope-tab:hover{color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-scope-tab.is-active{background:var(--dsw-alias-bg-module-platform,#fff);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
        '.dsh-wf-scope-count{font-size:11px;opacity:.85}',
        '.dsh-wf-scope-count.is-ahead{color:var(--dsw-alias-brand-primary,#2563eb)}',
        '.dsh-wf-scope-hint{font-size:11px;color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-changes-body{flex:1;min-height:0;overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:10px}',
        '.dsh-wf-changes-empty{padding:28px 12px;text-align:center;color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-changes-empty.is-error{color:var(--dsw-alias-status-danger,#dc2626)}',
        '.dsh-wf-commits-box{border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.18));border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:4px}',
        '.dsh-wf-commits-title{font-weight:600;font-size:11px;color:var(--dsw-alias-label-secondary);margin-bottom:2px}',
        '.dsh-wf-commit-row{display:flex;align-items:center;gap:8px;font-size:12px}',
        '.dsh-wf-commit-sha{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-brand-primary,#2563eb);flex:none}',
        '.dsh-wf-commit-subj{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dsh-wf-commit-date{font-size:11px;color:var(--dsw-alias-label-secondary);flex:none}',
        '.dsh-wf-diff-card{border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.18));border-radius:8px;overflow:hidden}',
        '.dsh-wf-diff-file-head{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:none;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08));color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}',
        '.dsh-wf-status-badge{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;font-size:11px;font-weight:600;flex:none}',
        '.dsh-wf-status-badge.status-M{background:rgba(217,119,6,.16);color:#d97706}',
        '.dsh-wf-status-badge.status-A,.dsh-wf-status-badge.status-U{background:rgba(22,163,74,.16);color:#16a34a}',
        '.dsh-wf-status-badge.status-D{background:rgba(220,38,38,.16);color:#dc2626}',
        '.dsh-wf-status-badge.status-R,.dsh-wf-status-badge.status-C{background:rgba(37,99,235,.16);color:#2563eb}',
        '.dsh-wf-diff-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}',
        '.dsh-wf-diff-counts{display:inline-flex;gap:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;flex:none}',
        '.dsh-wf-diff-note{padding:10px;color:var(--dsw-alias-label-secondary);font-size:12px}',
        '.dsh-wf-diff-body{margin:0;padding:6px 0;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.45}',
        '.dsh-wf-diff-line{padding:0 10px;white-space:pre}',
        '.dsh-wf-diff-line.is-hunk{color:var(--dsw-alias-brand-primary,#2563eb);background:rgba(37,99,235,.07)}',
        '.dsh-wf-diff-line.is-add{background:rgba(22,163,74,.13)}',
        '.dsh-wf-diff-line.is-del{background:rgba(220,38,38,.13)}',
        '.dsh-wf-modal{display:flex;flex-direction:column;gap:12px;font-size:13px}',
        '.dsh-wf-summary-box{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08));display:flex;flex-direction:column;gap:4px;font-size:12px}',
        '.dsh-wf-summary-line.is-warn{color:var(--dsw-alias-status-warning,#d97706)}',
        '.dsh-wf-summary-line.is-ok{color:#16a34a}',
        '.dsh-wf-section{display:flex;flex-direction:column;gap:8px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.16))}',
        '.dsh-wf-section-title{font-weight:600;font-size:12px}',
        '.dsh-wf-row{display:flex;align-items:center;gap:8px}',
        '.dsh-wf-mode-tabs{display:flex;gap:6px}',
        '.dsh-wf-mode-tab{flex:1;padding:6px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.2));background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
        '.dsh-wf-mode-tab.is-active{border-color:var(--dsw-alias-brand-primary,#2563eb);color:var(--dsw-alias-label-primary);font-weight:500}',
        '.dsh-wf-check-row{display:inline-flex;align-items:center;gap:8px;font-size:12px;cursor:pointer}',
        '.dsh-wf-warn-text{font-size:12px;color:var(--dsw-alias-status-warning,#d97706)}',
        '.dsh-wf-error-box{padding:8px 10px;border-radius:8px;background:rgba(220,38,38,.1);color:#dc2626;font-size:12px}',
        '.dsh-wf-error-title{font-weight:600;margin-bottom:4px}',
        '.dsh-wf-conflict-list{margin:4px 0 0 16px;padding:0}',
        '.dsh-wf-setting-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0}',
        '.dsh-wf-setting-copy{display:flex;flex-direction:column;gap:2px}',
        '.dsh-wf-setting-title{font-size:14px;font-weight:500;color:var(--dsw-alias-label-primary)}',
        '.dsh-wf-setting-desc{font-size:12px;color:var(--dsw-alias-label-secondary)}',
        '.dsh-wf-setting-err{font-size:12px;color:#dc2626;margin-top:4px}',
      ].join('\n');
      document.head.appendChild(style);
    }

    const inject = ['slots', 'locale', 'configForms', 'shortcuts', 'sessions', 'uiSession', 'uiSession:sessionStatus', 'sidebarRight', 'sidebarRightTabs'];

    function apply(ctx) {
      ensureStyles();
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), 'worktree-flow: locales');
      const t = ctx.locale.bind(LOCALE_NAMESPACE);
      const controller = createWorktreeController(ctx, t);

      const WorktreeComposerDock = createComposerDockComponent(controller, ctx);
      const WorktreeChangesTab = createChangesTabComponent(controller);
      const WorktreeOverlay = createOverlayComponent(controller);

      // General settings item
      ctx.effect(() => {
        const form = ctx.configForms?.get?.(SETTINGS_NAMESPACE) ?? null;
        return ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: 'worktree-flow.default-worktree',
          order: 60,
          locale: LOCALE_NAMESPACE,
        }, (props) => React.createElement(FormContext.Provider, { value: form }, React.createElement(WorktreeDefaultSetting, props))));
      }, 'worktree-flow: settings');

      // Auto-check active session & watch running -> idle transition to refresh status/open diff
      ctx.effect(() => {
        const currentAdapter = ctx.uiSession?.adapter?.current;
        if (!currentAdapter?.subscribe || !currentAdapter?.getSnapshot) return undefined;
        let statusUnsub = null;
        let watchedSessionId = null;
        let wasRunning = false;

        const readRunning = (snap) => {
          if (!snap) return false;
          if (typeof snap.status === 'string') return snap.status !== 'idle';
          if (typeof snap.running === 'boolean') return snap.running;
          return false;
        };

        const bindSessionStatus = (sessionId) => {
          if (sessionId === watchedSessionId) return;
          if (statusUnsub) {
            statusUnsub();
            statusUnsub = null;
          }
          watchedSessionId = sessionId;
          wasRunning = false;
          if (!sessionId) return;
          const statusStore = ctx.uiSession?.sessionStatus?.for?.(sessionId);
          if (!statusStore?.subscribe || !statusStore?.getSnapshot) return;
          wasRunning = readRunning(statusStore.getSnapshot());
          statusUnsub = statusStore.subscribe(() => {
            const nowRunning = readRunning(statusStore.getSnapshot());
            if (wasRunning && !nowRunning) {
              void controller.fetchStatus(sessionId, { force: true });
              const openDiff = controller.store.getSnapshot().diffBySession[sessionId];
              if (openDiff?.data && !openDiff.loading) {
                void controller.fetchDiff(sessionId, openDiff.scope);
              }
            }
            wasRunning = nowRunning;
          });
        };

        const checkCurrent = () => {
          const id = currentAdapter.getSnapshot()?.key || null;
          bindSessionStatus(id);
          if (id) void controller.fetchStatus(id);
        };
        const unsub = currentAdapter.subscribe(checkCurrent);
        checkCurrent();
        return () => {
          statusUnsub?.();
          unsub?.();
        };
      }, 'worktree-flow: active session watch');

      // Codex-aligned ambient worktree + changes bar below the composer card
      ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
        name: 'conversation.composer.dock',
        id: 'worktree-flow.dock',
        order: 20,
        locale: LOCALE_NAMESPACE,
      }, WorktreeComposerDock)), 'worktree-flow: composer dock');

      // Right-sidebar Working-tree Changes tab (Uncommitted default, separated from Branch compare)
      if (typeof ctx.sidebarRightTabs?.register === 'function') {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: CHANGES_TAB_ID,
          kind: CHANGES_KIND,
          keepMounted: true,
          patterns: [`${CHANGES_PREFIX}**`],
          canOpen: (address) => parseChangesAddress(address) !== null,
          title: () => t('changes.tabTitle'),
        }), 'worktree-flow: changes tab definition');
      }

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: CHANGES_TAB_ID,
        locale: LOCALE_NAMESPACE,
      }, WorktreeChangesTab)), 'worktree-flow: changes tab body');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: CHANGES_TAB_ID,
        locale: LOCALE_NAMESPACE,
      }, ChangesTabTitle)), 'worktree-flow: changes tab title');

      // Shortcut + overlay (handoff modal & toast)
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => {
        const disposeShortcut = ctx.shortcuts.register(createShortcutCommand(controller, t));
        const disposeSlot = ctx.slots.register({
          name: 'shell.overlay',
          id: 'worktree-flow.overlay',
          locale: LOCALE_NAMESPACE,
        }, WorktreeOverlay);
        return () => {
          disposeSlot?.();
          disposeShortcut?.();
        };
      }), 'worktree-flow: overlay');
    }

    exports.inject = inject;
    exports.apply = apply;
    exports.__internal = {
      en,
      zh,
      createWorktreeController,
      formatChangesAddress,
      parseChangesAddress,
      CHANGES_TAB_ID,
      CHANGES_PREFIX,
    };

    return module.exports;
  },
});
