export type Role = 'owner' | 'manager' | 'waiter' | 'kitchen';

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  type: 'restaurant' | 'cafe' | 'qsr' | 'bar' | 'bakery';
  tagline: string;
  address: string;
  city: string;
  phone: string;
  gstin: string;
  upiId: string;
  upiName: string;
  gstPercent: number;
  googleReviewUrl: string;
  loyalty: LoyaltyRules;
  /** Firebase uid of the owner; set when the restaurant is registered. */
  ownerId?: string;
  createdAt: number;
}

export interface LoyaltyRules {
  enabled: boolean;
  pointsPerRupee: number; // e.g. 1.5 points per ₹1
  redeemPoints: number; // e.g. 100 points
  redeemValue: number; // = ₹10
  birthdayBonus: number;
  maxRedeemPercent: number; // cap of bill that can be paid with points
  lapsedAfterDays: number;
}

export interface User {
  id: string;
  restaurantId: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  passwordHash: string;
  active: boolean;
  createdAt: number;
}

export type SessionUser = Omit<User, 'passwordHash'>;

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  veg: boolean;
  inStock: boolean;
  emoji: string;
  popular?: boolean;
}

export interface OrderLine {
  itemId: string;
  name: string;
  price: number;
  qty: number;
}

export type TableStatus = 'free' | 'occupied' | 'bill_sent' | 'payment_pending' | 'cleaning';

export interface Table {
  id: string;
  number: number;
  /** 128-bit random token embedded in this table's printed guest QR. */
  qrToken: string;
  seats: number;
  status: TableStatus;
  guestId?: string;
  guestName: string;
  openedAt?: number;
  lines: OrderLine[];
  waiterName?: string;
  pendingPayment?: PendingPayment;
}

export interface PendingPayment {
  amount: number;
  mode: PaymentMode;
  pointsRedeemed: number;
  tip: number;
  at: number;
}

export type KotStatus = 'New' | 'Preparing' | 'Ready' | 'Served';

export interface Kot {
  id: string;
  kotNo: number;
  tableNumber: number;
  lines: { name: string; qty: number }[];
  note: string;
  status: KotStatus;
  source: 'staff' | 'customer';
  createdAt: number;
}

export type PaymentMode = 'UPI' | 'Cash' | 'Card';

export interface Payment {
  id: string;
  billNo: number;
  tableNumber: number;
  guestId?: string;
  guestName: string;
  lines: OrderLine[];
  subtotal: number;
  gst: number;
  discount: number;
  tip: number;
  total: number;
  pointsRedeemed: number;
  pointsEarned: number;
  mode: PaymentMode;
  staffName: string;
  createdAt: number;
}

export type Tier = 'New' | 'Regular' | 'VIP';

export interface Guest {
  id: string;
  name: string;
  phone: string;
  visits: number;
  points: number;
  spend: number;
  lastVisitAt: number;
  firstVisitAt: number;
  favourite: string;
  birthday: string; // MM-DD or ''
  note: string;
  tags: string[];
  usual: OrderLine[];
}

export interface PointsTx {
  id: string;
  guestId: string;
  guestName: string;
  delta: number;
  label: string;
  createdAt: number;
}

export interface WaiterCall {
  id: string;
  tableNumber: number;
  message: string;
  createdAt: number;
}

export interface CampaignLog {
  id: string;
  name: string;
  audience: string;
  template: string;
  recipients: { guestId: string; name: string; phone: string }[];
  createdAt: number;
}

export interface Feedback {
  id: string;
  guestName: string;
  tableNumber: number;
  rating: number;
  comment: string;
  createdAt: number;
}

export interface RestaurantData {
  tables: Table[];
  menu: MenuItem[];
  categories: string[];
  guests: Guest[];
  kots: Kot[];
  payments: Payment[];
  pointsTx: PointsTx[];
  waiterCalls: WaiterCall[];
  campaigns: CampaignLog[];
  feedback: Feedback[];
  counters: { kot: number; bill: number };
}
