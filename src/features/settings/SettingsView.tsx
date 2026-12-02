import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  Globe,
  History,
  KeyRound,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  applyPwaUpdate,
  checkForPwaUpdate,
  getAppBuildTime,
  getAppVersion,
  getPwaUpdateState,
  subscribePwaUpdate,
} from '../../core/pwaUpdater';
import { listEnglishVoices, speakEnglishWord, type VoiceOption } from '../../core/tts';
import type { BackupSnapshotMeta, MergeSummary } from '../../types/peg';

function formatBuildTime(iso: string): string {
  if (!iso) return '本地开发版本';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const SettingsView: React.FC = () => {
  const {
    settings,
    gistConfig,
    gistSyncState,
    reviewLogs,
    overrides,
    lastSyncedAt,
    localBridge,
    autoSaveState,
    macBackups,
    localSnapshots,
    updateSettings,
    updateGistConfig,
    syncWithGitHubGist,
    syncWithMacICloud,
    retryAutoSave,
    refreshBackups,
    restoreFromBackup,
    importSyncFile,
    exportSyncFile,
    resetAllProgress,
    toast,
  } = useApp();

  const pwaState = useSyncExternalStore(subscribePwaUpdate, getPwaUpdateState);
  const appVersion = getAppVersion();
  const buildTimeLabel = formatBuildTime(getAppBuildTime());

  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [syncPathInput, setSyncPathInput] = useState(settings.icloudSyncPath);
  const [gistTokenInput, setGistTokenInput] = useState(gistConfig.token);
  const [gistIdInput, setGistIdInput] = useState(gistConfig.gistId);
  const [showToken, setShowToken] = useState(false);
  const [gistSyncing, setGistSyncing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastMerge, setLastMerge] = useState<MergeSummary | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmRestoreKey, setConfirmRestoreKey] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

  useEffect(() => {
    setSyncPathInput(settings.icloudSyncPath);
  }, [settings.icloudSyncPath]);

  useEffect(() => {
    setGistTokenInput(gistConfig.token);
    setGistIdInput(gistConfig.gistId);
  }, [gistConfig.gistId, gistConfig.token]);

  useEffect(() => {
    const load = () => setVoices(listEnglishVoices());
    load();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = load;
    }
  }, []);

  const handleGistSync = async () => {
    setGistSyncing(true);
    try {
      await updateGistConfig({
        token: gistTokenInput.trim(),
        gistId: gistIdInput.trim(),
      });
      const summary = await syncWithGitHubGist({ silent: false, reason: 'manual' });
      setLastMerge(summary);
    } catch {
      // Toast already displayed inside syncWithGitHubGist
    } finally {
      setGistSyncing(false);
    }
  };

  const handleMacSync = async () => {
    setSyncing(true);
    try {
      if (syncPathInput.trim() !== settings.icloudSyncPath) {
        await updateSettings({ icloudSyncPath: syncPathInput.trim() });
      }
      const summary = await syncWithMacICloud();
      setLastMerge(summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Mac 同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setSyncing(true);
    try {
      const summary = await importSyncFile(file);
      setLastMerge(summary);
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    try {
      await exportSyncFile();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        toast(err instanceof Error ? err.message : '导出失败', 'error');
      }
    }
  };

  const handleCheckUpdate = async () => {
    try {
      const result = await checkForPwaUpdate();
      if (result === 'update-available') {
        toast('已发现新版本，点击「立即更新」即可刷新生效', 'success');
      } else if (result === 'up-to-date') {
        toast('当前已是最新版本', 'info');
      } else {
        toast('当前为本地开发模式，直接刷新页面即可加载最新代码', 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '检查更新失败，请确认网络已连接', 'error');
    }
  };

  const handleRefreshBackups = async () => {
    setLoadingBackups(true);
    try {
      await refreshBackups();
    } finally {
      setLoadingBackups(false);
    }
  };

  const handleConfirmRestore = async (snap: BackupSnapshotMeta) => {
    const key = `${snap.source}:${snap.id}`;
    setRestoringKey(key);
    try {
      await restoreFromBackup(snap.source, snap.id);
      setConfirmRestoreKey(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : '恢复备份失败', 'error');
    } finally {
      setRestoringKey(null);
    }
  };

  const allBackups: BackupSnapshotMeta[] = [...macBackups, ...localSnapshots].sort(
    (a, b) => b.savedAt - a.savedAt
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-extrabold">iCloud 跨端同步与设置</h2>
        <p className="text-xs text-slate-500">
          当前本机存储 {reviewLogs.length} 条复习事件 · {Object.keys(overrides).length} 条自定义桩/笔记
        </p>
      </div>

      {/* Private GitHub Gist Automatic Cloud Sync (Recommended) */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border-2 border-indigo-200/80 dark:border-indigo-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base">私有 GitHub Gist 无感自动云同步</h3>
                <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                  推荐方案
                </span>
              </div>
              <p className="text-xs text-slate-500">
                告别 iOS 选文件与 sync 2.json 副本！Mac 与 iPhone 填入同一 Token 后打开自动拉取、刷完 3 秒自动推送
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              gistConfig.token.trim()
                ? gistSyncState.status === 'error'
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
            }`}
          >
            {gistConfig.token.trim()
              ? gistSyncState.status === 'syncing'
                ? '云同步中…'
                : gistSyncState.status === 'error'
                  ? '同步异常'
                  : '已连接私有 Gist'
              : '未配置'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1 flex items-center gap-1">
              <KeyRound className="w-3.5 h-3.5" /> GitHub Token（仅需勾选 gist 权限，仅存本机不上传）
            </label>
            <div className="relative">
              <input
                type={showToken ? 'text' : 'password'}
                value={gistTokenInput}
                onChange={(e) => setGistTokenInput(e.target.value)}
                placeholder="ghp_xxxxxxxxxxxx"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-3 pr-9 py-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                title={showToken ? '隐藏 Token' : '显示 Token'}
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1">
              私有 Gist ID（留空自动查找或新建 Secret Gist）
            </label>
            <input
              type="text"
              value={gistIdInput}
              onChange={(e) => setGistIdInput(e.target.value)}
              placeholder="留空即可自动绑定"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={gistConfig.autoSync}
              onChange={(e) => void updateGistConfig({ autoSync: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            <span>自动云同步（打开/切回自动拉取，刷卡/改词防抖 3 秒自动推送）</span>
          </label>

          <button
            type="button"
            disabled={gistSyncing || !gistTokenInput.trim()}
            onClick={() => void handleGistSync()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${gistSyncing ? 'animate-spin' : ''}`} />
            {gistSyncing ? '正在云同步…' : '保存配置并立即云同步'}
          </button>
        </div>

        {gistSyncState.errorMessage && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            上次错误：{gistSyncState.errorMessage}
          </p>
        )}

        <div className="rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-bold text-indigo-800 dark:text-indigo-200">30 秒一次性配置：</div>
          <p>
            1. 打开 GitHub → Settings → Developer settings → Personal access tokens (Tokens classic) → Generate new token，<strong>只勾选 <code>gist</code></strong> 权限并复制。
          </p>
          <p>
            2. 在 Mac 与 iPhone 此处各粘贴一次点「立即云同步」，系统会自动创建一个仅本人可见的 <strong>Secret Gist</strong>（<code>memory-peg-sync.json</code>），之后永久无感双向同步。
          </p>
        </div>
      </div>

      {/* iCloud Sync Center */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base">iCloud Drive 无冲突同步中心</h3>
              <p className="text-xs text-slate-500">
                {lastSyncedAt
                  ? `上次同步：${new Date(lastSyncedAt).toLocaleString()}`
                  : '尚未同步过 · 采用事件日志并集合并，Mac 与 iPhone 离线各刷不冲突'}
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              localBridge.available
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
            }`}
          >
            {localBridge.available ? 'Mac 本地直连模式' : 'PWA 独立离线模式'}
          </span>
        </div>

        {/* Mac Local Bridge Panel */}
        {localBridge.available && (
          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3">
            <label className="flex items-start justify-between gap-3 cursor-pointer pb-2.5 border-b border-slate-200/70 dark:border-slate-700/70">
              <div>
                <div className="text-sm font-semibold">Mac 本地自动保存与同步</div>
                <p className="text-xs text-slate-500 mt-0.5">
                  打开或切回页面自动拉取 <code className="font-mono">sync.json</code>；刷卡/笔记/设置防抖 1.5 秒自动合并写回，改桩词同步安全回写{' '}
                  <code className="font-mono">数字桩.md</code>
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoSaveEnabled}
                onChange={(e) => updateSettings({ autoSaveEnabled: e.target.checked })}
                className="w-4 h-4 mt-1 accent-indigo-600 shrink-0"
              />
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1">
                同步文件路径（默认直接存在当前 Memory 文件夹下，随 iCloud 自动同步）
              </label>
              <input
                type="text"
                value={syncPathInput}
                onChange={(e) => setSyncPathInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
              {localBridge.pathError && (
                <p className="text-xs text-rose-500 mt-1">{localBridge.pathError}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={syncing}
                onClick={handleMacSync}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? '正在拉取合并并写回…' : '立即双向同步 iCloud Drive'}
              </button>

              {settings.autoSaveEnabled && (
                <span className="text-xs text-slate-500">
                  {autoSaveState.status === 'error' ? (
                    <button
                      type="button"
                      onClick={() => void retryAutoSave().catch(() => {})}
                      className="text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer"
                    >
                      自动保存失败：{autoSaveState.errorMessage || '点击重试'}
                    </button>
                  ) : autoSaveState.status === 'saving' || autoSaveState.status === 'pending' ? (
                    '自动保存中…'
                  ) : autoSaveState.lastSavedAt ? (
                    `最近自动保存：${new Date(autoSaveState.lastSavedAt).toLocaleTimeString()}`
                  ) : (
                    '已就绪，变更将自动保存'
                  )}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Universal / iPhone 17 Import & Export */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-sm font-bold hover:bg-indigo-100 dark:hover:bg-indigo-950/70 transition cursor-pointer">
            <CloudDownload className="w-4 h-4" />
            <span>从 iCloud 导入并合并 (sync.json)</span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportFile(file);
                e.target.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={handleExport}
            className="flex items-center justify-center gap-2 py-3.5 px-4 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-bold hover:opacity-90 transition cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            <span>导出保存到 iCloud (sync.json)</span>
          </button>
        </div>

        {lastMerge && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 px-3.5 py-2.5 text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              最近合并结果
              {lastMerge.sourceExportedAt
                ? `（源文件时间 ${new Date(lastMerge.sourceExportedAt).toLocaleString()}）`
                : ''}
              ：合入 <strong>{lastMerge.addedLogs}</strong> 条复习（累计 {lastMerge.totalLogs} 条）
              {(lastMerge.updatedDailyQuests ?? 0) > 0 && (
                <>
                  、同步 <strong>{lastMerge.updatedDailyQuests}</strong> 个闯关小关
                </>
              )}
              {(lastMerge.addedSessions ?? 0) > 0 && (
                <>
                  、新增 <strong>{lastMerge.addedSessions}</strong> 轮热身/实战
                </>
              )}
              {(lastMerge.updatedDailyNotes ?? 0) > 0 && (
                <>
                  、更新 <strong>{lastMerge.updatedDailyNotes}</strong> 篇复盘笔记
                </>
              )}
              、更新 {lastMerge.updatedOverrides} 条桩配置。
            </span>
          </div>
        )}

        {/* iPhone 17 Tips */}
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
          <div className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
            <Smartphone className="w-4 h-4 text-indigo-500" /> iCloud 文件同步说明（已修复多余文本文件与副本问题）
          </div>
          <p>
            1. 如不想手动导文件，强烈推荐直接使用上方「私有 GitHub Gist 无感自动云同步」，彻底免手动。
          </p>
          <p>
            2. 如继续使用 iCloud 文件：导出已移除多余标题参数，不会再生成 <code className="font-mono">文本.txt</code>；即使 iOS 因不覆盖重命名为 <code className="font-mono">sync 2.json</code>，Mac 端打开时也会自动无冲突合并进 <code className="font-mono">sync.json</code> 并自动归档清理副本。
          </p>
        </div>
      </div>

      {/* Sync Backup & Point-in-Time Restore Center */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base">sync.json 自动备份与历史版本恢复</h3>
              <p className="text-xs text-slate-500">
                {localBridge.available
                  ? 'Mac 端自动在 backups/ 保留近 30 天每日快照 + 当天近 5 次快照；回滚前自动备份当前状态'
                  : '本机自动保留近 14 天每日快照，也可点上方导入按钮从 iCloud backups/ 恢复任意日期文件'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingBackups}
            onClick={handleRefreshBackups}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-indigo-400 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingBackups ? 'animate-spin' : ''}`} />
            刷新列表
          </button>
        </div>

        {allBackups.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-4 text-xs text-slate-500 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-400 shrink-0" />
            <span>暂无历史备份快照，完成一次刷卡或同步后会自动生成完好备份。</span>
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {allBackups.map((snap) => {
              const key = `${snap.source}:${snap.id}`;
              const isConfirming = confirmRestoreKey === key;
              const isRestoring = restoringKey === key;
              const kindLabel =
                snap.kind === 'daily'
                  ? '每日快照'
                  : snap.kind === 'recent'
                    ? '近期快照'
                    : '回滚前快照';
              return (
                <div
                  key={key}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold">
                        {new Date(snap.savedAt).toLocaleString()}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          snap.kind === 'daily'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                            : snap.kind === 'pre-restore'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                              : 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300'
                        }`}
                      >
                        {kindLabel}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-[10px] text-slate-600 dark:text-slate-300">
                        {snap.source === 'mac-file' ? 'Mac backups/' : '本机快照'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                      <span>{snap.reviewLogsCount} 条复习</span>
                      <span>· {snap.overridesCount} 条自定义</span>
                      {snap.sessionsCount > 0 && <span>· {snap.sessionsCount} 轮热身/实战</span>}
                      {snap.dailyNotesCount > 0 && <span>· {snap.dailyNotesCount} 篇笔记</span>}
                      <span>· {snap.hasPegsMarkdown ? '含 110 桩词库' : '无词库'}</span>
                      {snap.sizeBytes ? <span>· {formatBytes(snap.sizeBytes)}</span> : null}
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={() => setConfirmRestoreKey(null)}
                        className="px-2.5 py-1.5 rounded-xl text-xs bg-slate-200 dark:bg-slate-700 cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={() => void handleConfirmRestore(snap)}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                      >
                        {isRestoring ? '恢复中…' : '确认回滚'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreKey(key)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> 恢复到此版本
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Learning & 21-day Plan Settings */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <h3 className="font-bold text-base">21 天计划与训练参数</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              21 天计划首选起步体系
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'zh', label: '先攻中文桩' },
                { id: 'en', label: '先攻 Major System' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ primaryTrack: opt.id as 'zh' | 'en' })}
                  className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                    settings.primaryTrack === opt.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">21 天计划起始日期</label>
            <input
              type="date"
              value={settings.planStartDate}
              onChange={(e) => updateSettings({ planStartDate: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              每日新学数字桩上限：{settings.dailyNewLimit} 个
            </label>
            <input
              type="range"
              min={5}
              max={30}
              step={5}
              value={settings.dailyNewLimit}
              onChange={(e) => updateSettings({ dailyNewLimit: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              条件反射反应时目标（绿灯阈值）：{(settings.targetResponseMs / 1000).toFixed(1)}s
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {[1000, 1200, 1500, 2000].map((ms) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => updateSettings({ targetResponseMs: ms })}
                  className={`py-1.5 rounded-xl font-mono text-xs font-bold border cursor-pointer ${
                    settings.targetResponseMs === ms
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {(ms / 1000).toFixed(1)}s
                </button>
              ))}
            </div>
          </div>
        </div>

        <label className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
          <span className="text-sm">卡片正面实时显示计时器（关闭后仍后台统计反应时）</span>
          <input
            type="checkbox"
            checked={settings.showTimerDuringCard}
            onChange={(e) => updateSettings({ showTimerDuringCard: e.target.checked })}
            className="w-4 h-4 accent-indigo-600"
          />
        </label>
      </div>

      {/* TTS & Appearance */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-indigo-500" /> 美式发音 TTS 与外观
          </h3>
          <button
            type="button"
            onClick={() =>
              speakEnglishWord('memory', { rate: settings.ttsRate, voiceName: settings.ttsVoiceName })
            }
            className="px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-xs font-semibold cursor-pointer"
          >
            试听 "memory"
          </button>
        </div>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-sm">英文 / 双语卡片翻面自动朗读发音</span>
          <input
            type="checkbox"
            checked={settings.ttsAutoPlay}
            onChange={(e) => updateSettings({ ttsAutoPlay: e.target.checked })}
            className="w-4 h-4 accent-indigo-600"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">英文发音人</label>
            <select
              value={settings.ttsVoiceName}
              onChange={(e) => updateSettings({ ttsVoiceName: e.target.value })}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
            >
              <option value="">自动优选美式英语 (en-US)</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              朗读语速：{settings.ttsRate.toFixed(2)}x
            </label>
            <input
              type="range"
              min={0.7}
              max={1.3}
              step={0.05}
              value={settings.ttsRate}
              onChange={(e) => updateSettings({ ttsRate: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="text-sm font-medium">界面主题</span>
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
            {[
              { id: 'system', label: '跟随系统' },
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'dark', label: '深色', icon: Moon },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateSettings({ theme: t.id as 'system' | 'light' | 'dark' })}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  settings.theme === t.id
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* App Version & PWA Update */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h4 className="text-sm font-bold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-indigo-500" /> 应用版本与离线更新
            <span className="ml-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-mono text-[11px] font-bold">
              {appVersion}
            </span>
          </h4>
          <p className="text-xs text-slate-500">
            构建时间：<span className="font-mono">{buildTimeLabel}</span>
          </p>
          <p className="text-[11px] text-slate-400">
            通过 GitHub 推送更新后约 1 分钟部署完成，iPhone 联网打开会自动检测，也可点此手动刷新。
          </p>
        </div>

        {pwaState.needRefresh ? (
          <button
            type="button"
            disabled={pwaState.updating}
            onClick={() => void applyPwaUpdate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pwaState.updating ? 'animate-spin' : ''}`} />
            {pwaState.updating ? '正在更新…' : '发现新版本 · 立即更新'}
          </button>
        ) : (
          <button
            type="button"
            disabled={pwaState.checking}
            onClick={handleCheckUpdate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-indigo-400 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pwaState.checking ? 'animate-spin' : ''}`} />
            {pwaState.checking ? '检查中…' : '检查应用更新'}
          </button>
        )}
      </div>

      {/* Danger Zone */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-rose-200/70 dark:border-rose-900/60 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-rose-700 dark:text-rose-400">重置本机复习进度</h4>
          <p className="text-xs text-slate-500">清空本机 FSRS 调度与反应时日志（保留个人笔记、配图和桩词修改）</p>
        </div>
        {confirmReset ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="px-3 py-1.5 rounded-xl text-xs bg-slate-100 dark:bg-slate-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                await resetAllProgress();
                setConfirmReset(false);
              }}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-rose-600 text-white cursor-pointer"
            >
              确认清空
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> 清空进度
          </button>
        )}
      </div>
    </div>
  );
};
