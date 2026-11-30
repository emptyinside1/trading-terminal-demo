import type { EngineTransport, RealtimeStatus } from '@tt/shared';
import { create } from 'zustand';
import { LocalBrowserEngineAdapter } from '../engine/local-browser-adapter';
import { readApiBaseOverride } from '../engine/remote-adapter';
import {
  type EngineModePreference,
  createEngineTransport,
  readEngineModePreference,
  writeApiBaseOverride,
  writeEngineModePreference,
} from '../engine/transport';

let statusUnsubscribe: (() => void) | null = null;

interface EngineState {
  transport: EngineTransport | null;
  mode: 'api' | 'demo' | null;
  preference: EngineModePreference;
  apiBaseOverride: string;
  realtimeStatus: RealtimeStatus;
  initializing: boolean;
  error: string | null;
  initEngine: (onAuthExpired?: () => void) => Promise<EngineTransport>;
  switchEngineConfig: (
    next: { preference: EngineModePreference; apiBaseOverride: string },
    onAuthExpired?: () => void,
  ) => Promise<EngineTransport>;
  resetDemoData: () => void;
}

export const useEngineStore = create<EngineState>((set, get) => ({
  transport: null,
  mode: null,
  preference: readEngineModePreference(),
  apiBaseOverride: readApiBaseOverride(),
  realtimeStatus: 'disconnected',
  initializing: true,
  error: null,

  initEngine: async (onAuthExpired) => {
    set({ initializing: true, error: null });
    const prev = get().transport;
    if (statusUnsubscribe) {
      statusUnsubscribe();
      statusUnsubscribe = null;
    }
    if (prev) {
      prev.dispose?.();
    }
    try {
      const { preference, apiBaseOverride } = get();
      const transport = await createEngineTransport({
        preference,
        apiBaseOverride,
        onAuthExpired,
      });
      statusUnsubscribe = transport.realtime.onStatusChange?.((status) => {
        set({ realtimeStatus: status });
      }) ?? null;
      set({
        transport,
        mode: transport.mode,
        realtimeStatus: transport.realtime.getStatus(),
        initializing: false,
        error: null,
      });
      return transport;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Не удалось инициализировать движок';
      set({ initializing: false, error: message });
      throw err;
    }
  },

  switchEngineConfig: async (next, onAuthExpired) => {
    const cleanedUrl = next.apiBaseOverride.trim().replace(/\/+$/, '');
    writeEngineModePreference(next.preference);
    writeApiBaseOverride(cleanedUrl);
    set({ preference: next.preference, apiBaseOverride: cleanedUrl });
    return get().initEngine(onAuthExpired);
  },

  resetDemoData: () => {
    const transport = get().transport;
    if (transport instanceof LocalBrowserEngineAdapter) {
      transport.resetDemoData();
    }
  },
}));

export function requireEngineTransport(): EngineTransport {
  const transport = useEngineStore.getState().transport;
  if (!transport) {
    throw new Error('Движок терминала ещё не инициализирован');
  }
  return transport;
}
