import type { TradeItemAmount } from "../../shared/types";
import type { DbClient } from "../db/pool";
import { TradeError } from "./tradeUtils";

export interface TradePricingProvider {
  pricePet(tx: DbClient, petId: string): Promise<number>;
  priceItems(tx: DbClient, items: TradeItemAmount[]): Promise<number>;
}

export class PostgresTradePricingProvider implements TradePricingProvider {
  async pricePet(tx: DbClient, petId: string): Promise<number> {
    const result = await tx.query<{ base_price: number | string }>(
      `SELECT ps.base_price FROM pets p
       JOIN pet_species ps ON ps.species_id = p.species_id WHERE p.pet_id = $1`,
      [petId],
    );
    if (!result.rows[0]) throw new TradeError("PET_NOT_FOUND", "Pet price row not found", 404);
    return validPrice(result.rows[0].base_price);
  }

  async priceItems(tx: DbClient, items: TradeItemAmount[]): Promise<number> {
    if (items.length === 0) return 0;
    const ids = items.map((item) => item.itemId);
    const result = await tx.query<{ item_id: string; unit_price: number | string }>(
      "SELECT item_id, unit_price FROM item_prices WHERE item_id = ANY($1::text[])",
      [ids],
    );
    const prices = new Map(result.rows.map((row) => [row.item_id, validPrice(row.unit_price)]));
    let total = 0;
    for (const item of items) {
      total += (prices.get(item.itemId) ?? 0) * item.quantity;
      if (!Number.isSafeInteger(total)) throw new TradeError("INVALID_TRADE", "Item price total is too large", 400);
    }
    return total;
  }
}

export function computeServerGold(offeredValue: number, requestedValue: number): { offeredGold: number; requestedGold: number } {
  validPrice(offeredValue);
  validPrice(requestedValue);
  return {
    offeredGold: Math.max(0, requestedValue - offeredValue),
    requestedGold: Math.max(0, offeredValue - requestedValue),
  };
}

function validPrice(value: number | string): number {
  const price = Number(value);
  if (!Number.isSafeInteger(price) || price < 0) throw new TradeError("INVALID_TRADE", "Invalid server price", 500);
  return price;
}
