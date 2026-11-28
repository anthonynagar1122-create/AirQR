import type { OrderLine } from './types';

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export const uid = (p = '') =>
  p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const DAY = 86_400_000;

export const daysSince = (t: number) => Math.max(0, Math.floor((Date.now() - t) / DAY));

export const ago = (t?: number) => {
  if (!t) return '—';
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

export const time = (t?: number) =>
  t ? new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';

export const dateTime = (t: number) =>
  new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const startOfDay = (t = Date.now()) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export const billTotals = (lines: OrderLine[], gstPercent: number) => {
  const sub = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const gst = Math.round((sub * gstPercent) / 100);
  return { sub, gst, total: sub + gst };
};

export const slugify = (s: string) =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 40);

export const normalizePhone = (p: string) => p.replace(/\D/g, '').slice(-10);

export const waLink = (phone: string, text: string) =>
  `https://wa.me/91${normalizePhone(phone)}?text=${encodeURIComponent(text)}`;

export const upiLink = (vpa: string, name: string, amount: number, note: string) =>
  `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(name)}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;

export const mergeLines = (lines: OrderLine[], add: OrderLine[]) => {
  const out = lines.map((l) => ({ ...l }));
  for (const a of add) {
    const ex = out.find((l) => l.itemId === a.itemId);
    if (ex) ex.qty += a.qty;
    else out.push({ ...a });
  }
  return out.filter((l) => l.qty > 0);
};


/** Generates a cryptographically random 128-bit token for one printed table QR. */
export const secureToken = () => {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error('Secure QR generation is unavailable. Open AirQR over HTTPS and try again.');
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};
