function escapeMql5String(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '').trim();
}

export function buildJRDataBridgeMql5(options?: {
  ingestUrl?: string;
  heartbeatUrl?: string;
  token?: string;
  symbolsCsv?: string;
}): string {
  const safeIngestUrl = escapeMql5String(options?.ingestUrl || 'https://TU-APP-URL/api/mt5/ingest');
  const safeHeartbeatUrl = escapeMql5String(options?.heartbeatUrl || 'https://TU-APP-URL/api/mt5/heartbeat');
  const safeToken = escapeMql5String(options?.token || 'PEGA_AQUI_TU_TOKEN_BEARER');
  const safeSymbols = escapeMql5String(
    options?.symbolsCsv ||
      'EURUSD,GBPUSD,XAUUSD,Volatility 25 Index,Volatility 75 Index,Step Index,FX Vol 20,FX Vol 40'
  );

  return `//+------------------------------------------------------------------+
//|                                               JR_DataBridge.mq5  |
//|                                    Trading Eagle · JR System     |
//|   SOLO LECTURA DE MERCADO — SIN TRADING — SIN PEDIR CONTRASENA   |
//+------------------------------------------------------------------+
#property copyright "Trading Eagle · JR System"
#property version   "2.10"
#property strict

// Este Asesor Experto es ESTRICTAMENTE DE SOLO LECTURA:
// - NO abre, NO modifica y NO cierra operaciones.
// - NO solicita ni envia contrasenas de tu cuenta MT5.
// - Autentica mediante cabecera HTTP: Authorization: Bearer <BridgeToken>
//   (nunca envia el token en la URL/query string).

input string BridgeIngestURL    = "${safeIngestUrl}";
input string BridgeHeartbeatURL = "${safeHeartbeatUrl}";
input string BridgeToken        = "${safeToken}";
input string SymbolsCSV         = "${safeSymbols}";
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

   if(StringLen(trimmed) == 0)
   {
      ArrayResize(g_symbols, 1);
      g_symbols[0] = _Symbol;
   }
   else
   {
      int count = StringSplit(trimmed, ',', g_symbols);
      for(int i = 0; i < count; i++)
      {
         g_symbols[i] = CleanInput(g_symbols[i]);
         if(StringLen(g_symbols[i]) > 0)
            SymbolSelect(g_symbols[i], true);
      }
   }

   string cleanToken = CleanInput(BridgeToken);
   if(StringLen(cleanToken) < 8 || StringFind(cleanToken, "PEGA_AQUI") >= 0)
   {
      Print("[JR_DataBridge] ADVERTENCIA: Configura tu BridgeToken Bearer en Inputs antes de activar.");
   }

   int safeInterval = MathMax(2, IntervalSec);
   EventSetTimer(safeInterval);
   PrintFormat("[JR_DataBridge] Iniciado en modo SOLO LECTURA para %d simbolo(s). Intervalo=%ds", ArraySize(g_symbols), safeInterval);
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Print("[JR_DataBridge] Detenido correctamente.");
}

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
   if(copied <= 0)
      return "[]";

   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits < 0) digits = 2;

   string out = "[";
   for(int i = 0; i < copied; i++)
   {
      if(i > 0) out += ",";
      out += StringFormat(
         "{\\"time\\":%I64d,\\"open\\":%s,\\"high\\":%s,\\"low\\":%s,\\"close\\":%s,\\"volume\\":%I64d}",
         (long)rates[i].time,
         DoubleToString(rates[i].open, digits),
         DoubleToString(rates[i].high, digits),
         DoubleToString(rates[i].low, digits),
         DoubleToString(rates[i].close, digits),
         (long)rates[i].tick_volume
      );
   }
   out += "]";
   return out;
}

bool PostJsonWithBearer(string url, string payload)
{
   string cleanUrl = CleanInput(url);
   string cleanToken = CleanInput(BridgeToken);
   char post[];
   char result[];
   string responseHeaders = "";
   string headers = "Content-Type: application/json\\r\\nAuthorization: Bearer " + cleanToken + "\\r\\n";

   int len = StringToCharArray(payload, post, 0, StringLen(payload), CP_UTF8);
   if(len > 0 && post[len - 1] == 0)
      ArrayResize(post, len - 1);

   ResetLastError();
   int code = WebRequest("POST", cleanUrl, headers, RequestTimeoutMs, post, result, responseHeaders);
   if(code == -1)
   {
      int err = GetLastError();
      PrintFormat("[JR_DataBridge] Error WebRequest (%d). Verifica URL autorizada en Herramientas > Opciones > Asesores Expertos: %s", err, cleanUrl);
      return false;
   }
   if(code < 200 || code >= 300)
   {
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
      (long)TimeCurrent()
   );
   PostJsonWithBearer(BridgeHeartbeatURL, payload);
}

void SendSymbolSnapshot(string sym)
{
   if(StringLen(sym) == 0) return;
   if(!SymbolSelect(sym, true))
      return;

   MqlTick tick;
   if(!SymbolInfoTick(sym, tick))
      return;

   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(sym, SYMBOL_POINT);
   double spreadPrice = (tick.ask >= tick.bid) ? (tick.ask - tick.bid) : 0.0;
   double tickValue = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE);
   double tickSize = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
   double contractSize = SymbolInfoDouble(sym, SYMBOL_TRADE_CONTRACT_SIZE);
   double minLot = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double lotStep = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);

   string h4Json = BuildCandlesJson(sym, PERIOD_H4, MathMax(25, BarsH4));
   string h1Json = BuildCandlesJson(sym, PERIOD_H1, MathMax(25, BarsH1));
   string m15Json = BuildCandlesJson(sym, PERIOD_M15, MathMax(30, BarsM15));

   string payload = StringFormat(
      "{\\"symbol\\":\\"%s\\",\\"bid\\":%s,\\"ask\\":%s,\\"spread\\":%s,\\"digits\\":%d,\\"point\\":%s,\\"tickValue\\":%.6f,\\"tickSize\\":%.8f,\\"contractSize\\":%.2f,\\"minLot\\":%.4f,\\"lotStep\\":%.4f,\\"balance\\":%.2f,\\"equity\\":%.2f,\\"openPositions\\":%d,\\"floatingPnl\\":%.2f,\\"serverName\\":\\"%s\\",\\"terminalTime\\":%I64d,\\"h4\\":%s,\\"h1\\":%s,\\"m15\\":%s}",
      JsonEscape(sym),
      DoubleToString(tick.bid, digits),
      DoubleToString(tick.ask, digits),
      DoubleToString(spreadPrice, digits),
      digits,
      DoubleToString(point, MathMax(digits, 5)),
      tickValue,
      tickSize,
      contractSize,
      minLot,
      lotStep,
      AccountInfoDouble(ACCOUNT_BALANCE),
      AccountInfoDouble(ACCOUNT_EQUITY),
      PositionsTotal(),
      AccountInfoDouble(ACCOUNT_PROFIT),
      JsonEscape(AccountInfoString(ACCOUNT_SERVER)),
      (long)tick.time,
      h4Json,
      h1Json,
      m15Json
   );

   PostJsonWithBearer(BridgeIngestURL, payload);
}

void OnTimer()
{
   datetime now = TimeCurrent();
   if(now - g_lastHeartbeat >= 10)
   {
      SendHeartbeat();
      g_lastHeartbeat = now;
   }

   for(int i = 0; i < ArraySize(g_symbols); i++)
   {
      SendSymbolSnapshot(g_symbols[i]);
   }
}
//+------------------------------------------------------------------+
`;
}
