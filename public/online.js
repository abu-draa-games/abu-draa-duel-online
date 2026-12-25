// Abu Draa Duel Online — client wiring added on top of the exact exported game.
// The original game script is untouched except for tiny text patches (tribute
// counts) and an email field; everything online lives here and hooks the
// game's own global functions. Developer: Mohamed Alnaghi
(function () {
  'use strict';
  var account = null;          // {username, email, exclusive, deck, deckName}
  var heartbeatTimer = null;
  var lobbyTimer = null;
  var pendingChallengeId = null;
  var specialDeck = null;      // Mohamed's private ready decks (server-sent, exclusive only)
  var specialDecks = [];
  var handledChallenges = {};
  var guestMode = false;       // guest must never inherit a previous account
  var authChoiceMade = false;  // stops late auto-login overriding guest/login
  var SPECIAL_DECK_NAMES = ['مجموعة محمد الخاصة ⭐', 'مجموعة إكسوديا 🧩'];
  function isExclusiveAccount() { return !!(account && account.exclusive); }

  function api(path, options) {
    options = options || {};
    options.credentials = 'same-origin';
    options.headers = { 'Content-Type': 'application/json' };
    return fetch(path, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) { var e = new Error(data.error || 'حصلت مشكلة، جرّب تاني.'); e.data = data; throw e; }
        return data;
      });
    });
  }

  // ------------------------------------------------ exclusive cards -------
  // Original cards, only ever added to the deck builder when the server says
  // this account is exclusive (/api/me -> exclusive:true).
  // Real detailed card art, served by the server ONLY to the exclusive
  // account (auth route, not a public asset).
  function exImg(id) { return '/api/exclusive/cards/' + id + '.webp'; }
  var EXCLUSIVE = {
    g001: { name: 'سخم-رع تنين شمس النيل', level: 10, atk: 4000, def: 4000, tributes: 3,
      fxText: 'إله مصري حصري: ينزل بـ 3 تضحيات. هجومه ودفاعه 4000.',
      img: '' },
    g002: { name: 'أنوبيس-كا حارس بوابة الموتى', level: 10, atk: 3800, def: 3800, tributes: 3,
      fxText: 'إله مصري حصري: ينزل بـ 3 تضحيات. حارس بوابة الموتى لا يرحم.',
      img: '' },
    g003: { name: 'إيزيس-نوت ملكة سماء الهرم', level: 10, atk: 3700, def: 3900, tributes: 3,
      fxText: 'إلهة مصرية حصرية: تنزل بـ 3 تضحيات. ملكة سماء الهرم.',
      img: '' },
    x001: { name: 'المختوم الأبدي: الرأس', level: 1, atk: 1000, def: 1000, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: '' },
    x002: { name: 'المختوم الأبدي: الذراع اليمنى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: '' },
    x003: { name: 'المختوم الأبدي: الذراع اليسرى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: '' },
    x004: { name: 'المختوم الأبدي: الساق اليمنى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: '' },
    x005: { name: 'المختوم الأبدي: الساق اليسرى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: '' },
    e001: { name: 'البحث عن المختوم', kind: 's', fx: 5,
      fxText: 'سحر حصري: هات جزئين ناقصين من المختوم الأبدي من مجموعتك لإيدك.',
      img: 'assets/cards/s002.webp' },
    e002: { name: 'عين المختوم', kind: 's', fx: 6,
      fxText: 'سحر حصري: اسحب 3 كروت من مجموعتك.',
      img: 'assets/cards/s007.webp' },
    e003: { name: 'إحياء المختوم', kind: 's', fx: 7,
      fxText: 'سحر حصري: رجّع جزئين ناقصين من المختوم الأبدي من المقبرة لإيدك، ولو مش هناك هاتهم من مجموعتك.',
      img: 'assets/cards/s012.webp' },
    e004: { name: 'نداء المختوم', kind: 's', fx: 8,
      fxText: 'سحر حصري: هات جزء ناقص من المختوم الأبدي من مجموعتك لإيدك واسحب كارتين.',
      img: 'assets/cards/s017.webp' }
  };
  Object.keys(EXCLUSIVE).forEach(function (id) { if (id[0] !== 'e') EXCLUSIVE[id].img = exImg(id); });
  var EXCLUSIVE_IDS = Object.keys(EXCLUSIVE);
  var SEALED_IDS = ['x001', 'x002', 'x003', 'x004', 'x005'];

  var _cardOf = cardOf;
  cardOf = function (id) {
    var ex = EXCLUSIVE[id];
    if (ex) return { id: id, kind: ex.kind || 'm', n: 0, img: ex.img, atk: ex.atk, def: ex.def,
      fx: ex.fx, level: ex.level, tributes: ex.tributes, label: ex.name, exclusive: true, sealed: !!ex.sealed };
    return _cardOf(id);
  };
  var _cardInfo = cardInfo;
  cardInfo = function (c) {
    if (c && EXCLUSIVE[c.id]) {
      var ex = EXCLUSIVE[c.id];
      return ex.kind === 's' ? ex.name + ' • بطاقة سحر حصرية • ' + ex.fxText
        : ex.name + ' • وحش مستوى ★' + ex.level + ' • ATK/' + ex.atk + ' DEF/' + ex.def + ' • ' + ex.fxText;
    }
    return _cardInfo(c);
  };

  // Sealed One win: all five parts in my hand (checked after every draw,
  // including the opening hand).
  var _draw = draw;
  draw = function (side, n) {
    var ok = _draw(side, n);
    if (typeof G !== 'undefined' && G && side === G.me && !G.over) {
      var ids = G.me.hand.map(function (c) { return c.id; });
      if (SEALED_IDS.every(function (id) { return ids.indexOf(id) >= 0; })) {
        G.sealedWin = true;
        checkEnd();
      }
    }
    return ok;
  };
  var _checkEnd = checkEnd;
  checkEnd = function () {
    if (typeof G !== 'undefined' && G && G.sealedWin && !G.over) {
      G.over = true;
      yugiSay('win', true);
      document.getElementById('endTitle').textContent = 'كسبت بالمختوم الأبدي! 🏆';
      document.getElementById('endSub').textContent = 'جمعت أجزاء المختوم الأبدي الخمسة في إيدك، فانكسر الختم وكسبت المبارزة فورًا!';
      endOverlay.hidden = false;
      render();
      return true;
    }
    return _checkEnd();
  };

  // Exclusive spell effects in AI mode (online: server duel.js does this).
  function sealedInHand(side) {
    return SEALED_IDS.filter(function (id) {
      return side.hand.some(function (c) { return c.id === id; }); });
  }
  function takeSealedLocal(side, count) {
    var have = sealedInHand(side), got = 0;
    for (var i = 0; i < SEALED_IDS.length && got < (count || 1); i++) {
      var id = SEALED_IDS[i];
      if (have.indexOf(id) >= 0) continue;
      var at = side.deck.indexOf(id);
      if (at >= 0) { side.deck.splice(at, 1); side.hand.push(cardOf(id)); got++; }
    }
    return got;
  }
  function safeDrawLocal(side, n) { draw(side, Math.min(n, side.deck.length)); }
  var _resolveSpell = resolveSpell;
  resolveSpell = function (c, self, foe, mine) {
    if (c.fx !== 5 && c.fx !== 6 && c.fx !== 7 && c.fx !== 8) return _resolveSpell(c, self, foe, mine);
    showPreview(c); revealCardFx(c, 'سحر اتفعّل!');
    if (mine) yugiSay('spell');
    var who = mine ? 'إنت' : G.oppName;
    if (c.fx === 6) { safeDrawLocal(self, 3); say(who + ' فعّل عين المختوم: سحب 3 كروت!'); }
    else if (c.fx === 8) {
      var got1 = takeSealedLocal(self, 1);
      safeDrawLocal(self, 2);
      say(who + ' فعّل نداء المختوم: ' + (got1 ? 'جاب جزء من المختوم الأبدي لإيده' : 'مفيش جزء ناقص') + ' وسحب كارتين!');
    } else {
      var got = takeSealedLocal(self, 2);
      if (got) say(who + ' فعّل ' + c.label + ': جاب ' + got + ' جزء من المختوم الأبدي لإيده!');
      else { safeDrawLocal(self, 2); say(who + ' فعّل ' + c.label + ': مفيش جزء ناقص في المجموعة، سحب كارتين بدل كده'); }
    }
    if (mine) { var ids = G.me.hand.map(function (x) { return x.id; });
      if (SEALED_IDS.every(function (id) { return ids.indexOf(id) >= 0; })) { G.sealedWin = true; checkEnd(); } }
    render();
  };
  var _spellBlockReason = spellBlockReason;
  spellBlockReason = function (c, self, foe) {
    if (c.fx === 6 && !self.deck.length) return 'مجموعتك خلصت، مفيش كارت تسحبه';
    if (c.fx === 5 || c.fx === 7 || c.fx === 8) return null;
    return _spellBlockReason(c, self, foe);
  };

  // Deck builder: exclusive cards appear only for the exclusive account.
  var _renderGrid = renderGrid;
  renderGrid = function () {
    _renderGrid();
    if (!isExclusiveAccount()) {
      // Defense in depth: strip any exclusive DOM left from a prior account.
      EXCLUSIVE_IDS.forEach(function (id) {
        var el = buildGrid.querySelector('[data-card="' + id + '"]');
        if (el) el.remove();
      });
      return;
    }
    EXCLUSIVE_IDS.filter(function (id) { return (EXCLUSIVE[id].kind || 'm') === buildTab; }).forEach(function (id) {
      var c = cardOf(id);
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-card', id);
      b.className = 'grid-card' + (draft[id] ? ' picked' : '') + (buildPick === id ? ' selected' : '');
      var img = document.createElement('img');
      img.loading = 'lazy'; img.decoding = 'async'; img.draggable = false;
      img.src = c.img; img.alt = EXCLUSIVE[id].name;
      b.appendChild(img);
      if (draft[id]) {
        var cnt = document.createElement('span');
        cnt.className = 'count'; cnt.textContent = '×' + draft[id];
        b.appendChild(cnt);
      }
      var cap = document.createElement('span');
      cap.className = 'cap';
      cap.textContent = c.kind === 's' ? EXCLUSIVE[id].name + ' حصري' : '★' + c.level + ' ' + c.atk + '/' + c.def + ' حصري';
      b.appendChild(cap);
      b.addEventListener('click', function () { buildPick = id; markSelected(); refreshBuilderBar(); });
      buildGrid.appendChild(b);
    });
  };
  function freshSpecialDeck(name) {
    var sd = specialDecks.filter(function (d) { return d.name === name; })[0];
    return sd ? sd.deck.slice() : null;
  }
  function refreshSpecialDeckIfSelected(showMsg) {
    if (!isExclusiveAccount()) return false;
    var fresh = freshSpecialDeck(myDeckName);
    if (!fresh) return false;
    var changed = JSON.stringify(fresh) !== JSON.stringify(myDeckIds);
    myDeckIds = fresh;
    refreshDeckLine();
    if (showMsg) {
      var txt = myDeckName.indexOf('إكسوديا') >= 0
        ? '⚡ مجموعة إكسوديا السريعة جاهزة ومحدثة: فعّل سحر البحث/السحب من إيدك في المرحلة الرئيسية (M1/M2)، ومتحطوش مقلوب.'
        : '⭐ مجموعتك الخاصة محدثة وجاهزة.';
      if (typeof modeMsg !== 'undefined' && modeMsg) { modeMsg.textContent = txt; modeMsg.className = 'msg show ok'; }
      if (typeof greet !== 'undefined' && greet) greet.textContent = txt;
    }
    if (changed) saveDeckToServer();
    return changed;
  }
  // Private ready deck button: only in Mohamed's account, gold styled.
  var _renderReadyRow = renderReadyRow;
  renderReadyRow = function () {
    _renderReadyRow();
    if (!isExclusiveAccount() || !specialDecks.length) {
      var row0 = document.getElementById('readyRow');
      if (row0) Array.prototype.slice.call(row0.children).forEach(function (b) {
        if (SPECIAL_DECK_NAMES.some(function (n) { return b.textContent.indexOf(n) >= 0; })) b.remove();
      });
      return;
    }
    var row = document.getElementById('readyRow');
    specialDecks.slice().reverse().forEach(function (sd) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ready' + (myDeckName === sd.name ? ' selected' : '');
      b.style.background = 'linear-gradient(180deg,#3a2400,#171000)';
      b.style.color = '#ffd66e';
      b.style.border = '1px solid #ffd66e';
      b.textContent = '⭐ ' + sd.name + (sd.name.indexOf('إكسوديا') >= 0 ? ' ⚡ سريعة' : '');
      b.addEventListener('click', function () {
        myDeckIds = sd.deck.slice();
        myDeckName = sd.name;
        draftFrom(myDeckIds); pickInTab(); refreshDeckLine(); renderReadyRow(); renderGrid(); refreshBuilderBar();
        refreshSpecialDeckIfSelected(true);
        saveDeckToServer();
      });
      row.insertBefore(b, row.firstChild);
    });
  };
  var _refreshBuilderBar = refreshBuilderBar;
  refreshBuilderBar = function () {
    _refreshBuilderBar();
    var m = 0, s = 0, t = 0, lowM = 0;
    Object.keys(draft).forEach(function (id) {
      var k = id.charAt(0);
      if (EXCLUSIVE[id] && EXCLUSIVE[id].kind === 's') s += draft[id];
      else if (k === 'm' || EXCLUSIVE[id]) { m += draft[id]; if (cardOf(id).tributes === 0) lowM += draft[id]; }
      else if (k === 's') s += draft[id];
      else t += draft[id];
    });
    buildCount.textContent = 'مجموعتك ' + draftTotal + '/40 • وحوش ' + m + ' (★4: ' + lowM + ') • سحر ' + s + ' • فخاخ ' + t +
      (lowM < 8 ? ' • ⚠ وحوش ★4 قليلة' : '');
    if (buildPick && EXCLUSIVE[buildPick]) {
      var capMax = buildPick[0] === 'e' ? 3 : 1;
      buildPreviewInfo.textContent = cardInfo(cardOf(buildPick)) +
        ' • عندك منها ' + (draft[buildPick] || 0) + ' (حد أقصى ' + capMax + ')';
      buildAdd.disabled = draftTotal >= 40 || (draft[buildPick] || 0) >= capMax;
    }
  };
  // Block a second copy of an exclusive card (original handler allows 3).
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'buildAdd' && buildPick && EXCLUSIVE[buildPick] && buildPick[0] !== 'e' && (draft[buildPick] || 0) >= 1) {
      e.stopPropagation(); e.preventDefault();
    }
    // Picking a ready deck also saves it to the account.
    if (e.target && e.target.closest && e.target.closest('.ready')) {
      setTimeout(saveDeckToServer, 60);
    }
  }, true);

  function saveDeckToServer() {
    if (!account) return;
    api('/api/deck', { method: 'POST', body: JSON.stringify({ deck: myDeckIds, deckName: myDeckName }) })
      .catch(function (err) {
        modeMsg.textContent = 'معرفناش نحفظ المجموعة على حسابك: ' + err.message;
        modeMsg.className = 'msg show err';
      });
  }
  buildSave.addEventListener('click', function () {
    if (draftTotal === 40) setTimeout(saveDeckToServer, 0);
  });

  // ---------------------------------------------------------- account -----
  function applyAccount(user) {
    authChoiceMade = true; guestMode = false;
    account = user;
    if (!user.exclusive) { specialDeck = null; specialDecks = []; stripExclusiveDeck(); }
    specialDecks = (user.exclusive && user.specialDecks) ? user.specialDecks
      : (user.exclusive && user.specialDeck) ? [user.specialDeck] : [];
    specialDeck = specialDecks[0] || null;
    if (user.deck && user.deck.length === 40) {
      var deck = user.deck.filter(function (id) { return user.exclusive || !EXCLUSIVE[id]; });
      if (deck.length === 40) {
        myDeckIds = deck;
        myDeckName = user.deckName || 'مجموعتي الخاصة';
        refreshDeckLine();
      }
    }
    // Auto-update a saved private deck (e.g. old slow Exodia) to the current
    // fast version on login/open — no need to re-pick it in the builder.
    if (user.exclusive) refreshSpecialDeckIfSelected(true);
    if (user.exclusive) {
      var sub = document.querySelector('.builder .sub2');
      if (sub && sub.textContent.indexOf('حصرية') < 0)
        sub.textContent += ' • الكروت الحصرية بتاعتك موجودة في آخر تبويب الوحوش';
    }
  }
  function stripExclusiveDeck() {
    if (isExclusiveAccount()) return;
    var dirty = myDeckIds.some(function (id) { return EXCLUSIVE[id]; }) ||
      SPECIAL_DECK_NAMES.indexOf(myDeckName) >= 0;
    if (dirty) {
      myDeckIds = readyDeck(0); myDeckName = READY[0].name; refreshDeckLine();
    }
    // Draft/preview may still hold exclusive cards from the previous account
    // on this device (logout/guest/account switch) — purge them too.
    var draftDirty = false;
    Object.keys(draft).forEach(function (id) {
      if (EXCLUSIVE[id]) { draftTotal -= draft[id]; delete draft[id]; draftDirty = true; }
    });
    if (buildPick && EXCLUSIVE[buildPick]) { buildPick = buildTab + '001'; draftDirty = true; }
    if (draftDirty && typeof draftFrom === 'function' && dirty) draftFrom(myDeckIds);
    var sub = document.querySelector('.builder .sub2');
    if (sub) sub.textContent = sub.textContent.replace(' • الكروت الحصرية بتاعتك موجودة في آخر تبويب الوحوش', '');
    if (greet && greet.textContent.indexOf('الكروت الحصرية') >= 0)
      greet.textContent = greet.textContent.split(' — ')[0];
  }
  function clearAccountState(logoutServer) {
    var had = !!account;
    account = null; specialDeck = null; specialDecks = [];
    stopHeartbeat();
    stripExclusiveDeck();
    if (had && logoutServer)
      api('/api/logout', { method: 'POST', body: '{}' }).catch(function () {});
  }
  function startHeartbeat() {
    stopHeartbeat();
    if (!account) return;
    var beat = function () {
      api('/api/heartbeat', { method: 'POST', body: JSON.stringify({
        status: (typeof matchActive !== 'undefined' && matchActive) || (duel && !duel.hidden) ? 'duel' : 'online' }) }).catch(function () {});
    };
    beat();
    heartbeatTimer = setInterval(beat, 15000);
  }
  function stopHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }

  var _enterGame = enterGame;
  enterGame = function (name) {
    if (guestMode || name === 'ضيف' || !account) {
      if (guestMode || name === 'ضيف') { account = null; specialDeck = null; specialDecks = []; }
      stripExclusiveDeck(); // guest/normal never carries exclusive cards
    }
    _enterGame(name);
    if (isExclusiveAccount())
      greet.textContent = 'أهلًا بيك يا ' + name + ' — الكروت الحصرية مفتوحة ليك في تجهيز الورق';
    startHeartbeat();
  };
  var _doLogout = doLogout;
  doLogout = function () {
    authChoiceMade = true; guestMode = false;
    if (typeof leaveMatch === 'function' && matchActive) leaveMatch(true);
    clearAccountState(true);
    _doLogout();
  };
  // CRITICAL: index.html bound the logout buttons to the ORIGINAL doLogout
  // function object (addEventListener('click', doLogout)), so the wrapper
  // above never ran: account/specialDecks/session survived logout, and the
  // next guest/account on this device inherited Mohamed's private decks.
  // Intercept in capture phase before the original handler.
  document.addEventListener('click', function (e) {
    if (!e.target || (e.target.id !== 'logout' && e.target.id !== 'logoutLobby')) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    doLogout();
  }, true);
  // Guest entry: fully clear any previous account + server session first,
  // and block the late /api/me auto-login from overriding the guest choice.
  document.addEventListener('click', function (e) {
    if (!e.target || e.target.id !== 'guest') return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    authChoiceMade = true; guestMode = true;
    if (typeof leaveMatch === 'function' && matchActive) leaveMatch(true);
    clearAccountState(true);
    enterGame('ضيف');
  }, true);
  // Builder open: purge first if this is not the exclusive account.
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'openBuilder' && !isExclusiveAccount())
      stripExclusiveDeck();
  }, true);

  // ------------------------------------------------------------- form -----
  var emailField = document.getElementById('emailField');
  var emailInput = document.getElementById('email');
  function syncFormMode() {
    var registering = mode === 'register';
    if (emailField) emailField.hidden = !registering;
    user.placeholder = registering ? 'اكتب اسم المستخدم' : 'اسم المستخدم أو الإيميل';
  }
  toggle.addEventListener('click', syncFormMode);
  syncFormMode();

  document.addEventListener('submit', function (e) {
    if (e.target !== form) return;
    e.preventDefault(); e.stopPropagation();
    var name = user.value.trim();
    var password = pass.value;
    if (!name) { show(mode === 'register' ? 'اكتب اسم المستخدم.' : 'اكتب اسم المستخدم أو الإيميل.', false); user.focus(); return; }
    if (mode === 'register' && emailInput && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailInput.value.trim())) {
      show('اكتب إيميل صحيح.', false); emailInput.focus(); return;
    }
    if (password.length < 6) { show('كلمة السر لازم تكون 6 حروف أو أرقام على الأقل.', false); pass.focus(); return; }
    authChoiceMade = true; guestMode = false;
    submit.disabled = true;
    var path = mode === 'register' ? '/api/register' : '/api/login';
    var payload = mode === 'register'
      ? { email: emailInput.value.trim(), username: name, password: password }
      : { username: name, password: password };
    api(path, { method: 'POST', body: JSON.stringify(payload) })
      .then(function (data) {
        submit.disabled = false;
        applyAccount(data.user);
        enterGame(data.user.username);
      })
      .catch(function (err) {
        submit.disabled = false;
        show(err.message === 'Failed to fetch'
          ? 'مش قادرين نوصل للسيرفر. جرّب تاني، أو ادخل كضيف.'
          : err.message, false);
      });
  }, true);

  // ------------------------------------------------------------ lobby -----
  renderPlayers = function () {
    playersBox.innerHTML = '';
    playersBox.appendChild(playerRow(playerName, 0, !!duelWith, true, null));
    onlinePlayers.forEach(function (p) {
      playersBox.appendChild(playerRow(p.name, p.level || 0, p.busy, false, p));
    });
    var total = onlinePlayers.length + (account ? 1 : 0);
    lobbyCount.textContent = total + ' لاعبين أونلاين دلوقتي';
  };

  sendChallenge = function (player) {
    if (pendingTo || duelWith || player.busy) return;
    if (!account) { lobbySay('سجّل دخول بحسابك عشان تتحدى لاعبين حقيقيين. الضيف يقدر يلعب ضد الذكاء الاصطناعي.', 'err'); return; }
    pendingTo = player;
    incoming.hidden = true;
    incomingFrom = null;
    lobbySay('بعت تحدي مبارزة لـ ' + player.name + '، مستني رده…', '');
    renderPlayers();
    refreshSpecialDeckIfSelected(false);
    api('/api/challenge', { method: 'POST', body: JSON.stringify({ to: player.name, deck: myDeckIds, deckName: myDeckName }) })
      .then(function (data) { pendingChallengeId = data.challenge.id; })
      .catch(function (err) {
        pendingTo = null; pendingChallengeId = null;
        lobbySay(err.message, 'err');
        renderPlayers();
      });
  };

  function pollLobby() {
    api('/api/online').then(function (data) {
      var me = account ? account.username : null;
      onlinePlayers = (data.players || [])
        .filter(function (p) { return p.username !== me; })
        .map(function (p) { return { name: p.username, level: 0, busy: !!p.busy }; });
      // Keep object identity for pending/duel comparisons in playerRow.
      if (pendingTo) pendingTo = onlinePlayers.filter(function (p) { return p.name === pendingTo.name; })[0] || pendingTo;
      if (duelWith) duelWith = onlinePlayers.filter(function (p) { return p.name === duelWith.name; })[0] || duelWith;
      if (!lobbyPanel.hidden) renderPlayers();
    }).catch(function () {});
    if (!account) return;
    if (!matchActive) {
      api('/api/match/current').then(function (data) {
        if (data.match && !data.match.over && data.match.matchId !== leftMatchId && !lobbyPanel.hidden)
          enterOnlineMatch(data.match);
      }).catch(function () {});
    }
    api('/api/challenges').then(function (data) {
      if (lobbyPanel.hidden) return;
      // Incoming pending challenge -> show the original accept/reject box.
      var inc = (data.incoming || []).filter(function (c) { return c.status === 'pending'; })[0];
      if (inc && !pendingTo && !duelWith && (!incomingFrom || incomingFrom.challengeId !== inc.id)) {
        incomingFrom = { name: inc.fromName, busy: false, challengeId: inc.id };
        incomingText.textContent = inc.fromName + ' بعتلك تحدي مبارزة!';
        incoming.hidden = false;
      }
      if (!inc && incomingFrom && incomingFrom.challengeId) { incomingFrom = null; incoming.hidden = true; }
      // My outgoing challenge got answered.
      if (pendingChallengeId && !handledChallenges[pendingChallengeId]) {
        var out = (data.outgoing || []).filter(function (c) { return c.id === pendingChallengeId; })[0];
        if (out && out.status !== 'pending') {
          handledChallenges[pendingChallengeId] = true;
          var foe = pendingTo;
          pendingTo = null; pendingChallengeId = null;
          if (out.status === 'accepted' && foe) {
            duelWith = foe; foe.busy = true;
            lobbySay(foe.name + ' قبل التحدي! جاهزين للمبارزة.', 'ok');
            renderPlayers();
            setTimeout(function () { enterOnlineMatch(); }, 600);
          } else {
            lobbySay(out.status === 'rejected'
              ? foe.name + ' رفض التحدي. جرّب لاعب تاني.'
              : 'التحدي خلص من غير رد. جرّب تاني.', 'err');
            renderPlayers();
          }
        }
      }
    }).catch(function () {});
  }

  var _enterLobby = enterLobby;
  enterLobby = function () {
    _enterLobby();
    clearLobbyTimers(); // kill the original fake incoming-challenge timer
    onlinePlayers = [];
    renderPlayers();
    if (!account) lobbySay('إنت داخل كضيف: شايف اللاعبين الحقيقيين، بس التحدي محتاج حساب.', '');
    pollLobby();
    if (lobbyTimer) clearInterval(lobbyTimer);
    lobbyTimer = setInterval(pollLobby, 3000);
  };
  var _leaveLobby = leaveLobby;
  leaveLobby = function () {
    if (lobbyTimer) clearInterval(lobbyTimer);
    lobbyTimer = null;
    _leaveLobby();
  };

  // ------------------------------------------------- TRUE synced 1v1 -----
  // Online duels are authoritative on the server: this client only sends
  // actions and renders the state the server returns. The AI engine
  // (startAiTurn/aiMain/aiBattle) is never used against a human.
  var matchActive = false;
  var matchState = null;
  var matchPollTimer = null;
  var leftMatchId = null;
  var sendingAction = false;
  var animatingRemote = false;
  var queuedState = null;
  var autoPhaseTimer = null;
  var discWarnedFor = null;
  var trapPromptId = null;       // pending trap prompt currently on screen
  var closeTrapPrompt = null;
  var trapWaitId = null;         // attacker-side "waiting" toast shown once
  var lastFxVersion = 0;         // flourishes/messages run once per version
  var fxMatchId = null;
  var animatedEvents = {};       // matchId:version already animated here

  function dummyCard() {
    return { id: 'hidden', kind: 'm', atk: 0, def: 0, level: 0, tributes: 0, img: '', label: 'مقلوب' };
  }
  function convertSide(v) {
    var conv = function (slot) {
      if (!slot) return null;
      return { card: slot.id ? cardOf(slot.id) : dummyCard(), pos: slot.pos || 'def',
        faceDown: slot.faceDown, attacked: slot.attacked, boost: slot.boost || 0,
        justSummoned: false, summonedTurn: slot.summonedTurn || 0,
        setTurn: slot.setTurn || 0, posChangedTurn: slot.posChangedTurn || 0 };
    };
    return { lp: v.lp, deck: new Array(v.deckCount).fill('x'),
      hand: v.hand.map(function (id) { return id ? cardOf(id) : dummyCard(); }),
      mon: v.mon.map(conv), st: v.st.map(conv),
      summoned: v.summoned, normalSummonTurn: v.summoned ? (matchState ? matchState.turnCount : 0) : 0 };
  }
  function applyMatchState(st) {
    if (!st || st.matchId === leftMatchId) return;
    if (animatingRemote) { queuedState = st; return; }
    var prev = matchState;
    // Unchanged poll: keep local UI state (selection, tribute picking,
    // attack animation) exactly as-is; only surface disconnects.
    if (prev && prev.matchId === st.matchId && st.version < prev.version) return;
    if (prev && prev.matchId === st.matchId && prev.version === st.version) {
      if (!st.over && !st.opp.connected && discWarnedFor !== st.matchId + ':disc') {
        discWarnedFor = st.matchId + ':disc';
        say(st.opp.username + ' انقطع الاتصال عنده… مستنيينه يرجع، ولو مرجعش هتكسب المبارزة', 4000);
      }
      return;
    }
    var isNew = !prev || prev.matchId !== st.matchId;
    if (fxMatchId !== st.matchId) { fxMatchId = st.matchId; lastFxVersion = 0; animatedEvents = {}; }
    var eventKey = st.matchId + ':' + st.version;
    var versionChanged = isNew || st.version !== prev.version;
    // Animate the opponent's attack on the pre-attack board, then apply.
    if (!isNew && versionChanged && !animatedEvents[eventKey] && st.lastAction &&
        st.lastAction.type === 'attack' &&
        st.lastAction.by !== st.you && typeof G !== 'undefined' && G && !G.over) {
      var la = st.lastAction;
      var aEl = fieldEl('opp', la.attacker);
      var tEl = la.target >= 0 ? fieldEl('me', la.target) : document.querySelector('.lp-box.bottom');
      if (aEl) {
        animatedEvents[eventKey] = true; // يتلعب مرة واحدة بس، البولينج ميعيدوش
        animatingRemote = true;
        if (la.trapId) setTimeout(function () { revealCardFx(cardOf(la.trapId), 'فخك اتفعّل!', eventKey + ':trap'); yugiSay('trap', true); }, 520);
        attackFx(aEl, tEl, { amount: la.damage || 0,
          at: la.damageTo === st.you ? 'target' : 'attacker',
          destroyed: la.destroyed === 'target' ? 'attacker' : la.destroyed === 'attacker' ? 'target' : la.destroyed },
          function () {
            animatingRemote = false;
            var next = queuedState || st; queuedState = null;
            matchState = prev; // so version diff/fx logic runs for real
            applyMatchState(next);
          }, cardOf(la.cardId), false, eventKey + ':attack');
        return;
      }
    }
    matchState = st;
    matchActive = true;
    var keepSel = !versionChanged && typeof G !== 'undefined' && G;
    var selHand = keepSel ? G.selHand : -1, selMon = keepSel ? G.selMon : -1;
    var tribute = keepSel ? G.tribute : null;
    G = { me: convertSide(st.me), opp: convertSide(st.opp),
      turn: st.myTurn ? 'me' : 'opp', phase: st.phase, busy: false, over: st.over,
      selHand: selHand, selMon: selMon, tribute: tribute,
      discardMode: st.myTurn && st.phase === 'EP' && st.me.handCount > 6 && !st.over,
      deckOut: null, oppName: st.opp.username, online: true,
      aiDeckName: '', turnCount: st.turnCount };
    playerName = st.me.username;
    duelWith = { name: st.opp.username, busy: true };
    form.hidden = true; modePanel.hidden = true; lobbyPanel.hidden = true;
    duel.hidden = false; waiting.hidden = true;
    if (isNew || !prev || prev.phase !== st.phase || prev.myTurn !== st.myTurn) setPhase(st.phase);
    else render();
    var fxOnce = versionChanged && st.version > lastFxVersion;
    if (fxOnce) lastFxVersion = st.version;
    if (fxOnce && st.message && !isNew && !(st.pendingTrap && st.pendingTrap.mine)) say(st.message, 3200);
    syncTrapPrompt(st);
    if (isNew) {
      endOverlay.hidden = true;
      if (st.me.hand.length) showPreview(G.me.hand[0]);
      say(st.myTurn ? 'المبارزة بدأت! دورك إنت الأول ضد ' + st.opp.username
        : 'المبارزة بدأت! دور ' + st.opp.username + ' الأول، استنى دورك', 3600);
      setTimeout(function () { yugiSay('start', true); }, 650);
    }
    // Remote/local action flourishes (visual only; state already synced).
    if (fxOnce && !isNew && st.lastAction) {
      var a = st.lastAction, mine = a.by === st.you;
      if (a.type === 'summon' && !a.faceDown && a.cardId) {
        showPreview(cardOf(a.cardId));
        summonFx(mine ? 'me' : 'opp', a.slot, eventKey + ':summon', cardOf(a.cardId));
        if (mine) yugiSay(cardOf(a.cardId).atk >= 2500 ? 'bigSummon' : 'summon', true);
        else if (cardOf(a.cardId).atk >= 2700) yugiSay('foeStrong');
      } else if (a.type === 'summon' && a.faceDown && mine) yugiSay('setCard');
      else if (a.type === 'spell' && a.cardId) {
        revealCardFx(cardOf(a.cardId), mine ? 'سحرك اتفعّل!' : 'سحر الخصم اتفعّل!', eventKey + ':spell');
        if (mine) yugiSay('spell');
      } else if (a.type === 'flip' && a.cardId) { showPreview(cardOf(a.cardId)); summonFx(mine ? 'me' : 'opp', a.slot, eventKey + ':flip', cardOf(a.cardId)); }
      else if (a.type === 'attack' && a.trapId)
        revealCardFx(cardOf(a.trapId), mine ? 'فخ الخصم اتفعّل!' : 'فخك اتفعّل!', eventKey + ':trap');
      if (a.type === 'turn' && st.myTurn && !st.over)
        setTimeout(function () { if (matchActive && G && !G.over) yugiSay('turn', true); }, 500);
    }
    if (!st.over && !st.opp.connected && discWarnedFor !== st.matchId + ':' + st.version) {
      discWarnedFor = st.matchId + ':' + st.version;
      say(st.opp.username + ' انقطع الاتصال عنده… مستنيينه يرجع، ولو مرجعش هتكسب المبارزة', 4000);
    }
    if (st.over) {
      var won = st.winner === 'me';
      yugiSay(won ? 'win' : 'lose', true);
      document.getElementById('endTitle').textContent = won ? 'كسبت المبارزة! 🏆' : 'خسرت المبارزة';
      document.getElementById('endSub').textContent = st.reason || '';
      document.getElementById('rematch').textContent =
        st.me.rematch && !st.opp.rematch ? 'مستني ' + st.opp.username + ' يوافق على مبارزة تانية…' : 'مبارزة تانية';
      endOverlay.hidden = false;
      render();
    } else {
      endOverlay.hidden = true;
    }
    // DP/SP auto-advance (server also does this as a backstop).
    clearTimeout(autoPhaseTimer);
    if (st.myTurn && !st.over && (st.phase === 'DP' || st.phase === 'SP')) {
      var v = st.version;
      autoPhaseTimer = setTimeout(function () {
        if (matchActive && matchState && matchState.version === v) sendAction({ type: 'advance' });
      }, 1300);
    }
  }

  // Trap decision window (server pendingTrap): owner is asked exactly once
  // per prompt id; polling the same state never reopens/repeats it.
  function syncTrapPrompt(st) {
    var p = st.pendingTrap;
    if (!p || st.over) {
      if (closeTrapPrompt) { closeTrapPrompt(); closeTrapPrompt = null; }
      trapPromptId = null; trapWaitId = null;
      return;
    }
    if (p.mine) {
      if (trapPromptId === p.id) return; // already asked, don't repeat
      trapPromptId = p.id;
      var left = Math.max(1000, p.deadline - Date.now());
      closeTrapPrompt = askTrapActivation(cardOf(p.trapId), function (activate) {
        closeTrapPrompt = null;
        sendAction({ type: 'trapResponse', promptId: p.id, activate: activate });
      }, left);
    } else if (trapWaitId !== p.id) {
      trapWaitId = p.id;
      say('استنى، ' + st.opp.username + ' بيقرر يفعّل فخ ولا لا…', 20000);
    }
  }
  function sendAction(action) {
    if (!matchActive || sendingAction) return Promise.resolve();
    sendingAction = true;
    return api('/api/match/action', { method: 'POST', body: JSON.stringify({ action: action }) })
      .then(function (data) { sendingAction = false; if (data.match) applyMatchState(data.match); })
      .catch(function (err) {
        sendingAction = false;
        if (err.data && err.data.match) applyMatchState(err.data.match);
        // A trap answer that lost the race with the server timeout is
        // already resolved there; don't toast an error for it.
        if (action.type !== 'trapResponse') say(err.message, 3200);
      });
  }
  function pollMatch() {
    if (!account) return;
    api('/api/match/current').then(function (data) {
      if (data.match) applyMatchState(data.match);
      else if (matchActive && matchState && !matchState.over) {
        matchActive = false;
        say('المبارزة انتهت من السيرفر', 3200);
      }
    }).catch(function () {});
  }
  function startMatchPoll() {
    if (matchPollTimer) clearInterval(matchPollTimer);
    matchPollTimer = setInterval(pollMatch, 700);
  }
  function stopMatchPoll() {
    if (matchPollTimer) clearInterval(matchPollTimer);
    matchPollTimer = null;
    clearTimeout(autoPhaseTimer);
  }
  function enterOnlineMatch(state) {
    if (state) { applyMatchState(state); startMatchPoll(); return; }
    api('/api/match/current').then(function (data) {
      if (data.match) { applyMatchState(data.match); startMatchPoll(); }
      else lobbySay('المبارزة لسه بتتجهز على السيرفر، استنى ثواني…', '');
    }).catch(function (err) { lobbySay(err.message, 'err'); });
  }
  function leaveMatch(forfeit) {
    if (matchState) leftMatchId = matchState.matchId;
    if (forfeit && matchActive && matchState && !matchState.over) {
      api('/api/match/action', { method: 'POST',
        body: JSON.stringify({ action: { type: 'forfeit' } }) }).catch(function () {});
    }
    if (closeTrapPrompt) { closeTrapPrompt(); closeTrapPrompt = null; }
    trapPromptId = null; trapWaitId = null; lastFxVersion = 0; fxMatchId = null; animatedEvents = {};
    matchActive = false; matchState = null; duelWith = null;
    stopMatchPoll();
  }

  // Online entry NEVER falls through to the AI duel.
  var _enterDuel = enterDuel;
  enterDuel = function (opponent, online, returnTo) {
    refreshSpecialDeckIfSelected(false);
    if (online && account) { enterOnlineMatch(); return; }
    _enterDuel(opponent, online, returnTo);
  };

  // Accept/reject: server creates the shared match on accept.
  document.addEventListener('click', function (e) {
    if (!e.target || !account || !incomingFrom || !incomingFrom.challengeId) return;
    if (e.target.id !== 'acceptChallenge' && e.target.id !== 'rejectChallenge') return;
    e.preventDefault(); e.stopPropagation();
    var accept = e.target.id === 'acceptChallenge';
    var id = incomingFrom.challengeId, foeName = incomingFrom.name;
    incoming.hidden = true; incomingFrom = null;
    api('/api/challenge/respond', { method: 'POST',
      body: JSON.stringify({ id: id, accept: accept, deck: (refreshSpecialDeckIfSelected(false), myDeckIds), deckName: myDeckName }) })
      .then(function (data) {
        if (accept && data.match) {
          lobbySay('قبلت تحدي ' + foeName + '! المبارزة الحقيقية بدأت.', 'ok');
          enterOnlineMatch(data.match);
        } else if (accept) {
          lobbySay('قبلت التحدي، بنجهز المبارزة…', 'ok');
          enterOnlineMatch();
        } else {
          lobbySay('رفضت تحدي ' + foeName + '.', '');
          renderPlayers();
        }
      })
      .catch(function (err) { lobbySay(err.message, 'err'); renderPlayers(); });
  }, true);

  // Exit / rematch / logout while in a real match.
  document.addEventListener('click', function (e) {
    if (!e.target || !matchActive) return;
    if (e.target.id === 'rematch') {
      e.preventDefault(); e.stopPropagation();
      sendAction({ type: 'rematch' });
    } else if (e.target.id === 'duelExit' || e.target.id === 'endExit') {
      leaveMatch(true); // forfeits if still playing; original handler shows lobby
    }
  }, true);

  // ---- action hooks: same UI, but every mutation goes to the server ----
  var _summonFromHand = summonFromHand;
  summonFromHand = function (i, pos, faceDown) {
    if (!matchActive) return _summonFromHand(i, pos, faceDown);
    clearSelection();
    sendAction({ type: 'summon', handIdx: i, pos: pos, faceDown: !!faceDown, tributes: [] });
  };
  var _completeTribute = completeTribute;
  completeTribute = function () {
    if (!matchActive) return _completeTribute();
    var tr = G && G.tribute;
    if (!tr) return;
    var action = { type: 'summon', handIdx: tr.handIdx, pos: tr.pos,
      faceDown: !!tr.faceDown, tributes: tr.picked.slice() };
    G.tribute = null; clearSelection();
    sendAction(action);
  };
  var _setFromHand = setFromHand;
  setFromHand = function (i) {
    if (!matchActive) return _setFromHand(i);
    clearSelection();
    sendAction({ type: 'set', handIdx: i });
  };
  var _activateSpellFromHand = activateSpellFromHand;
  activateSpellFromHand = function (i) {
    if (!matchActive) return _activateSpellFromHand(i);
    clearSelection();
    sendAction({ type: 'spell', handIdx: i });
  };
  var _advancePhase = advancePhase;
  advancePhase = function () {
    if (!matchActive) return _advancePhase();
    if (!G || G.over || G.turn !== 'me') return;
    if (G.phase === 'EP' && G.me.hand.length > 6) {
      G.discardMode = true;
      say('إيدك فيها ' + G.me.hand.length + ' كروت، والحد 6. دوس على كارت ترميه.', 3000);
      render(); return;
    }
    sendAction({ type: 'advance' });
  };
  var _goToPhase = goToPhase;
  goToPhase = function (target) {
    if (!matchActive) return _goToPhase(target);
    if (!G || G.over || G.turn !== 'me') return;
    if (G.discardMode) { say('ارمي كارت الأول عشان إيدك تبقى 6'); return; }
    sendAction({ type: 'phase', phase: target });
  };
  var _tryAttack = tryAttack;
  tryAttack = function (myIdx, targetIdx) {
    if (!matchActive) return _tryAttack(myIdx, targetIdx);
    if (!G || G.over || G.busy || G.turn !== 'me' || G.phase !== 'BP') return;
    var atkSlot = G.me.mon[myIdx];
    if (!atkSlot || atkSlot.attacked) return;
    if (targetIdx < 0 && G.opp.mon.some(function (x) { return !!x; })) {
      say('لازم تهاجم وحوش الخصم الأول، الهجوم المباشر بس لو معندوش وحوش'); return;
    }
    clearSelection();
    yugiSay(targetIdx < 0 ? 'directAttack' : 'attack', true);
    var aEl = fieldEl('me', myIdx);
    var tEl = targetIdx >= 0 ? fieldEl('opp', targetIdx) : document.querySelector('.lp-box.top');
    var preview = battlePreview(G.me, G.opp, myIdx, targetIdx);
    var leftId = matchState && matchState.matchId;
    attackFx(aEl, tEl, preview, function () {
      if (matchActive && matchState && matchState.matchId === leftId)
        sendAction({ type: 'attack', attacker: myIdx, target: targetIdx });
    }, atkSlot.card, true);
  };
  var _onHandClick = onHandClick;
  onHandClick = function (i) {
    if (!matchActive && G && G.discardMode && G.turn === 'me' && !G.over) {
      var dc = G.me.hand[i];
      if (dc && (SEALED_IDS.indexOf(dc.id) >= 0 || ['e001','e002','e003','e004'].indexOf(dc.id) >= 0) &&
          G.me.hand.some(function (c) { return SEALED_IDS.indexOf(c.id) < 0 && ['e001','e002','e003','e004'].indexOf(c.id) < 0; })) {
        say('متترميش جزء إكسوديا ولا سحر الخطة! ارمي كارت تاني عشان الخطة تكمل ⚡', 3000);
        return;
      }
    }
    if (matchActive && G && G.discardMode && G.turn === 'me' && !G.over) {
      var mc = G.me.hand[i];
      if (mc && (SEALED_IDS.indexOf(mc.id) >= 0 || ['e001','e002','e003','e004'].indexOf(mc.id) >= 0) &&
          G.me.hand.some(function (c) { return SEALED_IDS.indexOf(c.id) < 0 && ['e001','e002','e003','e004'].indexOf(c.id) < 0; })) {
        say('متترميش جزء إكسوديا ولا سحر الخطة! ارمي كارت تاني عشان الخطة تكمل ⚡', 3000);
        return;
      }
      sendAction({ type: 'discard', handIdx: i });
      return;
    }
    return _onHandClick(i);
  };
  var _onFieldClick = onFieldClick;
  onFieldClick = function (sideKey, kind, idx) {
    if (!matchActive) return _onFieldClick(sideKey, kind, idx);
    if (!G || G.over || G.busy) return;
    var side = sideKey === 'me' ? G.me : G.opp;
    var slot = kind === 'mon' ? side.mon[idx] : side.st[idx];
    if (G.turn !== 'me') {
      if (slot && !(sideKey === 'opp' && slot.faceDown)) showPreview(slot.card);
      say('دور ' + G.oppName + ' دلوقتي، استنى دورك');
      return;
    }
    if (G.tribute) {
      if (sideKey === 'me' && kind === 'mon' && slot) {
        var at = G.tribute.picked.indexOf(idx);
        if (at >= 0) G.tribute.picked.splice(at, 1);
        else G.tribute.picked.push(idx);
        if (G.tribute.picked.length >= G.tribute.need) { completeTribute(); return; }
        say('اخترت ' + G.tribute.picked.length + ' من ' + G.tribute.need + ' للتضحية، كمّل اختيارك');
        render();
      } else say('دوس على وحوشك إنت في المربعات اللي فوق عشان تضحي بيهم');
      return;
    }
    if (!slot) {
      if (sideKey === 'opp' && kind === 'mon' && G.phase === 'BP' && G.selMon >= 0) tryAttack(G.selMon, -1);
      return;
    }
    if (!(sideKey === 'opp' && slot.faceDown)) showPreview(slot.card);
    if (sideKey === 'me' && kind === 'mon') {
      if (G.phase === 'BP') {
        if (slot.faceDown) { say('الوحش مقلوب في وضع الدفاع، اقلبه في المرحلة الرئيسية الأول'); return; }
        if (slot.pos !== 'atk') { say('الوحش في وضع الدفاع، مينفعش يهاجم'); return; }
        if (slot.attacked) { say('الوحش ده هاجم الدور ده خلاص'); return; }
        G.selMon = idx; G.selHand = -1;
        var hasTarget = G.opp.mon.some(function (x) { return !!x; });
        showActions(hasTarget ? [] : [{ label: 'هجوم مباشر!', fn: function () { tryAttack(idx, -1); } }]);
        say(hasTarget ? 'اختار وحش الخصم اللي هتهاجمه' : 'مفيش وحوش عند الخصم، اهجم مباشرة على نقاط حياته!');
        render();
      } else if (inMain()) {
        G.selMon = idx; G.selHand = -1;
        if (slot.faceDown) {
          if (slot.setTurn >= G.turnCount) { showActions([]); say('لسه حاطط الوحش مقلوب الدور ده، تقدر تقلبه من الدور اللي جاي'); }
          else showActions([{ label: 'قلب واستدعاء هجوم ★' + slot.card.level,
            fn: function () { clearSelection(); sendAction({ type: 'flip', slot: idx }); } }]);
        } else if (slot.attacked) { showActions([]); say('الوحش هاجم الدور ده، مينفعش تغيّر وضعه بعد الهجوم'); }
        else if (slot.summonedTurn >= G.turnCount) { showActions([]); say('الوحش لسه مستدعى الدور ده، تغيير الوضع من الدور اللي جاي'); }
        else if (slot.posChangedTurn === G.turnCount) { showActions([]); say('غيّرت وضع الوحش الدور ده خلاص'); }
        else showActions([{ label: slot.pos === 'atk' ? 'حوّله دفاع' : 'حوّله هجوم', alt: true,
          fn: function () { clearSelection(); sendAction({ type: 'pos', slot: idx }); } }]);
        render();
      }
    } else if (sideKey === 'opp' && kind === 'mon') {
      if (G.phase === 'BP' && G.selMon >= 0) tryAttack(G.selMon, idx);
      else if (slot.faceDown) say('وحش ' + G.oppName + ' مقلوب في وضع الدفاع، قوته هتبان لما تهاجمه');
      else say('وحش ' + G.oppName + ' ★' + slot.card.level + ' ATK/' + slot.card.atk + ' DEF/' + slot.card.def);
    } else if (sideKey === 'me' && kind === 'st' && slot.faceDown && slot.card.kind === 's' && inMain()) {
      if (slot.setTurn >= G.turnCount) { showActions([]); say('مينفعش تفعّل السحر في نفس الدور اللي حطيته فيه مقلوب'); }
      else {
        var block = spellBlockReason(slot.card, G.me, G.opp);
        if (block) { showActions([]); say(block); }
        else showActions([{ label: 'تفعيل السحر',
          fn: function () { clearSelection(); sendAction({ type: 'spell', fromField: idx }); } }]);
      }
      render();
    } else if (sideKey === 'me' && kind === 'st' && slot.faceDown && slot.card.kind === 't') {
      say('فخك المقلوب جاهز، لما ' + G.oppName + ' يهاجم هتتسأل تفعّله ولا لا');
    }
  };
  // Server decides the end (incl. sealed-one win) in online matches.
  var _checkEndOnline = checkEnd;
  checkEnd = function () {
    if (matchActive) return !!(matchState && matchState.over);
    return _checkEndOnline();
  };

  // ------------------------------------------------------ auto login ------
  api('/api/me').then(function (data) {
    if (!authChoiceMade && !guestMode && data.user && form && !form.hidden) {
      applyAccount(data.user);
      enterGame(data.user.username);
      api('/api/match/current').then(function (d2) {
        if (d2.match && !d2.match.over) enterOnlineMatch(d2.match);
      }).catch(function () {});
    }
  }).catch(function () { /* not logged in: normal login screen */ });
})();
