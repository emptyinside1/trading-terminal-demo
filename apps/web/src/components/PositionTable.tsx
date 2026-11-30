import { type JSX } from 'react';
import { X, TrendingUp, TrendingDown } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useTradingStore } from '../stores/trading.store.js';
import { useAuthStore } from '../stores/auth.store.js';
import { useMarketStore } from '../stores/market.store.js';
import { formatPrice, formatCentsUsd, formatPercent } from '../utils/format.js';
import type { PositionWithPnl } from '@tt/shared';

interface PositionTableProps {
  onClose: (positionId: string, lots?: number) => void;
  onUpdateSlTp?: (positionId: string, stopLoss?: number | null, takeProfit?: number | null) => void;
}

export function PositionTable({ onClose, onUpdateSlTp }: PositionTableProps): JSX.Element {
  const { positions, closePosition, loading } = useTradingStore(
    useShallow((s) => ({ positions: s.positions, closePosition: s.closePosition, loading: s.loading })),
  );
  const { user } = useAuthStore(useShallow((s) => ({ user: s.user })));
  const { instruments } = useMarketStore(useShallow((s) => ({ instruments: s.instruments })));
  const quotes = useMarketStore((s) => s.quotes);

  const instMap = new Map<string, { digits: number; contractSize: number }>();
  for (const inst of instruments) {
    instMap.set(inst.symbol, { digits: inst.digits, contractSize: inst.contractSize });
  }

  const handleClose = async (positionId: string) => {
    await closePosition(positionId);
    onClose(positionId);
  };

  return (
    <div className="flex flex-col h-full border border-[#252D3F] bg-[#131722]">
      <div className="px-3 py-2 border-b border-[#252D3F] bg-[#131722] flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
          Открытые позиции ({positions.length})
        </span>
        {loading && <span className="text-xs text-slate-500 animate-pulse">Загрузка…</span>}
      </div>
      <div className="flex-1 overflow-y-auto">
        {positions.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">Нет открытых позиций</div>
        ) : (
          <div className="divide-y divide-[#252D3F]">
            {positions.map((pos) => {
              const instInfo = instMap.get(pos.symbol);
              const digits = instInfo?.digits ?? 2;
              const quote = quotes[pos.symbol];
              const markPrice = pos.markPrice ?? (quote ? (pos.side === 'buy' ? quote.bid : quote.ask) : pos.entryPrice);
              const pnl = pos.unrealizedPnlUsd ?? 0;
              const isUp = pnl >= 0;
              const sideColor = pos.side === 'buy' ? 'text-blue-400' : 'text-rose-400';

              return (
                <div
                  key={pos.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[#1E2536]/50"
                >
                  <div className="flex flex-col min-w-[70px]">
                    <span className="text-xs font-mono text-slate-200">{pos.symbol}</span>
                    <span className="text-[10px] text-slate-500 capitalize">{pos.side}</span>
                  </div>
                  <div className="flex flex-col items-end text-xs tabular-nums text-right min-w-[140px] gap-0.5">
                    <span className="text-slate-300">{pos.lots.toFixed(2)} лот</span>
                    <span className="text-slate-400">{formatPrice(pos.entryPrice, digits)}</span>
                    <span className={`font-mono ${sideColor}`}>{formatPrice(markPrice, digits)}</span>
                    <span className={`font-mono ${isUp ? 'text-green-400' : 'text-red-400'}`}>
                      {formatCentsUsd(pos.marginCents * 0, false)} {/* margin placeholder */}
                    </span>
                    <span className={`font-mono bold ${isUp ? 'text-green-400' : 'text-red-400'}`}>
                      {formatCentsUsd(pnl * 100, true)}
                    </span>
                    <span className={`text-slate-400`}>{formatPercent((pnl / (pos.entryPrice * pos.lots * 100)) * 100, true)}</span>
                  </div>
                  <div className="flex flex-col items-end gap-1 text-xs">
                    <div className="flex gap-1">
                      {pos.stopLoss !== null && pos.stopLoss !== undefined ? (
                        <span className="text-red-400/80 font-mono">SL {formatPrice(pos.stopLoss, digits)}</span>
                      ) : (
                        <span className="text-slate-600 font-mono">SL —</span>
                      )}
                      {pos.takeProfit !== null && pos.takeProfit !== undefined ? (
                        <span className="text-green-400/80 font-mono">TP {formatPrice(pos.takeProfit, digits)}</span>
                      ) : (
                        <span className="text-slate-600 font-mono">TP —</span>
                      )}
                    </div>
                    <button
                      onClick={() => handleClose(pos.id)}
                      className="text-slate-500 hover:text-red-400 transition-colors"
                      title="Закрыть позицию"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
