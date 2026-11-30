import { useEffect, useState } from 'react';
import {
  Routes,
  Route,
  Navigate,
  useLocation,
  Link,
} from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from './stores/auth.store.js';
import { useEngineStore } from './stores/engine.store.js';
import LoginPage from './pages/LoginPage.js';
import TerminalPage from './pages/TerminalPage.js';
import AdminPage from './pages/AdminPage.js';
import PaymentsPage from './pages/PaymentsPage.js';
import { RoleGuard } from './components/RoleGuard.js';
import type { EngineModePreference } from './engine/transport.js';

function EngineModeSelector() {
  const { preference, apiBaseOverride, switchEngineConfig, mode, initializing } =
    useEngineStore(useShallow((s) => ({
      preference: s.preference,
      apiBaseOverride: s.apiBaseOverride,
      switchEngineConfig: s.switchEngineConfig,
      mode: s.mode,
      initializing: s.initializing,
    })));

  const [overrideUrl, setOverrideUrl] = useState(apiBaseOverride);
  const [pref, setPref] = useState<EngineModePreference>(preference);

  const handleSwitch = async () => {
    await switchEngineConfig({ preference: pref, apiBaseOverride: overrideUrl });
  };

  const modeLabel: Record<EngineModePreference, string> = {
    auto: 'Авто',
    api: 'API',
    demo: 'Демо',
  };

  return (
    <div className="border-b border-[#252D3F] bg-[#131722] px-4 py-2 flex flex-wrap items-center gap-4 text-xs">
      <span className="text-slate-400 font-semibold uppercase tracking-wider">Движок:</span>
      <select
        value={pref}
        onChange={(e) => setPref(e.target.value as EngineModePreference)}
        className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
      >
        {Object.entries(modeLabel).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {(pref === 'api' || pref === 'auto') && (
        <div className="flex items-center gap-2">
          <label className="text-slate-500">API base:</label>
          <input
            value={overrideUrl}
            onChange={(e) => setOverrideUrl(e.target.value)}
            placeholder="/api"
            className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500 w-32"
          />
        </div>
      )}
      <button
        onClick={handleSwitch}
        disabled={initializing}
        className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-1.5 px-3 rounded transition-colors"
      >
        Применить
      </button>
      <span className="ml-auto flex items-center gap-1 text-[10px]">
        <span className={`w-1.5 h-1.5 rounded-full ${mode === 'api' ? 'bg-green-500' : mode === 'demo' ? 'bg-amber-500' : 'bg-slate-500'}`} />
        <span className="text-slate-400">{mode === 'api' ? 'API' : mode === 'demo' ? 'Демо' : '—'}</span>
      </span>
    </div>
  );
}

export default function App() {
  const { initEngine, initializing, error, transport, mode } = useEngineStore(
    useShallow((s) => ({
      initEngine: s.initEngine,
      initializing: s.initializing,
      error: s.error,
      transport: s.transport,
      mode: s.mode,
    })),
  );
  const { bootstrapSession, user, logout, loading: authLoading } = useAuthStore(
    useShallow((s) => ({
      user: s.user,
      loading: s.loading,
      bootstrapSession: s.bootstrapSession,
      logout: s.logout,
    })),
  );
  const location = useLocation();

  useEffect(() => {
    let mounted = true;
    const init = async () => {
      try {
        await initEngine();
        if (mounted) {
          await bootstrapSession();
        }
      } catch {
        // Error already stored in store
      }
    };
    void init();
    return () => {
      mounted = false;
    };
  }, [initEngine, bootstrapSession]);

  if (initializing || authLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-screen text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500 mb-2" />
        <span className="text-sm">Инициализация терминала…</span>
      </div>
    );
  }

  if (error && !transport) {
    return (
      <div className="flex flex-col items-center justify-center h-screen text-red-400">
        <h2 className="text-sm font-medium mb-1">Ошибка инициализации</h2>
        <p className="text-xs text-slate-400 mb-4">{error}</p>
        <button
          onClick={() => {
            void initEngine();
          }}
          className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-3 py-1 rounded"
        >
          Повторить
        </button>
      </div>
    );
  }

  const isDemo = mode === 'demo';
  const handleLogout = async () => {
    await logout();
  };

  return (
    <div className="flex flex-col h-screen bg-[#0B0E14] text-slate-100">
        <header className="border-b border-[#252D3F] bg-[#131722] px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <EngineModeSelector />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {isDemo && (
              <span className="px-2 py-0.5 rounded bg-amber-900/40 border border-amber-500/30 text-amber-400 text-[10px] font-semibold">
                Демо-режим
              </span>
            )}
            {user ? (
              <>
                <span className="text-[10px] text-slate-400">
                  {user.email} ({user.role === 'admin' ? 'Админ' : 'Трейдер'})
                </span>
                <button
                  onClick={handleLogout}
                  className="text-xs text-slate-400 hover:text-red-400 transition-colors"
                >
                  Выйти
                </button>
              </>
            ) : (
              <Link to="/login">
                <button className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-2.5 py-1 rounded">
                  Войти
                </button>
              </Link>
            )}
          </div>
        </header>
        <main className="flex-1 overflow-y-auto bg-[#0B0E14]">
          <Routes>
            <Route path="/" element={<Navigate to={user ? '/terminal' : '/login'} replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/terminal"
              element={
                <RoleGuard>
                  <TerminalPage />
                </RoleGuard>
              }
            />
            <Route
              path="/admin"
              element={
                <RoleGuard role="admin">
                  <AdminPage />
                </RoleGuard>
              }
            />
            <Route
              path="/payments"
              element={
                <RoleGuard>
                  <PaymentsPage />
                </RoleGuard>
              }
            />
            <Route path="*" element={<Navigate to={user ? '/terminal' : '/login'} replace />} />
          </Routes>
        </main>
    </div>
  );
}
