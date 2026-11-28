import type { MaterializedLiveQuerySubscription, SealedLiveQuery } from "@neon/realtime/client";
import { realtimeClient } from "./neon-client";

type QueryState = { status: "connecting" | "live" | "stale" | "error" | "closed"; error?: Error };
type QuerySnapshot<Row> = { status: QueryState["status"]; data: readonly Row[] | undefined };
type QuerySubscription<Row> = MaterializedLiveQuerySubscription<Row>;

const RENEW_EARLY_MS = 10_000;
const POLL_FALLBACK_MS = 10_000;
const RECONNECT_MS = 20_000;

export function watchNeonQuery<Row>(
  fetchQuery: () => Promise<SealedLiveQuery<Row>>,
  onChange: (rows: readonly Row[]) => void,
  onConnectionChange?: (connected: boolean) => void,
  onFallbackPoll?: () => void,
): () => void {
  let stopped = false;
  let connecting = false;
  let subscription: QuerySubscription<Row> | null = null;
  let renewTimer: number | undefined;
  let fallbackTimer: number | undefined;
  let reconnectTimer: number | undefined;
  let signature = "";

  const clear = (timer: number | undefined) => {
    if (timer !== undefined) window.clearTimeout(timer);
  };

  const startFallback = () => {
    if (fallbackTimer === undefined) {
      fallbackTimer = window.setInterval(() => onFallbackPoll?.(), POLL_FALLBACK_MS);
    }
  };

  const stopFallback = () => {
    if (fallbackTimer !== undefined) window.clearInterval(fallbackTimer);
    fallbackTimer = undefined;
  };

  const scheduleReconnect = () => {
    startFallback();
    if (reconnectTimer !== undefined || stopped) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, RECONNECT_MS);
  };

  const scheduleRenewal = (query: SealedLiveQuery<Row>) => {
    clear(renewTimer);
    const delay = Math.max(1_000, query.expiresAt - Date.now() - RENEW_EARLY_MS);
    renewTimer = window.setTimeout(async () => {
      if (stopped || !subscription) return;
      try {
        const next = await fetchQuery();
        await subscription.renew(next);
        scheduleRenewal(next);
      } catch {
        onConnectionChange?.(false);
        scheduleReconnect();
      }
    }, delay);
  };

  const connect = async () => {
    if (stopped || connecting) return;
    connecting = true;
    try {
      const sealed = await fetchQuery();
      if (stopped) return;
      subscription?.unsubscribe();
      subscription = realtimeClient.subscribe<Row>(sealed);
      subscription.onChange((snapshot: QuerySnapshot<Row>) => {
        if (stopped) return;
        if (snapshot.data !== undefined) {
          const nextSignature = JSON.stringify(snapshot.data);
          if (nextSignature !== signature) {
            signature = nextSignature;
            onChange(snapshot.data);
          }
        }
        const live = snapshot.status === "live";
        onConnectionChange?.(live);
        if (live) {
          stopFallback();
          clear(reconnectTimer);
          reconnectTimer = undefined;
        } else if (snapshot.status === "error") {
          scheduleReconnect();
        }
      });
      subscription.onStateChange((state: QueryState) => {
        const live = state.status === "live";
        onConnectionChange?.(live);
        if (live) {
          stopFallback();
          clear(reconnectTimer);
          reconnectTimer = undefined;
        } else if (state.status === "error") {
          scheduleReconnect();
        }
      });
      scheduleRenewal(sealed);
    } catch {
      onConnectionChange?.(false);
      scheduleReconnect();
    } finally {
      connecting = false;
    }
  };

  void connect();
  return () => {
    stopped = true;
    clear(renewTimer);
    clear(reconnectTimer);
    stopFallback();
    subscription?.unsubscribe();
    subscription = null;
  };
}
