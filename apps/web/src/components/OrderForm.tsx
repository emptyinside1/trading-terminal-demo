import { useState } from 'react';
import { type JSX } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useMarketStore } from '../stores/market.store.js';
import { useTradingStore } from '../stores/trading.store.js';
import { useAuthStore } from '../stores/auth.store.js';
import { formatPrice } from '../utils/format.js';
import type { Instrument, OrderSide, OrderType, PlaceOrderInput } from '@tt/shared';

interface OrderFormProps {
  defaultSymbol?: string;
}

export function OrderForm({ defaultSymbol }: OrderFormProps = {}): JSX.Element {
  const { instruments, quotes, selectedSymbol } = useMarketStore(
    useShallow((s) => ({ instruments: s.instruments, quotes: s.quotes, selectedSymbol: s.selectedSymbol })),
  );
  const { user } = useAuthStore(useShallow((s) => ({ user: s.user })));
  const { placeOrder, loading: tradingLoading } = useTradingStore(
    useShallow((s) => ({ placeOrder: s.placeOrder, loading: s.loading })),
  );

  const [symbol, setSymbol] = useState(defaultSymbol ?? selectedSymbol);
  const [side, setSide] = useState<OrderSide>('buy');
  const [type, setType] = useState<OrderType>('market');
  const [lots, setLots] = useState('');
  const [price, setPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inst = instruments.find((i) => i.symbol === symbol);
  const digits = inst?.digits ?? 2;
  const quote = quotes[symbol];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!inst) {
      setError('Инструмент не найден');
      return;
    }

    const lotsNum = Number.parseFloat(lots);
    if (!Number.isFinite(lotsNum) || lotsNum <= 0) {
      setError('Укажите корректный объём (лоты)');
      return;
    }
    if (lotsNum < inst.minLot) {
      setError(`Минимальный объём: ${inst.minLot} лот`);
      return;
    }
    if (lotsNum > inst.maxLot) {
      setError(`Максимальный объём: ${inst.maxLot} лот`);
      return;
    }

    const input: PlaceOrderInput = {
      symbol: inst.symbol,
      side,
      type,
      lots: lotsNum,
    };

    if (type !== 'market') {
      const priceNum = Number.parseFloat(price);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        setError('Укажите цену для Limit/Stop ордера');
        return;
      }
      input.price = priceNum;
    }

    if (stopLoss !== '') {
      const sl = Number.parseFloat(stopLoss);
      if (!Number.isFinite(sl)) {
        setError('Укажите корректный Stop Loss');
        return;
      }
      input.stopLoss = sl;
    }

    if (takeProfit !== '') {
      const tp = Number.parseFloat(takeProfit);
      if (!Number.isFinite(tp)) {
        setError('Укажите корректный Take Profit');
        return;
      }
      input.takeProfit = tp;
    }

    setSubmitting(true);
    try {
      await placeOrder(input);
      setLots('');
      setPrice('');
      setStopLoss('');
      setTakeProfit('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка выставления ордера';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const currentPrice = quote ? (side === 'buy' ? quote.ask : quote.bid) : 0;

  return (
    <div className="border border-[#252D3F] bg-[#131722] p-4">
      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Новый ордер</h3>
      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="col-span-2 sm:col-span-1">
          <label className="text-[10px] text-slate-500 mb-1 block">Инструмент</label>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            {instruments.map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {i.symbol}
              </option>
            ))}
          </select>
        </div>

        <div className="col-span-2 sm:col-span-1 flex items-end gap-2">
          <label className="text-[10px] text-slate-500 mb-1 block">Тип</label>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as OrderType)}
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="market">Рыночный</option>
            <option value="buy_limit">Buy Limit</option>
            <option value="sell_limit">Sell Limit</option>
            <option value="buy_stop">Buy Stop</option>
            <option value="sell_stop">Sell Stop</option>
          </select>
        </div>

        <div className="col-span-2 sm:col-span-1 flex items-end gap-2">
          <label className="text-[10px] text-slate-500 mb-1 block">Сторона</label>
          <select
            value={side}
            onChange={(e) => setSide(e.target.value as OrderSide)}
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="buy">Покупка</option>
            <option value="sell">Продажа</option>
          </select>
        </div>

        <div className="col-span-2 sm:col-span-1">
          <label className="text-[10px] text-slate-500 mb-1 block">Объём (лоты)</label>
          <input
            type="number"
            step="0.01"
            min="0"
            value={lots}
            onChange={(e) => setLots(e.target.value)}
            placeholder="0.01"
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="col-span-2 sm:col-span-1">
          <label className="text-[10px] text-slate-500 mb-1 block">Цена (для лимита/стопа)</label>
          <input
            type="number"
            step="any"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            disabled={type === 'market'}
            placeholder={currentPrice ? formatPrice(currentPrice, digits) : '—'}
            className={`w-full rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500 ${
              type === 'market'
                ? 'bg-[#131722] border-[#131722] text-slate-600 cursor-not-allowed'
                : 'bg-[#1E2536] border-[#252D3F] text-slate-200'
            }`}
          />
        </div>

        <div className="col-span-2 sm:col-span-1">
          <label className="text-[10px] text-slate-500 mb-1 block">Stop Loss</label>
          <input
            type="number"
            step="any"
            value={stopLoss}
            onChange={(e) => setStopLoss(e.target.value)}
            placeholder="SL"
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="col-span-2 sm:col-span-1">
          <label className="text-[10px] text-slate-500 mb-1 block">Take Profit</label>
          <input
            type="number"
            step="any"
            value={takeProfit}
            onChange={(e) => setTakeProfit(e.target.value)}
            placeholder="TP"
            className="w-full bg-[#1E2536] border border-[#252D3F] rounded px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          />
        </div>

        {error && (
          <div className="col-span-2 text-xs text-red-400 bg-[#7f1d1d]/20 border border-[#7f1d1d]/40 rounded px-2 py-1.5">
            {error}
          </div>
        )}

        <div className="col-span-2">
          <button
            type="submit"
            disabled={submitting || !user}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-[#1E2536] disabled:text-slate-600 disabled:not(:hover) text-white text-xs font-semibold py-2 rounded transition-colors"
          >
            {submitting ? 'Размещение…' : user ? 'Разместить ордер' : 'Войдите в систему'}
          </button>
        </div>
      </form>
    </div>
  );
}
