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

async function meshFetch<T>(path: string, body: unknown): Promise<T> {
  const { clientId, apiKey } = getMeshCredentials();

  const res = await fetch(`${MESH_SANDBOX_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client-Id": clientId,
      "X-Client-Secret": apiKey,
    },
    body: JSON.stringify(body),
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
