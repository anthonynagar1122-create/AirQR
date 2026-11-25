import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { currentUser } from '../services/auth';
import { db } from '../services/db';
import type { Restaurant, RestaurantData, Role, SessionUser } from './types';

interface Ctx {
  user: SessionUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
}
const SessionCtx = createContext<Ctx>({ user: null, loading: true, refresh: async () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setUser(await currentUser());
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return <SessionCtx.Provider value={{ user, loading, refresh }}>{children}</SessionCtx.Provider>;
}

export const useSession = () => useContext(SessionCtx);

/** Live restaurant profile + operational data, re-read whenever the backend notifies. */
export function useRestaurantLive(restaurantId: string | undefined) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [data, setData] = useState<RestaurantData | null>(null);
  useEffect(() => {
    if (!restaurantId) return;
    let alive = true;
    const load = async () => {
      const [r, d] = await Promise.all([db.getRestaurant(restaurantId), db.getData(restaurantId)]);
      if (alive) { setRestaurant(r); setData(d); }
    };
    load();
    const unsub = db.subscribe(restaurantId, load);
    const tick = setInterval(load, 15000); // keeps "x mins ago" labels fresh
    return () => { alive = false; unsub(); clearInterval(tick); };
  }, [restaurantId]);
  return { restaurant, data };
}

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', manager: 'Manager', waiter: 'Waiter', kitchen: 'Kitchen' };

export const NAV: { to: string; label: string; icon: string; roles: Role[] }[] = [
  { to: 'dashboard', label: 'Dashboard', icon: '📊', roles: ['owner', 'manager', 'waiter'] },
  { to: 'tables', label: 'Tables', icon: '🪑', roles: ['owner', 'manager', 'waiter'] },
  { to: 'kitchen', label: 'Orders & Kitchen', icon: '👨‍🍳', roles: ['owner', 'manager', 'waiter', 'kitchen'] },
  { to: 'guests', label: 'Guests', icon: '👥', roles: ['owner', 'manager', 'waiter'] },
  { to: 'menu', label: 'Menu', icon: '📋', roles: ['owner', 'manager'] },
  { to: 'loyalty', label: 'Loyalty', icon: '⭐', roles: ['owner', 'manager'] },
  { to: 'campaigns', label: 'Campaigns', icon: '💬', roles: ['owner', 'manager'] },
  { to: 'reports', label: 'Reports', icon: '📈', roles: ['owner', 'manager'] },
  { to: 'staff', label: 'Staff', icon: '🧑‍💼', roles: ['owner'] },
  { to: 'settings', label: 'Settings', icon: '⚙️', roles: ['owner'] },
];
