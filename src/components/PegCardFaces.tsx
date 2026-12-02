import React from 'react';
import { Volume2 } from 'lucide-react';
import { speakEnglishWord } from '../core/tts';
import type { Direction, MergedPeg, Track } from '../types/peg';
import { MajorCodeBadge } from './MajorCodeBadge';

export interface PegFrontFaceProps {
  peg: MergedPeg;
  track: Track;
  direction: Direction;
  revealed: boolean;
  ttsRate: number;
  ttsVoiceName: string;
}

export const PegFrontFace: React.FC<PegFrontFaceProps> = ({
  peg,
  track,
  direction,
  revealed,
  ttsRate,
  ttsVoiceName,
}) => {
  if (direction === 'forward') {
    return (
      <div className="space-y-1.5">
        <div className="font-mono text-7xl sm:text-8xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums leading-none">
          {peg.num}
        </div>
        {!revealed && (
          <p className="text-xs text-slate-400 dark:text-slate-500 pt-2">
            在大脑中瞬间浮现画面（
            {track === 'zh' ? '中文桩' : track === 'en' ? 'Major System' : '中英双桩'}）
          </p>
        )}
      </div>
    );
  }

  // Reverse direction: peg -> number
  if (track === 'zh') {
    return (
      <div className="space-y-2">
        <div className="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
          {peg.zhWord}
        </div>
        {!revealed && (
          <p className="text-xs text-slate-400 dark:text-slate-500 pt-2">想出对应的数字编码</p>
        )}
      </div>
    );
  }

  if (track === 'en') {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-center gap-2">
          <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-indigo-600 dark:text-indigo-400">
            {peg.enWord}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              speakEnglishWord(peg.enWord, { rate: ttsRate, voiceName: ttsVoiceName });
            }}
            aria-label="美式发音朗读"
            className="touch-btn inline-flex items-center justify-center p-2 rounded-full border border-indigo-200/80 dark:border-indigo-800/70 bg-indigo-50/80 text-indigo-600 hover:bg-indigo-100/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
          </button>
        </div>
        <div className="text-sm text-slate-500 dark:text-slate-400">
          {peg.enMeaning} · <span className="font-mono">/{peg.enKK}/</span>
        </div>
        {!revealed && (
          <p className="text-xs text-slate-400 dark:text-slate-500 pt-2">想出对应的数字编码</p>
        )}
      </div>
    );
  }

  // Bilingual reverse front: prominently highlight BOTH panels with 1px hairline borders
  return (
    <div className="w-full max-w-md space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/25 px-4 py-3 flex flex-col items-center justify-center gap-1">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-wide bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-800/70">
            中文桩
          </span>
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-50">
            {peg.zhWord}
          </div>
        </div>

        <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/25 px-4 py-3 flex flex-col items-center justify-center gap-1">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-wide bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-300/60 dark:border-indigo-800/70">
            Major System
          </span>
          <div className="flex items-center justify-center gap-1.5">
            <span className="text-2xl sm:text-3xl font-extrabold text-indigo-700 dark:text-indigo-300">
              {peg.enWord}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                speakEnglishWord(peg.enWord, { rate: ttsRate, voiceName: ttsVoiceName });
              }}
              aria-label="美式发音朗读"
              className="touch-btn inline-flex items-center justify-center p-1.5 rounded-full border border-indigo-200/80 dark:border-indigo-800/70 bg-white dark:bg-[#111827] text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">{peg.enMeaning}</span>
        </div>
      </div>
      {!revealed && (
        <p className="text-xs text-slate-400 dark:text-slate-500 pt-1">想出对应的数字编码</p>
      )}
    </div>
  );
};

export interface PegRevealFaceProps {
  peg: MergedPeg;
  track: Track;
  direction: Direction;
  ttsRate: number;
  ttsVoiceName: string;
  showMedia?: boolean;
}

export const PegRevealFace: React.FC<PegRevealFaceProps> = ({
  peg,
  track,
  direction,
  ttsRate,
  ttsVoiceName,
  showMedia = true,
}) => {
  return (
    <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800 w-full max-w-md space-y-3.5">
      {direction === 'reverse' && (
        <div className="font-mono text-5xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums leading-none">
          {peg.num}
        </div>
      )}

      {/* Track 1: Pure Chinese */}
      {track === 'zh' && (
        <div className="space-y-2">
          {direction === 'forward' && (
            <div className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
              {peg.zhWord}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 text-xs font-mono font-semibold tabular-nums bg-amber-50/80 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70">
              <span>{peg.num}</span>
              <span className="opacity-60">→</span>
              <span className="font-sans">{peg.zhWord}</span>
            </span>
            {peg.zhHint && (
              <span className="inline-block px-2.5 py-0.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-[#1e293b] text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/70">
                {peg.zhHint}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Track 2: Pure Major System (no Chinese peg leaked) */}
      {track === 'en' && (
        <div className="pt-0.5">
          <MajorCodeBadge
            peg={peg}
            ttsRate={ttsRate}
            ttsVoiceName={ttsVoiceName}
            size="lg"
            showWord={direction === 'forward'}
          />
        </div>
      )}

      {/* Track 3: Bilingual — two equally prominent 1px hairline panels */}
      {track === 'both' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-center">
          {/* Chinese Badge Panel */}
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/70 bg-amber-50/45 dark:bg-amber-950/25 p-3.5 flex flex-col items-center justify-center gap-2">
            <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold tracking-wide bg-amber-500 text-white">
              中文桩
            </span>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-50 leading-tight">
              {peg.zhWord}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-mono font-semibold tabular-nums bg-white dark:bg-[#111827] text-amber-800 dark:text-amber-300 border border-amber-200/90 dark:border-amber-800/70">
                <span>{peg.num}</span>
                <span className="opacity-60">→</span>
                <span className="font-sans">{peg.zhWord}</span>
              </span>
              {peg.zhHint && (
                <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-100/70 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200 border border-amber-200/60 dark:border-amber-800/60">
                  {peg.zhHint}
                </span>
              )}
            </div>
          </div>

          {/* Major System Badge Panel */}
          <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/45 dark:bg-indigo-950/25 p-3.5 flex flex-col items-center justify-center gap-2">
            <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold tracking-wide bg-indigo-600 text-white">
              Major System
            </span>
            <MajorCodeBadge
              peg={peg}
              ttsRate={ttsRate}
              ttsVoiceName={ttsVoiceName}
              size="lg"
            />
          </div>
        </div>
      )}

      {/* Fixed-aspect placeholder container eliminates layout shift when image decodes */}
      {showMedia && peg.imageDataUrl && (
        <div className="w-full max-w-[260px] aspect-[16/10] mx-auto rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-center overflow-hidden">
          <img
            src={peg.imageDataUrl}
            alt={track === 'en' ? peg.enWord : peg.zhWord}
            decoding="async"
            className="w-full h-full object-contain"
          />
        </div>
      )}

      {peg.personalNote && (
        <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/35 px-3.5 py-2 text-xs sm:text-sm text-indigo-900 dark:text-indigo-200">
          💡 {peg.personalNote}
        </div>
      )}
    </div>
  );
};
