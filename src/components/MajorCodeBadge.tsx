import React from 'react';
import { Volume2 } from 'lucide-react';
import { highlightMajorWord, validateMajorCode } from '../core/pegParser';
import { speakEnglishWord } from '../core/tts';
import type { MergedPeg } from '../types/peg';

interface MajorCodeBadgeProps {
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
    <div className={size === 'lg' ? 'flex flex-col items-center gap-2' : 'flex flex-wrap items-center gap-2'}>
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
            className="inline-flex items-center justify-center rounded-full p-2 text-indigo-600 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/70 transition cursor-pointer"
          >
            <Volume2 className={size === 'lg' ? 'w-5 h-5' : 'w-4 h-4'} />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
        <span className="font-medium text-slate-700 dark:text-slate-200">{peg.enMeaning}</span>
        <span className="text-slate-400">·</span>
        <span className="font-mono text-slate-500 dark:text-slate-400">/{peg.enKK}/</span>
      </div>

      <div className="flex items-center gap-1.5">
        {validation.pairs.map((pair, idx) => (
          <span
            key={idx}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-mono font-semibold ${
              pair.valid
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/70'
                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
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
