'use strict';

const fs = require('fs');
const path = require('path');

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

const root = path.join(__dirname, '..');

function htmlIds(html) {
  return new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
}

console.log('dashboard ui ids');
{
  const js = fs.readFileSync(path.join(root, 'src', 'dashboard', 'dashboard.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'src', 'dashboard', 'index.html'), 'utf8');
  const ids = new Set();
  for (const m of js.matchAll(/el\('([a-z0-9-]+)'\)/g)) ids.add(m[1]);
  for (const m of js.matchAll(/getElementById\((['"`])([^'"`]+)\1\)/g)) {
    if (/^[a-z0-9-]+$/.test(m[2])) ids.add(m[2]);
  }
  const present = htmlIds(html);
  const missing = [...ids].filter((id) => !present.has(id));
  assert(missing.length === 0, `dashboard.js references missing ids: ${missing.join(', ') || 'none'}`);
}

console.log('sprite asset coverage');
{
  const sprites = fs.readFileSync(path.join(root, 'src', 'pet', 'sprites.js'), 'utf8');
  const rosterIds = [...sprites.matchAll(/id: '([a-z_]+)', name:/g)].map((m) => m[1]);
  const dir = path.join(root, 'assets', 'sprites');
  const files = fs.existsSync(dir) ? new Set(fs.readdirSync(dir)) : new Set();
  const states = ['idle', 'walk', 'happy', 'eat', 'sleep'];
  let singles = 0;
  for (const id of rosterIds) {
    for (const st of states) {
      if (files.has(`${id}_${st}.png`)) singles += 1;
    }
  }
  let frameCount = 0;
  for (const file of files) {
    if (!file.endsWith('.png')) continue;
    const m = file.match(/^([a-z]+)_([a-z]+)(_([0-3]))?\.png$/) || file === 'egg.png';
    assert(m, `bad sprite filename: ${file}`);
    if (m && m[4]) frameCount += 1;
  }
  assert(singles + frameCount >= 100, `expected 100+ PNG sprites, found singles=${singles} frames=${frameCount}`);
  const petIds = [...sprites.matchAll(/id: '([a-z_]+)', name: '[^']+', country: '[^']+', region: '[^']+', flag:/g)].map((m) => m[1]);
  assert(petIds.length >= 14, 'roster has at least 14 pets');
}

console.log('food icon asset coverage');
{
  const sprites = fs.readFileSync(path.join(root, 'src', 'pet', 'sprites.js'), 'utf8');
  const foodIds = new Set([...sprites.matchAll(/id: '([a-z_]+)', name:.*?flag:/g)].map((m) => m[1]));
  const dir = path.join(root, 'assets', 'sprites', 'food');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  for (const file of files) {
    const id = file.replace(/\.png$/, '');
    assert(foodIds.has(id), `food PNG ${file} has no matching DELICACIES id`);
  }
  assert(files.length >= 14, `expected 14+ food PNGs, found ${files.length}`);
}

console.log('effect timers use Date.now');
{
  const dash = fs.readFileSync(path.join(root, 'src', 'dashboard', 'dashboard.js'), 'utf8');
  for (const [name, js] of [['dashboard.js', dash]]) {
    assert(!/eatUntil > now/.test(js), `${name} compares eatUntil with performance.now (stuck EAT bug)`);
    assert(!/happyUntil > now/.test(js), `${name} compares happyUntil with performance.now (stuck HAPPY bug)`);
  }
}

console.log('phase 1 path and adapter wiring');
{
  const eco = fs.readFileSync(path.join(root, 'src', 'dashboard', 'css', 'eco-theme.css'), 'utf8');
  assert(!eco.includes("url('../../assets/wallpapers/"), 'wallpaper paths must not resolve under src/assets');
  assert(eco.includes('../../../assets/wallpapers/'), 'wallpaper paths must resolve from dashboard/css');

  const mobileExample = fs.readFileSync(path.join(root, 'mobile', 'sprites', 'ui', 'hud_icons', 'hud_layout_example.html'), 'utf8');
  assert(mobileExample.includes('../../../../assets/sprites/ui/hud_icons/'), 'mobile HUD example must use root assets');

  const mobileEngine = fs.readFileSync(path.join(root, 'mobile', 'engine.js'), 'utf8');
  assert(mobileEngine.includes("require('./sprites.js')"), 'mobile CommonJS sprite import must be valid');

  const dashboardHtml = fs.readFileSync(path.join(root, 'src', 'dashboard', 'index.html'), 'utf8');
  const adapterIndex = dashboardHtml.indexOf('../storage/saveAdapter.js');
  const browserApiIndex = dashboardHtml.indexOf('browser-api.js');
  assert(adapterIndex >= 0 && browserApiIndex > adapterIndex, 'save adapter must load before browser-api');

  const mobileHtml = fs.readFileSync(path.join(root, 'mobile', 'index.html'), 'utf8');
  assert(mobileHtml.includes('storage/saveAdapter.js'), 'mobile must load the save adapter');
}

console.log('visual cleanup regressions');
{
  const dash = fs.readFileSync(path.join(root, 'src', 'dashboard', 'dashboard.js'), 'utf8');
  const picker = dash.slice(dash.indexOf('function renderBuddyPicker'), dash.indexOf('let buddyPreviewRaf'));
  const modal = dash.slice(dash.indexOf('function openBuddyPreview'), dash.indexOf('const BRAND_FACE_PAW'));
  assert(!picker.includes('ensurePetSprites'), 'Buddy tiles must not use donor procedural sprites');
  assert(!modal.includes('ensurePetSprites'), 'Buddy modal must not use donor procedural sprites');
  assert(dash.includes('mood.bubbleLabel'), 'mood bubble must use plain-text labels');
  assert(!dash.includes('mood.emoji'), 'mood bubble and chip must not render emoji');
  assert(dash.includes('return tickerText('), 'HUD speech ticker must strip emoji');
  const dashboardHtml = fs.readFileSync(path.join(root, 'src', 'dashboard', 'index.html'), 'utf8');
  assert(!dashboardHtml.includes('&#10024; Ready for a cozy day!'), 'HUD ticker initial text must be plain text');
  assert(/petSwimActive = false;\r?\n  if \(activeAct/.test(dash), 'swim state must reset before each scene draw');
  assert(!dash.includes('shadowCx'), 'pet ground shadow must stay removed');

  const mobile = fs.readFileSync(path.join(root, 'mobile', 'app.js'), 'utf8');
  const mobilePicker = mobile.slice(mobile.indexOf('function renderBuddies'), mobile.indexOf('function render(d)'));
  assert(!mobilePicker.includes('ensurePetSprites(p.id)'), 'mobile Buddy tiles must not use procedural donor sprites');
  assert(mobile.includes('MOBILE_PREVIEW_ALIASES'), 'mobile preview aliases must resolve to their own GIFs');
  assert(!mobile.includes('petCtx.ellipse(120, 214'), 'mobile pet ground shadow must stay removed');
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
