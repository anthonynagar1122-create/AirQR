/**
 * Pure domain operations on a restaurant's data. Every function receives the
 * current RestaurantData and mutates it in place. The storage backend runs
 * them inside `db.mutate()` — locally as a read/modify/write, and with
 * Firestore later as a transaction — so business rules live in one place.
 */
import { billTotals, mergeLines, normalizePhone, secureToken, uid } from '../lib/format';
import type {
  Guest, Kot, LoyaltyRules, OrderLine, Payment, PaymentMode, Restaurant, RestaurantData, Table,
} from '../lib/types';

export const pointsToRupees = (points: number, r: LoyaltyRules) =>
  Math.floor(points / r.redeemPoints) * r.redeemValue;

/** Largest redeemable points (multiple of redeemPoints) allowed on a bill. */
export const maxRedeemablePoints = (available: number, billTotal: number, r: LoyaltyRules) => {
  if (!r.enabled) return 0;
  const capRupees = Math.floor((billTotal * r.maxRedeemPercent) / 100);
  const units = Math.min(Math.floor(available / r.redeemPoints), Math.floor(capRupees / r.redeemValue));
  return Math.max(0, units) * r.redeemPoints;
};

export const tierOf = (g: Guest): 'New' | 'Regular' | 'VIP' =>
  g.visits >= 25 || g.spend >= 15000 ? 'VIP' : g.visits >= 3 ? 'Regular' : 'New';

export const findTable = (d: RestaurantData, tableNumber: number) => {
  const t = d.tables.find((x) => x.number === tableNumber);
  if (!t) throw new Error(`Table ${tableNumber} not found`);
  return t;
};

export function findOrCreateGuest(d: RestaurantData, name: string, phone: string): Guest {
  const p = normalizePhone(phone);
  if (p.length !== 10) throw new Error('Enter a valid 10-digit mobile number');
  let g = d.guests.find((x) => normalizePhone(x.phone) === p);
  if (!g) {
    g = {
      id: uid('g_'), name: name.trim() || 'Guest', phone: p, visits: 0, points: 0, spend: 0,
      lastVisitAt: Date.now(), firstVisitAt: Date.now(), favourite: '', birthday: '', note: '',
      tags: [], usual: [],
    };
    d.guests.unshift(g);
  } else if (name.trim() && g.name === 'Guest') {
    g.name = name.trim();
  }
  return g;
}

export function seatGuest(d: RestaurantData, tableNumber: number, guest?: Guest, waiterName?: string) {
  const t = findTable(d, tableNumber);
  if (guest) {
    t.guestId = guest.id;
    t.guestName = guest.name;
  }
  if (t.status === 'free' || t.status === 'cleaning') {
    t.status = 'occupied';
    t.openedAt = Date.now();
    if (!guest) t.guestName = t.guestName || 'Walk-in';
  }
  if (waiterName) t.waiterName = waiterName;
  return t;
}

/** Adds lines to a table's running bill and fires a kitchen ticket (KOT). */
export function addToTable(
  d: RestaurantData, tableNumber: number, add: OrderLine[], source: Kot['source'], note = '',
): Kot | null {
  const t = findTable(d, tableNumber);
  const positive = add.filter((l) => l.qty > 0);
  if (!positive.length) return null;
  if (t.status === 'free' || t.status === 'cleaning') {
    t.status = 'occupied';
    t.openedAt = Date.now();
    t.guestName = t.guestName && t.guestName !== '—' ? t.guestName : 'Walk-in';
  }
  if (t.status === 'bill_sent') t.status = 'occupied';
  t.lines = mergeLines(t.lines, positive);
  d.counters.kot += 1;
  const kot: Kot = {
    id: uid('k_'), kotNo: d.counters.kot, tableNumber, note, source, status: 'New', createdAt: Date.now(),
    lines: positive.map((l) => ({ name: l.name, qty: l.qty })),
  };
  d.kots.unshift(kot);
  return kot;
}

/** Edits a quantity on a running bill without firing a KOT (corrections / voids). */
export function adjustLine(d: RestaurantData, tableNumber: number, itemId: string, delta: number) {
  const t = findTable(d, tableNumber);
  t.lines = t.lines.map((l) => (l.itemId === itemId ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0);
}

export function setTableStatus(d: RestaurantData, tableNumber: number, status: Table['status']) {
  const t = findTable(d, tableNumber);
  t.status = status;
  if (status === 'free') {
    t.lines = [];
    t.guestId = undefined;
    t.guestName = '';
    t.openedAt = undefined;
    t.waiterName = undefined;
    t.pendingPayment = undefined;
  }
}

export interface SettleInput {
  mode: PaymentMode;
  pointsRedeemed: number;
  tip: number;
  staffName: string;
}

export function computeBill(t: Pick<Table, 'lines'>, r: Pick<Restaurant, 'gstPercent'> & Partial<Pick<Restaurant, 'loyalty'>>, guest: Guest | undefined, pointsRedeemed: number, tip: number) {
  const { sub, gst, total } = billTotals(t.lines, r.gstPercent);
  const maxPts = guest && r.loyalty ? maxRedeemablePoints(guest.points, total, r.loyalty) : 0;
  const pts = Math.min(Math.max(0, pointsRedeemed), maxPts);
  const discount = guest && r.loyalty ? pointsToRupees(pts, r.loyalty) : 0;
  const payable = Math.max(0, total - discount + Math.max(0, Math.round(tip)));
  const earned = guest && r.loyalty?.enabled ? Math.floor((total - discount) * r.loyalty.pointsPerRupee) : 0;
  return { sub, gst, total, maxPts, pointsRedeemed: pts, discount, tip: Math.max(0, Math.round(tip)), payable, earned };
}

/** Closes a table: records the payment, updates the guest, awards points. */
export function settleTable(d: RestaurantData, r: Restaurant, tableNumber: number, input: SettleInput): Payment {
  const t = findTable(d, tableNumber);
  if (!t.lines.length) throw new Error('No items on this table');
  const guest = t.guestId ? d.guests.find((g) => g.id === t.guestId) : undefined;
  const b = computeBill(t, r, guest, input.pointsRedeemed, input.tip);
  d.counters.bill += 1;
  const payment: Payment = {
    id: uid('p_'), billNo: d.counters.bill, tableNumber, guestId: guest?.id, guestName: guest?.name || t.guestName || 'Walk-in',
    lines: t.lines.map((l) => ({ ...l })), subtotal: b.sub, gst: b.gst, discount: b.discount, tip: b.tip,
    total: b.payable, pointsRedeemed: b.pointsRedeemed, pointsEarned: b.earned, mode: input.mode,
    staffName: input.staffName, createdAt: Date.now(),
  };
  d.payments.unshift(payment);

  if (guest) {
    guest.visits += 1;
    guest.spend += payment.total;
    guest.lastVisitAt = Date.now();
    guest.points += b.earned - b.pointsRedeemed;
    guest.usual = t.lines.map((l) => ({ ...l }));
    const top = [...t.lines].sort((a, z) => z.qty * z.price - a.qty * a.price)[0];
    if (top) guest.favourite = top.name;
    if (b.pointsRedeemed) {
      d.pointsTx.unshift({ id: uid('pt_'), guestId: guest.id, guestName: guest.name, delta: -b.pointsRedeemed, label: `Redeemed ₹${b.discount} off on bill #${payment.billNo}`, createdAt: Date.now() });
    }
    if (b.earned) {
      d.pointsTx.unshift({ id: uid('pt_'), guestId: guest.id, guestName: guest.name, delta: b.earned, label: `Earned on bill #${payment.billNo}`, createdAt: Date.now() });
    }
  }
  d.kots.forEach((k) => { if (k.tableNumber === tableNumber && k.status !== 'Served') k.status = 'Served'; });
  d.waiterCalls = d.waiterCalls.filter((c) => c.tableNumber !== tableNumber);
  t.status = 'cleaning';
  t.lines = [];
  t.guestId = undefined;
  t.guestName = '';
  t.openedAt = undefined;
  t.pendingPayment = undefined;
  return payment;
}

export function adjustPoints(d: RestaurantData, guestId: string, delta: number, label: string) {
  const g = d.guests.find((x) => x.id === guestId);
  if (!g) throw new Error('Guest not found');
  if (g.points + delta < 0) throw new Error(`${g.name} only has ${g.points} points`);
  g.points += delta;
  d.pointsTx.unshift({ id: uid('pt_'), guestId: g.id, guestName: g.name, delta, label, createdAt: Date.now() });
  return g;
}

export function callWaiter(d: RestaurantData, tableNumber: number, message: string) {
  findTable(d, tableNumber);
  d.waiterCalls.unshift({ id: uid('w_'), tableNumber, message, createdAt: Date.now() });
}

export function emptyData(tableCount = 6): RestaurantData {
  return {
    tables: Array.from({ length: tableCount }, (_, i) => ({
      id: uid('t_'), number: i + 1, qrToken: secureToken(), seats: 4, status: 'free' as const, guestName: '', lines: [],
    })),
    menu: [], categories: [], guests: [], kots: [], payments: [], pointsTx: [], waiterCalls: [],
    campaigns: [], feedback: [], counters: { kot: 100, bill: 1000 },
  };
}
