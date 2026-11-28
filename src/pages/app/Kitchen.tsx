import { useEffect, useState } from 'react';
import { Empty, PageTitle, useAction } from '../../components/ui';
import { ago, time } from '../../lib/format';
import type { FailedGuestRequest } from '../../services/guestOps';
import type { KotStatus } from '../../lib/types';
import { db } from '../../services/db';
import { useApp } from './ctx';

const FLOW: KotStatus[] = ['New', 'Preparing', 'Ready', 'Served'];
const COLOR: Record<KotStatus, string> = { New: 'bg-slate-900 text-white', Preparing: 'bg-amber-400', Ready: 'bg-green-500 text-white', Served: 'bg-slate-200' };

export default function Kitchen() {
  const { data, mutate, can, user } = useApp();
  const [showServed, setShowServed] = useState(false);
  const [failedRequests, setFailedRequests] = useState<FailedGuestRequest[]>([]);
  const run = useAction();
  const canRecover = can('owner', 'manager');

  useEffect(() => {
    if (!canRecover) {
      setFailedRequests([]);
      return;
    }
    return db.watchFailedGuestRequests(user.restaurantId, setFailedRequests);
  }, [canRecover, user.restaurantId]);

  const retryRequest = (requestId: string) => run(
    () => db.retryFailedGuestRequest(user.restaurantId, requestId),
    'Request queued for retry',
  );
  const kots = data.kots.filter((k) => showServed || k.status !== 'Served').slice(0, 80);
  const move = (id: string, status: KotStatus) => mutate((d) => { const k = d.kots.find((x) => x.id === id); if (k) k.status = status; });

  return (
    <div>
      <PageTitle title="Orders &" accent="Kitchen" sub="Every order from staff or a guest's phone lands here as a KOT."
        actions={<button className="btn-ghost" onClick={() => setShowServed((v) => !v)}>{showServed ? 'Hide served' : 'Show served'}</button>} />

      {canRecover && failedRequests.length > 0 && (
        <section className="card p-4 mb-4 border border-red-200" aria-label="Failed guest requests">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-black text-red-700">Guest requests needing attention</p>
              <p className="text-xs text-slate-500">These requests were retained instead of being discarded. Review the reason before retrying.</p>
            </div>
            <span className="chip bg-red-100 text-red-700">{failedRequests.length} failed</span>
          </div>
          <div className="space-y-2 mt-3">
            {failedRequests.map((request) => (
              <div key={request.id} className="rounded-2xl bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-sm">Table {request.tableNumber} · {request.type} · {request.attemptCount} attempts</p>
                  <p className="text-xs text-red-700 mt-1">{request.lastErrorMessage}</p>
                  <p className="text-[11px] text-slate-400 mt-1">Reference: {request.id}</p>
                </div>
                <button className="btn-dark py-2 px-3 text-xs shrink-0" onClick={() => retryRequest(request.id)}>
                  Retry request
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {can('owner', 'manager', 'waiter') && data.waiterCalls.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-3xl p-4 mb-4">
          <p className="font-black">🛎️ Waiter call queue</p>
          {data.waiterCalls.map((c) => (
            <div key={c.id} className="flex justify-between items-center gap-2 mt-2 bg-white rounded-2xl p-3">
              <p className="text-sm font-bold">Table {c.tableNumber} — {c.message} <span className="text-slate-400 font-semibold">{ago(c.createdAt)}</span></p>
              <button className="btn-dark py-1.5 px-3 text-xs shrink-0" onClick={() => mutate((d) => { d.waiterCalls = d.waiterCalls.filter((x) => x.id !== c.id); })}>Done</button>
            </div>
          ))}
        </div>
      )}

      {!kots.length ? <Empty icon="👨‍🍳" title="No open orders" sub="New KOTs appear here instantly." /> : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {kots.map((k) => (
            <div key={k.id} className={`card p-4 ${k.status === 'New' ? 'border-2 border-brand' : ''}`}>
              <div className="flex justify-between items-start gap-2">
                <div>
                  <p className="font-black text-lg">Table {k.tableNumber}</p>
                  <p className="text-xs text-slate-500">KOT #{k.kotNo} • {time(k.createdAt)} ({ago(k.createdAt)}) • {k.source === 'customer' ? '📱 Guest' : '🧑‍🍳 Staff'}</p>
                </div>
                <span className={`chip ${COLOR[k.status]}`}>{k.status}</span>
              </div>
              <ul className="mt-3 space-y-1">
                {k.lines.map((l, i) => <li key={i} className="font-bold"><span className="text-brand">{l.qty}×</span> {l.name}</li>)}
              </ul>
              {k.note && <p className="mt-2 text-sm bg-orange-50 rounded-xl px-3 py-2 font-semibold">📝 {k.note}</p>}
              <div className="flex gap-2 mt-3 flex-wrap">
                {FLOW.filter((s) => s !== 'New').map((s) => (
                  <button key={s} onClick={() => move(k.id, s)} disabled={k.status === s}
                    className={`flex-1 px-3 py-2 rounded-full text-xs font-black ${k.status === s ? COLOR[s] : 'bg-slate-100 hover:bg-slate-200'}`}>
                    {s === 'Ready' ? '✓ ' : ''}{s}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
