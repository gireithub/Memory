import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  FileJson,
  Globe,
  KeyRound,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { useSyncStore, useUiStore } from '../../stores';
import type { MergeSummary } from '../../types/peg';

export const SyncCenterPanel: React.FC = () => {
  const settings = useSyncStore((s) => s.settings);
  const gistConfig = useSyncStore((s) => s.gistConfig);
  const gistSyncState = useSyncStore((s) => s.gistSyncState);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const localBridge = useSyncStore((s) => s.localBridge);
  const autoSaveState = useSyncStore((s) => s.autoSaveState);
  const updateSettings = useSyncStore((s) => s.updateSettings);
  const updateGistConfig = useSyncStore((s) => s.updateGistConfig);
  const syncWithGitHubGist = useSyncStore((s) => s.syncWithGitHubGist);
  const syncWithMacICloud = useSyncStore((s) => s.syncWithMacICloud);
  const retryAutoSave = useSyncStore((s) => s.retryAutoSave);
  const importSyncFile = useSyncStore((s) => s.importSyncFile);
  const exportSyncFile = useSyncStore((s) => s.exportSyncFile);
  const toast = useUiStore((s) => s.toast);

  const [syncPathInput, setSyncPathInput] = useState(settings.icloudSyncPath);
  const [gistTokenInput, setGistTokenInput] = useState(gistConfig.token);
  const [gistIdInput, setGistIdInput] = useState(gistConfig.gistId);
  const [showToken, setShowToken] = useState(false);
  const [gistSyncing, setGistSyncing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastMerge, setLastMerge] = useState<MergeSummary | null>(null);

  useEffect(() => {
    setSyncPathInput(settings.icloudSyncPath);
  }, [settings.icloudSyncPath]);

  useEffect(() => {
    setGistTokenInput(gistConfig.token);
    setGistIdInput(gistConfig.gistId);
  }, [gistConfig.gistId, gistConfig.token]);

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
      // Toast already shown inside syncCoordinator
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

  const handleExport = async (includeMedia: boolean) => {
    try {
      await exportSyncFile({ includeMedia });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        toast(err instanceof Error ? err.message : '导出失败', 'error');
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Private GitHub Gist Dual-File V2 Cloud Sync */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-indigo-200/80 dark:border-indigo-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200/70 dark:border-indigo-900/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Globe className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-sm sm:text-base">私有 GitHub Gist 无感自动云同步</h3>
                <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                  V2 双文件 · ETag 304
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                核心进度（memory-peg-sync.json）与配图（memory-peg-media.json）物理分离，无变更 304 零流量跳过
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
              gistConfig.token.trim()
                ? gistSyncState.status === 'error'
                  ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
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
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1 flex items-center gap-1">
              <KeyRound className="w-3.5 h-3.5" /> GitHub Token（仅需勾选 gist 权限，仅存本机）
            </label>
            <div className="relative">
              <input
                type={showToken ? 'text' : 'password'}
                value={gistTokenInput}
                onChange={(e) => setGistTokenInput(e.target.value)}
                placeholder="ghp_xxxxxxxxxxxx"
                className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#0b1120] pl-3 pr-9 py-2 text-xs font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="touch-btn absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label={showToken ? '隐藏 Token' : '显示 Token'}
                title={showToken ? '隐藏 Token' : '显示 Token'}
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
              私有 Gist ID（留空自动查找或新建 Secret Gist）
            </label>
            <input
              type="text"
              value={gistIdInput}
              onChange={(e) => setGistIdInput(e.target.value)}
              placeholder="留空即可自动绑定"
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#0b1120] px-3 py-2 text-xs font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="touch-btn inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={gistConfig.autoSync}
              onChange={(e) => void updateGistConfig({ autoSync: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
            <span>自动云同步（打开/切回自动检查 ETag，刷卡/改词防抖 3 秒自动推送）</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {(gistConfig.token.trim() || gistTokenInput.trim()) && (
              <button
                type="button"
                disabled={gistSyncing}
                onClick={async () => {
                  try {
                    await updateGistConfig({ token: '', gistId: '' });
                    setGistTokenInput('');
                    setGistIdInput('');
                    toast('已清除本机保存的 GitHub Token', 'info');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : '清除 Token 失败', 'error');
                  }
                }}
                className="touch-btn px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-40 transition-colors cursor-pointer"
              >
                清除 Token
              </button>
            )}
            <button
              type="button"
              disabled={gistSyncing || !gistTokenInput.trim()}
              onClick={() => void handleGistSync()}
              className="touch-btn inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${gistSyncing ? 'animate-spin' : ''}`} />
              {gistSyncing ? '正在云同步…' : '保存配置并立即云同步'}
            </button>
          </div>
        </div>

        {gistSyncState.errorMessage && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            上次错误：{gistSyncState.errorMessage}
          </p>
        )}

        <div className="rounded-xl bg-indigo-50/50 dark:bg-indigo-950/25 border border-indigo-200/60 dark:border-indigo-900/50 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-bold text-indigo-800 dark:text-indigo-200">30 秒一次性配置：</div>
          <p>
            1. 打开 GitHub → Settings → Developer settings → Personal access tokens (classic) → Generate new token，
            <strong>只勾选 <code>gist</code></strong> 权限并复制。
          </p>
          <p>
            2. 在 Mac 与 iPhone 此处各粘贴一次点「立即云同步」，系统会自动维护仅本人可见的 <strong>Secret Gist</strong>（
            <code>memory-peg-sync.json</code> + 按需同步 <code>memory-peg-media.json</code>）。
          </p>
        </div>
      </div>

      {/* Mac Local Bridge / Manual Import-Export */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200/70 dark:border-sky-900/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Cloud className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base">本地文件 / iCloud Drive 同步中心</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {lastSyncedAt
                  ? `上次同步：${new Date(lastSyncedAt).toLocaleString()}`
                  : '尚未同步过 · 采用 V2 CRDT 合并与媒体分离存储，Mac 与 iPhone 离线各刷不冲突'}
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
              localBridge.available
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
                : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900'
            }`}
          >
            {localBridge.available ? 'Mac 本地直连模式' : 'PWA 独立离线模式'}
          </span>
        </div>

        {localBridge.available && (
          <div className="rounded-xl bg-slate-50 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 p-3.5 space-y-3">
            <label className="flex items-start justify-between gap-3 cursor-pointer pb-2.5 border-b border-slate-200/70 dark:border-slate-800">
              <div>
                <div className="text-sm font-semibold">Mac 本地自动保存与同步</div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  核心进度写入 <code className="font-mono">sync.json</code>、配图按需写入同目录{' '}
                  <code className="font-mono">sync-media.json</code>；本机或跨端改词自动回写{' '}
                  <code className="font-mono">数字桩.md</code>
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoSaveEnabled}
                onChange={(e) => void updateSettings({ autoSaveEnabled: e.target.checked })}
                className="w-4 h-4 mt-1 accent-indigo-600 shrink-0"
              />
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                同步文件路径（默认 ~/Downloads/Code/Memory/sync.json；也可改为 iCloud Drive 路径）
              </label>
              <input
                type="text"
                value={syncPathInput}
                onChange={(e) => setSyncPathInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-mono focus:outline-none focus:border-indigo-500"
              />
              {localBridge.pathError && (
                <p className="text-xs text-rose-500 mt-1">{localBridge.pathError}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleMacSync()}
                className="touch-btn w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? '正在拉取合并并写回…' : '立即双向同步 sync.json'}
              </button>

              {settings.autoSaveEnabled && (
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {autoSaveState.status === 'error' ? (
                    <button
                      type="button"
                      onClick={() => void retryAutoSave().catch(() => {})}
                      className="touch-btn text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer"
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

        {/* Manual Import & Dual Export Options */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label
            className={`touch-btn flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl border border-indigo-200/80 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/35 text-indigo-700 dark:text-indigo-300 text-xs sm:text-sm font-bold transition-colors ${
              syncing
                ? 'opacity-50 pointer-events-none'
                : 'hover:bg-indigo-100 dark:hover:bg-indigo-950/60 cursor-pointer'
            }`}
          >
            <CloudDownload className="w-4 h-4 shrink-0" />
            <span>{syncing ? '同步处理中…' : '导入并合并 sync.json'}</span>
            <input
              type="file"
              accept=".json,application/json"
              disabled={syncing}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => void handleExport(true)}
            className="touch-btn flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs sm:text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer"
          >
            <CloudUpload className="w-4 h-4 shrink-0" />
            <span>导出完整包（含配图，iPhone 推荐）</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport(false)}
            className="touch-btn flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl bg-white dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold hover:border-indigo-400 transition-colors cursor-pointer"
          >
            <FileJson className="w-4 h-4 shrink-0" />
            <span>导出轻量核心包（不含配图）</span>
          </button>
        </div>

        {lastMerge && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/45 border border-emerald-200/70 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200 px-3.5 py-2.5 text-xs tabular-nums">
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
              {(lastMerge.updatedMedia ?? 0) > 0 && (
                <>
                  、同步 <strong>{lastMerge.updatedMedia}</strong> 张配图
                </>
              )}
              、更新 <strong>{lastMerge.updatedOverrides}</strong> 条桩配置。
            </span>
          </div>
        )}

        <div className="rounded-xl bg-slate-50 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
            <Smartphone className="w-3.5 h-3.5 text-indigo-500" /> 兼容性与多端说明
          </div>
          <p>
            1. 导入支持 V1 旧版与 V2 新版 <code className="font-mono">sync.json</code> 自动无损迁移，旧版内嵌配图会自动拆分为独立媒体库存储。
          </p>
          <p>
            2. Mac 与 iPhone 跨端同步推荐开启上方私有 Gist 自动云同步；手动导入 iPhone 时选择「导出完整包（含配图）」即可单文件迁移全部进度与配图。
          </p>
          <p>
            3. 私有 Gist 仅同步最新合并态与配图，不同步本机历史快照；iPhone 端请通过「添加到主屏幕」以 PWA 使用以防浏览器清缓存，若需长期多层归档建议 Mac 端同时绑定同一 Gist（拉取后自动归档至 Mac <code className="font-mono">backups/</code>）。
          </p>
          <p>
            4. 开启 Gist 自动云同步时，执行下方「恢复到此版本」会同步把回滚结果覆盖写入云端 Gist，避免下次同步时旧进度或重置标记回流。
          </p>
        </div>
      </div>
    </div>
  );
};
