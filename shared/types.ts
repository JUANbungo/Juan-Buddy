import type { FacingDirection, Vec2, ZoneId } from "./worldMap";

export type PetVisualState =
  | 'SLEEPING'
  | 'CRITICAL_SICK'
  | 'NEGLECTED'
  | 'THRIVING'
  | 'STEADY';

export type CareAction = 'FEED' | 'PLAY' | 'SLEEP_TOGGLE' | 'CLEAN' | 'HEAL' | 'EVOLVE';

export interface PetVitals {
  hunger: number;
  energy: number;
  mood: number;
  cleanliness: number;
  health: number;
  bond: number;
}

export interface Pet {
  id: string;
  speciesId: string;
  nickname: string;
  evolutionStage: 1 | 2 | 3 | 4;
  xp: number;
  level: number;
  vitals: PetVitals;
  isSleeping: boolean;
  lastCareSyncAt: string;
  lockedInTradeId: string | null;
}

export interface FarmPlot {
  cropId: string;
  plantedAt: number;
  watered?: boolean;
  readyAt?: number;
}

export interface InventoryItem {
  itemId: string;
  quantity: number;
}

export interface ArenaMatch {
  id: string;
  petId: string;
  enemyId: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'WON' | 'LOST';
  goldReward: number;
  xpReward: number;
}

export interface TradeEscrow {
  id: string;
  petId: string;
  sellerId: string;
  status: 'OPEN' | 'LOCKED' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export interface ApiResponse<T> {
  ok: boolean;
  data: T | null;
  error: string | null;
  message?: string;
}

export interface SaveMigrationPayload {
  version?: number;
  pet?: {
    name?: string;
    species?: string | null;
    stage?: string;
    level?: number;
    xp?: number;
    evolved?: boolean;
  };
  meters?: Partial<PetVitals> & { happiness?: number };
  coins?: number;
  farm?: {
    plots?: Array<FarmPlot | null>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type PortalZone = "park" | "explore_asia";

export interface ParkPlayerSnapshot {
  playerId: string;
  nickname: string;
  zoneId: ZoneId;
  x: number;
  y: number;
  facing: FacingDirection;
  activePetSpeciesId: string;
  petVisualState: PetVisualState;
  portalZone: PortalZone;
}

export interface ParkStateSnapshot {
  players: ParkPlayerSnapshot[];
}

export type ChatChannel = "zone" | "global";

export interface ChatMessage {
  id: string;
  playerId: string;
  nickname: string;
  channel: ChatChannel;
  text: string;
  createdAt: string;
}

export interface ChatSendPayload {
  channel: ChatChannel;
  text: string;
}

export interface PortalTransitionPayload {
  portalId: string;
  sourceZone: ZoneId;
  targetZone: ZoneId;
  spawn: Vec2;
  returnHome: {
    targetZone: "home";
    spawn: Vec2;
  };
}

export type ParkErrorCode =
  | "UNAUTHENTICATED"
  | "PLAYER_NOT_FOUND"
  | "PLAYER_ALREADY_ACTIVE"
  | "INVALID_PAYLOAD"
  | "RATE_LIMITED"
  | "PORTAL_NOT_FOUND"
  | "OUT_OF_TRIGGER_RANGE"
  | "PET_SLEEPING"
  | "PET_CRITICAL_SICK"
  | "PET_NEGLECTED"
  | "INVALID_SPAWN"
  | "ZONE_NOT_FOUND"
  | "WARP_FAILED"
  | "CHAT_MUTED";

export interface ParkErrorPayload {
  code: ParkErrorCode;
  message: string;
  portalId?: string;
  zoneId?: ZoneId;
  retryAfterMs?: number;
}

export type TradeStatus = "OPEN" | "LOCKED" | "COMPLETED" | "CANCELLED" | "EXPIRED";

export interface TradeItemAmount {
  itemId: string;
  quantity: number;
}

export interface TradeListing {
  id: string;
  makerId: string;
  takerId: string | null;
  offeredPetId: string | null;
  requestedPetId: string | null;
  offeredItems: TradeItemAmount[];
  requestedItems: TradeItemAmount[];
  offeredGold: number;
  requestedGold: number;
  feeRate: number;
  feeAmount: number;
  status: TradeStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface CreateTradePayload {
  offeredPetId?: string | null;
  requestedPetId?: string | null;
  offeredItems?: TradeItemAmount[];
  requestedItems?: TradeItemAmount[];
  offeredGold?: number;
  requestedGold?: number;
}

export interface TradeListQuery {
  status?: TradeStatus | "ACTIVE";
  makerId?: string;
  takerId?: string;
  limit?: number;
  cursor?: string;
}

export interface TradeListResult {
  items: TradeListing[];
  nextCursor: string | null;
}

export type TradeErrorCode =
  | "INVALID_TRADE"
  | "TRADE_NOT_FOUND"
  | "TRADE_NOT_OPEN"
  | "TRADE_ALREADY_TAKEN"
  | "TRADE_FORBIDDEN"
  | "PLAYER_NOT_FOUND"
  | "IDEMPOTENCY_CONFLICT"
  | "PET_NOT_FOUND"
  | "PET_NOT_OWNED"
  | "PET_ALREADY_LISTED"
  | "PET_NOT_TRADEABLE"
  | "ITEM_NOT_OWNED"
  | "ITEM_ALREADY_LISTED"
  | "INSUFFICIENT_GOLD"
  | "INSUFFICIENT_ITEMS"
  | "ANTI_BOT_GATE";

export interface TradeErrorPayload {
  code: TradeErrorCode;
  message: string;
}
