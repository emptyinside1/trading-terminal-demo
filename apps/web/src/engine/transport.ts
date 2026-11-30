import type { EngineTransport } from '@tt/shared';
import { LocalBrowserEngineAdapter } from './local-browser-adapter';
import { API_BASE_OVERRIDE_KEY, RemoteEngineAdapter, readApiBaseOverride } from './remote-adapter';

export type EngineModePreference = 'auto' | 'api' | 'demo';
export const ENGINE_MODE_PREFERENCE_KEY = 'tt_engine_mode_preference';

export function readEngineModePreference(): EngineModePreference {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    const raw = localStorage.getItem(ENGINE_MODE_PREFERENCE_KEY);
    if (raw === 'api' || raw === 'demo' || raw === 'auto') return raw;
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function writeEngineModePreference(mode: EngineModePreference): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ENGINE_MODE_PREFERENCE_KEY, mode);
  } catch {
    // ignore
  }
}

export function writeApiBaseOverride(url: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cleaned = url.trim().replace(/\/+$/, '');
    if (!cleaned) {
      localStorage.removeItem(API_BASE_OVERRIDE_KEY);
    } else {
      localStorage.setItem(API_BASE_OVERRIDE_KEY, cleaned);
    }
  } catch {
    // ignore
  }
}

export async function probeRemoteHealth(apiBaseOverride = readApiBaseOverride(), timeoutMs = 1500): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const healthUrl = apiBaseOverride ? `${apiBaseOverride}/api/health` : '/api/health';
    const res = await fetch(healthUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean } | null;
    return Boolean(data?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function isStaticGithubPagesHost(): boolean {
  if (import.meta.env.VITE_STATIC_DEMO === 'true') return true;
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io');
}

export async function createEngineTransport(options?: {
  preference?: EngineModePreference;
  apiBaseOverride?: string;
  onAuthExpired?: () => void;
}): Promise<EngineTransport> {
  const preference = options?.preference ?? readEngineModePreference();
  const apiBaseOverride = options?.apiBaseOverride ?? readApiBaseOverride();

  if (preference === 'demo') {
    return new LocalBrowserEngineAdapter();
  }

  if (preference === 'api' || apiBaseOverride.length > 0) {
    return new RemoteEngineAdapter({
      apiBaseOverride,
      onAuthExpired: options?.onAuthExpired,
    });
  }

  if (isStaticGithubPagesHost()) {
    return new LocalBrowserEngineAdapter();
  }

  const remoteAlive = await probeRemoteHealth('', 1500);
  if (remoteAlive) {
    return new RemoteEngineAdapter({ onAuthExpired: options?.onAuthExpired });
  }

  return new LocalBrowserEngineAdapter();
}
