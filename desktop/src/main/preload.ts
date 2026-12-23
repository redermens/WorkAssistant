import { contextBridge, ipcRenderer } from 'electron';
import type { WorkAssistantApi } from '../shared/types';

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const api: WorkAssistantApi = {
  getBootstrap: () => invoke('app:bootstrap'),
  dashboard: () => invoke('app:dashboard'),
  togglePause: () => invoke('tracker:togglePause'),
  previewReminder: () => invoke('reminder:preview'),
  reminderRespond: (snooze: boolean) => invoke('reminder:respond', snooze),
  getReminderPayload: () => invoke('reminder:payload'),
  listPlans: () => invoke('plans:list'),
  savePlan: (input) => invoke('plans:save', input),
  deletePlan: (id) => invoke('plans:delete', id),
  setPlanCompleted: (id, completed) => invoke('plans:setCompleted', id, completed),
  inspectRepository: (folder) => invoke('git:inspect', folder),
  pickFolder: (title) => invoke('dialog:pickFolder', title),
  startWork: (planId, skipClarification) => invoke('workflow:start', planId, skipClarification),
  listRuns: () => invoke('workflow:list'),
  getRun: (runId) => invoke('workflow:get', runId),
  replyClarify: (runId, text) => invoke('workflow:reply', runId, text),
  confirmPlan: (runId, confirmedObjective, confirmedDeliverable) => invoke('workflow:confirm', runId, confirmedObjective, confirmedDeliverable),
  acceptRun: (runId, actualDeliverable) => invoke('workflow:accept', runId, actualDeliverable),
  feedbackRun: (runId, text) => invoke('workflow:feedback', runId, text),
  cancelRun: (runId) => invoke('workflow:cancel', runId),
  retryRun: (runId) => invoke('workflow:retry', runId),
  mergeRun: (runId) => invoke('workflow:merge', runId),
  getReportPeriod: (type, anchorDate) => invoke('report:period', type, anchorDate),
  shiftReportPeriod: (type, periodStart, delta) => invoke('report:shift', type, periodStart, delta),
  getReport: (periodKey) => invoke('report:get', periodKey),
  generateReport: (periodKey) => invoke('report:generate', periodKey),
  saveReportFormat: (settings) => invoke('report:saveFormat', settings),
  exportReport: (periodKey) => invoke('report:export', periodKey),
  updateSettings: (patch) => invoke('settings:update', patch),
  checkDsh: () => invoke('dsh:check'),
  checkForUpdates: () => invoke('update:check'),
  installUpdate: () => invoke('update:install'),
  onWorkflowUpdated: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('workflow:updated', listener);
    return () => ipcRenderer.removeListener('workflow:updated', listener);
  },
};

contextBridge.exposeInMainWorld('workAssistant', api);
