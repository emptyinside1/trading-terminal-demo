import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mail, Lock, AlertCircle, Phone, User, DollarSign } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../stores/auth.store.js';
import { extractErrorMessage } from '../utils/format.js';

interface LoginCredentials {
  email: string;
  password: string;
}

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, verifyTwoFactor, cancelTwoFactor, error, loading, pendingTwoFactorToken } =
    useAuthStore(useShallow((s) => ({
      login: s.login,
      verifyTwoFactor: s.verifyTwoFactor,
      cancelTwoFactor: s.cancelTwoFactor,
      error: s.error,
      loading: s.loading,
      pendingTwoFactorToken: s.pendingTwoFactorToken,
    })));

  const [stage, setStage] = useState<'credentials' | 'twofa'>('credentials');
  const [creds, setCreds] = useState<LoginCredentials>({ email: '', password: '' });
  const [code, setCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const demoCreds = [
    { email: 'trader@demo.local', password: 'TraderDemo123!', role: 'Трейдер' },
    { email: 'admin@demo.local', password: 'AdminDemo123!', role: 'Администратор' },
  ];

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const res = await login({ email: creds.email, password: creds.password });
      if (res.requiresTwoFactor) {
        setStage('twofa');
      } else {
        navigate(res.user.role === 'admin' ? '/admin' : '/terminal', { replace: true });
      }
    } catch (err) {
      setFormError(extractErrorMessage(err, 'Ошибка входа'));
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const res = await verifyTwoFactor(code);
      if (!res.requiresTwoFactor) {
        navigate(res.user.role === 'admin' ? '/admin' : '/terminal', { replace: true });
      }
    } catch (err) {
      setFormError(extractErrorMessage(err, 'Неверный код 2FA'));
    }
  };

  const handleDemoLogin = (email: string, password: string) => {
    setCreds({ email, password });
    setFormError(null);
  };

  if (stage === 'twofa') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen px-4">
        <div className="w-full max-w-md bg-[#131722] border border-[#252D3F] rounded-xl p-6 shadow-xl">
          <div className="flex items-center gap-2 mb-4">
            <User className="w-5 h-5 text-blue-400" />
            <h2 className="text-lg font-semibold text-slate-100">Двухфакторная аутентификация</h2>
          </div>
          <p className="text-xs text-slate-400 mb-6">Введите код из приложения аутентификации</p>

          {error && (
            <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
              {error}
            </div>
          )}
          {formError && (
            <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
              {formError}
            </div>
          )}

          <form onSubmit={handleVerify2fa} className="space-y-3">
            <div className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-slate-500" />
              <input
                type="text"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="flex-1 bg-[#1E2536] border border-[#252D3F] rounded px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500 font-mono tracking-widest"
              />
            </div>
            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded transition-colors"
            >
              {loading ? 'Проверка…' : 'Подтвердить'}
            </button>
          </form>

          <button
            onClick={cancelTwoFactor}
            className="w-full text-xs text-slate-500 hover:text-slate-300 py-2"
          >
            Отмена
          </button>
        </div>

        <div className="mt-6 text-xs text-slate-500 text-center">
          Демо-учётные записи:<br />
          {demoCreds.map((c) => (
            <div key={c.email} className="text-[10px] text-slate-400">
              {c.email} / {c.role}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-4">
      <div className="w-full max-w-md bg-[#131722] border border-[#252D3F] rounded-xl p-6 shadow-xl">
        <div className="flex items-center gap-2 mb-6">
          <DollarSign className="w-6 h-6 text-blue-400" />
          <h2 className="text-xl font-semibold text-slate-100">Aegis Terminal</h2>
        </div>

        {error && (
          <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
            {error}
          </div>
        )}
        {formError && (
          <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
            {formError}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-3">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-slate-500" />
            <input
              type="email"
              value={creds.email}
              onChange={(e) => setCreds({ ...creds, email: e.target.value })}
              placeholder="email@demo.local"
              className="flex-1 bg-[#1E2536] border border-[#252D3F] rounded px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              autoComplete="email"
            />
          </div>

          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-500" />
            <input
              type="password"
              value={creds.password}
              onChange={(e) => setCreds({ ...creds, password: e.target.value })}
              placeholder="••••••••"
              className="flex-1 bg-[#1E2536] border border-[#252D3F] rounded px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              autoComplete="current-password"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded transition-colors"
          >
            {loading ? 'Вход…' : 'Войти в терминал'}
          </button>
        </form>

        <div className="mt-6 border-t border-[#252D3F] pt-4">
          <h4 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-3">
            Демо-доступ
          </h4>
          <div className="space-y-2">
            {demoCreds.map((c) => (
              <button
                key={c.email}
                onClick={() => handleDemoLogin(c.email, c.password)}
                className="w-full flex items-center justify-between px-3 py-2 rounded border border-[#252D3F] bg-[#1E2536] text-xs text-slate-200 hover:bg-[#1E2536]/80 transition-colors"
              >
                <span className="font-mono">{c.email}</span>
                <span className="text-slate-500">{c.role}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
