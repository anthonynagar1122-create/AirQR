import { DAY, uid } from '../lib/format';
import type { Guest, MenuItem, OrderLine, Payment, Restaurant, RestaurantData } from '../lib/types';
import { emptyData } from './ops';

const item = (name: string, price: number, category: string, emoji: string, veg = true, description = '', popular = false): MenuItem => ({
  id: uid('m_'), name, price, category, emoji, veg, description, inStock: true, popular,
});

export function starterMenu(type: Restaurant['type']): { menu: MenuItem[]; categories: string[] } {
  if (type === 'cafe' || type === 'bakery') {
    const menu = [
      item('Cappuccino', 160, 'Coffee', '☕', true, 'Double shot, steamed milk', true),
      item('Cold Coffee', 180, 'Coffee', '🧋', true, 'Thick & creamy'),
      item('Masala Chai', 60, 'Tea', '🫖'),
      item('Veg Club Sandwich', 220, 'Food', '🥪', true, 'Triple decker, fries on side', true),
      item('Chicken Wrap', 240, 'Food', '🌯', false),
      item('Chocolate Brownie', 140, 'Desserts', '🍫'),
    ];
    return { menu, categories: ['Coffee', 'Tea', 'Food', 'Desserts'] };
  }
  const menu = [
    item('Masala Dosa', 120, 'Dosa', '🥞', true, 'Crisp dosa, potato masala, chutney & sambar', true),
    item('Paneer Dosa', 160, 'Dosa', '🧀'),
    item('Idli (2 pc)', 80, 'Tiffin', '🍚'),
    item('Medu Vada', 90, 'Tiffin', '🍩'),
    item('Veg Thali', 220, 'Meals', '🍛', true, 'Rice, 2 sabzi, dal, roti, sweet', true),
    item('Filter Coffee', 60, 'Beverages', '☕'),
    item('Cold Coffee', 110, 'Beverages', '🧋'),
  ];
  return { menu, categories: ['Dosa', 'Tiffin', 'Meals', 'Beverages'] };
}

export function demoData(): RestaurantData {
  const d = emptyData(8);
  const { menu, categories } = starterMenu('restaurant');
  d.menu = menu;
  d.categories = categories;
  const m = (name: string) => menu.find((x) => x.name === name)!;
  const line = (name: string, qty: number): OrderLine => ({ itemId: m(name).id, name, price: m(name).price, qty });
  const now = Date.now();

  const g = (name: string, phone: string, visits: number, points: number, lapsedDays: number, spend: number, fav: string, extra: Partial<Guest> = {}): Guest => ({
    id: uid('g_'), name, phone, visits, points, spend, lastVisitAt: now - lapsedDays * DAY, firstVisitAt: now - 300 * DAY,
    favourite: fav, birthday: '', note: '', tags: [], usual: [line(fav, 1), line('Filter Coffee', 1)], ...extra,
  });
  const today = new Date();
  const bdayThisWeek = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(Math.min(today.getDate() + 2, 28)).padStart(2, '0')}`;
  d.guests = [
    g('Sharma Uncle', '9876543210', 38, 450, 21, 11400, 'Masala Dosa', { note: 'Corner table pasand, kam mirchi', tags: ['Corner table'] }),
    g('Priya Nair', '9812345678', 52, 1250, 2, 18200, 'Paneer Dosa', { note: 'Filter coffee strong' }),
    g('Rohit Verma', '9900112233', 12, 180, 18, 3600, 'Idli (2 pc)'),
    g('Neha Kapoor', '9822001122', 24, 620, 3, 7200, 'Cold Coffee', { birthday: bdayThisWeek }),
    g('Deepak Rao', '9833004455', 9, 95, 26, 2100, 'Medu Vada'),
    g('Ananya Sharma', '9844007788', 31, 890, 1, 9800, 'Masala Dosa', { note: 'Family table' }),
    g('Vikram Mehta', '9855009900', 2, 60, 5, 450, 'Filter Coffee'),
    g('Kavita Singh', '9866001122', 18, 340, 4, 5400, 'Paneer Dosa'),
  ];
  const [sharma, priya, , , , ananya, , kavita] = d.guests;

  const seat = (n: number, guest: Guest, mins: number, lines: OrderLine[], waiter: string, status: 'occupied' | 'bill_sent' | 'cleaning' = 'occupied') => {
    const t = d.tables[n - 1];
    Object.assign(t, { status, guestId: guest.id, guestName: guest.name, openedAt: now - mins * 60000, lines, waiterName: waiter });
  };
  seat(2, priya, 25, [line('Paneer Dosa', 1), line('Cold Coffee', 1)], 'Ramesh');
  seat(3, kavita, 12, [line('Medu Vada', 2)], 'Suresh');
  seat(4, sharma, 38, [line('Masala Dosa', 2), line('Filter Coffee', 1)], 'Ramesh');
  seat(6, ananya, 30, [line('Masala Dosa', 1), line('Veg Thali', 2)], 'Suresh', 'bill_sent');
  d.tables[4].status = 'cleaning';

  d.kots = [
    { id: uid('k_'), kotNo: 103, tableNumber: 3, lines: [{ name: 'Medu Vada', qty: 2 }], note: '', status: 'Ready', source: 'customer', createdAt: now - 10 * 60000 },
    { id: uid('k_'), kotNo: 102, tableNumber: 2, lines: [{ name: 'Paneer Dosa', qty: 1 }, { name: 'Cold Coffee', qty: 1 }], note: 'Less sugar', status: 'Preparing', source: 'customer', createdAt: now - 22 * 60000 },
    { id: uid('k_'), kotNo: 101, tableNumber: 4, lines: [{ name: 'Masala Dosa', qty: 2 }, { name: 'Filter Coffee', qty: 1 }], note: 'Kam mirchi', status: 'Served', source: 'staff', createdAt: now - 35 * 60000 },
  ];
  d.counters = { kot: 103, bill: 1000 };
  d.waiterCalls = [{ id: uid('w_'), tableNumber: 4, message: 'Needs water 💧', createdAt: now - 3 * 60000 }];

  // 14 days of bill history so reports have shape.
  const pool: OrderLine[][] = [
    [line('Masala Dosa', 2), line('Filter Coffee', 2)],
    [line('Veg Thali', 1), line('Cold Coffee', 1)],
    [line('Idli (2 pc)', 2), line('Medu Vada', 1)],
    [line('Paneer Dosa', 1), line('Filter Coffee', 1)],
    [line('Masala Dosa', 1), line('Medu Vada', 1), line('Cold Coffee', 1)],
  ];
  const staff = ['Ramesh', 'Suresh', 'Anita'];
  let bill = 1000;
  const payments: Payment[] = [];
  for (let day = 13; day >= 0; day--) {
    const count = day === 0 ? 9 : 10 + ((day * 7) % 9);
    for (let i = 0; i < count; i++) {
      const lines = pool[(day + i) % pool.length];
      const sub = lines.reduce((s, l) => s + l.price * l.qty, 0);
      const gst = Math.round(sub * 0.05);
      const tip = i % 4 === 0 ? Math.round(sub * 0.05) : 0;
      const guest = i % 3 === 0 ? d.guests[(day + i) % d.guests.length] : undefined;
      const at = now - day * DAY - (i + 1) * 37 * 60000;
      payments.push({
        id: uid('p_'), billNo: ++bill, tableNumber: (i % 8) + 1, guestId: guest?.id, guestName: guest?.name || 'Walk-in',
        lines, subtotal: sub, gst, discount: 0, tip, total: sub + gst + tip, pointsRedeemed: 0,
        pointsEarned: guest ? Math.floor((sub + gst) * 1.5) : 0, mode: i % 5 === 0 ? 'Cash' : i % 7 === 0 ? 'Card' : 'UPI',
        staffName: staff[i % staff.length], createdAt: at,
      });
    }
  }
  d.payments = payments.sort((a, b) => b.createdAt - a.createdAt);
  d.counters.bill = bill;
  d.pointsTx = [
    { id: uid('pt_'), guestId: sharma.id, guestName: sharma.name, delta: 450, label: 'Earned on visit', createdAt: now - 21 * DAY },
    { id: uid('pt_'), guestId: priya.id, guestName: priya.name, delta: -100, label: 'Redeemed ₹10 off', createdAt: now - DAY },
  ];
  d.feedback = [
    { id: uid('f_'), guestName: 'Rohit Verma', tableNumber: 5, rating: 3, comment: 'Sambar was cold today', createdAt: now - 2 * DAY },
  ];
  return d;
}
