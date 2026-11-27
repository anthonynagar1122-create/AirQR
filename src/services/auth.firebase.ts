/**
 * Account service on Firebase Auth + Firestore user profiles.
 * Same exported functions as auth.local.ts so pages don't care which runs.
 */
import {
  EmailAuthProvider, createUserWithEmailAndPassword, reauthenticateWithCredential, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, updatePassword,
} from 'firebase/auth';
import { slugify, uid } from '../lib/format';
import type { Restaurant, Role, SessionUser, User } from '../lib/types';
import { DEMO, defaultLoyalty, type RegisterInput } from './auth.local';
import { db } from './db';
import { fbAuth, friendlyError, secondaryAuth } from './firebase';
import { emptyData } from './ops';
import { demoData, starterMenu } from './seed';

const auth = () => {
  if (!fbAuth) throw new Error('Firebase is not configured');
  return fbAuth;
};

const strip = ({ passwordHash: _ph, ...rest }: User): SessionUser => rest;

async function uniqueSlug(base: string) {
  let slug = slugify(base) || 'restaurant';
  let n = 1;
  while (await db.getRestaurantBySlug(slug)) slug = `${slugify(base)}-${++n}`;
  return slug;
}

async function profile(uidValue: string): Promise<SessionUser> {
  const u = await db.getUser(uidValue);
  if (!u) {
    await signOut(auth());
    throw new Error('This login is not linked to a restaurant. Ask your owner to add you from Staff.');
  }
  if (!u.active) {
    await signOut(auth());
    throw new Error('This login has been disabled by the owner');
  }
  return strip(u);
}

async function createRestaurantFor(ownerUid: string, owner: { name: string; email: string; phone: string }, restaurant: Restaurant, seed: ReturnType<typeof emptyData>) {
  // Order matters for the security rules: restaurant (ownerId = me) → my owner profile → data.
  await db.saveRestaurant({ ...restaurant, ownerId: ownerUid });
  await db.saveUser({
    id: ownerUid, restaurantId: restaurant.id, name: owner.name, email: owner.email, phone: owner.phone,
    role: 'owner', passwordHash: '', active: true, createdAt: Date.now(),
  });
  await db.setData(restaurant.id, seed);
}

export async function registerRestaurant(input: RegisterInput): Promise<SessionUser> {
  const email = input.email.trim().toLowerCase();
  if (!input.businessName.trim()) throw new Error('Business name is required');
  if (input.password.length < 8) throw new Error('Password must be at least 8 characters');
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth(), email, input.password);
  } catch (e) {
    throw friendlyError(e);
  }
  try {
    const restaurant: Restaurant = {
      id: uid('r_'), slug: await uniqueSlug(`${input.businessName} ${input.city}`), name: input.businessName.trim(),
      type: input.type, tagline: '', address: input.address.trim(), city: input.city.trim(), phone: input.phone.trim(),
      gstin: '', upiId: '', upiName: input.businessName.trim(), gstPercent: 5, googleReviewUrl: '',
      loyalty: defaultLoyalty(), createdAt: Date.now(),
    };
    const data = emptyData(Math.min(Math.max(input.tables || 6, 1), 60));
    if (input.sampleMenu) Object.assign(data, starterMenu(input.type));
    await createRestaurantFor(cred.user.uid, { name: input.ownerName.trim() || 'Owner', email, phone: input.phone.trim() }, restaurant, data);
    return profile(cred.user.uid);
  } catch (e) {
    // Don't leave a login without a restaurant behind.
    await cred.user.delete().catch(() => {});
    throw friendlyError(e);
  }
}

export async function login(email: string, password: string): Promise<SessionUser> {
  try {
    const cred = await signInWithEmailAndPassword(auth(), email.trim().toLowerCase(), password);
    return await profile(cred.user.uid);
  } catch (e) {
    throw friendlyError(e);
  }
}

export async function logout() {
  await signOut(auth());
}

export async function currentUser(): Promise<SessionUser | null> {
  await auth().authStateReady();
  const u = auth().currentUser;
  if (!u) return null;
  try {
    return await profile(u.uid);
  } catch {
    return null;
  }
}

/** Creates the staff member's Firebase login without signing the owner out. */
export async function createStaff(restaurantId: string, input: { name: string; email: string; phone: string; role: Role; password: string }) {
  const email = input.email.trim().toLowerCase();
  if (!input.name.trim()) throw new Error('Name is required');
  if (input.role === 'owner') throw new Error('There can be only one owner');
  if (input.password.length < 8) throw new Error('Password must be at least 8 characters');
  const second = secondaryAuth();
  try {
    const cred = await createUserWithEmailAndPassword(second, email, input.password);
    const u: User = {
      id: cred.user.uid, restaurantId, name: input.name.trim(), email, phone: input.phone.trim(), role: input.role,
      passwordHash: '', active: true, createdAt: Date.now(),
    };
    await db.saveUser(u);
    return strip(u);
  } catch (e) {
    throw friendlyError(e);
  } finally {
    await signOut(second).catch(() => {});
  }
}

/** Firebase can't set another user's password from the browser, so we email them a reset link. */
export async function resetStaffPassword(userId: string) {
  const u = await db.getUser(userId);
  if (!u) throw new Error('User not found');
  await sendPasswordResetEmail(auth(), u.email).catch((e) => { throw friendlyError(e); });
}

export async function changePassword(_userId: string, current: string, next: string) {
  const u = auth().currentUser;
  if (!u?.email) throw new Error('Please log in again');
  if (next.length < 8) throw new Error('Password must be at least 8 characters');
  try {
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, current));
    await updatePassword(u, next);
  } catch (e) {
    throw friendlyError(e);
  }
}

/** Shared demo restaurant (only when VITE_ENABLE_DEMO=true). Created on first use. */
export async function openDemo(): Promise<SessionUser> {
  try {
    return await login(DEMO.email, DEMO.password);
  } catch (e) {
    if (!/Wrong email or password|not linked/.test((e as Error).message)) throw e;
  }
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth(), DEMO.email, DEMO.password);
  } catch (e) {
    throw friendlyError(e);
  }
  const restaurant: Restaurant = {
    id: uid('r_'), slug: await uniqueSlug('udupi-sagar-demo'), name: 'Udupi Sagar - Dosa House', type: 'restaurant',
    tagline: 'Har regular yaad rahe', address: 'Main Road', city: 'Bengaluru', phone: '9876500000',
    gstin: '29ABCDE1234F1Z5', upiId: 'udupisagar@okaxis', upiName: 'Udupi Sagar', gstPercent: 5,
    googleReviewUrl: 'https://www.google.com/maps', loyalty: { ...defaultLoyalty(), pointsPerRupee: 1.5 }, createdAt: Date.now(),
  };
  await createRestaurantFor(cred.user.uid, { name: 'Ravi Shetty', email: DEMO.email, phone: '9876500000' }, restaurant, demoData());
  return profile(cred.user.uid);
}

export { DEMO };
