import { useState } from 'react';
import TableModal, { tableUrl } from '../../components/TableModal';
import { Empty, Modal, PageTitle, QR, STATUS, StatusChip, useAction } from '../../components/ui';
import { billTotals, inr, secureToken, time, uid } from '../../lib/format';
import type { Table, TableStatus } from '../../lib/types';
import { useApp } from './ctx';

export default function Tables() {
  const ctx = useApp();
  const { data, restaurant: r, mutate, can } = ctx;
  const run = useAction();
  const [open, setOpen] = useState<Table | null>(null);
  const [filter, setFilter] = useState<TableStatus | 'all'>('all');
  const [printing, setPrinting] = useState(false);

  const list = data.tables.filter((t) => filter === 'all' || t.status === filter);
  const addTable = () => run(() => mutate((d) => {
    const next = Math.max(0, ...d.tables.map((t) => t.number)) + 1;
    d.tables.push({ id: uid('t_'), number: next, qrToken: secureToken(), seats: 4, status: 'free', guestName: '', lines: [] });
    return next;
  }), 'Table added');
  const removeLast = () => run(() => mutate((d) => {
    const last = [...d.tables].sort((a, b) => b.number - a.number)[0];
    if (!last) throw new Error('No tables');
    if (last.status !== 'free') throw new Error(`Table ${last.number} is in use — free it first`);
    d.tables = d.tables.filter((t) => t.id !== last.id);
  }), 'Table removed');

  return (
    <div>
      <div className="print:hidden">
      <PageTitle title="Tables" accent="+ Smart QR" sub="Tap a table — bill, KOT and payment all here."
        actions={<>
          {can('owner', 'manager') && <button className="btn-ghost" onClick={removeLast}>− Remove last</button>}
          {can('owner', 'manager') && <button className="btn-ghost" onClick={addTable}>+ Add table</button>}
          <button className="btn-dark" onClick={() => setPrinting(true)}>🖨 Print QR codes</button>
        </>} />
      <div className="flex gap-2 flex-wrap mb-4">
        {(['all', 'free', 'occupied', 'bill_sent', 'payment_pending', 'cleaning'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-3 py-2 rounded-full text-xs font-black border ${filter === f ? 'bg-brand text-white border-brand' : 'bg-white'}`}>
            {f === 'all' ? `All (${data.tables.length})` : `${STATUS[f].label} (${data.tables.filter((t) => t.status === f).length})`}
          </button>
        ))}
      </div>
      {!list.length ? <Empty icon="🪑" title="No tables here" /> : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {list.map((t) => {
            const b = billTotals(t.lines, r.gstPercent);
            return (
              <button key={t.id} onClick={() => setOpen(t)} className="text-left card p-4 hover:border-brand">
                <div className="flex justify-between items-start gap-2">
                  <span className="font-black text-xl">Table {t.number}</span>
                  <StatusChip status={t.status} />
                </div>
                <p className="font-bold mt-2 text-sm truncate">{t.guestName || '—'}</p>
                <p className="text-xs text-slate-500">{t.openedAt ? time(t.openedAt) : '—'} • {t.lines.reduce((s, l) => s + l.qty, 0)} items{t.waiterName ? ` • ${t.waiterName}` : ''}</p>
                <p className="font-black text-lg mt-1">{inr(b.total)}</p>
              </button>
            );
          })}
        </div>
      )}
      <TableModal table={open} ctx={ctx} onClose={() => setOpen(null)} />
      </div>

      <Modal open={printing} onClose={() => setPrinting(false)} wide title="Table QR codes">
        <p className="text-sm text-slate-500 mb-3">Each code is bound to one table with a private token. Replace older QR cards; tokenless or previously printed codes will no longer work.</p>
        <button className="btn-primary mb-4" onClick={() => window.print()}>🖨 Print</button>
      </Modal>
      {printing && (
        <div className="hidden print:grid grid-cols-3 gap-6 p-6">
          {data.tables.map((t) => (
            <div key={t.id} className="border-4 border-slate-900 rounded-3xl p-4 text-center break-inside-avoid">
              <p className="font-black">{r.name}</p>
              <div className="flex justify-center my-2"><QR value={tableUrl(r.slug, t.number, t.qrToken)} size={170} /></div>
              <p className="font-black text-2xl">Table {t.number}</p>
              <p className="text-xs">Scan to order & pay</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
