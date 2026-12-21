import { WORLD_MAP_REGISTRY, type PortalDefinition, type RectBounds, type Vec2, type ZoneId } from "../../shared/worldMap";
import type { PetVisualState } from "../../shared/types";

export interface MinimapViewport {
  width: number;
  height: number;
  padding?: number;
}

export interface MinimapPlayerDot {
  id: string;
  pos: Vec2;
  isSelf?: boolean;
  petState?: PetVisualState;
}

export interface ProjectedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProjectedPortalMarker {
  id: string;
  label: string;
  targetZone: ZoneId;
  center: Vec2;
  rect: ProjectedRect;
  locked: boolean;
  isReturnHome: boolean;
}

export interface ProjectedPlayerMarker {
  id: string;
  x: number;
  y: number;
  isSelf: boolean;
  color: string;
  petState?: PetVisualState;
}

export interface MinimapProjectionFrame {
  zoneId: ZoneId;
  scaleX: number;
  scaleY: number;
  walkRect: ProjectedRect;
  portals: ProjectedPortalMarker[];
  players: ProjectedPlayerMarker[];
}

export interface MinimapDrawOptions {
  showLabels?: boolean;
  backgroundColor?: string;
  walkBoundsColor?: string;
  borderColor?: string;
  portalColor?: string;
  returnHomeColor?: string;
  lockedPortalColor?: string;
  selfPlayerColor?: string;
  otherPlayerColor?: string;
}

export const DEFAULT_DRAW_OPTIONS: Required<MinimapDrawOptions> = {
  showLabels: false,
  backgroundColor: "rgba(18, 24, 20, 0.88)",
  walkBoundsColor: "rgba(96, 122, 92, 0.28)",
  borderColor: "#8fa876",
  portalColor: "#58d6e5",
  returnHomeColor: "#f5c542",
  lockedPortalColor: "#e04848",
  selfPlayerColor: "#7cff6b",
  otherPlayerColor: "#f3f6f4",
};

export function projectZoneMinimap(
  zoneId: ZoneId,
  viewport: MinimapViewport,
  players: readonly MinimapPlayerDot[],
  blockedPortalIds: ReadonlySet<string> = new Set(),
  options: MinimapDrawOptions = {},
): MinimapProjectionFrame {
  const zone = WORLD_MAP_REGISTRY[zoneId];
  if (!zone) throw new Error(`Unknown zone: ${zoneId}`);
  const colors = { ...DEFAULT_DRAW_OPTIONS, ...options };
  const pad = Math.max(0, viewport.padding ?? 6);
  const innerW = Math.max(1, viewport.width - pad * 2);
  const innerH = Math.max(1, viewport.height - pad * 2);
  const scale = Math.min(innerW / zone.width, innerH / zone.height);
  const offsetX = pad + (innerW - zone.width * scale) / 2;
  const offsetY = pad + (innerH - zone.height * scale) / 2;
  const projectPoint = (point: Vec2): Vec2 => ({ x: offsetX + point.x * scale, y: offsetY + point.y * scale });
  const projectRect = (bounds: RectBounds): ProjectedRect => {
    const start = projectPoint({ x: bounds.minX, y: bounds.minY });
    return {
      x: start.x,
      y: start.y,
      w: (bounds.maxX - bounds.minX) * scale,
      h: (bounds.maxY - bounds.minY) * scale,
    };
  };
  const portals = zone.portals.map((portal: PortalDefinition) => ({
    id: portal.id,
    label: portal.label,
    targetZone: portal.targetZone,
    center: projectPoint({
      x: (portal.triggerBounds.minX + portal.triggerBounds.maxX) / 2,
      y: (portal.triggerBounds.minY + portal.triggerBounds.maxY) / 2,
    }),
    rect: projectRect(portal.triggerBounds),
    locked: blockedPortalIds.has(portal.id),
    isReturnHome: portal.targetZone === "home",
  }));
  return {
    zoneId,
    scaleX: scale,
    scaleY: scale,
    walkRect: projectRect(zone.walkBounds),
    portals,
    players: players.map((player) => {
      const point = projectPoint(player.pos);
      return {
        id: player.id,
        x: point.x,
        y: point.y,
        isSelf: Boolean(player.isSelf),
        color: player.isSelf ? colors.selfPlayerColor : colors.otherPlayerColor,
        petState: player.petState,
      };
    }),
  };
}
