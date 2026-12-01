import { PEG_GROUPS } from './pegParser';

export interface CurriculumDay {
  day: number;
  phase: '规则启蒙' | '建桩筑基' | '反向提速' | '实战双语';
  title: string;
  targetGroupId?: string;
  focusMode: 'warmup' | 'flashcard' | 'speed' | 'practice';
  direction: 'forward' | 'reverse';
  useSecondaryTrack?: boolean;
  summary: string;
}

export const PLAN_21_DAYS: readonly CurriculumDay[] = [
  {
    day: 1,
    phase: '规则启蒙',
    title: '0～9 单位数桩 + 辅音编码热身',
    targetGroupId: '0-9',
    focusMode: 'warmup',
    direction: 'forward',
    summary: '先刷 3 分钟 Major System 辅音规则热身，再掌握 0～9 共 10 个基础单位数桩。',
  },
  ...PEG_GROUPS.slice(1).map((group, idx): CurriculumDay => ({
    day: idx + 2,
    phase: '建桩筑基',
    title: `新学 ${group.label} + 到期复习`,
    targetGroupId: group.id,
    focusMode: 'flashcard',
    direction: 'forward',
    summary: `完成当日 FSRS 到期复习，新学 ${group.label}（10 桩），建立清晰第一画面。`,
  })),
  {
    day: 12,
    phase: '反向提速',
    title: '开启反向训练（0～9 + 00～29）',
    targetGroupId: '00-09',
    focusMode: 'flashcard',
    direction: 'reverse',
    summary: '看桩词反推数字，打通双向神经通路；同步清空到期正向复习。',
  },
  {
    day: 13,
    phase: '反向提速',
    title: '反向训练（30～59）+ 首次慢桩竞速',
    targetGroupId: '30-39',
    focusMode: 'speed',
    direction: 'forward',
    summary: '用竞速模式跑一轮 50 桩，找出反应 > 3s 的橙红慢桩，补充画面笔记。',
  },
  {
    day: 14,
    phase: '反向提速',
    title: '反向训练（60～99）+ 弱桩替换排查',
    targetGroupId: '60-69',
    focusMode: 'flashcard',
    direction: 'reverse',
    summary: '完成剩余分组反向建桩；把反复遗忘的弱桩加上配图或替换为更熟悉意象。',
  },
  {
    day: 15,
    phase: '反向提速',
    title: '全量 110 桩条件反射体检',
    focusMode: 'speed',
    direction: 'forward',
    summary: '一轮全量 110 桩正向竞速，观察热力图分布，专项轰炸 Top 15 最慢桩。',
  },
  {
    day: 16,
    phase: '反向提速',
    title: '慢桩清零冲刺（目标 ≤ 1.8s）',
    focusMode: 'speed',
    direction: 'forward',
    summary: '仅勾选红/橙灯慢桩反复快闪，把热力图大面积推向黄绿区。',
  },
  {
    day: 17,
    phase: '实战双语',
    title: '数字串实战（12～20 位）+ 第二体系起步',
    targetGroupId: '0-9',
    focusMode: 'practice',
    direction: 'forward',
    useSecondaryTrack: true,
    summary: '完成 2 轮 12 位随机数字编故事盲测；开始第二套体系 0～9 与 00～09。',
  },
  {
    day: 18,
    phase: '实战双语',
    title: '圆周率 π 前 40 位挑战 + 第二体系 10～29',
    targetGroupId: '10-19',
    focusMode: 'practice',
    direction: 'forward',
    useSecondaryTrack: true,
    summary: '用数字桩串联圆周率前 40 位（20 个桩），同时推进第二体系建桩。',
  },
  {
    day: 19,
    phase: '实战双语',
    title: '20 位随机数字竞速 + 第二体系 30～49',
    targetGroupId: '30-39',
    focusMode: 'practice',
    direction: 'forward',
    useSecondaryTrack: true,
    summary: '持续巩固首选体系到期复习，强化长数字连桩成像速度。',
  },
  {
    day: 20,
    phase: '实战双语',
    title: '全量 110 桩双向模拟考',
    focusMode: 'speed',
    direction: 'forward',
    summary: '正向 + 反向各跑一轮全量抽测，最后清理顽固卡顿点。',
  },
  {
    day: 21,
    phase: '实战双语',
    title: '21 天通关验收（正确率 ≥95% & ≤1.5s）',
    focusMode: 'speed',
    direction: 'forward',
    summary: '全量 110 桩验收测试 + 20 位数字串盲测，达标即正式迈入自由双语阶段！',
  },
];

export function getCurrentPlanDay(planStartDate: string, now = new Date()): number {
  const start = new Date(`${planStartDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return 1;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  return Math.max(1, Math.min(21, diffDays));
}

export function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
