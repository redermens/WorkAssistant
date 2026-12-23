import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type {
  PlanStatus, PlanType, ReportRecord, Urgency, WorkCheckpoint, WorkMessage, WorkPlan, WorkRun,
  WorkRunDetail, WorkRunStatus,
} from '../shared/types';
import { dateKey, displayedWorkday } from '../shared/time';

type Row = Record<string, any>;

export class AppDatabase {
  readonly db: Database.Database;

  constructor(filePath: string) {
    this.db = new Database(filePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 4000');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS work_intervals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workday TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intervals_workday ON work_intervals(workday, end_ms);
      CREATE INDEX IF NOT EXISTS idx_intervals_range ON work_intervals(start_ms, end_ms);
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        start_at TEXT NOT NULL,
        deadline_at TEXT NOT NULL,
        urgency TEXT NOT NULL,
        objective TEXT NOT NULL DEFAULT '',
        deliverable TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        actual_deliverable TEXT NOT NULL DEFAULT '',
        plan_type TEXT NOT NULL DEFAULT 'admin',
        workspace_root TEXT,
        skip_clarification_default INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS work_runs (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        plan_title TEXT NOT NULL,
        plan_type TEXT NOT NULL,
        status TEXT NOT NULL,
        is_busy INTEGER NOT NULL DEFAULT 0,
        phase TEXT NOT NULL DEFAULT 'clarify',
        skip_clarification INTEGER NOT NULL DEFAULT 0,
        agent_id TEXT NOT NULL DEFAULT 'dsh',
        workspace_root TEXT,
        base_branch TEXT,
        base_commit TEXT,
        work_branch TEXT,
        worktree_path TEXT,
        merged_at TEXT,
        last_error TEXT,
        duration_seconds REAL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        accepted_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_runs_updated ON work_runs(updated_at DESC);
      CREATE TABLE IF NOT EXISTS work_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES work_runs(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_run ON work_messages(run_id, id);
      CREATE TABLE IF NOT EXISTS work_checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL REFERENCES work_runs(id) ON DELETE CASCADE,
        commit_hash TEXT NOT NULL,
        message TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoints_run ON work_checkpoints(run_id, id);
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        period_type TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end_exclusive TEXT NOT NULL,
        period_label TEXT NOT NULL,
        period_range_label TEXT NOT NULL,
        content TEXT NOT NULL,
        worked_seconds INTEGER NOT NULL,
        format_name TEXT NOT NULL,
        generated_at TEXT NOT NULL
      );
    `);
    this.db.prepare(
      "INSERT INTO schema_meta(key,value) VALUES ('schema_version','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run();
  }

  // ---------- settings ----------
  getSettings(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      try { out[row.key] = JSON.parse(row.value); } catch { /* ignore malformed setting */ }
    }
    return out;
  }

  setSetting(key: string, value: unknown): void {
    this.db.prepare(
      'INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    ).run(key, JSON.stringify(value));
  }

  // ---------- work intervals ----------
  addInterval(workday: string, startMs: number, endMs: number): void {
    if (!(endMs > startMs)) return;
    const last = this.db.prepare(
      'SELECT id, start_ms, end_ms FROM work_intervals WHERE workday = ? ORDER BY end_ms DESC LIMIT 1',
    ).get(workday) as Row | undefined;
    if (last && startMs <= last.end_ms + 80 && startMs >= last.start_ms - 5000) {
      this.db.prepare('UPDATE work_intervals SET end_ms = MAX(end_ms, ?) WHERE id = ?').run(endMs, last.id);
    } else {
      this.db.prepare('INSERT INTO work_intervals(workday,start_ms,end_ms) VALUES (?,?,?)').run(workday, startMs, endMs);
    }
  }

  intervalsForPeriod(startMs: number, endMs: number): Array<{ startMs: number; endMs: number }> {
    const rows = this.db.prepare(
      'SELECT start_ms, end_ms FROM work_intervals WHERE start_ms < ? AND end_ms > ? ORDER BY start_ms',
    ).all(endMs, startMs) as Row[];
    return rows.map(r => ({ startMs: r.start_ms, endMs: r.end_ms }));
  }

  dayTotalSeconds(workday: string): number {
    const row = this.db.prepare(
      'SELECT COALESCE(SUM(end_ms - start_ms), 0) AS ms FROM work_intervals WHERE workday = ?',
    ).get(workday) as { ms: number };
    return Math.floor(row.ms / 1000);
  }

  // ---------- plans ----------
  private mapPlan(r: Row): WorkPlan {
    return {
      id: r.id,
      title: r.title,
      startAt: r.start_at,
      deadlineAt: r.deadline_at,
      urgency: r.urgency as Urgency,
      objective: r.objective,
      deliverable: r.deliverable,
      status: r.status as PlanStatus,
      completedAt: r.completed_at ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      actualDeliverable: r.actual_deliverable ?? '',
      planType: r.plan_type as PlanType,
      workspaceRoot: r.workspace_root ?? null,
      skipClarificationDefault: !!r.skip_clarification_default,
    };
  }

  listPlans(): WorkPlan[] {
    return (this.db.prepare('SELECT * FROM plans ORDER BY start_at ASC').all() as Row[]).map(r => this.mapPlan(r));
  }

  getPlan(id: string): WorkPlan | undefined {
    const row = this.db.prepare('SELECT * FROM plans WHERE id = ?').get(id) as Row | undefined;
    return row ? this.mapPlan(row) : undefined;
  }

  savePlan(plan: WorkPlan): void {
    this.db.prepare(`
      INSERT INTO plans(id,title,start_at,deadline_at,urgency,objective,deliverable,status,completed_at,created_at,updated_at,actual_deliverable,plan_type,workspace_root,skip_clarification_default)
      VALUES (@id,@title,@startAt,@deadlineAt,@urgency,@objective,@deliverable,@status,@completedAt,@createdAt,@updatedAt,@actualDeliverable,@planType,@workspaceRoot,@skip)
      ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,start_at=excluded.start_at,deadline_at=excluded.deadline_at,urgency=excluded.urgency,
        objective=excluded.objective,deliverable=excluded.deliverable,status=excluded.status,
        completed_at=excluded.completed_at,updated_at=excluded.updated_at,actual_deliverable=excluded.actual_deliverable,
        plan_type=excluded.plan_type,workspace_root=excluded.workspace_root,skip_clarification_default=excluded.skip_clarification_default
    `).run({
      id: plan.id, title: plan.title, startAt: plan.startAt, deadlineAt: plan.deadlineAt,
      urgency: plan.urgency, objective: plan.objective, deliverable: plan.deliverable,
      status: plan.status, completedAt: plan.completedAt, createdAt: plan.createdAt,
      updatedAt: plan.updatedAt, actualDeliverable: plan.actualDeliverable, planType: plan.planType,
      workspaceRoot: plan.workspaceRoot, skip: plan.skipClarificationDefault ? 1 : 0,
    });
  }

  deletePlan(id: string): void {
    this.db.prepare('DELETE FROM plans WHERE id = ?').run(id);
  }

  // ---------- work runs ----------
  private mapRun(r: Row): WorkRun {
    return {
      id: r.id,
      planId: r.plan_id,
      planTitle: r.plan_title,
      planType: r.plan_type as PlanType,
      status: r.status as WorkRunStatus,
      isBusy: !!r.is_busy,
      phase: r.phase,
      skipClarification: !!r.skip_clarification,
      agentId: 'dsh',
      workspaceRoot: r.workspace_root ?? null,
      baseBranch: r.base_branch ?? null,
      baseCommit: r.base_commit ?? null,
      workBranch: r.work_branch ?? null,
      worktreePath: r.worktree_path ?? null,
      mergedAt: r.merged_at ?? null,
      lastError: r.last_error ?? null,
      durationSeconds: r.duration_seconds ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      startedAt: r.started_at ?? null,
      finishedAt: r.finished_at ?? null,
      acceptedAt: r.accepted_at ?? null,
    };
  }

  createRun(input: {
    planId: string;
    planTitle: string;
    planType: PlanType;
    status: WorkRunStatus;
    phase: 'clarify' | 'execute';
    skipClarification: boolean;
    workspaceRoot: string | null;
  }): WorkRun {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO work_runs(id,plan_id,plan_title,plan_type,status,is_busy,phase,skip_clarification,agent_id,workspace_root,created_at,updated_at,started_at)
      VALUES (?,?,?,?,?,1,?,?,'dsh',?,?,?,?)
    `).run(id, input.planId, input.planTitle, input.planType, input.status, input.phase, input.skipClarification ? 1 : 0, input.workspaceRoot, now, now, now);
    return this.getRun(id)!;
  }

  getRun(id: string): WorkRun | undefined {
    const row = this.db.prepare('SELECT * FROM work_runs WHERE id = ?').get(id) as Row | undefined;
    return row ? this.mapRun(row) : undefined;
  }

  listRuns(): WorkRun[] {
    return (this.db.prepare('SELECT * FROM work_runs ORDER BY updated_at DESC, created_at DESC').all() as Row[]).map(r => this.mapRun(r));
  }

  updateRun(id: string, patch: Partial<WorkRun>): void {
    const mapping: Record<string, string> = {
      status: 'status', isBusy: 'is_busy', phase: 'phase', workspaceRoot: 'workspace_root',
      baseBranch: 'base_branch', baseCommit: 'base_commit', workBranch: 'work_branch',
      worktreePath: 'worktree_path', mergedAt: 'merged_at', lastError: 'last_error',
      durationSeconds: 'duration_seconds', updatedAt: 'updated_at', startedAt: 'started_at',
      finishedAt: 'finished_at', acceptedAt: 'accepted_at', planTitle: 'plan_title',
    };
    const entries = Object.entries(patch).filter(([k]) => k in mapping);
    if (entries.length === 0) return;
    const sets = entries.map(([k]) => `${mapping[k]} = @${k}`);
    const args: Record<string, unknown> = { id };
    for (const [k, v] of entries) args[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    if (!('updatedAt' in patch)) {
      sets.push('updated_at = @updatedAtAuto');
      args.updatedAtAuto = new Date().toISOString();
    }
    this.db.prepare(`UPDATE work_runs SET ${sets.join(', ')} WHERE id = @id`).run(args);
  }

  addMessage(runId: string, role: WorkMessage['role'], kind: WorkMessage['kind'], content: string): WorkMessage {
    const createdAt = new Date().toISOString();
    const info = this.db.prepare(
      'INSERT INTO work_messages(run_id,role,kind,content,created_at) VALUES (?,?,?,?,?)',
    ).run(runId, role, kind, content, createdAt);
    return { id: Number(info.lastInsertRowid), runId, role, kind, content, createdAt };
  }

  listMessages(runId: string): WorkMessage[] {
    return (this.db.prepare('SELECT * FROM work_messages WHERE run_id = ? ORDER BY id').all(runId) as Row[]).map(r => ({
      id: r.id, runId: r.run_id, role: r.role, kind: r.kind, content: r.content, createdAt: r.created_at,
    }));
  }

  addCheckpoint(runId: string, commitHash: string, message: string, kind: WorkCheckpoint['kind']): WorkCheckpoint {
    const createdAt = new Date().toISOString();
    const info = this.db.prepare(
      'INSERT INTO work_checkpoints(run_id,commit_hash,message,kind,created_at) VALUES (?,?,?,?,?)',
    ).run(runId, commitHash, message, kind, createdAt);
    return { id: Number(info.lastInsertRowid), runId, commitHash, message, kind, createdAt };
  }

  listCheckpoints(runId: string): WorkCheckpoint[] {
    return (this.db.prepare('SELECT * FROM work_checkpoints WHERE run_id = ? ORDER BY id').all(runId) as Row[]).map(r => ({
      id: r.id, runId: r.run_id, commitHash: r.commit_hash, message: r.message, kind: r.kind, createdAt: r.created_at,
    }));
  }

  getRunDetail(runId: string): WorkRunDetail | null {
    const run = this.getRun(runId);
    if (!run) return null;
    return { run, messages: this.listMessages(runId), checkpoints: this.listCheckpoints(runId) };
  }

  // ---------- reports ----------
  getReport(id: string): ReportRecord | undefined {
    const r = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Row | undefined;
    if (!r) return undefined;
    return {
      id: r.id, periodType: r.period_type, periodStart: r.period_start, periodEndExclusive: r.period_end_exclusive,
      periodLabel: r.period_label, periodRangeLabel: r.period_range_label, content: r.content,
      workedSeconds: r.worked_seconds, formatName: r.format_name, generatedAt: r.generated_at,
    };
  }

  saveReport(record: ReportRecord): void {
    this.db.prepare(`
      INSERT INTO reports(id,period_type,period_start,period_end_exclusive,period_label,period_range_label,content,worked_seconds,format_name,generated_at)
      VALUES (@id,@periodType,@periodStart,@periodEndExclusive,@periodLabel,@periodRangeLabel,@content,@workedSeconds,@formatName,@generatedAt)
      ON CONFLICT(id) DO UPDATE SET period_type=excluded.period_type,period_start=excluded.period_start,period_end_exclusive=excluded.period_end_exclusive,
        period_label=excluded.period_label,period_range_label=excluded.period_range_label,content=excluded.content,
        worked_seconds=excluded.worked_seconds,format_name=excluded.format_name,generated_at=excluded.generated_at
    `).run(record);
  }

  markDayIfNeeded(): string {
    const key = displayedWorkday(Date.now());
    if (key !== dateKey(Date.now())) return key;
    return key;
  }
}
