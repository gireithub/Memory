import React from 'react';
import { Calendar } from 'lucide-react';
import type { CalendarCell } from '../../core/studyHistory';

const LEVEL_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-slate-100 dark:bg-slate-800/80',
  1: 'bg-emerald-200 dark:bg-emerald-900/70',
  2: 'bg-emerald-400 dark:bg-emerald-700',
  3: 'bg-emerald-500 dark:bg-emerald-500',
  4: 'bg-emerald-600 dark:bg-emerald-400',
};

export interface ActivityCalendarProps {
  cells: CalendarCell[];
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
}

export const ActivityCalendar: React.FC<ActivityCalendarProps> = ({
  cells,
  selectedDate,
  onSelectDate,
}) => {
  return (
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Calendar className="w-4 h-4 text-emerald-500" /> 近 91 天打卡热力图
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <span>少</span>
          {([0, 1, 2, 3, 4] as const).map((lv) => (
            <span key={lv} className={`w-3 h-3 rounded-xs ${LEVEL_COLORS[lv]}`} />
          ))}
          <span>多</span>
          <span className="ml-2 text-indigo-500">• 蓝点 = 有笔记</span>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="grid grid-rows-7 grid-flow-col gap-1.5 w-max">
          {cells.map((cell) => {
            const isSelected = selectedDate === cell.date;
            return (
              <button
                key={cell.date}
                type="button"
                onClick={() => onSelectDate(cell.date)}
                aria-label={`${cell.date}：${cell.count} 次训练${cell.hasNote ? '（有复盘笔记）' : ''}`}
                title={`${cell.date}：${cell.count} 次训练${cell.hasNote ? '（有复盘笔记）' : ''}`}
                className={`touch-btn relative w-4 h-4 sm:w-4.5 sm:h-4.5 rounded-sm transition cursor-pointer ${LEVEL_COLORS[cell.level]} ${
                  isSelected
                    ? 'ring-2 ring-indigo-600 ring-offset-1 dark:ring-offset-[#111827]'
                    : 'hover:ring-1 hover:ring-slate-400'
                }`}
              >
                {cell.hasNote && (
                  <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-indigo-500" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
