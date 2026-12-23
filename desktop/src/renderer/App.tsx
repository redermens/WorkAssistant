import { useEffect, useMemo, useState } from 'react';
import {
  BellRing, CalendarDays, Clock3, FileText, ListChecks, Pause, Play, Settings, ShieldCheck,
} from 'lucide-react';
import type { AppBootstrap, DashboardData, WorkAssistantApi } from '../shared/types';
import { getApi, ipcErrorMessage } from './api';
import { OverviewPage } from './pages/OverviewPage';
import { PlansPage } from './pages/PlansPage';
import { WorkRunsPage } from './pages/WorkRunsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';

type PageKey = 'overview' | 'plans' | 'runs' | 'reports' | 'settings';

const NAV: Array<{ key: PageKey; label: string; icon: typeof Clock3 }> = [
  { key: 'overview', label: '时间概览', icon: Clock3 },
  { key: 'plans', label: '工作计划', icon: CalendarDays },
  { key: 'runs', label: '工作执行', icon: ListChecks },
  { key: 'reports', label: '日程总结', icon: FileText },
];

export default function App() {
  const api = useMemo(() => getApi(), []);
  const [boot, setBoot] = useState<AppBootstrap | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [page, setPage] = useState<PageKey>(() => {
    const value = new URLSearchParams(window.location.search).get('page');
    return value && ['overview', 'plans', 'runs', 'reports', 'settings'].includes(value) ? value as PageKey : 'overview';
  });
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pauseBusy, setPauseBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getBootstrap().then(b => { if (!cancelled) setBoot(b); }).catch(e => setError(ipcErrorMessage(e)));
    return () => { cancelled = true; };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => api.dashboard().then(d => { if (!cancelled) setDashboard(d); }).catch(e => { if (!cancelled) setError(ipcErrorMessage(e)); });
    void refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [api]);

  const refreshBootstrap = async () => {
    try { setBoot(await api.getBootstrap()); } catch (e) { setError(ipcErrorMessage(e)); }
  };
  const togglePause = async () => {
    setPauseBusy(true);
    try {
      await api.togglePause();
      setDashboard(await api.dashboard());
    } catch (e) { setError(ipcErrorMessage(e)); }
    finally { setPauseBusy(false); }
  };
  const startWorkAndOpen = (runId: string) => { setSelectedRunId(runId); setPage('runs'); };

  if (!boot) {
    return (
      <div className="boot-screen">
        <div className="brand-mark">时</div>
        <h1>工作助手</h1>
        <p>{error || '正在读取本机数据…'}</p>
      </div>
    );
  }
  const statusTone = dashboard?.statusTone ?? 'rest';
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">时</div>
          <div><strong>工作助手</strong><span>WORK ASSISTANT</span></div>
        </div>
        <div className="sidebar-section-label">工作台</div>
        <nav className="nav">
          {NAV.map(item => {
            const Icon = item.icon;
            return (
              <button key={item.key} className={`nav-item ${page === item.key ? 'active' : ''}`} onClick={() => setPage(item.key)}>
                <Icon size={16} strokeWidth={2} /><span>{item.label}</span>
                {page === item.key && <i className="nav-dot" />}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-rule" />
        <nav className="nav secondary">
          <button className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => { setPage('settings'); void refreshBootstrap(); }}>
            <Settings size={16} /><span>设置</span>{page === 'settings' && <i className="nav-dot" />}
          </button>
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-status-card">
          <div className="sidebar-status-title"><span className={`status-dot tone-${statusTone}`} /><strong>{dashboard?.statusText ?? '—'}</strong></div>
          <div className="sidebar-status-detail">{dashboard?.policyText ?? '正在读取策略'}</div>
          <button className="sidebar-pause" disabled={pauseBusy} onClick={() => void togglePause()}>
            {dashboard?.manualPaused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />}
            {dashboard?.manualPaused ? '继续计时' : '暂停计时'}
          </button>
        </div>
        <div className="sidebar-foot"><ShieldCheck size={12} />数据仅保存在本机</div>
      </aside>
      <main className="main">
        <div className="top-drag" />
        {error && <div className="global-error" onClick={() => setError('')}>{error}<span>×</span></div>}
        {page === 'overview' && <OverviewPage dashboard={dashboard} onTogglePause={() => void togglePause()} busy={pauseBusy} />}
        {page === 'plans' && <PlansPage api={api} onStarted={startWorkAndOpen} />}
        {page === 'runs' && <WorkRunsPage api={api} selectedRunId={selectedRunId} onSelect={setSelectedRunId} />}
        {page === 'reports' && <ReportsPage api={api} initialFormat={boot.reportFormat} />}
        {page === 'settings' && <SettingsPage api={api} bootstrap={boot} onRefresh={setBoot} />}
      </main>
    </div>
  );
}
