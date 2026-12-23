export type Urgency = 'low' | 'medium' | 'high' | 'critical';
export type PlanStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';
export type PlanType = 'workspace' | 'admin';
export type WorkRunStatus =
  | 'clarifying'
  | 'executing'
  | 'awaiting_acceptance'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WorkPlan {
  id: string;
  title: string;
  startAt: string;
  deadlineAt: string;
  urgency: Urgency;
  objective: string;
  deliverable: string;
  status: PlanStatus;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  actualDeliverable: string;
  planType: PlanType;
  workspaceRoot: string | null;
  skipClarificationDefault: boolean;
}

export interface WorkPlanInput {
  id?: string;
  title: string;
  startAt: string;
  deadlineAt: string;
  urgency: Urgency;
  objective: string;
  deliverable: string;
  status: PlanStatus;
  actualDeliverable?: string;
  planType: PlanType;
  workspaceRoot?: string | null;
  skipClarificationDefault?: boolean;
  completedAt?: string | null;
}

export interface GitRepoInfo {
  valid: boolean;
  repoRoot?: string;
  branch?: string;
  head?: string;
  dirtyCount?: number;
  error?: string;
}

export interface WorkRun {
  id: string;
  planId: string;
  planTitle: string;
  planType: PlanType;
  status: WorkRunStatus;
  isBusy: boolean;
  phase: 'clarify' | 'execute';
  skipClarification: boolean;
  agentId: 'dsh';
  workspaceRoot: string | null;
  baseBranch: string | null;
  baseCommit: string | null;
  workBranch: string | null;
  worktreePath: string | null;
  mergedAt: string | null;
  lastError: string | null;
  durationSeconds: number | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  acceptedAt: string | null;
}

export interface WorkMessage {
  id: number;
  runId: string;
  role: 'user' | 'agent' | 'system';
  kind: 'clarify' | 'proposal' | 'execute' | 'result' | 'feedback' | 'note';
  content: string;
  createdAt: string;
}

export interface WorkCheckpoint {
  id: number;
  runId: string;
  commitHash: string;
  message: string;
  kind: 'auto' | 'final' | 'agent';
  createdAt: string;
}

export interface WorkRunDetail {
  run: WorkRun;
  messages: WorkMessage[];
  checkpoints: WorkCheckpoint[];
}

export interface AppSettings {
  idlePauseEnabled: boolean;
  idleThresholdMinutes: number;
  workReminderEnabled: boolean;
  workReminderIntervalMinutes: number;
  workReminderSnoozeMinutes: number;
  minimizeToTray: boolean;
  autoStart: boolean;
  autoWeekReport: boolean;
  autoMonthReport: boolean;
  autoQuarterReport: boolean;
  dshCommand: string;
  dshProfile: string;
  dshTimeoutSeconds: number;
  updateFeedUrl: string;
  autoCheckUpdates: boolean;
}

export interface AgentCheckResult {
  ok: boolean;
  command?: string;
  version?: string;
  error?: string;
}

export interface DashboardDay {
  date: string;
  weekday: string;
  seconds: number;
  isCurrent: boolean;
}

export interface DashboardData {
  now: string;
  displayedWorkday: string;
  displayedLabel: string;
  activeWorkday: string | null;
  totalSeconds: number;
  statusText: string;
  statusDetail: string;
  statusTone: 'running' | 'paused' | 'rest';
  manualPaused: boolean;
  policyText: string;
  windowProgress: number;
  windowProgressText: string;
  recentDays: DashboardDay[];
  sevenDaySeconds: number;
  averageSeconds: number;
  bestDay: DashboardDay | null;
  reminderCountdownSeconds: number | null;
}

export type ReportPeriodType = 'week' | 'month' | 'quarter';
export type ReportFormatPreset = 'concise' | 'detailed' | 'custom';

export interface ReportFormatSettings {
  preset: ReportFormatPreset;
  customInstruction: string;
}

export interface ReportRecord {
  id: string;
  periodType: ReportPeriodType;
  periodStart: string;
  periodEndExclusive: string;
  periodLabel: string;
  periodRangeLabel: string;
  content: string;
  workedSeconds: number;
  formatName: string;
  generatedAt: string;
}

export interface ReportPeriodView {
  key: string;
  type: ReportPeriodType;
  startDate: string;
  endDateExclusive: string;
  label: string;
  rangeLabel: string;
  startUtc: string;
  endUtc: string;
  isCurrent: boolean;
}

export interface UpdateStatus {
  enabled: boolean;
  checking: boolean;
  available: boolean;
  downloaded: boolean;
  version: string | null;
  message: string;
}

export interface AppBootstrap {
  settings: AppSettings;
  reportFormat: ReportFormatSettings;
  version: string;
  dataDirectory: string;
  isPackaged: boolean;
  dsh: AgentCheckResult;
  update: UpdateStatus;
  autoStart: boolean;
}

export interface ReminderPayload {
  mode: 'auto' | 'preview';
  minutes: number;
  snoozeMinutes: number;
}

export interface WorkAssistantApi {
  getBootstrap(): Promise<AppBootstrap>;
  dashboard(): Promise<DashboardData>;
  togglePause(): Promise<boolean>;
  previewReminder(): Promise<void>;
  reminderRespond(snooze: boolean): Promise<void>;
  getReminderPayload(): Promise<ReminderPayload>;

  listPlans(): Promise<WorkPlan[]>;
  savePlan(input: WorkPlanInput): Promise<WorkPlan>;
  deletePlan(id: string): Promise<void>;
  setPlanCompleted(id: string, completed: boolean): Promise<WorkPlan>;
  inspectRepository(folder: string): Promise<GitRepoInfo>;
  pickFolder(title: string): Promise<string | null>;

  startWork(planId: string, skipClarification: boolean): Promise<WorkRun>;
  listRuns(): Promise<WorkRun[]>;
  getRun(runId: string): Promise<WorkRunDetail>;
  replyClarify(runId: string, text: string): Promise<void>;
  confirmPlan(runId: string, confirmedObjective: string, confirmedDeliverable: string): Promise<void>;
  acceptRun(runId: string, actualDeliverable: string): Promise<void>;
  feedbackRun(runId: string, text: string): Promise<void>;
  cancelRun(runId: string): Promise<void>;
  retryRun(runId: string): Promise<void>;
  mergeRun(runId: string): Promise<{ ok: boolean; message: string }>;

  getReportPeriod(type: ReportPeriodType, anchorDate: string): Promise<ReportPeriodView>;
  shiftReportPeriod(type: ReportPeriodType, periodStart: string, delta: number): Promise<ReportPeriodView>;
  getReport(periodKey: string): Promise<ReportRecord | null>;
  generateReport(periodKey: string): Promise<{ report?: ReportRecord; error?: string }>;
  saveReportFormat(settings: ReportFormatSettings): Promise<void>;
  exportReport(periodKey: string): Promise<{ saved: boolean; path?: string }>;

  updateSettings(patch: Partial<AppSettings>): Promise<AppBootstrap>;
  checkDsh(): Promise<AgentCheckResult>;
  checkForUpdates(): Promise<UpdateStatus>;
  installUpdate(): Promise<void>;
  onWorkflowUpdated(callback: () => void): () => void;
}
