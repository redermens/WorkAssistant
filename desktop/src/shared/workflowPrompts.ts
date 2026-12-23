import type { WorkMessage, WorkPlan } from './types';
import { formatLocalDateTime, weekdayName } from './time';
import { URGENCY_META, clampText, trimTranscript } from './domain';

function formatPlan(plan: WorkPlan): string {
  const lines = [
    `- 计划名称：${plan.title}`,
    `- 任务类型：${plan.planType === 'workspace' ? '工作区任务（Git 仓库）' : '行政/通用任务（无工作区）'}`,
    `- 紧急程度：${URGENCY_META[plan.urgency].label}`,
    `- 计划开始：${formatLocalDateTime(plan.startAt)}`,
    `- 截止时间：${formatLocalDateTime(plan.deadlineAt)}`,
    `- 工作目标：${plan.objective || '（未填写）'}`,
    `- 交付结果：${plan.deliverable || '（未填写）'}`,
  ];
  return lines.join('\n');
}

function formatHistory(messages: WorkMessage[]): string {
  const relevant = messages.filter(m => m.role !== 'system' && m.kind !== 'result' && m.kind !== 'feedback' && m.kind !== 'execute')
    .slice(-24);
  if (relevant.length === 0) return '（尚无对话，这是第一轮澄清。）';
  return trimTranscript(relevant.map(m => `${m.role === 'user' ? '用户' : 'Agent'}：\n${m.content}`).join('\n\n'), 26000);
}

export function buildClarifyPrompt(plan: WorkPlan, messages: WorkMessage[]): string {
  const history = formatHistory(messages);
  return `# 工作项目澄清与方案讨论

你是一名严谨的执行 Agent，正在与用户讨论一项即将开始的工作。**当前阶段只做澄清和方案设计，绝对不要修改文件、不要执行会改变项目状态的命令、不要创建提交。**

## 当前日历计划
${formatPlan(plan)}

## 之前的讨论
${history}

## 本轮任务
请基于用户最新的回复和全部上下文，输出一份清晰的中文 Markdown 回复：

1. **目标理解**：用 1–3 句话复述你当前理解的目标和验收标准；如果用户修改了目标，请明确指出修改点。
2. **需要确认的问题**：只问真正影响结果的歧义，最多 5 个；没有则写“暂无关键歧义”。
3. **建议方案**：给出一个推荐方案（必要时给出备选），说明范围、关键步骤、风险和交付方式。
4. **建议更新**：如果根据讨论需要调整工作目标、交付标准或截止时间，请分别写出“建议目标”“建议交付标准”“建议截止时间”；不需要调整则写“无需调整”。
5. 最后询问用户是否确认上述方案，并提醒用户确认后才会开始执行。

## 约束
- 使用简体中文；不是已有事实的内容必须标为建议或假设。
- 不要假装已经完成工作；本轮不要输出执行结果。
- 不要索取或输出任何密钥、令牌、账号凭据。
- 只输出给用户看的最终回复，不输出思考过程或工具日志。
`;
}

export interface ExecutePromptInput {
  plan: WorkPlan;
  messages: WorkMessage[];
  confirmedObjective: string;
  confirmedDeliverable: string;
  workspaceInfo?: string;
  previousResult?: string;
  feedback?: string;
}

export function buildExecutePrompt(input: ExecutePromptInput): string {
  const { plan, messages, confirmedObjective, confirmedDeliverable, workspaceInfo, previousResult, feedback } = input;
  const history = formatHistory(messages);
  const isWorkspace = plan.planType === 'workspace';
  const revisionBlock = previousResult
    ? `\n## 上一轮执行结果\n${trimTranscript(clampText(previousResult, 12000), 12000)}\n\n## 用户要求继续修改\n${feedback || '（无补充，请根据结果继续完善。）'}\n`
    : '';

  return `# 工作项目执行任务

用户已经确认了目标、交付标准和方案，现在授权你开始执行。请直接完成工作，而不是只给出建议。

## 已确认的目标与交付标准
- 计划名称：${plan.title}
- 任务类型：${isWorkspace ? '工作区任务（Git 仓库）' : '行政/通用任务（无工作区）'}
- 确认后的工作目标：${confirmedObjective || plan.objective || '（未填写）'}
- 确认后的交付结果：${confirmedDeliverable || plan.deliverable || '（未填写）'}
- 原计划截止时间：${formatLocalDateTime(plan.deadlineAt)}
${workspaceInfo ? `- 本次 Git 工作区：${workspaceInfo}\n` : ''}
## 已确认前的讨论上下文
${history}
${revisionBlock}
## 工作方式与权限
${isWorkspace
    ? '- 你当前位于本次工作专用的 Git worktree 与新分支中；可以在当前目录内修改文件、创建/删除文件、运行测试和命令，无需逐项请求批准。\n- 不要切换到其他分支，不要修改原工作区目录；不要在工作树外执行会改变文件或系统状态的命令。\n- 不要撤销或覆盖与任务无关的用户改动；发现不明的已有改动时先避开并在结果中说明。\n- 可以在当前分支创建有意义的提交；即使你不提交，工作助手也会定期创建检查点提交。'
    : '- 这是行政/通用任务，没有绑定 Git 工作区。你位于本次运行专用的空目录，不能假设可以访问用户的其他本地文件；请在回答中直接交付文字成果，必要时在当前目录下创建文档文件。\n- 不要执行系统级修改或访问与任务无关的本地数据。'}

## 执行要求
1. 先快速列出简短执行步骤，然后开始执行。
2. 如果发现必须改变目标、交付标准或范围，先停止并说明原因，等待用户确认，不要自行扩大范围。
3. 完成后给出最终交付总结，必须包含：
   - 已完成内容与实际交付物；
   - 修改/创建的文件（工作区任务）或文字成果（行政任务）；
   - 已运行的测试/验证及结果；
   - 未解决的问题或后续建议（没有则写“无”）。
4. 使用简体中文，只输出最终回复。不要输出密钥、令牌、账号凭据或与本任务无关的私人数据。
`;
}

export function workspaceInfoText(baseBranch: string, baseCommit: string, workBranch: string): string {
  return `原分支 ${baseBranch} @ ${baseCommit.slice(0, 8)}，工作分支 ${workBranch}`;
}
