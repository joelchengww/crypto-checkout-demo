import { randomUUID } from "node:crypto";
import { logger } from "./logger";

const MESH_SANDBOX_BASE_URL =
  "https://sandbox-integration-api.meshconnect.com";

// Fixed demo checkout parameters (see attached product brief).
export const PAYMENT_NETWORK_ID = "e3c7fdd8-b1fc-4e51-85ae-bb276e075611"; // Ethereum
export const PAYMENT_ASSET_SYMBOL = "USDC";
export const PAYMENT_DESTINATION_ADDRESS =
  "0x0Ff0000f0A0f0000F0F000000000ffFf00f0F0f0";
export const PAYMENT_AMOUNT = 50;
const DEMO_USER_ID = "demo-user-001";

export class MeshConfigError extends Error {}
export class MeshApiError extends Error {}

function getMeshCredentials(): { clientId: string; apiKey: string } {
  const clientId = process.env["MESH_CLIENT_ID"];
  const apiKey = process.env["MESH_API_KEY"];

  if (!clientId || !apiKey) {
    throw new MeshConfigError(
      "Mesh sandbox credentials are not configured. Set the MESH_CLIENT_ID and MESH_API_KEY secrets.",
    );
  }

  return { clientId, apiKey };
}

export class MeshRateLimitError extends MeshApiError {}

async function meshRequest<T>(
  method: "GET" | "POST",
  path: string,
  options: { body?: unknown; query?: Record<string, string> } = {},
): Promise<T> {
  const { clientId, apiKey } = getMeshCredentials();

  const url = new URL(`${MESH_SANDBOX_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Client-Id": clientId,
      "X-Client-Secret": apiKey,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }

  if (res.status === 429) {
    logger.warn({ path, response: json }, "Mesh sandbox API rate limited");
    throw new MeshRateLimitError(`Mesh API request to ${path} was rate limited`);
  }

  if (!res.ok) {
    logger.error(
      { path, status: res.status, response: json },
      "Mesh sandbox API request failed",
    );
    throw new MeshApiError(
      `Mesh API request to ${path} failed with status ${res.status}`,
    );
  }

  return json as T;
}

async function meshFetch<T>(path: string, body: unknown): Promise<T> {
  return meshRequest<T>("POST", path, { body });
}

interface MeshLinkTokenResponse {
  content: {
    linkToken: string;
  };
}

/**
 * Mints a fresh, single-use Mesh Link token scoped to a PAYMENTS transfer of
 * PAYMENT_AMOUNT USDC on Ethereum to PAYMENT_DESTINATION_ADDRESS.
 */
export async function createMeshLinkToken(
  transactionId: string,
  options: { enableSmartFunding?: boolean } = {},
): Promise<string> {
  const response = await meshFetch<MeshLinkTokenResponse>(
    "/api/v1/linktoken",
    {
      userId: DEMO_USER_ID,
      restrictMultipleAccounts: true,
      transferOptions: {
        transactionId,
        transferType: "payment",
        isInclusiveFeeEnabled: false,
        toAddresses: [
          {
            networkId: PAYMENT_NETWORK_ID,
            symbol: PAYMENT_ASSET_SYMBOL,
            address: PAYMENT_DESTINATION_ADDRESS,
            amount: PAYMENT_AMOUNT,
          },
        ],
        ...(options.enableSmartFunding
          ? { fundingOptions: { enabled: true } }
          : {}),
      },
    },
  );

  return response.content.linkToken;
}

interface MeshHoldingsResponse {
  content: {
    institutionName: string;
    cryptocurrencyPositions?: Array<{
      symbol: string;
      amount: number;
      marketValue?: number;
      lastPrice?: number;
    }>;
  };
}

export interface MeshHoldings {
  institutionName: string;
  positions: Array<{
    symbol: string;
    amount: number;
    lastPrice: number;
    marketValue: number;
  }>;
}

/** Reads the remaining holdings for a connected account using its stored access token. */
export async function getMeshHoldings(
  authToken: string,
  brokerType: string,
): Promise<MeshHoldings> {
  const response = await meshFetch<MeshHoldingsResponse>(
    "/api/v1/holdings/get",
    {
      authToken,
      type: brokerType,
      includeMarketValue: true,
    },
  );

  const positions = (response.content.cryptocurrencyPositions ?? []).map(
    (position) => ({
      symbol: position.symbol,
      amount: position.amount,
      lastPrice: position.lastPrice ?? 0,
      marketValue: position.marketValue ?? 0,
    }),
  );

  return {
    institutionName: response.content.institutionName,
    positions,
  };
}

export interface MeshTransferSnapshot {
  status: "Pending" | "Succeeded" | "Failed";
  txHash: string | null;
  infoUrl: string | null;
  provider: string | null;
  destinationAmount: number | null;
}

interface MeshTransfersHistoryResponse {
  content: {
    items: Array<{
      status?: string;
      hash?: string;
      infoUrl?: string;
      destinationAmount?: number;
      from?: { name?: string };
    }>;
  };
}

/**
 * Polls Mesh's managed transfers history for the transfer matching this
 * checkout's transactionId (passed as transferOptions.transactionId when the
 * link token was minted). Returns null if the transfer isn't recorded yet.
 */
export async function getMeshTransferStatus(
  transactionId: string,
): Promise<MeshTransferSnapshot | null> {
  const response = await meshRequest<MeshTransfersHistoryResponse>(
    "GET",
    "/api/v1/transfers/managed/mesh",
    {
      query: {
        ClientTransactionId: transactionId,
        Count: "1",
        DescendingOrder: "true",
      },
    },
  );

  const item = response.content.items[0];
  if (!item) {
    return null;
  }

  // Mesh's history endpoint reports lowercase status; normalize to the same
  // casing used by webhook deliveries.
  const normalizedStatus = item.status?.toLowerCase();
  const status: MeshTransferSnapshot["status"] =
    normalizedStatus === "succeeded"
      ? "Succeeded"
      : normalizedStatus === "failed"
        ? "Failed"
        : "Pending";

  return {
    status,
    txHash: item.hash ?? null,
    infoUrl: item.infoUrl ?? null,
    provider: item.from?.name ?? null,
    destinationAmount: item.destinationAmount ?? null,
  };
}

export function generateTransactionId(): string {
  return randomUUID();
}

export function getMeshWebhookSecret(): string {
  const secret = process.env["MESH_WEBHOOK_SECRET"];

  if (!secret) {
    throw new MeshConfigError(
      "MESH_WEBHOOK_SECRET is not configured. Register the webhook in the Mesh dashboard and set the secret it returns.",
    );
  }

  return secret;
}
