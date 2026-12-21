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
