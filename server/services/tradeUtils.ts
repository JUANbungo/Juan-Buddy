import { createHash } from "node:crypto";
import type {
  CreateTradePayload,
  TradeErrorCode,
  TradeItemAmount,
  TradeListing,
  TradeStatus,
} from "../../shared/types";

export class TradeError extends Error {
  constructor(
    readonly code: TradeErrorCode,
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
    this.name = "TradeError";
  }
}

export interface NormalizedTradeInput {
  offeredPetId: string | null;
  requestedPetId: string | null;
  offeredItems: TradeItemAmount[];
  requestedItems: TradeItemAmount[];
  offeredGold: number;
  requestedGold: number;
}

export interface TradeRow {
  id: string;
  maker_id: string;
  taker_id: string | null;
  offered_pet_id: string | null;
  requested_pet_id: string | null;
  offered_items: TradeItemAmount[] | string;
  requested_items: TradeItemAmount[] | string;
  offered_gold: number | string;
  requested_gold: number | string;
  fee_rate: number | string;
  fee_amount: number | string;
  status: TradeStatus;
  create_idempotency_key: string | null;
  accept_idempotency_key: string | null;
  cancel_idempotency_key: string | null;
  create_payload_hash: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function calculateTradeFee(gold: number, feeRate: number): number {
  if (!Number.isSafeInteger(gold) || gold < 0) throw new TradeError("INVALID_TRADE", "Gold must be a non-negative integer", 400);
  if (!Number.isFinite(feeRate) || feeRate < 0.05 || feeRate > 0.10) {
    throw new TradeError("INVALID_TRADE", "Trade fee rate must be between 5% and 10%", 400);
  }
  return Math.ceil(gold * feeRate);
}

export function normalizeTradeInput(input: CreateTradePayload): NormalizedTradeInput {
  if (!input || typeof input !== "object") throw new TradeError("INVALID_TRADE", "Trade payload is required", 400);
  const offeredPetId = input.offeredPetId ?? null;
  const requestedPetId = input.requestedPetId ?? null;
  if (offeredPetId !== null && !isUuid(offeredPetId)) throw new TradeError("INVALID_TRADE", "Invalid offered pet id", 400);
  if (requestedPetId !== null && !isUuid(requestedPetId)) throw new TradeError("INVALID_TRADE", "Invalid requested pet id", 400);
  if (offeredPetId && offeredPetId === requestedPetId) {
    throw new TradeError("INVALID_TRADE", "A pet cannot be traded with itself", 400);
  }
  const offeredItems = normalizeItems(input.offeredItems, "offered");
  const requestedItems = normalizeItems(input.requestedItems, "requested");
  const offeredGold = normalizeGold(input.offeredGold, "offered");
  const requestedGold = normalizeGold(input.requestedGold, "requested");
  if (!offeredPetId && !requestedPetId && offeredItems.length === 0 && requestedItems.length === 0 && offeredGold === 0 && requestedGold === 0) {
    throw new TradeError("INVALID_TRADE", "Trade must include a pet, item, or gold", 400);
  }
  return { offeredPetId, requestedPetId, offeredItems, requestedItems, offeredGold, requestedGold };
}

export function hashTradeInput(input: NormalizedTradeInput): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function deterministicIds(ids: readonly string[]): string[] {
  return [...ids].sort();
}

export function validateIdempotencyKey(key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  if (!key.trim() || key.length > 200) throw new TradeError("INVALID_TRADE", "Idempotency-Key must be 1–200 characters", 400);
  return key;
}

export function mapTradeRow(row: TradeRow): TradeListing {
  return {
    id: row.id,
    makerId: row.maker_id,
    takerId: row.taker_id,
    offeredPetId: row.offered_pet_id,
    requestedPetId: row.requested_pet_id,
    offeredItems: parseItems(row.offered_items),
    requestedItems: parseItems(row.requested_items),
    offeredGold: Number(row.offered_gold),
    requestedGold: Number(row.requested_gold),
    feeRate: Number(row.fee_rate),
    feeAmount: Number(row.fee_amount),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
  };
}

function normalizeItems(value: TradeItemAmount[] | undefined, side: string): TradeItemAmount[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new TradeError("INVALID_TRADE", `Invalid ${side} items`, 400);
  const ids = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item.itemId !== "string" || !item.itemId.trim() || item.itemId.length > 128) {
      throw new TradeError("INVALID_TRADE", `Invalid ${side} item id`, 400);
    }
    const itemId = item.itemId.trim();
    if (ids.has(itemId)) throw new TradeError("INVALID_TRADE", `Duplicate ${side} item id`, 400);
    ids.add(itemId);
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > 1_000_000) {
      throw new TradeError("INVALID_TRADE", `Invalid ${side} item quantity`, 400);
    }
    return { itemId, quantity: item.quantity };
  }).sort((a, b) => a.itemId.localeCompare(b.itemId));
}

function normalizeGold(value: number | undefined, side: string): number {
  const gold = value ?? 0;
  if (!Number.isSafeInteger(gold) || gold < 0 || gold > 1_000_000_000_000_000) {
    throw new TradeError("INVALID_TRADE", `Invalid ${side} gold amount`, 400);
  }
  return gold;
}

function parseItems(value: TradeItemAmount[] | string): TradeItemAmount[] {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value) as TradeItemAmount[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
