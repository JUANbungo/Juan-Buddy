import { MapSchema, Schema, type } from "@colyseus/schema";
import type { FacingDirection, ZoneId } from "../../shared/worldMap";
import type { PetVisualState, PortalZone } from "../../shared/types";

export class LobbyPlayerState extends Schema {
  @type("string") playerId = "";
  @type("string") nickname = "";
  @type("string") zoneId: ZoneId = "park";
  @type("number") x = 120;
  @type("number") y = 350;
  @type("string") facing: FacingDirection = "down";
  @type("string") activePetSpeciesId = "muning";
  @type("string") petVisualState: PetVisualState = "STEADY";
  @type("string") portalZone: PortalZone = "park";
}

export class ParkLobbyState extends Schema {
  @type({ map: LobbyPlayerState }) players = new MapSchema<LobbyPlayerState>();
}

export interface MoveMessagePayload {
  target: { x: number; y: number };
  facing?: FacingDirection;
}

export interface WarpMessagePayload {
  portalId: string;
}

export const PARK_MESSAGE_TYPES = {
  move: "move",
  warp: "warp",
  chat: "chat",
  portalComplete: "portal:complete",
} as const;

export { ActiveSessionRegistry, sharedParkSessions } from "./sessionRegistry";
