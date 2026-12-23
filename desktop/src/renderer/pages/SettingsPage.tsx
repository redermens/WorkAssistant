import { useEffect, useState } from 'react';
import { BellRing, Bot, Clock3, DownloadCloud, RefreshCw, Save, ShieldCheck, TimerReset } from 'lucide-react';
import type { AppBootstrap, AppSettings, UpdateStatus, WorkAssistantApi } from '../../shared/types';
import { ipcErrorMessage } from '../api';

interface Props {
  api: WorkAssistantApi;
  bootstrap: AppBootstrap;
  onRefresh: (bootstrap: AppBootstrap) => void;
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
}

function withOption(options: number[], value: number): number[] {
  return options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
}

export function SettingsPage({ api, bootstrap, onRefresh }: Props) {
  const [form, setForm] = useState<AppSettings>(bootstrap.settings);
  const [dsh, setDsh] = useState(bootstrap.dsh);
  const [update, setUpdate] = useState<UpdateStatus>(bootstrap.update);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setForm(bootstrap.settings); setDsh(bootstrap.dsh); setUpdate(bootstrap.update); }, [bootstrap]);
  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => setForm(prev => ({ ...prev, [key]: value }));

  const apply = async (next: AppSettings = form): Promise<AppBootstrap | null> => {
    setSaving(true); setError('');
    try {
      const b = await api.updateSettings(next);
      setForm(b.settings); onRefresh(b); setDsh(b.dsh); setUpdate(b.update);
      return b;
    } catch (e) { setError(ipcErrorMessage(e)); return null; }
    finally { setSaving(false); }
  };
  const save = async () => { const b = await apply(); if (b) { setMessage('设置已保存。'); window.setTimeout(() => setMessage(''), 2400); } };
  const preview = async () => { const b = await apply(); if (b) { try { await api.previewReminder(); } catch (e) { setError(ipcErrorMessage(e)); } } };
  const probe = async () => {
    const b = await apply(); if (!b) return;
    setProbing(true); setError('');
    try { const result = await api.checkDsh(); setDsh(result); onRefresh({ ...b, dsh: result }); }
    catch (e) { setError(ipcErrorMessage(e)); }
    finally { setProbing(false); }
  };
  const checkUpdate = async () => {
    const b = await apply(); if (!b) return;
    setCheckingUpdate(true); setError('');
    try { const status = await api.checkForUpdates(); setUpdate(status); onRefresh({ ...b, update: status }); }
    catch (e) { setError(ipcErrorMessage(e)); }
    finally { setCheckingUpdate(false); }
  };
  const install = async () => { try { await api.installUpdate(); } catch (e) { setError(ipcErrorMessage(e)); } };

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div><h1>设置</h1><p className="page-subtitle">计时口径、长时工作提醒、DSH 执行器、自动总结与更新</p></div>
        <button className="btn primary" disabled={saving} onClick={() => void save()}><Save size={15} />{saving ? '保存中…' : '保存设置'}</button>
      </header>
      {error && <div className="inline-error">{error}</div>}
      {message && <div className="inline-success"><ShieldCheck size={15} />{message}</div>}
      <div className="settings-grid">
        <section className="card settings-card">
          <div className="settings-card-title"><Clock3 size={17} /><div><h2>计时口径</h2><p>默认按电脑唤醒运行计时；也可以只在真正使用电脑时计时</p></div></div>
          <div className="setting-row"><div><strong>仅在使用电脑时计时</strong><small>开启后，锁屏或键鼠空闲超过阈值时暂停；电脑睡眠始终不计时。</small></div><Toggle checked={form.idlePauseEnabled} onChange={v => set('idlePauseEnabled', v)} /></div>
          <div className={`setting-row ${form.idlePauseEnabled ? '' : 'disabled'}`}><div><strong>空闲判定阈值</strong><small>超过这段时间没有键盘或鼠标输入，视为暂时离开。</small></div>
            <select className="input compact" disabled={!form.idlePauseEnabled} value={form.idleThresholdMinutes} onChange={e => set('idleThresholdMinutes', Number(e.target.value))}>
              {withOption([1, 3, 5, 10, 15, 30], form.idleThresholdMinutes).map(n => <option key={n} value={n}>{n} 分钟</option>)}
            </select></div>
          <div className="settings-note">当前：{form.idlePauseEnabled ? '仅在使用电脑时计时' : '电脑运行即计时（默认）'}</div>
        </section>

        <section className="card settings-card">
          <div className="settings-card-title"><BellRing size={17} /><div><h2>长时工作提醒</h2><p>连续工作达到间隔后弹出置顶休息提醒</p></div></div>
          <div className="setting-row"><div><strong>连续工作后弹窗提醒</strong><small>暂停、离开工作时段、锁屏/空闲或电脑休眠后重新计算连续时长。</small></div><Toggle checked={form.workReminderEnabled} onChange={v => set('workReminderEnabled', v)} /></div>
          <div className={`setting-row ${form.workReminderEnabled ? '' : 'disabled'}`}><div><strong>提醒间隔</strong><small>连续工作达到这个时长后弹出提醒。</small></div>
            <select className="input compact" disabled={!form.workReminderEnabled} value={form.workReminderIntervalMinutes} onChange={e => set('workReminderIntervalMinutes', Number(e.target.value))}>
              {withOption([25, 45, 60, 90, 120], form.workReminderIntervalMinutes).map(n => <option key={n} value={n}>{n} 分钟</option>)}
            </select></div>
          <div className={`setting-row ${form.workReminderEnabled ? '' : 'disabled'}`}><div><strong>稍后提醒</strong><small>选择“稍后提醒”后，再连续工作多久重新弹出。</small></div>
            <select className="input compact" disabled={!form.workReminderEnabled} value={form.workReminderSnoozeMinutes} onChange={e => set('workReminderSnoozeMinutes', Number(e.target.value))}>
              {withOption([5, 10, 15, 30], form.workReminderSnoozeMinutes).map(n => <option key={n} value={n}>{n} 分钟</option>)}
            </select></div>
          <div className="row-end"><button className="btn secondary small" onClick={() => void preview()}><BellRing size={13} />保存并试弹提醒</button></div>
        </section>

        <section className="card settings-card">
          <div className="settings-card-title"><Bot size={17} /><div><h2>DSH 执行器</h2><p>第一版使用本机 DSH CLI 的 headless 模式；API / 登录由 DSH 自己配置</p></div></div>
          <label className="field"><span>DSH 命令</span><small>可直接写 <code>dsh</code>，或指向 <code>dsh.cmd</code> / 可执行文件的绝对路径。</small><input className="input mono" value={form.dshCommand} onChange={e => set('dshCommand', e.target.value)} /></label>
          <div className="form-grid"><label className="field"><span>DSH profile</span><input className="input mono" value={form.dshProfile} onChange={e => set('dshProfile', e.target.value)} /></label>
            <label className="field"><span>单次超时（秒）</span><input className="input" type="number" min={30} max={3600} value={form.dshTimeoutSeconds} onChange={e => set('dshTimeoutSeconds', Number(e.target.value))} /></label></div>
          <div className="row-between"><div className={`probe-result ${dsh.ok ? 'ok' : 'bad'}`}>{dsh.ok ? `已找到：${dsh.command} · ${dsh.version || 'DSH'}` : dsh.error || '尚未检测'}</div>
            <button className="btn secondary small" disabled={probing || saving} onClick={() => void probe()}><RefreshCw size={13} className={probing ? 'spin' : ''} />{probing ? '检测中…' : '保存并检测 DSH'}</button></div>
          <div className="settings-note">工作助手不保存 LLM API Key；DSH 会读取你自己的配置。工作流通过 <code>dsh --profile {form.dshProfile || 'headless'} "读取 request.md 的短指令"</code> 调用，完整提示词写入运行目录。</div>
        </section>

        <section className="card settings-card">
          <div className="settings-card-title"><TimerReset size={17} /><div><h2>后台与自动总结</h2><p>窗口关闭到托盘后计时、工作流与提醒继续运行</p></div></div>
          <div className="setting-row"><div><strong>关闭窗口时最小化到托盘</strong><small>托盘右键菜单选择“退出工作助手”才会完全退出。</small></div><Toggle checked={form.minimizeToTray} onChange={v => set('minimizeToTray', v)} /></div>
          <div className="setting-row"><div><strong>开机时自动启动</strong><small>登录 Windows 后以 <code>--hidden</code> 启动并进入系统托盘（安装包版本生效）。</small></div><Toggle checked={form.autoStart} onChange={v => set('autoStart', v)} /></div>
          <div className="divider" />
          <div className="hotkeys-title">自动生成上期总结（在周期结束后的 24 小时内尝试一次）</div>
          <div className="auto-report-options">
            <label><input type="checkbox" checked={form.autoWeekReport} onChange={e => set('autoWeekReport', e.target.checked)} />每周一自动生成周报</label>
            <label><input type="checkbox" checked={form.autoMonthReport} onChange={e => set('autoMonthReport', e.target.checked)} />每月 1 日自动生成月报</label>
            <label><input type="checkbox" checked={form.autoQuarterReport} onChange={e => set('autoQuarterReport', e.target.checked)} />每季度首日自动生成季报</label>
          </div>
          <div className="settings-note">自动总结同样通过本机 DSH 调用。错过时间后，若仍在 24 小时内，应用会在下次启动或检查时补跑。</div>
        </section>

        <section className="card settings-card wide">
          <div className="settings-card-title"><DownloadCloud size={17} /><div><h2>应用更新</h2><p>安装版支持 electron-updater；填写内网或静态 HTTPS 更新源，数据不会上传</p></div></div>
          <div className="update-grid">
            <label className="field"><span>更新源地址（generic）</span><small>例如 <code>https://intranet.example/updates/workassistant/win/</code>。留空则禁用在线检查。</small>
              <input className="input mono" value={form.updateFeedUrl} onChange={e => set('updateFeedUrl', e.target.value)} placeholder="https://…/workassistant/win/" /></label>
            <div className="update-side">
              <div className="setting-row"><div><strong>启动时自动检查更新</strong><small>仅安装版且配置了更新源时生效。</small></div><Toggle checked={form.autoCheckUpdates} onChange={v => set('autoCheckUpdates', v)} /></div>
              <div className="row-gap"><button className="btn secondary" disabled={checkingUpdate || saving} onClick={() => void checkUpdate()}><RefreshCw size={14} className={checkingUpdate ? 'spin' : ''} />{checkingUpdate ? '检查中…' : '保存并检查更新'}</button>
                {update.downloaded && <button className="btn primary" onClick={() => void install()}><DownloadCloud size={14} />重启并安装更新</button>}</div>
            </div>
          </div>
          <div className={`update-status ${update.downloaded ? 'ready' : ''}`}>{update.message}</div>
          <div className="settings-note">当前版本 {bootstrap.version} · 数据目录 <code>{bootstrap.dataDirectory}</code>。安装包使用 NSIS 每用户安装，可选择目录；正式分发前需代码签名。</div>
        </section>
      </div>
      <div className="settings-footer"><ShieldCheck size={14} />所有设置与数据只保存在本机 · 仅生成总结 / 执行工作时调用你配置的 DSH 及其模型服务</div>
    </div>
  );
}
