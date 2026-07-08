import { getMeshTransferStatus, MeshRateLimitError } from "./mesh";
import { mergeTransferStatus } from "./checkoutStore";
import { logger } from "./logger";

const POLL_INTERVAL_MS = 4_000;
const MIN_POLL_INTERVAL_MS = 3_000;
const RATE_LIMIT_BACKOFF_MS = 15_000;
const POLL_TIMEOUT_MS = 5 * 60_000;

const activePolls = new Map<string, NodeJS.Timeout>();

const FINAL_STATUSES = new Set(["Succeeded", "Failed"]);

function stopPolling(transactionId: string): void {
  const handle = activePolls.get(transactionId);
  if (handle) {
    clearTimeout(handle);
    activePolls.delete(transactionId);
  }
}

async function pollOnce(transactionId: string, deadline: number): Promise<void> {
  if (Date.now() > deadline) {
    logger.info({ transactionId }, "Mesh transfer poll timed out, stopping");
    stopPolling(transactionId);
    return;
  }

  let nextDelay = POLL_INTERVAL_MS;

  try {
    const snapshot = await getMeshTransferStatus(transactionId);

    if (snapshot) {
      mergeTransferStatus(transactionId, {
        status: snapshot.status,
        txHash: snapshot.txHash,
        infoUrl: snapshot.infoUrl,
        provider: snapshot.provider,
        destinationAmount: snapshot.destinationAmount,
        updatedAt: new Date().toISOString(),
        source: "poll",
      });

      if (FINAL_STATUSES.has(snapshot.status)) {
        logger.info(
          { transactionId, status: snapshot.status },
          "Mesh transfer poll reached a final state, stopping",
        );
        stopPolling(transactionId);
        return;
      }
    }
  } catch (err) {
    if (err instanceof MeshRateLimitError) {
      nextDelay = RATE_LIMIT_BACKOFF_MS;
    } else {
      logger.error({ err, transactionId }, "Mesh transfer poll failed, will retry");
    }
  }

  const handle = setTimeout(() => {
    void pollOnce(transactionId, deadline);
  }, Math.max(nextDelay, MIN_POLL_INTERVAL_MS));

  activePolls.set(transactionId, handle);
}

/**
 * Starts a server-side poll loop against Mesh's transfer history for this
 * transactionId, as a fallback in case the webhook is delayed or never
 * arrives in sandbox. No-ops if a poll is already running for this id.
 * Stops automatically on a final status or after POLL_TIMEOUT_MS.
 */
export function startPollingTransferStatus(transactionId: string): void {
  if (activePolls.has(transactionId)) {
    return;
  }

  logger.info({ transactionId }, "Starting Mesh transfer status poll fallback");
  const deadline = Date.now() + POLL_TIMEOUT_MS;

  // Reserve the slot immediately (synchronously) so a concurrent call sees
  // `activePolls.has(transactionId)` and no-ops instead of starting a second loop.
  activePolls.set(
    transactionId,
    setTimeout(() => void pollOnce(transactionId, deadline), 0),
  );
}
