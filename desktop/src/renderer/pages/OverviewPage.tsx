import { Clock3, Pause, Play, TrendingUp, CalendarRange, Trophy } from 'lucide-react';
import type { DashboardData } from '../../shared/types';
import { formatClock, formatLong, formatShort } from '../../shared/time';

interface Props {
  dashboard: DashboardData | null;
  onTogglePause: () => void;
  busy?: boolean;
}

export function OverviewPage({ dashboard, onTogglePause, busy }: Props) {
  if (!dashboard) {
    return <div className="page"><div className="card loading-card">正在读取本机计时数据…</div></div>;
  }
  const maxSeconds = Math.max(1, ...dashboard.recentDays.map(d => d.seconds));
  const tone = dashboard.statusTone;
  const remainingMinutes = dashboard.reminderCountdownSeconds !== null
    ? Math.max(0, Math.ceil(dashboard.reminderCountdownSeconds / 60))
    : null;
  return (
    <div className="page overview-page">
      <header className="page-header">
        <div>
          <h1>时间概览</h1>
          <p className="page-subtitle">自动记录电脑在每个工作日内的运行时间</p>
        </div>
        <div className={`status-pill tone-${tone}`}><span className="status-dot" />{dashboard.statusText}</div>
      </header>

      <section className="card hero-card">
        <div className="hero-main">
          <div className="hero-label">本工作日工作时长 <span className="dot-separator">·</span> {dashboard.displayedLabel}</div>
          <div className="hero-time" aria-label="本工作日工作时长">{formatClock(dashboard.totalSeconds)}</div>
          <div className="hero-status">
            <span className={`status-dot tone-${tone}`} />
            <span>{dashboard.statusDetail}</span>
            {remainingMinutes !== null && dashboard.statusTone === 'running' && (
              <span className="reminder-hint"><Clock3 size={13} /> 下次休息提醒约 {remainingMinutes} 分钟后</span>
            )}
          </div>
          <button className={`pause-button ${dashboard.manualPaused ? 'is-paused' : ''}`} onClick={onTogglePause} disabled={busy}>
            {dashboard.manualPaused ? <Play size={14} fill="currentColor" /> : <Pause size={14} fill="currentColor" />}
            {dashboard.manualPaused ? '继续计时' : '暂停计时'}
          </button>
        </div>
        <div className="hero-side">
          <div className="hero-side-label">工作日计时时段</div>
          <div className="hero-window">06:00 — 次日 02:00</div>
          <div className="policy-pill"><span className="mini-dot" />{dashboard.policyText}</div>
          <div className="window-progress"><div style={{ width: `${Math.round(dashboard.windowProgress * 100)}%` }} /></div>
          <div className="progress-meta"><span>时段进度</span><span>{dashboard.windowProgressText}</span></div>
        </div>
      </section>

      <div className="stats-grid">
        <div className="card stat-card">
          <div className="stat-icon soft-teal"><CalendarRange size={17} /></div>
          <div>
            <div className="stat-label">近 7 个工作日</div>
            <div className="stat-value">{formatLong(dashboard.sevenDaySeconds)}</div>
            <div className="stat-caption">{dashboard.recentDays[0].date.slice(5).replace('-', '/')} — {dashboard.recentDays[6].date.slice(5).replace('-', '/')}</div>
          </div>
        </div>
        <div className="card stat-card">
          <div className="stat-icon soft-amber"><TrendingUp size={17} /></div>
          <div>
            <div className="stat-label">日均时长</div>
            <div className="stat-value">{formatLong(dashboard.averageSeconds)}</div>
            <div className="stat-caption">按 7 个工作日计算</div>
          </div>
        </div>
        <div className="card stat-card">
          <div className="stat-icon soft-orange"><Trophy size={17} /></div>
          <div>
            <div className="stat-label">最长工作日</div>
            <div className="stat-value">{dashboard.bestDay ? formatLong(dashboard.bestDay.seconds) : '暂无记录'}</div>
            <div className="stat-caption">{dashboard.bestDay ? `${Number(dashboard.bestDay.date.slice(5, 7))}月${Number(dashboard.bestDay.date.slice(8, 10))}日 · ${dashboard.bestDay.weekday}` : '完成任务后会显示在这里'}</div>
          </div>
        </div>
      </div>

      <section className="card chart-card">
        <div className="card-heading">
          <div className="heading-left"><h2>最近 7 个工作日</h2><span className="mini-tag teal">每日时长</span></div>
          <span className="muted-text">深色柱为当前工作日</span>
        </div>
        <div className="chart">
          {dashboard.recentDays.map((day) => {
            const height = day.seconds > 0 ? Math.max(8, (day.seconds / maxSeconds) * 120) : 4;
            return (
              <div className="chart-column" key={day.date} title={`${day.date} ${day.weekday} ${formatLong(day.seconds)}`}>
                <div className="chart-value">{formatShort(day.seconds)}</div>
                <div className={`chart-bar ${day.isCurrent ? 'current' : ''}`} style={{ height }} />
                <div className="chart-weekday">{day.weekday}</div>
                <div className="chart-date">{day.date.slice(5).replace('-', '/')}</div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
