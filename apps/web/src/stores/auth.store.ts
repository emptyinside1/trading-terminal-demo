import type {
  AuthSessionResponse,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
  UserProfile,
} from '@tt/shared';
import { create } from 'zustand';
import { extractErrorMessage } from '../utils/format';
import { requireEngineTransport, useEngineStore } from './engine.store';

interface AuthState {
  user: UserProfile | null;
  initialized: boolean;
  loading: boolean;
  pendingTwoFactorToken: string | null;
  error: string | null;
  bootstrapSession: () => Promise<UserProfile | null>;
  login: (input: LoginInput) => Promise<AuthSessionResponse>;
  verifyTwoFactor: (code: string) => Promise<AuthSessionResponse>;
  cancelTwoFactor: () => void;
  register: (input: RegisterInput) => Promise<AuthSessionResponse>;
  refreshMe: () => Promise<UserProfile | null>;
  updateProfile: (input: UpdateProfileInput) => Promise<UserProfile>;
  syncBalanceFromMetrics: (balanceCents: number, frozenBalanceCents: number) => void;
  logout: () => Promise<void>;
  clearSessionLocally: () => void;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  initialized: false,
  loading: false,
  pendingTwoFactorToken: null,
  error: null,

  bootstrapSession: async () => {
    const transport = useEngineStore.getState().transport;
    if (!transport) {
      set({ user: null, initialized: true, pendingTwoFactorToken: null });
      return null;
    }
    try {
      const user = await transport.api.getMe();
      set({ user, initialized: true, pendingTwoFactorToken: null, error: null });
      return user;
    } catch {
      set({ user: null, initialized: true, pendingTwoFactorToken: null });
      return null;
    }
  },

  login: async (input) => {
    set({ loading: true, error: null });
    try {
      const transport = requireEngineTransport();
      const res = await transport.api.login(input);
      if (res.requiresTwoFactor) {
        set({ pendingTwoFactorToken: res.challengeToken, loading: false, error: null });
      } else {
        set({ user: res.user, pendingTwoFactorToken: null, loading: false, error: null });
      }
      return res;
    } catch (err) {
      set({ loading: false, error: extractErrorMessage(err, 'Ошибка входа') });
      throw err;
    }
  },

  verifyTwoFactor: async (code) => {
    const challengeToken = get().pendingTwoFactorToken;
    if (!challengeToken) {
      throw new Error('Отсутствует активная 2FA-сессия');
    }
    set({ loading: true, error: null });
    try {
      const transport = requireEngineTransport();
      const res = await transport.api.verifyTwoFactor({ challengeToken, code });
      if (!res.requiresTwoFactor) {
        set({ user: res.user, pendingTwoFactorToken: null, loading: false, error: null });
      } else {
        set({ loading: false });
      }
      return res;
    } catch (err) {
      set({ loading: false, error: extractErrorMessage(err, 'Неверный код 2FA') });
      throw err;
    }
  },

  cancelTwoFactor: () => {
    set({ pendingTwoFactorToken: null, error: null });
  },

  register: async (input) => {
    set({ loading: true, error: null });
    try {
      const transport = requireEngineTransport();
      const res = await transport.api.register(input);
      if (!res.requiresTwoFactor) {
        set({ user: res.user, pendingTwoFactorToken: null, loading: false, error: null });
      } else {
        set({ pendingTwoFactorToken: res.challengeToken, loading: false });
      }
      return res;
    } catch (err) {
      set({ loading: false, error: extractErrorMessage(err, 'Ошибка регистрации') });
      throw err;
    }
  },

  refreshMe: async () => {
    const transport = useEngineStore.getState().transport;
    if (!transport) return null;
    try {
      const user = await transport.api.getMe();
      set({ user });
      return user;
    } catch {
      return null;
    }
  },

  updateProfile: async (input) => {
    const transport = requireEngineTransport();
    const user = await transport.api.updateProfile(input);
    set({ user });
    return user;
  },

  syncBalanceFromMetrics: (balanceCents, frozenBalanceCents) => {
    const current = get().user;
    if (!current) return;
    if (current.balanceCents === balanceCents && current.frozenBalanceCents === frozenBalanceCents) {
      return;
    }
    set({
      user: {
        ...current,
        balanceCents,
        frozenBalanceCents,
      },
    });
  },

  logout: async () => {
    const transport = useEngineStore.getState().transport;
    try {
      await transport?.api.logout();
    } catch {
      // ignore network error on logout
    } finally {
      set({ user: null, pendingTwoFactorToken: null, error: null });
    }
  },

  clearSessionLocally: () => {
    set({ user: null, pendingTwoFactorToken: null });
  },

  clearError: () => set({ error: null }),
}));
