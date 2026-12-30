import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BrainCircuit,
  CandlestickChart,
  Home,
  MonitorSmartphone,
  Radar,
  Sliders,
  X,
} from 'lucide-react';
import { AIChartAnalyzer } from './components/AIChartAnalyzer';
import { AlertsDrawer } from './components/AlertsDrawer';
import { MT5BridgeView, MT5SnapshotState, MT5SymbolSummary } from './components/MT5BridgeView';
import { CoverPageView } from './components/CoverPageView';
import { IndicatorSettingsModal } from './components/IndicatorSettingsModal';
import { JournalView } from './components/JournalView';
import { ManualView } from './components/ManualView';
import { QuantChart } from './components/QuantChart';
import { RiskCalculator } from './components/RiskCalculator';
import { ScannerView } from './components/ScannerView';
import { TopDownFunnel } from './components/TopDownFunnel';
import { DEFAULT_INDICATOR_CONFIG, MARKET_CATALOG } from './data/markets';
import {
  formatPrice,
  getCandleRemainingSeconds,
  MultiTimeframeState,
  QuantMarketFeed,
} from './services/marketFeed';
import {
  ChartDrawing,
  CustomPriceAlert,
  DataProvenance,
  DerivConnectionStatus,
  DrawingTool,
  IndicatorConfig,
  JournalEntry,
  QuantAlert,
  SignalHistoryItem,
  Timeframe,
} from './types/trading';
import { computeTopDownAnalysis } from './utils/quantIndicators';
import { playQuantChime } from './utils/soundAlert';
import { useOnlineStatus } from './hooks/useOnlineStatus';

type AppTab = 'cover' | 'ai' | 'terminal' | 'mt5' | 'manual';
type TerminalSubView = 'chart' | 'scanner' | 'journal';

const STORAGE_KEYS = {
  config: 'te_jr_indicator_config_v1',
  drawings: 'te_jr_drawings_v1',
  priceAlerts: 'te_jr_price_alerts_v1',
  journal: 'te_jr_journal_v1',
  signalHistory: 'te_jr_signal_history_v1',
};

function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('cover');
  const [terminalSubView, setTerminalSubView] = useState<TerminalSubView>('chart');
  const [selectedSymbolId, setSelectedSymbolId] = useState<string>('frxXAUUSD');
  const [timeframe, setTimeframe] = useState<Timeframe>('M15');
  const [indicatorConfig, setIndicatorConfig] = useState<IndicatorConfig>(() => ({
    ...DEFAULT_INDICATOR_CONFIG,
    ...loadJSON<Partial<IndicatorConfig>>(STORAGE_KEYS.config, {}),
  }));
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadJSON(STORAGE_KEYS.drawings, [])
  );
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [newsBlockActive, setNewsBlockActive] = useState<boolean>(false);
  const [chartExpanded, setChartExpanded] = useState<boolean>(false);

  // MT5 Bearer token is kept ONLY in React memory (never localStorage or URL query strings)
  const [mt5Token, setMt5Token] = useState<string>('');
  const [mt5Snapshot, setMt5Snapshot] = useState<MT5SnapshotState | null>(null);
  const [mt5Symbols, setMt5Symbols] = useState<MT5SymbolSummary[]>([]);
  const [derivStatus, setDerivStatus] = useState<DerivConnectionStatus | null>(null);
  const [derivControlToken, setDerivControlToken] = useState('');
  const [derivConfirmation, setDerivConfirmation] = useState('');
  const [defaultRiskPercent, setDefaultRiskPercent] = useState<1 | 2>(1);

  const [marketData, setMarketData] = useState<MultiTimeframeState>({
    h4: [],
    h1: [],
    m15: [],
    source: 'fallback_sim',
    liveSpread: 0,
  });

  const [candleClock, setCandleClock] = useState<string>(() =>
    getCandleRemainingSeconds('M15').formatted
  );

  const [indicatorModalOpen, setIndicatorModalOpen] = useState(false);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [alerts, setAlerts] = useState<QuantAlert[]>([]);
  const [activeToast, setActiveToast] = useState<QuantAlert | null>(null);
  const [priceAlerts, setPriceAlerts] = useState<CustomPriceAlert[]>(() =>
    loadJSON(STORAGE_KEYS.priceAlerts, [])
  );
  const [journal, setJournal] = useState<JournalEntry[]>(() =>
    loadJSON(STORAGE_KEYS.journal, [])
  );
  const [signalHistory, setSignalHistory] = useState<SignalHistoryItem[]>(() =>
    loadJSON(STORAGE_KEYS.signalHistory, [])
  );
  const [revengeBypass, setRevengeBypass] = useState(false);

  const [riskPreview, setRiskPreview] = useState<{ entry: number; sl: number; tp: number } | null>(
    null
  );
  const [setupDirectionRequest, setSetupDirectionRequest] = useState<{
    direction: 'BUY' | 'SELL';
    nonce: number;
  } | null>(null);

  const [logoError, setLogoError] = useState(false);

  const feedRef = useRef<QuantMarketFeed | null>(null);
  const lastAlertSignatureRef = useRef<string>('');

  const selectedSymbol = useMemo(
    () => MARKET_CATALOG.find((m) => m.id === selectedSymbolId) || MARKET_CATALOG[0],
    [selectedSymbolId]
  );

  const syncedCapitalUsd = useMemo(() => {
    if (mt5Snapshot && mt5Snapshot.balance > 0) return mt5Snapshot.balance;
    return 5;
  }, [mt5Snapshot]);

  const mt5ConnectedLabel = useMemo(() => {
    if (mt5Snapshot) return `${mt5Snapshot.symbol || 'MT5'} ($${mt5Snapshot.balance.toFixed(2)})`;
    return null;
  }, [mt5Snapshot]);

  const currentDataSource: DataProvenance = useMemo(() => {
    if (marketData.source === 'mt5_live') return 'MT5_LIVE';
    if (marketData.source === 'deriv_ws') return 'DERIV_LIVE';
    return 'SIMULADO';
  }, [marketData.source]);

  const isRealFeed = currentDataSource === 'MT5_LIVE' || currentDataSource === 'DERIV_LIVE';

  const matchedBrokerSpec = useMemo(() => {
    const tickerNorm = selectedSymbol.ticker.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const idNorm = selectedSymbol.id.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const found = mt5Symbols.find((s) => {
      if (s.stale) return false;
      const symNorm = s.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return symNorm === tickerNorm || symNorm === idNorm || symNorm.includes(tickerNorm);
    });
    if (!found) return undefined;
    return {
      tickValue: found.tickValue,
      tickSize: found.tickSize,
      contractSize: found.contractSize,
      minLot: found.minLot,
      lotStep: found.lotStep,
    };
  }, [mt5Symbols, selectedSymbol]);

  // Persist user settings
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(indicatorConfig));
  }, [indicatorConfig]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.drawings, JSON.stringify(drawings));
  }, [drawings]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.priceAlerts, JSON.stringify(priceAlerts));
  }, [priceAlerts]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.journal, JSON.stringify(journal));
  }, [journal]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.signalHistory, JSON.stringify(signalHistory.slice(0, 200)));
  }, [signalHistory]);

  // Connect live market feed
  useEffect(() => {
    if (!feedRef.current) {
      feedRef.current = new QuantMarketFeed();
    }
    const feed = feedRef.current;
    const unsub = feed.subscribe((state) => {
      setMarketData(state);
    });
    feed.connect(selectedSymbol, timeframe);

    return () => {
      unsub();
      feed.cleanup();
    };
  }, [selectedSymbol, timeframe]);

  // Update Reloj de Vela countdown
  useEffect(() => {
    setCandleClock(getCandleRemainingSeconds(timeframe).formatted);
    const id = window.setInterval(() => {
      setCandleClock(getCandleRemainingSeconds(timeframe).formatted);
    }, 500);
    return () => clearInterval(id);
  }, [timeframe]);

  const activeCandles = useMemo(() => {
    if (timeframe === 'H4') return marketData.h4;
    if (timeframe === 'H1') return marketData.h1;
    return marketData.m15;
  }, [marketData, timeframe]);

  const latestCandle = activeCandles[activeCandles.length - 1];
  const livePrice = latestCandle?.close ?? selectedSymbol.basePrice;

  const topDownAnalysis = useMemo(
    () =>
      computeTopDownAnalysis(
        selectedSymbol,
        marketData.h4,
        marketData.h1,
        marketData.m15,
        indicatorConfig,
        marketData.liveSpread || selectedSymbol.typicalSpread,
        newsBlockActive
      ),
    [selectedSymbol, marketData, indicatorConfig, newsBlockActive]
  );

  const triggerAlert = useCallback(
    (newAlert: Omit<QuantAlert, 'id' | 'timestamp' | 'read'>) => {
      const full: QuantAlert = {
        ...newAlert,
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        read: false,
      };
      setAlerts((prev) => [full, ...prev].slice(0, 40));
      setActiveToast(full);
      if (soundEnabled) {
        playQuantChime(full.severity);
      }
      window.setTimeout(() => {
        setActiveToast((cur) => (cur?.id === full.id ? null : cur));
      }, 6000);
    },
    [soundEnabled]
  );

  // Real-time Signal & Price Alert Scanner
  useEffect(() => {
    if (!latestCandle) return;

    setPriceAlerts((prev) => {
      let changed = false;
      const updated = prev.map((pa) => {
        if (pa.triggered || pa.symbolId !== selectedSymbol.id) return pa;
        const hit =
          (pa.condition === 'ABOVE' && livePrice >= pa.targetPrice) ||
          (pa.condition === 'BELOW' && livePrice <= pa.targetPrice);
        if (hit) {
          changed = true;
          triggerAlert({
            symbolId: selectedSymbol.id,
            symbolName: selectedSymbol.name,
            severity: 'price',
            title: `Nivel Alcanzado (${selectedSymbol.ticker})`,
            detail: `${pa.note} · Precio cruzó ${pa.targetPrice}`,
            timeframe,
          });
          return { ...pa, triggered: true };
        }
        return pa;
      });
      return changed ? updated : prev;
    });

    // Single-source-of-truth coherence: never emit active BUY/SELL alerts on simulated/stale/blocked feeds
    const sigKey = `${selectedSymbol.id}-${currentDataSource}-${topDownAnalysis.verdict}-${topDownAnalysis.blocked}-${topDownAnalysis.confluence.williamsZone}-${topDownAnalysis.confluence.atBollingerExtreme}`;
    if (sigKey !== lastAlertSignatureRef.current) {
      lastAlertSignatureRef.current = sigKey;
      if (
        isRealFeed &&
        !topDownAnalysis.blocked &&
        topDownAnalysis.canOperate &&
        (topDownAnalysis.verdict === 'COMPRA' || topDownAnalysis.verdict === 'VENTA')
      ) {
        triggerAlert({
          symbolId: selectedSymbol.id,
          symbolName: selectedSymbol.name,
          severity: 'signal',
          title: `Gatillo JR: ${topDownAnalysis.verdict} (${selectedSymbol.ticker})`,
          detail: topDownAnalysis.verdictReason,
          timeframe: 'M15',
        });
      } else if (
        isRealFeed &&
        !selectedSymbol.isProhibited &&
        !topDownAnalysis.blocked &&
        topDownAnalysis.h1Aligned &&
        (topDownAnalysis.confluence.atBollingerExtreme === 'LOWER_BUY' ||
          topDownAnalysis.confluence.atBollingerExtreme === 'UPPER_SELL')
      ) {
        triggerAlert({
          symbolId: selectedSymbol.id,
          symbolName: selectedSymbol.name,
          severity: 'warning',
          title: `Zona Extrema Bollinger (${selectedSymbol.ticker})`,
          detail: `Embudo H4/H1 alineado (${topDownAnalysis.h4Trend}). Esperar cierre de vela para gatillo.`,
          timeframe: 'M15',
        });
      }
    }
  }, [
    latestCandle,
    livePrice,
    selectedSymbol,
    timeframe,
    topDownAnalysis,
    currentDataSource,
    isRealFeed,
    triggerAlert,
  ]);

  const symbolDrawings = useMemo(
    () => drawings.filter((d) => d.symbolId === selectedSymbol.id),
    [drawings, selectedSymbol.id]
  );

  const handleAddDrawing = useCallback((d: ChartDrawing) => {
    setDrawings((prev) => [...prev, d]);
  }, []);

  const handleUndoDrawing = useCallback(() => {
    setDrawings((prev) => {
      const idx = [...prev].reverse().findIndex((d) => d.symbolId === selectedSymbol.id);
      if (idx === -1) return prev;
      const removeIdx = prev.length - 1 - idx;
      return prev.filter((_, i) => i !== removeIdx);
    });
  }, [selectedSymbol.id]);

  const handleClearDrawings = useCallback(() => {
    setDrawings((prev) => prev.filter((d) => d.symbolId !== selectedSymbol.id));
  }, [selectedSymbol.id]);

  const consecutiveLosses = useMemo(() => {
    let count = 0;
    for (const item of journal) {
      if (item.outcome === 'LOSS') count++;
      else if (item.outcome === 'WIN') break;
    }
    return count;
  }, [journal]);

  const handleLogTrade = useCallback((entry: Omit<JournalEntry, 'id' | 'createdAt'>) => {
    const newEntry: JournalEntry = {
      ...entry,
      id: `tr-${Date.now()}`,
      createdAt: Date.now(),
    };
    setJournal((prev) => [newEntry, ...prev]);
  }, []);

  const handleUpdateOutcome = useCallback(
    (
      id: string,
      outcome: 'WIN' | 'LOSS' | 'CANCELLED',
      actualExitPrice?: number,
      actualResultR?: number
    ) => {
      setJournal((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          if (outcome === 'CANCELLED') {
            return {
              ...item,
              outcome,
              pnlUsd: 0,
              actualExitPrice,
              actualResultR: 0,
              closedAt: Date.now(),
            };
          }
          const resolvedR =
            typeof actualResultR === 'number'
              ? actualResultR
              : outcome === 'WIN'
                ? item.rrRatio
                : -1;
          const pnlUsd = Number((item.riskUsd * resolvedR).toFixed(2));
          return {
            ...item,
            outcome,
            pnlUsd,
            actualExitPrice,
            actualResultR: resolvedR,
            closedAt: Date.now(),
          };
        })
      );
      setRevengeBypass(false);
    },
    []
  );

  const handleRecordSignals = useCallback((items: SignalHistoryItem[]) => {
    if (!items.length) return;
    setSignalHistory((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const fresh = items.filter((it) => !existingIds.has(it.id));
      if (!fresh.length) return prev;
      return [...fresh, ...prev].slice(0, 200);
    });
  }, []);

  const handleUpdateSignalOutcome = useCallback(
    (
      id: string,
      status: 'WIN' | 'LOSS' | 'EXPIRED',
      exitPrice?: number,
      resultR?: number
    ) => {
      setSignalHistory((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                shadowStatus: status,
                exitPrice,
                resultR,
                resolvedAt: Date.now(),
              }
            : item
        )
      );
    },
    []
  );

  const handleClearSignalHistory = useCallback(() => {
    setSignalHistory([]);
  }, []);

  const handleScannerNotify = useCallback(
    (title: string, detail: string, symbolId: string, symbolName: string) => {
      triggerAlert({
        symbolId,
        symbolName,
        severity: 'signal',
        title,
        detail,
        timeframe: 'M15',
      });
    },
    [triggerAlert]
  );

  const unreadCount = useMemo(() => alerts.filter((a) => !a.read).length, [alerts]);

  const groupedMarkets = useMemo(() => {
    return [
      { label: 'Mercado Real · Forex', items: MARKET_CATALOG.filter((m) => m.category === 'FOREX') },
      { label: 'Mercado Real · Metales', items: MARKET_CATALOG.filter((m) => m.category === 'METALES') },
      { label: 'Mercado Real · Cripto', items: MARKET_CATALOG.filter((m) => m.category === 'CRIPTO') },
      { label: 'Deriv · Índices Sintéticos', items: MARKET_CATALOG.filter((m) => m.category === 'DERIV') },
      { label: 'Weltrade · Índices Sintéticos', items: MARKET_CATALOG.filter((m) => m.category === 'WELTRADE') },
    ];
  }, []);

  const feedLabel =
    currentDataSource === 'MT5_LIVE'
      ? 'MT5 En Vivo'
      : currentDataSource === 'DERIV_LIVE'
        ? 'Deriv WS En Vivo'
        : 'SIMULADO (Señales bloqueadas)';

  const marketSessionLabel = useMemo(() => {
    if (
      selectedSymbol.category === 'DERIV' ||
      selectedSymbol.category === 'WELTRADE' ||
      selectedSymbol.category === 'CRIPTO'
    ) {
      return 'Mercado 24/7';
    }
    const utcHour = new Date().getUTCHours();
    if (utcHour >= 13 && utcHour < 16) return 'Solapamiento LON/NY (Alta Liquidez)';
    if (utcHour >= 7 && utcHour < 13) return 'Sesión Londres';
    if (utcHour >= 16 && utcHour < 21) return 'Sesión Nueva York';
    return 'Sesión Asia / Tokio';
  }, [selectedSymbol.category]);

  const activeIndicatorCount = useMemo(() => {
    const flags = [
      indicatorConfig.showBollinger,
      indicatorConfig.showDonchian,
      indicatorConfig.showEmaFast,
      indicatorConfig.showEmaSlow,
      indicatorConfig.showEma200,
      indicatorConfig.showVwap,
      indicatorConfig.showPivotPoints,
      indicatorConfig.showAutoFVG,
      indicatorConfig.showSmashDay,
      indicatorConfig.showCandlePatterns,
      indicatorConfig.showWilliams,
      indicatorConfig.showRsi,
      indicatorConfig.showMacd,
      indicatorConfig.showAtr,
    ];
    return flags.filter(Boolean).length;
  }, [indicatorConfig]);

  const handleOpenTerminalByText = (assetQuery: string) => {
    const q = assetQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const found = MARKET_CATALOG.find(
      (m) =>
        m.ticker.toUpperCase().includes(q) ||
        q.includes(m.ticker.toUpperCase()) ||
        m.name.toUpperCase().includes(q)
    );
    if (found) setSelectedSymbolId(found.id);
    setActiveTab('terminal');
    setTerminalSubView('chart');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100 pb-20 md:pb-0">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-b border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Brand Mark */}
        <button
          onClick={() => setActiveTab('cover')}
          className="flex items-center gap-2.5 text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {!logoError ? (
            <img
              src="/pwa-192x192.png"
              alt="Trading Eagle"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="w-8 h-8 rounded-full object-cover border border-amber-500/50"
            />
          ) : (
            <span className="w-7 h-7 rounded-full bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-xs font-bold text-amber-300">
              TE
            </span>
          )}
          <span className="font-display">Trading Eagle</span>
        </button>

        {/* Zone 2: Desktop Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-5 lg:gap-7 overflow-x-auto">
          {(
            [
              { id: 'cover', label: 'Portada' },
              { id: 'scanner', label: 'Escáner' },
              { id: 'terminal', label: 'Terminal' },
              { id: 'ai', label: 'IA Capturas' },
              { id: 'mt5', label: 'MT5 en Vivo' },
              { id: 'manual', label: 'Manual JR' },
            ] as const
          ).map((tab) => {
            const isActive =
              tab.id === 'scanner'
                ? activeTab === 'terminal' && terminalSubView === 'scanner'
                : tab.id === 'terminal'
                  ? activeTab === 'terminal' && terminalSubView !== 'scanner'
                  : activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  if (tab.id === 'scanner') {
                    setActiveTab('terminal');
                    setTerminalSubView('scanner');
                  } else if (tab.id === 'terminal') {
                    setActiveTab('terminal');
                    setTerminalSubView('chart');
                  } else {
                    setActiveTab(tab.id);
                  }
                }}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 pb-0.5 border-b-2 cursor-pointer ${
                  isActive
                    ? 'text-amber-300 border-amber-400'
                    : 'text-slate-400 hover:text-slate-100 border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="shrink-0">
          <button
            onClick={() => {
              setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
              setAlertsDrawerOpen(true);
            }}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Alertas{unreadCount > 0 ? ` (${unreadCount})` : ''}</span>
          </button>
        </div>
      </header>

      {/* Cover Page (Portada) */}
      {activeTab === 'cover' && (
        <main className="flex-1">
          <CoverPageView
            onNavigate={(dest) => {
              setActiveTab(dest);
              if (dest === 'terminal') setTerminalSubView('chart');
            }}
            mt5ConnectedLabel={mt5ConnectedLabel}
          />
        </main>
      )}

      {/* AI Vision Screenshot Analyzer */}
      {activeTab === 'ai' && (
        <main className="flex-1">
          <AIChartAnalyzer
            defaultCapitalUsd={syncedCapitalUsd}
            onOpenTerminalSymbol={handleOpenTerminalByText}
          />
        </main>
      )}

      {/* Terminal Workspace (Chart + Scanner + Journal sub-views) */}
      {activeTab === 'terminal' && (
        <main className="flex-1 max-w-[1600px] w-full mx-auto p-3 sm:p-4 flex flex-col gap-3">
          {/* Workspace Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[#111827] border border-slate-800 rounded-lg">
            <div className="flex flex-wrap items-center gap-3">
              {/* Terminal Mode Segmented Switch */}
              <div className="flex items-center gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
                {(
                  [
                    { id: 'chart', label: 'Gráfico' },
                    { id: 'scanner', label: 'Escáner' },
                    { id: 'journal', label: 'Diario' },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    onClick={() => setTerminalSubView(sub.id)}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      terminalSubView === sub.id
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              {terminalSubView === 'chart' && (
                <>
                  {/* Symbol Picker */}
                  <select
                    value={selectedSymbolId}
                    onChange={(e) => setSelectedSymbolId(e.target.value)}
                    aria-label="Seleccionar mercado"
                    className="px-3 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-xs font-semibold text-slate-100 focus:outline-none focus:border-amber-500 cursor-pointer"
                  >
                    {groupedMarkets.map((grp) => (
                      <optgroup key={grp.label} label={grp.label}>
                        {grp.items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} {item.isProhibited ? '— [PROHIBIDO]' : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>

                  {/* Timeframe Switcher */}
                  <div className="flex items-center gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
                    {(['H4', 'H1', 'M15'] as Timeframe[]).map((tf) => (
                      <button
                        key={tf}
                        onClick={() => setTimeframe(tf)}
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          timeframe === tf
                            ? 'bg-slate-800 text-amber-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>

                  {/* Unboxed Metadata Readout */}
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono tabular-nums text-sm font-bold text-slate-100">
                      {formatPrice(livePrice, selectedSymbol.decimals)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedSymbol.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className={isRealFeed ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                      {feedLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Spread {(marketData.liveSpread || selectedSymbol.typicalSpread).toFixed(2)}
                    </span>
                    <span aria-hidden="true" className="hidden xl:inline">·</span>
                    <span className="hidden xl:inline text-slate-300">{marketSessionLabel}</span>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {mt5ConnectedLabel && (
                <button
                  onClick={() => setActiveTab('mt5')}
                  className="text-xs font-mono text-emerald-400 hover:text-emerald-300 cursor-pointer whitespace-nowrap"
                >
                  {mt5ConnectedLabel}
                </button>
              )}
              <button
                onClick={() => setIndicatorModalOpen(true)}
                className="flex items-center gap-2 px-3 py-1.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 hover:border-amber-500/40 text-xs font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                <span className="tabular-nums">Indicadores ({activeIndicatorCount})</span>
              </button>
            </div>
          </div>

          {terminalSubView === 'chart' && (
            <>
              {/* Quick-Access Bar for User's Deriv & Weltrade Watchlist */}
              <div className="flex items-center gap-1.5 overflow-x-auto px-2 py-1.5 bg-[#111827] border border-slate-800 rounded-lg text-xs">
                <span className="text-[11px] font-medium text-slate-500 px-1.5 whitespace-nowrap shrink-0">
                  Deriv:
                </span>
                {['R_25', 'stpRNG', 'R_75', 'R_50', 'R_10', 'R_100'].map((id) => {
                  const m = MARKET_CATALOG.find((x) => x.id === id);
                  if (!m) return null;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setSelectedSymbolId(m.id)}
                      className={`px-2.5 py-1 rounded font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedSymbolId === m.id
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-[#0B0F17] text-slate-300 hover:text-white border border-slate-800'
                      }`}
                    >
                      {m.ticker}
                    </button>
                  );
                })}
                <div className="h-4 w-px bg-slate-800 mx-1 shrink-0" />
                <span className="text-[11px] font-medium text-slate-500 px-1.5 whitespace-nowrap shrink-0">
                  Weltrade:
                </span>
                {['WT_FX_VOL20', 'WT_FX_VOL40', 'WT_FX_VOL60', 'WT_FX_VOL99'].map((id) => {
                  const m = MARKET_CATALOG.find((x) => x.id === id);
                  if (!m) return null;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setSelectedSymbolId(m.id)}
                      className={`px-2.5 py-1 rounded font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedSymbolId === m.id
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-[#0B0F17] text-slate-300 hover:text-white border border-slate-800'
                      }`}
                    >
                      {m.ticker}
                    </button>
                  );
                })}
                <div className="h-4 w-px bg-slate-800 mx-1 shrink-0" />
                <button
                  onClick={() => setSelectedSymbolId('frxXAUUSD')}
                  className={`px-2.5 py-1 rounded font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedSymbolId === 'frxXAUUSD'
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-[#0B0F17] text-slate-300 hover:text-white border border-slate-800'
                  }`}
                >
                  XAUUSD
                </button>
              </div>

              <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                <div
                  className={
                    chartExpanded
                      ? 'lg:col-span-12 min-h-[640px] lg:min-h-[760px]'
                      : 'lg:col-span-8 xl:col-span-9 min-h-[560px] lg:min-h-[680px]'
                  }
                >
                  <QuantChart
                    symbol={selectedSymbol}
                    timeframe={timeframe}
                    candles={activeCandles}
                    config={indicatorConfig}
                    drawings={symbolDrawings}
                    activeTool={activeTool}
                    onSelectTool={setActiveTool}
                    onAddDrawing={handleAddDrawing}
                    onUndoDrawing={handleUndoDrawing}
                    onClearDrawings={handleClearDrawings}
                    riskPreview={riskPreview}
                    onOpenIndicators={() => setIndicatorModalOpen(true)}
                    onUpdateConfig={(patch) =>
                      setIndicatorConfig((prev) => ({ ...prev, ...patch }))
                    }
                    isExpanded={chartExpanded}
                    onToggleExpand={() => setChartExpanded((v) => !v)}
                    onQuickPriceAlert={(targetPrice) => {
                      const condition = targetPrice >= livePrice ? 'ABOVE' : 'BELOW';
                      setPriceAlerts((prev) => [
                        {
                          id: `pa-${Date.now()}`,
                          symbolId: selectedSymbol.id,
                          symbolName: selectedSymbol.name,
                          targetPrice,
                          condition,
                          note: `Alerta rápida desde gráfico (${timeframe})`,
                          triggered: false,
                          createdAt: Date.now(),
                        },
                        ...prev,
                      ]);
                    }}
                  />
                </div>

                {!chartExpanded && (
                  <div className="lg:col-span-4 xl:col-span-3 flex flex-col gap-3">
                    <TopDownFunnel
                      symbol={selectedSymbol}
                      analysis={topDownAnalysis}
                      dataSource={currentDataSource}
                      activeTimeframe={timeframe}
                      onSelectTimeframe={setTimeframe}
                      candleClock={candleClock}
                      onApplyTradeSetup={(dir) =>
                        setSetupDirectionRequest({ direction: dir, nonce: Date.now() })
                      }
                    />

                    <RiskCalculator
                      symbol={selectedSymbol}
                      latestCandle={latestCandle}
                      liveSpread={marketData.liveSpread || selectedSymbol.typicalSpread}
                      analysis={topDownAnalysis}
                      dataSource={currentDataSource}
                      brokerSpec={matchedBrokerSpec}
                      newsBlockActive={newsBlockActive}
                      onToggleNewsBlock={() => setNewsBlockActive((v) => !v)}
                      consecutiveLosses={consecutiveLosses}
                      revengeCooldownBypassed={revengeBypass}
                      onResetCooldown={() => setRevengeBypass(true)}
                      setupDirectionRequest={setupDirectionRequest}
                      onPreviewRiskChange={setRiskPreview}
                      onLogTrade={handleLogTrade}
                      syncedCapitalUsd={syncedCapitalUsd}
                      riskPercent={defaultRiskPercent}
                      onRiskPercentChange={setDefaultRiskPercent}
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {terminalSubView === 'scanner' && (
            <ScannerView
              config={indicatorConfig}
              newsBlockActive={newsBlockActive}
              capitalUsd={syncedCapitalUsd}
              riskPercent={defaultRiskPercent}
              mt5Token={mt5Token || null}
              signalHistory={signalHistory}
              onRecordSignals={handleRecordSignals}
              onUpdateSignalOutcome={handleUpdateSignalOutcome}
              onClearSignalHistory={handleClearSignalHistory}
              onSelectSymbol={(id) => {
                setSelectedSymbolId(id);
                setTerminalSubView('chart');
              }}
              onNotify={handleScannerNotify}
              derivStatus={derivStatus}
              derivControlToken={derivControlToken}
              derivConfirmation={derivConfirmation}
              onDerivStatusChange={setDerivStatus}
              onDerivCredentialsChange={(token, confirmation) => {
                setDerivControlToken(token);
                setDerivConfirmation(confirmation);
              }}
            />
          )}

          {terminalSubView === 'journal' && (
            <JournalView
              entries={journal}
              consecutiveLosses={consecutiveLosses}
              onUpdateOutcome={handleUpdateOutcome}
              onDeleteEntry={(id) => setJournal((prev) => prev.filter((e) => e.id !== id))}
              onResetCooldown={() => setRevengeBypass(true)}
            />
          )}
        </main>
      )}

      {/* MT5 Live PC & Mobile Sync View */}
      {activeTab === 'mt5' && (
        <main className="flex-1">
          <MT5BridgeView
            snapshot={mt5Snapshot}
            token={mt5Token}
            onTokenChange={setMt5Token}
            onSnapshot={setMt5Snapshot}
            onSymbolsUpdate={setMt5Symbols}
          />
        </main>
      )}

      {/* Manual JR View */}
      {activeTab === 'manual' && (
        <main className="flex-1">
          <ManualView />
        </main>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0B0F17]/95 backdrop-blur border-t border-slate-800 grid grid-cols-5"
      >
        {(
          [
            { id: 'cover', label: 'Portada', icon: Home },
            { id: 'scanner', label: 'Escáner', icon: Radar },
            { id: 'terminal', label: 'Terminal', icon: CandlestickChart },
            { id: 'ai', label: 'IA', icon: BrainCircuit },
            { id: 'mt5', label: 'MT5', icon: MonitorSmartphone },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active =
            item.id === 'scanner'
              ? activeTab === 'terminal' && terminalSubView === 'scanner'
              : item.id === 'terminal'
                ? activeTab === 'terminal' && terminalSubView !== 'scanner'
                : activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (item.id === 'scanner') {
                  setActiveTab('terminal');
                  setTerminalSubView('scanner');
                } else if (item.id === 'terminal') {
                  setActiveTab('terminal');
                  setTerminalSubView('chart');
                } else {
                  setActiveTab(item.id);
                }
              }}
              className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                active ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <OfflineBanner />

      {/* Real-Time Toast Alert */}
      {activeToast && (
        <div className="fixed bottom-20 md:bottom-4 right-4 z-40 max-w-sm bg-[#111827] border border-amber-500/50 rounded-lg p-3.5 shadow-2xl space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-amber-300">{activeToast.title}</span>
            <button
              onClick={() => setActiveToast(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-slate-300">{activeToast.detail}</p>
          <div className="text-[11px] text-slate-500">
            {activeToast.symbolName} · {activeToast.timeframe}
          </div>
        </div>
      )}

      {/* Modals & Drawers */}
      <IndicatorSettingsModal
        open={indicatorModalOpen}
        config={indicatorConfig}
        onChange={setIndicatorConfig}
        onClose={() => setIndicatorModalOpen(false)}
      />

      <AlertsDrawer
        open={alertsDrawerOpen}
        onClose={() => setAlertsDrawerOpen(false)}
        symbol={selectedSymbol}
        currentPrice={livePrice}
        alerts={alerts}
        priceAlerts={priceAlerts}
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((v) => !v)}
        onAddPriceAlert={(pa) =>
          setPriceAlerts((prev) => [
            {
              ...pa,
              id: `pa-${Date.now()}`,
              triggered: false,
              createdAt: Date.now(),
            },
            ...prev,
          ])
        }
        onDeletePriceAlert={(id) =>
          setPriceAlerts((prev) => prev.filter((p) => p.id !== id))
        }
        onClearAlerts={() => setAlerts([])}
        onSelectSymbol={(id) => {
          setSelectedSymbolId(id);
          setActiveTab('terminal');
          setTerminalSubView('chart');
        }}
      />
    </div>
  );
}

function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-lg">
      <span>Modo sin conexión — Usando datos en caché</span>
    </div>
  );
}
