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
import { formatPegNumList, PEG_GROUPS } from '../../core/pegParser';
import { speakEnglishWord } from '../../core/tts';
import { usePegStore, useSyncStore, useUiStore } from '../../stores';

type FilterKind = 'all' | 'weak-zh' | 'weak-en' | 'weak-both' | 'modified' | 'withImage';

const FILTER_OPTIONS: ReadonlyArray<{ id: FilterKind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'weak-zh', label: '中文弱桩' },
  { id: 'weak-en', label: 'Major弱桩' },
  { id: 'weak-both', label: '双语弱桩' },
  { id: 'modified', label: '已修改' },
  { id: 'withImage', label: '有配图' },
];

export const LibraryView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const pendingMdWriteNums = usePegStore((s) => s.pendingMdWriteNums);
  const importPegsMarkdownFile = usePegStore((s) => s.importPegsMarkdownFile);
  const exportUpdatedMarkdown = usePegStore((s) => s.exportUpdatedMarkdown);
  const writeUpdatedMarkdownToDisk = usePegStore((s) => s.writeUpdatedMarkdownToDisk);

  const ttsRate = useSyncStore((s) => s.settings.ttsRate);
  const ttsVoiceName = useSyncStore((s) => s.settings.ttsVoiceName);
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);

  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const toast = useUiStore((s) => s.toast);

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
  const imageCount = useMemo(() => pegs.filter((p) => Boolean(p.imageDataUrl)).length, [pegs]);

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
          <h2 className="text-xl font-extrabold tracking-tight">数字桩词库与弱桩管理</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            共 <strong>{pegs.length}</strong> 桩 · 当前显示 <strong>{filtered.length}</strong> 条 · 已自定义修改{' '}
            <strong>{modifiedCount}</strong> 处 · 配图 <strong>{imageCount}</strong> 张
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors cursor-pointer">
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
            onClick={() => void exportUpdatedMarkdown()}
            className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> 导出 数字桩.md
          </button>
          {localBridgeAvailable && (
            <button
              type="button"
              disabled={writing}
              onClick={() => void handleWriteDisk()}
              title={
                pendingMdWriteNums.length > 0
                  ? `待写回：${formatPegNumList(pendingMdWriteNums)}`
                  : '将当前词库写回项目根目录 数字桩.md'
              }
              className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <HardDriveUpload className="w-3.5 h-3.5" />
              <span>{writing ? '写回中…' : '直接写回项目 数字桩.md'}</span>
              {pendingMdWriteNums.length > 0 && !writing && (
                <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[10px] font-bold tabular-nums">
                  {pendingMdWriteNums.length}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Search & filters */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-2.5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索数字、中文桩、英文词、辅音编码或个人笔记…"
            className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b1120] pl-8 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>

        <select
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b1120] px-2.5 py-1.5 text-xs font-medium"
        >
          <option value="all">全部分组 (110)</option>
          {PEG_GROUPS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>

        <div className="inline-flex flex-wrap items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-xs">
          {FILTER_OPTIONS.map((f) => {
            const active = filterKind === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterKind(f.id)}
                className={`touch-btn px-2.5 py-1 rounded-[10px] font-semibold transition-colors cursor-pointer border ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          没有匹配的数字桩，试试清空搜索词或切换筛选条件。
        </div>
      ) : (
        <>
          {/* Desktop High-Density Single-Row Table (15+ pegs visible at once on Mac) */}
          <div className="hidden md:block rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0b1120]/70 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2 pl-3.5 pr-2 w-16">数字</th>
                    <th className="py-2 px-2.5 w-44">中文桩 &amp; 标注</th>
                    <th className="py-2 px-2.5">Major System 词 / 释义 / 音标 / 编码</th>
                    <th className="py-2 px-2.5 w-56">笔记与标记</th>
                    <th className="py-2 pl-2 pr-3.5 w-20 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {filtered.map((peg) => (
                    <tr
                      key={peg.num}
                      tabIndex={0}
                      role="button"
                      aria-label={`编辑数字桩 ${peg.num} ${peg.zhWord}`}
                      onClick={() => setEditingPegNum(peg.num)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setEditingPegNum(peg.num);
                        }
                      }}
                      className="hover:bg-slate-50/90 dark:hover:bg-[#1e293b]/50 focus:outline-none focus:bg-indigo-50/60 dark:focus:bg-indigo-950/40 transition-colors cursor-pointer"
                    >
                      <td className="py-2 pl-3.5 pr-2 align-middle">
                        <span className="inline-flex items-center justify-center min-w-[2.1rem] px-1.5 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-mono text-xs font-extrabold tabular-nums">
                          {peg.num}
                        </span>
                      </td>

                      <td className="py-2 px-2.5 align-middle">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                            {peg.zhWord}
                          </span>
                          {peg.zhHint && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/60 dark:border-amber-900/50 truncate max-w-[7rem]">
                              {peg.zhHint}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 align-middle">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            {peg.enWord}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            ({peg.enMeaning})
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">/{peg.enKK}/</span>
                          <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                            {peg.enCode}
                          </span>
                        </div>
                      </td>

                      <td className="py-2 px-2.5 align-middle">
                        <div className="flex items-center gap-1 flex-wrap">
                          {peg.flaggedWeakTracks.zh && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200/70 dark:border-rose-900/70 font-semibold">
                              <Flag className="w-2.5 h-2.5" /> 中弱
                            </span>
                          )}
                          {peg.flaggedWeakTracks.en && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-900/70 font-semibold">
                              <Flag className="w-2.5 h-2.5" /> 英弱
                            </span>
                          )}
                          {peg.flaggedWeakTracks.both && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200/70 dark:border-amber-900/70 font-semibold">
                              <Flag className="w-2.5 h-2.5" /> 双弱
                            </span>
                          )}
                          {peg.imageDataUrl && (
                            <span
                              title="已配图"
                              className="inline-flex items-center text-emerald-600 dark:text-emerald-400"
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {peg.isModifiedFromSource && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 font-medium">
                              已改
                            </span>
                          )}
                          {peg.personalNote && (
                            <span
                              title={peg.personalNote}
                              className="text-[11px] text-indigo-600 dark:text-indigo-300 truncate max-w-[10rem]"
                            >
                              {peg.personalNote}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 pl-2 pr-3.5 align-middle text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              speakEnglishWord(peg.enWord, {
                                rate: ttsRate,
                                voiceName: ttsVoiceName,
                              });
                            }}
                            className="touch-btn p-1.5 rounded-lg text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950/60 cursor-pointer"
                            aria-label={`朗读数字 ${peg.num} 英文词 ${peg.enWord}`}
                            title="朗读英文"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                          <span className="p-1.5 text-slate-400" title="编辑">
                            <PencilLine className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Compact 2-Line Cards */}
          <div className="md:hidden space-y-2">
            {filtered.map((peg) => (
              <div
                key={peg.num}
                role="button"
                tabIndex={0}
                aria-label={`编辑数字桩 ${peg.num} ${peg.zhWord}`}
                onClick={() => setEditingPegNum(peg.num)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setEditingPegNum(peg.num);
                  }
                }}
                className="flex items-start gap-2.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 active:bg-slate-50 dark:active:bg-[#1e293b] transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-mono text-base font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                  {peg.num}
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-sm">{peg.zhWord}</span>
                    {peg.zhHint && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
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
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        已改
                      </span>
                    )}
                  </div>

                  <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                      {peg.enWord}
                    </span>
                    <span>({peg.enMeaning})</span>
                    <span className="font-mono text-slate-400">/{peg.enKK}/</span>
                    <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 text-[10px]">
                      {peg.enCode}
                    </span>
                  </div>

                  {peg.personalNote && (
                    <p className="text-[11px] text-indigo-600 dark:text-indigo-300 truncate">
                      {peg.personalNote}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    speakEnglishWord(peg.enWord, {
                      rate: ttsRate,
                      voiceName: ttsVoiceName,
                    });
                  }}
                  className="touch-btn p-2 rounded-lg text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-950/60 shrink-0 cursor-pointer"
                  aria-label={`朗读数字 ${peg.num} 英文词 ${peg.enWord}`}
                  title="朗读英文"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
