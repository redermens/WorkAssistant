import type {
  AppBootstrap, AppSettings, DashboardData, ReportFormatSettings, ReportPeriodType, ReportPeriodView,
  ReportRecord, WorkAssistantApi, WorkPlan, WorkPlanInput, WorkRun, WorkRunDetail,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/settings';
import { DEFAULT_REPORT_FORMAT, formatName } from '../shared/reporting';
import {
  addDaysKey, currentPeriod, dateKey, formatLocalDateTime, periodFor, shiftPeriod, weekdayName,
} from '../shared/time';
import { PLAN_STATUS_META, URGENCY_META } from '../shared/domain';

const now = new Date();
const today = dateKey(now.getTime());
const monday = currentPeriod('week').startDate;
let paused = false;
let settings: AppSettings = { ...DEFAULT_SETTINGS, autoStart: true, dshCommand: 'dsh', updateFeedUrl: 'https://intranet.example/updates/workassistant/win/' };
let format: ReportFormatSettings = { ...DEFAULT_REPORT_FORMAT, preset: 'detailed' };
const makeDate = (date: string, hour: number, minute = 0) => {
  const d = new Date(`${date}T00:00:00`);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
let plans: WorkPlan[] = [
  {
    id: 'demo-1', title: '整理本周会议纪要', startAt: makeDate(addDaysKey(today, -2), 9), deadlineAt: makeDate(addDaysKey(today, -2), 12),
    urgency: 'low', objective: '汇总项目周会结论，明确各角色的后续行动项。', deliverable: '会议纪要文档与行动项清单',
    status: 'completed', completedAt: makeDate(addDaysKey(today, -2), 11, 25), createdAt: makeDate(addDaysKey(today, -3), 10), updatedAt: makeDate(addDaysKey(today, -2), 11, 25),
    actualDeliverable: '会议纪要已归档，7 个行动项已分配负责人。', planType: 'admin', workspaceRoot: null, skipClarificationDefault: false,
  },
  {
    id: 'demo-2', title: '完善计时数据导出', startAt: makeDate(addDaysKey(today, -1), 10), deadlineAt: makeDate(addDaysKey(today, -1), 18),
    urgency: 'medium', objective: '把每日计时记录导出为可分析的表格，并核对跨日切分。', deliverable: '导出原型与三条边界用例的核对结果',
    status: 'completed', completedAt: makeDate(addDaysKey(today, -1), 17, 20), createdAt: makeDate(addDaysKey(today, -2), 10), updatedAt: makeDate(addDaysKey(today, -1), 17, 20),
    actualDeliverable: '已支持 CSV 导出；跨日、跨睡眠与暂停边界的核对全部通过。', planType: 'workspace', workspaceRoot: 'D:\\WorkSpace\\WorkAssistant', skipClarificationDefault: false,
  },
  {
    id: 'demo-3', title: '交付工作助手二期', startAt: makeDate(today, 10), deadlineAt: makeDate(addDaysKey(today, 1), 18),
    urgency: 'high', objective: '完成工作计划、DSH 工作流与长时提醒，并在 Git 工作树中保留完整交付进度。', deliverable: '可运行的安装包、自动化测试与使用说明',
    status: 'completed', completedAt: makeDate(today, 17, 40), createdAt: makeDate(addDaysKey(today, -2), 15), updatedAt: makeDate(today, 17, 40),
    actualDeliverable: 'v2.0.0 安装包已验证；工作区任务完成验收，变更位于工作分支。', planType: 'workspace', workspaceRoot: 'D:\\WorkSpace\\WorkAssistant', skipClarificationDefault: false,
  },
  {
    id: 'demo-4', title: '发布前回归与验收', startAt: makeDate(addDaysKey(today, 1), 9, 30), deadlineAt: makeDate(addDaysKey(today, 1), 17, 30),
    urgency: 'critical', objective: '在干净环境验证跨日归属、DSH 工作流、澄清确认、报告生成与异常提示。', deliverable: '验收清单与问题闭环记录',
    status: 'open', completedAt: null, createdAt: makeDate(addDaysKey(today, -1), 15), updatedAt: makeDate(addDaysKey(today, -1), 15),
    actualDeliverable: '', planType: 'workspace', workspaceRoot: 'D:\\WorkSpace\\WorkAssistant', skipClarificationDefault: false,
  },
  {
    id: 'demo-5', title: '整理季度复盘素材', startAt: makeDate(addDaysKey(today, 2), 14), deadlineAt: makeDate(addDaysKey(today, 2), 18),
    urgency: 'medium', objective: '收集本季度完成的任务、交付结果和可复用经验。', deliverable: '季度复盘提纲',
    status: 'open', completedAt: null, createdAt: makeDate(today, 9), updatedAt: makeDate(today, 9),
    actualDeliverable: '', planType: 'admin', workspaceRoot: null, skipClarificationDefault: false,
  },
];

const reportByPeriod = new Map<string, ReportRecord>();
let lastPeriodKey = '';
const demoRun: WorkRun = {
  id: 'demo-run', planId: 'demo-3', planTitle: '交付工作助手二期', planType: 'workspace', status: 'awaiting_acceptance',
  isBusy: false, phase: 'execute', skipClarification: false, agentId: 'dsh', workspaceRoot: 'D:\\WorkSpace\\WorkAssistant',
  baseBranch: 'main', baseCommit: 'a1b2c3d4e5f6a7b8', workBranch: 'workassistant/20261224-demo', worktreePath: 'D:\\WorkSpace\\WorkAssistant-data\\worktrees\\demo',
  mergedAt: null, lastError: null, durationSeconds: 412, createdAt: new Date(Date.now() - 3600000).toISOString(),
  updatedAt: new Date(Date.now() - 180000).toISOString(), startedAt: new Date(Date.now() - 3600000).toISOString(),
  finishedAt: new Date(Date.now() - 180000).toISOString(), acceptedAt: null,
};
const demoDetail: WorkRunDetail = {
  run: demoRun,
  messages: [
    { id: 1, runId: demoRun.id, role: 'system', kind: 'note', content: '工作已启动。默认先与 DSH 澄清目标、讨论方案；确认后才会开始修改或执行。', createdAt: new Date(Date.now() - 3600000).toISOString() },
    { id: 2, runId: demoRun.id, role: 'agent', kind: 'proposal', content: '## 目标理解\n在当前 Git 仓库中完成工作助手二期，并通过用户验收。\n\n## 需要确认的问题\n- 是否需要兼容 Windows 10？\n\n## 建议方案\n1. 建立独立 worktree 与分支；\n2. 实现计划、DSH 工作流与验收闭环；\n3. 运行自动化测试并保存检查点。', createdAt: new Date(Date.now() - 3450000).toISOString() },
    { id: 3, runId: demoRun.id, role: 'user', kind: 'clarify', content: '需要兼容 Windows 10，测试必须覆盖 Git worktree 与检查点。', createdAt: new Date(Date.now() - 3300000).toISOString() },
    { id: 4, runId: demoRun.id, role: 'system', kind: 'note', content: '用户已确认方案，目标与交付标准已保存到计划。现在开始执行。', createdAt: new Date(Date.now() - 3000000).toISOString() },
    { id: 5, runId: demoRun.id, role: 'agent', kind: 'result', content: '## 完成总结\n已完成工作助手二期核心功能并提交到独立工作分支。\n\n### 实际交付\n- 计划、工作流、报告与长时提醒页面；\n- SQLite 本地存储与 DSH headless 调用；\n- Vitest 自动化测试。\n\n### 验证结果\n- 15 项自动化测试通过；\n- Git worktree、检查点与合并分支验证通过。\n\n### 未解决问题\n- 需要在安装版中完成最终签名与更新源验收。', createdAt: new Date(Date.now() - 180000).toISOString() },
  ],
  checkpoints: [
    { id: 1, runId: demoRun.id, commitHash: 'b2c3d4e5f6a7', message: 'checkpoint(workassistant): 交付工作助手二期', kind: 'auto', createdAt: new Date(Date.now() - 900000).toISOString() },
    { id: 2, runId: demoRun.id, commitHash: 'c3d4e5f6a7b8', message: 'test: cover DSH workflow and checkpoints', kind: 'agent', createdAt: new Date(Date.now() - 600000).toISOString() },
    { id: 3, runId: demoRun.id, commitHash: 'd4e5f6a7b8c9', message: 'final(workassistant): 交付工作助手二期', kind: 'final', createdAt: new Date(Date.now() - 180000).toISOString() },
  ],
};
function sampleReport(p: ReportPeriodView): ReportRecord | null {
  if (!p.isCurrent || p.type !== 'week') return null;
  if (lastPeriodKey !== p.key || !reportByPeriod.has(p.key)) {
    reportByPeriod.set(p.key, {
      id: p.key, periodType: p.type, periodStart: p.startDate, periodEndExclusive: p.endDateExclusive,
      periodLabel: p.label, periodRangeLabel: p.rangeLabel, workedSeconds: 73800, formatName: formatName(format),
      generatedAt: new Date().toISOString(),
      content: `## 本期概览\n本周期累计运行 **20 小时 30 分**，完成了 3 项关键任务，覆盖会议纪要、计时数据导出以及工作助手二期的交付。任务节奏紧凑，交付结果均已记录到计划中。\n\n## 已完成任务\n- **整理本周会议纪要**（低）：输出会议纪要与 7 项行动清单，于 ${formatLocalDateTime(makeDate(addDaysKey(today, -2), 11, 25))} 完成。\n- **完善计时数据导出**（中）：交付 CSV 导出原型，完成跨日、跨睡眠与暂停边界的核对。\n- **交付工作助手二期**（高）：交付可运行安装包、自动化测试与使用说明；工作区变更保存在独立 Git 工作分支中。\n\n## 进行中与逾期\n- **发布前回归与验收**（紧急）：截止 ${formatLocalDateTime(makeDate(addDaysKey(today, 1), 17, 30))}，尚未逾期，需重点验证 DSH 澄清→确认→执行→验收闭环。\n- **整理季度复盘素材**（中）：按计划在本周后期开始，暂无风险。\n\n## 下期建议\n1. 优先完成发布前回归清单，特别验证 Git worktree、自动检查点和分支合并。\n2. 将验收摘要补入计划，便于下期总结引用真实交付而非预期目标。\n3. 保持每个工作日定时记录，避免工时数据不足以反映真实投入。`,
    });
    lastPeriodKey = p.key;
  }
  return reportByPeriod.get(p.key) ?? null;
}
function periodView(type: ReportPeriodType, anchor: string): ReportPeriodView { return periodFor(type, anchor); }

const demoBootstrap = (): AppBootstrap => ({
  settings, reportFormat: format, version: '2.0.0-demo', dataDirectory: 'C:\\Users\\Demo\\AppData\\Local\\WorkAssistant',
  isPackaged: false, dsh: { ok: false, error: '浏览器视觉预览模式：请通过 Electron 启动以检测 DSH。' },
  update: { enabled: false, checking: false, available: false, downloaded: false, version: null, message: '演示模式不执行更新。' },
  autoStart: settings.autoStart,
});

export const demoApi: WorkAssistantApi = {
  async getBootstrap() { return demoBootstrap(); },
  async dashboard(): Promise<DashboardData> {
    const current = currentPeriod('week');
    const recent = [0, 1, 2, 3, 4, 5, 6].map(i => {
      const date = addDaysKey(today, i - 6);
      const seconds = [0, 13800, 15300, 3900, 0, 16560, 14280, 14700][i];
      return { date, weekday: weekdayName(date), seconds, isCurrent: i === 6 };
    });
    const total = 14700;
    return {
      now: new Date().toISOString(), displayedWorkday: today, displayedLabel: `${Number(today.slice(5, 7))}月${Number(today.slice(8, 10))}日 · ${weekdayName(today)}`,
      activeWorkday: today, totalSeconds: total, statusText: paused ? '已暂停' : '正在计时', statusDetail: paused ? '手动暂停期间不会记录时长' : '电脑处于唤醒运行状态',
      statusTone: paused ? 'paused' : 'running', manualPaused: paused, policyText: '电脑运行即计时', windowProgress: 0.68, windowProgressText: '已进行 68%',
      recentDays: recent, sevenDaySeconds: recent.reduce((s, d) => s + d.seconds, 0), averageSeconds: Math.floor(recent.reduce((s, d) => s + d.seconds, 0) / 7),
      bestDay: recent.reduce((a, b) => a.seconds >= b.seconds ? a : b), reminderCountdownSeconds: 1320,
    };
  },
  async togglePause() { paused = !paused; return paused; },
  async previewReminder() { throw new Error('演示模式不打开独立提醒窗口。'); },
  async reminderRespond() {},
  async getReminderPayload() { return { mode: 'auto', minutes: 60, snoozeMinutes: 10 }; },
  async listPlans() { return plans.map(p => ({ ...p })); },
  async savePlan(input: WorkPlanInput) {
    const existing = input.id ? plans.find(p => p.id === input.id) : undefined;
    const stamp = new Date().toISOString();
    const plan: WorkPlan = {
      id: existing?.id ?? input.id ?? `demo-${Date.now()}`, title: input.title, startAt: input.startAt, deadlineAt: input.deadlineAt,
      urgency: input.urgency, objective: input.objective, deliverable: input.deliverable, status: input.status,
      completedAt: input.status === 'completed' ? (existing?.completedAt ?? stamp) : null, createdAt: existing?.createdAt ?? stamp, updatedAt: stamp,
      actualDeliverable: input.actualDeliverable ?? existing?.actualDeliverable ?? '', planType: input.planType, workspaceRoot: input.workspaceRoot ?? null,
      skipClarificationDefault: !!input.skipClarificationDefault,
    };
    plans = existing ? plans.map(p => p.id === plan.id ? plan : p) : [...plans, plan];
    return plan;
  },
  async deletePlan(id) { plans = plans.filter(p => p.id !== id); },
  async setPlanCompleted(id, completed) {
    const p = plans.find(x => x.id === id); if (!p) throw new Error('计划不存在。');
    p.status = completed ? 'completed' : 'open'; p.completedAt = completed ? new Date().toISOString() : null; p.updatedAt = new Date().toISOString(); return { ...p };
  },
  async inspectRepository(folder) { return { valid: true, repoRoot: folder, branch: 'main', head: 'a1b2c3d4e5f6', dirtyCount: 0 }; },
  async pickFolder() { return null; },
  async startWork(planId) { throw new Error('浏览器预览模式不会真的启动 DSH 工作流。'); },
  async listRuns() { return [{ ...demoRun }]; },
  async getRun(): Promise<WorkRunDetail> { return { run: { ...demoRun }, messages: demoDetail.messages.map(m => ({ ...m })), checkpoints: demoDetail.checkpoints.map(c => ({ ...c })) }; },
  async replyClarify() {}, async confirmPlan() {}, async acceptRun() {}, async feedbackRun() {}, async cancelRun() {}, async retryRun() {},
  async mergeRun() { return { ok: false, message: '演示模式。' }; },
  async getReportPeriod(type, anchorDate) { return periodView(type, anchorDate); },
  async shiftReportPeriod(type, periodStart, delta) { return shiftPeriod(periodView(type, periodStart), delta); },
  async getReport(key) { const [type, start] = key.split(':') as [ReportPeriodType, string]; return sampleReport(periodFor(type, start)); },
  async generateReport(key) { const [type, start] = key.split(':') as [ReportPeriodType, string]; const r = sampleReport(periodFor(type, start)); return r ? { report: r } : { error: '演示模式只提供预览报告。' }; },
  async saveReportFormat(next) { format = { ...next }; },
  async exportReport() { return { saved: false }; },
  async updateSettings(patch) { settings = { ...settings, ...patch }; return demoBootstrap(); },
  async checkDsh() { return demoBootstrap().dsh; },
  async checkForUpdates() { return demoBootstrap().update; },
  async installUpdate() {},
  onWorkflowUpdated() { return () => undefined; },
};
