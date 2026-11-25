/**
 * Storage backend.
 *
 * The app talks only to the `Backend` interface below. Today it is served by
 * `LocalBackend` (browser localStorage + BroadcastChannel so every open tab of
 * the same browser stays live). To move to Firebase, implement the same
 * interface with Firestore (restaurants/{id}, users/{uid}, restaurants/{id}/data)
 * and Firebase Auth, then change the `db` export at the bottom of this file.
 */
import type { Restaurant, RestaurantData, User } from '../lib/types';
import { emptyData } from './ops';

export interface Backend {
  getRestaurant(id: string): Promise<Restaurant | null>;
  getRestaurantBySlug(slug: string): Promise<Restaurant | null>;
  saveRestaurant(r: Restaurant): Promise<void>;
  deleteRestaurant(id: string): Promise<void>;
  getUserByEmail(email: string): Promise<User | null>;
  getUser(id: string): Promise<User | null>;
  listUsers(restaurantId: string): Promise<User[]>;
  saveUser(u: User): Promise<void>;
  deleteUser(id: string): Promise<void>;
  getData(restaurantId: string): Promise<RestaurantData>;
  setData(restaurantId: string, data: RestaurantData): Promise<void>;
  /** Atomically read-modify-write the restaurant's operational data. */
  mutate<T>(restaurantId: string, fn: (d: RestaurantData) => T): Promise<T>;
  /** Live updates for a restaurant's data and profile. Returns unsubscribe. */
  subscribe(restaurantId: string, cb: () => void): () => void;
}

const K = {
  restaurants: 'airqr:restaurants',
  users: 'airqr:users',
  data: (id: string) => `airqr:data:${id}`,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

class LocalBackend implements Backend {
  private channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('airqr') : null;
  private listeners = new Map<string, Set<() => void>>();

  constructor() {
    const fire = (rid: string) => this.listeners.get(rid)?.forEach((cb) => cb());
    this.channel?.addEventListener('message', (e) => fire(String(e.data)));
    window.addEventListener('storage', (e) => {
      if (!e.key) return;
      if (e.key.startsWith('airqr:data:')) fire(e.key.slice('airqr:data:'.length));
      if (e.key === K.restaurants) this.listeners.forEach((_, rid) => fire(rid));
    });
  }

  private notify(rid: string) {
    this.listeners.get(rid)?.forEach((cb) => cb());
    this.channel?.postMessage(rid);
  }

  private write(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      throw new Error('Browser storage is full. Export your data from Settings and clear old records.');
    }
  }

  async getRestaurant(id: string) {
    return read<Restaurant[]>(K.restaurants, []).find((r) => r.id === id) ?? null;
  }
  async getRestaurantBySlug(slug: string) {
    return read<Restaurant[]>(K.restaurants, []).find((r) => r.slug === slug) ?? null;
  }
  async saveRestaurant(r: Restaurant) {
    const all = read<Restaurant[]>(K.restaurants, []).filter((x) => x.id !== r.id);
    if (all.some((x) => x.slug === r.slug)) throw new Error('That restaurant link is already taken');
    this.write(K.restaurants, [...all, r]);
    this.notify(r.id);
  }
  async deleteRestaurant(id: string) {
    this.write(K.restaurants, read<Restaurant[]>(K.restaurants, []).filter((x) => x.id !== id));
    this.write(K.users, read<User[]>(K.users, []).filter((u) => u.restaurantId !== id));
    localStorage.removeItem(K.data(id));
  }
  async getUserByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return read<User[]>(K.users, []).find((u) => u.email === e) ?? null;
  }
  async getUser(id: string) {
    return read<User[]>(K.users, []).find((u) => u.id === id) ?? null;
  }
  async listUsers(restaurantId: string) {
    return read<User[]>(K.users, []).filter((u) => u.restaurantId === restaurantId);
  }
  async saveUser(u: User) {
    const all = read<User[]>(K.users, []);
    if (all.some((x) => x.email === u.email && x.id !== u.id)) throw new Error('An account with this email already exists');
    this.write(K.users, [...all.filter((x) => x.id !== u.id), u]);
    this.notify(u.restaurantId);
  }
  async deleteUser(id: string) {
    const all = read<User[]>(K.users, []);
    const u = all.find((x) => x.id === id);
    this.write(K.users, all.filter((x) => x.id !== id));
    if (u) this.notify(u.restaurantId);
  }
  async getData(restaurantId: string) {
    return read<RestaurantData>(K.data(restaurantId), emptyData());
  }
  async setData(restaurantId: string, data: RestaurantData) {
    this.write(K.data(restaurantId), data);
    this.notify(restaurantId);
  }
  async mutate<T>(restaurantId: string, fn: (d: RestaurantData) => T) {
    const d = read<RestaurantData>(K.data(restaurantId), emptyData());
    const result = fn(d);
    this.write(K.data(restaurantId), d);
    this.notify(restaurantId);
    return result;
  }
  subscribe(restaurantId: string, cb: () => void) {
    if (!this.listeners.has(restaurantId)) this.listeners.set(restaurantId, new Set());
    this.listeners.get(restaurantId)!.add(cb);
    return () => { this.listeners.get(restaurantId)?.delete(cb); };
  }
}

export const db: Backend = new LocalBackend();
