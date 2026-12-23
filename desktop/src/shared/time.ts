import type { ReportPeriodType, ReportPeriodView } from './types';

export const pad2 = (n: number) => String(n).padStart(2, '0');

export function dateKeyFromDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function dateKey(ms = Date.now()): string {
  return dateKeyFromDate(new Date(ms));
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDaysKey(key: string, delta: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + delta);
  return dateKeyFromDate(d);
}

export function addMonthsKey(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  return `${y + Math.floor((m - 1 + delta) / 12)}-${pad2(((m - 1 + delta) % 12 + 12) % 12 + 1)}-01`;
}

export function weekdayName(key: string | Date): string {
  const d = typeof key === 'string' ? parseDateKey(key) : key;
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
}

export function dayNumber(key: string): number {
  return parseDateKey(key).getDate();
}

/** Start of a labelled workday: 06:00 local time on that date. */
export function workdayStartMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 6, 0, 0, 0).getTime();
}

/** End of a labelled workday: 02:00 local time on the next date. */
export function workdayEndMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d + 1, 2, 0, 0, 0).getTime();
}

export function workdayForInstant(ms: number): string | null {
  const d = new Date(ms);
  const minutes = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  if (minutes >= 360) return dateKeyFromDate(d);
  if (minutes < 120) return addDaysKey(dateKeyFromDate(d), -1);
  return null;
}

/** During 02:00–06:00 keep showing the workday that just ended. */
export function displayedWorkday(ms: number): string {
  const d = new Date(ms);
  const key = dateKeyFromDate(d);
  return d.getHours() < 6 ? addDaysKey(key, -1) : key;
}

export function splitByWorkday(startMs: number, endMs: number): Array<{ workday: string; startMs: number; endMs: number }> {
  if (!(endMs > startMs)) return [];
  const out: Array<{ workday: string; startMs: number; endMs: number }> = [];
  let day = addDaysKey(dateKey(startMs), -1);
  const last = dateKey(endMs);
  for (let i = 0; i < 400; i++) {
    const ws = workdayStartMs(day);
    const we = workdayEndMs(day);
    const s = Math.max(startMs, ws);
    const e = Math.min(endMs, we);
    if (e > s) out.push({ workday: day, startMs: s, endMs: e });
    if (day >= last) break;
    day = addDaysKey(day, 1);
  }
  return out;
}

export function periodTypeLabel(type: ReportPeriodType): string {
  return type === 'week' ? '周报' : type === 'month' ? '月报' : '季报';
}

function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay() || 7;
  d.setDate(d.getDate() + 4 - day);
  const yearStart = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return { year: d.getFullYear(), week };
}

function makePeriodView(
  type: ReportPeriodType,
  startDate: string,
  endDateExclusive: string,
  label: string,
  rangeLabel: string,
  isCurrent: boolean,
): ReportPeriodView {
  const [ys, ms, ds] = startDate.split('-').map(Number);
  const [ye, me, de] = endDateExclusive.split('-').map(Number);
  return {
    key: `${type}:${startDate}`,
    type,
    startDate,
    endDateExclusive,
    label,
    rangeLabel,
    startUtc: new Date(ys, ms - 1, ds, 0, 0, 0, 0).toISOString(),
    endUtc: new Date(ye, me - 1, de, 0, 0, 0, 0).toISOString(),
    isCurrent,
  };
}

export function periodFor(type: ReportPeriodType, anchorDate: string, now = Date.now()): ReportPeriodView {
  const anchor = parseDateKey(anchorDate);
  let startDate: string;
  let endDateExclusive: string;
  let label: string;

  if (type === 'week') {
    const mondayOffset = (anchor.getDay() + 6) % 7;
    startDate = addDaysKey(anchorDate, -mondayOffset);
    endDateExclusive = addDaysKey(startDate, 7);
    const iw = isoWeek(parseDateKey(startDate));
    label = `${iw.year} 年第 ${iw.week} 周`;
  } else if (type === 'month') {
    const [y, m] = anchorDate.split('-').map(Number);
    startDate = `${y}-${pad2(m)}-01`;
    endDateExclusive = addMonthsKey(startDate, 1);
    label = `${y} 年 ${m} 月`;
  } else {
    const [y, m] = anchorDate.split('-').map(Number);
    const q = Math.floor((m - 1) / 3);
    startDate = `${y}-${pad2(q * 3 + 1)}-01`;
    endDateExclusive = addMonthsKey(startDate, 3);
    label = `${y} 年第 ${q + 1} 季度`;
  }

  const lastDate = addDaysKey(endDateExclusive, -1);
  const s = parseDateKey(startDate);
  const l = parseDateKey(lastDate);
  const rangeLabel = s.getFullYear() === l.getFullYear()
    ? `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日 – ${l.getMonth() + 1}月${l.getDate()}日`
    : `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日 – ${l.getFullYear()}年${l.getMonth() + 1}月${l.getDate()}日`;
  const current = periodForAnchor(type, now);
  return makePeriodView(type, startDate, endDateExclusive, label, rangeLabel, startDate === current.startDate);
}

function periodForAnchor(type: ReportPeriodType, now: number): ReportPeriodView {
  const key = dateKey(now);
  if (type === 'week') {
    const d = new Date(now);
    const mondayOffset = (d.getDay() + 6) % 7;
    const startDate = addDaysKey(key, -mondayOffset);
    return makePeriodView(type, startDate, addDaysKey(startDate, 7), '', '', true);
  }
  const [y, m] = key.split('-').map(Number);
  if (type === 'month') {
    const startDate = `${y}-${pad2(m)}-01`;
    return makePeriodView(type, startDate, addMonthsKey(startDate, 1), '', '', true);
  }
  const q = Math.floor((m - 1) / 3);
  const startDate = `${y}-${pad2(q * 3 + 1)}-01`;
  return makePeriodView(type, startDate, addMonthsKey(startDate, 3), '', '', true);
}

export function currentPeriod(type: ReportPeriodType, now = Date.now()): ReportPeriodView {
  return periodFor(type, dateKey(now), now);
}

export function shiftPeriod(view: ReportPeriodView, delta: number, now = Date.now()): ReportPeriodView {
  let anchor: string;
  if (view.type === 'week') anchor = addDaysKey(view.startDate, delta * 7);
  else if (view.type === 'month') anchor = addMonthsKey(view.startDate, delta);
  else anchor = addMonthsKey(view.startDate, delta * 3);
  return periodFor(view.type, anchor, now);
}

export function periodSeconds(report: ReportPeriodView): { start: number; end: number } {
  return { start: Date.parse(report.startUtc), end: Date.parse(report.endUtc) };
}

export function formatLong(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0 分钟';
  if (totalSeconds < 60) return `${Math.floor(totalSeconds)} 秒`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} 分钟`;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}

export function formatShort(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0m';
  if (totalSeconds < 60) return '<1m';
  const totalMinutes = Math.floor(totalSeconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0 && m > 0) return `${h}h ${pad2(m)}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function formatLocalDateTime(value: string | number | Date, seconds = false): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}${seconds ? ':' + pad2(d.getSeconds()) : ''}`;
}

export function formatLocalTime(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function localInputValue(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function parseLocalInput(value: string): string {
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) throw new Error('日期时间格式无效。');
  return new Date(ms).toISOString();
}
