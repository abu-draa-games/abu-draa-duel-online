// Storage layer for Abu Draa Duel Online.
// Priority:
//   1. DATABASE_URL (Postgres) if set AND the optional `pg` package is installed
//      (`npm install pg`). This is the only option that survives Render free
//      restarts/redeploys, because the free filesystem is ephemeral.
//   2. Node's built-in SQLite (node:sqlite, Node >= 22.5 / 24) -> data.sqlite
//   3. Plain JSON file (data.json) as a last-resort fallback on old Node.
// No external dependency is required for options 2 and 3.
'use strict';
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const CHALLENGE_TTL_MS = 60 * 1000;

function normUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    passHash: u.pass_hash || u.passHash,
    deck: u.deck ? (typeof u.deck === 'string' ? safeParse(u.deck) : u.deck) : null,
    deckName: u.deck_name || u.deckName || null,
    lastSeen: Number(u.last_seen || u.lastSeen || 0),
    status: u.status || 'online',
    createdAt: Number(u.created_at || u.createdAt || 0),
  };
}
function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }
function normChallenge(c) {
  if (!c) return null;
  return {
    id: c.id,
    fromId: c.from_id != null ? c.from_id : c.fromId,
    toId: c.to_id != null ? c.to_id : c.toId,
    fromName: c.from_name || c.fromName || '',
    toName: c.to_name || c.toName || '',
    status: c.status,
    createdAt: Number(c.created_at || c.createdAt || 0),
  };
}

// ---------------------------------------------------------------- SQLite ----
function sqliteStore() {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, 'data.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      pass_hash TEXT NOT NULL,
      deck TEXT, deck_name TEXT,
      last_seen INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'online',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      from_name TEXT NOT NULL, to_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL
    );
  `);
  const q = (sql) => db.prepare(sql);
  return {
    kind: 'sqlite',
    async createUser({ email, username, passHash }) {
      try {
        const r = q(`INSERT INTO users (email, username, username_lower, pass_hash, created_at)
                     VALUES (?, ?, ?, ?, ?)`).run(email, username, username.toLowerCase(), passHash, Date.now());
        return normUser(q('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid)));
      } catch (e) {
        if (/UNIQUE/i.test(e.message)) { const err = new Error('exists'); err.code = 'exists'; throw err; }
        throw e;
      }
    },
    async getUserByLogin(loginLower) {
      return normUser(q('SELECT * FROM users WHERE email = ? OR username_lower = ?').get(loginLower, loginLower));
    },
    async getUserById(id) { return normUser(q('SELECT * FROM users WHERE id = ?').get(id)); },
    async getUserByUsernameLower(lower) {
      return normUser(q('SELECT * FROM users WHERE username_lower = ?').get(lower));
    },
    async createSession(tokenHash, userId, expiresAt) {
      q('INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenHash, userId, expiresAt);
    },
    async getSessionUserId(tokenHash) {
      const row = q('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash);
      if (!row || row.expires_at < Date.now()) return null;
      return row.user_id;
    },
    async deleteSession(tokenHash) { q('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); },
    async touchPresence(userId, status) {
      q('UPDATE users SET last_seen = ?, status = ? WHERE id = ?').run(Date.now(), status || 'online', userId);
    },
    async listOnline(sinceMs) {
      return q('SELECT username, last_seen, status FROM users WHERE last_seen >= ? ORDER BY username')
        .all(sinceMs).map((r) => ({ username: r.username, lastSeen: r.last_seen, busy: r.status === 'duel' }));
    },
    async saveDeck(userId, deck, deckName) {
      q('UPDATE users SET deck = ?, deck_name = ? WHERE id = ?')
        .run(JSON.stringify(deck), deckName || null, userId);
    },
    async createChallenge(from, to) {
      q(`UPDATE challenges SET status = 'expired' WHERE status = 'pending' AND created_at < ?`)
        .run(Date.now() - CHALLENGE_TTL_MS);
      const dup = q(`SELECT id FROM challenges WHERE from_id = ? AND to_id = ? AND status = 'pending'`)
        .get(from.id, to.id);
      if (dup) return normChallenge(q('SELECT * FROM challenges WHERE id = ?').get(dup.id));
      const r = q(`INSERT INTO challenges (from_id, to_id, from_name, to_name, created_at)
                   VALUES (?, ?, ?, ?, ?)`).run(from.id, to.id, from.username, to.username, Date.now());
      return normChallenge(q('SELECT * FROM challenges WHERE id = ?').get(Number(r.lastInsertRowid)));
    },
    async listChallenges(userId) {
      q(`UPDATE challenges SET status = 'expired' WHERE status = 'pending' AND created_at < ?`)
        .run(Date.now() - CHALLENGE_TTL_MS);
      return q(`SELECT * FROM challenges WHERE (to_id = ? OR from_id = ?) AND created_at >= ?
                ORDER BY id DESC LIMIT 20`).all(userId, userId, Date.now() - 5 * 60 * 1000).map(normChallenge);
    },
    async respondChallenge(id, userId, accept) {
      const c = normChallenge(q('SELECT * FROM challenges WHERE id = ?').get(id));
      if (!c || c.toId !== userId || c.status !== 'pending') return null;
      if (Date.now() - c.createdAt > CHALLENGE_TTL_MS) {
        q(`UPDATE challenges SET status = 'expired' WHERE id = ?`).run(id);
        return { ...c, status: 'expired' };
      }
      const status = accept ? 'accepted' : 'rejected';
      q('UPDATE challenges SET status = ? WHERE id = ?').run(status, id);
      return { ...c, status };
    },
  };
}

// ------------------------------------------------------------------ JSON ----
function jsonStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'data.json');
  let data = { users: [], sessions: {}, challenges: [], nextUserId: 1, nextChallengeId: 1 };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* fresh */ }
  const save = () => fs.writeFileSync(file, JSON.stringify(data));
  const byId = (id) => data.users.find((u) => u.id === id) || null;
  return {
    kind: 'json',
    async createUser({ email, username, passHash }) {
      if (data.users.some((u) => u.email === email || u.username.toLowerCase() === username.toLowerCase())) {
        const err = new Error('exists'); err.code = 'exists'; throw err;
      }
      const u = { id: data.nextUserId++, email, username, passHash, deck: null, deckName: null,
                  lastSeen: 0, status: 'online', createdAt: Date.now() };
      data.users.push(u); save(); return normUser(u);
    },
    async getUserByLogin(loginLower) {
      return normUser(data.users.find((u) => u.email === loginLower || u.username.toLowerCase() === loginLower));
    },
    async getUserById(id) { return normUser(byId(id)); },
    async getUserByUsernameLower(lower) {
      return normUser(data.users.find((u) => u.username.toLowerCase() === lower));
    },
    async createSession(tokenHash, userId, expiresAt) { data.sessions[tokenHash] = { userId, expiresAt }; save(); },
    async getSessionUserId(tokenHash) {
      const s = data.sessions[tokenHash];
      return s && s.expiresAt >= Date.now() ? s.userId : null;
    },
    async deleteSession(tokenHash) { delete data.sessions[tokenHash]; save(); },
    async touchPresence(userId, status) {
      const u = byId(userId); if (u) { u.lastSeen = Date.now(); u.status = status || 'online'; save(); }
    },
    async listOnline(sinceMs) {
      return data.users.filter((u) => u.lastSeen >= sinceMs)
        .map((u) => ({ username: u.username, lastSeen: u.lastSeen, busy: u.status === 'duel' }));
    },
    async saveDeck(userId, deck, deckName) {
      const u = byId(userId); if (u) { u.deck = deck; u.deckName = deckName || null; save(); }
    },
    async createChallenge(from, to) {
      const now = Date.now();
      data.challenges.forEach((c) => { if (c.status === 'pending' && now - c.createdAt > CHALLENGE_TTL_MS) c.status = 'expired'; });
      let c = data.challenges.find((x) => x.fromId === from.id && x.toId === to.id && x.status === 'pending');
      if (!c) {
        c = { id: data.nextChallengeId++, fromId: from.id, toId: to.id, fromName: from.username,
              toName: to.username, status: 'pending', createdAt: now };
        data.challenges.push(c);
      }
      save(); return normChallenge(c);
    },
    async listChallenges(userId) {
      const now = Date.now();
      data.challenges.forEach((c) => { if (c.status === 'pending' && now - c.createdAt > CHALLENGE_TTL_MS) c.status = 'expired'; });
      save();
      return data.challenges.filter((c) => (c.toId === userId || c.fromId === userId) && now - c.createdAt < 5 * 60 * 1000)
        .slice(-20).reverse().map(normChallenge);
    },
    async respondChallenge(id, userId, accept) {
      const c = data.challenges.find((x) => x.id === id);
      if (!c || c.toId !== userId || c.status !== 'pending') return null;
      c.status = Date.now() - c.createdAt > CHALLENGE_TTL_MS ? 'expired' : accept ? 'accepted' : 'rejected';
      save(); return normChallenge(c);
    },
  };
}

// --------------------------------------------------------------- Postgres ---
// Only used when DATABASE_URL is set AND `pg` is installed (npm install pg).
// Written against the same interface; if pg is missing we log a clear warning
// and fall back to SQLite so the game still boots.
async function pgStore(url) {
  let pg;
  try { pg = require('pg'); } catch {
    console.warn('[db] DATABASE_URL is set but the optional "pg" package is not installed. ' +
      'Run `npm install pg` to use Postgres. Falling back to local SQLite (ephemeral on Render free).');
    return null;
  }
  const pool = new pg.Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
      deck TEXT, deck_name TEXT, last_seen BIGINT NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'online', created_at BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges (
      id SERIAL PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      from_name TEXT NOT NULL, to_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at BIGINT NOT NULL);`);
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0] || null;
  const all = async (sql, params) => (await pool.query(sql, params)).rows;
  return {
    kind: 'postgres',
    async createUser({ email, username, passHash }) {
      try {
        return normUser(await one(
          `INSERT INTO users (email, username, username_lower, pass_hash, created_at)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [email, username, username.toLowerCase(), passHash, Date.now()]));
      } catch (e) {
        if (e.code === '23505') { const err = new Error('exists'); err.code = 'exists'; throw err; }
        throw e;
      }
    },
    async getUserByLogin(l) { return normUser(await one('SELECT * FROM users WHERE email=$1 OR username_lower=$1', [l])); },
    async getUserById(id) { return normUser(await one('SELECT * FROM users WHERE id=$1', [id])); },
    async getUserByUsernameLower(l) { return normUser(await one('SELECT * FROM users WHERE username_lower=$1', [l])); },
    async createSession(t, userId, exp) {
      await pool.query(`INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)
                        ON CONFLICT (token_hash) DO UPDATE SET user_id=$2, expires_at=$3`, [t, userId, exp]);
    },
    async getSessionUserId(t) {
      const r = await one('SELECT user_id, expires_at FROM sessions WHERE token_hash=$1', [t]);
      return r && Number(r.expires_at) >= Date.now() ? r.user_id : null;
    },
    async deleteSession(t) { await pool.query('DELETE FROM sessions WHERE token_hash=$1', [t]); },
    async touchPresence(userId, status) {
      await pool.query('UPDATE users SET last_seen=$1, status=$2 WHERE id=$3', [Date.now(), status || 'online', userId]);
    },
    async listOnline(sinceMs) {
      return (await all('SELECT username,last_seen,status FROM users WHERE last_seen>=$1 ORDER BY username', [sinceMs]))
        .map((r) => ({ username: r.username, lastSeen: Number(r.last_seen), busy: r.status === 'duel' }));
    },
    async saveDeck(userId, deck, deckName) {
      await pool.query('UPDATE users SET deck=$1, deck_name=$2 WHERE id=$3', [JSON.stringify(deck), deckName || null, userId]);
    },
    async createChallenge(from, to) {
      await pool.query(`UPDATE challenges SET status='expired' WHERE status='pending' AND created_at<$1`,
        [Date.now() - CHALLENGE_TTL_MS]);
      const dup = await one(`SELECT * FROM challenges WHERE from_id=$1 AND to_id=$2 AND status='pending'`, [from.id, to.id]);
      if (dup) return normChallenge(dup);
      return normChallenge(await one(
        `INSERT INTO challenges (from_id,to_id,from_name,to_name,created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [from.id, to.id, from.username, to.username, Date.now()]));
    },
    async listChallenges(userId) {
      await pool.query(`UPDATE challenges SET status='expired' WHERE status='pending' AND created_at<$1`,
        [Date.now() - CHALLENGE_TTL_MS]);
      return (await all(`SELECT * FROM challenges WHERE (to_id=$1 OR from_id=$1) AND created_at>=$2
                         ORDER BY id DESC LIMIT 20`, [userId, Date.now() - 5 * 60 * 1000])).map(normChallenge);
    },
    async respondChallenge(id, userId, accept) {
      const c = normChallenge(await one('SELECT * FROM challenges WHERE id=$1', [id]));
      if (!c || c.toId !== userId || c.status !== 'pending') return null;
      const status = Date.now() - c.createdAt > CHALLENGE_TTL_MS ? 'expired' : accept ? 'accepted' : 'rejected';
      await pool.query('UPDATE challenges SET status=$1 WHERE id=$2', [status, id]);
      return { ...c, status };
    },
  };
}

async function openStore() {
  if (process.env.DATABASE_URL) {
    const store = await pgStore(process.env.DATABASE_URL).catch((e) => {
      console.warn('[db] Postgres connection failed, falling back to local SQLite:', e.message);
      return null;
    });
    if (store) return store;
  }
  try {
    return sqliteStore();
  } catch (e) {
    console.warn('[db] node:sqlite unavailable (' + e.message + '), falling back to data.json');
    return jsonStore();
  }
}

module.exports = { openStore, CHALLENGE_TTL_MS };
