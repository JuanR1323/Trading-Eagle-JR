import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  BrainCircuit,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Loader2,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { MARKET_CATALOG } from '../data/markets';

interface UploadedChartImage {
  id: string;
  name: string;
  mimeType: string;
  fastData: string; // compact JPEG base64 (~840px) for fast mode
  fullData: string; // sharp JPEG base64 (~1120px) for full mode
  previewUrl: string;
}

interface VisualSignalData {
  m15ImageIndex?: number;
  expectedAction?: 'COMPRA' | 'VENTA' | 'NO_OPERAR' | string;
  entryPriceExact?: string;
  stopLossPriceExact?: string;
  takeProfitPriceExact?: string;
  candleFinishRule?: string;
  candleColor?: 'VERDE' | 'ROJA' | 'NEUTRA' | string;
  candleStatus?: 'CERRADA' | 'EN_FORMACION' | string;
  zoneLabel?: string;
  candleBox?: {
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
  };
  entryPoint?: {
    x: number;
    y: number;
  };
  stopLossY?: number;
  takeProfitY?: number;
  deadZoneY?: number;
}

interface QuantAuditData {
  verdictStrict?: string;
  assetAndTimeframe?: string;
  checklist?: {
    bollinger?: string;
    candleClosed?: string;
    fvgOrLiquidity?: string;
    williamsR?: string;
    volume?: string;
  };
  riskPoints?: string;
  lotSize?: string;
  volumeRuleApplied?: string;
  warning?: string;
}

interface AIAnalysisResult {
  verdict: 'ENTRAR_COMPRA' | 'ENTRAR_VENTA' | 'ESPERAR_CIERRE' | 'NO_ENTRAR';
  confidence: string;
  detectedAsset: string;
  detectedTimeframe: string;
  quantAudit?: QuantAuditData;
  topDownRead: {
    h4Bias: string;
    h1Filter: string;
    m15Setup: string;
    aligned: boolean;
  };
  indicatorsRead: {
    bollingerZone: string;
    williamsRStatus: string;
    donchianSmashDay: string;
    fvgDetected: string;
    candlePattern: string;
  };
  whereToEnter: string;
  whereNotToEnter: string;
  tradePlan: {
    entryZone: string;
    stopLossZone: string;
    takeProfitZone: string;
    minRR: string;
    riskWarning: string;
  };
  visualSignal?: VisualSignalData;
  prohibitionsTriggered: string[];
  summary: string;
}

interface AIChartAnalyzerProps {
  defaultCapitalUsd: number;
  onOpenTerminalSymbol?: (symbolNameOrTicker: string) => void;
}

function clampCoord(v: unknown, fallback: number, min = 20, max = 980): number {
  const num = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
  return Math.max(min, Math.min(max, num));
}

function extractNumericPrice(primary?: string, fallback?: string): string {
  const candidates = [primary, fallback];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const cleaned = raw.trim();
    if (!cleaned || cleaned === '—' || /^N\/A$/i.test(cleaned)) continue;
    // Match realistic price values like 2641.50, 2,641.50, 1.05420, 415200.25
    const match = cleaned.match(/\d[\d,]*(?:\.\d+)?/);
    if (match && match[0]) {
      const normalized = match[0].replace(/,/g, '');
      const numericVal = Number(normalized);
      if (Number.isFinite(numericVal) && numericVal > 0) {
        return normalized;
      }
    }
  }
  return '—';
}

function resolveActionDirection(result: AIAnalysisResult): 'COMPRA' | 'VENTA' | 'NO_OPERAR' {
  if (result.verdict === 'ENTRAR_COMPRA') return 'COMPRA';
  if (result.verdict === 'ENTRAR_VENTA') return 'VENTA';

  const vs = result.visualSignal;
  const rawAction = String(vs?.expectedAction || '').toUpperCase();
  if (rawAction.includes('COMPR') || rawAction.includes('BUY') || rawAction.includes('ALCIST')) {
    return 'COMPRA';
  }
  if (rawAction.includes('VENT') || rawAction.includes('SELL') || rawAction.includes('BAJIST')) {
    return 'VENTA';
  }

  const rawCandle = String(vs?.candleColor || '').toUpperCase();
  if (rawCandle.includes('VERDE')) return 'COMPRA';
  if (rawCandle.includes('ROJ')) return 'VENTA';

  const contextText = `${result.topDownRead?.h1Filter || ''} ${result.topDownRead?.h4Bias || ''} ${result.whereToEnter || ''}`.toUpperCase();
  const mentionsBuy = /\bCOMPRA|\bALCISTA|\bBUY\b|\bMARTILLO\b/.test(contextText);
  const mentionsSell = /\bVENTA|\bBAJISTA|\bSELL\b|\bESTRELLA FUGAZ\b/.test(contextText);
  if (mentionsBuy && !mentionsSell) return 'COMPRA';
  if (mentionsSell && !mentionsBuy) return 'VENTA';

  return 'NO_OPERAR';
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(' ');
        let clipped = rest;
        while (clipped.length > 4 && ctx.measureText(`${clipped}...`).width > maxWidth) {
          clipped = clipped.slice(0, -1);
        }
        lines.push(clipped === rest ? rest : `${clipped}...`);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}

function isSupportedChartFile(file: File): { ok: boolean; reason?: string } {
  const nameLower = (file.name || '').toLowerCase();
  const typeLower = (file.type || '').toLowerCase();

  if (typeLower.includes('heic') || typeLower.includes('heif') || /\.(heic|heif)$/i.test(nameLower)) {
    return {
      ok: false,
      reason: 'Formato HEIC/HEIF de iPhone no soportado directamente. Toma una captura normal o guarda como JPG/PNG.',
    };
  }
  if (typeLower.startsWith('image/')) {
    return { ok: true };
  }
  // Many mobile browsers/galleries leave file.type empty for valid images
  if (!typeLower && /\.(png|jpe?g|webp|jfif|gif|bmp)$/i.test(nameLower)) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `Archivo no compatible (${file.name || 'desconocido'}). Sube una imagen PNG, JPG o WEBP.`,
  };
}

function encodeResizedJpeg(
  img: HTMLImageElement,
  maxLandscapeDim: number,
  maxPortraitDim: number,
  quality: number
): { mimeType: string; data: string; dataUrl: string } | null {
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const isPortrait = srcH > srcW;
  const maxLong = isPortrait ? maxPortraitDim : maxLandscapeDim;
  const scale = Math.min(1, maxLong / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, targetW, targetH);
  const outUrl = canvas.toDataURL('image/jpeg', quality);
  const outMatch = outUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!outMatch) return null;
  return { mimeType: outMatch[1], data: outMatch[2], dataUrl: outUrl };
}

// Optimize large phone/desktop screenshots quickly with ObjectURL + timeout fallback
async function optimizeChartImage(file: File): Promise<{
  mimeType: string;
  fastData: string;
  fullData: string;
  previewUrl: string;
} | null> {
  return new Promise((resolve) => {
    let settled = false;
    let objectUrl: string | null = null;

    const finish = (
      val: { mimeType: string; fastData: string; fullData: string; previewUrl: string } | null
    ) => {
      if (settled) return;
      settled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      resolve(val);
    };

    const guardTimer = window.setTimeout(() => finish(null), 10000);

    const loadViaDataUrlFallback = () => {
      const reader = new FileReader();
      reader.onload = () => {
        const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
        const rawMatch = rawDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!rawMatch) {
          window.clearTimeout(guardTimer);
          finish(null);
          return;
        }
        const img = new Image();
        img.onload = () => {
          window.clearTimeout(guardTimer);
          const full = encodeResizedJpeg(img, 1400, 1800, 0.86);
          const fast = encodeResizedJpeg(img, 1080, 1440, 0.80);
          if (full && fast) {
            finish({
              mimeType: 'image/jpeg',
              fastData: fast.data,
              fullData: full.data,
              previewUrl: full.dataUrl,
            });
            return;
          }
          const mime = rawMatch[1] === 'image/jfif' ? 'image/jpeg' : rawMatch[1];
          finish({ mimeType: mime, fastData: rawMatch[2], fullData: rawMatch[2], previewUrl: rawDataUrl });
        };
        img.onerror = () => {
          window.clearTimeout(guardTimer);
          finish(null);
        };
        img.src = rawDataUrl;
      };
      reader.onerror = () => {
        window.clearTimeout(guardTimer);
        finish(null);
      };
      reader.readAsDataURL(file);
    };

    try {
      objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        window.clearTimeout(guardTimer);
        const full = encodeResizedJpeg(img, 1400, 1800, 0.86);
        const fast = encodeResizedJpeg(img, 1080, 1440, 0.80);
        if (full && fast) {
          finish({
            mimeType: 'image/jpeg',
            fastData: fast.data,
            fullData: full.data,
            previewUrl: full.dataUrl,
          });
        } else {
          loadViaDataUrlFallback();
        }
      };
      img.onerror = () => {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
        }
        loadViaDataUrlFallback();
      };
      img.src = objectUrl;
    } catch {
      loadViaDataUrlFallback();
    }
  });
}

const ConfirmationCandleDiagram: React.FC<{
  mode: 'COMPRA' | 'VENTA' | 'NEUTRAL';
}> = ({ mode }) => {
  if (mode === 'COMPRA') {
    return (
      <div className="flex items-center gap-3">
        <svg viewBox="0 0 64 88" className="w-14 h-20 shrink-0 rounded bg-[#070B12] border border-emerald-500/30 p-1">
          {/* Upper small wick */}
          <line x1="32" y1="8" x2="32" y2="15" stroke="#34D399" strokeWidth="2.5" strokeLinecap="round" />
          {/* Green bullish upper body */}
          <rect x="20" y="15" width="24" height="24" rx="2" fill="#10B981" stroke="#34D399" strokeWidth="1.5" />
          {/* Long lower rejection wick */}
          <line x1="32" y1="39" x2="32" y2="79" stroke="#34D399" strokeWidth="3" strokeLinecap="round" />
          {/* Close marker */}
          <line x1="12" y1="15" x2="54" y2="15" stroke="#10B981" strokeWidth="1" strokeDasharray="3 2" />
        </svg>
        <div className="space-y-1 text-[11px] leading-snug">
          <div className="font-semibold text-emerald-400">Vela VERDE (Martillo Alcista)</div>
          <div className="text-slate-300">1. Cierra VERDE arriba (cuerpo en el tercio superior).</div>
          <div className="text-slate-300">2. Mecha inferior larga rechazando la zona baja/FVG.</div>
        </div>
      </div>
    );
  }

  if (mode === 'VENTA') {
    return (
      <div className="flex items-center gap-3">
        <svg viewBox="0 0 64 88" className="w-14 h-20 shrink-0 rounded bg-[#070B12] border border-red-500/30 p-1">
          {/* Long upper rejection wick */}
          <line x1="32" y1="9" x2="32" y2="49" stroke="#F87171" strokeWidth="3" strokeLinecap="round" />
          {/* Red bearish lower body */}
          <rect x="20" y="49" width="24" height="24" rx="2" fill="#EF4444" stroke="#F87171" strokeWidth="1.5" />
          {/* Lower small wick */}
          <line x1="32" y1="73" x2="32" y2="80" stroke="#F87171" strokeWidth="2.5" strokeLinecap="round" />
          {/* Close marker */}
          <line x1="12" y1="73" x2="54" y2="73" stroke="#EF4444" strokeWidth="1" strokeDasharray="3 2" />
        </svg>
        <div className="space-y-1 text-[11px] leading-snug">
          <div className="font-semibold text-red-400">Vela ROJA (Estrella Fugaz)</div>
          <div className="text-slate-300">1. Cierra ROJA abajo (cuerpo en el tercio inferior).</div>
          <div className="text-slate-300">2. Mecha superior larga rechazando el techo/FVG.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      <div className="flex items-center gap-2 rounded bg-[#070B12] border border-emerald-500/25 p-2">
        <svg viewBox="0 0 40 60" className="w-8 h-12 shrink-0">
          <line x1="20" y1="6" x2="20" y2="11" stroke="#34D399" strokeWidth="2" />
          <rect x="12" y="11" width="16" height="16" rx="1.5" fill="#10B981" />
          <line x1="20" y1="27" x2="20" y2="54" stroke="#34D399" strokeWidth="2.2" />
        </svg>
        <div className="text-[10px] leading-tight">
          <div className="font-semibold text-emerald-400">Si es COMPRA</div>
          <div className="text-slate-400">Vela VERDE + mecha larga abajo</div>
        </div>
      </div>
      <div className="flex items-center gap-2 rounded bg-[#070B12] border border-red-500/25 p-2">
        <svg viewBox="0 0 40 60" className="w-8 h-12 shrink-0">
          <line x1="20" y1="6" x2="20" y2="33" stroke="#F87171" strokeWidth="2.2" />
          <rect x="12" y="33" width="16" height="16" rx="1.5" fill="#EF4444" />
          <line x1="20" y1="49" x2="20" y2="54" stroke="#F87171" strokeWidth="2" />
        </svg>
        <div className="text-[10px] leading-tight">
          <div className="font-semibold text-red-400">Si es VENTA</div>
          <div className="text-slate-400">Vela ROJA + mecha larga arriba</div>
        </div>
      </div>
    </div>
  );
};

const AnnotatedM15SignalCanvas: React.FC<{
  image: UploadedChartImage;
  result: AIAnalysisResult;
}> = ({ image, result }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [showOverlay, setShowOverlay] = useState(true);

  const vs = result.visualSignal || {};
  const actionBias = resolveActionDirection(result);
  const entryPriceExact = extractNumericPrice(vs.entryPriceExact, result.tradePlan?.entryZone);
  const slPriceExact = extractNumericPrice(vs.stopLossPriceExact, result.tradePlan?.stopLossZone);
  const tpPriceExact = extractNumericPrice(vs.takeProfitPriceExact, result.tradePlan?.takeProfitZone);

  const candleFinishText =
    (vs.candleFinishRule && vs.candleFinishRule.trim()) ||
    (actionBias === 'COMPRA'
      ? 'Debe terminar VERDE por encima de la apertura, con mecha inferior larga (Martillo) rechazando la zona de demanda.'
      : actionBias === 'VENTA'
        ? 'Debe terminar ROJA por debajo de la apertura, con mecha superior larga (Estrella Fugaz) rechazando la zona de oferta.'
        : 'Sin gatillo confirmado: esperar cierre de vela VERDE (Martillo) en soporte para compra o ROJA (Estrella Fugaz) en techo para venta.');

  const renderAnnotated = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 1280;
      const h = img.naturalHeight || 720;
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      if (!showOverlay) return;

      const verdict = result.verdict;
      const isBuyNow = verdict === 'ENTRAR_COMPRA';
      const isSellNow = verdict === 'ENTRAR_VENTA';
      const isWait = verdict === 'ESPERAR_CIERRE';
      const isNoTrade = verdict === 'NO_ENTRAR';

      const dirBuy = actionBias === 'COMPRA';
      const dirSell = actionBias === 'VENTA';
      const hasDirection = dirBuy || dirSell;

      // Determine expected/trigger candle color cleanly
      const rawCandleColor = String(vs.candleColor || '').toUpperCase();
      const candleColor: 'VERDE' | 'ROJA' | 'NEUTRA' = dirBuy
        ? 'VERDE'
        : dirSell
          ? 'ROJA'
          : rawCandleColor.includes('VERDE')
            ? 'VERDE'
            : rawCandleColor.includes('ROJ')
              ? 'ROJA'
              : 'NEUTRA';

      const isClosed = String(vs.candleStatus || '').toUpperCase() !== 'EN_FORMACION' && !isWait && !isNoTrade;

      const candleStroke =
        candleColor === 'VERDE' ? '#10B981' : candleColor === 'ROJA' ? '#EF4444' : '#F59E0B';
      const candleFill =
        candleColor === 'VERDE'
          ? 'rgba(16, 185, 129, 0.18)'
          : candleColor === 'ROJA'
            ? 'rgba(239, 68, 68, 0.18)'
            : 'rgba(245, 158, 11, 0.18)';
      const entryAccent = isBuyNow
        ? '#10B981'
        : isSellNow
          ? '#EF4444'
          : dirBuy
            ? '#34D399'
            : dirSell
              ? '#F87171'
              : '#F59E0B';

      // Normalized 0..1000 -> pixel coords
      const toX = (nx: number) => (nx / 1000) * w;
      const toY = (ny: number) => (ny / 1000) * h;

      const boxXMin = clampCoord(vs.candleBox?.xMin, 740, 40, 920);
      const boxYMin = clampCoord(vs.candleBox?.yMin, dirBuy ? 560 : 280, 40, 880);
      const boxXMax = Math.max(boxXMin + 34, clampCoord(vs.candleBox?.xMax, boxXMin + 44, 70, 960));
      const boxYMax = Math.max(boxYMin + 46, clampCoord(vs.candleBox?.yMax, boxYMin + 90, 90, 940));

      const entryXNorm = clampCoord(vs.entryPoint?.x, (boxXMin + boxXMax) / 2, 40, 950);
      const entryYNorm = clampCoord(
        vs.entryPoint?.y,
        dirBuy ? boxYMin + 10 : boxYMax - 10,
        60,
        920
      );

      let slYNorm = clampCoord(
        vs.stopLossY,
        dirBuy ? Math.min(950, boxYMax + 55) : Math.max(50, boxYMin - 55),
        35,
        965
      );
      let tpYNorm = clampCoord(
        vs.takeProfitY,
        dirBuy ? Math.max(60, entryYNorm - 190) : Math.min(940, entryYNorm + 190),
        35,
        965
      );

      // Guard directional orientation for BUY vs SELL
      if (dirBuy) {
        if (slYNorm <= entryYNorm + 20) slYNorm = Math.min(965, boxYMax + 45);
        if (tpYNorm >= entryYNorm - 25) tpYNorm = Math.max(45, entryYNorm - 160);
      } else if (dirSell) {
        if (slYNorm >= entryYNorm - 20) slYNorm = Math.max(35, boxYMin - 45);
        if (tpYNorm <= entryYNorm + 25) tpYNorm = Math.min(955, entryYNorm + 160);
      }

      const deadYNorm =
        typeof vs.deadZoneY === 'number' && Number.isFinite(vs.deadZoneY) && vs.deadZoneY > 0
          ? clampCoord(vs.deadZoneY, 500, 60, 940)
          : null;

      const scaleUnit = Math.max(0.85, Math.min(1.6, w / 960));
      const fontPx = Math.round(13 * scaleUnit);
      const smallPx = Math.round(11 * scaleUnit);
      const tinyPx = Math.round(9.5 * scaleUnit);

      // 1. Optional Dead Zone (Zona Muerta Bollinger Media)
      if (deadYNorm !== null) {
        const dy = toY(deadYNorm);
        ctx.save();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
        ctx.fillRect(0, dy - 12 * scaleUnit, w, 24 * scaleUnit);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 1.5 * scaleUnit;
        ctx.setLineDash([6 * scaleUnit, 6 * scaleUnit]);
        ctx.beginPath();
        ctx.moveTo(0, dy);
        ctx.lineTo(w, dy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(10 * scaleUnit, dy - 11 * scaleUnit, 190 * scaleUnit, 20 * scaleUnit);
        ctx.fillStyle = '#FCD34D';
        ctx.font = `700 ${smallPx}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('ZONA MUERTA · NO ENTRAR', 16 * scaleUnit, dy);
        ctx.restore();
      }

      // 2. Helper for horizontal price lines (SL, TP, Entry) with EXACT prices
      const drawPriceLine = (
        yPx: number,
        color: string,
        label: string,
        dashed: boolean,
        alignRight = true
      ) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = (dashed ? 2 : 2.5) * scaleUnit;
        ctx.setLineDash(dashed ? [8 * scaleUnit, 5 * scaleUnit] : []);
        ctx.beginPath();
        ctx.moveTo(0, yPx);
        ctx.lineTo(w, yPx);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = `700 ${smallPx}px "JetBrains Mono", monospace`;
        const textW = ctx.measureText(label).width;
        const padX = 10 * scaleUnit;
        const boxW = textW + padX * 2;
        const boxH = 22 * scaleUnit;
        const boxX = alignRight ? w - boxW - 12 * scaleUnit : 12 * scaleUnit;
        const boxY = Math.max(6, Math.min(h - boxH - 6, yPx - boxH / 2));

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 4 * scaleUnit);
        ctx.fill();

        ctx.fillStyle = '#0B0F17';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, boxX + padX, boxY + boxH / 2);
        ctx.restore();
      };

      const entryXPx = toX(entryXNorm);
      const entryYPx = toY(entryYNorm);
      const slYPx = toY(slYNorm);
      const tpYPx = toY(tpYNorm);

      const entryLineLabel = isBuyNow
        ? entryPriceExact !== '—'
          ? `COMPRA EN: ${entryPriceExact}`
          : 'COMPRA M15'
        : isSellNow
          ? entryPriceExact !== '—'
            ? `VENTA EN: ${entryPriceExact}`
            : 'VENTA M15'
          : isWait && hasDirection
            ? entryPriceExact !== '—'
              ? `ESPERAR ${actionBias}: ${entryPriceExact}`
              : `ESPERAR CIERRE ${actionBias}`
            : entryPriceExact !== '—'
              ? `REF: ${entryPriceExact} · NO ENTRAR`
              : 'NO ENTRAR · SIN GATILLO';

      const slLineLabel = slPriceExact !== '—' ? `SL: ${slPriceExact}` : 'STOP LOSS (SL)';
      const tpLineLabel = tpPriceExact !== '—' ? `TP 1:2: ${tpPriceExact}` : 'TAKE PROFIT (TP 1:2)';

      if (hasDirection || slPriceExact !== '—' || tpPriceExact !== '—') {
        drawPriceLine(slYPx, '#EF4444', slLineLabel, true, true);
        drawPriceLine(tpYPx, '#10B981', tpLineLabel, true, true);
      }
      drawPriceLine(
        entryYPx,
        entryAccent,
        entryLineLabel,
        isNoTrade || isWait,
        false
      );

      // 3. Highlight Trigger Closing Candle Box (Vela de Cierre)
      const bx = toX(boxXMin);
      const by = toY(boxYMin);
      const bw = Math.max(24 * scaleUnit, toX(boxXMax) - bx);
      const bh = Math.max(36 * scaleUnit, toY(boxYMax) - by);

      ctx.save();
      ctx.fillStyle = candleFill;
      ctx.strokeStyle = candleStroke;
      ctx.lineWidth = 3 * scaleUnit;
      ctx.beginPath();
      ctx.roundRect(bx - 6 * scaleUnit, by - 6 * scaleUnit, bw + 12 * scaleUnit, bh + 12 * scaleUnit, 6 * scaleUnit);
      ctx.fill();
      ctx.stroke();

      // Entry Anchor Circle + Arrow pointing directly to trigger candle
      ctx.fillStyle = entryAccent;
      ctx.beginPath();
      ctx.arc(entryXPx, entryYPx, 6.5 * scaleUnit, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2 * scaleUnit;
      ctx.stroke();

      const arrowStartY = dirBuy
        ? Math.min(h - 16, by + bh + 38 * scaleUnit)
        : Math.max(16, by - 38 * scaleUnit);
      const arrowEndY = dirBuy ? by + bh + 10 * scaleUnit : by - 10 * scaleUnit;
      const arrowX = bx + bw / 2;

      if (hasDirection) {
        ctx.strokeStyle = candleStroke;
        ctx.fillStyle = candleStroke;
        ctx.lineWidth = 3 * scaleUnit;
        ctx.beginPath();
        ctx.moveTo(arrowX, arrowStartY);
        ctx.lineTo(arrowX, arrowEndY);
        ctx.stroke();

        const head = 8 * scaleUnit;
        ctx.beginPath();
        if (dirBuy) {
          ctx.moveTo(arrowX, arrowEndY - 3);
          ctx.lineTo(arrowX - head, arrowEndY + head);
          ctx.lineTo(arrowX + head, arrowEndY + head);
        } else {
          ctx.moveTo(arrowX, arrowEndY + 3);
          ctx.lineTo(arrowX - head, arrowEndY - head);
          ctx.lineTo(arrowX + head, arrowEndY - head);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // 4. Callout Card Explaining Action + Exact Entry/SL/TP + Miniature Confirmation Candle
      ctx.save();
      const verdictText = isBuyNow
        ? `COMPRA EN ${entryPriceExact !== '—' ? entryPriceExact : 'GATILLO M15'}`
        : isSellNow
          ? `VENTA EN ${entryPriceExact !== '—' ? entryPriceExact : 'GATILLO M15'}`
          : isWait && hasDirection
            ? `ESPERAR ${actionBias} EN ${entryPriceExact !== '—' ? entryPriceExact : 'CIERRE'}`
            : `NO OPERAR · REF ${entryPriceExact !== '—' ? entryPriceExact : 'SIN GATILLO'}`;

      const levelsText = `SL: ${slPriceExact}   ·   TP (1:2): ${tpPriceExact}`;
      const statusTag = isClosed ? 'Vela CONFIRMADA' : 'Esperar CIERRE de vela';
      const maxCardWidth = Math.min(w - 24, 410 * scaleUnit);
      const diagramColW = 54 * scaleUnit;
      const textColMaxW = maxCardWidth - diagramColW - 26 * scaleUnit;

      ctx.font = `500 ${smallPx}px "DM Sans", sans-serif`;
      const finishLines = wrapCanvasText(ctx, `${statusTag}: ${candleFinishText}`, textColMaxW, 2);

      const zoneLine =
        (vs.zoneLabel && vs.zoneLabel.trim()) ||
        (dirBuy
          ? 'Confluencia alcista en soporte / banda extrema'
          : dirSell
            ? 'Confluencia bajista en techo / banda extrema'
            : 'Sin confluencia válida todavía');

      ctx.font = `700 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
      const w1 = ctx.measureText(verdictText).width;
      ctx.font = `700 ${smallPx}px "JetBrains Mono", monospace`;
      const w2 = ctx.measureText(levelsText).width;
      ctx.font = `500 ${smallPx}px "DM Sans", sans-serif`;
      const w3 = Math.max(
        ...finishLines.map((l) => ctx.measureText(l).width),
        ctx.measureText(zoneLine).width
      );

      const cardW = Math.min(
        maxCardWidth,
        Math.max(255 * scaleUnit, diagramColW + Math.max(w1, w2, w3) + 28 * scaleUnit)
      );
      const cardH = (76 + finishLines.length * 15) * scaleUnit;

      const placeLeft = bx > w * 0.45;
      const cardX = placeLeft
        ? Math.max(12 * scaleUnit, bx - cardW - 22 * scaleUnit)
        : Math.min(w - cardW - 12 * scaleUnit, bx + bw + 22 * scaleUnit);
      const cardY = Math.max(12 * scaleUnit, Math.min(h - cardH - 12 * scaleUnit, by - 14 * scaleUnit));

      // Connector line from card to candle box
      ctx.strokeStyle = candleStroke;
      ctx.lineWidth = 1.8 * scaleUnit;
      ctx.beginPath();
      ctx.moveTo(placeLeft ? cardX + cardW : cardX, cardY + cardH / 2);
      ctx.lineTo(placeLeft ? bx - 6 * scaleUnit : bx + bw + 6 * scaleUnit, by + bh / 2);
      ctx.stroke();

      // Card container
      ctx.fillStyle = 'rgba(11, 15, 23, 0.94)';
      ctx.strokeStyle = candleStroke;
      ctx.lineWidth = 2 * scaleUnit;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 8 * scaleUnit);
      ctx.fill();
      ctx.stroke();

      // Left Miniature Candle Diagram inside Card
      const diagX = cardX + 10 * scaleUnit;
      const diagY = cardY + 10 * scaleUnit;
      const diagW = 44 * scaleUnit;
      const diagH = cardH - 20 * scaleUnit;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1 * scaleUnit;
      ctx.beginPath();
      ctx.roundRect(diagX, diagY, diagW, diagH, 5 * scaleUnit);
      ctx.fill();
      ctx.stroke();

      const cx = diagX + diagW / 2;
      const cTop = diagY + 8 * scaleUnit;
      const cBot = diagY + diagH - 18 * scaleUnit;
      const bodyW = 14 * scaleUnit;
      const bodyH = Math.max(14 * scaleUnit, (cBot - cTop) * 0.34);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.font = `700 ${tinyPx}px "JetBrains Mono", monospace`;

      if (dirBuy) {
        // Green Hammer: upper green body + long lower wick
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2.4 * scaleUnit;
        ctx.beginPath();
        ctx.moveTo(cx, cTop);
        ctx.lineTo(cx, cBot);
        ctx.stroke();
        ctx.fillStyle = '#10B981';
        ctx.fillRect(cx - bodyW / 2, cTop + 4 * scaleUnit, bodyW, bodyH);
        ctx.fillStyle = '#34D399';
        ctx.fillText('VERDE', cx, diagY + diagH - 3 * scaleUnit);
      } else if (dirSell) {
        // Red Shooting Star: long upper wick + lower red body
        ctx.strokeStyle = '#F87171';
        ctx.lineWidth = 2.4 * scaleUnit;
        ctx.beginPath();
        ctx.moveTo(cx, cTop);
        ctx.lineTo(cx, cBot);
        ctx.stroke();
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(cx - bodyW / 2, cBot - bodyH - 4 * scaleUnit, bodyW, bodyH);
        ctx.fillStyle = '#F87171';
        ctx.fillText('ROJA', cx, diagY + diagH - 3 * scaleUnit);
      } else {
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 2 * scaleUnit;
        ctx.setLineDash([3 * scaleUnit, 3 * scaleUnit]);
        ctx.strokeRect(cx - bodyW / 2, (cTop + cBot) / 2 - bodyH / 2, bodyW, bodyH);
        ctx.setLineDash([]);
        ctx.fillStyle = '#FCD34D';
        ctx.fillText('ESPERA', cx, diagY + diagH - 3 * scaleUnit);
      }

      // Right Text Column inside Card
      const tx = diagX + diagW + 10 * scaleUnit;
      const availTextW = cardX + cardW - tx - 10 * scaleUnit;

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = entryAccent;
      ctx.font = `700 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(verdictText, tx, cardY + 10 * scaleUnit, availTextW);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = `700 ${smallPx}px "JetBrains Mono", monospace`;
      ctx.fillText(levelsText, tx, cardY + 29 * scaleUnit, availTextW);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = `500 ${smallPx}px "DM Sans", sans-serif`;
      finishLines.forEach((line, idx) => {
        ctx.fillText(line, tx, cardY + (47 + idx * 15) * scaleUnit, availTextW);
      });

      ctx.fillStyle = '#94A3B8';
      ctx.font = `500 ${tinyPx}px "DM Sans", sans-serif`;
      ctx.fillText(
        zoneLine,
        tx,
        cardY + (50 + finishLines.length * 15) * scaleUnit,
        availTextW
      );
      ctx.restore();
    };
    img.src = image.previewUrl;
  }, [actionBias, candleFinishText, entryPriceExact, image.previewUrl, result, showOverlay, slPriceExact, tpPriceExact, vs]);

  useEffect(() => {
    renderAnnotated();
  }, [renderAnnotated]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `senal-m15-${(result.detectedAsset || 'mercado').replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const actionLabel =
    result.verdict === 'ENTRAR_COMPRA'
      ? 'COMPRAR (BUY)'
      : result.verdict === 'ENTRAR_VENTA'
        ? 'VENDER (SELL)'
        : result.verdict === 'ESPERAR_CIERRE' && actionBias !== 'NO_OPERAR'
          ? `ESPERAR CIERRE (${actionBias})`
          : 'NO OPERAR AÚN';

  const actionTextColor =
    actionBias === 'COMPRA'
      ? 'text-emerald-400'
      : actionBias === 'VENTA'
        ? 'text-red-400'
        : 'text-amber-300';

  return (
    <div className="rounded-lg border border-slate-800 bg-[#0B0F17] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#111827] border-b border-slate-800">
        <div className="text-xs font-semibold text-slate-200">
          Señal Visual en Gráfico M15 (Precio Exacto + Vela de Cierre)
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOverlay((v) => !v)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-xs text-slate-300 cursor-pointer"
          >
            {showOverlay ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{showOverlay ? 'Ver original' : 'Ver señal'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Descargar Señal</span>
          </button>
        </div>
      </div>

      <div className="p-2 bg-black/40">
        <canvas
          ref={canvasRef}
          className="w-full h-auto max-h-[460px] object-contain mx-auto rounded block"
        />
      </div>

      {/* Exact Prices + Confirmation Candle Visual Strip */}
      <div className="border-t border-slate-800 bg-[#0D131F] p-3.5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Números Precisos de Operación
            </span>
            <span className={`text-xs font-bold ${actionTextColor}`}>{actionLabel}</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded border border-slate-800 bg-[#0B0F17] px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Entrada Exacta</div>
              <div className={`text-sm font-mono font-bold tabular-nums ${actionTextColor}`}>
                {entryPriceExact}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-[#0B0F17] px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Stop Loss</div>
              <div className="text-sm font-mono font-bold tabular-nums text-red-400">
                {slPriceExact}
              </div>
            </div>
            <div className="rounded border border-slate-800 bg-[#0B0F17] px-2.5 py-2">
              <div className="text-[10px] text-slate-500">Take Profit 1:2</div>
              <div className="text-sm font-mono font-bold tabular-nums text-emerald-400">
                {tpPriceExact}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Cómo Debe Terminar la Vela de Confirmación
          </div>
          <ConfirmationCandleDiagram
            mode={actionBias === 'COMPRA' ? 'COMPRA' : actionBias === 'VENTA' ? 'VENTA' : 'NEUTRAL'}
          />
          <p className="text-[11px] text-slate-300 leading-relaxed">
            {candleFinishText}{' '}
            <span className="text-amber-300 font-medium">
              Si cierra plana o del color contrario, NO entrar.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
};

export const AIChartAnalyzer: React.FC<AIChartAnalyzerProps> = ({
  defaultCapitalUsd,
  onOpenTerminalSymbol,
}) => {
  const [images, setImages] = useState<UploadedChartImage[]>([]);
  const [symbolHint, setSymbolHint] = useState('');
  const [timeframeHint, setTimeframeHint] = useState<'AUTO' | 'H4 + H1 + M15' | 'M15' | 'H1' | 'H4'>('AUTO');
  const [capitalUsd, setCapitalUsd] = useState<number>(defaultCapitalUsd || 5);
  const [riskPercent, setRiskPercent] = useState<1 | 2>(1);
  const [notes, setNotes] = useState('');

  const [analysisMode, setAnalysisMode] = useState<'fast' | 'full'>('fast');
  const [isProcessingFiles, setIsProcessingFiles] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [analyzeStatus, setAnalyzeStatus] = useState('Analizando captura...');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AIAnalysisResult | null>(null);
  const [selectedVisualIdx, setSelectedVisualIdx] = useState<number>(0);
  const [copiedReport, setCopiedReport] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultsPanelRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (defaultCapitalUsd > 0) {
      setCapitalUsd(defaultCapitalUsd);
    }
  }, [defaultCapitalUsd]);

  useEffect(() => {
    if (!isAnalyzing) {
      setElapsedSeconds(0);
      return;
    }
    setElapsedSeconds(0);
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isAnalyzing]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const readFiles = useCallback(
    async (files: FileList | File[]) => {
      const incoming = Array.from(files);
      if (incoming.length === 0) return;

      if (images.length >= 3) {
        setErrorMsg('Ya tienes 3 capturas cargadas (máximo permitido). Quita una para subir otra.');
        return;
      }

      setIsProcessingFiles(true);
      setErrorMsg(null);
      const errors: string[] = [];
      let addedCount = 0;

      try {
        for (const file of incoming) {
          if (images.length + addedCount >= 3) break;
          const check = isSupportedChartFile(file);
          if (!check.ok) {
            if (check.reason) errors.push(check.reason);
            continue;
          }

          const optimized = await optimizeChartImage(file);
          if (!optimized) {
            errors.push(`No se pudo procesar "${file.name || 'la imagen'}". Intenta guardarla como JPG o PNG.`);
            continue;
          }

          addedCount += 1;
          setImages((prev) => {
            if (prev.length >= 3) return prev;
            return [
              ...prev,
              {
                id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: file.name || 'captura.jpg',
                mimeType: optimized.mimeType,
                fastData: optimized.fastData,
                fullData: optimized.fullData,
                previewUrl: optimized.previewUrl,
              },
            ];
          });
        }

        if (errors.length > 0 && addedCount === 0) {
          setErrorMsg(errors[0]);
        }
      } finally {
        setIsProcessingFiles(false);
      }
    },
    [images.length]
  );

  // Support Ctrl+V paste directly anywhere on the AI Analyzer page
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        readFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [readFiles]);

  const handleCancelAnalyze = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsAnalyzing(false);
    setErrorMsg('Análisis cancelado. Puedes ajustar la captura o cambiar a modo Rápido.');
  };

  const runAnalysis = async (modeOverride?: 'fast' | 'full') => {
    const modeToUse = modeOverride ?? analysisMode;
    if (modeOverride && modeOverride !== analysisMode) {
      setAnalysisMode(modeOverride);
    }

    if (images.length === 0) {
      setErrorMsg('Sube o pega al menos 1 captura del gráfico antes de analizar.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const clientTimeoutMs = modeToUse === 'fast' ? 20500 : 28500;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, clientTimeoutMs);

    setErrorMsg(null);
    setAnalyzeStatus(modeToUse === 'fast' ? 'Análisis rápido...' : 'Análisis completo JR...');
    setIsAnalyzing(true);
    if (window.innerWidth < 1024) {
      window.setTimeout(() => {
        resultsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }

    const payload = JSON.stringify({
      analysisMode: modeToUse,
      images: images.map((img) => ({
        mimeType: img.mimeType,
        data: modeToUse === 'fast' ? img.fastData : img.fullData,
      })),
      symbolHint: symbolHint.trim(),
      timeframeHint: timeframeHint === 'AUTO' ? '' : timeframeHint,
      capitalUsd,
      riskPercent,
      notes: notes.trim(),
    });

    try {
      const res = await fetch('/api/ai/analyze-chart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        body: payload,
      });

      const rawBody = await res.text();
      const trimmedBody = rawBody.trim();
      let parsedBody: any = null;

      if (trimmedBody) {
        try {
          parsedBody = JSON.parse(trimmedBody);
        } catch {
          const firstBrace = trimmedBody.indexOf('{');
          const lastBrace = trimmedBody.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace > firstBrace) {
            try {
              parsedBody = JSON.parse(trimmedBody.slice(firstBrace, lastBrace + 1));
            } catch {
              parsedBody = null;
            }
          }
        }
      }

      if (
        res.ok &&
        parsedBody &&
        typeof parsedBody === 'object' &&
        !Array.isArray(parsedBody) &&
        typeof parsedBody.verdict === 'string'
      ) {
        const parsed = parsedBody as AIAnalysisResult;
        setResult(parsed);

        const suggestedIdx = parsed.visualSignal?.m15ImageIndex;
        if (typeof suggestedIdx === 'number' && suggestedIdx >= 0 && suggestedIdx < images.length) {
          setSelectedVisualIdx(suggestedIdx);
        } else {
          setSelectedVisualIdx(images.length - 1);
        }
        if (window.innerWidth < 1024) {
          window.setTimeout(() => {
            resultsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 120);
        }
        return;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        trimmedBody.startsWith('<!') ||
        trimmedBody.startsWith('<html');

      if (parsedBody?.error) {
        throw new Error(parsedBody.error);
      }
      if (res.ok && (looksLikeHtml || res.redirected)) {
        throw new Error(
          'La sesión de la página se refrescó o devolvió HTML. Recarga la página e inténtalo de nuevo.'
        );
      }
      if (res.ok && !trimmedBody) {
        throw new Error('El servidor respondió sin datos (respuesta vacía). Pulsa Reintentar.');
      }
      if (res.ok) {
        throw new Error('La respuesta del análisis llegó incompleta. Pulsa Reintentar.');
      }
      if (res.status === 503 || res.status === 504 || res.status === 502) {
        throw new Error(
          'Los servidores de IA tienen alta demanda momentánea. Intenta de nuevo o usa el modo Rápido.'
        );
      }
      throw new Error(`Error del servidor (${res.status}). Intenta nuevamente.`);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (timedOut) {
          setErrorMsg(
            modeToUse === 'full'
              ? 'El análisis Completo tardó demasiado. Prueba con Modo Rápido (2–4 s) o reintenta.'
              : 'La conexión tardó más de lo normal. Revisa tu señal o pulsa Reintentar.'
          );
        }
        return;
      }
      setErrorMsg(err?.message || 'Error conectando con el motor de análisis IA.');
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsAnalyzing(false);
    }
  };

  const handleAnalyze = () => runAnalysis();

  const verdictStyle = (v: AIAnalysisResult['verdict']) => {
    if (v === 'ENTRAR_COMPRA') {
      return {
        label: 'ENTRAR EN COMPRA',
        box: 'border-emerald-500/40 bg-emerald-500/10',
        text: 'text-emerald-400',
        icon: <ArrowUpRight className="w-5 h-5 text-emerald-400 shrink-0" />,
      };
    }
    if (v === 'ENTRAR_VENTA') {
      return {
        label: 'ENTRAR EN VENTA',
        box: 'border-red-500/40 bg-red-500/10',
        text: 'text-red-400',
        icon: <ArrowDownRight className="w-5 h-5 text-red-400 shrink-0" />,
      };
    }
    if (v === 'ESPERAR_CIERRE') {
      return {
        label: 'ESPERAR CIERRE / CONFIRMACIÓN',
        box: 'border-amber-500/40 bg-amber-500/10',
        text: 'text-amber-300',
        icon: <Clock className="w-5 h-5 text-amber-300 shrink-0" />,
      };
    }
    return {
      label: 'NO ENTRAR · OPERACIÓN RECHAZADA',
      box: 'border-red-500/40 bg-red-500/10',
      text: 'text-red-400',
      icon: <Ban className="w-5 h-5 text-red-400 shrink-0" />,
    };
  };

  const activeVisualImage = images[selectedVisualIdx] || images[0] || null;

  return (
    <div className="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Analizador IA de Capturas · Patrones JR System
          </h1>
          <p className="text-sm text-slate-400">
            Sube o pega (Ctrl+V) tus capturas (ej. H4, H1 y M15) para recibir la señal teórica y la señal marcada sobre tu imagen de 15 minutos con la vela de cierre.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Upload & Context Form */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
          {/* Dropzone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files) readFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="border border-dashed border-slate-700 hover:border-amber-500/60 bg-[#0B0F17] rounded-lg p-6 text-center cursor-pointer transition-colors space-y-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.png,.jpg,.jpeg,.webp,.jfif"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) readFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {isProcessingFiles ? (
              <Loader2 className="w-7 h-7 text-amber-400 mx-auto animate-spin" />
            ) : (
              <ImagePlus className="w-7 h-7 text-amber-400 mx-auto" />
            )}
            <div className="text-sm font-medium text-slate-200">
              {isProcessingFiles
                ? 'Optimizando captura para envío rápido...'
                : 'Haz clic, arrastra o pega capturas (Ctrl+V)'}
            </div>
            <div className="text-xs text-slate-500">
              PNG, JPG, WEBP o captura móvil · Máximo 3 imágenes
            </div>
          </div>

          {/* Uploaded Previews */}
          {images.length > 0 && (
            <div className="grid grid-cols-3 gap-2.5">
              {images.map((img, idx) => (
                <div
                  key={img.id}
                  className="relative group rounded border border-slate-800 bg-[#0B0F17] overflow-hidden"
                >
                  <img
                    src={img.previewUrl}
                    alt={`Captura ${idx + 1}`}
                    className="w-full h-24 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setImages((prev) => prev.filter((item) => item.id !== img.id))}
                    className="absolute top-1 right-1 p-1 rounded bg-black/75 text-slate-200 hover:text-red-400 cursor-pointer"
                    title="Quitar captura"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="px-1.5 py-1 text-[10px] font-mono text-slate-400 truncate">
                    #{idx + 1} · {img.name}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Optional Hints */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Activo (opcional)</label>
              <input
                type="text"
                list="jr-assets-list"
                value={symbolHint}
                onChange={(e) => setSymbolHint(e.target.value)}
                placeholder="Ej. XAUUSD, V75, EURUSD"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
              />
              <datalist id="jr-assets-list">
                {MARKET_CATALOG.map((m) => (
                  <option key={m.id} value={m.ticker}>
                    {m.name}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Temporalidad</label>
              <select
                value={timeframeHint}
                onChange={(e) => setTimeframeHint(e.target.value as any)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="AUTO">Detectar en imagen</option>
                <option value="H4 + H1 + M15">Embudo H4 + H1 + M15</option>
                <option value="M15">M15 (Gatillo)</option>
                <option value="H1">H1 (Filtro)</option>
                <option value="H4">H4 (El Jefe)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Capital Cuenta (USD)</label>
              <input
                type="number"
                min="1"
                step="0.5"
                value={capitalUsd}
                onChange={(e) => setCapitalUsd(Math.max(1, Number(e.target.value)))}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Riesgo Quant</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded">
                {([1, 2] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setRiskPercent(pct)}
                    className={`py-1 rounded font-mono font-semibold cursor-pointer ${
                      riskPercent === pct ? 'bg-amber-500 text-slate-950' : 'text-slate-400'
                    }`}
                  >
                    {pct}% (${((capitalUsd * pct) / 100).toFixed(2)})
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="text-xs">
            <label className="block text-slate-400 mb-1">Contexto adicional (opcional)</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Oro en M15 tocando banda roja de Bollinger tras barrida de liquidez..."
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Speed vs Depth Selector */}
          <div className="space-y-1.5 text-xs">
            <label className="block text-slate-400">Modo de Análisis</label>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => setAnalysisMode('fast')}
                className={`px-2.5 py-2 rounded-md text-left transition-colors cursor-pointer disabled:opacity-60 ${
                  analysisMode === 'fast'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Zap className="w-3.5 h-3.5 shrink-0" />
                  <span>Rápido (2–4 s)</span>
                </div>
                <div
                  className={`text-[10px] mt-0.5 ${
                    analysisMode === 'fast' ? 'text-slate-900' : 'text-slate-500'
                  }`}
                >
                  Señal directa + precios + vela M15
                </div>
              </button>

              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => setAnalysisMode('full')}
                className={`px-2.5 py-2 rounded-md text-left transition-colors cursor-pointer disabled:opacity-60 ${
                  analysisMode === 'full'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>Completo (JR)</span>
                </div>
                <div
                  className={`text-[10px] mt-0.5 ${
                    analysisMode === 'full' ? 'text-slate-900' : 'text-slate-500'
                  }`}
                >
                  Auditoría H4/H1/M15 detallada
                </div>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-300 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {analysisMode === 'full' && (
                  <button
                    type="button"
                    onClick={() => runAnalysis('fast')}
                    disabled={isAnalyzing}
                    className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold cursor-pointer"
                  >
                    Probar en Rápido
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={isAnalyzing}
                  className="px-2.5 py-1 rounded bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 font-semibold cursor-pointer"
                >
                  Reintentar
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={isAnalyzing || isProcessingFiles || images.length === 0}
              className="flex-1 py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span className="tabular-nums">
                    {analyzeStatus} {elapsedSeconds}s
                  </span>
                </>
              ) : (
                <>
                  {analysisMode === 'fast' ? (
                    <Zap className="w-4 h-4 shrink-0" />
                  ) : (
                    <BrainCircuit className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {analysisMode === 'fast'
                      ? 'Analizar Rápido con IA'
                      : 'Analizar Completo con IA'}
                  </span>
                </>
              )}
            </button>

            {isAnalyzing && (
              <button
                type="button"
                onClick={handleCancelAnalyze}
                className="py-2.5 px-3 rounded-lg border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                title="Cancelar análisis"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Structured AI Verdict + Annotated M15 Image */}
        <div
          ref={resultsPanelRef}
          className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-lg p-4 sm:p-5 min-h-[480px] scroll-mt-4"
        >
          {!result && !isAnalyzing && (
            <div className="h-full min-h-[420px] flex flex-col items-center justify-center text-center space-y-3 px-6">
              <BrainCircuit className="w-10 h-10 text-slate-600" />
              <div className="text-sm font-semibold text-slate-200">
                Esperando captura de mercado para auditar
              </div>
              <p className="text-xs text-slate-400 max-w-md leading-relaxed">
                Sube una captura de MetaTrader 5, TradingView, Deriv o Weltrade (por ejemplo Oro XAUUSD en M15). La IA verificará los indicadores JR y te devolverá tanto el análisis escrito como tu imagen M15 marcada con la entrada y la vela de cierre (verde o roja).
              </p>
            </div>
          )}

          {isAnalyzing && (
            <div className="h-full min-h-[420px] flex flex-col items-center justify-center text-center space-y-3">
              <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
              <div className="text-sm font-medium text-slate-200 tabular-nums">
                {analysisMode === 'fast'
                  ? `Analizando señal rápida M15... (${elapsedSeconds}s)`
                  : `Auditando estructura JR completa... (${elapsedSeconds}s)`}
              </div>
              <button
                type="button"
                onClick={handleCancelAnalyze}
                className="px-3 py-1.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-xs text-slate-300 cursor-pointer"
              >
                Cancelar espera
              </button>
            </div>
          )}

          {result && !isAnalyzing && (
            <div className="space-y-5">
              {/* Verdict Header */}
              {(() => {
                const st = verdictStyle(result.verdict);
                return (
                  <div className={`p-4 rounded-lg border ${st.box} flex flex-wrap items-center justify-between gap-3`}>
                    <div className="flex items-center gap-2.5">
                      {st.icon}
                      <div>
                        <div className={`text-sm font-bold ${st.text}`}>{st.label}</div>
                        <div className="text-xs text-slate-300">
                          {result.detectedAsset} · {result.detectedTimeframe} · Confianza {result.confidence}
                        </div>
                      </div>
                    </div>
                    {onOpenTerminalSymbol && result.detectedAsset && (
                      <button
                        onClick={() => onOpenTerminalSymbol(result.detectedAsset)}
                        className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer whitespace-nowrap"
                      >
                        Ver en Terminal
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Visual Annotated Signal on Uploaded M15 Image */}
              {activeVisualImage && (
                <div className="space-y-2">
                  {images.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-slate-400 mr-1">Captura marcada:</span>
                      {images.map((img, i) => (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setSelectedVisualIdx(i)}
                          className={`px-2.5 py-1 rounded border text-xs cursor-pointer ${
                            selectedVisualIdx === i
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 font-semibold'
                              : 'border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          #{i + 1} · {img.name.slice(0, 14)}
                          {result.visualSignal?.m15ImageIndex === i ? ' (M15)' : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  <AnnotatedM15SignalCanvas image={activeVisualImage} result={result} />
                </div>
              )}

              {/* Strict Level 2 Quant Audit Card */}
              {(() => {
                const qa = result.quantAudit;
                const mappedVerdict =
                  qa?.verdictStrict?.trim() ||
                  (result.verdict === 'ENTRAR_COMPRA'
                    ? 'COMPRA'
                    : result.verdict === 'ENTRAR_VENTA'
                    ? 'VENTA'
                    : result.verdict === 'ESPERAR_CIERRE'
                    ? 'ESPERAR CIERRE'
                    : 'NO OPERAR');

                const assetTf =
                  qa?.assetAndTimeframe?.trim() ||
                  `${result.detectedAsset || 'N/A'}, ${result.detectedTimeframe || 'N/A'}`;

                const isSynthetic = /volatility|step|jump|boom|crash|v\d+|r_\d+/i.test(assetTf);

                const bollingerVal =
                  qa?.checklist?.bollinger?.trim() ||
                  result.indicatorsRead?.bollingerZone ||
                  'No confirmado';
                const candleVal =
                  qa?.checklist?.candleClosed?.trim() ||
                  result.indicatorsRead?.candlePattern ||
                  'No confirmado';
                const fvgVal =
                  qa?.checklist?.fvgOrLiquidity?.trim() ||
                  result.indicatorsRead?.fvgDetected ||
                  'No';
                const williamsVal =
                  qa?.checklist?.williamsR?.trim() ||
                  result.indicatorsRead?.williamsRStatus ||
                  'No confirmado';
                const volumeVal =
                  qa?.checklist?.volume?.trim() ||
                  (isSynthetic ? 'N/A (Sintético)' : 'Requiere pico de volumen');

                const entryExact = extractNumericPrice(
                  result.visualSignal?.entryPriceExact,
                  result.tradePlan?.entryZone
                );
                const slExact = extractNumericPrice(
                  result.visualSignal?.stopLossPriceExact,
                  result.tradePlan?.stopLossZone
                );
                const tpExact = extractNumericPrice(
                  result.visualSignal?.takeProfitPriceExact,
                  result.tradePlan?.takeProfitZone
                );

                const eNum = Number(entryExact);
                const sNum = Number(slExact);
                const computedPts =
                  Number.isFinite(eNum) && Number.isFinite(sNum) && eNum > 0 && sNum > 0
                    ? `${Math.abs(eNum - sNum).toFixed(eNum >= 100 ? 2 : 4)} pts`
                    : 'N/A';

                const riskPointsVal = qa?.riskPoints?.trim() || computedPts;
                const lotSizeVal =
                  qa?.lotSize?.trim() ||
                  (capitalUsd > 0 ? 'Calcular vs 0.01 en terminal' : 'Requiere balance');

                const onlyM15 =
                  images.length === 1 &&
                  /m15/i.test(result.detectedTimeframe || timeframeHint || '') &&
                  !/h1|h4/i.test(result.detectedTimeframe || '');
                const baseWarning =
                  qa?.warning?.trim() || result.tradePlan?.riskWarning || 'Sin alertas adicionales';
                const warningVal =
                  onlyM15 && !/h1|h4/i.test(baseWarning)
                    ? `Falta confirmación de H1/H4. ${baseWarning}`
                    : baseWarning;

                const strictReportText = [
                  `VEREDICTO: ${mappedVerdict}`,
                  `ACTIVO Y TF: ${assetTf}`,
                  `CHECKLIST: [Bollinger: ${bollingerVal} | Vela: ${candleVal} | FVG: ${fvgVal} | Williams %R: ${williamsVal} | Volumen: ${volumeVal}]`,
                  `NIVELES: Entrada: ${entryExact} | SL: ${slExact} | TP: ${tpExact} | Riesgo: ${riskPointsVal}`,
                  `LOTAJE: ${lotSizeVal}`,
                  `ADVERTENCIA: ${warningVal}`,
                ].join('\n');

                const verdictTextColor =
                  /COMPRA/i.test(mappedVerdict) && !/NO/i.test(mappedVerdict)
                    ? 'text-emerald-400'
                    : /VENTA/i.test(mappedVerdict) && !/NO/i.test(mappedVerdict)
                    ? 'text-red-400'
                    : /ESPERAR/i.test(mappedVerdict)
                    ? 'text-amber-300'
                    : 'text-red-400';

                return (
                  <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                          Auditoría Quant · Nivel 2 (JR System)
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Regla de Oro: Si los factores no alinean al 100%, veredicto = NO OPERAR.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(strictReportText);
                            setCopiedReport(true);
                            window.setTimeout(() => setCopiedReport(false), 1800);
                          } catch {
                            // Ignore clipboard permission errors in restricted iframes
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-[#111827] hover:bg-slate-800 text-[11px] text-slate-200 cursor-pointer"
                      >
                        {copiedReport ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-400" />
                            <span>Copiar reporte</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-3 py-2">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">
                          Veredicto Quant
                        </div>
                        <div className={`text-sm font-mono font-bold mt-0.5 ${verdictTextColor}`}>
                          {mappedVerdict}
                        </div>
                      </div>
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-3 py-2">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">
                          Activo y Temporalidad
                        </div>
                        <div className="text-sm font-mono font-semibold text-slate-100 mt-0.5">
                          {assetTf}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Checklist de Confluencia
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">Bollinger (12, 2.5)</div>
                          <div className="text-slate-200 font-medium mt-0.5">{bollingerVal}</div>
                        </div>
                        <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">Vela Cierre</div>
                          <div className="text-slate-200 font-medium mt-0.5">{candleVal}</div>
                        </div>
                        <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">FVG / Liquidez</div>
                          <div className="text-slate-200 font-medium mt-0.5">{fvgVal}</div>
                        </div>
                        <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">Williams %R</div>
                          <div className="text-slate-200 font-medium mt-0.5">{williamsVal}</div>
                        </div>
                        <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2 col-span-2 sm:col-span-1">
                          <div className="text-[10px] text-slate-500">Volumen</div>
                          <div className="text-slate-200 font-medium mt-0.5">{volumeVal}</div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                        <div className="text-[10px] font-sans text-slate-500">Entrada</div>
                        <div className="text-slate-100 font-semibold mt-0.5">{entryExact}</div>
                      </div>
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                        <div className="text-[10px] font-sans text-slate-500">SL</div>
                        <div className="text-red-400 font-semibold mt-0.5">{slExact}</div>
                      </div>
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                        <div className="text-[10px] font-sans text-slate-500">TP (1:2)</div>
                        <div className="text-emerald-400 font-semibold mt-0.5">{tpExact}</div>
                      </div>
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2">
                        <div className="text-[10px] font-sans text-slate-500">Riesgo (Pts)</div>
                        <div className="text-amber-300 font-semibold mt-0.5">{riskPointsVal}</div>
                      </div>
                      <div className="rounded border border-slate-800/90 bg-[#111827] px-2.5 py-2 col-span-2 sm:col-span-1">
                        <div className="text-[10px] font-sans text-slate-500">Lotaje (0.01)</div>
                        <div className="text-sky-300 font-semibold mt-0.5">{lotSizeVal}</div>
                      </div>
                    </div>

                    <div className="rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-amber-200">
                      <span className="font-semibold text-amber-300">ADVERTENCIA: </span>
                      <span>{warningVal}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Summary */}
              <p className="text-sm text-slate-200 leading-relaxed">{result.summary}</p>

              {/* Where to Enter vs Where NOT to Enter */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg border border-emerald-500/30 bg-[#0B0F17] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Dónde SÍ Entrar</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{result.whereToEnter}</p>
                </div>

                <div className="p-4 rounded-lg border border-red-500/30 bg-[#0B0F17] space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-red-400">
                    <Ban className="w-4 h-4 shrink-0" />
                    <span>Dónde NO Entrar</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{result.whereNotToEnter}</p>
                </div>
              </div>

              {/* Top-Down + Indicators Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded border border-slate-800 bg-[#0B0F17] space-y-2">
                  <div className="font-semibold text-slate-200">Lectura Top-Down</div>
                  <div className="space-y-1 text-slate-400">
                    <div>
                      <strong className="text-slate-200">H4 (El Jefe):</strong> {result.topDownRead?.h4Bias}
                    </div>
                    <div>
                      <strong className="text-slate-200">H1 (El Filtro):</strong> {result.topDownRead?.h1Filter}
                    </div>
                    <div>
                      <strong className="text-slate-200">M15 (Gatillo):</strong> {result.topDownRead?.m15Setup}
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded border border-slate-800 bg-[#0B0F17] space-y-2">
                  <div className="font-semibold text-slate-200">Indicadores y Patrones</div>
                  <div className="space-y-1 text-slate-400">
                    <div>
                      <strong className="text-slate-200">Bollinger:</strong> {result.indicatorsRead?.bollingerZone}
                    </div>
                    <div>
                      <strong className="text-slate-200">Williams %R:</strong> {result.indicatorsRead?.williamsRStatus}
                    </div>
                    <div>
                      <strong className="text-slate-200">Donchian / Smash:</strong> {result.indicatorsRead?.donchianSmashDay}
                    </div>
                    <div>
                      <strong className="text-slate-200">FVG:</strong> {result.indicatorsRead?.fvgDetected}
                    </div>
                    <div>
                      <strong className="text-slate-200">Vela de Cierre:</strong> {result.indicatorsRead?.candlePattern}
                    </div>
                  </div>
                </div>
              </div>

              {/* Risk Plan */}
              <div className="p-4 rounded border border-slate-800 bg-[#0B0F17] space-y-2 text-xs">
                <div className="font-semibold text-amber-300">Plan de Operación y Gestión Quant (1:2)</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Zona Entrada</div>
                    <div className="text-slate-200">{result.tradePlan?.entryZone}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Stop Loss</div>
                    <div className="text-red-400">{result.tradePlan?.stopLossZone}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Take Profit</div>
                    <div className="text-emerald-400">{result.tradePlan?.takeProfitZone}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Ratio R:R</div>
                    <div className="text-amber-300">{result.tradePlan?.minRR}</div>
                  </div>
                </div>
                {result.tradePlan?.riskWarning && (
                  <p className="text-slate-400 pt-1 border-t border-slate-800/80">
                    {result.tradePlan.riskWarning}
                  </p>
                )}
              </div>

              {/* Prohibitions */}
              {Array.isArray(result.prohibitionsTriggered) && result.prohibitionsTriggered.length > 0 && (
                <div className="p-3.5 rounded border border-red-500/40 bg-red-500/10 text-xs space-y-1">
                  <div className="font-semibold text-red-400">Alertas de Prohibición (Regla #6)</div>
                  <ul className="list-disc pl-4 text-red-200 space-y-0.5">
                    {result.prohibitionsTriggered.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
