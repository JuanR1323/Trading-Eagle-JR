import React, { useState } from 'react';
import { Bell, Plus, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { CustomPriceAlert, MarketSymbol, QuantAlert } from '../types/trading';

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  symbol: MarketSymbol;
  currentPrice: number;
  alerts: QuantAlert[];
  priceAlerts: CustomPriceAlert[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  onAddPriceAlert: (alert: Omit<CustomPriceAlert, 'id' | 'triggered' | 'createdAt'>) => void;
  onDeletePriceAlert: (id: string) => void;
  onClearAlerts: () => void;
  onSelectSymbol: (symbolId: string) => void;
}

export const AlertsDrawer: React.FC<AlertsDrawerProps> = ({
  open,
  onClose,
  symbol,
  currentPrice,
  alerts,
  priceAlerts,
  soundEnabled,
  onToggleSound,
  onAddPriceAlert,
  onDeletePriceAlert,
  onClearAlerts,
  onSelectSymbol,
}) => {
  const [targetPrice, setTargetPrice] = useState<string>(currentPrice.toFixed(symbol.decimals));
  const [condition, setCondition] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [note, setNote] = useState<string>('Nivel clave de liquidez');

  if (!open) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(targetPrice);
    if (isNaN(num) || num <= 0) return;
    onAddPriceAlert({
      symbolId: symbol.id,
      symbolName: symbol.name,
      targetPrice: num,
      condition,
      note: note.trim() || 'Alerta de precio',
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="w-full max-w-md bg-[#111827] border-l border-slate-800 h-full flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-100">Alertas en Tiempo Real</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onToggleSound}
              title={soundEnabled ? 'Silenciar alertas' : 'Activar sonido'}
              className="p-1.5 rounded border border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-amber-400" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Create Custom Price Alert */}
          <form onSubmit={handleCreate} className="p-3.5 rounded bg-[#0B0F17] border border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-200">
              Crear alerta de nivel ({symbol.ticker})
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as 'ABOVE' | 'BELOW')}
                className="px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded text-xs text-slate-200"
              >
                <option value="ABOVE">Cruce por encima (≥)</option>
                <option value="BELOW">Cruce por debajo (≤)</option>
              </select>
              <input
                type="number"
                step="any"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                className="px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded text-xs font-mono text-slate-100"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ej. Liquidez H1 / FVG"
                className="flex-1 px-2.5 py-1.5 bg-[#111827] border border-slate-800 rounded text-xs text-slate-200"
              />
              <button
                type="submit"
                className="flex items-center gap-1 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Crear</span>
              </button>
            </div>
          </form>

          {/* Active Price Alerts */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-400">
              Alertas de precio configuradas ({priceAlerts.length})
            </div>
            {priceAlerts.length === 0 ? (
              <div className="text-xs text-slate-500 py-3 border border-dashed border-slate-800 rounded text-center">
                No tienes alertas de precio activas.
              </div>
            ) : (
              <div className="space-y-1.5">
                {priceAlerts.map((pa) => (
                  <div
                    key={pa.id}
                    className="flex items-center justify-between p-2.5 rounded bg-[#0B0F17] border border-slate-800 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-200">
                        {pa.symbolName} {pa.condition === 'ABOVE' ? '≥' : '≤'}{' '}
                        <span className="font-mono text-amber-300">{pa.targetPrice}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {pa.note} · {pa.triggered ? 'Disparada' : 'Monitoreando'}
                      </div>
                    </div>
                    <button
                      onClick={() => onDeletePriceAlert(pa.id)}
                      className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Real-Time JR System Alert Feed */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">
                Señales JR System en vivo ({alerts.length})
              </span>
              {alerts.length > 0 && (
                <button
                  onClick={onClearAlerts}
                  className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Limpiar historial
                </button>
              )}
            </div>
            {alerts.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 border border-dashed border-slate-800 rounded text-center">
                Escaneando confluencias Bollinger, Williams %R y Smash Day en tiempo real...
              </div>
            ) : (
              <div className="space-y-2">
                {alerts.map((al) => (
                  <button
                    key={al.id}
                    onClick={() => {
                      onSelectSymbol(al.symbolId);
                      onClose();
                    }}
                    className="w-full text-left p-3 rounded bg-[#0B0F17] border border-slate-800 hover:border-slate-700 transition-colors cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span
                        className={`font-semibold ${
                          al.severity === 'signal'
                            ? 'text-emerald-400'
                            : al.severity === 'price'
                              ? 'text-amber-300'
                              : 'text-red-400'
                        }`}
                      >
                        {al.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(al.timestamp).toLocaleTimeString('es-ES', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-xs text-slate-300">{al.detail}</div>
                    <div className="text-[11px] text-slate-500">
                      {al.symbolName} · {al.timeframe}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
