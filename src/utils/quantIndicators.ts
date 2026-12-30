import {
  BollingerPoint,
  Candle,
  CandleTriggerType,
  DonchianPoint,
  FVGZone,
  IndicatorConfig,
  MacdPoint,
  MarketSymbol,
  PivotLevels,
  SmashDaySignal,
  TopDownAnalysis,
  TrendDirection,
} from '../types/trading';

export function calculateBollingerBands(
  candles: Candle[],
  length: number,
  stdDevMultiplier: number
): BollingerPoint[] {
  const result: BollingerPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < length - 1) {
      result.push({ time: candles[i].time, upper: null, middle: null, lower: null });
      continue;
    }
    let sum = 0;
    for (let j = i - length + 1; j <= i; j++) {
      sum += candles[j].close;
    }
    const mean = sum / length;
    let sqDiff = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const diff = candles[j].close - mean;
      sqDiff += diff * diff;
    }
    const stdDev = Math.sqrt(sqDiff / length);
    result.push({
      time: candles[i].time,
      middle: mean,
      upper: mean + stdDev * stdDevMultiplier,
      lower: mean - stdDev * stdDevMultiplier,
    });
  }
  return result;
}

export function calculateWilliamsR(
  candles: Candle[],
  period: number
): (number | null)[] {
  const result: (number | null)[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) {
      result.push(null);
      continue;
    }
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    const range = highestHigh - lowestLow;
    if (range === 0) {
      result.push(-50);
    } else {
      const wr = ((highestHigh - candles[i].close) / range) * -100;
      result.push(Math.max(-100, Math.min(0, wr)));
    }
  }
  return result;
}

export function calculateDonchianChannel(
  candles: Candle[],
  period: number
): DonchianPoint[] {
  const result: DonchianPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) {
      result.push({ time: candles[i].time, upper: null, lower: null, middle: null });
      continue;
    }
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    result.push({
      time: candles[i].time,
      upper: highestHigh,
      lower: lowestLow,
      middle: (highestHigh + lowestLow) / 2,
    });
  }
  return result;
}

export function detectFVGs(candles: Candle[]): FVGZone[] {
  const zones: FVGZone[] = [];
  if (candles.length < 4) return zones;

  for (let i = 2; i < candles.length - 1; i++) {
    const c0 = candles[i - 2];
    const c2 = candles[i];

    // Bullish FVG: candle[i].low > candle[i-2].high
    if (c2.low > c0.high) {
      const gapSize = c2.low - c0.high;
      const bodyRef = Math.abs(candles[i - 1].close - candles[i - 1].open);
      if (gapSize > bodyRef * 0.08) {
        let mitigated = false;
        for (let k = i + 1; k < candles.length; k++) {
          if (candles[k].low <= c0.high) {
            mitigated = true;
            break;
          }
        }
        zones.push({
          id: `fvg-bull-${c0.time}`,
          type: 'BULLISH',
          startTime: c0.time,
          endTime: candles[candles.length - 1].time,
          top: c2.low,
          bottom: c0.high,
          mitigated,
          index: i - 1,
        });
      }
    }

    // Bearish FVG: candle[i].high < candle[i-2].low
    if (c2.high < c0.low) {
      const gapSize = c0.low - c2.high;
      const bodyRef = Math.abs(candles[i - 1].close - candles[i - 1].open);
      if (gapSize > bodyRef * 0.08) {
        let mitigated = false;
        for (let k = i + 1; k < candles.length; k++) {
          if (candles[k].high >= c0.low) {
            mitigated = true;
            break;
          }
        }
        zones.push({
          id: `fvg-bear-${c0.time}`,
          type: 'BEARISH',
          startTime: c0.time,
          endTime: candles[candles.length - 1].time,
          top: c0.low,
          bottom: c2.high,
          mitigated,
          index: i - 1,
        });
      }
    }
  }

  // Return recent active/unmitigated + most recent few FVGs
  return zones.filter((z) => !z.mitigated).slice(-8);
}

export function detectSmashDays(
  candles: Candle[],
  donchianPeriod: number
): SmashDaySignal[] {
  const signals: SmashDaySignal[] = [];
  if (candles.length <= donchianPeriod + 1) return signals;

  for (let i = donchianPeriod; i < candles.length; i++) {
    let prevHigh = -Infinity;
    let prevLow = Infinity;
    for (let j = i - donchianPeriod; j < i; j++) {
      if (candles[j].high > prevHigh) prevHigh = candles[j].high;
      if (candles[j].low < prevLow) prevLow = candles[j].low;
    }
    const c = candles[i];
    // Bearish Smash Day: swept above Donchian N high, closed back below prevHigh
    if (c.high > prevHigh && c.close < prevHigh) {
      signals.push({
        index: i,
        time: c.time,
        type: 'BEARISH',
        price: c.high,
        sweptLevel: prevHigh,
      });
    }
    // Bullish Smash Day: swept below Donchian N low, closed back above prevLow
    if (c.low < prevLow && c.close > prevLow) {
      signals.push({
        index: i,
        time: c.time,
        type: 'BULLISH',
        price: c.low,
        sweptLevel: prevLow,
      });
    }
  }
  return signals.slice(-12);
}

export function detectCandleTrigger(candle: Candle): CandleTriggerType {
  const totalRange = candle.high - candle.low;
  if (totalRange === 0) return 'NONE';

  const body = Math.abs(candle.close - candle.open);
  const effectiveBody = Math.max(body, totalRange * 0.08);
  const upperWick = candle.high - Math.max(candle.open, candle.close);
  const lowerWick = Math.min(candle.open, candle.close) - candle.low;

  const isGreen = candle.close > candle.open;
  const isRed = candle.close < candle.open;

  // Para COMPRA: Vela VERDE con mecha inferior larga (Martillo)
  if (isGreen && lowerWick >= effectiveBody * 1.4 && lowerWick > totalRange * 0.45 && upperWick <= totalRange * 0.28) {
    return 'HAMMER';
  }

  // Para VENTA: Vela ROJA con mecha superior larga (Estrella Fugaz)
  if (isRed && upperWick >= effectiveBody * 1.4 && upperWick > totalRange * 0.45 && lowerWick <= totalRange * 0.28) {
    return 'SHOOTING_STAR';
  }

  return 'NONE';
}

export function evaluateTrend(candles: Candle[], bollingerLength = 12): TrendDirection {
  if (candles.length < bollingerLength + 6) return 'LATERAL';

  const bb = calculateBollingerBands(candles, bollingerLength, 2.5);
  const recent = candles.slice(-14);
  const midNow = bb[bb.length - 1]?.middle;
  const midPrev = bb[bb.length - 6]?.middle;

  if (midNow == null || midPrev == null) return 'LATERAL';

  const lastClose = candles[candles.length - 1].close;
  const slopePct = ((midNow - midPrev) / midPrev) * 100;

  // Compare recent swing highs/lows
  const half = Math.floor(recent.length / 2);
  const firstHalfHigh = Math.max(...recent.slice(0, half).map((c) => c.high));
  const secondHalfHigh = Math.max(...recent.slice(half).map((c) => c.high));
  const firstHalfLow = Math.min(...recent.slice(0, half).map((c) => c.low));
  const secondHalfLow = Math.min(...recent.slice(half).map((c) => c.low));

  if (lastClose > midNow && slopePct > 0.015 && (secondHalfHigh >= firstHalfHigh || secondHalfLow > firstHalfLow)) {
    return 'ALCISTA';
  }
  if (lastClose < midNow && slopePct < -0.015 && (secondHalfLow <= firstHalfLow || secondHalfHigh < firstHalfHigh)) {
    return 'BAJISTA';
  }
  return 'LATERAL';
}

export function computeTopDownAnalysis(
  symbol: MarketSymbol,
  h4Candles: Candle[],
  h1Candles: Candle[],
  m15Candles: Candle[],
  config: IndicatorConfig,
  spreadOverride?: number,
  newsBlockActive?: boolean
): TopDownAnalysis {
  const h4Trend = evaluateTrend(h4Candles, config.bollingerLength);
  const h1Trend = evaluateTrend(h1Candles, config.bollingerLength);
  const m15Direction = evaluateTrend(m15Candles, config.bollingerLength);

  const h1Aligned = h4Trend !== 'LATERAL' && h1Trend === h4Trend;

  const bb = calculateBollingerBands(m15Candles, config.bollingerLength, config.bollingerStdDev);
  const wr = calculateWilliamsR(m15Candles, config.williamsPeriod);
  const fvgs = detectFVGs(m15Candles);
  const smashes = detectSmashDays(m15Candles, config.donchianPeriod);

  const lastM15 = m15Candles[m15Candles.length - 1];
  const prevClosedM15 = m15Candles[m15Candles.length - 2] || lastM15;
  const lastBB = bb[bb.length - 1];
  const lastWR = wr[wr.length - 1] ?? null;

  // Check Bollinger extreme or Dead Zone (línea negra central)
  let atBollingerExtreme: TopDownAnalysis['confluence']['atBollingerExtreme'] = 'NONE';
  if (lastM15 && lastBB?.upper != null && lastBB.lower != null && lastBB.middle != null) {
    const bandWidth = lastBB.upper - lastBB.lower;
    const distToLower = Math.abs(lastM15.low - lastBB.lower);
    const distToUpper = Math.abs(lastBB.upper - lastM15.high);
    const distToMiddle = Math.abs(lastM15.close - lastBB.middle);

    if (lastM15.low <= lastBB.lower || distToLower < bandWidth * 0.12) {
      atBollingerExtreme = 'LOWER_BUY';
    } else if (lastM15.high >= lastBB.upper || distToUpper < bandWidth * 0.12) {
      atBollingerExtreme = 'UPPER_SELL';
    } else if (distToMiddle < bandWidth * 0.14) {
      atBollingerExtreme = 'MIDDLE_DEAD_ZONE';
    }
  }

  // Check FVG confluence
  let inFVG = false;
  let fvgType: 'BULLISH' | 'BEARISH' | null = null;
  if (lastM15) {
    for (const z of fvgs) {
      if (lastM15.low <= z.top && lastM15.high >= z.bottom) {
        inFVG = true;
        fvgType = z.type;
        break;
      }
    }
  }

  // Check Smash Day liquidity sweep in last 3 candles
  const recentSmash = smashes.find((s) => s.index >= m15Candles.length - 3);
  const inLiquiditySweep = Boolean(recentSmash);
  const smashType = recentSmash ? recentSmash.type : null;

  // Williams %R zone
  let williamsZone: TopDownAnalysis['confluence']['williamsZone'] = 'NEUTRAL';
  if (lastWR !== null) {
    if (lastWR > config.williamsOverbought) williamsZone = 'SOBRECOMPRA';
    else if (lastWR < config.williamsOversold) williamsZone = 'SOBREVENTA';
  }

  // Check closed candle trigger (NUNCA entrar a mitad de vela; evaluar última vela cerrada)
  const closedPattern = prevClosedM15 ? detectCandleTrigger(prevClosedM15) : 'NONE';
  const liveFormingPattern = lastM15 ? detectCandleTrigger(lastM15) : 'NONE';

  const activeSpread = spreadOverride ?? symbol.typicalSpread;
  const spreadTooHigh = activeSpread > symbol.maxAllowedSpread;

  let verdict: TopDownAnalysis['verdict'] = 'SIN_CONFLUENCIA';
  let verdictReason = 'Esperando confluencia en zona extrema (FVG, Liquidez o Banda de Bollinger).';
  let triggerValidDir: 'BUY' | 'SELL' | 'NONE' = 'NONE';
  let triggerMessage = 'Sin vela de confirmación cerrada (Martillo / Estrella Fugaz).';

  if (symbol.isProhibited) {
    verdict = 'BLOQUEADO';
    verdictReason = symbol.prohibitionReason || 'Activo prohibido por el Manual Quant JR.';
  } else if (newsBlockActive) {
    verdict = 'BLOQUEADO';
    verdictReason = 'Ventana de noticia de alto impacto activa (NFP / CPI / FOMC). No operar.';
  } else if (spreadTooHigh) {
    verdict = 'BLOQUEADO';
    verdictReason = `Spread actual (${activeSpread.toFixed(2)}) supera el máximo permitido (${symbol.maxAllowedSpread}).`;
  } else if (h4Trend === 'LATERAL') {
    verdict = 'BLOQUEADO';
    verdictReason = 'H4 (El Jefe) en rango lateral sin tendencia macro definida.';
  } else if (!h1Aligned) {
    verdict = 'BLOQUEADO';
    verdictReason = `H1 (${h1Trend}) no está alineado con H4 (${h4Trend}). Regla Top-Down: NO SE OPERA.`;
  } else if (atBollingerExtreme === 'MIDDLE_DEAD_ZONE') {
    verdict = 'BLOQUEADO';
    verdictReason = 'Precio en zona muerta (línea central de Bollinger). Prohibido operar en el medio.';
  } else {
    // H4 and H1 are aligned!
    const bullishConfluence =
      h4Trend === 'ALCISTA' &&
      (atBollingerExtreme === 'LOWER_BUY' || fvgType === 'BULLISH' || smashType === 'BULLISH' || williamsZone === 'SOBREVENTA');

    const bearishConfluence =
      h4Trend === 'BAJISTA' &&
      (atBollingerExtreme === 'UPPER_SELL' || fvgType === 'BEARISH' || smashType === 'BEARISH' || williamsZone === 'SOBRECOMPRA');

    if (bullishConfluence) {
      if (closedPattern === 'HAMMER') {
        verdict = 'COMPRA';
        triggerValidDir = 'BUY';
        triggerMessage = 'Vela Martillo alcista confirmada al cierre en M15.';
        verdictReason = 'Embudo H4+H1 alcista alineado + Confluencia + Martillo confirmado.';
      } else if (liveFormingPattern === 'HAMMER') {
        verdict = 'ESPERAR_CIERRE';
        triggerMessage = 'Martillo en formación: espera el cierre del Reloj de Vela.';
        verdictReason = 'Confluencia alcista detectada. Esperando cierre de vela M15.';
      } else {
        verdict = 'ESPERAR_CIERRE';
        triggerMessage = 'En zona de compra: esperando vela VERDE con mecha inferior larga.';
        verdictReason = 'Zona de confluencia alcista activa. Aún falta el gatillo Martillo al cierre.';
      }
    } else if (bearishConfluence) {
      if (closedPattern === 'SHOOTING_STAR') {
        verdict = 'VENTA';
        triggerValidDir = 'SELL';
        triggerMessage = 'Estrella Fugaz bajista confirmada al cierre en M15.';
        verdictReason = 'Embudo H4+H1 bajista alineado + Confluencia + Estrella Fugaz confirmada.';
      } else if (liveFormingPattern === 'SHOOTING_STAR') {
        verdict = 'ESPERAR_CIERRE';
        triggerMessage = 'Estrella Fugaz en formación: espera el cierre del Reloj de Vela.';
        verdictReason = 'Confluencia bajista detectada. Esperando cierre de vela M15.';
      } else {
        verdict = 'ESPERAR_CIERRE';
        triggerMessage = 'En zona de venta: esperando vela ROJA con mecha superior larga.';
        verdictReason = 'Zona de confluencia bajista activa. Aún falta el gatillo Estrella Fugaz al cierre.';
      }
    }
  }

  const confluencesList: string[] = [];
  if (h1Aligned) confluencesList.push(`H4+H1 ${h4Trend}`);
  if (atBollingerExtreme === 'LOWER_BUY') confluencesList.push('Banda Roja BB(12,2.5)');
  if (atBollingerExtreme === 'UPPER_SELL') confluencesList.push('Banda Verde BB(12,2.5)');
  if (inFVG) confluencesList.push(fvgType === 'BULLISH' ? 'FVG Alcista' : 'FVG Bajista');
  if (inLiquiditySweep) confluencesList.push(smashType === 'BULLISH' ? 'Smash Day Alcista' : 'Smash Day Bajista');
  if (williamsZone === 'SOBREVENTA') confluencesList.push(`W%R ${lastWR?.toFixed(1)} (Sobreventa)`);
  if (williamsZone === 'SOBRECOMPRA') confluencesList.push(`W%R ${lastWR?.toFixed(1)} (Sobrecompra)`);
  if (closedPattern === 'HAMMER') confluencesList.push('Martillo Verde cerrado');
  if (closedPattern === 'SHOOTING_STAR') confluencesList.push('Estrella Fugaz Roja cerrada');

  const blocked = verdict === 'BLOQUEADO';
  const canOperate = (verdict === 'COMPRA' || verdict === 'VENTA') && !symbol.isProhibited && !newsBlockActive && !spreadTooHigh;

  return {
    h4Trend,
    h1Trend,
    h1Aligned,
    m15Direction,
    confluence: {
      inFVG,
      fvgType,
      inLiquiditySweep,
      smashType,
      atBollingerExtreme,
      williamsValue: lastWR,
      williamsZone,
    },
    trigger: {
      pattern: closedPattern !== 'NONE' ? closedPattern : liveFormingPattern,
      candleClosed: closedPattern !== 'NONE',
      validForDirection: triggerValidDir,
      message: triggerMessage,
    },
    verdict,
    verdictReason,
    blocked,
    blockReason: blocked ? verdictReason : null,
    canOperate,
    confluencesList,
  };
}

export function calculateEMA(candles: Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period || period < 1) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  result[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < candles.length; i++) {
    ema = (candles[i].close - ema) * k + ema;
    result[i] = ema;
  }
  return result;
}

export function calculateRSI(candles: Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period || period < 2) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      result[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      result[i] = 100 - 100 / (1 + rs);
    }
  }
  return result;
}

export function calculateMACD(
  candles: Candle[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MacdPoint[] {
  const fastEma = calculateEMA(candles, fastPeriod);
  const slowEma = calculateEMA(candles, slowPeriod);
  const macdRaw: (number | null)[] = candles.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    return f !== null && s !== null ? f - s : null;
  });

  const signalArr: (number | null)[] = new Array(candles.length).fill(null);
  const validIndices: number[] = [];
  macdRaw.forEach((v, idx) => {
    if (v !== null) validIndices.push(idx);
  });

  if (validIndices.length >= signalPeriod) {
    let sum = 0;
    for (let j = 0; j < signalPeriod; j++) {
      sum += macdRaw[validIndices[j]]!;
    }
    let sig = sum / signalPeriod;
    signalArr[validIndices[signalPeriod - 1]] = sig;
    const k = 2 / (signalPeriod + 1);
    for (let j = signalPeriod; j < validIndices.length; j++) {
      const idx = validIndices[j];
      sig = (macdRaw[idx]! - sig) * k + sig;
      signalArr[idx] = sig;
    }
  }

  return candles.map((c, i) => {
    const m = macdRaw[i];
    const s = signalArr[i];
    return {
      time: c.time,
      macd: m,
      signal: s,
      histogram: m !== null && s !== null ? m - s : null,
    };
  });
}

export function calculateATR(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period || period < 1) return result;

  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);
  }

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += trs[i];
  }
  let atr = sum / period;
  result[period - 1] = atr;

  for (let i = period; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    result[i] = atr;
  }
  return result;
}

export function calculateVWAP(candles: Candle[]): (number | null)[] {
  const result: (number | null)[] = [];
  let cumPV = 0;
  let cumV = 0;
  let lastDay = -1;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const day = Math.floor(c.time / 86400);
    if (day !== lastDay) {
      cumPV = 0;
      cumV = 0;
      lastDay = day;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const volProxy = Math.max(c.high - c.low, Math.abs(c.close - c.open), 1e-8);
    cumPV += typical * volProxy;
    cumV += volProxy;
    result.push(cumV > 0 ? cumPV / cumV : typical);
  }
  return result;
}

export function calculatePivotPoints(candles: Candle[]): PivotLevels | null {
  if (candles.length < 10) return null;
  const splitIdx = Math.max(0, candles.length - Math.min(48, Math.floor(candles.length * 0.4)));
  const refSlice = candles.slice(Math.max(0, splitIdx - 24), splitIdx);
  if (refSlice.length === 0) return null;

  let high = -Infinity;
  let low = Infinity;
  for (const c of refSlice) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
  }
  const close = refSlice[refSlice.length - 1].close;
  const pp = (high + low + close) / 3;
  const r1 = 2 * pp - low;
  const s1 = 2 * pp - high;
  const r2 = pp + (high - low);
  const s2 = pp - (high - low);
  return { pp, r1, r2, s1, s2 };
}

export function toHeikinAshi(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const res: Candle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (res[i - 1].open + res[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    res.push({
      time: c.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
  }
  return res;
}

