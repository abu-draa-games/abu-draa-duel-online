// Two-client synced-duel test. Spawns the server on a temp DB, registers
// two accounts, plays several turns through the real HTTP API and asserts
// both players' views agree after every action. Run: node test-duel.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-test-'));

function client(name) {
  let cookie = '';
  return {
    name,
    async req(method, p, body) {
      const r = await fetch(BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const data = await r.json().catch(() => ({}));
      return { status: r.status, data };
    },
    async state() {
      const { data } = await this.req('GET', '/api/match/current');
      return data.match;
    },
    async act(action) {
      const { status, data } = await this.req('POST', '/api/match/action', { action });
      assert.strictEqual(status, 200, `${name} action ${JSON.stringify(action)} -> ${status} ${data.error || ''}`);
      return data.match;
    },
  };
}
// 40 cards: 30 low monsters (summonable), 5 spells, 5 traps. Max 3 copies.
function testDeck() {
  const low = ['m002','m003','m006','m007','m012','m016','m022','m023','m026','m027'];
  const deck = [];
  low.forEach((id) => deck.push(id, id, id));
  for (let k = 1; k <= 5; k++) deck.push('s' + String(k).padStart(3, '0'));
  for (let k = 1; k <= 5; k++) deck.push('t' + String(k).padStart(3, '0'));
  return deck;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitPhase(c, phase, myTurn) {
  for (let i = 0; i < 40; i++) {
    const st = await c.state();
    if (st && st.phase === phase && st.myTurn === myTurn) return st;
    await sleep(250);
  }
  throw new Error(`${c.name} never reached phase ${phase} myTurn=${myTurn}`);
}
function assertMirror(a, b, label) {
  assert.strictEqual(a.version, b.version, label + ': version');
  assert.strictEqual(a.phase, b.phase, label + ': phase');
  assert.strictEqual(a.turnCount, b.turnCount, label + ': turnCount');
  assert.strictEqual(a.me.lp, b.opp.lp, label + ': A lp mirrors');
  assert.strictEqual(a.opp.lp, b.me.lp, label + ': B lp mirrors');
  assert.strictEqual(a.me.handCount, b.opp.handCount, label + ': A hand count mirrors');
  assert.strictEqual(a.opp.handCount, b.me.handCount, label + ': B hand count mirrors');
  assert.strictEqual(a.me.deckCount, b.opp.deckCount, label + ': A deck mirrors');
  assert.strictEqual(a.opp.deckCount, b.me.deckCount, label + ': B deck mirrors');
  assert.deepStrictEqual(a.me.mon.map((s) => s && s.id), b.opp.mon.map((s) => s && s.id), label + ': A field mirrors');
  assert.deepStrictEqual(a.opp.mon.map((s) => s && s.id), b.me.mon.map((s) => s && s.id), label + ': B field mirrors');
  assert.strictEqual(a.myTurn, !b.myTurn, label + ': exactly one player to act');
  assert.strictEqual(a.me.username, b.opp.username, label + ': names correct');
  assert.strictEqual(a.opp.username, b.me.username, label + ': names correct');
  // Opponent hand contents must be hidden.
  assert.ok(a.opp.hand.every((id) => id === null), label + ': opp hand hidden');
}

async function main() {
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {}
      await sleep(200);
    }
    const A = client('Mohamed Alnaghi');
    const B = client('Friend');
    let r = await A.req('POST', '/api/register',
      { email: 'mohamedalnaghiii@gmail.com', username: 'Mohamed Alnaghi', password: 'test1234' });
    assert.strictEqual(r.status, 201, 'register A ' + JSON.stringify(r.data));
    assert.strictEqual(r.data.user.exclusive, true, 'Mohamed exclusive');
    r = await B.req('POST', '/api/register',
      { email: 'friend@example.com', username: 'Friend', password: 'test1234' });
    assert.strictEqual(r.status, 201, 'register B');
    assert.strictEqual(r.data.user.exclusive, false, 'friend not exclusive');

    // Exclusive deck: Mohamed may include gods/sealed; friend may not keep them.
    const exDeck = testDeck().slice(0, 32).concat(['g001','g002','g003','x001','x002','x003','x004','x005']);
    r = await A.req('POST', '/api/deck', { deck: exDeck, deckName: 'exclusive' });
    assert.strictEqual(r.status, 200, 'Mohamed saves exclusive deck ' + JSON.stringify(r.data));
    r = await B.req('POST', '/api/deck', { deck: exDeck, deckName: 'cheat' });
    assert.strictEqual(r.status, 400, 'friend exclusive deck rejected');

    await A.req('POST', '/api/heartbeat', {});
    await B.req('POST', '/api/heartbeat', {});
    r = await A.req('POST', '/api/challenge', { to: 'Friend', deck: testDeck() });
    assert.strictEqual(r.status, 201, 'challenge ' + JSON.stringify(r.data));
    const cid = r.data.challenge.id;
    r = await B.req('GET', '/api/challenges');
    assert.strictEqual(r.data.incoming[0].fromName, 'Mohamed Alnaghi', 'incoming from Mohamed');
    r = await B.req('POST', '/api/challenge/respond', { id: cid, accept: true, deck: testDeck() });
    assert.strictEqual(r.status, 200, 'accept');
    assert.ok(r.data.match, 'match created on accept');
    assert.strictEqual(r.data.match.opp.username, 'Mohamed Alnaghi', 'B sees Mohamed as opponent');
    assert.strictEqual(r.data.match.myTurn, false, 'challenger starts');

    let a = await A.state(), b = await B.state();
    assertMirror(a, b, 'start');
    assert.strictEqual(a.me.handCount, 5); assert.strictEqual(b.me.handCount, 5);
    console.log('start ok: A hand', a.me.hand.join(','), '| B hand', b.me.hand.join(','));

    // Non-turn player cannot act.
    r = await B.req('POST', '/api/match/action', { action: { type: 'advance' } });
    assert.strictEqual(r.status, 400, 'B cannot act on A turn');

    // Turn 1 (A): DP/SP auto-advance server-side, summon in M1, set a card if any.
    a = await waitPhase(A, 'M1', true);
    const monIdx = a.me.hand.findIndex((id) => id && id[0] === 'm');
    assert.ok(monIdx >= 0, 'A has a monster');
    const summonedId = a.me.hand[monIdx];
    a = await A.act({ type: 'summon', handIdx: monIdx, pos: 'atk', faceDown: false, tributes: [] });
    b = await B.state();
    assertMirror(a, b, 'A summon');
    assert.ok(b.opp.mon.some((s) => s && s.id === summonedId), 'B sees A monster ' + summonedId);
    console.log('A summoned', summonedId, '- B sees it on field');
    // Second normal summon rejected.
    const mon2 = a.me.hand.findIndex((id) => id && id[0] === 'm');
    if (mon2 >= 0) {
      r = await A.req('POST', '/api/match/action',
        { action: { type: 'summon', handIdx: mon2, pos: 'atk', tributes: [] } });
      assert.strictEqual(r.status, 400, 'second summon rejected');
    }
    // First turn: no battle phase.
    a = await A.act({ type: 'advance' }); // M1 -> M2 (BP skipped)
    assert.strictEqual(a.phase, 'M2', 'BP skipped turn 1, got ' + a.phase);
    a = await A.act({ type: 'advance' }); // -> EP
    a = await A.act({ type: 'advance' }); // end turn -> B draws
    assert.strictEqual(a.myTurn, false, 'turn passed to B');
    b = await B.state();
    assertMirror(a, b, 'A end turn');
    assert.strictEqual(b.me.handCount, 6, 'B drew for turn');
    console.log('turn passed to B, B hand =', b.me.handCount);

    // Turn 2 (B): summon, battle phase, attack A monster (or direct).
    b = await waitPhase(B, 'M1', true);
    const bMon = b.me.hand.findIndex((id) => id && id[0] === 'm');
    assert.ok(bMon >= 0, 'B has a monster');
    const bId = b.me.hand[bMon];
    b = await B.act({ type: 'summon', handIdx: bMon, pos: 'atk', faceDown: false, tributes: [] });
    a = await A.state();
    assertMirror(a, b, 'B summon');
    assert.ok(a.opp.mon.some((s) => s && s.id === bId), 'A sees B monster');
    console.log('B summoned', bId, '- A sees it');
    b = await B.act({ type: 'phase', phase: 'BP' });
    const atkSlot = b.me.mon.findIndex((s) => s);
    const tgtSlot = b.opp.mon.findIndex((s) => s);
    const lpBefore = { a: (await A.state()).me.lp, b: b.me.lp };
    b = await B.act({ type: 'attack', attacker: atkSlot, target: tgtSlot });
    a = await A.state();
    assertMirror(a, b, 'B attack');
    console.log('B attacked slot', tgtSlot, '| LP A', lpBefore.a, '->', a.me.lp,
      '| LP B', lpBefore.b, '->', b.me.lp, '|', b.message);
    // Attacking again with same monster rejected (if it survived).
    if (b.me.mon[atkSlot]) {
      r = await B.req('POST', '/api/match/action',
        { action: { type: 'attack', attacker: atkSlot, target: -1 } });
      assert.strictEqual(r.status, 400, 'second attack rejected');
    }
    b = await B.act({ type: 'phase', phase: 'EP' });
    if (b.me.handCount > 6) b = await B.act({ type: 'discard', handIdx: 0 });
    b = await B.act({ type: 'advance' }); // end turn
    a = await A.state();
    assertMirror(a, b, 'B end turn');
    assert.strictEqual(a.myTurn, true, 'turn back to A');
    assert.strictEqual(a.me.handCount, 5, 'A hand 5-1 summon+1 draw=5, got ' + a.me.handCount);
    console.log('turn back to A, A hand =', a.me.handCount, 'turnCount =', a.turnCount);

    // Turn 3 (A): set trap/spell if in hand, direct-attack check, end.
    a = await waitPhase(A, 'M1', true);
    const stIdx = a.me.hand.findIndex((id) => id && (id[0] === 't' || id[0] === 's'));
    if (stIdx >= 0) {
      a = await A.act({ type: 'set', handIdx: stIdx });
      b = await B.state();
      assertMirror(a, b, 'A set card');
      assert.ok(b.opp.st.some((s) => s && s.faceDown && s.id === null), 'B sees face-down, id hidden');
      console.log('A set a face-down card - B sees it hidden');
    }
    const aMon = a.me.hand.findIndex((id) => id && id[0] === 'm');
    if (aMon >= 0 && a.me.mon.some((s) => !s)) {
      a = await A.act({ type: 'summon', handIdx: aMon, pos: 'atk', faceDown: false, tributes: [] });
      b = await B.state(); assertMirror(a, b, 'A turn3 summon');
    }
    a = await A.act({ type: 'phase', phase: 'EP' });
    if (a.me.handCount > 6) a = await A.act({ type: 'discard', handIdx: 0 });
    a = await A.act({ type: 'advance' });
    b = await B.state(); assertMirror(a, b, 'A turn3 end');
    console.log('three turns synced, versions =', a.version);

    // Forfeit syncs win/lose.
    b = await B.act({ type: 'forfeit' });
    a = await A.state();
    assert.strictEqual(a.over, true); assert.strictEqual(a.winner, 'me', 'A wins by forfeit');
    assert.strictEqual(b.winner, 'opp', 'B loses by forfeit');
    console.log('forfeit synced:', a.reason);

    // Rematch: both vote -> new match, B starts now.
    a = await A.act({ type: 'rematch' });
    assert.strictEqual(a.over, true, 'waiting for B rematch vote');
    b = await B.act({ type: 'rematch' });
    a = await A.state();
    assert.strictEqual(a.over, false, 'rematch started');
    assert.strictEqual(b.myTurn, true, 'B starts rematch');
    assertMirror(a, b, 'rematch');
    console.log('rematch ok, new matchId =', a.matchId);
    console.log('\nALL SYNC TESTS PASSED');
  } finally {
    server.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (process.exitCode) console.log(log);
  }
}
main().catch((e) => { console.error('TEST FAILED:', e.message); process.exitCode = 1; });
