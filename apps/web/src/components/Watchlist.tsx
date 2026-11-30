import { useEffect } from 'react';
import { type JSX } from 'react';
import { ArrowUpRight, ArrowDownRight, Minus, Zap, DollarSign } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useMarketStore } from '../stores/market.store.js';
import { useAuthStore } from '../stores/auth.store.js';
import { requireEngineTransport } from '../stores/engine.store.js';
import { formatPrice, formatPercent } from '../utils/format.js';
import type { Instrument, QuoteTick } from '@tt/shared';

interface WatchlistProps {
  onSelect: (symbol: string) => void;
  selectedSymbol: string;
}

export function Watchlist({ onSelect, selectedSymbol }: WatchlistProps): JSX.Element {
  const { instruments, quotes, loadMarket, applyQuotesSnapshot, selectedSymbol: storeSelected } = useMarketStore(
    useShallow((s) => ({
      instruments: s.instruments,
      quotes: s.quotes,
      loadMarket: s.loadMarket,
      applyQuotesSnapshot: s.applyQuotesSnapshot,
      selectedSymbol: s.selectedSymbol,
    })),
  );

  const { user } = useAuthStore(useShallow((s) => ({ user: s.user })));
  const transport = requireEngineTransport();

  useEffect(() => {
    void loadMarket();
  }, [loadMarket]);

  // Subscribe to realtime quotes
  useEffect(() => {
    const symbols = instruments.map((i) => i.symbol);
    transport.realtime.send({ type: 'subscribe_quotes', symbols });

    const unsub = transport.realtime.subscribe((msg) => {
      if (msg.type === 'quotes_snapshot') {
        applyQuotesSnapshot(msg.quotes);
      } else if (msg.type === 'quote') {
        applyQuotesSnapshot([msg.quote]);
      }
    });

    return () => {
      unsub?.();
      transport.realtime.send({ type: 'unsubscribe_quotes', symbols });
    };
  }, [instruments, transport, applyQuotesSnapshot]);

  const prevMids = useMarketStore((s) => s.prevMids);

  const rows = instruments.map((inst) => {
    const quote = quotes[inst.symbol];
    const prev = prevMids[inst.symbol];
    const changePct = quote && prev ? ((quote.mid - prev) / prev) * 100 : 0;
    const isSelected = inst.symbol === selectedSymbol;
    const isUp = changePct >= 0;

    return (
      <div
        key={inst.symbol}
        onClick={() => onSelect(inst.symbol)}
        className={`flex items-center justify-between px-3 py-2 rounded hover:bg-[#1E2536] cursor-pointer transition-colors border border-transparent ${
          isSelected ? 'bg-[#1E2536] border-blue-500/50 ring-1 ring-blue-500/20' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-[70px]">
          <DollarSign className="w-3 h-3 text-slate-500" />
          <span className="text-xs font-mono text-slate-200">{inst.symbol}</span>
        </div>
        <div className="flex items-center gap-3 text-xs tabular-nums">
          <span className="text-slate-300 min-w-[10px] text-right">
            {quote ? formatPrice(quote.bid, inst.digits) : '—'}
          </span>
          <span className="text-slate-300 min-w-[10px] text-right">
            {quote ? formatPrice(quote.ask, inst.digits) : '—'}
          </span>
          <span className="text-slate-500 min-w-[10px] text-right">
            {quote ? (quote.ask - quote.bid).toFixed(inst.digits) : '—'}
          </span>
          <span className={`min-w-[32px] text-right font-mono ${isUp ? 'text-green-400' : 'text-red-400'}`}>
            {quote ? formatPercent(changePct, true) : '—'}
          </span>
          {changePct !== 0 && (
            <span className={`w-3 h-3 ${isUp ? 'text-green-400' : 'text-red-400'}`}>
              {isUp ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
            </span>
          )}
        </div>
      </div>
    );
  });

  return (
    <div className="flex flex-col h-full border border-[#252D3F] bg-[#131722]">
      <div className="px-3 py-2 border-b border-[#252D3F] bg-[#131722] flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Наблюдаемый список</span>
        <button
          onClick={() => void loadMarket()}
          className="text-xs text-blue-400 hover:text-blue-300"
          title="Обновить"
        >
          <Zap size={14} className="inline" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="grid grid-cols-[70px_30px_30px_30px_34px_24px] text-xs text-slate-500 px-3 py-1 border-b border-[#252D3F]">
          <span>Инструмент</span>
          <span className="text-right">Bid</span>
          <span className="text-right">Ask</span>
          <span className="text-right">Спред</span>
          <span className="text-right">24ч %</span>
          <span className="text-right"></span>
        </div>
        <div className="divide-y divide-[#252D3F]">{rows.length > 0 ? rows : <div className="px-3 py-4 text-center text-xs text-slate-500">Нет инструментов</div>}</div>
      </div>
      {user && (
        <div className="px-3 py-2 border-t border-[#252D3F] bg-[#131722] text-xs text-slate-500">
          Пользователь: {user.email} ({user.role === 'admin' ? 'Админ' : 'Трейдер'})
        </div>
      )}
    </div>
  );
}
