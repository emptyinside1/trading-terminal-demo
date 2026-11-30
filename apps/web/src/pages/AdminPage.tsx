import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEngineStore } from '../stores/engine.store.js';
import { extractErrorMessage, formatCentsUsd } from '../utils/format.js';
import type { AdminUserSummary, AdminAdjustBalanceInput, UserRole } from '@tt/shared';

function roleLabel(role: UserRole): string {
  return role === 'admin' ? 'Админ' : 'Трейдер';
}

function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Активен';
    case 'suspended':
      return 'Заблокирован';
    default:
      return status;
  }
}

export default function AdminPage() {
  const { transport } = useEngineStore(useShallow((s) => ({ transport: s.transport })));
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [amountUsd, setAmountUsd] = useState<string>('');
  const [reason, setReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!transport) return;
      setLoading(true);
      setError(null);
      try {
        const list = await transport.api.listUsers({ limit: 100 });
        if (mounted) setUsers(list);
      } catch (err) {
        if (mounted) setError(extractErrorMessage(err, 'Не удалось загрузить пользователей'));
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [transport]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transport) return;
    if (!targetUserId || !amountUsd.trim() || !reason.trim()) return;
    const amount = Number(amountUsd);
    if (!Number.isFinite(amount)) return;
    setError(null);
    setAdjusting(true);
    try {
      await transport.api.adjustUserBalance(targetUserId, {
        amountUsd: amount,
        reason,
      } as AdminAdjustBalanceInput);
      setAmountUsd('');
      setReason('');
      void transport.api.listUsers({ limit: 100 }).then((list) => setUsers(list));
    } catch (err) {
      setError(extractErrorMessage(err, 'Не удалось скорректировать баланс'));
    } finally {
      setAdjusting(false);
    }
  };

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-[#0B0E14] text-slate-100">
      <header className="h-12 border-b border-[#252D3F] bg-[#131722] flex items-center justify-between px-4 shrink-0 z-10">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-slate-100">Админ-панель</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400">Раздел администратора</span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        {error && (
          <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
            {error}
          </div>
        )}
        <div className="mb-4 flex flex-col md:flex-row md:items-end justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-100">Пользователи</h2>
          <button
            onClick={() => {
              if (transport) {
                void transport.api.listUsers({ limit: 100 }).then((list) => setUsers(list));
              }
            }}
            className="text-xs text-blue-400 hover:text-blue-300"
          >
            Обновить
          </button>
        </div>

        <div className="border border-[#252D3F] bg-[#131722] rounded overflow-hidden">
          <table className="w-full text-[10px]">
            <thead className="bg-[#131722]">
              <tr>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Email</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Имя</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Роль</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Статус</th>
                <th className="px-3 py-2 text-right text-slate-500 font-normal">Баланс</th>
                <th className="px-3 py-2 text-right text-slate-500 font-normal">Позиции</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    Загрузка…
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    Пользователи не найдены
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="border-t border-[#252D3F]">
                    <td className="px-3 py-2 text-slate-200 font-mono">{u.email}</td>
                    <td className="px-3 py-2 text-slate-200">{u.displayName}</td>
                    <td className="px-3 py-2 text-slate-200">{roleLabel(u.role)}</td>
                    <td className="px-3 py-2 text-slate-200">{statusLabel(u.status)}</td>
                    <td className="px-3 py-2 text-right font-mono text-slate-200">
                      {formatCentsUsd(u.balanceCents)}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-200">
                      {u.openPositionsCount ?? 0}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-6 border border-[#252D3F] bg-[#131722] rounded p-4">
          <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-3">
            Корректировка баланса
          </h3>
          <form onSubmit={handleAdjust} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-slate-500">Пользователь</label>
              <select
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="">Выберите пользователя</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[10px] text-slate-500">Сумма (USD)</label>
              <input
                type="number"
                step="0.01"
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                placeholder="0.00"
                className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="md:col-span-2 flex flex-col gap-1">
              <label className="text-[10px] text-slate-500">Причина</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Например: начисление бонуса"
                className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>
            <button
              type="submit"
              disabled={adjusting || !targetUserId || !amountUsd.trim() || !reason.trim()}
              className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded transition-colors"
            >
              {adjusting ? 'Обработка…' : 'Корректировать'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
