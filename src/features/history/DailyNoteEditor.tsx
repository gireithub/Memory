import React, { useEffect, useRef, useState } from 'react';
import { Check, NotebookPen } from 'lucide-react';
import { useUiStore } from '../../stores';

export interface DailyNoteEditorProps {
  date: string;
  initialContent: string;
  onSave: (date: string, content: string) => Promise<void>;
}

export const DailyNoteEditor: React.FC<DailyNoteEditorProps> = ({
  date,
  initialContent,
  onSave,
}) => {
  const toast = useUiStore((s) => s.toast);
  const [draft, setDraft] = useState(initialContent);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saving, setSaving] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevInitialRef = useRef(initialContent);

  useEffect(() => {
    if (initialContent !== prevInitialRef.current) {
      const hasUnsavedDraft = draft !== prevInitialRef.current;
      prevInitialRef.current = initialContent;
      if (!hasUnsavedDraft) {
        setDraft(initialContent);
      }
    }
  }, [draft, initialContent]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const isDirty = draft.trim() !== initialContent.trim();

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(date, draft);
      setSavedNotice(true);
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
      }
      noticeTimerRef.current = setTimeout(() => {
        noticeTimerRef.current = null;
        setSavedNotice(false);
      }, 2000);
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存当日笔记失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-indigo-50/50 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-900/60 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
          <NotebookPen className="w-3.5 h-3.5" /> 当日复盘笔记（随 sync.json 跨端同步）
        </span>
        {savedNotice && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            <Check className="w-3 h-3" /> 已保存
          </span>
        )}
      </div>
      <textarea
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="记录今天哪些数字桩容易卡壳、想到的画面联想或明日计划…"
        className="w-full rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-white dark:bg-[#0b1120] px-3 py-2 text-xs sm:text-sm focus:outline-none focus:border-indigo-500"
      />
      <div className="flex justify-end">
        <button
          type="button"
          disabled={!isDirty || saving}
          onClick={() => void handleSave()}
          className="touch-btn px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-40 transition-colors cursor-pointer"
        >
          {saving ? '保存中…' : '保存当日笔记'}
        </button>
      </div>
    </div>
  );
};
