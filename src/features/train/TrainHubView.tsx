import React, { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Brain, Grid3x3, Hash, Zap } from 'lucide-react';
import { useApp, type TrainSubTab } from '../../context/AppContext';
import { FlashcardView } from '../flashcard/FlashcardView';
import { DigitPracticeView } from '../practice/DigitPracticeView';
import { SpeedDrillView } from '../speed/SpeedDrillView';
import { WarmupView } from '../warmup/WarmupView';

const SUB_TABS: readonly { id: TrainSubTab; label: string; short: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'warmup', label: '① 规则热身', short: '热身', icon: BookOpen },
  { id: 'flashcard', label: '② FSRS 闪卡', short: '闪卡', icon: Brain },
  { id: 'speed', label: '③ 反射竞速', short: '竞速', icon: Zap },
  { id: 'practice', label: '④ 数字串实战', short: '实战', icon: Hash },
];

export const TrainHubView: React.FC = () => {
  const { trainIntent, mobileTrainingActive, setActiveTab } = useApp();
  const [subTab, setSubTab] = useState<TrainSubTab>(trainIntent.subTab);

  useEffect(() => {
    setSubTab(trainIntent.subTab);
  }, [trainIntent.nonce, trainIntent.subTab]);

  return (
    <div className="space-y-3.5">
      {/* Mobile Focus Header (replaces hidden bottom tab bar during active drills) */}
      {mobileTrainingActive && (
        <div className="md:hidden flex items-center justify-between gap-2 pb-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回路线
          </button>
          <span className="text-[11px] text-slate-400">专注答题中（已隐藏底栏防误触）</span>
          <button
            type="button"
            onClick={() => setActiveTab('heatmap')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Grid3x3 className="w-3.5 h-3.5" /> 热力图
          </button>
        </div>
      )}

      {/* 4-stage pill switcher */}
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
        {SUB_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.short}</span>
            </button>
          );
        })}
      </div>

      {subTab === 'warmup' && <WarmupView />}
      {subTab === 'flashcard' && <FlashcardView />}
      {subTab === 'speed' && <SpeedDrillView />}
      {subTab === 'practice' && <DigitPracticeView />}
    </div>
  );
};
