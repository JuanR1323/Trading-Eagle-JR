import {
  BacktestReport,
  BacktestTrade,
  Candle,
  DataProvenance,
  IndicatorConfig,
  MarketSymbol,
  PositionSizeResult,
  ScanSymbolCondition,
  ScanSymbolResult,
  TopDownAnalysis,
} from '../types/trading';
import {
  calculateBollingerBands,
  calculateDonchianChannel,
  calculateWilliamsR,
  detectCandleTrigger,
  detectFVGs,
  detectSmashDays,
  evaluateTrend,
} from './quantIndicators';

export interface BrokerSymbolSpecOverride {
  tickValue?: number;
  tickSize?: number;
  contractSize?: number;
  minLot?: number;
  lotStep?: number;
}

export function calculatePositionSize(
  symbol: MarketSymbol,
  capitalUsd: number,
  riskPercent: number,
  entryPrice: number,
  stopLossPrice: number,
  overrideSpec?: BrokerSymbolSpecOverride
): PositionSizeResult {
  const safeCapital = Number.isFinite(capitalUsd) && capitalUsd > 0 ? capitalUsd : 0;
  const safeRiskPct = Number.isFinite(riskPercent) && riskPercent > 0 ? riskPercent : 1;
  const targetRiskUsd = Number(((safeCapital * safeRiskPct) / 100).toFixed(2));

  const usingLiveSpec = Boolean(
    overrideSpec &&
      typeof overrideSpec.tickValue === 'number' &&
      overrideSpec.tickValue > 0 &&
      typeof overrideSpec.tickSize === 'number' &&
      overrideSpec.tickSize > 0
  );

  const tickValueUsed = usingLiveSpec ? overrideSpec!.tickValue! : symbol.tickValue || 0.01;
  const tickSizeUsed = usingLiveSpec ? overrideSpec!.tickSize! : symbol.tickSize || Math.pow(10, -symbol.decimals);
  const minLot =
    overrideSpec?.minLot && overrideSpec.minLot > 0 ? overrideSpec.minLot : symbol.minLot || 0.01;
  const lotStep =
    overrideSpec?.lotStep && overrideSpec.lotStep > 0 ? overrideSpec.lotStep : symbol.lotStep || 0.01;

  const slDistancePrice = Math.abs(entryPrice - stopLossPrice);
  const slTicks = tickSizeUsed > 0 ? slDistancePrice / tickSizeUsed : 0;
  const riskPerLotUsd = slTicks * tickValueUsed;

  if (riskPerLotUsd <= 0 || targetRiskUsd <= 0) {
    return {
      lots: 0,
      rawLots: 0,
      riskPerLotUsd: 0,
      slDistancePrice,
      slTicks: 0,
      actualRiskUsd: 0,
      targetRiskUsd,
      minLotExceedsRisk: false,
      tickValueUsed,
      tickSizeUsed,
      specSource: usingLiveSpec ? 'MT5_LIVE' : 'REFERENCIA',
    };
  }

  const rawLots = targetRiskUsd / riskPerLotUsd;
  const minLotExceedsRisk = rawLots < minLot;

  const stepDecimals = Math.max(0, (String(lotStep).split('.')[1] || '').length);
  const steppedLots = minLotExceedsRisk
    ? minLot
    : Number((Math.floor(rawLots / lotStep) * lotStep).toFixed(stepDecimals));

  const actualRiskUsd = Number((steppedLots * riskPerLotUsd).toFixed(2));

  return {
    lots: steppedLots,
    rawLots: Number(rawLots.toFixed(4)),
    riskPerLotUsd: Number(riskPerLotUsd.toFixed(2)),
    slDistancePrice,
    slTicks: Number(slTicks.toFixed(1)),
    actualRiskUsd,
    targetRiskUsd,
    minLotExceedsRisk,
    tickValueUsed,
    tickSizeUsed,
    specSource: usingLiveSpec ? 'MT5_LIVE' : 'REFERENCIA',
  };
}

export interface EvaluateMarketInput {
  symbol: MarketSymbol;
  h4Candles: Candle[];
  h1Candles: Candle[];
  m15Candles: Candle[];
  dataSource: DataProvenance;
  dataUpdatedAtMs: number | null;
  serverTimeMs: number;
  liveSpread: number | null;
  config: IndicatorConfig;
  newsBlockActive: boolean;
  capitalUsd: number;
  riskPercent: number;
  brokerSpec?: BrokerSymbolSpecOverride;
}

const MIN_H4_BARS = 20;
const MIN_H1_BARS = 20;
const MIN_M15_BARS = 24;

export function evaluateMarketSnapshot(input: EvaluateMarketInput): ScanSymbolResult {
  const {
    symbol,
    h4Candles,
    h1Candles,
    m15Candles,
    dataSource,
    dataUpdatedAtMs,
    serverTimeMs,
    liveSpread,
    config,
    newsBlockActive,
    capitalUsd,
    riskPercent,
    brokerSpec,
  } = input;

  const serverTimeIso = new Date(serverTimeMs).toISOString();
  const dataUpdatedAtIso = dataUpdatedAtMs ? new Date(dataUpdatedAtMs).toISOString() : null;
  const hasEnoughCandles =
    h4Candles.length >= MIN_H4_BARS &&
    h1Candles.length >= MIN_H1_BARS &&
    m15Candles.length >= MIN_M15_BARS;

  const isRealFresh = dataSource === 'MT5_LIVE' || dataSource === 'DERIV_LIVE';

  const lastM15 = m15Candles[m15Candles.length - 1];
  const closedM15 = m15Candles.length >= 2 ? m15Candles[m15Candles.length - 2] : undefined;
  const currentPrice = hasEnoughCandles || lastM15 ? Number((lastM15?.close ?? 0).toFixed(symbol.decimals)) : null;

  // Compute deterministic indicators whenever candles exist (even for read-only inspection),
  // BUT strictly prohibit active signals and Entry/SL/TP when data is SIMULADO, STALE, or SIN_DATOS.
  const h4Trend = h4Candles.length >= MIN_H4_BARS ? evaluateTrend(h4Candles, config.bollingerLength) : 'LATERAL';
  const h1Trend = h1Candles.length >= MIN_H1_BARS ? evaluateTrend(h1Candles, config.bollingerLength) : 'LATERAL';
  const h1Aligned = h4Trend !== 'LATERAL' && h1Trend === h4Trend;

  // Evaluate M15 indicators strictly on closed candle series (no repainting forming candle for trigger)
  const closedSeries = m15Candles.length >= 2 ? m15Candles.slice(0, -1) : [];
  const bb = closedSeries.length >= config.bollingerLength
    ? calculateBollingerBands(closedSeries, config.bollingerLength, config.bollingerStdDev)
    : [];
  const wr = closedSeries.length >= config.williamsPeriod
    ? calculateWilliamsR(closedSeries, config.williamsPeriod)
    : [];
  const dc = closedSeries.length >= config.donchianPeriod
    ? calculateDonchianChannel(closedSeries, config.donchianPeriod)
    : [];
  const fvgs = closedSeries.length >= 4 ? detectFVGs(closedSeries) : [];
  const smashes = closedSeries.length > config.donchianPeriod + 1
    ? detectSmashDays(closedSeries, config.donchianPeriod)
    : [];

  const lastBB = bb[bb.length - 1];
  const lastWR = wr.length > 0 ? wr[wr.length - 1] ?? null : null;
  const lastDC = dc[dc.length - 1];

  let bollingerZone: TopDownAnalysis['confluence']['atBollingerExtreme'] = 'NONE';
  if (closedM15 && lastBB?.upper != null && lastBB.lower != null && lastBB.middle != null) {
    const bw = lastBB.upper - lastBB.lower;
    if (bw > 0) {
      const distLower = Math.abs(closedM15.low - lastBB.lower);
      const distUpper = Math.abs(lastBB.upper - closedM15.high);
      const distMid = Math.abs(closedM15.close - lastBB.middle);
      if (closedM15.low <= lastBB.lower || distLower < bw * 0.12) {
        bollingerZone = 'LOWER_BUY';
      } else if (closedM15.high >= lastBB.upper || distUpper < bw * 0.12) {
        bollingerZone = 'UPPER_SELL';
      } else if (distMid < bw * 0.14) {
        bollingerZone = 'MIDDLE_DEAD_ZONE';
      }
    }
  }

  let inFVG = false;
  let fvgType: 'BULLISH' | 'BEARISH' | null = null;
  if (closedM15) {
    for (const z of fvgs) {
      if (closedM15.low <= z.top && closedM15.high >= z.bottom) {
        inFVG = true;
        fvgType = z.type;
        break;
      }
    }
  }

  const recentSmash = smashes.find((s) => s.index >= closedSeries.length - 3);
  const inLiquiditySweep = Boolean(recentSmash);
  const smashType = recentSmash ? recentSmash.type : null;

  let williamsZone: TopDownAnalysis['confluence']['williamsZone'] = 'NEUTRAL';
  if (lastWR !== null) {
    if (lastWR > config.williamsOverbought) williamsZone = 'SOBRECOMPRA';
    else if (lastWR < config.williamsOversold) williamsZone = 'SOBREVENTA';
  }

  const closedTriggerPattern = closedM15 ? detectCandleTrigger(closedM15) : 'NONE';
  const m15ClosedTimeIso = closedM15 ? new Date(closedM15.time * 1000).toISOString() : null;

  // Detected confluences list
  const confluencesDetected: string[] = [];
  if (h1Aligned) confluencesDetected.push(`Embudo H4+H1 ${h4Trend}`);
  if (bollingerZone === 'LOWER_BUY') confluencesDetected.push('Banda Roja BB(12,2.5)');
  if (bollingerZone === 'UPPER_SELL') confluencesDetected.push('Banda Verde BB(12,2.5)');
  if (inFVG) confluencesDetected.push(fvgType === 'BULLISH' ? 'FVG Alcista' : 'FVG Bajista');
  if (inLiquiditySweep) confluencesDetected.push(smashType === 'BULLISH' ? 'Smash Day Alcista' : 'Smash Day Bajista');
  if (williamsZone === 'SOBREVENTA') confluencesDetected.push(`W%R Sobreventa (${lastWR?.toFixed(1)})`);
  if (williamsZone === 'SOBRECOMPRA') confluencesDetected.push(`W%R Sobrecompra (${lastWR?.toFixed(1)})`);
  if (closedTriggerPattern === 'HAMMER') confluencesDetected.push('Martillo Verde Cerrado M15');
  if (closedTriggerPattern === 'SHOOTING_STAR') confluencesDetected.push('Estrella Fugaz Roja Cerrada M15');

  const spreadOk = liveSpread !== null && liveSpread <= symbol.maxAllowedSpread;

  // Strict blocking gate (single source of truth)
  let blockReason: string | null = null;
  let rawState: ScanSymbolResult['rawState'] = 'SIN_CONFLUENCIA';

  if (symbol.isProhibited) {
    blockReason = symbol.prohibitionReason || 'Regla #6 JR: Activo prohibido.';
    rawState = 'BLOQUEADO';
  } else if (dataSource === 'SIN_DATOS') {
    blockReason = 'Sin feed real disponible (requiere Deriv en vivo o bridge MT5 en PC/VPS).';
    rawState = 'SIN_DATOS';
  } else if (dataSource === 'STALE') {
    blockReason = 'Datos desactualizados (feed detenido o fuera de horario). Señal bloqueada.';
    rawState = 'STALE';
  } else if (dataSource === 'SIMULADO') {
    blockReason = 'Datos SIMULADOS (solo vista educativa). Prohibido emitir señales activas sobre datos simulados.';
    rawState = 'SIMULADO';
  } else if (!hasEnoughCandles) {
    blockReason = `Velas insuficientes (H4:${h4Candles.length}/${MIN_H4_BARS}, H1:${h1Candles.length}/${MIN_H1_BARS}, M15:${m15Candles.length}/${MIN_M15_BARS}).`;
    rawState = 'SIN_DATOS';
  } else if (newsBlockActive) {
    blockReason = 'Bloqueo por noticia de alto impacto activo (NFP / CPI / FOMC).';
    rawState = 'BLOQUEADO';
  } else if (liveSpread !== null && !spreadOk) {
    blockReason = `Spread actual (${liveSpread.toFixed(symbol.decimals)}) excede el máximo permitido (${symbol.maxAllowedSpread}).`;
    rawState = 'BLOQUEADO';
  } else if (h4Trend === 'LATERAL') {
    blockReason = 'H4 (El Jefe) en rango lateral sin dirección macro.';
    rawState = 'BLOQUEADO';
  } else if (!h1Aligned) {
    blockReason = `H1 (${h1Trend}) no está alineado con H4 (${h4Trend}).`;
    rawState = 'BLOQUEADO';
  } else if (bollingerZone === 'MIDDLE_DEAD_ZONE') {
    blockReason = 'Precio en línea central de Bollinger (Zona Muerta). Prohibido operar.';
    rawState = 'BLOQUEADO';
  }

  // Evaluate deterministic signal ONLY if not blocked AND data is real & fresh
  let verdict: ScanSymbolResult['verdict'] = 'NO OPERAR';
  let entry: number | null = null;
  let stopLoss: number | null = null;
  let takeProfit: number | null = null;
  let rrRatio: number | null = null;
  let riskPoints: number | null = null;
  let positionSize: PositionSizeResult | null = null;

  if (!blockReason && isRealFresh && closedM15 && lastM15) {
    const bullishConfluence =
      h4Trend === 'ALCISTA' &&
      (bollingerZone === 'LOWER_BUY' || fvgType === 'BULLISH' || smashType === 'BULLISH' || williamsZone === 'SOBREVENTA');

    const bearishConfluence =
      h4Trend === 'BAJISTA' &&
      (bollingerZone === 'UPPER_SELL' || fvgType === 'BEARISH' || smashType === 'BEARISH' || williamsZone === 'SOBRECOMPRA');

    if (bullishConfluence && closedTriggerPattern === 'HAMMER') {
      verdict = 'COMPRA';
      rawState = 'COMPRA';
      const entryNum = closedM15.close;
      const candleRange = Math.max(closedM15.high - closedM15.low, symbol.volatility * 0.5);
      const slNum = Number((closedM15.low - candleRange * 0.2).toFixed(symbol.decimals));
      const riskDist = Math.abs(entryNum - slNum);
      if (riskDist > 0) {
        entry = Number(entryNum.toFixed(symbol.decimals));
        stopLoss = slNum;
        takeProfit = Number((entry + riskDist * 2).toFixed(symbol.decimals));
        rrRatio = 2.0;
        riskPoints = Number(riskDist.toFixed(symbol.decimals));
        positionSize = calculatePositionSize(symbol, capitalUsd, riskPercent, entry, stopLoss, brokerSpec);
      } else {
        verdict = 'NO OPERAR';
        rawState = 'BLOQUEADO';
        blockReason = 'Distancia de Stop Loss inválida (0).';
      }
    } else if (bearishConfluence && closedTriggerPattern === 'SHOOTING_STAR') {
      verdict = 'VENTA';
      rawState = 'VENTA';
      const entryNum = closedM15.close;
      const candleRange = Math.max(closedM15.high - closedM15.low, symbol.volatility * 0.5);
      const slNum = Number((closedM15.high + candleRange * 0.2).toFixed(symbol.decimals));
      const riskDist = Math.abs(slNum - entryNum);
      if (riskDist > 0) {
        entry = Number(entryNum.toFixed(symbol.decimals));
        stopLoss = slNum;
        takeProfit = Number((entry - riskDist * 2).toFixed(symbol.decimals));
        rrRatio = 2.0;
        riskPoints = Number(riskDist.toFixed(symbol.decimals));
        positionSize = calculatePositionSize(symbol, capitalUsd, riskPercent, entry, stopLoss, brokerSpec);
      } else {
        verdict = 'NO OPERAR';
        rawState = 'BLOQUEADO';
        blockReason = 'Distancia de Stop Loss inválida (0).';
      }
    } else if (bullishConfluence || bearishConfluence) {
      rawState = 'ESPERAR_CIERRE';
      blockReason =
        bullishConfluence
          ? 'Confluencia alcista lista, esperando vela Martillo VERDE cerrada en M15.'
          : 'Confluencia bajista lista, esperando Estrella Fugaz ROJA cerrada en M15.';
    } else {
      rawState = 'SIN_CONFLUENCIA';
      blockReason = 'H4+H1 alineados, pero falta confluencia en extremo BB(12,2.5) / FVG / Smash Day / W%R.';
    }
  }

  // Transparent deterministic ranking score (0..100)
  let score = 0;
  if (isRealFresh && hasEnoughCandles && !symbol.isProhibited && !newsBlockActive) {
    if (h1Aligned) score += 25;
    if (bollingerZone === 'LOWER_BUY' && h4Trend === 'ALCISTA') score += 20;
    if (bollingerZone === 'UPPER_SELL' && h4Trend === 'BAJISTA') score += 20;
    if (inFVG && ((fvgType === 'BULLISH' && h4Trend === 'ALCISTA') || (fvgType === 'BEARISH' && h4Trend === 'BAJISTA'))) {
      score += 15;
    }
    if (inLiquiditySweep && ((smashType === 'BULLISH' && h4Trend === 'ALCISTA') || (smashType === 'BEARISH' && h4Trend === 'BAJISTA'))) {
      score += 15;
    }
    if ((williamsZone === 'SOBREVENTA' && h4Trend === 'ALCISTA') || (williamsZone === 'SOBRECOMPRA' && h4Trend === 'BAJISTA')) {
      score += 10;
    }
    if (verdict === 'COMPRA' || verdict === 'VENTA') score += 15;
    if (bollingerZone === 'MIDDLE_DEAD_ZONE') score = Math.min(score, 10);
    if (liveSpread !== null && !spreadOk) score = Math.min(score, 5);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));

  const conditions: ScanSymbolCondition[] = [
    {
      key: 'feed',
      label: 'Fuente real y vigente',
      passed: isRealFresh && hasEnoughCandles,
      value: dataSource,
      critical: true,
    },
    {
      key: 'rule6',
      label: 'Activo permitido (Regla #6)',
      passed: !symbol.isProhibited,
      value: symbol.isProhibited ? 'PROHIBIDO' : 'OK',
      critical: true,
    },
    {
      key: 'spread',
      label: 'Filtro de spread',
      passed: liveSpread === null ? false : spreadOk,
      value:
        liveSpread !== null
          ? `${liveSpread.toFixed(symbol.decimals)} / máx ${symbol.maxAllowedSpread}`
          : 'No disponible',
      critical: true,
    },
    {
      key: 'topdown',
      label: 'Embudo H4 / H1 alineado',
      passed: h1Aligned,
      value: `H4:${h4Trend} · H1:${h1Trend}`,
      critical: true,
    },
    {
      key: 'bollinger',
      label: `Bollinger (${config.bollingerLength}, ${config.bollingerStdDev})`,
      passed: bollingerZone === 'LOWER_BUY' || bollingerZone === 'UPPER_SELL',
      value:
        bollingerZone === 'LOWER_BUY'
          ? 'Banda Roja (Compra)'
          : bollingerZone === 'UPPER_SELL'
          ? 'Banda Verde (Venta)'
          : bollingerZone === 'MIDDLE_DEAD_ZONE'
          ? 'ZONA MUERTA'
          : 'Rango medio',
      critical: bollingerZone === 'MIDDLE_DEAD_ZONE',
    },
    {
      key: 'williams',
      label: `Williams %R (${config.williamsPeriod})`,
      passed: williamsZone !== 'NEUTRAL',
      value: lastWR !== null ? `${lastWR.toFixed(1)} (${williamsZone})` : 'N/A',
    },
    {
      key: 'fvg',
      label: 'FVG / Desequilibrio SMC',
      passed: inFVG,
      value: inFVG ? (fvgType === 'BULLISH' ? 'FVG Alcista' : 'FVG Bajista') : 'No',
    },
    {
      key: 'smash',
      label: `Donchian(${config.donchianPeriod}) / Smash Day`,
      passed: inLiquiditySweep,
      value: inLiquiditySweep ? (smashType === 'BULLISH' ? 'Barrida Alcista' : 'Barrida Bajista') : 'No',
    },
    {
      key: 'trigger',
      label: 'Vela M15 cerrada con rechazo',
      passed: closedTriggerPattern !== 'NONE',
      value:
        closedTriggerPattern === 'HAMMER'
          ? 'Martillo Verde ✓'
          : closedTriggerPattern === 'SHOOTING_STAR'
          ? 'Estrella Fugaz Roja ✓'
          : 'Sin patrón cerrado',
      critical: true,
    },
  ];

  return {
    symbolId: symbol.id,
    symbolName: symbol.name,
    ticker: symbol.ticker,
    category: symbol.category,
    decimals: symbol.decimals,
    dataSource,
    isLiveActionable: isRealFresh && hasEnoughCandles && !symbol.isProhibited,
    verdict,
    rawState,
    score,
    currentPrice,
    serverTimeIso,
    dataUpdatedAtIso,
    spread: liveSpread,
    maxAllowedSpread: symbol.maxAllowedSpread,
    h4Trend,
    h1Trend,
    h1Aligned,
    m15ClosedTimeIso,
    m15TriggerPattern: closedTriggerPattern,
    m15TriggerClosed: closedTriggerPattern !== 'NONE',
    bollingerUpper: lastBB?.upper ?? null,
    bollingerMiddle: lastBB?.middle ?? null,
    bollingerLower: lastBB?.lower ?? null,
    bollingerZone,
    williamsR: lastWR !== null ? Number(lastWR.toFixed(2)) : null,
    williamsZone,
    donchianUpper: lastDC?.upper ?? null,
    donchianLower: lastDC?.lower ?? null,
    inFVG,
    fvgType,
    inLiquiditySweep,
    smashType,
    confluencesDetected,
    entry,
    stopLoss,
    takeProfit,
    rrRatio,
    riskPoints,
    positionSize,
    blocked: Boolean(blockReason) || verdict === 'NO OPERAR',
    blockReason,
    conditions,
    candleCount: {
      h4: h4Candles.length,
      h1: h1Candles.length,
      m15: m15Candles.length,
    },
  };
}

/**
 * Deterministic bar-by-bar shadow backtest with ZERO lookahead bias.
 * Evaluates only historical candles available up to bar i, and resolves hits on subsequent bars.
 */
export function runShadowBacktest(
  symbol: MarketSymbol,
  h4Candles: Candle[],
  h1Candles: Candle[],
  m15Candles: Candle[],
  dataSource: DataProvenance,
  config: IndicatorConfig,
  liveSpread: number | null
): BacktestReport {
  const trades: BacktestTrade[] = [];
  const startIdx = Math.max(30, Math.floor(m15Candles.length * 0.25));
  let openTrade: BacktestTrade | null = null;

  for (let i = startIdx; i < m15Candles.length - 1; i++) {
    const bar = m15Candles[i];

    // 1. Check exit of currently open shadow trade
    if (openTrade) {
      let exited = false;
      let outcome: 'WIN' | 'LOSS' = 'LOSS';
      let exitPrice = bar.close;

      if (openTrade.direction === 'COMPRA') {
        if (bar.low <= openTrade.stopLoss) {
          exited = true;
          outcome = 'LOSS';
          exitPrice = openTrade.stopLoss;
        } else if (bar.high >= openTrade.takeProfit) {
          exited = true;
          outcome = 'WIN';
          exitPrice = openTrade.takeProfit;
        }
      } else {
        if (bar.high >= openTrade.stopLoss) {
          exited = true;
          outcome = 'LOSS';
          exitPrice = openTrade.stopLoss;
        } else if (bar.low <= openTrade.takeProfit) {
          exited = true;
          outcome = 'WIN';
          exitPrice = openTrade.takeProfit;
        }
      }

      if (exited) {
        const risk = Math.abs(openTrade.entry - openTrade.stopLoss);
        const r =
          outcome === 'WIN'
            ? Number(((Math.abs(exitPrice - openTrade.entry)) / (risk || 1)).toFixed(2))
            : -1.0;
        trades.push({
          ...openTrade,
          exitTime: bar.time,
          exitPrice: Number(exitPrice.toFixed(symbol.decimals)),
          outcome,
          resultR: r,
        });
        openTrade = null;
      }
      continue;
    }

    // 2. Build point-in-time candle slices (strictly <= bar.time)
    const m15Slice = m15Candles.slice(0, i + 1);
    const h1Slice = h1Candles.filter((c) => c.time <= bar.time);
    const h4Slice = h4Candles.filter((c) => c.time <= bar.time);
    if (h1Slice.length < MIN_H1_BARS || h4Slice.length < MIN_H4_BARS) continue;

    // Temporarily evaluate as if data is actionable for historical replay ONLY if source is real
    const res = evaluateMarketSnapshot({
      symbol,
      h4Candles: h4Slice,
      h1Candles: h1Slice,
      m15Candles: m15Slice,
      dataSource: dataSource === 'MT5_LIVE' || dataSource === 'DERIV_LIVE' ? dataSource : 'SIN_DATOS',
      dataUpdatedAtMs: bar.time * 1000,
      serverTimeMs: bar.time * 1000,
      liveSpread: liveSpread ?? symbol.typicalSpread,
      config,
      newsBlockActive: false,
      capitalUsd: 100,
      riskPercent: 1,
    });

    if ((res.verdict === 'COMPRA' || res.verdict === 'VENTA') && res.entry !== null && res.stopLoss !== null && res.takeProfit !== null) {
      openTrade = {
        id: `bt-${symbol.id}-${bar.time}`,
        symbolId: symbol.id,
        ticker: symbol.ticker,
        direction: res.verdict,
        entryTime: bar.time,
        exitTime: bar.time,
        entry: res.entry,
        stopLoss: res.stopLoss,
        takeProfit: res.takeProfit,
        exitPrice: res.entry,
        outcome: 'OPEN',
        resultR: 0,
        confluences: res.confluencesDetected,
      };
    }
  }

  if (openTrade) {
    trades.push(openTrade);
  }

  const closed = trades.filter((t) => t.outcome === 'WIN' || t.outcome === 'LOSS');
  const wins = closed.filter((t) => t.outcome === 'WIN').length;
  const losses = closed.filter((t) => t.outcome === 'LOSS').length;
  const winRate = closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0;

  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  let grossWinR = 0;
  let grossLossR = 0;

  for (const t of closed) {
    equity += t.resultR;
    if (t.resultR > 0) grossWinR += t.resultR;
    else grossLossR += Math.abs(t.resultR);
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDd) maxDd = dd;
  }

  const netR = Number(equity.toFixed(2));
  const expectancyR = closed.length > 0 ? Number((netR / closed.length).toFixed(2)) : 0;
  const profitFactor = grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(2)) : grossWinR > 0 ? 99 : null;
  const executionGatePassed =
    (dataSource === 'MT5_LIVE' || dataSource === 'DERIV_LIVE') &&
    closed.length >= 20 &&
    expectancyR > 0;

  return {
    symbolId: symbol.id,
    symbolName: symbol.name,
    dataSource,
    barsEvaluated: Math.max(0, m15Candles.length - startIdx),
    trades: trades.slice(-50).reverse(),
    totalClosed: closed.length,
    wins,
    losses,
    openCount: openTrade ? 1 : 0,
    winRate,
    netR,
    expectancyR,
    maxDrawdownR: Number(maxDd.toFixed(2)),
    profitFactor,
    executionGatePassed,
    executionGateMessage: executionGatePassed
      ? 'Aprobado en modo sombra: esperanza positiva con ≥ 20 operaciones reales.'
      : closed.length < 20
      ? `Faltan operaciones reales para habilitar ejecución (${closed.length}/20 cerradas).`
      : 'Esperanza matemática no positiva en modo sombra. Mantener ejecución bloqueada.',
    generatedAtIso: new Date().toISOString(),
  };
}
