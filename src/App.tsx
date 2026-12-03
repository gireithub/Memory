import React, { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookMarked,
  Brain,
  CheckCircle2,
  CloudOff,
  Compass,
  Grid3x3,
  HardDriveUpload,
  History,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PegDetailModal } from './components/PegDetailModal';
import { PegLibraryOnboarding } from './components/PegLibraryOnboarding';
import { lazyWithRetry } from './core/lazyWithRetry';
import { formatPegNumList } from './core/pegParser';
import {
  applyPwaUpdate,
  getAppVersion,
  getPwaUpdateState,
  subscribePwaUpdate,
} from './core/pwaUpdater';
import { initAppRuntime } from './services/bootstrap';
import { usePegStore, useSyncStore, useUiStore, type AppTab } from './stores';

const DashboardView = lazyWithRetry(() =>
  import('./features/dashboard/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const TrainHubView = lazyWithRetry(() =>
  import('./features/train/TrainHubView').then((m) => ({ default: m.TrainHubView }))
);
const HeatmapView = lazyWithRetry(() =>
  import('./features/heatmap/HeatmapView').then((m) => ({ default: m.HeatmapView }))
);
const HistoryView = lazyWithRetry(() =>
  import('./features/history/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const LibraryView = lazyWithRetry(() =>
  import('./features/library/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const SettingsView = lazyWithRetry(() =>
  import('./features/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SyncCenterPanel = lazyWithRetry(() =>
  import('./features/settings/SyncCenterPanel').then((m) => ({ default: m.SyncCenterPanel }))
);
const WarmupView = lazyWithRetry(() =>
  import('./features/warmup/WarmupView').then((m) => ({ default: m.WarmupView }))
);

const NAV_ITEMS: readonly { id: AppTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'dashboard', label: '路线', icon: Compass },
  { id: 'train', label: '训练', icon: Brain },
  { id: 'heatmap', label: '热力图', icon: Grid3x3 },
  { id: 'history', label: '记录', icon: History },
  { id: 'library', label: '词库', icon: BookMarked },
  { id: 'settings', label: '同步', icon: Settings },
];

const TAB_SCOPE_LABELS: Record<AppTab, string> = {
  dashboard: '路线看板',
  train: '训练中心',
  heatmap: '反应时热力图',
  history: '学习记录',
  library: '数字桩词库',
  settings: '同步与设置',
};

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const ViewLoadingFallback: React.FC = () => (
  <div className="space-y-4 py-2" aria-busy="true" aria-label="正在加载视图">
    <div className="h-7 w-40 rounded-lg bg-slate-200/70 dark:bg-[#1e293b]/80 animate-pulse" />
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-3">
      <div className="h-4 w-1/3 rounded bg-slate-200/70 dark:bg-[#1e293b] animate-pulse" />
      <div className="h-10 w-2/3 rounded-xl bg-slate-100 dark:bg-[#1e293b]/70 animate-pulse" />
      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#1e293b]/70 animate-pulse" />
    </div>
  </div>
);

const ToastStack: React.FC<{ position?: 'top-mobile' | 'bottom' }> = ({
  position = 'top-mobile',
}) => {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  const posCls =
    position === 'bottom'
      ? 'fixed bottom-6 right-4 left-4 md:left-auto md:max-w-sm z-50 space-y-2 pointer-events-none'
      : 'fixed top-4 safe-top md:top-auto md:bottom-6 right-4 left-4 md:left-auto md:max-w-sm z-50 space-y-2 pointer-events-none';

  return (
    <div className={posCls} aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismissToast(t.id)}
          className={`touch-btn w-full text-left rounded-xl px-4 py-3 text-xs sm:text-sm font-medium pointer-events-auto border cursor-pointer transition-opacity ${
            t.tone === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : t.tone === 'error'
                ? 'bg-rose-600 text-white border-rose-500'
                : 'bg-slate-900 text-white border-slate-700 dark:bg-[#1e293b] dark:border-slate-700'
          }`}
        >
          {t.message}
        </button>
      ))}
    </div>
  );
};

const SidebarSyncStatusPill: React.FC = () => {
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const autoSaveEnabled = useSyncStore((s) => s.settings.autoSaveEnabled);
  const autoSaveState = useSyncStore((s) => s.autoSaveState);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const gistToken = useSyncStore((s) => s.gistConfig.token);
  const gistSyncState = useSyncStore((s) => s.gistSyncState);
  const retryAutoSave = useSyncStore((s) => s.retryAutoSave);
  const setActiveTab = useUiStore((s) => s.setActiveTab);

  const hasGist = Boolean(gistToken.trim());
  if (!localBridgeAvailable && !hasGist) return null;

  const savedTs = autoSaveState.lastSavedAt ?? lastSyncedAt;

  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#1e293b]/55 divide-y divide-slate-200/70 dark:divide-slate-800 text-[11px] overflow-hidden">
      {localBridgeAvailable && (
        <div className="px-3 py-2">
          {!autoSaveEnabled ? (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="touch-btn w-full flex items-center gap-2 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer text-left"
            >
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
              <span>Mac 自动保存已关闭</span>
            </button>
          ) : autoSaveState.status === 'error' ? (
            <button
              type="button"
              onClick={() => void retryAutoSave().catch(() => {})}
              className="touch-btn w-full flex items-center gap-2 text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer text-left"
              title={autoSaveState.errorMessage || '点击重试自动保存'}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>本地保存失败 · 点击重试</span>
            </button>
          ) : autoSaveState.status === 'saving' || autoSaveState.status === 'pending' ? (
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
              <span>正在保存到 sync.json…</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="touch-btn w-full flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-medium text-left cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate tabular-nums">
                {savedTs ? `本地已保存 ${formatClockTime(savedTs)}` : 'Mac 自动保存已开启'}
              </span>
            </button>
          )}
        </div>
      )}

      {hasGist && (
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className="touch-btn w-full px-3 py-2 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-[#1e293b]/80 transition-colors"
        >
          {gistSyncState.status === 'syncing' ? (
            <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
              <span>正在云同步 Gist…</span>
            </div>
          ) : gistSyncState.status === 'error' ? (
            <div
              className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-semibold"
              title={gistSyncState.errorMessage || 'Gist 云同步异常'}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Gist 同步异常 · 查看详情</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate tabular-nums">
                {gistSyncState.lastSyncedAt
                  ? `Gist 同步 ${formatClockTime(gistSyncState.lastSyncedAt)}`
                  : '私有 Gist 已连接'}
              </span>
            </div>
          )}
        </button>
      )}
    </div>
  );
};

const AppShell: React.FC = () => {
  const ready = useSyncStore((s) => s.ready);
  const initError = useSyncStore((s) => s.initError);
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const localBridgePathError = useSyncStore((s) => s.localBridge.pathError);
  const corruptedSyncInfo = useSyncStore((s) => s.corruptedSyncInfo);
  const restoreFromBackup = useSyncStore((s) => s.restoreFromBackup);

  const hasPegLibrary = usePegStore((s) => s.hasPegLibrary);
  const pendingMdWriteNums = usePegStore((s) => s.pendingMdWriteNums);
  const writeUpdatedMarkdownToDisk = usePegStore((s) => s.writeUpdatedMarkdownToDisk);

  const activeTab = useUiStore((s) => s.activeTab);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const openTrainFromNav = useUiStore((s) => s.openTrainFromNav);
  const mobileTrainingActive = useUiStore((s) => s.mobileTrainingActive);
  const toast = useUiStore((s) => s.toast);

  const handleNavClick = (tab: AppTab) => {
    if (tab === 'train') {
      openTrainFromNav();
    } else {
      setActiveTab(tab);
    }
  };

  const [onboardingMode, setOnboardingMode] = useState<'import' | 'warmup' | 'gist'>('import');
  const [restoringQuick, setRestoringQuick] = useState(false);
  const [writingMdQuick, setWritingMdQuick] = useState(false);
  const pwaState = useSyncExternalStore(subscribePwaUpdate, getPwaUpdateState);
  const appVersion = getAppVersion();

  if (!ready) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-[#0b1120]">
        <div className="text-sm text-slate-500 dark:text-slate-400 animate-pulse">
          正在加载数字桩词库与本地进度…
        </div>
      </div>
    );
  }

  if (!hasPegLibrary) {
    return (
      <>
        {initError && (
          <div className="bg-rose-600 text-white px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 safe-top">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>本机离线存储初始化失败（{initError}），请退出无痕模式或刷新重试</span>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="touch-btn px-3 py-1 rounded-lg bg-white text-rose-700 font-semibold cursor-pointer"
            >
              刷新重试
            </button>
          </div>
        )}
        {onboardingMode === 'warmup' ? (
          <div
            className={`${
              mobileTrainingActive ? 'training-stage-lock flex flex-col' : 'min-h-dvh'
            } bg-slate-50 dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 safe-top safe-bottom`}
          >
            <div
              className={`max-w-3xl mx-auto w-full px-4 py-4 sm:py-5 ${
                mobileTrainingActive ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-4'
              }`}
            >
              <div className="shrink-0 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOnboardingMode('import')}
                  className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold hover:border-indigo-400 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> 返回导入私有词库
                </button>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  1～9, 0 Major System 辅音规则热身
                </span>
              </div>
              <ErrorBoundary scope="规则热身">
                <Suspense fallback={<ViewLoadingFallback />}>
                  <WarmupView />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        ) : onboardingMode === 'gist' ? (
          <div className="min-h-dvh bg-slate-50 dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 safe-top safe-bottom">
            <div className="max-w-3xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOnboardingMode('import')}
                  className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold hover:border-indigo-400 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> 返回导入私有词库
                </button>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  填入 GitHub Token 拉取全部私有词库与进度
                </span>
              </div>
              <ErrorBoundary scope="云同步初始化">
                <Suspense fallback={<ViewLoadingFallback />}>
                  <SyncCenterPanel />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        ) : (
          <PegLibraryOnboarding
            onOpenWarmup={() => setOnboardingMode('warmup')}
            onOpenGistSync={() => setOnboardingMode('gist')}
          />
        )}

        <ToastStack position="bottom" />
      </>
    );
  }

  const trainingStageLocked = mobileTrainingActive && activeTab === 'train';
  const hideMobileNav = trainingStageLocked;

  return (
    <div
      className={`${
        trainingStageLocked ? 'training-stage-lock' : 'min-h-dvh'
      } flex flex-col md:flex-row bg-slate-50 dark:bg-[#0b1120] text-slate-900 dark:text-slate-100`}
    >
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col md:w-60 md:fixed md:inset-y-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-6">
        <div className="flex items-center gap-3 px-2 mb-7">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white font-mono font-bold text-base flex items-center justify-center tabular-nums">
            00
          </div>
          <div>
            <div className="font-bold text-base leading-tight text-slate-900 dark:text-slate-100">
              数字桩训练
            </div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
              {appVersion} · 110×2
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1" aria-label="主导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`touch-btn w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-50/80 text-indigo-700 border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-900/70'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-[#1e293b]/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-2.5">
          <SidebarSyncStatusPill />

          <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/80 dark:border-slate-800 p-3 text-[11px] text-slate-500 dark:text-slate-400 space-y-1.5">
            <div className="font-semibold text-slate-700 dark:text-slate-300">桌面快捷流</div>
            <div className="flex items-center flex-wrap gap-1">
              <kbd className="desktop-kbd">Space</kbd>
              <span>翻面 / 对</span>
              <span>·</span>
              <kbd className="desktop-kbd">1</kbd>
              <span>错</span>
              <span>·</span>
              <kbd className="desktop-kbd">Z</kbd>
              <span>撤回</span>
            </div>
            <div className="flex items-center flex-wrap gap-1">
              <kbd className="desktop-kbd">R</kbd>
              <span>朗读发音</span>
              <span>·</span>
              <kbd className="desktop-kbd">N</kbd>
              <span>编辑笔记</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main
        className={`flex-1 md:pl-60 safe-top ${
          trainingStageLocked ? 'min-h-0 flex flex-col overflow-hidden' : ''
        }`}
      >
        <div
          className={`max-w-4xl mx-auto w-full px-4 pt-4 ${
            trainingStageLocked
              ? 'flex-1 min-h-0 flex flex-col pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] md:py-6'
              : 'md:py-8 pb-[calc(6rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {pwaState.needRefresh && (
            <div className="shrink-0 mb-3 md:mb-4 rounded-xl bg-indigo-600 border border-indigo-500 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>发现新版本已发布，点击立即刷新生效</span>
              </div>
              <button
                type="button"
                disabled={pwaState.updating}
                onClick={() => void applyPwaUpdate()}
                className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white text-indigo-700 text-xs font-semibold hover:bg-indigo-50 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pwaState.updating ? 'animate-spin' : ''}`} />
                {pwaState.updating ? '更新中…' : '立即更新'}
              </button>
            </div>
          )}

          {corruptedSyncInfo && (
            <div className="shrink-0 mb-3 md:mb-4 rounded-xl bg-rose-600 border border-rose-500 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>检测到 sync.json 损坏（{corruptedSyncInfo.error}）</span>
              </div>
              <div className="flex items-center gap-2">
                {corruptedSyncInfo.latestBackup && (
                  <button
                    type="button"
                    disabled={restoringQuick}
                    onClick={async () => {
                      const target = corruptedSyncInfo.latestBackup;
                      if (!target) return;
                      setRestoringQuick(true);
                      try {
                        await restoreFromBackup(target.source, target.id);
                      } catch (err) {
                        toast(err instanceof Error ? err.message : '恢复失败', 'error');
                      } finally {
                        setRestoringQuick(false);
                      }
                    }}
                    className="touch-btn px-3.5 py-1.5 rounded-lg bg-white text-rose-700 text-xs font-semibold hover:bg-rose-50 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {restoringQuick ? '恢复中…' : '一键恢复最近完好备份'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="touch-btn px-3 py-1.5 rounded-lg bg-white/15 border border-white/25 text-white text-xs font-semibold hover:bg-white/25 transition-colors cursor-pointer"
                >
                  查看全部备份
                </button>
              </div>
            </div>
          )}

          {localBridgeAvailable &&
            !localBridgePathError &&
            pendingMdWriteNums.length > 0 &&
            !trainingStageLocked && (
              <div className="shrink-0 mb-3 md:mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200/90 dark:border-amber-800/80 text-amber-900 dark:text-amber-100 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                  <HardDriveUpload className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    有 <strong>{pendingMdWriteNums.length}</strong> 个数字桩改词尚未写入{' '}
                    <code className="font-mono">数字桩.md</code>（
                    {formatPegNumList(pendingMdWriteNums)}）
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={writingMdQuick}
                    onClick={async () => {
                      setWritingMdQuick(true);
                      try {
                        await writeUpdatedMarkdownToDisk();
                      } catch (err) {
                        toast(err instanceof Error ? err.message : '写回失败', 'error');
                      } finally {
                        setWritingMdQuick(false);
                      }
                    }}
                    className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <HardDriveUpload className="w-3.5 h-3.5" />
                    {writingMdQuick ? '写回中…' : '一键写回 数字桩.md'}
                  </button>
                  {activeTab !== 'library' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('library')}
                      className="touch-btn px-3 py-1.5 rounded-lg bg-white/80 dark:bg-amber-900/40 border border-amber-300/80 dark:border-amber-700/70 text-amber-900 dark:text-amber-100 text-xs font-semibold hover:bg-white dark:hover:bg-amber-900/60 transition-colors cursor-pointer"
                    >
                      查看词库
                    </button>
                  )}
                </div>
              </div>
            )}

          <ErrorBoundary
            scope={TAB_SCOPE_LABELS[activeTab]}
            resetKey={activeTab}
            onNavigateSettings={() => setActiveTab('settings')}
          >
            <Suspense fallback={<ViewLoadingFallback />}>
              {activeTab === 'dashboard' && <DashboardView />}
              {activeTab === 'train' && <TrainHubView />}
              {activeTab === 'heatmap' && <HeatmapView />}
              {activeTab === 'history' && <HistoryView />}
              {activeTab === 'library' && <LibraryView />}
              {activeTab === 'settings' && <SettingsView />}
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {/* Mobile Bottom Tab Bar — auto-hidden during active training drills to prevent accidental taps */}
      {!hideMobileNav && (
        <nav
          aria-label="移动端主导航"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800 safe-bottom"
        >
          <div className="grid grid-cols-6 h-16 max-w-lg mx-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`touch-btn flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Global Peg Editor Modal */}
      <PegDetailModal />

      {/* Toast Stack — top on mobile so it never obscures thumb-zone buttons */}
      <ToastStack position="top-mobile" />
    </div>
  );
};

export const App: React.FC = () => {
  useEffect(() => {
    return initAppRuntime();
  }, []);

  return (
    <ErrorBoundary scope="应用主界面">
      <AppShell />
    </ErrorBoundary>
  );
};

export default App;
