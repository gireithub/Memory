import React, { useEffect, useState } from 'react';
import { Moon, Sun, Volume2 } from 'lucide-react';
import { normalizeTargetRetention, TARGET_RETENTION_PRESETS } from '../../core/fsrsEngine';
import { listEnglishVoices, speakEnglishWord, type VoiceOption } from '../../core/tts';
import { useSyncStore } from '../../stores';

export const TrainingPrefsPanel: React.FC = () => {
  const settings = useSyncStore((s) => s.settings);
  const updateSettings = useSyncStore((s) => s.updateSettings);

  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [draftDailyLimit, setDraftDailyLimit] = useState<number>(settings.dailyNewLimit);
  const [draftTtsRate, setDraftTtsRate] = useState<number>(settings.ttsRate);

  useEffect(() => {
    setDraftDailyLimit(settings.dailyNewLimit);
  }, [settings.dailyNewLimit]);

  useEffect(() => {
    setDraftTtsRate(settings.ttsRate);
  }, [settings.ttsRate]);

  // Properly subscribe & unsubscribe voiceschanged listener on unmount
  useEffect(() => {
    const load = () => setVoices(listEnglishVoices());
    load();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      synth.addEventListener('voiceschanged', load);
      return () => {
        synth.removeEventListener('voiceschanged', load);
      };
    }
    return undefined;
  }, []);

  return (
    <div className="space-y-4">
      {/* 21-Day Plan & Recall Parameters */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <h3 className="font-bold text-sm sm:text-base">21 天计划与训练参数</h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              21 天计划首选起步体系
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'zh', label: '先攻中文桩' },
                { id: 'en', label: '先攻 Major System' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void updateSettings({ primaryTrack: opt.id as 'zh' | 'en' })}
                  className={`touch-btn py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    settings.primaryTrack === opt.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-[#0b1120] border-slate-200/80 dark:border-slate-800 hover:border-indigo-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              21 天计划起始日期
            </label>
            <input
              type="date"
              value={settings.planStartDate}
              onChange={(e) => void updateSettings({ planStartDate: e.target.value })}
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#0b1120] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
              每日新学数字桩上限：<strong>{draftDailyLimit}</strong> 个
            </label>
            <input
              type="range"
              min={5}
              max={30}
              step={5}
              value={draftDailyLimit}
              onChange={(e) => setDraftDailyLimit(Number(e.target.value))}
              onPointerUp={() => {
                if (draftDailyLimit !== settings.dailyNewLimit) {
                  void updateSettings({ dailyNewLimit: draftDailyLimit });
                }
              }}
              onKeyUp={() => {
                if (draftDailyLimit !== settings.dailyNewLimit) {
                  void updateSettings({ dailyNewLimit: draftDailyLimit });
                }
              }}
              onBlur={() => {
                if (draftDailyLimit !== settings.dailyNewLimit) {
                  void updateSettings({ dailyNewLimit: draftDailyLimit });
                }
              }}
              className="w-full accent-indigo-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
              条件反射反应时目标（绿灯阈值）：
              <strong>{(settings.targetResponseMs / 1000).toFixed(1)}s</strong>
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {[1000, 1200, 1500, 2000].map((ms) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => void updateSettings({ targetResponseMs: ms })}
                  className={`touch-btn py-1.5 rounded-xl font-mono text-xs font-bold border transition-colors cursor-pointer tabular-nums ${
                    settings.targetResponseMs === ms
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-[#0b1120] border-slate-200/80 dark:border-slate-800 hover:border-indigo-400'
                  }`}
                >
                  {(ms / 1000).toFixed(1)}s
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
              FSRS-5 目标记忆保持率（越高复习越紧凑、条件反射越稳）：
              <strong>{Math.round(normalizeTargetRetention(settings.targetRetention) * 100)}%</strong>
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {TARGET_RETENTION_PRESETS.map((ret) => {
                const active = normalizeTargetRetention(settings.targetRetention) === ret;
                const label =
                  ret === 0.88
                    ? '88% 轻松'
                    : ret === 0.9
                      ? '90% 标准'
                      : ret === 0.92
                        ? '92% 推荐'
                        : '95% 强反射';
                return (
                  <button
                    key={ret}
                    type="button"
                    onClick={() => void updateSettings({ targetRetention: ret })}
                    className={`touch-btn py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-[#0b1120] border-slate-200/80 dark:border-slate-800 hover:border-indigo-400'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <label className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
          <span className="text-sm">卡片正面实时显示计时器（关闭后仍后台统计反应时）</span>
          <input
            type="checkbox"
            checked={settings.showTimerDuringCard}
            onChange={(e) => void updateSettings({ showTimerDuringCard: e.target.checked })}
            className="w-4 h-4 accent-indigo-600"
          />
        </label>

        <label className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
          <span className="text-sm">
            显示训练卡片底部操作按钮（关闭后隐藏以扩大卡片，仍可点击卡片翻面与左右分区判定）
          </span>
          <input
            type="checkbox"
            checked={Boolean(settings.showCardActionButtons)}
            onChange={(e) => void updateSettings({ showCardActionButtons: e.target.checked })}
            className="w-4 h-4 accent-indigo-600 shrink-0"
          />
        </label>
      </div>

      {/* TTS & Theme */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm sm:text-base flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-indigo-500" /> 美式发音 TTS 与外观
          </h3>
          <button
            type="button"
            onClick={() =>
              speakEnglishWord('memory', {
                rate: settings.ttsRate,
                voiceName: settings.ttsVoiceName,
              })
            }
            className="touch-btn px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-900/60 text-xs font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-950/80 transition-colors cursor-pointer"
          >
            试听 &quot;memory&quot;
          </button>
        </div>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-sm">英文 / 双语卡片翻面自动朗读发音</span>
          <input
            type="checkbox"
            checked={settings.ttsAutoPlay}
            onChange={(e) => void updateSettings({ ttsAutoPlay: e.target.checked })}
            className="w-4 h-4 accent-indigo-600"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              英文发音人
            </label>
            <select
              value={settings.ttsVoiceName}
              onChange={(e) => void updateSettings({ ttsVoiceName: e.target.value })}
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#0b1120] px-3 py-2 text-xs"
            >
              <option value="">自动优选美式英语 (en-US)</option>
              {voices.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
              朗读语速：<strong>{draftTtsRate.toFixed(2)}x</strong>
            </label>
            <input
              type="range"
              min={0.7}
              max={1.3}
              step={0.05}
              value={draftTtsRate}
              onChange={(e) => setDraftTtsRate(Number(e.target.value))}
              onPointerUp={() => {
                if (draftTtsRate !== settings.ttsRate) {
                  void updateSettings({ ttsRate: draftTtsRate });
                }
              }}
              onKeyUp={() => {
                if (draftTtsRate !== settings.ttsRate) {
                  void updateSettings({ ttsRate: draftTtsRate });
                }
              }}
              onBlur={() => {
                if (draftTtsRate !== settings.ttsRate) {
                  void updateSettings({ ttsRate: draftTtsRate });
                }
              }}
              className="w-full accent-indigo-600"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">界面主题</span>
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-xs">
            {[
              { id: 'system', label: '跟随系统' },
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'dark', label: '深色', icon: Moon },
            ].map((t) => {
              const active = settings.theme === t.id;
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    void updateSettings({ theme: t.id as 'system' | 'light' | 'dark' })
                  }
                  className={`touch-btn inline-flex items-center gap-1 px-3 py-1 rounded-[10px] font-semibold transition-colors cursor-pointer border ${
                    active
                      ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {Icon && <Icon className="w-3.5 h-3.5" />}
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
