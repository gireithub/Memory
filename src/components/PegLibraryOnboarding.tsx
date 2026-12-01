import React, { useState } from 'react';
import { CloudDownload, FileText, Flame, Lock, Smartphone } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface PegLibraryOnboardingProps {
  onOpenWarmup: () => void;
}

export const PegLibraryOnboarding: React.FC<PegLibraryOnboardingProps> = ({ onOpenWarmup }) => {
  const { importSyncFile, importPegsMarkdownFile, localBridge, toast } = useApp();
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
    <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 safe-top safe-bottom">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6 sm:p-7 space-y-6">
        <div className="space-y-3 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-md">
            <Lock className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">导入你的私有数字桩词库</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              为保护隐私，你的 110×2 中英文对应关系不会上传到 GitHub，也不会打包进公开网页。导入一次后将永久缓存在本机离线使用。
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <label className="flex items-center justify-center gap-2.5 w-full py-3.5 px-4 rounded-2xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition shadow-sm cursor-pointer">
            <CloudDownload className="w-4 h-4 shrink-0" />
            <span>
              {busy === 'sync' ? '正在导入 sync.json…' : '从 iCloud 导入 sync.json（推荐）'}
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
          <p className="text-[11px] text-center text-slate-500 -mt-1.5">
            一步恢复私有词库 + FSRS 复习进度 + 个人笔记与配图
          </p>

          <label className="flex items-center justify-center gap-2.5 w-full py-3 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 text-sm font-semibold hover:border-indigo-400 transition cursor-pointer">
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

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
          <div className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
            <Smartphone className="w-4 h-4 text-indigo-500" />
            {localBridge.available ? 'Mac 本地提示' : 'iPhone 17 导入路径'}
          </div>
          {localBridge.available ? (
            <p>
              未在项目根目录检测到有效的 <code className="font-mono">数字桩.md</code>（需含 110 条记录）。请确认文件位置，或直接选择上方按钮手动导入。
            </p>
          ) : (
            <p>
              点击上方按钮后，在 iOS「文件」中选择{' '}
              <code className="font-mono">iCloud 云盘 → 文稿 → Code → Memory</code> 目录下的{' '}
              <code className="font-mono">sync.json</code>（先在 Mac 启动一次即可自动生成含词库的同步包）或{' '}
              <code className="font-mono">数字桩.md</code>。
            </p>
          )}
        </div>

        <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onOpenWarmup}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition cursor-pointer"
          >
            <Flame className="w-4 h-4" />
            <span>暂不导入，先练 0～9 Major System 辅音规则热身</span>
          </button>
        </div>
      </div>
    </div>
  );
};
