import React, { useEffect, useMemo, useState } from 'react';
import { History, PlusCircle, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { useSyncStore, useUiStore } from '../../stores';
import type {
  BackupSafetyReason,
  BackupSnapshotMeta,
  BackupTierKind,
} from '../../types/peg';

type TierFilter = 'all' | 'safety' | 'recent' | 'daily' | 'archive';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const TIER_BADGE_META: Record<BackupTierKind, { label: string; cls: string }> = {
  safety: {
    label: '安全保护',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  'pre-restore': {
    label: '安全保护',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
  recent: {
    label: '近期快照',
    cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
  },
  daily: {
    label: '每日快照',
    cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  weekly: {
    label: '每周快照',
    cls: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
  },
  monthly: {
    label: '每月快照',
    cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
  },
};

const SAFETY_REASON_LABELS: Record<BackupSafetyReason, string> = {
  manual: '手动备份',
  'pre-restore': '回滚前',
  'pre-reset': '重置前',
  'pre-import': '导入前',
  'data-drop': '防回退',
  'duplicate-absorb': '冲突合并前',
};

function matchesFilter(kind: BackupTierKind, filter: TierFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'safety') return kind === 'safety' || kind === 'pre-restore';
  if (filter === 'archive') return kind === 'weekly' || kind === 'monthly';
  return kind === filter;
}

export const BackupsPanel: React.FC = () => {
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const macBackups = useSyncStore((s) => s.macBackups);
  const localSnapshots = useSyncStore((s) => s.localSnapshots);
  const refreshBackups = useSyncStore((s) => s.refreshBackups);
  const createManualBackup = useSyncStore((s) => s.createManualBackup);
  const restoreFromBackup = useSyncStore((s) => s.restoreFromBackup);
  const toast = useUiStore((s) => s.toast);

  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [confirmRestoreKey, setConfirmRestoreKey] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);

  useEffect(() => {
    void refreshBackups().catch(() => {});
  }, [refreshBackups]);

  const handleRefreshBackups = async () => {
    setLoadingBackups(true);
    try {
      await refreshBackups();
    } catch (err) {
      toast(err instanceof Error ? err.message : '刷新备份列表失败', 'error');
    } finally {
      setLoadingBackups(false);
    }
  };

  const handleCreateManualBackup = async () => {
    setCreatingBackup(true);
    try {
      await createManualBackup();
    } catch (err) {
      toast(err instanceof Error ? err.message : '创建手动备份失败', 'error');
    } finally {
      setCreatingBackup(false);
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

  const allBackups = useMemo<BackupSnapshotMeta[]>(
    () => [...macBackups, ...localSnapshots].sort((a, b) => b.savedAt - a.savedAt),
    [localSnapshots, macBackups]
  );

  const filterCounts = useMemo(() => {
    let safety = 0;
    let recent = 0;
    let daily = 0;
    let archive = 0;
    for (const snap of allBackups) {
      if (snap.kind === 'safety' || snap.kind === 'pre-restore') safety += 1;
      else if (snap.kind === 'recent') recent += 1;
      else if (snap.kind === 'daily') daily += 1;
      else if (snap.kind === 'weekly' || snap.kind === 'monthly') archive += 1;
    }
    return { all: allBackups.length, safety, recent, daily, archive };
  }, [allBackups]);

  const macTotalBytes = useMemo(
    () => macBackups.reduce((sum, b) => sum + (b.sizeBytes ?? 0), 0),
    [macBackups]
  );

  const visibleBackups = useMemo(
    () => allBackups.filter((snap) => matchesFilter(snap.kind, tierFilter)),
    [allBackups, tierFilter]
  );

  const filterOptions: readonly { id: TierFilter; label: string; count: number }[] = [
    { id: 'all', label: '全部', count: filterCounts.all },
    { id: 'safety', label: '安全保护', count: filterCounts.safety },
    { id: 'recent', label: '近期', count: filterCounts.recent },
    { id: 'daily', label: '每日', count: filterCounts.daily },
    { id: 'archive', label: '周 / 月', count: filterCounts.archive },
  ];

  return (
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-900/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
            <ShieldCheck className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-sm sm:text-base">自动备份与历史版本恢复</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              {localBridgeAvailable
                ? 'Mac backups/ 分层留存：近期每≥10分钟1份(留12) · 每日14天 · 每周8周 · 每月12月 · 安全保险箱10份；列表同时展示当前浏览器 IndexedDB 本机快照（本机快照不跨端同步）'
                : '本机 IndexedDB 轻量分层留存（仅存当前设备、不含配图、不跨端同步）：近期6份 · 每日14天 · 每周4周 · 每月6月 · 安全保护5份'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={creatingBackup}
            onClick={() => void handleCreateManualBackup()}
            className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            {creatingBackup ? '备份中…' : '立即手动备份'}
          </button>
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
      </div>

      {/* Filter pills + total count / disk usage */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="按备份层级筛选"
          className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800"
        >
          {filterOptions.map((opt) => {
            const active = tierFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTierFilter(opt.id)}
                className={`touch-btn px-2.5 py-1 rounded-[10px] text-[11px] font-semibold transition-colors cursor-pointer border tabular-nums ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
                <span className="ml-1 opacity-65">{opt.count}</span>
              </button>
            );
          })}
        </div>

        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          共 {allBackups.length} 份快照
          {localBridgeAvailable && macBackups.length > 0 && (
            <>
              {' '}
              · Mac 占用 <strong className="text-slate-700 dark:text-slate-200">{formatBytes(macTotalBytes)}</strong>
            </>
          )}
        </div>
      </div>

      {visibleBackups.length === 0 ? (
        <div className="rounded-xl bg-slate-50 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-400 shrink-0" />
          <span>
            {allBackups.length === 0
              ? '暂无历史备份快照，完成一次刷卡、同步或点击「立即手动备份」即可生成。'
              : '当前分类下暂无快照，可切换其他层级查看。'}
          </span>
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {visibleBackups.map((snap) => {
            const key = `${snap.source}:${snap.id}`;
            const isConfirming = confirmRestoreKey === key;
            const isRestoring = restoringKey === key;
            const badge = TIER_BADGE_META[snap.kind] ?? TIER_BADGE_META.recent;
            const reasonLabel =
              snap.reason
                ? SAFETY_REASON_LABELS[snap.reason]
                : snap.kind === 'pre-restore'
                  ? '回滚前'
                  : null;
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
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {reasonLabel && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/20">
                        {reasonLabel}
                      </span>
                    )}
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
