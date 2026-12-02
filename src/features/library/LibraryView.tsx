import React, { useMemo, useState } from 'react';
import {
  Download,
  Flag,
  HardDriveUpload,
  Image as ImageIcon,
  PencilLine,
  Search,
  Upload,
  Volume2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PEG_GROUPS } from '../../core/pegParser';
import { speakEnglishWord } from '../../core/tts';

type FilterKind = 'all' | 'weak-zh' | 'weak-en' | 'weak-both' | 'modified' | 'withImage';

export const LibraryView: React.FC = () => {
  const {
    pegs,
    settings,
    localBridge,
    setEditingPegNum,
    importPegsMarkdownFile,
    exportUpdatedMarkdown,
    writeUpdatedMarkdownToDisk,
    toast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [filterKind, setFilterKind] = useState<FilterKind>('all');
  const [writing, setWriting] = useState(false);

  const handleImportMarkdown = async (file: File) => {
    try {
      await importPegsMarkdownFile(file);
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入 数字桩.md 失败', 'error');
    }
  };

  const modifiedCount = useMemo(() => pegs.filter((p) => p.isModifiedFromSource).length, [pegs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pegs.filter((p) => {
      if (group !== 'all' && p.group !== group) return false;
      if (filterKind === 'weak-zh' && !p.flaggedWeakTracks.zh) return false;
      if (filterKind === 'weak-en' && !p.flaggedWeakTracks.en) return false;
      if (filterKind === 'weak-both' && !p.flaggedWeakTracks.both) return false;
      if (filterKind === 'modified' && !p.isModifiedFromSource) return false;
      if (filterKind === 'withImage' && !p.imageDataUrl) return false;
      if (!q) return true;
      return (
        p.num.includes(q) ||
        p.zhWord.toLowerCase().includes(q) ||
        p.zhHint.toLowerCase().includes(q) ||
        p.enWord.toLowerCase().includes(q) ||
        p.enMeaning.toLowerCase().includes(q) ||
        p.enCode.toLowerCase().includes(q) ||
        p.personalNote.toLowerCase().includes(q)
      );
    });
  }, [filterKind, group, pegs, query]);

  const handleWriteDisk = async () => {
    setWriting(true);
    try {
      await writeUpdatedMarkdownToDisk();
    } catch (err) {
      toast(err instanceof Error ? err.message : '写回失败', 'error');
    } finally {
      setWriting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold">数字桩词库与弱桩管理</h2>
          <p className="text-xs text-slate-500">
            共 110 桩 · 已相对原文件自定义修改 <strong>{modifiedCount}</strong> 处
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-indigo-400 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> 导入 数字桩.md
            <input
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportMarkdown(file);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={exportUpdatedMarkdown}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-indigo-400 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> 导出 数字桩.md
          </button>
          {localBridge.available && (
            <button
              type="button"
              disabled={writing}
              onClick={handleWriteDisk}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <HardDriveUpload className="w-3.5 h-3.5" />
              {writing ? '写回中…' : '直接写回项目 数字桩.md'}
            </button>
          )}
        </div>
      </div>

      {/* Search & filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索数字、中文桩、英文词、辅音编码或个人笔记…"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <select
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium"
        >
          <option value="all">全部分组 (110)</option>
          {PEG_GROUPS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>

        <div className="inline-flex flex-wrap rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-0.5 text-xs">
          {[
            { id: 'all', label: '全部' },
            { id: 'weak-zh', label: '中文弱桩' },
            { id: 'weak-en', label: 'Major弱桩' },
            { id: 'weak-both', label: '双语弱桩' },
            { id: 'modified', label: '已修改' },
            { id: 'withImage', label: '有配图' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterKind(f.id as FilterKind)}
              className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                filterKind === f.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {filtered.map((peg) => (
          <div
            key={peg.num}
            onClick={() => setEditingPegNum(peg.num)}
            className="flex items-start gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 hover:border-indigo-400 dark:hover:border-indigo-600 transition cursor-pointer"
          >
            <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-mono text-lg font-extrabold flex items-center justify-center shrink-0 tabular-nums">
              {peg.num}
            </div>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-base">{peg.zhWord}</span>
                {peg.zhHint && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    {peg.zhHint}
                  </span>
                )}
                {peg.flaggedWeakTracks.zh && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 font-semibold">
                    <Flag className="w-2.5 h-2.5" /> 中文弱
                  </span>
                )}
                {peg.flaggedWeakTracks.en && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 font-semibold">
                    <Flag className="w-2.5 h-2.5" /> Major弱
                  </span>
                )}
                {peg.flaggedWeakTracks.both && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 font-semibold">
                    <Flag className="w-2.5 h-2.5" /> 双语弱
                  </span>
                )}
                {peg.imageDataUrl && <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />}
                {peg.isModifiedFromSource && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    已改
                  </span>
                )}
              </div>

              <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-indigo-600 dark:text-indigo-400">{peg.enWord}</span>
                <span>({peg.enMeaning})</span>
                <span className="font-mono text-slate-400">/{peg.enKK}/</span>
                <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]">
                  {peg.enCode}
                </span>
              </div>

              {peg.personalNote && (
                <p className="text-xs text-indigo-600 dark:text-indigo-300 truncate">
                  💡 {peg.personalNote}
                </p>
              )}
            </div>

            <div className="flex flex-col items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  speakEnglishWord(peg.enWord, {
                    rate: settings.ttsRate,
                    voiceName: settings.ttsVoiceName,
                  });
                }}
                className="p-2 rounded-lg text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950/60 cursor-pointer"
                title="朗读英文"
              >
                <Volume2 className="w-4 h-4" />
              </button>
              <span className="p-1.5 text-slate-400">
                <PencilLine className="w-3.5 h-3.5" />
              </span>
            </div>
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
          没有匹配的数字桩，试试清空搜索词或切换筛选条件。
        </div>
      )}
    </div>
  );
};
