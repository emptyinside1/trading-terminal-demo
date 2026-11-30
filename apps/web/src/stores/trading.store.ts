import { useMemo } from 'react';
import {
  computeAccountMetrics,
  computeGrossPnlUsd,
  round2,
  type AccountMetrics,
  type Execution,
  type Instrument,
  type Order,
  type PlaceOrderInput,
  type PositionWithPnl,
  type QuoteTick,
  type UpdatePositionSlTpInput,
  type UserProfile,
  type WsServerMessage,
} from '@tt/shared';
import { create } from 'zustand';
import { useAuthStore } from './auth.store';
import { requireEngineTransport } from './engine.store';
import { useMarketStore } from './market.store';

export interface TerminalNotification {
  id: string;
  level: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: number;
}

export function computeLiveTradingSnapshot(params: {
  user: UserProfile | null;
  serverMetrics: AccountMetrics | null;
  openPositions: readonly PositionWithPnl[];
  instruments: readonly Instrument[];
  quotes: Readonly<Record<string, QuoteTick>>;
}): {
  livePositions: PositionWithPnl[];
  liveMetrics: AccountMetrics | null;
} {
  const { user, serverMetrics, openPositions, instruments, quotes } = params;
  if (!user && !serverMetrics) {
    return { livePositions: [], liveMetrics: null };
  }

  const instMap = new Map<string, Instrument>();
  for (const inst of instruments) {
    instMap.set(inst.symbol, inst);
  }

  const livePositions: PositionWithPnl[] = openPositions.map((pos) => {
    const inst = instMap.get(pos.symbol);
    const quote = quotes[pos.symbol];
    if (!inst || !quote) {
      return pos;
    }
    let grossPnlUsd = pos.grossPnlUsd;
    try {
      grossPnlUsd = computeGrossPnlUsd({
        side: pos.side,
        lots: pos.lots,
        contractSize: pos.contractSize,
        entryPrice: pos.entryPrice,
        bid: quote.bid,
        ask: quote.ask,
        baseCurrency: inst.baseCurrency,
        quoteCurrency: inst.quoteCurrency,
        scopeQuotes: quotes,
      });
    } catch {
      grossPnlUsd = pos.grossPnlUsd;
    }
    const markPrice = pos.side === 'buy' ? quote.bid : quote.ask;
    const unrealizedPnlUsd = round2(grossPnlUsd + pos.swapUsd);
    return {
      ...pos,
      markPrice,
      grossPnlUsd,
      unrealizedPnlUsd,
    };
  });

  const liveMetrics = computeAccountMetrics({
    balanceCents: user?.balanceCents ?? serverMetrics?.balanceCents ?? 0,
    frozenBalanceCents: user?.frozenBalanceCents ?? serverMetrics?.frozenBalanceCents ?? 0,
    openPositionsWithPnl: livePositions,
    marginCallLevelPct: user?.marginCallLevelPct ?? serverMetrics?.marginCallLevelPct ?? 100,
    stopOutLevelPct: user?.stopOutLevelPct ?? serverMetrics?.stopOutLevelPct ?? 50,
  });

  return { livePositions, liveMetrics };
}

interface TradingState {
  serverMetrics: AccountMetrics | null;
  positions: PositionWithPnl[];
  closedPositions: PositionWithPnl[];
  orders: Order[];
  executions: Execution[];
  notifications: TerminalNotification[];
  loading: boolean;
  loadTradingData: () => Promise<void>;
  placeOrder: (input: PlaceOrderInput) => Promise<{ order: Order; position?: PositionWithPnl | null }>;
  cancelOrder: (orderId: string) => Promise<Order>;
  updatePositionSlTp: (positionId: string, input: UpdatePositionSlTpInput) => Promise<PositionWithPnl>;
  closePosition: (positionId: string, lots?: number) => Promise<{ position: PositionWithPnl; execution: Execution }>;
  handleWsMessage: (msg: WsServerMessage) => void;
  dismissNotification: (id: string) => void;
  pushNotification: (note: Omit<TerminalNotification, 'id'>) => void;
  resetTrading: () => void;
}

export const useTradingStore = create<TradingState>((set, get) => ({
  serverMetrics: null,
  positions: [],
  closedPositions: [],
  orders: [],
  executions: [],
  notifications: [],
  loading: false,

  loadTradingData: async () => {
    set({ loading: true });
    try {
      const transport = requireEngineTransport();
      const [metrics, allPositions, orders, executions] = await Promise.all([
        transport.api.getAccountMetrics(),
        transport.api.listPositions({ limit: 200 }),
        transport.api.listOrders({ limit: 200 }),
        transport.api.listExecutions({ limit: 200 }),
      ]);
      const open = allPositions.filter((p) => p.status === 'open');
      const closed = allPositions.filter((p) => p.status !== 'open');
      useAuthStore.getState().syncBalanceFromMetrics(metrics.balanceCents, metrics.frozenBalanceCents);
      set({
        serverMetrics: metrics,
        positions: open,
        closedPositions: closed,
        orders,
        executions,
        loading: false,
      });
    } catch (err) {
      set({ loading: false });
      throw err;
    }
  },

  placeOrder: async (input) => {
    const transport = requireEngineTransport();
    const res = await transport.api.placeOrder(input);
    await get().loadTradingData();
    return res;
  },

  cancelOrder: async (orderId) => {
    const transport = requireEngineTransport();
    const order = await transport.api.cancelOrder(orderId);
    set((state) => ({
      orders: state.orders.map((o) => (o.id === order.id ? order : o)),
    }));
    return order;
  },

  updatePositionSlTp: async (positionId, input) => {
    const transport = requireEngineTransport();
    const updated = await transport.api.updatePositionSlTp(positionId, input);
    set((state) => ({
      positions: state.positions.map((p) => (p.id === updated.id ? updated : p)),
    }));
    return updated;
  },

  closePosition: async (positionId, lots) => {
    const transport = requireEngineTransport();
    const res = await transport.api.closePosition(positionId, lots !== undefined ? { lots } : undefined);
    await get().loadTradingData();
    return res;
  },

  handleWsMessage: (msg) => {
    switch (msg.type) {
      case 'account_update': {
        useAuthStore.getState().syncBalanceFromMetrics(msg.metrics.balanceCents, msg.metrics.frozenBalanceCents);
        set({ serverMetrics: msg.metrics });
        break;
      }
      case 'order_update': {
        set((state) => {
          const exists = state.orders.some((o) => o.id === msg.order.id);
          const orders = exists
            ? state.orders.map((o) => (o.id === msg.order.id ? msg.order : o))
            : [msg.order, ...state.orders];
          return { orders };
        });
        break;
      }
      case 'position_update': {
        const raw = msg.position;
        set((state) => {
          if (raw.status === 'open') {
            const prev = state.positions.find((p) => p.id === raw.id);
            const enriched: PositionWithPnl = {
              ...raw,
              markPrice: prev?.markPrice ?? raw.entryPrice,
              grossPnlUsd: prev?.grossPnlUsd ?? 0,
              unrealizedPnlUsd: prev?.unrealizedPnlUsd ?? 0,
            };
            const exists = state.positions.some((p) => p.id === raw.id);
            const positions = exists
              ? state.positions.map((p) => (p.id === raw.id ? enriched : p))
              : [enriched, ...state.positions];
            return { positions };
          }
          const remainingOpen = state.positions.filter((p) => p.id !== raw.id);
          const closedItem: PositionWithPnl = {
            ...raw,
            markPrice: raw.closePrice ?? raw.entryPrice,
            grossPnlUsd: raw.realizedPnlUsd ?? 0,
            unrealizedPnlUsd: 0,
          };
          const existsClosed = state.closedPositions.some((p) => p.id === raw.id);
          const closedPositions = existsClosed
            ? state.closedPositions.map((p) => (p.id === raw.id ? closedItem : p))
            : [closedItem, ...state.closedPositions];
          return { positions: remainingOpen, closedPositions };
        });
        break;
      }
      case 'execution': {
        set((state) => {
          if (state.executions.some((e) => e.id === msg.execution.id)) return state;
          return { executions: [msg.execution, ...state.executions] };
        });
        break;
      }
      case 'notification': {
        get().pushNotification({
          level: msg.level,
          title: msg.title,
          message: msg.message,
          timestamp: msg.timestamp,
        });
        break;
      }
    }
  },

  dismissNotification: (id) => {
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    }));
  },

  pushNotification: (note) => {
    const id = `${note.timestamp}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({
      notifications: [{ id, ...note }, ...state.notifications].slice(0, 8),
    }));
  },

  resetTrading: () => {
    set({
      serverMetrics: null,
      positions: [],
      closedPositions: [],
      orders: [],
      executions: [],
      notifications: [],
      loading: false,
    });
  },
}));

export function useLiveTradingSnapshot(): {
  livePositions: PositionWithPnl[];
  liveMetrics: AccountMetrics | null;
} {
  const user = useAuthStore((s) => s.user);
  const serverMetrics = useTradingStore((s) => s.serverMetrics);
  const positions = useTradingStore((s) => s.positions);
  const instruments = useMarketStore((s) => s.instruments);
  const quotes = useMarketStore((s) => s.quotes);

  return useMemo(
    () =>
      computeLiveTradingSnapshot({
        user,
        serverMetrics,
        openPositions: positions,
        instruments,
        quotes,
      }),
    [user, serverMetrics, positions, instruments, quotes],
  );
}
