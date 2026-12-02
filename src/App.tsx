import React, { useState, useSyncExternalStore } from 'react';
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
  History,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { PegDetailModal } from './components/PegDetailModal';
import { PegLibraryOnboarding } from './components/PegLibraryOnboarding';
import { AppProvider, useApp, type AppTab } from './context/AppContext';
import {
  applyPwaUpdate,
  getAppVersion,
  getPwaUpdateState,
  subscribePwaUpdate,
} from './core/pwaUpdater';
import { DashboardView } from './features/dashboard/DashboardView';
import { HeatmapView } from './features/heatmap/HeatmapView';
import { HistoryView } from './features/history/HistoryView';
import { LibraryView } from './features/library/LibraryView';
import { SettingsView } from './features/settings/SettingsView';
import { TrainHubView } from './features/train/TrainHubView';
import { WarmupView } from './features/warmup/WarmupView';

const NAV_ITEMS: readonly { id: AppTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'dashboard', label: '路线', icon: Compass },
  { id: 'train', label: '训练', icon: Brain },
  { id: 'heatmap', label: '热力图', icon: Grid3x3 },
  { id: 'history', label: '记录', icon: History },
  { id: 'library', label: '词库', icon: BookMarked },
  { id: 'settings', label: '同步', icon: Settings },
];

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

const AppShell: React.FC = () => {
  const {
    ready,
    hasPegLibrary,
    activeTab,
    setActiveTab,
    mobileTrainingActive,
    toasts,
    localBridge,
    settings,
    autoSaveState,
    gistConfig,
    gistSyncState,
    corruptedSyncInfo,
    lastSyncedAt,
    retryAutoSave,
    restoreFromBackup,
    toast,
  } = useApp();

  const [warmupOnly, setWarmupOnly] = useState(false);
  const [restoringQuick, setRestoringQuick] = useState(false);
  const pwaState = useSyncExternalStore(subscribePwaUpdate, getPwaUpdateState);
  const appVersion = getAppVersion();

  if (!ready) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm text-slate-500 animate-pulse">正在加载数字桩词库与本地进度…</div>
      </div>
    );
  }

  if (!hasPegLibrary) {
    return (
      <>
        {warmupOnly ? (
          <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 safe-top safe-bottom">
            <div className="max-w-3xl mx-auto px-4 py-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setWarmupOnly(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold hover:border-indigo-400 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" /> 返回导入私有词库
                </button>
                <span className="text-xs text-slate-500">0～9 Major System 辅音规则热身</span>
              </div>
              <WarmupView />
            </div>
          </div>
        ) : (
          <PegLibraryOnboarding onOpenWarmup={() => setWarmupOnly(true)} />
        )}

        {toasts.length > 0 && (
          <div className="fixed bottom-6 right-4 left-4 md:left-auto md:max-w-sm z-50 space-y-2 pointer-events-none">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`rounded-2xl px-4 py-3 text-xs sm:text-sm font-medium shadow-lg pointer-events-auto border ${
                  t.tone === 'success'
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : t.tone === 'error'
                      ? 'bg-rose-600 text-white border-rose-500'
                      : 'bg-slate-900 text-white border-slate-800 dark:bg-slate-800'
                }`}
              >
                {t.message}
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  const savedTs = autoSaveState.lastSavedAt ?? lastSyncedAt;

  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col md:w-60 md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-6">
        <div className="flex items-center gap-3 px-2 mb-8">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white font-mono font-extrabold text-lg flex items-center justify-center shadow-sm">
            00
          </div>
          <div>
            <div className="font-extrabold text-base leading-tight">数字桩训练</div>
            <div className="text-[11px] text-slate-400 font-mono">{appVersion} · 110×2</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-2.5">
          {localBridge.available && (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3 py-2.5 text-[11px]">
              {!settings.autoSaveEnabled ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="w-full flex items-center gap-2 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer text-left"
                >
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                  <span>Mac 自动保存已关闭</span>
                </button>
              ) : autoSaveState.status === 'error' ? (
                <button
                  type="button"
                  onClick={() => void retryAutoSave().catch(() => {})}
                  className="w-full flex items-center gap-2 text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer text-left"
                  title={autoSaveState.errorMessage || '点击重试自动保存'}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>自动保存失败 · 点击重试</span>
                </button>
              ) : autoSaveState.status === 'saving' || autoSaveState.status === 'pending' ? (
                <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                  <span>正在自动保存到 sync.json…</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {savedTs ? `已自动保存 ${formatClockTime(savedTs)}` : 'Mac 自动保存已开启'}
                  </span>
                </div>
              )}
            </div>
          )}

          {gistConfig.token.trim() && (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="w-full rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-[11px] text-left cursor-pointer"
            >
              {gistSyncState.status === 'syncing' ? (
                <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-medium">
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                  <span>正在云同步 Gist…</span>
                </div>
              ) : gistSyncState.status === 'error' ? (
                <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-semibold">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Gist 云同步异常</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {gistSyncState.lastSyncedAt
                      ? `Gist 云同步 ${formatClockTime(gistSyncState.lastSyncedAt)}`
                      : '私有 Gist 已连接'}
                  </span>
                </div>
              )}
            </button>
          )}

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3 text-[11px] text-slate-500 space-y-1">
            <div className="font-semibold text-slate-700 dark:text-slate-300">桌面快捷流</div>
            <div>
              <kbd className="font-mono px-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                Space
              </kbd>{' '}
              翻面 / 对 ·{' '}
              <kbd className="font-mono px-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                1
              </kbd>{' '}
              错
            </div>
            <div>
              <kbd className="font-mono px-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                R
              </kbd>{' '}
              朗读发音 ·{' '}
              <kbd className="font-mono px-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                N
              </kbd>{' '}
              编辑笔记
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 md:pl-60 safe-top">
        <div
          className={`max-w-4xl mx-auto px-4 pt-4 md:py-8 ${
            mobileTrainingActive && activeTab === 'train'
              ? 'pb-6'
              : 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {pwaState.needRefresh && (
            <div className="mb-4 rounded-2xl bg-indigo-600 text-white px-4 py-3 shadow-md flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>发现新版本已发布，点击立即刷新生效</span>
              </div>
              <button
                type="button"
                disabled={pwaState.updating}
                onClick={() => void applyPwaUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white text-indigo-700 text-xs font-bold hover:bg-indigo-50 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pwaState.updating ? 'animate-spin' : ''}`} />
                {pwaState.updating ? '更新中…' : '立即更新'}
              </button>
            </div>
          )}

          {corruptedSyncInfo && (
            <div className="mb-4 rounded-2xl bg-rose-600 text-white px-4 py-3 shadow-md flex flex-wrap items-center justify-between gap-3">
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
                    className="px-3.5 py-1.5 rounded-xl bg-white text-rose-700 text-xs font-bold hover:bg-rose-50 disabled:opacity-60 cursor-pointer"
                  >
                    {restoringQuick ? '恢复中…' : '一键恢复最近完好备份'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="px-3 py-1.5 rounded-xl bg-white/20 text-white text-xs font-semibold hover:bg-white/30 cursor-pointer"
                >
                  查看全部备份
                </button>
              </div>
            </div>
          )}

          {activeTab === 'dashboard' && <DashboardView />}
          {activeTab === 'train' && <TrainHubView />}
          {activeTab === 'heatmap' && <HeatmapView />}
          {activeTab === 'history' && <HistoryView />}
          {activeTab === 'library' && <LibraryView />}
          {activeTab === 'settings' && <SettingsView />}
        </div>
      </main>

      {/* Mobile Bottom Tab Bar — auto-hidden during active training drills to prevent accidental taps */}
      {!(mobileTrainingActive && activeTab === 'train') && (
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 safe-bottom">
          <div className="grid grid-cols-6 h-16 max-w-lg mx-auto">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
                    active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${active ? 'scale-105' : ''}`} />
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
      {toasts.length > 0 && (
        <div className="fixed top-4 safe-top md:top-auto md:bottom-6 right-4 left-4 md:left-auto md:max-w-sm z-50 space-y-2 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl px-4 py-3 text-xs sm:text-sm font-medium shadow-lg pointer-events-auto border ${
                t.tone === 'success'
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : t.tone === 'error'
                    ? 'bg-rose-600 text-white border-rose-500'
                    : 'bg-slate-900 text-white border-slate-800 dark:bg-slate-800'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <AppShell />
  </AppProvider>
);

export default App;
