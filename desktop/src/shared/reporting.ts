import type { ReportFormatSettings, WorkPlan } from './types';
import type { ReportPeriodView } from './types';
import { URGENCY_META, PLAN_STATUS_META, trimTranscript } from './domain';
import { formatLocalDateTime, formatLong } from './time';

export const DEFAULT_REPORT_FORMAT: ReportFormatSettings = {
  preset: 'detailed',
  customInstruction: '',
};

export function formatName(settings: ReportFormatSettings): string {
  return settings.preset === 'concise' ? '简洁要点' : settings.preset === 'detailed' ? '详细复盘' : '自定义格式';
}

export function formatInstruction(settings: ReportFormatSettings): string {
  if (settings.preset === 'concise') {
    return '使用简体中文 Markdown，控制在 200 字以内。先用 3–5 条要点说明本期已完成任务与关键交付，再列出风险或下一步（各最多 2 条）。不要写空话。';
  }
  if (settings.preset === 'custom') {
    const custom = settings.customInstruction.trim();
    if (custom) return custom;
  }
  return [
    '使用简体中文 Markdown。请按以下结构输出：',
    '## 本期概览',
    '用 2–4 句话概括工作时长和任务完成情况。',
    '## 已完成任务',
    '逐项列出任务名称、交付结果和完成时间；没有则明确说明。',
    '## 进行中与逾期',
    '列出仍需推进的任务、截止时间和风险；没有则写“无”。',
    '## 下期建议',
    '给出 2–4 条具体、可执行的建议。',
  ].join('\n');
}

function appendPlan(lines: string[], p: WorkPlan, completed: boolean): void {
  lines.push(`### ${p.title}`);
  lines.push(`- 紧急程度：${URGENCY_META[p.urgency].label}`);
  lines.push(`- 状态：${PLAN_STATUS_META[p.status].label}`);
  lines.push(`- 开始时间：${formatLocalDateTime(p.startAt)}`);
  lines.push(`- 截止时间：${formatLocalDateTime(p.deadlineAt)}`);
  if (completed && p.completedAt) lines.push(`- 完成时间：${formatLocalDateTime(p.completedAt)}`);
  lines.push(`- 工作目标：${p.objective || '未填写'}`);
  lines.push(`- 计划交付结果：${p.deliverable || '未填写'}`);
  if (p.actualDeliverable) lines.push(`- 实际交付/验收摘要：${p.actualDeliverable}`);
  lines.push('');
}

export function buildReportPrompt(input: {
  period: ReportPeriodView;
  workedSeconds: number;
  plans: WorkPlan[];
  format: ReportFormatSettings;
  now?: number;
}): string {
  const { period, workedSeconds, plans, format } = input;
  const startMs = Date.parse(period.startUtc);
  const endMs = Date.parse(period.endUtc);
  const completed = plans.filter(p => p.status === 'completed' && p.completedAt && Date.parse(p.completedAt) >= startMs && Date.parse(p.completedAt) < endMs)
    .sort((a, b) => Date.parse(a.completedAt ?? '') - Date.parse(b.completedAt ?? ''));
  const active = plans.filter(p => (p.status === 'open' || p.status === 'in_progress') && Date.parse(p.startAt) < endMs)
    .sort((a, b) => Date.parse(a.deadlineAt) - Date.parse(b.deadlineAt));
  const typeLabel = period.type === 'week' ? '周报' : period.type === 'month' ? '月报' : '季报';
  const lines: string[] = [
    '# 工作助手 · 日程总结请求',
    '',
    '请作为严谨的工作复盘助手，**仅根据下面的本地数据**生成中文总结。',
    '不得编造不存在的任务、进度、工时或交付结果；数据缺失时如实说明。',
    '',
    '## 用户配置的报告格式（必须遵循）',
    formatInstruction(format),
    '',
    '## 本期数据',
    `- 报告类型：${typeLabel}`,
    `- 周期：${period.label}（${period.rangeLabel}）`,
    `- 数据快照时间：${formatLocalDateTime(input.now ?? Date.now())}`,
    `- 本期计时（工作时段 06:00–次日 02:00 内的累计运行时长）：${formatLong(workedSeconds)}`,
    `- 本周期内已完成任务数：${completed.length}`,
    `- 截至快照的待办/进行中任务数（开始时间早于本期结束）：${active.length}`,
    '',
    '## 已完成任务（状态=已完成，且完成时间在本周期内）',
  ];
  if (completed.length === 0) lines.push('- 无');
  else for (const p of completed) appendPlan(lines, p, true);
  lines.push('', '## 待办与进行中任务（截至数据快照；包含已逾期任务和计划在本期内开始的任务）');
  if (active.length === 0) lines.push('- 无');
  else for (const p of active) appendPlan(lines, p, false);
  lines.push(
    '',
    '## 输出要求',
    '- 只输出最终报告正文，使用简体中文 Markdown。不要输出思考过程、工具调用、文件路径或客套话。',
    '- 不要修改任何文件，不要调用网络工具，不要索取或输出任何密钥、令牌或账号凭据。',
    '- “已完成任务”只能来自上文本周期内已完成清单；没有则明确说明本期没有已完成任务。',
    '- 可以基于工时和任务状态给出建议，但必须把事实与建议区分开。',
    '- 用户要求的内容必须覆盖；如果数据中没有足够信息支撑，请如实写明。',
  );
  return trimTranscript(lines.join('\n'), 45000);
}

