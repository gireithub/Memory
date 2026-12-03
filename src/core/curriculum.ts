import { PEG_GROUPS } from './pegParser';

export interface CurriculumDay {
  day: number;
  phase: '基础启蒙' | '规则启蒙' | '建桩筑基' | '反向提速' | '实战双语';
  title: string;
  targetGroupId?: string;
  focusMode: 'warmup' | 'flashcard' | 'speed' | 'practice';
  direction: 'forward' | 'reverse';
  useSecondaryTrack?: boolean;
  summary: string;
}

export function getPlan21Days(primaryTrack: 'zh' | 'en' = 'zh'): readonly CurriculumDay[] {
  const isZhFirst = primaryTrack === 'zh';
  const secondaryLabel = isZhFirst ? 'Major System' : '中文桩';

  return [
    isZhFirst
      ? {
          day: 1,
          phase: '基础启蒙',
          title: '1～9, 0 单位数象形桩建桩',
          targetGroupId: '1-0',
          focusMode: 'flashcard',
          direction: 'forward',
          summary: '先掌握 1～9, 0 共 10 个中文象形单位数桩，为后续两位数编码建立清晰的第一视觉画面。',
        }
      : {
          day: 1,
          phase: '规则启蒙',
          title: '1～9, 0 单位数桩 + 辅音编码热身',
          targetGroupId: '1-0',
          focusMode: 'warmup',
          direction: 'forward',
          summary: '先刷 3 分钟 Major System 辅音规则热身，再掌握 1～9, 0 共 10 个基础单位数桩。',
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
      title: '开启反向训练（1～9, 0 + 01～30）',
      targetGroupId: '01-10',
      focusMode: 'flashcard',
      direction: 'reverse',
      summary: '看桩词反推数字，打通双向神经通路；同步清空到期正向复习。',
    },
    {
      day: 13,
      phase: '反向提速',
      title: '反向训练（31～60）+ 首次慢桩竞速',
      targetGroupId: '31-40',
      focusMode: 'speed',
      direction: 'forward',
      summary: '用竞速模式跑一轮 50 桩，找出反应 > 3s 的橙红慢桩，补充画面笔记。',
    },
    {
      day: 14,
      phase: '反向提速',
      title: '反向训练（61～99, 00）+ 弱桩替换排查',
      targetGroupId: '61-70',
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
      title: isZhFirst
        ? '数字串实战 + 开启 Major System（辅音 + 1～9, 0）'
        : `数字串实战 + 开启${secondaryLabel}（1～9, 0）`,
      targetGroupId: '1-0',
      focusMode: isZhFirst ? 'warmup' : 'flashcard',
      direction: 'forward',
      useSecondaryTrack: true,
      summary: isZhFirst
        ? '先刷 Major System 辅音规则热身，启动英文 1～9, 0 单位数桩；首选体系继续做数字串盲测。'
        : '完成 2 轮 12 位随机数字编故事盲测；开始中文桩 1～9, 0 与 01～10 建桩。',
    },
    {
      day: 18,
      phase: '实战双语',
      title: `圆周率 π 挑战 + ${secondaryLabel} 11～30`,
      targetGroupId: '11-20',
      focusMode: 'flashcard',
      direction: 'forward',
      useSecondaryTrack: true,
      summary: `推进${secondaryLabel} 11～30 建桩，同时用首选体系串联圆周率前 40 位（20 个桩）。`,
    },
    {
      day: 19,
      phase: '实战双语',
      title: `20 位随机数字竞速 + ${secondaryLabel} 31～50`,
      targetGroupId: '31-40',
      focusMode: 'flashcard',
      direction: 'forward',
      useSecondaryTrack: true,
      summary: `推进${secondaryLabel} 31～50 建桩，持续巩固首选体系到期复习与连桩成像速度。`,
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
}

export const PLAN_21_DAYS: readonly CurriculumDay[] = getPlan21Days('zh');

export function getCurrentPlanDay(planStartDate: string, now = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(planStartDate.trim());
  if (!m) return 1;
  const startUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(startUtc)) return 1;
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((todayUtc - startUtc) / (24 * 60 * 60 * 1000)) + 1;
  return Math.max(1, Math.min(21, diffDays));
}

export function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
