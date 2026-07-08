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

export interface TransferStatusRecord {
  status: TransferStatusValue;
  txHash: string | null;
  provider: string | null;
  destinationAmount: number | null;
  updatedAt: string | null;
}

const NOT_STARTED: TransferStatusRecord = {
  status: "NotStarted",
  txHash: null,
  provider: null,
  destinationAmount: null,
  updatedAt: null,
};

// In-memory demo stores. All lookups are keyed by Mesh transactionId.
const sessionsByTransactionId = new Map<string, CheckoutSession>();
const transferStatusByTransactionId = new Map<string, TransferStatusRecord>();
const seenWebhookEventIds = new Set<string>();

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

export function updateTransferStatus(
  transactionId: string,
  record: TransferStatusRecord,
): void {
  transferStatusByTransactionId.set(transactionId, record);
}

export function hasSeenWebhookEvent(eventId: string): boolean {
  return seenWebhookEventIds.has(eventId);
}

export function markWebhookEventSeen(eventId: string): void {
  seenWebhookEventIds.add(eventId);
}
