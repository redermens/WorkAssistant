import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitBranch, GitMerge, ListChecks, LoaderCircle, MessageSquareText, Play, RotateCcw, XCircle } from 'lucide-react';
import type { WorkAssistantApi, WorkPlan, WorkRun, WorkRunDetail } from '../../shared/types';
import { RUN_STATUS_META, URGENCY_META, planTypeLabel } from '../../shared/domain';
import { formatLocalDateTime, formatLocalTime } from '../../shared/time';
import { ipcErrorMessage } from '../api';
import { Markdown } from '../components/Markdown';

interface Props {
  api: WorkAssistantApi;
  selectedRunId: string | null;
  onSelect: (runId: string) => void;
}

export function WorkRunsPage({ api, selectedRunId, onSelect }: Props) {
  const [runs, setRuns] = useState<WorkRun[]>([]);
  const [plans, setPlans] = useState<WorkPlan[]>([]);
  const [detail, setDetail] = useState<WorkRunDetail | null>(null);
  const [reply, setReply] = useState('');
  const [feedback, setFeedback] = useState('');
  const [acceptText, setAcceptText] = useState('');
  const [confirmObjective, setConfirmObjective] = useState('');
  const [confirmDeliverable, setConfirmDeliverable] = useState('');
  const [error, setError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [mergeMessage, setMergeMessage] = useState('');
  const loadingRef = useRef(false);
  const lastPlanVersion = useRef('');

  const refresh = async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const [runList, planList] = await Promise.all([api.listRuns(), api.listPlans()]);
      setRuns(runList);
      setPlans(planList);
      const id = selectedRunId ?? runList[0]?.id ?? null;
      if (id) {
        const d = await api.getRun(id);
        setDetail(d);
        if (d) {
          const plan = planList.find(p => p.id === d.run.planId);
          const version = `${d.run.id}|${plan?.updatedAt ?? ''}`;
          if (lastPlanVersion.current !== version) {
            lastPlanVersion.current = version;
            setConfirmObjective(plan?.objective ?? '');
            setConfirmDeliverable(plan?.deliverable ?? '');
          }
        }
      } else {
        setDetail(null);
      }
    } catch (e) {
      setError(ipcErrorMessage(e));
    } finally {
      loadingRef.current = false;
    }
  };

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 1200);
    const off = api.onWorkflowUpdated(() => { void refresh(); });
    return () => { window.clearInterval(timer); off(); };
  }, [api, selectedRunId]);

  useEffect(() => {
    if (!selectedRunId && runs.length > 0) onSelect(runs[0].id);
  }, [runs, selectedRunId]);

  useEffect(() => {
    setReply(''); setFeedback(''); setAcceptText(''); setMergeMessage(''); setError('');
  }, [selectedRunId]);

  const runAction = async (action: () => Promise<unknown>, keepError = false) => {
    setActionBusy(true);
    if (!keepError) setError('');
    try { await action(); await refresh(); }
    catch (e) { setError(ipcErrorMessage(e)); }
    finally { setActionBusy(false); }
  };

  const sendReply = () => {
    if (!detail || !reply.trim()) return;
    const text = reply;
    setReply('');
    void runAction(() => api.replyClarify(detail.run.id, text));
  };
  const confirm = () => {
    if (!detail) return;
    void runAction(() => api.confirmPlan(detail.run.id, confirmObjective, confirmDeliverable));
  };
  const accept = () => {
    if (!detail) return;
    void runAction(() => api.acceptRun(detail.run.id, acceptText));
  };
  const sendFeedback = () => {
    if (!detail || !feedback.trim()) return;
    const text = feedback;
    setFeedback('');
    void runAction(() => api.feedbackRun(detail.run.id, text));
  };
  const merge = async () => {
    if (!detail) return;
    setActionBusy(true); setMergeMessage('');
    try {
      const result = await api.mergeRun(detail.run.id);
      setMergeMessage(result.message);
      if (!result.ok) setError(result.message);
      await refresh();
    } catch (e) { setError(ipcErrorMessage(e)); }
    finally { setActionBusy(false); }
  };

  const run = detail?.run;
  const plan = detail ? plans.find(p => p.id === run?.planId) ?? null : null;

  return (
    <div className="page runs-page">
      <header className="page-header">
        <div>
          <h1>工作执行</h1>
          <p className="page-subtitle">DSH 工作流：默认先澄清目标与方案，确认后在工作区 / Git 工作树中执行</p>
        </div>
        <div className="agent-chip"><span className="mini-dot" />执行 Agent：DSH</div>
      </header>
      {error && <div className="inline-error">{error}</div>}
      <div className="runs-layout">
        <aside className="card runs-list-panel">
          <div className="panel-title"><ListChecks size={15} />执行记录 <span>{runs.length}</span></div>
          {runs.length === 0 ? <div className="empty-small compact"><strong>还没有执行记录</strong><p>在“工作计划”中点击“启动工作”，把计划交给 DSH。</p></div> :
            <div className="run-list">
              {runs.map(r => {
                const meta = RUN_STATUS_META[r.status];
                return (
                  <button key={r.id} className={`run-item ${selectedRunId === r.id ? 'selected' : ''}`} onClick={() => onSelect(r.id)}>
                    <div className="run-item-top"><span className={`tone-dot ${meta.tone}`} /><span className={`run-status-text ${meta.tone}`}>{meta.label}</span></div>
                    <strong>{r.planTitle}</strong>
                    <div className="run-item-sub">{r.planType === 'workspace' ? <GitBranch size={11} /> : <MessageSquareText size={11} />}{planTypeLabel(r.planType)} · {formatLocalTime(r.updatedAt)}</div>
                  </button>
                );
              })}
            </div>}
        </aside>

        <section className="card run-detail">
          {!detail || !run ? (
            <div className="empty-center tall">
              <div className="empty-icon"><ListChecks size={25} /></div>
              <h3>选择或启动一个工作执行</h3>
              <p>从工作计划点击“启动工作”。默认先澄清，确认后才允许 DSH 修改文件、运行测试和命令。</p>
            </div>
          ) : (
            <>
              <div className="run-header">
                <div>
                  <div className="run-heading-row">
                    <h2>{run.planTitle}</h2>
                    <span className={`run-status-badge ${RUN_STATUS_META[run.status].tone}`}>{run.isBusy && <LoaderCircle size={12} className="spin" />}{RUN_STATUS_META[run.status].label}</span>
                    <span className={`badge ${run.planType === 'workspace' ? 'workspace' : 'admin'}`}>{run.planType === 'workspace' ? <GitBranch size={11} /> : null}{planTypeLabel(run.planType)}</span>
                    {run.skipClarification && <span className="badge neutral">已跳过澄清</span>}
                  </div>
                  <div className="run-meta-line">
                    启动于 {formatLocalDateTime(run.createdAt)} · Agent DSH
                    {run.workBranch && <> · 分支 <code>{run.workBranch}</code></>}
                  </div>
                </div>
                {['clarifying', 'executing', 'awaiting_acceptance'].includes(run.status) && (
                  <button className="btn danger-outline" disabled={actionBusy} onClick={() => void runAction(() => api.cancelRun(run.id))}><XCircle size={14} />取消工作</button>
                )}
              </div>
              <div className="run-content">
                {run.lastError && <div className="inline-error"><AlertTriangle size={14} />{run.lastError}</div>}
                {run.planType === 'workspace' && run.worktreePath && (
                  <div className="worktree-info">
                    <GitBranch size={14} />
                    <div><strong>独立 Git 工作树：{run.workBranch}</strong><span>{run.worktreePath}</span><small>原工作区 {run.workspaceRoot} 未被直接修改；执行期间自动创建 checkpoint 提交，验收后可选合并回 {run.baseBranch}。</small></div>
                  </div>
                )}
                {run.planType === 'admin' && <div className="admin-hint">行政任务运行在应用管理的独立目录，不涉及 Git 工作树；成果由 DSH 文字回答或运行目录文档构成。</div>}

                <div className="messages">
                  {detail.messages.map(msg => (
                    <div key={msg.id} className={`message ${msg.role}`}>
                      {msg.role === 'agent' && <div className="message-role">{msg.kind === 'result' ? 'DSH · 执行结果' : 'DSH · 澄清与方案建议'}</div>}
                      {msg.role === 'system' ? <span>{msg.content}</span> :
                        msg.role === 'agent' ? <Markdown>{msg.content}</Markdown> : <div className="user-text">{msg.content}</div>}
                      <div className="message-time">{formatLocalDateTime(msg.createdAt)}</div>
                    </div>
                  ))}
                  {run.isBusy && (
                    <div className="message agent typing"><LoaderCircle size={15} className="spin" /><span>{run.status === 'clarifying' ? 'DSH 正在阅读上下文并思考澄清问题与方案…' : 'DSH 正在执行任务，可能需要数十秒到数分钟。工作树检查点会自动创建。'}</span></div>
                  )}
                </div>

                {detail.checkpoints.length > 0 && (
                  <div className="checkpoint-panel">
                    <div className="panel-title"><GitBranch size={14} />Git 检查点 <span>{detail.checkpoints.length}</span></div>
                    {detail.checkpoints.map(c => (
                      <div className="checkpoint-row" key={c.id}>
                        <span className={`cp-kind ${c.kind}`}>{c.kind === 'auto' ? '自动' : c.kind === 'final' ? '阶段' : 'Agent'}</span>
                        <code>{c.commitHash.slice(0, 8)}</code>
                        <span className="cp-message">{c.message}</span>
                        <span className="muted-text">{formatLocalTime(c.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {run.status === 'clarifying' && !run.isBusy && (
                  <div className="composer-card">
                    <div className="composer-title"><MessageSquareText size={15} />回复 DSH，继续澄清或调整方案</div>
                    <textarea className="input textarea" rows={3} value={reply} onChange={e => setReply(e.target.value)} placeholder="回答 DSH 的问题，或补充约束、修改目标与交付标准；也可以要求它重新给出方案…" />
                    <div className="composer-actions">
                      <span className="muted-text">DSH 会收到当前计划与全部澄清历史；本轮只做讨论，不会修改文件。</span>
                      <button className="btn secondary" disabled={actionBusy || !reply.trim()} onClick={sendReply}>发送回复并继续讨论</button>
                    </div>
                    {detail.messages.some(m => m.role === 'agent') && (
                      <div className="confirm-panel">
                        <div className="confirm-heading"><CheckCircle2 size={16} /><div><strong>确认方案并开始执行</strong><small>可在这里修改最终目标与交付标准；确认后才会创建/使用 Git 工作树并允许 DSH 修改文件、运行测试和命令。</small></div></div>
                        <label className="field"><span>确认后的工作目标</span><textarea className="input textarea" rows={2} value={confirmObjective} onChange={e => setConfirmObjective(e.target.value)} /></label>
                        <label className="field"><span>确认后的交付标准</span><textarea className="input textarea" rows={2} value={confirmDeliverable} onChange={e => setConfirmDeliverable(e.target.value)} /></label>
                        <div className="composer-actions"><span className="muted-text">确认后会保存为计划的新目标，并在摘要与后续报告中引用。</span>
                          <button className="btn primary" disabled={actionBusy || !confirmObjective.trim() || !confirmDeliverable.trim()} onClick={confirm}><Play size={14} fill="currentColor" />确认方案并开始执行</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {run.status === 'executing' && run.isBusy && (
                  <div className="busy-note"><LoaderCircle size={16} className="spin" /><div><strong>DSH 正在工作</strong><span>可最小化或关闭窗口到托盘，任务会在主进程继续运行。如需中止可点击右上角“取消工作”。</span></div></div>
                )}

                {run.status === 'failed' && (
                  <div className="failed-box">
                    <AlertTriangle size={18} /><div><strong>当前阶段失败</strong><p>{run.lastError || 'DSH 没有完成当前阶段。'}</p>
                      <div className="row-gap"><button className="btn primary" disabled={actionBusy} onClick={() => void runAction(() => api.retryRun(run.id))}><RotateCcw size={14} />重试当前阶段</button></div></div>
                  </div>
                )}

                {(run.status === 'awaiting_acceptance' || run.status === 'completed') && (
                  <div className="acceptance-area">
                    {run.status === 'awaiting_acceptance' ? (
                      <div className="composer-card">
                        <div className="composer-title"><CheckCircle2 size={15} />DSH 已交付，等待你的验收</div>
                        <small className="muted-text">验收通过后，这个计划会被标记为已完成并写入完成时间与实际交付摘要；周/月/季报告会把它计为已完成任务。</small>
                        <label className="field"><span>验收交付摘要（可选，将用于后续总结）</span><textarea className="input textarea" rows={2} value={acceptText} onChange={e => setAcceptText(e.target.value)} placeholder="例如：安装包已运行；工作流验证通过；已合并回主分支。" /></label>
                        <div className="composer-actions end"><span className="muted-text">还需要修改？在下方填写反馈并继续。</span><button className="btn primary" disabled={actionBusy} onClick={accept}><CheckCircle2 size={15} />验收通过并完成计划</button></div>
                        <div className="feedback-box">
                          <div className="composer-title small">继续修改</div>
                          <textarea className="input textarea" rows={2} value={feedback} onChange={e => setFeedback(e.target.value)} placeholder="描述需要调整的地方、遗漏的问题或下一步修改方案…" />
                          <div className="composer-actions end"><button className="btn secondary" disabled={actionBusy || !feedback.trim()} onClick={sendFeedback}><RotateCcw size={14} />提交反馈并继续修改</button></div>
                        </div>
                      </div>
                    ) : (
                      <div className="completed-banner"><CheckCircle2 size={22} /><div><strong>已验收通过 · {run.acceptedAt ? formatLocalDateTime(run.acceptedAt) : '—'}</strong><span>计划已标记为完成；完成时间与实际交付已写入本机计划数据。</span></div></div>
                    )}
                    {run.planType === 'workspace' && (
                      <div className="merge-panel">
                        <div><strong>{run.mergedAt ? `已合并回 ${run.baseBranch} · ${formatLocalDateTime(run.mergedAt)}` : `工作分支 ${run.workBranch} 保存在 Git 仓库中`}</strong>
                          <small>{run.mergedAt ? '合并提交已记录在原分支。' : `原分支 ${run.baseBranch} 和原工作区尚未被自动改动。审核 diff 后可选择合并回原分支；若原分支已前进或有冲突，不会强行覆盖。`}</small></div>
                        {!run.mergedAt && <button className="btn secondary" disabled={actionBusy} onClick={() => void merge()}><GitMerge size={14} />合并回 {run.baseBranch}</button>}
                      </div>
                    )}
                    {mergeMessage && <div className="soft-hint">{mergeMessage}</div>}
                  </div>
                )}
                {run.status === 'cancelled' && (
                  <div className="cancelled-box"><XCircle size={18} /><div><strong>工作已取消</strong><span>已产生的文件和 Git 检查点会尽量保留。{run.workBranch ? ` 分支：${run.workBranch}` : ''}</span></div></div>
                )}
                {plan && run.status !== 'completed' && (
                  <div className="plan-reference"><span>计划目标：{plan.objective || '—'}</span><span>交付结果：{plan.deliverable || '—'}</span></div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
