import type { SaveMigrationPayload } from '../../shared/types';

export const USE_SERVER_SYNC = false;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveAdapter<T> {
  readonly serverSync: boolean;
  load(): T | null;
  save(value: T): boolean;
  clear(): boolean;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function createSaveAdapter<T = SaveMigrationPayload>(
  key: string,
  storage?: StorageLike | null,
): SaveAdapter<T> {
  const target = storage === undefined ? defaultStorage() : storage;

  return {
    serverSync: USE_SERVER_SYNC,
    load(): T | null {
      if (!target) return null;
      try {
        const raw = target.getItem(key);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return parsed as T;
      } catch {
        return null;
      }
    },
    save(value: T): boolean {
      if (!target) return false;
      try {
        target.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    clear(): boolean {
      if (!target) return false;
      try {
        target.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}
