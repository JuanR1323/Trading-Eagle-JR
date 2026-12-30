import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  Bell,
  BellRing,
  BrainCircuit,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FlaskConical,
  History,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { DEFAULT_SCAN_SYMBOL_IDS, MARKET_CATALOG } from '../data/markets';
import { DerivControlPanel } from './DerivControlPanel';
import { formatPrice, getCandleRemainingSeconds } from '../services/marketFeed';
import {
  BacktestReport,
  DataProvenance,
  DerivConnectionStatus,
  DerivTradeExecutionResult,
  IndicatorConfig,
  MarketCategory,
  ScanMarketResponse,
  ScanSymbolResult,
  SignalHistoryItem,
} from '../types/trading';

interface ScannerViewProps {
  config: IndicatorConfig;
  newsBlockActive: boolean;
  capitalUsd: number;
  riskPercent: 1 | 2;
  mt5Token: string | null;
  signalHistory: SignalHistoryItem[];
  onRecordSignals: (items: SignalHistoryItem[]) => void;
  onUpdateSignalOutcome: (
    id: string,
    status: 'WIN' | 'LOSS' | 'EXPIRED',
    exitPrice?: number,
    resultR?: number
  ) => void;
  onClearSignalHistory: () => void;
  onSelectSymbol: (symbolId: string) => void;
  onNotify: (title: string, detail: string, symbolId: string, symbolName: string) => void;
  onScanComplete?: (data: ScanMarketResponse) => void;
  derivStatus: DerivConnectionStatus | null;
  derivControlToken: string;
  derivConfirmation: string;
  onDerivStatusChange: (status: DerivConnectionStatus | null) => void;
  onDerivCredentialsChange: (controlToken: string, confirmation: string) => void;
}

const WATCHLIST_STORAGE_KEY = 'te_jr_scan_watchlist_v2';
const AUTO_SCAN_KEY = 'te_jr_auto_scan_prefs_v2';

function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return DEFAULT_SCAN_SYMBOL_IDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((id): id is string => typeof id === 'string');
    }
    return DEFAULT_SCAN_SYMBOL_IDS;
  } catch {
    return DEFAULT_SCAN_SYMBOL_IDS;
  }
}

function sourceStyle(src: DataProvenance): { label: string; cls: string } {
  switch (src) {
    case 'MT5_LIVE':
      return { label: 'MT5 EN VIVO', cls: 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' };
    case 'DERIV_LIVE':
      return { label: 'DERIV EN VIVO', cls: 'text-sky-300 border-sky-500/40 bg-sky-500/10' };
    case 'SIMULADO':
      return { label: 'SIMULADO (BLOQUEADO)', cls: 'text-amber-300 border-amber-500/40 bg-amber-500/10' };
    case 'STALE':
      return { label: 'DESACTUALIZADO', cls: 'text-red-300 border-red-500/40 bg-red-500/10' };
    default:
      return { label: 'SIN DATOS', cls: 'text-slate-400 border-slate-700 bg-slate-800/50' };
  }
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  config,
  newsBlockActive,
  capitalUsd,
  riskPercent,
  mt5Token,
  signalHistory,
  onRecordSignals,
  onUpdateSignalOutcome,
  onClearSignalHistory,
  onSelectSymbol,
  onNotify,
  onScanComplete,
  derivStatus,
  derivControlToken,
  derivConfirmation,
  onDerivStatusChange,
  onDerivCredentialsChange,
}) => {
  const [subView, setSubView] = useState<'scan' | 'history' | 'backtest'>('scan');
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist);
  const [configOpen, setConfigOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | MarketCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeSimulatedPreview, setIncludeSimulatedPreview] = useState(false);

  // Auto-scanner synchronized to M15 close
  const [autoScanEnabled, setAutoScanEnabled] = useState<boolean>(() => {
    try {
      const p = JSON.parse(localStorage.getItem(AUTO_SCAN_KEY) || '{}');
      return Boolean(p.enabled);
    } catch {
      return false;
    }
  });
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(() => {
    try {
      const p = JSON.parse(localStorage.getItem(AUTO_SCAN_KEY) || '{}');
      return [5, 15, 30, 60].includes(Number(p.cooldownMinutes)) ? Number(p.cooldownMinutes) : 15;
    } catch {
      return 15;
    }
  });
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [m15Clock, setM15Clock] = useState<string>(() => getCandleRemainingSeconds('M15').formatted);

  const [scanData, setScanData] = useState<ScanMarketResponse | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [derivExecutionMessage, setDerivExecutionMessage] = useState<string | null>(null);
  const [expandedSymbolId, setExpandedSymbolId] = useState<string | null>(null);

  // AI Audit of deterministic JSON (never modifies numbers)
  const [aiAuditMap, setAiAuditMap] = useState<Record<string, { text?: string; error?: string; loading?: boolean }>>({});

  // Backtesting state
  const [backtestSymbolId, setBacktestSymbolId] = useState<string>('R_75');
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestReport, setBacktestReport] = useState<BacktestReport | null>(null);

  const lastM15BucketRef = useRef<number>(Math.floor(Date.now() / 1000 / 900));
  const lastAlertBySymbolRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
  }, [watchlist]);

  useEffect(() => {
    localStorage.setItem(
      AUTO_SCAN_KEY,
      JSON.stringify({ enabled: autoScanEnabled, cooldownMinutes })
    );
  }, [autoScanEnabled, cooldownMinutes]);

  const sendBrowserNotification = useCallback((title: string, body: string) => {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      try {
        new Notification(title, {
          body,
          icon: '/pwa-192x192.png',
          tag: `te-jr-${Date.now()}`,
        });
      } catch {
        // Fallback silently on browsers requiring SW-only notifications
      }
    }
  }, []);

  const handleRequestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
    } catch {
      // ignore
    }
  };

  const handleDerivTrade = async (item: ScanSymbolResult): Promise<DerivTradeExecutionResult> => {
    if (!derivControlToken || derivConfirmation !== 'OPERAR_DEMO') {
      return { ok: false, message: 'Introduce la clave de control y OPERAR_DEMO en el panel Deriv.' };
    }
    try {
      const response = await fetch('/api/deriv/trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Deriv-Control-Token': derivControlToken },
        body: JSON.stringify({
          symbol: item.symbolId,
          direction: item.verdict === 'VENTA' ? 'PUT' : 'CALL',
          origin: 'MANUAL',
          signalKey: `${item.symbolId}:${item.m15ClosedTimeIso}:MANUAL`,
          signalCandleTime: item.m15ClosedTimeIso,
          confirmation: derivConfirmation,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Deriv rechazó la compra.');
      onDerivStatusChange(data.status);
      return { ok: true, message: `Contrato ${data.trade?.contractId} comprado por ${data.trade?.buyPrice}.` };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Error enviando la compra.' };
    }
  };

  const runMarketScan = useCallback(
    async (origin: 'MANUAL_SCAN' | 'AUTO_M15' = 'MANUAL_SCAN') => {
      if (watchlist.length === 0) {
        setScanError('Selecciona al menos 1 símbolo en la lista configurable.');
        return;
      }

      setIsScanning(true);
      setScanError(null);

      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (mt5Token) {
          headers.Authorization = `Bearer ${mt5Token}`;
        }

        const res = await fetch('/api/scanner/analyze', {
          method: 'POST',
          headers,
          cache: 'no-store',
          body: JSON.stringify({
            symbolIds: watchlist,
            capitalUsd,
            riskPercent,
            newsBlockActive,
            includeSimulatedPreview,
            config: {
              bollingerLength: config.bollingerLength,
              bollingerStdDev: config.bollingerStdDev,
              williamsPeriod: config.williamsPeriod,
              williamsOverbought: config.williamsOverbought,
              williamsOversold: config.williamsOversold,
              donchianPeriod: config.donchianPeriod,
            },
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `Error del servidor (${res.status})`);
        }

        const typed = data as ScanMarketResponse;
        setScanData(typed);
        onScanComplete?.(typed);

        // Record ONLY real actionable signals (COMPRA / VENTA on MT5_LIVE or DERIV_LIVE) into shadow history
        const nowMs = Date.now();
        const cooldownMs = cooldownMinutes * 60_000;
        const freshSignals: SignalHistoryItem[] = [];

        for (const r of typed.results) {
          if (
            (r.verdict === 'COMPRA' || r.verdict === 'VENTA') &&
            r.isLiveActionable &&
            r.entry !== null &&
            r.stopLoss !== null &&
            r.takeProfit !== null
          ) {
            const lastAlertTs = lastAlertBySymbolRef.current.get(r.symbolId) || 0;
            if (nowMs - lastAlertTs >= cooldownMs) {
              lastAlertBySymbolRef.current.set(r.symbolId, nowMs);
              freshSignals.push({
                id: `sig-${r.symbolId}-${nowMs}`,
                symbolId: r.symbolId,
                symbolName: r.symbolName,
                ticker: r.ticker,
                verdict: r.verdict,
                dataSource: r.dataSource,
                entry: r.entry,
                stopLoss: r.stopLoss,
                takeProfit: r.takeProfit,
                rrRatio: r.rrRatio || 2,
                spread: r.spread,
                h4Trend: r.h4Trend,
                h1Trend: r.h1Trend,
                confluences: r.confluencesDetected,
                closedCandleTimeIso: r.m15ClosedTimeIso,
                createdAt: nowMs,
                shadowStatus: 'PENDING',
                isShadow: true,
                origin,
              });

              const msg = `${r.verdict} @ ${r.entry} · SL ${r.stopLoss} · TP ${r.takeProfit} (${r.dataSource})`;
              onNotify(`Señal JR: ${r.ticker}`, msg, r.symbolId, r.symbolName);
              if (origin === 'AUTO_M15') {
                sendBrowserNotification(`Trading Eagle · ${r.verdict} ${r.ticker}`, msg);
              }
            }
          }
        }

        if (freshSignals.length > 0) {
          onRecordSignals(freshSignals);
        }
      } catch (err: any) {
        setScanError(err?.message || 'Error ejecutando el escaneo autónomo.');
      } finally {
        setIsScanning(false);
      }
    },
    [
      watchlist,
      mt5Token,
      capitalUsd,
      riskPercent,
      newsBlockActive,
      includeSimulatedPreview,
      config,
      cooldownMinutes,
      onNotify,
      onRecordSignals,
      onScanComplete,
      sendBrowserNotification,
    ]
  );

  // Synchronized M15 candle close ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      const clock = getCandleRemainingSeconds('M15');
      setM15Clock(clock.formatted);
      const currentBucket = Math.floor(Date.now() / 1000 / 900);
      if (currentBucket > lastM15BucketRef.current) {
        lastM15BucketRef.current = currentBucket;
        if (autoScanEnabled && !isScanning) {
          // Wait 3 seconds after candle close so exchange/broker finishes closing the M15 bar
          window.setTimeout(() => {
            runMarketScan('AUTO_M15');
          }, 3000);
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [autoScanEnabled, isScanning, runMarketScan]);

  // Run initial autonomous scan once on mount so user immediately sees real status
  useEffect(() => {
    runMarketScan('MANUAL_SCAN');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuditWithAI = async (item: ScanSymbolResult) => {
    setAiAuditMap((prev) => ({
      ...prev,
      [item.symbolId]: { loading: true },
    }));
    try {
      const res = await fetch('/api/ai/explain-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ scanResult: item }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'No se pudo auditar con IA.');
      }
      setAiAuditMap((prev) => ({
        ...prev,
        [item.symbolId]: { text: data.explanation, loading: false },
      }));
    } catch (err: any) {
      setAiAuditMap((prev) => ({
        ...prev,
        [item.symbolId]: { error: err?.message || 'Error al auditar.', loading: false },
      }));
    }
  };

  const handleRunBacktest = async () => {
    setBacktestLoading(true);
    setBacktestError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (mt5Token) headers.Authorization = `Bearer ${mt5Token}`;
      const res = await fetch('/api/scanner/backtest', {
        method: 'POST',
        headers,
        cache: 'no-store',
        body: JSON.stringify({
          symbolId: backtestSymbolId,
          config: {
            bollingerLength: config.bollingerLength,
            bollingerStdDev: config.bollingerStdDev,
            williamsPeriod: config.williamsPeriod,
            donchianPeriod: config.donchianPeriod,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'No hay datos reales suficientes para backtest.');
      }
      setBacktestReport(data as BacktestReport);
    } catch (err: any) {
      setBacktestError(err?.message || 'Error ejecutando backtesting.');
      setBacktestReport(null);
    } finally {
      setBacktestLoading(false);
    }
  };

  const filteredResults = useMemo(() => {
    const base = scanData?.results || [];
    return base.filter((r) => {
      if (categoryFilter !== 'ALL' && r.category !== categoryFilter) return false;
      if (
        searchQuery.trim() &&
        !r.symbolName.toLowerCase().includes(searchQuery.toLowerCase()) &&
        !r.ticker.toLowerCase().includes(searchQuery.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [scanData, categoryFilter, searchQuery]);

  const toggleWatchlistSymbol = (id: string) => {
    setWatchlist((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const shadowClosed = signalHistory.filter((s) => s.shadowStatus === 'WIN' || s.shadowStatus === 'LOSS');
  const shadowWins = shadowClosed.filter((s) => s.shadowStatus === 'WIN').length;
  const shadowNetR = shadowClosed.reduce((acc, s) => acc + (s.resultR || 0), 0);

  return (
    <div className="max-w-[1440px] mx-auto p-3 sm:p-6 space-y-5">
      {/* Header & Primary Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">
            Escáner Autónomo JR System · H4 / H1 / M15
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Motor numérico determinista (BB 12,2.5 · Williams %R 14 · Donchian 5 · FVG · Smash Day) sin subir capturas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => runMarketScan('MANUAL_SCAN')}
            disabled={isScanning}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-semibold text-xs sm:text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            {isScanning ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Radar className="w-4 h-4 shrink-0" />
            )}
            <span>{isScanning ? 'Escaneando mercado...' : 'Analizar mercado ahora'}</span>
          </button>

          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-xs text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <Settings2 className="w-4 h-4 text-amber-400" />
            <span>Símbolos ({watchlist.length})</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation & Auto-Scanner Controls Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center bg-[#111827] border border-slate-800 rounded-lg p-3">
        <div className="lg:col-span-5 flex items-center gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
          {(
            [
              { id: 'scan', label: 'Mercado & Top 3', icon: Radar },
              { id: 'history', label: `Historial (${signalHistory.length})`, icon: History },
              { id: 'backtest', label: 'Modo Sombra / Backtest', icon: FlaskConical },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  subView === tab.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-7 flex flex-wrap items-center justify-start lg:justify-end gap-3 text-xs">
          <div className="inline-flex items-center gap-1.5 text-slate-400 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            <span>Cierre M15: {m15Clock}</span>
          </div>

          <button
            type="button"
            onClick={() => setAutoScanEnabled((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer whitespace-nowrap ${
              autoScanEnabled
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Escáner automático: {autoScanEnabled ? 'ACTIVO' : 'OFF'}</span>
          </button>

          <select
            value={cooldownMinutes}
            onChange={(e) => setCooldownMinutes(Number(e.target.value))}
            aria-label="Intervalo mínimo entre avisos"
            className="px-2 py-1.5 rounded border border-slate-700 bg-[#0B0F17] text-slate-200 text-xs font-mono"
          >
            <option value={5}>Aviso c/5 min</option>
            <option value={15}>Aviso c/15 min</option>
            <option value={30}>Aviso c/30 min</option>
            <option value={60}>Aviso c/60 min</option>
          </select>

          {notifPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={handleRequestNotifications}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs cursor-pointer whitespace-nowrap ${
                notifPermission === 'granted'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-[#0B0F17] text-slate-300 hover:bg-slate-800'
              }`}
              title="Notificaciones del navegador"
            >
              {notifPermission === 'granted' ? (
                <BellRing className="w-3.5 h-3.5" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>{notifPermission === 'granted' ? 'Avisos ON' : 'Activar avisos'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Watchlist Configurator Panel */}
      {configOpen && (
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Lista Configurable de Símbolos ({watchlist.length})
              </h2>
              <p className="text-xs text-slate-400">
                Los activos Deriv se escanean sin MT5 vía WebSocket oficial. Weltrade requiere bridge MT5 en PC/VPS.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
            {MARKET_CATALOG.map((sym) => {
              const selected = watchlist.includes(sym.id);
              return (
                <button
                  key={sym.id}
                  type="button"
                  onClick={() => toggleWatchlistSymbol(sym.id)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded border text-left cursor-pointer transition-colors ${
                    selected
                      ? 'border-amber-500/60 bg-amber-500/10 text-amber-200'
                      : 'border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="truncate font-mono">{sym.ticker}</span>
                  {selected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {scanError && (
        <div className="p-3 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>{scanError}</span>
          <button
            type="button"
            onClick={() => runMarketScan('MANUAL_SCAN')}
            className="px-2.5 py-1 rounded border border-red-400/50 text-red-100 hover:bg-red-500/20 cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* ==================== TAB 1: SCAN & TOP 3 ==================== */}
      {subView === 'scan' && (
        <div className="space-y-5">
          <DerivControlPanel
            status={derivStatus}
            controlToken={derivControlToken}
            confirmation={derivConfirmation}
            onCredentialsChange={onDerivCredentialsChange}
            onStatusChange={onDerivStatusChange}
          />
          {derivExecutionMessage && (
            <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
              {derivExecutionMessage}
            </div>
          )}
          {/* Feed Provenance Summary Strip */}
          {scanData && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">Hora Servidor (UTC)</div>
                <div className="font-mono tabular-nums text-slate-100 font-semibold mt-0.5">
                  {new Date(scanData.serverTimeIso).toLocaleTimeString('es-ES', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">MT5 en Vivo</div>
                <div className="font-mono tabular-nums text-emerald-400 font-semibold mt-0.5">
                  {scanData.sourcesSummary.mt5LiveCount}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">Deriv Oficial Live</div>
                <div className="font-mono tabular-nums text-sky-300 font-semibold mt-0.5">
                  {scanData.sourcesSummary.derivLiveCount}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">Sin datos / Stale</div>
                <div className="font-mono tabular-nums text-slate-300 font-semibold mt-0.5">
                  {scanData.sourcesSummary.noDataCount + scanData.sourcesSummary.staleCount}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">Señales Activas</div>
                <div className="font-mono tabular-nums text-amber-300 font-semibold mt-0.5">
                  {scanData.sourcesSummary.activeSignalsCount}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-800 bg-[#111827]">
                <div className="text-[10px] text-slate-500">Riesgo Default</div>
                <div className="font-mono tabular-nums text-slate-100 font-semibold mt-0.5">
                  {riskPercent}% (${((capitalUsd * riskPercent) / 100).toFixed(2)})
                </div>
              </div>
            </div>
          )}

          {/* Top 3 Opportunities Ranking */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">
                Ranking · 3 Mejores Oportunidades Reales (Sin Datos Simulados)
              </h2>
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSimulatedPreview}
                  onChange={(e) => setIncludeSimulatedPreview(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>Vista previa SIMULADA en símbolos sin feed (señales prohibidas)</span>
              </label>
            </div>

            {!scanData && isScanning ? (
              <div className="p-8 bg-[#111827] border border-slate-800 rounded-lg text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                <span>Consultando feeds reales H4/H1/M15...</span>
              </div>
            ) : scanData && scanData.topOpportunities.length === 0 ? (
              <div className="p-6 bg-[#111827] border border-slate-800 rounded-lg text-xs text-slate-400">
                No hay activos con feed real y vigente en este momento. Conecta el bridge MT5 o verifica que los mercados de Deriv estén abiertos.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(scanData?.topOpportunities || []).map((item, idx) => {
                  const srcMeta = sourceStyle(item.dataSource);
                  const isBuy = item.verdict === 'COMPRA';
                  const isSell = item.verdict === 'VENTA';
                  const audit = aiAuditMap[item.symbolId];

                  return (
                    <div
                      key={item.symbolId}
                      className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[10px] font-mono text-amber-300">
                              #{idx + 1} · SCORE {item.score}/100
                            </div>
                            <div className="text-sm font-bold text-slate-100">{item.symbolName}</div>
                          </div>
                          <span className={`px-2 py-0.5 text-[10px] font-mono border rounded ${srcMeta.cls}`}>
                            {srcMeta.label}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs border-y border-slate-800/80 py-2">
                          <span
                            className={`inline-flex items-center gap-1 font-bold font-mono ${
                              isBuy ? 'text-emerald-400' : isSell ? 'text-red-400' : 'text-slate-300'
                            }`}
                          >
                            {isBuy && <ArrowUpRight className="w-4 h-4" />}
                            {isSell && <ArrowDownRight className="w-4 h-4" />}
                            {!isBuy && !isSell && <Ban className="w-3.5 h-3.5 text-amber-300" />}
                            <span>{item.verdict}</span>
                          </span>
                          <span className="font-mono tabular-nums text-slate-100">
                            {item.currentPrice !== null ? formatPrice(item.currentPrice, item.decimals) : '—'}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                          <div>
                            <div className="text-slate-500 font-sans text-[10px]">Entrada</div>
                            <div className="text-slate-100">
                              {item.entry !== null ? formatPrice(item.entry, item.decimals) : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 font-sans text-[10px]">SL</div>
                            <div className="text-red-400">
                              {item.stopLoss !== null ? formatPrice(item.stopLoss, item.decimals) : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 font-sans text-[10px]">TP (1:2)</div>
                            <div className="text-emerald-400">
                              {item.takeProfit !== null ? formatPrice(item.takeProfit, item.decimals) : '—'}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-400 space-y-1">
                          <div>
                            <strong className="text-slate-300">H4/H1:</strong> {item.h4Trend} / {item.h1Trend}{' '}
                            {item.h1Aligned ? '✓' : '✕'}
                          </div>
                          <div>
                            <strong className="text-slate-300">Confluencias:</strong>{' '}
                            {item.confluencesDetected.length > 0
                              ? item.confluencesDetected.join(', ')
                              : 'Ninguna'}
                          </div>
                          {item.blockReason && (
                            <div className="text-amber-200/90">
                              <strong>Motivo:</strong> {item.blockReason}
                            </div>
                          )}
                          {item.positionSize && (
                            <div className="font-mono tabular-nums text-sky-300">
                              Lotaje ({item.positionSize.specSource}): {item.positionSize.lots} lotes · Riesgo ${item.positionSize.actualRiskUsd.toFixed(2)}
                              {item.positionSize.minLotExceedsRisk ? ' (Mín. excede %)' : ''}
                            </div>
                          )}
                        </div>

                        {audit?.text && (
                          <div className="p-2.5 rounded border border-amber-500/30 bg-[#0B0F17] text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {audit.text}
                          </div>
                        )}
                        {audit?.error && (
                          <div className="text-[11px] text-red-400">{audit.error}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                        {item.dataSource === 'DERIV_LIVE' &&
                          item.isLiveActionable &&
                          (item.verdict === 'COMPRA' || item.verdict === 'VENTA') && (
                            <button
                              type="button"
                              disabled={!derivStatus?.tradingEnabled || !derivStatus.account?.isVirtual}
                              onClick={() => void handleDerivTrade(item).then((result) => setDerivExecutionMessage(result.message))}
                              className="w-full rounded bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Comprar contrato demo {item.verdict === 'COMPRA' ? 'CALL' : 'PUT'}
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => handleAuditWithAI(item)}
                          disabled={audit?.loading}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-[11px] text-amber-300 cursor-pointer disabled:opacity-60"
                        >
                          {audit?.loading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <BrainCircuit className="w-3.5 h-3.5" />
                          )}
                          <span>Auditar IA</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(item.symbolId)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-[11px] font-medium text-slate-200 cursor-pointer transition-colors"
                        >
                          <span>Terminal</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'DERIV', label: 'Deriv' },
                  { id: 'FOREX', label: 'Forex' },
                  { id: 'METALES', label: 'Oro' },
                  { id: 'CRIPTO', label: 'Cripto' },
                  { id: 'WELTRADE', label: 'Weltrade' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                    categoryFilter === cat.id
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrar símbolo..."
                className="pl-8 pr-3 py-1.5 bg-[#111827] border border-slate-800 rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {/* Full Conditions Table per Symbol */}
          <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="py-3 px-4">Activo</th>
                  <th className="py-3 px-3">Fuente</th>
                  <th className="py-3 px-3 text-right">Precio</th>
                  <th className="py-3 px-3 text-right">Spread</th>
                  <th className="py-3 px-3">H4 / H1</th>
                  <th className="py-3 px-3">Vela M15 Cerrada</th>
                  <th className="py-3 px-3 text-right">Entrada / SL / TP</th>
                  <th className="py-3 px-3">Veredicto</th>
                  <th className="py-3 px-4 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredResults.map((row) => {
                  const srcMeta = sourceStyle(row.dataSource);
                  const isExpanded = expandedSymbolId === row.symbolId;
                  return (
                    <React.Fragment key={row.symbolId}>
                      <tr className="hover:bg-slate-800/35">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-100">{row.symbolName}</div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {row.ticker} · {row.category}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-1.5 py-0.5 text-[10px] font-mono border rounded whitespace-nowrap ${srcMeta.cls}`}>
                            {srcMeta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-100">
                          {row.currentPrice !== null ? formatPrice(row.currentPrice, row.decimals) : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {row.spread !== null ? (
                            <span className={row.spread > row.maxAllowedSpread ? 'text-red-400' : 'text-slate-300'}>
                              {row.spread.toFixed(row.decimals > 2 ? 3 : 2)}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono whitespace-nowrap">
                          <span className={row.h1Aligned ? 'text-emerald-400' : 'text-slate-400'}>
                            {row.h4Trend} / {row.h1Trend}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                          {row.m15TriggerPattern === 'HAMMER'
                            ? 'Martillo Verde ✓'
                            : row.m15TriggerPattern === 'SHOOTING_STAR'
                            ? 'Estrella Roja ✓'
                            : 'Sin patrón'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {row.entry !== null && row.stopLoss !== null && row.takeProfit !== null ? (
                            <span className="text-slate-200">
                              {formatPrice(row.entry, row.decimals)} /{' '}
                              <span className="text-red-400">{formatPrice(row.stopLoss, row.decimals)}</span> /{' '}
                              <span className="text-emerald-400">{formatPrice(row.takeProfit, row.decimals)}</span>
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div
                            className={`font-mono font-bold ${
                              row.verdict === 'COMPRA'
                                ? 'text-emerald-400'
                                : row.verdict === 'VENTA'
                                ? 'text-red-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {row.verdict}
                          </div>
                          {row.blockReason && (
                            <div className="text-[10px] text-slate-500 max-w-[200px] truncate" title={row.blockReason}>
                              {row.blockReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedSymbolId(isExpanded ? null : row.symbolId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          >
                            <span>Condiciones</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#0B0F17]">
                          <td colSpan={9} className="p-4 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                              {row.conditions.map((c) => (
                                <div
                                  key={c.key}
                                  className="p-2.5 rounded border border-slate-800 bg-[#111827] text-[11px]"
                                >
                                  <div className="flex items-center justify-between gap-1 text-slate-400">
                                    <span>{c.label}</span>
                                    {c.passed ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    ) : (
                                      <Ban className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                    )}
                                  </div>
                                  <div className={`font-mono mt-1 ${c.passed ? 'text-slate-100' : 'text-red-300'}`}>
                                    {c.value}
                                  </div>
                                </div>
                              ))}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                              <span>
                                Velas recibidas: H4={row.candleCount.h4} · H1={row.candleCount.h1} · M15={row.candleCount.m15}
                                {row.m15ClosedTimeIso
                                  ? ` · Última M15 cerrada: ${new Date(row.m15ClosedTimeIso).toLocaleTimeString('es-ES')}`
                                  : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(row.symbolId)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-amber-500 text-slate-950 font-semibold cursor-pointer"
                              >
                                <span>Abrir en Terminal</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Exact Operational Matrix: Without MT5 vs Requires MT5 Bridge */}
          {scanData && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-lg border border-emerald-500/30 bg-[#111827] space-y-2">
                <div className="flex items-center gap-2 font-semibold text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Funciona SIN MT5 encendido</span>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-slate-300 leading-relaxed">
                  {scanData.capabilities.withoutMt5.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>

              <div className="p-4 rounded-lg border border-amber-500/30 bg-[#111827] space-y-2">
                <div className="flex items-center gap-2 font-semibold text-amber-300">
                  <ShieldAlert className="w-4 h-4" />
                  <span>Requiere bridge MT5 en PC / VPS</span>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-slate-300 leading-relaxed">
                  {scanData.capabilities.requiresMt5Bridge.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: SIGNAL HISTORY (SHADOW) ==================== */}
      {subView === 'history' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
              <div className="text-slate-400">Señales Sombra</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                {signalHistory.length}
              </div>
            </div>
            <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
              <div className="text-slate-400">Cerradas</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-1">
                {shadowClosed.length}
              </div>
            </div>
            <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
              <div className="text-slate-400">Win Rate Sombra</div>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-300 mt-1">
                {shadowClosed.length > 0 ? ((shadowWins / shadowClosed.length) * 100).toFixed(1) : '0.0'}%
              </div>
            </div>
            <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
              <div className="text-slate-400">Resultado Acumulado</div>
              <div
                className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                  shadowNetR >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {shadowNetR >= 0 ? '+' : ''}
                {shadowNetR.toFixed(2)} R
              </div>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
              <div className="text-xs font-semibold text-slate-200">
                Historial de Señales Autónomas (Solo Fuentes Reales)
              </div>
              {signalHistory.length > 0 && (
                <button
                  type="button"
                  onClick={onClearSignalHistory}
                  className="text-xs text-slate-400 hover:text-red-400 cursor-pointer"
                >
                  Limpiar historial
                </button>
              )}
            </div>

            {signalHistory.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Aún no se han disparado señales reales (COMPRA/VENTA sobre MT5_LIVE o DERIV_LIVE). Activa el Escáner automático para registrar señales al cierre M15.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-sans text-slate-400">
                    <th className="py-2.5 px-4">Hora</th>
                    <th className="py-2.5 px-3">Activo</th>
                    <th className="py-2.5 px-3">Fuente</th>
                    <th className="py-2.5 px-3">Señal</th>
                    <th className="py-2.5 px-3 text-right">Entrada</th>
                    <th className="py-2.5 px-3 text-right">SL</th>
                    <th className="py-2.5 px-3 text-right">TP</th>
                    <th className="py-2.5 px-3">Resultado (R)</th>
                    <th className="py-2.5 px-4 text-right">Validar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {signalHistory.map((sig) => (
                    <tr key={sig.id} className="hover:bg-slate-800/35">
                      <td className="py-2.5 px-4 font-sans text-slate-400 whitespace-nowrap">
                        {new Date(sig.createdAt).toLocaleString('es-ES', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3 font-sans text-slate-100">{sig.ticker}</td>
                      <td className="py-2.5 px-3 text-[10px] text-sky-300">{sig.dataSource}</td>
                      <td className={`py-2.5 px-3 font-bold ${sig.verdict === 'COMPRA' ? 'text-emerald-400' : 'text-red-400'}`}>
                        {sig.verdict}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-200">{sig.entry}</td>
                      <td className="py-2.5 px-3 text-right text-red-400">{sig.stopLoss}</td>
                      <td className="py-2.5 px-3 text-right text-emerald-400">{sig.takeProfit}</td>
                      <td className="py-2.5 px-3">
                        {sig.shadowStatus === 'PENDING' && <span className="text-amber-300">Pendiente</span>}
                        {sig.shadowStatus === 'WIN' && (
                          <span className="text-emerald-400 font-bold">+{sig.resultR?.toFixed(2) ?? '2.00'} R</span>
                        )}
                        {sig.shadowStatus === 'LOSS' && (
                          <span className="text-red-400 font-bold">{sig.resultR?.toFixed(2) ?? '-1.00'} R</span>
                        )}
                        {sig.shadowStatus === 'EXPIRED' && <span className="text-slate-500">Expirada</span>}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {sig.shadowStatus === 'PENDING' && (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => onUpdateSignalOutcome(sig.id, 'WIN', sig.takeProfit, sig.rrRatio || 2)}
                              className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35 cursor-pointer"
                            >
                              TP
                            </button>
                            <button
                              type="button"
                              onClick={() => onUpdateSignalOutcome(sig.id, 'LOSS', sig.stopLoss, -1)}
                              className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 hover:bg-red-500/35 cursor-pointer"
                            >
                              SL
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: SHADOW BACKTEST ==================== */}
      {subView === 'backtest' && (
        <div className="space-y-4">
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-100">
                Backtesting Determinista · Modo Sombra (Sin Lookahead)
              </div>
              <p className="text-slate-400">
                Evalúa vela por vela únicamente sobre historial OHLC real (MT5 o Deriv). Requiere ≥ 20 operaciones cerradas con esperanza positiva antes de habilitar cualquier ejecución.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={backtestSymbolId}
                onChange={(e) => setBacktestSymbolId(e.target.value)}
                className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded text-slate-100 font-mono"
              >
                {MARKET_CATALOG.filter((m) => !m.isProhibited).map((sym) => (
                  <option key={sym.id} value={sym.id}>
                    {sym.ticker} — {sym.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleRunBacktest}
                disabled={backtestLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 text-slate-950 font-semibold cursor-pointer"
              >
                {backtestLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>Ejecutar Backtest</span>
              </button>
            </div>
          </div>

          {backtestError && (
            <div className="p-3 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-200">
              {backtestError}
            </div>
          )}

          {backtestReport && (
            <div className="space-y-4">
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                  backtestReport.executionGatePassed
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                <span>
                  <strong>Gate de Ejecución:</strong> {backtestReport.executionGateMessage}
                </span>
                <span className="font-mono text-[11px] shrink-0">
                  Fuente: {backtestReport.dataSource} · {backtestReport.barsEvaluated} velas M15
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Cerradas</div>
                  <div className="text-lg font-bold text-slate-100 mt-0.5">{backtestReport.totalClosed}</div>
                </div>
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Win Rate</div>
                  <div className="text-lg font-bold text-amber-300 mt-0.5">{backtestReport.winRate}%</div>
                </div>
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Neto (R)</div>
                  <div className={`text-lg font-bold mt-0.5 ${backtestReport.netR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {backtestReport.netR >= 0 ? '+' : ''}{backtestReport.netR} R
                  </div>
                </div>
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Esperanza (R)</div>
                  <div className={`text-lg font-bold mt-0.5 ${backtestReport.expectancyR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {backtestReport.expectancyR >= 0 ? '+' : ''}{backtestReport.expectancyR} R
                  </div>
                </div>
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Max Drawdown</div>
                  <div className="text-lg font-bold text-red-400 mt-0.5">-{backtestReport.maxDrawdownR} R</div>
                </div>
                <div className="p-3.5 rounded border border-slate-800 bg-[#111827]">
                  <div className="text-[10px] font-sans text-slate-500">Profit Factor</div>
                  <div className="text-lg font-bold text-slate-100 mt-0.5">
                    {backtestReport.profitFactor !== null ? backtestReport.profitFactor : '—'}
                  </div>
                </div>
              </div>

              {backtestReport.trades.length > 0 && (
                <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] font-sans text-slate-400">
                        <th className="py-2.5 px-4">Entrada (UTC)</th>
                        <th className="py-2.5 px-3">Dir.</th>
                        <th className="py-2.5 px-3 text-right">Entrada</th>
                        <th className="py-2.5 px-3 text-right">SL</th>
                        <th className="py-2.5 px-3 text-right">TP</th>
                        <th className="py-2.5 px-3 text-right">Salida</th>
                        <th className="py-2.5 px-4 text-right">Resultado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {backtestReport.trades.map((tr) => (
                        <tr key={tr.id}>
                          <td className="py-2.5 px-4 font-sans text-slate-400">
                            {new Date(tr.entryTime * 1000).toLocaleString('es-ES', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className={`py-2.5 px-3 font-bold ${tr.direction === 'COMPRA' ? 'text-emerald-400' : 'text-red-400'}`}>
                            {tr.direction}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-200">{tr.entry}</td>
                          <td className="py-2.5 px-3 text-right text-red-400">{tr.stopLoss}</td>
                          <td className="py-2.5 px-3 text-right text-emerald-400">{tr.takeProfit}</td>
                          <td className="py-2.5 px-3 text-right text-slate-300">{tr.exitPrice}</td>
                          <td className="py-2.5 px-4 text-right font-bold">
                            {tr.outcome === 'WIN' && <span className="text-emerald-400">+{tr.resultR} R</span>}
                            {tr.outcome === 'LOSS' && <span className="text-red-400">{tr.resultR} R</span>}
                            {tr.outcome === 'OPEN' && <span className="text-amber-300">Abierta</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
