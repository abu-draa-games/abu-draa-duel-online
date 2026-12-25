// Abu Draa Duel Online — server version of the exact exported game.
// Zero external dependencies: Node built-ins only (http, crypto, fs, zlib,
// node:sqlite). Developer: Mohamed Alnaghi
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { openStore } = require('./db');
const duel = require('./duel');

const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 30;
const ONLINE_WINDOW_MS = 45 * 1000; // heartbeat every ~15s from the client
const EXCLUSIVE_EMAIL = 'mohamedalnaghiii@gmail.com';
const EXCLUSIVE_USERNAME = 'Mohamed Alnaghi';
const EXCLUSIVE_IDS = ['g001', 'g002', 'g003', 'x001', 'x002', 'x003', 'x004', 'x005', 'e001', 'e002', 'e003', 'e004'];
// Mohamed's private ready deck — only ever sent to the exclusive account.
// 22 monsters (3 gods + 5 sealed parts + strongest rare monsters, with
// 2400-ATK normal-summon monsters as tribute fodder) + 10 spells + 8 traps.
const SPECIAL_DECK_NAME = 'مجموعة محمد الخاصة ⭐';
const SPECIAL_DECK = [
  'g001', 'g002', 'g003', 'x001', 'x002', 'x003', 'x004', 'x005',
  'm067', 'm074', 'm056', 'm023',           // ★4 ATK/2400, تنزل عادي
  'm031', 'm004', 'm047',                   // ★6 ATK/2700
  'm020', 'm089', 'm091', 'm081', 'm013', 'm040', 'm093', // نادرة 3000-3500
  's003', 's008', 's013',                   // تدمير أقوى وحش عند الخصم
  's005', 's010', 's015',                   // استدعاء خاص من غير تضحية
  's002', 's007', 's004', 's001',           // سحب / قوة / شفاء
  't002', 't006', 't010',                   // تدمير الوحش المهاجم
  't001', 't005', 't003', 't007', 't004',   // إلغاء / تنصيف هجوم / ضرر
];
// Second private deck: built to assemble the sealed one in ~2-3 turns — search,
// draw and recover spells, high-DEF stall monsters, stall traps.
const EXODIA_DECK_NAME = 'مجموعة إكسوديا 🧩';
const EXODIA_DECK = [
  'x001', 'x002', 'x003', 'x004', 'x005',
  'm068', 'm028', 'm012', 'm038', 'm071', 'm026', 'm067', 'm050', 'm074', // دفاع عالي
  'e001', 'e001', 'e001',   // بحث عن جزئين من المختوم
  'e002', 'e002', 'e002',   // سحب 3 كروت
  'e003', 'e003', 'e003',   // إحياء/بحث عن جزئين من المختوم
  'e004', 'e004', 'e004',   // بحث عن جزء + سحب كارتين
  's002', 's007', 's012', 's017', // سحب كارت
  's003', 's008',           // تدمير أقوى وحش عند الخصم
  't001', 't005', 't009', 't013', // إلغاء هجوم
  't002', 't006', 't010',   // تدمير المهاجم
  't003',                  // تنصيف هجوم
];
const SPECIAL_DECK_VERSION = 'fast-exodia-v1.4';
const SPECIAL_DECKS = [
  { name: SPECIAL_DECK_NAME, deck: SPECIAL_DECK },
  { name: EXODIA_DECK_NAME, deck: EXODIA_DECK },
];

let store = null;

// ------------------------------------------------------------- passwords ----
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return ['scrypt', 16384, 8, 1, salt.toString('base64'), hash.toString('base64')].join('$');
}
function verifyPassword(password, stored) {
  try {
    const [, N, r, p, saltB64, hashB64] = String(stored).split('$');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length,
      { N: Number(N), r: Number(r), p: Number(p) });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

// -------------------------------------------------------------- sessions ----
function newSessionToken() { return crypto.randomBytes(32).toString('base64url'); }
function tokenHash(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function sessionCookie(req, token, maxAgeSec) {
  const secure = req.headers['x-forwarded-proto'] === 'https';
  return `sid=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}` +
    (secure ? '; Secure' : '');
}
async function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const userId = await store.getSessionUserId(tokenHash(token));
  if (!userId) return null;
  return store.getUserById(userId);
}
async function startSession(req, res, userId) {
  const token = newSessionToken();
  await store.createSession(tokenHash(token), userId, Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  res.setHeader('Set-Cookie', sessionCookie(req, token, SESSION_DAYS * 24 * 3600));
}

// -------------------------------------------------------------- exclusive ---
function isExclusive(user) {
  if (!user) return false;
  return String(user.email || '').toLowerCase() === EXCLUSIVE_EMAIL ||
    String(user.username || '').trim() === EXCLUSIVE_USERNAME;
}
function currentSpecialDeck(name) {
  const sd = SPECIAL_DECKS.find((d) => d.name === name);
  return sd ? sd.deck.slice() : null;
}
function looksLikeOldExodia(deck) {
  if (!Array.isArray(deck)) return false;
  const has = (id) => deck.includes(id);
  // Pre-v1.4 saved Exodia deck: sealed parts + old engine, no e004 نداء المختوم.
  return ['x001','x002','x003','x004','x005','e001','e002','e003'].every(has) && !has('e004');
}
function migratedDeck(user) {
  if (!isExclusive(user)) return { deck: user.deck || null, updated: false };
  const fresh = currentSpecialDeck(user.deckName);
  if (fresh) return { deck: fresh, updated: JSON.stringify(fresh) !== JSON.stringify(user.deck || []) };
  if (looksLikeOldExodia(user.deck)) return { deck: EXODIA_DECK.slice(), updated: true, name: EXODIA_DECK_NAME };
  return { deck: user.deck || null, updated: false };
}
async function persistMigratedDeck(user) {
  const m = migratedDeck(user);
  if (m.updated) {
    user.deck = m.deck; if (m.name) user.deckName = m.name;
    try { await store.saveDeck(user.id, user.deck, user.deckName); } catch {}
  }
  return m;
}
function publicUser(user) {
  const exclusive = isExclusive(user);
  // Defense in depth: a non-exclusive account never receives exclusive card
  // ids or a private deck name, even if its saved deck somehow contains them.
  const mig = migratedDeck(user);
  const deck = exclusive ? mig.deck
    : (Array.isArray(user.deck) ? user.deck.filter((id) => !EXCLUSIVE_IDS.includes(id)) : null);
  const deckName = (!exclusive && SPECIAL_DECKS.some((d) => d.name === user.deckName))
    ? null : (user.deckName || null);
  return {
    username: user.username,
    email: user.email,
    exclusive,
    deck,
    deckName: exclusive && mig.name ? mig.name : deckName,
    deckUpdated: exclusive && mig.updated,
    specialDeckVersion: exclusive ? SPECIAL_DECK_VERSION : null,
    // Private ready deck: exclusive account only, never sent to anyone else.
    specialDeck: exclusive ? { name: SPECIAL_DECK_NAME, deck: SPECIAL_DECK.slice() } : null,
    specialDecks: exclusive
      ? SPECIAL_DECKS.map((d) => ({ name: d.name, deck: d.deck.slice() })) : null,
  };
}

// ---------------------------------------------------------------- helpers ---
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(new Error('too-large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('bad-json')); }
    });
    req.on('error', reject);
  });
}
// Simple in-memory rate limit for auth endpoints (per IP).
const authHits = new Map();
function rateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '?').split(',')[0].trim();
  const now = Date.now();
  const hits = (authHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  hits.push(now); authHits.set(ip, hits);
  return hits.length > 30;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function cleanUsername(v) { return String(v || '').trim().replace(/\s+/g, ' '); }

function validDeck(deck, exclusive) {
  if (!Array.isArray(deck) || deck.length < 1 || deck.length > 60) return 'المجموعة لازم تكون من 1 لـ 60 كارت.';
  const counts = {};
  for (const id of deck) {
    if (typeof id !== 'string') return 'في كارت مش معروف في المجموعة.';
    if (EXCLUSIVE_IDS.includes(id)) {
      if (!exclusive) return 'في كروت حصرية مش متاحة لحسابك.';
    } else {
      const m = /^([mst])(\d{3})$/.exec(id);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 100) return 'في كارت مش معروف في المجموعة: ' + id;
    }
    counts[id] = (counts[id] || 0) + 1;
    const max = id[0] === 'e' ? 3 : EXCLUSIVE_IDS.includes(id) ? 1 : 3;
    if (counts[id] > max) return 'ممنوع أكتر من ' + max + ' نسخة من نفس الكارت.';
  }
  return null;
}

function matchDeck(user, supplied, suppliedName) {
  // Client sends its current 40-card deck with the challenge/accept so the
  // exact deck on screen is used; otherwise the saved deck, else a default.
  if (isExclusive(user)) {
    const fresh = currentSpecialDeck(suppliedName) || currentSpecialDeck(user.deckName);
    if (fresh) return fresh;
    if (looksLikeOldExodia(supplied) || looksLikeOldExodia(user.deck)) return EXODIA_DECK.slice();
  }
  for (const cand of [supplied, user.deck]) {
    if (Array.isArray(cand) && cand.length === 40 && !validDeck(cand, isExclusive(user))) return cand;
  }
  return duel.defaultDeck();
}

// ------------------------------------------------------------------- API ----
async function api(req, res, pathname) {
  const method = req.method;
  try {
    if (method === 'POST' && (pathname === '/api/register' || pathname === '/api/login')) {
      if (rateLimited(req)) return sendJson(res, 429, { error: 'محاولات كتير، استنى شوية وجرّب تاني.' });
      const body = await readBody(req);
      const password = String(body.password || '');
      if (pathname === '/api/register') {
        const email = String(body.email || '').trim().toLowerCase();
        const username = cleanUsername(body.username);
        if (!EMAIL_RE.test(email)) return sendJson(res, 400, { error: 'اكتب إيميل صحيح.' });
        if (username.length < 2 || username.length > 32)
          return sendJson(res, 400, { error: 'اسم المستخدم لازم يكون من 2 لـ 32 حرف.' });
        if (password.length < 6) return sendJson(res, 400, { error: 'كلمة السر لازم تكون 6 حروف أو أرقام على الأقل.' });
        let user;
        try {
          user = await store.createUser({ email, username, passHash: hashPassword(password) });
        } catch (e) {
          if (e.code === 'exists') return sendJson(res, 409, { error: 'الإيميل أو اسم المستخدم مستخدم قبل كده.' });
          throw e;
        }
        await store.touchPresence(user.id, 'online');
        await startSession(req, res, user.id);
        return sendJson(res, 201, { user: publicUser(user) });
      }
      // login: username OR email + password
      const login = String(body.username || body.email || body.login || '').trim().toLowerCase();
      if (!login || !password) return sendJson(res, 400, { error: 'اكتب اسم المستخدم وكلمة السر.' });
      const user = await store.getUserByLogin(login);
      if (!user || !verifyPassword(password, user.passHash))
        return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة السر غلط.' });
      await persistMigratedDeck(user);
      await store.touchPresence(user.id, 'online');
      await startSession(req, res, user.id);
      return sendJson(res, 200, { user: publicUser(user) });
    }

    if (method === 'POST' && pathname === '/api/logout') {
      const token = parseCookies(req).sid;
      if (token) await store.deleteSession(tokenHash(token));
      res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/special-deck') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      if (!isExclusive(user)) return sendJson(res, 403, { error: 'المجموعة دي خاصة ومش متاحة لحسابك.' });
      return sendJson(res, 200, { name: SPECIAL_DECK_NAME, deck: SPECIAL_DECK.slice(),
        decks: SPECIAL_DECKS.map((d) => ({ name: d.name, deck: d.deck.slice() })) });
    }

    const artMatch = /^\/api\/exclusive\/cards\/(xfull|[gx]00[1-5])\.webp$/.exec(pathname);
    if ((method === 'GET' || method === 'HEAD') && artMatch) {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const id = artMatch[1];
      let allowed = isExclusive(user);
      if (!allowed) {
        // Opponent may only see the art once Mohamed actually reveals that
        // card face-up in their shared duel; otherwise it stays hidden.
        const m = duel.matchForUser(user.id);
        if (m) {
          const revealed = m.players.some((pl) =>
            pl.mon.some((slot) => slot && slot.id === id && !slot.faceDown));
          const last = m.lastAction || {};
          allowed = revealed || last.cardId === id || last.targetId === id || m.sealedWinBy!=null;
        }
      }
      if (!allowed) return sendJson(res, 403, { error: 'الكارت ده حصري ومش متاح لحسابك.' });
      const buf = fs.readFileSync(path.join(__dirname, 'private-assets', 'exclusive', id + '.webp'));
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400',
        'Content-Length': buf.length });
      return res.end(method === 'HEAD' ? undefined : buf);
    }

    if (method === 'GET' && pathname === '/api/me') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      await persistMigratedDeck(user);
      return sendJson(res, 200, { user: publicUser(user) });
    }

    if (method === 'POST' && pathname === '/api/heartbeat') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const body = await readBody(req).catch(() => ({}));
      await store.touchPresence(user.id, body.status === 'duel' ? 'duel' : 'online');
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/online') {
      const user = await currentUser(req);
      if (user) await store.touchPresence(user.id, user.status === 'duel' ? 'duel' : 'online');
      const players = await store.listOnline(Date.now() - ONLINE_WINDOW_MS);
      return sendJson(res, 200, { players, me: user ? user.username : null });
    }

    if (method === 'POST' && pathname === '/api/deck') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const body = await readBody(req);
      const err = validDeck(body.deck, isExclusive(user));
      if (err) return sendJson(res, 400, { error: err });
      const deckName = cleanUsername(body.deckName).slice(0, 60) || null;
      if (!isExclusive(user) && SPECIAL_DECKS.some((d) => d.name === deckName))
        return sendJson(res, 400, { error: 'المجموعة دي خاصة ومش متاحة لحسابك.' });
      const fresh = isExclusive(user) ? currentSpecialDeck(deckName) : null;
      const deckToSave = fresh || (isExclusive(user) && looksLikeOldExodia(body.deck) ? EXODIA_DECK.slice() : body.deck);
      const nameToSave = !fresh && deckToSave !== body.deck ? EXODIA_DECK_NAME : deckName;
      await store.saveDeck(user.id, deckToSave, nameToSave);
      return sendJson(res, 200, { ok: true, deck: deckToSave, deckName: nameToSave, deckUpdated: deckToSave !== body.deck });
    }
    if (method === 'GET' && pathname === '/api/deck') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const pub = publicUser(user);
      return sendJson(res, 200, { deck: pub.deck, deckName: pub.deckName });
    }

    if (method === 'POST' && pathname === '/api/challenge') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const body = await readBody(req);
      const toName = cleanUsername(body.to || body.username);
      const to = await store.getUserByUsernameLower(toName.toLowerCase());
      if (!to) return sendJson(res, 404, { error: 'اللاعب ده مش موجود.' });
      if (to.id === user.id) return sendJson(res, 400, { error: 'مينفعش تتحدى نفسك.' });
      if (Date.now() - to.lastSeen > ONLINE_WINDOW_MS)
        return sendJson(res, 409, { error: to.username + ' مش أونلاين دلوقتي.' });
      const challenge = await store.createChallenge(user, to);
      duel.pendingDecks.set(challenge.id, matchDeck(user, body.deck, body.deckName));
      return sendJson(res, 201, { challenge });
    }

    if (method === 'GET' && pathname === '/api/challenges') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const all = await store.listChallenges(user.id);
      return sendJson(res, 200, {
        incoming: all.filter((c) => c.toId === user.id),
        outgoing: all.filter((c) => c.fromId === user.id),
      });
    }

    if (method === 'POST' && pathname === '/api/challenge/respond') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const body = await readBody(req);
      const challenge = await store.respondChallenge(Number(body.id), user.id, body.accept === true);
      if (!challenge) return sendJson(res, 404, { error: 'التحدي ده مش موجود أو خلص.' });
      let match = null;
      if (challenge.status === 'accepted') {
        const from = await store.getUserById(challenge.fromId);
        const fromDeck = duel.pendingDecks.get(challenge.id) || matchDeck(from, null);
        duel.pendingDecks.delete(challenge.id);
        // TRUE synced 1v1: one authoritative match both players join.
        // Challenger (from) is player 0 and starts; accepter is player 1.
        const m = duel.createMatch(from, user, fromDeck, matchDeck(user, body.deck, body.deckName));
        await store.touchPresence(from.id, 'duel');
        await store.touchPresence(user.id, 'duel');
        match = duel.stateFor(m, 1);
      } else {
        duel.pendingDecks.delete(challenge.id);
      }
      return sendJson(res, 200, { challenge, match });
    }

    if (method === 'GET' && pathname === '/api/match/current') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const m = duel.matchForUser(user.id);
      if (!m) return sendJson(res, 200, { match: null });
      const idx = m.players.findIndex((p) => p.userId === user.id);
      duel.touch(m, idx);
      return sendJson(res, 200, { match: duel.stateFor(m, idx) });
    }

    if (method === 'POST' && pathname === '/api/match/action') {
      const user = await currentUser(req);
      if (!user) return sendJson(res, 401, { error: 'مش مسجل دخول.' });
      const body = await readBody(req);
      const m = duel.matchForUser(user.id);
      if (!m) return sendJson(res, 404, { error: 'مفيش مبارزة شغالة.' });
      const idx = m.players.findIndex((p) => p.userId === user.id);
      const result = duel.applyAction(m, idx, body.action || body);
      if (typeof result === 'string') return sendJson(res, 400, { error: result, match: duel.stateFor(m, idx) });
      const cur = (result && result.rematchMatch) || m;
      const curIdx = cur.players.findIndex((p) => p.userId === user.id);
      if (cur.over) await store.touchPresence(user.id, 'online');
      return sendJson(res, 200, { match: duel.stateFor(cur, curIdx) });
    }

    return sendJson(res, 404, { error: 'مش موجود.' });
  } catch (e) {
    if (e.message === 'bad-json') return sendJson(res, 400, { error: 'بيانات مش مظبوطة.' });
    if (e.message === 'too-large') return sendJson(res, 413, { error: 'البيانات كبيرة قوي.' });
    console.error('[api]', pathname, e);
    return sendJson(res, 500, { error: 'حصلت مشكلة في السيرفر، جرّب تاني.' });
  }
}

// ---------------------------------------------------------------- static ----
const PUBLIC = path.join(__dirname, 'public');
const staticCache = new Map();
function serveStatic(req, res, pathname) {
  const name = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  if (!['index.html', 'online.js'].includes(name) && !/^assets\/cards\/[A-Za-z0-9_.-]+\.webp$/.test(name)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('مش موجود');
  }
  if (!staticCache.has(name)) {
    let buf;
    try { buf = fs.readFileSync(path.join(PUBLIC, name)); }
    catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('مش موجود'); }
    staticCache.set(name, { buf, gz: zlib.gzipSync(buf, { level: 9 }) });
  }
  const { buf, gz } = staticCache.get(name);
  const type = name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.webp') ? 'image/webp' : 'text/html; charset=utf-8';
  const headers = { 'Content-Type': type, 'Cache-Control': name.endsWith('.webp') ? 'public, max-age=604800' : 'no-cache' };
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gz.length;
    res.writeHead(200, headers);
    return res.end(req.method === 'HEAD' ? undefined : gz);
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

async function main() {
  store = await openStore();
  console.log('[db] storage:', store.kind,
    store.kind === 'postgres' ? '(persistent)' : '(local file — EPHEMERAL on Render free, see README)');
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/healthz') return sendJson(res, 200, { ok: true, storage: store.kind });
    if (pathname.startsWith('/api/')) return api(req, res, pathname);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
    res.writeHead(405); res.end();
  });
  server.listen(PORT, () => console.log(`Abu Draa Duel Online listening on :${PORT}`));
}
main().catch((e) => { console.error(e); process.exit(1); });
