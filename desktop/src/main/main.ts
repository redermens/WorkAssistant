import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerMonitor, Tray, type MenuItemConstructorOptions,
} from 'electron';
import { existsSync, mkdirSync, writeFileSync, unlinkSync, appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { autoUpdater } from 'electron-updater';
import { AppDatabase } from './database';
import { TimeTracker } from './timeTracker';
import { ReminderController } from './reminder';
import { WorkflowService } from './workflowService';
import { ReportService } from './reportService';
import { checkDsh } from './dshRunner';
import { inspectRepository } from './gitService';
import { normalizeSettings, DEFAULT_SETTINGS } from '../shared/settings';
import type {
  AgentCheckResult, AppBootstrap, AppSettings, PlanStatus, PlanType, ReportFormatSettings, ReportPeriodType,
  ReportRecord, UpdateStatus, Urgency, WorkPlan, WorkPlanInput, ReminderPayload,
} from '../shared/types';
import { periodFor, shiftPeriod, workdayForInstant } from '../shared/time';
import { validationErrorForPlan } from '../shared/domain';
import { formatName } from '../shared/reporting';

app.setName('WorkAssistant');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');

function resolveDataDir(): string {
  const override = process.env.WORK_ASSISTANT_DATA_DIR;
  if (override && override.trim()) {
    const dir = resolve(override.trim());
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const local = process.env.LOCALAPPDATA || app.getPath('appData');
  const preferred = join(local, 'WorkAssistant');
  try {
    mkdirSync(preferred, { recursive: true });
    const probe = join(preferred, '.write-probe');
    writeFileSync(probe, 'ok', 'utf8');
    unlinkSync(probe);
    return preferred;
  } catch {
    return app.isPackaged ? join(dirname(app.getPath('exe')), 'data') : join(app.getAppPath(), '.data');
  }
}

const dataDir = resolveDataDir();
app.setPath('userData', dataDir);
mkdirSync(dataDir, { recursive: true });
const logDir = join(dataDir, 'logs');
mkdirSync(logDir, { recursive: true });
function logError(context: string, error: unknown): void {
  try {
    appendFileSync(join(logDir, 'app.log'), `[${new Date().toISOString()}] ${context}\n${error instanceof Error ? error.stack : String(error)}\n\n`, 'utf8');
  } catch { /* ignore */ }
}
function debug(message: string): void {
  if (!process.env.WORK_ASSISTANT_DEBUG) return;
  try { appendFileSync(join(logDir, 'debug.log'), `[${new Date().toISOString()}] ${message}\n`, 'utf8'); } catch { /* ignore */ }
}
process.on('uncaughtException', (error) => logError('uncaughtException', error));
process.on('unhandledRejection', (error) => logError('unhandledRejection', error));

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let db: AppDatabase;
let tracker: TimeTracker;
let reminderController: ReminderController;
let workflow: WorkflowService;
let reports: ReportService;
let settings: AppSettings = { ...DEFAULT_SETTINGS };
let dshCheck: AgentCheckResult = { ok: false, error: '尚未检测 DSH。' };
let reminderWindow: BrowserWindow | null = null;
let reminderPayload: ReminderPayload = { mode: 'auto', minutes: 60, snoozeMinutes: 10 };
let lastReminderTick = Date.now();
let isQuitting = false;
let trayHintShown = false;
let lastTrayKey = '';
let tickTimer: NodeJS.Timeout | null = null;
let autoReportTimer: NodeJS.Timeout | null = null;
let autoReportBusy = false;
let updateCheckerStarted = false;
let lastAutoReportMinute = '';

let updateStatus: UpdateStatus = {
  enabled: false, checking: false, available: false, downloaded: false, version: null,
  message: '尚未检查更新。',
};

const resourcePath = (name: string) => app.isPackaged
  ? join(process.resourcesPath, name)
  : join(app.getAppPath(), 'resources', name);

const rendererHtml = (name: string) => join(__dirname, '..', '..', 'dist', 'renderer', name);

function sendWorkflowUpdated(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('workflow:updated');
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180, height: 800, minWidth: 1000, minHeight: 700,
    show: false, center: true, backgroundColor: '#F3F1EA',
    title: '工作助手', icon: resourcePath('icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F3F1EA', symbolColor: '#17332F', height: 40 },
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(rendererHtml('index.html'));
  const hiddenStart = process.argv.includes('--hidden') || process.argv.includes('--minimized');
  mainWindow.once('ready-to-show', () => {
    if (!hiddenStart) mainWindow?.show();
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting && settings.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
      if (!trayHintShown && tray) {
        trayHintShown = true;
        try {
          tray.displayBalloon({
            iconType: 'info', title: '工作助手仍在后台计时',
            content: '关闭窗口不会停止计时。右键托盘图标可以暂停或退出。',
          });
        } catch { /* ignore */ }
      }
    } else if (!isQuitting) {
      isQuitting = true;
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function buildTrayMenu(status: string, paused: boolean): void {
  const template: MenuItemConstructorOptions[] = [
    { label: `状态：${status}`, enabled: false },
    { label: '打开工作助手', click: () => showMainWindow() },
    { label: paused ? '继续计时' : '暂停计时', click: () => togglePause() },
    { type: 'separator' },
    { label: '退出工作助手', click: () => { isQuitting = true; app.quit(); } },
  ];
  tray?.setContextMenu(Menu.buildFromTemplate(template));
  try { tray?.setToolTip(`工作助手 · ${status}`); } catch { /* Windows tray tooltip max length */ }
}

function createTray(): void {
  let image = nativeImage.createFromPath(resourcePath('icon.png'));
  if (!image.isEmpty()) image = image.resize({ width: 16, height: 16 });
  tray = new Tray(image);
  tray.on('click', () => showMainWindow());
  buildTrayMenu('正在计时', false);
  updateTray();
}

function updateTray(): void {
  if (!tray || !tracker || !reminderController) return;
  const now = Date.now();
  const dashboard = tracker.dashboard(reminderController.countdownSeconds(now), now);
  const key = `${dashboard.statusText}|${dashboard.manualPaused}`;
  if (key === lastTrayKey) return;
  lastTrayKey = key;
  buildTrayMenu(dashboard.statusText, dashboard.manualPaused);
}

function applyAutoStart(enabled: boolean): void {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: ['--hidden'],
    });
  } catch (error) {
    logError('setLoginItemSettings', error);
  }
}

function closeReminderWindow(): void {
  const win = reminderWindow;
  reminderWindow = null;
  if (win && !win.isDestroyed()) win.destroy();
}

function openReminder(mode: ReminderPayload['mode'], minutes?: number, snoozeMinutes?: number): void {
  if (reminderWindow && !reminderWindow.isDestroyed()) {
    reminderWindow.focus();
    return;
  }
  reminderPayload = {
    mode,
    minutes: minutes ?? settings.workReminderIntervalMinutes,
    snoozeMinutes: snoozeMinutes ?? settings.workReminderSnoozeMinutes,
  };
  reminderWindow = new BrowserWindow({
    width: 520, height: 330, resizable: false, frame: false, show: false, center: true,
    alwaysOnTop: true, skipTaskbar: false, backgroundColor: '#F7F4EB', title: '工作助手 · 休息提醒',
    icon: resourcePath('icon.ico'),
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  reminderWindow.setAlwaysOnTop(true, 'screen-saver');
  reminderWindow.loadFile(rendererHtml('reminder.html'));
  reminderWindow.once('ready-to-show', () => {
    reminderWindow?.show();
    reminderWindow?.setAlwaysOnTop(true, 'screen-saver');
    reminderWindow?.focus();
  });
  reminderWindow.on('closed', () => {
    reminderWindow = null;
    if (reminderPayload.mode === 'auto' && reminderController.isPromptOpen()) {
      reminderController.notifyDismissed(false, Date.now());
    }
  });
}

function togglePause(): boolean {
  const paused = tracker.toggleManualPause(Date.now());
  lastReminderTick = Date.now();
  if (paused) {
    reminderController.notifyBreak();
    reminderController.closePrompt();
    closeReminderWindow();
  }
  updateTray();
  return paused;
}

function onTick(): void {
  if (!tracker || !reminderController) return;
  try {
    const now = Date.now();
    tracker.tick(now);
    const gap = now - lastReminderTick;
    lastReminderTick = now;
    let effective = gap;
    if (gap < 0 || gap > 2500) {
      reminderController.notifyBreak();
      effective = 0;
    }
    const inWorkday = workdayForInstant(now) !== null;
    if (reminderController.tick(effective, now, inWorkday, tracker.computeActive())) {
      openReminder('auto');
    }
    updateTray();
  } catch (error) {
    logError('tick', error);
  }
}

async function runAutoReportCheck(): Promise<void> {
  if (autoReportBusy || !reports) return;
  const minute = new Date().toISOString().slice(0, 16);
  if (minute === lastAutoReportMinute) return;
  lastAutoReportMinute = minute;
  autoReportBusy = true;
  try {
    const results = await reports.runAutoReports(Date.now());
    for (const r of results) {
      if (!r.ok) logError('autoReport', new Error(`${r.key}: ${r.error}`));
    }
  } catch (error) {
    logError('autoReport', error);
  } finally {
    autoReportBusy = false;
  }
}

function setupUpdater(): void {
  updateStatus = {
    enabled: app.isPackaged && !!settings.updateFeedUrl, checking: false, available: false, downloaded: false,
    version: null, message: !app.isPackaged ? '开发模式下不执行自动更新。' : !settings.updateFeedUrl ? '尚未配置更新地址。' : '尚未检查更新。',
  };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (info) => {
    updateStatus = { ...updateStatus, checking: true, available: true, version: info.version, message: `发现新版本 v${info.version}，正在下载…` };
  });
  autoUpdater.on('update-not-available', () => {
    updateStatus = { ...updateStatus, checking: false, available: false, downloaded: false, message: '当前已是最新版本。' };
  });
  autoUpdater.on('update-downloaded', (info) => {
    updateStatus = { ...updateStatus, checking: false, available: true, downloaded: true, version: info.version, message: `新版本 v${info.version} 已下载，重启即可安装。` };
  });
  autoUpdater.on('error', (err) => {
    updateStatus = { ...updateStatus, checking: false, message: `检查更新失败：${err?.message || String(err)}` };
    logError('autoUpdater', err);
  });
}

async function checkForUpdates(): Promise<UpdateStatus> {
  if (!app.isPackaged) return updateStatus;
  if (!settings.updateFeedUrl) {
    updateStatus = { ...updateStatus, enabled: false, checking: false, message: '请先在设置中填写更新源地址。' };
    return updateStatus;
  }
  if (updateStatus.checking) return updateStatus;
  updateStatus = { ...updateStatus, enabled: true, checking: true, downloaded: false, message: '正在检查更新…' };
  try {
    (autoUpdater as any).setFeedURL({ provider: 'generic', url: settings.updateFeedUrl });
    await autoUpdater.checkForUpdates();
    if (updateStatus.checking) {
      updateStatus = { ...updateStatus, checking: false, message: updateStatus.available ? updateStatus.message : '检查请求已发送，正在等待更新服务响应。' };
    }
  } catch (err: any) {
    updateStatus = { ...updateStatus, checking: false, message: `检查更新失败：${err?.message || String(err)}` };
  }
  return updateStatus;
}

function getBootstrap(): AppBootstrap {
  return {
    settings, reportFormat: reports.getFormat(), version: app.getVersion(), dataDirectory: dataDir,
    isPackaged: app.isPackaged, dsh: dshCheck, update: updateStatus, autoStart: settings.autoStart,
  };
}

function allowedUrgency(value: any): Urgency {
  return ['low', 'medium', 'high', 'critical'].includes(value) ? value : 'medium';
}
function allowedStatus(value: any): PlanStatus {
  return ['open', 'in_progress', 'completed', 'cancelled'].includes(value) ? value : 'open';
}

async function savePlanInput(input: WorkPlanInput): Promise<WorkPlan> {
  const now = new Date().toISOString();
  const existing = input.id ? db.getPlan(input.id) : undefined;
  const title = (input.title ?? '').trim();
  const startMs = Date.parse(input.startAt);
  const deadlineMs = Date.parse(input.deadlineAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(deadlineMs)) throw new Error('开始或截止时间格式无效。');
  const planType: PlanType = input.planType === 'workspace' ? 'workspace' : 'admin';
  let workspaceRoot: string | null = planType === 'workspace' ? (input.workspaceRoot ?? '').trim() : null;
  if (planType === 'workspace') {
    const repo = await inspectRepository(workspaceRoot || '');
    if (!repo.valid || !repo.repoRoot) throw new Error(repo.error || '工作区必须是有效的 Git 仓库。');
    workspaceRoot = repo.repoRoot;
  }
  const validation = validationErrorForPlan({
    title, startAt: new Date(startMs).toISOString(), deadlineAt: new Date(deadlineMs).toISOString(), planType, workspaceRoot,
  });
  if (validation) throw new Error(validation);
  const status = allowedStatus(input.status);
  const plan: WorkPlan = {
    id: existing?.id ?? input.id ?? randomUUID(),
    title,
    startAt: new Date(startMs).toISOString(),
    deadlineAt: new Date(deadlineMs).toISOString(),
    urgency: allowedUrgency(input.urgency),
    objective: (input.objective ?? '').trim(),
    deliverable: (input.deliverable ?? '').trim(),
    status,
    completedAt: status === 'completed' ? (existing?.status === 'completed' && existing.completedAt ? existing.completedAt : now) : null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    actualDeliverable: (input.actualDeliverable ?? existing?.actualDeliverable ?? '').trim(),
    planType,
    workspaceRoot,
    skipClarificationDefault: !!input.skipClarificationDefault,
  };
  db.savePlan(plan);
  return plan;
}

function registerIpc(): void {
  ipcMain.handle('app:bootstrap', () => getBootstrap());
  ipcMain.handle('app:dashboard', () => tracker.dashboard(reminderController.countdownSeconds(Date.now()), Date.now()));
  ipcMain.handle('tracker:togglePause', () => togglePause());
  ipcMain.handle('reminder:preview', () => {
    openReminder('preview', settings.workReminderIntervalMinutes, settings.workReminderSnoozeMinutes);
  });
  ipcMain.handle('reminder:payload', () => reminderPayload);
  ipcMain.handle('reminder:respond', (_event, snooze: boolean) => {
    const payload = reminderPayload;
    if (payload.mode === 'auto') {
      reminderController.notifyDismissed(!!snooze, Date.now());
    }
    const win = reminderWindow;
    reminderWindow = null;
    if (win && !win.isDestroyed()) win.destroy();
    return true;
  });
  ipcMain.handle('plans:list', () => db.listPlans());
  ipcMain.handle('plans:save', (_event, input: WorkPlanInput) => savePlanInput(input));
  ipcMain.handle('plans:delete', (_event, id: string) => {
    if (workflow.listRuns().some(r => r.planId === id && ['clarifying', 'executing', 'awaiting_acceptance'].includes(r.status))) {
      throw new Error('这个计划还有进行中的工作执行，请先完成或取消后再删除。');
    }
    db.deletePlan(id);
  });
  ipcMain.handle('plans:setCompleted', (_event, id: string, completed: boolean) => {
    const plan = db.getPlan(id);
    if (!plan) throw new Error('计划不存在。');
    const now = new Date().toISOString();
    plan.status = completed ? 'completed' : 'open';
    plan.completedAt = completed ? now : null;
    plan.updatedAt = now;
    db.savePlan(plan);
    return plan;
  });
  ipcMain.handle('git:inspect', (_event, folder: string) => inspectRepository(folder));
  ipcMain.handle('dialog:pickFolder', async (_event, title?: string) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: title || '选择工作区目录', properties: ['openDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle('workflow:start', (_event, planId: string, skipClarification: boolean) => workflow.startWork(planId, !!skipClarification));
  ipcMain.handle('workflow:list', () => workflow.listRuns());
  ipcMain.handle('workflow:get', (_event, runId: string) => workflow.getRunDetail(runId));
  ipcMain.handle('workflow:reply', (_event, runId: string, text: string) => workflow.replyClarify(runId, text));
  ipcMain.handle('workflow:confirm', (_event, runId: string, objective: string, deliverable: string) => workflow.confirmPlan(runId, objective, deliverable));
  ipcMain.handle('workflow:accept', (_event, runId: string, actual: string) => workflow.acceptRun(runId, actual));
  ipcMain.handle('workflow:feedback', (_event, runId: string, text: string) => workflow.feedbackRun(runId, text));
  ipcMain.handle('workflow:cancel', (_event, runId: string) => workflow.cancelRun(runId));
  ipcMain.handle('workflow:retry', (_event, runId: string) => workflow.retryRun(runId));
  ipcMain.handle('workflow:merge', (_event, runId: string) => workflow.mergeRun(runId));
  ipcMain.handle('report:period', (_event, type: ReportPeriodType, anchorDate: string) => reports.getPeriod(type, anchorDate));
  ipcMain.handle('report:shift', (_event, type: ReportPeriodType, periodStart: string, delta: number) => {
    const base = periodFor(type, periodStart);
    return shiftPeriod(base, delta);
  });
  ipcMain.handle('report:get', (_event, periodKey: string) => reports.getReport(periodKey));
  ipcMain.handle('report:generate', async (_event, periodKey: string) => {
    const [type, startDate] = periodKey.split(':') as [ReportPeriodType, string];
    const period = periodFor(type, startDate);
    return reports.generateReport(period);
  });
  ipcMain.handle('report:saveFormat', (_event, format: ReportFormatSettings) => {
    reports.saveFormat(format);
  });
  ipcMain.handle('report:export', async (_event, periodKey: string) => {
    const report = reports.getReport(periodKey);
    if (!report) throw new Error('没有可导出的报告。');
    const safe = `${report.periodLabel}-${report.periodType === 'week' ? '周报' : report.periodType === 'month' ? '月报' : '季报'}.md`.replace(/[\\/:*?"<>|]/g, '-');
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: '导出 Markdown 报告', defaultPath: join(app.getPath('documents'), safe),
      filters: [{ name: 'Markdown 文件', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    writeFileSync(result.filePath, report.content, 'utf8');
    return { saved: true, path: result.filePath };
  });
  ipcMain.handle('settings:update', async (_event, patch: Partial<AppSettings>) => {
    const previous = settings;
    const next = normalizeSettings({ ...settings, ...patch });
    for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof AppSettings>) {
      db.setSetting(key, next[key]);
    }
    settings = next;
    const reminderChanged = previous.workReminderEnabled !== next.workReminderEnabled ||
      previous.workReminderIntervalMinutes !== next.workReminderIntervalMinutes ||
      previous.workReminderSnoozeMinutes !== next.workReminderSnoozeMinutes;
    if (reminderChanged) {
      reminderController.configure(next.workReminderEnabled, next.workReminderIntervalMinutes, next.workReminderSnoozeMinutes);
      closeReminderWindow();
      lastReminderTick = Date.now();
    }
    if (previous.autoStart !== next.autoStart) applyAutoStart(next.autoStart);
    if (previous.dshCommand !== next.dshCommand || previous.dshProfile !== next.dshProfile) {
      dshCheck = await checkDsh(next.dshCommand, next.dshProfile);
    }
    if (previous.updateFeedUrl !== next.updateFeedUrl) {
      updateStatus = {
        enabled: app.isPackaged && !!next.updateFeedUrl, checking: false, available: false, downloaded: false,
        version: null, message: next.updateFeedUrl ? '更新源已更改，请点击“检查更新”。' : '尚未配置更新地址。',
      };
    }
    updateTray();
    return getBootstrap();
  });
  ipcMain.handle('dsh:check', async () => {
    dshCheck = await checkDsh(settings.dshCommand, settings.dshProfile);
    return dshCheck;
  });
  ipcMain.handle('update:check', () => checkForUpdates());
  ipcMain.handle('update:install', () => {
    if (!updateStatus.downloaded) throw new Error('还没有下载完成的更新。');
    isQuitting = true;
    autoUpdater.quitAndInstall();
  });
}

async function initialize(): Promise<void> {
  debug('initialize-start');
  db = new AppDatabase(join(dataDir, 'workassistant.db'));
  debug('db-ready');
  settings = normalizeSettings(db.getSettings());
  reports = new ReportService(db, dataDir, () => settings);
  workflow = new WorkflowService(db, dataDir, () => settings);
  workflow.onUpdated = sendWorkflowUpdated;
  reminderController = new ReminderController();
  reminderController.configure(settings.workReminderEnabled, settings.workReminderIntervalMinutes, settings.workReminderSnoozeMinutes);
  tracker = new TimeTracker(db, () => settings, () => {
    try { return powerMonitor.getSystemIdleTime(); } catch { return 0; }
  });
  dshCheck = await checkDsh(settings.dshCommand, settings.dshProfile);
  setupUpdater();
  registerIpc();
  createTray();
  debug('tray-created');
  createMainWindow();
  debug('window-created');
  applyAutoStart(settings.autoStart);

  powerMonitor.on('suspend', () => {
    try { tracker.setSuspended(true); reminderController.notifyBreak(); lastReminderTick = Date.now(); } catch (e) { logError('suspend', e); }
  });
  powerMonitor.on('resume', () => {
    try { tracker.setSuspended(false); reminderController.notifyBreak(); lastReminderTick = Date.now(); } catch (e) { logError('resume', e); }
  });
  powerMonitor.on('lock-screen', () => { try { tracker.setLocked(true); } catch (e) { logError('lock-screen', e); } });
  powerMonitor.on('unlock-screen', () => { try { tracker.setLocked(false); } catch (e) { logError('unlock-screen', e); } });

  lastReminderTick = Date.now();
  tickTimer = setInterval(onTick, 1000);
  autoReportTimer = setInterval(() => { void runAutoReportCheck(); }, 60_000);
  setTimeout(() => { void runAutoReportCheck(); }, 4000);
  if (app.isPackaged && settings.autoCheckUpdates && settings.updateFeedUrl) {
    setTimeout(() => { void checkForUpdates(); }, 5000);
  }
  app.on('second-instance', () => showMainWindow());
  app.on('activate', () => showMainWindow());
  debug('initialize-complete');
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
debug(`single-instance-lock=${gotSingleInstanceLock}`);
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    debug('when-ready');
    try {
      app.setAppUserModelId('com.workassistant.desktop');
      debug('before-initialize');
      await initialize();
      debug('after-initialize');
    } catch (error) {
      debug('initialize-error: ' + (error instanceof Error ? error.stack : String(error)));
      logError('initialize', error);
      dialog.showErrorBox('工作助手启动失败', error instanceof Error ? error.message : String(error));
      app.quit();
    }
  });

  app.on('before-quit', () => {
    debug('before-quit');
    isQuitting = true;
    if (tickTimer) clearInterval(tickTimer);
    if (autoReportTimer) clearInterval(autoReportTimer);
    tickTimer = null;
    autoReportTimer = null;
  });
  app.on('window-all-closed', () => {
    debug('window-all-closed');
    if (!isQuitting) app.quit();
  });
  app.on('will-quit', () => {
    debug('will-quit');
    try { db?.close(); } catch { /* ignore */ }
  });
}
