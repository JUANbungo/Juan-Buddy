export interface ChatRateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
  mutedUntil: number;
}

interface ChatBucket {
  tokens: number;
  lastRefillAt: number;
  mutedUntil: number;
  spamCount: number;
}

export interface ChatRateLimiterOptions {
  maxMessages?: number;
  windowMs?: number;
  muteMs?: number;
  now?: () => number;
}

export function isChatMessageValid(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 160;
}

export function sanitizeChatText(value: string): string {
  return value
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/fuck|shit|puta|gago|tarantado/gi, "*")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export class ChatRateLimiter {
  private readonly buckets = new Map<string, ChatBucket>();
  private readonly maxMessages: number;
  private readonly windowMs: number;
  private readonly muteMs: number;
  private readonly now: () => number;

  constructor(options: ChatRateLimiterOptions = {}) {
    this.maxMessages = options.maxMessages ?? 5;
    this.windowMs = options.windowMs ?? 10_000;
    this.muteMs = options.muteMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  check(playerId: string): ChatRateLimitResult {
    const now = this.now();
    let bucket = this.buckets.get(playerId);
    if (!bucket) {
      bucket = { tokens: this.maxMessages, lastRefillAt: now, mutedUntil: 0, spamCount: 0 };
      this.buckets.set(playerId, bucket);
    }
    const elapsed = Math.max(0, now - bucket.lastRefillAt);
    bucket.tokens = Math.min(this.maxMessages, bucket.tokens + (elapsed / this.windowMs) * this.maxMessages);
    bucket.lastRefillAt = now;
    if (bucket.mutedUntil > now) {
      return { allowed: false, retryAfterMs: bucket.mutedUntil - now, mutedUntil: bucket.mutedUntil };
    }
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      bucket.spamCount = 0;
      return { allowed: true, retryAfterMs: 0, mutedUntil: 0 };
    }
    bucket.spamCount += 1;
    if (bucket.spamCount >= 3) {
      bucket.mutedUntil = now + this.muteMs;
      bucket.spamCount = 0;
    }
    const retryAfterMs = bucket.mutedUntil > now
      ? bucket.mutedUntil - now
      : Math.max(1, Math.ceil(((1 - bucket.tokens) / this.maxMessages) * this.windowMs));
    return { allowed: false, retryAfterMs, mutedUntil: bucket.mutedUntil };
  }

  reset(playerId: string): void {
    this.buckets.delete(playerId);
  }
}
