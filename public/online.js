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
  var handledChallenges = {};

  function api(path, options) {
    options = options || {};
    options.credentials = 'same-origin';
    options.headers = { 'Content-Type': 'application/json' };
    return fetch(path, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || 'حصلت مشكلة، جرّب تاني.');
        return data;
      });
    });
  }

  // ------------------------------------------------ exclusive cards -------
  // Original cards, only ever added to the deck builder when the server says
  // this account is exclusive (/api/me -> exclusive:true).
  function art(name, sub, c1, c2, symbol) {
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="610" viewBox="0 0 420 610">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + c1 + '"/><stop offset="1" stop-color="' + c2 + '"/></linearGradient></defs>' +
      '<rect width="420" height="610" fill="url(#g)"/>' +
      '<rect x="14" y="14" width="392" height="582" fill="none" stroke="#ffd66e" stroke-width="6"/>' +
      '<rect x="30" y="30" width="360" height="550" fill="none" stroke="#fff3c4" stroke-width="2"/>' +
      symbol +
      '<text x="210" y="478" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="900" fill="#ffe9a8">' + name + '</text>' +
      '<text x="210" y="522" text-anchor="middle" font-family="sans-serif" font-size="21" font-weight="700" fill="#ffffff">' + sub + '</text>' +
      '<text x="210" y="562" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#ffd66e">حصري — عزبة أبو دراع</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  var SUN = '<circle cx="210" cy="190" r="78" fill="#ffd66e"/><circle cx="210" cy="190" r="98" fill="none" stroke="#ffd66e" stroke-width="5" stroke-dasharray="14 12"/>' +
    '<polygon points="60,410 210,250 360,410" fill="rgba(0,0,0,.38)"/><polygon points="140,410 210,320 280,410" fill="rgba(0,0,0,.45)"/>';
  var EYE = '<path d="M70 210 Q210 90 350 210 Q210 330 70 210Z" fill="none" stroke="#ffd66e" stroke-width="9"/>' +
    '<circle cx="210" cy="210" r="46" fill="#ffd66e"/><path d="M210 256 L210 360 M150 300 Q210 350 270 300" stroke="#ffd66e" stroke-width="9" fill="none"/>' +
    '<polygon points="60,420 210,300 360,420" fill="rgba(0,0,0,.38)"/>';
  var MOON = '<path d="M268 92 A118 118 0 1 0 268 330 A92 92 0 1 1 268 92Z" fill="#ffe9a8"/>' +
    '<polygon points="60,420 210,270 360,420" fill="rgba(0,0,0,.38)"/><circle cx="320" cy="120" r="9" fill="#fff"/><circle cx="110" cy="110" r="7" fill="#fff"/>';
  function partSymbol(label) {
    return '<rect x="110" y="110" width="200" height="270" rx="90" fill="rgba(0,0,0,.35)" stroke="#ffd66e" stroke-width="6"/>' +
      '<circle cx="210" cy="215" r="58" fill="none" stroke="#ffd66e" stroke-width="8"/>' +
      '<text x="210" y="330" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="900" fill="#ffe9a8">' + label + '</text>';
  }
  var EXCLUSIVE = {
    g001: { name: 'سخم-رع تنين شمس النيل', level: 10, atk: 4000, def: 4000, tributes: 3,
      fxText: 'إله مصري حصري: ينزل بـ 3 تضحيات. هجومه ودفاعه 4000.',
      img: art('سخم-رع', 'تنين شمس النيل ★10', '#7a1d00', '#1a0500', SUN) },
    g002: { name: 'أنوبيس-كا حارس بوابة الموتى', level: 10, atk: 3800, def: 3800, tributes: 3,
      fxText: 'إله مصري حصري: ينزل بـ 3 تضحيات. حارس بوابة الموتى لا يرحم.',
      img: art('أنوبيس-كا', 'حارس بوابة الموتى ★10', '#14213d', '#05070f', EYE) },
    g003: { name: 'إيزيس-نوت ملكة سماء الهرم', level: 10, atk: 3700, def: 3900, tributes: 3,
      fxText: 'إلهة مصرية حصرية: تنزل بـ 3 تضحيات. ملكة سماء الهرم.',
      img: art('إيزيس-نوت', 'ملكة سماء الهرم ★10', '#2b1055', '#0b0518', MOON) },
    x001: { name: 'المختوم الأبدي: الرأس', level: 1, atk: 1000, def: 1000, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: art('المختوم الأبدي', 'الرأس ★1', '#3d2b00', '#120c00', partSymbol('الرأس')) },
    x002: { name: 'المختوم الأبدي: الذراع اليمنى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: art('المختوم الأبدي', 'الذراع اليمنى ★1', '#3d2b00', '#120c00', partSymbol('ذراع يمنى')) },
    x003: { name: 'المختوم الأبدي: الذراع اليسرى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: art('المختوم الأبدي', 'الذراع اليسرى ★1', '#3d2b00', '#120c00', partSymbol('ذراع يسرى')) },
    x004: { name: 'المختوم الأبدي: الساق اليمنى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: art('المختوم الأبدي', 'الساق اليمنى ★1', '#3d2b00', '#120c00', partSymbol('ساق يمنى')) },
    x005: { name: 'المختوم الأبدي: الساق اليسرى', level: 1, atk: 200, def: 300, tributes: 0, sealed: true,
      fxText: 'جزء من المختوم الأبدي: اجمع الأجزاء الخمسة في إيدك وتكسب المبارزة فورًا.',
      img: art('المختوم الأبدي', 'الساق اليسرى ★1', '#3d2b00', '#120c00', partSymbol('ساق يسرى')) }
  };
  var EXCLUSIVE_IDS = Object.keys(EXCLUSIVE);
  var SEALED_IDS = ['x001', 'x002', 'x003', 'x004', 'x005'];

  var _cardOf = cardOf;
  cardOf = function (id) {
    var ex = EXCLUSIVE[id];
    if (ex) return { id: id, kind: 'm', n: 0, img: ex.img, atk: ex.atk, def: ex.def,
      level: ex.level, tributes: ex.tributes, label: ex.name, exclusive: true, sealed: !!ex.sealed };
    return _cardOf(id);
  };
  var _cardInfo = cardInfo;
  cardInfo = function (c) {
    if (c && EXCLUSIVE[c.id]) {
      var ex = EXCLUSIVE[c.id];
      return ex.name + ' • وحش مستوى ★' + ex.level + ' • ATK/' + ex.atk + ' DEF/' + ex.def + ' • ' + ex.fxText;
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

  // Deck builder: exclusive cards appear only for the exclusive account.
  var _renderGrid = renderGrid;
  renderGrid = function () {
    _renderGrid();
    if (!account || !account.exclusive || buildTab !== 'm') return;
    EXCLUSIVE_IDS.forEach(function (id) {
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
      cap.textContent = '★' + c.level + ' ' + c.atk + '/' + c.def + ' حصري';
      b.appendChild(cap);
      b.addEventListener('click', function () { buildPick = id; markSelected(); refreshBuilderBar(); });
      buildGrid.appendChild(b);
    });
  };
  var _refreshBuilderBar = refreshBuilderBar;
  refreshBuilderBar = function () {
    _refreshBuilderBar();
    var m = 0, s = 0, t = 0, lowM = 0;
    Object.keys(draft).forEach(function (id) {
      var k = id.charAt(0);
      if (k === 'm' || EXCLUSIVE[id]) { m += draft[id]; if (cardOf(id).tributes === 0) lowM += draft[id]; }
      else if (k === 's') s += draft[id];
      else t += draft[id];
    });
    buildCount.textContent = 'مجموعتك ' + draftTotal + '/40 • وحوش ' + m + ' (★4: ' + lowM + ') • سحر ' + s + ' • فخاخ ' + t +
      (lowM < 8 ? ' • ⚠ وحوش ★4 قليلة' : '');
    if (buildPick && EXCLUSIVE[buildPick]) {
      buildPreviewInfo.textContent = cardInfo(cardOf(buildPick)) +
        ' • عندك منها ' + (draft[buildPick] || 0) + ' (نسخة واحدة بس)';
      buildAdd.disabled = draftTotal >= 40 || (draft[buildPick] || 0) >= 1;
    }
  };
  // Block a second copy of an exclusive card (original handler allows 3).
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'buildAdd' && buildPick && EXCLUSIVE[buildPick] && (draft[buildPick] || 0) >= 1) {
      e.stopPropagation(); e.preventDefault();
    }
    // Accept/reject challenge: tell the server before the original handler
    // clears incomingFrom.
    if (e.target && (e.target.id === 'acceptChallenge' || e.target.id === 'rejectChallenge') &&
        incomingFrom && incomingFrom.challengeId && account) {
      api('/api/challenge/respond', { method: 'POST', body: JSON.stringify({
        id: incomingFrom.challengeId, accept: e.target.id === 'acceptChallenge' }) }).catch(function () {});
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
    account = user;
    if (user.deck && user.deck.length === 40) {
      var deck = user.deck.filter(function (id) { return user.exclusive || !EXCLUSIVE[id]; });
      if (deck.length === 40) {
        myDeckIds = deck;
        myDeckName = user.deckName || 'مجموعتي الخاصة';
        refreshDeckLine();
      }
    }
    if (user.exclusive) {
      var sub = document.querySelector('.builder .sub2');
      if (sub && sub.textContent.indexOf('حصرية') < 0)
        sub.textContent += ' • الكروت الحصرية بتاعتك موجودة في آخر تبويب الوحوش';
    }
  }
  function stripExclusiveDeck() {
    if (myDeckIds.some(function (id) { return EXCLUSIVE[id]; })) {
      myDeckIds = readyDeck(0); myDeckName = READY[0].name; refreshDeckLine();
    }
  }
  function startHeartbeat() {
    stopHeartbeat();
    if (!account) return;
    var beat = function () {
      api('/api/heartbeat', { method: 'POST', body: JSON.stringify({
        status: duel && !duel.hidden ? 'duel' : 'online' }) }).catch(function () {});
    };
    beat();
    heartbeatTimer = setInterval(beat, 15000);
  }
  function stopHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }

  var _enterGame = enterGame;
  enterGame = function (name) {
    if (!account) stripExclusiveDeck(); // guest never carries exclusive cards
    _enterGame(name);
    if (account && account.exclusive)
      greet.textContent = 'أهلًا بيك يا ' + name + ' — الكروت الحصرية مفتوحة ليك في تجهيز الورق';
    startHeartbeat();
  };
  var _doLogout = doLogout;
  doLogout = function () {
    if (account) api('/api/logout', { method: 'POST', body: '{}' }).catch(function () {});
    account = null;
    stopHeartbeat();
    stripExclusiveDeck();
    _doLogout();
  };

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
    api('/api/challenge', { method: 'POST', body: JSON.stringify({ to: player.name }) })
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
            setTimeout(function () { enterDuel(foe.name, true, 'lobby'); }, 1000);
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

  // ------------------------------------------------------ auto login ------
  api('/api/me').then(function (data) {
    if (data.user && form && !form.hidden) {
      applyAccount(data.user);
      enterGame(data.user.username);
    }
  }).catch(function () { /* not logged in: normal login screen */ });
})();
