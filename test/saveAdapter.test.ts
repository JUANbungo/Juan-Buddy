import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaveAdapter, USE_SERVER_SYNC } from '../src/storage/saveAdapter.ts';
import type { StorageLike } from '../src/storage/saveAdapter.ts';

class MemoryStorage implements StorageLike {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

test('server sync is disabled by default', () => {
  const adapter = createSaveAdapter('save', new MemoryStorage());
  assert.equal(USE_SERVER_SYNC, false);
  assert.equal(adapter.serverSync, false);
});

test('legacy saves round-trip without resetting progress', () => {
  const storage = new MemoryStorage();
  const legacySave = {
    version: 2,
    coins: 54321,
    pet: { name: 'Old Buddy', species: 'kala', stage: 'adult', level: 9, xp: 400 },
    meters: { hunger: 61, energy: 72, happiness: 88 },
    farm: { plots: [{ cropId: 'berry', plantedAt: 123, watered: true }, null] },
  };
  const adapter = createSaveAdapter<typeof legacySave>('save', storage);

  assert.equal(adapter.save(legacySave), true);
  assert.deepEqual(adapter.load(), legacySave);
  assert.equal(adapter.load()?.coins, 54321);
  assert.equal(adapter.load()?.pet.species, 'kala');
  assert.equal(adapter.load()?.farm.plots[0]?.cropId, 'berry');
});

test('invalid data and unavailable storage fail safely', () => {
  const storage = new MemoryStorage();
  storage.setItem('save', '{not json');
  const adapter = createSaveAdapter('save', storage);
  assert.equal(adapter.load(), null);
  assert.equal(adapter.save({ coins: 1 }), true);
  assert.equal(adapter.clear(), true);
  assert.equal(adapter.load(), null);

  const unavailable = createSaveAdapter('save', null);
  assert.equal(unavailable.load(), null);
  assert.equal(unavailable.save({ coins: 1 }), false);
  assert.equal(unavailable.clear(), false);
});
