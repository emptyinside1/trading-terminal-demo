import type { Candle, Instrument, QuoteTick, Timeframe } from '@tt/shared';
import { create } from 'zustand';
import { requireEngineTransport, useEngineStore } from './engine.store';

const SELECTED_SYMBOL_KEY = 'tt_selected_symbol';

function readInitialSymbol(): string {
  try {
    if (typeof localStorage === 'undefined') return 'EURUSD';
    return localStorage.getItem(SELECTED_SYMBOL_KEY) || 'EURUSD';
  } catch {
    return 'EURUSD';
  }
}

function persistSelectedSymbol(symbol: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SELECTED_SYMBOL_KEY, symbol);
  } catch {
    // ignore
  }
}

interface MarketState {
  instruments: Instrument[];
  quotes: Record<string, QuoteTick>;
  prevMids: Record<string, number>;
  selectedSymbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  loadingMarket: boolean;
  loadingCandles: boolean;
  loadMarket: () => Promise<void>;
  loadCandles: (symbol?: string, timeframe?: Timeframe) => Promise<void>;
  selectSymbol: (symbol: string) => Promise<void>;
  setTimeframe: (timeframe: Timeframe) => Promise<void>;
  applyQuoteTick: (quote: QuoteTick) => void;
  applyQuotesSnapshot: (quotes: QuoteTick[]) => void;
  applyCandleUpdate: (symbol: string, timeframe: Timeframe, candle: Candle) => void;
  resetMarket: () => void;
}

export const useMarketStore = create<MarketState>((set, get) => ({
  instruments: [],
  quotes: {},
  prevMids: {},
  selectedSymbol: readInitialSymbol(),
  timeframe: '1m',
  candles: [],
  loadingMarket: false,
  loadingCandles: false,

  loadMarket: async () => {
    set({ loadingMarket: true });
    try {
      const transport = requireEngineTransport();
      const [instruments, quotesList] = await Promise.all([
        transport.api.listInstruments(),
        transport.api.listQuotes(),
      ]);
      const quotes: Record<string, QuoteTick> = {};
      const prevMids: Record<string, number> = { ...get().prevMids };
      for (const q of quotesList) {
        quotes[q.symbol] = q;
        if (prevMids[q.symbol] === undefined) {
          prevMids[q.symbol] = q.mid;
        }
      }
      let selected = get().selectedSymbol;
      if (instruments.length > 0 && !instruments.some((i) => i.symbol === selected)) {
        selected = instruments[0]!.symbol;
        persistSelectedSymbol(selected);
      }
      set({
        instruments,
        quotes,
        prevMids,
        selectedSymbol: selected,
        loadingMarket: false,
      });
    } catch (err) {
      set({ loadingMarket: false });
      throw err;
    }
  },

  loadCandles: async (symbolArg, tfArg) => {
    const symbol = symbolArg ?? get().selectedSymbol;
    const timeframe = tfArg ?? get().timeframe;
    if (!symbol) return;
    set({ loadingCandles: true });
    try {
      const transport = requireEngineTransport();
      const candles = await transport.api.getCandles({ symbol, timeframe, limit: 220 });
      if (get().selectedSymbol === symbol && get().timeframe === timeframe) {
        set({ candles, loadingCandles: false });
      } else {
        set({ loadingCandles: false });
      }
    } catch (err) {
      set({ loadingCandles: false });
      throw err;
    }
  },

  selectSymbol: async (symbol) => {
    const prevSymbol = get().selectedSymbol;
    const tf = get().timeframe;
    if (prevSymbol === symbol && get().candles.length > 0) return;
    const transport = useEngineStore.getState().transport;
    if (transport && transport.realtime.getStatus() === 'connected') {
      transport.realtime.send({ type: 'unsubscribe_candles', symbol: prevSymbol, timeframe: tf });
    }
    persistSelectedSymbol(symbol);
    set({ selectedSymbol: symbol, candles: [] });
    await get().loadCandles(symbol, tf);
    if (transport && transport.realtime.getStatus() === 'connected') {
      transport.realtime.send({ type: 'subscribe_candles', symbol, timeframe: tf });
    }
  },

  setTimeframe: async (timeframe) => {
    const symbol = get().selectedSymbol;
    const prevTf = get().timeframe;
    if (prevTf === timeframe && get().candles.length > 0) return;
    const transport = useEngineStore.getState().transport;
    if (transport && transport.realtime.getStatus() === 'connected') {
      transport.realtime.send({ type: 'unsubscribe_candles', symbol, timeframe: prevTf });
    }
    set({ timeframe, candles: [] });
    await get().loadCandles(symbol, timeframe);
    if (transport && transport.realtime.getStatus() === 'connected') {
      transport.realtime.send({ type: 'subscribe_candles', symbol, timeframe });
    }
  },

  applyQuoteTick: (quote) => {
    set((state) => {
      const existing = state.quotes[quote.symbol];
      return {
        prevMids: {
          ...state.prevMids,
          [quote.symbol]: existing ? existing.mid : quote.mid,
        },
        quotes: {
          ...state.quotes,
          [quote.symbol]: quote,
        },
      };
    });
  },

  applyQuotesSnapshot: (list) => {
    if (list.length === 0) return;
    set((state) => {
      const nextQuotes = { ...state.quotes };
      const nextPrev = { ...state.prevMids };
      for (const q of list) {
        const existing = nextQuotes[q.symbol];
        nextPrev[q.symbol] = existing ? existing.mid : q.mid;
        nextQuotes[q.symbol] = q;
      }
      return { quotes: nextQuotes, prevMids: nextPrev };
    });
  },

  applyCandleUpdate: (symbol, timeframe, candle) => {
    set((state) => {
      if (state.selectedSymbol !== symbol || state.timeframe !== timeframe) return state;
      const prev = state.candles;
      if (prev.length === 0) {
        return { candles: [candle] };
      }
      const last = prev[prev.length - 1]!;
      if (candle.time === last.time) {
        const next = prev.slice(0, -1);
        next.push(candle);
        return { candles: next };
      }
      if (candle.time > last.time) {
        const next = [...prev, candle];
        if (next.length > 500) next.shift();
        return { candles: next };
      }
      const idx = prev.findIndex((c) => c.time === candle.time);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = candle;
        return { candles: next };
      }
      const next = [...prev, candle].sort((a, b) => a.time - b.time);
      return { candles: next };
    });
  },

  resetMarket: () => {
    set({
      instruments: [],
      quotes: {},
      prevMids: {},
      candles: [],
      loadingMarket: false,
      loadingCandles: false,
    });
  },
}));
