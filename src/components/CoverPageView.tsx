import React, { useState } from 'react';
import { ArrowRight, BrainCircuit, CandlestickChart, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface CoverPageViewProps {
  onNavigate: (tab: 'ai' | 'terminal' | 'mt5' | 'manual') => void;
  mt5ConnectedLabel: string | null;
}

export const CoverPageView: React.FC<CoverPageViewProps> = ({
  onNavigate,
  mt5ConnectedLabel,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-10">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Copy & Primary Actions */}
        <div className="lg:col-span-6 space-y-6">
          <div className="text-xs font-medium text-amber-300 tracking-wide">
            Manual Quant JR System · Mercado Real y Sintéticos
          </div>

          <h1
            className="text-3xl sm:text-5xl font-bold text-slate-100 leading-tight tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Análisis Quant con Inteligencia Artificial y Visión Top-Down
          </h1>

          <p className="text-base text-slate-300 leading-relaxed max-w-xl">
            Sube capturas del mercado que estás operando y el motor IA las evalúa bajo las reglas exactas del Manual JR: Bandas de Bollinger (12, 2.5), Williams %R (14), Donchian (5), FVG, Smash Day y velas de confirmación para indicarte con claridad dónde entrar y dónde no.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              onClick={() => onNavigate('ai')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <BrainCircuit className="w-4 h-4" />
              <span>Analizar Captura con IA</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              onClick={() => onNavigate('terminal')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-100 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <CandlestickChart className="w-4 h-4 text-amber-400" />
              <span>Abrir Terminal en Vivo</span>
            </button>

            <PWAInstallButton />

            <button
              onClick={() => onNavigate('mt5')}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-lg text-slate-300 hover:text-amber-300 font-medium text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <MonitorSmartphone className="w-4 h-4" />
              <span>
                {mt5ConnectedLabel ? `MT5: ${mt5ConnectedLabel}` : 'Sincronizar MT5 (PC/Móvil)'}
              </span>
            </button>
          </div>
        </div>

        {/* Right Cover Image: User's Trading Eagle Artwork */}
        <div className="lg:col-span-6 flex items-center justify-center">
          <div className="relative w-full max-w-[560px] rounded-xl overflow-hidden border border-slate-800 bg-[#05080F] shadow-2xl">
            {!imgFailed ? (
              <img
                src="/assets/aistudio/c7fc3beb-d988-44b9-a6a3-cdf7e4030c1b_56b5c3a6.jfif"
                alt="Trading Eagle · Elite Trader Analysis"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-auto object-cover block"
              />
            ) : (
              <div className="aspect-video flex flex-col items-center justify-center p-8 text-center space-y-2 bg-gradient-to-br from-[#0B0F17] to-[#111827]">
                <span className="text-2xl font-bold text-amber-300 font-display">TRADING EAGLE</span>
                <span className="text-xs text-slate-400">Elite Trader Analysis · JR System</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4-Column Feature Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-800/80">
        <button
          onClick={() => onNavigate('ai')}
          className="text-left p-5 bg-[#111827] border border-slate-800 hover:border-amber-500/40 rounded-lg transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <BrainCircuit className="w-4 h-4 text-amber-400 shrink-0" />
            <span>IA Visión de Capturas</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Envía capturas de H4, H1 y M15 o pega directamente con Ctrl+V. La IA evalúa confluencias, FVG, mechas y zona muerta.
          </p>
        </button>

        <button
          onClick={() => onNavigate('terminal')}
          className="text-left p-5 bg-[#111827] border border-slate-800 hover:border-amber-500/40 rounded-lg transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <CandlestickChart className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Terminal Multi-Mercado</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Gráficos en tiempo real para tus índices Deriv (V10–V100, Step Index) y Weltrade (FX Vol 20–99) en PC y móvil.
          </p>
        </button>

        <button
          onClick={() => onNavigate('mt5')}
          className="text-left p-5 bg-[#111827] border border-slate-800 hover:border-amber-500/40 rounded-lg transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <MonitorSmartphone className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Monitor MT5 PC y Móvil</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Transmite Bid/Ask, Spread y Equidad desde MetaTrader 5 PC para ver tu mercado en vivo también desde tu teléfono.
          </p>
        </button>

        <button
          onClick={() => onNavigate('manual')}
          className="text-left p-5 bg-[#111827] border border-slate-800 hover:border-amber-500/40 rounded-lg transition-colors cursor-pointer space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Disciplina Quant JR</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Bloqueo automático de índices 1s, GainX, PainX y FlipX, control de spread, ratio 1:2 y script Reloj de Vela .mq5.
          </p>
        </button>
      </section>

      {/* Educational & Play Store Legal Notice Footer */}
      <footer className="pt-4 border-t border-slate-800/60 text-[11px] text-slate-500 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <p>
          Aviso Legal: Trading Eagle · JR System es una herramienta de análisis técnico y educativo. No constituye asesoramiento financiero ni ejecución automática de órdenes. El trading en mercados reales e índices sintéticos conlleva riesgo de capital.
        </p>
        <a
          href="/privacy"
          className="whitespace-nowrap shrink-0 text-slate-400 hover:text-amber-300 underline"
        >
          Política de Privacidad
        </a>
      </footer>
    </div>
  );
};
