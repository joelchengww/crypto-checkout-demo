import { Router, type IRouter, type Request, type Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getMeshWebhookSecret, MeshConfigError } from "../lib/mesh";
import {
  hasSeenWebhookEvent,
  markWebhookEventSeen,
  mergeTransferStatus,
  type TransferStatusValue,
} from "../lib/checkoutStore";
import { logger } from "../lib/logger";

const router: IRouter = Router();

const VALID_TRANSFER_STATUSES: readonly TransferStatusValue[] = [
  "NotStarted",
  "Pending",
  "Succeeded",
  "Failed",
  "RefundPending",
  "RefundSucceeded",
];

function isValidTransferStatus(value: unknown): value is TransferStatusValue {
  return (
    typeof value === "string" &&
    (VALID_TRANSFER_STATUSES as readonly string[]).includes(value)
  );
}

interface MeshWebhookPayload {
  EventId?: string;
  TransactionId?: string;
  TransferStatus?: TransferStatusValue;
  TxHash?: string;
  UserId?: string;
  Token?: string;
  Chain?: string;
  SourceAccountProvider?: string;
  SourceAmount?: number;
  DestinationAmount?: number;
  DestinationAddress?: string;
}

function verifySignature(rawBody: Buffer, signatureHeader: string): boolean {
  let secret: string;

  try {
    secret = getMeshWebhookSecret();
  } catch (err) {
    if (err instanceof MeshConfigError) {
      logger.error({ err }, "Cannot verify webhook: secret not configured");
      return false;
    }
    throw err;
  }

  const expected = createHmac("sha256", secret).update(rawBody).digest("base64");

  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(signatureHeader);

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, receivedBuffer);
}

// Mounted with express.raw() in app.ts (before express.json()) so the raw
// request bytes are available for HMAC signature verification.
router.post("/", (req: Request, res: Response): void => {
  const signature = req.get("X-Mesh-Signature-256");
  const rawBody = req.body as Buffer;

  if (!signature || !Buffer.isBuffer(rawBody)) {
    res.status(400).json({ error: "Missing signature or raw body." });
    return;
  }

  if (!verifySignature(rawBody, signature)) {
    logger.warn("Rejected Mesh webhook with invalid signature");
    res.status(400).json({ error: "Invalid signature." });
    return;
  }

  // Respond immediately; process the event asynchronously.
  res.status(200).json({ received: true });

  let payload: MeshWebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as MeshWebhookPayload;
  } catch (err) {
    logger.error({ err }, "Failed to parse Mesh webhook payload");
    return;
  }

  const { EventId, TransactionId, TransferStatus } = payload;

  if (!EventId || !TransactionId || !TransferStatus) {
    logger.warn({ payload }, "Mesh webhook payload missing required fields");
    return;
  }

  if (!isValidTransferStatus(TransferStatus)) {
    logger.warn(
      { EventId, TransactionId, TransferStatus },
      "Mesh webhook sent an unrecognized transfer status, ignoring",
    );
    return;
  }

  if (hasSeenWebhookEvent(EventId)) {
    logger.info({ EventId, TransactionId }, "Duplicate Mesh webhook delivery, skipping");
    return;
  }
  markWebhookEventSeen(EventId);

  mergeTransferStatus(TransactionId, {
    status: TransferStatus,
    txHash: payload.TxHash ?? null,
    // The webhook never includes an explorer URL; mergeTransferStatus will
    // carry forward one the poll fallback already discovered, if any.
    infoUrl: null,
    provider: payload.SourceAccountProvider ?? null,
    destinationAmount: payload.DestinationAmount ?? null,
    updatedAt: new Date().toISOString(),
    source: "webhook",
  });

  logger.info(
    { TransactionId, TransferStatus, TxHash: payload.TxHash },
    "Updated transfer status from Mesh webhook",
  );
});

export default router;
