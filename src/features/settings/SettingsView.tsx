import React, { useState } from 'react';
import { Cloud, Settings2, SlidersHorizontal } from 'lucide-react';
import { usePegStore, useProgressStore } from '../../stores';
import { BackupsPanel } from './BackupsPanel';
import { SyncCenterPanel } from './SyncCenterPanel';
import { SystemPanel } from './SystemPanel';
import { TrainingPrefsPanel } from './TrainingPrefsPanel';

type SettingsTab = 'sync' | 'training' | 'system';

const SETTINGS_TABS: ReadonlyArray<{
  id: SettingsTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'sync', label: '云同步与备份', icon: Cloud },
  { id: 'training', label: '训练与发音', icon: SlidersHorizontal },
  { id: 'system', label: '系统与数据', icon: Settings2 },
];

export const SettingsView: React.FC = () => {
  const reviewLogsCount = useProgressStore((s) => s.reviewLogs.length);
  const overridesCount = usePegStore((s) => Object.keys(s.overrides).length);
  const mediaCount = usePegStore((s) => Object.keys(s.mediaAssets).length);

  const [activeTab, setActiveTab] = useState<SettingsTab>('sync');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight">设置与跨端同步</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            本机存储 <strong>{reviewLogsCount}</strong> 条复习事件 ·{' '}
            <strong>{overridesCount}</strong> 条自定义桩/笔记 · <strong>{mediaCount}</strong> 张独立配图
          </p>
        </div>

        {/* 3-Segment Tab Bar */}
        <div
          role="tablist"
          aria-label="设置分组"
          className="inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer border ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'sync' && (
        <div className="space-y-4">
          <SyncCenterPanel />
          <BackupsPanel />
        </div>
      )}

      {activeTab === 'training' && <TrainingPrefsPanel />}

      {activeTab === 'system' && <SystemPanel />}
    </div>
  );
};
