import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CirclePlus, GitBranch, Pencil, Play, Trash2 } from 'lucide-react';
import type { GitRepoInfo, PlanStatus, PlanType, Urgency, WorkAssistantApi, WorkPlan, WorkPlanInput } from '../../shared/types';
import { PLAN_STATUS_META, URGENCY_META, planTypeLabel, validationErrorForPlan } from '../../shared/domain';
import {
  addDaysKey, addMonthsKey, dateKey, formatLocalDateTime, formatLocalTime, localInputValue, parseDateKey, parseLocalInput,
  weekdayName,
} from '../../shared/time';
import { ipcErrorMessage } from '../api';

interface Props {
  api: WorkAssistantApi;
  onStarted: (runId: string) => void;
}

export function PlansPage({ api, onStarted }: Props) {
  const [plans, setPlans] = useState<WorkPlan[]>([]);
  const [today, setToday] = useState(dateKey());
  const [selectedDate, setSelectedDate] = useState(dateKey());
  const [monthAnchor, setMonthAnchor] = useState(() => `${dateKey().slice(0, 7)}-01`);
  const [editorPlan, setEditorPlan] = useState<WorkPlan | 'new' | null>(null);
  const [startPlan, setStartPlan] = useState<WorkPlan | null>(null);
  const [error, setError] = useState('');

  const reload = async () => {
    try {
      const list = await api.listPlans();
      setPlans(list);
      setToday(dateKey());
    } catch (e) { setError(ipcErrorMessage(e)); }
  };
  useEffect(() => { void reload(); }, [api]);

  const byDate = useMemo(() => {
    const map = new Map<string, WorkPlan[]>();
    for (const p of plans) {
      const key = dateKey(Date.parse(p.startAt));
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    return map;
  }, [plans]);

  const first = parseDateKey(monthAnchor);
  const year = first.getFullYear();
  const month = first.getMonth();
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const gridStart = new Date(year, month, 1 - offset);
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    return dateKey(d.getTime());
  });
  const selectedPlans = (byDate.get(selectedDate) ?? []).slice().sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const isThisMonth = monthAnchor === `${today.slice(0, 7)}-01`;

  const goMonth = (delta: number) => {
    const next = addMonthsKey(monthAnchor, delta);
    setMonthAnchor(next);
    const nowMonth = next === `${today.slice(0, 7)}-01`;
    setSelectedDate(nowMonth ? today : next);
  };
  const goToday = () => {
    const now = dateKey();
    setToday(now);
    setSelectedDate(now);
    setMonthAnchor(`${now.slice(0, 7)}-01`);
  };
  const selectDay = (key: string) => {
    setSelectedDate(key);
    if (key.slice(0, 7) !== monthAnchor.slice(0, 7)) setMonthAnchor(`${key.slice(0, 7)}-01`);
  };

  const toggleComplete = async (plan: WorkPlan) => {
    setError('');
    try {
      await api.setPlanCompleted(plan.id, plan.status !== 'completed');
      await reload();
    } catch (e) { setError(ipcErrorMessage(e)); }
  };

  const removePlan = async (plan: WorkPlan) => {
    if (!window.confirm(`确定删除工作计划“${plan.title}”吗？\n\n删除后无法恢复；已经生成的总结报告不会自动改变。`)) return;
    setError('');
    try {
      await api.deletePlan(plan.id);
      await reload();
    } catch (e) { setError(ipcErrorMessage(e)); }
  };

  const refreshAndSelectDate = async (date: string) => {
    await reload();
    setSelectedDate(date);
    setMonthAnchor(`${date.slice(0, 7)}-01`);
  };

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>工作计划</h1>
          <p className="page-subtitle">用日历安排工作，按紧急程度着色；启动后由 DSH 先澄清、再执行</p>
        </div>
        <button className="btn primary" onClick={() => setEditorPlan('new')}><CirclePlus size={16} />新建计划</button>
      </header>
      {error && <div className="inline-error">{error}</div>}
      <div className="plans-layout">
        <section className="card calendar-card">
          <div className="calendar-top">
            <h2>{year} 年 {month + 1} 月</h2>
            <div className="calendar-nav">
              {!isThisMonth && <button className="link-btn" onClick={goToday}>回到本月</button>}
              <button className="icon-btn" aria-label="上个月" onClick={() => goMonth(-1)}><ChevronLeft size={17} /></button>
              <button className="icon-btn" aria-label="下个月" onClick={() => goMonth(1)}><ChevronRight size={17} /></button>
            </div>
          </div>
          <div className="weekdays">{['一', '二', '三', '四', '五', '六', '日'].map(d => <div key={d}>{d}</div>)}</div>
          <div className="calendar-grid">
            {days.map((key) => {
              const dayPlans = (byDate.get(key) ?? []).slice().sort((a, b) => {
                const doneA = a.status === 'completed' || a.status === 'cancelled' ? 1 : 0;
                const doneB = b.status === 'completed' || b.status === 'cancelled' ? 1 : 0;
                return doneA - doneB || urgencyRank(b.urgency) - urgencyRank(a.urgency) || Date.parse(a.startAt) - Date.parse(b.startAt);
              });
              const chips = dayPlans.slice(0, 2);
              const classes = ['day-cell'];
              if (key.slice(0, 7) !== monthAnchor.slice(0, 7)) classes.push('outside');
              if (key === today) classes.push('today');
              if (key === selectedDate) classes.push('selected');
              return (
                <button type="button" key={key} className={classes.join(' ')} onClick={() => selectDay(key)}
                  aria-label={`${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日，${dayPlans.length} 项计划`}>
                  <div className="day-number"><span>{Number(key.slice(8, 10))}</span>{key === today && <em>今</em>}</div>
                  <div className="day-chips">
                    {chips.map(p => (
                      <div key={p.id} className={`plan-chip ${p.status === 'completed' ? 'done' : ''} ${p.status === 'cancelled' ? 'cancelled' : ''}`}
                        style={{ ['--u-color' as any]: URGENCY_META[p.urgency].color, ['--u-soft' as any]: URGENCY_META[p.urgency].soft }}>
                        {p.title}
                      </div>
                    ))}
                    {dayPlans.length > 2 && <span className="more-plans">+ {dayPlans.length - 2} 项</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <aside className="card day-panel">
          <div className="day-panel-head">
            <h2>{Number(selectedDate.slice(5, 7))}月{Number(selectedDate.slice(8, 10))}日 · {weekdayName(selectedDate)}</h2>
            <span className="muted-text">{selectedPlans.length} 项计划</span>
          </div>
          {selectedPlans.length === 0 ? (
            <div className="empty-small">
              <div className="empty-icon"><CalendarDays size={22} /></div>
              <strong>这一天还没有计划</strong>
              <p>点击右上角“新建计划”，把目标、截止时间和交付结果记下来。</p>
            </div>
          ) : (
            <div className="plan-list">
              {selectedPlans.map(plan => (
                <PlanCard key={plan.id} plan={plan} now={Date.now()} onStart={() => setStartPlan(plan)}
                  onToggle={() => void toggleComplete(plan)} onEdit={() => setEditorPlan(plan)} onDelete={() => void removePlan(plan)} />
              ))}
            </div>
          )}
        </aside>
      </div>

      {editorPlan && (
        <PlanEditor api={api} plan={editorPlan === 'new' ? null : editorPlan} defaultDate={selectedDate}
          onClose={() => setEditorPlan(null)}
          onSaved={async (saved) => { setEditorPlan(null); await refreshAndSelectDate(dateKey(Date.parse(saved.startAt))); }} />
      )}
      {startPlan && (
        <StartWorkDialog api={api} plan={startPlan} onClose={() => setStartPlan(null)}
          onStarted={(runId) => { setStartPlan(null); onStarted(runId); }} />
      )}
    </div>
  );
}

function urgencyRank(u: Urgency): number {
  return { low: 0, medium: 1, high: 2, critical: 3 }[u];
}

function PlanCard({ plan, now, onStart, onToggle, onEdit, onDelete }: {
  plan: WorkPlan; now: number; onStart: () => void; onToggle: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const u = URGENCY_META[plan.urgency];
  const s = PLAN_STATUS_META[plan.status];
  const overdue = plan.status !== 'completed' && plan.status !== 'cancelled' && Date.parse(plan.deadlineAt) < now;
  return (
    <article className="plan-card" style={{ ['--u-color' as any]: u.color, ['--u-soft' as any]: u.soft }}>
      <div className="plan-badges">
        <span className="badge urgency"><i />{u.label}</span>
        <span className="badge" style={{ color: s.color, background: s.soft }}>{s.label}</span>
        <span className={`badge ${plan.planType === 'workspace' ? 'workspace' : 'admin'}`}>{plan.planType === 'workspace' ? <GitBranch size={11} /> : null}{planTypeLabel(plan.planType)}</span>
        <span className="flex-spacer" />
        {overdue && <span className="overdue">已逾期</span>}
      </div>
      <h3>{plan.title}</h3>
      <div className="plan-time">开始 {formatLocalDateTime(plan.startAt)}</div>
      <div className="plan-time">截止 {formatLocalDateTime(plan.deadlineAt)}</div>
      {plan.planType === 'workspace' && plan.workspaceRoot && <div className="plan-workspace" title={plan.workspaceRoot}><GitBranch size={11} />{plan.workspaceRoot}</div>}
      {plan.objective && <div className="plan-block"><label>工作目标</label><p>{plan.objective}</p></div>}
      {plan.deliverable && <div className="plan-block"><label>交付结果</label><p>{plan.deliverable}</p></div>}
      {plan.actualDeliverable && <div className="plan-block actual"><label>验收交付</label><p>{plan.actualDeliverable}</p></div>}
      <div className="plan-actions">
        {plan.status !== 'completed' && plan.status !== 'cancelled' && (
          <button className="link-btn primary-link" onClick={onStart}><Play size={12} fill="currentColor" />启动工作</button>
        )}
        <button className="link-btn" onClick={onToggle}>{plan.status === 'completed' ? '恢复待办' : '标记完成'}</button>
        <button className="link-btn" onClick={onEdit}><Pencil size={11} />编辑</button>
        <button className="link-btn danger" onClick={onDelete}><Trash2 size={11} />删除</button>
      </div>
    </article>
  );
}

function PlanEditor({ api, plan, defaultDate, onClose, onSaved }: {
  api: WorkAssistantApi; plan: WorkPlan | null; defaultDate: string; onClose: () => void; onSaved: (plan: WorkPlan) => void;
}) {
  const [title, setTitle] = useState(plan?.title ?? '');
  const [planType, setPlanType] = useState<PlanType>(plan?.planType ?? 'admin');
  const [workspaceRoot, setWorkspaceRoot] = useState(plan?.workspaceRoot ?? '');
  const [repoInfo, setRepoInfo] = useState<GitRepoInfo | null>(null);
  const [startAt, setStartAt] = useState(() => {
    if (plan) return localInputValue(plan.startAt);
    const d = parseDateKey(defaultDate);
    return localInputValue(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0));
  });
  const [deadlineAt, setDeadlineAt] = useState(() => {
    if (plan) return localInputValue(plan.deadlineAt);
    const d = parseDateKey(defaultDate);
    return localInputValue(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18, 0));
  });
  const [urgency, setUrgency] = useState<Urgency>(plan?.urgency ?? 'medium');
  const [objective, setObjective] = useState(plan?.objective ?? '');
  const [deliverable, setDeliverable] = useState(plan?.deliverable ?? '');
  const [status, setStatus] = useState<PlanStatus>(plan?.status ?? 'open');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const inspect = async (path = workspaceRoot) => {
    setError('');
    if (!path.trim()) { setRepoInfo(null); return; }
    try { setRepoInfo(await api.inspectRepository(path)); } catch (e) { setRepoInfo({ valid: false, error: ipcErrorMessage(e) }); }
  };
  useEffect(() => { if (plan?.planType === 'workspace' && plan.workspaceRoot) void inspect(plan.workspaceRoot); }, []);

  const chooseFolder = async () => {
    const picked = await api.pickFolder('选择 Git 工作区目录');
    if (picked) { setWorkspaceRoot(picked); await inspect(picked); }
  };

  const save = async () => {
    setError('');
    let startIso = '';
    let deadlineIso = '';
    try { startIso = parseLocalInput(startAt); deadlineIso = parseLocalInput(deadlineAt); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    let repo: GitRepoInfo | null = repoInfo;
    if (planType === 'workspace') {
      if (workspaceRoot.trim() !== (repo?.repoRoot ?? '')) repo = await api.inspectRepository(workspaceRoot);
      if (!repo?.valid) { setRepoInfo(repo ?? { valid: false, error: '请先选择有效的 Git 仓库。' }); setError(repo?.error ?? '工作区必须是有效的 Git 仓库。'); return; }
    }
    const input: WorkPlanInput = {
      id: plan?.id, title, startAt: startIso, deadlineAt: deadlineIso, urgency, objective, deliverable, status,
      planType, workspaceRoot: planType === 'workspace' ? repo!.repoRoot! : null,
      skipClarificationDefault: plan?.skipClarificationDefault ?? false, actualDeliverable: plan?.actualDeliverable ?? '',
    };
    const v = validationErrorForPlan({ title, startAt: startIso, deadlineAt: deadlineIso, planType, workspaceRoot: input.workspaceRoot });
    if (v) { setError(v); return; }
    setSaving(true);
    try {
      const saved = await api.savePlan(input);
      onSaved(saved);
    } catch (e) { setError(ipcErrorMessage(e)); }
    finally { setSaving(false); }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal plan-editor" role="dialog" aria-modal="true" aria-label={plan ? '编辑工作计划' : '新建工作计划'}>
        <div className="modal-head">
          <div><h2>{plan ? '编辑工作计划' : '新建工作计划'}</h2><p>把工作目标、截止时间和交付结果放进日历；工作区任务必须绑定 Git 仓库</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body">
          {error && <div className="inline-error">{error}</div>}
          <label className="field"><span>计划名称 *</span><input className="input" value={title} maxLength={100} autoFocus onChange={e => setTitle(e.target.value)} placeholder="例如：交付工作助手二期" /></label>
          <div className="field"><span>任务类型</span>
            <div className="two-options">
              <button type="button" className={`type-option ${planType === 'workspace' ? 'active' : ''}`} onClick={() => setPlanType('workspace')}>
                <GitBranch size={15} /><div><strong>工作区任务</strong><small>需要 Git 仓库、新分支与工作树</small></div>
              </button>
              <button type="button" className={`type-option ${planType === 'admin' ? 'active' : ''}`} onClick={() => setPlanType('admin')}>
                <CalendarDays size={15} /><div><strong>行政 / 通用任务</strong><small>无需工作区，DSH 在独立运行目录交付</small></div>
              </button>
            </div>
          </div>
          {planType === 'workspace' && (
            <div className="field">
              <span>Git 工作区目录 *</span>
              <div className="row-gap">
                <input className="input mono" value={workspaceRoot} onChange={e => { setWorkspaceRoot(e.target.value); setRepoInfo(null); }} onBlur={() => void inspect()} placeholder="选择或输入已有 Git 仓库的目录" />
                <button type="button" className="btn secondary" onClick={() => void chooseFolder()}>选择目录</button>
              </div>
              {repoInfo && (repoInfo.valid ? (
                <div className="repo-ok"><GitBranch size={12} />Git 仓库有效 · 分支 {repoInfo.branch} · {repoInfo.dirtyCount ? `有 ${repoInfo.dirtyCount} 项未提交改动` : '工作区干净'}（执行时会从 HEAD 创建独立工作树）</div>
              ) : <div className="repo-bad">{repoInfo.error || '不是有效的 Git 仓库。'}</div>)}
            </div>
          )}
          <div className="form-grid">
            <label className="field"><span>开始时间 *</span><input className="input" type="datetime-local" value={startAt} onChange={e => setStartAt(e.target.value)} /></label>
            <label className="field"><span>截止时间 *</span><input className="input" type="datetime-local" value={deadlineAt} onChange={e => setDeadlineAt(e.target.value)} /></label>
          </div>
          <div className="field"><span>紧急程度 *</span>
            <div className="urgency-options">
              {(Object.keys(URGENCY_META) as Urgency[]).map(u => (
                <button type="button" key={u} className={`urgency-option ${urgency === u ? 'selected' : ''}`} onClick={() => setUrgency(u)}
                  style={{ ['--u-color' as any]: URGENCY_META[u].color, ['--u-soft' as any]: URGENCY_META[u].soft }}><i />{URGENCY_META[u].label}</button>
              ))}
            </div>
          </div>
          <label className="field"><span>工作目标</span><small>希望达成什么结果？描述背景、范围和衡量标准。</small><textarea className="input textarea" rows={3} value={objective} onChange={e => setObjective(e.target.value)} placeholder="例如：完成计划绑定工作区、DSH 工作流与验收闭环" /></label>
          <label className="field"><span>交付结果</span><small>完成后会交付什么？例如文档、功能、数据或可验收产出。</small><textarea className="input textarea" rows={3} value={deliverable} onChange={e => setDeliverable(e.target.value)} placeholder="例如：可运行的安装包、自动化测试与使用说明" /></label>
          <label className="field narrow"><span>当前状态</span>
            <select className="input" value={status} onChange={e => setStatus(e.target.value as PlanStatus)}>
              <option value="open">待办</option><option value="in_progress">进行中</option><option value="completed">已完成</option><option value="cancelled">已取消</option>
            </select>
            <small>标记“已完成”会记录完成时间；周/月/季总结按这个时间判断本期已完成任务。</small>
          </label>
        </div>
        <div className="modal-foot">
          <span className="muted-text">* 为必填项</span>
          <div className="row-gap"><button className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={saving} onClick={() => void save()}>{saving ? '保存中…' : plan ? '保存修改' : '保存计划'}</button></div>
        </div>
      </div>
    </div>
  );
}

function StartWorkDialog({ api, plan, onClose, onStarted }: {
  api: WorkAssistantApi; plan: WorkPlan; onClose: () => void; onStarted: (runId: string) => void;
}) {
  const [skip, setSkip] = useState(plan.skipClarificationDefault);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const start = async () => {
    setStarting(true); setError('');
    try { const run = await api.startWork(plan.id, skip); onStarted(run.id); }
    catch (e) { setError(ipcErrorMessage(e)); setStarting(false); }
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal start-dialog" role="dialog" aria-modal="true" aria-label="启动工作">
        <div className="modal-head">
          <div><h2>启动工作</h2><p>{planTypeLabel(plan.planType)} · 执行 Agent 固定为 DSH（当前版本）</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body">
          {error && <div className="inline-error">{error}</div>}
          <div className="start-plan-summary">
            <div className="badge urgency" style={{ color: URGENCY_META[plan.urgency].color, background: URGENCY_META[plan.urgency].soft }}><i />{URGENCY_META[plan.urgency].label}</div>
            <h3>{plan.title}</h3>
            <div className="summary-block"><label>工作目标</label><p>{plan.objective || '（未填写）'}</p></div>
            <div className="summary-block"><label>交付结果</label><p>{plan.deliverable || '（未填写）'}</p></div>
            {plan.planType === 'workspace' && (
              <div className="repo-hint"><GitBranch size={14} /><div><strong>{plan.workspaceRoot}</strong><small>将从仓库当前 HEAD 创建独立 Git worktree 和新分支；原工作区不会被直接修改。执行期间会自动创建检查点提交。</small></div></div>
            )}
            {plan.planType === 'admin' && <div className="admin-hint">行政任务不会创建工作树。DSH 将在应用管理的独立运行目录内完成工作，成果为文字或文档交付。</div>}
          </div>
          <label className="check-row">
            <input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)} />
            <div><strong>跳过澄清，直接开始执行</strong><small>默认不勾选：先让 DSH 澄清目标、指出歧义并讨论修改方案，待你确认后再执行。勾选后会立即在工作区开始修改和运行命令。</small></div>
          </label>
          {!skip && <div className="soft-hint">澄清阶段 DSH 只做只读讨论，不会修改文件；你确认方案时还可以修改目标与交付标准。</div>}
        </div>
        <div className="modal-foot">
          <span className="muted-text">{skip ? '将直接进入执行阶段' : '将进入澄清与方案讨论'}</span>
          <div className="row-gap"><button className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={starting} onClick={() => void start()}><Play size={14} fill="currentColor" />{starting ? '正在启动…' : skip ? '跳过讨论并执行' : '开始澄清'}</button></div>
        </div>
      </div>
    </div>
  );
}
