import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, appendFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { GitRepoInfo } from '../shared/types';

export interface GitResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

export function runGit(args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<GitResult> {
  return new Promise((resolvePromise) => {
    const child = spawn('git', args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => {
      resolvePromise({ ok: false, code: -1, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      resolvePromise({ ok: code === 0, code: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

export async function inspectRepository(folder: string): Promise<GitRepoInfo> {
  const input = (folder || '').trim();
  if (!input) return { valid: false, error: '尚未选择目录。' };
  const absolute = resolve(input);
  if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
    return { valid: false, error: '目录不存在。' };
  }
  const inside = await runGit(['rev-parse', '--is-inside-work-tree'], absolute);
  if (!inside.ok || inside.stdout !== 'true') {
    return { valid: false, error: '该目录不在 Git 仓库中。工作区任务必须绑定一个已有 Git 仓库。' };
  }
  const rootRes = await runGit(['rev-parse', '--show-toplevel'], absolute);
  if (!rootRes.ok) return { valid: false, error: rootRes.stderr || '无法读取 Git 仓库根目录。' };
  const repoRoot = resolve(rootRes.stdout);
  const branchRes = await runGit(['symbolic-ref', '--short', '-q', 'HEAD'], repoRoot);
  if (!branchRes.ok || !branchRes.stdout) {
    return { valid: false, error: '仓库处于 detached HEAD，请先切换到一个分支。' };
  }
  const headRes = await runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
  if (!headRes.ok) {
    return { valid: false, error: 'Git 仓库还没有提交，请先创建至少一次提交。' };
  }
  const status = await runGit(['status', '--porcelain'], repoRoot);
  const dirtyCount = status.stdout ? status.stdout.split(/\r?\n/).filter(Boolean).length : 0;
  return { valid: true, repoRoot, branch: branchRes.stdout, head: headRes.stdout, dirtyCount };
}

export async function ensureWorkAssistantExcluded(repoRoot: string): Promise<void> {
  const common = await runGit(['rev-parse', '--git-common-dir'], repoRoot);
  if (!common.ok) return;
  const commonDir = resolve(repoRoot, common.stdout);
  const infoDir = join(commonDir, 'info');
  mkdirSync(infoDir, { recursive: true });
  const excludeFile = join(infoDir, 'exclude');
  const current = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '';
  if (!current.split(/\r?\n/).includes('.workassistant/')) {
    const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
    appendFileSync(excludeFile, `${prefix}.workassistant/\n`, 'utf8');
  }
}

export async function createWorktree(input: {
  repoRoot: string;
  baseCommit: string;
  newBranch: string;
  worktreePath: string;
}): Promise<void> {
  const { repoRoot, baseCommit, newBranch, worktreePath } = input;
  mkdirSync(dirname(worktreePath), { recursive: true });
  await ensureWorkAssistantExcluded(repoRoot);
  const result = await runGit(['worktree', 'add', '-b', newBranch, worktreePath, baseCommit], repoRoot);
  if (!result.ok) throw new Error(`创建 Git 工作树失败：${result.stderr || result.stdout}`);
}

export async function commitCheckpoint(worktreePath: string, message: string): Promise<string | null> {
  const status = await runGit(['status', '--porcelain'], worktreePath);
  if (!status.ok) throw new Error(status.stderr || '无法读取 Git 工作树状态。');
  if (!status.stdout) return null;
  const add = await runGit(['add', '-A'], worktreePath);
  if (!add.ok) throw new Error(add.stderr || 'git add 失败。');
  const staged = await runGit(['diff', '--cached', '--quiet'], worktreePath);
  if (staged.code === 0) return null;
  const commit = await runGit([
    '-c', 'user.name=WorkAssistant', '-c', 'user.email=workassistant@local',
    'commit', '--no-verify', '-m', message,
  ], worktreePath);
  if (!commit.ok) throw new Error(commit.stderr || commit.stdout || '创建检查点提交失败。');
  const head = await runGit(['rev-parse', 'HEAD'], worktreePath);
  return head.ok ? head.stdout : null;
}

export async function listCommitsSince(worktreePath: string, baseCommit: string): Promise<Array<{ hash: string; subject: string }>> {
  const res = await runGit(['log', '--reverse', '--format=%H%x1f%s', `${baseCommit}..HEAD`], worktreePath);
  if (!res.ok || !res.stdout) return [];
  return res.stdout.split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, ...rest] = line.split('\x1f');
    return { hash, subject: rest.join('\x1f') };
  });
}

export async function mergeRunBranch(input: {
  repoRoot: string;
  baseBranch: string;
  workBranch: string;
  title: string;
}): Promise<{ ok: boolean; message: string; head?: string }> {
  const { repoRoot, baseBranch, workBranch, title } = input;
  const current = await runGit(['symbolic-ref', '--short', '-q', 'HEAD'], repoRoot);
  if (!current.ok || current.stdout !== baseBranch) {
    return { ok: false, message: `原工作区当前分支是“${current.stdout || '未知'}”，不是启动时的“${baseBranch}”。请切回原分支后再合并。` };
  }
  const status = await runGit(['status', '--porcelain'], repoRoot);
  if (!status.ok) return { ok: false, message: status.stderr || '无法读取原工作区状态。' };
  const dirty = status.stdout.split(/\r?\n/).filter(line => line && !line.endsWith('.workassistant/'));
  if (dirty.length > 0) {
    return { ok: false, message: '原工作区有未提交改动。请先提交或暂存它们，再尝试合并，工作助手不会自动覆盖你的改动。' };
  }
  const merge = await runGit([
    '-c', 'user.name=WorkAssistant', '-c', 'user.email=workassistant@local',
    'merge', '--no-ff', workBranch, '-m', `合并 WorkAssistant 工作：${title}`,
  ], repoRoot);
  if (!merge.ok) {
    await runGit(['merge', '--abort'], repoRoot);
    return { ok: false, message: `合并出现冲突或失败，已恢复原分支状态；工作分支 ${workBranch} 仍保留，可手动处理。\n${merge.stderr || merge.stdout}` };
  }
  const head = await runGit(['rev-parse', 'HEAD'], repoRoot);
  return { ok: true, message: `已将 ${workBranch} 合并回 ${baseBranch}。`, head: head.ok ? head.stdout : undefined };
}

export async function hasUncommittedChangesInWorktree(worktreePath: string): Promise<boolean> {
  const status = await runGit(['status', '--porcelain'], worktreePath);
  return !!status.stdout;
}
