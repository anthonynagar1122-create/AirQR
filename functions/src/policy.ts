export type GuestRequestStatus = 'pending' | 'processing' | 'retry' | 'applied' | 'failed';

export interface RequestState {
  status?: GuestRequestStatus;
  nextAttemptAtMillis?: number;
  lockUntilMillis?: number;
}

export function canClaimRequest(request: RequestState, nowMillis: number): boolean {
  const status = request.status ?? 'pending';
  if (status === 'applied' || status === 'failed') return false;
  if (status === 'processing' && (request.lockUntilMillis ?? 0) > nowMillis) return false;
  if ((status === 'retry' || status === 'pending') && (request.nextAttemptAtMillis ?? 0) > nowMillis) return false;
  return true;
}

export function retryDelayMillis(attemptCount: number): number {
  const attempt = Math.max(1, Math.floor(attemptCount));
  return Math.min(15 * 60_000, 15_000 * (2 ** (attempt - 1)));
}
