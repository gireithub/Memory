import React, { useState, useSyncExternalStore } from 'react';
import { RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import {
  applyPwaUpdate,
  checkForPwaUpdate,
  getAppBuildTime,
  getAppVersion,
  getPwaUpdateState,
  subscribePwaUpdate,
} from '../../core/pwaUpdater';
import { useProgressStore, useUiStore } from '../../stores';

function formatBuildTime(iso: string): string {
  if (!iso) return '本地开发版本';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export const SystemPanel: React.FC = () => {
  const resetAllProgress = useProgressStore((s) => s.resetAllProgress);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);
  const toast = useUiStore((s) => s.toast);

  const pwaState = useSyncExternalStore(subscribePwaUpdate, getPwaUpdateState);
  const appVersion = getAppVersion();
  const buildTimeLabel = formatBuildTime(getAppBuildTime());

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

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

  return (
    <div className="space-y-4">
      {/* App Version & PWA Update */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h4 className="text-sm font-bold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-indigo-500" /> 应用版本与离线更新
            <span className="ml-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-900/60 font-mono text-[11px] font-bold tabular-nums">
              {appVersion}
            </span>
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            构建时间：<span className="font-mono tabular-nums">{buildTimeLabel}</span>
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
            className="touch-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pwaState.updating ? 'animate-spin' : ''}`} />
            {pwaState.updating ? '正在更新…' : '发现新版本 · 立即更新'}
          </button>
        ) : (
          <button
            type="button"
            disabled={pwaState.checking}
            onClick={() => void handleCheckUpdate()}
            className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] hover:border-indigo-400 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pwaState.checking ? 'animate-spin' : ''}`} />
            {pwaState.checking ? '检查中…' : '检查应用更新'}
          </button>
        )}
      </div>

      {/* Danger Zone */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-rose-200/80 dark:border-rose-900/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 max-w-xl">
          <h4 className="text-sm font-bold text-rose-700 dark:text-rose-400">
            清空本机与跨端复习进度
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            清空 FSRS 调度、复习流水、热身/实战记录与每日闯关，并写入全局重置水位线（
            <code className="font-mono">progressResetAt</code>
            ）防止其他设备同步时旧记录复活；个人复盘笔记、配图和桩词修改均完整保留，且清空前自动留存安全恢复快照。
          </p>
          {progressResetAt > 0 && (
            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
              上次全局重置水位线：{new Date(progressResetAt).toLocaleString()}
            </p>
          )}
        </div>

        {confirmReset ? (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resetting}
              onClick={() => setConfirmReset(false)}
              className="touch-btn px-3 py-1.5 rounded-xl text-xs bg-slate-100 dark:bg-slate-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={resetting}
              onClick={async () => {
                setResetting(true);
                try {
                  await resetAllProgress();
                  setConfirmReset(false);
                } catch (err) {
                  toast(err instanceof Error ? err.message : '清空进度失败，请重试', 'error');
                } finally {
                  setResetting(false);
                }
              }}
              className="touch-btn px-3.5 py-1.5 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
            >
              {resetting ? '清空中…' : '确认清空进度'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" /> 清空进度
          </button>
        )}
      </div>
    </div>
  );
};
