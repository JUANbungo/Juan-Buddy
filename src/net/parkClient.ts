import type { Room } from "colyseus.js";
import type { Vec2, FacingDirection } from "../../shared/worldMap";
import type {
  ChatChannel,
  ChatMessage,
  ParkErrorPayload,
  ParkPlayerSnapshot,
  PortalTransitionPayload,
} from "../../shared/types";

export interface ParkClientOptions {
  url: string;
  tokenProvider: () => string | Promise<string>;
  onState?: (players: ParkPlayerSnapshot[]) => void;
  onChat?: (message: ChatMessage) => void;
  onPortal?: (transition: PortalTransitionPayload) => void;
  onError?: (error: ParkErrorPayload) => void;
  onSocketError?: (code: number, message?: string) => void;
  onLeave?: (code: number, reason?: string) => void;
}

export class ParkClient {
  private room: Room<unknown> | null = null;
  private connecting: Promise<void> | null = null;

  constructor(private readonly options: ParkClientOptions) {}

  get connected(): boolean {
    return this.room !== null;
  }

  async connect(): Promise<void> {
    if (this.room) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.doConnect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  sendMove(target: Vec2, facing?: FacingDirection): void {
    this.requireRoom().send("move", { target, facing });
  }

  sendWarp(portalId: string): void {
    this.requireRoom().send("warp", { portalId });
  }

  sendChat(channel: ChatChannel, text: string): void {
    this.requireRoom().send("chat", { channel, text });
  }

  completePortal(): void {
    this.requireRoom().send("portal:complete");
  }

  async leave(): Promise<void> {
    const room = this.room;
    this.room = null;
    if (room) await room.leave(true);
  }

  private async doConnect(): Promise<void> {
    const { Client } = await import("colyseus.js");
    const client = new Client(this.options.url);
    const token = await this.options.tokenProvider();
    const room = await client.joinOrCreate<unknown>("park", { token });
    this.room = room;
    room.onStateChange((state) => this.handleState(state));
    room.onMessage<ChatMessage>("chat", (message) => this.options.onChat?.(message));
    room.onMessage<PortalTransitionPayload>("portal", (message) => this.options.onPortal?.(message));
    room.onMessage<PortalTransitionPayload>("portal:complete", (message) => this.options.onPortal?.(message));
    room.onMessage<ParkErrorPayload>("error", (error) => this.options.onError?.(error));
    room.onError((code, message) => this.options.onSocketError?.(code, message));
    room.onLeave((code, reason) => {
      this.room = null;
      this.options.onLeave?.(code, reason);
    });
    this.handleState(room.state);
  }

  private requireRoom(): Room<unknown> {
    if (!this.room) throw new Error("Park client is not connected");
    return this.room;
  }

  private handleState(state: unknown): void {
    if (!state || typeof state !== "object") return;
    const players = (state as { players?: unknown }).players;
    if (!players) {
      this.options.onState?.([]);
      return;
    }
    let values: unknown[];
    if (Array.isArray(players)) values = players;
    else if (typeof (players as { values?: unknown }).values === "function") {
      values = Array.from((players as { values: () => Iterable<unknown> }).values());
    } else values = [];
    this.options.onState?.(values.filter(isParkPlayerSnapshot));
  }
}

function isParkPlayerSnapshot(value: unknown): value is ParkPlayerSnapshot {
  if (!value || typeof value !== "object") return false;
  const player = value as Partial<ParkPlayerSnapshot>;
  return typeof player.playerId === "string" && typeof player.nickname === "string"
    && typeof player.x === "number" && typeof player.y === "number";
}
