import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AppDatabase } from '../src/main/database';
import { TimeTracker } from '../src/main/timeTracker';
import { ReminderController } from '../src/main/reminder';
import { WorkflowService, type DshExecutor } from '../src/main/workflowService';
import { ReportService } from '../src/main/reportService';
import { normalizeSettings, DEFAULT_SETTINGS } from '../src/shared/settings';
import { buildClarifyPrompt, buildExecutePrompt } from '../src/shared/workflowPrompts';
import { buildReportPrompt } from '../src/shared/reporting';
import {
  addDaysKey, dateKey, periodFor, shiftPeriod, splitByWorkday, workdayForInstant,
} from '../src/shared/time';
import type { AppSettings, WorkPlan } from '../src/shared/types';

const dirs: string[] = [];
function tempDir() { const d = mkdtempSync(join(tmpdir(), 'wa-smoke-')); dirs.push(d); return d; }
function localMs(date: string, hour: number, minute = 0) {
  const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d, hour, minute).getTime();
}
function makePlan(overrides: Partial<WorkPlan> = {}): WorkPlan {
  const now = new Date().toISOString();
  return {
    id: 'p1', title: '测试计划', startAt: new Date(localMs(dateKey(), 9)).toISOString(),
    deadlineAt: new Date(localMs(addDaysKey(dateKey(), 1), 18)).toISOString(), urgency: 'high',
    objective: '完成工作流', deliverable: '可运行交付物', status: 'open', completedAt: null,
    createdAt: now, updatedAt: now, actualDeliverable: '', planType: 'admin', workspaceRoot: null,
    skipClarificationDefault: false, ...overrides,
  };
}
const ok = (output: string) => ({ success: true, output, error: '', exitCode: 0, durationSeconds: 0.05, timedOut: false, cancelled: false });

const tests: Array<[string, () => void | Promise<void>]> = [];
function test(name: string, fn: () => void | Promise<void>) { tests.push([name, fn]); }

test('06:00–次日 02:00 工作日与跨午夜归属', () => {
  const day = '2026-12-23';
  const slices = splitByWorkday(localMs(day, 5, 30), localMs(day, 6, 30));
  assert.equal(slices.length, 1); assert.equal(slices[0].workday, day); assert.equal(slices[0].endMs - slices[0].startMs, 30 * 60000);
  assert.equal(workdayForInstant(localMs(addDaysKey(day, 1), 0, 40)), day);
  assert.equal(workdayForInstant(localMs(addDaysKey(day, 1), 2, 0)), null);
  const cross = splitByWorkday(localMs(addDaysKey(day, 1), 1, 30), localMs(addDaysKey(day, 1), 6, 30));
  assert.deepEqual(cross.map(s => [s.workday, (s.endMs - s.startMs) / 60000]), [[day, 30], [addDaysKey(day, 1), 30]]);
});
test('周/月/季度周期、跨年与 ISO 周', () => {
  const now = localMs('2026-12-23', 19);
  const week = periodFor('week', '2026-12-23', now);
  assert.equal(week.label, '2026 年第 52 周'); assert.equal(week.startDate, '2026-12-21'); assert.equal(week.isCurrent, true);
  assert.equal(shiftPeriod(week, -1, now).startDate, '2026-12-14');
  assert.equal(periodFor('month', '2026-12-23', now).endDateExclusive, '2027-01-01');
  assert.equal(periodFor('quarter', '2026-12-23', now).label, '2026 年第 4 季度');
});
test('提醒状态机：累计、稍后、重置', () => {
  const r = new ReminderController(); r.configure(true, 60, 10);
  const now = localMs('2026-12-24', 10);
  for (let i = 0; i < 59; i++) assert.equal(r.tick(60000, now + i * 60000, true, true), false);
  assert.equal(r.tick(60000, now + 59 * 60000, true, true), true);
  r.notifyDismissed(true, now + 60 * 60000);
  assert.equal(r.tick(9 * 60000, now + 69 * 60000, true, true), false);
  assert.equal(r.tick(60000, now + 70 * 60000, true, true), true);
  r.notifyDismissed(false, now + 70 * 60000);
  r.tick(30 * 60000, now + 100 * 60000, false, true);
  assert.equal(r.tick(30 * 60000, now + 130 * 60000, true, true), false);
  assert.equal(r.tick(30 * 60000, now + 160 * 60000, true, true), true);
});
test('计时：活跃段累加、休眠大间隔不计、手动暂停', () => {
  const db = new AppDatabase(':memory:'); const settings: AppSettings = { ...DEFAULT_SETTINGS, idlePauseEnabled: false };
  let now = localMs('2026-12-23', 9); const tracker = new TimeTracker(db, () => settings, () => 0, now);
  now += 1000; tracker.tick(now); now += 1000; tracker.tick(now);
  assert.equal(db.dayTotalSeconds('2026-12-23'), 2);
  now += 2 * 3600000; tracker.tick(now); assert.equal(db.dayTotalSeconds('2026-12-23'), 2);
  now += 1000; tracker.tick(now); now += 1000; tracker.toggleManualPause(now);
  assert.equal(db.dayTotalSeconds('2026-12-23'), 4);
  now += 60000; tracker.tick(now); assert.equal(db.dayTotalSeconds('2026-12-23'), 4);
  tracker.toggleManualPause(now); now += 1000; tracker.tick(now); assert.equal(db.dayTotalSeconds('2026-12-23'), 5);
  db.close();
});
test('提示词：默认只读澄清、确认后执行、报告格式与已完成过滤', () => {
  const p = makePlan();
  assert.match(buildClarifyPrompt(p, []), /绝对不要修改文件/);
  assert.match(buildExecutePrompt({ plan: makePlan({ planType: 'workspace' }), messages: [], confirmedObjective: '确认目标', confirmedDeliverable: '确认交付' }), /可以在当前目录内修改文件、创建\/删除文件、运行测试和命令/);
  const now = localMs('2026-12-23', 19); const period = periodFor('week', '2026-12-23', now);
  const start = Date.parse(period.startUtc), end = Date.parse(period.endUtc);
  const plans = [makePlan({ id: 'a', title: '本期完成A', status: 'completed', completedAt: new Date(start + 86400000).toISOString() }),
    makePlan({ id: 'b', title: '上期完成B', status: 'completed', completedAt: new Date(start - 86400000).toISOString() }),
    makePlan({ id: 'c', title: '未来任务C', startAt: new Date(end + 86400000).toISOString(), deadlineAt: new Date(end + 2 * 86400000).toISOString() })];
  const prompt = buildReportPrompt({ period, workedSeconds: 7380, plans, format: { preset: 'custom', customInstruction: '三列表格格式' }, now });
  assert.match(prompt, /三列表格格式/); assert.match(prompt, /本周期内已完成任务数：1/); assert.match(prompt, /本期完成A/);
  assert.doesNotMatch(prompt, /上期完成B/); assert.doesNotMatch(prompt, /未来任务C/);
});
test('SQLite 计划持久化与字段往返', () => {
  const db = new AppDatabase(':memory:'); db.savePlan(makePlan({ actualDeliverable: '已验收摘要' }));
  const p = db.getPlan('p1')!; assert.equal(p.objective, '完成工作流'); assert.equal(p.actualDeliverable, '已验收摘要'); assert.equal(p.status, 'open');
  db.setSetting('reportFormat', { preset: 'concise', customInstruction: '' });
  assert.deepEqual(db.getSettings().reportFormat, { preset: 'concise', customInstruction: '' }); db.close();
});
test('行政任务 DSH 工作流：澄清→回复→确认→执行→反馈→验收', async () => {
  const dir = tempDir(); const db = new AppDatabase(join(dir, 'db.sqlite')); const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
  const calls: string[] = [];
  const executor: DshExecutor = async (input) => {
    calls.push(input.prompt);
    if (input.prompt.includes('工作项目澄清与方案讨论')) return ok('## 目标理解\n我理解的方案。\n\n## 建议更新\n建议目标：确认后的目标\n建议交付标准：确认后的交付');
    if (input.prompt.includes('请补充测试')) return ok('## 继续修改完成\n已补充测试，交付 v2。');
    return ok('## 完成总结\n已完成并交付 v1。');
  };
  const wf = new WorkflowService(db, dir, () => settings, executor);
  db.savePlan(makePlan());
  const run = await wf.startWork('p1', false); await wf.waitForIdle(run.id);
  let d = wf.getRunDetail(run.id)!; assert.equal(d.run.status, 'clarifying'); assert.equal(d.messages.some(m => m.role === 'agent'), true);
  wf.replyClarify(run.id, '验收标准是自动化测试通过。'); await wf.waitForIdle(run.id);
  assert.equal(wf.getRunDetail(run.id)!.messages.some(m => m.role === 'user' && m.content.includes('自动化测试')), true);
  wf.confirmPlan(run.id, '确认后的目标', '确认后的交付'); await wf.waitForIdle(run.id);
  d = wf.getRunDetail(run.id)!; assert.equal(d.run.status, 'awaiting_acceptance'); assert.equal(d.messages.some(m => m.kind === 'result'), true);
  assert.equal(db.getPlan('p1')?.objective, '确认后的目标'); assert.equal(db.getPlan('p1')?.status, 'open');
  wf.feedbackRun(run.id, '请补充测试'); await wf.waitForIdle(run.id);
  d = wf.getRunDetail(run.id)!; assert.equal(d.run.status, 'awaiting_acceptance'); assert.match(d.messages.filter(m => m.kind === 'result').pop()!.content, /v2/);
  await wf.acceptRun(run.id, '安装包已验收，测试通过。');
  assert.equal(db.getPlan('p1')?.status, 'completed'); assert.ok(db.getPlan('p1')?.completedAt); assert.equal(wf.getRunDetail(run.id)!.run.status, 'completed');
  assert.equal(calls.length >= 4, true); db.close();
});
test('行政任务可跳过澄清直接执行；失败可重试', async () => {
  const dir = tempDir(); const db = new AppDatabase(join(dir, 'db.sqlite')); const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
  let mode: 'ok' | 'fail' | 'skip' = 'skip'; let executed = 0;
  const wf = new WorkflowService(db, dir, () => settings, async (input) => {
    executed++;
    if (mode === 'fail') return { ...ok(''), success: false, error: '模拟失败', exitCode: 1 };
    return ok(input.prompt.includes('工作项目执行任务') ? '直接执行完成。' : '澄清完成。');
  });
  db.savePlan(makePlan({ id: 'skip' })); const run = await wf.startWork('skip', true); await wf.waitForIdle(run.id);
  assert.equal(wf.getRunDetail(run.id)!.run.status, 'awaiting_acceptance'); assert.equal(wf.getRunDetail(run.id)!.messages.some(m => m.kind === 'proposal'), false); assert.equal(executed, 1);
  mode = 'fail'; db.savePlan(makePlan({ id: 'fail', title: '失败重试' })); const r2 = await wf.startWork('fail', false); await wf.waitForIdle(r2.id);
  assert.equal(wf.getRunDetail(r2.id)!.run.status, 'failed'); assert.equal(wf.getRunDetail(r2.id)!.run.phase, 'clarify');
  mode = 'ok'; wf.retryRun(r2.id); await wf.waitForIdle(r2.id); assert.equal(wf.getRunDetail(r2.id)!.run.status, 'clarifying'); assert.match(wf.getRunDetail(r2.id)!.messages.at(-1)!.content, /澄清完成/);
  db.close();
});
test('总结报告服务：计算周期内工时并保存报告', async () => {
  const dir = tempDir(); const db = new AppDatabase(join(dir, 'db.sqlite')); const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
  const now = localMs('2026-12-23', 19); const period = periodFor('week', '2026-12-23', now); const inside = localMs('2026-12-23', 9);
  db.addInterval('2026-12-23', inside, inside + 3600000);
  db.savePlan(makePlan({ id: 'report-task', status: 'completed', completedAt: new Date(inside).toISOString(), startAt: new Date(inside).toISOString() }));
  let seen = ''; const service = new ReportService(db, dir, () => settings, async (input) => { seen = input.prompt; return ok('## 本期概览\n报告正文'); });
  service.saveFormat({ preset: 'concise', customInstruction: '' }); const result = await service.generateReport(period);
  assert.equal(result.error, undefined); assert.equal(result.report?.workedSeconds, 3600); assert.equal(result.report?.content, '## 本期概览\n报告正文');
  assert.match(seen, /本周期内已完成任务数：1/); assert.match(seen, /200 字以内/); assert.equal(service.getReport(period.key)?.formatName, '简洁要点'); db.close();
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`PASS  ${name}`); }
    catch (e) { failed++; console.error(`FAIL  ${name}`); console.error(e); }
  }
  for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
  console.log(failed ? `\n${failed} failed / ${tests.length}` : `\nAll ${tests.length} node smoke tests passed`);
  process.exit(failed ? 1 : 0);
})();
