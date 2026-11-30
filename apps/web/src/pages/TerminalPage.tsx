import { useEffect, useRef } from 'react';
import { type JSX } from 'react';
import { LogOut, RefreshCw, Monitor, Layout, BarChart, FileText } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAuthStore } from '../stores/auth.store.js';
import { useEngineStore } from '../stores/engine.store.js';
import { useMarketStore } from '../stores/market.store.js';
import { useTradingStore } from '../stores/trading.store.js';
import { useWalletStore } from '../stores/wallet.store.js';
import { formatCentsUsd, formatPercent, formatPrice, formatShortTime } from '../utils/format.js';
import { Chart } from '../components/Chart.js';
import { Watchlist } from '../components/Watchlist.js';
import { PositionTable } from '../components/PositionTable.js';
import { OrderForm } from '../components/OrderForm.js';
import { RoleGuard } from '../components/RoleGuard.js';
import type { Timeframe, WsServerMessage } from '@tt/shared';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export function TerminalPage(): JSX.Element {
  const { user, logout, refreshMe } = useAuthStore(
    useShallow((s) => ({ user: s.user, logout: s.logout, refreshMe: s.refreshMe })),
  );
  const { transport, realtimeStatus, resetDemoData, mode } = useEngineStore(
    useShallow((s) => ({
      transport: s.transport,
      realtimeStatus: s.realtimeStatus,
      resetDemoData: s.resetDemoData,
      mode: s.mode,
    })),
  );
  const { loadTradingData, positions, orders, executions, serverMetrics, notifications, dismissNotification } =
    useTradingStore(useShallow((s) => ({
      loadTradingData: s.loadTradingData,
      positions: s.positions,
      orders: s.orders,
      executions: s.executions,
      serverMetrics: s.serverMetrics,
      notifications: s.notifications,
      dismissNotification: s.dismissNotification,
    })));
  const { selectedSymbol, timeframe, loadMarket, loadCandles, selectSymbol, setTimeframe, quotes } =
    useMarketStore(useShallow((s) => ({
      selectedSymbol: s.selectedSymbol,
      timeframe: s.timeframe,
      loadMarket: s.loadMarket,
      loadCandles: s.loadCandles,
      selectSymbol: s.selectSymbol,
      setTimeframe: s.setTimeframe,
      quotes: s.quotes,
    })));

  const wsUnsubRef = useRef<(() => void) | null>(null);
  const chartSymbolRef = useRef(selectedSymbol);
  const chartTfRef = useRef(timeframe);

  useEffect(() => {
    void loadMarket();
    void loadTradingData();
  }, [loadMarket, loadTradingData]);

  useEffect(() => {
    if (!transport) return;
    transport.realtime.send({ type: 'subscribe_quotes', symbols: Object.keys(quotes) });
    transport.realtime.send({
      type: 'subscribe_candles',
      symbol: selectedSymbol,
      timeframe,
    });

    const unsub = transport.realtime.subscribe((msg: WsServerMessage) => {
      useTradingStore.getState().handleWsMessage(msg);
      if (msg.type === 'account_update') {
        const { syncBalanceFromMetrics } = useAuthStore.getState();
        syncBalanceFromMetrics(msg.metrics.balanceCents, msg.metrics.frozenBalanceCents);
      }
    });
    wsUnsubRef.current = unsub;

    return () => {
      unsub?.();
      wsUnsubRef.current = null;
      try {
        transport.realtime.disconnect();
      } catch {
        // ignore
      }
    };
  }, [transport, selectedSymbol, timeframe]);

  const handleLogout = async () => {
    await logout();
  };

  const handleSymbolSelect = (symbol: string) => {
    chartSymbolRef.current = symbol;
    void selectSymbol(symbol);
  };

  const handleTfChange = (tf: Timeframe) => {
    chartTfRef.current = tf;
    void setTimeframe(tf);
  };

  const handleClosePosition = async (positionId: string, lots?: number) => {
    const { closePosition } = useTradingStore.getState();
    await closePosition(positionId, lots);
  };

  const topBarStatusColor = realtimeStatus === 'connected' ? 'text-green-400' : 'text-slate-500';

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      {/* Top bar */}
      <header className="h-12 border-b border-[#252D3F] bg-[#131722] flex items-center justify-between px-4 shrink-0 z-10">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Monitor className="w-4 h-4 text-blue-400" />
            <span className="text-sm font-semibold text-slate-100">Aegis Terminal</span>
          </div>
          <span className={`text-[10px] px-2 py-0.5 rounded-full bg-[#1E2536] border border-[#252D3F] ${topBarStatusColor}`}>
            {realtimeStatus === 'connected' ? 'Онлайн' : realtimeStatus === 'connecting' ? 'Подключение…' : 'Офлайн'}
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="flex flex-col items-end">
            <span className="text-slate-500">Баланс</span>
            <span className="text-slate-200 font-mono">{formatCentsUsd(user?.balanceCents)}</span>
          </div>
          <div className="flex flex-col items-end">
            <span className="text-slate-500">Эквити</span>
            <span className="text-slate-200 font-mono">
              {serverMetrics ? formatCentsUsd(serverMetrics.equity * 100) : '—'}
            </span>
          </div>
          <div className="flex flex-col items-end">
            <span className="text-slate-500">Маржа</span>
            <span className="text-slate-200 font-mono">
              {serverMetrics ? formatCentsUsd(serverMetrics.margin * 100) : '—'}
            </span>
          </div>
          <div className="flex flex-col items-end">
            <span className="text-slate-500">Свободная</span>
            <span className="text-slate-200 font-mono">
              {serverMetrics ? formatCentsUsd(serverMetrics.freeMargin * 100) : '—'}
            </span>
          </div>
          <div className="flex flex-col items-end">
            <span className="text-slate-500">Уровень маржи</span>
            <span className="text-slate-200 font-mono">
              {serverMetrics && serverMetrics.marginLevelPct !== null ? formatPercent(serverMetrics.marginLevelPct) : '—'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">{user?.email}</span>
            <span className="text-[10px] text-slate-500">({user?.role === 'admin' ? 'Админ' : 'Трейдер'})</span>
          </div>
          <button
            onClick={handleLogout}
            className="flex items-center gap-1 text-slate-400 hover:text-red-400 transition-colors"
            title="Выйти"
          >
            <LogOut size={16} /> Выход
          </button>
        </div>
      </header>

      {/* Main area: watchlist + chart */}
      <div className="flex-1 flex overflow-hidden">
        <aside className="w-80 border-r border-[#252D3F] bg-[#131722] flex flex-col shrink-0">
          <Watchlist onSelect={handleSymbolSelect} selectedSymbol={selectedSymbol} />
        </aside>

        <div className="flex-1 flex flex-col min-w-0 border-r border-[#252D3F] bg-[#0B0E14]">
          <Chart symbol={chartSymbolRef.current} timeframe={chartTfRef.current} />
        </div>
      </div>

      {/* Bottom panel */}
      <div className="h-96 border-t border-[#252D3F] bg-[#131722] flex flex-col shrink-0">
        <div className="flex-1 overflow-y-auto border-b border-[#252D3F] p-2">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Order form */}
            <div className="md:col-span-4 flex flex-col h-full">
              <OrderForm defaultSymbol={selectedSymbol} />
            </div>

            {/* Positions table */}
            <div className="md:col-span-8 flex flex-col h-full">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Позиции</h4>
                <button
                  onClick={loadTradingData}
                  className="text-[10px] text-blue-400 hover:text-blue-300"
                >
                  <RefreshCw size={12} /> Обновить
                </button>
              </div>
              <PositionTable onClose={handleClosePosition} />
            </div>
          </div>
        </div>

        {/* Orders & executions tabs */}
        <div className="h-40 border-t border-[#252D3F] bg-[#0B0E14] flex flex-col">
          <div className="flex items-center gap-1 px-3 py-1 border-b border-[#252D3F] bg-[#131722]">
            <button className="text-xs text-blue-400">Ордеры</button>
            <button className="text-xs text-slate-500 hover:text-slate-300">История сделок</button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 grid grid-cols-1 md:grid-cols-2 gap-2">
            <div className="border border-[#252D3F] bg-[#131722] p-2">
              <h5 className="text-[10px] text-slate-500 mb-2 uppercase tracking-wider">Открытые ордера</h5>
              <div className="space-y-1">
                {orders.length === 0 ? (
                  <div className="text-[10px] text-slate-500 text-center py-2">Нет активных ордеров</div>
                ) : (
                  orders.map((o) => (
                    <div key={o.id} className="flex justify-between items-center text-[10px] p-1 rounded bg-[#1E2536]">
                      <span className="font-mono text-slate-200">{o.symbol}</span>
                      <span className="font-mono text-slate-300">{o.lots.toFixed(2)}</span>
                      <span className={`font-mono ${o.side === 'buy' ? 'text-blue-400' : 'text-rose-400'}`}>
                        {o.type}
                      </span>
                      <span className="text-slate-400">{o.status}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="border border-[#252D3F] bg-[#131722] p-2">
              <h5 className="text-[10px] text-slate-500 mb-2 uppercase tracking-wider">История исполнений</h5>
              <div className="space-y-1">
                {executions.length === 0 ? (
                  <div className="text-[10px] text-slate-500 text-center py-2">Нет исполнений</div>
                ) : (
                  executions.slice(0, 10).map((e) => (
                    <div key={e.id} className="flex justify-between items-center text-[10px] p-1 rounded bg-[#1E2536]">
                      <span className="font-mono text-slate-200">{e.symbol}</span>
                      <span className="font-mono text-slate-300">{e.lots.toFixed(2)}</span>
                      <span className="font-mono text-slate-400">{formatPrice(e.price)}</span>
                      <span className="text-slate-400">{formatShortTime(e.executedAt)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default TerminalPage;
