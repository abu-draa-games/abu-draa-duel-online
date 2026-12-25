// Sealed One completion cinematic: ~7.2s, exactly once, both perspectives.
// Run: node test-sealed-cine.js
'use strict';
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const vm = require('vm');
const duel = require('./duel.js');

// Server: sealed win event synced to both clients with correct perspective.
const SEALED = ['x001', 'x002', 'x003', 'x004', 'x005'];
const filler = Array.from({ length: 40 }, (_, i) => 'm' + String((i % 20) + 1).padStart(3, '0'));
const m = duel.createMatch({ id: 1, username: 'Mohamed Alnaghi' }, { id: 2, username: 'Friend' },
  SEALED.slice(), filler);
assert.strictEqual(m.over, true, 'sealed opening hand ends match');
assert.strictEqual(m.sealedWinBy, 0);
const mine = duel.stateFor(m, 0), foes = duel.stateFor(m, 1);
assert.deepStrictEqual(mine.sealedWin, { by: 'me', name: 'Mohamed Alnaghi' });
assert.deepStrictEqual(foes.sealedWin, { by: 'opp', name: 'Mohamed Alnaghi' });
assert.strictEqual(mine.lastAction.type, 'sealedWin');
console.log('server sealedWin event: me/opp perspectives OK');

// Client: extract cinematic, drive with DOM stub + fake timers.
const src = fs.readFileSync(path.join(__dirname, 'public', 'online.js'), 'utf8');
const start = src.indexOf('// ---- Sealed One completion cinematic');
const end = src.indexOf('// Sealed One win:');
assert.ok(start > 0 && end > start, 'cinematic block found');
const block = src.slice(start, end);
assert.ok(!/Audio|speechSynthesis|\.mp3/.test(block), 'no sound in cinematic');
assert.ok(block.includes('انكسر الختم'), 'chains shatter text');
assert.ok(block.includes('sc-chains') && block.includes('sc-shard'), 'chains + shards');
assert.ok(block.includes('sc-fire') && block.includes('🔥'), 'fire fills screen');
assert.ok(block.includes("exImg('xfull')"), 'assembled titan art');

function makeCtx() {
  const timers = [];
  const els = [];
  const document = {
    head: { appendChild() {} },
    body: { appendChild(el) { els.push(el); } },
    getElementById() { return null; },
    createElement() {
      return { id: '', className: '', textContent: '', innerHTML: '', removed: false,
        remove() { this.removed = true; } };
    },
  };
  const ctx = { document, console, SEALED_IDS: SEALED,
    exImg: (id) => '/api/exclusive/cards/' + id + '.webp',
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { ctx, timers, els };
}

for (const winnerIsMe of [true, false]) {
  const { ctx, timers, els } = makeCtx();
  let done = 0;
  const played = ctx.playSealedCinematic('match:7', winnerIsMe, () => done++);
  assert.strictEqual(played, true);
  assert.strictEqual(els.length, 1, 'one overlay');
  assert.ok(els[0].innerHTML.includes('xfull.webp'), 'titan art in overlay');
  SEALED.forEach((id) => assert.ok(els[0].innerHTML.includes(id + '.webp'), 'piece ' + id));
  assert.strictEqual(els[0].className, winnerIsMe ? '' : 'sc-foe', 'foe perspective class');
  assert.ok(els[0].innerHTML.includes(winnerIsMe ? 'هجوم المختوم' : 'نار المختوم'), 'perspective text');
  // Exactly once: polling / repeat calls never replay.
  assert.strictEqual(ctx.playSealedCinematic('match:7', winnerIsMe, () => done++), false);
  assert.strictEqual(els.length, 1, 'still one overlay after repeat');
  // Duration: takes time to watch, 6-8s, done only after it finishes.
  assert.strictEqual(timers.length, 1);
  assert.ok(timers[0].ms >= 6000 && timers[0].ms <= 8000, 'duration 6-8s: ' + timers[0].ms);
  assert.strictEqual(done, 1, 'repeat call done immediately, cinematic not done yet');
  timers[0].fn();
  assert.strictEqual(done, 2, 'win screen callback after cinematic');
  assert.strictEqual(els[0].removed, true, 'overlay removed');
  console.log('cinematic ' + (winnerIsMe ? 'winner' : 'opponent') + ': once, ' + timers[0].ms + 'ms OK');
}

// Art asset exists and is private (not under public/).
assert.ok(fs.existsSync(path.join(__dirname, 'private-assets', 'exclusive', 'xfull.webp')), 'xfull art');
assert.ok(!fs.existsSync(path.join(__dirname, 'public', 'assets', 'xfull.webp')), 'xfull not public');
const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
assert.ok(server.includes('xfull|'), 'art route serves xfull');
assert.ok(server.includes('m.sealedWinBy!=null'), 'opponent can load art after sealed win');

console.log('ALL SEALED CINE TESTS PASSED');
