import React from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { DataProvenance, MarketSymbol, Timeframe, TopDownAnalysis } from '../types/trading';

interface TopDownFunnelProps {
  symbol: MarketSymbol;
  analysis: TopDownAnalysis;
  dataSource?: DataProvenance;
  activeTimeframe: Timeframe;
  onSelectTimeframe: (tf: Timeframe) => void;
  candleClock: string;
  onApplyTradeSetup: (direction: 'BUY' | 'SELL') => void;
}

export const TopDownFunnel: React.FC<TopDownFunnelProps> = ({
  symbol,
  analysis,
  dataSource = 'SIMULADO',
  activeTimeframe,
  onSelectTimeframe,
  candleClock,
  onApplyTradeSetup,
}) => {
  const isRealFeed = dataSource === 'MT5_LIVE' || dataSource === 'DERIV_LIVE';
  const verdictMeta = {
    COMPRA: {
      title: 'SEÑAL DE COMPRA VÁLIDA',
      textClass: 'text-emerald-400',
      borderClass: 'border-emerald-500/40 bg-emerald-500/5',
      icon: <ArrowUpRight className="w-4 h-4 text-emerald-400 shrink-0" />,
    },
    VENTA: {
      title: 'SEÑAL DE VENTA VÁLIDA',
      textClass: 'text-red-400',
      borderClass: 'border-red-500/40 bg-red-500/5',
      icon: <ArrowDownRight className="w-4 h-4 text-red-400 shrink-0" />,
    },
    ESPERAR_CIERRE: {
      title: 'ESPERAR CIERRE DE VELA',
      textClass: 'text-amber-300',
      borderClass: 'border-amber-500/40 bg-amber-500/5',
      icon: <Clock className="w-4 h-4 text-amber-300 shrink-0" />,
    },
    BLOQUEADO: {
      title: 'OPERACIÓN BLOQUEADA',
      textClass: 'text-red-400',
      borderClass: 'border-red-500/40 bg-red-500/5',
      icon: <Ban className="w-4 h-4 text-red-400 shrink-0" />,
    },
    SIN_CONFLUENCIA: {
      title: 'SIN CONFLUENCIA ACTIVA',
      textClass: 'text-slate-300',
      borderClass: 'border-slate-800 bg-[#111827]',
      icon: <AlertTriangle className="w-4 h-4 text-slate-400 shrink-0" />,
    },
  }[analysis.verdict];

  const renderTrendLabel = (trend: TopDownAnalysis['h4Trend']) => {
    if (trend === 'ALCISTA') return <span className="text-emerald-400 font-semibold">Alcista ↑</span>;
    if (trend === 'BAJISTA') return <span className="text-red-400 font-semibold">Bajista ↓</span>;
    return <span className="text-slate-400 font-medium">Lateral ↔</span>;
  };

  return (
    <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Embudo Top-Down (JR)</h2>
          <p className="text-xs text-slate-400">{symbol.name} · Alineación 3 tiempos</p>
        </div>
        <span className="text-xs font-mono tabular-nums text-amber-300">
          {activeTimeframe} · {candleClock}
        </span>
      </div>

      {/* Prohibited Asset Alert */}
      {symbol.isProhibited && (
        <div className="p-3 rounded border border-red-500/40 bg-red-500/10 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="text-xs text-red-200 leading-relaxed">
            <strong className="block text-red-400">Activo Prohibido (Regla #6)</strong>
            {symbol.prohibitionReason}
          </div>
        </div>
      )}

      {/* Step 1-3: H4, H1, M15 */}
      <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-md bg-[#0B0F17]">
        <button
          onClick={() => onSelectTimeframe('H4')}
          className={`w-full flex items-center justify-between px-3 py-2.5 text-left transition-colors cursor-pointer ${
            activeTimeframe === 'H4' ? 'bg-slate-800/50' : 'hover:bg-slate-800/30'
          }`}
        >
          <div>
            <div className="text-xs font-medium text-slate-200">H4 · El Jefe (Macro)</div>
            <div className="text-[11px] text-slate-500">Define la única dirección permitida</div>
          </div>
          <div className="text-xs font-mono">{renderTrendLabel(analysis.h4Trend)}</div>
        </button>

        <button
          onClick={() => onSelectTimeframe('H1')}
          className={`w-full flex items-center justify-between px-3 py-2.5 text-left transition-colors cursor-pointer ${
            activeTimeframe === 'H1' ? 'bg-slate-800/50' : 'hover:bg-slate-800/30'
          }`}
        >
          <div>
            <div className="text-xs font-medium text-slate-200">H1 · El Filtro</div>
            <div className="text-[11px] text-slate-500">
              {analysis.h1Aligned ? 'Confirmado en la misma dirección' : 'En contra o sin dirección · No operar'}
            </div>
          </div>
          <div className="text-xs font-mono flex items-center gap-1.5">
            {renderTrendLabel(analysis.h1Trend)}
            {analysis.h1Aligned ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Ban className="w-3.5 h-3.5 text-red-400" />
            )}
          </div>
        </button>

        <button
          onClick={() => onSelectTimeframe('M15')}
          className={`w-full flex items-center justify-between px-3 py-2.5 text-left transition-colors cursor-pointer ${
            activeTimeframe === 'M15' ? 'bg-slate-800/50' : 'hover:bg-slate-800/30'
          }`}
        >
          <div>
            <div className="text-xs font-medium text-slate-200">M15 · El Gatillo</div>
            <div className="text-[11px] text-slate-500">Entrada exacta tras cierre de vela</div>
          </div>
          <div className="text-xs font-mono">{renderTrendLabel(analysis.m15Direction)}</div>
        </button>
      </div>

      {/* Step 4: Confluencias */}
      <div className="space-y-2">
        <div className="text-xs font-medium text-slate-300">Confluencia en M15 (Punto de Entrada)</div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-2 rounded border border-slate-800 bg-[#0B0F17]">
            <div className="text-[11px] text-slate-500">FVG (Desequilibrio)</div>
            <div className={`font-medium mt-0.5 ${analysis.confluence.inFVG ? 'text-amber-300' : 'text-slate-400'}`}>
              {analysis.confluence.inFVG
                ? analysis.confluence.fvgType === 'BULLISH'
                  ? 'En FVG Alcista'
                  : 'En FVG Bajista'
                : 'Fuera de FVG'}
            </div>
          </div>

          <div className="p-2 rounded border border-slate-800 bg-[#0B0F17]">
            <div className="text-[11px] text-slate-500">Liquidez / Smash Day</div>
            <div
              className={`font-medium mt-0.5 ${
                analysis.confluence.inLiquiditySweep ? 'text-amber-300' : 'text-slate-400'
              }`}
            >
              {analysis.confluence.inLiquiditySweep
                ? analysis.confluence.smashType === 'BULLISH'
                  ? 'Barrida Alcista'
                  : 'Barrida Bajista'
                : 'Sin barrida'}
            </div>
          </div>

          <div className="p-2 rounded border border-slate-800 bg-[#0B0F17]">
            <div className="text-[11px] text-slate-500">Bollinger (12, 2.5)</div>
            <div
              className={`font-medium mt-0.5 ${
                analysis.confluence.atBollingerExtreme === 'LOWER_BUY'
                  ? 'text-emerald-400'
                  : analysis.confluence.atBollingerExtreme === 'UPPER_SELL'
                    ? 'text-red-400'
                    : analysis.confluence.atBollingerExtreme === 'MIDDLE_DEAD_ZONE'
                      ? 'text-amber-400'
                      : 'text-slate-400'
              }`}
            >
              {analysis.confluence.atBollingerExtreme === 'LOWER_BUY' && 'Banda Roja (Compra)'}
              {analysis.confluence.atBollingerExtreme === 'UPPER_SELL' && 'Banda Verde (Venta)'}
              {analysis.confluence.atBollingerExtreme === 'MIDDLE_DEAD_ZONE' && 'Zona Muerta (Evitar)'}
              {analysis.confluence.atBollingerExtreme === 'NONE' && 'Rango normal'}
            </div>
          </div>

          <div className="p-2 rounded border border-slate-800 bg-[#0B0F17]">
            <div className="text-[11px] text-slate-500">Williams %R (14)</div>
            <div
              className={`font-mono font-medium mt-0.5 tabular-nums ${
                analysis.confluence.williamsZone === 'SOBREVENTA'
                  ? 'text-emerald-400'
                  : analysis.confluence.williamsZone === 'SOBRECOMPRA'
                    ? 'text-red-400'
                    : 'text-slate-300'
              }`}
            >
              {analysis.confluence.williamsValue !== null
                ? `${analysis.confluence.williamsValue.toFixed(1)} · ${analysis.confluence.williamsZone}`
                : 'Calculando'}
            </div>
          </div>
        </div>
      </div>

      {/* Step 5: Vela de Confirmación */}
      <div className="p-2.5 rounded border border-slate-800 bg-[#0B0F17] text-xs space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Gatillo (Cierre de Vela)</span>
          <span className="font-mono text-amber-300">
            {analysis.trigger.pattern === 'HAMMER' && 'Martillo Alcista'}
            {analysis.trigger.pattern === 'SHOOTING_STAR' && 'Estrella Fugaz'}
            {analysis.trigger.pattern === 'NONE' && 'Sin patrón'}
          </span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">{analysis.trigger.message}</p>
      </div>

      {/* Data Provenance Warning */}
      {!isRealFeed && (
        <div className="p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-200 leading-relaxed">
          Fuente {dataSource}: vista de referencia únicamente. Las señales activas están bloqueadas sobre datos simulados o desactualizados.
        </div>
      )}

      {/* Final Quant Verdict */}
      <div className={`p-3 rounded border ${isRealFeed ? verdictMeta.borderClass : 'border-amber-500/40 bg-amber-500/5'} space-y-2`}>
        <div className="flex items-center gap-2">
          {isRealFeed ? verdictMeta.icon : <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />}
          <span className={`text-xs font-semibold ${isRealFeed ? verdictMeta.textClass : 'text-amber-300'}`}>
            {isRealFeed ? verdictMeta.title : 'NO OPERAR · FEED NO REAL'}
          </span>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          {isRealFeed
            ? analysis.blockReason || analysis.verdictReason
            : 'Conecta el bridge MT5 en PC/VPS o selecciona un índice Deriv en vivo para habilitar señales operables.'}
        </p>
        {isRealFeed &&
          analysis.canOperate &&
          !analysis.blocked &&
          !symbol.isProhibited &&
          (analysis.verdict === 'COMPRA' || analysis.verdict === 'VENTA') && (
            <button
              onClick={() => onApplyTradeSetup(analysis.verdict === 'COMPRA' ? 'BUY' : 'SELL')}
              className="w-full py-2 px-3 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Preparar SL / TP (Ratio 1:2)
            </button>
          )}
      </div>
    </div>
  );
};
