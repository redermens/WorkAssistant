import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { AppDatabase } from './database';
import type { AppSettings, WorkCheckpoint, WorkPlan, WorkRun, WorkRunDetail } from '../shared/types';
import { buildClarifyPrompt, buildExecutePrompt, workspaceInfoText } from '../shared/workflowPrompts';
import { dateKey } from '../shared/time';
import {
  commitCheckpoint, createWorktree, inspectRepository, listCommitsSince, mergeRunBranch,
} from './gitService';
import { runDsh, type DshRunInput, type DshRunResult } from './dshRunner';

export type DshExecutor = (input: DshRunInput) => Promise<DshRunResult>;

interface ActiveTask {
  controller: AbortController;
  childPid?: number;
  kind: 'clarify' | 'execute';
}

export class WorkflowService {
  private active = new Map<string, ActiveTask>();
  private activePromises = new Map<string, Promise<void>>();
  private checkpointTimers = new Map<string, NodeJS.Timeout>();
  private checkpointBusy = new Set<string>();
  onUpdated: (() => void) | null = null;

  constructor(
    private readonly db: AppDatabase,
    private readonly dataDir: string,
    private readonly getSettings: () => AppSettings,
    private readonly executor: DshExecutor = runDsh,
  ) {}

  private notify(): void {
    this.onUpdated?.();
  }

  private nowIso(): string {
    return new Date().toISOString();
  }

  private activeForPlan(planId: string): WorkRun | undefined {
    return this.db.listRuns().find(r => r.planId === planId && ['clarifying', 'executing', 'awaiting_acceptance'].includes(r.status));
  }

  async startWork(planId: string, skipClarification: boolean): Promise<WorkRun> {
    const plan = this.db.getPlan(planId);
    if (!plan) throw new Error('工作计划不存在，可能已被删除。');
    if (this.activeForPlan(planId)) throw new Error('这个计划已有进行中的工作执行，请先完成、取消或验收它。');
    let workspaceRoot: string | null = null;
    if (plan.planType === 'workspace') {
      const repo = await inspectRepository(plan.workspaceRoot || '');
      if (!repo.valid || !repo.repoRoot) throw new Error(repo.error || '工作区不是有效的 Git 仓库。');
      workspaceRoot = repo.repoRoot;
      if (plan.workspaceRoot !== workspaceRoot) {
        plan.workspaceRoot = workspaceRoot;
        this.db.savePlan(plan);
      }
    }
    const run = this.db.createRun({
      planId: plan.id,
      planTitle: plan.title,
      planType: plan.planType,
      status: skipClarification ? 'executing' : 'clarifying',
      phase: skipClarification ? 'execute' : 'clarify',
      skipClarification,
      workspaceRoot,
    });
    this.db.addMessage(run.id, 'system', 'note', skipClarification
      ? '已跳过澄清讨论，确认后的目标和交付标准将直接交给 DSH 执行。'
      : '工作已启动。默认先与 DSH 澄清目标、讨论方案；确认后才会开始修改或执行。');
    this.notify();
    if (skipClarification) this.launchExecute(run.id);
    else this.launchClarify(run.id);
    return this.db.getRun(run.id)!;
  }

  replyClarify(runId: string, text: string): void {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('请填写回复内容。');
    const run = this.requireRun(runId);
    if (run.status !== 'clarifying' || run.isBusy) throw new Error('当前不处于可回复的澄清阶段，或 DSH 正在处理上一轮。');
    this.db.addMessage(runId, 'user', 'clarify', trimmed);
    this.db.updateRun(runId, { isBusy: true, lastError: null, status: 'clarifying', phase: 'clarify' });
    this.notify();
    this.launchClarify(runId);
  }

  confirmPlan(runId: string, confirmedObjective: string, confirmedDeliverable: string): void {
    const run = this.requireRun(runId);
    if (run.status !== 'clarifying' || run.isBusy) throw new Error('请等待当前澄清回复完成，或当前阶段不能确认方案。');
    const plan = this.db.getPlan(run.planId);
    if (!plan) throw new Error('原工作计划不存在。');
    const objective = confirmedObjective.trim();
    const deliverable = confirmedDeliverable.trim();
    if (!objective) throw new Error('确认后的工作目标不能为空。');
    if (!deliverable) throw new Error('确认后的交付标准不能为空。');
    plan.objective = objective;
    plan.deliverable = deliverable;
    plan.updatedAt = this.nowIso();
    this.db.savePlan(plan);
    this.db.addMessage(runId, 'system', 'note', '用户已确认方案，目标与交付标准已保存到计划。现在开始执行。');
    this.db.updateRun(runId, { status: 'executing', phase: 'execute', isBusy: true, lastError: null });
    this.notify();
    this.launchExecute(runId);
  }

  async acceptRun(runId: string, actualDeliverable: string): Promise<void> {
    const run = this.requireRun(runId);
    if (run.status !== 'awaiting_acceptance') throw new Error('只有待验收的执行结果可以验收。');
    const now = this.nowIso();
    const plan = this.db.getPlan(run.planId);
    if (plan) {
      plan.status = 'completed';
      plan.completedAt = now;
      plan.updatedAt = now;
      plan.actualDeliverable = actualDeliverable.trim() || plan.actualDeliverable || '已验收通过。';
      this.db.savePlan(plan);
    }
    this.db.addMessage(runId, 'system', 'note', `用户已验收通过，计划已标记为完成。\n\n验收交付摘要：\n${actualDeliverable.trim() || '（未填写额外摘要）'}`);
    this.db.updateRun(runId, {
      status: 'completed', isBusy: false, acceptedAt: now, finishedAt: run.finishedAt ?? now,
      lastError: null, phase: 'execute',
    });
    this.notify();
  }

  feedbackRun(runId: string, text: string): void {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('请填写要继续修改的内容。');
    const run = this.requireRun(runId);
    if (run.status !== 'awaiting_acceptance' || run.isBusy) throw new Error('当前结果不能继续修改。');
    this.db.addMessage(runId, 'user', 'feedback', trimmed);
    this.db.updateRun(runId, { status: 'executing', phase: 'execute', isBusy: true, lastError: null });
    this.notify();
    this.launchExecute(runId);
  }

  cancelRun(runId: string): void {
    const run = this.requireRun(runId);
    if (['completed', 'cancelled', 'failed'].includes(run.status)) return;
    this.db.addMessage(runId, 'system', 'note', '用户取消了本次工作执行。已产生的文件和 Git 检查点会尽量保留。');
    this.db.updateRun(runId, { status: 'cancelled', isBusy: false, lastError: '用户取消了工作执行。', phase: run.phase });
    const task = this.active.get(runId);
    if (task) {
      task.controller.abort();
      if (task.childPid && process.platform === 'win32') {
        // runDsh handles the process tree; the abort signal is the primary path.
      }
    }
    this.notify();
  }

  retryRun(runId: string): void {
    const run = this.requireRun(runId);
    if (run.status !== 'failed') throw new Error('只有失败的工作执行可以重试。');
    if (this.activePromises.has(runId)) throw new Error('已有任务正在运行。');
    const phase = run.phase || 'clarify';
    this.db.updateRun(runId, {
      status: phase === 'clarify' ? 'clarifying' : 'executing', phase, isBusy: true, lastError: null,
    });
    this.db.addMessage(runId, 'system', 'note', '用户请求重试当前阶段。');
    this.notify();
    if (phase === 'clarify') this.launchClarify(runId);
    else this.launchExecute(runId);
  }

  async mergeRun(runId: string): Promise<{ ok: boolean; message: string }> {
    const run = this.requireRun(runId);
    if (!run.worktreePath || !run.workBranch || !run.baseBranch || !run.workspaceRoot) {
      return { ok: false, message: '这次执行没有可合并的 Git 分支。' };
    }
    if (run.status !== 'awaiting_acceptance' && run.status !== 'completed') {
      return { ok: false, message: '请等待执行完成并进入待验收状态后再合并。' };
    }
    const result = await mergeRunBranch({
      repoRoot: run.workspaceRoot, baseBranch: run.baseBranch, workBranch: run.workBranch, title: run.planTitle,
    });
    if (result.ok) {
      this.db.updateRun(runId, { mergedAt: this.nowIso() });
      this.notify();
    }
    return { ok: result.ok, message: result.message };
  }

  getRunDetail(runId: string): WorkRunDetail | null {
    return this.db.getRunDetail(runId);
  }

  listRuns(): WorkRun[] {
    return this.db.listRuns();
  }

  async waitForIdle(runId: string): Promise<void> {
    const p = this.activePromises.get(runId);
    if (p) await p;
  }

  private requireRun(runId: string): WorkRun {
    const run = this.db.getRun(runId);
    if (!run) throw new Error('工作执行记录不存在。');
    return run;
  }

  private trackTask(runId: string, task: Promise<void>): void {
    this.activePromises.set(runId, task);
    task.finally(() => {
      if (this.activePromises.get(runId) === task) this.activePromises.delete(runId);
    }).catch(() => undefined);
  }

  private launchClarify(runId: string): void {
    this.trackTask(runId, this.runClarify(runId));
  }

  private launchExecute(runId: string): void {
    this.trackTask(runId, this.runExecution(runId));
  }

  private runDir(runId: string, phase: string): string {
    const dir = join(this.dataDir, 'agent-runs', runId, `${phase}-${Date.now()}-${randomUUID().slice(0, 6)}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private async runClarify(runId: string): Promise<void> {
    const controller = new AbortController();
    this.active.set(runId, { controller, kind: 'clarify' });
    try {
      const run = this.requireRun(runId);
      if (run.status === 'cancelled') return;
      const plan = this.db.getPlan(run.planId);
      if (!plan) throw new Error('原工作计划不存在，无法继续澄清。');
      const messages = this.db.listMessages(runId);
      const prompt = buildClarifyPrompt(plan, messages);
      const settings = this.getSettings();
      const cwd = this.runDir(runId, 'clarify');
      const result = await this.executor({
        command: settings.dshCommand, profile: settings.dshProfile, prompt, cwd,
        timeoutMs: settings.dshTimeoutSeconds * 1000, signal: controller.signal,
        onSpawn: (child) => { const a = this.active.get(runId); if (a) a.childPid = child.pid; },
      });
      const current = this.db.getRun(runId);
      if (!current || current.status === 'cancelled') return;
      if (result.success) {
        this.db.addMessage(runId, 'agent', 'proposal', result.output);
        this.db.updateRun(runId, { status: 'clarifying', phase: 'clarify', isBusy: false, lastError: null });
      } else {
        this.db.addMessage(runId, 'system', 'note', `DSH 澄清失败：${result.error}`);
        this.db.updateRun(runId, {
          status: 'failed', phase: 'clarify', isBusy: false, lastError: result.error,
          durationSeconds: result.durationSeconds,
        });
      }
    } catch (e: any) {
      try {
        this.db.updateRun(runId, { status: 'failed', phase: 'clarify', isBusy: false, lastError: e?.message || String(e) });
        this.db.addMessage(runId, 'system', 'note', `澄清阶段出现错误：${e?.message || String(e)}`);
      } catch { /* ignore */ }
    } finally {
      this.active.delete(runId);
      this.notify();
    }
  }

  private async ensureWorktree(runId: string): Promise<WorkRun> {
    let run = this.requireRun(runId);
    if (run.planType !== 'workspace') return run;
    const plan = this.db.getPlan(run.planId);
    if (!plan) throw new Error('原工作计划不存在。');
    mkdirSync(join(this.dataDir, 'worktrees'), { recursive: true });
    const repo = await inspectRepository(run.workspaceRoot || plan.workspaceRoot || '');
    if (!repo.valid || !repo.repoRoot || !repo.branch || !repo.head) throw new Error(repo.error || '工作区不再是有效的 Git 仓库。');
    if (run.worktreePath && existsSync(run.worktreePath)) return run;
    const branch = `workassistant/${dateKey().replace(/-/g, '')}-${runId.slice(0, 8)}`;
    const worktreePath = join(this.dataDir, 'worktrees', runId.slice(0, 8));
    await createWorktree({ repoRoot: repo.repoRoot, baseCommit: repo.head, newBranch: branch, worktreePath });
    this.db.updateRun(runId, {
      workspaceRoot: repo.repoRoot, baseBranch: repo.branch, baseCommit: repo.head,
      workBranch: branch, worktreePath, status: 'executing', phase: 'execute', isBusy: true, lastError: null,
    });
    run = this.requireRun(runId);
    return run;
  }

  private async runExecution(runId: string): Promise<void> {
    const controller = new AbortController();
    this.active.set(runId, { controller, kind: 'execute' });
    let timer: NodeJS.Timeout | null = null;
    try {
      let run = this.requireRun(runId);
      if (run.status === 'cancelled') return;
      run = await this.ensureWorktree(runId);
      if (run.status === 'cancelled') return;
      const plan = this.db.getPlan(run.planId);
      if (!plan) throw new Error('原工作计划不存在，无法执行。');
      const messages = this.db.listMessages(runId);
      const feedback = [...messages].reverse().find(m => m.kind === 'feedback')?.content;
      const previousResult = [...messages].reverse().find(m => m.kind === 'result')?.content;
      const workspaceInfo = run.planType === 'workspace' && run.baseBranch && run.baseCommit && run.workBranch
        ? workspaceInfoText(run.baseBranch, run.baseCommit, run.workBranch)
        : undefined;
      const prompt = buildExecutePrompt({
        plan, messages, confirmedObjective: plan.objective, confirmedDeliverable: plan.deliverable,
        workspaceInfo, previousResult, feedback,
      });
      const cwd = run.planType === 'workspace' && run.worktreePath ? run.worktreePath : this.runDir(runId, 'execute');
      const settings = this.getSettings();
      if (run.worktreePath) {
        timer = setInterval(() => { void this.checkpointOnce(runId, 'auto'); }, 30_000);
        timer.unref?.();
        this.checkpointTimers.set(runId, timer);
      }
      const result = await this.executor({
        command: settings.dshCommand, profile: settings.dshProfile, prompt, cwd,
        timeoutMs: settings.dshTimeoutSeconds * 1000, signal: controller.signal,
        onSpawn: (child) => { const a = this.active.get(runId); if (a) a.childPid = child.pid; },
      });
      await this.finalizeGitCheckpoints(runId);
      const current = this.db.getRun(runId);
      if (!current || current.status === 'cancelled') return;
      if (result.success) {
        const seen = new Set(this.db.listCheckpoints(runId).map(c => c.commitHash));
        const commits = run.worktreePath && run.baseCommit ? await listCommitsSince(run.worktreePath, run.baseCommit) : [];
        for (const c of commits) {
          if (c.hash !== current.baseCommit && !seen.has(c.hash)) {
            this.db.addCheckpoint(runId, c.hash, c.subject, 'agent');
            seen.add(c.hash);
          }
        }
        this.db.addMessage(runId, 'agent', 'result', result.output);
        this.db.updateRun(runId, {
          status: 'awaiting_acceptance', phase: 'execute', isBusy: false, lastError: null,
          finishedAt: this.nowIso(), durationSeconds: result.durationSeconds,
        });
      } else {
        this.db.addMessage(runId, 'system', 'note', `DSH 执行失败：${result.error}`);
        this.db.updateRun(runId, {
          status: 'failed', phase: 'execute', isBusy: false, lastError: result.error,
          finishedAt: this.nowIso(), durationSeconds: result.durationSeconds,
        });
      }
    } catch (e: any) {
      try {
        this.db.updateRun(runId, { status: 'failed', phase: 'execute', isBusy: false, lastError: e?.message || String(e) });
        this.db.addMessage(runId, 'system', 'note', `执行阶段出现错误：${e?.message || String(e)}`);
        await this.finalizeGitCheckpoints(runId);
      } catch { /* ignore */ }
    } finally {
      if (timer) clearInterval(timer);
      this.checkpointTimers.delete(runId);
      this.active.delete(runId);
      this.notify();
    }
  }

  private async checkpointOnce(runId: string, kind: 'auto' | 'final'): Promise<WorkCheckpoint | null> {
    if (this.checkpointBusy.has(runId)) return null;
    const run = this.db.getRun(runId);
    if (!run?.worktreePath) return null;
    this.checkpointBusy.add(runId);
    try {
      const message = kind === 'auto' ? `checkpoint(workassistant): ${run.planTitle}` : `final(workassistant): ${run.planTitle}`;
      const hash = await commitCheckpoint(run.worktreePath, message);
      if (!hash) return null;
      if (this.db.listCheckpoints(runId).some(c => c.commitHash === hash)) return null;
      const checkpoint = this.db.addCheckpoint(runId, hash, message, kind);
      this.notify();
      return checkpoint;
    } catch {
      return null;
    } finally {
      this.checkpointBusy.delete(runId);
    }
  }

  private async finalizeGitCheckpoints(runId: string): Promise<void> {
    const run = this.db.getRun(runId);
    if (!run?.worktreePath) return;
    await this.checkpointOnce(runId, 'final');
    const latest = this.db.getRun(runId);
    if (latest?.worktreePath && latest.baseCommit) {
      const seen = new Set(this.db.listCheckpoints(runId).map(c => c.commitHash));
      const commits = await listCommitsSince(latest.worktreePath, latest.baseCommit);
      for (const c of commits) {
        if (c.hash !== latest.baseCommit && !seen.has(c.hash)) {
          this.db.addCheckpoint(runId, c.hash, c.subject, 'agent');
        }
      }
    }
  }
}
