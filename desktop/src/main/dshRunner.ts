import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentCheckResult } from '../shared/types';

export interface DshRunInput {
  command: string;
  profile: string;
  prompt: string;
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
  onSpawn?: (child: ChildProcessWithoutNullStreams) => void;
}

export interface DshRunResult {
  success: boolean;
  output: string;
  error: string;
  exitCode: number;
  durationSeconds: number;
  timedOut: boolean;
  cancelled: boolean;
}

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

export function resolveExecutable(command: string): string | null {
  const raw = (command || '').trim().replace(/^"|"$/g, '');
  if (!raw) return null;
  const candidates = (base: string): string[] => {
    if (/\.[a-z0-9]+$/i.test(base)) return [base];
    return [`${base}.exe`, `${base}.cmd`, `${base}.bat`, `${base}.com`];
  };
  const tryPath = (base: string): string | null => {
    for (const candidate of candidates(base)) {
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return resolve(candidate);
      } catch { /* ignore invalid path */ }
    }
    return null;
  };
  if (raw.includes('/') || raw.includes('\\') || /^[a-zA-Z]:/.test(raw)) return tryPath(raw);
  const pathValue = process.env.PATH || process.env.Path || '';
  for (const part of pathValue.split(';')) {
    const dir = part.trim().replace(/^"|"$/g, '');
    if (!dir) continue;
    const found = tryPath(join(dir, raw));
    if (found) return found;
  }
  return null;
}

function quoteCmdArg(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

function spawnSpec(commandPath: string, args: string[], cwd: string) {
  if (/\.(cmd|bat)$/i.test(commandPath)) {
    const comspec = process.env.ComSpec || process.env.COMSPEC || 'cmd.exe';
    const inner = [quoteCmdArg(commandPath), ...args.map(quoteCmdArg)].join(' ');
    return {
      file: comspec,
      args: ['/d', '/s', '/c', `"${inner}"`],
      verbatim: true,
    };
  }
  return { file: commandPath, args, verbatim: false };
}

export function killProcessTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.unref();
    } catch { /* ignore */ }
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ }
  }
}

export async function checkDsh(command: string, profile: string): Promise<AgentCheckResult> {
  const exe = resolveExecutable(command);
  if (!exe) return { ok: false, error: `未找到 DSH 命令“${command}”。请确认已安装并加入 PATH，或在设置中填写绝对路径。` };
  return new Promise((resolvePromise) => {
    const spec = spawnSpec(exe, ['--version'], process.cwd());
    const child = spawn(spec.file, spec.args, {
      cwd: process.cwd(),
      windowsHide: true,
      windowsVerbatimArguments: spec.verbatim,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let error = '';
    let settled = false;
    const finish = (res: AgentCheckResult) => { if (!settled) { settled = true; resolvePromise(res); } };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { error += d; });
    child.on('error', e => finish({ ok: false, command: exe, error: e.message }));
    child.on('close', code => {
      const text = `${output}\n${error}`.replace(ANSI, '').trim();
      if (code === 0) finish({ ok: true, command: exe, version: text.split(/\r?\n/).pop() });
      else finish({ ok: false, command: exe, error: text || `dsh --version 退出码 ${code}` });
    });
  });
}

export async function runDsh(input: DshRunInput): Promise<DshRunResult> {
  const started = Date.now();
  const exe = resolveExecutable(input.command);
  if (!exe) {
    return {
      success: false, output: '', exitCode: -1, durationSeconds: 0, timedOut: false, cancelled: false,
      error: `未找到 DSH 命令“${input.command}”。请先在设置中填写正确路径。`,
    };
  }
  const safeProfile = input.profile.trim() || 'headless';
  if (!/^[A-Za-z0-9._-]+$/.test(safeProfile)) {
    return {
      success: false, output: '', exitCode: -1, durationSeconds: 0, timedOut: false, cancelled: false,
      error: 'DSH profile 名称只能包含字母、数字、点、下划线和短横线。',
    };
  }
  const requestDir = join(input.cwd, '.workassistant');
  mkdirSync(requestDir, { recursive: true });
  writeFileSync(join(requestDir, 'request.md'), input.prompt, 'utf8');
  const promptArg = '请阅读当前目录的 .workassistant/request.md，并严格按照其中的要求完成任务。只输出最终回答正文，不要修改该请求文件。';
  const spec = spawnSpec(exe, ['--profile', safeProfile, promptArg], input.cwd);

  return new Promise((resolvePromise) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(spec.file, spec.args, {
        cwd: input.cwd,
        env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
        windowsHide: true,
        windowsVerbatimArguments: spec.verbatim,
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams;
    } catch (e: any) {
      resolvePromise({
        success: false, output: '', exitCode: -1, durationSeconds: 0, timedOut: false, cancelled: false,
        error: `无法启动 DSH：${e?.message || String(e)}`,
      });
      return;
    }
    input.onSpawn?.(child);
    try { child.stdin.end(); } catch { /* ignore */ }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; killProcessTree(child.pid); }, Math.max(1000, input.timeoutMs));
    const onAbort = () => { cancelled = true; killProcessTree(child.pid); };
    if (input.signal) {
      if (input.signal.aborted) onAbort();
      else input.signal.addEventListener('abort', onAbort, { once: true });
    }
    const finish = (result: DshRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
      resolvePromise(result);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', (e) => finish({
      success: false, output: '', exitCode: -1, durationSeconds: (Date.now() - started) / 1000, timedOut, cancelled,
      error: `无法启动 DSH：${e.message}`,
    }));
    child.on('close', (code) => {
      const durationSeconds = (Date.now() - started) / 1000;
      const output = stdout.replace(ANSI, '').replace(/\r\n/g, '\n').trim();
      const errText = stderr.replace(ANSI, '').replace(/\r\n/g, '\n').trim();
      if (timedOut) {
        finish({ success: false, output, exitCode: code ?? -1, durationSeconds, timedOut, cancelled, error: `DSH 在 ${Math.round(input.timeoutMs / 1000)} 秒内未完成，已终止。` });
      } else if (cancelled) {
        finish({ success: false, output, exitCode: code ?? -1, durationSeconds, timedOut, cancelled, error: '已取消 DSH 运行。' });
      } else if (code !== 0) {
        finish({ success: false, output, exitCode: code ?? -1, durationSeconds, timedOut, cancelled, error: `DSH 退出码 ${code}：${(errText || output || '未提供错误信息').slice(0, 2000)}` });
      } else if (!output) {
        finish({ success: false, output, exitCode: code ?? 0, durationSeconds, timedOut, cancelled, error: 'DSH 没有返回输出内容。' });
      } else {
        finish({ success: true, output, exitCode: code ?? 0, durationSeconds, timedOut, cancelled, error: '' });
      }
    });
  });
}
