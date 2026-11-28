/**
 * What a guest (QR scanner, no account) may see and ask for.
 *
 * Guests never touch the restaurant's private data directly. They read a
 * public projection (menu + their table) and submit requests. Requests are
 * validated and applied here, with server-side prices and limits, either
 * immediately (local mode) or by the staff app (Firebase mode).
 */
import { uid } from '../lib/format';
import type { MenuItem, OrderLine, Restaurant, RestaurantData, TableStatus } from '../lib/types';
import { addToTable, callWaiter, computeBill, findTable } from './ops';

export type PublicRestaurant = Pick<Restaurant,
  'id' | 'slug' | 'name' | 'type' | 'tagline' | 'gstPercent' | 'upiId' | 'upiName' | 'googleReviewUrl'
>;

export interface PublicTable {
  number: number;
  status: TableStatus;
  lines: OrderLine[];
}

export interface PublicMenu {
  menu: MenuItem[];
  categories: string[];
}

export interface PublicView extends PublicMenu {
  restaurant: PublicRestaurant;
  table: PublicTable | null;
}

export type GuestRequest =
  | { type: 'order'; lines: { itemId: string; qty: number }[]; note: string }
  | { type: 'call'; message: string }
  | { type: 'bill' }
  | { type: 'paid'; tip: number }
  | { type: 'feedback'; rating: number; comment: string };

/** Explicit allow-list for information that may be read without signing in. */
export function publicRestaurant(r: Restaurant): PublicRestaurant {
  return {
    id: r.id, slug: r.slug, name: r.name, type: r.type, tagline: r.tagline,
    gstPercent: r.gstPercent, upiId: r.upiId, upiName: r.upiName,
    googleReviewUrl: r.googleReviewUrl,
  };
}

export const publicMenu = (d: RestaurantData): PublicMenu => ({
  menu: d.menu.filter((m) => m.inStock),
  categories: d.categories,
});

export function publicTable(d: RestaurantData, n: number): PublicTable | null {
  const t = d.tables.find((x) => x.number === n);
  if (!t) return null;
  // Do not expose guest IDs, names, phone numbers, loyalty data or payment metadata.
  return {
    number: t.number,
    status: t.status,
    lines: t.lines.map(({ itemId, name, price, qty }) => ({ itemId, name, price, qty })),
  };
}

const clampInt = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(Number(v) || 0)));
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

/** Validates and applies one guest request. Throws a readable error if it is not allowed. */
export function applyGuestRequest(d: RestaurantData, r: Restaurant, n: number, req: GuestRequest) {
  const t = findTable(d, n);
  switch (req.type) {
    case 'order': {
      const lines: OrderLine[] = [];
      for (const l of (req.lines ?? []).slice(0, 30)) {
        const m = d.menu.find((x) => x.id === l.itemId && x.inStock);
        if (!m) continue;
        lines.push({ itemId: m.id, name: m.name, price: m.price, qty: clampInt(l.qty, 1, 50) });
      }
      if (!lines.length) throw new Error('These dishes are no longer available');
      if (t.status === 'payment_pending') throw new Error('Your payment is being confirmed — please ask the staff');
      return addToTable(d, n, lines, 'customer', text(req.note, 200));
    }
    case 'call':
      return callWaiter(d, n, text(req.message, 80) || 'Need help');
    case 'bill':
      if (!t.lines.length) throw new Error('Nothing ordered yet');
      if (t.status === 'occupied') t.status = 'bill_sent';
      return;
    case 'paid': {
      if (!t.lines.length) throw new Error('Nothing to pay');
      // Public QR guests cannot claim or redeem loyalty points without verified identity.
      const b = computeBill(t, r, undefined, 0, clampInt(req.tip, 0, 100_000));
      t.status = 'payment_pending';
      t.pendingPayment = { amount: b.payable, mode: 'UPI', pointsRedeemed: b.pointsRedeemed, tip: b.tip, at: Date.now() };
      return;
    }
    case 'feedback':
      d.feedback.unshift({
        id: uid('f_'), guestName: 'Guest', tableNumber: n,
        rating: clampInt(req.rating, 1, 5), comment: text(req.comment, 500), createdAt: Date.now(),
      });
      return;
    default:
      throw new Error('Unknown request');
  }
}


export interface FailedGuestRequest {
  id: string;
  type: GuestRequest['type'];
  tableNumber: number;
  attemptCount: number;
  failureCode: string;
  lastErrorMessage: string;
  failedAt: number | null;
}
