export type ZoneId =
  | "home"
  | "farm"
  | "park"
  | "battle_arena"
  | "trading_post"
  | "explore_asia";

export type FacingDirection = "up" | "down" | "left" | "right";

export type RoomMode = "solo_home" | "solo_farm" | "shared_lobby" | "arena_instance";

export interface Vec2 {
  x: number;
  y: number;
}

export interface RectBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface PortalDefinition {
  id: string;
  label: string;
  targetZone: ZoneId;
  triggerBounds: RectBounds;
  spawn: Vec2;
  requiresLobby?: boolean;
  blockWhenSleeping?: boolean;
  blockWhenSick?: boolean;
  blockWhenNeglected?: boolean;
}

export interface ZoneDefinition {
  id: ZoneId;
  title: string;
  roomMode: RoomMode;
  wallpaperKey: string;
  width: number;
  height: number;
  walkBounds: RectBounds;
  defaultSpawn: Vec2;
  returnHomePortal: {
    targetZone: "home";
    spawn: Vec2;
  };
  maxSpeedPerSec: number;
  portals: PortalDefinition[];
}

export interface PetGateContext {
  isSleeping: boolean;
  isSick: boolean;
  isNeglected: boolean;
}

export type PortalValidationReason =
  | "PORTAL_NOT_FOUND"
  | "OUT_OF_TRIGGER_RANGE"
  | "PET_SLEEPING"
  | "PET_CRITICAL_SICK"
  | "PET_NEGLECTED"
  | "INVALID_SPAWN"
  | "ZONE_NOT_FOUND";

export interface PortalValidationResult {
  allowed: boolean;
  reason?: PortalValidationReason;
  portal?: PortalDefinition;
}

export interface MovementValidationResult {
  allowed: boolean;
  position: Vec2;
  reason?: "OUT_OF_BOUNDS" | "INVALID_MOVEMENT";
}

export const WORLD_MAP_REGISTRY: Record<ZoneId, ZoneDefinition> = {
  home: {
    id: "home",
    title: "Home Interior",
    roomMode: "solo_home",
    wallpaperKey: "wall_home_16bit",
    width: 960,
    height: 540,
    walkBounds: { minX: 80, maxX: 880, minY: 220, maxY: 490 },
    defaultSpawn: { x: 480, y: 360 },
    returnHomePortal: { targetZone: "home", spawn: { x: 480, y: 360 } },
    maxSpeedPerSec: 180,
    portals: [
      {
        id: "home_to_farm",
        label: "Farm Yard",
        targetZone: "farm",
        triggerBounds: { minX: 40, maxX: 120, minY: 280, maxY: 420 },
        spawn: { x: 840, y: 340 },
      },
      {
        id: "home_to_park",
        label: "Park Door",
        targetZone: "park",
        triggerBounds: { minX: 840, maxX: 930, minY: 280, maxY: 420 },
        spawn: { x: 120, y: 350 },
        requiresLobby: true,
      },
    ],
  },
  farm: {
    id: "farm",
    title: "Berry & Bee Farm",
    roomMode: "solo_farm",
    wallpaperKey: "wall_farm_16bit",
    width: 1280,
    height: 720,
    walkBounds: { minX: 60, maxX: 1220, minY: 160, maxY: 670 },
    defaultSpawn: { x: 840, y: 340 },
    returnHomePortal: { targetZone: "home", spawn: { x: 140, y: 350 } },
    maxSpeedPerSec: 190,
    portals: [
      {
        id: "farm_to_home",
        label: "Back Home",
        targetZone: "home",
        triggerBounds: { minX: 1160, maxX: 1260, minY: 260, maxY: 430 },
        spawn: { x: 140, y: 350 },
      },
    ],
  },
  park: {
    id: "park",
    title: "Shared Park Lobby",
    roomMode: "shared_lobby",
    wallpaperKey: "wall_park_16bit",
    width: 1280,
    height: 720,
    walkBounds: { minX: 64, maxX: 1216, minY: 200, maxY: 660 },
    defaultSpawn: { x: 120, y: 350 },
    returnHomePortal: { targetZone: "home", spawn: { x: 820, y: 350 } },
    maxSpeedPerSec: 190,
    portals: [
      {
        id: "park_to_home",
        label: "Return Home",
        targetZone: "home",
        triggerBounds: { minX: 40, maxX: 110, minY: 290, maxY: 430 },
        spawn: { x: 820, y: 350 },
      },
      {
        id: "park_to_explore_asia",
        label: "Explore Asia Portal",
        targetZone: "explore_asia",
        triggerBounds: { minX: 580, maxX: 700, minY: 180, maxY: 270 },
        spawn: { x: 640, y: 560 },
        requiresLobby: true,
      },
      {
        id: "park_to_arena",
        label: "Battle Arena",
        targetZone: "battle_arena",
        triggerBounds: { minX: 740, maxX: 840, minY: 200, maxY: 290 },
        spawn: { x: 480, y: 360 },
        requiresLobby: true,
        blockWhenSick: true,
        blockWhenNeglected: true,
      },
      {
        id: "park_to_trading_post",
        label: "Trading Post",
        targetZone: "trading_post",
        triggerBounds: { minX: 900, maxX: 1000, minY: 200, maxY: 290 },
        spawn: { x: 480, y: 360 },
        requiresLobby: true,
        blockWhenSick: true,
        blockWhenNeglected: true,
      },
      {
        id: "park_to_farm",
        label: "Farm Yard",
        targetZone: "farm",
        triggerBounds: { minX: 500, maxX: 580, minY: 600, maxY: 660 },
        spawn: { x: 840, y: 340 },
      },
    ],
  },
  battle_arena: {
    id: "battle_arena",
    title: "Battle Arena",
    roomMode: "arena_instance",
    wallpaperKey: "arena_meadow_day",
    width: 960,
    height: 540,
    walkBounds: { minX: 80, maxX: 880, minY: 180, maxY: 480 },
    defaultSpawn: { x: 480, y: 360 },
    returnHomePortal: { targetZone: "home", spawn: { x: 820, y: 350 } },
    maxSpeedPerSec: 180,
    portals: [
      {
        id: "battle_arena_to_home",
        label: "Return Home",
        targetZone: "home",
        triggerBounds: { minX: 40, maxX: 120, minY: 280, maxY: 420 },
        spawn: { x: 820, y: 350 },
      },
      {
        id: "battle_arena_to_park",
        label: "Back to Park",
        targetZone: "park",
        triggerBounds: { minX: 840, maxX: 930, minY: 280, maxY: 420 },
        spawn: { x: 120, y: 350 },
        requiresLobby: true,
      },
    ],
  },
  trading_post: {
    id: "trading_post",
    title: "Trading Post",
    roomMode: "solo_home",
    wallpaperKey: "trading_post_16bit",
    width: 960,
    height: 540,
    walkBounds: { minX: 80, maxX: 880, minY: 180, maxY: 480 },
    defaultSpawn: { x: 480, y: 360 },
    returnHomePortal: { targetZone: "home", spawn: { x: 820, y: 350 } },
    maxSpeedPerSec: 180,
    portals: [
      {
        id: "trading_post_to_home",
        label: "Return Home",
        targetZone: "home",
        triggerBounds: { minX: 40, maxX: 120, minY: 280, maxY: 420 },
        spawn: { x: 820, y: 350 },
      },
      {
        id: "trading_post_to_park",
        label: "Back to Park",
        targetZone: "park",
        triggerBounds: { minX: 840, maxX: 930, minY: 280, maxY: 420 },
        spawn: { x: 120, y: 350 },
        requiresLobby: true,
      },
    ],
  },
  explore_asia: {
    id: "explore_asia",
    title: "Explore Asia",
    roomMode: "solo_farm",
    wallpaperKey: "bangkok_floating_market",
    width: 1280,
    height: 720,
    walkBounds: { minX: 64, maxX: 1216, minY: 160, maxY: 660 },
    defaultSpawn: { x: 640, y: 560 },
    returnHomePortal: { targetZone: "home", spawn: { x: 820, y: 350 } },
    maxSpeedPerSec: 190,
    portals: [
      {
        id: "explore_asia_to_home",
        label: "Return Home",
        triggerBounds: { minX: 40, maxX: 120, minY: 280, maxY: 430 },
        targetZone: "home",
        spawn: { x: 820, y: 350 },
      },
      {
        id: "explore_asia_to_park",
        label: "Back to Park",
        targetZone: "park",
        triggerBounds: { minX: 1160, maxX: 1260, minY: 280, maxY: 430 },
        spawn: { x: 120, y: 350 },
        requiresLobby: true,
      },
    ],
  },
};

export function isVec2(value: unknown): value is Vec2 {
  if (!value || typeof value !== "object") return false;
  const point = value as Partial<Vec2>;
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function isPointInBounds(point: Vec2, bounds: RectBounds): boolean {
  return point.x >= bounds.minX && point.x <= bounds.maxX
    && point.y >= bounds.minY && point.y <= bounds.maxY;
}

export function clampToBounds(point: Vec2, bounds: RectBounds): Vec2 {
  return {
    x: Math.max(bounds.minX, Math.min(bounds.maxX, point.x)),
    y: Math.max(bounds.minY, Math.min(bounds.maxY, point.y)),
  };
}

export function clampMovement(
  zoneId: ZoneId,
  from: Vec2,
  to: Vec2,
  elapsedSeconds: number,
): MovementValidationResult {
  const zone = WORLD_MAP_REGISTRY[zoneId];
  if (!zone || !isVec2(from) || !isVec2(to) || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    return { allowed: false, position: from, reason: "INVALID_MOVEMENT" };
  }
  if (!isPointInBounds(from, zone.walkBounds)) {
    return { allowed: false, position: from, reason: "OUT_OF_BOUNDS" };
  }
  const target = clampToBounds(to, zone.walkBounds);
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const distance = Math.hypot(dx, dy);
  const maxDistance = zone.maxSpeedPerSec * elapsedSeconds;
  if (distance <= maxDistance || distance === 0) {
    return { allowed: true, position: target };
  }
  const scale = maxDistance / distance;
  return {
    allowed: true,
    position: clampToBounds({ x: from.x + dx * scale, y: from.y + dy * scale }, zone.walkBounds),
  };
}

export function validatePortalTransition(
  sourceZone: ZoneId,
  portalId: string,
  position: Vec2,
  petGate: PetGateContext,
): PortalValidationResult {
  const source = WORLD_MAP_REGISTRY[sourceZone];
  if (!source) return { allowed: false, reason: "ZONE_NOT_FOUND" };
  const portal = source.portals.find((entry) => entry.id === portalId);
  if (!portal) return { allowed: false, reason: "PORTAL_NOT_FOUND" };
  if (!isVec2(position) || !isPointInBounds(position, portal.triggerBounds)) {
    return { allowed: false, reason: "OUT_OF_TRIGGER_RANGE", portal };
  }
  if (portal.blockWhenSleeping && petGate.isSleeping) {
    return { allowed: false, reason: "PET_SLEEPING", portal };
  }
  if (portal.blockWhenSick && petGate.isSick) {
    return { allowed: false, reason: "PET_CRITICAL_SICK", portal };
  }
  if (portal.blockWhenNeglected && petGate.isNeglected) {
    return { allowed: false, reason: "PET_NEGLECTED", portal };
  }
  const target = WORLD_MAP_REGISTRY[portal.targetZone];
  if (!target || !isPointInBounds(portal.spawn, target.walkBounds)) {
    return { allowed: false, reason: "INVALID_SPAWN", portal };
  }
  return { allowed: true, portal };
}

export function getReturnHomePortal(zoneId: ZoneId): ZoneDefinition["returnHomePortal"] {
  return WORLD_MAP_REGISTRY[zoneId].returnHomePortal;
}
