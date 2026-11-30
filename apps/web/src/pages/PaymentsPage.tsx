import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useEngineStore } from '../stores/engine.store.js';
import {
  formatCentsUsd,
  extractErrorMessage,
  formatPaymentMethodRu,
  formatPaymentStatusRu,
  formatShortTime,
} from '../utils/format.js';
import type {
  CreateDepositInput,
  CreateWithdrawalInput,
  PaymentMethod,
  PaymentStatus,
  PaymentTransaction,
} from '@tt/shared';

const METHODS: PaymentMethod[] = ['card_stub', 'bank_transfer_stub', 'crypto_stub'];

function methodLabel(method: PaymentMethod): string {
  return formatPaymentMethodRu(method);
}

function statusLabel(status: PaymentStatus): string {
  return formatPaymentStatusRu(status);
}

export default function PaymentsPage() {
  const { transport } = useEngineStore(useShallow((s) => ({ transport: s.transport })));
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [depositAmount, setDepositAmount] = useState<string>('');
  const [depositMethod, setDepositMethod] = useState<PaymentMethod>('card_stub');
  const [withdrawAmount, setWithdrawAmount] = useState<string>('');
  const [withdrawMethod, setWithdrawMethod] = useState<PaymentMethod>('card_stub');
  const [withdrawDestination, setWithdrawDestination] = useState<string>('');
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!transport) return;
      setLoading(true);
      setError(null);
      try {
        const list = await transport.api.listTransactions({ limit: 50 });
        if (mounted) setTransactions(list);
      } catch (err) {
        if (mounted) setError(extractErrorMessage(err, 'Не удалось загрузить транзакции'));
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [transport]);

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transport) return;
    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setError(null);
    setProcessing(true);
    try {
      const res = await transport.api.createDeposit({
        amountUsd: amount,
        method: depositMethod,
      } as CreateDepositInput);
      setDepositAmount('');
      if (res.session.checkoutUrl) {
        window.location.assign(res.session.checkoutUrl);
      } else {
        void transport.api.listTransactions({ limit: 50 }).then((list) => setTransactions(list));
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Не удалось создать депозит'));
    } finally {
      setProcessing(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transport) return;
    const amount = Number(withdrawAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setError(null);
    setProcessing(true);
    try {
      await transport.api.createWithdrawal({
        amountUsd: amount,
        method: withdrawMethod,
        destination: withdrawDestination || undefined,
      } as CreateWithdrawalInput);
      setWithdrawAmount('');
      setWithdrawDestination('');
      void transport.api.listTransactions({ limit: 50 }).then((list) => setTransactions(list));
    } catch (err) {
      setError(extractErrorMessage(err, 'Не удалось создать заявку на вывод'));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-[#0B0E14] text-slate-100">
      <header className="h-12 border-b border-[#252D3F] bg-[#131722] flex items-center justify-between px-4 shrink-0 z-10">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-slate-100">Платежи</span>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        {error && (
          <div className="mb-4 p-2 rounded bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 text-xs text-red-400">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
          <div className="border border-[#252D3F] bg-[#131722] rounded p-4">
            <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-3">
              Пополнить счёт
            </h3>
            <form onSubmit={handleDeposit} className="space-y-3">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-slate-500">Сумма (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder="100.00"
                  className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-slate-500">Метод</label>
                <select
                  value={depositMethod}
                  onChange={(e) => setDepositMethod(e.target.value as PaymentMethod)}
                  className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                >
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {methodLabel(m)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={processing || !depositAmount.trim()}
                className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded w-full transition-colors"
              >
                {processing ? 'Обработка…' : 'Пополнить'}
              </button>
            </form>
          </div>

          <div className="border border-[#252D3F] bg-[#131722] rounded p-4">
            <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-3">
              Вывести средства
            </h3>
            <form onSubmit={handleWithdraw} className="space-y-3">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-slate-500">Сумма (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder="100.00"
                  className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-slate-500">Метод</label>
                <select
                  value={withdrawMethod}
                  onChange={(e) => setWithdrawMethod(e.target.value as PaymentMethod)}
                  className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                >
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {methodLabel(m)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] text-slate-500">
                  Реквизиты (карта / счёт / адрес)
                </label>
                <input
                  value={withdrawDestination}
                  onChange={(e) => setWithdrawDestination(e.target.value)}
                  placeholder="Например: •••• 1234"
                  className="bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={processing || !withdrawAmount.trim()}
                className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded w-full transition-colors"
              >
                {processing ? 'Обработка…' : 'Запросить вывод'}
              </button>
            </form>
          </div>
        </div>

        <div className="border border-[#252D3F] bg-[#131722] rounded overflow-hidden">
          <div className="border-b border-[#252D3F] bg-[#131722] px-4 py-2 flex justify-between items-center">
            <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
              Транзакции
            </h3>
            <span className="text-[10px] text-slate-500">{transactions.length} записей</span>
          </div>
          <table className="w-full text-[10px]">
            <thead className="bg-[#131722]">
              <tr>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Дата</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Тип</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Метод</th>
                <th className="px-3 py-2 text-right text-slate-500 font-normal">Сумма</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Статус</th>
                <th className="px-3 py-2 text-left text-slate-500 font-normal">Внешняя ссылка</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    Загрузка…
                  </td>
                </tr>
              ) : transactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    Нет транзакций
                  </td>
                </tr>
              ) : (
                transactions.map((t) => (
                  <tr key={t.id} className="border-t border-[#252D3F]">
                    <td className="px-3 py-2 text-slate-200">{formatShortTime(t.createdAt)}</td>
                    <td className="px-3 py-2 text-slate-200 font-mono">
                      {t.type === 'deposit' ? 'Пополнение' : 'Вывод'}
                    </td>
                    <td className="px-3 py-2 text-slate-200">{methodLabel(t.method)}</td>
                    <td className="px-3 py-2 text-right font-mono text-slate-200">
                      {formatCentsUsd(t.amountCents)}
                    </td>
                    <td className="px-3 py-2 text-slate-200">{statusLabel(t.status)}</td>
                    <td className="px-3 py-2 text-slate-200">
                      {t.externalRef ?? '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
