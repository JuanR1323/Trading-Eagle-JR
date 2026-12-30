import React, { useMemo, useState } from 'react';
import { Check, Download, ShieldAlert, Trash2, X } from 'lucide-react';
import { JournalEntry } from '../types/trading';

interface JournalViewProps {
  entries: JournalEntry[];
  consecutiveLosses: number;
  onUpdateOutcome: (
    id: string,
    outcome: 'WIN' | 'LOSS' | 'CANCELLED',
    actualExitPrice?: number,
    actualResultR?: number
  ) => void;
  onDeleteEntry: (id: string) => void;
  onResetCooldown: () => void;
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function computeActualR(entry: JournalEntry, exitPrice: number): number | null {
  if (!Number.isFinite(exitPrice) || exitPrice <= 0) return null;
  const riskDist = Math.abs(entry.entryPrice - entry.stopLoss);
  if (riskDist <= 0) return null;
  const delta =
    entry.direction === 'BUY' ? exitPrice - entry.entryPrice : entry.entryPrice - exitPrice;
  return Number((delta / riskDist).toFixed(2));
}

export const JournalView: React.FC<JournalViewProps> = ({
  entries,
  consecutiveLosses,
  onUpdateOutcome,
  onDeleteEntry,
  onResetCooldown,
}) => {
  const [closingId, setClosingId] = useState<string | null>(null);
  const [exitInput, setExitInput] = useState<string>('');

  const closed = useMemo(
    () => entries.filter((e) => e.outcome === 'WIN' || e.outcome === 'LOSS'),
    [entries]
  );
  const wins = closed.filter((e) => e.outcome === 'WIN').length;
  const winRate = closed.length > 0 ? (wins / closed.length) * 100 : 0;
  const netPnl = closed.reduce((acc, e) => acc + e.pnlUsd, 0);
  const netR = closed.reduce((acc, e) => {
    if (typeof e.actualResultR === 'number') return acc + e.actualResultR;
    return acc + (e.outcome === 'WIN' ? e.rrRatio : -1);
  }, 0);

  const handleOpenClose = (item: JournalEntry, presetPrice?: number) => {
    setClosingId(item.id);
    setExitInput(
      presetPrice !== undefined ? String(presetPrice) : String(item.takeProfit)
    );
  };

  const handleConfirmClose = (item: JournalEntry, forceCancelled = false) => {
    if (forceCancelled) {
      onUpdateOutcome(item.id, 'CANCELLED');
      setClosingId(null);
      setExitInput('');
      return;
    }
    const parsedExit = parseFloat(exitInput);
    const r = computeActualR(item, parsedExit);
    if (r === null) return;
    const outcome: 'WIN' | 'LOSS' = r >= 0 ? 'WIN' : 'LOSS';
    onUpdateOutcome(item.id, outcome, parsedExit, r);
    setClosingId(null);
    setExitInput('');
  };

  const handleExportCSV = () => {
    const headers = [
      'id',
      'fecha',
      'activo',
      'direccion',
      'fuente_datos',
      'lotes',
      'entrada',
      'stop_loss',
      'take_profit',
      'precio_salida_real',
      'riesgo_usd',
      'rr_objetivo',
      'resultado_real_R',
      'pnl_usd',
      'estado',
      'notas',
    ];
    const rows = entries.map((e) =>
      [
        e.id,
        new Date(e.createdAt).toISOString(),
        e.symbolName,
        e.direction,
        e.dataSource || 'MANUAL',
        e.lotSize ?? '',
        e.entryPrice,
        e.stopLoss,
        e.takeProfit,
        e.actualExitPrice ?? '',
        e.riskUsd.toFixed(2),
        e.rrRatio,
        e.actualResultR ?? '',
        e.pnlUsd.toFixed(2),
        e.outcome,
        e.confluenceNotes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`trading-eagle-diario-${stamp}.csv`, [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
  };

  const handleExportJSON = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const payload = {
      exportedAt: new Date().toISOString(),
      summary: {
        total: entries.length,
        closed: closed.length,
        winRatePct: Number(winRate.toFixed(2)),
        netR: Number(netR.toFixed(2)),
        netPnlUsd: Number(netPnl.toFixed(2)),
      },
      entries,
    };
    downloadFile(
      `trading-eagle-diario-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8;'
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Diario Quant & Disciplina de Riesgo</h1>
          <p className="text-sm text-slate-400">
            Registro auditado con resultado real en R, lotaje, fuente de datos y exportación CSV/JSON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportCSV}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-700 bg-[#111827] hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span>Exportar CSV</span>
          </button>
          <button
            onClick={handleExportJSON}
            disabled={entries.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-700 bg-[#111827] hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            <span>Exportar JSON</span>
          </button>
        </div>
      </div>

      {consecutiveLosses >= 2 && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded border border-red-500/40 bg-red-500/10 text-xs text-red-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
            <span>{consecutiveLosses} pérdidas consecutivas · Pausa recomendada</span>
          </div>
          <button
            onClick={onResetCooldown}
            className="underline text-amber-300 hover:text-amber-200 cursor-pointer whitespace-nowrap"
          >
            Desbloquear
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg">
          <div className="text-xs text-slate-400">Operaciones</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-1">
            {entries.length}
          </div>
        </div>
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg">
          <div className="text-xs text-slate-400">Efectividad</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-300 mt-1">
            {winRate.toFixed(1)}%
          </div>
        </div>
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg">
          <div className="text-xs text-slate-400">Resultado Real (R)</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              netR >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {netR >= 0 ? '+' : ''}
            {netR.toFixed(2)}R
          </div>
        </div>
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg">
          <div className="text-xs text-slate-400">PnL Neto</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              netPnl >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {netPnl >= 0 ? '+' : ''}${netPnl.toFixed(2)}
          </div>
        </div>
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-400">Racha Pérdidas</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              consecutiveLosses >= 2 ? 'text-red-400' : 'text-slate-100'
            }`}
          >
            {consecutiveLosses}
          </div>
        </div>
      </div>

      {/* Journal Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
        {entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-medium text-slate-200">Aún no hay operaciones registradas</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Usa el Calculador de Riesgo Quant en la Terminal para validar tu Entrada, SL, TP (1:2), lotaje por tick value/size y registrar tu operación con datos en vivo.
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">Fecha</th>
                <th className="py-3 px-3">Activo</th>
                <th className="py-3 px-3">Dir.</th>
                <th className="py-3 px-3">Fuente</th>
                <th className="py-3 px-3 text-right">Lotes</th>
                <th className="py-3 px-3 text-right">Entrada</th>
                <th className="py-3 px-3 text-right">SL</th>
                <th className="py-3 px-3 text-right">TP</th>
                <th className="py-3 px-3 text-right">Salida</th>
                <th className="py-3 px-3 text-right">Riesgo</th>
                <th className="py-3 px-3">Resultado Real</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs font-mono tabular-nums">
              {entries.map((item) => {
                const isClosing = closingId === item.id;
                const previewR = isClosing ? computeActualR(item, parseFloat(exitInput)) : null;
                const previewUsd =
                  previewR !== null ? Number((item.riskUsd * previewR).toFixed(2)) : null;

                return (
                  <React.Fragment key={item.id}>
                    <tr className="hover:bg-slate-800/35">
                      <td className="py-3 px-4 text-slate-400 font-sans whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString('es-ES', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3 px-3 font-sans font-medium text-slate-200 whitespace-nowrap">
                        {item.symbolName}
                      </td>
                      <td className="py-3 px-3">
                        <span className={item.direction === 'BUY' ? 'text-emerald-400' : 'text-red-400'}>
                          {item.direction === 'BUY' ? 'COMPRA' : 'VENTA'}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-sans text-[11px] text-slate-400 whitespace-nowrap">
                        {item.dataSource || 'MANUAL'}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-300">
                        {typeof item.lotSize === 'number' ? item.lotSize.toFixed(2) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-200">{item.entryPrice}</td>
                      <td className="py-3 px-3 text-right text-red-400">{item.stopLoss}</td>
                      <td className="py-3 px-3 text-right text-emerald-400">{item.takeProfit}</td>
                      <td className="py-3 px-3 text-right text-slate-300">
                        {typeof item.actualExitPrice === 'number' ? item.actualExitPrice : '—'}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-300">${item.riskUsd.toFixed(2)}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {item.outcome === 'OPEN' && (
                          <span className="text-amber-300 font-sans">Abierta</span>
                        )}
                        {item.outcome === 'WIN' && (
                          <span className="text-emerald-400 font-semibold">
                            {typeof item.actualResultR === 'number'
                              ? `${item.actualResultR >= 0 ? '+' : ''}${item.actualResultR.toFixed(2)}R `
                              : `+${item.rrRatio}R `}
                            (+${item.pnlUsd.toFixed(2)})
                          </span>
                        )}
                        {item.outcome === 'LOSS' && (
                          <span className="text-red-400 font-semibold">
                            {typeof item.actualResultR === 'number'
                              ? `${item.actualResultR.toFixed(2)}R `
                              : '-1.00R '}
                            (-${Math.abs(item.pnlUsd).toFixed(2)})
                          </span>
                        )}
                        {item.outcome === 'CANCELLED' && (
                          <span className="text-slate-500 font-sans">Cancelada</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {item.outcome === 'OPEN' && (
                            <>
                              <button
                                onClick={() => handleOpenClose(item, item.takeProfit)}
                                title="Cerrar con precio real (TP)"
                                className="p-1 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/30 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleOpenClose(item, item.stopLoss)}
                                title="Cerrar con precio real (SL)"
                                className="p-1 rounded bg-red-500/15 text-red-400 hover:bg-red-500/30 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => onDeleteEntry(item.id)}
                            title="Eliminar registro"
                            className="p-1 rounded text-slate-500 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isClosing && (
                      <tr className="bg-[#0B0F17]">
                        <td colSpan={12} className="px-4 py-3 font-sans">
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <span className="text-slate-300 font-medium">
                              Registrar cierre real ({item.symbolName}):
                            </span>
                            <input
                              type="number"
                              step="any"
                              value={exitInput}
                              onChange={(e) => setExitInput(e.target.value)}
                              className="w-32 px-2.5 py-1 bg-[#111827] border border-slate-700 rounded font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
                              placeholder="Precio salida"
                            />
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => setExitInput(String(item.takeProfit))}
                                className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer text-[11px]"
                              >
                                TP
                              </button>
                              <button
                                onClick={() => setExitInput(String(item.entryPrice))}
                                className="px-2 py-1 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer text-[11px]"
                              >
                                BE
                              </button>
                              <button
                                onClick={() => setExitInput(String(item.stopLoss))}
                                className="px-2 py-1 rounded border border-red-500/40 text-red-400 hover:bg-red-500/10 cursor-pointer text-[11px]"
                              >
                                SL
                              </button>
                            </div>
                            {previewR !== null && previewUsd !== null && (
                              <span
                                className={`font-mono tabular-nums font-semibold ${
                                  previewR >= 0 ? 'text-emerald-400' : 'text-red-400'
                                }`}
                              >
                                {previewR >= 0 ? '+' : ''}
                                {previewR.toFixed(2)}R ({previewUsd >= 0 ? '+' : ''}$
                                {previewUsd.toFixed(2)})
                              </span>
                            )}
                            <div className="flex items-center gap-1.5 ml-auto">
                              <button
                                onClick={() => handleConfirmClose(item)}
                                disabled={previewR === null}
                                className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold cursor-pointer"
                              >
                                Confirmar Cierre
                              </button>
                              <button
                                onClick={() => handleConfirmClose(item, true)}
                                className="px-2.5 py-1 rounded border border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer"
                              >
                                Cancelar op.
                              </button>
                              <button
                                onClick={() => setClosingId(null)}
                                className="px-2 py-1 text-slate-500 hover:text-slate-300 cursor-pointer"
                              >
                                Cerrar
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
