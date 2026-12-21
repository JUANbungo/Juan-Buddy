import type { RequestHandler } from "express";
import type { JwtVerifier } from "./jwt";

export function requireAuth(verifier: JwtVerifier): RequestHandler {
  return async (req, res, next) => {
    try {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
      const identity = await verifier.verify(token);
      res.locals.playerId = identity.playerId;
      res.locals.nickname = identity.nickname;
      next();
    } catch {
      res.status(401).json({
        ok: false,
        error: { code: "UNAUTHENTICATED", message: "A valid bearer JWT is required" },
      });
    }
  };
}
