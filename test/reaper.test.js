'use strict';

const engine = require('../src/engine/engine');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`  FAIL: ${msg}`);
  }
}

console.log('reaper (Juan Bungo) tests');

{
  const s = engine.defaultState();
  s.pet.species = 'kala';
  s.pet.stage = 'baby';
  s.coins = 12345;
  s.meters = { hunger: 0, energy: 0, happiness: 0 };
  s.home.owned.push('cozy_bed');
  s.home.wall = 'wall_pastel_cream';
  s.achievements.push('first_feed');
  const res = engine.reaperReset(s);
  assert(res && res.ok, 'reaperReset returns ok');
  assert(s.coins === 20, 'coins reset to 20');
  assert(s.meters.hunger === 80 && s.meters.energy === 90 && s.meters.happiness === 85, 'meters reset to fresh defaults');
  assert(s.pet.stage === 'egg' && !s.pet.species, 'pet back to fresh egg');
  assert(Array.isArray(s.home.owned) && s.home.owned.length === 0, 'home furniture wiped');
  assert(s.home.wall === 'classic', 'wall reset to classic');
  assert(s.achievements.length === 0, 'achievements wiped');
  assert(s.activity === null, 'activity cleared');
}

{
  const s = engine.defaultState();
  const res = engine.reaperReset(s);
  assert(res && res.ok, 'reaperReset is allowed even while alive (reaper-only action)');
  assert(engine.reaperReset !== engine.newGame, 'reaperReset is distinct from newGame');
}

{
  // saveLayout still whitelists the draggable door
  const s = engine.defaultState();
  const res = engine.homeAction(s, { op: 'saveLayout', layout: { door: { x: 263, y: 213 }, cozy_bed: { x: 96, y: 352 }, junk: { x: 1, y: 1 } } });
  assert(res.ok, 'saveLayout ok');
  assert(s.home.layout.door && s.home.layout.door.x === 263 && s.home.layout.door.y === 213, 'door position persisted');
  assert(!s.home.layout.junk, 'unknown layout keys rejected');
  const clamped = engine.homeAction(s, { op: 'saveLayout', layout: { door: { x: 9999, y: -5 } } });
  assert(clamped.ok && s.home.layout.door.x === 400 && s.home.layout.door.y === 150, 'door clamped to stage bounds');
}

{
  // Lurching Doom / bgm integration: fresh install must NOT boot with volume 0
  // (regression: Number(null) === 0 used to pass the volume guard)
  const bgm = require('../src/pet/bgm');
  assert(bgm.getVolume() === 0.5, 'bgm fresh-install volume defaults to 0.5');
  assert(bgm.getEnabled() === true, 'bgm fresh-install music enabled');
  assert(typeof bgm.playReaperMusic === 'function' && typeof bgm.stopReaperMusic === 'function', 'reaper BGM api exposed');
  const reaperMod = require('../src/dashboard/js/juanBungoReaper');
  assert(typeof reaperMod.wantsMusic === 'function', 'reaper exposes wantsMusic for the bgm guard');
  assert(reaperMod.wantsMusic() === false, 'wantsMusic false while reaper is off');
}

{
  // Regression: after a natural banish completes (buddy fed, meters recovered),
  // the reaper overlay must be cleared. It used to get repainted at full alpha
  // on the final banish tick and stay frozen on the stage forever.
  const vnow = { t: 1000000 };
  const makeState = () => ({ cleared: 0, drawn: 0, lastOp: null });
  const makeCtx = () => {
    const st = makeState();
    const mark = (op) => { st.lastOp = op; };
    const ctx = new Proxy({}, {
      get: (t, k) => {
        if (k === 'measureText') return () => ({ width: 10 });
        if (k === 'clearRect') return () => { st.cleared += 1; mark('clear'); };
        if (k === 'save' || k === 'drawImage' || k === 'beginPath') return () => { st.drawn += 1; mark('draw'); };
        if (k in t) return t[k];
        return () => undefined;
      },
      set: (t, k, v) => { t[k] = v; return true; },
    });
    return { ctx, st };
  };
  const makeCanvas = () => {
    const { ctx, st } = makeCtx();
    return { _ctxState: st, width: 0, height: 0, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 360 }) };
  };
  const wrapChildren = [];
  const stageCanvas = makeCanvas();
  stageCanvas.parentElement = { style: {}, appendChild: (c) => wrapChildren.push(c), getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 360 }) };
  global.document = {
    hidden: false,
    body: { appendChild() {} },
    getElementById: () => null,
    getElementsByTagName: () => [],
    createElement: (tag) => (tag === 'canvas' ? makeCanvas() : { style: {}, appendChild() {} }),
  };
  global.Image = class { set src(v) {} };
  delete require.cache[require.resolve('../src/dashboard/js/juanBungoReaper')];
  global.self = globalThis;
  const reaper = require('../src/dashboard/js/juanBungoReaper');
  globalThis.getComputedStyle = () => ({ position: 'relative' });
  globalThis.performance = { now: () => vnow.t };
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  globalThis.clearTimeout = () => {};
  assert(reaper.init({ canvas: stageCanvas }) === true, 'reaper init accepts stub stage canvas');
  vnow.t += 10;
  assert(reaper.spawn(30, true).ok, 'natural spawn ok');
  vnow.t += 1500; // past ARRIVE_MS -> active
  reaper.tick(vnow.t, null, { x: 240, y: 300 });
  assert(reaper.phase() === 'active', 'reaper reaches active phase');
  const alive = { state: { pet: { stage: 'baby' }, meters: { hunger: 50, energy: 50, happiness: 50 } } };
  vnow.t += 16;
  reaper.tick(vnow.t, alive, { x: 240, y: 300 });
  assert(reaper.phase() === 'banish', 'meters recovered (buddy fed) -> reaper banishes');
  vnow.t += 1700; // past BANISH_MS
  const overlay = wrapChildren.find((c) => c && c.id === 'jb-reaper-overlay');
  assert(overlay, 'reaper overlay canvas created');
  reaper.tick(vnow.t, alive, { x: 240, y: 300 });
  assert(reaper.phase() === 'off', 'banish completes -> reaper off');
  assert(overlay._ctxState.lastOp === 'clear', 'overlay ends cleared, no reaper drawn after cleanup (no stuck model)');
}

console.log(`reaper tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
