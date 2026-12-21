import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import jwt from "jsonwebtoken";
import type { Pool } from "pg";
import {
  clampMovement,
  isPointInBounds,
  validatePortalTransition,
  WORLD_MAP_REGISTRY,
} from "../shared/worldMap";
import type { TradeRow } from "../server/services/tradeUtils";
import { calculateTradeFee, deterministicIds, normalizeTradeInput, TradeError } from "../server/services/tradeUtils";
import { ChatRateLimiter, isChatMessageValid, sanitizeChatText } from "../server/rooms/chatRateLimiter";
import { ActiveSessionRegistry } from "../server/rooms/sessionRegistry";
import { ParkLobbyRoom } from "../server/rooms/ParkLobbyRoom";
import { AuthenticationError, JsonWebTokenVerifier } from "../server/auth/jwt";
import { PgTransactionRunner, type DbClient, type TransactionRunner } from "../server/db/pool";
import { TradeService } from "../server/services/tradeService";
import { computeServerGold } from "../server/services/tradePricing";
import { resolvePetVisualState } from "../server/rooms/petProvider";
import { TradeApiClient } from "../src/api/client";
import { projectZoneMinimap } from "../src/ui/minimapProjection";

const MAKER = "00000000-0000-4000-8000-000000000002";
const TAKER = "00000000-0000-4000-8000-000000000001";
const PET = "00000000-0000-4000-8000-000000000003";
const TRADE = "00000000-0000-4000-8000-000000000004";

test("world registry contains all zones and valid portal spawns", () => {
  assert.deepEqual(Object.keys(WORLD_MAP_REGISTRY).sort(), ["battle_arena", "explore_asia", "farm", "home", "park", "trading_post"].sort());
  for (const zone of Object.values(WORLD_MAP_REGISTRY)) {
    assert.ok(isPointInBounds(zone.defaultSpawn, zone.walkBounds), `${zone.id} default spawn`);
    assert.ok(isPointInBounds(zone.returnHomePortal.spawn, WORLD_MAP_REGISTRY.home.walkBounds), `${zone.id} return spawn`);
    for (const portal of zone.portals) {
      const target = WORLD_MAP_REGISTRY[portal.targetZone];
      assert.ok(isPointInBounds(portal.spawn, target.walkBounds), `${portal.id} target spawn`);
    }
  }
});

test("movement is clamped to bounds and server speed", () => {
  const result = clampMovement("park", { x: 120, y: 350 }, { x: 1200, y: 650 }, 1);
  assert.equal(result.allowed, true);
  assert.ok(Math.hypot(result.position.x - 120, result.position.y - 350) <= 190.0001);
  assert.ok(isPointInBounds(result.position, WORLD_MAP_REGISTRY.park.walkBounds));
  const bounded = clampMovement("park", { x: 120, y: 350 }, { x: -500, y: -500 }, 10);
  assert.ok(isPointInBounds(bounded.position, WORLD_MAP_REGISTRY.park.walkBounds));
});

test("portal validation enforces range and pet gates", () => {
  const gate = { isSleeping: false, isSick: false, isNeglected: false };
  assert.equal(validatePortalTransition("park", "park_to_home", { x: 80, y: 350 }, gate).allowed, true);
  assert.equal(validatePortalTransition("park", "park_to_home", { x: 500, y: 350 }, gate).reason, "OUT_OF_TRIGGER_RANGE");
  assert.equal(validatePortalTransition("park", "park_to_arena", { x: 780, y: 240 }, { ...gate, isSick: true }).reason, "PET_CRITICAL_SICK");
  assert.equal(validatePortalTransition("park", "park_to_trading_post", { x: 950, y: 240 }, { ...gate, isNeglected: true }).reason, "PET_NEGLECTED");
});

test("chat limiter allows five messages then rate limits and mutes spam", () => {
  let now = 0;
  const limiter = new ChatRateLimiter({ now: () => now });
  for (let i = 0; i < 5; i += 1) assert.equal(limiter.check("player").allowed, true);
  assert.equal(limiter.check("player").allowed, false);
  assert.equal(limiter.check("player").allowed, false);
  assert.equal(limiter.check("player").mutedUntil > now, true);
  assert.equal(limiter.check("player").allowed, false);
  now += 30_001;
  assert.equal(limiter.check("player").allowed, true);
  assert.equal(isChatMessageValid("x".repeat(161)), false);
  assert.equal(sanitizeChatText("hello https://example.com puta"), "hello *");
});

test("JWT verifier accepts valid HS256 tokens and rejects invalid tokens", async () => {
  const secret = "a".repeat(32);
  const verifier = new JsonWebTokenVerifier(secret, "juan-buddy-test");
  const token = jwt.sign({ sub: "player-1", nickname: "Buddy" }, secret, { algorithm: "HS256", issuer: "juan-buddy-test" });
  assert.deepEqual(await verifier.verify(token), { playerId: "player-1", nickname: "Buddy" });
  await assert.rejects(verifier.verify("not-a-token"), AuthenticationError);
});

test("session registry rejects duplicate active sessions", () => {
  const sessions = new ActiveSessionRegistry();
  assert.equal(sessions.tryAcquire("player", "session-a"), true);
  assert.equal(sessions.tryAcquire("player", "session-b"), false);
  sessions.release("player", "session-a");
  assert.equal(sessions.tryAcquire("player", "session-b"), true);
});

test("trade fee is deterministic and input normalization is stable", () => {
  assert.equal(calculateTradeFee(100, 0.05), 5);
  assert.equal(calculateTradeFee(101, 0.05), 6);
  assert.equal(calculateTradeFee(100, 0.10), 10);
  assert.throws(() => calculateTradeFee(100, 0.2), TradeError);
  const input = normalizeTradeInput({ offeredGold: 10, requestedGold: 20, offeredItems: [{ itemId: "berry", quantity: 2 }] });
  assert.deepEqual(deterministicIds([MAKER, TAKER]), [TAKER, MAKER]);
  assert.equal(input.offeredItems[0].itemId, "berry");
});

test("server pricing computes gold balancing without client prices", () => {
  assert.deepEqual(computeServerGold(100, 40), { offeredGold: 0, requestedGold: 60 });
  assert.deepEqual(computeServerGold(40, 100), { offeredGold: 60, requestedGold: 0 });
  assert.deepEqual(computeServerGold(100, 100), { offeredGold: 0, requestedGold: 0 });
});

test("pet visual states drive trade eligibility states", () => {
  const base = { species_id: "kala", is_sleeping: false, health: 100, hunger: 100, cleanliness: 100, mood: 100, sick_since: null };
  assert.equal(resolvePetVisualState(base), "THRIVING");
  assert.equal(resolvePetVisualState({ ...base, health: 20 }), "CRITICAL_SICK");
  assert.equal(resolvePetVisualState({ ...base, hunger: 20 }), "NEGLECTED");
  assert.equal(resolvePetVisualState({ ...base, is_sleeping: true }), "SLEEPING");
});

test("park room joins with server-fetched pet state", async () => {
  const room = new ParkLobbyRoom({
    verifier: { verify: async () => ({ playerId: TAKER, nickname: "Buddy" }) },
    petProvider: { getActivePet: async () => ({ speciesId: "kala", visualState: "THRIVING" }) },
    sessions: new ActiveSessionRegistry(),
  });
  room.onCreate();
  const client = {
    sessionId: "session-a",
    send: () => undefined,
    leave: () => undefined,
  } as any;
  await room.onJoin(client, { token: "token" });
  assert.equal(room.state.players.size, 1);
  assert.equal(room.state.players.get(TAKER)?.petVisualState, "THRIVING");
  room.onDispose();
});

test("SQL migrations include escrow decay freeze and trade structures", () => {
  const core = readFileSync(new URL("../server/db/001_phase1_core.sql", import.meta.url), "utf8");
  const phase3 = readFileSync(new URL("../server/db/002_phase3_trades.sql", import.meta.url), "utf8");
  assert.ok(core.includes("v_pet.locked_in_trade_id IS NOT NULL"));
  assert.ok(phase3.includes("CREATE TABLE IF NOT EXISTS trades"));
  assert.ok(phase3.includes("idx_trades_active_listings"));
  assert.ok(phase3.includes("trade_fee_config"));
});

test("transaction runner commits and rolls back", async () => {
  const queries: string[] = [];
  const client = {
    query: async (text: string) => {
      queries.push(text);
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = { connect: async () => client } as unknown as Pool;
  const runner = new PgTransactionRunner(pool);
  await runner.run(async () => undefined);
  assert.deepEqual(queries, ["BEGIN", "COMMIT"]);
  queries.length = 0;
  await assert.rejects(runner.run(async () => {
    throw new Error("rollback");
  }));
  assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
});

test("trade accept transfers gold atomically with sorted player locks and fee burn", async () => {
  const playerLocks: string[] = [];
  const balanceUpdates: Array<{ id: string; gold: number }> = [];
  const ledger: Array<{ type: string; amount: number }> = [];
  const openTrade = makeTradeRow();
  const client = {
    query: async (text: string, values: any[] = []) => {
      if (text.includes("SELECT * FROM trades WHERE id = $1 FOR UPDATE")) return result([openTrade]);
      if (text.includes("SELECT id, nickname, gold, created_at FROM players")) {
        const id = values[0] as string;
        playerLocks.push(id);
        return result([id === MAKER
          ? { id, nickname: "Maker", gold: 100, created_at: new Date(0) }
          : { id, nickname: "Taker", gold: 1000, created_at: new Date(0) }]);
      }
      if (text.includes("UPDATE players SET gold")) {
        balanceUpdates.push({ id: values[0], gold: values[1] });
        return result([]);
      }
      if (text.includes("INSERT INTO economy_ledger")) {
        ledger.push({ type: values[2], amount: values[3] });
        return result([]);
      }
      if (text.includes("UPDATE trades SET status = 'COMPLETED'")) return result([]);
      if (text.includes("SELECT * FROM trades WHERE id = $1")) return result([{ ...openTrade, status: "COMPLETED", taker_id: TAKER, fee_amount: 25, completed_at: new Date() }]);
      throw new Error(`Unexpected SQL: ${text}`);
    },
  } as unknown as DbClient;
  const runner: TransactionRunner = { run: <T>(work: (client: DbClient) => Promise<T>) => work(client) };
  const service = new TradeService(runner);
  const completed = await service.accept(TRADE, TAKER, "accept-key");
  assert.equal(completed.status, "COMPLETED");
  assert.deepEqual(playerLocks, [TAKER, MAKER]);
  assert.deepEqual(balanceUpdates, [{ id: MAKER, gold: 500 }, { id: TAKER, gold: 575 }]);
  assert.ok(ledger.some((entry) => entry.type === "TRADE_FEE_BURN" && entry.amount === -25));
});

test("trade creation rejects sick pets", async () => {
  const client = {
    query: async (text: string, values: any[] = []) => {
      if (text.includes("SELECT fee_rate FROM trade_fee_config")) return result([{ fee_rate: 0.05 }]);
      if (text.includes("SELECT id, nickname, gold, created_at FROM players")) return result([{ id: MAKER, nickname: "Maker", gold: 100, created_at: new Date(0) }]);
      if (text.includes("SELECT pet_id, owner_id, bond")) return result([{
        pet_id: PET,
        owner_id: MAKER,
        bond: 50,
        locked_in_trade_id: null,
        is_sleeping: false,
        health: 20,
        hunger: 100,
        cleanliness: 100,
        mood: 100,
        sick_since: null,
      }]);
      throw new Error(`Unexpected SQL: ${text} ${values.join(",")}`);
    },
  } as unknown as DbClient;
  const runner: TransactionRunner = { run: <T>(work: (client: DbClient) => Promise<T>) => work(client) };
  const service = new TradeService(runner);
  await assert.rejects(service.create(MAKER, { offeredPetId: PET }), (error) => error instanceof TradeError && error.code === "PET_NOT_TRADEABLE");
});

test("trade creation ignores client gold and uses server prices", async () => {
  let insertedGold: number[] = [];
  const client = {
    query: async (text: string, values: any[] = []) => {
      if (text.includes("SELECT fee_rate FROM trade_fee_config")) return result([{ fee_rate: 0.05 }]);
      if (text.includes("SELECT id, nickname, gold, created_at FROM players")) return result([{ id: MAKER, nickname: "Maker", gold: 1000, created_at: new Date(0) }]);
      if (text.includes("SELECT pet_id, owner_id, bond")) return result([{
        pet_id: PET, owner_id: MAKER, bond: 50, locked_in_trade_id: null, is_sleeping: false,
        health: 100, hunger: 100, cleanliness: 100, mood: 100, sick_since: null,
      }]);
      if (text.includes("INSERT INTO trades")) {
        insertedGold = [Number(values[6]), Number(values[7])];
        return result([]);
      }
      if (text.includes("UPDATE pets SET locked_in_trade_id")) return result([]);
      if (text.includes("INSERT INTO economy_ledger")) return result([]);
      if (text.includes("SELECT * FROM trades WHERE id = $1")) return result([{ ...makeTradeRow(), id: values[0], offered_pet_id: PET, offered_gold: 0, requested_gold: 100 }]);
      throw new Error(`Unexpected SQL: ${text}`);
    },
  } as unknown as DbClient;
  const runner: TransactionRunner = { run: <T>(work: (client: DbClient) => Promise<T>) => work(client) };
  const service = new TradeService(runner, {
    pricing: { pricePet: async () => 100, priceItems: async () => 0 },
  });
  await service.create(MAKER, { offeredPetId: PET, offeredGold: 999999, requestedGold: 999999 });
  assert.deepEqual(insertedGold, [0, 100]);
});

test("trade API client sends idempotency/auth headers and maps conflicts", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const errors: string[] = [];
  const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return {
      ok: false,
      status: 409,
      json: async () => ({ ok: false, error: { code: "TRADE_ALREADY_TAKEN", message: "Already taken" } }),
    } as Response;
  }) as typeof fetch;
  const client = new TradeApiClient({
    baseUrl: "https://game.test",
    fetch: fetchMock,
    tokenProvider: () => "token",
    onError: (error) => errors.push(error.code),
    idempotencyKey: () => "generated-key",
  });
  const response = await client.createTrade({ offeredGold: 10 });
  assert.equal(response.ok, false);
  assert.equal(response.error, "TRADE_ALREADY_TAKEN");
  assert.deepEqual(errors, ["TRADE_ALREADY_TAKEN"]);
  assert.equal(calls[0].url, "https://game.test/trade/create");
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers["Idempotency-Key"], "generated-key");
  assert.equal(headers.Authorization, "Bearer token");
});

test("minimap projection preserves aspect ratio and portal locks", () => {
  const frame = projectZoneMinimap("park", { width: 320, height: 180, padding: 0 }, [
    { id: "self", pos: { x: 120, y: 350 }, isSelf: true, petState: "THRIVING" },
  ], new Set(["park_to_home"]));
  assert.equal(frame.scaleX, frame.scaleY);
  assert.equal(frame.portals.find((portal) => portal.id === "park_to_home")?.locked, true);
  assert.equal(frame.portals.find((portal) => portal.id === "park_to_home")?.isReturnHome, true);
  assert.equal(frame.players[0].petState, "THRIVING");
});

function result<T>(rows: T[]): { rows: T[]; rowCount: number } {
  return { rows, rowCount: rows.length };
}

function makeTradeRow(): TradeRow {
  return {
    id: TRADE,
    maker_id: MAKER,
    taker_id: null,
    offered_pet_id: null,
    requested_pet_id: null,
    offered_items: [],
    requested_items: [],
    offered_gold: 100,
    requested_gold: 500,
    fee_rate: 0.05,
    fee_amount: 0,
    status: "OPEN",
    create_idempotency_key: null,
    accept_idempotency_key: null,
    cancel_idempotency_key: null,
    create_payload_hash: null,
    created_at: new Date(0),
    updated_at: new Date(0),
    completed_at: null,
  };
}
