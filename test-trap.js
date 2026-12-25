// Trap prompt tests: owner chooses تفعيل / لا, attack pauses, resolves once.
// Online: authoritative duel.js scenarios. AI: askTrapActivation extracted
// from index.html and driven with a minimal DOM stub. Run: node test-trap.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const duel = require('./duel');

function slot(id, pos) {
  return { id, pos: pos || 'atk', faceDown: false, attacked: false, boost: 0,
    summonedTurn: 1, setTurn: 1, posChangedTurn: 0 };
}
function makeMatch(trapIds) {
  const m = duel.createMatch({ id: 1, username: 'Mohamed Alnaghi' },
    { id: 2, username: 'Friend' }, duel.defaultDeck(), duel.defaultDeck());
  m.timers.forEach(clearTimeout); m.timers = [];
  m.turn = 0; m.phase = 'BP'; m.turnCount = 3;
  m.players[0].mon = [slot('m013'), null, null, null, null]; // ATK 3000
  m.players[1].mon = [slot('m002'), null, null, null, null]; // ATK 2400
  m.players[1].st = [null, null, null, null, null];
  (trapIds || []).forEach((id, i) => {
    m.players[1].st[i] = { id, faceDown: true, setTurn: 2 };
  });
  m.players.forEach((p) => { p.lp = 8000; p.hand = []; p.lastSeen = Date.now(); });
  return m;
}
const attack = (m) => duel.applyAction(m, 0, { type: 'attack', attacker: 0, target: 0 });

// 1) Activate fx0 (cancel attack): prompt pauses, only owner sees trap.
{
  const m = makeMatch(['t001']); // fx0
  assert.strictEqual(attack(m), null);
  assert.ok(m.pendingTrap, 'attack paused for trap decision');
  assert.strictEqual(m.players[1].lp, 8000, 'no damage while pending');
  assert.ok(m.players[1].st[0], 'trap not consumed before answer');
  assert.ok(m.players[0].mon[0] && m.players[1].mon[0], 'battle not resolved yet');
  const aView = duel.stateFor(m, 0), bView = duel.stateFor(m, 1);
  assert.strictEqual(bView.pendingTrap.mine, true);
  assert.strictEqual(bView.pendingTrap.trapId, 't001', 'owner sees his trap');
  assert.strictEqual(aView.pendingTrap.mine, false);
  assert.strictEqual(aView.pendingTrap.trapId, null, 'attacker does not see trap');
  // Nobody else can move / answer.
  assert.ok(typeof duel.applyAction(m, 0, { type: 'advance' }) === 'string', 'attacker locked');
  assert.ok(typeof duel.applyAction(m, 1, { type: 'advance' }) === 'string', 'defender must answer first');
  assert.ok(typeof duel.applyAction(m, 0,
    { type: 'trapResponse', promptId: m.pendingTrap.id, activate: true }) === 'string',
    'attacker cannot answer for owner');
  const vBefore = m.version;
  assert.strictEqual(duel.applyAction(m, 1,
    { type: 'trapResponse', promptId: bView.pendingTrap.id, activate: true }), null);
  assert.strictEqual(m.version, vBefore + 1, 'resolved exactly once (one version bump)');
  assert.strictEqual(m.pendingTrap, null);
  assert.strictEqual(m.players[1].st[0], null, 'trap consumed once');
  assert.ok(m.players[0].mon[0] && m.players[1].mon[0], 'attack cancelled, both monsters stay');
  assert.strictEqual(m.players[0].lp, 8000); assert.strictEqual(m.players[1].lp, 8000);
  assert.strictEqual(m.lastAction.trapId, 't001');
  // Duplicate/late answer does nothing.
  assert.ok(typeof duel.applyAction(m, 1,
    { type: 'trapResponse', promptId: bView.pendingTrap.id, activate: true }) === 'string',
    'duplicate answer rejected');
  assert.strictEqual(m.version, vBefore + 1, 'no repeat resolution');
  console.log('online activate (cancel) ok');
}

// 2) Decline fx1 (destroy attacker): choice respected, trap stays hidden.
{
  const m = makeMatch(['t002']); // fx1
  assert.strictEqual(attack(m), null);
  const id = m.pendingTrap.id;
  assert.strictEqual(duel.applyAction(m, 1,
    { type: 'trapResponse', promptId: id, activate: false }), null);
  assert.ok(m.players[1].st[0] && m.players[1].st[0].faceDown, 'declined trap stays face-down');
  assert.strictEqual(m.lastAction.trapId, undefined, 'declined trap identity not leaked');
  assert.strictEqual(m.lastAction.trapDeclined, true);
  assert.strictEqual(m.players[1].mon[0], null, 'battle resolved: weaker target destroyed');
  assert.strictEqual(m.players[1].lp, 7400, 'battle damage 600 applied once');
  console.log('online decline ok');
}

// 3) Activate fx1: attacker destroyed, no battle damage.
{
  const m = makeMatch(['t002']);
  attack(m);
  duel.applyAction(m, 1, { type: 'trapResponse', promptId: m.pendingTrap.id, activate: true });
  assert.strictEqual(m.players[0].mon[0], null, 'attacker destroyed by trap');
  assert.ok(m.players[1].mon[0], 'target survives');
  assert.strictEqual(m.players[1].lp, 8000);
  console.log('online activate (destroy) ok');
}

// 4) Timeout = لا: trap stays, attack resolves once.
{
  const m = makeMatch(['t002']);
  attack(m);
  m.pendingTrap.deadline = Date.now() - 1; // simulate timeout expiry
  const view = duel.stateFor(m, 1); // lazy expiry on poll
  assert.strictEqual(view.pendingTrap, null, 'prompt expired');
  assert.ok(m.players[1].st[0], 'timed-out trap stays face-down');
  assert.strictEqual(m.lastAction.trapTimedOut, true);
  assert.strictEqual(m.players[1].lp, 7400, 'attack resolved after timeout');
  const v = m.version;
  duel.stateFor(m, 0); duel.stateFor(m, 1);
  assert.strictEqual(m.version, v, 'polling after timeout does not repeat');
  console.log('online timeout ok');
}

// 5) Two traps: one prompt per attack; declining does not prompt the second.
{
  const m = makeMatch(['t001', 't002']);
  attack(m);
  duel.applyAction(m, 1, { type: 'trapResponse', promptId: m.pendingTrap.id, activate: false });
  assert.strictEqual(m.pendingTrap, null, 'no second prompt for same attack');
  assert.ok(m.players[1].st[0] && m.players[1].st[1], 'both traps stay');
  console.log('online one-prompt-per-attack ok');
}

// 6) No trap: attack resolves immediately, no prompt.
{
  const m = makeMatch([]);
  assert.strictEqual(attack(m), null);
  assert.strictEqual(m.pendingTrap, null);
  assert.strictEqual(m.players[1].lp, 7400);
  console.log('online no-trap ok');
}

// 7) AI mode prompt UI: extracted askTrapActivation answers exactly once,
//    timeout answers لا, external close does not answer.
async function aiPromptTest() {
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  const start = html.indexOf('var trapPromptOpen');
  const end = html.indexOf('var lastRevealKey', start);
  assert.ok(start > 0 && end > start, 'askTrapActivation present in index.html');
  // AI battle must ask before revealing/activating the player's trap.
  const ai = html.slice(html.indexOf('function aiBattleInner'));
  assert.ok(ai.includes('askTrapActivation(G.me.st[myTrapIdx].card'), 'AI attack asks trap owner');
  assert.ok(!ai.includes('هيتفعل لوحده'), 'no auto-activate text in AI battle');
  const online = fs.readFileSync(path.join(__dirname, 'public', 'online.js'), 'utf8');
  assert.ok(online.includes('if (trapPromptId === p.id) return;'), 'online prompt shown once per id');
  assert.ok(online.includes("type: 'trapResponse'"), 'online answer sent to server');

  function fakeEl() {
    return { children: [], className: '', textContent: '', disabled: false,
      listeners: {}, style: {},
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
      setAttribute() {}, remove() { this.removed = true; } };
  }
  const stage = fakeEl();
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    G: {}, cardInfo: () => 'فخ اختبار', showPreview: () => {},
    document: { createElement: () => fakeEl(), querySelector: () => stage, body: fakeEl() },
  };
  vm.createContext(sandbox);
  vm.runInContext(html.slice(start, end), sandbox);
  const card = { id: 't001', img: 'x' };
  const buttons = () => {
    const wrap = stage.children[stage.children.length - 1];
    const box = wrap.children[0];
    return box.children[4].children; // [yes, no]
  };
  // Activate: double-click answers once with true.
  let answers = [];
  sandbox.askTrapActivation(card, (v) => answers.push(v), 5000);
  const [yes, no] = buttons();
  assert.strictEqual(yes.textContent, 'تفعيل الفخ');
  assert.strictEqual(no.textContent, 'لا');
  yes.listeners.click(); yes.listeners.click(); no.listeners.click();
  assert.deepStrictEqual(answers, [true], 'activate answered exactly once');
  // Decline.
  answers = [];
  sandbox.askTrapActivation(card, (v) => answers.push(v), 5000);
  buttons()[1].listeners.click();
  assert.deepStrictEqual(answers, [false], 'decline respected');
  // Timeout -> لا.
  answers = [];
  sandbox.askTrapActivation(card, (v) => answers.push(v), 30);
  await new Promise((r) => setTimeout(r, 90));
  assert.deepStrictEqual(answers, [false], 'timeout declines');
  // External close (server resolved) -> no answer.
  answers = [];
  const close = sandbox.askTrapActivation(card, (v) => answers.push(v), 5000);
  close(); close();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepStrictEqual(answers, [], 'external close does not answer');
  // Animation dedup: each match event/version animates exactly once.
  assert.ok(online.includes('!animatedEvents[eventKey]'), 'remote attack gated by event key');
  assert.ok(online.includes('animatedEvents[eventKey] = true'), 'event marked before animating');
  assert.ok(online.includes('st.version < prev.version'), 'stale poll ignored');
  assert.ok(online.includes('prev.version === st.version'), 'same-version poll does not replay');
  assert.ok(html.includes('function fxEventOnce(eventKey)'), 'fx event dedupe present');
  assert.ok(!/\.holo\{[^}]*animation:holoBob/.test(html), 'hologram does not bob on every render');
  assert.ok(html.includes('atkSlot.attacked = true; // إعلان الهجوم مرة واحدة'), 'player attack declared once');
  assert.ok(html.includes('a.attacked = true; // إعلان الهجوم مرة واحدة'), 'AI attack declared once');
  assert.ok(!html.includes('G.busy = false; aiBattle(n);'), 'busy retry cannot re-attack');
  console.log('animation dedup ok');
  console.log('AI trap prompt ok');
}

aiPromptTest().then(() => console.log('\nALL TRAP TESTS PASSED'))
  .catch((e) => { console.error('TRAP TEST FAILED:', e); process.exitCode = 1; });
