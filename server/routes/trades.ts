import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import type { TradeListQuery, TradeStatus } from "../../shared/types";
import type { JwtVerifier } from "../auth/jwt";
import { requireAuth } from "../auth/http";
import type { TradeService } from "../services/tradeService";
import { TradeError } from "../services/tradeUtils";

export interface TradesRouteDependencies {
  service: TradeService;
  verifier: JwtVerifier;
}

export function createTradesRouter(dependencies: TradesRouteDependencies): Router {
  const router = Router();
  const auth = requireAuth(dependencies.verifier);
  const service = dependencies.service;

  router.post("/trade/create", auth, asyncHandler(async (req, res) => {
    const trade = await service.create(res.locals.playerId as string, req.body, req.header("Idempotency-Key") ?? undefined);
    res.status(201).json({ ok: true, data: trade });
  }));

  router.post("/trade/accept", auth, asyncHandler(async (req, res) => {
    const tradeId = req.body?.tradeId ?? req.body?.id;
    const trade = await service.accept(tradeId, res.locals.playerId as string, req.header("Idempotency-Key") ?? undefined);
    res.json({ ok: true, data: trade });
  }));

  router.post("/trade/cancel", auth, asyncHandler(async (req, res) => {
    const tradeId = req.body?.tradeId ?? req.body?.id;
    const trade = await service.cancel(tradeId, res.locals.playerId as string, req.header("Idempotency-Key") ?? undefined);
    res.json({ ok: true, data: trade });
  }));

  const listHandler: RequestHandler = asyncHandler(async (req, res) => {
    const query = parseListQuery(req);
    const result = await service.list(query);
    res.json({ ok: true, data: result });
  });
  router.get("/trade", listHandler);
  router.get("/trade/list", listHandler);

  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof TradeError) {
      res.status(error.statusCode).json({
        ok: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    const pgCode = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
    if (pgCode === "23505") {
      res.status(409).json({
        ok: false,
        error: { code: "IDEMPOTENCY_CONFLICT", message: "Trade idempotency key conflict" },
      });
      return;
    }
    next(error);
  });
  return router;
}

function parseListQuery(req: Request): TradeListQuery {
  const status = typeof req.query.status === "string" ? req.query.status as TradeStatus | "ACTIVE" : undefined;
  const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
  return {
    status,
    makerId: typeof req.query.makerId === "string" ? req.query.makerId : undefined,
    takerId: typeof req.query.takerId === "string" ? req.query.takerId : undefined,
    limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
    cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
  };
}

function asyncHandler(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    void handler(req, res).catch(next);
  };
}
