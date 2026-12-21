import { randomUUID } from "node:crypto";
import { Room, type Client } from "colyseus";
import {
  clampMovement,
  isVec2,
  validatePortalTransition,
  WORLD_MAP_REGISTRY,
  type FacingDirection,
} from "../../shared/worldMap";
import type {
  ChatMessage,
  ChatSendPayload,
  ParkErrorCode,
  ParkErrorPayload,
  PetVisualState,
  PortalTransitionPayload,
} from "../../shared/types";
import type { JwtVerifier } from "../auth/jwt";
import { ChatRateLimiter, isChatMessageValid, sanitizeChatText } from "./chatRateLimiter";
import { PostgresParkPetProvider, type ParkPetProvider } from "./petProvider";
import { ActiveSessionRegistry, sharedParkSessions } from "./sessionRegistry";
import {
  LobbyPlayerState,
  PARK_MESSAGE_TYPES,
  ParkLobbyState,
  type MoveMessagePayload,
  type WarpMessagePayload,
} from "./parkLobbyTypes";

interface PlayerSession {
  player: LobbyPlayerState;
  lastMoveAt: number;
  pendingTransition: PortalTransitionPayload | null;
}

export interface ParkLobbyRoomDependencies {
  verifier?: JwtVerifier | null;
  petProvider?: ParkPetProvider;
  sessions?: ActiveSessionRegistry;
  chatLimiter?: ChatRateLimiter;
  now?: () => number;
  onPortalTransition?: (
    client: Client,
    player: LobbyPlayerState,
    transition: PortalTransitionPayload,
  ) => void | Promise<void>;
}

const FACING_DIRECTIONS = new Set<FacingDirection>(["up", "down", "left", "right"]);

export class ParkLobbyRoom extends Room<ParkLobbyState> {
  state = new ParkLobbyState();
  private readonly verifier: JwtVerifier | null;
  private readonly petProvider: ParkPetProvider;
  private readonly sessions: ActiveSessionRegistry;
  private readonly chatLimiter: ChatRateLimiter;
  private readonly now: () => number;
  private readonly onPortalTransition?: ParkLobbyRoomDependencies["onPortalTransition"];
  private readonly playerSessions = new Map<string, PlayerSession>();

  constructor(dependencies: ParkLobbyRoomDependencies = {}) {
    super();
    this.verifier = dependencies.verifier === undefined ? null : dependencies.verifier;
    this.petProvider = dependencies.petProvider ?? new PostgresParkPetProvider();
    this.sessions = dependencies.sessions ?? sharedParkSessions;
    this.chatLimiter = dependencies.chatLimiter ?? new ChatRateLimiter();
    this.now = dependencies.now ?? Date.now;
    this.onPortalTransition = dependencies.onPortalTransition;
  }

  onCreate(): void {
    this.patchRate = 100;
    this.maxClients = 100;
    this.onMessage(PARK_MESSAGE_TYPES.move, (client, message) => this.handleMove(client, message));
    this.onMessage(PARK_MESSAGE_TYPES.warp, (client, message) => {
      void this.handleWarp(client, message);
    });
    this.onMessage(PARK_MESSAGE_TYPES.chat, (client, message) => this.handleChat(client, message));
    this.onMessage(PARK_MESSAGE_TYPES.portalComplete, (client) => this.handlePortalComplete(client));
  }

  async onJoin(client: Client, options?: { token?: unknown; authToken?: unknown }): Promise<void> {
    const token = typeof options?.token === "string"
      ? options.token
      : typeof options?.authToken === "string" ? options.authToken : "";
    if (!this.verifier) {
      client.leave(4001, "UNAUTHENTICATED");
      return;
    }
    let playerId = "";
    try {
      const identity = await this.verifier.verify(token);
      playerId = identity.playerId;
      if (!this.sessions.tryAcquire(playerId, client.sessionId)) {
        client.leave(4001, "PLAYER_ALREADY_ACTIVE");
        return;
      }
      const pet = await this.petProvider.getActivePet(playerId);
      const spawn = WORLD_MAP_REGISTRY.park.defaultSpawn;
      const player = new LobbyPlayerState();
      player.playerId = identity.playerId;
      player.nickname = identity.nickname;
      player.zoneId = "park";
      player.x = spawn.x;
      player.y = spawn.y;
      player.facing = "down";
      player.activePetSpeciesId = pet?.speciesId ?? "egg";
      player.petVisualState = pet?.visualState ?? "STEADY";
      player.portalZone = "park";
      this.playerSessions.set(client.sessionId, { player, lastMoveAt: this.now(), pendingTransition: null });
      this.state.players.set(playerId, player);
      client.send("joined", { playerId, nickname: identity.nickname });
    } catch {
      if (playerId) this.sessions.release(playerId, client.sessionId);
      this.playerSessions.delete(client.sessionId);
      client.leave(4001, "UNAUTHENTICATED");
    }
  }

  onLeave(client: Client): void {
    const session = this.playerSessions.get(client.sessionId);
    if (session) {
      this.state.players.delete(session.player.playerId);
      this.sessions.release(session.player.playerId, client.sessionId);
    }
    this.playerSessions.delete(client.sessionId);
  }

  onDispose(): void {
    for (const [sessionId, session] of this.playerSessions.entries()) {
      this.sessions.release(session.player.playerId, sessionId);
    }
    this.playerSessions.clear();
  }

  private handleMove(client: Client, message: unknown): void {
    const session = this.playerSessions.get(client.sessionId);
    if (!session) return;
    const payload = message as Partial<MoveMessagePayload> | null;
    if (!payload || !isVec2(payload.target)) {
      this.sendError(client, "INVALID_PAYLOAD", "Movement target must be a finite x/y point");
      return;
    }
    if (payload.facing !== undefined && !FACING_DIRECTIONS.has(payload.facing)) {
      this.sendError(client, "INVALID_PAYLOAD", "Invalid facing direction");
      return;
    }
    const now = this.now();
    const elapsedSeconds = Math.max(0, (now - session.lastMoveAt) / 1000);
    const player = session.player;
    const result = clampMovement(player.zoneId, { x: player.x, y: player.y }, payload.target, elapsedSeconds);
    if (!result.allowed) {
      this.sendError(client, "INVALID_PAYLOAD", "Movement is outside the zone bounds");
      return;
    }
    player.x = result.position.x;
    player.y = result.position.y;
    player.facing = payload.facing ?? player.facing;
    session.lastMoveAt = now;
    session.pendingTransition = null;
  }

  private async handleWarp(client: Client, message: unknown): Promise<void> {
    const session = this.playerSessions.get(client.sessionId);
    if (!session) return;
    const payload = message as Partial<WarpMessagePayload> | null;
    if (!payload || typeof payload.portalId !== "string" || !payload.portalId) {
      this.sendError(client, "INVALID_PAYLOAD", "A portalId is required");
      return;
    }
    const player = session.player;
    const gate = this.petGate(player.petVisualState);
    const validation = validatePortalTransition(player.zoneId, payload.portalId, { x: player.x, y: player.y }, gate);
    if (!validation.allowed || !validation.portal) {
      this.sendError(client, validation.reason ?? "WARP_FAILED", "Portal transition was rejected", payload.portalId);
      return;
    }
    const portal = validation.portal;
    const target = WORLD_MAP_REGISTRY[portal.targetZone];
    const transition: PortalTransitionPayload = {
      portalId: portal.id,
      sourceZone: player.zoneId,
      targetZone: target.id,
      spawn: portal.spawn,
      returnHome: target.returnHomePortal,
    };
    try {
      await this.onPortalTransition?.(client, player, transition);
    } catch {
      this.sendError(client, "WARP_FAILED", "Portal transition hook failed", portal.id);
      return;
    }
    if (target.id === "park" || target.id === "explore_asia") {
      player.zoneId = target.id;
      player.portalZone = target.id;
      player.x = portal.spawn.x;
      player.y = portal.spawn.y;
      session.lastMoveAt = this.now();
      session.pendingTransition = null;
      client.send("portal", transition);
      return;
    }
    session.pendingTransition = transition;
    client.send("portal", transition);
  }

  private handlePortalComplete(client: Client): void {
    const session = this.playerSessions.get(client.sessionId);
    if (!session?.pendingTransition) return;
    const transition = session.pendingTransition;
    this.state.players.delete(session.player.playerId);
    this.sessions.release(session.player.playerId, client.sessionId);
    this.playerSessions.delete(client.sessionId);
    client.send("portal:complete", transition);
    client.leave(1000, "PORTAL_COMPLETE");
  }

  private handleChat(client: Client, message: unknown): void {
    const session = this.playerSessions.get(client.sessionId);
    if (!session) return;
    const payload = message as Partial<ChatSendPayload> | null;
    if (!payload || (payload.channel !== "zone" && payload.channel !== "global") || !isChatMessageValid(payload.text)) {
      this.sendError(client, "INVALID_PAYLOAD", "Chat must be zone/global with 1–160 characters");
      return;
    }
    const player = session.player;
    const rate = this.chatLimiter.check(player.playerId);
    if (!rate.allowed) {
      this.sendError(
        client,
        rate.mutedUntil > this.now() ? "CHAT_MUTED" : "RATE_LIMITED",
        rate.mutedUntil > this.now() ? "Chat is muted for spam" : "Chat rate limit reached",
        undefined,
        rate.retryAfterMs,
      );
      return;
    }
    const text = sanitizeChatText(payload.text);
    if (!text) {
      this.sendError(client, "INVALID_PAYLOAD", "Chat text is empty after filtering");
      return;
    }
    const chat: ChatMessage = {
      id: randomUUID(),
      playerId: player.playerId,
      nickname: player.nickname,
      channel: payload.channel,
      text,
      createdAt: new Date(this.now()).toISOString(),
    };
    this.broadcast(PARK_MESSAGE_TYPES.chat, chat);
  }

  private petGate(visualState: PetVisualState): { isSleeping: boolean; isSick: boolean; isNeglected: boolean } {
    return {
      isSleeping: visualState === "SLEEPING",
      isSick: visualState === "CRITICAL_SICK",
      isNeglected: visualState === "NEGLECTED",
    };
  }

  private sendError(
    client: Client,
    code: ParkErrorCode,
    message: string,
    portalId?: string,
    retryAfterMs?: number,
  ): void {
    const payload: ParkErrorPayload = { code, message, portalId, retryAfterMs };
    client.send("error", payload);
  }
}
