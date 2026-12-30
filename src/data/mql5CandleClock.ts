export const MQL5_CANDLE_CLOCK_CODE = `//+------------------------------------------------------------------+
//|                                          JR_Reloj_de_Vela.mq5    |
//|                                    Trading Eagle · JR System     |
//+------------------------------------------------------------------+
#property copyright "Trading Eagle · JR System"
#property version   "1.00"
#property indicator_chart_window
#property indicator_plots 0

input color  ClockColor   = clrGold;      // Color del reloj
input int    FontSize     = 11;           // Tamaño de fuente
input int    XOffset      = 20;           // Margen derecho
input int    YOffset      = 25;           // Margen superior

string ObjName = "JR_CandleClock_Label";

int OnInit()
{
   EventSetTimer(1);
   ObjectCreate(0, ObjName, OBJ_LABEL, 0, 0, 0);
   ObjectSetInteger(0, ObjName, OBJPROP_CORNER, CORNER_RIGHT_UPPER);
   ObjectSetInteger(0, ObjName, OBJPROP_ANCHOR, ANCHOR_RIGHT_UPPER);
   ObjectSetInteger(0, ObjName, OBJPROP_XDISTANCE, XOffset);
   ObjectSetInteger(0, ObjName, OBJPROP_YDISTANCE, YOffset);
   ObjectSetInteger(0, ObjName, OBJPROP_COLOR, ClockColor);
   ObjectSetInteger(0, ObjName, OBJPROP_FONTSIZE, FontSize);
   ObjectSetString(0, ObjName, OBJPROP_FONT, "JetBrains Mono");
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   ObjectDelete(0, ObjName);
}

int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[],
                const double &high[], const double &low[],
                const double &close[], const long &tick_volume[],
                const long &volume[], const int &spread[])
{
   UpdateClock();
   return(rates_total);
}

void OnTimer()
{
   UpdateClock();
}

void UpdateClock()
{
   datetime candleOpen = iTime(_Symbol, _Period, 0);
   int periodSec = PeriodSeconds(_Period);
   int remaining = (int)((candleOpen + periodSec) - TimeCurrent());
   if(remaining < 0) remaining = 0;

   int h = remaining / 3600;
   int m = (remaining % 3600) / 60;
   int s = remaining % 60;

   string text = (h > 0)
      ? StringFormat("CIERRE VELA: %02d:%02d:%02d", h, m, s)
      : StringFormat("CIERRE VELA: %02d:%02d", m, s);

   ObjectSetString(0, ObjName, OBJPROP_TEXT, text);
   ChartRedraw(0);
}`;
