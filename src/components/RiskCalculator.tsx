import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Ban, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { HIGH_IMPACT_NEWS_WINDOWS } from '../data/markets';
import {
  Candle,
  DataProvenance,
  JournalEntry,
  MarketSymbol,
  TopDownAnalysis,
} from '../types/trading';
import { BrokerSymbolSpecOverride, calculatePositionSize } from '../utils/quantEngine';

interface RiskCalculatorProps {
  symbol: MarketSymbol;
  latestCandle: Candle | undefined;
  liveSpread: number;
  analysis: TopDownAnalysis;
  dataSource?: DataProvenance;
  brokerSpec?: BrokerSymbolSpecOverride;
  newsBlockActive: boolean;
  onToggleNewsBlock: () => void;
  consecutiveLosses: number;
  revengeCooldownBypassed: boolean;
  onResetCooldown: () => void;
  setupDirectionRequest: { direction: 'BUY' | 'SELL'; nonce: number } | null;
  onPreviewRiskChange: (preview: { entry: number; sl: number; tp: number } | null) => void;
  onLogTrade: (entry: Omit<JournalEntry, 'id' | 'createdAt'>) => void;
  syncedCapitalUsd?: number;
  riskPercent?: 1 | 2;
  onRiskPercentChange?: (pct: 1 | 2) => void;
}

export const RiskCalculator: React.FC<RiskCalculatorProps> = ({
  symbol,
  latestCandle,
  liveSpread,
  analysis,
  dataSource = 'SIMULADO',
  brokerSpec,
  newsBlockActive,
  onToggleNewsBlock,
  consecutiveLosses,
  revengeCooldownBypassed,
  onResetCooldown,
  setupDirectionRequest,
  onPreviewRiskChange,
  onLogTrade,
  syncedCapitalUsd,
  riskPercent: controlledRiskPercent,
  onRiskPercentChange,
}) => {
  const [capitalUsd, setCapitalUsd] = useState<number>(
    syncedCapitalUsd && syncedCapitalUsd > 0 ? syncedCapitalUsd : 5
  );
  const [localRiskPercent, setLocalRiskPercent] = useState<1 | 2>(1);
  const riskPercent = controlledRiskPercent ?? localRiskPercent;

  const setRiskPercent = (pct: 1 | 2) => {
    setLocalRiskPercent(pct);
    onRiskPercentChange?.(pct);
  };

  useEffect(() => {
    if (syncedCapitalUsd && syncedCapitalUsd > 0) {
      setCapitalUsd(Number(syncedCapitalUsd.toFixed(2)));
    }
  }, [syncedCapitalUsd]);

  const [direction, setDirection] = useState<'BUY' | 'SELL'>('BUY');
  const [entryPrice, setEntryPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [showChartOverlay, setShowChartOverlay] = useState<boolean>(true);
  const [submittedNote, setSubmittedNote] = useState<string | null>(null);

  const autoPopulateSetup = (dir: 'BUY' | 'SELL') => {
    if (!latestCandle) return;
    const entry = latestCandle.close;
    const wickBuffer = Math.max(
      symbol.volatility * 1.4,
      Math.abs(latestCandle.high - latestCandle.low) * 1.15
    );
    const sl =
      dir === 'BUY'
        ? Number((latestCandle.low - wickBuffer * 0.25).toFixed(symbol.decimals))
        : Number((latestCandle.high + wickBuffer * 0.25).toFixed(symbol.decimals));

    const riskDist = Math.abs(entry - sl) || symbol.volatility;
    const tp =
      dir === 'BUY'
        ? Number((entry + riskDist * 2).toFixed(symbol.decimals))
        : Number((entry - riskDist * 2).toFixed(symbol.decimals));

    setDirection(dir);
    setEntryPrice(entry.toFixed(symbol.decimals));
    setStopLoss(sl.toFixed(symbol.decimals));
    setTakeProfit(tp.toFixed(symbol.decimals));
  };

  useEffect(() => {
    if (setupDirectionRequest) {
      autoPopulateSetup(setupDirectionRequest.direction);
      setShowChartOverlay(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setupDirectionRequest]);

  // Reset fields on symbol switch
  useEffect(() => {
    if (latestCandle) {
      autoPopulateSetup(direction);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol.id]);

  const parsedEntry = parseFloat(entryPrice) || 0;
  const parsedSL = parseFloat(stopLoss) || 0;
  const parsedTP = parseFloat(takeProfit) || 0;

  useEffect(() => {
    if (showChartOverlay && parsedEntry > 0 && parsedSL > 0 && parsedTP > 0) {
      onPreviewRiskChange({ entry: parsedEntry, sl: parsedSL, tp: parsedTP });
    } else {
      onPreviewRiskChange(null);
    }
  }, [showChartOverlay, parsedEntry, parsedSL, parsedTP, onPreviewRiskChange]);

  const posSize = useMemo(
    () =>
      calculatePositionSize(
        symbol,
        capitalUsd,
        riskPercent,
        parsedEntry,
        parsedSL,
        brokerSpec
      ),
    [symbol, capitalUsd, riskPercent, parsedEntry, parsedSL, brokerSpec]
  );

  const maxRiskUsd = posSize.targetRiskUsd;
  const slDist = Math.abs(parsedEntry - parsedSL);
  const tpDist = Math.abs(parsedTP - parsedEntry);
  const rrRatio = slDist > 0 ? tpDist / slDist : 0;
  const targetProfitUsd = Number((maxRiskUsd * rrRatio).toFixed(2));

  const slValidDirection =
    direction === 'BUY'
      ? parsedSL < parsedEntry && parsedTP > parsedEntry
      : parsedSL > parsedEntry && parsedTP < parsedEntry;

  const isRealFeed = dataSource === 'MT5_LIVE' || dataSource === 'DERIV_LIVE';
  const spreadExceeded = liveSpread > symbol.maxAllowedSpread;
  const inDeadZone = analysis.confluence.atBollingerExtreme === 'MIDDLE_DEAD_ZONE';
  const revengeBlocked = consecutiveLosses >= 2 && !revengeCooldownBypassed;
  const engineBlocked = analysis.blocked || !analysis.canOperate;
  const candleNotClosed = !analysis.trigger.candleClosed;

  const prohibitedChecks = [
    {
      label: 'Feed en vivo real (no simulado/staled)',
      passed: isRealFeed,
    },
    {
      label: 'Coherencia de bloqueo motor JR',
      passed: !analysis.blocked,
    },
    {
      label: 'Fuera de zona muerta (Línea negra BB)',
      passed: !inDeadZone,
    },
    {
      label: 'Sin índices de 1 segundo (1s)',
      passed: !symbol.id.includes('1HZ'),
    },
    {
      label: 'Sin índices aleatorios (GainX / PainX / FlipX)',
      passed:
        !symbol.id.includes('GAINX') &&
        !symbol.id.includes('PAINX') &&
        !symbol.id.includes('FLIPX'),
    },
    {
      label: 'Spread dentro del límite Quant',
      passed: !spreadExceeded,
    },
    {
      label: 'Sin noticias NFP / CPI / FOMC',
      passed: !newsBlockActive,
    },
    {
      label: 'Control Anti-Revenge Trading',
      passed: !revengeBlocked,
    },
  ];

  const allRulesClear =
    prohibitedChecks.every((c) => c.passed) &&
    !engineBlocked &&
    slValidDirection &&
    rrRatio >= 1.99 &&
    parsedSL > 0;

  const handleRegisterTrade = () => {
    if (!allRulesClear) return;
    onLogTrade({
      symbolId: symbol.id,
      symbolName: symbol.name,
      direction,
      entryPrice: parsedEntry,
      stopLoss: parsedSL,
      takeProfit: parsedTP,
      riskUsd: posSize.actualRiskUsd > 0 ? posSize.actualRiskUsd : maxRiskUsd,
      rrRatio: Number(rrRatio.toFixed(2)),
      lotSize: posSize.lots,
      dataSource,
      isShadow: false,
      confluenceNotes: `${analysis.h4Trend} H4 / ${analysis.h1Trend} H1 · ${analysis.trigger.pattern}`,
      outcome: 'OPEN',
      pnlUsd: 0,
    });
    setSubmittedNote(
      `Operación ${direction} registrada: ${posSize.lots} lotes · Riesgo $${(
        posSize.actualRiskUsd || maxRiskUsd
      ).toFixed(2)} (R:R 1:${rrRatio.toFixed(1)})`
    );
    window.setTimeout(() => setSubmittedNote(null), 4000);
  };

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Gestión de Riesgo Quant</h2>
          <p className="text-xs text-slate-400">Predeterminado 1% · Ratio mínimo 1:2</p>
        </div>
        <button
          onClick={() => setShowChartOverlay((v) => !v)}
          className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
            showChartOverlay
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
        >
          {showChartOverlay ? 'SL/TP en Gráfico' : 'Mostrar SL/TP'}
        </button>
      </div>

      {/* Capital & Risk % */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Capital (USD)</label>
          <input
            type="number"
            min="1"
            step="1"
            value={capitalUsd}
            onChange={(e) => setCapitalUsd(Math.max(1, Number(e.target.value)))}
            className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Riesgo máximo</label>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
            {([1, 2] as const).map((pct) => (
              <button
                key={pct}
                onClick={() => setRiskPercent(pct)}
                className={`py-1 rounded text-xs font-mono font-semibold transition-colors cursor-pointer ${
                  riskPercent === pct
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dollar Risk & Target Summary */}
      <div className="grid grid-cols-3 gap-2 p-2.5 rounded bg-[#0B0F17] border border-slate-800 text-xs font-mono tabular-nums">
        <div>
          <div className="text-[10px] text-slate-500">Arriesgas ({riskPercent}%)</div>
          <div className="text-red-400 font-semibold">${maxRiskUsd.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[10px] text-slate-500">Ratio R:R</div>
          <div className={`font-semibold ${rrRatio >= 2 ? 'text-emerald-400' : 'text-red-400'}`}>
            1 : {rrRatio.toFixed(2)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-slate-500">Meta TP</div>
          <div className="text-emerald-400 font-semibold">${targetProfitUsd.toFixed(2)}</div>
        </div>
      </div>

      {/* Exact Lot Size Calculation via Tick Value / Tick Size */}
      <div className="p-2.5 rounded bg-[#0B0F17] border border-slate-800 space-y-2 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400 font-medium">Tamaño de Posición (Tick Val/Size)</span>
          <span
            className={`font-mono font-semibold ${
              posSize.specSource === 'MT5_LIVE' ? 'text-emerald-400' : 'text-slate-400'
            }`}
          >
            {posSize.specSource}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
          <div>
            <div className="text-[10px] text-slate-500 font-sans">Lotes</div>
            <div className="text-amber-300 font-bold">{posSize.lots.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-sans">Ticks SL</div>
            <div className="text-slate-200">{posSize.slTicks.toFixed(1)}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-sans">Riesgo real</div>
            <div className={posSize.minLotExceedsRisk ? 'text-red-400 font-semibold' : 'text-slate-200'}>
              ${posSize.actualRiskUsd.toFixed(2)}
            </div>
          </div>
        </div>
        <div className="text-[10px] text-slate-500 font-mono tabular-nums">
          Tick Value ${posSize.tickValueUsed} · Tick Size {posSize.tickSizeUsed} · Raw{' '}
          {posSize.rawLots.toFixed(4)}
        </div>
        {posSize.minLotExceedsRisk && (
          <div className="text-[11px] text-amber-300 leading-snug">
            El lote mínimo del símbolo supera tu riesgo objetivo (${maxRiskUsd.toFixed(2)}). Ajusta capital o SL antes de ejecutar.
          </div>
        )}
      </div>

      {/* Direction & Price Inputs */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => autoPopulateSetup('BUY')}
            className={`py-1.5 rounded text-xs font-semibold border transition-colors cursor-pointer ${
              direction === 'BUY'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Compra (Martillo)
          </button>
          <button
            onClick={() => autoPopulateSetup('SELL')}
            className={`py-1.5 rounded text-xs font-semibold border transition-colors cursor-pointer ${
              direction === 'SELL'
                ? 'bg-red-500/15 border-red-500/50 text-red-300'
                : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Venta (Estrella)
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Entrada</label>
            <input
              type="text"
              value={entryPrice}
              onChange={(e) => setEntryPrice(e.target.value)}
              className="w-full px-2 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-red-400 mb-1">Stop Loss</label>
            <input
              type="text"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              className="w-full px-2 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-xs font-mono tabular-nums text-red-300 focus:outline-none focus:border-red-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-emerald-400 mb-1">Take Profit</label>
            <input
              type="text"
              value={takeProfit}
              onChange={(e) => setTakeProfit(e.target.value)}
              className="w-full px-2 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-xs font-mono tabular-nums text-emerald-300 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>
      </div>

      {/* Spread & News Guard */}
      <div className="p-2.5 rounded bg-[#0B0F17] border border-slate-800 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Filtro de Spread ({symbol.ticker})</span>
          <span
            className={`font-mono tabular-nums font-semibold ${
              spreadExceeded ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {liveSpread.toFixed(2)} / máx {symbol.maxAllowedSpread}
          </span>
        </div>

        <div className="flex items-center justify-between pt-1.5 border-t border-slate-800/80">
          <div>
            <div className="text-slate-300">Horario Noticias (NFP / CPI / FOMC)</div>
            <div className="text-[11px] text-slate-500">
              {HIGH_IMPACT_NEWS_WINDOWS[0].name} y aperturas macro
            </div>
          </div>
          <button
            onClick={onToggleNewsBlock}
            className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer whitespace-nowrap ${
              newsBlockActive
                ? 'bg-red-500/20 border-red-500/50 text-red-300'
                : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {newsBlockActive ? 'Noticia Activa' : 'Horario Limpio'}
          </button>
        </div>
      </div>

      {/* Anti-Prohibidos Matrix */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
          <span>Escudo Anti-Prohibidos (Regla #6)</span>
        </div>
        <div className="space-y-1 text-[11px]">
          {prohibitedChecks.map((chk) => (
            <div key={chk.label} className="flex items-center justify-between py-0.5 gap-2">
              <span className={chk.passed ? 'text-slate-400' : 'text-red-300 font-medium'}>
                {chk.label}
              </span>
              {chk.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Ban className="w-3.5 h-3.5 text-red-400 shrink-0" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Single-source-of-truth block warning */}
      {!isRealFeed && (
        <div className="p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-200 leading-relaxed">
          Feed {dataSource}: registro de operaciones en vivo bloqueado. Conecta el bridge MT5 en PC/VPS o usa un índice Deriv en vivo.
        </div>
      )}

      {isRealFeed && analysis.blocked && analysis.blockReason && (
        <div className="p-2.5 rounded border border-red-500/40 bg-red-500/10 text-[11px] text-red-200 leading-relaxed">
          Bloqueo activo: {analysis.blockReason}
        </div>
      )}

      {/* Revenge Trading Lock Warning */}
      {revengeBlocked && (
        <div className="p-2.5 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-200 space-y-2">
          <div className="flex items-center gap-1.5 font-semibold text-red-400">
            <Lock className="w-3.5 h-3.5" />
            <span>Bloqueo Anti-Revenge Trading</span>
          </div>
          <p className="text-[11px]">
            Registraste {consecutiveLosses} pérdidas seguidas en la sesión. El Manual JR prohíbe operar para recuperar.
          </p>
          <button
            onClick={onResetCooldown}
            className="text-[11px] underline text-slate-300 hover:text-white cursor-pointer"
          >
            Confirmar pausa mental y desbloquear
          </button>
        </div>
      )}

      {/* Warnings for RR or candle close */}
      {!slValidDirection && (
        <div className="flex items-center gap-1.5 text-xs text-red-400">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>El SL y TP deben corresponder a la dirección {direction}.</span>
        </div>
      )}
      {slValidDirection && rrRatio < 2 && (
        <div className="flex items-center gap-1.5 text-xs text-amber-300">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>El Ratio R:R debe ser mínimo 1:2 según el Manual Quant.</span>
        </div>
      )}
      {candleNotClosed && (
        <div className="text-[11px] text-amber-300/90">
          Aviso: Espera siempre el cierre del Reloj de Vela antes de ejecutar en tu bróker.
        </div>
      )}

      <button
        onClick={handleRegisterTrade}
        disabled={!allRulesClear}
        className="w-full py-2.5 px-4 rounded bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-xs transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
      >
        {allRulesClear
          ? `Registrar Entrada (${posSize.lots.toFixed(2)} lotes · 1:${rrRatio.toFixed(1)})`
          : 'Entrada Bloqueada por Reglas JR'}
      </button>

      {submittedNote && (
        <div className="text-xs text-emerald-400 font-medium text-center">{submittedNote}</div>
      )}
    </div>
  );
};
