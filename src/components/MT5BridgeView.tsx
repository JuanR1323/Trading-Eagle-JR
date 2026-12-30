import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';

export interface MT5SnapshotState {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  digits?: number;
  point?: number;
  tickValue?: number;
  tickSize?: number;
  contractSize?: number;
  minLot?: number;
  lotStep?: number;
  balance: number;
  equity: number;
  openPositions: number;
  floatingPnl: number;
  serverName: string;
  updatedAt: number;
}

export interface MT5SymbolSummary {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  tickValue: number;
  tickSize: number;
  contractSize: number;
  minLot: number;
  lotStep: number;
  updatedAt: number;
  stale: boolean;
  candleCount: { h4: number; h1: number; m15: number };
}

interface MT5BridgeViewProps {
  snapshot: MT5SnapshotState | null;
  token: string;
  onTokenChange: (token: string) => void;
  onSnapshot: (snap: MT5SnapshotState | null) => void;
  onSymbolsUpdate?: (symbols: MT5SymbolSummary[]) => void;
}

function escapeMql5String(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '').trim();
}

function generateLocalEaSource(ingestUrl: string, heartbeatUrl: string, token: string): string {
  const safeIngest = escapeMql5String(ingestUrl);
  const safeBeat = escapeMql5String(heartbeatUrl);
  const safeToken = escapeMql5String(token || 'PEGA_AQUI_TU_TOKEN_BEARER');

  return `//+------------------------------------------------------------------+
//|                                               JR_DataBridge.mq5  |
//|                                    Trading Eagle · JR System     |
//|   SOLO LECTURA DE MERCADO — SIN TRADING — SIN PEDIR CONTRASENA   |
//+------------------------------------------------------------------+
#property copyright "Trading Eagle · JR System"
#property version   "2.10"
#property strict

input string BridgeIngestURL    = "${safeIngest}";
input string BridgeHeartbeatURL = "${safeBeat}";
input string BridgeToken        = "${safeToken}";
input string SymbolsCSV         = "EURUSD,GBPUSD,XAUUSD,Volatility 25 Index,Volatility 75 Index,Step Index,FX Vol 20,FX Vol 40";
input int    IntervalSec        = 5;
input int    BarsH4             = 80;
input int    BarsH1             = 100;
input int    BarsM15            = 120;
input int    RequestTimeoutMs   = 4500;

string g_symbols[];
datetime g_lastHeartbeat = 0;

string CleanInput(string val)
{
   string out = val;
   StringReplace(out, "\\r", "");
   StringReplace(out, "\\n", "");
   StringTrimLeft(out);
   StringTrimRight(out);
   return out;
}

int OnInit()
{
   string trimmed = CleanInput(SymbolsCSV);
   if(StringLen(trimmed) == 0) {
      ArrayResize(g_symbols, 1);
      g_symbols[0] = _Symbol;
   } else {
      int count = StringSplit(trimmed, ',', g_symbols);
      for(int i = 0; i < count; i++) {
         g_symbols[i] = CleanInput(g_symbols[i]);
         if(StringLen(g_symbols[i]) > 0) SymbolSelect(g_symbols[i], true);
      }
   }
   string cleanToken = CleanInput(BridgeToken);
   if(StringLen(cleanToken) < 8 || StringFind(cleanToken, "PEGA_AQUI") >= 0) {
      Print("[JR_DataBridge] ADVERTENCIA: Configura tu BridgeToken Bearer en Inputs antes de activar.");
   }
   EventSetTimer(MathMax(2, IntervalSec));
   PrintFormat("[JR_DataBridge] Solo lectura iniciado (%d simbolos).", ArraySize(g_symbols));
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) { EventKillTimer(); }

string JsonEscape(string s)
{
   StringReplace(s, "\\\\", "\\\\\\\\");
   StringReplace(s, "\\"", "\\\\\\"");
   StringReplace(s, "\\r", " ");
   StringReplace(s, "\\n", " ");
   return s;
}

string BuildCandlesJson(string sym, ENUM_TIMEFRAMES tf, int maxBars)
{
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(sym, tf, 0, maxBars, rates);
   if(copied <= 0) return "[]";
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits < 0) digits = 2;
   string out = "[";
   for(int i = 0; i < copied; i++) {
      if(i > 0) out += ",";
      out += StringFormat("{\\"time\\":%I64d,\\"open\\":%s,\\"high\\":%s,\\"low\\":%s,\\"close\\":%s,\\"volume\\":%I64d}",
         (long)rates[i].time,
         DoubleToString(rates[i].open, digits),
         DoubleToString(rates[i].high, digits),
         DoubleToString(rates[i].low, digits),
         DoubleToString(rates[i].close, digits),
         (long)rates[i].tick_volume);
   }
   return out + "]";
}

bool PostJsonWithBearer(string url, string payload)
{
   string cleanUrl = CleanInput(url);
   string cleanToken = CleanInput(BridgeToken);
   char post[], result[];
   string responseHeaders = "";
   string headers = "Content-Type: application/json\\r\\nAuthorization: Bearer " + cleanToken + "\\r\\n";
   int len = StringToCharArray(payload, post, 0, StringLen(payload), CP_UTF8);
   if(len > 0 && post[len - 1] == 0) ArrayResize(post, len - 1);
   ResetLastError();
   int code = WebRequest("POST", cleanUrl, headers, RequestTimeoutMs, post, result, responseHeaders);
   if(code == -1) {
      PrintFormat("[JR_DataBridge] Error WebRequest %d en %s", GetLastError(), cleanUrl);
      return false;
   }
   if(code < 200 || code >= 300) {
      string body = ArraySize(result) > 0 ? CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8) : "";
      PrintFormat("[JR_DataBridge] Respuesta HTTP %d desde %s | %s", code, cleanUrl, body);
      return false;
   }
   return true;
}

void SendHeartbeat()
{
   string payload = StringFormat(
      "{\\"serverName\\":\\"%s\\",\\"accountCurrency\\":\\"%s\\",\\"balance\\":%.2f,\\"equity\\":%.2f,\\"openPositions\\":%d,\\"floatingPnl\\":%.2f,\\"terminalTime\\":%I64d}",
      JsonEscape(AccountInfoString(ACCOUNT_SERVER)),
      JsonEscape(AccountInfoString(ACCOUNT_CURRENCY)),
      AccountInfoDouble(ACCOUNT_BALANCE),
      AccountInfoDouble(ACCOUNT_EQUITY),
      PositionsTotal(),
      AccountInfoDouble(ACCOUNT_PROFIT),
      (long)TimeCurrent());
   PostJsonWithBearer(BridgeHeartbeatURL, payload);
}

void SendSymbolSnapshot(string sym)
{
   if(StringLen(sym) == 0 || !SymbolSelect(sym, true)) return;
   MqlTick tick;
   if(!SymbolInfoTick(sym, tick)) return;
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(sym, SYMBOL_POINT);
   double spreadPrice = (tick.ask >= tick.bid) ? (tick.ask - tick.bid) : 0.0;
   double tickValue = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double tickSize = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   double contractSize = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   double minLot = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double lotStep = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);

   string payload = StringFormat(
      "{\\"symbol\\":\\"%s\\",\\"bid\\":%s,\\"ask\\":%s,\\"spread\\":%s,\\"digits\\":%d,\\"point\\":%s,\\"tickValue\\":%.6f,\\"tickSize\\":%.8f,\\"contractSize\\":%.2f,\\"minLot\\":%.4f,\\"lotStep\\":%.4f,\\"balance\\":%.2f,\\"equity\\":%.2f,\\"openPositions\\":%d,\\"floatingPnl\\":%.2f,\\"serverName\\":\\"%s\\",\\"terminalTime\\":%I64d,\\"h4\\":%s,\\"h1\\":%s,\\"m15\\":%s}",
      JsonEscape(sym),
      DoubleToString(tick.bid, digits),
      DoubleToString(tick.ask, digits),
      DoubleToString(spreadPrice, digits),
      digits,
      DoubleToString(point, MathMax(digits, 5)),
      tickValue, tickSize, contractSize, minLot, lotStep,
      AccountInfoDouble(ACCOUNT_BALANCE),
      AccountInfoDouble(ACCOUNT_EQUITY),
      PositionsTotal(),
      AccountInfoDouble(ACCOUNT_PROFIT),
      JsonEscape(AccountInfoString(ACCOUNT_SERVER)),
      (long)tick.time,
      BuildCandlesJson(sym, PERIOD_H4, MathMax(25, BarsH4)),
      BuildCandlesJson(sym, PERIOD_H1, MathMax(25, BarsH1)),
      BuildCandlesJson(sym, PERIOD_M15, MathMax(30, BarsM15)));
   PostJsonWithBearer(BridgeIngestURL, payload);
}

void OnTimer()
{
   datetime now = TimeCurrent();
   if(now - g_lastHeartbeat >= 10) { SendHeartbeat(); g_lastHeartbeat = now; }
   for(int i = 0; i < ArraySize(g_symbols); i++) SendSymbolSnapshot(g_symbols[i]);
}
//+------------------------------------------------------------------+
`;
}

export const MT5BridgeView: React.FC<MT5BridgeViewProps> = ({
  snapshot,
  token,
  onTokenChange,
  onSnapshot,
  onSymbolsUpdate,
}) => {
  const [ingestUrl, setIngestUrl] = useState<string>(`${window.location.origin}/api/mt5/ingest`);
  const [heartbeatUrl, setHeartbeatUrl] = useState<string>(`${window.location.origin}/api/mt5/heartbeat`);
  const [loading, setLoading] = useState(false);
  const [checkingConn, setCheckingConn] = useState(false);
  const [downloadingEa, setDownloadingEa] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checkFeedback, setCheckFeedback] = useState<{
    status: 'ok' | 'unauthorized' | 'error';
    httpCode?: number;
    message: string;
  } | null>(null);
  const [envTokenConfigured, setEnvTokenConfigured] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [freshnessSec, setFreshnessSec] = useState<number | null>(null);
  const [isStale, setIsStale] = useState(true);
  const [symbols, setSymbols] = useState<MT5SymbolSummary[]>([]);
  const [showCodePreview, setShowCodePreview] = useState(false);

  // Sync public URLs & whether MT5_BRIDGE_TOKEN fixed secret is configured
  useEffect(() => {
    let active = true;
    fetch('/api/mt5/config', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (typeof data.envTokenConfigured === 'boolean') {
          setEnvTokenConfigured(data.envTokenConfigured);
        }
        if (typeof data.ingestUrl === 'string' && data.ingestUrl.startsWith('http')) {
          setIngestUrl(data.ingestUrl);
        }
        if (typeof data.heartbeatUrl === 'string' && data.heartbeatUrl.startsWith('http')) {
          setHeartbeatUrl(data.heartbeatUrl);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleCreateChannel = async (): Promise<string | null> => {
    setLoading(true);
    setStatusError(null);
    setCheckFeedback(null);
    try {
      const res = await fetch('/api/mt5/create-channel', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Error creando canal.');
      const newToken = String(data.token || '').trim();
      onTokenChange(newToken);
      if (typeof data.envTokenConfigured === 'boolean') {
        setEnvTokenConfigured(data.envTokenConfigured);
      }
      if (data.ingestUrl) setIngestUrl(data.ingestUrl);
      if (data.heartbeatUrl) setHeartbeatUrl(data.heartbeatUrl);
      setCheckFeedback({
        status: 'ok',
        httpCode: 200,
        message:
          'Token generado y registrado de forma persistente en el servidor. Listo para comprobar o descargar JR_DataBridge.mq5.',
      });
      return newToken;
    } catch (err: any) {
      setStatusError(err?.message || 'No se pudo generar el token.');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const fetchStatus = async (explicitToken?: string, isManualCheck = false) => {
    const clean = (explicitToken ?? token).trim();
    if (clean.length < 8) {
      if (isManualCheck) {
        setCheckFeedback({
          status: 'error',
          message: 'Primero pulsa "Generar token seguro" o pega tu MT5_BRIDGE_TOKEN.',
        });
      }
      return;
    }
    if (isManualCheck) {
      setCheckingConn(true);
      setCheckFeedback(null);
    }
    try {
      const res = await fetch('/api/mt5/status', {
        headers: {
          Authorization: `Bearer ${clean}`,
        },
        cache: 'no-store',
      });
      if (!res.ok) {
        if (res.status === 401) {
          const msg =
            'El servidor rechazó el token (HTTP 401). Genera uno nuevo desde esta pantalla o revisa MT5_BRIDGE_TOKEN en Settings > Secrets.';
          setStatusError(msg);
          if (isManualCheck) {
            setCheckFeedback({ status: 'unauthorized', httpCode: 401, message: msg });
          }
        } else if (isManualCheck) {
          setCheckFeedback({
            status: 'error',
            httpCode: res.status,
            message: `Error del servidor (HTTP ${res.status}).`,
          });
        }
        setBridgeConnected(false);
        return;
      }
      setStatusError(null);
      const data = await res.json();
      if (typeof data.envTokenConfigured === 'boolean') {
        setEnvTokenConfigured(data.envTokenConfigured);
      }
      setBridgeConnected(Boolean(data.connected));
      setFreshnessSec(typeof data.freshnessSeconds === 'number' ? data.freshnessSeconds : null);
      setIsStale(Boolean(data.stale));
      if (data.snapshot) onSnapshot(data.snapshot);
      if (Array.isArray(data.symbols)) {
        setSymbols(data.symbols);
        onSymbolsUpdate?.(data.symbols);
      }
      if (isManualCheck) {
        const modeLabel =
          data.authSource === 'env'
            ? 'Clave fija MT5_BRIDGE_TOKEN'
            : 'Token registrado persistente';
        const beatLabel = data.connected
          ? `Heartbeat MT5 activo (hace ${data.freshnessSeconds ?? 0}s)`
          : 'Listo para recibir heartbeat desde MT5';
        setCheckFeedback({
          status: 'ok',
          httpCode: 200,
          message: `Token aceptado por el servidor (HTTP 200) · ${modeLabel} · ${beatLabel}.`,
        });
      }
    } catch {
      if (isManualCheck) {
        setCheckFeedback({
          status: 'error',
          message: 'No se pudo conectar con el servidor para comprobar el token.',
        });
      }
    } finally {
      if (isManualCheck) setCheckingConn(false);
    }
  };

  useEffect(() => {
    if (token.trim().length < 8) return;
    fetchStatus();
    const id = window.setInterval(() => fetchStatus(), 4000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const eaCode = generateLocalEaSource(ingestUrl, heartbeatUrl, token);

  const handleDownloadEA = async () => {
    setDownloadingEa(true);
    setStatusError(null);
    try {
      let activeToken = token.trim();
      if (activeToken.length < 8) {
        const created = await handleCreateChannel();
        if (!created) return;
        activeToken = created.trim();
      }

      const res = await fetch('/api/mt5/ea-source', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${activeToken}`,
        },
        body: JSON.stringify({ ingestUrl, heartbeatUrl }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const msg =
          res.status === 401
            ? 'No se descargó porque el servidor rechazó el token (HTTP 401). Genera uno nuevo y vuelve a intentarlo.'
            : errData?.error || `Error al generar el EA personalizado (HTTP ${res.status}).`;
        setStatusError(msg);
        setCheckFeedback({
          status: res.status === 401 ? 'unauthorized' : 'error',
          httpCode: res.status,
          message: msg,
        });
        return;
      }

      const fileSource = await res.text();
      const blob = new Blob([fileSource], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'JR_DataBridge.mq5';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setCheckFeedback({
        status: 'ok',
        httpCode: 200,
        message:
          'JR_DataBridge.mq5 descargado ya configurado con tus URLs y token activo. Solo compílalo en MetaEditor (F7) y arrástralo al gráfico.',
      });
    } catch {
      setStatusError('Error de red al descargar JR_DataBridge.mq5 personalizado.');
    } finally {
      setDownloadingEa(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-100">
          Bridge MT5 Seguro · JR_DataBridge.mq5 (Solo Lectura)
        </h1>
        <p className="text-sm text-slate-400">
          Recibe ticks, spread real, velas OHLC H4/H1/M15 y especificaciones tick_value/tick_size mediante HTTPS con cabecera{' '}
          <code className="text-amber-300">Authorization: Bearer</code> (sin tokens en la URL).
        </p>
      </div>

      {/* Security & Architecture Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-emerald-400">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Autenticación Bearer Segura</span>
          </div>
          <p className="text-slate-300 leading-relaxed">
            El EA envía el token exclusivamente en la cabecera HTTP <code className="text-amber-300">Authorization</code>, nunca en query strings. El servidor almacena solo el hash SHA-256 en memoria.
          </p>
        </div>

        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-amber-300">
            <Monitor className="w-4 h-4 shrink-0" />
            <span>100% Solo Lectura (PC / VPS)</span>
          </div>
          <p className="text-slate-300 leading-relaxed">
            <code className="text-amber-300">JR_DataBridge.mq5</code> no contiene funciones de trading (<code className="text-slate-400">OrderSend</code>/<code className="text-slate-400">CTrade</code>) ni solicita contraseñas de tu bróker.
          </p>
        </div>

        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sky-300">
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>PC + Teléfono Sincronizados</span>
          </div>
          <p className="text-slate-300 leading-relaxed">
            Con MT5 corriendo en tu PC o VPS Windows, puedes usar el escáner autónomo, el calculador de lotaje exacto y ver tus datos reales desde el navegador del teléfono.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Token, Endpoints & EA Download */}
        <div className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-slate-100">Configurar Bridge & Descargar EA</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fetchStatus(undefined, true)}
                disabled={checkingConn}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-slate-200 font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${checkingConn ? 'animate-spin' : ''}`} />
                <span>{checkingConn ? 'Comprobando...' : 'Comprobar conexión'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadEA}
                disabled={downloadingEa || loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingEa ? 'Preparando...' : 'JR_DataBridge.mq5'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">URL Ingest HTTPS (POST)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ingestUrl}
                  onChange={(e) => setIngestUrl(e.target.value)}
                  className="flex-1 px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded font-mono text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(ingestUrl).catch(() => {});
                    setCopiedUrl(true);
                    window.setTimeout(() => setCopiedUrl(false), 1800);
                  }}
                  className="px-2.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-slate-300 cursor-pointer"
                  title="Copiar URL"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">URL Heartbeat HTTPS (POST)</label>
              <input
                type="text"
                value={heartbeatUrl}
                onChange={(e) => setHeartbeatUrl(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded font-mono text-slate-200"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-slate-400">Token Bearer (solo en memoria de sesión)</label>
                <button
                  type="button"
                  onClick={handleCreateChannel}
                  disabled={loading}
                  className="text-[11px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
                >
                  {loading ? 'Generando...' : token ? 'Generar nuevo token' : 'Generar token seguro'}
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={token}
                  onChange={(e) => {
                    onTokenChange(e.target.value);
                    setCheckFeedback(null);
                  }}
                  placeholder="Pulsa Generar token seguro o pega tu MT5_BRIDGE_TOKEN..."
                  className="flex-1 px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded font-mono text-slate-100"
                />
                {token && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(token).catch(() => {});
                      setCopiedToken(true);
                      window.setTimeout(() => setCopiedToken(false), 1800);
                    }}
                    className="px-2.5 rounded border border-slate-700 bg-[#0B0F17] hover:bg-slate-800 text-slate-300 cursor-pointer"
                    title="Copiar Token Bearer"
                  >
                    {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                {envTokenConfigured
                  ? 'Clave fija MT5_BRIDGE_TOKEN detectada en el servidor. También puedes usar tokens generados aquí (se guardan como hash SHA-256 persistente).'
                  : 'Los tokens generados se registran de forma persistente (hash SHA-256) en el servidor para sobrevivir reinicios. También puedes fijar MT5_BRIDGE_TOKEN en Settings > Secrets.'}
              </p>
            </div>
          </div>

          {checkFeedback && (
            <div
              className={`p-2.5 rounded border text-[11px] leading-relaxed ${
                checkFeedback.status === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : checkFeedback.status === 'unauthorized'
                  ? 'border-red-500/40 bg-red-500/10 text-red-200'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              }`}
            >
              {checkFeedback.message}
            </div>
          )}

          {statusError && !checkFeedback && (
            <div className="p-2.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-200 text-[11px]">
              {statusError}
            </div>
          )}

          {/* Installation Steps */}
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="font-semibold text-slate-200">Instalación en MT5 PC / VPS Windows</div>
            <ol className="list-decimal pl-4 space-y-1.5 text-slate-300 leading-relaxed">
              <li>
                Pulsa <strong>Comprobar conexión</strong> para confirmar HTTP 200 y luego descarga{' '}
                <code className="text-amber-300">JR_DataBridge.mq5</code> (ya incluye tus URLs y token activo).
              </li>
              <li>
                Cópialo en <strong>Archivo → Abrir carpeta de datos → MQL5 → Experts</strong>, ábrelo en MetaEditor (F4) y compila (F7).
              </li>
              <li>
                En MT5 ve a <strong>Herramientas → Opciones → Asesores Expertos</strong>, marca{' '}
                <strong>Permitir WebRequest para las siguientes URLs</strong> y añade:{' '}
                <code className="text-amber-300">
                  {(() => {
                    try {
                      return new URL(ingestUrl).origin;
                    } catch {
                      return window.location.origin;
                    }
                  })()}
                </code>.
              </li>
              <li>
                Arrastra <code className="text-amber-300">JR_DataBridge</code> a un gráfico. No hace falta pegar token ni URLs ni activar trading automático.
              </li>
            </ol>
          </div>

          <div className="pt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowCodePreview((v) => !v)}
              className="text-amber-300 hover:text-amber-200 underline cursor-pointer"
            >
              {showCodePreview ? 'Ocultar código MQL5' : 'Ver código completo JR_DataBridge.mq5'}
            </button>
            <span className="text-[11px] text-slate-500">Solo lectura · Sin trading</span>
          </div>

          {showCodePreview && (
            <pre className="p-3 rounded bg-[#070B12] border border-slate-800 text-[10px] font-mono text-slate-300 overflow-x-auto max-h-72 overflow-y-auto leading-relaxed">
              {eaCode}
            </pre>
          )}
        </div>

        {/* Right: Live Heartbeat & Synced Symbols Monitor */}
        <div className="lg:col-span-6 space-y-4">
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Monitor de Heartbeat y Datos MT5</h2>
                <p className="text-xs text-slate-400">
                  {bridgeConnected
                    ? `Conectado a ${snapshot?.serverName || 'MT5'} · Actualizado hace ${freshnessSec ?? 0}s`
                    : snapshot
                    ? `Feed en pausa / STALE (última lectura hace ${freshnessSec ?? '—'}s)`
                    : 'Esperando conexión de JR_DataBridge.mq5...'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {bridgeConnected && !isStale ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>En Vivo</span>
                  </span>
                ) : (
                  <span className="text-xs font-mono text-amber-300">STALE / OFF</span>
                )}
                <button
                  type="button"
                  onClick={() => fetchStatus(undefined, true)}
                  className="p-1.5 rounded border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                  title="Actualizar ahora"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {!snapshot ? (
              <div className="py-8 text-center text-xs text-slate-500 space-y-2">
                <p>Sin heartbeat recibido desde MT5 PC/VPS todavía.</p>
                <p className="text-slate-400">
                  Sin MT5 encendido, el <strong>Escáner Autónomo</strong> ya analiza los índices Deriv y pares Forex/Oro/Cripto abiertos usando la API oficial de Deriv.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Último Activo</div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">{snapshot.symbol || '—'}</div>
                </div>
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Bid / Ask</div>
                  <div className="text-sm font-bold text-amber-300 mt-0.5">
                    {snapshot.bid} / {snapshot.ask}
                  </div>
                </div>
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Spread MT5</div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">{snapshot.spread}</div>
                </div>
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Balance</div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">${snapshot.balance.toFixed(2)}</div>
                </div>
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Equidad</div>
                  <div className="text-sm font-bold text-emerald-400 mt-0.5">${snapshot.equity.toFixed(2)}</div>
                </div>
                <div className="p-3 rounded bg-[#0B0F17] border border-slate-800">
                  <div className="text-[10px] text-slate-500 font-sans">Flotante ({snapshot.openPositions} pos.)</div>
                  <div className={`text-sm font-bold mt-0.5 ${snapshot.floatingPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {snapshot.floatingPnl >= 0 ? '+' : ''}${snapshot.floatingPnl.toFixed(2)}
                  </div>
                </div>
              </div>
            )}

            {symbols.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-200">
                  Símbolos Recibidos con Velas OHLC ({symbols.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-500 font-sans">
                        <th className="py-1.5 pr-2">Símbolo</th>
                        <th className="py-1.5 px-2 text-right">Bid/Ask</th>
                        <th className="py-1.5 px-2 text-right">Tick Val/Size</th>
                        <th className="py-1.5 px-2 text-right">OHLC (H4/H1/M15)</th>
                        <th className="py-1.5 pl-2 text-right">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {symbols.map((s) => (
                        <tr key={s.symbol}>
                          <td className="py-1.5 pr-2 text-slate-100">{s.symbol}</td>
                          <td className="py-1.5 px-2 text-right text-slate-300">{s.bid} / {s.ask}</td>
                          <td className="py-1.5 px-2 text-right text-sky-300">
                            {s.tickValue || '—'} / {s.tickSize || '—'}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-300">
                            {s.candleCount.h4}/{s.candleCount.h1}/{s.candleCount.m15}
                          </td>
                          <td className={`py-1.5 pl-2 text-right font-semibold ${s.stale ? 'text-red-400' : 'text-emerald-400'}`}>
                            {s.stale ? 'STALE' : 'OK'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Clear Capability Comparison */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-4 rounded-lg border border-emerald-500/30 bg-[#111827] space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                <span>Sin MT5 encendido</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                API oficial Deriv (V10–V100, Step, Boom/Crash y FX/Oro/Cripto abiertos), motor determinista, escáner automático M15, backtesting Deriv, IA de capturas, Manual JR y Diario CSV/JSON.
              </p>
            </div>
            <div className="p-4 rounded-lg border border-amber-500/30 bg-[#111827] space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <ShieldAlert className="w-4 h-4" />
                <span>Requiere PC / VPS MT5</span>
              </div>
              <p className="text-slate-300 leading-relaxed">
                Índices Weltrade (FX Vol 20–99), spread exacto de tu cuenta, balance/equidad real y especificaciones broker reales tick_value / tick_size / min_lot.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
