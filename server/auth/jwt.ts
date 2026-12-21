import jwt, { type JwtPayload } from "jsonwebtoken";

export interface AuthenticatedPlayer {
  playerId: string;
  nickname: string;
}

export interface JwtVerifier {
  verify(token: string): Promise<AuthenticatedPlayer>;
}

export class AuthenticationError extends Error {
  readonly code = "UNAUTHENTICATED";

  constructor(message = "Invalid or missing authentication token") {
    super(message);
    this.name = "AuthenticationError";
  }
}

export class JsonWebTokenVerifier implements JwtVerifier {
  constructor(
    private readonly secret: string,
    private readonly issuer?: string,
    private readonly audience?: string,
  ) {
    if (secret.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  async verify(token: string): Promise<AuthenticatedPlayer> {
    if (!token) throw new AuthenticationError();
    try {
      const decoded = jwt.verify(token, this.secret, {
        algorithms: ["HS256"],
        issuer: this.issuer,
        audience: this.audience,
      });
      if (typeof decoded === "string") throw new AuthenticationError();
      const payload = decoded as JwtPayload & { playerId?: unknown; nickname?: unknown; name?: unknown };
      const playerId = typeof payload.playerId === "string" ? payload.playerId : payload.sub;
      const nickname = typeof payload.nickname === "string"
        ? payload.nickname
        : typeof payload.name === "string" ? payload.name : playerId;
      if (!playerId || !nickname || nickname.length > 32) throw new AuthenticationError();
      return { playerId, nickname };
    } catch (error) {
      if (error instanceof AuthenticationError) throw error;
      throw new AuthenticationError();
    }
  }
}

export function createJwtVerifierFromEnv(env: NodeJS.ProcessEnv = process.env): JwtVerifier {
  const secret = env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is required");
  return new JsonWebTokenVerifier(secret, env.JWT_ISSUER, env.JWT_AUDIENCE);
}
