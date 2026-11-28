import { describe, expect, it } from 'vitest';
import { secureToken } from '../../src/lib/format';
import type { Restaurant, RestaurantData } from '../../src/lib/types';
import { applyGuestRequest, publicRestaurant, publicTable, type GuestRequest } from '../../src/services/guestOps';

const restaurant: Restaurant = {
  id: 'r1', slug: 'sample-cafe', name: 'Sample Cafe', type: 'cafe',
  tagline: 'Fresh food', address: 'Private Street', city: 'Jaipur',
  phone: 'customer-phone-private', gstin: 'private-gstin',
  upiId: 'sample@okaxis', upiName: 'Sample Cafe', gstPercent: 5,
  googleReviewUrl: '', ownerId: 'owner-doc-private', createdAt: 1,
  loyalty: { enabled: true, pointsPerRupee: 1, redeemPoints: 100, redeemValue: 10,
    birthdayBonus: 100, maxRedeemPercent: 30, lapsedAfterDays: 30 },
};

const data: RestaurantData = {
  tables: [{ id: 'table-id-private', number: 1, qrToken: '0123456789abcdef0123456789abcdef', seats: 4, status: 'occupied',
    guestId: 'guest-id-private', guestName: 'Private Customer', openedAt: 1,
    waiterName: 'Staff Name', lines: [{ itemId: 'dish-1', name: 'Dosa', price: 120, qty: 2 }],
    pendingPayment: { amount: 252, mode: 'UPI', pointsRedeemed: 500, tip: 0, at: 2 } }],
  menu: [], categories: [],
  guests: [{ id: 'guest-id-private', name: 'Private Customer', phone: 'private-phone',
    visits: 4, points: 500, spend: 800, lastVisitAt: 1, firstVisitAt: 1,
    favourite: 'Dosa', birthday: '', note: 'private note', tags: [], usual: [] }],
  kots: [], payments: [], pointsTx: [], waiterCalls: [], campaigns: [], feedback: [],
  counters: { kot: 1, bill: 1 },
};

describe('public Firestore projections', () => {
  it('only exposes the restaurant allow-list', () => {
    const p = publicRestaurant(restaurant);
    expect(Object.keys(p).sort()).toEqual([
      'id', 'slug', 'name', 'type', 'tagline', 'gstPercent', 'upiId', 'upiName', 'googleReviewUrl',
    ].sort());
    expect(JSON.stringify(p)).not.toContain('owner-doc-private');
    expect(JSON.stringify(p)).not.toContain('private-gstin');
    expect(JSON.stringify(p)).not.toContain('customer-phone-private');
  });

  it('does not expose customer, loyalty, staff or payment details in the table projection', () => {
    const p = publicTable(data, 1);
    expect(p).toEqual({ number: 1, status: 'occupied',
      lines: [{ itemId: 'dish-1', name: 'Dosa', price: 120, qty: 2 }] });
    const json = JSON.stringify(p);
    for (const field of ['Private Customer', 'guest-id-private', 'private-phone',
      'private note', 'Staff Name', 'pendingPayment', 'pointsRedeemed']) {
      expect(json).not.toContain(field);
    }
  });

  it('rejects legacy unauthenticated phone-number loyalty enrollment', () => {
    const copy = structuredClone(data);
    expect(() => applyGuestRequest(copy, restaurant, 1, {
      type: 'join', name: 'Someone else', phone: 'private-phone',
    } as unknown as GuestRequest)).toThrow('Unknown request');
    expect(copy.tables[0].guestId).toBe('guest-id-private');
  });

  it('does not trust a guest-supplied feedback name', () => {
    const copy = structuredClone(data);
    applyGuestRequest(copy, restaurant, 1, {
      type: 'feedback', rating: 5, comment: 'Great', guestName: 'Private Customer',
    } as GuestRequest);
    expect(copy.feedback[0].guestName).toBe('Guest');
  });

  it('ignores forged public loyalty redemption fields', () => {
    const copy = structuredClone(data);
    applyGuestRequest(copy, restaurant, 1, {
      type: 'paid', tip: 0, pointsRedeemed: 500,
    } as GuestRequest);
    expect(copy.tables[0].pendingPayment?.pointsRedeemed).toBe(0);
    expect(copy.guests[0].points).toBe(500);
  });


  it('generates unique 128-bit hexadecimal QR tokens', () => {
    const first = secureToken();
    const second = secureToken();
    expect(first).toMatch(/^[a-f0-9]{32}$/i);
    expect(second).toMatch(/^[a-f0-9]{32}$/i);
    expect(second).not.toBe(first);
  });

});
