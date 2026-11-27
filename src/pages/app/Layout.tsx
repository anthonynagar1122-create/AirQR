import { useCallback, useEffect } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Logo, useToast } from '../../components/ui';
import { NAV, ROLE_LABEL, useRestaurantLive, useSession } from '../../lib/session';
import type { RestaurantData, Role } from '../../lib/types';
import { logout } from '../../services/auth';
import { db } from '../../services/db';
import type { AppCtx } from './ctx';

export default function AppLayout() {
  const { user, loading, refresh } = useSession();
  const { restaurant, data } = useRestaurantLive(user?.restaurantId);
  const loc = useLocation();
  const nav = useNavigate();

  const mutate = useCallback(<T,>(fn: (d: RestaurantData) => T) => db.mutate(user!.restaurantId, fn), [user]);

  const toast = useToast();
  // Applies orders/waiter calls/payments sent from guests' phones (Firebase mode).
  useEffect(() => {
    if (!user) return;
    return db.startRequestProcessor(user.restaurantId, (msg) => toast(msg, 'err'));
  }, [user, toast]);

  const calls = data?.waiterCalls.length ?? 0;
  const newKots = data?.kots.filter((k) => k.status === 'New').length ?? 0;
  useEffect(() => {
    if (restaurant) document.title = `${calls ? `(${calls}) ` : ''}${restaurant.name} · AirQR`;
  }, [restaurant, calls]);

  if (loading) return <div className="min-h-dvh grid place-items-center font-black text-slate-400">Loading…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!restaurant || !data) return <div className="min-h-dvh grid place-items-center font-black text-slate-400">Loading restaurant…</div>;

  const allowed = NAV.filter((n) => n.roles.includes(user.role));
  const section = loc.pathname.split('/')[2];
  const current = NAV.find((n) => n.to === section);
  if (current && !current.roles.includes(user.role)) return <Navigate to={`/app/${allowed[0].to}`} replace />;

  const can = (...roles: Role[]) => roles.includes(user.role);
  const ctx: AppCtx = { user, restaurant, data, mutate, can };
  const signOut = async () => { await logout(); await refresh(); nav('/login'); };

  return (
    <div className="min-h-dvh">
      <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-orange-100">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3">
          <div className="flex flex-wrap items-center gap-3 justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <Logo small />
              <div className="min-w-0 border-l border-orange-100 pl-3">
                <p className="font-black text-sm truncate">{restaurant.name}</p>
                <p className="text-[11px] text-slate-500 font-semibold truncate">{[restaurant.address, restaurant.city].filter(Boolean).join(' • ')}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {calls > 0 && can('owner', 'manager', 'waiter') && (
                <NavLink to="/app/kitchen" className="chip bg-amber-100 text-amber-800 animate-pulse">🛎️ {calls} waiter call{calls > 1 ? 's' : ''}</NavLink>
              )}
              <span className="hidden sm:inline text-xs font-bold text-slate-600">{user.name} · {ROLE_LABEL[user.role]}</span>
              <button onClick={signOut} className="btn-ghost py-1.5 px-3 text-xs">Log out</button>
            </div>
          </div>
          <nav className="flex gap-2 mt-3 overflow-x-auto no-scrollbar pb-1">
            {allowed.map((n) => (
              <NavLink key={n.to} to={`/app/${n.to}`}
                className={({ isActive }) => `whitespace-nowrap px-3 py-2 rounded-full text-xs font-black border ${isActive ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-orange-100 hover:border-brand'}`}>
                {n.icon} {n.label}
                {n.to === 'kitchen' && newKots > 0 && <span className="ml-1 bg-brand text-white rounded-full px-1.5">{newKots}</span>}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-3 sm:px-4 py-5 pb-24">
        <Outlet context={ctx} />
      </main>
    </div>
  );
}
