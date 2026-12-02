import React, { useEffect, useState } from 'react';
import { History, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { useSyncStore, useUiStore } from '../../stores';
import type { BackupSnapshotMeta } from '../../types/peg';

function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const BackupsPanel: React.FC = () => {
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const macBackups = useSyncStore((s) => s.macBackups);
  const localSnapshots = useSyncStore((s) => s.localSnapshots);
  const refreshBackups = useSyncStore((s) => s.refreshBackups);
  const restoreFromBackup = useSyncStore((s) => s.restoreFromBackup);
  const toast = useUiStore((s) => s.toast);

  const [confirmRestoreKey, setConfirmRestoreKey] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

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
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-900/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4.5 h-4.5" />
          </div>
          <div>
            <h3 className="font-bold text-sm sm:text-base">自动备份与历史版本恢复</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {localBridgeAvailable
                ? 'Mac 端在 backups/ 保留近 30 天每日快照 + 当天近 5 次快照；回滚前自动备份当前状态'
                : '本机 IndexedDB 保留近 14 天轻量元数据快照，回滚前自动备份当前状态'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loadingBackups}
          onClick={() => void handleRefreshBackups()}
          className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] text-xs font-semibold hover:border-indigo-400 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingBackups ? 'animate-spin' : ''}`} />
          刷新列表
        </button>
      </div>

      {allBackups.length === 0 ? (
        <div className="rounded-xl bg-slate-50 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-400 shrink-0" />
          <span>暂无历史备份快照，完成一次刷卡或同步后会自动生成完好备份。</span>
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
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
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b1120] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-xs font-bold tabular-nums">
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
                    <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300">
                      {snap.source === 'mac-file' ? 'Mac backups/' : '本机快照'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 tabular-nums">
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
                      className="touch-btn px-2.5 py-1.5 rounded-xl text-xs bg-slate-200 dark:bg-slate-800 cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() => void handleConfirmRestore(snap)}
                      className="touch-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      {isRestoring ? '恢复中…' : '确认回滚'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRestoreKey(key)}
                    className="touch-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#111827] hover:border-indigo-400 transition-colors cursor-pointer shrink-0"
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
  );
};
