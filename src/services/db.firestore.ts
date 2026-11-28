/**
 * Cloud Firestore implementation of the storage backend.
 *
 *   restaurants/{rid}                   Restaurant profile (public read: name, UPI ID, GST %…)
 *   restaurants/{rid}/private/data      Operational data: tables, menu, guests, KOTs, recent bills (staff only)
 *   restaurants/{rid}/public/menu       In-stock menu projection (public read)
 *   restaurants/{rid}/tables/{number}   Legacy predictable path (staff-only)
 *   restaurants/{rid}/publicTables/{token} Token-bound guest projection (public get)
 *   restaurants/{rid}/requests/{id}     Guest requests queue (public create, staff read/delete)
 *   restaurants/{rid}/payments/{id}     Permanent bill history (staff)
 *   slugs/{slug}                        Guest link name → restaurant id
 *   users/{uid}                         Staff profile: restaurantId, role, active
 *
 * Every data change runs in a transaction that also refreshes the public
 * projections, so guests only ever see what they are meant to.
 */
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, where, writeBatch, type DocumentReference, type Firestore, type Transaction,
} from 'firebase/firestore';
import type { Restaurant, RestaurantData, User } from '../lib/types';
import type { Backend } from './db';
import { fbAuth, friendlyError, fs } from './firebase';
import { applyGuestRequest, publicMenu, publicRestaurant, publicTable, type GuestRequest, type PublicMenu, type PublicRestaurant, type PublicTable, type PublicView } from './guestOps';
import { emptyData } from './ops';
import { secureToken } from '../lib/format';

const LIMITS = { payments: 400, kots: 150, pointsTx: 400, feedback: 200, campaigns: 50, waiterCalls: 50 };
const MAX_DOC_CHARS = 950_000; // Firestore documents are capped at 1 MiB

interface Live {
  restaurant: Restaurant | null | undefined;
  data: RestaurantData | null | undefined;
  listeners: Set<() => void>;
  statusListeners: Set<(connected: boolean) => void>;
  connected: boolean;
  stop: () => void;
}

export class FirestoreBackend implements Backend {
  private db: Firestore;
  private live = new Map<string, Live>();
  private migratedPublicViews = new Set<string>();

  constructor() {
    if (!fs) throw new Error('Firebase is not configured');
    this.db = fs;
  }

  private rRef = (rid: string) => doc(this.db, 'restaurants', rid);
  private privRef = (rid: string) => doc(this.db, 'restaurants', rid, 'private', 'data');
  private menuRef = (rid: string) => doc(this.db, 'restaurants', rid, 'public', 'menu');
  private publicProfileRef = (rid: string) => doc(this.db, 'restaurants', rid, 'public', 'profile');
  private publicTableRef = (rid: string, token: string) => doc(this.db, 'restaurants', rid, 'publicTables', token);
  private slugRef = (slug: string) => doc(this.db, 'slugs', slug);
  private userRef = (uid: string) => doc(this.db, 'users', uid);

  // ---------- restaurant profile ----------
  async getRestaurant(id: string) {
    const l = this.live.get(id);
    if (l && l.restaurant !== undefined) return l.restaurant;
    const s = await getDoc(this.rRef(id));
    if (!s.exists()) return null;
    const restaurant = s.data() as Restaurant;
    // One-time migration for existing restaurants: publish only an allow-listed
    // profile and rewrite old table projections without guest or payment data.
    if (fbAuth?.currentUser?.uid === restaurant.ownerId && !this.migratedPublicViews.has(restaurant.id)) {
      try {
        await this.backfillPublicViews(restaurant);
        this.migratedPublicViews.add(restaurant.id);
      } catch (e) {
        console.error('AirQR public profile migration failed', e);
      }
    }
    return restaurant;
  }

  async slugExists(slug: string) {
    return (await getDoc(this.slugRef(slug))).exists();
  }

  private async backfillPublicViews(restaurant: Restaurant) {
    const [profile, privateData, legacyTables, publicTables] = await Promise.all([
      getDoc(this.publicProfileRef(restaurant.id)),
      getDoc(this.privRef(restaurant.id)),
      getDocs(collection(this.db, 'restaurants', restaurant.id, 'tables')),
      getDocs(collection(this.db, 'restaurants', restaurant.id, 'publicTables')),
    ]);
    const data = privateData.exists() ? privateData.data() as RestaurantData : emptyData(0);
    const tokenMigrationNeeded = data.tables.some((table) => !/^[a-f0-9]{32}$/i.test(table.qrToken ?? ''));
    const publicTokenIds = new Set(publicTables.docs.map((tableDoc) => tableDoc.id));
    const projectionMissing = data.tables.some((table) => !table.qrToken || !publicTokenIds.has(table.qrToken));
    if (profile.exists() && !tokenMigrationNeeded && !projectionMissing && legacyTables.empty) return;

    for (const table of data.tables) {
      if (!/^[a-f0-9]{32}$/i.test(table.qrToken ?? '')) table.qrToken = secureToken();
    }
    const activeTokens = new Set(data.tables.map((table) => table.qrToken));
    const batch = writeBatch(this.db);
    batch.set(this.publicProfileRef(restaurant.id), publicRestaurant(restaurant));
    batch.set(this.menuRef(restaurant.id), publicMenu(data));
    batch.set(this.privRef(restaurant.id), data);
    // Remove old predictable table-number documents and any obsolete token projections.
    legacyTables.docs.forEach((tableDoc) => batch.delete(tableDoc.ref));
    publicTables.docs.forEach((tableDoc) => {
      if (!activeTokens.has(tableDoc.id)) batch.delete(tableDoc.ref);
    });
    for (const table of data.tables) {
      batch.set(this.publicTableRef(restaurant.id, table.qrToken), publicTable(data, table.number)!);
    }
    await batch.commit();
  }

  async saveRestaurant(r: Restaurant) {
    try {
      // Registration bootstraps restaurant + slug + safe public profile before
      // the owner's Firestore user profile exists. Avoid reading private docs.
      if (r.ownerId && fbAuth?.currentUser?.uid === r.ownerId) {
        const ownerProfile = await getDoc(this.userRef(r.ownerId));
        if (!ownerProfile.exists()) {
          const taken = await getDoc(this.slugRef(r.slug));
          if (taken.exists() && taken.data().restaurantId !== r.id) {
            throw new Error('That restaurant link is already taken');
          }
          const batch = writeBatch(this.db);
          batch.set(this.rRef(r.id), r);
          batch.set(this.slugRef(r.slug), { restaurantId: r.id });
          batch.set(this.publicProfileRef(r.id), publicRestaurant(r));
          await batch.commit();
          return;
        }
      }
      await runTransaction(this.db, async (tx) => {
        const cur = await tx.get(this.rRef(r.id));
        const old = cur.exists() ? (cur.data() as Restaurant) : null;
        if (!old || old.slug !== r.slug) {
          const taken = await tx.get(this.slugRef(r.slug));
          if (taken.exists() && taken.data().restaurantId !== r.id) throw new Error('That restaurant link is already taken');
          tx.set(this.slugRef(r.slug), { restaurantId: r.id });
          if (old) tx.delete(this.slugRef(old.slug));
        }
        const saved = { ...r, ownerId: old?.ownerId ?? r.ownerId };
        tx.set(this.rRef(r.id), saved);
        tx.set(this.publicProfileRef(r.id), publicRestaurant(saved));
      });
    } catch (e) {
      throw friendlyError(e);
    }
  }

  async deleteRestaurant(id: string) {
    const r = await this.getRestaurant(id);
    const sub = async (name: string) => (await getDocs(collection(this.db, 'restaurants', id, name))).docs.map((d) => d.ref);
    const refs: DocumentReference[] = [
      ...(await sub('tables')), ...(await sub('publicTables')), ...(await sub('requests')), ...(await sub('payments')),
      this.menuRef(id), this.publicProfileRef(id), this.privRef(id),
    ];
    if (r) refs.push(this.slugRef(r.slug));
    const users = (await getDocs(query(collection(this.db, 'users'), where('restaurantId', '==', id)))).docs;
    const owner = users.filter((u) => u.data().role === 'owner').map((u) => u.ref);
    refs.push(...users.filter((u) => u.data().role !== 'owner').map((u) => u.ref), this.rRef(id), ...owner);
    // Batches of 400; the owner's own profile is deleted last because the rules check it.
    for (let i = 0; i < refs.length; i += 400) {
      const b = writeBatch(this.db);
      refs.slice(i, i + 400).forEach((ref) => b.delete(ref));
      await b.commit();
    }
  }

  // ---------- staff users ----------
  async getUser(id: string) {
    const s = await getDoc(this.userRef(id));
    return s.exists() ? ({ passwordHash: '', ...s.data() } as User) : null;
  }

  async listUsers(restaurantId: string) {
    const q = query(collection(this.db, 'users'), where('restaurantId', '==', restaurantId));
    return (await getDocs(q)).docs.map((d) => ({ passwordHash: '', ...d.data() }) as User);
  }

  async saveUser(u: User) {
    const { passwordHash: _ph, ...profile } = u;
    try {
      await setDoc(this.userRef(u.id), profile);
    } catch (e) {
      throw friendlyError(e);
    }
    this.fire(u.restaurantId);
  }

  async deleteUser(id: string) {
    const u = await this.getUser(id);
    await deleteDoc(this.userRef(id)).catch((e) => { throw friendlyError(e); });
    if (u) this.fire(u.restaurantId);
  }

  // ---------- operational data ----------
  async getData(restaurantId: string) {
    const l = this.live.get(restaurantId);
    if (l?.data) return l.data;
    const s = await getDoc(this.privRef(restaurantId));
    return s.exists() ? (s.data() as RestaurantData) : emptyData(0);
  }

  async setData(restaurantId: string, data: RestaurantData) {
    await this.mutate(restaurantId, (d) => { Object.assign(d, data); });
  }

  async mutate<T>(restaurantId: string, fn: (d: RestaurantData) => T): Promise<T> {
    try {
      return await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(this.privRef(restaurantId));
        return this.applyInTx(tx, restaurantId, snap.exists() ? (snap.data() as RestaurantData) : null, fn);
      });
    } catch (e) {
      throw friendlyError(e);
    }
  }

  /** Runs fn on a copy of the data, then writes data + public projections + new bills. */
  private applyInTx<T>(tx: Transaction, rid: string, current: RestaurantData | null, fn: (d: RestaurantData) => T): T {
    const before = current ?? emptyData(0);
    const d: RestaurantData = structuredClone(before);
    const result = fn(d);
    for (const table of d.tables) {
      if (!/^[a-f0-9]{32}$/i.test(table.qrToken ?? '')) table.qrToken = secureToken();
    }

    const known = new Set(before.payments.map((p) => p.id));
    for (const p of d.payments) if (!known.has(p.id)) tx.set(doc(this.db, 'restaurants', rid, 'payments', p.id), p);

    d.payments = d.payments.slice(0, LIMITS.payments);
    d.kots = d.kots.filter((k, i) => k.status !== 'Served' || i < LIMITS.kots).slice(0, LIMITS.kots * 2);
    d.pointsTx = d.pointsTx.slice(0, LIMITS.pointsTx);
    d.feedback = d.feedback.slice(0, LIMITS.feedback);
    d.campaigns = d.campaigns.slice(0, LIMITS.campaigns);
    d.waiterCalls = d.waiterCalls.slice(0, LIMITS.waiterCalls);
    if (JSON.stringify(d).length > MAX_DOC_CHARS) {
      throw new Error('Restaurant data is near the storage limit. Export guests (Guests → Export CSV) and remove inactive ones.');
    }
    tx.set(this.privRef(rid), d);

    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const m1 = publicMenu(d);
    if (!current || !same(publicMenu(before), m1)) tx.set(this.menuRef(rid), m1);
    for (const t of d.tables) {
      const p = publicTable(d, t.number);
      if (!current || t.qrToken !== before.tables.find((old) => old.number === t.number)?.qrToken || !same(publicTable(before, t.number), p)) tx.set(this.publicTableRef(rid, t.qrToken), p!);
    }
    for (const t of before.tables) {
      const next = d.tables.find((x) => x.number === t.number);
      if (!next || (t.qrToken && next.qrToken !== t.qrToken)) {
        if (t.qrToken) tx.delete(this.publicTableRef(rid, t.qrToken));
      }
    }
    return result;
  }

  // ---------- live updates (cached so repeated reads are free) ----------
  private fire(rid: string) {
    this.live.get(rid)?.listeners.forEach((cb) => cb());
  }

  subscribe(restaurantId: string, cb: () => void, onConnectionChange?: (connected: boolean) => void) {
    let l = this.live.get(restaurantId);
    if (!l) {
      const entry: Live = {
        restaurant: undefined,
        data: undefined,
        listeners: new Set(),
        statusListeners: new Set(),
        connected: false,
        stop: () => {},
      };
      const fire = () => entry.listeners.forEach((f) => f());
      const serverSnapshots = new Set<number>();
      const updateConnection = (index: number, fromCache: boolean) => {
        if (fromCache) serverSnapshots.delete(index);
        else serverSnapshots.add(index);
        const connected = serverSnapshots.size === 2;
        if (entry.connected !== connected) {
          entry.connected = connected;
          entry.statusListeners.forEach((listener) => listener(connected));
        }
      };
      const report = (e: unknown) => {
        entry.connected = false;
        entry.statusListeners.forEach((listener) => listener(false));
        console.error('AirQR live update failed', e);
      };
      const u1 = onSnapshot(this.rRef(restaurantId), { includeMetadataChanges: true }, (s) => {
        entry.restaurant = s.exists() ? (s.data() as Restaurant) : null;
        updateConnection(1, s.metadata.fromCache);
        fire();
      }, report);
      const u2 = onSnapshot(this.privRef(restaurantId), { includeMetadataChanges: true }, (s) => {
        entry.data = s.exists() ? (s.data() as RestaurantData) : null;
        updateConnection(2, s.metadata.fromCache);
        fire();
      }, report);
      entry.stop = () => { u1(); u2(); };
      this.live.set(restaurantId, entry);
      l = entry;
    }
    l.listeners.add(cb);
    if (onConnectionChange) {
      l.statusListeners.add(onConnectionChange);
      onConnectionChange(l.connected);
    }
    return () => {
      const e = this.live.get(restaurantId);
      if (!e) return;
      e.listeners.delete(cb);
      if (onConnectionChange) e.statusListeners.delete(onConnectionChange);
      if (!e.listeners.size) { e.stop(); this.live.delete(restaurantId); }
    };
  }

  // ---------- guest side ----------
  watchPublic(slug: string, tableNumber: number, qrToken: string, cb: (v: PublicView | null) => void) {
    let alive = true;
    const stops: (() => void)[] = [];
    (async () => {
      if (!/^[a-f0-9]{32}$/i.test(qrToken)) return cb(null);
      const s = await getDoc(this.slugRef(slug)).catch(() => null);
      if (!alive) return;
      if (!s?.exists()) return cb(null);
      const rid = String(s.data().restaurantId);
      let restaurant: PublicRestaurant | null | undefined;
      let menu: PublicMenu | undefined;
      let table: PublicTable | null | undefined;
      const emit = () => {
        if (restaurant === null) return cb(null);
        if (restaurant && menu && table !== undefined) cb({ restaurant, ...menu, table });
      };
      const fail = (e: unknown) => { console.error(e); cb(null); };
      stops.push(
        onSnapshot(this.publicProfileRef(rid), (x) => { restaurant = x.exists() ? (x.data() as PublicRestaurant) : null; emit(); }, fail),
        onSnapshot(this.menuRef(rid), (x) => { menu = x.exists() ? (x.data() as PublicMenu) : { menu: [], categories: [] }; emit(); }, fail),
        onSnapshot(this.publicTableRef(rid, qrToken), (x) => {
          const candidate = x.exists() ? x.data() as PublicTable : null;
          table = candidate?.number === tableNumber ? candidate : null;
          emit();
        }, fail),
      );
      if (!alive) stops.forEach((f) => f());
    })();
    return () => { alive = false; stops.forEach((f) => f()); };
  }

  async sendGuestRequest(restaurantId: string, tableNumber: number, qrToken: string, req: GuestRequest) {
    const { type, ...payload } = req;
    try {
      await addDoc(collection(this.db, 'restaurants', restaurantId, 'requests'), {
        type, tableNumber, qrToken, payload, createdAt: serverTimestamp(),
      });
    } catch (e) {
      throw friendlyError(e);
    }
  }

  startRequestProcessor(restaurantId: string, onError: (msg: string) => void) {
    const busy = new Set<string>();
    const q = query(collection(this.db, 'restaurants', restaurantId, 'requests'), orderBy('createdAt'));
    const process = async (id: string) => {
      if (busy.has(id)) return;
      busy.add(id);
      const ref = doc(this.db, 'restaurants', restaurantId, 'requests', id);
      try {
        await runTransaction(this.db, async (tx) => {
          const [req, r, priv] = await Promise.all([tx.get(ref), tx.get(this.rRef(restaurantId)), tx.get(this.privRef(restaurantId))]);
          if (!req.exists() || !r.exists()) return; // already handled by another staff screen
          const { type, tableNumber, qrToken, payload } = req.data() as {
            type: GuestRequest['type']; tableNumber: number; qrToken: string; payload: object;
          };
          this.applyInTx(tx, restaurantId, priv.exists() ? (priv.data() as RestaurantData) : null, (d) => {
            const table = d.tables.find((x) => x.number === Number(tableNumber) && x.qrToken === qrToken);
            if (!table) throw new Error('This table QR is invalid or has been replaced');
            applyGuestRequest(d, r.data() as Restaurant, Number(tableNumber), { ...payload, type } as GuestRequest);
          });
          tx.delete(ref);
        });
      } catch (e) {
        // A request that cannot be applied (e.g. dish went out of stock) is dropped so it does not block the queue.
        await deleteDoc(ref).catch(() => {});
        onError(`Guest request skipped: ${friendlyError(e).message}`);
      } finally {
        busy.delete(id);
      }
    };
    return onSnapshot(q, (snap) => {
      snap.docChanges().forEach((c) => { if (c.type === 'added') process(c.doc.id); });
    }, (e) => onError(`Guest orders unavailable: ${friendlyError(e).message}`));
  }
}
