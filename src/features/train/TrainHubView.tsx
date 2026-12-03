import React, { Suspense, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Brain, Hash, Zap } from 'lucide-react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { lazyWithRetry } from '../../core/lazyWithRetry';
import { useUiStore, type TrainSubTab } from '../../stores';

const WarmupView = lazyWithRetry(() =>
  import('../warmup/WarmupView').then((m) => ({ default: m.WarmupView }))
);
const FlashcardView = lazyWithRetry(() =>
  import('../flashcard/FlashcardView').then((m) => ({ default: m.FlashcardView }))
);
const SpeedDrillView = lazyWithRetry(() =>
  import('../speed/SpeedDrillView').then((m) => ({ default: m.SpeedDrillView }))
);
const DigitPracticeView = lazyWithRetry(() =>
  import('../practice/DigitPracticeView').then((m) => ({ default: m.DigitPracticeView }))
);

const SUB_TABS: readonly {
  id: TrainSubTab;
  label: string;
  short: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'warmup', label: 'Major 规则', short: '规则', icon: BookOpen },
  { id: 'flashcard', label: 'FSRS 闪卡', short: '闪卡', icon: Brain },
  { id: 'speed', label: '反射竞速', short: '竞速', icon: Zap },
  { id: 'practice', label: '数字串实战', short: '实战', icon: Hash },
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
  const launchTrain = useUiStore((s) => s.launchTrain);

  const [subTab, setSubTab] = useState<TrainSubTab>(trainIntent.subTab);

  useEffect(() => {
    setSubTab(trainIntent.subTab);
  }, [trainIntent.nonce, trainIntent.subTab]);

  const handleSelectSubTab = (nextTab: TrainSubTab) => {
    if (nextTab === subTab) return;
    setSubTab(nextTab);
    launchTrain({ subTab: nextTab });
  };

  const activeMeta = SUB_TABS.find((t) => t.id === subTab) ?? SUB_TABS[1];

  return (
    <div
      className={
        mobileTrainingActive
          ? 'flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5'
          : 'space-y-2.5 sm:space-y-3.5'
      }
    >
      {/* Row 1: Unified mobile back icon + 4-stage pill switcher */}
      <div className="shrink-0 flex items-center gap-1.5">
        {mobileTrainingActive && (
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            aria-label="返回路线"
            title="返回路线"
            className="md:hidden touch-btn shrink-0 w-9 h-9 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 active:scale-[0.96] transition-transform cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}

        <div
          role="tablist"
          aria-label="训练阶段切换"
          className="flex-1 min-w-0 grid grid-cols-4 gap-0.5 sm:gap-1 rounded-xl sm:rounded-2xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 p-0.5 sm:p-1"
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
                onClick={() => handleSelectSubTab(tab.id)}
                className={`touch-btn flex items-center justify-center gap-1 sm:gap-1.5 py-1.5 sm:py-2 px-1 sm:px-2 rounded-[10px] sm:rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer border ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-indigo-600 dark:text-indigo-400 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.short}</span>
              </button>
            );
          })}
        </div>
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
