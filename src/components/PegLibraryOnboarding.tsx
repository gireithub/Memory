import React, { useState } from 'react';
import { Cloud, CloudDownload, FileText, Flame, Lock, Smartphone } from 'lucide-react';
import { usePegStore, useSyncStore, useUiStore } from '../stores';

interface PegLibraryOnboardingProps {
  onOpenWarmup: () => void;
  onOpenGistSync: () => void;
}

export const PegLibraryOnboarding: React.FC<PegLibraryOnboardingProps> = ({
  onOpenWarmup,
  onOpenGistSync,
}) => {
  const importPegsMarkdownFile = usePegStore((s) => s.importPegsMarkdownFile);
  const importSyncFile = useSyncStore((s) => s.importSyncFile);
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const toast = useUiStore((s) => s.toast);

  const [busy, setBusy] = useState<'sync' | 'md' | null>(null);

  const handleSyncFile = async (file: File) => {
    setBusy('sync');
    try {
      await importSyncFile(file);
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入 sync.json 失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleMarkdownFile = async (file: File) => {
    setBusy('md');
    try {
      await importPegsMarkdownFile(file);
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入 数字桩.md 失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 p-4 safe-top safe-bottom">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-6 sm:p-7 space-y-6">
        <div className="space-y-3 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-indigo-600 text-white flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">导入你的私有数字桩词库</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              为保护隐私，你的 110×2 中英文对应关系不会上传到 GitHub，也不会打包进公开网页。导入一次后将永久缓存在本机离线使用。
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <label className="touch-btn flex items-center justify-center gap-2.5 w-full py-3 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors cursor-pointer">
            <CloudDownload className="w-4 h-4 shrink-0" />
            <span>
              {busy === 'sync' ? '正在导入 sync.json…' : '导入 sync.json（推荐）'}
            </span>
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy !== null}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleSyncFile(file);
                e.target.value = '';
              }}
            />
          </label>
          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 -mt-1.5">
            一步恢复私有词库 + FSRS 复习进度 + 个人笔记与配图（自动兼容 V1 / V2 包）
          </p>

          <label className="touch-btn flex items-center justify-center gap-2.5 w-full py-2.5 px-4 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-[#1e293b]/70 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:border-indigo-400 transition-colors cursor-pointer">
            <FileText className="w-4 h-4 shrink-0 text-indigo-500" />
            <span>{busy === 'md' ? '正在解析 数字桩.md…' : '仅导入 数字桩.md 词库文件'}</span>
            <input
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              disabled={busy !== null}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleMarkdownFile(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/60 border border-slate-200/80 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
          <div className="font-semibold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
            <Smartphone className="w-4 h-4 text-indigo-500" />
            {localBridgeAvailable ? 'Mac 本地提示' : 'iPhone 17 导入路径'}
          </div>
          {localBridgeAvailable ? (
            <p className="leading-relaxed">
              未在项目根目录检测到有效的 <code className="font-mono">数字桩.md</code>（需含 110 条记录）。请确认文件位置，或直接选择上方按钮手动导入。
            </p>
          ) : (
            <p className="leading-relaxed">
              点击上方按钮后，可在「文件」中选择 Mac 导出的 <code className="font-mono">sync.json</code> 或{' '}
              <code className="font-mono">数字桩.md</code>；若已在 Mac 开启「私有 GitHub Gist 云同步」，可直接点下方「通过 GitHub Gist 拉取词库」填入同一 Token 自动同步全部词库与进度。
            </p>
          )}
        </div>

        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
          <button
            type="button"
            onClick={onOpenGistSync}
            className="touch-btn w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-900/60 hover:bg-sky-100/80 dark:hover:bg-sky-900/40 transition-colors cursor-pointer"
          >
            <Cloud className="w-4 h-4" />
            <span>通过私有 GitHub Gist 云同步拉取词库与进度</span>
          </button>

          <button
            type="button"
            onClick={onOpenWarmup}
            className="touch-btn w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
          >
            <Flame className="w-4 h-4" />
            <span>暂不导入，先练 1～9, 0 Major System 辅音规则热身</span>
          </button>
        </div>
      </div>
    </div>
  );
};
