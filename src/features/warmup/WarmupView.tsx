import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Eye, RotateCcw, Sparkles, X } from 'lucide-react';
import { MAJOR_SYSTEM_RULES } from '../../core/pegParser';

type WarmupSubMode = 'digit-to-sound' | 'sound-to-digit' | 'pair-decode';

interface WarmupCard {
  prompt: string;
  promptSub: string;
  answer: string;
  tip: string;
}

function buildWarmupDeck(mode: WarmupSubMode): WarmupCard[] {
  const cards: WarmupCard[] = [];
  if (mode === 'digit-to-sound') {
    for (const r of MAJOR_SYSTEM_RULES) {
      cards.push({
        prompt: r.digit,
        promptSub: '想出对应 Major System 辅音发音',
        answer: r.display,
        tip: r.tip,
      });
    }
  } else if (mode === 'sound-to-digit') {
    for (const r of MAJOR_SYSTEM_RULES) {
      for (const s of r.sounds) {
        cards.push({
          prompt: s,
          promptSub: '这个辅音对应数字几？',
          answer: r.digit,
          tip: `${r.display} · ${r.tip}`,
        });
      }
    }
  } else {
    // 20 random 2-consonant pairs -> 2-digit number
    for (let i = 0; i < 20; i++) {
      const r1 = MAJOR_SYSTEM_RULES[Math.floor(Math.random() * 10)];
      const r2 = MAJOR_SYSTEM_RULES[Math.floor(Math.random() * 10)];
      const s1 = r1.sounds[Math.floor(Math.random() * r1.sounds.length)];
      const s2 = r2.sounds[Math.floor(Math.random() * r2.sounds.length)];
      cards.push({
        prompt: `${s1} - ${s2}`,
        promptSub: '两个辅音合起来对应哪两位数字？',
        answer: `${r1.digit}${r2.digit}`,
        tip: `${s1}→${r1.digit}，${s2}→${r2.digit}`,
      });
    }
  }
  return cards.sort(() => Math.random() - 0.5);
}

export const WarmupView: React.FC = () => {
  const [mode, setMode] = useState<WarmupSubMode>('digit-to-sound');
  const [deck, setDeck] = useState<WarmupCard[]>(() => buildWarmupDeck('digit-to-sound'));
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [passed, setPassed] = useState(0);
  const [missed, setMissed] = useState(0);
  const [showTable, setShowTable] = useState(false);

  const current = deck[idx];
  const finished = idx >= deck.length;

  const restart = useCallback((nextMode: WarmupSubMode) => {
    setMode(nextMode);
    setDeck(buildWarmupDeck(nextMode));
    setIdx(0);
    setRevealed(false);
    setPassed(0);
    setMissed(0);
  }, []);

  const handleJudge = useCallback(
    (ok: boolean) => {
      if (!revealed || finished) return;
      if (ok) {
        setPassed((n) => n + 1);
      } else {
        setMissed((n) => n + 1);
        // Re-insert missed card a few steps later
        setDeck((prev) => {
          const copy = [...prev];
          const insertAt = Math.min(copy.length, idx + 4);
          copy.splice(insertAt, 0, prev[idx]);
          return copy;
        });
      }
      setIdx((n) => n + 1);
      setRevealed(false);
    },
    [finished, idx, revealed]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed && !finished) setRevealed(true);
        else if (revealed) handleJudge(true);
      } else if (revealed && (e.key === '1' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleJudge(false);
      } else if (revealed && (e.key === '2' || e.key === 'ArrowRight')) {
        e.preventDefault();
        handleJudge(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [finished, handleJudge, revealed]);

  const accuracy = useMemo(() => {
    const total = passed + missed;
    return total > 0 ? Math.round((passed / total) * 100) : 100;
  }, [missed, passed]);

  return (
    <div className="space-y-4">
      {/* Mode selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          {[
            { id: 'digit-to-sound', label: '数字 → 辅音' },
            { id: 'sound-to-digit', label: '辅音 → 数字' },
            { id: 'pair-decode', label: '双辅音解码' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => restart(item.id as WarmupSubMode)}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer ${
                mode === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
          {showTable ? '收起速记表' : '展开 0～9 规则速记表'}
        </button>
      </div>

      {showTable && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 overflow-x-auto">
          <p className="text-xs text-slate-500 mb-3">
            Major System 核心：只看发音不看拼写，元音 a/e/i/o/u 及 w/h/y 全部忽略，双写同音算 1 个。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {MAJOR_SYSTEM_RULES.map((r) => (
              <div
                key={r.digit}
                className="flex items-center gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2 text-sm"
              >
                <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-mono font-bold flex items-center justify-center shrink-0">
                  {r.digit}
                </span>
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                    {r.display}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{r.tip}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Card Stage */}
      {finished ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
            <Sparkles className="w-7 h-7" />
          </div>
          <h3 className="text-xl font-bold">本轮规则热身完成！</h3>
          <p className="text-sm text-slate-500">
            正确率 <span className="font-bold text-emerald-600 dark:text-emerald-400">{accuracy}%</span>
            （秒出 {passed} 次 · 需巩固 {missed} 次）
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => restart(mode)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> 再练一轮
            </button>
            {mode !== 'pair-decode' && (
              <button
                type="button"
                onClick={() => restart(mode === 'digit-to-sound' ? 'sound-to-digit' : 'pair-decode')}
                className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                进入下一难度 →
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <span>
              进度 {idx + 1} / {deck.length}
            </span>
            <span>正确率 {accuracy}%</span>
          </div>

          <div
            onClick={() => !revealed && setRevealed(true)}
            className="min-h-[300px] sm:min-h-[340px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none active:scale-[0.995] transition"
          >
            <p className="text-xs font-medium text-slate-400 mb-3">{current.promptSub}</p>
            <div className="font-mono text-6xl sm:text-7xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums">
              {current.prompt}
            </div>

            {revealed ? (
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 w-full max-w-md space-y-2 animate-fadeIn">
                <div className="font-mono text-3xl sm:text-4xl font-bold text-indigo-600 dark:text-indigo-400">
                  {current.answer}
                </div>
                <p className="text-sm text-slate-500 dark:text-slate-400">{current.tip}</p>
              </div>
            ) : (
              <div className="mt-8 inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Eye className="w-4 h-4" />
                <span>点击卡片或按空格键翻面核对</span>
              </div>
            )}
          </div>

          {!revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-semibold text-base shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition cursor-pointer"
            >
              翻面核对 <span className="hidden sm:inline opacity-75 text-xs ml-1">[Space]</span>
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleJudge(false)}
                className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900 font-semibold active:scale-[0.98] transition cursor-pointer"
              >
                <X className="w-5 h-5" /> 卡壳再练 <span className="hidden sm:inline text-xs opacity-70">[1]</span>
              </button>
              <button
                type="button"
                onClick={() => handleJudge(true)}
                className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 active:scale-[0.98] transition cursor-pointer"
              >
                <Check className="w-5 h-5" /> 秒出过关 <span className="hidden sm:inline text-xs opacity-80">[Space]</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
