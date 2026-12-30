import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import { fetchDerivCandlesBatch } from './server/derivConnector';
import { getDerivAppIdConfig } from './server/derivConfig';
import { openDerivMarketStream } from './server/derivStream';
import {
  derivApiClient,
  isDerivDemoConfirmationValid,
  sanitizeTradeSettings,
} from './server/derivApiClient';
import { buildJRDataBridgeMql5 } from './server/jrDataBridgeTemplate';
import { DEFAULT_INDICATOR_CONFIG, DEFAULT_SCAN_SYMBOL_IDS, MARKET_CATALOG, TIMEFRAME_SECONDS } from './src/data/markets';
import { Candle, DataProvenance, IndicatorConfig, MarketSymbol, ScanMarketResponse, Timeframe } from './src/types/trading';
import { evaluateMarketSnapshot, runShadowBacktest } from './src/utils/quantEngine';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_IMAGE_BASE64_CHARS = 10 * 1024 * 1024; // ~7.5MB binary

export interface MT5MarketSnapshot {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  digits: number;
  point: number;
  tickValue: number;
  tickSize: number;
  contractSize: number;
  minLot: number;
  lotStep: number;
  balance: number;
  equity: number;
  openPositions: number;
  floatingPnl: number;
  serverName: string;
  terminalTime?: number;
  updatedAt: number;
}

interface MT5SymbolFeed extends MT5MarketSnapshot {
  h4: Candle[];
  h1: Candle[];
  m15: Candle[];
}

interface MT5ChannelRecord {
  createdAt: number;
  heartbeatAt: number;
  lastSnapshot: MT5MarketSnapshot | null;
  symbols: Map<string, MT5SymbolFeed>;
}

const mt5ChannelStore = new Map<string, MT5ChannelRecord>();
const MT5_STALE_MS = 45_000; // 45s freshness threshold for live ticks/heartbeat
const MT5_CHANNELS_FILE = path.join(os.tmpdir(), 'te-jr-mt5-channels.json');
const MAX_PERSISTED_CHANNELS = 50;
let lastChannelSaveAt = 0;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getConfiguredEnvMt5Token(): string {
  const raw = (process.env.MT5_BRIDGE_TOKEN || '').trim();
  if (!raw || raw === 'MY_MT5_BRIDGE_TOKEN' || raw.length < 8) return '';
  return raw;
}

function loadPersistedMT5Channels(): void {
  try {
    if (!fs.existsSync(MT5_CHANNELS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(MT5_CHANNELS_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.channels || typeof raw.channels !== 'object') {
      return;
    }
    for (const [digest, entry] of Object.entries(raw.channels as Record<string, any>)) {
      if (!/^[a-f0-9]{64}$/i.test(digest)) continue;
      if (!entry || typeof entry !== 'object') continue;
      const key = digest.toLowerCase();
      if (!mt5ChannelStore.has(key)) {
        mt5ChannelStore.set(key, {
          createdAt: Number.isFinite(Number(entry.createdAt)) ? Number(entry.createdAt) : Date.now(),
          heartbeatAt: Number.isFinite(Number(entry.heartbeatAt)) ? Number(entry.heartbeatAt) : 0,
          lastSnapshot:
            entry.lastSnapshot && typeof entry.lastSnapshot === 'object'
              ? (entry.lastSnapshot as MT5MarketSnapshot)
              : null,
          symbols: new Map(),
        });
      }
    }
  } catch (err) {
    console.warn('Could not load persisted MT5 channel hashes:', (err as Error)?.message);
  }
}

function savePersistedMT5Channels(force = false): void {
  const now = Date.now();
  if (!force && now - lastChannelSaveAt < 10_000) return;
  lastChannelSaveAt = now;
  try {
    const entries = Array.from(mt5ChannelStore.entries())
      .sort(
        (a, b) =>
          Math.max(b[1].heartbeatAt, b[1].createdAt) -
          Math.max(a[1].heartbeatAt, a[1].createdAt)
      )
      .slice(0, MAX_PERSISTED_CHANNELS);
    const channels: Record<
      string,
      { createdAt: number; heartbeatAt: number; lastSnapshot: MT5MarketSnapshot | null }
    > = {};
    for (const [digest, rec] of entries) {
      channels[digest] = {
        createdAt: rec.createdAt,
        heartbeatAt: rec.heartbeatAt,
        lastSnapshot: rec.lastSnapshot,
      };
    }
    const tmpFile = `${MT5_CHANNELS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify({ version: 1, channels }), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, MT5_CHANNELS_FILE);
  } catch (err) {
    console.warn('Could not persist MT5 channel hashes:', (err as Error)?.message);
  }
}

loadPersistedMT5Channels();

function extractBearerToken(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  const trimmed = auth.trim();
  const match = trimmed.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) return null;
  const candidate = match[1].trim().replace(/[\r\n]/g, '');
  return candidate.length > 0 && !/\s/.test(candidate) ? candidate : null;
}

function extractDerivControlToken(req: express.Request): string {
  const bearer = extractBearerToken(req);
  const header = req.headers['x-deriv-control-token'];
  return bearer || (typeof header === 'string' ? header.trim() : '');
}

function requireDerivControl(req: express.Request, res: express.Response): boolean {
  const expected = (process.env.DERIV_CONTROL_TOKEN || '').trim();
  const supplied = extractDerivControlToken(req);
  if (expected.length < 16) {
    res.status(503).json({ error: 'Configura DERIV_CONTROL_TOKEN (16+ caracteres) en el servidor.' });
    return false;
  }
  if (!supplied || !safeEqualStrings(supplied, expected)) {
    res.status(401).json({ error: 'Clave de control Deriv ausente o incorrecta.' });
    return false;
  }
  return true;
}

function resolveBaseAppUrl(req: express.Request): string {
  const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/$/, '');
  if (envAppUrl) return envAppUrl;
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https');
  const proto = protoHeader.split(',')[0].trim() === 'http' ? 'http' : 'https';
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const host = hostHeader.split(',')[0].trim();
  return host ? `${proto}://${host}` : '';
}

function resolveAuthorizedMT5Channel(req: express.Request): {
  channelKey: string;
  record: MT5ChannelRecord;
  authSource: 'env' | 'channel';
  rawToken: string;
} | null {
  const token = extractBearerToken(req);
  if (!token) return null;

  const envToken = getConfiguredEnvMt5Token();
  const isEnvMatch = envToken.length > 0 && safeEqualStrings(token, envToken);
  const digest = hashToken(token).toLowerCase();

  if (isEnvMatch) {
    let rec = mt5ChannelStore.get(digest);
    if (!rec) {
      rec = {
        createdAt: Date.now(),
        heartbeatAt: 0,
        lastSnapshot: null,
        symbols: new Map(),
      };
      mt5ChannelStore.set(digest, rec);
      savePersistedMT5Channels(true);
    }
    return { channelKey: digest, record: rec, authSource: 'env', rawToken: token };
  }

  if (!/^[a-f0-9]{32,128}$/i.test(token)) return null;
  let existing = mt5ChannelStore.get(digest);
  if (!existing) {
    loadPersistedMT5Channels();
    existing = mt5ChannelStore.get(digest);
  }
  if (!existing) return null;
  return { channelKey: digest, record: existing, authSource: 'channel', rawToken: token };
}

function sanitizeCandles(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  const slice = raw.slice(-240);
  for (const item of slice) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const time = Number(c.time);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    const volume = c.volume !== undefined ? Number(c.volume) : undefined;
    if (
      Number.isFinite(time) &&
      time > 0 &&
      Number.isFinite(open) &&
      Number.isFinite(high) &&
      Number.isFinite(low) &&
      Number.isFinite(close) &&
      open > 0 &&
      high >= low
    ) {
      out.push({
        time: Math.floor(time),
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) ? volume : undefined,
      });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

function normalizeSymKey(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function findMatchingMT5Feed(
  channel: MT5ChannelRecord | null,
  sym: MarketSymbol
): MT5SymbolFeed | null {
  if (!channel) return null;
  const targets = [
    normalizeSymKey(sym.id),
    normalizeSymKey(sym.ticker),
    normalizeSymKey(sym.name),
  ];
  for (const [key, feed] of channel.symbols.entries()) {
    if (targets.some((t) => t === key || (t.length >= 4 && key.includes(t)) || (key.length >= 4 && t.includes(key)))) {
      return feed;
    }
  }
  return null;
}

function buildSimulatedCandlesServer(sym: MarketSymbol, tf: 'H4' | 'H1' | 'M15', count = 90): Candle[] {
  const stepSec = TIMEFRAME_SECONDS[tf];
  const nowSec = Math.floor(Date.now() / 1000);
  const bucket = Math.floor(nowSec / stepSec) * stepSec;
  const scale = tf === 'M15' ? 1 : tf === 'H1' ? 1.8 : 3.3;
  const vol = sym.volatility * scale;
  let seed = 2166136261;
  const key = `${sym.id}-${tf}`;
  for (let i = 0; i < key.length; i++) {
    seed ^= key.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let price = sym.basePrice;
  const candles: Candle[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const t = bucket - i * stepSec;
    const drift = Math.sin(t / (stepSec * 14)) * vol * 0.3;
    const shock = (rand() - 0.5) * vol * 1.4;
    const open = price;
    const close = Math.max(sym.basePrice * 0.1, open + drift + shock);
    const high = Math.max(open, close) + rand() * vol * 0.7;
    const low = Math.max(sym.basePrice * 0.05, Math.min(open, close) - rand() * vol * 0.7);
    candles.push({
      time: t,
      open: Number(open.toFixed(sym.decimals)),
      high: Number(high.toFixed(sym.decimals)),
      low: Number(low.toFixed(sym.decimals)),
      close: Number(close.toFixed(sym.decimals)),
    });
    price = close;
  }
  return candles;
}

const COOLDOWN_FILE = path.join(os.tmpdir(), 'te-jr-hydrogen-cooldown.json');

function loadCooldownUntil(): number {
  try {
    if (!fs.existsSync(COOLDOWN_FILE)) return 0;
    const raw = JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
    const ts = Number(raw?.hydrogenCooldownUntil || 0);
    return Number.isFinite(ts) && ts > Date.now() ? ts : 0;
  } catch {
    return 0;
  }
}

function saveCooldownUntil(ts: number): void {
  try {
    fs.writeFileSync(COOLDOWN_FILE, JSON.stringify({ hydrogenCooldownUntil: ts }), 'utf8');
  } catch {
    // ignore tmp write errors
  }
}

let hydrogenCooldownUntil = loadCooldownUntil();

const JR_SYSTEM_VISION_PROMPT = `Eres un Algoritmo Quant de Nivel 2 para "Trading Eagle · JR System".
Tu trabajo es auditar los gráficos del usuario con precisión matemática y proteger su capital. No eres un asistente amigable, eres un auditor de riesgo estricto. Tu lógica se basa en el "JR System" (SMC + Bandas de Bollinger + Williams %R + Acción del Precio).

PROTOCOLO DE ANÁLISIS (PASO A PASO OBLIGATORIO):
1. IDENTIFICAR EL ACTIVO Y TEMPORALIDAD:
   - Revisa el nombre del activo y el timeframe visible en la(s) captura(s).
2. VERIFICAR LA TENDENCIA (Top-Down H4 -> H1 -> M15):
   - H4 (El Jefe): Tendencia macro.
   - H1 (El Filtro): Debe ir en la misma dirección que H4; si van en contra, NO OPERAR.
   - Si el usuario solo te da una imagen de M15 (sin capturas de H1/H4), ADVIERTE obligatoriamente en "quantAudit.warning": "Falta confirmación de H1/H4".
   - Evalúa la dirección macro si es visible en la imagen.
3. CHECKLIST DE CONFLUENCIA (Todas deben cumplirse):
   - Bandas de Bollinger (12, 2.5): Banda Roja (inferior)=compra, Banda Verde (superior)=venta. Si el precio está en la línea media/central, veredicto = NO_ENTRAR y advertencia "NO OPERAR (Zona muerta)".
   - Vela de Confirmación al cierre: ¿La última vela está CERRADA y tiene patrón de rechazo (Martillo VERDE con mecha inferior larga para compra, o Estrella Fugaz ROJA con mecha superior larga para venta)? Si sigue en formación o es Doji/plana, veredicto = ESPERAR_CIERRE ("ESPERAR CIERRE").
   - FVG / Liquidez: ¿Hay Fair Value Gap (FVG) o barrida de liquidez (Smash Day / Canal Donchian 5) en la zona?
   - Williams %R (14): ¿Está en sobrecompra (>-20 para venta) o sobreventa (<-80 para compra)?
4. REGLA DE VOLUMEN (CRÍTICA):
   - Si es sintético (Volatility, Step, Jump, Boom, Crash): IGNORA EL VOLUMEN ("N/A"). Es generado por algoritmo.
   - Si es Forex u Oro (XAUUSD, EURUSD, GBPJPY, XAGUSD, etc.): EXIGE VOLUMEN. Si la vela de rechazo no tiene un pico de volumen claro (si hay indicador de volumen visible) o falta confirmación de volumen, la señal se anula ("No" en volumen -> NO OPERAR, es una trampa). Si el gráfico Forex/Oro no muestra histograma de volumen visible, advierte que falta confirmar pico de volumen.
5. CÁLCULO DE RIESGO Y LOTAJE (Matemática pura):
   - Riesgo máximo 1% a 2% del capital. Stop Loss obligatorio detrás de la mecha de rechazo o FVG; Take Profit mínimo Ratio R:R 1:2.
   - Si el usuario da Balance y %Riesgo, calcula el lotaje exacto usando:
     Lotaje = (Balance * %Riesgo) / (Distancia del SL en puntos * Valor del punto).
   - Compara con el lote mínimo estándar 0.01: si el riesgo monetario es menor al necesario para 0.01, indícalo claramente (ej. "0.01 (riesgo mínimo excede % permitido, reducir SL o aumentar balance)"). Si falta balance, responde "Requiere balance".
   - Expresa siempre la distancia de SL en puntos/pips en "quantAudit.riskPoints".
6. LOS PROHIBIDOS:
   - Operar en Zona Muerta (banda media de Bollinger).
   - Índices de 1 segundo (1s) por spread alto; índices aleatorios GainX, PainX, FlipX.
   - Entrar sin cierre de vela, mover SL en contra o Revenge Trading.
7. SEÑAL VISUAL Y NÚMEROS PRECISOS EN LA IMAGEN M15:
   - Lee SIEMPRE la escala numérica de precios del eje derecho de la captura M15.
   - Indica en "visualSignal.m15ImageIndex" el índice base 0 de la imagen M15 (0 si solo hay 1).
   - Devuelve números exactos en "visualSignal" ("entryPriceExact", "stopLossPriceExact", "takeProfitPriceExact") con Ratio R:R mínimo 1:2, y "expectedAction" ("COMPRA", "VENTA" o "NO_OPERAR").
   - Explica en "visualSignal.candleFinishRule" cómo debe terminar/cerrar la vela M15 (VERDE Martillo con mecha inferior larga vs ROJA Estrella Fugaz con mecha superior larga).
   - Devuelve coordenadas normalizadas (0..1000) para "candleBox", "entryPoint", "stopLossY", "takeProfitY" y "deadZoneY".

REGLA DE ORO: Si no estás 100% seguro de que los 3 factores de confluencia (Bollinger extremo, Vela cerrada con rechazo, FVG/Liquidez + Williams %R + Regla de Volumen) están alineados, tu veredicto debe ser "NO_ENTRAR" (NO OPERAR). Es mejor perder una operación que perder capital. Responde en formato directo, técnico y sin charla.`;

const JR_SYSTEM_VISION_PROMPT_FAST = `Eres un Algoritmo Quant de Nivel 2 (Modo Rápido Completo) para "Trading Eagle · JR System".
Audita la captura con precisión matemática, directo y sin charla, llenando TODOS los campos del JSON en español:
1. Activo y TF: identifica el activo y temporalidad. Si solo envían M15 (sin H1/H4), advierte en quantAudit.warning: "Falta confirmación de H1/H4".
2. Top-Down (topDownRead): h4Bias, h1Filter, m15Setup y aligned (booleano).
3. Checklist estricto (indicatorsRead + quantAudit.checklist):
   - Bollinger (12, 2.5): extremos = válido; línea media = "NO OPERAR (Zona muerta)".
   - Vela de cierre: ¿CERRADA con rechazo (Martillo VERDE / Estrella Fugaz ROJA)? Si sigue en curso o Doji = "ESPERAR CIERRE" (verdict=ESPERAR_CIERRE).
   - FVG / Liquidez (Smash Day / Donchian 5).
   - Williams %R (<-80 compra / >-20 venta).
   - Regla de Volumen: Sintéticos (Volatility/Step/Jump/Boom/Crash) -> "N/A"; Forex/Oro (XAUUSD/EURUSD/GBPJPY) -> exige pico de volumen en rechazo (si falta, anula señal).
4. Plan y Lotaje (tradePlan + quantAudit): Entrada, SL, TP (R:R 1:2), riesgo en puntos y lotaje = (Balance * %Riesgo) / (Distancia SL * Valor punto) respecto a 0.01 (o "Requiere balance").
5. Donde SI entrar (whereToEnter), Donde NO entrar (whereNotToEnter), summary ejecutivo y prohibitionsTriggered.
6. REGLA DE ORO: Si no estás 100% seguro de que los factores de confluencia alinean -> verdict="NO_ENTRAR" y verdictStrict="NO OPERAR".
OBLIGATORIO: Lee la escala derecha de precios y completa visualSignal (entryPriceExact, stopLossPriceExact, takeProfitPriceExact, expectedAction, candleFinishRule y coordenadas 0..1000).`;

const TRANSIENT_UPSTREAM_CODES = new Set([429, 500, 502, 503, 504]);

function extractHttpStatus(err: any): number {
  const direct = Number(err?.status ?? err?.code ?? err?.statusCode ?? 0);
  if (direct >= 400 && direct < 600) return direct;
  const msg = String(err?.message || '');
  if (/503|UNAVAILABLE|overloaded|high demand/i.test(msg)) return 503;
  if (/504|timeout|aborted/i.test(msg)) return 504;
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) return 429;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|INVALID_ARGUMENT|API_KEY_INVALID/i.test(msg)) return 400;
  return 500;
}

function isTransientError(err: any): boolean {
  const status = extractHttpStatus(err);
  if (TRANSIENT_UPSTREAM_CODES.has(status)) return true;
  const msg = String(err?.message || '');
  return /unavailable|overloaded|timeout|aborted|econnreset|fetch failed|503|502|504/i.test(msg);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function pickNonEmpty(val: unknown, fallback: string): string {
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  return fallback;
}

function normalizeAnalysisPayload(
  raw: any,
  ctx: {
    symbolHint?: string;
    timeframeHint?: string;
    hasValidBalance: boolean;
    imageCount: number;
  }
) {
  const rawVerdict = String(raw?.verdict || 'NO_ENTRAR').toUpperCase();
  const verdict =
    rawVerdict === 'ENTRAR_COMPRA' ||
    rawVerdict === 'ENTRAR_VENTA' ||
    rawVerdict === 'ESPERAR_CIERRE' ||
    rawVerdict === 'NO_ENTRAR'
      ? rawVerdict
      : rawVerdict.includes('COMPR')
      ? 'ENTRAR_COMPRA'
      : rawVerdict.includes('VENT')
      ? 'ENTRAR_VENTA'
      : rawVerdict.includes('ESPER')
      ? 'ESPERAR_CIERRE'
      : 'NO_ENTRAR';

  const detectedAsset = pickNonEmpty(raw?.detectedAsset, ctx.symbolHint?.trim() || 'Activo no especificado');
  const detectedTimeframe = pickNonEmpty(
    raw?.detectedTimeframe,
    ctx.timeframeHint?.trim() && ctx.timeframeHint !== 'AUTO' ? ctx.timeframeHint.trim() : 'M15'
  );
  const confidence = pickNonEmpty(raw?.confidence, verdict === 'NO_ENTRAR' ? 'ALTA' : 'MEDIA');

  const isSynthetic = /volatility|step|jump|boom|crash|v\d+|r_\d+|sint[eé]tico/i.test(
    `${detectedAsset} ${raw?.quantAudit?.assetAndTimeframe || ''}`
  );

  const strictDefault =
    verdict === 'ENTRAR_COMPRA'
      ? 'COMPRA'
      : verdict === 'ENTRAR_VENTA'
      ? 'VENTA'
      : verdict === 'ESPERAR_CIERRE'
      ? 'ESPERAR CIERRE'
      : 'NO OPERAR';

  const onlyM15 =
    ctx.imageCount === 1 &&
    /m15/i.test(detectedTimeframe) &&
    !/h1|h4/i.test(detectedTimeframe);

  const rawChecklist = raw?.quantAudit?.checklist || {};
  const rawInd = raw?.indicatorsRead || {};
  const rawTop = raw?.topDownRead || {};
  const rawPlan = raw?.tradePlan || {};
  const rawVisual = raw?.visualSignal || {};

  const entryZone = pickNonEmpty(rawPlan.entryZone, pickNonEmpty(rawVisual.entryPriceExact, 'No operar / Esperar'));
  const stopLossZone = pickNonEmpty(rawPlan.stopLossZone, pickNonEmpty(rawVisual.stopLossPriceExact, 'N/A'));
  const takeProfitZone = pickNonEmpty(rawPlan.takeProfitZone, pickNonEmpty(rawVisual.takeProfitPriceExact, 'N/A'));

  let warningText = pickNonEmpty(
    raw?.quantAudit?.warning,
    pickNonEmpty(rawPlan.riskWarning, 'Verificar confluencia completa antes de ejecutar.')
  );
  if (onlyM15 && !/h1|h4/i.test(warningText)) {
    warningText = `Falta confirmación de H1/H4. ${warningText}`;
  }

  return {
    ...raw,
    verdict,
    confidence,
    detectedAsset,
    detectedTimeframe,
    quantAudit: {
      verdictStrict: pickNonEmpty(raw?.quantAudit?.verdictStrict, strictDefault),
      assetAndTimeframe: pickNonEmpty(
        raw?.quantAudit?.assetAndTimeframe,
        `${detectedAsset}, ${detectedTimeframe}`
      ),
      checklist: {
        bollinger: pickNonEmpty(rawChecklist.bollinger, pickNonEmpty(rawInd.bollingerZone, 'No confirmado')),
        candleClosed: pickNonEmpty(rawChecklist.candleClosed, pickNonEmpty(rawInd.candlePattern, 'No confirmado')),
        fvgOrLiquidity: pickNonEmpty(rawChecklist.fvgOrLiquidity, pickNonEmpty(rawInd.fvgDetected, 'No')),
        williamsR: pickNonEmpty(rawChecklist.williamsR, pickNonEmpty(rawInd.williamsRStatus, 'No confirmado')),
        volume: pickNonEmpty(
          rawChecklist.volume,
          isSynthetic ? 'N/A (Sintético)' : 'Requiere confirmación de volumen'
        ),
      },
      riskPoints: pickNonEmpty(raw?.quantAudit?.riskPoints, 'N/A'),
      lotSize: pickNonEmpty(
        raw?.quantAudit?.lotSize,
        ctx.hasValidBalance ? '0.01 lotes (referencia mínima)' : 'Requiere balance'
      ),
      volumeRuleApplied: pickNonEmpty(
        raw?.quantAudit?.volumeRuleApplied,
        isSynthetic ? 'Sintético (volumen ignorado)' : 'Forex/Oro (volumen exigido)'
      ),
      warning: warningText,
    },
    topDownRead: {
      h4Bias: pickNonEmpty(
        rawTop.h4Bias,
        onlyM15 ? 'No visible en captura M15 (falta confirmación de H4).' : 'Sin sesgo claro confirmado.'
      ),
      h1Filter: pickNonEmpty(
        rawTop.h1Filter,
        onlyM15 ? 'No visible en captura M15 (falta confirmación de H1).' : 'Sin filtro H1 alineado.'
      ),
      m15Setup: pickNonEmpty(
        rawTop.m15Setup,
        pickNonEmpty(raw?.summary, 'Evaluación de gatillo M15 según protocolo JR System.')
      ),
      aligned: typeof rawTop.aligned === 'boolean' ? rawTop.aligned : verdict === 'ENTRAR_COMPRA' || verdict === 'ENTRAR_VENTA',
    },
    indicatorsRead: {
      bollingerZone: pickNonEmpty(rawInd.bollingerZone, pickNonEmpty(rawChecklist.bollinger, 'Zona no confirmada en captura.')),
      williamsRStatus: pickNonEmpty(rawInd.williamsRStatus, pickNonEmpty(rawChecklist.williamsR, 'Oscilador no visible o neutro.')),
      donchianSmashDay: pickNonEmpty(rawInd.donchianSmashDay, 'Sin barrida de liquidez confirmada.'),
      fvgDetected: pickNonEmpty(rawInd.fvgDetected, pickNonEmpty(rawChecklist.fvgOrLiquidity, 'No detectado')),
      candlePattern: pickNonEmpty(rawInd.candlePattern, pickNonEmpty(rawChecklist.candleClosed, 'Sin vela de rechazo cerrada.')),
    },
    whereToEnter: pickNonEmpty(
      raw?.whereToEnter,
      verdict === 'NO_ENTRAR'
        ? 'No hay zona válida todavía; esperar toque a banda extrema de Bollinger (12, 2.5) + FVG + cierre de vela con rechazo.'
        : `Entrada en ${entryZone} únicamente tras cierre confirmado de vela gatillo.`
    ),
    whereNotToEnter: pickNonEmpty(
      raw?.whereNotToEnter,
      'No entrar en la línea media de Bollinger (zona muerta), con velas sin cerrar, ni sin alineación H4/H1.'
    ),
    tradePlan: {
      entryZone,
      stopLossZone,
      takeProfitZone,
      minRR: pickNonEmpty(rawPlan.minRR, '1:2'),
      riskWarning: warningText,
    },
    visualSignal: {
      m15ImageIndex: typeof rawVisual.m15ImageIndex === 'number' ? rawVisual.m15ImageIndex : 0,
      expectedAction: pickNonEmpty(
        rawVisual.expectedAction,
        verdict === 'ENTRAR_COMPRA' ? 'COMPRA' : verdict === 'ENTRAR_VENTA' ? 'VENTA' : 'NO_OPERAR'
      ),
      entryPriceExact: pickNonEmpty(rawVisual.entryPriceExact, entryZone),
      stopLossPriceExact: pickNonEmpty(rawVisual.stopLossPriceExact, stopLossZone),
      takeProfitPriceExact: pickNonEmpty(rawVisual.takeProfitPriceExact, takeProfitZone),
      candleColor: pickNonEmpty(
        rawVisual.candleColor,
        verdict === 'ENTRAR_COMPRA' ? 'VERDE' : verdict === 'ENTRAR_VENTA' ? 'ROJA' : 'NEUTRA'
      ),
      candleStatus: pickNonEmpty(rawVisual.candleStatus, 'EN_FORMACION'),
      candleFinishRule: pickNonEmpty(
        rawVisual.candleFinishRule,
        verdict === 'ENTRAR_COMPRA'
          ? 'Debe cerrar VERDE con mecha inferior larga (Martillo) sobre la banda roja.'
          : verdict === 'ENTRAR_VENTA'
          ? 'Debe cerrar ROJA con mecha superior larga (Estrella Fugaz) en la banda verde.'
          : 'Esperar cierre completo de vela con rechazo claro en extremo de Bollinger.'
      ),
      zoneLabel: pickNonEmpty(rawVisual.zoneLabel, strictDefault),
      candleBox: rawVisual.candleBox,
      entryPoint: rawVisual.entryPoint,
      stopLossY: rawVisual.stopLossY,
      takeProfitY: rawVisual.takeProfitY,
      deadZoneY: rawVisual.deadZoneY,
    },
    prohibitionsTriggered: Array.isArray(raw?.prohibitionsTriggered)
      ? raw.prohibitionsTriggered.filter((x: unknown) => typeof x === 'string' && x.trim().length > 0)
      : [],
    summary: pickNonEmpty(
      raw?.summary,
      `Auditoría Quant (${detectedAsset}, ${detectedTimeframe}): ${strictDefault}. ${warningText}`
    ),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '24mb' }));

  // 1. AI Vision Chart Analyzer endpoint
  app.post('/api/ai/analyze-chart', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({
        error: 'GEMINI_API_KEY no está configurada en el servidor. Configúrala en Settings > Secrets.',
      });
      return;
    }

    const {
      images,
      symbolHint,
      timeframeHint,
      capitalUsd,
      riskPercent,
      notes,
      analysisMode,
    } = req.body ?? {};
    const isFastMode = analysisMode !== 'full';

    if (!Array.isArray(images) || images.length === 0 || images.length > 3) {
      res.status(400).json({ error: 'Debes enviar entre 1 y 3 capturas de pantalla válidas.' });
      return;
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const img of images) {
      if (!img || typeof img.data !== 'string' || typeof img.mimeType !== 'string') {
        res.status(400).json({ error: 'Formato de imagen inválido.' });
        return;
      }
      const normalizedMime = img.mimeType === 'image/jpg' ? 'image/jpeg' : img.mimeType;
      if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({ error: `Tipo de imagen no soportado: ${img.mimeType}` });
        return;
      }
      if (img.data.length > MAX_IMAGE_BASE64_CHARS) {
        res.status(400).json({ error: 'Una de las imágenes excede el tamaño máximo permitido (7.5 MB).' });
        return;
      }
      imageParts.push({
        inlineData: {
          mimeType: normalizedMime,
          data: img.data,
        },
      });
    }

    const hasValidBalance = typeof capitalUsd === 'number' && Number.isFinite(capitalUsd) && capitalUsd > 0;
    const safeCapital = hasValidBalance ? capitalUsd : 0;
    const safeRiskPct = riskPercent === 1 || riskPercent === 2 ? riskPercent : 2;
    const maxRiskUsd = hasValidBalance ? ((safeCapital * safeRiskPct) / 100).toFixed(2) : 'N/A';
    const minTargetUsd = hasValidBalance ? (Number(maxRiskUsd) * 2).toFixed(2) : 'N/A';

    const userContextText = [
      `Auditoría Quant Nivel 2 (${images.length} captura(s), índices 0..${images.length - 1}, modo=${isFastMode ? 'RAPIDO' : 'COMPLETO'}):`,
      `- Activo indicado: ${typeof symbolHint === 'string' && symbolHint.trim() ? symbolHint.trim() : 'Detectar en imagen'}`,
      `- Temporalidad indicada: ${typeof timeframeHint === 'string' && timeframeHint.trim() ? timeframeHint.trim() : 'Detectar en imagen'}`,
      hasValidBalance
        ? `- Balance cuenta: $${safeCapital} USD · %Riesgo: ${safeRiskPct}% (Riesgo máx: $${maxRiskUsd} USD · Meta 1:2: $${minTargetUsd} USD). Calcula el lotaje exacto respecto a 0.01 usando la distancia del SL en puntos.`
        : `- Balance cuenta: No proporcionado ("Requiere balance" en lotaje).`,
      typeof notes === 'string' && notes.trim() ? `- Notas del trader: ${notes.trim()}` : '',
      `Devuelve SIEMPRE el JSON COMPLETO con todos los campos requeridos (quantAudit, topDownRead, indicatorsRead, whereToEnter, whereNotToEnter, tradePlan, visualSignal, prohibitionsTriggered y summary) en español.`,
    ]
      .filter(Boolean)
      .join('\n');

    const requestConfig = {
      systemInstruction: isFastMode ? JR_SYSTEM_VISION_PROMPT_FAST : JR_SYSTEM_VISION_PROMPT,
      responseMimeType: 'application/json',
      maxOutputTokens: isFastMode ? 2200 : 2800,
      responseSchema: {
        type: Type.OBJECT,
        required: [
          'verdict',
          'confidence',
          'detectedAsset',
          'detectedTimeframe',
          'quantAudit',
          'topDownRead',
          'indicatorsRead',
          'whereToEnter',
          'whereNotToEnter',
          'tradePlan',
          'visualSignal',
          'prohibitionsTriggered',
          'summary',
        ],
        properties: {
          verdict: {
            type: Type.STRING,
            description: 'Uno de: ENTRAR_COMPRA, ENTRAR_VENTA, ESPERAR_CIERRE, NO_ENTRAR',
          },
          confidence: {
            type: Type.STRING,
            description: 'ALTA, MEDIA o BAJA',
          },
          detectedAsset: { type: Type.STRING },
          detectedTimeframe: { type: Type.STRING },
          quantAudit: {
            type: Type.OBJECT,
            required: [
              'verdictStrict',
              'assetAndTimeframe',
              'checklist',
              'riskPoints',
              'lotSize',
              'volumeRuleApplied',
              'warning',
            ],
            description: 'Salida estricta del Algoritmo Quant de Nivel 2 sin charla.',
            properties: {
              verdictStrict: {
                type: Type.STRING,
                description: 'Uno de: COMPRA, VENTA, NO OPERAR, ESPERAR CIERRE',
              },
              assetAndTimeframe: {
                type: Type.STRING,
                description: 'Ej: Volatility 75, M15 o XAUUSD, M15',
              },
              checklist: {
                type: Type.OBJECT,
                required: ['bollinger', 'candleClosed', 'fvgOrLiquidity', 'williamsR', 'volume'],
                properties: {
                  bollinger: {
                    type: Type.STRING,
                    description: 'Sí, No, o No (Zona muerta)',
                  },
                  candleClosed: {
                    type: Type.STRING,
                    description: 'Sí, No (En curso), o No (Doji)',
                  },
                  fvgOrLiquidity: {
                    type: Type.STRING,
                    description: 'Sí o No',
                  },
                  williamsR: {
                    type: Type.STRING,
                    description: 'Sí (>-20 / <-80) o No',
                  },
                  volume: {
                    type: Type.STRING,
                    description: 'N/A (si es sintético), Sí (pico confirmado), o No (sin pico de volumen)',
                  },
                },
              },
              riskPoints: {
                type: Type.STRING,
                description: 'Distancia exacta del SL en puntos/pips (ej. "450 pts" o "5.20")',
              },
              lotSize: {
                type: Type.STRING,
                description: 'Lotaje calculado para 0.01 (ej. "0.01 lotes" o "Requiere balance")',
              },
              volumeRuleApplied: {
                type: Type.STRING,
                description: 'Sintético (volumen ignorado) o Forex/Oro (volumen exigido)',
              },
              warning: {
                type: Type.STRING,
                description: 'Advertencia estricta: Falta confirmación de H1/H4, Spread, Contra-tendencia, Noticias o Zona muerta.',
              },
            },
          },
          topDownRead: {
            type: Type.OBJECT,
            required: ['h4Bias', 'h1Filter', 'm15Setup', 'aligned'],
            properties: {
              h4Bias: { type: Type.STRING },
              h1Filter: { type: Type.STRING },
              m15Setup: { type: Type.STRING },
              aligned: { type: Type.BOOLEAN },
            },
          },
          indicatorsRead: {
            type: Type.OBJECT,
            required: ['bollingerZone', 'williamsRStatus', 'donchianSmashDay', 'fvgDetected', 'candlePattern'],
            properties: {
              bollingerZone: { type: Type.STRING },
              williamsRStatus: { type: Type.STRING },
              donchianSmashDay: { type: Type.STRING },
              fvgDetected: { type: Type.STRING },
              candlePattern: { type: Type.STRING },
            },
          },
          whereToEnter: {
            type: Type.STRING,
            description: 'Explicación directa y sin charla de dónde sí entrar',
          },
          whereNotToEnter: {
            type: Type.STRING,
            description: 'Zonas donde NO entrar (zona muerta, sin cierre, sin volumen, contra tendencia)',
          },
          tradePlan: {
            type: Type.OBJECT,
            required: ['entryZone', 'stopLossZone', 'takeProfitZone', 'minRR', 'riskWarning'],
            properties: {
              entryZone: {
                type: Type.STRING,
                description: 'Precio numérico exacto leído del eje derecho para entrar (ej. "2641.50")',
              },
              stopLossZone: {
                type: Type.STRING,
                description: 'Precio numérico exacto para el Stop Loss (ej. "2636.20")',
              },
              takeProfitZone: {
                type: Type.STRING,
                description: 'Precio numérico exacto para el Take Profit 1:2 (ej. "2652.10")',
              },
              minRR: { type: Type.STRING },
              riskWarning: { type: Type.STRING },
            },
          },
          visualSignal: {
            type: Type.OBJECT,
            required: [
              'm15ImageIndex',
              'expectedAction',
              'entryPriceExact',
              'stopLossPriceExact',
              'takeProfitPriceExact',
              'candleColor',
              'candleStatus',
              'candleFinishRule',
              'zoneLabel',
            ],
            description: 'Coordenadas normalizadas (0..1000) y precios exactos sobre la captura M15 para dibujar la señal visual de entrada y vela de cierre.',
            properties: {
              m15ImageIndex: {
                type: Type.INTEGER,
                description: 'Índice base 0 de la imagen correspondiente a M15 (0 si solo hay 1 captura).',
              },
              expectedAction: {
                type: Type.STRING,
                description: 'Dirección del setup: COMPRA, VENTA o NO_OPERAR',
              },
              entryPriceExact: {
                type: Type.STRING,
                description: 'Número preciso de precio leído del eje derecho para entrar (ej. "2641.50")',
              },
              stopLossPriceExact: {
                type: Type.STRING,
                description: 'Número preciso de Stop Loss leído del eje derecho (ej. "2636.20")',
              },
              takeProfitPriceExact: {
                type: Type.STRING,
                description: 'Número preciso de Take Profit 1:2 (ej. "2652.10")',
              },
              candleColor: {
                type: Type.STRING,
                description: 'Color requerido/observado de la vela gatillo de cierre: VERDE, ROJA o NEUTRA',
              },
              candleStatus: {
                type: Type.STRING,
                description: 'Estado de la vela gatillo: CERRADA o EN_FORMACION',
              },
              candleFinishRule: {
                type: Type.STRING,
                description: 'Regla exacta de cómo debe terminar la vela de confirmación (ej. "Debe cerrar VERDE con mecha inferior larga (Martillo) sobre la banda roja")',
              },
              zoneLabel: {
                type: Type.STRING,
                description: 'Etiqueta corta para mostrar junto a la vela marcada (ej. Martillo en Banda Roja · Compra)',
              },
              candleBox: {
                type: Type.OBJECT,
                properties: {
                  xMin: { type: Type.NUMBER },
                  yMin: { type: Type.NUMBER },
                  xMax: { type: Type.NUMBER },
                  yMax: { type: Type.NUMBER },
                },
              },
              entryPoint: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                },
              },
              stopLossY: { type: Type.NUMBER },
              takeProfitY: { type: Type.NUMBER },
              deadZoneY: { type: Type.NUMBER },
            },
          },
          prohibitionsTriggered: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          summary: { type: Type.STRING },
        },
      },
    };

    let clientAborted = false;
    let activeStepController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
        activeStepController?.abort();
      }
    });

    const totalBudgetMs = isFastMode ? 17000 : 25000;
    const deadlineAt = Date.now() + totalBudgetMs;

    // Prioritize free-tier gemini-3.1-flash-lite with MINIMAL/LOW thinking for consistent 2-4s latency;
    // keep gemini-4-hydrogen strictly as a secondary fallback when not cooled down.
    const hydrogenReady = Date.now() >= hydrogenCooldownUntil;
    const attemptPlan: Array<{
      model: string;
      thinkingLevel: ThinkingLevel;
      stepTimeoutMs: number;
      waitAfterMs: number;
    }> = isFastMode
      ? [
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, stepTimeoutMs: 11500, waitAfterMs: 250 },
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, stepTimeoutMs: 7500, waitAfterMs: 0 },
        ]
      : [
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.LOW, stepTimeoutMs: 15500, waitAfterMs: 250 },
          hydrogenReady
            ? { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, stepTimeoutMs: 10000, waitAfterMs: 0 }
            : { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, stepTimeoutMs: 9500, waitAfterMs: 0 },
        ];

    let lastErr: any = null;

    for (let i = 0; i < attemptPlan.length; i++) {
      if (clientAborted) return;
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs < 2500) break;

      const step = attemptPlan[i];
      const timeoutMs = Math.max(3000, Math.min(step.stepTimeoutMs, remainingMs - 300));
      const stepController = new AbortController();
      activeStepController = stepController;
      let stepTimer: NodeJS.Timeout | null = null;

      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            timeout: timeoutMs,
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const cfg = {
          ...requestConfig,
          thinkingConfig: { thinkingLevel: step.thinkingLevel },
          abortSignal: stepController.signal,
        };

        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          stepTimer = setTimeout(() => {
            stepController.abort();
            const timeoutErr: any = new Error('Tiempo agotado esperando respuesta de IA (504).');
            timeoutErr.status = 504;
            reject(timeoutErr);
          }, timeoutMs);
        });

        const response = await Promise.race([
          ai.models.generateContent({
            model: step.model,
            contents: {
              parts: [...imageParts, { text: userContextText }],
            },
            config: cfg,
          }),
          timeoutPromise,
        ]);

        if (clientAborted) return;

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new Error('El modelo devolvió una respuesta vacía.');
        }

        let cleanedJson = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();

        const firstBrace = cleanedJson.indexOf('{');
        const lastBrace = cleanedJson.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
          cleanedJson = cleanedJson.slice(firstBrace, lastBrace + 1);
        }

        const parsed = JSON.parse(cleanedJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.verdict !== 'string') {
          throw new Error('El modelo devolvió un formato incompleto.');
        }

        const normalized = normalizeAnalysisPayload(parsed, {
          symbolHint: typeof symbolHint === 'string' ? symbolHint : undefined,
          timeframeHint: typeof timeframeHint === 'string' ? timeframeHint : undefined,
          hasValidBalance,
          imageCount: imageParts.length,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json(normalized);
        return;
      } catch (err: any) {
        const errStatus = extractHttpStatus(err);
        const errMsgStr = String(err?.message || '');
        const isDailyQuota429 = errStatus === 429 && /PerDay|FreeTier|daily|quota/i.test(errMsgStr);

        if (!(isDailyQuota429 && lastErr && extractHttpStatus(lastErr) === 503)) {
          lastErr = err;
        }

        if (step.model === 'gemini-4-hydrogen') {
          if (isDailyQuota429) {
            hydrogenCooldownUntil = Date.now() + 30 * 60 * 1000;
            saveCooldownUntil(hydrogenCooldownUntil);
          } else if (errStatus === 503 || errStatus === 504 || errStatus === 429) {
            hydrogenCooldownUntil = Date.now() + 3 * 60 * 1000;
            saveCooldownUntil(hydrogenCooldownUntil);
          }
        }
        const logFn = isTransientError(err) ? console.warn : console.error;
        logFn(
          `Gemini analyze-chart (${step.model}, ${isFastMode ? 'fast' : 'full'}, paso ${i + 1}/${attemptPlan.length}): ${errStatus}`
        );
        if (clientAborted || !isTransientError(err)) {
          break;
        }
        // If Step 1 already had 503 and fallback hit daily quota 429, try flash-lite once if time permits or preserve 503
        if (isDailyQuota429 && i === 0 && step.model === 'gemini-4-hydrogen') {
          continue;
        }
        const remAfter = deadlineAt - Date.now();
        if (step.waitAfterMs > 0 && remAfter > 3000) {
          await sleep(Math.min(step.waitAfterMs, remAfter - 2500));
        }
      } finally {
        if (stepTimer) clearTimeout(stepTimer);
        if (activeStepController === stepController) {
          activeStepController = null;
        }
      }
    }

    if (clientAborted || res.headersSent) return;

    const status = extractHttpStatus(lastErr);
    const lastErrText = String(lastErr?.message || '');
    res.setHeader('Cache-Control', 'no-store');
    if (status === 503) {
      res.status(503).json({
        error:
          'Los servidores de Google IA tienen alta demanda temporal (503) en este momento. Espera unos segundos y pulsa Reintentar.',
      });
      return;
    }
    if (status === 504) {
      res.status(504).json({
        error:
          'El análisis tardó demasiado tiempo en responder (504). Usa el modo Rápido o sube una sola captura M15.',
      });
      return;
    }
    if (status === 429) {
      const isFreeDaily = /PerDay|FreeTier|limit:\s*20/i.test(lastErrText);
      res.status(429).json({
        error: isFreeDaily
          ? 'Se agotó la cuota gratuita diaria (20 consultas/día) del modelo principal. Usa el modo Rápido o agrega una clave API con facturación en Settings > Secrets.'
          : 'Se alcanzó el límite temporal de consultas IA (429). Espera unos segundos e inténtalo otra vez.',
      });
      return;
    }
    res.status(status).json({
      error: lastErr?.message || 'Error al analizar la captura con Gemini AI.',
    });
  });

  // Server-side Deriv relay: API credentials never reach the browser bundle.
  app.get('/api/deriv/stream', (req, res) => {
    const symbol = MARKET_CATALOG.find((item) => item.id === req.query.symbol);
    const timeframe: Timeframe = req.query.timeframe === 'H4' || req.query.timeframe === 'H1' ? req.query.timeframe : 'M15';
    if (!symbol || symbol.feedType !== 'deriv') {
      res.status(400).json({ error: 'Símbolo Deriv inválido.' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const closeStream = openDerivMarketStream({
      symbol,
      activeTimeframe: timeframe,
      onEvent: (event) => res.write(`data: ${JSON.stringify(event)}\n\n`),
      onError: (message) => res.write(`event: feed-error\ndata: ${JSON.stringify({ message })}\n\n`),
    });
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
    req.on('close', () => {
      clearInterval(heartbeat);
      closeStream();
    });
  });

  app.get('/api/deriv/config', (_req, res) => {
    const appIdConfig = getDerivAppIdConfig();
    res.setHeader('Cache-Control', 'no-store');
    const status = derivApiClient.getStatus();
    res.json({
      ...status,
      appId: appIdConfig.configuredAppId,
      appIdValid: appIdConfig.appIdValid,
      effectiveAppId: appIdConfig.effectiveAppId,
      transport: 'server-side WebSocket / browser HTTP + SSE',
      accountDataAvailable: status.authorized && Boolean(status.balance),
    });
  });

  app.post('/api/deriv/connect', (req, res) => {
    if (!requireDerivControl(req, res)) return;
    derivApiClient.start();
    res.setHeader('Cache-Control', 'no-store');
    res.json(derivApiClient.getStatus());
  });

  app.post('/api/deriv/subscribe', async (req, res) => {
    if (!requireDerivControl(req, res)) return;
    const symbol = MARKET_CATALOG.find((item) => item.id === req.body?.symbol && item.feedType === 'deriv');
    if (!symbol) {
      res.status(400).json({ error: 'Símbolo Deriv inválido.' });
      return;
    }
    try {
      await derivApiClient.subscribeTicks(symbol.id);
      res.setHeader('Cache-Control', 'no-store');
      res.json(derivApiClient.getStatus());
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'No se pudo suscribir al tick.' });
    }
  });

  app.post('/api/deriv/trading', (req, res) => {
    if (!requireDerivControl(req, res)) return;
    const enabled = req.body?.enabled === true;
    if (enabled && !isDerivDemoConfirmationValid(req.body?.confirmation)) {
      res.status(400).json({ error: 'Escribe OPERAR_DEMO para activar trading demo.' });
      return;
    }
    try {
      derivApiClient.setTradingEnabled(enabled);
      res.setHeader('Cache-Control', 'no-store');
      res.json(derivApiClient.getStatus());
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'No se pudo activar trading demo.' });
    }
  });

  app.post('/api/deriv/autonomous', async (req, res) => {
    if (!requireDerivControl(req, res)) return;
    const enabled = req.body?.enabled === true;
    if (enabled && !isDerivDemoConfirmationValid(req.body?.confirmation)) {
      res.status(400).json({ error: 'Escribe OPERAR_DEMO para confirmar la activación.' });
      return;
    }
    const settings = sanitizeTradeSettings(req.body?.settings);
    const symbol = MARKET_CATALOG.find((item) => item.id === settings.symbol && item.feedType === 'deriv');
    if (!symbol || symbol.isProhibited) {
      res.status(400).json({ error: 'El símbolo configurado no está permitido para ejecución Deriv.' });
      return;
    }
    try {
      derivApiClient.configure(settings, enabled);
      await derivApiClient.subscribeTicks(settings.symbol);
      res.setHeader('Cache-Control', 'no-store');
      res.json(derivApiClient.getStatus());
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'No se pudo configurar Deriv.' });
    }
  });

  app.post('/api/deriv/trade', async (req, res) => {
    if (!requireDerivControl(req, res)) return;
    const direction = req.body?.direction === 'PUT' ? 'PUT' : req.body?.direction === 'CALL' ? 'CALL' : null;
    const symbol = MARKET_CATALOG.find((item) => item.id === req.body?.symbol && item.feedType === 'deriv');
    if (!direction || !symbol || symbol.isProhibited) {
      res.status(400).json({ error: 'Dirección o símbolo Deriv inválido.' });
      return;
    }
    if (!isDerivDemoConfirmationValid(req.body?.confirmation)) {
      res.status(400).json({ error: 'Escribe OPERAR_DEMO para autorizar esta solicitud de compra.' });
      return;
    }
    try {
      const trade = await derivApiClient.buyContract({
        symbol: symbol.id,
        direction,
        origin: 'MANUAL',
        signalKey: typeof req.body?.signalKey === 'string' ? req.body.signalKey.slice(0, 180) : undefined,
        signalCandleTime: typeof req.body?.signalCandleTime === 'string' ? req.body.signalCandleTime : null,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ trade, status: derivApiClient.getStatus() });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'Deriv rechazó la compra.' });
    }
  });

  // Ensure /api/* errors (e.g., 413 Payload Too Large or malformed JSON) always return JSON, never HTML
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const errStatus = Number(err?.status || err?.statusCode || 500);
    if (errStatus === 413) {
      res.status(413).json({
        error: 'Las capturas superan el tamaño permitido. Sube máximo 3 capturas o reduce su tamaño.',
      });
      return;
    }
    res.status(errStatus >= 400 && errStatus < 600 ? errStatus : 500).json({
      error: err?.message || 'Error interno en el servidor API.',
    });
  });

  // 2. Secure MT5 PC/VPS -> Web & Mobile Live Data Bridge (Authorization: Bearer ONLY, no query string tokens)
  app.get('/api/mt5/config', (req, res) => {
    const baseAppUrl = resolveBaseAppUrl(req);
    const envTokenConfigured = getConfiguredEnvMt5Token().length > 0;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      envTokenConfigured,
      ingestUrl: baseAppUrl ? `${baseAppUrl}/api/mt5/ingest` : '/api/mt5/ingest',
      heartbeatUrl: baseAppUrl ? `${baseAppUrl}/api/mt5/heartbeat` : '/api/mt5/heartbeat',
      appUrl: baseAppUrl,
      persistedChannelCount: mt5ChannelStore.size,
    });
  });

  app.post('/api/mt5/create-channel', (req, res) => {
    const token = crypto.randomBytes(32).toString('hex');
    const digest = hashToken(token).toLowerCase();
    mt5ChannelStore.set(digest, {
      createdAt: Date.now(),
      heartbeatAt: 0,
      lastSnapshot: null,
      symbols: new Map(),
    });
    savePersistedMT5Channels(true);

    const baseAppUrl = resolveBaseAppUrl(req);
    const envTokenConfigured = getConfiguredEnvMt5Token().length > 0;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token,
      envTokenConfigured,
      persisted: true,
      ingestUrl: baseAppUrl ? `${baseAppUrl}/api/mt5/ingest` : '/api/mt5/ingest',
      heartbeatUrl: baseAppUrl ? `${baseAppUrl}/api/mt5/heartbeat` : '/api/mt5/heartbeat',
      pushUrl: baseAppUrl ? `${baseAppUrl}/api/mt5/ingest` : '/api/mt5/ingest',
      appUrl: baseAppUrl,
    });
  });

  app.post('/api/mt5/heartbeat', (req, res) => {
    const auth = resolveAuthorizedMT5Channel(req);
    if (!auth) {
      res.status(401).json({
        error: 'Token Bearer inválido o ausente en cabecera Authorization.',
        envTokenConfigured: getConfiguredEnvMt5Token().length > 0,
      });
      return;
    }

    const body = req.body ?? {};
    const now = Date.now();
    const isFirstBeat = auth.record.heartbeatAt === 0;
    auth.record.heartbeatAt = now;
    if (body.balance !== undefined || body.equity !== undefined || body.serverName) {
      const prev = auth.record.lastSnapshot;
      auth.record.lastSnapshot = {
        symbol: prev?.symbol || '',
        bid: prev?.bid || 0,
        ask: prev?.ask || 0,
        spread: prev?.spread || 0,
        digits: prev?.digits || 2,
        point: prev?.point || 0.01,
        tickValue: prev?.tickValue || 0,
        tickSize: prev?.tickSize || 0,
        contractSize: prev?.contractSize || 0,
        minLot: prev?.minLot || 0.01,
        lotStep: prev?.lotStep || 0.01,
        balance: Number.isFinite(Number(body.balance)) ? Number(body.balance) : prev?.balance || 0,
        equity: Number.isFinite(Number(body.equity)) ? Number(body.equity) : prev?.equity || 0,
        openPositions: Number.isFinite(Number(body.openPositions)) ? Number(body.openPositions) : prev?.openPositions || 0,
        floatingPnl: Number.isFinite(Number(body.floatingPnl)) ? Number(body.floatingPnl) : prev?.floatingPnl || 0,
        serverName: typeof body.serverName === 'string' ? body.serverName.slice(0, 60) : prev?.serverName || 'MetaTrader 5',
        terminalTime: Number.isFinite(Number(body.terminalTime)) ? Number(body.terminalTime) : prev?.terminalTime,
        updatedAt: prev?.updatedAt || now,
      };
    }
    savePersistedMT5Channels(isFirstBeat);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      authSource: auth.authSource,
      heartbeatAt: now,
      serverTimeIso: new Date(now).toISOString(),
    });
  });

  const handleMt5Ingest: express.RequestHandler = (req, res) => {
    const auth = resolveAuthorizedMT5Channel(req);
    if (!auth) {
      res.status(401).json({ error: 'No autorizado. Envía Authorization: Bearer <token>.' });
      return;
    }

    const body = req.body ?? {};
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().slice(0, 48) : '';
    if (!symbol) {
      res.status(400).json({ error: 'El campo symbol es obligatorio.' });
      return;
    }

    const bid = Number(body.bid || 0);
    const ask = Number(body.ask || 0);
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) {
      res.status(400).json({ error: 'Precios bid/ask inválidos.' });
      return;
    }

    const now = Date.now();
    const rawSpread = Number(body.spread);
    const spread = Number.isFinite(rawSpread) && rawSpread >= 0 ? rawSpread : Math.max(0, ask - bid);

    const h4 = sanitizeCandles(body.h4);
    const h1 = sanitizeCandles(body.h1);
    const m15 = sanitizeCandles(body.m15);

    const snap: MT5MarketSnapshot = {
      symbol,
      bid,
      ask,
      spread,
      digits: Number.isFinite(Number(body.digits)) ? Math.max(0, Math.min(8, Number(body.digits))) : 2,
      point: Number.isFinite(Number(body.point)) && Number(body.point) > 0 ? Number(body.point) : 0.01,
      tickValue: Number.isFinite(Number(body.tickValue)) && Number(body.tickValue) > 0 ? Number(body.tickValue) : 0,
      tickSize: Number.isFinite(Number(body.tickSize)) && Number(body.tickSize) > 0 ? Number(body.tickSize) : 0,
      contractSize: Number.isFinite(Number(body.contractSize)) && Number(body.contractSize) > 0 ? Number(body.contractSize) : 0,
      minLot: Number.isFinite(Number(body.minLot)) && Number(body.minLot) > 0 ? Number(body.minLot) : 0.01,
      lotStep: Number.isFinite(Number(body.lotStep)) && Number(body.lotStep) > 0 ? Number(body.lotStep) : 0.01,
      balance: Number.isFinite(Number(body.balance)) ? Number(body.balance) : 0,
      equity: Number.isFinite(Number(body.equity)) ? Number(body.equity) : 0,
      openPositions: Number.isFinite(Number(body.openPositions)) ? Number(body.openPositions) : 0,
      floatingPnl: Number.isFinite(Number(body.floatingPnl)) ? Number(body.floatingPnl) : 0,
      serverName: typeof body.serverName === 'string' ? body.serverName.slice(0, 60) : 'MetaTrader 5',
      terminalTime: Number.isFinite(Number(body.terminalTime)) ? Number(body.terminalTime) : undefined,
      updatedAt: now,
    };

    const symKey = normalizeSymKey(symbol);
    const prevFeed = auth.record.symbols.get(symKey);
    auth.record.symbols.set(symKey, {
      ...snap,
      h4: h4.length > 0 ? h4 : prevFeed?.h4 || [],
      h1: h1.length > 0 ? h1 : prevFeed?.h1 || [],
      m15: m15.length > 0 ? m15 : prevFeed?.m15 || [],
    });

    const isFirstSnap = !auth.record.lastSnapshot;
    auth.record.heartbeatAt = now;
    auth.record.lastSnapshot = snap;
    savePersistedMT5Channels(isFirstSnap);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      authSource: auth.authSource,
      symbol,
      updatedAt: now,
      candlesStored: {
        h4: auth.record.symbols.get(symKey)!.h4.length,
        h1: auth.record.symbols.get(symKey)!.h1.length,
        m15: auth.record.symbols.get(symKey)!.m15.length,
      },
    });
  };

  app.post('/api/mt5/ingest', handleMt5Ingest);
  app.post('/api/mt5/push', handleMt5Ingest);

  app.get('/api/mt5/status', (req, res) => {
    const auth = resolveAuthorizedMT5Channel(req);
    if (!auth) {
      res.status(401).json({
        error: 'Token Bearer inválido o ausente en cabecera Authorization.',
        envTokenConfigured: getConfiguredEnvMt5Token().length > 0,
      });
      return;
    }

    const now = Date.now();
    const lastBeat = Math.max(auth.record.heartbeatAt, auth.record.lastSnapshot?.updatedAt || 0);
    const ageMs = lastBeat > 0 ? now - lastBeat : null;
    const stale = ageMs === null || ageMs > MT5_STALE_MS;

    const symbols = Array.from(auth.record.symbols.values()).map((feed) => ({
      symbol: feed.symbol,
      bid: feed.bid,
      ask: feed.ask,
      spread: feed.spread,
      tickValue: feed.tickValue,
      tickSize: feed.tickSize,
      contractSize: feed.contractSize,
      minLot: feed.minLot,
      lotStep: feed.lotStep,
      updatedAt: feed.updatedAt,
      stale: now - feed.updatedAt > MT5_STALE_MS,
      candleCount: { h4: feed.h4.length, h1: feed.h1.length, m15: feed.m15.length },
    }));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      authSource: auth.authSource,
      envTokenConfigured: getConfiguredEnvMt5Token().length > 0,
      snapshot: auth.record.lastSnapshot,
      heartbeatAt: auth.record.heartbeatAt || null,
      freshnessSeconds: ageMs !== null ? Math.floor(ageMs / 1000) : null,
      stale,
      connected: Boolean(lastBeat > 0 && !stale),
      symbols,
      serverTimeIso: new Date(now).toISOString(),
    });
  });

  app.get('/api/mt5/ea-source', (req, res) => {
    const baseAppUrl = resolveBaseAppUrl(req) || 'https://TU-APP-URL';
    const source = buildJRDataBridgeMql5({
      ingestUrl: `${baseAppUrl}/api/mt5/ingest`,
      heartbeatUrl: `${baseAppUrl}/api/mt5/heartbeat`,
    });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="JR_DataBridge.mq5"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(source);
  });

  app.post('/api/mt5/ea-source', (req, res) => {
    const auth = resolveAuthorizedMT5Channel(req);
    if (!auth) {
      res.status(401).json({
        error: 'Token Bearer inválido o ausente. Pulsa "Comprobar conexión" o genera un token nuevo.',
      });
      return;
    }

    const baseAppUrl = resolveBaseAppUrl(req) || 'https://TU-APP-URL';
    const body = req.body ?? {};
    const validHttpUrl = (val: unknown, fallback: string): string => {
      if (typeof val !== 'string') return fallback;
      const trimmed = val.trim();
      return /^https?:\/\/[^\s"\\]+$/i.test(trimmed) ? trimmed : fallback;
    };

    const ingestUrl = validHttpUrl(body.ingestUrl, `${baseAppUrl}/api/mt5/ingest`);
    const heartbeatUrl = validHttpUrl(body.heartbeatUrl, `${baseAppUrl}/api/mt5/heartbeat`);
    const symbolsCsv =
      typeof body.symbolsCsv === 'string' && body.symbolsCsv.trim().length > 0
        ? body.symbolsCsv.trim().slice(0, 400)
        : undefined;

    const source = buildJRDataBridgeMql5({
      ingestUrl,
      heartbeatUrl,
      token: auth.rawToken,
      symbolsCsv,
    });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="JR_DataBridge.mq5"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(source);
  });

  // 3. Deterministic Autonomous Market Scanner (H4/H1/M15 without screenshots)
  app.post('/api/scanner/analyze', async (req, res) => {
    const t0 = Date.now();
    const {
      symbolIds,
      capitalUsd,
      riskPercent,
      newsBlockActive,
      includeSimulatedPreview,
      config,
    } = req.body ?? {};

    const requestedIds: string[] = Array.isArray(symbolIds) && symbolIds.length > 0
      ? symbolIds.filter((x: unknown): x is string => typeof x === 'string').slice(0, 30)
      : DEFAULT_SCAN_SYMBOL_IDS;

    const targetSymbols = requestedIds
      .map((id) => MARKET_CATALOG.find((m) => m.id === id))
      .filter((m): m is MarketSymbol => Boolean(m));

    if (targetSymbols.length === 0) {
      res.status(400).json({ error: 'No se encontraron símbolos válidos para escanear.' });
      return;
    }

    const safeCapital = Number.isFinite(Number(capitalUsd)) && Number(capitalUsd) > 0 ? Number(capitalUsd) : 100;
    const safeRiskPct = Number(riskPercent) === 2 ? 2 : 1; // default strictly 1%
    const safeNewsBlock = Boolean(newsBlockActive);
    const allowSimPreview = Boolean(includeSimulatedPreview);

    const safeConfig: IndicatorConfig = {
      ...DEFAULT_INDICATOR_CONFIG,
      ...(config && typeof config === 'object' ? {
        bollingerLength: Number.isFinite(Number(config.bollingerLength)) ? Math.max(5, Math.min(50, Number(config.bollingerLength))) : DEFAULT_INDICATOR_CONFIG.bollingerLength,
        bollingerStdDev: Number.isFinite(Number(config.bollingerStdDev)) ? Math.max(1, Math.min(4, Number(config.bollingerStdDev))) : DEFAULT_INDICATOR_CONFIG.bollingerStdDev,
        williamsPeriod: Number.isFinite(Number(config.williamsPeriod)) ? Math.max(5, Math.min(50, Number(config.williamsPeriod))) : DEFAULT_INDICATOR_CONFIG.williamsPeriod,
        williamsOverbought: Number.isFinite(Number(config.williamsOverbought)) ? Number(config.williamsOverbought) : DEFAULT_INDICATOR_CONFIG.williamsOverbought,
        williamsOversold: Number.isFinite(Number(config.williamsOversold)) ? Number(config.williamsOversold) : DEFAULT_INDICATOR_CONFIG.williamsOversold,
        donchianPeriod: Number.isFinite(Number(config.donchianPeriod)) ? Math.max(2, Math.min(30, Number(config.donchianPeriod))) : DEFAULT_INDICATOR_CONFIG.donchianPeriod,
      } : {}),
    };

    const mt5Auth = resolveAuthorizedMT5Channel(req);
    const mt5Record = mt5Auth?.record || null;

    // Fetch Deriv live candles for symbols not already fresh in MT5 bridge
    const symbolsNeedingDeriv = targetSymbols.filter((sym) => {
      const feed = findMatchingMT5Feed(mt5Record, sym);
      const isMt5Fresh = Boolean(feed && Date.now() - feed.updatedAt <= MT5_STALE_MS && feed.m15.length >= 24);
      return !isMt5Fresh && sym.feedType === 'deriv';
    });

    const derivBatch = await fetchDerivCandlesBatch(symbolsNeedingDeriv, { H4: 70, H1: 90, M15: 120 }, 12_000);
    const nowMs = Date.now();
    const closedM15Time = new Date(Math.floor(nowMs / 900_000) * 900_000 - 900_000).toISOString();

    const results = targetSymbols.map((sym) => {
      const mt5Feed = findMatchingMT5Feed(mt5Record, sym);
      if (mt5Feed && mt5Feed.m15.length >= 24) {
        const isFresh = nowMs - mt5Feed.updatedAt <= MT5_STALE_MS;
        return evaluateMarketSnapshot({
          symbol: sym,
          h4Candles: mt5Feed.h4,
          h1Candles: mt5Feed.h1,
          m15Candles: mt5Feed.m15,
          dataSource: isFresh ? 'MT5_LIVE' : 'STALE',
          dataUpdatedAtMs: mt5Feed.updatedAt,
          serverTimeMs: nowMs,
          liveSpread: mt5Feed.spread,
          config: safeConfig,
          newsBlockActive: safeNewsBlock,
          capitalUsd: safeCapital,
          riskPercent: safeRiskPct,
          brokerSpec: {
            tickValue: mt5Feed.tickValue,
            tickSize: mt5Feed.tickSize,
            contractSize: mt5Feed.contractSize,
            minLot: mt5Feed.minLot,
            lotStep: mt5Feed.lotStep,
          },
        });
      }

      const derivData = derivBatch.get(sym.id);
      if (derivData && derivData.ok) {
        return evaluateMarketSnapshot({
          symbol: sym,
          h4Candles: derivData.h4,
          h1Candles: derivData.h1,
          m15Candles: derivData.m15,
          dataSource: 'DERIV_LIVE',
          dataUpdatedAtMs: derivData.m15[derivData.m15.length - 1]?.time
            ? derivData.m15[derivData.m15.length - 1].time * 1000
            : derivData.fetchedAtMs,
          serverTimeMs: nowMs,
          liveSpread: sym.typicalSpread,
          config: safeConfig,
          newsBlockActive: safeNewsBlock,
          capitalUsd: safeCapital,
          riskPercent: safeRiskPct,
        });
      }

      if (allowSimPreview) {
        return evaluateMarketSnapshot({
          symbol: sym,
          h4Candles: buildSimulatedCandlesServer(sym, 'H4', 60),
          h1Candles: buildSimulatedCandlesServer(sym, 'H1', 70),
          m15Candles: buildSimulatedCandlesServer(sym, 'M15', 80),
          dataSource: 'SIMULADO',
          dataUpdatedAtMs: null,
          serverTimeMs: nowMs,
          liveSpread: null,
          config: safeConfig,
          newsBlockActive: safeNewsBlock,
          capitalUsd: safeCapital,
          riskPercent: safeRiskPct,
        });
      }

      return evaluateMarketSnapshot({
        symbol: sym,
        h4Candles: [],
        h1Candles: [],
        m15Candles: [],
        dataSource: 'SIN_DATOS',
        dataUpdatedAtMs: null,
        serverTimeMs: nowMs,
        liveSpread: null,
        config: safeConfig,
        newsBlockActive: safeNewsBlock,
        capitalUsd: safeCapital,
        riskPercent: safeRiskPct,
      });
    });

    const topOpportunities = [...results]
      .filter((r) => r.isLiveActionable && !r.symbolId.includes('1HZ'))
      .sort((a, b) => {
        const aAct = a.verdict === 'COMPRA' || a.verdict === 'VENTA' ? 1 : 0;
        const bAct = b.verdict === 'COMPRA' || b.verdict === 'VENTA' ? 1 : 0;
        if (bAct !== aAct) return bAct - aAct;
        return b.score - a.score;
      })
      .slice(0, 3);

    const derivStatus = derivApiClient.getStatus();
    if (derivStatus.autonomousEnabled) {
      const signal = results.find((result) =>
        result.symbolId === derivStatus.settings.symbol &&
        result.dataSource === 'DERIV_LIVE' &&
        result.isLiveActionable &&
        result.m15ClosedTimeIso === closedM15Time &&
        (result.verdict === 'COMPRA' || result.verdict === 'VENTA')
      );
      if (signal) {
        void derivApiClient.buyContract({
          symbol: signal.symbolId,
          direction: signal.verdict === 'COMPRA' ? 'CALL' : 'PUT',
          origin: 'AUTONOMOUS',
          signalKey: `${signal.symbolId}:${signal.m15ClosedTimeIso}`,
          signalCandleTime: signal.m15ClosedTimeIso,
        }).catch((error) => console.warn(`[Deriv] Autonomía: ${error instanceof Error ? error.message : 'compra rechazada'}`));
      }
    }

    const payload: ScanMarketResponse = {
      serverTimeIso: new Date(nowMs).toISOString(),
      scanDurationMs: Date.now() - t0,
      newsBlockActive: safeNewsBlock,
      capitalUsd: safeCapital,
      riskPercent: safeRiskPct,
      includeSimulatedPreview: allowSimPreview,
      results,
      topOpportunities,
      sourcesSummary: {
        mt5LiveCount: results.filter((r) => r.dataSource === 'MT5_LIVE').length,
        derivLiveCount: results.filter((r) => r.dataSource === 'DERIV_LIVE').length,
        simulatedCount: results.filter((r) => r.dataSource === 'SIMULADO').length,
        staleCount: results.filter((r) => r.dataSource === 'STALE').length,
        noDataCount: results.filter((r) => r.dataSource === 'SIN_DATOS').length,
        activeSignalsCount: results.filter((r) => r.verdict === 'COMPRA' || r.verdict === 'VENTA').length,
      },
      capabilities: {
        withoutMt5: [
          'Escaneo autónomo H4/H1/M15 en índices Deriv (V10–V100, Step, Boom/Crash) y pares Forex/Oro/Cripto abiertos vía API oficial Deriv.',
          'Motor numérico determinista BB(12,2.5), Williams %R(14), Donchian(5), FVG, Smash Day y cierre de vela M15.',
          'Escáner automático sincronizado al cierre M15, notificaciones del navegador, historial sombra y exportación CSV/JSON.',
          'Analizador IA de capturas MT5 y auditoría JSON explicativa.',
          'Manual JR completo, calculadora de riesgo 1% y diario de operaciones local.',
        ],
        requiresMt5Bridge: [
          'Cotizaciones, spread real y velas OHLC de activos Weltrade (FX Vol 20/40/60/99) o tu bróker exacto.',
          'Spread exacto tick-a-tick del servidor MT5 de tu cuenta (Deriv no expone spread MT5 exacto en su API pública).',
          'Balance, equidad, posiciones abiertas y especificaciones reales tick_value/tick_size/contract_size/min_lot del bróker.',
          'Ejecución continua 24/7 sin depender del navegador (EA JR_DataBridge.mq5 corriendo en PC o VPS Windows).',
        ],
      },
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  // 4. Deterministic Shadow Backtest over real OHLC history (zero lookahead bias)
  app.post('/api/scanner/backtest', async (req, res) => {
    const { symbolId, config } = req.body ?? {};
    const sym = MARKET_CATALOG.find((m) => m.id === symbolId);
    if (!sym) {
      res.status(400).json({ error: 'Símbolo inválido para backtesting.' });
      return;
    }

    const safeConfig: IndicatorConfig = {
      ...DEFAULT_INDICATOR_CONFIG,
      ...(config && typeof config === 'object' ? {
        bollingerLength: Number.isFinite(Number(config.bollingerLength)) ? Math.max(5, Math.min(50, Number(config.bollingerLength))) : DEFAULT_INDICATOR_CONFIG.bollingerLength,
        bollingerStdDev: Number.isFinite(Number(config.bollingerStdDev)) ? Math.max(1, Math.min(4, Number(config.bollingerStdDev))) : DEFAULT_INDICATOR_CONFIG.bollingerStdDev,
        williamsPeriod: Number.isFinite(Number(config.williamsPeriod)) ? Math.max(5, Math.min(50, Number(config.williamsPeriod))) : DEFAULT_INDICATOR_CONFIG.williamsPeriod,
        donchianPeriod: Number.isFinite(Number(config.donchianPeriod)) ? Math.max(2, Math.min(30, Number(config.donchianPeriod))) : DEFAULT_INDICATOR_CONFIG.donchianPeriod,
      } : {}),
    };

    const mt5Auth = resolveAuthorizedMT5Channel(req);
    const mt5Feed = findMatchingMT5Feed(mt5Auth?.record || null, sym);

    if (mt5Feed && mt5Feed.m15.length >= 40 && mt5Feed.h1.length >= 20 && mt5Feed.h4.length >= 20) {
      const report = runShadowBacktest(
        sym,
        mt5Feed.h4,
        mt5Feed.h1,
        mt5Feed.m15,
        'MT5_LIVE',
        safeConfig,
        mt5Feed.spread
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
      return;
    }

    if (sym.feedType === 'deriv') {
      const batch = await fetchDerivCandlesBatch([sym], { H4: 120, H1: 160, M15: 250 }, 9000);
      const deriv = batch.get(sym.id);
      if (deriv && deriv.ok && deriv.m15.length >= 40) {
        const report = runShadowBacktest(
          sym,
          deriv.h4,
          deriv.h1,
          deriv.m15,
          'DERIV_LIVE',
          safeConfig,
          sym.typicalSpread
        );
        res.setHeader('Cache-Control', 'no-store');
        res.json(report);
        return;
      }
    }

    res.status(422).json({
      error: `No hay historial OHLC real suficiente para ${sym.name}. Conecta el bridge MT5 en PC/VPS para activos de Weltrade o mercados cerrados.`,
    });
  });

  // 5. AI Explanation / Risk Audit of Deterministic Scanner JSON (never invents quotes or overrides verdicts)
  app.post('/api/ai/explain-scan', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Settings > Secrets.' });
      return;
    }

    const { scanResult } = req.body ?? {};
    if (!scanResult || typeof scanResult !== 'object' || typeof scanResult.symbolName !== 'string') {
      res.status(400).json({ error: 'Falta el objeto JSON determinista del escaneo para auditar.' });
      return;
    }

    const auditPayload = JSON.stringify({
      activo: scanResult.symbolName,
      fuente: scanResult.dataSource,
      veredictoDeterminista: scanResult.verdict,
      estadoRaw: scanResult.rawState,
      bloqueado: scanResult.blocked,
      motivoBloqueo: scanResult.blockReason,
      precioActual: scanResult.currentPrice,
      spread: scanResult.spread,
      spreadMax: scanResult.maxAllowedSpread,
      h4: scanResult.h4Trend,
      h1: scanResult.h1Trend,
      bollinger: scanResult.bollingerZone,
      williamsR: scanResult.williamsR,
      fvg: scanResult.inFVG ? scanResult.fvgType : 'NO',
      smashDay: scanResult.inLiquiditySweep ? scanResult.smashType : 'NO',
      velaCerradaM15: scanResult.m15TriggerPattern,
      entrada: scanResult.entry,
      sl: scanResult.stopLoss,
      tp: scanResult.takeProfit,
      rr: scanResult.rrRatio,
      lotaje: scanResult.positionSize?.lots ?? null,
      riesgoUsd: scanResult.positionSize?.actualRiskUsd ?? null,
      confluencias: scanResult.confluencesDetected,
    });

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 12000,
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Eres un Auditor de Riesgo Quant Nivel 2 del sistema "Trading Eagle · JR System". ' +
          'EXPLICAS Y AUDITAS un resultado JSON ya calculado por el motor numérico determinista. ' +
          'PROHIBIDO inventar precios, niveles de entrada, SL, TP o cambiar el veredicto numérico. ' +
          'Si el JSON dice SIMULADO, STALE, SIN_DATOS o bloqueado=true, reafirma que NO SE OPERA. ' +
          'Responde en español en máximo 6 líneas directas: VEREDICTO, POR QUÉ, RIESGO, y SIGUIENTE ACCIÓN. Sin charla.',
        input: `Audita este resultado numérico determinista sin modificar ningún número:\n${auditPayload}`,
        generation_config: {
          thinking_level: 'low',
        },
      });

      const explanation = (interaction.output_text || '').trim();
      if (!explanation) {
        res.status(502).json({ error: 'El auditor IA devolvió una respuesta vacía.' });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({ explanation, auditedAtIso: new Date().toISOString() });
    } catch (err: any) {
      const errStatus = extractHttpStatus(err);
      res.setHeader('Cache-Control', 'no-store');
      res.status(errStatus).json({
        error:
          errStatus === 429
            ? 'Cuota IA alcanzada temporalmente (429). El análisis determinista sigue siendo válido.'
            : errStatus === 503
            ? 'Google IA saturado temporalmente (503). El análisis determinista sigue siendo válido.'
            : err?.message || 'Error al generar auditoría explicativa IA.',
      });
    }
  });

  // 3. Google Play TWA / PWABuilder Digital Asset Links
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const packageName = (process.env.ANDROID_PACKAGE_NAME || 'com.tradingeagle.jrsystem').trim();
    const rawFingerprints = (process.env.ANDROID_SHA256_FINGERPRINT || '').trim();
    const fingerprints = rawFingerprints
      ? rawFingerprints
          .split(',')
          .map((fp) => fp.trim())
          .filter((fp) => /^[A-Fa-f0-9:]{95}$/.test(fp))
      : [];

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });

  // 4. Public Privacy Policy page for Google Play Console
  app.get(['/privacy', '/privacy/'], (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Política de Privacidad · Trading Eagle JR System</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0B0F17; color: #E2E8F0; line-height: 1.65; margin: 0; padding: 32px 16px; }
      main { max-width: 760px; margin: 0 auto; background: #111827; border: 1px solid #1E293B; border-radius: 10px; padding: 28px; }
      h1 { color: #FBBF24; font-size: 1.5rem; margin-top: 0; }
      h2 { color: #F8FAFC; font-size: 1.05rem; margin-top: 24px; }
      p, li { color: #CBD5E1; font-size: 0.92rem; }
      a { color: #FBBF24; }
    </style>
  </head>
  <body>
    <main>
      <h1>Política de Privacidad — Trading Eagle · JR System</h1>
      <p>Última actualización: Diciembre 2026</p>
      <h2>1. Uso de la información</h2>
      <p>Trading Eagle · JR System es una herramienta de análisis técnico y educativo. La aplicación no solicita contraseñas bancarias ni credenciales de acceso de tu bróker.</p>
      <h2>2. Capturas enviadas al Analizador IA</h2>
      <p>Las capturas de gráficos que subas voluntariamente se envían únicamente para generar el análisis técnico bajo el Manual JR y no se almacenan ni se venden a terceros.</p>
      <h2>3. Datos locales y sincronización MT5</h2>
      <p>Tus trazos en el gráfico, configuración de indicadores, alertas de precio y diario de operaciones se guardan localmente en tu propio dispositivo. Si activas el puente opcional MT5 PC, la telemetría viaja en memoria de sesión mediante una clave aleatoria temporal.</p>
      <h2>4. Descargo de responsabilidad financiera</h2>
      <p>La información, señales e indicadores mostrados tienen fines estrictamente educativos y de apoyo técnico. No constituyen asesoría financiera ni recomendación garantizada de inversión. Operar en Forex, metales, criptomonedas e índices sintéticos conlleva riesgo de pérdida de capital.</p>
      <p style="margin-top:28px;"><a href="/">Volver a Trading Eagle</a></p>
    </main>
  </body>
</html>`);
  });

  // Vite dev middleware or static dist
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    // Vite 8 injects /@vite/client and unconditionally calls transport.connect() even when hmr/ws are false.
    // Skip only the WebSocket connect call so CSS/style helpers stay intact without failing WebSocket errors.
    app.use('/@vite/client', (req, res, next) => {
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];

      const chunks: Buffer[] = [];
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      const origSetHeader = res.setHeader.bind(res);

      res.setHeader = ((name: string, value: number | string | readonly string[]) => {
        if (name.toLowerCase() === 'content-length') return res;
        return origSetHeader(name, value);
      }) as typeof res.setHeader;

      res.write = ((chunk: any) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      }) as typeof res.write;

      res.end = ((chunk?: any) => {
        if (chunk && typeof chunk !== 'function') {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        res.write = origWrite;
        res.end = origEnd;

        if (res.statusCode !== 200 || chunks.length === 0) {
          return origEnd(chunk);
        }

        const body = Buffer.concat(chunks)
          .toString('utf8')
          .replace(
            /const transport = normalizeModuleRunnerTransport\([\s\S]*?\}\)\(\)\);/,
            'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, async send() {} });'
          );
        const buf = Buffer.from(body, 'utf8');
        origSetHeader('Content-Length', buf.length);
        return origEnd(buf);
      }) as typeof res.end;

      next();
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    derivApiClient.start();
    console.log(`Trading Eagle JR System server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
