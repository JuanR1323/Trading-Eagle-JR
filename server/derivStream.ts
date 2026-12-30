import WebSocket from 'ws';
import { Candle, MarketSymbol, Timeframe } from '../src/types/trading';
import { TIMEFRAME_SECONDS } from '../src/data/markets';
import { getDerivWebSocketUrl } from './derivConfig';

export type DerivStreamEvent =
  | { type: 'candles'; timeframe: Timeframe; candles: Candle[] }
  | { type: 'ohlc'; timeframe: Timeframe; candle: Candle };

interface StreamOptions {
  symbol: MarketSymbol;
  activeTimeframe: Timeframe;
  onEvent: (event: DerivStreamEvent) => void;
  onError: (message: string) => void;
}

function derivWebSocketUrl(): string {
  return getDerivWebSocketUrl();
}

function parseCandle(raw: any, openTime?: unknown): Candle | null {
  const candle = {
    time: Number(openTime ?? raw?.epoch),
    open: Number(raw?.open),
    high: Number(raw?.high),
    low: Number(raw?.low),
    close: Number(raw?.close),
  };
  return Object.values(candle).every(Number.isFinite) ? candle : null;
}

/** Relays public OHLC data; public market data does not require account authorization. */
export function openDerivMarketStream(options: StreamOptions): () => void {
  const { symbol, activeTimeframe, onEvent, onError } = options;
  const ws = new WebSocket(derivWebSocketUrl());
  const pending = new Map<number, Timeframe>();
  let requestId = 1;
  let historyStarted = false;
  let closed = false;

  const sendHistories = () => {
    if (historyStarted || ws.readyState !== WebSocket.OPEN) return;
    historyStarted = true;
    for (const timeframe of ['H4', 'H1', 'M15'] as const) {
      const id = requestId++;
      pending.set(id, timeframe);
      ws.send(JSON.stringify({
        ticks_history: symbol.id,
        adjust_start_time: 1,
        count: timeframe === 'M15' ? 140 : 100,
        end: 'latest',
        granularity: TIMEFRAME_SECONDS[timeframe],
        style: 'candles',
        subscribe: timeframe === activeTimeframe ? 1 : 0,
        req_id: id,
      }));
    }
  };

  const timeout = setTimeout(() => {
    onError('Deriv no respondió dentro del tiempo esperado.');
    ws.terminate();
  }, 15000);

  ws.on('open', () => {
    sendHistories();
  });

  ws.on('message', (raw) => {
    if (closed) return;
    try {
      const data = JSON.parse(raw.toString('utf8'));
      if (data?.error) {
        onError(String(data.error.message || 'Deriv rechazó la solicitud.'));
        return;
      }
      if (data?.msg_type === 'authorize') {
        sendHistories();
        return;
      }
      const timeframe = pending.get(Number(data?.req_id));
      if (data?.msg_type === 'candles' && timeframe && Array.isArray(data.candles)) {
        clearTimeout(timeout);
        const candles = data.candles
          .map((item: unknown) => parseCandle(item))
          .filter((item: Candle | null): item is Candle => item !== null);
        onEvent({ type: 'candles', timeframe, candles });
      }
      if (data?.msg_type === 'ohlc' && data.ohlc) {
        const granularity = Number(data.ohlc.granularity);
        const tf: Timeframe = granularity === 14400 ? 'H4' : granularity === 3600 ? 'H1' : 'M15';
        const candle = parseCandle(data.ohlc, data.ohlc.open_time);
        if (candle) {
          clearTimeout(timeout);
          onEvent({ type: 'ohlc', timeframe: tf, candle });
        }
      }
    } catch {
      // Ignore malformed upstream frames without exposing implementation details.
    }
  });

  ws.on('error', () => onError('No se pudo conectar con Deriv.'));
  ws.on('close', () => clearTimeout(timeout));

  return () => {
    closed = true;
    clearTimeout(timeout);
    pending.clear();
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
  };
}
