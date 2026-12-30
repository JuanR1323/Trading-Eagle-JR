import { TIMEFRAME_SECONDS } from '../data/markets';
import { Candle, FeedSource, MarketSymbol, Timeframe } from '../types/trading';

// Deterministic PRNG for realistic reproducible fallback & Weltrade synthetic indices
function mulberry32(seed: number) {
  let a = seed;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Generates realistic multi-timeframe candles anchored to the current real UTC bucket
 * so the Reloj de Vela countdown matches exact wall-clock M15/H1/H4 closes.
 */
export function generateSyntheticCandles(
  symbol: MarketSymbol,
  timeframe: Timeframe,
  count = 130
): Candle[] {
  const stepSec = TIMEFRAME_SECONDS[timeframe];
  const nowSec = Math.floor(Date.now() / 1000);
  const currentBucket = Math.floor(nowSec / stepSec) * stepSec;

  const seed = hashString(`${symbol.id}-${timeframe}`);
  const rand = mulberry32(seed);

  const tfScale = timeframe === 'M15' ? 1 : timeframe === 'H1' ? 1.85 : 3.4;
  const vol = symbol.volatility * tfScale;

  // Create a coherent macro wave so H4/H1/M15 show realistic trends, FVGs, and liquidity sweeps
  const candles: Candle[] = [];
  let price = symbol.basePrice;
  const phaseOffset = (hashString(symbol.id) % 100) / 15;

  for (let i = count - 1; i >= 0; i--) {
    const t = currentBucket - i * stepSec;
    const wave =
      Math.sin((t / (stepSec * 14)) + phaseOffset) * 0.38 +
      Math.cos((t / (stepSec * 36)) + phaseOffset) * 0.28;

    const drift = wave * vol * 0.45;
    const shock = (rand() - 0.5) * vol * 1.65;

    // Occasional FVG impulse or Boom/Crash/GainX/PainX spike
    let impulse = 0;
    const r = rand();
    if (symbol.id.includes('BOOM') || symbol.id.includes('GAINX')) {
      if (r > 0.91) impulse = vol * (2.6 + rand() * 1.8);
    } else if (symbol.id.includes('CRASH') || symbol.id.includes('PAINX')) {
      if (r > 0.91) impulse = -vol * (2.6 + rand() * 1.8);
    } else if (r > 0.93) {
      impulse = (rand() > 0.5 ? 1 : -1) * vol * 2.1;
    }

    const open = price;
    let close = Math.max(symbol.basePrice * 0.1, open + drift + shock + impulse);

    const bodySize = Math.abs(close - open);
    const upperWick = rand() * vol * (r > 0.84 ? 1.8 : 0.7);
    const lowerWick = rand() * vol * (r < 0.16 ? 1.8 : 0.7);

    const high = Math.max(open, close) + upperWick;
    const low = Math.max(symbol.basePrice * 0.05, Math.min(open, close) - lowerWick);

    // Ensure non-zero body occasionally
    if (bodySize < vol * 0.03) {
      close = open + (rand() > 0.5 ? 1 : -1) * vol * 0.12;
    }

    candles.push({
      time: t,
      open: Number(open.toFixed(symbol.decimals)),
      high: Number(high.toFixed(symbol.decimals)),
      low: Number(low.toFixed(symbol.decimals)),
      close: Number(close.toFixed(symbol.decimals)),
    });

    price = close;
  }

  return candles;
}

export interface MultiTimeframeState {
  h4: Candle[];
  h1: Candle[];
  m15: Candle[];
  source: FeedSource;
  liveSpread: number;
}

type FeedListener = (state: MultiTimeframeState) => void;

export class QuantMarketFeed {
  private events: EventSource | null = null;
  private activeSymbol: MarketSymbol | null = null;
  private activeTimeframe: Timeframe = 'M15';
  private listeners = new Set<FeedListener>();
  private simInterval: number | null = null;
  private wsTimeout: number | null = null;
  private state: MultiTimeframeState = {
    h4: [],
    h1: [],
    m15: [],
    source: 'fallback_sim',
    liveSpread: 0,
  };
  private reqIdCounter = 1;
  private pendingRequests = new Map<number, Timeframe>();

  public subscribe(listener: FeedListener): () => void {
    this.listeners.add(listener);
    if (this.state.m15.length > 0) {
      listener(this.state);
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const cb of this.listeners) {
      cb({
        h4: [...this.state.h4],
        h1: [...this.state.h1],
        m15: [...this.state.m15],
        source: this.state.source,
        liveSpread: this.state.liveSpread,
      });
    }
  }

  public connect(symbol: MarketSymbol, timeframe: Timeframe) {
    this.cleanup();
    this.activeSymbol = symbol;
    this.activeTimeframe = timeframe;

    // Seed immediate realistic state while WS connects (zero blank loading flicker)
    this.state = {
      h4: generateSyntheticCandles(symbol, 'H4', 90),
      h1: generateSyntheticCandles(symbol, 'H1', 100),
      m15: generateSyntheticCandles(symbol, 'M15', 130),
      source: symbol.feedType === 'weltrade' ? 'weltrade_sim' : 'fallback_sim',
      liveSpread: symbol.typicalSpread,
    };
    this.emit();

    if (symbol.feedType === 'weltrade') {
      this.startLiveSimulationLoop(symbol);
      return;
    }

    this.connectDerivWS(symbol, timeframe);
  }

  private connectDerivWS(symbol: MarketSymbol, activeTf: Timeframe) {
    try {
      const params = new URLSearchParams({ symbol: symbol.id, timeframe: activeTf });
      const events = new EventSource(`/api/deriv/stream?${params.toString()}`);
      this.events = events;

      this.wsTimeout = window.setTimeout(() => {
        if (this.state.source !== 'deriv_ws') this.startLiveSimulationLoop(symbol);
      }, 10000);

      events.onmessage = (event) => {
        if (this.events !== events) return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'candles' && Array.isArray(data.candles)) {
            const tf = data.timeframe as Timeframe;
            if (!['H4', 'H1', 'M15'].includes(tf)) return;
            if (this.wsTimeout) {
              clearTimeout(this.wsTimeout);
              this.wsTimeout = null;
            }
            if (tf === 'H4') this.state.h4 = data.candles;
            if (tf === 'H1') this.state.h1 = data.candles;
            if (tf === 'M15') this.state.m15 = data.candles;
            this.state.source = 'deriv_ws';
            this.state.liveSpread = symbol.typicalSpread;
            this.emit();
          }
          if (data.type === 'ohlc' && data.candle) {
            const tf = data.timeframe as Timeframe;
            if (!['H4', 'H1', 'M15'].includes(tf)) return;
            this.upsertCandle(tf, data.candle);
            this.mirrorLivePriceToOtherTFs(tf, Number(data.candle.close));
            this.state.source = 'deriv_ws';
            this.state.liveSpread = symbol.typicalSpread;
            this.emit();
          }
        } catch {
          // Ignore malformed frames from the local relay.
        }
      };

      events.onerror = () => {
        if (this.events === events && this.state.source !== 'deriv_ws') {
          this.startLiveSimulationLoop(symbol);
        }
      };
    } catch {
      this.startLiveSimulationLoop(symbol);
    }
  }

  private upsertCandle(tf: Timeframe, candle: Candle) {
    const arr = tf === 'H4' ? this.state.h4 : tf === 'H1' ? this.state.h1 : this.state.m15;
    if (arr.length === 0) {
      arr.push(candle);
      return;
    }
    const last = arr[arr.length - 1];
    if (last.time === candle.time) {
      arr[arr.length - 1] = candle;
    } else if (candle.time > last.time) {
      arr.push(candle);
      if (arr.length > 180) arr.shift();
    }
  }

  private mirrorLivePriceToOtherTFs(updatedTf: Timeframe, price: number) {
    const tfs: Timeframe[] = ['H4', 'H1', 'M15'];
    for (const tf of tfs) {
      if (tf === updatedTf) continue;
      const arr = tf === 'H4' ? this.state.h4 : tf === 'H1' ? this.state.h1 : this.state.m15;
      const step = TIMEFRAME_SECONDS[tf];
      const bucket = Math.floor(Date.now() / 1000 / step) * step;
      if (arr.length > 0) {
        const last = arr[arr.length - 1];
        if (last.time === bucket) {
          last.close = price;
          last.high = Math.max(last.high, price);
          last.low = Math.min(last.low, price);
        } else if (bucket > last.time) {
          arr.push({
            time: bucket,
            open: last.close,
            high: Math.max(last.close, price),
            low: Math.min(last.close, price),
            close: price,
          });
        }
      }
    }
  }

  private startLiveSimulationLoop(symbol: MarketSymbol) {
    if (this.simInterval) clearInterval(this.simInterval);
    this.state.source = symbol.feedType === 'weltrade' ? 'weltrade_sim' : 'fallback_sim';

    this.simInterval = window.setInterval(() => {
      if (!this.activeSymbol || this.activeSymbol.id !== symbol.id) return;

      const tfs: Timeframe[] = ['M15', 'H1', 'H4'];
      const m15Arr = this.state.m15;
      if (m15Arr.length === 0) return;

      const last = m15Arr[m15Arr.length - 1];
      const tickDelta = (Math.random() - 0.495) * symbol.volatility * 0.24;
      const newClose = Number(
        Math.max(symbol.basePrice * 0.1, last.close + tickDelta).toFixed(symbol.decimals)
      );

      const nowSec = Math.floor(Date.now() / 1000);
      for (const tf of tfs) {
        const arr = tf === 'H4' ? this.state.h4 : tf === 'H1' ? this.state.h1 : this.state.m15;
        const step = TIMEFRAME_SECONDS[tf];
        const bucket = Math.floor(nowSec / step) * step;
        const cur = arr[arr.length - 1];
        if (!cur) continue;

        if (bucket > cur.time) {
          arr.push({
            time: bucket,
            open: cur.close,
            high: Math.max(cur.close, newClose),
            low: Math.min(cur.close, newClose),
            close: newClose,
          });
          if (arr.length > 180) arr.shift();
        } else {
          cur.close = newClose;
          cur.high = Math.max(cur.high, newClose);
          cur.low = Math.min(cur.low, newClose);
        }
      }

      // Dynamic spread fluctuation
      this.state.liveSpread = Number(
        (symbol.typicalSpread * (0.85 + Math.random() * 0.4)).toFixed(2)
      );
      this.emit();
    }, 1000);
  }

  public cleanup() {
    if (this.wsTimeout) {
      clearTimeout(this.wsTimeout);
      this.wsTimeout = null;
    }
    if (this.simInterval) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
    if (this.events) {
      this.events.close();
      this.events = null;
    }
    this.pendingRequests.clear();
  }
}

export function formatPrice(price: number, decimals: number): string {
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function getCandleRemainingSeconds(timeframe: Timeframe): {
  remaining: number;
  total: number;
  formatted: string;
} {
  const total = TIMEFRAME_SECONDS[timeframe];
  const nowSec = Math.floor(Date.now() / 1000);
  const elapsed = nowSec % total;
  const remaining = total - elapsed;

  const hours = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const formatted =
    hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;

  return { remaining, total, formatted };
}
