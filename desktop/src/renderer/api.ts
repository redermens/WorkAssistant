import type { WorkAssistantApi } from '../shared/types';
import { demoApi } from './demoApi';

declare global {
  interface Window { workAssistant?: WorkAssistantApi; }
}

let cached: WorkAssistantApi | null = null;

export function getApi(): WorkAssistantApi {
  if (cached) return cached;
  if (window.workAssistant) {
    cached = window.workAssistant;
    return cached;
  }
  if (new URLSearchParams(window.location.search).has('demo')) {
    cached = demoApi;
    return cached;
  }
  throw new Error('WorkAssistant 预加载接口不可用。请通过 Electron 桌面应用启动。');
}

export function ipcErrorMessage(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}
