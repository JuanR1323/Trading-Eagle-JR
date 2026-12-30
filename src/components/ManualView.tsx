import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { MQL5_CANDLE_CLOCK_CODE } from '../data/mql5CandleClock';

export const ManualView: React.FC = () => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MQL5_CANDLE_CLOCK_CODE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // ignore
    }
  };

  const handleDownloadMq5 = () => {
    const blob = new Blob([MQL5_CANDLE_CLOCK_CODE], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'JR_Reloj_de_Vela.mq5';
    a.click();
    URL.revokeObjectURL(url);
  };

  const sections = [
    {
      title: '1. Indicadores (Los únicos permitidos)',
      items: [
        'Bandas de Bollinger: Longitud 12, Desviación 2.5 (extremos de volatilidad: Banda roja para compras, Banda verde para ventas).',
        'Williams %R: Periodo 14 (Sobrecompra > -20 y Sobreventa < -80).',
        'Canal de Donchian: Periodo 5 (máximos/mínimos recientes y detección del patrón Smash Day).',
        'Reloj de Vela: Cuenta regresiva exacta hasta el cierre de la vela en curso.',
      ],
    },
    {
      title: '2. Herramientas de Dibujo',
      items: [
        'Líneas Horizontales Rojas: Resistencias y liquidez superior.',
        'Líneas Horizontales Verdes: Soportes y liquidez inferior.',
        'Líneas de Tendencia / Canales: Delimitar rangos y estructuras como en XAU/USD.',
        'Fibonacci (Opcional): Zonas de retroceso 38.2%, 50.0% y 61.8%.',
      ],
    },
    {
      title: '3. Estrategia Top-Down (El Embudo)',
      items: [
        'H4 (El Jefe): Define la tendencia macro única en la que se puede operar.',
        'H1 (El Filtro): Confirma la misma dirección que H4. Si va en contra, NO SE OPERA.',
        'M15 (El Gatillo): Búsqueda de la entrada exacta en confluencia.',
      ],
    },
    {
      title: '4. Punto de Entrada y Vela de Confirmación',
      items: [
        'Confluencia requerida: FVG (Fair Value Gap), Liquidez (Smash Day) o Banda de Bollinger extrema.',
        'NUNCA entrar a mitad de vela: esperar siempre el cierre del Reloj de Vela.',
        'Compra: Vela VERDE con mecha inferior larga (Martillo).',
        'Venta: Vela ROJA con mecha superior larga (Estrella Fugaz). Si cierra plana o al revés, se cancela.',
      ],
    },
    {
      title: '5. Gestión de Riesgo Quant',
      items: [
        'Riesgo máximo 1% o 2% del capital por operación (ej. con $5, arriesgar $0.10 o $0.20).',
        'Stop Loss obligatorio detrás de la mecha de rechazo o del FVG.',
        'Take Profit mínimo Ratio R:R 1:2 (arriesgas $0.10 para buscar $0.20).',
        'Filtro de Spread y Horario: evitar spread elevado (Oro / 1s) y noticias de alto impacto (NFP, CPI, FOMC).',
      ],
    },
    {
      title: '6. Los Prohibidos',
      items: [
        'Operar en el medio del gráfico (zona muerta / línea negra central de Bollinger).',
        'Operar índices de 1 segundo (1s) o índices aleatorios como GainX, PainX o FlipX.',
        'Mover el Stop Loss en contra cuando la operación va mal.',
        'Hacer Revenge Trading o entrar sin esperar el cierre de la vela.',
      ],
    },
  ];

  return (
    <div className="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Manual de Trading Quant · JR System</h1>
          <p className="text-sm text-slate-400">
            Reglas operativas integradas en el motor de análisis y código fuente MQL5 para MetaEditor.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {sections.map((sec) => (
          <div key={sec.title} className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-2.5">
            <h2 className="text-sm font-semibold text-amber-300">{sec.title}</h2>
            <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed list-disc pl-4">
              {sec.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* MetaEditor MQL5 Reloj de Vela Script */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Indicador Personalizado MetaEditor (MT5): JR_Reloj_de_Vela.mq5
            </h2>
            <p className="text-xs text-slate-400">
              Cópialo o descárgalo para compilarlo directamente en MetaEditor (F7) sobre Deriv MT5 o Weltrade MT5.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copiado' : 'Copiar MQL5'}</span>
            </button>
            <button
              onClick={handleDownloadMq5}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar .mq5</span>
            </button>
          </div>
        </div>
        <pre className="p-4 text-xs font-mono text-slate-300 bg-[#0B0F17] overflow-x-auto max-h-[340px]">
          {MQL5_CANDLE_CLOCK_CODE}
        </pre>
      </div>
    </div>
  );
};
