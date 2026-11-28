import { createInternalNeonAuth } from '@neon/auth';
import { createRealtimeClient } from '@neon/realtime/client';

const env = import.meta.env;
export const NEON_AUTH_URL = String(env.VITE_NEON_AUTH_URL || 'https://ep-dawn-glade-bdw7oxu1.neonauth.c-8.us-east-2.aws.neon.tech/neondb/auth');
export const NEON_API_URL = String(env.VITE_NEON_API_URL || 'https://br-shiny-heart-bdbkfwzp-airqr.compute.c-8.us-east-2.aws.neon.tech');
export const NEON_REALTIME_URL = String(env.VITE_NEON_REALTIME_URL || 'https://ep-dawn-glade-bdw7oxu1.rt.c-8.us-east-2.aws.neon.tech');

const neonAuth = createInternalNeonAuth(NEON_AUTH_URL);
export const realtimeClient = createRealtimeClient({ url: NEON_REALTIME_URL });
export const authClient = neonAuth.adapter;

export async function getNeonToken(): Promise<string> {
  const token = await neonAuth.getJWTToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  return token;
}

export async function neonApi<T>(
  path: string,
  init: RequestInit = {},
  authenticated = true,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (authenticated) headers.set('Authorization', 'Bearer ' + await getNeonToken());
  const response = await fetch(NEON_API_URL + path, { ...init, headers });
  const body = await response.json().catch(() => ({})) as { message?: string; error?: string };
  if (!response.ok) {
    const message = body.message || body.error || ('AirQR API request failed (' + response.status + ')');
    throw new Error(message);
  }
  return body as T;
}

export function jsonBody(value: unknown) {
  return JSON.stringify(value);
}
