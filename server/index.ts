import express from "express";
import type { JwtVerifier } from "./auth/jwt";
import { createTradesRouter } from "./routes/trades";
import type { TradeService } from "./services/tradeService";

export { registerParkLobby } from "./colyseus";
export { ParkLobbyRoom } from "./rooms/ParkLobbyRoom";
export { createJwtVerifierFromEnv, JsonWebTokenVerifier } from "./auth/jwt";
export { getTransactionRunner } from "./db/pool";
export { TradeService } from "./services/tradeService";
export { computeServerGold, PostgresTradePricingProvider } from "./services/tradePricing";
export type { TradePricingProvider } from "./services/tradePricing";

export interface Phase3AppDependencies {
  service: TradeService;
  verifier: JwtVerifier;
}

export function createPhase3App(dependencies: Phase3AppDependencies) {
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  const clientOrigin = process.env.CLIENT_ORIGIN;
  if (clientOrigin) {
    app.use((req, res, next) => {
      res.setHeader("Access-Control-Allow-Origin", clientOrigin);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      if (req.method === "OPTIONS") {
        res.sendStatus(204);
        return;
      }
      next();
    });
  }
  app.use(createTradesRouter(dependencies));
  return app;
}
