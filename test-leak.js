// Leak regression: logout/guest/account-switch must never inherit Mohamed's
// private decks or exclusive cards (root cause was logout buttons bound to
// the original doLogout, so account state survived logout).
// Run: node test-leak.js
'use strict';
const fs = require('fs'); const path = require('path');
const assert = require('assert'); const vm = require('vm');

const EXO = ['x001','x002','x003','x004','x005','e001','e001','e001','e002','e002','e002',
  'e003','e003','e003','e004','e004','e004','m068','m028','m012','m038','m071','m026',
  'm067','m050','m074','s002','s007','s012','s017','s003','s008','t001','t005','t009',
  't013','t002','t006','t010','t003'];
const SPECIAL = [{ name: 'مجموعة محمد الخاصة ⭐', deck: EXO }, { name: 'مجموعة إكسوديا 🧩', deck: EXO }];
const MOHAMED = { username: 'Mohamed Alnaghi', email: 'mohamedalnaghiii@gmail.com',
  exclusive: true, deck: EXO, deckName: 'مجموعة إكسوديا 🧩', specialDecks: SPECIAL, specialDeck: SPECIAL[0] };
const FRIEND = { username: 'Friend', email: 'friend@example.com', exclusive: false,
  deck: null, deckName: null, specialDecks: null, specialDeck: null };

function el(id) {
  return { id: id || '', children: [], hidden: false, textContent: '', className: '',
    style: {}, value: '', disabled: false, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c, ref) { const i = this.children.indexOf(ref); this.children.splice(i < 0 ? 0 : i, 0, c); return c; },
    addEventListener() {}, querySelector() { return null; },
    remove() { this.removed = true; } };
}

async function main() {
  const handlers = [];
  const readyRow = el('readyRow'), buildGrid = el('buildGrid');
  buildGrid.querySelector = function (sel) {
    const id = /data-card="([^"]+)"/.exec(sel)[1];
    return this.children.find((c) => c.attrs['data-card'] === id) || null;
  };
  let loginUser = FRIEND, logoutCalls = 0, resolveMe;
  const mePromise = new Promise((r) => { resolveMe = r; });
  const fetchStub = (url) => {
    const json = (obj) => Promise.resolve({ ok: true, json: () => Promise.resolve(obj) });
    if (url === '/api/me') return mePromise.then(() => ({ ok: true, json: () => Promise.resolve({ user: MOHAMED }) }));
    if (url === '/api/logout') { logoutCalls++; return json({ ok: true }); }
    if (url === '/api/login' || url === '/api/register') return json({ user: loginUser });
    return json({});
  };
  const noop = () => {};
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: noop,
    fetch: fetchStub, Promise,
    document: {
      addEventListener: (type, fn, capture) => handlers.push({ type, fn, capture: !!capture }),
      getElementById: (id) => id === 'readyRow' ? readyRow : el(id),
      querySelector: () => el('sub'),
      createElement: () => el(''),
    },
    // index.html globals (stubs)
    cardOf: (id) => ({ id, kind: id[0], atk: 1000, def: 1000, level: 4, tributes: 0, img: '', label: id }),
    cardInfo: () => 'info', draw: () => true, checkEnd: () => false,
    resolveSpell: noop, spellBlockReason: () => null,
    renderGrid: () => { buildGrid.children = []; },
    renderReadyRow: () => { readyRow.children = [{ textContent: 'مجموعة يوجي' }]; },
    refreshBuilderBar: noop, renderPlayers: noop, sendChallenge: noop,
    enterLobby: noop, leaveLobby: noop, enterDuel: noop,
    summonFromHand: noop, completeTribute: noop, setFromHand: noop,
    activateSpellFromHand: noop, advancePhase: noop, goToPhase: noop,
    tryAttack: noop, onHandClick: noop, onFieldClick: noop,
    enterGame: function (name) { ctx.playerName = name; ctx.greet.textContent = 'أهلًا بيك يا ' + name; },
    doLogout: function () { ctx.form.hidden = false; },
    buildSave: el('buildSave'), toggle: el('toggle'), form: el('form'),
    user: Object.assign(el('user'), { value: 'Friend', focus: noop }),
    pass: Object.assign(el('pass'), { value: 'test1234' }),
    submit: el('submit'), mode: 'login', greet: el('greet'), modeMsg: el('modeMsg'),
    buildGrid, buildCount: el('buildCount'), buildPreviewInfo: el('bpi'),
    buildAdd: el('buildAdd'), draft: {}, draftTotal: 0, buildTab: 'm', buildPick: 'x001',
    myDeckIds: EXO.slice(), myDeckName: 'مجموعة إكسوديا 🧩', playerName: '',
    READY: [{ name: 'مجموعة يوجي' }],
    readyDeck: () => Array(40).fill('m001'),
    refreshDeckLine: noop, draftFrom: function (ids) { ctx.draft = {}; ctx.draftTotal = ids.length;
      ids.forEach((id) => ctx.draft[id] = (ctx.draft[id] || 0) + 1); },
    pickInTab: noop, markSelected: noop, show: noop, yugiSay: noop, say: noop,
    showPreview: noop, revealCardFx: noop, render: noop, endOverlay: el('end'),
    duel: el('duel'), lobbyPanel: el('lobby'), modePanel: el('mode'), waiting: el('waiting'),
    playersBox: el('players'), lobbyCount: el('lc'), incoming: el('inc'),
    incomingText: el('it'), onlinePlayers: [], pendingTo: null, duelWith: null, incomingFrom: null,
    G: null,
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'public', 'online.js'), 'utf8'), ctx);

  const click = (id) => {
    const e = { target: { id }, preventDefault: noop, stopPropagation: noop, stopImmediatePropagation: noop };
    handlers.filter((h) => h.type === 'click' && h.capture).forEach((h) => h.fn(e));
  };
  const clean = (label) => {
    assert.ok(!ctx.myDeckIds.some((id) => 'gxe'.includes(id[0])), label + ': deck has no exclusive');
    assert.ok(!/محمد الخاصة|إكسوديا/.test(ctx.myDeckName), label + ': deck name clean: ' + ctx.myDeckName);
    ctx.renderReadyRow();
    assert.ok(!readyRow.children.some((b) => /محمد الخاصة|إكسوديا/.test(b.textContent)),
      label + ': no special deck buttons');
    ctx.renderGrid();
    assert.ok(!buildGrid.children.some((b) => 'gxe'.includes((b.attrs['data-card'] || 'm')[0])),
      label + ': no exclusive cards in grid');
    console.log('clean:', label);
  };
  const tick = () => new Promise((r) => setTimeout(r, 20));

  // 1) Guest click BEFORE late /api/me auto-login resolves (Mohamed's device).
  click('guest');
  assert.strictEqual(ctx.playerName, 'ضيف');
  clean('guest before auto-login');
  resolveMe(); await tick();
  assert.strictEqual(ctx.playerName, 'ضيف', 'late auto-login must not override guest');
  clean('guest after late auto-login');

  // 2) Normal account login inherits nothing.
  loginUser = FRIEND;
  const submit = handlers.find((h) => h.type === 'submit');
  submit.fn({ target: ctx.form, preventDefault: noop, stopPropagation: noop });
  await tick();
  assert.strictEqual(ctx.playerName, 'Friend');
  clean('normal account');

  // 3) Mohamed login DOES see private decks + exclusive cards.
  loginUser = MOHAMED; ctx.user.value = 'Mohamed Alnaghi';
  submit.fn({ target: ctx.form, preventDefault: noop, stopPropagation: noop });
  await tick();
  assert.strictEqual(ctx.playerName, 'Mohamed Alnaghi');
  ctx.renderReadyRow();
  assert.ok(readyRow.children.some((b) => b.textContent.includes('مجموعة إكسوديا')), 'Mohamed sees Exodia deck');
  ctx.renderGrid();
  assert.ok(buildGrid.children.some((b) => b.attrs['data-card'] === 'g001'), 'Mohamed sees gods');
  console.log('exclusive visible to Mohamed only');

  // 4) Logout (capture intercept) purges everything + kills server session.
  click('logout'); await tick();
  assert.ok(logoutCalls >= 1, 'server logout called');
  clean('after logout');

  // 5) Guest right after Mohamed logout: still clean.
  click('guest'); await tick();
  assert.strictEqual(ctx.playerName, 'ضيف');
  clean('guest after Mohamed logout');

  // 6) Switch Mohamed -> Friend without logout in between.
  loginUser = MOHAMED;
  submit.fn({ target: ctx.form, preventDefault: noop, stopPropagation: noop }); await tick();
  loginUser = FRIEND; ctx.user.value = 'Friend';
  submit.fn({ target: ctx.form, preventDefault: noop, stopPropagation: noop }); await tick();
  clean('account switch Mohamed->Friend');

  console.log('ALL LEAK TESTS PASSED');
}
main().catch((e) => { console.error(e); process.exit(1); });
