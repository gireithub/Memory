import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  ImagePlus,
  RotateCcw,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { computePegMastery } from '../core/fsrsEngine';
import { compressImageFile } from '../core/imageCompress';
import { validateMajorCode, validatePegFieldsForMarkdown } from '../core/pegParser';
import { speakEnglishWord } from '../core/tts';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../stores';
import type { Track } from '../types/peg';

export const PegDetailModal: React.FC = () => {
  const editingPegNum = useUiStore((s) => s.editingPegNum);
  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const toast = useUiStore((s) => s.toast);

  const pegMap = usePegStore((s) => s.pegMap);
  const basePegs = usePegStore((s) => s.basePegs);
  const savePegOverride = usePegStore((s) => s.savePegOverride);
  const resetPegOverride = usePegStore((s) => s.resetPegOverride);

  const ttsRate = useSyncStore((s) => s.settings.ttsRate);
  const ttsVoiceName = useSyncStore((s) => s.settings.ttsVoiceName);
  const targetResponseMs = useSyncStore((s) => s.settings.targetResponseMs);
  const targetRetention = useSyncStore((s) => s.settings.targetRetention);
  const primaryTrack = useSyncStore((s) => s.settings.primaryTrack);

  const cards = useProgressStore((s) => s.cards);
  const reviewLogs = useProgressStore((s) => s.reviewLogs);
  const cardLogIndex = useProgressStore((s) => s.cardLogIndex);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);

  const peg = editingPegNum ? pegMap.get(editingPegNum) : undefined;
  const basePeg = editingPegNum ? basePegs.find((p) => p.num === editingPegNum) : undefined;

  const memoryHealth = useMemo(() => {
    if (!peg) return null;
    const now = Date.now();
    const tracksToCheck: Track[] = [primaryTrack, primaryTrack === 'zh' ? 'en' : 'zh', 'both'];
    let primaryMetric = null;
    let leechLapses = 0;
    let isLeech = false;

    for (const t of tracksToCheck) {
      const m = computePegMastery(
        peg.num,
        t,
        'forward',
        cards,
        reviewLogs,
        targetResponseMs,
        now,
        peg.flaggedWeakTracks[t],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        targetRetention
      );
      if (t === primaryTrack && m.reps > 0) {
        primaryMetric = m;
      } else if (!primaryMetric && m.reps > 0) {
        primaryMetric = m;
      }
      if (m.isLeech) {
        isLeech = true;
        leechLapses = Math.max(leechLapses, m.lapses);
      }
    }

    if (!primaryMetric && !isLeech) return null;
    return {
      retrievability: primaryMetric?.retrievability ?? null,
      stabilityDays: primaryMetric?.stabilityDays ?? null,
      daysSinceReview: primaryMetric?.daysSinceReview ?? null,
      isLeech,
      leechLapses,
    };
  }, [
    cardLogIndex,
    cards,
    peg,
    pegResetAt,
    primaryTrack,
    progressResetAt,
    reviewLogs,
    targetResponseMs,
    targetRetention,
  ]);

  const [zhWord, setZhWord] = useState('');
  const [zhHint, setZhHint] = useState('');
  const [enWord, setEnWord] = useState('');
  const [enMeaning, setEnMeaning] = useState('');
  const [enKK, setEnKK] = useState('');
  const [enCode, setEnCode] = useState('');
  const [personalNote, setPersonalNote] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);
  const [weakTracks, setWeakTracks] = useState<Record<'zh' | 'en' | 'both', boolean>>({
    zh: false,
    en: false,
    both: false,
  });
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const initializedPegNumRef = useRef<string | null>(null);
  const backdropPointerDownRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!editingPegNum) {
      initializedPegNumRef.current = null;
      setConfirmReset(false);
      return;
    }
    if (!peg || initializedPegNumRef.current === editingPegNum) return;
    initializedPegNumRef.current = editingPegNum;
    setConfirmReset(false);
    setZhWord(peg.zhWord);
    setZhHint(peg.zhHint);
    setEnWord(peg.enWord);
    setEnMeaning(peg.enMeaning);
    setEnKK(peg.enKK);
    setEnCode(peg.enCode);
    setPersonalNote(peg.personalNote);
    setImageDataUrl(peg.imageDataUrl);
    setWeakTracks({ ...peg.flaggedWeakTracks });
  }, [editingPegNum, peg]);

  useEffect(() => {
    if (!editingPegNum) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      dialogRef.current?.focus();
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setEditingPegNum(null);
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [editingPegNum, setEditingPegNum]);

  if (!editingPegNum || !peg || !basePeg) return null;

  const majorCheck = validateMajorCode(peg.num, enCode);
  const willResetZh = zhWord.trim() !== peg.zhWord.trim();
  const willResetEn =
    enWord.trim() !== peg.enWord.trim() ||
    enCode.trim().toLowerCase() !== peg.enCode.trim().toLowerCase();

  const handleImageFile = async (file: File) => {
    try {
      const compressed = await compressImageFile(file);
      setImageDataUrl(compressed);
      toast(`图片已自动压缩（约 ${Math.round((compressed.length * 0.75) / 1024)} KB）`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '图片处理失败', 'error');
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          await handleImageFile(file);
          return;
        }
      }
    }
  };

  const handleSave = async () => {
    const nextZhWord = zhWord.trim();
    const nextZhHint = zhHint.trim();
    const nextEnWord = enWord.trim();
    const nextEnMeaning = enMeaning.trim();
    const nextEnKK = enKK.trim();
    const nextEnCode = enCode.trim().toLowerCase();
    const nextPersonalNote = personalNote.trim();

    const validationError = validatePegFieldsForMarkdown({
      zhWord: nextZhWord,
      zhHint: nextZhHint,
      enWord: nextEnWord,
      enMeaning: nextEnMeaning,
      enKK: nextEnKK,
      enCode: nextEnCode,
    });
    if (validationError) {
      toast(validationError, 'error');
      return;
    }
    setSaving(true);
    try {
      await savePegOverride(peg.num, {
        zhWord: nextZhWord !== basePeg.zhWord ? nextZhWord : undefined,
        zhHint: nextZhHint !== basePeg.zhHint ? nextZhHint : undefined,
        enWord: nextEnWord !== basePeg.enWord ? nextEnWord : undefined,
        enMeaning: nextEnMeaning !== basePeg.enMeaning ? nextEnMeaning : undefined,
        enKK: nextEnKK !== basePeg.enKK ? nextEnKK : undefined,
        enCode: nextEnCode !== basePeg.enCode ? nextEnCode : undefined,
        personalNote: nextPersonalNote,
        imageDataUrl,
        flaggedWeak: undefined,
        flaggedWeakTracks: weakTracks,
      });
      if (willResetZh || willResetEn) {
        const resetLabels: string[] = [];
        if (willResetZh) resetLabels.push('中文');
        if (willResetEn) resetLabels.push('Major System');
        resetLabels.push('双语');
        toast(
          `已保存数字 ${peg.num}，并自动归零【${resetLabels.join(' / ')}】记忆进度重新记忆`,
          'success'
        );
      } else {
        toast(`已保存数字 ${peg.num} 的设置`, 'success');
      }
      setEditingPegNum(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      await resetPegOverride(peg.num);
      toast(`已还原数字 ${peg.num} 为 数字桩.md 默认值`, 'info');
      setEditingPegNum(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : '还原默认失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`编辑数字桩 ${peg.num}`}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs p-0 sm:p-4"
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropPointerDownRef.current) {
          setEditingPegNum(null);
        }
        backdropPointerDownRef.current = false;
      }}
      onPaste={handlePaste}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 safe-bottom focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-12 h-10 rounded-xl bg-indigo-600 text-white font-mono text-xl font-bold tabular-nums">
              {peg.num}
            </span>
            <div>
              <h3 className="font-semibold text-base text-slate-900 dark:text-slate-100">
                编辑数字桩与画面笔记
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                支持直接 Ctrl/Cmd+V 粘贴图片作为画面提示
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingPegNum(null)}
            aria-label="关闭编辑弹窗"
            className="touch-btn inline-flex items-center gap-1.5 p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer transition-colors"
          >
            <kbd className="desktop-kbd">Esc</kbd>
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 mt-4">
          {memoryHealth && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs space-y-1 ${
                memoryHealth.isLeech
                  ? 'bg-amber-50/80 dark:bg-amber-950/35 border-amber-200/90 dark:border-amber-800/80 text-amber-900 dark:text-amber-200'
                  : 'bg-slate-50/80 dark:bg-[#1e293b]/55 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                {memoryHealth.retrievability !== null && (
                  <span>
                    实时记忆保持率 <strong>{Math.round(memoryHealth.retrievability * 100)}%</strong>
                  </span>
                )}
                {memoryHealth.stabilityDays !== null && (
                  <span>
                    稳定性 <strong>{memoryHealth.stabilityDays.toFixed(1)} 天</strong>
                  </span>
                )}
                {memoryHealth.daysSinceReview !== null && memoryHealth.daysSinceReview >= 1 && (
                  <span>
                    距上次复习 <strong>{Math.floor(memoryHealth.daysSinceReview)} 天</strong>
                  </span>
                )}
              </div>
              {memoryHealth.isLeech && (
                <div className="flex items-start gap-1.5 text-[11px] font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    顽固弱桩（累计遗忘 {memoryHealth.leechLapses}{' '}
                    次）：继续硬刷效率低，建议补充画面配图、重写生动故事或直接换一个更顺手的桩词。
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Per-track Weak Flags */}
          <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Flag className="w-3.5 h-3.5 text-rose-500" />
              <span>分体系弱桩标记（中文 / Major System / 双语各自独立，互不影响）</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'zh', label: '中文弱桩' },
                  { id: 'en', label: 'Major 弱桩' },
                  { id: 'both', label: '双语弱桩' },
                ] as const
              ).map((t) => {
                const active = weakTracks[t.id];
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setWeakTracks((prev) => ({ ...prev, [t.id]: !prev[t.id] }))}
                    className={`touch-btn py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-rose-600 text-white border-rose-500'
                        : 'bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {active ? `✓ ${t.label}` : t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(willResetZh || willResetEn) && (
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/80 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                检测到修改了桩词，保存后将自动归零
                <strong>
                  {[willResetZh ? '中文' : null, willResetEn ? 'Major System' : null, '双语']
                    .filter(Boolean)
                    .join(' / ')}
                </strong>
                的记忆进度，重新开始记忆。
              </span>
            </div>
          )}

          {/* Personal Note */}
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              个人生动画面联想（翻面时展示）
            </label>
            <textarea
              rows={2}
              value={personalNote}
              onChange={(e) => setPersonalNote(e.target.value)}
              placeholder="例如：把抽象词具体化为有颜色、有动作、有触感的物件画面…"
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Custom Image with fixed 16:10 preview box */}
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              自定义画面配图（自动压缩至 ~35KB，按需独立同步）
            </label>
            {imageDataUrl ? (
              <div className="relative w-full max-w-[280px] mx-auto aspect-[16/10] rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1120] flex items-center justify-center p-2">
                <img
                  src={imageDataUrl}
                  alt={peg.zhWord}
                  className="w-full h-full rounded-lg object-contain"
                />
                <button
                  type="button"
                  onClick={() => setImageDataUrl(undefined)}
                  className="touch-btn absolute top-2 right-2 p-1.5 rounded-lg bg-slate-900/75 text-white hover:bg-rose-600 transition-colors cursor-pointer"
                  aria-label="移除配图"
                  title="移除图片"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <label className="touch-btn flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-[#0b1120]/50 py-4 text-sm text-slate-500 dark:text-slate-400 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer">
                <ImagePlus className="w-4 h-4" />
                <span>点击选择图片，或直接粘贴剪贴板图片</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImageFile(file);
                  }}
                />
              </label>
            )}
          </div>

          {/* Chinese peg */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                中文桩词
              </label>
              <input
                type="text"
                value={zhWord}
                onChange={(e) => setZhWord(e.target.value)}
                className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                联想标注（可选）
              </label>
              <input
                type="text"
                value={zhHint}
                onChange={(e) => setZhHint(e.target.value)}
                placeholder="象形 / 谐音:xx / 意义:xx"
                className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* English Major System */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-[#0b1120]/40 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Major System
              </span>
              <button
                type="button"
                onClick={() =>
                  speakEnglishWord(enWord, { rate: ttsRate, voiceName: ttsVoiceName })
                }
                className="touch-btn inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" /> 试听美式发音
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  英文单词
                </label>
                <input
                  type="text"
                  value={enWord}
                  onChange={(e) => setEnWord(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  中文释义
                </label>
                <input
                  type="text"
                  value={enMeaning}
                  onChange={(e) => setEnMeaning(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  美式 KK 音标（不含斜杠）
                </label>
                <input
                  type="text"
                  value={enKK}
                  onChange={(e) => setEnKK(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  辅音编码（如 s-s）
                </label>
                <input
                  type="text"
                  value={enCode}
                  onChange={(e) => setEnCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-[#0b1120] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
            <div
              className={`flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5 border ${
                majorCheck.valid
                  ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/70'
                  : 'bg-amber-50/80 text-amber-800 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/70'
              }`}
            >
              {majorCheck.valid ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="tabular-nums">
                    Major System 辅音规则校验通过（{peg.num} = {enCode}）
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{majorCheck.message}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 mt-5 pt-3 border-t border-slate-200/80 dark:border-slate-800">
          {confirmReset ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmReset(false)}
                className="touch-btn px-2.5 py-2 rounded-xl text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer"
              >
                取消还原
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleReset()}
                className="touch-btn inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 确认还原
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleReset()}
              className="touch-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1e293b] disabled:opacity-50 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 还原默认
            </button>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingPegNum(null)}
              className="touch-btn px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1e293b] cursor-pointer transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="touch-btn px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              保存修改
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
