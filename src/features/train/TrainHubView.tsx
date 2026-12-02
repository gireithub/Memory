import React, { Suspense, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Brain, Grid3x3, Hash, Zap } from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { useUiStore, type TrainSubTab } from '../../stores';

const WarmupView = React.lazy(() =>
  import('../warmup/WarmupView').then((m) => ({ default: m.WarmupView }))
);
const FlashcardView = React.lazy(() =>
  import('../flashcard/FlashcardView').then((m) => ({ default: m.FlashcardView }))
);
const SpeedDrillView = React.lazy(() =>
  import('../speed/SpeedDrillView').then((m) => ({ default: m.SpeedDrillView }))
);
const DigitPracticeView = React.lazy(() =>
  import('../practice/DigitPracticeView').then((m) => ({ default: m.DigitPracticeView }))
);

const SUB_TABS: readonly {
  id: TrainSubTab;
  label: string;
  short: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'warmup', label: '① 规则热身', short: '热身', icon: BookOpen },
  { id: 'flashcard', label: '② FSRS 闪卡', short: '闪卡', icon: Brain },
  { id: 'speed', label: '③ 反射竞速', short: '竞速', icon: Zap },
  { id: 'practice', label: '④ 数字串实战', short: '实战', icon: Hash },
];

const TrainingStageFallback: React.FC = () => (
  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-8 flex flex-col items-center justify-center gap-3 min-h-[260px]">
    <div className="w-7 h-7 rounded-full border-2 border-indigo-600/30 border-t-indigo-600 animate-spin" />
    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">正在加载训练视图…</span>
  </div>
);

export const TrainHubView: React.FC = () => {
  const trainIntent = useUiStore((s) => s.trainIntent);
  const mobileTrainingActive = useUiStore((s) => s.mobileTrainingActive);
  const setActiveTab = useUiStore((s) => s.setActiveTab);

  const [subTab, setSubTab] = useState<TrainSubTab>(trainIntent.subTab);

  useEffect(() => {
    setSubTab(trainIntent.subTab);
  }, [trainIntent.nonce, trainIntent.subTab]);

  const activeMeta = SUB_TABS.find((t) => t.id === subTab) ?? SUB_TABS[1];

  return (
    <div
      className={
        mobileTrainingActive
          ? 'flex-1 min-h-0 flex flex-col gap-2.5 sm:gap-3'
          : 'space-y-2.5 sm:space-y-3.5'
      }
    >
      {/* Mobile Focus Header (replaces hidden bottom tab bar during active drills) */}
      {mobileTrainingActive && (
        <div className="md:hidden shrink-0 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 active:scale-[0.98] transition-transform cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回路线
          </button>
          <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
            专注模式
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('heatmap')}
            className="touch-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Grid3x3 className="w-3.5 h-3.5" /> 热力图
          </button>
        </div>
      )}

      {/* Crisp 1px hairline 4-stage pill switcher */}
      <div
        role="tablist"
        aria-label="训练阶段切换"
        className="shrink-0 grid grid-cols-4 gap-1 rounded-2xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 p-1"
      >
        {SUB_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.id)}
              className={`touch-btn flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer border ${
                active
                  ? 'bg-white dark:bg-[#1e293b] text-indigo-600 dark:text-indigo-400 border-slate-200/90 dark:border-slate-700/80'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.short}</span>
            </button>
          );
        })}
      </div>

      <ErrorBoundary
        scope={activeMeta.label}
        resetKey={subTab}
        onNavigateSettings={() => setActiveTab('settings')}
      >
        <Suspense fallback={<TrainingStageFallback />}>
          {subTab === 'warmup' && <WarmupView />}
          {subTab === 'flashcard' && <FlashcardView />}
          {subTab === 'speed' && <SpeedDrillView />}
          {subTab === 'practice' && <DigitPracticeView />}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
};
