import type { Restaurant, Role, SessionUser, User } from '../lib/types';
import type { RegisterInput } from './auth.local';
import { authClient, neonApi, jsonBody } from './neon-client';
import { emptyData } from './ops';
import { starterMenu } from './seed';
import { uid, slugify } from '../lib/format';

export type { RegisterInput };
export const AUTH_MODE = 'neon' as const;

export const defaultLoyalty = () => ({
  enabled: true,
  pointsPerRupee: 1,
  redeemPoints: 100,
  redeemValue: 10,
  birthdayBonus: 500,
  maxRedeemPercent: 30,
  lapsedAfterDays: 14,
});

function sessionUser(user: User): SessionUser {
  const { passwordHash: _discard, ...safe } = user;
  return safe;
}

function validateEmail(value: string) {
  const email = value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Enter a valid email address');
  return email;
}

function validatePassword(value: string) {
  if (value.length < 8) throw new Error('Password must be at least 8 characters');
}

function authError(response: { error?: { message?: string; status?: number } | null }) {
  if (response.error) throw new Error(response.error.message || 'Authentication failed');
}

export async function registerRestaurant(input: RegisterInput): Promise<SessionUser> {
  const email = validateEmail(input.email);
  validatePassword(input.password);
  if (!input.businessName.trim()) throw new Error('Business name is required');
  if (!input.city.trim()) throw new Error('City is required');

  const signedUp = await authClient.signUp.email({
    email,
    password: input.password,
    name: input.ownerName.trim() || input.businessName.trim() + ' Owner',
  });
  authError(signedUp);

  // Managed Auth may not issue a session until email verification is completed.
  // The Auth API decides this based on the branch's current email settings.
  let token = await import('./neon-client').then((module) => module.getNeonToken()).catch(() => '');
  if (!token) {
    const signedIn = await authClient.signIn.email({ email, password: input.password });
    authError(signedIn);
    token = await import('./neon-client').then((module) => module.getNeonToken());
  }

  const restaurant: Restaurant = {
    id: uid('r_'),
    slug: slugify(input.businessName + ' ' + input.city) || 'restaurant',
    name: input.businessName.trim(),
    type: input.type,
    tagline: '',
    address: input.address.trim(),
    city: input.city.trim(),
    phone: input.phone.trim(),
    gstin: '',
    upiId: '',
    upiName: input.businessName.trim(),
    gstPercent: 5,
    googleReviewUrl: '',
    loyalty: defaultLoyalty(),
    createdAt: Date.now(),
  };
  const data = emptyData(Math.min(Math.max(input.tables || 6, 1), 60));
  if (input.sampleMenu) {
    const sample = starterMenu(input.type);
    data.menu = sample.menu;
    data.categories = sample.categories;
  }
  const created = await neonApi<{ restaurant: Restaurant; user: User }>('/api/restaurants', {
    method: 'POST',
    body: jsonBody({ profile: restaurant, data, ownerName: input.ownerName.trim(), phone: input.phone.trim() }),
  });
  return sessionUser(created.user);
}

export async function login(emailInput: string, password: string): Promise<SessionUser> {
  const email = validateEmail(emailInput);
  const result = await authClient.signIn.email({ email, password });
  authError(result);
  const membership = await neonApi<{ user: User | null; hasRestaurant: boolean }>('/api/me');
  if (!membership.user) {
    throw new Error('Your Neon account has no AirQR restaurant access yet. Open the invitation link from your restaurant owner, or register a restaurant.');
  }
  if (!membership.user.active) throw new Error('This staff login has been disabled by the owner');
  return sessionUser(membership.user);
}

export async function logout() {
  const result = await authClient.signOut();
  authError(result);
}

export async function currentUser(): Promise<SessionUser | null> {
  const { getNeonToken } = await import('./neon-client');
  const token = await getNeonToken().catch(() => null);
  if (!token) return null;
  const result = await neonApi<{ user: User | null; hasRestaurant: boolean }>('/api/me').catch(() => null);
  if (!result?.user || !result.user.active) return null;
  return sessionUser(result.user);
}

export async function createStaff(restaurantId: string, input: { name: string; email: string; phone: string; role: Role }) {
  if (!input.name.trim()) throw new Error('Name is required');
  validateEmail(input.email);
  if (input.role === 'owner') throw new Error('The owner role cannot be invited');
  return neonApi<{ email: string; inviteUrl: string; expiresInDays: number }>(
    '/api/restaurants/' + encodeURIComponent(restaurantId) + '/staff-invites',
    { method: 'POST', body: jsonBody({ ...input, email: input.email.trim().toLowerCase() }) },
  );
}

export async function resetStaffPassword(userId: string, _password?: string) {
  const user = await neonApi<{ user: User }>('/api/staff/' + encodeURIComponent(userId));
  const result = await authClient.requestPasswordReset({
    email: user.user.email,
    redirectTo: window.location.origin + '/login',
  });
  authError(result);
}

export async function changePassword(_userId: string, currentPassword: string, newPassword: string) {
  validatePassword(newPassword);
  const result = await authClient.changePassword({
    currentPassword,
    newPassword,
    revokeOtherSessions: true,
  });
  authError(result);
}

export const DEMO = { email: '', password: '' };
export async function openDemo(): Promise<SessionUser> {
  throw new Error('Demo login is disabled on the Neon production backend. Use a real restaurant account.');
}
