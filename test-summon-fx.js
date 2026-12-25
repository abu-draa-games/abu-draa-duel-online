// Summon effect tests: portal/hologram fx extracted from index.html and
// driven with a minimal DOM stub. Exactly once per event, tier scales with
// monster strength (god > strong > normal), no sound. Run: node test-summon-fx.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
const online = fs.readFileSync(path.join(__dirname, 'public/online.js'), 'utf8');
assert.ok(!/Audio|speechSynthesis|\.mp3/.test(html + online), 'no sound anywhere');
for (const cls of ['fx-summon', 'portalOpen', 'summonHolo', 'groundRing', 'summonLabel'])
  assert.ok(html.includes(cls), 'css has ' + cls);
assert.ok(online.includes("eventKey + ':summon', cardOf(a.cardId)"), 'online summon passes card');
assert.ok(online.includes("eventKey + ':flip'"), 'online flip summon fx');
assert.strictEqual((html.match(/summonFx\(/g) || []).length, 4,
  'AI: definition + afterSummon + special summon + AI summon, no duplicate calls');

// Extract fxEventOnce + summonTier + summonFx and run with DOM stub.
function extract(name) {
  const start = html.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' found');
  let depth = 0, i = html.indexOf('{', start);
  for (let j = i; j < html.length; j++) {
    if (html[j] === '{') depth++;
    else if (html[j] === '}' && --depth === 0) return html.slice(start, j + 1);
  }
  throw new Error('unbalanced ' + name);
}
function el() {
  return { className: '', style: {}, children: [], attrs: {}, textContent: '',
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); } },
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; }, animate() { this.animated = true; },
    offsetWidth: 100 };
}
const fxLayer = el(), stage = el();
const ctx = vm.createContext({
  console, setTimeout: () => 0, Math, Object, Date,
  document: { createElement: () => el() },
  fxLayer, stage,
  fieldEl: () => el(),
  centerOf: () => ({ x: 200, y: 300, w: 60, h: 84, left: 170, top: 258 }),
  G: null,
});
vm.runInContext('var seenFxEvents={};\n' + extract('fxEventOnce') + '\n' +
  extract('summonTier') + '\n' + extract('summonFx'), ctx);

const god = { id: 'g001', level: 10, atk: 4000, img: 'god.webp' };
const strong = { id: 'm013', level: 7, atk: 3000, img: 's.webp' };
const normal = { id: 'm002', level: 4, atk: 1800, img: 'n.webp' };
assert.strictEqual(ctx.summonTier(god), 3, 'god tier 3');
assert.strictEqual(ctx.summonTier(strong), 2, 'strong tier 2');
assert.strictEqual(ctx.summonTier(normal), 0, 'normal tier 0');

// God summon: portal + hologram + label + shake, exactly once per eventKey.
ctx.summonFx('me', 2, 'match1:5:summon', god);
ctx.summonFx('me', 2, 'match1:5:summon', god); // poll replay must not repeat
ctx.summonFx('me', 2, 'match1:5:summon', god);
assert.strictEqual(fxLayer.children.length, 1, 'god fx played exactly once');
const wrap = fxLayer.children[0];
assert.ok(wrap.className.includes('tier3'), 'god wrap tier3');
const classes = wrap.children.map((c) => c.className);
for (const c of ['beam2', 'core', 'portal', 'ground-ring', 'holo-rise', 'summon-label'])
  assert.ok(classes.some((x) => x.includes(c)), 'god fx has ' + c);
assert.ok(wrap.children.find((c) => c.className === 'holo-rise').src === 'god.webp',
  'hologram uses monster art');
assert.ok(wrap.children.find((c) => c.className === 'summon-label').textContent.includes('إلهي'),
  'god label');
assert.ok(stage.classList.contains('shake'), 'god summon shakes stage');
const godSparks = classes.filter((c) => c === 'spark').length;
assert.strictEqual(godSparks, 34, 'god sparks 34');

// Strong + normal summons scale down; different events each play once.
ctx.summonFx('opp', 0, 'match1:6:summon', strong);
ctx.summonFx('me', 1, 'match1:7:summon', normal);
assert.strictEqual(fxLayer.children.length, 3);
assert.ok(fxLayer.children[1].className.includes('tier2'));
assert.ok(fxLayer.children[2].className.includes('tier0'));
assert.ok(!fxLayer.children[2].children.some((c) => c.className === 'summon-label'),
  'normal summon has no label');
assert.ok(fxLayer.children[2].children.filter((c) => c.className === 'spark').length < godSparks,
  'normal summon fewer sparks than god');

// AI mode (no eventKey): still renders (single call site per summon).
ctx.summonFx('me', 3, null, strong);
assert.strictEqual(fxLayer.children.length, 4, 'AI summon fx renders');

console.log('ALL SUMMON FX TESTS PASSED');
