import type { Restaurant, RestaurantData, User } from '../lib/types';
import type { FailedGuestRequest, GuestRequest, PublicView } from './guestOps';
import { jsonBody, neonApi } from './neon-client';
import { watchNeonQuery } from './neon-realtime';
import type { SealedLiveQuery } from '@neon/realtime/client';
import type { Backend } from './db';

type RestaurantResponse = { restaurant: Restaurant; data: RestaurantData; version: number | string };
type FailedResponse = { requests: (Omit<FailedGuestRequest, 'failedAt'> & { failedAt: string | number | null })[] };
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export class NeonBackend implements Backend {
  async getRestaurant(id: string) {
    const result = await neonApi<RestaurantResponse>('/api/restaurants/' + encodeURIComponent(id));
    return result.restaurant;
  }

  async slugExists(slug: string) {
    const result = await neonApi<{ exists: boolean }>('/api/restaurants/slug/' + encodeURIComponent(slug) + '/exists');
    return result.exists;
  }

  async saveRestaurant(restaurant: Restaurant) {
    await neonApi('/api/restaurants/' + encodeURIComponent(restaurant.id) + '/profile', {
      method: 'PUT', body: jsonBody({ profile: restaurant }),
    });
  }

  async deleteRestaurant(id: string) {
    await neonApi('/api/restaurants/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  async getUser(id: string) {
    const result = await neonApi<{ user: User }>('/api/staff/' + encodeURIComponent(id));
    return result.user;
  }

  async listUsers(restaurantId: string) {
    const result = await neonApi<{ users: User[] }>('/api/restaurants/' + encodeURIComponent(restaurantId) + '/staff');
    return result.users;
  }

  async saveUser(user: User) {
    await neonApi('/api/restaurants/' + encodeURIComponent(user.restaurantId) + '/staff/' + encodeURIComponent(user.id), {
      method: 'PUT', body: jsonBody({ role: user.role, active: user.active }),
    });
  }

  async deleteUser(id: string) {
    const user = await this.getUser(id);
    await neonApi('/api/restaurants/' + encodeURIComponent(user.restaurantId) + '/staff/' + encodeURIComponent(id), {
      method: 'DELETE',
    });
  }

  async getData(restaurantId: string) {
    const response = await neonApi<RestaurantResponse>('/api/restaurants/' + encodeURIComponent(restaurantId));
    return response.data;
  }

  async setData(restaurantId: string, data: RestaurantData) {
    const current = await neonApi<RestaurantResponse>('/api/restaurants/' + encodeURIComponent(restaurantId));
    await neonApi('/api/restaurants/' + encodeURIComponent(restaurantId) + '/state', {
      method: 'PUT', headers: { 'If-Match': String(current.version) }, body: jsonBody({ data }),
    });
  }

  async mutate<T>(restaurantId: string, fn: (data: RestaurantData) => T): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await neonApi<RestaurantResponse>('/api/restaurants/' + encodeURIComponent(restaurantId));
      const data = structuredClone(current.data);
      const result = fn(data);
      try {
        await neonApi('/api/restaurants/' + encodeURIComponent(restaurantId) + '/state', {
          method: 'PUT', headers: { 'If-Match': String(current.version) }, body: jsonBody({ data }),
        });
        return result;
      } catch (error) {
        lastError = error;
        if (!(error instanceof Error) || !error.message.includes('state_conflict')) throw error;
        await wait(35 * (attempt + 1));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('This restaurant changed on another device. Please retry.');
  }

  subscribe(restaurantId: string, cb: () => void, onConnectionChange?: (connected: boolean) => void) {
    return watchNeonQuery(
      () => neonApi<SealedLiveQuery<{ restaurant_id: string; data: RestaurantData; version: string; updated_at: string }>>(
        '/api/restaurants/' + encodeURIComponent(restaurantId) + '/live',
        { method: 'POST' },
      ),
      () => cb(),
      onConnectionChange,
      cb,
    );
  }

  watchPublic(slug: string, tableNumber: number, qrToken: string, cb: (view: PublicView | null) => void) {
    let alive = true;
    const path = '/api/public/' + encodeURIComponent(slug) + '/' + tableNumber + '/' + encodeURIComponent(qrToken);
    const load = async () => {
      try {
        const view = await neonApi<{
          restaurant: PublicView['restaurant'];
          menu: { menu?: PublicView['menu']; categories?: string[] };
          table_projection: PublicView['table'];
        }>(path, {}, false);
        if (alive) cb({
          restaurant: view.restaurant,
          menu: view.menu?.menu || [],
          categories: view.menu?.categories || [],
          table: view.table_projection,
        });
      } catch { if (alive) cb(null); }
    };
    void load();
    const unsubscribe = watchNeonQuery(
      () => neonApi<SealedLiveQuery<{
        restaurant: PublicView['restaurant'];
        menu: { menu: PublicView['menu']; categories: string[] };
        table_projection: PublicView['table'];
      }>>(
        path + '/live',
        { method: 'POST' },
        false,
      ),
      (rows) => {
        if (!alive) return;
        if (!rows.length) { cb(null); return; }
        // Refresh the authenticated public projection so the API can issue fresh
        // short-lived Cloudflare R2 signed image URLs after every data change.
        void load();
      },
      undefined,
      load,
    );
    return () => { alive = false; unsubscribe(); };
  }

  async sendGuestRequest(_restaurantId: string, slug: string, tableNumber: number, qrToken: string, request: GuestRequest) {
    const result = await neonApi<{ id: string; status: string; error?: string }>(
      '/api/public/' + encodeURIComponent(slug) + '/' + tableNumber + '/' + encodeURIComponent(qrToken) + '/requests',
      { method: 'POST', body: jsonBody(request) },
      false,
    );
    if (result.status === 'failed') throw new Error(result.error || 'The request could not be processed. Please ask staff for help.');
  }

  watchFailedGuestRequests(restaurantId: string, cb: (requests: FailedGuestRequest[]) => void) {
    let alive = true;
    let busy = false;
    const poll = async () => {
      if (!alive || busy) return;
      busy = true;
      try {
        const result = await neonApi<FailedResponse>('/api/restaurants/' + encodeURIComponent(restaurantId) + '/failed-requests');
        if (alive) cb(result.requests.map((item) => ({
          ...item,
          failedAt: item.failedAt == null ? null : typeof item.failedAt === 'number' ? item.failedAt : new Date(item.failedAt).getTime(),
        })));
      } catch { if (alive) cb([]); }
      finally { busy = false; }
    };
    void poll();
    const timer = window.setInterval(poll, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }

  async retryFailedGuestRequest(restaurantId: string, requestId: string) {
    await neonApi('/api/restaurants/' + encodeURIComponent(restaurantId) + '/failed-requests/' + encodeURIComponent(requestId) + '/retry', {
      method: 'POST',
    });
  }

  async createStaffInvite(restaurantId: string, input: { name: string; email: string; phone: string; role: User['role'] }) {
    return neonApi<{ email: string; inviteUrl: string; expiresInDays: number }>(
      '/api/restaurants/' + encodeURIComponent(restaurantId) + '/staff-invites',
      { method: 'POST', body: jsonBody(input) },
    );
  }

  async getStaffInvite(token: string) {
    return neonApi<{ email: string; name: string; role: User['role']; expires_at: string; restaurant_name: string }>(
      '/api/staff-invites/' + encodeURIComponent(token), {}, false,
    );
  }

  async acceptStaffInvite(token: string) {
    return neonApi<{ user: User }>('/api/staff-invites/' + encodeURIComponent(token) + '/accept', { method: 'POST' });
  }

  async getCurrentMembership() {
    return neonApi<{ user: User | null; hasRestaurant: boolean }>('/api/me');
  }
}
