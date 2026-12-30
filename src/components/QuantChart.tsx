import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BellPlus,
  Camera,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer,
  Plus,
  RotateCcw,
  Ruler,
  Sliders,
  Square,
  TrendingDown,
  TrendingUp,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatPrice, getCandleRemainingSeconds } from '../services/marketFeed';
import {
  Candle,
  ChartDrawing,
  ChartStyle,
  DrawingTool,
  IndicatorConfig,
  MarketSymbol,
  Timeframe,
} from '../types/trading';
import {
  calculateATR,
  calculateBollingerBands,
  calculateDonchianChannel,
  calculateEMA,
  calculateMACD,
  calculatePivotPoints,
  calculateRSI,
  calculateVWAP,
  calculateWilliamsR,
  detectCandleTrigger,
  detectFVGs,
  detectSmashDays,
  toHeikinAshi,
} from '../utils/quantIndicators';

interface QuantChartProps {
  symbol: MarketSymbol;
  timeframe: Timeframe;
  candles: Candle[];
  config: IndicatorConfig;
  drawings: ChartDrawing[];
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUndoDrawing: () => void;
  onClearDrawings: () => void;
  riskPreview?: { entry: number; sl: number; tp: number } | null;
  onOpenIndicators?: () => void;
  onUpdateConfig?: (patch: Partial<IndicatorConfig>) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onQuickPriceAlert?: (price: number) => void;
}

const VerticalLineIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" className={className}>
    <line x1="8" y1="2" x2="8" y2="14" />
    <circle cx="8" cy="8" r="1.8" fill="currentColor" />
  </svg>
);

const ChannelIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className}>
    <line x1="2" y1="10" x2="14" y2="3" />
    <line x1="2" y1="14" x2="14" y2="7" />
  </svg>
);

export const QuantChart: React.FC<QuantChartProps> = ({
  symbol,
  timeframe,
  candles,
  config,
  drawings,
  activeTool,
  onSelectTool,
  onAddDrawing,
  onUndoDrawing,
  onClearDrawings,
  riskPreview,
  onOpenIndicators,
  onUpdateConfig,
  isExpanded = false,
  onToggleExpand,
  onQuickPriceAlert,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const priceCanvasRef = useRef<HTMLCanvasElement>(null);
  const wrCanvasRef = useRef<HTMLCanvasElement>(null);
  const rsiCanvasRef = useRef<HTMLCanvasElement>(null);
  const macdCanvasRef = useRef<HTMLCanvasElement>(null);
  const atrCanvasRef = useRef<HTMLCanvasElement>(null);

  const [visibleCount, setVisibleCount] = useState<number>(72);
  const [panOffset, setPanOffset] = useState<number>(0);
  const [priceScale, setPriceScale] = useState<number>(1);
  const [pricePanOffset, setPricePanOffset] = useState<number>(0);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [draftPoint, setDraftPoint] = useState<{ time: number; price: number } | null>(null);
  const [rulerPoints, setRulerPoints] = useState<{
    p1: { time: number; price: number; idx: number };
    p2: { time: number; price: number; idx: number };
  } | null>(null);
  const [pendingTextPoint, setPendingTextPoint] = useState<{ time: number; price: number } | null>(null);
  const [pendingTextValue, setPendingTextValue] = useState<string>('');
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(true);
  const [hideDrawings, setHideDrawings] = useState<boolean>(false);
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null);

  const [clockText, setClockText] = useState<string>(() => getCandleRemainingSeconds(timeframe).formatted);
  const [dragMode, setDragMode] = useState<'none' | 'pan' | 'yscale'>('none');
  const dragStartRef = useRef<{
    x: number;
    y: number;
    startPan: number;
    startPricePan: number;
    startPriceScale: number;
    priceSpan: number;
    plotW: number;
    plotH: number;
  } | null>(null);
  const pinchStartRef = useRef<{ dist: number; startVisible: number } | null>(null);

  const resetViewport = useCallback(() => {
    setPanOffset(0);
    setPriceScale(1);
    setPricePanOffset(0);
    setVisibleCount(72);
  }, []);

  useEffect(() => {
    setPanOffset(0);
    setPriceScale(1);
    setPricePanOffset(0);
    setDraftPoint(null);
    setRulerPoints(null);
    setPendingTextPoint(null);
  }, [symbol.id, timeframe]);

  useEffect(() => {
    setClockText(getCandleRemainingSeconds(timeframe).formatted);
    const timer = window.setInterval(() => {
      setClockText(getCandleRemainingSeconds(timeframe).formatted);
    }, 500);
    return () => clearInterval(timer);
  }, [timeframe]);

  // Keyboard shortcuts (Escape cancels active tool/draft, Ctrl+Z undoes drawing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setDraftPoint(null);
        setRulerPoints(null);
        setPendingTextPoint(null);
        onSelectTool('cursor');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        onUndoDrawing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSelectTool, onUndoDrawing]);

  // Display candles (Heikin-Ashi or Raw)
  const displayCandles = useMemo(
    () => (config.chartStyle === 'heikin_ashi' ? toHeikinAshi(candles) : candles),
    [candles, config.chartStyle]
  );

  // Compute all active indicators
  const bbData = useMemo(
    () =>
      config.showBollinger
        ? calculateBollingerBands(candles, config.bollingerLength, config.bollingerStdDev)
        : [],
    [candles, config.bollingerLength, config.bollingerStdDev, config.showBollinger]
  );
  const donchianData = useMemo(
    () => (config.showDonchian ? calculateDonchianChannel(candles, config.donchianPeriod) : []),
    [candles, config.donchianPeriod, config.showDonchian]
  );
  const emaFastData = useMemo(
    () => (config.showEmaFast ? calculateEMA(candles, config.emaFastPeriod) : []),
    [candles, config.showEmaFast, config.emaFastPeriod]
  );
  const emaSlowData = useMemo(
    () => (config.showEmaSlow ? calculateEMA(candles, config.emaSlowPeriod) : []),
    [candles, config.showEmaSlow, config.emaSlowPeriod]
  );
  const ema200Data = useMemo(
    () => (config.showEma200 ? calculateEMA(candles, config.ema200Period) : []),
    [candles, config.showEma200, config.ema200Period]
  );
  const vwapData = useMemo(
    () => (config.showVwap ? calculateVWAP(candles) : []),
    [candles, config.showVwap]
  );
  const pivotLevels = useMemo(
    () => (config.showPivotPoints ? calculatePivotPoints(candles) : null),
    [candles, config.showPivotPoints]
  );

  const wrData = useMemo(
    () => (config.showWilliams ? calculateWilliamsR(candles, config.williamsPeriod) : []),
    [candles, config.williamsPeriod, config.showWilliams]
  );
  const rsiData = useMemo(
    () => (config.showRsi ? calculateRSI(candles, config.rsiPeriod) : []),
    [candles, config.rsiPeriod, config.showRsi]
  );
  const macdData = useMemo(
    () =>
      config.showMacd
        ? calculateMACD(candles, config.macdFast, config.macdSlow, config.macdSignal)
        : [],
    [candles, config.showMacd, config.macdFast, config.macdSlow, config.macdSignal]
  );
  const atrData = useMemo(
    () => (config.showAtr ? calculateATR(candles, config.atrPeriod) : []),
    [candles, config.showAtr, config.atrPeriod]
  );

  const autoFVGs = useMemo(
    () => (config.showAutoFVG ? detectFVGs(candles) : []),
    [candles, config.showAutoFVG]
  );
  const smashSignals = useMemo(
    () => (config.showSmashDay ? detectSmashDays(candles, config.donchianPeriod) : []),
    [candles, config.donchianPeriod, config.showSmashDay]
  );
  const patternMarkers = useMemo(() => {
    if (!config.showCandlePatterns) return [];
    const markers: { index: number; type: 'HAMMER' | 'SHOOTING_STAR'; price: number }[] = [];
    const start = Math.max(0, candles.length - 90);
    for (let i = start; i < candles.length - 1; i++) {
      const p = detectCandleTrigger(candles[i]);
      if (p === 'HAMMER') {
        markers.push({ index: i, type: 'HAMMER', price: candles[i].low });
      } else if (p === 'SHOOTING_STAR') {
        markers.push({ index: i, type: 'SHOOTING_STAR', price: candles[i].high });
      }
    }
    return markers;
  }, [candles, config.showCandlePatterns]);

  // Visible slice
  const sliceRange = useMemo(() => {
    const total = candles.length;
    const count = Math.max(16, Math.min(180, visibleCount));
    const rightVirtualIdx = total - panOffset;
    const leftVirtualIdx = rightVirtualIdx - count;
    const startIdx = Math.max(0, leftVirtualIdx);
    const endIdx = Math.min(total, rightVirtualIdx);
    return { startIdx, endIdx, leftVirtualIdx, count };
  }, [candles.length, visibleCount, panOffset]);

  // Y scale bounds
  const priceBounds = useMemo(() => {
    const visible = displayCandles.slice(sliceRange.startIdx, sliceRange.endIdx);
    const refSlice = visible.length > 0 ? visible : displayCandles.slice(-24);
    if (refSlice.length === 0) return { min: 0, max: 1 };

    let min = Infinity;
    let max = -Infinity;

    if (visible.length > 0) {
      for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
        const c = displayCandles[i];
        if (!c) continue;
        if (c.low < min) min = c.low;
        if (c.high > max) max = c.high;

        if (config.showBollinger && bbData[i]) {
          if (bbData[i].lower !== null && bbData[i].lower! < min) min = bbData[i].lower!;
          if (bbData[i].upper !== null && bbData[i].upper! > max) max = bbData[i].upper!;
        }
        if (config.showDonchian && donchianData[i]) {
          if (donchianData[i].lower !== null && donchianData[i].lower! < min) min = donchianData[i].lower!;
          if (donchianData[i].upper !== null && donchianData[i].upper! > max) max = donchianData[i].upper!;
        }
        if (config.showEmaFast && emaFastData[i] !== null) {
          min = Math.min(min, emaFastData[i]!);
          max = Math.max(max, emaFastData[i]!);
        }
        if (config.showEmaSlow && emaSlowData[i] !== null) {
          min = Math.min(min, emaSlowData[i]!);
          max = Math.max(max, emaSlowData[i]!);
        }
        if (config.showEma200 && ema200Data[i] !== null) {
          min = Math.min(min, ema200Data[i]!);
          max = Math.max(max, ema200Data[i]!);
        }
      }
    } else {
      for (const c of refSlice) {
        if (c.low < min) min = c.low;
        if (c.high > max) max = c.high;
      }
    }

    if (riskPreview) {
      if (riskPreview.sl > 0) {
        min = Math.min(min, riskPreview.sl);
        max = Math.max(max, riskPreview.sl);
      }
      if (riskPreview.tp > 0) {
        min = Math.min(min, riskPreview.tp);
        max = Math.max(max, riskPreview.tp);
      }
    }

    const pad = (max - min) * 0.12 || symbol.volatility || 0.001;
    const autoMin = min - pad;
    const autoMax = max + pad;
    const center = (autoMin + autoMax) / 2 + pricePanOffset;
    const halfSpan = ((autoMax - autoMin) / 2) / Math.max(0.35, priceScale);
    return { min: center - halfSpan, max: center + halfSpan };
  }, [
    displayCandles,
    sliceRange,
    bbData,
    donchianData,
    emaFastData,
    emaSlowData,
    ema200Data,
    config.showBollinger,
    config.showDonchian,
    config.showEmaFast,
    config.showEmaSlow,
    config.showEma200,
    riskPreview,
    symbol.volatility,
    pricePanOffset,
    priceScale,
  ]);

  const RIGHT_AXIS_W = 86;
  const BOTTOM_AXIS_H = 26;

  // Convert coordinates to candle index, time & optionally snapped OHLC price
  const coordsToData = useCallback(
    (clientX: number, clientY: number, applyMagnet = true) => {
      const canvas = priceCanvasRef.current;
      if (!canvas || candles.length === 0) return null;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const plotW = Math.max(10, rect.width - RIGHT_AXIS_W);
      const plotH = Math.max(10, rect.height - BOTTOM_AXIS_H);

      const relX = Math.max(0, Math.min(1, x / plotW));
      const virtualIdx = Math.floor(sliceRange.leftVirtualIdx + relX * sliceRange.count);
      const candleIdx = Math.min(candles.length - 1, Math.max(0, virtualIdx));
      const candle = candles[candleIdx];

      const relY = Math.max(0, Math.min(1, y / plotH));
      let price = priceBounds.max - relY * (priceBounds.max - priceBounds.min);

      if (applyMagnet && magnetEnabled && candle) {
        const span = priceBounds.max - priceBounds.min || 1;
        const threshold = span * 0.035;
        const candidates = [candle.high, candle.low, candle.open, candle.close];
        let bestPrice = price;
        let bestDist = threshold;
        for (const p of candidates) {
          const dist = Math.abs(p - price);
          if (dist < bestDist) {
            bestDist = dist;
            bestPrice = p;
          }
        }
        price = bestPrice;
      }

      return {
        x,
        y,
        candleIdx,
        time: candle ? candle.time : candles[candles.length - 1].time,
        price: Number(price.toFixed(symbol.decimals)),
      };
    },
    [candles, sliceRange, priceBounds, symbol.decimals, magnetEnabled]
  );

  const hoveredInfo = useMemo(() => {
    if (!hoverPos || candles.length === 0 || !priceCanvasRef.current) return null;
    const rect = priceCanvasRef.current.getBoundingClientRect();
    const plotW = Math.max(10, rect.width - RIGHT_AXIS_W);
    if (hoverPos.x > plotW) return null;
    const virtualIdx = Math.floor(sliceRange.leftVirtualIdx + (hoverPos.x / plotW) * sliceRange.count);
    const idx = Math.min(candles.length - 1, Math.max(0, virtualIdx));
    return {
      idx,
      candle: candles[idx],
      bb: bbData[idx],
      emaFast: emaFastData[idx],
      emaSlow: emaSlowData[idx],
      ema200: ema200Data[idx],
      vwap: vwapData[idx],
      wr: wrData[idx],
      rsi: rsiData[idx],
      macd: macdData[idx],
      atr: atrData[idx],
    };
  }, [
    hoverPos,
    candles,
    sliceRange,
    bbData,
    emaFastData,
    emaSlowData,
    ema200Data,
    vwapData,
    wrData,
    rsiData,
    macdData,
    atrData,
  ]);

  // Helper to draw a simple continuous indicator line on main price canvas
  const drawSeriesLine = (
    ctx: CanvasRenderingContext2D,
    data: (number | null)[],
    color: string,
    width: number,
    startIdx: number,
    endIdx: number,
    indexToX: (i: number) => number,
    priceToY: (p: number) => number,
    dashed = false
  ) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [4, 4] : []);
    let started = false;
    for (let i = startIdx; i < endIdx; i++) {
      const val = data[i];
      if (val === null || val === undefined) continue;
      const x = indexToX(i);
      const y = priceToY(val);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Draw Main Price Canvas + Active Oscillators
  const drawCharts = useCallback(() => {
    const pCanvas = priceCanvasRef.current;
    if (!pCanvas || candles.length === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = pCanvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    pCanvas.width = Math.floor(rect.width * dpr);
    pCanvas.height = Math.floor(rect.height * dpr);
    const ctx = pCanvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    const plotW = w - RIGHT_AXIS_W;
    const plotH = h - BOTTOM_AXIS_H;

    ctx.fillStyle = '#0B0F17';
    ctx.fillRect(0, 0, w, h);

    const visLen = Math.max(1, sliceRange.count);
    const slotW = plotW / visLen;
    const candleW = Math.max(2, Math.min(20, slotW * 0.66));

    const priceToY = (p: number) => {
      const span = priceBounds.max - priceBounds.min || 1;
      return ((priceBounds.max - p) / span) * plotH;
    };

    const indexToX = (globalIdx: number) => {
      const local = globalIdx - sliceRange.leftVirtualIdx;
      return (local + 0.5) * slotW;
    };

    const timeToX = (t: number) => {
      let idx = candles.findIndex((c) => c.time >= t);
      if (idx === -1) idx = candles.length - 1;
      return indexToX(idx);
    };

    // Gridlines (Horizontal)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    const priceSteps = 6;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';

    for (let i = 0; i <= priceSteps; i++) {
      const p = priceBounds.min + ((priceBounds.max - priceBounds.min) * i) / priceSteps;
      const y = Math.round(priceToY(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(symbol.decimals), plotW + 8, y + 3);
    }

    // Vertical Gridlines & Time Axis
    const timeStep = Math.max(1, Math.floor(visLen / 7));
    ctx.textAlign = 'center';
    for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i += timeStep) {
      const x = Math.round(indexToX(i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, plotH);
      ctx.stroke();

      const dt = new Date(candles[i].time * 1000);
      const label =
        timeframe === 'H4'
          ? `${dt.getDate()}/${dt.getMonth() + 1} ${String(dt.getHours()).padStart(2, '0')}h`
          : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      ctx.fillStyle = '#64748B';
      ctx.fillText(label, x, plotH + 17);
    }

    // Clip plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    // 1. Pivot Points (if enabled)
    if (config.showPivotPoints && pivotLevels) {
      const pRows: { price: number; label: string; color: string }[] = [
        { price: pivotLevels.r2, label: 'R2', color: 'rgba(239, 68, 68, 0.55)' },
        { price: pivotLevels.r1, label: 'R1', color: 'rgba(248, 113, 113, 0.55)' },
        { price: pivotLevels.pp, label: 'PP', color: 'rgba(250, 204, 21, 0.65)' },
        { price: pivotLevels.s1, label: 'S1', color: 'rgba(52, 211, 153, 0.55)' },
        { price: pivotLevels.s2, label: 'S2', color: 'rgba(16, 185, 129, 0.55)' },
      ];
      pRows.forEach((row) => {
        const y = Math.round(priceToY(row.price)) + 0.5;
        if (y < 0 || y > plotH) return;
        ctx.strokeStyle = row.color;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = row.color;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${row.label} ${row.price.toFixed(symbol.decimals)}`, 6, y - 3);
      });
    }

    // 2. Auto-detected FVG Zones
    for (const fvg of autoFVGs) {
      const startX = Math.max(0, indexToX(fvg.index));
      const yTop = priceToY(fvg.top);
      const yBot = priceToY(fvg.bottom);
      const boxH = Math.max(2, yBot - yTop);
      ctx.fillStyle = fvg.type === 'BULLISH' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)';
      ctx.fillRect(startX, yTop, plotW - startX, boxH);
      ctx.strokeStyle = fvg.type === 'BULLISH' ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(startX, yTop, plotW - startX, boxH);
      ctx.fillStyle = fvg.type === 'BULLISH' ? '#34D399' : '#F87171';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(fvg.type === 'BULLISH' ? 'FVG+' : 'FVG-', plotW - 6, yTop + 10);
    }

    // 3. Bollinger Bands
    if (config.showBollinger && bbData.length > 0) {
      const drawBandLine = (
        getter: (pt: (typeof bbData)[0]) => number | null,
        color: string,
        width: number,
        dashed = false
      ) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dashed ? [4, 4] : []);
        let started = false;
        for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
          const val = getter(bbData[i]);
          if (val === null || val === undefined) continue;
          const x = indexToX(i);
          const y = priceToY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };

      ctx.beginPath();
      let firstFill = true;
      for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
        const u = bbData[i]?.upper;
        if (u === null || u === undefined) continue;
        const x = indexToX(i);
        const y = priceToY(u);
        if (firstFill) {
          ctx.moveTo(x, y);
          firstFill = false;
        } else {
          ctx.lineTo(x, y);
        }
      }
      for (let i = sliceRange.endIdx - 1; i >= sliceRange.startIdx; i--) {
        const l = bbData[i]?.lower;
        if (l === null || l === undefined) continue;
        ctx.lineTo(indexToX(i), priceToY(l));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.04)';
      ctx.fill();

      drawBandLine((p) => p.upper, config.bollingerUpperColor, 1.5);
      drawBandLine((p) => p.middle, config.bollingerMiddleColor, 1.25, true);
      drawBandLine((p) => p.lower, config.bollingerLowerColor, 1.5);
    }

    // 4. Donchian Channel
    if (config.showDonchian && donchianData.length > 0) {
      drawSeriesLine(
        ctx,
        donchianData.map((d) => d.upper),
        'rgba(245, 158, 11, 0.65)',
        1,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY,
        true
      );
      drawSeriesLine(
        ctx,
        donchianData.map((d) => d.lower),
        'rgba(245, 158, 11, 0.65)',
        1,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY,
        true
      );
    }

    // 5. EMAs & VWAP
    if (config.showEma200 && ema200Data.length > 0) {
      drawSeriesLine(
        ctx,
        ema200Data,
        config.ema200Color,
        1.8,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY
      );
    }
    if (config.showEmaSlow && emaSlowData.length > 0) {
      drawSeriesLine(
        ctx,
        emaSlowData,
        config.emaSlowColor,
        1.6,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY
      );
    }
    if (config.showEmaFast && emaFastData.length > 0) {
      drawSeriesLine(
        ctx,
        emaFastData,
        config.emaFastColor,
        1.5,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY
      );
    }
    if (config.showVwap && vwapData.length > 0) {
      drawSeriesLine(
        ctx,
        vwapData,
        config.vwapColor,
        1.5,
        sliceRange.startIdx,
        sliceRange.endIdx,
        indexToX,
        priceToY,
        true
      );
    }

    // 6. Candlesticks (Standard / Hollow / Heikin-Ashi)
    for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
      const c = displayCandles[i];
      if (!c) continue;
      const x = indexToX(i);
      const isBull = c.close >= c.open;
      const color = isBull ? '#10B981' : '#EF4444';

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, yHigh);
      ctx.lineTo(x, yLow);
      ctx.stroke();

      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      if (config.chartStyle === 'hollow' && isBull) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(x - candleW / 2, bodyTop, candleW, bodyH);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
      }
    }

    // 7. Smash Day Liquidity Markers
    for (const s of smashSignals) {
      if (s.index < sliceRange.startIdx || s.index >= sliceRange.endIdx) continue;
      const x = indexToX(s.index);
      const y = priceToY(s.price);
      ctx.fillStyle = s.type === 'BULLISH' ? '#34D399' : '#FB7185';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      if (s.type === 'BULLISH') {
        ctx.fillText('▲ SMASH', x, Math.min(plotH - 6, y + 14));
      } else {
        ctx.fillText('▼ SMASH', x, Math.max(12, y - 8));
      }
    }

    // 8. Candle Trigger Pattern Markers (Martillo / Estrella Fugaz)
    for (const pm of patternMarkers) {
      if (pm.index < sliceRange.startIdx || pm.index >= sliceRange.endIdx) continue;
      const x = indexToX(pm.index);
      const y = priceToY(pm.price);
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      if (pm.type === 'HAMMER') {
        ctx.fillStyle = '#10B981';
        ctx.fillText('M', x, Math.min(plotH - 8, y + 23));
      } else {
        ctx.fillStyle = '#F87171';
        ctx.fillText('EF', x, Math.max(12, y - 18));
      }
    }

    // 9. User Drawings (unless hidden)
    if (!hideDrawings) {
      for (const d of drawings) {
        if (d.type === 'hline_red' || d.type === 'hline_green') {
          const y = Math.round(priceToY(d.p1.price)) + 0.5;
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = d.color;
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(
            `${d.type === 'hline_red' ? 'RES/LIQ' : 'SOP/LIQ'} ${d.p1.price.toFixed(symbol.decimals)}`,
            10,
            y - 5
          );
        } else if (d.type === 'vline') {
          const x = Math.round(timeToX(d.p1.time)) + 0.5;
          ctx.strokeStyle = d.color || '#A855F7';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, plotH);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (d.type === 'ray') {
          const x = timeToX(d.p1.time);
          const y = Math.round(priceToY(d.p1.price)) + 0.5;
          ctx.strokeStyle = d.color || '#38BDF8';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.fillStyle = d.color || '#38BDF8';
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fill();
        } else if (d.type === 'trendline' && d.p2) {
          const x1 = timeToX(d.p1.time);
          const y1 = priceToY(d.p1.price);
          const x2 = timeToX(d.p2.time);
          const y2 = priceToY(d.p2.price);
          ctx.strokeStyle = d.color || '#F59E0B';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else if (d.type === 'channel' && d.p2) {
          const x1 = timeToX(d.p1.time);
          const y1 = priceToY(d.p1.price);
          const x2 = timeToX(d.p2.time);
          const y2 = priceToY(d.p2.price);
          const offset = Math.max(24, Math.abs(y2 - y1) * 0.45);
          ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
          ctx.beginPath();
          ctx.moveTo(x1, y1 - offset / 2);
          ctx.lineTo(x2, y2 - offset / 2);
          ctx.lineTo(x2, y2 + offset / 2);
          ctx.lineTo(x1, y1 + offset / 2);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = d.color || '#F59E0B';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(x1, y1 - offset / 2);
          ctx.lineTo(x2, y2 - offset / 2);
          ctx.moveTo(x1, y1 + offset / 2);
          ctx.lineTo(x2, y2 + offset / 2);
          ctx.stroke();
        } else if (d.type === 'fvg_rect' && d.p2) {
          const x1 = timeToX(d.p1.time);
          const y1 = priceToY(d.p1.price);
          const x2 = timeToX(d.p2.time);
          const y2 = priceToY(d.p2.price);
          const rx = Math.min(x1, x2);
          const ry = Math.min(y1, y2);
          const rw = Math.max(8, Math.abs(x2 - x1));
          const rh = Math.max(6, Math.abs(y2 - y1));
          ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.fillStyle = '#38BDF8';
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText('ZONA FVG', rx + 4, ry + 12);
        } else if (d.type === 'fibonacci' && d.p2) {
          const x1 = Math.min(timeToX(d.p1.time), timeToX(d.p2.time));
          const x2 = Math.max(timeToX(d.p1.time), timeToX(d.p2.time), x1 + 140);
          const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
          const diff = d.p2.price - d.p1.price;
          levels.forEach((lvl) => {
            const p = d.p1.price + diff * lvl;
            const y = Math.round(priceToY(p)) + 0.5;
            const isKey = lvl === 0.382 || lvl === 0.5 || lvl === 0.618;
            ctx.strokeStyle = isKey ? '#F59E0B' : 'rgba(148, 163, 184, 0.45)';
            ctx.lineWidth = isKey ? 1.3 : 1;
            ctx.setLineDash(isKey ? [] : [3, 3]);
            ctx.beginPath();
            ctx.moveTo(x1, y);
            ctx.lineTo(Math.min(plotW, x2), y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = isKey ? '#FBBF24' : '#94A3B8';
            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(`${(lvl * 100).toFixed(1)}% · ${p.toFixed(symbol.decimals)}`, x1 + 4, y - 3);
          });
        } else if ((d.type === 'long_pos' || d.type === 'short_pos') && d.p2) {
          const x1 = Math.min(timeToX(d.p1.time), timeToX(d.p2.time));
          const x2 = Math.max(timeToX(d.p1.time), timeToX(d.p2.time), x1 + 110);
          const bw = Math.min(plotW - x1, x2 - x1);
          const entry = d.p1.price;
          const slDist = Math.max(symbol.volatility * 0.2 || 0.0001, Math.abs(d.p1.price - d.p2.price));
          const isLong = d.type === 'long_pos';
          const sl = isLong ? entry - slDist : entry + slDist;
          const tp = isLong ? entry + slDist * 2 : entry - slDist * 2;

          const yEntry = priceToY(entry);
          const ySL = priceToY(sl);
          const yTP = priceToY(tp);

          // TP profit zone (green)
          const tpTop = Math.min(yEntry, yTP);
          const tpH = Math.abs(yEntry - yTP);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
          ctx.fillRect(x1, tpTop, bw, tpH);
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x1, tpTop, bw, tpH);

          // SL loss zone (red)
          const slTop = Math.min(yEntry, ySL);
          const slH = Math.abs(yEntry - ySL);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
          ctx.fillRect(x1, slTop, bw, slH);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
          ctx.strokeRect(x1, slTop, bw, slH);

          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#34D399';
          ctx.fillText(`TP 1:2 (${tp.toFixed(symbol.decimals)})`, x1 + 5, isLong ? tpTop + 12 : tpTop + tpH - 4);
          ctx.fillStyle = '#F87171';
          ctx.fillText(`SL (${sl.toFixed(symbol.decimals)})`, x1 + 5, isLong ? slTop + slH - 4 : slTop + 12);
        } else if (d.type === 'text_note' && d.label) {
          const x = timeToX(d.p1.time);
          const y = priceToY(d.p1.price);
          ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
          const tw = ctx.measureText(d.label).width + 14;
          ctx.fillStyle = 'rgba(17, 24, 39, 0.9)';
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1;
          ctx.fillRect(x - 4, y - 20, tw, 20);
          ctx.strokeRect(x - 4, y - 20, tw, 20);
          ctx.fillStyle = '#FDE68A';
          ctx.textAlign = 'left';
          ctx.fillText(d.label, x + 3, y - 6);
        }
      }
    }

    // 10. Risk Preview Overlay (from Risk Calculator)
    if (riskPreview && riskPreview.entry > 0) {
      const drawRiskLine = (price: number, color: string, label: string) => {
        if (price <= 0) return;
        const y = Math.round(priceToY(price)) + 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${label} ${price.toFixed(symbol.decimals)}`, plotW - 8, y - 4);
      };
      drawRiskLine(riskPreview.entry, '#F59E0B', 'ENTRADA');
      drawRiskLine(riskPreview.sl, '#EF4444', 'SL');
      drawRiskLine(riskPreview.tp, '#10B981', 'TP (1:2)');
    }

    // 11. Active Ruler Measurement Box (TradingView style)
    if (rulerPoints) {
      const x1 = indexToX(rulerPoints.p1.idx);
      const y1 = priceToY(rulerPoints.p1.price);
      const x2 = indexToX(rulerPoints.p2.idx);
      const y2 = priceToY(rulerPoints.p2.price);
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.max(2, Math.abs(x2 - x1));
      const rh = Math.max(2, Math.abs(y2 - y1));
      const diff = rulerPoints.p2.price - rulerPoints.p1.price;
      const pct = rulerPoints.p1.price !== 0 ? (diff / rulerPoints.p1.price) * 100 : 0;
      const bars = Math.abs(rulerPoints.p2.idx - rulerPoints.p1.idx);
      const isPos = diff >= 0;

      ctx.fillStyle = isPos ? 'rgba(56, 189, 248, 0.14)' : 'rgba(239, 68, 68, 0.14)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = isPos ? '#38BDF8' : '#F87171';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(rx, ry, rw, rh);

      const label = `${isPos ? '+' : ''}${diff.toFixed(symbol.decimals)} (${isPos ? '+' : ''}${pct.toFixed(2)}%) · ${bars} velas`;
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const lw = ctx.measureText(label).width + 16;
      const bx = Math.max(6, Math.min(plotW - lw - 6, (x1 + x2) / 2 - lw / 2));
      const by = isPos ? Math.max(6, ry - 26) : Math.min(plotH - 26, ry + rh + 6);
      ctx.fillStyle = isPos ? '#0369A1' : '#991B1B';
      ctx.fillRect(bx, by, lw, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.fillText(label, bx + lw / 2, by + 15);
    }

    // 12. Draft second-point preview while drawing
    if (draftPoint && hoverPos && activeTool !== 'cursor') {
      const x1 = timeToX(draftPoint.time);
      const y1 = priceToY(draftPoint.price);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(hoverPos.x, hoverPos.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 13. Crosshair inside plot
    if (hoverPos && hoverPos.x <= plotW && hoverPos.y <= plotH) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverPos.x, 0);
      ctx.lineTo(hoverPos.x, plotH);
      ctx.moveTo(0, hoverPos.y);
      ctx.lineTo(plotW, hoverPos.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    // Axis Borders
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, h);
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(w, plotH + 0.5);
    ctx.stroke();

    // Live Price & Reloj de Vela tag on right axis
    const lastCandle = candles[candles.length - 1];
    if (lastCandle) {
      const liveY = Math.max(12, Math.min(plotH - 28, priceToY(lastCandle.close)));
      const isUp = lastCandle.close >= lastCandle.open;
      const badgeColor = isUp ? '#10B981' : '#EF4444';

      ctx.strokeStyle = isUp ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, liveY);
      ctx.lineTo(plotW, liveY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = badgeColor;
      ctx.fillRect(plotW + 1, liveY - 10, RIGHT_AXIS_W - 2, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(lastCandle.close.toFixed(symbol.decimals), plotW + RIGHT_AXIS_W / 2, liveY + 4);

      if (config.showCandleClock) {
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(plotW + 1, liveY + 11, RIGHT_AXIS_W - 2, 17);
        ctx.fillStyle = '#FBBF24';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillText(clockText, plotW + RIGHT_AXIS_W / 2, liveY + 23);
      }
    }

    // Hover price tag
    if (hoverPos && hoverPos.x <= plotW && hoverPos.y <= plotH) {
      const hoverPrice =
        priceBounds.max - (hoverPos.y / plotH) * (priceBounds.max - priceBounds.min);
      ctx.fillStyle = '#334155';
      ctx.fillRect(plotW + 1, hoverPos.y - 9, RIGHT_AXIS_W - 2, 18);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(hoverPrice.toFixed(symbol.decimals), plotW + RIGHT_AXIS_W / 2, hoverPos.y + 3);
    }

    // --- SYNCHRONIZED OSCILLATOR PANES ---
    const initOscCanvas = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return null;
      canvas.width = Math.floor(r.width * dpr);
      canvas.height = Math.floor(r.height * dpr);
      const c2d = canvas.getContext('2d');
      if (!c2d) return null;
      c2d.scale(dpr, dpr);
      const ww = r.width;
      const wh = r.height;
      const wPlotW = ww - RIGHT_AXIS_W;
      c2d.fillStyle = '#0B0F17';
      c2d.fillRect(0, 0, ww, wh);
      return { wCtx: c2d, ww, wh, wPlotW };
    };

    const drawOscFooterAndCrosshair = (
      wCtx: CanvasRenderingContext2D,
      wh: number,
      wPlotW: number,
      badgeVal: number | null,
      badgeText: string,
      badgeBg: string,
      valToY: (v: number) => number
    ) => {
      if (hoverPos && hoverPos.x <= wPlotW) {
        wCtx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
        wCtx.setLineDash([3, 3]);
        wCtx.beginPath();
        wCtx.moveTo(hoverPos.x, 0);
        wCtx.lineTo(hoverPos.x, wh);
        wCtx.stroke();
        wCtx.setLineDash([]);
      }
      wCtx.strokeStyle = '#1E293B';
      wCtx.beginPath();
      wCtx.moveTo(wPlotW + 0.5, 0);
      wCtx.lineTo(wPlotW + 0.5, wh);
      wCtx.stroke();

      if (badgeVal !== null) {
        const wy = Math.max(10, Math.min(wh - 12, valToY(badgeVal)));
        wCtx.fillStyle = badgeBg;
        wCtx.fillRect(wPlotW + 1, wy - 9, RIGHT_AXIS_W - 2, 18);
        wCtx.fillStyle = '#FFFFFF';
        wCtx.font = '600 10px "JetBrains Mono", monospace';
        wCtx.textAlign = 'center';
        wCtx.fillText(badgeText, wPlotW + RIGHT_AXIS_W / 2, wy + 3);
      }
    };

    // A) Williams %R
    if (config.showWilliams) {
      const pane = initOscCanvas(wrCanvasRef.current);
      if (pane) {
        const { wCtx, wh, wPlotW } = pane;
        const wrToY = (val: number) => ((-val) / 100) * (wh - 16) + 8;

        const yOB = wrToY(config.williamsOverbought);
        const yOS = wrToY(config.williamsOversold);
        wCtx.fillStyle = 'rgba(239, 68, 68, 0.08)';
        wCtx.fillRect(0, 8, wPlotW, Math.max(0, yOB - 8));
        wCtx.fillStyle = 'rgba(16, 185, 129, 0.08)';
        wCtx.fillRect(0, yOS, wPlotW, Math.max(0, wh - 8 - yOS));

        [config.williamsOverbought, -50, config.williamsOversold].forEach((lvl) => {
          const y = Math.round(wrToY(lvl)) + 0.5;
          wCtx.strokeStyle = lvl === -50 ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.35)';
          wCtx.setLineDash([4, 4]);
          wCtx.beginPath();
          wCtx.moveTo(0, y);
          wCtx.lineTo(wPlotW, y);
          wCtx.stroke();
          wCtx.setLineDash([]);
          wCtx.fillStyle = '#64748B';
          wCtx.font = '10px "JetBrains Mono", monospace';
          wCtx.textAlign = 'left';
          wCtx.fillText(String(lvl), wPlotW + 8, y + 3);
        });

        wCtx.save();
        wCtx.beginPath();
        wCtx.rect(0, 0, wPlotW, wh);
        wCtx.clip();
        drawSeriesLine(
          wCtx,
          wrData,
          '#38BDF8',
          1.6,
          sliceRange.startIdx,
          sliceRange.endIdx,
          indexToX,
          wrToY
        );
        wCtx.restore();

        const lastWr = wrData[wrData.length - 1] ?? null;
        const bg =
          lastWr !== null && lastWr > config.williamsOverbought
            ? '#EF4444'
            : lastWr !== null && lastWr < config.williamsOversold
              ? '#10B981'
              : '#0284C7';
        drawOscFooterAndCrosshair(
          wCtx,
          wh,
          wPlotW,
          lastWr,
          lastWr !== null ? lastWr.toFixed(1) : '',
          bg,
          wrToY
        );
      }
    }

    // B) RSI
    if (config.showRsi) {
      const pane = initOscCanvas(rsiCanvasRef.current);
      if (pane) {
        const { wCtx, wh, wPlotW } = pane;
        const rsiToY = (val: number) => ((100 - val) / 100) * (wh - 16) + 8;

        const yOB = rsiToY(config.rsiOverbought);
        const yOS = rsiToY(config.rsiOversold);
        wCtx.fillStyle = 'rgba(239, 68, 68, 0.08)';
        wCtx.fillRect(0, 8, wPlotW, Math.max(0, yOB - 8));
        wCtx.fillStyle = 'rgba(16, 185, 129, 0.08)';
        wCtx.fillRect(0, yOS, wPlotW, Math.max(0, wh - 8 - yOS));

        [config.rsiOverbought, 50, config.rsiOversold].forEach((lvl) => {
          const y = Math.round(rsiToY(lvl)) + 0.5;
          wCtx.strokeStyle = lvl === 50 ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.35)';
          wCtx.setLineDash([4, 4]);
          wCtx.beginPath();
          wCtx.moveTo(0, y);
          wCtx.lineTo(wPlotW, y);
          wCtx.stroke();
          wCtx.setLineDash([]);
          wCtx.fillStyle = '#64748B';
          wCtx.font = '10px "JetBrains Mono", monospace';
          wCtx.textAlign = 'left';
          wCtx.fillText(String(lvl), wPlotW + 8, y + 3);
        });

        wCtx.save();
        wCtx.beginPath();
        wCtx.rect(0, 0, wPlotW, wh);
        wCtx.clip();
        drawSeriesLine(
          wCtx,
          rsiData,
          '#A855F7',
          1.6,
          sliceRange.startIdx,
          sliceRange.endIdx,
          indexToX,
          rsiToY
        );
        wCtx.restore();

        const lastRsi = rsiData[rsiData.length - 1] ?? null;
        const bg =
          lastRsi !== null && lastRsi >= config.rsiOverbought
            ? '#EF4444'
            : lastRsi !== null && lastRsi <= config.rsiOversold
              ? '#10B981'
              : '#7E22CE';
        drawOscFooterAndCrosshair(
          wCtx,
          wh,
          wPlotW,
          lastRsi,
          lastRsi !== null ? lastRsi.toFixed(1) : '',
          bg,
          rsiToY
        );
      }
    }

    // C) MACD
    if (config.showMacd && macdData.length > 0) {
      const pane = initOscCanvas(macdCanvasRef.current);
      if (pane) {
        const { wCtx, wh, wPlotW } = pane;
        let maxAbs = 0.0001;
        for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
          const pt = macdData[i];
          if (!pt) continue;
          if (pt.macd !== null) maxAbs = Math.max(maxAbs, Math.abs(pt.macd));
          if (pt.signal !== null) maxAbs = Math.max(maxAbs, Math.abs(pt.signal));
          if (pt.histogram !== null) maxAbs = Math.max(maxAbs, Math.abs(pt.histogram));
        }
        const mToY = (v: number) => wh / 2 - (v / maxAbs) * (wh / 2 - 10);
        const yZero = Math.round(mToY(0)) + 0.5;
        wCtx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        wCtx.setLineDash([4, 4]);
        wCtx.beginPath();
        wCtx.moveTo(0, yZero);
        wCtx.lineTo(wPlotW, yZero);
        wCtx.stroke();
        wCtx.setLineDash([]);

        wCtx.save();
        wCtx.beginPath();
        wCtx.rect(0, 0, wPlotW, wh);
        wCtx.clip();

        // Histogram bars
        for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
          const hVal = macdData[i]?.histogram;
          if (hVal === null || hVal === undefined) continue;
          const x = indexToX(i);
          const yVal = mToY(hVal);
          wCtx.fillStyle = hVal >= 0 ? 'rgba(16, 185, 129, 0.55)' : 'rgba(239, 68, 68, 0.55)';
          const barW = Math.max(1.5, candleW * 0.72);
          wCtx.fillRect(x - barW / 2, Math.min(yZero, yVal), barW, Math.max(1, Math.abs(yVal - yZero)));
        }

        drawSeriesLine(
          wCtx,
          macdData.map((d) => d.macd),
          '#38BDF8',
          1.4,
          sliceRange.startIdx,
          sliceRange.endIdx,
          indexToX,
          mToY
        );
        drawSeriesLine(
          wCtx,
          macdData.map((d) => d.signal),
          '#F59E0B',
          1.3,
          sliceRange.startIdx,
          sliceRange.endIdx,
          indexToX,
          mToY
        );
        wCtx.restore();

        const lastM = macdData[macdData.length - 1]?.macd ?? null;
        drawOscFooterAndCrosshair(
          wCtx,
          wh,
          wPlotW,
          lastM,
          lastM !== null ? lastM.toFixed(Math.min(4, symbol.decimals)) : '',
          lastM !== null && lastM >= 0 ? '#059669' : '#DC2626',
          mToY
        );
      }
    }

    // D) ATR
    if (config.showAtr && atrData.length > 0) {
      const pane = initOscCanvas(atrCanvasRef.current);
      if (pane) {
        const { wCtx, wh, wPlotW } = pane;
        let minA = Infinity;
        let maxA = -Infinity;
        for (let i = sliceRange.startIdx; i < sliceRange.endIdx; i++) {
          const v = atrData[i];
          if (v === null || v === undefined) continue;
          if (v < minA) minA = v;
          if (v > maxA) maxA = v;
        }
        if (!isFinite(minA)) {
          minA = 0;
          maxA = 1;
        }
        const spanA = maxA - minA || 1;
        const atrToY = (v: number) => wh - 10 - ((v - minA) / spanA) * (wh - 20);

        wCtx.save();
        wCtx.beginPath();
        wCtx.rect(0, 0, wPlotW, wh);
        wCtx.clip();
        drawSeriesLine(
          wCtx,
          atrData,
          '#F59E0B',
          1.5,
          sliceRange.startIdx,
          sliceRange.endIdx,
          indexToX,
          atrToY
        );
        wCtx.restore();

        const lastAtr = atrData[atrData.length - 1] ?? null;
        drawOscFooterAndCrosshair(
          wCtx,
          wh,
          wPlotW,
          lastAtr,
          lastAtr !== null ? lastAtr.toFixed(symbol.decimals) : '',
          '#D97706',
          atrToY
        );
      }
    }
  }, [
    candles,
    displayCandles,
    sliceRange,
    priceBounds,
    symbol.decimals,
    timeframe,
    pivotLevels,
    autoFVGs,
    config,
    bbData,
    donchianData,
    emaFastData,
    emaSlowData,
    ema200Data,
    vwapData,
    smashSignals,
    patternMarkers,
    drawings,
    hideDrawings,
    riskPreview,
    rulerPoints,
    draftPoint,
    hoverPos,
    activeTool,
    clockText,
    wrData,
    rsiData,
    macdData,
    atrData,
  ]);

  useEffect(() => {
    drawCharts();
  }, [drawCharts]);

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      drawCharts();
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [drawCharts]);

  // Non-passive mouse wheel zoom on main + oscillator canvases
  useEffect(() => {
    const canvases = [
      priceCanvasRef.current,
      wrCanvasRef.current,
      rsiCanvasRef.current,
      macdCanvasRef.current,
      atrCanvasRef.current,
    ];
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = Math.max(2, Math.round(Math.abs(e.deltaY) / 25));
      const delta = e.deltaY > 0 ? step : -step;
      setVisibleCount((prev) => Math.max(16, Math.min(180, prev + delta)));
    };
    canvases.forEach((c) => c?.addEventListener('wheel', onNativeWheel, { passive: false }));
    return () => {
      canvases.forEach((c) => c?.removeEventListener('wheel', onNativeWheel));
    };
  }, [config.showWilliams, config.showRsi, config.showMacd, config.showAtr]);

  const placeDrawingPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (activeTool === 'cursor') return;
      const pt = coordsToData(clientX, clientY, activeTool !== 'text_note');
      if (!pt) return;

      if (activeTool === 'ruler') {
        if (!draftPoint) {
          setRulerPoints(null);
          setDraftPoint({ time: pt.time, price: pt.price });
        } else {
          const idx1 = candles.findIndex((c) => c.time >= draftPoint.time);
          setRulerPoints({
            p1: { time: draftPoint.time, price: draftPoint.price, idx: idx1 >= 0 ? idx1 : 0 },
            p2: { time: pt.time, price: pt.price, idx: pt.candleIdx },
          });
          setDraftPoint(null);
        }
        return;
      }

      if (activeTool === 'text_note') {
        setPendingTextPoint({ time: pt.time, price: pt.price });
        setPendingTextValue('');
        return;
      }

      if (activeTool === 'hline_red' || activeTool === 'hline_green' || activeTool === 'vline' || activeTool === 'ray') {
        const color =
          activeTool === 'hline_red'
            ? '#EF4444'
            : activeTool === 'hline_green'
              ? '#10B981'
              : activeTool === 'vline'
                ? '#A855F7'
                : '#38BDF8';
        onAddDrawing({
          id: `drw-${Date.now()}`,
          symbolId: symbol.id,
          type: activeTool,
          color,
          p1: { time: pt.time, price: pt.price },
        });
        onSelectTool('cursor');
        return;
      }

      if (!draftPoint) {
        setDraftPoint({ time: pt.time, price: pt.price });
      } else {
        const color =
          activeTool === 'trendline' || activeTool === 'channel'
            ? '#F59E0B'
            : activeTool === 'fvg_rect'
              ? '#38BDF8'
              : activeTool === 'long_pos'
                ? '#10B981'
                : activeTool === 'short_pos'
                  ? '#EF4444'
                  : '#FBBF24';
        onAddDrawing({
          id: `drw-${Date.now()}`,
          symbolId: symbol.id,
          type: activeTool,
          color,
          p1: draftPoint,
          p2: { time: pt.time, price: pt.price },
        });
        setDraftPoint(null);
        onSelectTool('cursor');
      }
    },
    [activeTool, candles, coordsToData, draftPoint, onAddDrawing, onSelectTool, symbol.id]
  );

  const beginPanOrScale = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = priceCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const plotW = Math.max(100, rect.width - RIGHT_AXIS_W);
      const plotH = Math.max(100, rect.height - BOTTOM_AXIS_H);
      const mode = localX > plotW ? 'yscale' : 'pan';

      setDragMode(mode);
      dragStartRef.current = {
        x: clientX,
        y: clientY,
        startPan: panOffset,
        startPricePan: pricePanOffset,
        startPriceScale: priceScale,
        priceSpan: priceBounds.max - priceBounds.min,
        plotW,
        plotH,
      };
    },
    [panOffset, priceBounds.max, priceBounds.min, pricePanOffset, priceScale]
  );

  const updatePanOrScale = useCallback(
    (clientX: number, clientY: number) => {
      if (dragMode === 'none' || !dragStartRef.current) return;
      const st = dragStartRef.current;
      const dx = clientX - st.x;
      const dy = clientY - st.y;

      if (dragMode === 'yscale') {
        const factor = Math.exp(-dy * 0.008);
        setPriceScale(Math.max(0.35, Math.min(3.5, st.startPriceScale * factor)));
        return;
      }

      const barsPerPx = sliceRange.count / st.plotW;
      const deltaBars = Math.round(dx * barsPerPx);
      const maxPan = Math.max(0, candles.length - 12);
      setPanOffset(Math.max(-12, Math.min(maxPan, st.startPan + deltaBars)));

      const pricePerPx = st.priceSpan / st.plotH;
      setPricePanOffset(st.startPricePan + dy * pricePerPx);
    },
    [candles.length, dragMode, sliceRange.count]
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (activeTool === 'cursor') {
      if (rulerPoints) setRulerPoints(null);
      beginPanOrScale(e.clientX, e.clientY);
      return;
    }
    placeDrawingPoint(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = priceCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    setHoverPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    updatePanOrScale(e.clientX, e.clientY);
  };

  const handleMouseUp = () => {
    setDragMode('none');
    dragStartRef.current = null;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      pinchStartRef.current = { dist: Math.max(1, dist), startVisible: visibleCount };
      setDragMode('none');
      dragStartRef.current = null;
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const canvas = priceCanvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        setHoverPos({ x: t.clientX - rect.left, y: t.clientY - rect.top });
      }
      if (activeTool !== 'cursor') {
        placeDrawingPoint(t.clientX, t.clientY);
      } else {
        if (rulerPoints) setRulerPoints(null);
        beginPanOrScale(t.clientX, t.clientY);
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const ratio = pinchStartRef.current.dist / Math.max(1, dist);
      setVisibleCount(Math.max(16, Math.min(180, Math.round(pinchStartRef.current.startVisible * ratio))));
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const canvas = priceCanvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        setHoverPos({ x: t.clientX - rect.left, y: t.clientY - rect.top });
      }
      updatePanOrScale(t.clientX, t.clientY);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
    if (e.touches.length === 0) {
      setDragMode('none');
      dragStartRef.current = null;
    }
  };

  // Export composite PNG snapshot (price canvas + active oscillators)
  const handleDownloadSnapshot = () => {
    const canvases = [
      priceCanvasRef.current,
      config.showWilliams ? wrCanvasRef.current : null,
      config.showRsi ? rsiCanvasRef.current : null,
      config.showMacd ? macdCanvasRef.current : null,
      config.showAtr ? atrCanvasRef.current : null,
    ].filter((c): c is HTMLCanvasElement => Boolean(c && c.width > 0 && c.height > 0));

    if (canvases.length === 0) return;

    const totalW = canvases[0].width;
    const totalH = canvases.reduce((acc, c) => acc + c.height, 0);
    const out = document.createElement('canvas');
    out.width = totalW;
    out.height = totalH;
    const oCtx = out.getContext('2d');
    if (!oCtx) return;

    let offsetY = 0;
    canvases.forEach((c) => {
      oCtx.drawImage(c, 0, offsetY);
      offsetY += c.height;
    });

    const link = document.createElement('a');
    link.download = `${symbol.ticker}_${timeframe}_TradingEagle.png`;
    link.href = out.toDataURL('image/png');
    link.click();
  };

  const handleConfirmTextNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTextPoint || !pendingTextValue.trim()) {
      setPendingTextPoint(null);
      return;
    }
    onAddDrawing({
      id: `drw-${Date.now()}`,
      symbolId: symbol.id,
      type: 'text_note',
      color: '#F59E0B',
      label: pendingTextValue.trim(),
      p1: pendingTextPoint,
    });
    setPendingTextPoint(null);
    setPendingTextValue('');
    onSelectTool('cursor');
  };

  const handleTriggerQuickAlert = () => {
    if (!onQuickPriceAlert) return;
    const fallbackPrice = candles[candles.length - 1]?.close ?? symbol.basePrice;
    let target = fallbackPrice;
    if (hoverPos && priceCanvasRef.current) {
      const rect = priceCanvasRef.current.getBoundingClientRect();
      const plotH = Math.max(10, rect.height - BOTTOM_AXIS_H);
      if (hoverPos.y >= 0 && hoverPos.y <= plotH) {
        target = priceBounds.max - (hoverPos.y / plotH) * (priceBounds.max - priceBounds.min);
      }
    }
    const formatted = Number(target.toFixed(symbol.decimals));
    onQuickPriceAlert(formatted);
    setAlertFeedback(`Alerta creada en ${formatted.toFixed(symbol.decimals)}`);
    window.setTimeout(() => setAlertFeedback(null), 2600);
  };

  const isViewportModified =
    panOffset !== 0 || priceScale !== 1 || pricePanOffset !== 0 || visibleCount !== 72;

  const lastCandle = candles[candles.length - 1];
  const activeCandle = hoveredInfo?.candle || lastCandle;
  const activeBB = hoveredInfo?.bb || bbData[bbData.length - 1];
  const activeEmaFast = hoveredInfo?.emaFast ?? emaFastData[emaFastData.length - 1];
  const activeEmaSlow = hoveredInfo?.emaSlow ?? emaSlowData[emaSlowData.length - 1];
  const activeEma200 = hoveredInfo?.ema200 ?? ema200Data[ema200Data.length - 1];
  const activeVwap = hoveredInfo?.vwap ?? vwapData[vwapData.length - 1];
  const activeWR = hoveredInfo?.wr ?? wrData[wrData.length - 1];
  const activeRsi = hoveredInfo?.rsi ?? rsiData[rsiData.length - 1];
  const activeMacd = hoveredInfo?.macd ?? macdData[macdData.length - 1];
  const activeAtr = hoveredInfo?.atr ?? atrData[atrData.length - 1];

  const tools: { id: DrawingTool; label: string; icon: React.ReactNode }[] = [
    { id: 'cursor', label: 'Mover / Cursor', icon: <MousePointer className="w-4 h-4" /> },
    { id: 'ruler', label: 'Regla (Medir % y Velas)', icon: <Ruler className="w-4 h-4 text-sky-400" /> },
    { id: 'trendline', label: 'Línea de Tendencia', icon: <TrendingUp className="w-4 h-4 text-amber-400" /> },
    { id: 'ray', label: 'Rayo Horizontal', icon: <ArrowUpRight className="w-4 h-4 text-sky-400" /> },
    { id: 'hline_red', label: 'Resistencia (Rojo)', icon: <Minus className="w-4 h-4 text-red-400" /> },
    { id: 'hline_green', label: 'Soporte (Verde)', icon: <Minus className="w-4 h-4 text-emerald-400" /> },
    { id: 'vline', label: 'Línea Vertical', icon: <VerticalLineIcon className="w-4 h-4 text-purple-400" /> },
    { id: 'channel', label: 'Canal Paralelo', icon: <ChannelIcon className="w-4 h-4 text-amber-300" /> },
    { id: 'fvg_rect', label: 'Rectángulo FVG / OB', icon: <Square className="w-4 h-4 text-sky-400" /> },
    { id: 'fibonacci', label: 'Retroceso Fibonacci', icon: <Layers className="w-4 h-4 text-amber-300" /> },
    { id: 'long_pos', label: 'Posición Compra (1:2)', icon: <TrendingUp className="w-4 h-4 text-emerald-400" /> },
    { id: 'short_pos', label: 'Posición Venta (1:2)', icon: <TrendingDown className="w-4 h-4 text-red-400" /> },
    { id: 'text_note', label: 'Etiqueta de Texto', icon: <Type className="w-4 h-4 text-amber-200" /> },
  ];

  const activePromptText = () => {
    switch (activeTool) {
      case 'ruler':
        return draftPoint
          ? 'Toca el segundo punto para medir variación, porcentaje y número de velas.'
          : 'Toca el punto inicial para medir con la regla.';
      case 'hline_red':
        return 'Toca el gráfico para marcar Resistencia / Liquidez Superior (Rojo).';
      case 'hline_green':
        return 'Toca el gráfico para marcar Soporte / Liquidez Inferior (Verde).';
      case 'vline':
        return 'Toca cualquier vela para trazar una línea vertical de sesión/hora.';
      case 'ray':
        return 'Toca un nivel para proyectar un rayo horizontal hacia la derecha.';
      case 'trendline':
        return draftPoint
          ? 'Toca el segundo punto para completar la línea de tendencia.'
          : 'Toca el primer punto de la línea de tendencia.';
      case 'channel':
        return draftPoint
          ? 'Toca el segundo punto para proyectar el canal paralelo.'
          : 'Toca el punto inicial del canal.';
      case 'fvg_rect':
        return draftPoint
          ? 'Toca la esquina opuesta para fijar el rectángulo FVG / Order Block.'
          : 'Toca la esquina inicial de la zona.';
      case 'fibonacci':
        return draftPoint
          ? 'Toca el extremo final (0% / 100%) para proyectar Fibonacci completo.'
          : 'Toca el origen del impulso para trazar Fibonacci.';
      case 'long_pos':
        return draftPoint
          ? 'Toca el nivel de Stop Loss abajo para proyectar automáticamente TP 1:2.'
          : 'Posición Compra: toca el precio de Entrada.';
      case 'short_pos':
        return draftPoint
          ? 'Toca el nivel de Stop Loss arriba para proyectar automáticamente TP 1:2.'
          : 'Posición Venta: toca el precio de Entrada.';
      case 'text_note':
        return 'Toca el lugar del gráfico donde quieres escribir tu nota o etiqueta.';
      default:
        return '';
    }
  };

  return (
    <div
      ref={containerRef}
      className="flex flex-col h-full bg-[#0B0F17] border border-slate-800 rounded-lg overflow-hidden select-none"
    >
      {/* Top TradingView-style Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#111827] border-b border-slate-800">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {/* Chart Style Selector */}
          {onUpdateConfig && (
            <div className="flex items-center gap-0.5 p-0.5 bg-[#0B0F17] border border-slate-800 rounded shrink-0">
              {(
                [
                  { id: 'candles', label: 'Velas' },
                  { id: 'hollow', label: 'Huecas' },
                  { id: 'heikin_ashi', label: 'Heikin-Ashi' },
                ] as { id: ChartStyle; label: string }[]
              ).map((st) => (
                <button
                  key={st.id}
                  onClick={() => onUpdateConfig({ chartStyle: st.id })}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    config.chartStyle === st.id
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          )}

          {/* TradingView "+ Indicadores" Button */}
          {onOpenIndicators && (
            <button
              onClick={onOpenIndicators}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Agregar o configurar indicadores técnicos"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Indicadores</span>
            </button>
          )}

          {/* Quick Price Alert Button */}
          {onQuickPriceAlert && (
            <button
              onClick={handleTriggerQuickAlert}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0B0F17] text-slate-200 hover:text-amber-300 hover:border-amber-500/40 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Crear alerta rápida en el precio actual"
            >
              <BellPlus className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden md:inline">Alerta</span>
            </button>
          )}

          <div className="h-4 w-px bg-slate-800 mx-0.5 shrink-0" />

          {/* Zoom & Reset Controls */}
          <button
            onClick={() => setVisibleCount((prev) => Math.max(16, prev - 10))}
            title="Ampliar gráfico (Zoom In)"
            className="p-1.5 rounded text-slate-300 hover:text-amber-300 hover:bg-slate-800/60 cursor-pointer shrink-0"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setVisibleCount((prev) => Math.min(180, prev + 10))}
            title="Alejar gráfico (Zoom Out)"
            className="p-1.5 rounded text-slate-300 hover:text-amber-300 hover:bg-slate-800/60 cursor-pointer shrink-0"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          {isViewportModified && (
            <button
              onClick={resetViewport}
              className="flex items-center gap-1 px-2 py-1 text-xs text-amber-300 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer whitespace-nowrap shrink-0"
              title="Centrar en última vela y escala automática"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Ajustar</span>
            </button>
          )}

          {/* Snapshot PNG & Fullscreen */}
          <button
            onClick={handleDownloadSnapshot}
            title="Guardar captura PNG del gráfico"
            className="p-1.5 rounded text-slate-300 hover:text-emerald-300 hover:bg-slate-800/60 cursor-pointer shrink-0"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>
          {onToggleExpand && (
            <button
              onClick={onToggleExpand}
              title={isExpanded ? 'Restaurar vista con paneles' : 'Expandir gráfico a pantalla completa'}
              className="p-1.5 rounded text-slate-300 hover:text-amber-300 hover:bg-slate-800/60 cursor-pointer shrink-0"
            >
              {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Live OHLC + Reloj de Vela */}
        <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-400">
          {alertFeedback && (
            <span className="text-emerald-400 font-sans font-medium">{alertFeedback}</span>
          )}
          {activeCandle && (
            <div className="hidden xl:flex items-center gap-2.5">
              <span>
                O <strong className="text-slate-200">{formatPrice(activeCandle.open, symbol.decimals)}</strong>
              </span>
              <span>
                H <strong className="text-emerald-400">{formatPrice(activeCandle.high, symbol.decimals)}</strong>
              </span>
              <span>
                L <strong className="text-red-400">{formatPrice(activeCandle.low, symbol.decimals)}</strong>
              </span>
              <span>
                C <strong className="text-slate-100">{formatPrice(activeCandle.close, symbol.decimals)}</strong>
              </span>
            </div>
          )}
          {config.showCandleClock && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-900 border border-slate-800 rounded text-amber-300 whitespace-nowrap shrink-0">
              <Crosshair className="w-3 h-3 text-amber-400" />
              <span>Cierre {timeframe}: {clockText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Active Drawing Prompt */}
      {activeTool !== 'cursor' && (
        <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-xs text-amber-300 flex items-center justify-between gap-2">
          <span>{activePromptText()}</span>
          <button
            onClick={() => {
              setDraftPoint(null);
              setPendingTextPoint(null);
              onSelectTool('cursor');
            }}
            className="text-slate-300 hover:text-white underline cursor-pointer shrink-0"
          >
            Cancelar (Esc)
          </button>
        </div>
      )}

      {/* Inline Text Note Prompt (no window.prompt) */}
      {pendingTextPoint && (
        <form
          onSubmit={handleConfirmTextNote}
          className="px-3 py-2 bg-[#111827] border-b border-amber-500/40 flex items-center gap-2 text-xs"
        >
          <span className="text-amber-300 font-medium shrink-0">Texto en gráfico:</span>
          <input
            type="text"
            autoFocus
            value={pendingTextValue}
            onChange={(e) => setPendingTextValue(e.target.value)}
            placeholder="Ej. Liquidez Asia, Order Block M15, Esperar cierre..."
            className="flex-1 px-2.5 py-1 bg-[#0B0F17] border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            className="px-3 py-1 rounded bg-amber-500 text-slate-950 font-semibold cursor-pointer"
          >
            Colocar
          </button>
          <button
            type="button"
            onClick={() => setPendingTextPoint(null)}
            className="px-2 py-1 rounded text-slate-400 hover:text-white cursor-pointer"
          >
            Cancelar
          </button>
        </form>
      )}

      {/* Workspace Body: Left Vertical Drawing Dock + Price/Oscillator Canvases */}
      <div className="flex-1 flex flex-col sm:flex-row min-h-[380px]">
        {/* TradingView Left Drawing Toolbar (Vertical on sm+, horizontal scroll on mobile) */}
        <aside className="flex sm:flex-col items-center gap-1 p-1.5 bg-[#111827] border-b sm:border-b-0 sm:border-r border-slate-800 overflow-x-auto sm:overflow-y-auto shrink-0">
          {tools.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setDraftPoint(null);
                setPendingTextPoint(null);
                onSelectTool(t.id);
              }}
              title={t.label}
              className={`p-2 rounded transition-colors shrink-0 cursor-pointer ${
                activeTool === t.id
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
              }`}
            >
              {t.icon}
            </button>
          ))}

          <div className="w-px h-5 sm:w-5 sm:h-px bg-slate-800 my-0.5 shrink-0" />

          {/* Magnet Snap OHLC */}
          <button
            onClick={() => setMagnetEnabled((v) => !v)}
            title={magnetEnabled ? 'Imán OHLC activado (ajusta a mechas/cuerpos)' : 'Imán OHLC desactivado'}
            className={`p-2 rounded transition-colors shrink-0 cursor-pointer ${
              magnetEnabled
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
            }`}
          >
            <Magnet className="w-4 h-4" />
          </button>

          {/* Hide/Show Drawings */}
          <button
            onClick={() => setHideDrawings((v) => !v)}
            title={hideDrawings ? 'Mostrar dibujos' : 'Ocultar dibujos temporalmente'}
            className={`p-2 rounded transition-colors shrink-0 cursor-pointer ${
              hideDrawings
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
            }`}
          >
            {hideDrawings ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>

          {/* Undo & Clear */}
          <button
            onClick={onUndoDrawing}
            disabled={drawings.length === 0}
            title="Deshacer último trazo (Ctrl+Z)"
            className="p-2 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 disabled:opacity-30 cursor-pointer shrink-0"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={onClearDrawings}
            disabled={drawings.length === 0}
            title="Borrar todos los dibujos de este activo"
            className="p-2 rounded text-slate-400 hover:text-red-400 hover:bg-slate-800/70 disabled:opacity-30 cursor-pointer shrink-0"
          >
            <Eraser className="w-4 h-4" />
          </button>
        </aside>

        {/* Chart Column (Main Canvas + Synchronized Oscillators) */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Main Price Canvas */}
          <div className="relative flex-1 min-h-[320px]">
            {/* TradingView Interactive Active Indicators Legend */}
            <div className="absolute top-2.5 left-3 z-10 flex flex-col gap-1 max-w-[calc(100%-105px)] pointer-events-none">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-300 bg-[#0B0F17]/85 px-2 py-1 rounded border border-slate-800/70 pointer-events-auto">
                <span className="font-semibold text-slate-100">
                  {symbol.ticker} · {timeframe}
                  {config.chartStyle === 'heikin_ashi' ? ' · HA' : ''}
                </span>
                {onOpenIndicators && (
                  <button
                    onClick={onOpenIndicators}
                    className="text-slate-400 hover:text-amber-300 cursor-pointer"
                    title="Configurar indicadores"
                  >
                    <Sliders className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums pointer-events-auto">
                {config.showBollinger && activeBB?.upper && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-300">
                    <span>
                      BB({config.bollingerLength},{config.bollingerStdDev}):{' '}
                      <span style={{ color: config.bollingerUpperColor }}>
                        {activeBB.upper.toFixed(symbol.decimals)}
                      </span>
                      /
                      <span style={{ color: config.bollingerLowerColor }}>
                        {activeBB.lower?.toFixed(symbol.decimals)}
                      </span>
                    </span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showBollinger: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                        title="Quitar Bandas de Bollinger"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showEmaFast && activeEmaFast !== null && activeEmaFast !== undefined && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-300">
                    <span style={{ color: config.emaFastColor }}>
                      EMA{config.emaFastPeriod} {activeEmaFast.toFixed(symbol.decimals)}
                    </span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showEmaFast: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showEmaSlow && activeEmaSlow !== null && activeEmaSlow !== undefined && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-300">
                    <span style={{ color: config.emaSlowColor }}>
                      EMA{config.emaSlowPeriod} {activeEmaSlow.toFixed(symbol.decimals)}
                    </span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showEmaSlow: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showEma200 && activeEma200 !== null && activeEma200 !== undefined && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-300">
                    <span style={{ color: config.ema200Color }}>
                      EMA{config.ema200Period} {activeEma200.toFixed(symbol.decimals)}
                    </span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showEma200: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showVwap && activeVwap !== null && activeVwap !== undefined && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-300">
                    <span style={{ color: config.vwapColor }}>
                      VWAP {activeVwap.toFixed(symbol.decimals)}
                    </span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showVwap: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showPivotPoints && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-amber-300">
                    <span>Pivotes</span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showPivotPoints: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showDonchian && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-400">
                    <span>DC({config.donchianPeriod})</span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showDonchian: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}

                {config.showAutoFVG && (
                  <span className="inline-flex items-center gap-1.5 bg-[#0B0F17]/85 border border-slate-800/70 px-2 py-0.5 rounded text-slate-400">
                    <span>FVG ({autoFVGs.length})</span>
                    {onUpdateConfig && (
                      <button
                        onClick={() => onUpdateConfig({ showAutoFVG: false })}
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                )}
              </div>
            </div>

            <canvas
              ref={priceCanvasRef}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onDoubleClick={resetViewport}
              onMouseLeave={() => {
                setHoverPos(null);
                handleMouseUp();
              }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              className={`w-full h-full block touch-none ${
                activeTool === 'cursor'
                  ? dragMode === 'yscale'
                    ? 'cursor-ns-resize'
                    : dragMode === 'pan'
                      ? 'cursor-grabbing'
                      : 'cursor-grab'
                  : 'cursor-cell'
              }`}
            />
          </div>

          {/* Oscillator Pane 1: Williams %R */}
          {config.showWilliams && (
            <div className="relative h-[108px] border-t border-slate-800 bg-[#0B0F17]">
              <div className="absolute top-1.5 left-3 z-10 flex items-center gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-slate-400">Williams %R ({config.williamsPeriod})</span>
                {activeWR !== null && activeWR !== undefined && (
                  <span
                    className={
                      activeWR > config.williamsOverbought
                        ? 'text-red-400 font-semibold'
                        : activeWR < config.williamsOversold
                          ? 'text-emerald-400 font-semibold'
                          : 'text-sky-400 font-semibold'
                    }
                  >
                    {activeWR.toFixed(2)}
                    {activeWR > config.williamsOverbought
                      ? ' · Sobrecompra'
                      : activeWR < config.williamsOversold
                        ? ' · Sobreventa'
                        : ''}
                  </span>
                )}
                {onUpdateConfig && (
                  <button
                    onClick={() => onUpdateConfig({ showWilliams: false })}
                    className="text-slate-500 hover:text-red-400 cursor-pointer"
                    title="Ocultar Williams %R"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <canvas
                ref={wrCanvasRef}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHoverPos({ x: e.clientX - rect.left, y: 0 });
                }}
                onMouseLeave={() => setHoverPos(null)}
                onTouchStart={(e) => {
                  if (e.touches.length === 1) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoverPos({ x: e.touches[0].clientX - rect.left, y: 0 });
                  }
                }}
                onTouchMove={(e) => {
                  if (e.touches.length === 1) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoverPos({ x: e.touches[0].clientX - rect.left, y: 0 });
                  }
                }}
                className="w-full h-full block touch-none cursor-crosshair"
              />
            </div>
          )}

          {/* Oscillator Pane 2: RSI */}
          {config.showRsi && (
            <div className="relative h-[104px] border-t border-slate-800 bg-[#0B0F17]">
              <div className="absolute top-1.5 left-3 z-10 flex items-center gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-slate-400">RSI ({config.rsiPeriod})</span>
                {activeRsi !== null && activeRsi !== undefined && (
                  <span
                    className={
                      activeRsi >= config.rsiOverbought
                        ? 'text-red-400 font-semibold'
                        : activeRsi <= config.rsiOversold
                          ? 'text-emerald-400 font-semibold'
                          : 'text-purple-400 font-semibold'
                    }
                  >
                    {activeRsi.toFixed(2)}
                    {activeRsi >= config.rsiOverbought
                      ? ' · Sobrecompra'
                      : activeRsi <= config.rsiOversold
                        ? ' · Sobreventa'
                        : ''}
                  </span>
                )}
                {onUpdateConfig && (
                  <button
                    onClick={() => onUpdateConfig({ showRsi: false })}
                    className="text-slate-500 hover:text-red-400 cursor-pointer"
                    title="Ocultar RSI"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <canvas
                ref={rsiCanvasRef}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHoverPos({ x: e.clientX - rect.left, y: 0 });
                }}
                onMouseLeave={() => setHoverPos(null)}
                className="w-full h-full block touch-none cursor-crosshair"
              />
            </div>
          )}

          {/* Oscillator Pane 3: MACD */}
          {config.showMacd && (
            <div className="relative h-[108px] border-t border-slate-800 bg-[#0B0F17]">
              <div className="absolute top-1.5 left-3 z-10 flex items-center gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-slate-400">
                  MACD ({config.macdFast},{config.macdSlow},{config.macdSignal})
                </span>
                {activeMacd && activeMacd.macd !== null && (
                  <span className="text-sky-400">
                    {activeMacd.macd.toFixed(Math.min(4, symbol.decimals))}
                    {activeMacd.signal !== null && (
                      <span className="text-amber-400 ml-2">
                        Sig {activeMacd.signal.toFixed(Math.min(4, symbol.decimals))}
                      </span>
                    )}
                  </span>
                )}
                {onUpdateConfig && (
                  <button
                    onClick={() => onUpdateConfig({ showMacd: false })}
                    className="text-slate-500 hover:text-red-400 cursor-pointer"
                    title="Ocultar MACD"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <canvas
                ref={macdCanvasRef}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHoverPos({ x: e.clientX - rect.left, y: 0 });
                }}
                onMouseLeave={() => setHoverPos(null)}
                className="w-full h-full block touch-none cursor-crosshair"
              />
            </div>
          )}

          {/* Oscillator Pane 4: ATR */}
          {config.showAtr && (
            <div className="relative h-[94px] border-t border-slate-800 bg-[#0B0F17]">
              <div className="absolute top-1.5 left-3 z-10 flex items-center gap-2 text-[11px] font-mono tabular-nums">
                <span className="text-slate-400">ATR ({config.atrPeriod})</span>
                {activeAtr !== null && activeAtr !== undefined && (
                  <span className="text-amber-400 font-semibold">
                    {activeAtr.toFixed(symbol.decimals)}
                  </span>
                )}
                {onUpdateConfig && (
                  <button
                    onClick={() => onUpdateConfig({ showAtr: false })}
                    className="text-slate-500 hover:text-red-400 cursor-pointer"
                    title="Ocultar ATR"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <canvas
                ref={atrCanvasRef}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setHoverPos({ x: e.clientX - rect.left, y: 0 });
                }}
                onMouseLeave={() => setHoverPos(null)}
                className="w-full h-full block touch-none cursor-crosshair"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
