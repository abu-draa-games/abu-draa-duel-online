'use strict';
// Actual-engine test: saved OLD slow Exodia deck auto-updates to fast v1.4,
// and a full synced duel (duel.js applyAction, phases, hand limit) assembles
// the sealed one by ~turn 3 — not just the solitaire simulation.
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const duel = require('./duel');

const FAST = ['x001','x002','x003','x004','x005','m068','m028','m012','m038','m071','m026','m067','m050','m074',
  'e001','e001','e001','e002','e002','e002','e003','e003','e003','e004','e004','e004',
  's002','s007','s012','s017','s003','s008','t001','t005','t009','t013','t002','t006','t010','t003'];
const OLD = FAST.filter((id) => id !== 'e004').concat(['s001','s004','t004']); // pre-v1.4: no نداء المختوم
assert.strictEqual(FAST.length, 40); assert.strictEqual(OLD.length, 40);
const ENGINE = ['e004','e001','e003','e002'];
const SEALED = ['x001','x002','x003','x004','x005'];
const DRAW = ['s002','s007','s012','s017']; // fx1 draw spells in the deck

function playActualDuel(seedIdx) {
  const m = duel.createMatch({ id: 100000 + seedIdx * 2, username: 'Mohamed Alnaghi' },
    { id: 100001 + seedIdx * 2, username: 'Friend' }, FAST, duel.defaultDeck());
  let myTurns = 1;
  for (let guard = 0; guard < 400 && !m.over; guard++) {
    const idx = m.turn, me = m.players[idx];
    if (idx === 1) { // opponent just passes every phase
      const err = duel.applyAction(m, 1, { type: 'advance' });
      if (err && me.hand.length > 6) duel.applyAction(m, 1, { type: 'discard', handIdx: me.hand.length - 1 });
      continue;
    }
    if (m.phase === 'DP' || m.phase === 'SP' || m.phase === 'BP') {
      duel.applyAction(m, 0, { type: 'advance' }); continue;
    }
    if (m.phase === 'M1' || m.phase === 'M2') {
      let acted = true;
      while (acted && !m.over) {
        acted = false;
        for (const id of ENGINE.concat(DRAW)) {
          const hi = me.hand.indexOf(id);
          if (hi >= 0) {
            const err = duel.applyAction(m, 0, { type: 'spell', handIdx: hi });
            assert.ifError(err); acted = true; break;
          }
        }
      }
      if (!m.over) duel.applyAction(m, 0, { type: 'advance' });
      continue;
    }
    if (m.phase === 'EP') {
      while (me.hand.length > 6 && !m.over) {
        // Discard like a guided player: never a sealed part / engine spell.
        let di = me.hand.findIndex((id) => !SEALED.includes(id) && !ENGINE.includes(id));
        if (di < 0) di = me.hand.length - 1;
        assert.ifError(duel.applyAction(m, 0, { type: 'discard', handIdx: di }));
      }
      if (m.over) break;
      assert.ifError(duel.applyAction(m, 0, { type: 'advance' }));
      myTurns++;
    }
  }
  return { won: m.over && m.winner === 0, turns: myTurns };
}

(async () => {
  // 1) Full actual duels.
  const N = 300; let by3 = 0; const turns = [];
  for (let i = 0; i < N; i++) {
    const r = playActualDuel(i);
    if (r.won) { turns.push(r.turns); if (r.turns <= 3) by3++; }
  }
  turns.sort((a, b) => a - b);
  const median = turns[Math.floor(turns.length / 2)];
  console.log(`actual duel: won ${turns.length}/${N}, by turn3 ${by3} (${Math.round(by3 / N * 100)}%), median turn ${median}`);
  assert.ok(by3 / N >= 0.55, 'assembles by turn 3 in most actual duels');
  assert.ok(median <= 3, 'median assembly turn <= 3');

  // 2) Saved old deck auto-updates on /api/me and on save.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exo-'));
  const port = 18777;
  const srv = spawn(process.execPath, ['server.js'], { cwd: __dirname,
    env: { ...process.env, PORT: String(port), DATA_DIR: dir }, stdio: 'ignore' });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(base + '/healthz'); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    let cookie = '';
    const call = async (p, body, method) => {
      const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      return { status: r.status, data: await r.json().catch(() => ({})) };
    };
    let r = await call('/api/register', { email: 'mohamedalnaghiii@gmail.com', username: 'Mohamed Alnaghi', password: 'secret1' });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    // Save the OLD slow deck under the Exodia name (what Mohamed had saved).
    r = await call('/api/deck', { deck: OLD, deckName: 'مجموعة إكسوديا 🧩' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.deck.filter((id) => id === 'e004').length, 3, 'save auto-updates to fast deck');
    r = await call('/api/me');
    assert.strictEqual(r.data.user.deck.filter((id) => id === 'e004').length, 3, '/api/me returns fast deck');
    assert.strictEqual(r.data.user.deckName, 'مجموعة إكسوديا 🧩');
    console.log('saved old Exodia deck auto-updated to fast v1.4 ok');
  } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('ALL EXODIA ACTUAL TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
