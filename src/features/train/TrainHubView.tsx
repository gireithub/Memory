import React, { useEffect, useState } from 'react';
import { BookOpen, Brain, Hash, Zap } from 'lucide-react';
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
  const { trainIntent } = useApp();
  const [subTab, setSubTab] = useState<TrainSubTab>(trainIntent.subTab);

  useEffect(() => {
    setSubTab(trainIntent.subTab);
  }, [trainIntent.nonce, trainIntent.subTab]);

  return (
    <div className="space-y-4">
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
