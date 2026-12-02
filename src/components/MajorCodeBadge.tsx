import React from 'react';
import { Volume2 } from 'lucide-react';
import { highlightMajorWord, validateMajorCode } from '../core/pegParser';
import { speakEnglishWord } from '../core/tts';
import type { MergedPeg } from '../types/peg';

export interface MajorCodeBadgeProps {
  peg: Pick<MergedPeg, 'num' | 'enWord' | 'enMeaning' | 'enKK' | 'enCode'>;
  ttsRate?: number;
  ttsVoiceName?: string;
  size?: 'sm' | 'lg';
  showWord?: boolean;
}

export const MajorCodeBadge: React.FC<MajorCodeBadgeProps> = ({
  peg,
  ttsRate = 0.95,
  ttsVoiceName = '',
  size = 'lg',
  showWord = true,
}) => {
  const segments = highlightMajorWord(peg.enWord, peg.num, peg.enCode);
  const validation = validateMajorCode(peg.num, peg.enCode);

  return (
    <div
      className={
        size === 'lg' ? 'flex flex-col items-center gap-2' : 'flex flex-wrap items-center gap-2'
      }
    >
      {showWord && (
        <div className="flex items-center gap-2">
          <span
            className={
              size === 'lg'
                ? 'text-3xl sm:text-4xl font-bold tracking-tight'
                : 'text-base font-semibold tracking-tight'
            }
          >
            {segments.map((seg, i) => (
              <span
                key={i}
                className={
                  seg.highlighted
                    ? 'text-indigo-600 dark:text-indigo-400 underline decoration-indigo-400/60 decoration-2 underline-offset-4'
                    : 'text-slate-400 dark:text-slate-500'
                }
              >
                {seg.text}
              </span>
            ))}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              speakEnglishWord(peg.enWord, { rate: ttsRate, voiceName: ttsVoiceName });
            }}
            title="美式发音朗读 (快捷键 R)"
            aria-label="美式发音朗读"
            className="touch-btn inline-flex items-center justify-center rounded-full p-2 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-600 bg-indigo-50/70 hover:bg-indigo-100/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
          >
            <Volume2 className={size === 'lg' ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
        <span className="font-medium text-slate-700 dark:text-slate-200">{peg.enMeaning}</span>
        <span className="text-slate-400 dark:text-slate-600">·</span>
        <span className="font-mono text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          /{peg.enKK}/
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {validation.pairs.map((pair, idx) => (
          <span
            key={idx}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-mono font-semibold tabular-nums border ${
              pair.valid
                ? 'bg-indigo-50/70 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70'
                : 'bg-rose-50/80 text-rose-700 border-rose-200/90 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70'
            }`}
          >
            <span>{pair.digit}</span>
            <span className="opacity-60">→</span>
            <span>{pair.sound}</span>
          </span>
        ))}
      </div>
    </div>
  );
};
