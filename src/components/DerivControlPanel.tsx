import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Loader2, LockKeyhole, RefreshCw, Wallet } from 'lucide-react';
import { MARKET_CATALOG } from '../data/markets';
import { DerivConnectionStatus, DerivControlPanelProps, DerivTradeSettings } from '../types/trading';

const DEFAULT_SETTINGS: DerivTradeSettings = {
  symbol: 'R_75', stake: 1, duration: 5, durationUnit: 't',
  maxTradesPerDay: 5, maxDailyLoss: 5, maxOpenContracts: 1,
};

export const DerivControlPanel: React.FC<DerivControlPanelProps> = ({
  status: sharedStatus,
  controlToken,
  confirmation,
  onCredentialsChange,
  onStatusChange,
}) => {
  const [localStatus, setLocalStatus] = useState<DerivConnectionStatus | null>(null);
  const status = sharedStatus || localStatus;
  const [settings, setSettings] = useState<DerivTradeSettings>(DEFAULT_SETTINGS);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const response = await fetch('/api/deriv/config', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'No se pudo consultar Deriv.');
      setLocalStatus(data as DerivConnectionStatus);
      onStatusChange(data as DerivConnectionStatus);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error consultando Deriv.');
    }
  };
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (status?.settings && !busy) setSettings(status.settings);
  }, [busy, status?.settings]);

  const saveConfiguration = async (enabled: boolean) => {
    if (!controlToken) { setMessage('Introduce DERIV_CONTROL_TOKEN. Se conserva solo en memoria.'); return; }
    if (enabled && confirmation !== 'OPERAR_DEMO') { setMessage('Escribe OPERAR_DEMO para activar.'); return; }
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/deriv/autonomous', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Deriv-Control-Token': controlToken },
        body: JSON.stringify({ enabled, confirmation, settings }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'No se pudo cambiar la configuración.');
      setLocalStatus(data);
      onStatusChange(data);
      setMessage(enabled ? 'Autonomía ACTIVA. Se operará únicamente el símbolo elegido al cerrar M15.' : 'Configuración guardada y autonomía desactivada.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error de configuración.');
    } finally { setBusy(false); }
  };

  const setTrading = async (enabled: boolean) => {
    if (!controlToken) { setMessage('Introduce DERIV_CONTROL_TOKEN.'); return; }
    if (enabled && confirmation !== 'OPERAR_DEMO') { setMessage('Escribe OPERAR_DEMO para activar trading demo.'); return; }
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch('/api/deriv/trading', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Deriv-Control-Token': controlToken },
        body: JSON.stringify({ enabled, confirmation }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'No se pudo cambiar trading demo.');
      setLocalStatus(data);
      onStatusChange(data);
      setMessage(enabled ? 'Trading demo habilitado. Aún no se ha enviado ninguna operación.' : 'Trading y autonomía desactivados.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error activando trading demo.');
    } finally { setBusy(false); }
  };

  const subscribeSymbol = async () => {
    if (!controlToken) { setMessage('Introduce DERIV_CONTROL_TOKEN.'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/deriv/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Deriv-Control-Token': controlToken },
        body: JSON.stringify({ symbol: settings.symbol }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'No se pudo suscribir al tick.');
      setLocalStatus(data);
      onStatusChange(data);
      setMessage(`Suscripción a ${settings.symbol} iniciada; espera el primer tick.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error suscribiendo ticks.');
    } finally { setBusy(false); }
  };

  const numericField = (key: keyof DerivTradeSettings, value: string) => {
    setSettings((previous) => ({ ...previous, [key]: Number(value) }));
  };
  const symbols = MARKET_CATALOG.filter((item) => item.feedType === 'deriv' && !item.isProhibited);
  const tick = status?.ticks.find((item) => item.symbol === settings.symbol);


  return (
    <section className="rounded-lg border border-sky-500/30 bg-[#111827] p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-sky-200"><Wallet className="h-4 w-4" /> Cuenta Deriv oficial</h2>
          <p className="mt-1 text-xs text-slate-400">Conexión de cuenta y contratos Rise/Fall. Independiente del contador de feeds del escáner.</p>
        </div>
        <button type="button" onClick={() => void refresh()} className="inline-flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"><RefreshCw className="h-3.5 w-3.5" /> Actualizar</button>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded border border-slate-800 bg-[#0B0F17] p-3"><div className="text-slate-500">Cuenta</div><div className={`mt-1 font-semibold ${status?.authorized ? 'text-emerald-400' : 'text-amber-300'}`}>{status?.authorized ? 'CONECTADA (1)' : 'NO ACTIVA (0)'}</div></div>
        <div className="rounded border border-slate-800 bg-[#0B0F17] p-3"><div className="text-slate-500">Saldo</div><div className="mt-1 font-mono text-slate-100">{status?.balance ? `${status.balance.amount.toFixed(2)} ${status.balance.currency}` : '—'}</div></div>
        <div className="rounded border border-slate-800 bg-[#0B0F17] p-3"><div className="text-slate-500">Tipo / Login</div><div className="mt-1 font-mono text-slate-100">{status?.account ? `${status.account.isVirtual ? 'DEMO' : 'REAL'} · ${status.account.loginid}` : '—'}</div></div>
        <div className="rounded border border-slate-800 bg-[#0B0F17] p-3"><div className="text-slate-500">Tick configurado</div><div className="mt-1 font-mono text-slate-100">{tick ? tick.quote : '—'}</div></div>
      </div>
      {status?.lastError && <div className="flex gap-2 rounded border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"><AlertTriangle className="h-4 w-4 shrink-0" />{status.lastError}</div>}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-400">Clave de control local<div className="relative mt-1"><LockKeyhole className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" /><input type="password" value={controlToken} onChange={(event) => onCredentialsChange(event.target.value, confirmation)} autoComplete="off" placeholder="DERIV_CONTROL_TOKEN" className="w-full rounded border border-slate-700 bg-[#0B0F17] py-2 pl-8 pr-2 font-mono text-slate-100" /></div></label>
        <label className="text-xs text-slate-400">Confirmación (OPERAR_DEMO)<input type="text" value={confirmation} onChange={(event) => onCredentialsChange(controlToken, event.target.value)} autoComplete="off" placeholder="OPERAR_DEMO" className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-slate-100" /></label>
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs text-slate-400 sm:grid-cols-3 lg:grid-cols-6">
        <label>Símbolo<select value={settings.symbol} onChange={(event) => setSettings((old) => ({ ...old, symbol: event.target.value }))} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 text-slate-100">{symbols.map((item) => <option key={item.id} value={item.id}>{item.ticker}</option>)}</select></label>
        <label>Stake<input type="number" min="0.35" max="1000" step="0.01" value={settings.stake} onChange={(event) => numericField('stake', event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 font-mono text-slate-100" /></label>
        <label>Duración (ticks)<input type="number" min="1" max="10" step="1" value={settings.duration} onChange={(event) => numericField('duration', event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 font-mono text-slate-100" /></label>
        <label>Máx. operaciones/día<input type="number" min="1" max="20" step="1" value={settings.maxTradesPerDay} onChange={(event) => numericField('maxTradesPerDay', event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 font-mono text-slate-100" /></label>
        <label>Pérdida diaria máx.<input type="number" min="0.35" max="500" step="0.5" value={settings.maxDailyLoss} onChange={(event) => numericField('maxDailyLoss', event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 font-mono text-slate-100" /></label>
        <label>Contratos abiertos máx.<input type="number" min="1" max="3" step="1" value={settings.maxOpenContracts} onChange={(event) => numericField('maxOpenContracts', event.target.value)} className="mt-1 w-full rounded border border-slate-700 bg-[#0B0F17] px-2 py-2 font-mono text-slate-100" /></label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void setTrading(!status?.tradingEnabled)} className={`rounded px-3 py-2 text-xs font-semibold disabled:opacity-50 ${status?.tradingEnabled ? 'border border-emerald-500 bg-emerald-500/10 text-emerald-300' : 'bg-sky-500 text-slate-950'}`}>
          {status?.tradingEnabled ? 'Trading demo ACTIVO' : 'Activar trading demo'}
        </button>
        <button type="button" disabled={busy} onClick={() => void saveConfiguration(false)} className="rounded border border-slate-600 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50">Guardar / Detener autonomía</button>
        <button type="button" disabled={busy || !status?.tradingEnabled} onClick={() => void saveConfiguration(true)} className={`inline-flex items-center gap-2 rounded px-3 py-2 text-xs font-semibold disabled:opacity-50 ${status?.autonomousEnabled ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'}`}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : status?.autonomousEnabled ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Activity className="h-3.5 w-3.5" />}
          {status?.autonomousEnabled ? 'Autonomía ACTIVA' : 'Activar autonomía'}
        </button>
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500"><span>Permiso servidor: {status?.tradingConfigured ? 'ON' : 'OFF'} · Sesión demo: {status?.tradingEnabled ? 'ON' : 'OFF'}</span><button type="button" disabled={busy || !status?.account?.isVirtual} onClick={() => void subscribeSymbol()} className="text-sky-300 hover:text-sky-200 disabled:opacity-50">Leer tick seleccionado</button></div>
      {message && <p className="text-xs text-amber-200">{message}</p>}
      <p className="text-[11px] leading-relaxed text-slate-500">La autonomía requiere variables del servidor y una señal COMPRA/VENTA real en el símbolo configurado. El botón de escáner automático por sí solo no compra contratos. Reiniciar el servidor detiene la autonomía.</p>
      {status && status.trades.length > 0 && <div className="max-h-44 overflow-auto rounded border border-slate-800 text-[11px]"><table className="w-full text-left"><thead className="bg-[#0B0F17] text-slate-500"><tr><th className="p-2">Hora</th><th>Origen</th><th>Contrato</th><th>Estado</th><th className="text-right">P/L</th></tr></thead><tbody className="divide-y divide-slate-800">{status.trades.map((trade) => <tr key={trade.id}><td className="p-2 text-slate-400">{new Date(trade.createdAt).toLocaleTimeString('es-ES')}</td><td>{trade.origin}</td><td className="font-mono">{trade.contractId || trade.symbol}</td><td className={trade.status === 'ERROR' ? 'text-red-300' : 'text-slate-200'}>{trade.status}{trade.error ? ` · ${trade.error}` : ''}</td><td className="pr-2 text-right font-mono">{trade.profit === undefined ? '—' : trade.profit.toFixed(2)}</td></tr>)}</tbody></table></div>}
    </section>
  );
};
