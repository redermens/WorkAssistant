import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, FileText, LoaderCircle, Settings2, Sparkles } from 'lucide-react';
import type {
  ReportFormatPreset, ReportFormatSettings, ReportPeriodType, ReportPeriodView, ReportRecord, WorkAssistantApi,
} from '../../shared/types';
import { dateKey, formatLocalDateTime, formatLong, periodTypeLabel } from '../../shared/time';
import { DEFAULT_REPORT_FORMAT, formatName } from '../../shared/reporting';
import { ipcErrorMessage } from '../api';
import { Markdown } from '../components/Markdown';

interface Props {
  api: WorkAssistantApi;
  initialFormat: ReportFormatSettings;
}

export function ReportsPage({ api, initialFormat }: Props) {
  const [type, setType] = useState<ReportPeriodType>('week');
  const [period, setPeriod] = useState<ReportPeriodView | null>(null);
  const [report, setReport] = useState<ReportRecord | null>(null);
  const [format, setFormat] = useState<ReportFormatSettings>(initialFormat);
  const [showFormat, setShowFormat] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [exportMessage, setExportMessage] = useState('');

  const loadReport = async (p: ReportPeriodView) => setReport(await api.getReport(p.key));
  const loadCurrentPeriod = async (nextType: ReportPeriodType) => {
    setError(''); setReport(null);
    const p = await api.getReportPeriod(nextType, dateKey());
    setPeriod(p); await loadReport(p);
  };
  useEffect(() => { void loadCurrentPeriod(type); }, [type, api]);

  const changeType = (next: ReportPeriodType) => { if (!generating && next !== type) setType(next); };
  const shift = async (delta: number) => {
    if (!period || generating) return;
    setError('');
    const p = await api.shiftReportPeriod(type, period.startDate, delta);
    setPeriod(p); await loadReport(p); setExportMessage('');
  };
  const goCurrent = async () => {
    if (generating) return;
    const p = await api.getReportPeriod(type, dateKey());
    setPeriod(p); await loadReport(p); setExportMessage('');
  };
  const generate = async () => {
    if (!period || generating) return;
    setGenerating(true); setError(''); setExportMessage('');
    try {
      const result = await api.generateReport(period.key);
      if (result.error || !result.report) setError(result.error || 'DSH 没有返回可用的总结报告。');
      else setReport(result.report);
    } catch (e) { setError(ipcErrorMessage(e)); }
    finally { setGenerating(false); }
  };
  const copy = async () => {
    if (!report) return;
    try { await navigator.clipboard.writeText(report.content); setCopied(true); window.setTimeout(() => setCopied(false), 1600); }
    catch (e) { setError(ipcErrorMessage(e)); }
  };
  const exportReport = async () => {
    if (!report) return;
    try { const result = await api.exportReport(report.id); if (result.saved) setExportMessage(`报告已导出到：${result.path}`); }
    catch (e) { setError(ipcErrorMessage(e)); }
  };
  const typeLabel = periodTypeLabel(type);

  return (
    <div className="page reports-page">
      <header className="page-header">
        <div>
          <h1>日程总结</h1>
          <p className="page-subtitle">按周、月或季度调用 DSH，把已完成任务、实际交付和工作时长整理成报告</p>
        </div>
        <button className="btn secondary" onClick={() => setShowFormat(true)}><Settings2 size={15} />报告格式</button>
      </header>
      {error && <div className="inline-error">{error}</div>}
      <section className="card report-controls">
        <div className="segmented">
          {(['week', 'month', 'quarter'] as ReportPeriodType[]).map(t => (
            <button key={t} className={type === t ? 'active' : ''} disabled={generating} onClick={() => changeType(t)}>{periodTypeLabel(t)}</button>
          ))}
          <span className="flex-spacer" />
          <span className="muted-text">当前格式：{formatName(format)} · Agent：DSH</span>
        </div>
        <div className="period-row">
          <button className="icon-btn" aria-label="上一个周期" disabled={!period || generating} onClick={() => void shift(-1)}><ChevronLeft size={17} /></button>
          <strong className="period-label">{period?.label ?? '读取周期…'}</strong>
          <span className="period-range">{period?.rangeLabel}</span>
          <button className="icon-btn" aria-label="下一个周期" disabled={!period || generating || period.isCurrent} onClick={() => void shift(1)}><ChevronRight size={17} /></button>
          {period && !period.isCurrent && <button className="link-btn" disabled={generating} onClick={() => void goCurrent()}>回到本期</button>}
          <span className="flex-spacer" />
          <span className="muted-text">{type === 'week' ? '周一至周日' : type === 'month' ? '自然月' : '自然季度'} · 按本机时区</span>
        </div>
        <div className="report-action-row">
          <span className="muted-text"><Sparkles size={13} /> DSH 会收到本期计划快照与汇总工时，不发送按键或窗口内容。</span>
          <button className="btn primary" disabled={!period || generating} onClick={() => void generate()}>
            {generating ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
            {generating ? `正在调用 DSH 生成${typeLabel}…` : report ? '重新生成本期总结' : `生成${typeLabel}`}
          </button>
        </div>
      </section>

      <section className="card report-result">
        {generating ? (
          <div className="empty-center tall"><div className="empty-icon"><LoaderCircle size={26} className="spin" /></div><h3>DSH 正在分析本期计划与工时</h3><p>正在生成「{period?.label}」{typeLabel}。这可能需要数十秒到几分钟，请不要关闭应用。</p></div>
        ) : !report ? (
          <div className="empty-center tall">
            <div className="empty-icon"><FileText size={24} /></div>
            <h3>还没有{typeLabel}</h3>
            <p>点击“生成{typeLabel}”。DSH 会读取本期的已完成任务、未完成任务、工作目标、实际交付摘要与累计工作时长，再按你配置的格式生成报告。</p>
            <div className="empty-hint">当前格式：{formatName(format)} · 将使用 DSH</div>
            <button className="btn secondary" onClick={() => setShowFormat(true)}>查看或修改报告格式</button>
          </div>
        ) : (
          <>
            <div className="report-head">
              <div><h2>{typeLabel} · {report.periodLabel}</h2>
                <p>生成于 {formatLocalDateTime(report.generatedAt)} · DSH · {report.formatName} · 本期计时 {formatLong(report.workedSeconds)}</p></div>
              <div className="row-gap"><button className="btn secondary small" onClick={() => void copy()}><Copy size={13} />{copied ? '已复制' : '复制'}</button><button className="btn secondary small" onClick={() => void exportReport()}><Download size={13} />导出 Markdown</button></div>
            </div>
            {exportMessage && <div className="export-message">{exportMessage}</div>}
            <div className="report-markdown"><Markdown>{report.content}</Markdown></div>
          </>
        )}
      </section>
      {showFormat && <ReportFormatModal api={api} format={format} onClose={() => setShowFormat(false)} onSaved={(f) => { setFormat(f); setShowFormat(false); }} />}
    </div>
  );
}

function ReportFormatModal({ api, format, onClose, onSaved }: {
  api: WorkAssistantApi; format: ReportFormatSettings; onClose: () => void; onSaved: (format: ReportFormatSettings) => void;
}) {
  const [preset, setPreset] = useState<ReportFormatPreset>(format.preset || 'detailed');
  const [custom, setCustom] = useState(format.customInstruction || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (preset === 'custom' && !custom.trim()) { setError('自定义格式需要填写格式要求，例如希望出现的栏目、结构和语气。'); return; }
    setSaving(true); setError('');
    try { const next = { preset, customInstruction: custom.trim() }; await api.saveReportFormat(next); onSaved(next); }
    catch (e) { setError(ipcErrorMessage(e)); setSaving(false); }
  };
  const descriptions = {
    concise: ['简洁要点', '200 字以内的要点版：已完成任务、关键交付、风险与下一步，适合快速浏览。'],
    detailed: ['详细复盘', '分节呈现本期概览、已完成任务、进行中与逾期、下期建议，包含交付结果与完成时间。'],
    custom: ['自定义格式', '用自己的话告诉 DSH 报告要包含哪些栏目、使用什么结构和语气。'],
  } as const;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal format-modal" role="dialog" aria-modal="true" aria-label="报告格式">
        <div className="modal-head"><div><h2>报告格式</h2><p>定义周报、月报和季报的呈现方式；修改只影响之后生成的总结</p></div><button className="icon-btn" onClick={onClose} aria-label="关闭">×</button></div>
        <div className="modal-body">
          {error && <div className="inline-error">{error}</div>}
          {(['concise', 'detailed', 'custom'] as ReportFormatPreset[]).map(p => (
            <button key={p} type="button" className={`format-choice ${preset === p ? 'selected' : ''}`} onClick={() => setPreset(p)}>
              <span className="radio-ring"><i /></span><div><strong>{descriptions[p][0]}</strong><small>{descriptions[p][1]}</small></div>
            </button>
          ))}
          {preset === 'custom' && <label className="field"><span>自定义格式要求</span><small>例如：使用 Markdown 表格对比计划与实际交付；分为“成果、证据、风险、下一步”，控制在 400 字以内。</small>
            <textarea className="input textarea" rows={5} maxLength={4000} value={custom} onChange={e => setCustom(e.target.value)} placeholder="描述你希望 DSH 输出的栏目、顺序、语气和长度…" /></label>}
          <div className="soft-hint">格式只改变最终文字的呈现方式；DSH 始终接收同一份本机计划与汇总工时快照。</div>
        </div>
        <div className="modal-foot"><span className="muted-text">只影响之后生成的报告</span><div className="row-gap"><button className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={saving} onClick={() => void save()}>{saving ? '保存中…' : '保存格式'}</button></div></div>
      </div>
    </div>
  );
}
