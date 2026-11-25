import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import type { TableStatus } from '../lib/types';

const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err'; id: number } | null>(null);
  const show = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => setToast({ msg, kind, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && (
        <div role="status" className={`no-print fixed left-1/2 -translate-x-1/2 bottom-6 z-[60] px-5 py-3 rounded-full text-sm font-bold shadow-xl max-w-[92vw] text-center text-white ${toast.kind === 'err' ? 'bg-red-600' : 'bg-slate-900'}`}>
          {toast.msg}
        </div>
      )}
    </ToastCtx.Provider>
  );
}

/** Runs an async action and reports its error as a toast. */
export function useAction() {
  const toast = useToast();
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
      return undefined;
    }
  }, [toast]);
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 bg-black/40 overflow-y-auto" onClick={onClose}>
      <div className="min-h-full flex items-end sm:items-center justify-center p-3">
        <div role="dialog" aria-modal="true" className={`bg-white w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} rounded-[28px] p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
          <div className="flex justify-between items-start gap-3 mb-3">
            <div className="font-black text-xl min-w-0">{title}</div>
            <button aria-label="Close" onClick={onClose} className="w-9 h-9 bg-slate-100 hover:bg-slate-200 rounded-full font-black shrink-0">✕</button>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className="font-black text-2xl mt-1">{value}</p>
      {sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}
    </div>
  );
}

export function PageTitle({ title, accent, sub, actions }: { title: string; accent?: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
      <div>
        <h1 className="font-display text-3xl sm:text-4xl font-black">
          {title} {accent && <span className="text-brand">{accent}</span>}
        </h1>
        {sub && <p className="text-slate-500 text-sm mt-1">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 no-print">{actions}</div>}
    </div>
  );
}

export function Empty({ icon, title, sub, action }: { icon: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="card p-8 text-center">
      <div className="text-4xl">{icon}</div>
      <p className="font-black mt-2">{title}</p>
      {sub && <p className="text-sm text-slate-500 mt-1">{sub}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const STATUS: Record<TableStatus, { label: string; bg: string; dot: string }> = {
  free: { label: 'Free', bg: '#DCFCE7', dot: '#22C55E' },
  occupied: { label: 'Occupied', bg: '#FEE2E2', dot: '#EF4444' },
  bill_sent: { label: 'Bill Sent', bg: '#FEF9C3', dot: '#EAB308' },
  payment_pending: { label: 'Paid? Verify', bg: '#DBEAFE', dot: '#3B82F6' },
  cleaning: { label: 'Needs Cleaning', bg: '#E2E8F0', dot: '#94A3B8' },
};

export function StatusChip({ status }: { status: TableStatus }) {
  return <span className="chip" style={{ background: STATUS[status].bg }}>{STATUS[status].label}</span>;
}

export function QR({ value, size = 160 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(value, { width: size * 2, margin: 1, color: { dark: '#0F172A', light: '#FFFFFF' } }).then(setSrc).catch(() => setSrc(''));
  }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR code for ${value}`} /> : <div style={{ width: size, height: size }} className="bg-slate-100 rounded" />;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

export function VegDot({ veg }: { veg: boolean }) {
  return (
    <span title={veg ? 'Veg' : 'Non-veg'} className={`inline-grid place-items-center w-3.5 h-3.5 border-2 rounded-sm align-middle ${veg ? 'border-green-600' : 'border-red-600'}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${veg ? 'bg-green-600' : 'bg-red-600'}`} />
    </span>
  );
}

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={`${small ? 'w-9 h-9 text-lg' : 'w-11 h-11 text-xl'} rounded-2xl bg-brand text-white grid place-items-center font-black`}>◧</div>
      <p className={`font-black leading-none ${small ? 'text-base' : 'text-lg'}`}>Air<span className="text-brand">QR</span></p>
    </div>
  );
}
