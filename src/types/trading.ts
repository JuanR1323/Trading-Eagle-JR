export interface DerivControlPanelProps {
  status: DerivConnectionStatus | null;
  controlToken: string;
  confirmation: string;
  onCredentialsChange: (controlToken: string, confirmation: string) => void;
  onStatusChange: (status: DerivConnectionStatus | null) => void;
}

export interface DerivTradeSettings {
  symbol: string;
  stake: number;
  duration: number;
  durationUnit: 't';
  maxTradesPerDay: number;
  maxDailyLoss: number;
  maxOpenContracts: number;
}

export interface DerivConnectionStatus {
  configured: boolean;
  connected: boolean;
  authorized: boolean;
  accountDataAvailable: boolean;
  account: null | {
    loginid: string;
    email?: string;
    currency: string;
    isVirtual: boolean;
    scopes: string[];
  };
  balance: null | { amount: number; currency: string; loginid: string; at: string };
  ticks: Array<{ symbol: string; quote: number; epoch: number; at: string }>;
  lastError: string | null;
  tradingConfigured: boolean;
  tradingEnabled: boolean;
  autonomyAllowed: boolean;
  realAccountAllowed: boolean;
  autonomousEnabled: boolean;
  settings: DerivTradeSettings;
  openContracts: number;
  trades: Array<{
    id: string;
    origin: 'MANUAL' | 'AUTONOMOUS';
    symbol: string;
    direction: 'CALL' | 'PUT';
    stake: number;
    status: 'BOUGHT' | 'OPEN' | 'WON' | 'LOST' | 'ERROR';
    createdAt: string;
    contractId?: number;
    buyPrice?: number;
    profit?: number;
    error?: string;
  }>;
}

export interface DerivTradeExecutionInput {
  symbolId: string;
  direction: 'CALL' | 'PUT';
  signalKey: string;
  signalCandleTime: string | null;
  origin: 'MANUAL' | 'AUTONOMOUS';
}

export interface DerivTradeExecutionResult {
  ok: boolean;
  message: string;
}

export type MarketCategory = 'FOREX' | 'METALES' | 'CRIPTO' | 'DERIV' | 'WELTRADE';

export type Timeframe = 'M15' | 'H1' | 'H4';

export type FeedSource = 'deriv_ws' | 'weltrade_sim' | 'fallback_sim' | 'mt5_live';

export type DataProvenance = 'MT5_LIVE' | 'DERIV_LIVE' | 'SIMULADO' | 'STALE' | 'SIN_DATOS';

export interface MarketSymbol {
  id: string;
  name: string;
  ticker: string;
  category: MarketCategory;
  feedType: 'deriv' | 'weltrade';
  decimals: number;
  basePrice: number;
  volatility: number;
  typicalSpread: number; // in points/pips
  maxAllowedSpread: number;
  tickValue: number; // USD value per tick for 1.0 lot (broker reference; overridden by MT5 bridge)
  tickSize: number; // minimum price increment (e.g. 0.00001, 0.01)
  contractSize: number; // units per 1.0 lot
  minLot: number;
  lotStep: number;
  isProhibited?: boolean;
  prohibitionReason?: string;
  description: string;
}

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type ChartStyle = 'candles' | 'hollow' | 'heikin_ashi';

export interface IndicatorConfig {
  chartStyle: ChartStyle;
  bollingerLength: number; // default 12
  bollingerStdDev: number; // default 2.5
  bollingerUpperColor: string; // default '#22C55E' (green for sell zone)
  bollingerMiddleColor: string; // default '#64748B' (dark/neutral dead zone)
  bollingerLowerColor: string; // default '#EF4444' (red for buy zone)
  showBollinger: boolean;
  williamsPeriod: number; // default 14
  williamsOverbought: number; // default -20
  williamsOversold: number; // default -80
  showWilliams: boolean;
  donchianPeriod: number; // default 5
  showDonchian: boolean;
  showAutoFVG: boolean;
  showSmashDay: boolean;
  showCandleClock: boolean;
  showCandlePatterns: boolean;
  // TradingView-style Moving Averages & Overlays
  showEmaFast: boolean;
  emaFastPeriod: number; // default 20
  emaFastColor: string;
  showEmaSlow: boolean;
  emaSlowPeriod: number; // default 50
  emaSlowColor: string;
  showEma200: boolean;
  ema200Period: number; // default 200
  ema200Color: string;
  showVwap: boolean;
  vwapColor: string;
  showPivotPoints: boolean;
  // Additional Synchronized Oscillators
  showRsi: boolean;
  rsiPeriod: number; // default 14
  rsiOverbought: number; // default 70
  rsiOversold: number; // default 30
  showMacd: boolean;
  macdFast: number; // default 12
  macdSlow: number; // default 26
  macdSignal: number; // default 9
  showAtr: boolean;
  atrPeriod: number; // default 14
}

export interface BollingerPoint {
  time: number;
  upper: number | null;
  middle: number | null;
  lower: number | null;
}

export interface DonchianPoint {
  time: number;
  upper: number | null;
  lower: number | null;
  middle: number | null;
}

export interface MacdPoint {
  time: number;
  macd: number | null;
  signal: number | null;
  histogram: number | null;
}

export interface PivotLevels {
  pp: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
}

export interface FVGZone {
  id: string;
  type: 'BULLISH' | 'BEARISH';
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  index: number;
}

export interface SmashDaySignal {
  index: number;
  time: number;
  type: 'BULLISH' | 'BEARISH';
  price: number;
  sweptLevel: number;
}

export type CandleTriggerType = 'HAMMER' | 'SHOOTING_STAR' | 'NONE';

export type TrendDirection = 'ALCISTA' | 'BAJISTA' | 'LATERAL';

export interface TopDownAnalysis {
  h4Trend: TrendDirection;
  h1Trend: TrendDirection;
  h1Aligned: boolean;
  m15Direction: TrendDirection;
  confluence: {
    inFVG: boolean;
    fvgType: 'BULLISH' | 'BEARISH' | null;
    inLiquiditySweep: boolean;
    smashType: 'BULLISH' | 'BEARISH' | null;
    atBollingerExtreme: 'LOWER_BUY' | 'UPPER_SELL' | 'MIDDLE_DEAD_ZONE' | 'NONE';
    williamsValue: number | null;
    williamsZone: 'SOBRECOMPRA' | 'SOBREVENTA' | 'NEUTRAL';
  };
  trigger: {
    pattern: CandleTriggerType;
    candleClosed: boolean;
    validForDirection: 'BUY' | 'SELL' | 'NONE';
    message: string;
  };
  verdict: 'COMPRA' | 'VENTA' | 'ESPERAR_CIERRE' | 'BLOQUEADO' | 'SIN_CONFLUENCIA';
  verdictReason: string;
  // Single source of truth for block vs signal coherence
  blocked: boolean;
  blockReason: string | null;
  canOperate: boolean;
  confluencesList: string[];
}

export interface PositionSizeResult {
  lots: number;
  rawLots: number;
  riskPerLotUsd: number;
  slDistancePrice: number;
  slTicks: number;
  actualRiskUsd: number;
  targetRiskUsd: number;
  minLotExceedsRisk: boolean;
  tickValueUsed: number;
  tickSizeUsed: number;
  specSource: 'MT5_LIVE' | 'REFERENCIA';
}

export type ScannerSignalVerdict = 'COMPRA' | 'VENTA' | 'NO OPERAR';

export interface ScanSymbolCondition {
  key: string;
  label: string;
  passed: boolean;
  value: string;
  critical?: boolean;
}

export interface ScanSymbolResult {
  symbolId: string;
  symbolName: string;
  ticker: string;
  category: MarketCategory;
  decimals: number;
  dataSource: DataProvenance;
  isLiveActionable: boolean;
  verdict: ScannerSignalVerdict;
  rawState: TopDownAnalysis['verdict'] | 'SIMULADO' | 'STALE' | 'SIN_DATOS';
  score: number; // 0..100 deterministic confluence score
  currentPrice: number | null;
  serverTimeIso: string;
  dataUpdatedAtIso: string | null;
  spread: number | null;
  maxAllowedSpread: number;
  h4Trend: TrendDirection;
  h1Trend: TrendDirection;
  h1Aligned: boolean;
  m15ClosedTimeIso: string | null;
  m15TriggerPattern: CandleTriggerType;
  m15TriggerClosed: boolean;
  bollingerUpper: number | null;
  bollingerMiddle: number | null;
  bollingerLower: number | null;
  bollingerZone: TopDownAnalysis['confluence']['atBollingerExtreme'];
  williamsR: number | null;
  williamsZone: TopDownAnalysis['confluence']['williamsZone'];
  donchianUpper: number | null;
  donchianLower: number | null;
  inFVG: boolean;
  fvgType: 'BULLISH' | 'BEARISH' | null;
  inLiquiditySweep: boolean;
  smashType: 'BULLISH' | 'BEARISH' | null;
  confluencesDetected: string[];
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  rrRatio: number | null;
  riskPoints: number | null;
  positionSize: PositionSizeResult | null;
  blocked: boolean;
  blockReason: string | null;
  conditions: ScanSymbolCondition[];
  candleCount: { h4: number; h1: number; m15: number };
}

export interface ScanMarketResponse {
  serverTimeIso: string;
  scanDurationMs: number;
  newsBlockActive: boolean;
  capitalUsd: number;
  riskPercent: number;
  includeSimulatedPreview: boolean;
  results: ScanSymbolResult[];
  topOpportunities: ScanSymbolResult[];
  sourcesSummary: {
    mt5LiveCount: number;
    derivLiveCount: number;
    simulatedCount: number;
    staleCount: number;
    noDataCount: number;
    activeSignalsCount: number;
  };
  capabilities: {
    withoutMt5: string[];
    requiresMt5Bridge: string[];
  };
}

export interface SignalHistoryItem {
  id: string;
  symbolId: string;
  symbolName: string;
  ticker: string;
  verdict: ScannerSignalVerdict;
  dataSource: DataProvenance;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  rrRatio: number;
  spread: number | null;
  h4Trend: TrendDirection;
  h1Trend: TrendDirection;
  confluences: string[];
  closedCandleTimeIso: string | null;
  createdAt: number;
  // Shadow tracking outcome
  shadowStatus: 'PENDING' | 'WIN' | 'LOSS' | 'EXPIRED' | 'MANUAL';
  exitPrice?: number;
  resultR?: number;
  resolvedAt?: number;
  isShadow: true;
  origin: 'AUTO_M15' | 'MANUAL_SCAN' | 'BACKTEST';
}

export interface BacktestTrade {
  id: string;
  symbolId: string;
  ticker: string;
  direction: 'COMPRA' | 'VENTA';
  entryTime: number;
  exitTime: number;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  exitPrice: number;
  outcome: 'WIN' | 'LOSS' | 'OPEN';
  resultR: number;
  confluences: string[];
}

export interface BacktestReport {
  symbolId: string;
  symbolName: string;
  dataSource: DataProvenance;
  barsEvaluated: number;
  trades: BacktestTrade[];
  totalClosed: number;
  wins: number;
  losses: number;
  openCount: number;
  winRate: number;
  netR: number;
  expectancyR: number;
  maxDrawdownR: number;
  profitFactor: number | null;
  executionGatePassed: boolean;
  executionGateMessage: string;
  generatedAtIso: string;
}

export type DrawingTool =
  | 'cursor'
  | 'ruler'
  | 'hline_red'
  | 'hline_green'
  | 'vline'
  | 'ray'
  | 'trendline'
  | 'channel'
  | 'fvg_rect'
  | 'fibonacci'
  | 'long_pos'
  | 'short_pos'
  | 'text_note';

export interface ChartDrawing {
  id: string;
  symbolId: string;
  type: Exclude<DrawingTool, 'cursor' | 'ruler'>;
  color: string;
  label?: string;
  p1: { time: number; price: number };
  p2?: { time: number; price: number };
}

export interface QuantAlert {
  id: string;
  symbolId: string;
  symbolName: string;
  timestamp: number;
  severity: 'signal' | 'warning' | 'price';
  title: string;
  detail: string;
  timeframe: Timeframe;
  read: boolean;
}

export interface CustomPriceAlert {
  id: string;
  symbolId: string;
  symbolName: string;
  targetPrice: number;
  condition: 'ABOVE' | 'BELOW';
  note: string;
  triggered: boolean;
  createdAt: number;
}

export interface JournalEntry {
  id: string;
  symbolId: string;
  symbolName: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskUsd: number;
  rrRatio: number;
  lotSize?: number;
  dataSource?: DataProvenance;
  isShadow?: boolean;
  actualExitPrice?: number;
  actualResultR?: number;
  confluenceNotes: string;
  outcome: 'OPEN' | 'WIN' | 'LOSS' | 'CANCELLED';
  pnlUsd: number;
  movedSlAgainst?: boolean;
  createdAt: number;
  closedAt?: number;
}
