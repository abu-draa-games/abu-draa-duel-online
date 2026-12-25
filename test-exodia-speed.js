// Exodia deck speed simulation (solitaire, optimal spell use, no opponent).
// Mohamed: old plan too slow, wants the 5 pieces in ~2-3 turns.
// Before (search1/draw2/recover1, e003 x2): avg ~11.6 turns, median 12,
//   assembled by turn 3 in ~2% of games.
// After (search2/draw3/recover2 + e004 search1+draw2, e003 x3):
//   avg ~2.8 turns, median 2, by turn 3 in ~70% of games.
// Run: node test-exodia-speed.js
'use strict';
const assert = require('assert');
const SEALED = ['x001', 'x002', 'x003', 'x004', 'x005'];
const DRAW_IDS = ['s002', 's007', 's012', 's017'];
const DECK = [
  'x001', 'x002', 'x003', 'x004', 'x005',
  'm068', 'm028', 'm012', 'm038', 'm071', 'm026', 'm067', 'm050', 'm074',
  'e001', 'e001', 'e001', 'e002', 'e002', 'e002',
  'e003', 'e003', 'e003', 'e004', 'e004', 'e004',
  's002', 's007', 's012', 's017', 's003', 's008',
  't001', 't005', 't009', 't013', 't002', 't006', 't010', 't003',
];
assert.strictEqual(DECK.length, 40);
function sim(N) {
  const results = [];
  for (let g = 0; g < N; g++) {
    const d = DECK.slice();
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]];
    }
    const hand = d.splice(0, 5), grave = [];
    const have = () => SEALED.filter((id) => hand.includes(id)).length;
    const draw = (n) => { for (let i = 0; i < n && d.length; i++) hand.push(d.pop()); };
    const take = (count, fromGrave) => {
      let got = 0;
      for (const id of SEALED) {
        if (got >= count || hand.includes(id)) continue;
        let at = fromGrave ? grave.indexOf(id) : -1;
        if (at >= 0) { grave.splice(at, 1); hand.push(id); got++; continue; }
        at = d.indexOf(id);
        if (at >= 0) { d.splice(at, 1); hand.push(id); got++; }
      }
      return got;
    };
    let done = 99;
    for (let turn = 1; turn <= 30; turn++) {
      if (turn > 1) draw(1);
      if (have() === 5) { done = turn; break; }
      let acted = true, guard = 0;
      while (acted && guard++ < 50 && have() < 5) {
        acted = false;
        for (const id of ['e004', 'e001', 'e003', 'e002', 'DRAW']) {
          const idx = id === 'DRAW'
            ? hand.findIndex((c) => DRAW_IDS.includes(c)) : hand.indexOf(id);
          if (idx < 0) continue;
          hand.splice(idx, 1); acted = true;
          if (id === 'e001') { if (!take(2, false)) draw(2); }
          else if (id === 'e002') draw(3);
          else if (id === 'e003') { if (!take(2, true)) draw(2); }
          else if (id === 'e004') { take(1, false); draw(2); }
          else draw(1);
          if (have() === 5) break;
        }
      }
      if (have() === 5) { done = turn; break; }
      while (hand.length > 6) { // hand limit: discard filler, never pieces
        let idx = hand.findIndex((c) => !SEALED.includes(c) &&
          !['e001', 'e002', 'e003', 'e004'].includes(c) && !DRAW_IDS.includes(c));
        if (idx < 0) idx = hand.findIndex((c) => !SEALED.includes(c));
        grave.push(hand.splice(idx, 1)[0]);
      }
    }
    results.push(done);
  }
  results.sort((a, b) => a - b);
  const pct = (t) => Math.round(100 * results.filter((r) => r <= t).length / N);
  return { avg: +(results.reduce((a, b) => a + b, 0) / N).toFixed(2),
    median: results[Math.floor(N / 2)], by1: pct(1), by2: pct(2), by3: pct(3), by5: pct(5) };
}
const r = sim(20000);
console.log('exodia speed (20000 games):', JSON.stringify(r));
assert.ok(r.avg <= 3.2, 'avg turns to assemble <= 3.2, got ' + r.avg);
assert.ok(r.median <= 3, 'median <= 3, got ' + r.median);
assert.ok(r.by3 >= 60, 'assembled by turn 3 in >=60%, got ' + r.by3 + '%');
console.log('ALL EXODIA SPEED TESTS PASSED');
