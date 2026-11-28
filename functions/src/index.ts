import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import type { Restaurant, RestaurantData } from '../../src/lib/types';
import { applyGuestRequest, publicTable, type GuestRequest } from '../../src/services/guestOps';
import { emptyData } from '../../src/services/ops';
import { canClaimRequest, retryDelayMillis } from './policy';

initializeApp();
const store = getFirestore();
const REGION = 'asia-south1';
const MAX_ATTEMPTS = 8;
const LOCK_MILLIS = 2 * 60_000;
const MAX_DOC_CHARS = 950_000;

type RequestDoc = {
  type: GuestRequest['type'];
  tableNumber: number;
  qrToken: string;
  payload: Record<string, unknown>;
  status?: 'pending' | 'processing' | 'retry' | 'applied' | 'failed';
  attemptCount?: number;
  workerToken?: string;
  lockUntil?: Timestamp;
  nextAttemptAt?: Timestamp;
  createdAt?: Timestamp;
};

const restaurantRef = (id: string) => store.doc('restaurants/' + id);
const privateRef = (id: string) => store.doc('restaurants/' + id + '/private/data');
const publicTableRef = (id: string, token: string) => store.doc('restaurants/' + id + '/publicTables/' + token);

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 400) || 'The request could not be processed';
}

function millis(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number') return value;
  return 0;
}

async function claimRequest(ref: DocumentReference): Promise<string | null> {
  return store.runTransaction(async (tx: Transaction) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return null;
    const data = snapshot.data() as RequestDoc;
    const now = Date.now();
    if (!canClaimRequest({
      status: data.status ?? 'pending',
      nextAttemptAtMillis: millis(data.nextAttemptAt),
      lockUntilMillis: millis(data.lockUntil),
    }, now)) return null;
    const token = randomUUID();
    tx.update(ref, {
      status: 'processing',
      attemptCount: (data.attemptCount ?? 0) + 1,
      workerToken: token,
      lockUntil: Timestamp.fromMillis(now + LOCK_MILLIS),
      processingStartedAt: FieldValue.serverTimestamp(),
      nextAttemptAt: FieldValue.delete(),
      lastErrorMessage: FieldValue.delete(),
      failureCode: FieldValue.delete(),
    });
    return token;
  });
}

function markFailed(tx: Transaction, requestRef: DocumentReference, message: string, code: string) {
  tx.update(requestRef, {
    status: 'failed',
    failureCode: code,
    lastErrorMessage: message,
    failedAt: FieldValue.serverTimestamp(),
    workerToken: FieldValue.delete(),
    lockUntil: FieldValue.delete(),
    nextAttemptAt: FieldValue.delete(),
  });
}

async function applyClaimedRequest(ref: DocumentReference, workerToken: string): Promise<void> {
  await store.runTransaction(async (tx: Transaction) => {
    const requestSnapshot = await tx.get(ref);
    if (!requestSnapshot.exists) return;
    const request = requestSnapshot.data() as RequestDoc;
    if (request.status !== 'processing' || request.workerToken !== workerToken) return;

    const restaurantId = ref.parent.parent?.id;
    if (!restaurantId) {
      markFailed(tx, ref, 'Request is not attached to a restaurant', 'invalid_path');
      return;
    }
    const [restaurantSnapshot, privateSnapshot] = await Promise.all([
      tx.get(restaurantRef(restaurantId)),
      tx.get(privateRef(restaurantId)),
    ]);
    if (!restaurantSnapshot.exists) {
      markFailed(tx, ref, 'Restaurant no longer exists', 'restaurant_missing');
      return;
    }

    const restaurant = restaurantSnapshot.data() as Restaurant;
    const before = privateSnapshot.exists ? privateSnapshot.data() as RestaurantData : emptyData(0);
    const data = structuredClone(before);
    try {
      const table = data.tables.find((item) =>
        item.number === Number(request.tableNumber) && item.qrToken === request.qrToken);
      if (!table) throw new Error('This table QR is invalid or has been replaced');
      applyGuestRequest(
        data,
        restaurant,
        Number(request.tableNumber),
        { ...request.payload, type: request.type } as GuestRequest,
      );
      if (JSON.stringify(data).length > MAX_DOC_CHARS) {
        throw new Error('Restaurant data is near the Firestore document size limit');
      }
    } catch (error) {
      markFailed(tx, ref, messageOf(error), 'request_rejected');
      return;
    }

    const projection = publicTable(data, Number(request.tableNumber));
    if (!projection) {
      markFailed(tx, ref, 'Table projection could not be generated', 'projection_failed');
      return;
    }
    // Data and applied status commit together, preventing duplicate KOTs on event redelivery.
    tx.set(privateRef(restaurantId), data);
    tx.set(publicTableRef(restaurantId, request.qrToken), projection);
    tx.update(ref, {
      status: 'applied',
      processedAt: FieldValue.serverTimestamp(),
      result: { tableNumber: request.tableNumber, requestType: request.type },
      workerToken: FieldValue.delete(),
      lockUntil: FieldValue.delete(),
      nextAttemptAt: FieldValue.delete(),
      lastErrorMessage: FieldValue.delete(),
      failureCode: FieldValue.delete(),
    });
  });
}

async function scheduleRetry(ref: DocumentReference, workerToken: string, error: unknown): Promise<void> {
  await store.runTransaction(async (tx: Transaction) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return;
    const data = snapshot.data() as RequestDoc;
    if (data.status !== 'processing' || data.workerToken !== workerToken) return;
    const attempts = data.attemptCount ?? 1;
    const message = messageOf(error);
    if (attempts >= MAX_ATTEMPTS) {
      markFailed(tx, ref, 'Processing stopped after ' + attempts + ' attempts: ' + message, 'processing_exhausted');
      return;
    }
    tx.update(ref, {
      status: 'retry',
      lastErrorMessage: message,
      nextAttemptAt: Timestamp.fromMillis(Date.now() + retryDelayMillis(attempts)),
      workerToken: FieldValue.delete(),
      lockUntil: FieldValue.delete(),
    });
  });
}

async function processRequest(ref: DocumentReference): Promise<void> {
  const workerToken = await claimRequest(ref);
  if (!workerToken) return;
  try {
    await applyClaimedRequest(ref, workerToken);
  } catch (error) {
    await scheduleRetry(ref, workerToken, error);
    logger.error('Guest request processing will be retried', { path: ref.path, error });
  }
}

export const processGuestRequestCreated = onDocumentCreated(
  { document: 'restaurants/{restaurantId}/requests/{requestId}', region: REGION, retry: true, maxInstances: 20 },
  async (event) => { if (event.data) await processRequest(event.data.ref); },
);

export const recoverGuestRequests = onSchedule(
  { schedule: 'every 1 minutes', timeZone: 'Asia/Kolkata', region: REGION, maxInstances: 1, timeoutSeconds: 120 },
  async () => {
    const now = Timestamp.now();
    const [pending, dueRetries, expiredLocks] = await Promise.all([
      store.collectionGroup('requests').where('status', '==', 'pending')
        .orderBy('createdAt', 'asc').limit(100).get(),
      store.collectionGroup('requests').where('status', '==', 'retry')
        .where('nextAttemptAt', '<=', now).orderBy('nextAttemptAt', 'asc').limit(100).get(),
      store.collectionGroup('requests').where('status', '==', 'processing')
        .where('lockUntil', '<=', now).orderBy('lockUntil', 'asc').limit(100).get(),
    ]);
    const refs = new Map<string, DocumentReference>();
    for (const snapshot of [pending, dueRetries, expiredLocks]) {
      snapshot.docs.forEach((document) => refs.set(document.ref.path, document.ref));
    }
    await Promise.all([...refs.values()].map((ref) => processRequest(ref)));
  },
);

export const retryFailedGuestRequest = onCall(
  { region: REGION, maxInstances: 20 },
  async (call) => {
    if (!call.auth) throw new HttpsError('unauthenticated', 'Please sign in again');
    const restaurantId = String(call.data?.restaurantId ?? '');
    const requestId = String(call.data?.requestId ?? '');
    if (!restaurantId || !requestId || requestId.includes('/')) {
      throw new HttpsError('invalid-argument', 'A valid request is required');
    }
    const userSnapshot = await store.doc('users/' + call.auth.uid).get();
    const user = userSnapshot.data();
    if (!userSnapshot.exists || user?.active !== true || user.restaurantId !== restaurantId ||
        !['owner', 'manager'].includes(String(user.role))) {
      throw new HttpsError('permission-denied', 'Only an active owner or manager can retry a failed request');
    }

    const ref = store.doc('restaurants/' + restaurantId + '/requests/' + requestId);
    await store.runTransaction(async (tx: Transaction) => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) throw new HttpsError('not-found', 'Guest request not found');
      if (snapshot.data()?.status !== 'failed') {
        throw new HttpsError('failed-precondition', 'Only failed requests can be retried');
      }
      tx.update(ref, {
        status: 'pending', attemptCount: 0, retryRequestedAt: FieldValue.serverTimestamp(),
        nextAttemptAt: FieldValue.delete(), workerToken: FieldValue.delete(), lockUntil: FieldValue.delete(),
        failureCode: FieldValue.delete(), lastErrorMessage: FieldValue.delete(), failedAt: FieldValue.delete(),
      });
    });
    await processRequest(ref);
    return { accepted: true };
  },
);
