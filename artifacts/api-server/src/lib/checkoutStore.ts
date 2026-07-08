export interface CheckoutSession {
  accessToken: string;
  brokerType: string;
}

export type TransferStatusValue =
  | "NotStarted"
  | "Pending"
  | "Succeeded"
  | "Failed"
  | "RefundPending"
  | "RefundSucceeded";

export type TransferStatusSource = "webhook" | "poll";

export interface TransferStatusRecord {
  status: TransferStatusValue;
  txHash: string | null;
  infoUrl: string | null;
  provider: string | null;
  destinationAmount: number | null;
  updatedAt: string | null;
  source?: TransferStatusSource;
}

const NOT_STARTED: TransferStatusRecord = {
  status: "NotStarted",
  txHash: null,
  infoUrl: null,
  provider: null,
  destinationAmount: null,
  updatedAt: null,
};

// Final states never get overwritten by a "lesser" update (see mergeTransferStatus).
const FINAL_STATUSES: readonly TransferStatusValue[] = ["Succeeded", "Failed"];

// In-memory demo stores. All lookups are keyed by Mesh transactionId.
const sessionsByTransactionId = new Map<string, CheckoutSession>();
const transferStatusByTransactionId = new Map<string, TransferStatusRecord>();
const seenWebhookEventIds = new Set<string>();

/**
 * Merges a new transfer status update (from the webhook or the server-side
 * poll fallback) into the store. The webhook is the primary source of truth;
 * polling only backfills. A poll update is never allowed to downgrade a
 * status the webhook has already advanced to a final state.
 */
export function mergeTransferStatus(
  transactionId: string,
  update: Omit<TransferStatusRecord, "source"> & { source: TransferStatusSource },
): void {
  const existing = transferStatusByTransactionId.get(transactionId);

  // Once EITHER source has reached a final state (Succeeded/Failed), that
  // status is sticky: no later update from either source — webhook or poll —
  // may move it back to a non-final state. This keeps the merge monotonic
  // regardless of which source got there first or which arrives out of order.
  if (existing && FINAL_STATUSES.includes(existing.status) && !FINAL_STATUSES.includes(update.status)) {
    return;
  }

  // The webhook payload never carries an explorer infoUrl (only the poll
  // fallback does) — carry an existing infoUrl forward so a webhook update
  // doesn't blank out a link the poll already discovered for this tx.
  const infoUrl = update.infoUrl ?? existing?.infoUrl ?? null;

  transferStatusByTransactionId.set(transactionId, { ...update, infoUrl });
}

export function storeCheckoutSession(
  transactionId: string,
  session: CheckoutSession,
): void {
  sessionsByTransactionId.set(transactionId, session);
}

export function getCheckoutSession(
  transactionId: string,
): CheckoutSession | undefined {
  return sessionsByTransactionId.get(transactionId);
}

export function getTransferStatus(
  transactionId: string,
): TransferStatusRecord {
  return transferStatusByTransactionId.get(transactionId) ?? NOT_STARTED;
}

export function hasSeenWebhookEvent(eventId: string): boolean {
  return seenWebhookEventIds.has(eventId);
}

export function markWebhookEventSeen(eventId: string): void {
  seenWebhookEventIds.add(eventId);
}
