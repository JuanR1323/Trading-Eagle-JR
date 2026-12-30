import WebSocket from 'ws';
import { Candle, MarketSymbol } from '../src/types/trading';
import { TIMEFRAME_SECONDS } from '../src/data/markets';
import { getDerivWebSocketUrl } from './derivConfig';

export interface DerivSymbolFetchResult {
  symbolId: string;
  ok: boolean;
  h4: Candle[];
  h1: Candle[];
  m15: Candle[];
  fetchedAtMs: number;
  error?: string;
}

const DERIV_CACHE_TTL_MS = 18_000;
const symbolCache = new Map<string, DerivSymbolFetchResult>();

function getDerivWsUrl(): string {
  return getDerivWebSocketUrl();
}

/**
 * Fetches live H4, H1, and M15 candles from the official Deriv WebSocket API
 * over a single pooled batch connection for all requested Deriv-supported symbols.
 * Never returns simulated data: failed or closed markets return ok=false.
 */
export async function fetchDerivCandlesBatch(
  symbols: MarketSymbol[],
  counts?: { H4?: number; H1?: number; M15?: number },
  timeoutMs = 7500
): Promise<Map<string, DerivSymbolFetchResult>> {
  const out = new Map<string, DerivSymbolFetchResult>();
  const now = Date.now();
  const toFetch: MarketSymbol[] = [];

  for (const sym of symbols) {
    if (sym.feedType !== 'deriv') continue;
    const cached = symbolCache.get(sym.id);
    if (cached && now - cached.fetchedAtMs < DERIV_CACHE_TTL_MS && cached.ok) {
      out.set(sym.id, cached);
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length === 0) return out;

  const h4Count = counts?.H4 ?? 70;
  const h1Count = counts?.H1 ?? 90;
  const m15Count = counts?.M15 ?? 120;

  // Initialize placeholders
  for (const sym of toFetch) {
    out.set(sym.id, {
      symbolId: sym.id,
      ok: false,
      h4: [],
      h1: [],
      m15: [],
      fetchedAtMs: now,
    });
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const ws = new WebSocket(getDerivWsUrl());
    const pending = new Map<number, { symbolId: string; tf: 'H4' | 'H1' | 'M15' }>();
    let reqId = 1;
    let remaining = 0;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // ignore close errors
      }
      for (const sym of toFetch) {
        const entry = out.get(sym.id)!;
        entry.ok = entry.h4.length >= 20 && entry.h1.length >= 20 && entry.m15.length >= 24;
        entry.fetchedAtMs = Date.now();
        if (entry.ok) {
          symbolCache.set(sym.id, entry);
        }
      }
      resolve();
    };

    const timer = setTimeout(finish, timeoutMs);

    ws.on('open', () => {
      for (const sym of toFetch) {
        for (const tf of ['H4', 'H1', 'M15'] as const) {
          const id = reqId++;
          remaining++;
          pending.set(id, { symbolId: sym.id, tf });
          const count = tf === 'H4' ? h4Count : tf === 'H1' ? h1Count : m15Count;
          ws.send(
            JSON.stringify({
              ticks_history: sym.id,
              adjust_start_time: 1,
              count,
              end: 'latest',
              granularity: TIMEFRAME_SECONDS[tf],
              style: 'candles',
              req_id: id,
            })
          );
        }
      }
    });

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString('utf8'));
        const reqInfo = pending.get(Number(data?.req_id));
        if (!reqInfo) return;
        pending.delete(Number(data.req_id));
        remaining--;

        const entry = out.get(reqInfo.symbolId);
        if (entry) {
          if (data?.error) {
            entry.error = String(data.error?.message || 'Mercado no disponible en Deriv');
          } else if (data?.msg_type === 'candles' && Array.isArray(data.candles)) {
            const parsed: Candle[] = data.candles
              .map((c: any) => ({
                time: Number(c.epoch),
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
              }))
              .filter(
                (c: Candle) =>
                  Number.isFinite(c.time) &&
                  Number.isFinite(c.open) &&
                  Number.isFinite(c.high) &&
                  Number.isFinite(c.low) &&
                  Number.isFinite(c.close)
              );

            if (reqInfo.tf === 'H4') entry.h4 = parsed;
            if (reqInfo.tf === 'H1') entry.h1 = parsed;
            if (reqInfo.tf === 'M15') entry.m15 = parsed;
          }
        }

        if (remaining <= 0) {
          finish();
        }
      } catch {
        // ignore malformed frame
      }
    });

    ws.on('error', () => finish());
    ws.on('close', () => finish());
  });

  return out;
}
