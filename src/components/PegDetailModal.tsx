import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Flag, ImagePlus, RotateCcw, Trash2, Volume2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { compressImageFile } from '../core/imageCompress';
import { validateMajorCode } from '../core/pegParser';
import { speakEnglishWord } from '../core/tts';

export const PegDetailModal: React.FC = () => {
  const {
    editingPegNum,
    setEditingPegNum,
    pegMap,
    basePegs,
    settings,
    savePegOverride,
    resetPegOverride,
    toast,
  } = useApp();

  const peg = editingPegNum ? pegMap.get(editingPegNum) : undefined;
  const basePeg = editingPegNum ? basePegs.find((p) => p.num === editingPegNum) : undefined;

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

  useEffect(() => {
    if (!peg) return;
    setZhWord(peg.zhWord);
    setZhHint(peg.zhHint);
    setEnWord(peg.enWord);
    setEnMeaning(peg.enMeaning);
    setEnKK(peg.enKK);
    setEnCode(peg.enCode);
    setPersonalNote(peg.personalNote);
    setImageDataUrl(peg.imageDataUrl);
    setWeakTracks({ ...peg.flaggedWeakTracks });
  }, [peg]);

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

    if (!nextZhWord || !nextEnWord) {
      toast('中文桩与英文桩不能为空', 'error');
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
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    await resetPegOverride(peg.num);
    toast(`已还原数字 ${peg.num} 为 数字桩.md 默认值`, 'info');
    setEditingPegNum(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={() => setEditingPegNum(null)}
      onPaste={handlePaste}
    >
      <div
        className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 safe-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center justify-center w-12 h-10 rounded-xl bg-indigo-600 text-white font-mono text-xl font-bold tabular-nums">
              {peg.num}
            </span>
            <div>
              <h3 className="font-semibold text-base">编辑数字桩与画面笔记</h3>
              <p className="text-xs text-slate-500">支持直接 Ctrl/Cmd+V 粘贴图片作为画面提示</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingPegNum(null)}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 mt-4">
          {/* Per-track Weak Flags */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2">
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
                    className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-rose-500 text-white shadow-2xs'
                        : 'bg-slate-200/80 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {active ? `✓ ${t.label}` : t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {(willResetZh || willResetEn) && (
            <div className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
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
            <label className="block text-xs font-medium text-slate-500 mb-1">
              个人生动画面联想（翻面时展示）
            </label>
            <textarea
              rows={2}
              value={personalNote}
              onChange={(e) => setPersonalNote(e.target.value)}
              placeholder="例如：把抽象词具体化为有颜色、有动作、有触感的物件画面…"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Custom Image */}
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">
              自定义画面配图（自动压缩至 ~35KB，随 iCloud 同步包同步）
            </label>
            {imageDataUrl ? (
              <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-2">
                <img src={imageDataUrl} alt={peg.zhWord} className="max-h-40 rounded-lg object-contain" />
                <button
                  type="button"
                  onClick={() => setImageDataUrl(undefined)}
                  className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-900/70 text-white hover:bg-rose-600 transition cursor-pointer"
                  title="移除图片"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-4 text-sm text-slate-500 hover:border-indigo-400 hover:text-indigo-600 transition cursor-pointer">
                <ImagePlus className="w-4 h-4" />
                <span>点击选择图片，或直接粘贴剪贴板图片</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleImageFile(file);
                  }}
                />
              </label>
            )}
          </div>

          {/* Chinese peg */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">中文桩词</label>
              <input
                type="text"
                value={zhWord}
                onChange={(e) => setZhWord(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">联想标注（可选）</label>
              <input
                type="text"
                value={zhHint}
                onChange={(e) => setZhHint(e.target.value)}
                placeholder="象形 / 谐音:xx / 意义:xx"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* English Major System */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Major System
              </span>
              <button
                type="button"
                onClick={() =>
                  speakEnglishWord(enWord, { rate: settings.ttsRate, voiceName: settings.ttsVoiceName })
                }
                className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" /> 试听美式发音
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">英文单词</label>
                <input
                  type="text"
                  value={enWord}
                  onChange={(e) => setEnWord(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">中文释义</label>
                <input
                  type="text"
                  value={enMeaning}
                  onChange={(e) => setEnMeaning(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">美式 KK 音标（不含斜杠）</label>
                <input
                  type="text"
                  value={enKK}
                  onChange={(e) => setEnKK(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">辅音编码（如 s-s）</label>
                <input
                  type="text"
                  value={enCode}
                  onChange={(e) => setEnCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
            <div
              className={`flex items-center gap-2 text-xs rounded-lg px-2.5 py-1.5 ${
                majorCheck.valid
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
              }`}
            >
              {majorCheck.valid ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Major System 辅音规则校验通过（{peg.num} = {enCode}）</span>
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

        <div className="flex items-center justify-between gap-3 mt-5 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 还原默认
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingPegNum(null)}
              className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition cursor-pointer"
            >
              保存修改
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
