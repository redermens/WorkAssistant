import type { PlanStatus, PlanType, Urgency, WorkPlan } from './types';

export const URGENCY_META: Record<Urgency, { label: string; color: string; soft: string }> = {
  low: { label: '低', color: '#2f8f9d', soft: '#e6f3f5' },
  medium: { label: '中', color: '#b88425', soft: '#fbf1dd' },
  high: { label: '高', color: '#d46a32', soft: '#fcece2' },
  critical: { label: '紧急', color: '#c84955', soft: '#fbe8ea' },
};

export const PLAN_STATUS_META: Record<PlanStatus, { label: string; color: string; soft: string }> = {
  open: { label: '待办', color: '#5e746d', soft: '#edf3f0' },
  in_progress: { label: '进行中', color: '#2c779b', soft: '#e6f2f9' },
  completed: { label: '已完成', color: '#1b776c', soft: '#e5f2ee' },
  cancelled: { label: '已取消', color: '#807777', soft: '#f2eded' },
};

export const RUN_STATUS_META = {
  clarifying: { label: '澄清与方案讨论', tone: 'blue' },
  executing: { label: 'DSH 执行中', tone: 'amber' },
  awaiting_acceptance: { label: '待验收', tone: 'orange' },
  completed: { label: '已完成', tone: 'green' },
  failed: { label: '执行失败', tone: 'red' },
  cancelled: { label: '已取消', tone: 'gray' },
} as const;

export function planTypeLabel(type: PlanType): string {
  return type === 'workspace' ? '工作区任务' : '行政任务';
}

export function planStartLocalDate(plan: WorkPlan): string {
  const d = new Date(plan.startAt);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function validationErrorForPlan(input: {
  title: string;
  startAt: string;
  deadlineAt: string;
  planType: PlanType;
  workspaceRoot?: string | null;
}): string | null {
  if (!input.title.trim()) return '请填写计划名称。';
  const start = Date.parse(input.startAt);
  const deadline = Date.parse(input.deadlineAt);
  if (Number.isNaN(start) || Number.isNaN(deadline)) return '开始时间或截止时间格式无效。';
  if (deadline < start) return '截止时间不能早于开始时间。';
  if (input.planType === 'workspace' && !input.workspaceRoot?.trim()) return '工作区任务必须绑定目录。';
  return null;
}

export function totalOverlap(
  intervals: Array<{ startMs: number; endMs: number }>,
  startMs: number,
  endMs: number,
): number {
  let ms = 0;
  for (const item of intervals) {
    const s = Math.max(startMs, item.startMs);
    const e = Math.min(endMs, item.endMs);
    if (e > s) ms += e - s;
  }
  return ms;
}

export function clampText(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : text.slice(0, maxLength) + '…';
}

export function trimTranscript(text: string, maxChars = 36000): string {
  if (text.length <= maxChars) return text;
  return `…（较早内容已省略）…\n${text.slice(text.length - maxChars)}`;
}

