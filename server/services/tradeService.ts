import { randomUUID } from "node:crypto";
import type {
  CreateTradePayload,
  TradeErrorCode,
  TradeItemAmount,
  TradeListQuery,
  TradeListResult,
  TradeListing,
} from "../../shared/types";
import type { DbClient, TransactionRunner } from "../db/pool";
import { computeServerGold, PostgresTradePricingProvider, type TradePricingProvider } from "./tradePricing";
import {
  calculateTradeFee,
  deterministicIds,
  hashTradeInput,
  isUuid,
  mapTradeRow,
  normalizeTradeInput,
  validateIdempotencyKey,
  TradeError,
  type NormalizedTradeInput,
  type TradeRow,
} from "./tradeUtils";

interface PlayerRow {
  id: string;
  nickname: string;
  gold: number | string;
  created_at: Date | string;
}

interface PetRow {
  pet_id: string;
  owner_id: string;
  bond: number;
  locked_in_trade_id: string | null;
  is_sleeping: boolean;
  health: number;
  hunger: number;
  cleanliness: number;
  mood: number;
  sick_since: Date | string | null;
}

interface ItemRow {
  player_id: string;
  item_id: string;
  quantity: number;
  locked_in_trade_id: string | null;
}

export interface TradeServiceOptions {
  feeRate?: number;
  minAccountAgeDays?: number;
  minBond?: number;
  pricing?: TradePricingProvider;
}

interface ItemLockRequest {
  playerId: string;
  itemId: string;
  quantity: number;
  side: "offered" | "requested";
}

export class TradeService {
  private readonly pricing: TradePricingProvider;

  constructor(
    private readonly runner: TransactionRunner,
    private readonly options: TradeServiceOptions = {},
  ) {
    this.pricing = options.pricing ?? new PostgresTradePricingProvider();
  }

  async create(makerId: string, input: CreateTradePayload, idempotencyKey?: string): Promise<TradeListing> {
    if (!isUuid(makerId)) throw new TradeError("INVALID_TRADE", "Invalid maker id", 400);
    idempotencyKey = validateIdempotencyKey(idempotencyKey);
    const normalized = normalizeTradeInput({ ...input, offeredGold: 0, requestedGold: 0 });
    const payloadHash = hashTradeInput(normalized);
    return this.runner.run(async (tx) => {
      if (idempotencyKey) {
        const existing = await tx.query<TradeRow>(
          "SELECT * FROM trades WHERE maker_id = $1 AND create_idempotency_key = $2 FOR UPDATE",
          [makerId, idempotencyKey],
        );
        const row = existing.rows[0];
        if (row) {
          if (row.create_payload_hash !== payloadHash) {
            throw new TradeError("IDEMPOTENCY_CONFLICT", "Idempotency key was used with a different payload");
          }
          return mapTradeRow(row);
        }
      }
      const feeRate = await this.getFeeRate(tx);
      const maker = await this.lockPlayer(tx, makerId);
      const offeredPet = normalized.offeredPetId
        ? await this.lockPet(tx, normalized.offeredPetId, makerId)
        : null;
      this.checkAntiBotGate(maker, offeredPet);
      if (offeredPet && offeredPet.locked_in_trade_id !== null) {
        throw new TradeError("PET_ALREADY_LISTED", "Offered pet is already locked in another trade");
      }
      if (offeredPet) this.assertTradeablePet(offeredPet);
      const makerGold = Number(maker.gold);
      const itemRequests = normalized.offeredItems.map((item) => ({
        playerId: makerId,
        itemId: item.itemId,
        quantity: item.quantity,
        side: "offered" as const,
      }));
      await this.lockItems(tx, itemRequests, null, makerId);
      const serverGold = await this.priceTrade(tx, normalized);
      if (makerGold < serverGold.offeredGold) throw new TradeError("INSUFFICIENT_GOLD", "Maker has insufficient gold");
      const tradeId = randomUUID();
      await tx.query(
        `INSERT INTO trades (
          id, maker_id, offered_pet_id, requested_pet_id, offered_items, requested_items,
          offered_gold, requested_gold, fee_rate, status, create_idempotency_key, create_payload_hash
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, 'OPEN', $10, $11)`,
        [
          tradeId,
          makerId,
          normalized.offeredPetId,
          normalized.requestedPetId,
          JSON.stringify(normalized.offeredItems),
          JSON.stringify(normalized.requestedItems),
          serverGold.offeredGold,
          serverGold.requestedGold,
          feeRate,
          idempotencyKey ?? null,
          payloadHash,
        ],
      );
      if (offeredPet) {
        await tx.query("UPDATE pets SET locked_in_trade_id = $2, version = version + 1 WHERE pet_id = $1", [offeredPet.pet_id, tradeId]);
      }
      for (const item of normalized.offeredItems) {
        await tx.query(
          "UPDATE inventory_items SET locked_in_trade_id = $3, updated_at = NOW() WHERE player_id = $1 AND item_id = $2",
          [makerId, item.itemId, tradeId],
        );
      }
      await this.insertLedger(tx, makerId, tradeId, "TRADE_ESCROW_LOCK", 0, makerGold, {
        offeredPetId: normalized.offeredPetId,
        offeredItems: normalized.offeredItems,
      });
      const inserted = await tx.query<TradeRow>("SELECT * FROM trades WHERE id = $1", [tradeId]);
      return mapTradeRow(inserted.rows[0]);
    });
  }

  async accept(tradeId: string, takerId: string, idempotencyKey?: string): Promise<TradeListing> {
    if (!isUuid(tradeId) || !isUuid(takerId)) throw new TradeError("INVALID_TRADE", "Invalid trade or taker id", 400);
    idempotencyKey = validateIdempotencyKey(idempotencyKey);
    return this.runner.run(async (tx) => {
      const tradeResult = await tx.query<TradeRow>("SELECT * FROM trades WHERE id = $1 FOR UPDATE", [tradeId]);
      const trade = tradeResult.rows[0];
      if (!trade) throw new TradeError("TRADE_NOT_FOUND", "Trade not found", 404);
      if (trade.status === "COMPLETED") {
        if (idempotencyKey && trade.accept_idempotency_key === idempotencyKey) return mapTradeRow(trade);
        if (idempotencyKey) throw new TradeError("IDEMPOTENCY_CONFLICT", "Trade was already completed with a different idempotency key");
        throw new TradeError("TRADE_ALREADY_TAKEN", "Trade was already taken");
      }
      if (trade.status !== "OPEN") throw new TradeError("TRADE_NOT_OPEN", "Trade is not open");
      const makerId = trade.maker_id;
      if (makerId === takerId) throw new TradeError("TRADE_FORBIDDEN", "Maker cannot accept their own trade", 403);
      const players = await this.lockPlayers(tx, deterministicIds([makerId, takerId]));
      const maker = players.get(makerId);
      const taker = players.get(takerId);
      if (!maker || !taker) throw new TradeError("PLAYER_NOT_FOUND", "Trade participant not found", 404);
      const { offeredPet, requestedPet } = await this.lockTradePets(tx, trade, makerId, takerId);
      if (offeredPet && offeredPet.locked_in_trade_id !== tradeId) {
        throw new TradeError("PET_ALREADY_LISTED", "Offered pet escrow lock is invalid");
      }
      if (requestedPet && requestedPet.locked_in_trade_id !== null) {
        throw new TradeError("TRADE_ALREADY_TAKEN", "Requested pet is already locked");
      }
      if (offeredPet) this.assertTradeablePet(offeredPet);
      if (requestedPet) this.assertTradeablePet(requestedPet);
      const offeredItems = this.rowsItems(trade.offered_items);
      const requestedItems = this.rowsItems(trade.requested_items);
      const itemRequests: ItemLockRequest[] = [
        ...offeredItems.map((item) => ({ playerId: makerId, itemId: item.itemId, quantity: item.quantity, side: "offered" as const })),
        ...requestedItems.map((item) => ({ playerId: takerId, itemId: item.itemId, quantity: item.quantity, side: "requested" as const })),
      ].sort((a, b) => `${a.playerId}:${a.itemId}`.localeCompare(`${b.playerId}:${b.itemId}`));
      await this.lockItems(tx, itemRequests, tradeId, makerId, takerId);
      const feeAmount = calculateTradeFee(Number(trade.requested_gold), Number(trade.fee_rate));
      const makerGold = Number(maker.gold);
      const takerGold = Number(taker.gold);
      const offeredGold = Number(trade.offered_gold);
      const requestedGold = Number(trade.requested_gold);
      if (makerGold < offeredGold || takerGold < requestedGold + feeAmount) {
        throw new TradeError("INSUFFICIENT_GOLD", "A participant has insufficient gold");
      }
      const makerBalance = makerGold + requestedGold - offeredGold;
      const takerBalance = takerGold - requestedGold - feeAmount + offeredGold;
      if (makerBalance < 0 || takerBalance < 0) throw new TradeError("INSUFFICIENT_GOLD", "Trade would create a negative balance");
      await tx.query("UPDATE players SET gold = $2, updated_at = NOW() WHERE id = $1", [makerId, makerBalance]);
      await tx.query("UPDATE players SET gold = $2, updated_at = NOW() WHERE id = $1", [takerId, takerBalance]);
      if (offeredPet) await tx.query("UPDATE pets SET owner_id = $2, locked_in_trade_id = NULL, version = version + 1 WHERE pet_id = $1", [offeredPet.pet_id, takerId]);
      if (requestedPet) await tx.query("UPDATE pets SET owner_id = $2, locked_in_trade_id = NULL, version = version + 1 WHERE pet_id = $1", [requestedPet.pet_id, makerId]);
      await this.transferItems(tx, makerId, takerId, offeredItems, requestedItems);
      await this.insertLedger(tx, makerId, tradeId, "TRADE_MAKER_DEBIT", -offeredGold, makerGold - offeredGold, { side: "maker" });
      await this.insertLedger(tx, makerId, tradeId, "TRADE_MAKER_CREDIT", requestedGold, makerBalance, { side: "maker" });
      await this.insertLedger(tx, takerId, tradeId, "TRADE_TAKER_DEBIT", -(requestedGold + feeAmount), takerGold - requestedGold - feeAmount, { side: "taker" });
      await this.insertLedger(tx, takerId, tradeId, "TRADE_TAKER_CREDIT", offeredGold, takerBalance, { side: "taker" });
      if (feeAmount > 0) {
        await this.insertLedger(tx, takerId, tradeId, "TRADE_FEE_BURN", -feeAmount, takerGold - requestedGold - feeAmount, { feeRate: Number(trade.fee_rate) });
      }
      await tx.query(
        `UPDATE trades SET status = 'COMPLETED', taker_id = $2, accept_idempotency_key = $3,
         fee_amount = $4, completed_at = NOW(), updated_at = NOW(), version = version + 1 WHERE id = $1`,
        [tradeId, takerId, idempotencyKey ?? null, feeAmount],
      );
      const completed = await tx.query<TradeRow>("SELECT * FROM trades WHERE id = $1", [tradeId]);
      return mapTradeRow(completed.rows[0]);
    });
  }

  async cancel(tradeId: string, makerId: string, idempotencyKey?: string): Promise<TradeListing> {
    if (!isUuid(tradeId) || !isUuid(makerId)) throw new TradeError("INVALID_TRADE", "Invalid trade or maker id", 400);
    idempotencyKey = validateIdempotencyKey(idempotencyKey);
    return this.runner.run(async (tx) => {
      const result = await tx.query<TradeRow>("SELECT * FROM trades WHERE id = $1 FOR UPDATE", [tradeId]);
      const trade = result.rows[0];
      if (!trade) throw new TradeError("TRADE_NOT_FOUND", "Trade not found", 404);
      if (trade.status === "CANCELLED") {
        if (idempotencyKey && trade.cancel_idempotency_key === idempotencyKey) return mapTradeRow(trade);
        throw new TradeError("IDEMPOTENCY_CONFLICT", "Trade was already cancelled");
      }
      if (trade.status !== "OPEN") throw new TradeError("TRADE_NOT_OPEN", "Trade is not open");
      if (trade.maker_id !== makerId) throw new TradeError("TRADE_FORBIDDEN", "Only the maker can cancel this trade", 403);
      if (trade.offered_pet_id) await this.lockPet(tx, trade.offered_pet_id, makerId);
      const offeredItems = this.rowsItems(trade.offered_items);
      await this.lockItems(
        tx,
        offeredItems.map((item) => ({ playerId: makerId, itemId: item.itemId, quantity: item.quantity, side: "offered" as const })),
        tradeId,
        makerId,
      );
      if (trade.offered_pet_id) {
        await tx.query("UPDATE pets SET locked_in_trade_id = NULL, version = version + 1 WHERE pet_id = $1 AND locked_in_trade_id = $2", [trade.offered_pet_id, tradeId]);
      }
      for (const item of offeredItems) {
        await tx.query("UPDATE inventory_items SET locked_in_trade_id = NULL, updated_at = NOW() WHERE player_id = $1 AND item_id = $2", [makerId, item.itemId]);
      }
      await tx.query(
        "UPDATE trades SET status = 'CANCELLED', cancel_idempotency_key = $2, updated_at = NOW(), version = version + 1 WHERE id = $1",
        [tradeId, idempotencyKey ?? null],
      );
      await this.insertLedger(tx, makerId, tradeId, "TRADE_CANCELLED", 0, null, {});
      const cancelled = await tx.query<TradeRow>("SELECT * FROM trades WHERE id = $1", [tradeId]);
      return mapTradeRow(cancelled.rows[0]);
    });
  }

  async list(query: TradeListQuery = {}): Promise<TradeListResult> {
    return this.runner.run(async (tx) => {
      const conditions: string[] = [];
      const values: any[] = [];
      const status = query.status === undefined || query.status === "ACTIVE" ? "OPEN" : query.status;
      if (status) {
        values.push(status);
        conditions.push(`status = $${values.length}`);
      }
      if (query.makerId) {
        values.push(query.makerId);
        conditions.push(`maker_id = $${values.length}`);
      }
      if (query.takerId) {
        values.push(query.takerId);
        conditions.push(`taker_id = $${values.length}`);
      }
      if (query.cursor) {
        if (!isUuid(query.cursor)) throw new TradeError("INVALID_TRADE", "Invalid cursor", 400);
        const cursor = await tx.query<Pick<TradeRow, "created_at">>("SELECT created_at FROM trades WHERE id = $1", [query.cursor]);
        if (!cursor.rows[0]) throw new TradeError("TRADE_NOT_FOUND", "Cursor trade not found", 404);
        values.push(cursor.rows[0].created_at, query.cursor);
        conditions.push(`(created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`);
      }
      const limit = Math.max(1, Math.min(100, Math.floor(query.limit ?? 50)));
      values.push(limit + 1);
      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const result = await tx.query<TradeRow>(
        `SELECT * FROM trades ${where} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
        values,
      );
      const hasMore = result.rows.length > limit;
      const rows = result.rows.slice(0, limit);
      return {
        items: rows.map(mapTradeRow),
        nextCursor: hasMore && rows.length ? rows[rows.length - 1].id : null,
      };
    });
  }

  private async priceTrade(tx: DbClient, input: NormalizedTradeInput): Promise<{ offeredGold: number; requestedGold: number }> {
    const offeredPetValue = input.offeredPetId ? await this.pricing.pricePet(tx, input.offeredPetId) : 0;
    const requestedPetValue = input.requestedPetId ? await this.pricing.pricePet(tx, input.requestedPetId) : 0;
    const offeredItemsValue = await this.pricing.priceItems(tx, input.offeredItems);
    const requestedItemsValue = await this.pricing.priceItems(tx, input.requestedItems);
    return computeServerGold(offeredPetValue + offeredItemsValue, requestedPetValue + requestedItemsValue);
  }

  private async getFeeRate(tx: DbClient): Promise<number> {
    if (this.options.feeRate !== undefined) {
      calculateTradeFee(0, this.options.feeRate);
      return this.options.feeRate;
    }
    const result = await tx.query<{ fee_rate: number | string }>("SELECT fee_rate FROM trade_fee_config WHERE id = 1 FOR UPDATE");
    const rate = result.rows[0] ? Number(result.rows[0].fee_rate) : 0.05;
    calculateTradeFee(0, rate);
    return rate;
  }

  private async lockPlayer(tx: DbClient, playerId: string): Promise<PlayerRow> {
    const result = await tx.query<PlayerRow>("SELECT id, nickname, gold, created_at FROM players WHERE id = $1 FOR UPDATE", [playerId]);
    const player = result.rows[0];
    if (!player) throw new TradeError("PLAYER_NOT_FOUND", "Player not found", 404);
    return player;
  }

  private async lockPlayers(tx: DbClient, playerIds: string[]): Promise<Map<string, PlayerRow>> {
    const players = new Map<string, PlayerRow>();
    for (const playerId of playerIds) players.set(playerId, await this.lockPlayer(tx, playerId));
    return players;
  }

  private async lockPet(tx: DbClient, petId: string, ownerId: string): Promise<PetRow> {
    if (!isUuid(petId)) throw new TradeError("INVALID_TRADE", "Invalid pet id", 400);
    const result = await tx.query<PetRow>(
      "SELECT pet_id, owner_id, bond, locked_in_trade_id, is_sleeping, health, hunger, cleanliness, mood, sick_since FROM pets WHERE pet_id = $1 FOR UPDATE",
      [petId],
    );
    const pet = result.rows[0];
    if (!pet) throw new TradeError("PET_NOT_FOUND", "Pet not found", 404);
    if (pet.owner_id !== ownerId) throw new TradeError("PET_NOT_OWNED", "Pet is not owned by this player", 403);
    return pet;
  }

  private async lockTradePets(
    tx: DbClient,
    trade: TradeRow,
    makerId: string,
    takerId: string,
  ): Promise<{ offeredPet: PetRow | null; requestedPet: PetRow | null }> {
    const requests = [
      { petId: trade.offered_pet_id, ownerId: makerId, side: "offered" as const },
      { petId: trade.requested_pet_id, ownerId: takerId, side: "requested" as const },
    ].filter((request): request is { petId: string; ownerId: string; side: "offered" | "requested" } => Boolean(request.petId))
      .sort((a, b) => a.petId.localeCompare(b.petId));
    const pets = new Map<string, PetRow>();
    for (const request of requests) pets.set(request.petId, await this.lockPet(tx, request.petId, request.ownerId));
    return {
      offeredPet: trade.offered_pet_id ? pets.get(trade.offered_pet_id) ?? null : null,
      requestedPet: trade.requested_pet_id ? pets.get(trade.requested_pet_id) ?? null : null,
    };
  }

  private async lockItems(
    tx: DbClient,
    requests: ItemLockRequest[],
    tradeId: string | null,
    makerId: string,
    takerId?: string,
  ): Promise<void> {
    const sorted = [...requests].sort((a, b) => `${a.playerId}:${a.itemId}`.localeCompare(`${b.playerId}:${b.itemId}`));
    for (const request of sorted) {
      const result = await tx.query<ItemRow>(
        "SELECT player_id, item_id, quantity, locked_in_trade_id FROM inventory_items WHERE player_id = $1 AND item_id = $2 FOR UPDATE",
        [request.playerId, request.itemId],
      );
      const item = result.rows[0];
      if (!item || item.quantity < request.quantity) throw new TradeError("INSUFFICIENT_ITEMS", "Insufficient item quantity");
      if (tradeId === null) {
        if (item.locked_in_trade_id !== null) throw new TradeError("ITEM_ALREADY_LISTED", "Item is already locked in another trade");
      } else if (request.side === "offered" && request.playerId === makerId) {
        if (item.locked_in_trade_id !== tradeId) throw new TradeError("ITEM_ALREADY_LISTED", "Offered item escrow lock is invalid");
      } else {
        if (item.locked_in_trade_id !== null) throw new TradeError("TRADE_ALREADY_TAKEN", "Requested item is already locked");
      }
    }
    if (tradeId !== null && takerId) {
      for (const request of sorted) {
        if (request.side === "requested" && request.playerId === takerId) {
          await tx.query("UPDATE inventory_items SET locked_in_trade_id = $3 WHERE player_id = $1 AND item_id = $2", [request.playerId, request.itemId, tradeId]);
        }
      }
    }
  }

  private async transferItems(
    tx: DbClient,
    makerId: string,
    takerId: string,
    offeredItems: TradeItemAmount[],
    requestedItems: TradeItemAmount[],
  ): Promise<void> {
    for (const item of offeredItems) await this.decrementItem(tx, makerId, item.itemId, item.quantity);
    for (const item of requestedItems) await this.decrementItem(tx, takerId, item.itemId, item.quantity);
    for (const item of requestedItems) await this.incrementItem(tx, makerId, item.itemId, item.quantity);
    for (const item of offeredItems) await this.incrementItem(tx, takerId, item.itemId, item.quantity);
    for (const item of offeredItems) await this.clearItemLock(tx, makerId, item.itemId);
    for (const item of requestedItems) await this.clearItemLock(tx, takerId, item.itemId);
  }

  private async decrementItem(tx: DbClient, playerId: string, itemId: string, quantity: number): Promise<void> {
    const updated = await tx.query(
      "UPDATE inventory_items SET quantity = quantity - $3, updated_at = NOW() WHERE player_id = $1 AND item_id = $2 AND quantity > $3",
      [playerId, itemId, quantity],
    );
    if (updated.rowCount === 1) return;
    const deleted = await tx.query(
      "DELETE FROM inventory_items WHERE player_id = $1 AND item_id = $2 AND quantity = $3",
      [playerId, itemId, quantity],
    );
    if (deleted.rowCount !== 1) throw new TradeError("INSUFFICIENT_ITEMS", "Insufficient item quantity");
  }

  private async incrementItem(tx: DbClient, playerId: string, itemId: string, quantity: number): Promise<void> {
    await tx.query(
      `INSERT INTO inventory_items (player_id, item_id, quantity, updated_at) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (player_id, item_id) DO UPDATE SET quantity = inventory_items.quantity + EXCLUDED.quantity, updated_at = NOW()`,
      [playerId, itemId, quantity],
    );
  }

  private async clearItemLock(tx: DbClient, playerId: string, itemId: string): Promise<void> {
    await tx.query("UPDATE inventory_items SET locked_in_trade_id = NULL, updated_at = NOW() WHERE player_id = $1 AND item_id = $2", [playerId, itemId]);
  }

  private rowsItems(value: TradeItemAmount[] | string): TradeItemAmount[] {
    if (Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(value) as TradeItemAmount[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private assertTradeablePet(pet: PetRow): void {
    const critical = pet.sick_since !== null || pet.health < 40 || pet.hunger === 0;
    const neglected = pet.hunger < 30 || pet.cleanliness < 30 || pet.mood < 25;
    if (critical || neglected) {
      throw new TradeError("PET_NOT_TRADEABLE", "Feed and cure this pet before listing it", 403);
    }
  }

  private checkAntiBotGate(player: PlayerRow, pet: PetRow | null): void {
    const minDays = this.options.minAccountAgeDays ?? 0;
    if (minDays > 0) {
      const ageMs = Date.now() - new Date(player.created_at).getTime();
      if (ageMs < minDays * 24 * 60 * 60 * 1000) throw new TradeError("ANTI_BOT_GATE", "Account is too new for trading", 403);
    }
    const minBond = this.options.minBond ?? 0;
    if (pet && minBond > 0 && pet.bond < minBond) throw new TradeError("ANTI_BOT_GATE", "Pet bond is too low for trading", 403);
  }

  private async insertLedger(
    tx: DbClient,
    playerId: string,
    tradeId: string,
    entryType: string,
    amount: number,
    balanceAfter: number | null,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO economy_ledger (player_id, trade_id, entry_type, amount, balance_after, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [playerId, tradeId, entryType, amount, balanceAfter, JSON.stringify(metadata)],
    );
  }
}
