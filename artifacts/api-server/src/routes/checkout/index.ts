import { Router, type IRouter } from "express";
import {
  CreateLinkTokenBody,
  CreateLinkTokenResponse,
  CreateCheckoutSessionBody,
  CreateCheckoutSessionResponse,
  GetTransferStatusParams,
  GetTransferStatusResponse,
  GetCheckoutPortfolioParams,
  GetCheckoutPortfolioResponse,
  StoreReturnTokenBody,
  StoreReturnTokenResponse,
  GetReturnTokenResponse,
  ClearReturnTokenResponse,
} from "@workspace/api-zod";
import {
  createMeshLinkToken,
  generateTransactionId,
  getMeshHoldings,
  MeshConfigError,
} from "../../lib/mesh";
import {
  clearReturnToken,
  getCheckoutSession,
  getReturnToken,
  getTransferStatus,
  storeCheckoutSession,
  storeReturnToken,
} from "../../lib/checkoutStore";
import { startPollingTransferStatus } from "../../lib/meshPoller";

const router: IRouter = Router();

router.post("/checkout/linktoken", async (req, res): Promise<void> => {
  const parsed = CreateLinkTokenBody.safeParse(req.body ?? {});

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const transactionId = generateTransactionId();

  try {
    const linkToken = await createMeshLinkToken(transactionId, {
      enableSmartFunding: parsed.data.enableSmartFunding,
    });
    const issuedAt = new Date().toISOString();

    res.json(
      CreateLinkTokenResponse.parse({ linkToken, transactionId, issuedAt }),
    );
  } catch (err) {
    if (err instanceof MeshConfigError) {
      req.log.error({ err }, "Mesh is not configured");
      res.status(500).json({ error: err.message });
      return;
    }

    req.log.error({ err }, "Failed to create Mesh link token");
    res.status(500).json({ error: "Failed to create a payment link token." });
  }
});

router.post("/checkout/session", async (req, res): Promise<void> => {
  const parsed = CreateCheckoutSessionBody.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { transactionId, accessToken, brokerType } = parsed.data;
  storeCheckoutSession(transactionId, { accessToken, brokerType });

  // Webhook delivery is the primary source of truth, but sandbox webhooks
  // can be delayed or absent — start a backfill poll against Mesh's transfer
  // history as soon as the Link session (and thus the transfer) is launched.
  startPollingTransferStatus(transactionId);

  req.log.info({ transactionId, brokerType }, "Checkout session stored");

  res.json(CreateCheckoutSessionResponse.parse({ success: true }));
});

router.get(
  "/checkout/transfer-status/:transactionId",
  (req, res): void => {
    const params = GetTransferStatusParams.safeParse(req.params);

    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const { transactionId } = params.data;
    const record = getTransferStatus(transactionId);

    res.json(
      GetTransferStatusResponse.parse({ transactionId, ...record }),
    );
  },
);

router.get("/checkout/return-token", (_req, res): void => {
  const token = getReturnToken();

  res.json(
    GetReturnTokenResponse.parse({
      tokenId: token?.tokenId ?? null,
      brokerType: token?.brokerType ?? null,
    }),
  );
});

router.delete("/checkout/return-token", (req, res): void => {
  clearReturnToken();

  req.log.info("Return token cleared for demo reset");

  res.json(ClearReturnTokenResponse.parse({ success: true }));
});

router.post("/checkout/return-token", (req, res): void => {
  const parsed = StoreReturnTokenBody.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { tokenId, brokerType } = parsed.data;
  storeReturnToken({ tokenId, brokerType });

  req.log.info({ brokerType }, "Return token stored for one-click checkout");

  res.json(StoreReturnTokenResponse.parse({ success: true }));
});

router.post(
  "/checkout/portfolio/:transactionId",
  async (req, res): Promise<void> => {
    const params = GetCheckoutPortfolioParams.safeParse(req.params);

    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const { transactionId } = params.data;
    const session = getCheckoutSession(transactionId);

    if (!session) {
      res.status(400).json({
        error: "No connected account found for this transaction yet.",
      });
      return;
    }

    try {
      const holdings = await getMeshHoldings(
        session.accessToken,
        session.brokerType,
      );

      const totalValue = holdings.positions.reduce(
        (sum, position) => sum + position.marketValue,
        0,
      );

      res.json(
        GetCheckoutPortfolioResponse.parse({
          institutionName: holdings.institutionName,
          positions: holdings.positions,
          totalValue,
        }),
      );
    } catch (err) {
      if (err instanceof MeshConfigError) {
        req.log.error({ err }, "Mesh is not configured");
        res.status(500).json({ error: err.message });
        return;
      }

      req.log.error({ err, transactionId }, "Failed to read Mesh holdings");
      res.status(500).json({ error: "Failed to read portfolio holdings." });
    }
  },
);

export default router;
