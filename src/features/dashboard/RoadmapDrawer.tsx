import React from 'react';
import { ArrowRight } from 'lucide-react';
import { PLAN_21_DAYS, type CurriculumDay } from '../../core/curriculum';
import { formatPegSequenceNum } from '../../core/pegParser';

export interface RoadmapDrawerProps {
  planDay: number;
  planDays?: readonly CurriculumDay[];
  onSelectDay: (item: CurriculumDay) => void;
}

export const RoadmapDrawer: React.FC<RoadmapDrawerProps> = ({
  planDay,
  planDays = PLAN_21_DAYS,
  onSelectDay,
}) => {
  return (
    <section
      aria-label="21 天学习路线总表"
      className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 space-y-1.5 max-h-80 overflow-y-auto"
    >
      {planDays.map((item) => {
        const isToday = item.day === planDay;
        const isPast = item.day < planDay;
        return (
          <button
            key={item.day}
            type="button"
            onClick={() => onSelectDay(item)}
            className={`touch-btn w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm border transition-colors cursor-pointer ${
              isToday
                ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-200/80 dark:border-indigo-800/80'
                : 'border-transparent hover:bg-slate-50 dark:hover:bg-[#1e293b]/60'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-11 shrink-0 text-center font-mono text-xs font-semibold py-1 rounded-lg tabular-nums ${
                  isToday
                    ? 'bg-indigo-600 text-white'
                    : isPast
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/70'
                      : 'bg-slate-100 text-slate-600 dark:bg-[#1e293b] dark:text-slate-400'
                }`}
              >
                D{formatPegSequenceNum(item.day, planDays.length)}
              </span>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {item.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {item.phase} · {item.summary}
                </div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        );
      })}
    </section>
  );
};
