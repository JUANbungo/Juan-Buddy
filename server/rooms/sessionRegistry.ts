export class ActiveSessionRegistry {
  private readonly sessions = new Map<string, string>();

  tryAcquire(playerId: string, sessionId: string): boolean {
    const current = this.sessions.get(playerId);
    if (current && current !== sessionId) return false;
    this.sessions.set(playerId, sessionId);
    return true;
  }

  release(playerId: string, sessionId: string): void {
    if (this.sessions.get(playerId) === sessionId) this.sessions.delete(playerId);
  }

  get(playerId: string): string | undefined {
    return this.sessions.get(playerId);
  }

  clear(): void {
    this.sessions.clear();
  }
}

export const sharedParkSessions = new ActiveSessionRegistry();
