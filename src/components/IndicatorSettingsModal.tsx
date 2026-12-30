import React, { useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { DEFAULT_INDICATOR_CONFIG } from '../data/markets';
import { IndicatorConfig } from '../types/trading';

interface IndicatorSettingsModalProps {
  open: boolean;
  config: IndicatorConfig;
  onChange: (next: IndicatorConfig) => void;
  onClose: () => void;
}

type CategoryFilter = 'ALL' | 'TREND' | 'OSCILLATOR' | 'SMC';

interface CatalogItem {
  id: string;
  name: string;
  shortTag: string;
  category: Exclude<CategoryFilter, 'ALL'>;
  description: string;
  isActive: (c: IndicatorConfig) => boolean;
  toggle: (c: IndicatorConfig) => IndicatorConfig;
  renderSettings?: (c: IndicatorConfig, onChange: (n: IndicatorConfig) => void) => React.ReactNode;
}

export const IndicatorSettingsModal: React.FC<IndicatorSettingsModalProps> = ({
  open,
  config,
  onChange,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>('bollinger');

  const catalog: CatalogItem[] = useMemo(
    () => [
      {
        id: 'bollinger',
        name: 'Bandas de Bollinger (BB)',
        shortTag: `BB (${config.bollingerLength}, ${config.bollingerStdDev})`,
        category: 'TREND',
        description:
          'Detecta extremos de sobreextensión para comprar abajo o vender arriba. Estándar JR: 12 / 2.5.',
        isActive: (c) => c.showBollinger,
        toggle: (c) => ({ ...c, showBollinger: !c.showBollinger }),
        renderSettings: (c, update) => (
          <div className="space-y-3 pt-3 border-t border-slate-800/80">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Longitud</label>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={c.bollingerLength}
                  onChange={(e) =>
                    update({ ...c, bollingerLength: Math.max(5, Number(e.target.value)) })
                  }
                  className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Desviación Estándar</label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  step={0.1}
                  value={c.bollingerStdDev}
                  onChange={(e) =>
                    update({ ...c, bollingerStdDev: Math.max(1, Number(e.target.value)) })
                  }
                  className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Superior (Venta)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={c.bollingerUpperColor}
                    onChange={(e) => update({ ...c, bollingerUpperColor: e.target.value })}
                    className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-slate-300">
                    {c.bollingerUpperColor}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Central (Muerta)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={c.bollingerMiddleColor}
                    onChange={(e) => update({ ...c, bollingerMiddleColor: e.target.value })}
                    className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-slate-300">
                    {c.bollingerMiddleColor}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Inferior (Compra)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={c.bollingerLowerColor}
                    onChange={(e) => update({ ...c, bollingerLowerColor: e.target.value })}
                    className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-slate-300">
                    {c.bollingerLowerColor}
                  </span>
                </div>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'ema_fast',
        name: 'Media Móvil Exponencial Rápida (EMA)',
        shortTag: `EMA ${config.emaFastPeriod}`,
        category: 'TREND',
        description: 'Sigue el impulso de corto plazo y sirve de soporte o resistencia dinámica.',
        isActive: (c) => c.showEmaFast,
        toggle: (c) => ({ ...c, showEmaFast: !c.showEmaFast }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Periodo EMA Rápida</label>
              <input
                type="number"
                min={3}
                max={100}
                value={c.emaFastPeriod}
                onChange={(e) =>
                  update({ ...c, emaFastPeriod: Math.max(3, Number(e.target.value)) })
                }
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Color de línea</label>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="color"
                  value={c.emaFastColor}
                  onChange={(e) => update({ ...c, emaFastColor: e.target.value })}
                  className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                />
                <span className="font-mono text-slate-300">{c.emaFastColor}</span>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'ema_slow',
        name: 'Media Móvil Exponencial Lenta (EMA 50)',
        shortTag: `EMA ${config.emaSlowPeriod}`,
        category: 'TREND',
        description: 'Define la tendencia intermedia y confirma cruces alcistas o bajistas.',
        isActive: (c) => c.showEmaSlow,
        toggle: (c) => ({ ...c, showEmaSlow: !c.showEmaSlow }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Periodo EMA Lenta</label>
              <input
                type="number"
                min={10}
                max={150}
                value={c.emaSlowPeriod}
                onChange={(e) =>
                  update({ ...c, emaSlowPeriod: Math.max(10, Number(e.target.value)) })
                }
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Color de línea</label>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="color"
                  value={c.emaSlowColor}
                  onChange={(e) => update({ ...c, emaSlowColor: e.target.value })}
                  className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                />
                <span className="font-mono text-slate-300">{c.emaSlowColor}</span>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'ema_200',
        name: 'EMA Institucional (200)',
        shortTag: `EMA ${config.ema200Period}`,
        category: 'TREND',
        description: 'Referencia macro institucional para separar mercado alcista de bajista.',
        isActive: (c) => c.showEma200,
        toggle: (c) => ({ ...c, showEma200: !c.showEma200 }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Periodo</label>
              <input
                type="number"
                min={50}
                max={300}
                value={c.ema200Period}
                onChange={(e) =>
                  update({ ...c, ema200Period: Math.max(50, Number(e.target.value)) })
                }
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Color</label>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="color"
                  value={c.ema200Color}
                  onChange={(e) => update({ ...c, ema200Color: e.target.value })}
                  className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
                />
                <span className="font-mono text-slate-300">{c.ema200Color}</span>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'vwap',
        name: 'VWAP Intradía',
        shortTag: 'VWAP',
        category: 'TREND',
        description: 'Precio promedio ponderado por rango intradía. Útil como imán de equilibrio.',
        isActive: (c) => c.showVwap,
        toggle: (c) => ({ ...c, showVwap: !c.showVwap }),
        renderSettings: (c, update) => (
          <div className="pt-3 border-t border-slate-800/80 flex items-center gap-3">
            <label className="text-slate-400">Color VWAP:</label>
            <input
              type="color"
              value={c.vwapColor}
              onChange={(e) => update({ ...c, vwapColor: e.target.value })}
              className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
            />
            <span className="font-mono text-slate-300">{c.vwapColor}</span>
          </div>
        ),
      },
      {
        id: 'donchian',
        name: 'Canal de Donchian (DC)',
        shortTag: `DC (${config.donchianPeriod})`,
        category: 'SMC',
        description: 'Marca máximos y mínimos recientes para cazar barridos de liquidez y Smash Days.',
        isActive: (c) => c.showDonchian,
        toggle: (c) => ({ ...c, showDonchian: !c.showDonchian }),
        renderSettings: (c, update) => (
          <div className="pt-3 border-t border-slate-800/80 max-w-xs">
            <label className="block text-slate-400 mb-1">Periodo Donchian</label>
            <input
              type="number"
              min={3}
              max={30}
              value={c.donchianPeriod}
              onChange={(e) =>
                update({ ...c, donchianPeriod: Math.max(3, Number(e.target.value)) })
              }
              className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
            />
          </div>
        ),
      },
      {
        id: 'pivots',
        name: 'Puntos Pivote (PP · R1/R2 · S1/S2)',
        shortTag: 'Pivotes',
        category: 'SMC',
        description: 'Proyecta niveles clave de soporte y resistencia de la sesión anterior.',
        isActive: (c) => c.showPivotPoints,
        toggle: (c) => ({ ...c, showPivotPoints: !c.showPivotPoints }),
      },
      {
        id: 'fvg',
        name: 'Fair Value Gaps Automáticos (FVG)',
        shortTag: 'FVG Auto',
        category: 'SMC',
        description: 'Resalta desequilibrios institucionales no mitigados en verde (alcista) y rojo (bajista).',
        isActive: (c) => c.showAutoFVG,
        toggle: (c) => ({ ...c, showAutoFVG: !c.showAutoFVG }),
      },
      {
        id: 'smash',
        name: 'Detección Smash Day (Liquidez)',
        shortTag: 'Smash Day',
        category: 'SMC',
        description: 'Señala falsos rompimientos que barren liquidez y revierten con fuerza.',
        isActive: (c) => c.showSmashDay,
        toggle: (c) => ({ ...c, showSmashDay: !c.showSmashDay }),
      },
      {
        id: 'patterns',
        name: 'Patrones Gatillo (Martillo / Estrella Fugaz)',
        shortTag: 'Velas Gatillo',
        category: 'SMC',
        description: 'Marca automáticamente velas M (Martillo) y EF (Estrella Fugaz) sobre el gráfico.',
        isActive: (c) => c.showCandlePatterns,
        toggle: (c) => ({ ...c, showCandlePatterns: !c.showCandlePatterns }),
      },
      {
        id: 'williams',
        name: 'Williams %R (Oscilador JR)',
        shortTag: `W%R (${config.williamsPeriod})`,
        category: 'OSCILLATOR',
        description: 'Mide agotamiento de precio (-20 sobrecompra / -80 sobreventa). Estándar JR.',
        isActive: (c) => c.showWilliams,
        toggle: (c) => ({ ...c, showWilliams: !c.showWilliams }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Periodo</label>
              <input
                type="number"
                min={5}
                max={50}
                value={c.williamsPeriod}
                onChange={(e) =>
                  update({ ...c, williamsPeriod: Math.max(5, Number(e.target.value)) })
                }
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Sobrecompra</label>
              <input
                type="number"
                min={-40}
                max={-5}
                value={c.williamsOverbought}
                onChange={(e) => update({ ...c, williamsOverbought: Number(e.target.value) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Sobreventa</label>
              <input
                type="number"
                min={-95}
                max={-60}
                value={c.williamsOversold}
                onChange={(e) => update({ ...c, williamsOversold: Number(e.target.value) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
          </div>
        ),
      },
      {
        id: 'rsi',
        name: 'RSI (Índice de Fuerza Relativa)',
        shortTag: `RSI (${config.rsiPeriod})`,
        category: 'OSCILLATOR',
        description: 'Oscilador clásico de TradingView (0 a 100) para detectar divergencias y extremos.',
        isActive: (c) => c.showRsi,
        toggle: (c) => ({ ...c, showRsi: !c.showRsi }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Periodo RSI</label>
              <input
                type="number"
                min={5}
                max={50}
                value={c.rsiPeriod}
                onChange={(e) => update({ ...c, rsiPeriod: Math.max(5, Number(e.target.value)) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Sobrecompra</label>
              <input
                type="number"
                min={55}
                max={90}
                value={c.rsiOverbought}
                onChange={(e) => update({ ...c, rsiOverbought: Number(e.target.value) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Sobreventa</label>
              <input
                type="number"
                min={10}
                max={45}
                value={c.rsiOversold}
                onChange={(e) => update({ ...c, rsiOversold: Number(e.target.value) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
          </div>
        ),
      },
      {
        id: 'macd',
        name: 'MACD (Convergencia / Divergencia)',
        shortTag: `MACD (${config.macdFast},${config.macdSlow},${config.macdSignal})`,
        category: 'OSCILLATOR',
        description: 'Muestra momentum, cruces de señal y fuerza de tendencia con histograma verde/rojo.',
        isActive: (c) => c.showMacd,
        toggle: (c) => ({ ...c, showMacd: !c.showMacd }),
        renderSettings: (c, update) => (
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-800/80">
            <div>
              <label className="block text-slate-400 mb-1">Rápida</label>
              <input
                type="number"
                min={4}
                max={30}
                value={c.macdFast}
                onChange={(e) => update({ ...c, macdFast: Math.max(4, Number(e.target.value)) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Lenta</label>
              <input
                type="number"
                min={10}
                max={60}
                value={c.macdSlow}
                onChange={(e) => update({ ...c, macdSlow: Math.max(10, Number(e.target.value)) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Señal</label>
              <input
                type="number"
                min={3}
                max={20}
                value={c.macdSignal}
                onChange={(e) => update({ ...c, macdSignal: Math.max(3, Number(e.target.value)) })}
                className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
              />
            </div>
          </div>
        ),
      },
      {
        id: 'atr',
        name: 'ATR (Rango Verdadero Promedio)',
        shortTag: `ATR (${config.atrPeriod})`,
        category: 'OSCILLATOR',
        description: 'Mide la volatilidad actual por vela para ubicar tu Stop Loss sin que te saque el ruido.',
        isActive: (c) => c.showAtr,
        toggle: (c) => ({ ...c, showAtr: !c.showAtr }),
        renderSettings: (c, update) => (
          <div className="pt-3 border-t border-slate-800/80 max-w-xs">
            <label className="block text-slate-400 mb-1">Periodo ATR</label>
            <input
              type="number"
              min={5}
              max={50}
              value={c.atrPeriod}
              onChange={(e) => update({ ...c, atrPeriod: Math.max(5, Number(e.target.value)) })}
              className="w-full px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono tabular-nums text-slate-100"
            />
          </div>
        ),
      },
    ],
    [config]
  );

  if (!open) return null;

  const activeCount = catalog.filter((item) => item.isActive(config)).length;

  const filtered = catalog.filter((item) => {
    if (category !== 'ALL' && item.category !== category) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      item.shortTag.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
    );
  });

  const applyPreset = (preset: 'jr' | 'scalp' | 'institutional') => {
    if (preset === 'jr') {
      onChange({ ...DEFAULT_INDICATOR_CONFIG, chartStyle: config.chartStyle });
    } else if (preset === 'scalp') {
      onChange({
        ...DEFAULT_INDICATOR_CONFIG,
        chartStyle: config.chartStyle,
        showEmaFast: true,
        emaFastPeriod: 20,
        showEmaSlow: true,
        emaSlowPeriod: 50,
        showRsi: true,
        showAtr: true,
      });
    } else {
      onChange({
        ...DEFAULT_INDICATOR_CONFIG,
        chartStyle: config.chartStyle,
        showEmaFast: true,
        showEmaSlow: true,
        showEma200: true,
        showVwap: true,
        showPivotPoints: true,
        showMacd: true,
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4">
      <div className="w-full max-w-2xl bg-[#111827] border border-slate-800 rounded-lg overflow-hidden shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Indicadores y Estrategias del Gráfico
              </h3>
              <p className="text-xs text-slate-400 tabular-nums">
                {activeCount} activos ahora · Estilo TradingView + Manual JR
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search + Presets + Category Filter */}
        <div className="px-5 py-3 bg-[#0B0F17] border-b border-slate-800 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar indicador (ej. EMA, RSI, MACD, Bollinger, Pivotes, ATR...)"
              className="w-full pl-9 pr-3 py-2 bg-[#111827] border border-slate-800 rounded text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Category tabs */}
            <div className="flex items-center gap-1 p-0.5 bg-[#111827] border border-slate-800 rounded">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'TREND', label: 'Tendencia / Medias' },
                  { id: 'OSCILLATOR', label: 'Osciladores' },
                  { id: 'SMC', label: 'SMC / JR' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setCategory(tab.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    category === tab.id
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-500">Plantillas:</span>
              <button
                onClick={() => applyPreset('jr')}
                className="px-2 py-1 rounded border border-slate-700 text-slate-300 hover:text-amber-300 hover:border-amber-500/40 cursor-pointer whitespace-nowrap"
              >
                Manual JR
              </button>
              <button
                onClick={() => applyPreset('scalp')}
                className="px-2 py-1 rounded border border-slate-700 text-slate-300 hover:text-amber-300 hover:border-amber-500/40 cursor-pointer whitespace-nowrap"
              >
                Oro / Scalping
              </button>
              <button
                onClick={() => applyPreset('institutional')}
                className="px-2 py-1 rounded border border-slate-700 text-slate-300 hover:text-amber-300 hover:border-amber-500/40 cursor-pointer whitespace-nowrap"
              >
                Institucional
              </button>
            </div>
          </div>
        </div>

        {/* Indicator Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80 px-5 py-2 text-xs">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-slate-400">
              No se encontraron indicadores para "{search}".
            </div>
          ) : (
            filtered.map((item) => {
              const active = item.isActive(config);
              const isExpanded = expandedId === item.id;
              return (
                <div key={item.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Activity
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-amber-400' : 'text-slate-500'
                          }`}
                        />
                        <span className="text-sm font-semibold text-slate-100 truncate">
                          {item.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          {item.shortTag}
                        </span>
                      </div>
                      <p className="text-slate-400 mt-1 leading-relaxed">{item.description}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.renderSettings && (
                        <button
                          onClick={() => setExpandedId(isExpanded ? null : item.id)}
                          className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                          title="Configurar parámetros"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        onClick={() => onChange(item.toggle(config))}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25'
                            : 'bg-[#0B0F17] text-slate-200 border border-slate-700 hover:border-amber-500/50 hover:text-amber-300'
                        }`}
                      >
                        {active ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Activo</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Agregar</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && item.renderSettings && item.renderSettings(config, onChange)}
                </div>
              );
            })
          )}

          {/* Candle Clock Toggle Row */}
          <div className="py-3 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Reloj de Cierre de Vela en Vivo
              </div>
              <div className="text-slate-400">
                Muestra la cuenta regresiva en el eje derecho para no entrar antes del cierre.
              </div>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.showCandleClock}
                onChange={(e) => onChange({ ...config, showCandleClock: e.target.checked })}
                className="accent-amber-500 w-4 h-4"
              />
              <span className="text-slate-300 font-medium">Visible</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 bg-[#0B0F17] border-t border-slate-800">
          <button
            onClick={() => onChange(DEFAULT_INDICATOR_CONFIG)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 text-xs text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restaurar Manual JR</span>
          </button>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Sparkles className="w-3 h-3 text-amber-400" />
              Los cambios se guardan automáticamente
            </span>
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Listo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
