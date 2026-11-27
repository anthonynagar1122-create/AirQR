/**
 * Account service. Only registered restaurants/cafes get accounts: an owner
 * registers the business, then creates logins for their own staff.
 *
 * Local mode stores a salted SHA-256 hash in the browser. When Firebase Auth
 * is wired in, replace hashing/login with createUserWithEmailAndPassword /
 * signInWithEmailAndPassword and keep the same function signatures.
 */
import { slugify, uid } from '../lib/format';
import type { Restaurant, Role, SessionUser, User } from '../lib/types';
import { localBackend as db } from './db';
import { emptyData } from './ops';
import { demoData, starterMenu } from './seed';

const SESSION_KEY = 'airqr:session';

async function hash(email: string, password: string) {
  const bytes = new TextEncoder().encode(`airqr:${email.toLowerCase()}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const strip = ({ passwordHash: _ph, ...rest }: User): SessionUser => rest;

export const defaultLoyalty = () => ({
  enabled: true, pointsPerRupee: 1, redeemPoints: 100, redeemValue: 10, birthdayBonus: 500,
  maxRedeemPercent: 30, lapsedAfterDays: 14,
});

export interface RegisterInput {
  businessName: string;
  type: Restaurant['type'];
  city: string;
  address: string;
  phone: string;
  ownerName: string;
  email: string;
  password: string;
  tables: number;
  sampleMenu: boolean;
}

function validatePassword(p: string) {
  if (p.length < 8) throw new Error('Password must be at least 8 characters');
}

async function uniqueSlug(base: string) {
  let slug = slugify(base) || 'restaurant';
  let n = 1;
  while (await db.getRestaurantBySlug(slug)) slug = `${slugify(base)}-${++n}`;
  return slug;
}

export async function registerRestaurant(input: RegisterInput): Promise<SessionUser> {
  const email = input.email.trim().toLowerCase();
  if (!input.businessName.trim()) throw new Error('Business name is required');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid email');
  validatePassword(input.password);
  if (await db.getUserByEmail(email)) throw new Error('An account with this email already exists');

  const restaurant: Restaurant = {
    id: uid('r_'), slug: await uniqueSlug(`${input.businessName} ${input.city}`), name: input.businessName.trim(),
    type: input.type, tagline: '', address: input.address.trim(), city: input.city.trim(), phone: input.phone.trim(),
    gstin: '', upiId: '', upiName: input.businessName.trim(), gstPercent: 5, googleReviewUrl: '',
    loyalty: defaultLoyalty(), createdAt: Date.now(),
  };
  const owner: User = {
    id: uid('u_'), restaurantId: restaurant.id, name: input.ownerName.trim() || 'Owner', email, phone: input.phone.trim(),
    role: 'owner', passwordHash: await hash(email, input.password), active: true, createdAt: Date.now(),
  };
  const data = emptyData(Math.min(Math.max(input.tables || 6, 1), 60));
  if (input.sampleMenu) {
    const m = starterMenu(input.type);
    data.menu = m.menu;
    data.categories = m.categories;
  }
  await db.saveRestaurant(restaurant);
  await db.saveUser(owner);
  await db.setData(restaurant.id, data);
  localStorage.setItem(SESSION_KEY, owner.id);
  return strip(owner);
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const u = await db.getUserByEmail(email);
  if (!u || u.passwordHash !== (await hash(u.email, password))) throw new Error('Wrong email or password');
  if (!u.active) throw new Error('This login has been disabled by the owner');
  if (!(await db.getRestaurant(u.restaurantId))) throw new Error('This restaurant account no longer exists');
  localStorage.setItem(SESSION_KEY, u.id);
  return strip(u);
}

export async function logout() {
  localStorage.removeItem(SESSION_KEY);
}

export async function currentUser(): Promise<SessionUser | null> {
  const id = localStorage.getItem(SESSION_KEY);
  if (!id) return null;
  const u = await db.getUser(id);
  if (!u || !u.active) return null;
  return strip(u);
}

export async function createStaff(restaurantId: string, input: { name: string; email: string; phone: string; role: Role; password: string }) {
  const email = input.email.trim().toLowerCase();
  if (!input.name.trim()) throw new Error('Name is required');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid email');
  if (input.role === 'owner') throw new Error('There can be only one owner');
  validatePassword(input.password);
  const u: User = {
    id: uid('u_'), restaurantId, name: input.name.trim(), email, phone: input.phone.trim(), role: input.role,
    passwordHash: await hash(email, input.password), active: true, createdAt: Date.now(),
  };
  await db.saveUser(u);
  return strip(u);
}

export async function resetStaffPassword(userId: string, password: string) {
  validatePassword(password);
  const u = await db.getUser(userId);
  if (!u) throw new Error('User not found');
  await db.saveUser({ ...u, passwordHash: await hash(u.email, password) });
}

export async function changePassword(userId: string, current: string, next: string) {
  const u = await db.getUser(userId);
  if (!u || u.passwordHash !== (await hash(u.email, current))) throw new Error('Current password is wrong');
  await resetStaffPassword(userId, next);
}

export const DEMO = { email: 'demo@udupisagar.in', password: 'demo1234' };

/** Creates (or recreates) the demo restaurant with realistic data, then logs in. */
export async function openDemo(): Promise<SessionUser> {
  const existing = await db.getUserByEmail(DEMO.email);
  if (existing) return login(DEMO.email, DEMO.password);
  const restaurant: Restaurant = {
    id: uid('r_'), slug: await uniqueSlug('udupi-sagar-demo'), name: 'Udupi Sagar - Dosa House', type: 'restaurant',
    tagline: 'Har regular yaad rahe', address: 'Main Road', city: 'Bengaluru', phone: '9876500000',
    gstin: '29ABCDE1234F1Z5', upiId: 'udupisagar@okaxis', upiName: 'Udupi Sagar', gstPercent: 5,
    googleReviewUrl: 'https://www.google.com/maps', loyalty: { ...defaultLoyalty(), pointsPerRupee: 1.5 }, createdAt: Date.now(),
  };
  const owner: User = {
    id: uid('u_'), restaurantId: restaurant.id, name: 'Ravi Shetty', email: DEMO.email, phone: '9876500000', role: 'owner',
    passwordHash: await hash(DEMO.email, DEMO.password), active: true, createdAt: Date.now(),
  };
  const staff: [string, string, Role][] = [
    ['Ramesh', 'ramesh@udupisagar.in', 'waiter'],
    ['Suresh', 'suresh@udupisagar.in', 'waiter'],
    ['Anita', 'anita@udupisagar.in', 'manager'],
    ['Chef Mani', 'kitchen@udupisagar.in', 'kitchen'],
  ];
  await db.saveRestaurant(restaurant);
  await db.saveUser(owner);
  for (const [name, email, role] of staff) {
    await db.saveUser({ id: uid('u_'), restaurantId: restaurant.id, name, email, phone: '', role, passwordHash: await hash(email, DEMO.password), active: true, createdAt: Date.now() });
  }
  await db.setData(restaurant.id, demoData());
  localStorage.setItem(SESSION_KEY, owner.id);
  return strip(owner);
}
