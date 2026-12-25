// Exclusive art + Mohamed's two private decks + Exodia support effects.
// Run: node test-exclusive.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
const PORT = 3198, BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exclusive-test-'));
function client() {
  let cookie = '';
  return {
    async req(method, p, body) {
      const r = await fetch(BASE + p, { method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const buf = Buffer.from(await r.arrayBuffer());
      let data = {}; try { data = JSON.parse(buf.toString()); } catch {}
      return { status: r.status, data, buf, type: r.headers.get('content-type') };
    },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const server = spawn('node', ['server.js'], { cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data',d=>process.stdout.write('[srv] '+d)); server.stderr.on('data',d=>process.stderr.write('[srv] '+d)); server.on('exit',(c)=>console.log('[srv exit]',c));
  try {
    for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {} await sleep(200); }
    const A = client(), B = client(), G = client();
    let r = await A.req('POST', '/api/register',
      { email: 'mohamedalnaghiii@gmail.com', username: 'Mohamed Alnaghi', password: 'test1234' });
    assert.strictEqual(r.status, 201); assert.strictEqual(r.data.user.exclusive, true);
    const decks = r.data.user.specialDecks;
    assert.ok(Array.isArray(decks) && decks.length === 2, 'two private decks for Mohamed');
    decks.forEach((d) => {
      assert.strictEqual(d.deck.length, 40, d.name + ' is 40');
      const counts = {}; d.deck.forEach((id) => counts[id] = (counts[id] || 0) + 1);
      Object.entries(counts).forEach(([id, n]) =>
        assert.ok(n <= 3 && (id[0] === 'e' || !'gx'.includes(id[0]) || n === 1), 'copies ' + id));
    });
    const rare = decks[0], exo = decks[1];
    ['g001','g002','g003','x001','x002','x003','x004','x005'].forEach((id) =>
      assert.ok(rare.deck.includes(id), 'rare deck has ' + id));
    ['x001','x002','x003','x004','x005','e001','e002','e003','e004'].forEach((id) =>
      assert.ok(exo.deck.includes(id), 'exodia deck has ' + id));
    console.log('decks:', decks.map((d) => d.name + ' (' + d.deck.length + ')').join(' | '));

    r = await B.req('POST', '/api/register',
      { email: 'friend@example.com', username: 'Friend', password: 'test1234' });
    assert.strictEqual(r.data.user.exclusive, false);
    assert.strictEqual(r.data.user.specialDecks, null, 'friend gets no private decks');
    assert.strictEqual(r.data.user.specialDeck, null);
    r = await B.req('GET', '/api/special-deck');
    assert.strictEqual(r.status, 403, 'friend special-deck 403');
    r = await A.req('GET', '/api/special-deck');
    assert.strictEqual(r.status, 200); assert.strictEqual(r.data.decks.length, 2);
    // Friend cannot save either private deck (by content or by name).
    for (const d of decks) {
      r = await B.req('POST', '/api/deck', { deck: d.deck, deckName: d.name });
      assert.strictEqual(r.status, 400, 'friend cannot save ' + d.name);
      r = await A.req('POST', '/api/deck', { deck: d.deck, deckName: d.name });
      assert.strictEqual(r.status, 200, 'Mohamed saves ' + d.name);
    }
    // Art: Mohamed 200 webp, friend 403, guest 401, not a public asset.
    for (const id of ['g001','g002','g003','x001','x002','x003','x004','x005']) {
      r = await A.req('GET', `/api/exclusive/cards/${id}.webp`);
      assert.strictEqual(r.status, 200, id + ' art for Mohamed');
      assert.ok(r.type.includes('image/webp') && r.buf.length > 10000, id + ' real webp ' + r.buf.length);
      r = await B.req('GET', `/api/exclusive/cards/${id}.webp`);
      assert.strictEqual(r.status, 403, id + ' art hidden from friend');
      r = await G.req('GET', `/api/exclusive/cards/${id}.webp`);
      assert.strictEqual(r.status, 401, id + ' art guest 401');
      r = await G.req('GET', `/assets/cards/${id}.webp`);
      assert.strictEqual(r.status, 404, id + ' not public asset');
    }
    console.log('art auth ok');

    // Buffed Exodia effects in a real synced match: search 2 / draw 3 /
    // recover 2 assembling all five pieces, plus e004 search+draw.
    const duel = require('./duel');
    const mohamed = { id: 901, username: 'Mohamed Alnaghi' };
    const friend = { id: 902, username: 'Friend' };
    const filler = Array.from({ length: 35 }, (_, i) => 'm' + String((i % 10) + 2).padStart(3, '0'));
    const m = duel.createMatch(mohamed, friend, exo.deck, filler.concat(['s001','s002','s003','s004','s005']));
    const me = m.players[0];
    me.hand = ['e001', 'e002', 'e003', 'x001', 'm002'];
    me.deck = ['x002', 'x003', 'm003', 'm006', 'm007', 'm012', 'm016', 'm020'];
    me.grave = ['x004', 'x005'];
    m.phase = 'M1'; m.turn = 0;
    let err = duel.applyAction(m, 0, { type: 'spell', handIdx: 0 }); // e001 search 2
    assert.strictEqual(err, null, 'search spell ' + err);
    assert.ok(me.hand.includes('x002') && me.hand.includes('x003'),
      'search brought TWO sealed parts, hand=' + me.hand);
    const before = me.hand.length;
    err = duel.applyAction(m, 0, { type: 'spell', handIdx: me.hand.indexOf('e002') }); // draw 3
    assert.strictEqual(err, null, 'draw spell ' + err);
    assert.strictEqual(me.hand.length, before + 2, 'draw3 net +2 after playing spell');
    err = duel.applyAction(m, 0, { type: 'spell', handIdx: me.hand.indexOf('e003') }); // recover 2
    assert.strictEqual(err, null, 'recover spell ' + err);
    assert.ok(me.hand.includes('x004') && me.hand.includes('x005'),
      'recover returned TWO sealed parts from grave, hand=' + me.hand);
    assert.ok(m.over && m.winner === 0, 'assembling all five pieces wins immediately');
    console.log('exodia effects ok: hand', me.hand.join(','));
    // e004 نداء المختوم: search 1 + draw 2.
    const m2 = duel.createMatch({ id: 903, username: 'Mohamed Alnaghi' }, { id: 904, username: 'Friend2' },
      exo.deck, filler.concat(['s001','s002','s003','s004','s005']));
    const me2 = m2.players[0];
    me2.hand = ['e004', 'x001', 'm002', 'm003', 'm006'];
    me2.deck = ['x002', 'm007', 'm012', 'm016', 'm020'];
    me2.grave = [];
    m2.phase = 'M1'; m2.turn = 0;
    err = duel.applyAction(m2, 0, { type: 'spell', handIdx: 0 });
    assert.strictEqual(err, null, 'combo spell ' + err);
    assert.ok(me2.hand.includes('x002'), 'combo searched a sealed part');
    assert.strictEqual(me2.hand.length, 7, 'combo net +2 (search 1 + draw 2 - spell)');
    console.log('e004 combo ok: hand', me2.hand.join(','));
    console.log('ALL EXCLUSIVE TESTS PASSED');
  } finally { server.kill(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
