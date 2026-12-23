import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AppDatabase } from '../src/main/database';
import { TimeTracker } from '../src/main/timeTracker';
import { ReminderController } from '../src/main/reminder';
import { WorkflowService, type DshExecutor } from '../src/main/workflowService';
import { ReportService } from '../src/main/reportService';
import { runGit, inspectRepository, commitCheckpoint, mergeRunBranch } from '../src/main/gitService';
import { runDsh, resolveExecutable } from '../src/main/dshRunner';
import { normalizeSettings, DEFAULT_SETTINGS } from '../src/shared/settings';
import { buildClarifyPrompt, buildExecutePrompt } from '../src/shared/workflowPrompts';
import { buildReportPrompt } from '../src/shared/reporting';
import {
  addDaysKey, dateKey, displayedWorkday, formatClock, formatLong, periodFor, shiftPeriod, splitByWorkday,
  workdayEndMs, workdayForInstant, workdayStartMs,
} from '../src/shared/time';
import type { AppSettings, WorkPlan, WorkRunDetail } from '../src/shared/types';

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'workassistant-test-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function localMs(date: string, hour: number, minute = 0, second = 0): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour, minute, second, 0).getTime();
}

function plan(overrides: Partial<WorkPlan> = {}): WorkPlan {
  const stamp = new Date().toISOString();
  return {
    id: 'plan-test', title: '测试工作项目', startAt: new Date(localMs(dateKey(), 9)).toISOString(),
    deadlineAt: new Date(localMs(addDaysKey(dateKey(), 1), 18)).toISOString(), urgency: 'high',
    objective: '完成工作流与验收闭环', deliverable: '可运行的交付物', status: 'open', completedAt: null,
    createdAt: stamp, updatedAt: stamp, actualDeliverable: '', planType: 'admin', workspaceRoot: null,
    skipClarificationDefault: false, ...overrides,
  };
}

const okResult = (output: string) => ({
  success: true, output, error: '', exitCode: 0, durationSeconds: 0.05, timedOut: false, cancelled: false,
});

describe('time semantics', () => {
  it('splits by the 06:00–next-day-02:00 work window', () => {
    const day = '2026-12-23';
    const slices = splitByWorkday(localMs(day, 5, 30), localMs(day, 6, 30));
    expect(slices).toHaveLength(1);
    expect(slices[0].workday).toBe(day);
    expect(slices[0].endMs - slices[0].startMs).toBe(30 * 60_000);

    const afterMidnight = localMs(addDaysKey(day, 1), 0, 40);
    expect(workdayForInstant(afterMidnight)).toBe(day);
    expect(workdayForInstant(localMs(addDaysKey(day, 1), 2, 0))).toBeNull();
    expect(workdayForInstant(localMs(addDaysKey(day, 1), 5, 59))).toBeNull();
    expect(displayedWorkday(localMs(addDaysKey(day, 1), 3, 0))).toBe(day);
    expect(workdayEndMs(day) - workdayStartMs(day)).toBe(20 * 60 * 60_000);

    const cross = splitByWorkday(localMs(addDaysKey(day, 1), 1, 30), localMs(addDaysKey(day, 1), 6, 30));
    expect(cross.map(s => [s.workday, (s.endMs - s.startMs) / 60_000])).toEqual([[day, 30], [addDaysKey(day, 1), 30]]);
  });

  it('builds week, month and quarter periods with ISO week and time zone boundaries', () => {
    const now = localMs('2026-12-23', 19, 0);
    const week = periodFor('week', '2026-12-23', now);
    expect(week.startDate).toBe('2026-12-21');
    expect(week.endDateExclusive).toBe('2026-12-28');
    expect(week.label).toBe('2026 年第 52 周');
    expect(week.key).toBe('week:2026-12-21');
    expect(week.startUtc).toBe(new Date(localMs('2026-12-21', 0)).toISOString());
    expect(shiftPeriod(week, -1, now).startDate).toBe('2026-12-14');
    const month = periodFor('month', '2026-12-23', now);
    expect([month.startDate, month.endDateExclusive, month.label]).toEqual(['2026-12-01', '2027-01-01', '2026 年 12 月']);
    const quarter = periodFor('quarter', '2026-12-23', now);
    expect([quarter.startDate, quarter.endDateExclusive, quarter.label]).toEqual(['2026-10-01', '2027-01-01', '2026 年第 4 季度']);
    expect(periodFor('week', '2026-12-23', now).isCurrent).toBe(true);
  });

  it('formats durations cleanly', () => {
    expect(formatClock(7389)).toBe('02:03:09');
    expect(formatClock(0)).toBe('00:00:00');
    expect(formatLong(7380)).toBe('2 小时 3 分');
    expect(formatLong(45)).toBe('45 秒');
    expect(formatLong(0)).toBe('0 分钟');
  });
});

describe('reminder state machine', () => {
  it('accumulates working time, snoozes, re-prompts and resets on breaks', () => {
    const r = new ReminderController();
    r.configure(true, 60, 10);
    let now = localMs('2026-12-24', 10, 0);
    for (let i = 0; i < 59; i++) expect(r.tick(60_000, now + i * 60_000, true, true)).toBe(false);
    expect(r.tick(60_000, now + 59 * 60_000, true, true)).toBe(true);
    expect(r.tick(60_000, now + 60 * 60_000, true, true)).toBe(false);
    r.notifyDismissed(true, now + 60 * 60_000);
    expect(r.tick(9 * 60_000, now + 69 * 60_000, true, true)).toBe(false);
    expect(r.tick(60_000, now + 70 * 60_000, true, true)).toBe(true);
    r.notifyDismissed(false, now + 70 * 60_000);
    expect(r.tick(30 * 60_000, now + 100 * 60_000, false, true)).toBe(false);
    expect(r.tick(30 * 60_000, now + 130 * 60_000, true, true)).toBe(false);
    expect(r.tick(29 * 60_000, now + 159 * 60_000, true, true)).toBe(false);
    expect(r.tick(60_000, now + 160 * 60_000, true, true)).toBe(true);
    r.notifyBreak();
    expect(r.tick(10 * 60_000, now + 170 * 60_000, true, true)).toBe(false);
  });
});

describe('prompt builders', () => {
  it('clarification defaults to read-only discussion and asks for goal/plan changes', () => {
    const prompt = buildClarifyPrompt(plan(), []);
    expect(prompt).toContain('绝对不要修改文件');
    expect(prompt).toContain('建议更新');
    expect(prompt).toContain('确认后才会开始执行');
    expect(prompt).toContain('工作目标：完成工作流与验收闭环');
  });

  it('execution prompt carries confirmed scope, workspace rules and feedback', () => {
    const p = plan({ planType: 'workspace', workspaceRoot: 'D:\\repo' });
    const prompt = buildExecutePrompt({
      plan: p, messages: [], confirmedObjective: '确认后的目标', confirmedDeliverable: '确认后的交付',
      workspaceInfo: '原分支 main @ abcdef12，工作分支 workassistant/xx',
      previousResult: '上一轮完成内容', feedback: '请补充测试',
    });
    expect(prompt).toContain('用户已经确认');
    expect(prompt).toContain('确认后的目标');
    expect(prompt).toContain('可以在当前目录内修改文件、创建/删除文件、运行测试和命令');
    expect(prompt).toContain('不要修改原工作区目录');
    expect(prompt).toContain('请补充测试');
    const adminPrompt = buildExecutePrompt({ plan: plan(), messages: [], confirmedObjective: '目标', confirmedDeliverable: '交付' });
    expect(adminPrompt).toContain('行政/通用任务，没有绑定 Git 工作区');
  });

  it('report prompt includes only tasks completed inside the period and follows configured format', () => {
    const now = localMs('2026-12-23', 19);
    const period = periodFor('week', '2026-12-23', now);
    const start = Date.parse(period.startUtc), end = Date.parse(period.endUtc);
    const plans = [
      plan({ id: 'a', title: '本期完成任务A', status: 'completed', completedAt: new Date(start + 86400000).toISOString(), actualDeliverable: '交付A已完成' }),
      plan({ id: 'b', title: '上期完成任务B', status: 'completed', completedAt: new Date(start - 86400000).toISOString() }),
      plan({ id: 'c', title: '未来任务C', startAt: new Date(end + 86400000).toISOString(), deadlineAt: new Date(end + 2 * 86400000).toISOString() }),
    ];
    const prompt = buildReportPrompt({
      period, workedSeconds: 7380, plans, format: { preset: 'custom', customInstruction: '请用一种特别的三列表格格式' }, now,
    });
    expect(prompt).toContain('请用一种特别的三列表格格式');
    expect(prompt).toContain('本周期内已完成任务数：1');
    expect(prompt).toContain('2 小时 3 分');
    expect(prompt).toContain('交付A已完成');
    expect(prompt).not.toContain('上期完成任务B');
    expect(prompt).not.toContain('未来任务C');
  });
});

describe('database and time tracker', () => {
  it('persists merged intervals, plans, settings and normalized settings', () => {
    const db = new AppDatabase(':memory:');
    db.addInterval('2026-12-23', 1000, 2000);
    db.addInterval('2026-12-23', 2020, 3500);
    db.addInterval('2026-12-23', 9000, 10000);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(3);
    db.savePlan(plan({ actualDeliverable: '摘要' }));
    expect(db.getPlan('plan-test')?.objective).toBe('完成工作流与验收闭环');
    expect(db.getPlan('plan-test')?.actualDeliverable).toBe('摘要');
    db.setSetting('x', { a: 1 });
    expect(db.getSettings().x).toEqual({ a: 1 });
    expect(normalizeSettings({ idleThresholdMinutes: 999, idlePauseEnabled: true }).idleThresholdMinutes).toBe(120);
    expect(normalizeSettings({ idleThresholdMinutes: 999, idlePauseEnabled: true }).idlePauseEnabled).toBe(true);
    db.close();
  });

  it('counts active gaps, ignores large sleep gaps and handles pause', () => {
    const db = new AppDatabase(':memory:');
    const settings: AppSettings = { ...DEFAULT_SETTINGS, idlePauseEnabled: false };
    let now = localMs('2026-12-23', 9, 0);
    const tracker = new TimeTracker(db, () => settings, () => 0, now);
    now += 1000; tracker.tick(now);
    now += 1000; tracker.tick(now);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(2);
    now += 2 * 3600_000; tracker.tick(now); // sleep: gap must not count
    expect(db.dayTotalSeconds('2026-12-23')).toBe(2);
    now += 1000; tracker.tick(now);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(3);
    now += 1000;
    expect(tracker.toggleManualPause(now)).toBe(true);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(4);
    now += 60_000; tracker.tick(now);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(4);
    tracker.toggleManualPause(now);
    now += 1000; tracker.tick(now);
    expect(db.dayTotalSeconds('2026-12-23')).toBe(5);
    db.close();
  });
});

describe('workflow (admin task, fake DSH)', () => {
  it('runs clarify → reply → confirm → execute → acceptance, then feedback and complete', async () => {
    const dir = tempDir();
    const db = new AppDatabase(join(dir, 'db.sqlite'));
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
    const calls: string[] = [];
    const executor: DshExecutor = async (input) => {
      calls.push(input.prompt.slice(0, 30));
      if (input.prompt.includes('工作项目澄清与方案讨论')) {
        return okResult('## 目标理解\n我理解要完成工作流。\n\n## 需要确认的问题\n- 验收标准是什么？\n\n## 建议方案\n先实现，再测试。\n\n## 建议更新\n建议目标：可以调整。');
      }
      if (input.prompt.includes('请补充测试') || input.prompt.includes('用户要求继续修改')) {
        return okResult('## 继续修改完成\n已根据反馈补充测试，交付 v2。');
      }
      return okResult('## 完成总结\n已完成并交付 v1。');
    };
    const workflow = new WorkflowService(db, dir, () => settings, executor);
    const p = plan();
    db.savePlan(p);
    const run = await workflow.startWork(p.id, false);
    await workflow.waitForIdle(run.id);
    let detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.status).toBe('clarifying');
    expect(detail.run.isBusy).toBe(false);
    expect(detail.messages.some(m => m.role === 'agent' && m.kind === 'proposal')).toBe(true);
    expect(calls[0]).toContain('工作项目澄清');

    workflow.replyClarify(run.id, '验收标准是自动化测试全部通过。');
    await workflow.waitForIdle(run.id);
    expect(workflow.getRunDetail(run.id)!.messages.some(m => m.role === 'user' && m.content.includes('自动化测试'))).toBe(true);

    workflow.confirmPlan(run.id, '确认后的目标：完成并验证工作流', '确认后的交付：可运行安装包');
    await workflow.waitForIdle(run.id);
    detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.status).toBe('awaiting_acceptance');
    expect(detail.run.isBusy).toBe(false);
    expect(detail.messages.some(m => m.kind === 'result' && m.content.includes('已完成并交付'))).toBe(true);
    expect(db.getPlan(p.id)?.objective).toBe('确认后的目标：完成并验证工作流');
    expect(calls.some(c => c.includes('工作项目执行任务'))).toBe(true);
    expect(db.getPlan(p.id)?.status).toBe('open');

    workflow.feedbackRun(run.id, '请补充测试');
    await workflow.waitForIdle(run.id);
    detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.status).toBe('awaiting_acceptance');
    expect(detail.messages.some(m => m.content.includes('v2'))).toBe(true);

    await workflow.acceptRun(run.id, '安装包已验收，测试通过。');
    detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.status).toBe('completed');
    expect(detail.run.acceptedAt).toBeTruthy();
    expect(db.getPlan(p.id)?.status).toBe('completed');
    expect(db.getPlan(p.id)?.actualDeliverable).toContain('安装包已验收');
    db.close();
  });

  it('can skip clarification and execute directly', async () => {
    const dir = tempDir();
    const db = new AppDatabase(join(dir, 'db.sqlite'));
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
    let sawExecute = false;
    const workflow = new WorkflowService(db, dir, () => settings, async (input) => {
      if (input.prompt.includes('工作项目执行任务')) sawExecute = true;
      return okResult('直接执行完成。');
    });
    const p = plan({ id: 'skip-plan' });
    db.savePlan(p);
    const run = await workflow.startWork(p.id, true);
    await workflow.waitForIdle(run.id);
    const detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.skipClarification).toBe(true);
    expect(detail.messages.some(m => m.kind === 'proposal')).toBe(false);
    expect(detail.run.status).toBe('awaiting_acceptance');
    expect(sawExecute).toBe(true);
    db.close();
  });

  it('records failure and retries the failed phase', async () => {
    const dir = tempDir();
    const db = new AppDatabase(join(dir, 'db.sqlite'));
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
    let failOnce = true;
    const workflow = new WorkflowService(db, dir, () => settings, async () => {
      if (failOnce) { failOnce = false; return { ...okResult(''), success: false, error: '模拟 DSH 失败', exitCode: 1 }; }
      return okResult('重试成功。');
    });
    const p = plan({ id: 'retry-plan' });
    db.savePlan(p);
    const run = await workflow.startWork(p.id, false);
    await workflow.waitForIdle(run.id);
    expect(workflow.getRunDetail(run.id)!.run.status).toBe('failed');
    expect(workflow.getRunDetail(run.id)!.run.phase).toBe('clarify');
    workflow.retryRun(run.id);
    await workflow.waitForIdle(run.id);
    expect(workflow.getRunDetail(run.id)!.run.status).toBe('clarifying');
    expect(workflow.getRunDetail(run.id)!.messages.some(m => m.content.includes('重试成功'))).toBe(true);
    db.close();
  });
});

describe('report service', () => {
  it('computes worked seconds inside the period and saves generated report', async () => {
    const dir = tempDir();
    const db = new AppDatabase(join(dir, 'db.sqlite'));
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
    const now = localMs('2026-12-23', 19);
    const period = periodFor('week', '2026-12-23', now);
    const inside = localMs('2026-12-23', 9);
    db.addInterval('2026-12-23', inside, inside + 3_600_000);
    const planCompleted: WorkPlan = plan({ id: 'report-task', status: 'completed', completedAt: new Date(inside).toISOString(), startAt: new Date(inside).toISOString() });
    db.savePlan(planCompleted);
    let seenPrompt = '';
    const service = new ReportService(db, dir, () => settings, async (input) => {
      seenPrompt = input.prompt;
      return okResult('## 本期概览\n报告正文');
    });
    service.saveFormat({ preset: 'concise', customInstruction: '' });
    expect(service.getFormat().preset).toBe('concise');
    const result = await service.generateReport(period);
    expect(result.error).toBeUndefined();
    expect(result.report?.content).toBe('## 本期概览\n报告正文');
    expect(result.report?.workedSeconds).toBe(3600);
    expect(seenPrompt).toContain('本周期内已完成任务数：1');
    expect(seenPrompt).toContain('200 字以内');
    expect(service.getReport(period.key)?.content).toContain('报告正文');
    db.close();
  });
});

describe('git service and workspace workflow', () => {
  it('inspects a Git repo, creates a worktree, checkpoints and merges a branch', async () => {
    const dir = tempDir();
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    await runGit(['init', '-b', 'main'], repo);
    await runGit(['config', 'user.name', 'Test User'], repo);
    await runGit(['config', 'user.email', 'test@example.com'], repo);
    writeFileSync(join(repo, 'README.md'), '# Demo\n', 'utf8');
    await runGit(['add', '-A'], repo);
    await runGit(['commit', '-m', 'initial'], repo);
    const info = await inspectRepository(repo);
    expect(info.valid).toBe(true);
    expect(info.branch).toBe('main');
    expect(info.dirtyCount).toBe(0);
    const notRepo = await inspectRepository(join(dir));
    expect(notRepo.valid).toBe(false);

    const db = new AppDatabase(join(dir, 'db.sqlite'));
    const settings = normalizeSettings({ ...DEFAULT_SETTINGS });
    const workflow = new WorkflowService(db, dir, () => settings, async (input) => {
      if (input.prompt.includes('工作项目澄清与方案讨论')) return okResult('没有问题，请确认方案。');
      writeFileSync(join(input.cwd, 'feature.txt'), 'implemented by fake DSH\n', 'utf8');
      return okResult('## 完成总结\n新增 feature.txt。');
    });
    const p = plan({ id: 'workspace-plan', planType: 'workspace', workspaceRoot: repo });
    db.savePlan(p);
    const run = await workflow.startWork(p.id, false);
    await workflow.waitForIdle(run.id);
    // No worktree exists during clarification; original workspace stays untouched.
    expect(existsSync(join(repo, 'feature.txt'))).toBe(false);
    workflow.confirmPlan(run.id, p.objective, p.deliverable);
    await workflow.waitForIdle(run.id);
    const detail = workflow.getRunDetail(run.id)!;
    expect(detail.run.status).toBe('awaiting_acceptance');
    expect(detail.run.workBranch).toMatch(/^workassistant\//);
    expect(detail.run.worktreePath).toBeTruthy();
    expect(detail.checkpoints.length).toBeGreaterThan(0);
    expect(existsSync(join(detail.run.worktreePath!, 'feature.txt'))).toBe(true);
    expect(existsSync(join(repo, 'feature.txt'))).toBe(false);
    const merge = await workflow.mergeRun(run.id);
    expect(merge.ok).toBe(true);
    expect(existsSync(join(repo, 'feature.txt'))).toBe(true);
    expect(readFileSync(join(repo, 'feature.txt'), 'utf8')).toContain('fake DSH');
    await workflow.acceptRun(run.id, '工作分支已合并并验收。');
    expect(db.getPlan(p.id)?.status).toBe('completed');
    db.close();
  });
});

describe('DSH process runner', () => {
  it('finds the command and reads .workassistant/request.md through a .cmd wrapper', async () => {
    const dir = tempDir();
    const cmd = join(dir, 'fake dsh.cmd');
    writeFileSync(cmd, '@echo off\r\necho FAKE_DSH_OK\r\n', 'ascii');
    expect(resolveExecutable(cmd)).toBe(cmd);
    const result = await runDsh({ command: cmd, profile: 'headless', prompt: '# 测试提示词\n请回复成功', cwd: dir, timeoutMs: 10000 });
    expect(result.success, result.error).toBe(true);
    expect(result.output).toContain('FAKE_DSH_OK');
    expect(readFileSync(join(dir, '.workassistant', 'request.md'), 'utf8')).toContain('请回复成功');
  });
});
