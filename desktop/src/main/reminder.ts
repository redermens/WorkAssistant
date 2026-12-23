export class ReminderController {
  private enabled = true;
  private intervalMs = 60 * 60 * 1000;
  private snoozeMs = 10 * 60 * 1000;
  private accumulatedMs = 0;
  private snoozeUntil: number | null = null;
  private promptOpen = false;

  configure(enabled: boolean, intervalMinutes: number, snoozeMinutes: number): void {
    const nextInterval = Math.max(1, Math.min(480, Math.round(intervalMinutes))) * 60_000;
    const nextSnooze = Math.max(1, Math.min(60, Math.round(snoozeMinutes))) * 60_000;
    if (enabled === this.enabled && nextInterval === this.intervalMs && nextSnooze === this.snoozeMs) return;
    this.enabled = enabled;
    this.intervalMs = nextInterval;
    this.snoozeMs = nextSnooze;
    this.accumulatedMs = 0;
    this.snoozeUntil = null;
    this.promptOpen = false;
  }

  tick(elapsedMs: number, now: number, withinWorkday: boolean, isWorking: boolean): boolean {
    if (!this.enabled || !withinWorkday || !isWorking) {
      this.accumulatedMs = 0;
      this.snoozeUntil = null;
      return false;
    }
    if (this.promptOpen) return false;
    if (this.snoozeUntil !== null) {
      if (now >= this.snoozeUntil) {
        this.snoozeUntil = null;
        this.promptOpen = true;
        return true;
      }
      return false;
    }
    if (elapsedMs > 0) this.accumulatedMs += elapsedMs;
    if (this.accumulatedMs >= this.intervalMs) {
      this.accumulatedMs = 0;
      this.promptOpen = true;
      return true;
    }
    return false;
  }

  notifyDismissed(snooze: boolean, now: number): void {
    this.promptOpen = false;
    this.accumulatedMs = 0;
    this.snoozeUntil = snooze && this.enabled ? now + this.snoozeMs : null;
  }

  notifyBreak(): void {
    this.accumulatedMs = 0;
    this.snoozeUntil = null;
  }

  closePrompt(): void {
    this.promptOpen = false;
  }

  isPromptOpen(): boolean {
    return this.promptOpen;
  }

  countdownSeconds(now: number): number | null {
    if (!this.enabled) return null;
    if (this.promptOpen) return 0;
    if (this.snoozeUntil !== null) return Math.max(0, Math.ceil((this.snoozeUntil - now) / 1000));
    return Math.max(0, Math.ceil((this.intervalMs - this.accumulatedMs) / 1000));
  }
}
