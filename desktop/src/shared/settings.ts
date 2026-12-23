import type { AppSettings } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  idlePauseEnabled: false,
  idleThresholdMinutes: 5,
  workReminderEnabled: true,
  workReminderIntervalMinutes: 60,
  workReminderSnoozeMinutes: 10,
  minimizeToTray: true,
  autoStart: false,
  autoWeekReport: true,
  autoMonthReport: true,
  autoQuarterReport: true,
  dshCommand: 'dsh',
  dshProfile: 'headless',
  dshTimeoutSeconds: 600,
  updateFeedUrl: '',
  autoCheckUpdates: true,
};

export function normalizeSettings(raw: Record<string, unknown> | null | undefined): AppSettings {
  const value = raw ?? {};
  const bool = (key: keyof AppSettings) => typeof value[key] === 'boolean' ? value[key] as boolean : DEFAULT_SETTINGS[key] as boolean;
  const int = (key: keyof AppSettings, min: number, max: number, fallback: number) => {
    const n = Number(value[key]);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  };
  const str = (key: keyof AppSettings) => {
    const fallback = DEFAULT_SETTINGS[key] as string;
    return typeof value[key] === 'string' ? value[key] as string : fallback;
  };
  return {
    idlePauseEnabled: bool('idlePauseEnabled'),
    idleThresholdMinutes: int('idleThresholdMinutes', 1, 120, DEFAULT_SETTINGS.idleThresholdMinutes),
    workReminderEnabled: bool('workReminderEnabled'),
    workReminderIntervalMinutes: int('workReminderIntervalMinutes', 1, 480, DEFAULT_SETTINGS.workReminderIntervalMinutes),
    workReminderSnoozeMinutes: int('workReminderSnoozeMinutes', 1, 60, DEFAULT_SETTINGS.workReminderSnoozeMinutes),
    minimizeToTray: bool('minimizeToTray'),
    autoStart: bool('autoStart'),
    autoWeekReport: bool('autoWeekReport'),
    autoMonthReport: bool('autoMonthReport'),
    autoQuarterReport: bool('autoQuarterReport'),
    dshCommand: str('dshCommand').trim() || 'dsh',
    dshProfile: str('dshProfile').trim() || 'headless',
    dshTimeoutSeconds: int('dshTimeoutSeconds', 30, 3600, DEFAULT_SETTINGS.dshTimeoutSeconds),
    updateFeedUrl: str('updateFeedUrl').trim(),
    autoCheckUpdates: bool('autoCheckUpdates'),
  };
}
