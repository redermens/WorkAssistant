import type { AppDatabase } from './database';
import type { AppSettings, DashboardData, DashboardDay } from '../shared/types';
import {
  addDaysKey, displayedWorkday, formatClock, splitByWorkday, weekdayName, workdayEndMs, workdayForInstant,
  workdayStartMs, formatLong,
} from '../shared/time';

export class TimeTracker {
  private lastSample: number;
  private wasActive: boolean;
  private manualPaused = false;
  private suspended = false;
  private locked = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly getSettings: () => AppSettings,
    private readonly getIdleSeconds: () => number,
    now = Date.now(),
  ) {
    this.lastSample = now;
    this.wasActive = this.computeActive();
  }

  get isManualPaused(): boolean {
    return this.manualPaused;
  }

  setLocked(locked: boolean): void {
    this.tick();
    this.locked = locked;
    this.lastSample = Date.now();
    this.wasActive = this.computeActive();
  }

  setSuspended(suspended: boolean): void {
    const now = Date.now();
    this.tick(now);
    this.suspended = suspended;
    this.lastSample = now;
    this.wasActive = this.computeActive();
  }

  toggleManualPause(now = Date.now()): boolean {
    this.tick(now);
    this.manualPaused = !this.manualPaused;
    this.lastSample = now;
    this.wasActive = this.computeActive();
    return this.manualPaused;
  }

  computeActive(): boolean {
    if (this.manualPaused || this.suspended) return false;
    const settings = this.getSettings();
    if (!settings.idlePauseEnabled) return true;
    if (this.locked) return false;
    return this.getIdleSeconds() <= settings.idleThresholdMinutes * 60;
  }

  tick(now = Date.now()): void {
    const gap = now - this.lastSample;
    if (gap > 2500 || gap < 0) {
      // Sleep, resume, or a stalled event loop is a break. Never credit the gap.
      this.lastSample = now;
      this.wasActive = this.computeActive();
      return;
    }
    const activeNow = this.computeActive();
    if (this.wasActive && gap > 0) {
      for (const slice of splitByWorkday(this.lastSample, now)) {
        this.db.addInterval(slice.workday, slice.startMs, slice.endMs);
      }
    }
    this.lastSample = now;
    this.wasActive = activeNow;
  }

  displayedKey(now = Date.now()): string {
    return displayedWorkday(now);
  }

  totalSecondsForWorkday(day: string): number {
    return this.db.dayTotalSeconds(day);
  }

  dashboard(reminderCountdownSeconds: number | null = null, now = Date.now()): DashboardData {
    const settings = this.getSettings();
    const displayed = this.displayedKey(now);
    const activeWorkday = workdayForInstant(now);
    const recentDays: DashboardDay[] = [];
    for (let i = 6; i >= 0; i--) {
      const day = addDaysKey(displayed, i - 6);
      recentDays.push({
        date: day,
        weekday: weekdayName(day),
        seconds: this.db.dayTotalSeconds(day),
        isCurrent: i === 6,
      });
    }
    const totalSeconds = recentDays[6].seconds;
    const sevenDaySeconds = recentDays.reduce((sum, d) => sum + d.seconds, 0);
    const bestDay = [...recentDays].sort((a, b) => b.seconds - a.seconds)[0];
    const idle = this.getIdleSeconds();
    let statusText: string;
    let statusDetail: string;
    let statusTone: DashboardData['statusTone'];
    if (this.manualPaused) {
      statusText = '已暂停';
      statusDetail = '手动暂停期间不会记录时长';
      statusTone = 'paused';
    } else if (activeWorkday === null) {
      statusText = '休息时段';
      statusDetail = '02:00–06:00 暂停计时，06:00 自动开始';
      statusTone = 'rest';
    } else if (settings.idlePauseEnabled && this.locked) {
      statusText = '屏幕已锁定';
      statusDetail = '“仅在使用电脑时计时”已开启';
      statusTone = 'paused';
    } else if (settings.idlePauseEnabled && idle > settings.idleThresholdMinutes * 60) {
      statusText = '暂时离开';
      statusDetail = `键鼠空闲超过 ${settings.idleThresholdMinutes} 分钟，计时已暂停`;
      statusTone = 'paused';
    } else {
      statusText = '正在计时';
      statusDetail = settings.idlePauseEnabled ? '电脑唤醒、已解锁且有人操作' : '电脑处于唤醒运行状态';
      statusTone = 'running';
    }
    const start = workdayStartMs(displayed);
    const end = workdayEndMs(displayed);
    const progress = Math.max(0, Math.min(1, (now - start) / (end - start)));
    const windowProgressText = now < start ? '尚未开始' : now >= end ? '本时段已结束' : `已进行 ${Math.round(progress * 100)}%`;
    return {
      now: new Date(now).toISOString(),
      displayedWorkday: displayed,
      displayedLabel: `${Number(displayed.slice(5, 7))}月${Number(displayed.slice(8, 10))}日 · ${weekdayName(displayed)}`,
      activeWorkday,
      totalSeconds,
      statusText,
      statusDetail,
      statusTone,
      manualPaused: this.manualPaused,
      policyText: settings.idlePauseEnabled ? '仅在使用电脑时计时' : '电脑运行即计时',
      windowProgress: progress,
      windowProgressText,
      recentDays,
      sevenDaySeconds,
      averageSeconds: Math.floor(sevenDaySeconds / 7),
      bestDay: bestDay && bestDay.seconds > 0 ? bestDay : null,
      reminderCountdownSeconds,
    };
  }
}

export { formatClock, formatLong };
