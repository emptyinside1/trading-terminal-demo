import { useEffect, useRef, useState, useCallback } from 'react';
import { type JSX } from 'react';
import {
  createChart,
  ColorType,
  CandlestickSeries,
  LineSeries,
  type Time,
  type ChartOptions,
  type DeepPartial,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
} from 'lightweight-charts';
import { useShallow } from 'zustand/react/shallow';
import { useMarketStore } from '../stores/market.store.js';
import { useAuthStore } from '../stores/auth.store.js';
import { requireEngineTransport } from '../stores/engine.store.js';
import { calculateSMA, calculateEMA, type Timeframe } from '@tt/shared';
import type { Candle, QuoteTick } from '@tt/shared';

interface ChartProps {
  symbol: string;
  timeframe: Timeframe;
}

const INDICATOR_PERIODS = { sma: 20, ema: 20 };

function candleToChartData(candle: Candle): CandlestickData {
  return {
    time: candle.time as Time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
  };
}

export function Chart({ symbol, timeframe }: ChartProps): JSX.Element {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const smaSeriesRef = useRef<ISeriesApi<'Line', Time> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line', Time> | null>(null);
  const hlineSeriesRefs = useRef<Map<string, ISeriesApi<'Line', Time>>>(new Map());
  const unsubscribeRealtimeRef = useRef<(() => void) | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteTick>>({});
  const [showSma, setShowSma] = useState(false);
  const [showEma, setShowEma] = useState(false);
  const [hlines, setHlines] = useState<number[]>([]);

  const { instruments, quotes: marketQuotes, applyCandleUpdate, loadCandles } = useMarketStore(
    useShallow((s) => ({
      instruments: s.instruments,
      quotes: s.quotes,
      applyCandleUpdate: s.applyCandleUpdate,
      loadCandles: s.loadCandles,
    })),
  );

  const { user } = useAuthStore(useShallow((s) => ({ user: s.user })));
  const transport = requireEngineTransport();

  const inst = instruments.find((i) => i.symbol === symbol);
  const digits = inst?.digits ?? 2;

  const currentQuote = quotes[symbol] ?? marketQuotes[symbol];

  // Initialize chart
  useEffect(() => {
    const container = chartRef.current;
    if (!container) return;

    const options: DeepPartial<ChartOptions> = {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E14' },
        textColor: '#E2E8F0',
      },
      grid: {
        vertLines: { color: '#252D3F' },
        horzLines: { color: '#252D3F' },
      },
      width: container.clientWidth,
      height: container.clientHeight,
      autoSize: true,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 10,
        minBarSpacing: 4,
      },
      crosshair: {
        mode: 1,
        vertLine: { color: '#3A4763', width: 1, style: 2 },
        horzLine: { color: '#3A4763', width: 1, style: 2 },
      },
      handleScroll: true,
    };

    const chart = createChart(container, options);
    chartApiRef.current = chart;

    const candSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#22c55e',
      downColor: '#ef4444',
      borderVisible: true,
      wickUpColor: '#22c55e',
      wickDownColor: '#ef4444',
    });
    candleSeriesRef.current = candSeries;

    chart.applyOptions({ timeScale: { timeVisible: true, secondsVisible: false } });

    if (candles.length > 0) {
      candSeries.setData(candles.map(candleToChartData));
    }

    // Resize observer
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        chart.applyOptions({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    resizeObserver.observe(container);

    // Subscribe to realtime candle updates
    const unsub = transport.realtime.subscribe((msg) => {
      if (msg.type === 'candle_update' && msg.symbol === symbol && msg.timeframe === timeframe) {
        applyCandleUpdate(msg.symbol, msg.timeframe, msg.candle);
      }
    });
    unsubscribeRealtimeRef.current = unsub;

    return () => {
      unsubscribeRealtimeRef.current?.();
      unsubscribeRealtimeRef.current = null;
      chartApiRef.current = null;
      candleSeriesRef.current = null;
      smaSeriesRef.current = null;
      emaSeriesRef.current = null;
      hlineSeriesRefs.current.forEach((s) => chart.removeSeries(s));
      hlineSeriesRefs.current.clear();
      resizeObserver.disconnect();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Load candles when symbol or timeframe changes
  useEffect(() => {
    void loadCandles(symbol, timeframe);
  }, [symbol, timeframe, loadCandles]);

  // Sync candles from store
  useEffect(() => {
    const unsub = useMarketStore.subscribe(() => {
      // handled via applyCandleUpdate
    });
    return () => unsub();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // We need a way to get candles into local state. Since loadCandles updates the store,
  // we read from the store here.
  const storeCandles = useMarketStore((s) => s.candles);
  const storeSelected = useMarketStore((s) => s.selectedSymbol);
  const storeTf = useMarketStore((s) => s.timeframe);

  useEffect(() => {
    if (storeSelected === symbol && storeTf === timeframe) {
      setCandles(storeCandles);
    }
  }, [storeCandles, symbol, timeframe, storeSelected, storeTf]);

  // Sync quotes from realtime
  useEffect(() => {
    const unsub = transport.realtime.subscribe((msg) => {
      if (msg.type === 'quote' && msg.quote.symbol === symbol) {
        setQuotes((prev) => ({ ...prev, [symbol]: msg.quote }));
        useMarketStore.getState().applyQuoteTick(msg.quote);
      }
    });
    return () => unsub?.();
  }, [symbol, transport]);

  // Render indicators
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return;

    if (showSma && !smaSeriesRef.current) {
      smaSeriesRef.current = chartApiRef.current?.addSeries(LineSeries, {
        color: '#3b82f6',
        lineWidth: 2,
        priceFormat: { type: 'price', precision: digits },
      }) ?? null;
    }
    if (!showSma && smaSeriesRef.current) {
      chartApiRef.current?.removeSeries(smaSeriesRef.current);
      smaSeriesRef.current = null;
    }

    if (showEma && !emaSeriesRef.current) {
      emaSeriesRef.current = chartApiRef.current?.addSeries(LineSeries, {
        color: '#f59e0b',
        lineWidth: 2,
        priceFormat: { type: 'price', precision: digits },
      }) ?? null;
    }
    if (!showEma && emaSeriesRef.current) {
      chartApiRef.current?.removeSeries(emaSeriesRef.current);
      emaSeriesRef.current = null;
    }

    if (smaSeriesRef.current && showSma) {
      const smaPoints = calculateSMA(candles, INDICATOR_PERIODS.sma).map((p) => ({
        time: p.time as Time,
        value: p.value,
      }));
      smaSeriesRef.current.setData(smaPoints);
    }

    if (emaSeriesRef.current && showEma) {
      const emaPoints = calculateEMA(candles, INDICATOR_PERIODS.ema).map((p) => ({
        time: p.time as Time,
        value: p.value,
      }));
      emaSeriesRef.current.setData(emaPoints);
    }
  }, [candles, showSma, showEma, digits, chartApiRef]);

  // Render horizontal lines
  useEffect(() => {
    if (!chartApiRef.current) return;

    const chart = chartApiRef.current;
    const timeScale = chart.timeScale();
    const range = timeScale.getVisibleRange();
    if (!range) return;

    const firstTime: Time = range.from;
    const lastTime: Time = range.to;

    // Remove lines that are no longer in hlines
    const currentIds = new Set(hlineSeriesRefs.current.keys());
    for (const id of currentIds) {
      if (!hlines.includes(Number(id))) {
        chart.removeSeries(hlineSeriesRefs.current.get(id)!);
        hlineSeriesRefs.current.delete(String(id));
      }
    }

    // Add/update lines
    for (const price of hlines) {
      const id = String(price);
      if (!hlineSeriesRefs.current.has(id)) {
        const series = chart.addSeries(LineSeries, {
          color: '#8b5cf6',
          lineWidth: 1,
          lineStyle: 2,
          priceFormat: { type: 'price', precision: digits },
        });
        hlineSeriesRefs.current.set(id, series);
      }
      const series = hlineSeriesRefs.current.get(id)!;
      series.setData([
        { time: firstTime, value: price },
        { time: lastTime, value: price },
      ]);
    }
  }, [hlines, digits, chartApiRef]);

  const handleAddHline = (price: number) => {
    if (!Number.isFinite(price) || price <= 0) return;
    setHlines((prev) => (prev.includes(price) ? prev : [...prev, price]));
  };

  const handleRemoveHline = (price: number) => {
    setHlines((prev) => prev.filter((p) => p !== price));
  };

  const handleTimeframeChange = (next: Timeframe) => {
    void loadCandles(symbol, next);
  };

  const lastPrice = currentQuote
    ? currentQuote.mid
    : candles[candles.length - 1]?.close ?? 0;

  return (
    <div className="flex flex-col h-full border border-[#252D3F] bg-[#131722]">
      <div className="flex flex-wrap items-center gap-2 p-2 border-b border-[#252D3F] bg-[#131722]">
        <div className="flex items-center gap-1 text-xs text-slate-400">
          <span className="font-mono tabular-nums text-slate-200">{symbol}</span>
          <span className="text-slate-500">·</span>
          <span className="text-slate-400">{timeframe}</span>
        </div>
        <div className="flex items-center gap-1 text-xs text-slate-400 ml-4">
          <span className="text-slate-300">Цена:</span>
          <span className="font-mono tabular-nums text-slate-200">
            {lastPrice ? lastPrice.toFixed(digits) : '—'}
          </span>
        </div>
        <div className="flex items-center gap-2 ml-4">
          <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showSma}
              onChange={(e) => setShowSma(e.target.checked)}
              className="accent-blue-500"
            />
            SMA {INDICATOR_PERIODS.sma}
          </label>
          <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showEma}
              onChange={(e) => setShowEma(e.target.checked)}
              className="accent-amber-500"
            />
            EMA {INDICATOR_PERIODS.ema}
          </label>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-slate-500">Линия:</span>
          <input
            type="number"
            className="text-xs bg-[#1E2536] border border-[#252D3F] rounded px-1 py-1 text-slate-200 focus:outline-none focus:border-blue-500"
            placeholder="Цена"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const val = Number.parseFloat((e.target as HTMLInputElement).value);
                if (Number.isFinite(val)) handleAddHline(val);
              }
            }}
          />
        </div>
      </div>

      <div className="flex-1 relative" ref={chartRef}>
        {candles.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 text-sm">
            Нет данных свечей
          </div>
        )}
      </div>

      {hlines.length > 0 && (
        <div className="flex flex-wrap gap-2 p-2 border-t border-[#252D3F] bg-[#131722] text-xs">
          <span className="text-slate-500">Уровни:</span>
          {hlines.map((price) => (
            <span
              key={price}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#1E2536] border border-[#252D3F]"
            >
              <span className="font-mono text-slate-200">{price.toFixed(digits)}</span>
              <button
                onClick={() => handleRemoveHline(price)}
                className="text-slate-500 hover:text-red-400"
                aria-label="Удалить уровень"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
