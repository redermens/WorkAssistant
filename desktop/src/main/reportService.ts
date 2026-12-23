import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AppDatabase } from './database';
import type { AppSettings, ReportFormatSettings, ReportPeriodType, ReportPeriodView, ReportRecord } from '../shared/types';
import { currentPeriod, dateKey, periodFor, shiftPeriod } from '../shared/time';
import { DEFAULT_REPORT_FORMAT, buildReportPrompt, formatInstruction, formatName } from '../shared/reporting';
import { totalOverlap } from '../shared/domain';
import { runDsh, type DshRunInput, type DshRunResult } from './dshRunner';

export type ReportExecutor = (input: DshRunInput) => Promise<DshRunResult>;

export class ReportService {
  private generating = new Set<string>();
  private autoAttempted = new Set<string>();

  constructor(
    private readonly db: AppDatabase,
    private readonly dataDir: string,
    private readonly getSettings: () => AppSettings,
    private readonly executor: ReportExecutor = runDsh,
  ) {}

  getFormat(): ReportFormatSettings {
    const stored = this.db.getSettings().reportFormat as Partial<ReportFormatSettings> | undefined;
    const format: ReportFormatSettings = {
      preset: stored?.preset === 'concise' || stored?.preset === 'detailed' || stored?.preset === 'custom' ? stored.preset : DEFAULT_REPORT_FORMAT.preset,
      customInstruction: typeof stored?.customInstruction === 'string' ? stored.customInstruction : '',
    };
    if (format.preset === 'custom' && !format.customInstruction.trim()) format.preset = 'detailed';
    return format;
  }

  saveFormat(settings: ReportFormatSettings): void {
    const preset = settings.preset === 'concise' || settings.preset === 'detailed' || settings.preset === 'custom' ? settings.preset : 'detailed';
    const customInstruction = (settings.customInstruction || '').trim();
    if (preset === 'custom' && !customInstruction) throw new Error('自定义格式需要填写格式要求。');
    this.db.setSetting('reportFormat', { preset, customInstruction });
  }

  getPeriod(type: ReportPeriodType, anchorDate: string, now = Date.now()): ReportPeriodView {
    return periodFor(type, anchorDate, now);
  }

  shift(view: ReportPeriodView, delta: number, now = Date.now()): ReportPeriodView {
    return shiftPeriod(view, delta, now);
  }

  getReport(periodKey: string): ReportRecord | null {
    return this.db.getReport(periodKey) ?? null;
  }

  getWorkedSeconds(period: ReportPeriodView): number {
    const start = Date.parse(period.startUtc);
    const end = Date.parse(period.endUtc);
    return Math.floor(totalOverlap(this.db.intervalsForPeriod(start, end), start, end) / 1000);
  }

  async generateReport(period: ReportPeriodView): Promise<{ report?: ReportRecord; error?: string }> {
    if (this.generating.has(period.key)) return { error: '这个周期正在生成报告，请稍候。' };
    this.generating.add(period.key);
    try {
      const settings = this.getSettings();
      const format = this.getFormat();
      const workedSeconds = this.getWorkedSeconds(period);
      const prompt = buildReportPrompt({ period, workedSeconds, plans: this.db.listPlans(), format });
      const cwd = join(this.dataDir, 'agent-runs', 'reports', `${period.key.replace(/[^a-z0-9-]/gi, '-')}-${Date.now()}`);
      mkdirSync(cwd, { recursive: true });
      const result = await this.executor({
        command: settings.dshCommand, profile: settings.dshProfile, prompt, cwd,
        timeoutMs: settings.dshTimeoutSeconds * 1000,
      });
      if (!result.success) return { error: result.error };
      const record: ReportRecord = {
        id: period.key,
        periodType: period.type,
        periodStart: period.startDate,
        periodEndExclusive: period.endDateExclusive,
        periodLabel: period.label,
        periodRangeLabel: period.rangeLabel,
        content: result.output.trim(),
        workedSeconds,
        formatName: formatName(format),
        generatedAt: new Date().toISOString(),
      };
      this.db.saveReport(record);
      return { report: record };
    } catch (e: any) {
      return { error: e?.message || String(e) };
    } finally {
      this.generating.delete(period.key);
    }
  }

  /**
   * Generates the just-finished period for each enabled type, during the first
   * 24 hours after its boundary. Each key is attempted at most once per session.
   */
  async runAutoReports(now = Date.now()): Promise<Array<{ key: string; ok: boolean; error?: string }>> {
    const settings = this.getSettings();
    const jobs: Array<{ enabled: boolean; type: ReportPeriodType }> = [
      { enabled: settings.autoWeekReport, type: 'week' },
      { enabled: settings.autoMonthReport, type: 'month' },
      { enabled: settings.autoQuarterReport, type: 'quarter' },
    ];
    const results: Array<{ key: string; ok: boolean; error?: string }> = [];
    for (const job of jobs) {
      if (!job.enabled) continue;
      const current = currentPeriod(job.type, now);
      const previous = shiftPeriod(current, -1, now);
      const endMs = Date.parse(previous.endUtc);
      const age = now - endMs;
      if (age < 0 || age > 24 * 60 * 60 * 1000) continue;
      if (this.db.getReport(previous.key) || this.autoAttempted.has(previous.key)) continue;
      this.autoAttempted.add(previous.key);
      const outcome = await this.generateReport(previous);
      results.push({ key: previous.key, ok: !!outcome.report, error: outcome.error });
    }
    return results;
  }
}
