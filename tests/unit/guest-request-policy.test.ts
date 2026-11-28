import { describe, expect, it } from 'vitest';
import { canClaimRequest, retryDelayMillis } from '../../functions/src/policy';

describe('durable guest request policy', () => {
  const now = 1_000_000;

  it('claims new and due requests', () => {
    expect(canClaimRequest({ status: 'pending' }, now)).toBe(true);
    expect(canClaimRequest({ status: 'retry', nextAttemptAtMillis: now }, now)).toBe(true);
  });

  it('does not claim a request before its retry time', () => {
    expect(canClaimRequest({ status: 'retry', nextAttemptAtMillis: now + 1 }, now)).toBe(false);
  });

  it('does not let two workers claim a live processing lease', () => {
    expect(canClaimRequest({ status: 'processing', lockUntilMillis: now + 500 }, now)).toBe(false);
  });

  it('recovers processing requests after a lease expires', () => {
    expect(canClaimRequest({ status: 'processing', lockUntilMillis: now }, now)).toBe(true);
  });

  it('never claims terminal requests', () => {
    expect(canClaimRequest({ status: 'applied' }, now)).toBe(false);
    expect(canClaimRequest({ status: 'failed' }, now)).toBe(false);
  });

  it('uses exponential retry delays with a 15-minute cap', () => {
    expect(retryDelayMillis(1)).toBe(15_000);
    expect(retryDelayMillis(2)).toBe(30_000);
    expect(retryDelayMillis(3)).toBe(60_000);
    expect(retryDelayMillis(20)).toBe(15 * 60_000);
  });
});
