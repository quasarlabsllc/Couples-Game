'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const { DECKS, TYPES, GAMES, SHELVES, SIPS_GAMES, LABELS, AVATARS, COLORS, eligibility, recommend, VARIANTS, DRAFT, DRAFT_ORDER } = require('./decks');
const C = require('./couple');

if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to your Neon connection string first.');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, ssl: { rejectUnauthorized: true } });
const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MODE_IDS = Object.keys(DECKS);
const LANGS = ['en', 'pt'];
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CARD_INDEX = {};
for (const pack of MODE_IDS) {
  for (const c of DECKS[pack]) CARD_INDEX[c.id] = { ...c, mode: pack, type: TYPES[pack] };
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function randomCode(len) {
  let out = '';
  for (const b of crypto.randomBytes(len)) out += CODE_CHARS[b % CODE_CHARS.length];
  return out;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  // Vercel may have parsed the body already
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 120000) { req.destroy(); reject(new HttpError(413, 'Request too large')); }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function cleanText(s) {
  return typeof s === 'string' ? s.trim().slice(0, 280) : '';
}

function normalize(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, avatar: u.avatar, color: u.color, lang: u.lang, friendCode: u.friend_code,
    photo: u.photo && u.use_photo !== false ? u.photo : null, username: u.username || null,
  };
}
// the signed-in player's own view: also includes the saved photo (even when an emoji is showing) and account info
// Usernames (comma-separated, set in the ADMIN_USERNAMES env var) that may read the bug-report inbox.
const ADMINS = String(process.env.ADMIN_USERNAMES || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const isAdmin = (u) => !!u.username && ADMINS.includes(String(u.username).toLowerCase());
function selfUser(u) {
  return { ...publicUser(u), savedPhoto: u.photo || null, usePhoto: u.use_photo !== false, email: u.email || null, hasAccount: !!u.password_hash, admin: isAdmin(u) };
}

/* ---------- accounts: passwords and email codes ---------- */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
// Email confirmation turns on when an email provider (Resend) is configured. Without one, codes print to the server log.
const VERIFY_REQUIRED = !!process.env.RESEND_API_KEY;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}
const hashCode = (email, kind, code) => crypto.createHash('sha256').update(`${email.toLowerCase()}|${kind}|${code}`).digest('hex');

async function sendEmail(to, subject, text) {
  if (!process.env.RESEND_API_KEY) { console.log(`[email to ${to}] ${subject}: ${text}`); return; }
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM || 'Between Us <no-reply@example.com>', to: [to], subject, text }),
    });
    if (!r.ok) console.error('Email failed', r.status, await r.text());
  } catch (e) { console.error('Email failed', e.message); }
}

async function sendCode(email, kind) {
  const code = String(crypto.randomInt(100000, 1000000));
  await pool.query(
    `INSERT INTO auth_codes (email, kind, code_hash, expires_at, attempts) VALUES ($1, $2, $3, now() + interval '15 minutes', 0)
     ON CONFLICT (email, kind) DO UPDATE SET code_hash = $3, expires_at = now() + interval '15 minutes', attempts = 0`,
    [email.toLowerCase(), kind, hashCode(email, kind, code)]);
  const what = kind === 'reset' ? 'reset your password' : 'confirm your email';
  await sendEmail(email, `Your Between Us code: ${code}`, `Use this code to ${what}: ${code}\n\nIt expires in 15 minutes. If you did not ask for it, ignore this email.`);
}

async function checkCode(email, kind, code) {
  const { rows } = await pool.query('SELECT * FROM auth_codes WHERE email = $1 AND kind = $2', [email.toLowerCase(), kind]);
  const row = rows[0];
  if (!row || new Date(row.expires_at) < new Date()) fail(400, 'That code expired. Ask for a new one.');
  if (row.attempts >= 5) fail(429, 'Too many tries. Ask for a new code.');
  if (row.code_hash !== hashCode(email, kind, String(code || '').trim())) {
    await pool.query('UPDATE auth_codes SET attempts = attempts + 1 WHERE email = $1 AND kind = $2', [email.toLowerCase(), kind]);
    fail(400, 'That code is not right.');
  }
  await pool.query('DELETE FROM auth_codes WHERE email = $1 AND kind = $2', [email.toLowerCase(), kind]);
}

function cleanCredentials(body) {
  const email = String(body.email ?? '').trim();
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  if (!EMAIL_RE.test(email) || email.length > 120) fail(400, 'Enter a valid email');
  if (!USERNAME_RE.test(username)) fail(400, 'Username: 3 to 20 letters, numbers or _');
  if (password.length < 8 || password.length > 100) fail(400, 'Password must be at least 8 characters');
  return { email, username, password };
}

async function newSession(res, status, user) {
  return send(res, status, { token: user.token, user: selfUser(user) });
}

function cleanProfile(body, partial) {
  const out = {};
  const want = (k) => !partial || body[k] !== undefined;
  if (want('name')) {
    const name = String(body.name ?? '').trim();
    if (name.length < 1 || name.length > 24) fail(400, 'Name must be 1 to 24 characters');
    out.name = name;
  }
  if (want('avatar')) {
    if (!AVATARS.includes(body.avatar)) fail(400, 'Pick an avatar');
    out.avatar = body.avatar;
  }
  if (want('color')) {
    if (!COLORS.includes(body.color)) fail(400, 'Pick a color');
    out.color = body.color;
  }
  if (typeof body.usePhoto === 'boolean') out.use_photo = body.usePhoto;
  if (body.photo !== undefined) {
    if (body.photo === null) out.photo = null;
    else if (typeof body.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.photo) && body.photo.length < 90000) out.photo = body.photo;
    else fail(400, 'Photo is too big or not a valid image');
  }
  if (want('lang')) {
    if (!LANGS.includes(body.lang)) fail(400, 'Pick a language');
    out.lang = body.lang;
  }
  return out;
}

async function currentUser(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (!m) fail(401, 'Sign in first');
  const { rows } = await pool.query('SELECT * FROM users WHERE token = $1', [m[1]]);
  if (!rows[0]) fail(401, 'Sign in first');
  return rows[0];
}

/* ---------- rooms: state helpers ---------- */

const MAX_PLAYERS = 8;
const FINGERS = 5;
const idsOf = (room) => room.state.players || [room.p1, room.p2].filter(Boolean);
const isMember = (room, uid) => idsOf(room).includes(uid);
// A couple room (made with "Play together") is only for its two people.
const isPrivate = (room) => !!room.p2 && room.state.audience !== 'friends';
const isHost = (room, uid) => room.p1 === uid;
const hostOnly = (room, uid) => { if (!isHost(room, uid)) fail(403, 'Only the host can do that'); };
const ringTarget = (ids, uid) => ids[(ids.indexOf(uid) + 1) % ids.length];

function newState(p1, p2) {
  const players = [p1];
  if (p2) players.push(p2);
  return {
    players, play: 'online', mode: null, heat: 0, sips: false, audience: 'couple', phase: 'lobby', card: null,
    answers: {}, guesses: {}, scores: Object.fromEntries(players.map((id) => [id, 0])), fingers: {}, winner: null,
    used: {}, played: 0, history: [], lastRound: null,
  };
}

async function loadRoom(code, uid) {
  const { rows } = await pool.query('SELECT * FROM rooms WHERE code = $1', [code]);
  if (!rows[0]) fail(404, 'No room with that code');
  if (!isMember(rows[0], uid)) fail(403, 'You are not in this room');
  return rows[0];
}

async function playersOf(room) {
  const ids = idsOf(room);
  const { rows } = await pool.query('SELECT * FROM users WHERE id = ANY($1)', [ids]);
  const byId = Object.fromEntries(rows.map((u) => [u.id, publicUser(u)]));
  return ids.map((id) => byId[id]).filter(Boolean);
}

// Locks the room row, runs mutate(state, room, uid), then saves. Safe for several players acting at once.
async function withRoom(code, uid, mutate, { join = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM rooms WHERE code = $1 FOR UPDATE', [code]);
    const room = rows[0];
    if (!room) fail(404, 'No room with that code');
    if (!isMember(room, uid)) {
      if (!join) fail(403, 'You are not in this room');
      const invited = (room.state.invited || []).includes(uid);
      if (isPrivate(room) && !invited && uid !== room.p1 && uid !== room.p2) fail(403, 'This room is private');
      room.state.invited = (room.state.invited || []).filter((x) => x !== uid);
      const ids = idsOf(room);
      if (ids.length >= MAX_PLAYERS) fail(409, 'This room is full');
      if (room.state.mode && room.state.phase !== 'lobby' && room.state.phase !== 'over') fail(409, 'A match is in progress. You can join when it ends.');
      const lim = room.state.mode && GAMES[room.state.mode].players;
      if (lim && ids.length + 1 > lim[1]) fail(409, 'This game is full. Try again after it ends.');
      room.state.players = [...ids, uid];
      room.state.heatVote = null;
      room.state.scores[uid] = 0;
      if (room.state.mode === 'nhie') room.state.fingers[uid] = FINGERS;
      if (!room.p2) room.p2 = uid;
    }
    const roster = idsOf(room);
    room.linkVerified = roster.length === 2 ? await linkedPair(client, roster[0], roster[1]) : false;
    // A Couples match that started under a link stops when the link ends. Matches that began before links existed keep playing but earn nothing.
    if (room.state.session && room.state.audience === 'couple' && room.state.mode && !room.linkVerified) { resetToLobby(room.state); room.state.session = null; }
    const result = mutate(room.state, room, uid);
    await client.query('UPDATE rooms SET state = $2, p2 = $3, version = version + 1 WHERE code = $1',
      [code, room.state, room.p2]);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// True when two accounts have an active, confirmed partner link. db is the pool or a transaction client.
async function linkedPair(db, a, b) {
  const [x, y] = [a, b].sort();
  const { rows } = await db.query("SELECT 1 FROM partner_links WHERE user_a = $1 AND user_b = $2 AND status = 'active'", [x, y]);
  return !!rows[0];
}

/* ---------- game logic ---------- */
// The live library and the offline preview share the same shelves and examples.
// Library examples for Date Night Draft: three options from a real decision, for each setting.
function draftSamples() {
  return ['together', 'remote'].map((setting) => {
    const o = DRAFT.decisions.food[setting].slice(0, 3);
    const title = (l) => `${DRAFT.decisions.food[l]} · ${setting === 'together' ? (l === 'pt' ? 'Juntos' : 'Together') : (l === 'pt' ? 'À distância' : 'Remote')}`;
    return { aud: 'c', en: { text: title('en'), options: o.map((x) => x.en) }, pt: { text: title('pt'), options: o.map((x) => x.pt) } };
  });
}
function libraryGames() {
  return MODE_IDS.map(id => {
    const g = GAMES[id], samples = {};
    for (const h of [0, 1, 2]) {
      const hh = GAMES[id].heats.includes(h) ? h : 0;
      const pool = DECKS[id].filter(c => (c.lvl ? c.lvl - 1 : c.heat) === hh);
      // Include an example for each supported audience before filling the second slot.
      const selected = new Set();
      for (const [shelf, aud] of [['couple', 'c'], ['friends', 'f']]) {
        if (!SHELVES[shelf].includes(id)) continue;
        const card = pool.find(c => c.aud === 'b' || c.aud === aud);
        if (card) selected.add(card);
      }
      for (const card of pool) {
        if (selected.size >= 2) break;
        if (card.aud === 'b' || SHELVES[card.aud === 'c' ? 'couple' : 'friends'].includes(id)) selected.add(card);
      }
      samples[h] = id === 'draft' ? draftSamples() : [...selected].map(({ en, pt, aud }) => ({ en, pt, aud }));
    }
    return { id, icon: g.icon, color: g.color, tags: g.tags, players: g.players || [2, MAX_PLAYERS],
      name: g.name, desc: g.desc, rounds: g.rounds, count: DECKS[id].filter(c => c.id !== 'wyr-w7').length, spicy: DECKS[id].filter(c => c.heat === 2).length,
      sips: SIPS_GAMES.includes(id), minHeat: g.minHeat || 0, heats: g.heats, minutes: g.minutes || null, samples };
  });
}

const isGuessType = (type) => type === 'rank' || type === 'write_guess' || type === 'pick_guess' || type === 'spotlight' || type === 'whosaid' || type === 'hotseat' || type === 'ttl' || type === 'meld' || type === 'funny';
// Who Said It: answers are shown in a shuffled order that is the same for everyone and changes every prompt
const sha = (x) => crypto.createHash('sha1').update(x).digest('hex');
const anonOrder = (state, room) => idsOf(room).slice().sort((a, b) => sha(`${state.played}|${a}`).localeCompare(sha(`${state.played}|${b}`)));
// who has to submit right now (Guess the Answer: the spotlight player picks, then everyone else guesses)
function neededIds(state, room) {
  const ids = idsOf(room);
  const card = state.card && CARD_INDEX[state.card.id];
  if (card && (card.type === 'spotlight' || card.type === 'rank' || card.type === 'draft' || card.type === 'hotseat' || card.type === 'ttl' || card.type === 'meld')) return state.phase === 'guess' ? ids.filter((id) => id !== state.spot) : [state.spot];
  return state.phase === 'guess' ? ids : activeIds(state, room);
}
// who still has to answer this round (in Never Have I Ever, players with no fingers left sit out)
const activeIds = (state, room) => {
  const ids = idsOf(room);
  return state.mode === 'nhie' ? ids.filter((id) => (state.fingers[id] ?? FINGERS) > 0) : ids;
};

function parseSubmission(card, body, uid, ids, state, room) {
  const type = card.type;
  if (type === 'meld') {
    if (state.phase === 'answer') {
      const t = cleanText(body.t).slice(0, 40);
      if (!t) fail(400, 'Give a clue first');
      return { t };
    }
    if (!Number.isInteger(body.n) || body.n < 1 || body.n > 10) fail(400, 'Pick a number from 1 to 10');
    return { n: body.n };
  }
  if (type === 'funny') {
    if (state.phase === 'answer') {
      const t = cleanText(body.t);
      if (!t) fail(400, 'Write something first');
      return { t };
    }
    const order = anonOrder(state, room);
    if (!Number.isInteger(body.k) || !order[body.k] || order[body.k] === uid) fail(400, 'Vote for someone else');
    return { k: body.k };
  }
  if (type === 'ttl') {
    if (state.phase === 'answer') {
      const arr = Array.isArray(body.s) ? body.s.map((x) => cleanText(x)) : [];
      if (arr.length !== 3 || arr.some((x) => !x)) fail(400, 'Write all three statements');
      if (!Number.isInteger(body.lie) || body.lie < 0 || body.lie > 2) fail(400, 'Mark which one is the lie');
      return { s: arr, lie: body.lie };
    }
    if (!Number.isInteger(body.i) || body.i < 0 || body.i > 2) fail(400, 'Pick the one you think is the lie');
    return { i: body.i };
  }
  if (type === 'hotseat') {
    if (state.phase === 'answer') {
      if (body.skip === true) return { skip: true };
      const t = cleanText(body.t);
      if (!t) fail(400, 'Answer or pass');
      return { t };
    }
    if (body.v !== 'answer' && body.v !== 'skip') fail(400, 'Place your bet');
    return { v: body.v };
  }
  if (type === 'whosaid') {
    if (state.phase === 'answer') {
      const t = cleanText(body.t);
      if (!t) fail(400, 'Write something first');
      return { t };
    }
    const order = anonOrder(state, room);
    const map = {};
    for (let k = 0; k < order.length; k++) {
      if (order[k] === uid) continue;
      const g = body.map && body.map[k];
      if (!ids.includes(g) || g === uid) fail(400, 'Match every answer to a player');
      map[k] = g;
    }
    return { map };
  }
  const optionCount = card.en.options ? card.en.options.length : 0;
  const validPick = Number.isInteger(body.i) && body.i >= 0 && body.i < optionCount;
  if (type === 'rank') {
    const n = card.en.options.length;
    const o = body.order;
    if (!Array.isArray(o) || o.length !== n || new Set(o).size !== n || !o.every((x) => Number.isInteger(x) && x >= 0 && x < n)) fail(400, 'Put all four in order');
    return { order: o.slice() };
  }
  if (type === 'pick' || type === 'pick_guess' || type === 'spotlight') {
    if (!validPick) fail(400, 'Pick one option');
    // Risk It: the guesser also bets how sure they are. The bet is hidden until the reveal.
    if (type === 'spotlight' && state.variant === 'risk' && state.phase === 'guess') {
      if (![1, 2, 3].includes(body.c)) fail(400, 'Choose how sure you are: 1, 2 or 3');
      return { i: body.i, c: body.c };
    }
    return { i: body.i };
  }
  if (type === 'pick_write') {
    if (validPick) return { i: body.i };
    const t = cleanText(body.t);
    if (!t) fail(400, 'Pick an option or write your own');
    return { t };
  }
  if (type === 'write' || type === 'write_guess') {
    const t = cleanText(body.t);
    if (!t) fail(400, 'Write something first');
    return { t };
  }
  if (type === 'yesno' || type === 'nhie') {
    if (body.v !== 'yes' && body.v !== 'no') fail(400, 'Choose one');
    return { v: body.v };
  }
  if (type === 'mlt') {
    if (ids.includes(body.u)) return { u: body.u };
    fail(400, 'Choose one');
  }
  fail(400, 'Unknown card type');
}

// Date Night Draft: the drafter picks one of three options, asks for a fresh three, or passes. A redraw or a pass never pays.
const draftKey = (card) => card.id.replace(/^draft-/, '');
const draftOptionIds = (key, setting) => DRAFT.decisions[key][setting].map((_, i) => `${setting}.${key}.${i}`);
function draftLabel(id, lang) {
  const [setting, key, i] = String(id).split('.');
  const o = DRAFT.decisions[key] && DRAFT.decisions[key][setting] && DRAFT.decisions[key][setting][Number(i)];
  return o ? (o[lang] || o.en) : null;
}
function dealDraft(state, card, fresh) {
  const pool = draftOptionIds(draftKey(card), state.variant).filter((id) => fresh.includes(id));
  const out = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out;
}
function submitDraft(state, room, uid, body, card) {
  const d = state.draft;
  if (body.redraw === true) {
    const unseen = draftOptionIds(draftKey(card), state.variant).filter((id) => !d.seen.includes(id));
    if (unseen.length < 3) fail(409, 'That was every option. Pick one or pass.');
    d.offer = dealDraft(state, card, unseen); d.seen.push(...d.offer); d.redraws += 1;
    return;
  }
  if (body.pass === true) state.answers[uid] = { skip: true };
  else if (d.offer.includes(body.opt)) state.answers[uid] = { opt: body.opt };
  else fail(400, 'Pick one of the three options');
  finishRound(state, room);
}

function submit(state, room, uid, body) {
  if (state.phase !== 'answer' && state.phase !== 'guess') fail(409, 'Nothing to answer right now');
  const ids = idsOf(room);
  const need = neededIds(state, room);
  if (!need.includes(uid)) fail(409, 'Not your turn');
  const bucket = state.phase === 'answer' ? state.answers : state.guesses;
  if (bucket[uid]) fail(409, 'You already answered');
  const card = CARD_INDEX[state.card.id];
  if (card.type === 'draft') return submitDraft(state, room, uid, body, card);
  bucket[uid] = parseSubmission(card, body, uid, ids, state, room);
  if (!need.every((id) => bucket[id])) return;
  // Spill or Sip: no betting. The hot seat answers or skips and the round ends.
  if (state.phase === 'answer' && isGuessType(card.type) && card.type !== 'hotseat') {
    state.phase = 'guess';
    return;
  }
  finishRound(state, room);
}

const COOP = ['pick', 'mlt', 'write', 'pick_write', 'nhie', 'draft']; // games where you score together, so no winner
const configuredLimit = (state) => { const r = state.mode && GAMES[state.mode] && GAMES[state.mode].rounds; return r ? r[state.extended ? 1 : 0] : null; };

// Keep the payout schedule stable if room options change during play.
// Round limits that must give every player the same number of turns: two-player Guess (16), three-player Rank Me (9).
const pairedGuessLimit = (mode, count, limit) =>
  mode === 'guess' && count === 2 && limit === 15 ? 16 : mode === 'rank' && count === 3 && limit === 8 ? 9 : limit;

function roundLimit(state) {
  if (!state.mode) return null;
  const limit = state.sessionLimit ?? configuredLimit(state);
  // Two-player Guess the Answer needs a complete pair of spotlight turns.
  // Include rooms saved with the old odd limit, but never reopen completed games.
  if (state.phase === 'over' && state.played <= limit) return limit;
  return pairedGuessLimit(state.mode, state.players?.length, limit);
}

// Award the difference between cumulative totals so uneven schedules still pay exactly.
// A mode with identical round limits (Pick & Tell) never pays double for changing heat.
function roundSparks(state) {
  if (!['reveal', 'over'].includes(state.phase)) return 0;
  if ((state.mode === 'spill' || state.mode === 'draft') && state.answers[state.spot]?.skip) return 0;
  const limit = roundLimit(state), n = state.played;
  if (!limit || n < 1 || n > limit) return 0;
  const [standard, extended] = GAMES[state.mode].rounds;
  // Existing in-flight games keep the payout tier chosen before the length update.
  const legacy = { wyr: 50, mlt: 50, nhie: 50, spill: 30, meld: 25 };
  const budget = extended > standard && (limit === extended || limit === legacy[state.mode]) ? C.SPARKS.extended : C.SPARKS.standard;
  return Math.floor(n * budget / limit) - Math.floor((n - 1) * budget / limit);
}

function finishRound(state, room) {
  const card = CARD_INDEX[state.card.id];
  const ids = idsOf(room);
  const points = {};
  for (const uid of ids) points[uid] = 0;
  if (card.type === 'meld') {
    let best = 0;
    for (const uid of ids) {
      if (uid === state.spot) continue;
      const g = state.guesses[uid];
      const d = g ? Math.abs(g.n - state.target) : 99;
      points[uid] = d === 0 ? 3 : d === 1 ? 2 : d === 2 ? 1 : 0;
      best = Math.max(best, points[uid]);
    }
    points[state.spot] = best;
  } else if (card.type === 'funny') {
    const order = anonOrder(state, room);
    for (const uid of ids) {
      const g = state.guesses[uid];
      if (g && order[g.k]) points[order[g.k]] += 1;
    }
  } else if (card.type === 'ttl') {
    const a = state.answers[state.spot];
    let fooled = 0;
    for (const uid of ids) {
      if (uid === state.spot) continue;
      const g = state.guesses[uid];
      if (g && a && g.i === a.lie) points[uid] = 4; else fooled += 1;
    }
    if (a) points[state.spot] = 2 + (fooled > 0 ? 1 : 0); // 2 for writing it, 1 more if someone was fooled
  } else if (card.type === 'hotseat') {
    const a = state.answers[state.spot];
    if (a && !a.skip && String(a.t || '').trim().length >= 8) {
      for (const uid of ids) points[uid] = uid === state.spot ? 2 : 1; // answering pays the hot seat; hearing it pays the listener
    }
  } else if (card.type === 'whosaid') {
    const order = anonOrder(state, room);
    for (const uid of ids) {
      const g = state.guesses[uid];
      if (!g) continue;
      points[uid] = order.reduce((n, owner, k) => n + (owner !== uid && g.map[k] === owner ? 1 : 0), 0);
    }
  } else if (card.type === 'rank') {
    // The spotlight player's order is the answer. Guessers earn 1 per correct position, plus 2 for a perfect order.
    const actual = state.answers[state.spot];
    if (actual) points[state.spot] = 1;
    for (const uid of ids) {
      const g = state.guesses[uid];
      if (uid === state.spot || !g || !actual) continue;
      const hits = actual.order.filter((o, k) => g.order[k] === o).length;
      points[uid] = hits + (hits === actual.order.length ? 2 : 0);
    }
  } else if (card.type === 'draft') {
    const a = state.answers[state.spot];
    state.plan = state.plan || {};
    state.plan[card.id] = { by: state.spot, opt: (a && a.opt) || null };
  } else if (card.type === 'spotlight') {
    const actual = state.answers[state.spot];
    if (state.variant === 'risk') {
      // Risk It: the guesser's confidence (1, 2 or 3) is won on a match and lost on a miss. Totals may go below zero.
      for (const uid of ids) {
        const g = state.guesses[uid];
        if (uid === state.spot || !g || !actual) continue;
        points[uid] = (g.i === actual.i ? 1 : -1) * (g.c || 1);
      }
    } else {
      if (actual) points[state.spot] = 1;
      for (const uid of ids) {
        if (uid === state.spot) continue;
        if (state.guesses[uid] && actual && state.guesses[uid].i === actual.i) points[uid] = 2;
      }
    }
  } else if (card.type === 'pick' || card.type === 'mlt') {
    // together games: a star for each player whose pick matches someone else's
    const key = card.type === 'pick' ? 'i' : 'u';
    for (const uid of ids) {
      const mine = state.answers[uid];
      if (mine && mine[key] !== undefined && ids.some((o) => o !== uid && state.answers[o] && state.answers[o][key] === mine[key])) points[uid] = 1;
    }
  } else if (card.type === 'write' || card.type === 'pick_write' || card.type === 'nhie') {
    // sharing games: Never Have I Ever pays 2 when you own up; Deep Talk pays 1 for answering and 1 more for a real answer; Pick & Tell pays 1
    for (const uid of ids) {
      const a = state.answers[uid]; if (!a) continue;
      if (card.type === 'nhie') points[uid] = a.v === 'yes' ? 2 : 0;
      else if (card.type === 'write') { const t = String(a.t || '').trim(); points[uid] = 1 + (t.length >= 20 && t.split(/\s+/).length >= 4 ? 1 : 0); }
      else points[uid] = 1;
    }
  } else if (isGuessType(card.type)) {
    for (const uid of ids) {
      const target = ringTarget(ids, uid);
      const guess = state.guesses[uid];
      const actual = state.answers[target];
      if (!guess || !actual) continue;
      const hit = card.type === 'pick_guess' ? guess.i === actual.i : normalize(guess.t) === normalize(actual.t);
      if (hit) points[uid] = 1;
    }
  }
  for (const uid of ids) state.scores[uid] = (state.scores[uid] ?? 0) + points[uid];
  let over = false;
  if (card.type === 'nhie') {
    for (const uid of ids) {
      if (state.answers[uid] && state.answers[uid].v === 'yes') state.fingers[uid] = Math.max(0, (state.fingers[uid] ?? FINGERS) - 1);
    }
    const alive = ids.filter((id) => (state.fingers[id] ?? 0) > 0);
    if (alive.length <= 1) { over = true; state.winner = alive[0] || null; }
  }
  state.ended = null;
  const limit = roundLimit(state);
  if (!over && limit && state.played >= limit) {
    over = true; state.ended = 'limit';
    const best = Math.max(...ids.map((id) => state.scores[id] ?? 0));
    const top = ids.filter((id) => (state.scores[id] ?? 0) === best);
    state.winner = !COOP.includes(card.type) && best > 0 && top.length === 1 ? top[0] : null;
  }
  state.lastRound = { spot: state.spot || null, target: state.target || null, order: card.type === 'funny' ? anonOrder(state, room) : null, cardId: card.id, answers: { ...state.answers }, guesses: { ...state.guesses }, points, fingers: card.type === 'nhie' ? { ...state.fingers } : null };
  state.history.push(state.lastRound);
  if (state.history.length > 200) state.history.shift();
  state.phase = over ? 'over' : 'reveal';
}

const allowed = (c, state) => c.id !== 'wyr-w7' && c.heat <= (state.heat || 0) && (c.aud === 'b' || c.aud === (state.audience === 'friends' ? 'f' : 'c'));

// Build one server-side order. Only cards actually shown enter the replay history.
function planCards(state) {
  const mode = state.mode, limit = roundLimit(state);
  if (mode === 'draft') return DRAFT_ORDER[state.extended ? 'true' : 'false'].slice(state.played, limit);
  const prior = state.played ? state.history.slice(-state.played).map(r => r.cardId) : [];
  const recent = new Map((state.used[mode] || []).map((id, i) => [id === 'wyr-w7' ? 'wyr-b1' : id, i]));
  const pool = DECKS[mode].filter(c => allowed(c, state) && !prior.includes(c.id) && !(c.id === 'wyr-b1' && prior.includes('wyr-w7')));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  // Randomize ties within age bands so recycling an exhausted deck never
  // just plays back its original order. Unseen cards always go first.
  const age = c => recent.has(c.id) ? Math.floor(recent.get(c.id) / limit) : -1;
  pool.sort((a,b) => age(a) - age(b));
  const order = [];
  const remaining = limit - state.played;
  const fresh = pool.filter(c => !recent.has(c.id));
  // Spread a limited supply of hotter prompts across the whole game.
  // Bias exact heat toward the end without making the pattern predictable.
  const exact = fresh.filter(c => c.heat === state.heat).length;
  const quota = Math.min(exact, Math.round(remaining * .65));
  const slots = Array.from({length: remaining}, (_, i) => ({i, weight: Math.random() + .62 * i / remaining}));
  const hot = new Set(slots.sort((a,b) => b.weight - a.weight).slice(0, quota).map(s => s.i));
  for (let i = state.played; i < limit; i++) {
    const level = 1 + Math.floor(i * 3 / limit);
    const valid = c => mode !== 'deep' || c.lvl === level;
    let index = pool.findIndex(valid);
    if (index < 0) fail(409, 'Not enough distinct prompts');
    if (state.heat && mode !== 'deep') {
      const band = age(pool[index]);
      const onHeat = band === -1 ? hot.has(i - state.played) : Math.random() < .35 + .6 * i / limit;
      const desired = onHeat ? state.heat : Math.floor(Math.random() * state.heat);
      let match = pool.findIndex(c => age(c) === band && c.heat === desired);
      if (match < 0 && !onHeat) match = pool.findIndex(c => age(c) === band && c.heat < state.heat);
      if (match >= 0) index = match;
    }
    order.push(pool.splice(index, 1)[0].id);
  }
  return order;
}

function drawCard(state, room) {
  if (idsOf(room).length < 2) fail(409, 'Wait for someone to join');
  if (!state.mode) fail(400, 'Pick a game first');
  // A room created before this release has no queue.
  if (!state.queue?.length) state.queue = planCards(state);
  const id = state.queue.shift();
  const used = state.used[state.mode] || [];
  state.used[state.mode] = [...used.filter(x => x !== id), id];
  state.spot = idsOf(room)[state.played % idsOf(room).length];
  state.card = { id };
  state.target = TYPES[state.mode] === 'meld' ? 1 + Math.floor(Math.random() * 10) : null;
  state.phase = 'answer';
  state.answers = {};
  state.guesses = {};
  state.played += 1;
  state.draft = null;
  if (CARD_INDEX[id].type === 'draft') {
    const offer = dealDraft(state, CARD_INDEX[id], draftOptionIds(draftKey(CARD_INDEX[id]), state.variant));
    state.draft = { offer, seen: offer.slice(), redraws: 0 };
  }
}

function resetToLobby(state) {
  state.queue = null;
  state.mode = null; state.phase = 'lobby'; state.card = null; state.answers = {}; state.guesses = {}; state.played = 0; state.winner = null; state.ended = null; state.fingers = {};
}

function startMode(state, room, body) {
  if (body.mode === null) return resetToLobby(state);
  if (!MODE_IDS.includes(body.mode) && !VARIANTS[body.mode]) fail(400, 'Unknown game');
  // Risk It is Guess the Answer with a bet; it starts the same way but freezes variant = 'risk'.
  let mode = body.mode, variant = body.variant || null;
  if (VARIANTS[mode]) { variant = mode; mode = VARIANTS[mode].of; }
  if (mode === 'draft' && !['remote', 'together'].includes(variant)) fail(400, 'Choose Remote or Together');
  if (mode !== 'draft' && !VARIANTS[body.mode]) variant = null;
  const ids = idsOf(room);
  const el = eligibility(body.mode, { audience: state.audience, count: ids.length, linked: room.linkVerified === true });
  if (!el.ok) fail(409, el.message);
  if (typeof body.sips === 'boolean') state.sips = body.sips;
  // Starting a game never raises the heat. A hotter level needs everyone to agree first (setHeat / voteHeat).
  if ([0, 1, 2].includes(body.heat) && body.heat > (state.heat || 0)) fail(409, 'Turning up the heat needs everyone to agree first');
  if ([0, 1, 2].includes(body.heat)) state.heat = body.heat;
  if (GAMES[mode].minHeat && (state.heat || 0) < GAMES[mode].minHeat) fail(409, 'This game needs a hotter level. Everyone has to agree to raise the heat first.');
  state.heatVote = null;
  state.recent = [body.mode, ...(state.recent || []).filter((x) => x !== body.mode)].slice(0, 6);
  state.mode = mode;
  state.variant = variant;
  state.plan = {}; state.planLines = null; state.keepAgree = []; state.keepSaved = false; state.draft = null;
  state.sessionLimit = pairedGuessLimit(state.mode, ids.length, configuredLimit(state));
  // Everything that decides rewards is frozen here. A replay starts a new session with a new id.
  state.session = { id: crypto.randomUUID(), mode: state.mode, audience: state.audience, roster: ids.slice(), length: state.sessionLimit, extended: !!state.extended, variant, linked: room.linkVerified === true, startedAt: Date.now() };
  state.played = 0;
  state.queue = planCards(state);
  state.winner = null;
  state.ended = null;
  state.scores = Object.fromEntries(ids.map((id) => [id, 0]));
  state.fingers = mode === 'nhie' ? Object.fromEntries(ids.map((id) => [id, FINGERS])) : {};
  drawCard(state, room);
}

function nextCard(state, room) {
  if (state.phase !== 'reveal') return; // the other player already tapped Next
  drawCard(state, room);
}

// Lowering heat is immediate. Raising it needs every player in the room to agree.
function setHeat(state, body, room, uid, bots = []) {
  if (![0, 1, 2].includes(body.heat)) fail(400, 'Pick a heat level');
  if (state.mode) fail(409, 'Change heat in the lobby');
  if (body.heat <= (state.heat || 0)) { state.heat = body.heat; state.heatVote = null; return; }
  const ids = idsOf(room);
  const yes = [...new Set([uid, ...ids.filter((id) => bots.includes(id))])];
  if (ids.every((id) => yes.includes(id))) { state.heat = body.heat; state.heatVote = null; return; }
  state.heatVote = { to: body.heat, by: uid, yes };
}
function voteHeat(state, room, uid, agree) {
  const v = state.heatVote, ids = idsOf(room);
  if (!v) fail(409, 'Nothing to agree to');
  if (state.mode) fail(409, 'Change heat in the lobby');
  if (!ids.includes(uid)) fail(403, 'You are not in this room');
  if (!agree) { state.heatVote = null; return; }
  if (!v.yes.includes(uid)) v.yes.push(uid);
  if (ids.every((id) => v.yes.includes(id))) { state.heat = v.to; state.heatVote = null; }
}
function pickSurprise(state, room) {
  const ids = idsOf(room);
  const ctx = { audience: state.audience, count: ids.length, linked: room.linkVerified === true };
  const all = recommend(ctx, { heat: state.heat || 0, recent: state.recent || [], limit: 99 });
  if (!all.length) fail(409, 'No game fits this group yet');
  return all[crypto.randomInt(all.length)];
}

function setLength(state, body) {
  if (state.mode || typeof body.extended !== 'boolean') fail(400, 'Choose length in the lobby');
  state.extended = body.extended;
}

function setSips(state, body) {
  state.sips = body.sips === true;
}

function setAudience(state, body, room) {
  if (body.audience !== 'couple' && body.audience !== 'friends') fail(400, 'Pick partners or friends');
  state.heatVote = null;
  if (body.audience === 'couple' && !(idsOf(room).length === 2 && room.linkVerified)) fail(409, 'Couples needs exactly two linked partners. Play as friends instead.');
  state.audience = body.audience;
  state.session = null;
  if (state.mode) resetToLobby(state);
}

/* ---------- views (localized per viewer) ---------- */

function choicesFor(card, lang, players, uid) {
  const t = card.type;
  if (t === 'pick' || t === 'pick_write' || t === 'pick_guess' || t === 'spotlight' || t === 'rank') {
    return card[lang].options.map((label, i) => ({ i, label }));
  }
  if (t === 'yesno') return [{ v: 'yes', label: LABELS[lang].yes }, { v: 'no', label: LABELS[lang].no }];
  if (t === 'nhie') return [{ v: 'yes', label: LABELS[lang].have }, { v: 'no', label: LABELS[lang].never }];
  if (t === 'mlt') return players.map((p) => ({ u: p.id, label: p.name }));
  if (t === 'hotseat') return [{ v: 'answer', label: LABELS[lang].willAnswer }, { v: 'skip', label: LABELS[lang].willSkip }];
  return null;
}

// Prompts can name the two players: {A} is the one in the hot seat or spotlight, {B} is the other.
// The marker carries each name's color so the app can draw them as chips; a repeated color gets a dashed outline.
function whoTokens(text, players, spotId) {
  if (typeof text !== 'string' || !/\{[AB]\}/.test(text)) return text;
  const A = players.find((p) => p.id === spotId), B = players.find((p) => p.id !== spotId);
  const clean = (s) => String(s || '').replace(/[⟦⟧|]/g, '');
  const same = !!(A && B && A.color === B.color);
  const mk = (P, k) => (P ? `⟦${k}|${clean(P.color)}|${clean(P.name)}|${same && k === 'b' ? 'x' : ''}⟧` : k === 'a' ? 'one of you' : 'the other');
  return text.replace(/\{A\}/g, mk(A, 'a')).replace(/\{B\}/g, mk(B, 'b'));
}

// Prompts about one person ("What would I do...", "How do you handle stress?") name that person right after
// the first I/my/you/your, so it is clear who it means for both players and after translation.
const SELF_RE = { en: /(?<![\p{L}’'])(I|me|my|mine|myself|you|your|yours|yourself)(?:[’'](?:m|ve|d|ll|re|s))?(?![\p{L}’'])/giu,
  pt: /(?<![\p{L}])(eu|me|mim|comigo|meu|meus|minha|minhas|você|voce|seu|seus|sua|suas|te|ti|contigo)(?![\p{L}])/giu };
const SELF_TYPES = ['spotlight', 'hotseat', 'ttl'];
function nameSelf(text, lang, type) {
  if (typeof text !== 'string' || !SELF_TYPES.includes(type) || /\{[AB]\}/.test(text)) return text;
  const re = SELF_RE[lang] || SELF_RE.en; re.lastIndex = 0; let m;
  while ((m = re.exec(text))) {
    const before = text.slice(0, m.index);
    const inQuote = (before.match(/“/g) || []).length > (before.match(/”/g) || []).length || (before.match(/"/g) || []).length % 2 === 1;
    if (!inQuote) { const end = m.index + m[0].length; return text.slice(0, end) + ' ({A})' + text.slice(end); }
  }
  return text;
}

function cardView(cardId, lang, players, uid, spotId) {
  const card = CARD_INDEX[cardId];
  return {
    id: card.id, mode: card.mode, type: card.type, naughty: !!card.naughty, heat: card.heat, lvl: card.lvl || null,
    text: whoTokens(nameSelf(card[lang].text, lang, card.type), players, spotId), ends: card[lang].ends ? card[lang].ends.map((e) => whoTokens(e, players, spotId)) : null, choices: choicesFor(card, lang, players, uid),
  };
}

function displayValue(card, lang, v, players) {
  if (!v) return null;
  if (card.type === 'ttl' || card.type === 'meld' || card.type === 'funny') return null;
  if (v.order) return v.order.map((i) => card[lang].options[i]).join(' › ');
  if (v.opt) return draftLabel(v.opt, lang);
  if (v.skip && card.type === 'draft') return lang === 'pt' ? 'Passou' : 'Passed';
  if (v.i !== undefined) return card[lang].options[v.i];
  if (v.t !== undefined) return v.t;
  if (v.v !== undefined) return card.type === 'nhie' ? LABELS[lang][v.v === 'yes' ? 'have' : 'never'] : LABELS[lang][v.v];
  if (v.u !== undefined) { const p = players.find((x) => x.id === v.u); return p ? p.name : null; }
  return null;
}

function renderRound(r, lang, players, sips) {
  const card = CARD_INDEX[r.cardId];
  const n = players.length;
  const spot = r.spot;
  const rows = players.map((p, i) => ({
    id: p.id,
    name: p.name,
    answer: displayValue(card, lang, r.answers[p.id], players),
    yes: r.answers[p.id] && r.answers[p.id].v === 'yes',
    guess: r.guesses && r.guesses[p.id] ? displayValue(card, lang, r.guesses[p.id], players) : null,
    about: players[(i + 1) % n].name,
    point: r.points[p.id] ?? 0,
    fingers: r.fingers ? (r.fingers[p.id] ?? 0) : null,
  }));
  let tally = null, top = null;
  let meld = null;
  if (card.type === 'meld') {
    meld = { target: r.target, ends: card[lang].ends, clue: (r.answers[spot] || {}).t || '' };
    for (const row of rows) {
      const isSpot = row.id === spot;
      row.role = isSpot ? 'spot' : 'guesser';
      row.answer = isSpot ? `💬 ${meld.clue}` : (r.guesses[row.id] ? String(r.guesses[row.id].n) : null);
      row.n = isSpot ? r.target : (r.guesses[row.id] || {}).n || null;
      row.guess = null;
    }
  } else if (card.type === 'funny') {
    for (const row of rows) { row.answer = (r.answers[row.id] || {}).t || null; row.votes = r.points[row.id] || 0; row.guess = null; }
    const max = Math.max(0, ...rows.map((x) => x.votes));
    top = max > 0 ? rows.filter((x) => x.votes === max).map((x) => x.name) : [];
  } else if (card.type === 'ttl') {
    const a = r.answers[spot];
    for (const row of rows) {
      const isSpot = row.id === spot;
      row.role = isSpot ? 'spot' : 'guesser';
      const g = r.guesses[row.id];
      row.answer = isSpot ? (a ? a.s[a.lie] : null) : (g && a ? a.s[g.i] : null);
      row.guess = null;
      row.about = (players.find((p) => p.id === spot) || {}).name;
    }
  } else if (card.type === 'hotseat') {
    for (const row of rows) {
      const isSpot = row.id === spot;
      row.role = isSpot ? 'spot' : 'guesser';
      const a = r.answers[row.id], g = r.guesses[row.id];
      if (isSpot) { row.skipped = !!(a && a.skip); row.answer = row.skipped ? LABELS[lang].skipped : (a && a.t) || null; }
      else row.answer = g ? LABELS[lang][g.v === 'skip' ? 'willSkip' : 'willAnswer'] : null;
      row.guess = null;
      row.about = (players.find((p) => p.id === spot) || {}).name;
    }
  } else if (card.type === 'whosaid') {
    rows.forEach((row) => { row.guess = null; row.right = row.point; });
  } else if (card.type === 'spotlight' || card.type === 'rank') {
    const actual = r.answers[spot];
    for (const row of rows) {
      const isSpot = row.id === spot;
      row.role = isSpot ? 'spot' : 'guesser';
      if (!isSpot) { row.answer = row.guess; row.guess = null; }
      row.about = (players.find((p) => p.id === spot) || {}).name;
      const g = r.guesses && r.guesses[row.id];
      if (!isSpot && g && g.c) row.conf = g.c;
      if (card.type === 'rank' && !isSpot && g && actual) {
        row.hits = actual.order.filter((o, k) => g.order[k] === o).length;
        row.perfect = row.hits === actual.order.length;
      }
    }
  } else if (card.en.options && card.type !== 'write') {
    tally = card[lang].options.map((label, i) => ({ label, count: players.filter((p) => r.answers[p.id] && r.answers[p.id].i === i).length }));
  } else if (card.type === 'mlt') {
    tally = players.map((p) => ({ label: p.name, count: players.filter((q) => r.answers[q.id] && r.answers[q.id].u === p.id).length }));
    const max = Math.max(0, ...tally.map((x) => x.count));
    top = max > 0 ? tally.filter((x) => x.count === max).map((x) => x.label) : [];
  }
  // sips rules, shown only when the room has sips mode on
  if (sips) {
    if (card.type === 'nhie') rows.forEach((x) => { x.drink = !!x.yes; });
    else if (card.type === 'mlt' && top) rows.forEach((x) => { x.drink = top.includes(x.name); });
    else if (card.mode === 'wyr' && players.length === 2) {
      // two players: agree and you both drink, disagree and nobody does
      const [a, b] = players.map((p) => r.answers[p.id]);
      rows.forEach((x) => { x.drink = !!a && !!b && a.i === b.i; });
    } else if (card.mode === 'wyr' && tally && tally.length === 2 && tally[0].count !== tally[1].count) {
      const minority = tally[0].count < tally[1].count ? 0 : 1;
      rows.forEach((x, i) => { const a = r.answers[players[i].id]; x.drink = !!a && a.i === minority; });
    } else if (card.type === 'spotlight') rows.forEach((x) => { x.drink = x.role === 'guesser' && !x.point; });
    else if (card.type === 'hotseat') rows.forEach((x) => { x.drink = x.role === 'spot' ? x.skipped : false; });
    else if (card.type === 'ttl') rows.forEach((x) => { x.drink = !x.point; });
    else if (card.type === 'meld') { const all0 = rows.every((x) => x.role === 'spot' || !x.point); rows.forEach((x) => { x.drink = x.role === 'spot' ? all0 : !x.point; }); }
    else if (card.type === 'funny') rows.forEach((x) => { x.drink = !x.votes; });
  }
  const ttlA = card.type === 'ttl' ? r.answers[spot] : null;
  return { cardId: card.id, mode: card.mode, type: card.type, text: whoTokens(nameSelf(card[lang].text, lang, card.type), players, r.spot), rows, tally, top, spot: spot || null, ttl: ttlA ? { statements: ttlA.s, lie: ttlA.lie } : null, meld };
}

// Date Night Draft: the three options on offer now, and the plan so far (final plan once the last decision is made).
function draftLines(state, lang, players) {
  const ext = state.session ? state.session.extended : !!state.extended;
  const keys = (ext ? DRAFT.extended : DRAFT.standard);
  return keys.map((key) => {
    const p = (state.plan || {})['draft-' + key];
    const by = p && players.find((x) => x.id === p.by);
    return { key, title: DRAFT.decisions[key][lang], by: by ? by.name : null, done: !!p, passed: !!p && !p.opt, label: p && p.opt ? draftLabel(p.opt, lang) : null };
  });
}
function draftView(state, lang, players) {
  if (state.mode !== 'draft') return null;
  const d = state.draft || { offer: [], seen: [], redraws: 0 };
  const card = state.card && CARD_INDEX[state.card.id];
  const lines = draftLines(state, lang, players);
  const over = state.phase === 'over';
  return {
    setting: state.variant,
    offer: state.phase === 'answer' ? d.offer.map((id) => ({ id, label: draftLabel(id, lang) })) : [],
    canRedraw: !!card && state.phase === 'answer' && draftOptionIds(draftKey(card), state.variant).filter((id) => !d.seen.includes(id)).length >= 3,
    redraws: d.redraws,
    plan: lines,
    final: over ? (state.planLines || lines.map((l) => `${l.title}: ${l.label || (lang === 'pt' ? 'Sem escolha' : 'No pick')}`)) : null,
    edited: !!state.planLines,
    keep: { agreed: state.keepAgree || [], saved: !!state.keepSaved },
  };
}

function roomView(room, state, players, uid, lang) {
  const ids = idsOf(room);
  const card = state.card && state.phase !== 'lobby' ? cardView(state.card.id, lang, players, uid, state.spot) : null;
  const answered = {};
  const guessed = {};
  for (const p of players) {
    answered[p.id] = !!state.answers[p.id];
    guessed[p.id] = !!state.guesses[p.id];
  }
  const need = neededIds(state, room);
  const bucket = state.phase === 'guess' ? state.guesses : state.answers;
  const waitingOn = (state.phase === 'answer' || state.phase === 'guess')
    ? players.filter((p) => need.includes(p.id) && !bucket[p.id]).map((p) => p.name) : [];
  const target = players.find((p) => p.id === ringTarget(ids, uid));
  const g = state.mode ? GAMES[state.mode] : null;
  const counts = Object.fromEntries(MODE_IDS.map((m) => [m, DECKS[m].filter((c) => allowed(c, state)).length]));
  const winner = state.winner ? players.find((p) => p.id === state.winner) : null;
  return {
    code: room.code,
    me: uid,
    players: players.map((p) => ({ ...p, score: state.scores[p.id] ?? 0, fingers: state.mode === 'nhie' ? (state.fingers[p.id] ?? FINGERS) : null })),
    ready: ids.length >= 2,
    host: room.p1,
    isHost: room.p1 === uid,
    hostName: (players.find((p) => p.id === room.p1) || {}).name || '',
    picks: state.picks || {},
    private: isPrivate(room),
    maxPlayers: MAX_PLAYERS,
    playStyle: state.play,
    partnerName: (players.find((p) => p.id !== uid) || {}).name || '',
    target: target && target.id !== uid ? { id: target.id, name: target.name } : null,
    waitingOn,
    meldTarget: state.phase === 'answer' && state.spot === uid && state.card && CARD_INDEX[state.card.id].type === 'meld' ? state.target : null,
    meldClue: state.phase === 'guess' && state.card && CARD_INDEX[state.card.id].type === 'meld' ? (state.answers[state.spot] || {}).t || '' : null,
    anon: state.phase === 'guess' && state.card && ['whosaid', 'funny'].includes(CARD_INDEX[state.card.id].type)
      ? anonOrder(state, room).map((id, k) => ({ k, id })).filter((x) => x.id !== uid).map((x) => ({ k: x.k, text: (state.answers[x.id] || {}).t || '' })) : null,
    spot: state.spot ? (() => { const sp = players.find((p) => p.id === state.spot); return sp ? { id: sp.id, name: sp.name } : null; })() : null,
    ttl: state.phase === 'guess' && state.card && CARD_INDEX[state.card.id].type === 'ttl' && state.answers[state.spot] ? { statements: state.answers[state.spot].s } : null,
    isSpot: state.spot === uid,
    outMe: state.mode === 'nhie' && (state.fingers[uid] ?? FINGERS) <= 0,
    phase: state.phase,
    mode: state.mode,
    game: g ? { id: state.mode, icon: g.icon, color: g.color, name: g.name[lang] } : null,
    played: state.played,
    rounds: roundLimit(state),
    extended: !!state.extended,
    limits: state.mode ? null : Object.fromEntries(MODE_IDS.map(mode => [mode,
      pairedGuessLimit(mode, players.length, configuredLimit({ mode, extended: state.extended }))])),
    deepRounds: state.mode === 'deep' ? roundLimit(state) : configuredLimit({ mode: 'deep', extended: state.extended }),
    deepStandard: GAMES.deep.rounds[0],
    ended: state.ended || null,
    coop: !!(state.mode && COOP.includes(GAMES[state.mode].type)),
    counts,
    audience: state.audience,
    couplesOk: !!(room.linkVerified && idsOf(room).length === 2),
    variant: state.variant || null,
    draft: draftView(state, lang, players),
    eligibility: Object.fromEntries([...MODE_IDS, ...Object.keys(VARIANTS)].map((id) => [id, eligibility(id, { audience: state.audience, count: players.length, linked: room.linkVerified === true })])),
    recs: recommend({ audience: state.audience, count: players.length, linked: room.linkVerified === true }, { heat: state.heat || 0, recent: state.recent || [] }),
    recent: (state.recent || []).slice(0, 5),
    heatVote: state.heatVote ? { to: state.heatVote.to, by: state.heatVote.by, yes: state.heatVote.yes, need: players.length } : null,
    heat: state.heat || 0,
    sips: !!state.sips,
    winner: winner ? { id: winner.id, name: winner.name } : null,
    card,
    answered,
    guessed,
    reveal: (state.phase === 'reveal' || state.phase === 'over') && state.lastRound ? renderRound(state.lastRound, lang, players, state.sips) : null,
    history: state.history.slice(-30).reverse().map((r) => renderRound(r, lang, players, state.sips)),
  };
}

/* ---------- chat translation ---------- */
// Uses DeepL (DEEPL_API_KEY), Google (GOOGLE_TRANSLATE_KEY) or a LibreTranslate server (LIBRETRANSLATE_URL), whichever is set.
const TR_LANGS = { en: { deepl: 'EN-US', g: 'en' }, pt: { deepl: 'PT-BR', g: 'pt' }, es: { deepl: 'ES', g: 'es' }, fr: { deepl: 'FR', g: 'fr' }, de: { deepl: 'DE', g: 'de' }, it: { deepl: 'IT', g: 'it' } };
const trCache = new Map();
async function translateMany(texts, to) {
  const out = new Array(texts.length), need = [];
  texts.forEach((t, i) => { const hit = trCache.get(to + '|' + t); if (hit) out[i] = hit; else need.push(i); });
  if (need.length) {
    const src = need.map((i) => texts[i]);
    let res;
    if (process.env.DEEPL_API_KEY) {
      const key = process.env.DEEPL_API_KEY;
      const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
      const r = await fetch(host + '/v2/translate', { method: 'POST', headers: { Authorization: 'DeepL-Auth-Key ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: src, target_lang: TR_LANGS[to].deepl }) });
      if (!r.ok) fail(502, 'Translation failed. Try again.');
      res = (await r.json()).translations.map((x) => ({ text: x.text, from: String(x.detected_source_language || '').slice(0, 2).toLowerCase() }));
    } else if (process.env.GOOGLE_TRANSLATE_KEY) {
      const r = await fetch('https://translation.googleapis.com/language/translate/v2?key=' + encodeURIComponent(process.env.GOOGLE_TRANSLATE_KEY), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: src, target: TR_LANGS[to].g, format: 'text' }) });
      if (!r.ok) fail(502, 'Translation failed. Try again.');
      res = (await r.json()).data.translations.map((x) => ({ text: x.translatedText, from: String(x.detectedSourceLanguage || '').slice(0, 2) }));
    } else if (process.env.LIBRETRANSLATE_URL) {
      res = [];
      for (const t of src) {
        const r = await fetch(process.env.LIBRETRANSLATE_URL.replace(/\/$/, '') + '/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: t, source: 'auto', target: TR_LANGS[to].g, api_key: process.env.LIBRETRANSLATE_KEY || '' }) });
        if (!r.ok) fail(502, 'Translation failed. Try again.');
        const j = await r.json(); res.push({ text: j.translatedText, from: ((j.detectedLanguage || {}).language || '').slice(0, 2) });
      }
    } else fail(503, 'Chat translation is not switched on yet.');
    need.forEach((i, k) => { out[i] = res[k]; trCache.set(to + '|' + texts[i], res[k]); });
    while (trCache.size > 5000) trCache.delete(trCache.keys().next().value);
  }
  return out;
}

/* ---------- couple space ---------- */
const DAILY_POOL = DECKS.deep.filter((c) => c.aud !== 'f' && c.lvl <= 2).map((c) => ({ ...c }));
async function coupleGet(a, b) {
  const [x, y] = [a, b].sort();
  const { rows } = await pool.query('SELECT state FROM couples WHERE user_a = $1 AND user_b = $2', [x, y]);
  return C.norm(rows[0] && rows[0].state);
}
// load, change and save the pair's shared state in one transaction
async function coupleUpdate(a, b, fn, { requireLink = false } = {}) {
  const [x, y] = [a, b].sort();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (requireLink && !(await client.query("SELECT 1 FROM partner_links WHERE user_a = $1 AND user_b = $2 AND status = 'active' FOR SHARE", [x, y])).rows[0]) fail(409, 'No active partner link');
    await client.query('INSERT INTO couples (user_a, user_b) VALUES ($1, $2) ON CONFLICT DO NOTHING', [x, y]);
    const { rows } = await client.query('SELECT state FROM couples WHERE user_a = $1 AND user_b = $2 FOR UPDATE', [x, y]);
    const s = C.norm(rows[0].state);
    try { fn(s); } catch (e) { if (e.status && !(e instanceof HttpError)) throw new HttpError(e.status, e.message); throw e; }
    await client.query('UPDATE couples SET state = $3 WHERE user_a = $1 AND user_b = $2', [x, y, s]);
    await client.query('COMMIT');
    return s;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

// Shared Sparks go only to a verified Couples pair, once per session round. Friends, bots and demos never write to a couple record.
async function creditCouple(r) {
  const s = r.session;
  if (!r.done || !s || s.audience !== 'couple' || !Array.isArray(s.roster) || s.roster.length !== 2) return;
  if (r.ids.length !== 2 || !s.roster.every((id) => r.ids.includes(id))) return;
  const { rows: bots } = await pool.query('SELECT 1 FROM users WHERE is_bot AND id = ANY($1)', [s.roster]);
  if (bots[0]) return;
  try { await coupleUpdate(s.roster[0], s.roster[1], (cs) => { C.markSeen(cs, r.used); C.credit(cs, `${s.id}:${r.n}`, r.earned); }, { requireLink: true }); }
  catch (e) { if (!(e instanceof HttpError)) console.error('sparks award failed', e && e.message); }
}

/* ---------- API ---------- */

async function acceptFriend(toId, fromId) {
  const { rowCount } = await pool.query(
    "UPDATE friend_requests SET status = 'accepted' WHERE from_id = $1 AND to_id = $2 AND status = 'pending'",
    [fromId, toId]);
  if (!rowCount) fail(404, 'No pending request from that player');
  await pool.query('INSERT INTO friendships (user_a, user_b) VALUES ($1, $2), ($2, $1) ON CONFLICT DO NOTHING',
    [toId, fromId]);
}

/* ---------- test bots (admins only) ---------- */
// Fake players for testing the friends game alone. Only accounts listed in ADMIN_USERNAMES can create them,
// they are friends of that admin only, and nobody else can find or add them.
const BOT_SPECS = [
  { name: 'Fudge 🤖', avatar: '🐶', color: COLORS[2] },
  { name: 'Biscuit 🤖', avatar: '🐕', color: COLORS[3] },
  { name: 'Mochi 🤖', avatar: '🐰', color: COLORS[4] },
];
const BOT_WORDS = ['pizza', 'the beach', 'a quiet night in', 'probably me', 'honestly? tacos', 'a long road trip', 'a very loud karaoke night'];
const BOT_CHAT = ['beep boop 🤖 hello!', 'I vote pizza 🍕', 'haha good one', 'wait what 😂', 'ok ok I am ready', 'this is a test message 🧪'];
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];

function botBody(card, state, room, uid) {
  const ids = idsOf(room), type = card.type, answering = state.phase === 'answer';
  const n = card.en.options ? card.en.options.length : 0;
  if (type === 'meld') return answering ? { t: pickOne(BOT_WORDS).slice(0, 40) } : { n: 1 + Math.floor(Math.random() * 10) };
  if (type === 'funny') {
    if (answering) return { t: pickOne(BOT_WORDS) };
    const order = anonOrder(state, room);
    return { k: pickOne(order.map((id, k) => k).filter((k) => order[k] !== uid)) };
  }
  if (type === 'ttl') return answering ? { s: ['I once met a famous person', 'I can juggle', 'I have been to 12 countries'], lie: Math.floor(Math.random() * 3) } : { i: Math.floor(Math.random() * 3) };
  if (type === 'hotseat') return Math.random() < 0.3 ? { skip: true } : { t: 'honestly, ' + pickOne(BOT_WORDS) };
  if (type === 'whosaid') {
    if (answering) return { t: pickOne(BOT_WORDS) };
    const order = anonOrder(state, room), map = {};
    order.forEach((id, k) => { if (id !== uid) map[k] = pickOne(ids.filter((x) => x !== uid)); });
    return { map };
  }
  if (type === 'rank') return { order: [0, 1, 2, 3].sort(() => Math.random() - 0.5) };
  if (type === 'draft') return { opt: state.draft.offer[0] };
  if (type === 'spotlight' && state.variant === 'risk' && !answering) return { i: Math.floor(Math.random() * n), c: 1 + Math.floor(Math.random() * 3) };
  if (type === 'pick' || type === 'pick_guess' || type === 'spotlight' || type === 'pick_write') return { i: Math.floor(Math.random() * n) };
  if (type === 'yesno' || type === 'nhie') return { v: Math.random() < 0.5 ? 'yes' : 'no' };
  if (type === 'mlt') return { u: pickOne(ids) };
  return { t: pickOne(BOT_WORDS) };
}

// Lets every bot in the room make whatever move is waiting for it (they answer right after a card is drawn).
async function runBots(code) {
  for (let pass = 0; pass < 12; pass++) {
    const { rows } = await pool.query('SELECT p1, p2, state FROM rooms WHERE code = $1', [code]);
    if (!rows[0]) return;
    const room = rows[0], st = room.state;
    if (st.phase !== 'answer' && st.phase !== 'guess') return;
    const { rows: b } = await pool.query('SELECT id FROM users WHERE is_bot AND id = ANY($1)', [idsOf(room)]);
    const bots = new Set(b.map((x) => x.id));
    if (!bots.size) return;
    const bucket = st.phase === 'answer' ? st.answers : st.guesses;
    const todo = neededIds(st, room).filter((id) => bots.has(id) && !bucket[id]);
    if (!todo.length) return;
    for (const uid of todo) {
      try { await withRoom(code, uid, (state, rm) => { if (state.phase === st.phase) submit(state, rm, uid, botBody(CARD_INDEX[state.card.id], state, rm, uid)); }); }
      catch (e) { console.error('bot move failed', e && e.message); }
    }
  }
}

async function ensureBots() {
  const out = [];
  for (const spec of BOT_SPECS) {
    let { rows } = await pool.query('SELECT * FROM users WHERE is_bot AND name = $1', [spec.name]);
    for (let attempt = 0; !rows[0] && attempt < 5; attempt++) {
      try {
        rows = (await pool.query('INSERT INTO users (token, name, avatar, color, lang, friend_code, is_bot) VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING *',
          [crypto.randomBytes(32).toString('hex'), spec.name, spec.avatar, spec.color, 'en', randomCode(6)])).rows;
      } catch (err) { if (err.code !== '23505') throw err; }
    }
    out.push(rows[0]);
  }
  return out;
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method;
  const parts = pathname.split('/').filter(Boolean); // ['api', ...]

  // two example cards per heat level for the Game Library (text only, no answers)
  if (method === 'GET' && pathname === '/api/meta') {
    const games = libraryGames();
    const variants = Object.entries(VARIANTS).map(([id, v]) => ({ id, of: v.of, icon: v.icon, color: v.color, name: v.name, desc: v.desc, players: v.players, minHeat: 0 }));
    return send(res, 200, { avatars: AVATARS, colors: COLORS, games, variants, shelves: SHELVES, nextDelay: Number(process.env.NEXT_DELAY_MS) || 0 });
  }

  if (method === 'POST' && pathname === '/api/signup') {
    const profile = cleanProfile(await readJson(req), false);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const { rows } = await pool.query(
          'INSERT INTO users (token, name, avatar, color, lang, friend_code) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
          [crypto.randomBytes(32).toString('hex'), profile.name, profile.avatar, profile.color, profile.lang, randomCode(6)]);
        if (profile.photo) await pool.query('UPDATE users SET photo = $2, use_photo = $3 WHERE id = $1', [rows[0].id, profile.photo, profile.use_photo !== false]).then(() => { rows[0].photo = profile.photo; rows[0].use_photo = profile.use_photo !== false; });
        return send(res, 201, { token: rows[0].token, user: selfUser(rows[0]) });
      } catch (err) {
        if (err.code !== '23505') throw err;
      }
    }
    fail(500, 'Could not create a profile, try again');
  }

  if (method === 'POST' && pathname === '/api/register') {
    const body = await readJson(req);
    const { email, username, password } = cleanCredentials(body);
    const lang = LANGS.includes(body.lang) ? body.lang : 'en';
    const { rows: byEmail } = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
    const { rows: byName } = await pool.query('SELECT id FROM users WHERE lower(username) = lower($1)', [username]);
    const existing = byEmail[0];
    if (existing && existing.email_verified) fail(409, 'That email already has an account. Try logging in.');
    if (byName[0] && (!existing || byName[0].id !== existing.id)) fail(409, 'That username is taken');
    let user;
    if (existing) {
      user = (await pool.query('UPDATE users SET username = $2, password_hash = $3, lang = $4 WHERE id = $1 RETURNING *',
        [existing.id, username, hashPassword(password), lang])).rows[0];
    } else {
      for (let attempt = 0; attempt < 5 && !user; attempt++) {
        try {
          user = (await pool.query(
            `INSERT INTO users (token, name, avatar, color, lang, friend_code, email, username, password_hash, email_verified)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
            [crypto.randomBytes(32).toString('hex'), username, AVATARS[crypto.randomInt(AVATARS.length)], COLORS[crypto.randomInt(COLORS.length)],
              lang, randomCode(6), email, username, hashPassword(password), !VERIFY_REQUIRED])).rows[0];
        } catch (err) { if (err.code !== '23505') throw err; if (/email|username/.test(err.constraint || '')) fail(409, 'That email or username is taken'); }
      }
      if (!user) fail(500, 'Could not create the account, try again');
    }
    if (VERIFY_REQUIRED) { await sendCode(email, 'verify'); return send(res, 201, { needsVerify: true, email }); }
    return newSession(res, 201, user);
  }

  if (method === 'POST' && pathname === '/api/verify') {
    const body = await readJson(req);
    const email = String(body.email ?? '').trim();
    await checkCode(email, 'verify', body.code);
    const { rows } = await pool.query('UPDATE users SET email_verified = true WHERE lower(email) = lower($1) RETURNING *', [email]);
    if (!rows[0]) fail(404, 'No account for that email');
    return newSession(res, 200, rows[0]);
  }

  if (method === 'POST' && pathname === '/api/resend') {
    const body = await readJson(req);
    const email = String(body.email ?? '').trim();
    const { rows } = await pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND NOT email_verified', [email]);
    if (rows[0]) await sendCode(email, 'verify');
    return send(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/login') {
    const body = await readJson(req);
    const who = String(body.login ?? '').trim();
    const { rows } = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1) OR lower(username) = lower($1)', [who]);
    const user = rows[0];
    if (!user || !checkPassword(body.password, user.password_hash)) fail(401, 'Wrong email, username or password');
    if (!user.email_verified && VERIFY_REQUIRED) {
      await sendCode(user.email, 'verify');
      return send(res, 403, { error: 'Confirm your email first. We sent you a code.', needsVerify: true, email: user.email });
    }
    return newSession(res, 200, user);
  }

  if (method === 'POST' && pathname === '/api/forgot') {
    const body = await readJson(req);
    const email = String(body.email ?? '').trim();
    const { rows } = await pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND password_hash IS NOT NULL', [email]);
    if (rows[0]) await sendCode(email, 'reset');
    return send(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/reset') {
    const body = await readJson(req);
    const email = String(body.email ?? '').trim();
    const password = String(body.password ?? '');
    if (password.length < 8 || password.length > 100) fail(400, 'Password must be at least 8 characters');
    await checkCode(email, 'reset', body.code);
    const { rows } = await pool.query('UPDATE users SET password_hash = $2, email_verified = true WHERE lower(email) = lower($1) RETURNING *', [email, hashPassword(password)]);
    if (!rows[0]) fail(404, 'No account for that email');
    return newSession(res, 200, rows[0]);
  }

  const me = await currentUser(req);

  if (method === 'POST' && pathname === '/api/account') {
    if (me.password_hash) fail(409, 'You already have an account');
    const { email, username, password } = cleanCredentials(await readJson(req));
    const { rows: byEmail } = await pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2', [email, me.id]);
    const { rows: byName } = await pool.query('SELECT 1 FROM users WHERE lower(username) = lower($1) AND id <> $2', [username, me.id]);
    if (byEmail[0]) fail(409, 'That email already has an account. Log in instead.');
    if (byName[0]) fail(409, 'That username is taken');
    await pool.query('UPDATE users SET email = $2, username = $3, password_hash = $4, email_verified = $5 WHERE id = $1',
      [me.id, email, username, hashPassword(password), !VERIFY_REQUIRED]);
    if (VERIFY_REQUIRED) { await sendCode(email, 'verify'); return send(res, 200, { needsVerify: true, email }); }
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [me.id]);
    return send(res, 200, { user: selfUser(rows[0]) });
  }

  if (method === 'GET' && pathname === '/api/users/search') {
    const q = String(url.searchParams.get('q') ?? '').trim().replace(/[%_\\]/g, '');
    if (q.length < 2) return send(res, 200, { users: [] });
    const { rows } = await pool.query(
      'SELECT * FROM users WHERE username IS NOT NULL AND lower(username) LIKE lower($1) AND id <> $2 ORDER BY username LIMIT 10', [q + '%', me.id]);
    return send(res, 200, { users: rows.map(publicUser) });
  }

  if (pathname === '/api/me') {
    if (method === 'GET') return send(res, 200, { user: selfUser(me) });
    if (method === 'PATCH') {
      const fields = cleanProfile(await readJson(req), true);
      const keys = Object.keys(fields);
      if (keys.length === 0) fail(400, 'Nothing to update');
      const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
      const { rows } = await pool.query(`UPDATE users SET ${sets} WHERE id = $1 RETURNING *`,
        [me.id, ...keys.map((k) => fields[k])]);
      return send(res, 200, { user: selfUser(rows[0]) });
    }
  }

  if (pathname === '/api/friends' && method === 'GET') {
    const friends = await pool.query(
      'SELECT u.* FROM friendships f JOIN users u ON u.id = f.user_b WHERE f.user_a = $1 ORDER BY u.name', [me.id]);
    const incoming = await pool.query(
      `SELECT u.* FROM friend_requests r JOIN users u ON u.id = r.from_id
       WHERE r.to_id = $1 AND r.status = 'pending' ORDER BY r.created_at`, [me.id]);
    return send(res, 200, {
      friends: friends.rows.map(publicUser),
      incoming: incoming.rows.map(publicUser),
    });
  }

  if (pathname === '/api/friends/request' && method === 'POST') {
    const body = await readJson(req);
    const code = String(body.code ?? '').trim().toUpperCase();
    const { rows } = body.userId
      ? await pool.query('SELECT * FROM users WHERE id = $1', [String(body.userId)])
      : await pool.query('SELECT * FROM users WHERE friend_code = $1', [code]);
    if (!rows[0]) fail(404, 'No player found');
    const target = rows[0];
    if (target.id === me.id) fail(400, 'That is your own code');
    if (target.is_bot && !isAdmin(me)) fail(404, 'No player found');
    const { rows: already } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [me.id, target.id]);
    if (already[0]) fail(409, 'You are already friends');
    const { rows: reverse } = await pool.query(
      "SELECT 1 FROM friend_requests WHERE from_id = $1 AND to_id = $2 AND status = 'pending'", [target.id, me.id]);
    if (reverse[0]) {
      await acceptFriend(me.id, target.id);
      return send(res, 200, { ok: true, matched: true });
    }
    await pool.query(
      `INSERT INTO friend_requests (from_id, to_id, status) VALUES ($1, $2, 'pending')
       ON CONFLICT (from_id, to_id) DO UPDATE SET status = 'pending', created_at = now()`, [me.id, target.id]);
    if (target.is_bot) await acceptFriend(target.id, me.id); // test bots accept straight away
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/friends/accept' && method === 'POST') {
    const body = await readJson(req);
    if (!body.fromId) fail(400, 'Missing player');
    await acceptFriend(me.id, body.fromId);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/friends/decline' && method === 'POST') {
    const body = await readJson(req);
    if (!body.fromId) fail(400, 'Missing player');
    await pool.query('DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2', [body.fromId, me.id]);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/translate' && method === 'POST') {
    const body = await readJson(req);
    const to = String(body.to || '');
    if (!TR_LANGS[to]) fail(400, 'Unknown language');
    const texts = (Array.isArray(body.texts) ? body.texts : []).slice(0, 20).map((t) => String(t).slice(0, 300));
    return send(res, 200, { translations: await translateMany(texts, to) });
  }

  if (pathname === '/api/flag' && method === 'POST') {
    const body = await readJson(req);
    if (!CARD_INDEX[body.cardId]) fail(404, 'Unknown prompt');
    const vote = body.vote === 1 ? 1 : -1;
    await pool.query('INSERT INTO flags (user_id, card_id, vote) VALUES ($1, $2, $3) ON CONFLICT (user_id, card_id) DO UPDATE SET vote = EXCLUDED.vote, created_at = now()', [me.id, body.cardId, vote]);
    return send(res, 200, { ok: true });
  }

  // Bug reports, ideas and fixes sent from the 🐞 button.
  if (pathname === '/api/report' && method === 'POST') {
    const body = await readJson(req);
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
    if (text.length < 3) fail(400, 'Please write a few words about it.');
    const kind = ['bug', 'fix', 'idea', 'other'].includes(body.kind) ? body.kind : 'bug';
    const c = body.context && typeof body.context === 'object' ? body.context : {};
    const ctx = {};
    for (const k of ['screen', 'room', 'game', 'phase', 'heat', 'cardId', 'lang', 'viewport', 'agent', 'app']) {
      if (c[k] !== undefined && c[k] !== null) ctx[k] = String(c[k]).slice(0, 200);
    }
    const { rows: recent } = await pool.query("SELECT count(*)::int AS n FROM reports WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [me.id]);
    if (recent[0].n >= 3) fail(429, 'Slow down a little. You can send more in a minute.');
    await pool.query('INSERT INTO reports (user_id, kind, text, context) VALUES ($1, $2, $3, $4)', [me.id, kind, text, ctx]);
    return send(res, 200, { ok: true });
  }
  if (pathname === '/api/reports' && method === 'GET') {
    if (!isAdmin(me)) fail(403, 'Not allowed');
    const { rows } = await pool.query(
      `SELECT r.id, r.kind, r.text, r.context, r.status, r.created_at, u.name, u.username
       FROM reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY (r.status = 'new') DESC, r.created_at DESC LIMIT 100`);
    return send(res, 200, { reports: rows.map((r) => ({ id: String(r.id), kind: r.kind, text: r.text, context: r.context, status: r.status, at: r.created_at, name: r.name || '?', username: r.username || null })) });
  }
  if (parts[0] === 'api' && parts[1] === 'reports' && parts[3] === 'done' && method === 'POST') {
    if (!isAdmin(me)) fail(403, 'Not allowed');
    const id = /^\d{1,12}$/.test(parts[2]) ? parts[2] : fail(400, 'Bad id');
    await pool.query("UPDATE reports SET status = CASE WHEN status = 'done' THEN 'new' ELSE 'done' END WHERE id = $1", [id]);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/flags' && method === 'GET') {
    const { rows } = await pool.query('SELECT card_id, count(*) FILTER (WHERE vote < 0)::int AS n, count(*) FILTER (WHERE vote > 0)::int AS up FROM flags GROUP BY card_id ORDER BY n DESC, up DESC, card_id');
    return send(res, 200, { flags: rows.map((r) => ({ id: r.card_id, n: r.n, up: r.up, en: CARD_INDEX[r.card_id] ? (CARD_INDEX[r.card_id].en.options && CARD_INDEX[r.card_id].type === 'pick' ? CARD_INDEX[r.card_id].en.options.join(' / ') : CARD_INDEX[r.card_id].en.text) : '' })) });
  }

  /* ---- partner links: confirmed, mutual, one active link per person ---- */
  if (parts[0] === 'api' && parts[1] === 'partner') {
    const act = parts[2] || '';
    const lockPair = async (client, a, b) => { await client.query('SELECT id FROM users WHERE id = ANY($1) ORDER BY id FOR UPDATE', [[a, b]]); };
    const withTx = async (fn) => {
      const client = await pool.connect();
      try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
      catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    };
    if (method === 'GET' && !act) {
      const { rows: mine } = await pool.query(
        "SELECT * FROM partner_links WHERE (user_a = $1 OR user_b = $1) AND status IN ('pending', 'active') ORDER BY created_at DESC", [me.id]);
      const ids = [...new Set(mine.flatMap((l) => [l.user_a, l.user_b]))].filter((x) => x !== me.id);
      // Existing pairs that played before links existed: offered for confirmation, never linked automatically.
      const { rows: old } = await pool.query('SELECT user_a, user_b FROM couples WHERE user_a = $1 OR user_b = $1', [me.id]);
      const oldIds = old.map((c) => (c.user_a === me.id ? c.user_b : c.user_a));
      const { rows: people } = await pool.query('SELECT * FROM users WHERE id = ANY($1) AND NOT is_bot', [[...ids, ...oldIds]]);
      const byId = Object.fromEntries(people.map((u) => [u.id, publicUser(u)]));
      const active = mine.find((l) => l.status === 'active');
      const rel = (l) => byId[l.user_a === me.id ? l.user_b : l.user_a];
      const { rows: fr } = await pool.query('SELECT user_b FROM friendships WHERE user_a = $1', [me.id]);
      const friendIds = new Set(fr.map((f) => f.user_b));
      const taken = new Set(mine.map((l) => (l.user_a === me.id ? l.user_b : l.user_a)));
      return send(res, 200, {
        link: active ? { partner: rel(active) || null, since: active.responded_at } : null,
        incoming: mine.filter((l) => l.status === 'pending' && l.requested_by !== me.id).map((l) => ({ partner: rel(l) })).filter((x) => x.partner),
        outgoing: mine.filter((l) => l.status === 'pending' && l.requested_by === me.id).map((l) => ({ partner: rel(l) })).filter((x) => x.partner),
        suggestions: active ? [] : [...new Set(oldIds)].filter((id) => byId[id] && friendIds.has(id) && !taken.has(id)).map((id) => ({ partner: byId[id], hasHistory: true })),
      });
    }
    if (method === 'POST' && ['request', 'accept', 'decline', 'unlink'].includes(act)) {
      const body = await readJson(req);
      const other = String(body.userId || '');
      if (act !== 'unlink') {
        if (!other || other === me.id) fail(400, 'Pick your partner');
        const { rows: f1 } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [me.id, other]);
        const { rows: f2 } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [other, me.id]);
        if (!f1[0] || !f2[0]) fail(403, 'Add each other as friends first');
        const { rows: ob } = await pool.query('SELECT is_bot FROM users WHERE id = $1', [other]);
        if (!ob[0] || ob[0].is_bot) fail(404, 'No player found');
      }
      const [a, b] = [me.id, other].sort();
      const hasActive = async (client, id) => (await client.query("SELECT 1 FROM partner_links WHERE (user_a = $1 OR user_b = $1) AND status = 'active'", [id])).rows[0];
      if (act === 'request' || act === 'accept') {
        await withTx(async (client) => {
          await lockPair(client, a, b);
          if (await hasActive(client, me.id)) fail(409, 'You already have a partner link. Unlink first.');
          if (await hasActive(client, other)) fail(409, 'That player is already linked to someone.');
          const { rows } = await client.query("SELECT * FROM partner_links WHERE user_a = $1 AND user_b = $2 AND status = 'pending'", [a, b]);
          const open = rows[0];
          if (open && open.requested_by !== me.id) {
            await client.query("UPDATE partner_links SET status = 'active', responded_at = now() WHERE id = $1", [open.id]);
          } else if (act === 'accept') {
            fail(404, 'No pending request from that player');
          } else if (!open) {
            await client.query("INSERT INTO partner_links (user_a, user_b, requested_by) VALUES ($1, $2, $3)", [a, b, me.id]);
          }
        });
      } else if (act === 'decline') {
        await pool.query("UPDATE partner_links SET status = 'declined', responded_at = now() WHERE user_a = $1 AND user_b = $2 AND status = 'pending'", [a, b]);
      } else {
        // Unlink keeps every historical record. It only stops shared access and sends Couples rooms back to the lobby.
        const { rows } = await pool.query("UPDATE partner_links SET status = 'ended', ended_at = now() WHERE (user_a = $1 OR user_b = $1) AND status = 'active' RETURNING user_a, user_b", [me.id]);
        for (const l of rows) {
          const { rows: rms } = await pool.query('SELECT code FROM rooms WHERE (p1 = $1 AND p2 = $2) OR (p1 = $2 AND p2 = $1)', [l.user_a, l.user_b]);
          for (const r of rms) await withRoom(r.code, me.id, () => {}).catch(() => {});
        }
      }
      return send(res, 200, { ok: true });
    }
    fail(404, 'Not found');
  }

  if (parts[0] === 'api' && parts[1] === 'couple') {
    const body = method === 'POST' ? await readJson(req) : {};
    const other = method === 'POST' ? body.with : url.searchParams.get('with');
    const { rows: fr } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [me.id, other]);
    if (!fr[0]) fail(403, 'Add your partner as a friend first');
    if (!(await linkedPair(pool, me.id, other))) fail(403, 'Link with your partner first');
    const day = C.today();
    const pool_ = DAILY_POOL;
    const key = [me.id, other].sort().join('|');
    const act = parts[2];
    const cs = await coupleUpdate(me.id, other, (s) => {
      if (method !== 'POST') return;
      if (act === 'daily') { const t = cleanText(body.text); if (!t) fail(400, 'Write something first'); C.answerDaily(s, day, me.id, other, t, pool_, key); }
      else if (act === 'buy') C.buy(s, body.item);
      else if (act === 'place') C.place(s, body.slot, body.item ?? null);
      else if (act === 'theme') C.setTheme(s, body.item);
      else if (act === 'frame') C.setFrame(s, me.id, body.item);
      else if (act === 'keep') C.keep(s, me.id, body.q, body.lines);
      else if (act === 'unkeep') C.unkeep(s, body.id);
      else fail(404, 'Not found');
    });
    const { rows: ppl } = await pool.query('SELECT id, name FROM users WHERE id = ANY($1)', [[me.id, other]]);
    return send(res, 200, { couple: C.view(cs, me.id, other, day, me.lang, pool_, key, Object.fromEntries(ppl.map((p) => [p.id, p.name]))) });
  }

  if (pathname === '/api/dev/bots' && method === 'POST') {
    if (!isAdmin(me)) fail(403, 'Not allowed');
    const body = await readJson(req);
    if (body.action === 'add') {
      const bots = await ensureBots();
      const [fudge, biscuit, mochi] = bots;
      for (const b of [fudge, biscuit]) await pool.query('INSERT INTO friendships (user_a, user_b) VALUES ($1, $2), ($2, $1) ON CONFLICT DO NOTHING', [me.id, b.id]);
      // Mochi is not a friend yet: she sends you a request, so you can test the accept screen
      const { rows: already } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [me.id, mochi.id]);
      if (!already[0]) await pool.query("INSERT INTO friend_requests (from_id, to_id, status) VALUES ($1, $2, 'pending') ON CONFLICT (from_id, to_id) DO UPDATE SET status = 'pending', created_at = now()", [mochi.id, me.id]);
      return send(res, 200, { ok: true, bots: bots.map((b) => b.name) });
    }
    if (body.action === 'room') {
      const code = String(body.code || '').toUpperCase();
      const { rows: mine } = await pool.query('SELECT u.* FROM friendships f JOIN users u ON u.id = f.user_b WHERE f.user_a = $1 AND u.is_bot ORDER BY u.name', [me.id]);
      if (!mine.length) fail(409, 'Add the test bots first');
      let added = 0;
      await withRoom(code, me.id, (state, room) => {
        if (state.audience !== 'friends') fail(409, 'Bots only join Friends rooms. Switch this room to Friends first.');
        if (state.phase !== 'lobby' && state.phase !== 'reveal' && state.phase !== 'over') fail(409, 'Wait for the round to end');
        for (const b of mine) {
          if (added >= 2) break; // two at a time, so a 2-person test can reach 4 players (Guess the Answer's limit) before going to 5
          if (idsOf(room).includes(b.id) || idsOf(room).length >= MAX_PLAYERS) continue;
          state.players = [...idsOf(room), b.id]; state.scores[b.id] = 0; if (state.mode === 'nhie') state.fingers[b.id] = FINGERS; added++;
        }
        if (!room.p2) room.p2 = state.players[1] || null;
      });
      return send(res, 200, { ok: true, added });
    }
    if (body.action === 'remove') {
      const { rowCount } = await pool.query('DELETE FROM users WHERE is_bot');
      return send(res, 200, { ok: true, removed: rowCount });
    }
    fail(400, 'Unknown action');
  }

  if (pathname === '/api/rooms' && method === 'GET') {
    const { rows } = await pool.query(
      `SELECT code, p1, p2, state FROM rooms WHERE (p1 = $1 OR state->'players' @> to_jsonb($1::text) OR state->'invited' @> to_jsonb($1::text))
       AND (created_at > now() - interval '1 hour' OR state->>'phase' IN ('answer', 'guess'))
       ORDER BY created_at DESC LIMIT 30`, [me.id]);
    rows.splice(0, rows.length, ...rows.filter((r) => !(r.state.hidden || []).includes(me.id)));
    const ids = [...new Set(rows.flatMap((r) => [...idsOf(r), r.p1, ...(r.state.invited || [])]))];
    const { rows: people } = await pool.query('SELECT * FROM users WHERE id = ANY($1)', [ids]);
    const byId = Object.fromEntries(people.map((u) => [u.id, publicUser(u)]));
    const { rows: lastMsgs } = rows.length ? await pool.query(
      'SELECT DISTINCT ON (room_code) room_code, id, user_id, left(text, 90) AS text FROM messages WHERE room_code = ANY($1) ORDER BY room_code, id DESC', [rows.map((r) => r.code)]) : { rows: [] };
    const lastBy = Object.fromEntries(lastMsgs.map((m) => [m.room_code, m]));
    return send(res, 200, {
      rooms: rows.map((r) => {
        const lm = lastBy[r.code];
        const others = idsOf(r).filter((x) => x !== me.id).map((x) => byId[x]).filter(Boolean);
        const invitedMe = (r.state.invited || []).includes(me.id) && !idsOf(r).includes(me.id);
        const host = byId[r.p1] || null;
        const waitingFor = r.p1 === me.id ? (r.state.invited || []).map((x) => byId[x]).filter(Boolean)[0] || null : null;
        return { code: r.code, phase: r.state.phase, partner: invitedMe ? host : (others[0] || waitingFor), count: others.length + 1, others: others.slice(0, 3),
          invite: invitedMe ? { from: host, at: r.state.invitedAt || 0 } : null, pending: !!waitingFor && !others.length,
          chat: lm ? { id: Number(lm.id), mine: lm.user_id === me.id, from: (byId[lm.user_id] || {}).name || '', text: lm.text } : null };
      }),
    });
  }

  if (pathname === '/api/rooms' && method === 'POST') {
    const body = await readJson(req);
    let p2 = null;
    let audience = 'friends'; // Couples rooms exist only between linked partners
    if (body.friendId) {
      const { rows } = await pool.query('SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2', [me.id, body.friendId]);
      if (!rows[0]) fail(403, 'You can only invite friends');
      p2 = body.friendId;
      if (body.audience !== 'friends' && await linkedPair(pool, me.id, p2)) audience = 'couple';
      // Reuse the room these two already share, so both tapping "Play together" lands in the same place.
      const { rows: open } = await pool.query(
        `SELECT code FROM rooms WHERE ((p1 = $1 AND p2 = $2) OR (p1 = $2 AND p2 = $1))
         AND coalesce(state->>'audience', 'couple') <> 'friends' AND created_at > now() - interval '7 days'
         ORDER BY created_at DESC LIMIT 1`, [me.id, p2]);
      if (audience === 'couple' && open[0]) {
        // Reopen the shared room. If I was the one invited, this counts as accepting; if I'm the host, re-send the invite.
        await withRoom(open[0].code, me.id, (state, room) => {
          if (isHost(room, me.id) && !idsOf(room).includes(p2)) { state.invited = [p2]; state.invitedAt = Date.now(); }
          if (state.hidden) state.hidden = state.hidden.filter((x) => x !== me.id);
        }, { join: true });
        return send(res, 200, { code: open[0].code, reused: true });
      }
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const code = randomCode(6);
        const st = newState(me.id, null);
        if (p2) { st.invited = [p2]; st.invitedAt = Date.now(); }
        st.audience = audience;
        if (p2 && audience === 'couple') { const cs = await coupleGet(me.id, p2); st.used = JSON.parse(JSON.stringify(cs.seen || {})); }
        await pool.query('INSERT INTO rooms (code, p1, p2, state) VALUES ($1, $2, $3, $4)',
          [code, me.id, p2, st]);
        return send(res, 201, { code });
      } catch (err) {
        if (err.code !== '23505') throw err;
      }
    }
    fail(500, 'Could not create a room, try again');
  }

  if (parts[0] === 'api' && parts[1] === 'rooms' && parts[3] === 'decline' && method === 'POST') {
    const code = parts[2].toUpperCase();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM rooms WHERE code = $1 FOR UPDATE', [code]);
      if (rows[0]) {
        const st = rows[0].state;
        st.invited = (st.invited || []).filter((x) => x !== me.id);
        await client.query('UPDATE rooms SET state = $2, version = version + 1 WHERE code = $1', [code, st]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/rooms/join' && method === 'POST') {
    const body = await readJson(req);
    const code = String(body.code ?? '').trim().toUpperCase();
    await withRoom(code, me.id, (state) => { if (state.hidden) state.hidden = state.hidden.filter((x) => x !== me.id); }, { join: true });
    return send(res, 200, { code });
  }

  if (parts[0] === 'api' && parts[1] === 'rooms' && parts[2] && parts.length >= 3) {
    const code = parts[2].toUpperCase();
    const action = parts[3];

    if (!action && method === 'GET') {
      const room = await loadRoom(code, me.id);
      const since = Number(url.searchParams.get('since')) || 0;
      const players = await playersOf(room);
      const { rows } = await pool.query(
        'SELECT id, user_id, text, created_at FROM messages WHERE room_code = $1 AND id > $2 ORDER BY id DESC LIMIT 100',
        [code, since]);
      const messages = rows.reverse().map((m) => ({ id: Number(m.id), userId: m.user_id, text: m.text, at: m.created_at }));
      { const ids = idsOf(room); room.linkVerified = ids.length === 2 ? await linkedPair(pool, ids[0], ids[1]) : false; }
      const view = roomView(room, room.state, players, me.id, me.lang);
      // Polls ask for lite=1: photos are sent once (full load) and kept by the client, so repeated polls stay small.
      if (url.searchParams.get('lite') === '1') {
        view.players = view.players.map(({ photo, ...rest }) => ({ ...rest, hasPhoto: !!photo }));
      }
      const inv = (room.state.invited || [])[0];
      if (inv && room.p1 === me.id) {
        const { rows: u } = await pool.query('SELECT name FROM users WHERE id = $1', [inv]);
        if (u[0]) { view.inviting = u[0].name; view.invitingId = inv; }
      }
      return send(res, 200, { view, messages });
    }

    if (method === 'POST') {
      if (action === 'length') {
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); setLength(state, body); });
        return send(res, 200, { ok: true });
      }
      if (action === 'heat') {
        const body = await readJson(req);
        const bots = (await pool.query('SELECT id FROM users WHERE is_bot')).rows.map((r) => r.id);
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); setHeat(state, body, room, uid, bots); });
        return send(res, 200, { ok: true });
      }
      if (action === 'plan') {
        // Either player can edit the final Date Night Draft plan. Editing clears any "keep it" agreement so both approve the final text.
        const body = await readJson(req);
        await withRoom(code, me.id, (state) => {
          if (state.mode !== 'draft' || state.phase !== 'over') fail(409, 'The plan is not finished yet');
          if (!Array.isArray(body.lines) || body.lines.length > 12) fail(400, 'Send the plan lines');
          state.planLines = body.lines.map((l) => cleanText(l).slice(0, 200));
          state.keepAgree = [];
        });
        return send(res, 200, { ok: true });
      }
      if (action === 'keepPlan') {
        // One shared Keepsake, saved only when both partners agree to the final text, once per session.
        const body = await readJson(req);
        const r = await withRoom(code, me.id, (state, room, uid) => {
          if (state.mode !== 'draft' || state.phase !== 'over') fail(409, 'The plan is not finished yet');
          if (state.keepSaved) return { all: false };
          const set = new Set(state.keepAgree || []);
          if (body.agree === false) set.delete(uid); else set.add(uid);
          state.keepAgree = [...set];
          const ids = idsOf(room);
          const s = state.session;
          const all = ids.length === 2 && ids.every((id) => set.has(id)) && s && s.audience === 'couple' && room.linkVerified === true;
          const players = ids.map((id) => ({ id, name: '' }));
          const pt = me.lang === 'pt';
          const lines = state.planLines ? state.planLines.map((t) => ({ name: '', text: t })) : draftLines(state, pt ? 'pt' : 'en', players).map((l) => ({ name: l.title, text: l.label || (pt ? 'Sem escolha' : 'No pick') }));
          return { all, ids, sid: s && s.id, q: (pt ? 'Rascunho do Encontro · ' + (state.variant === 'remote' ? 'À distância' : 'Juntos') : 'Date Night Draft · ' + (state.variant === 'remote' ? 'Remote' : 'Together')), lines };
        });
        if (r.all) {
          await coupleUpdate(r.ids[0], r.ids[1], (cs) => C.keep(cs, 'both', r.q, r.lines, 'draft:' + r.sid), { requireLink: true });
          await withRoom(code, me.id, (state) => { state.keepSaved = true; });
        }
        return send(res, 200, { ok: true });
      }
      if (action === 'remove') {
        // The host can remove an away or disruptive player between games. Their seat, picks and any heat request go with them.
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => {
          hostOnly(room, uid);
          if (state.mode) fail(409, 'Go back to the lobby first');
          const ids = idsOf(room);
          if (body.userId === uid || !ids.includes(body.userId)) fail(400, 'Pick another player');
          state.players = ids.filter((id) => id !== body.userId);
          delete state.scores[body.userId];
          state.picks = Object.fromEntries(Object.entries(state.picks || {}).filter(([k]) => k !== body.userId));
          state.session = null;
          if (room.p2 === body.userId) room.p2 = state.players.find((id) => id !== room.p1) || null;
          // If everyone left in the room had already agreed to the heat request, it goes through now.
          const v = state.heatVote;
          if (v && state.players.every((id) => v.yes.includes(id))) { state.heat = v.to; }
          state.heatVote = null;
        });
        return send(res, 200, { ok: true });
      }
      if (action === 'heatVote') {
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => { voteHeat(state, room, uid, body.agree === true); });
        return send(res, 200, { ok: true });
      }
      if (action === 'surprise') {
        // Only suggests a game. The host confirms it, and it starts through the normal path with the room's own heat and sips.
        let mode = null;
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); if (state.mode) fail(409, 'A game is already running'); mode = pickSurprise(state, room); });
        return send(res, 200, { mode });
      }
      if (action === 'sips') {
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); setSips(state, body); });
        return send(res, 200, { ok: true });
      }
      if (action === 'audience') {
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); setAudience(state, body, room); });
        return send(res, 200, { ok: true });
      }
      if (action === 'lobby') {
        // Either partner can send the room back to the lobby (the game ends for both).
        await withRoom(code, me.id, (state, room) => { if (state.mode) resetToLobby(state); state.picks = {}; });
        return send(res, 200, { ok: true });
      }
      if (action === 'mode') {
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => { hostOnly(room, uid); startMode(state, room, body); state.picks = {}; });
        await runBots(code);
        return send(res, 200, { ok: true });
      }
      if (action === 'pick') {
        // Anyone can mark the games they'd like; the host sees their icon on those tiles and starts one.
        const body = await readJson(req);
        await withRoom(code, me.id, (state, room, uid) => {
          if (body.mode !== null && !MODE_IDS.includes(body.mode)) fail(400, 'Unknown game');
          state.picks = state.picks || {};
          state.picks[uid] = state.picks[uid] === body.mode ? null : body.mode;
        });
        return send(res, 200, { ok: true });
      }
      if (action === 'submit') {
        const body = await readJson(req);
        const r = await withRoom(code, me.id, (state, room, uid) => { submit(state, room, uid, body);
          // Matches that were already running before sessions existed get one now, so they can finish under the same rules.
          if (!state.session) state.session = { id: `legacy-${code}-${state.mode}`, mode: state.mode, audience: state.audience, roster: idsOf(room).slice(), legacy: true };
          return { earned: roundSparks(state), done: state.phase === 'reveal' || state.phase === 'over', ids: idsOf(room), used: { [state.mode]: [state.card.id] }, n: state.played, session: state.session }; });
        await creditCouple(r);
        await runBots(code);
        return send(res, 200, { ok: true });
      }
      if (action === 'hide') {
        // Remove a room from my home list (the other player keeps it).
        await withRoom(code, me.id, (state) => { state.hidden = [...new Set([...(state.hidden || []), me.id])]; });
        return send(res, 200, { ok: true });
      }
      if (action === 'next') {
        await withRoom(code, me.id, (state, room) => nextCard(state, room));
        await runBots(code);
        return send(res, 200, { ok: true });
      }
      if (action === 'chat') {
        const body = await readJson(req);
        const text = cleanText(body.text);
        if (!text) fail(400, 'Write a message first');
        await loadRoom(code, me.id);
        await pool.query('INSERT INTO messages (room_code, user_id, text) VALUES ($1, $2, $3)', [code, me.id, text]);
        const { rows: chatBots } = await pool.query('SELECT id FROM users WHERE is_bot AND id = ANY($1)', [idsOf(await loadRoom(code, me.id))]);
        if (chatBots.length) await pool.query('INSERT INTO messages (room_code, user_id, text) VALUES ($1, $2, $3)', [code, pickOne(chatBots).id, pickOne(BOT_CHAT)]);
        return send(res, 200, { ok: true });
      }
    }
  }

  fail(404, 'Not found');
}

/* ---------- static files and server ---------- */

function serveStatic(res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  const type = full.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  res.writeHead(200, { 'Content-Type': type });
  fs.createReadStream(full).pipe(res);
}

// One request handler for both a normal Node server and a Vercel serverless function.
let schemaReady = null;
const ensureSchema = () => schemaReady || (schemaReady = pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')).catch((e) => { schemaReady = null; throw e; }));
async function app(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // Vercel sends /api/* to /api/index?path=*; put the real path back
  if (url.pathname === '/api/index' && url.searchParams.has('path')) {
    url.pathname = '/api/' + url.searchParams.get('path');
    url.searchParams.delete('path');
  }
  try {
    if (url.pathname.startsWith('/api/')) { await ensureSchema(); return await handleApi(req, res, url); }
    return serveStatic(res, url.pathname);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: 'Something went wrong. Try again.' });
  }
}
module.exports = { app };

if (require.main === module) {
  ensureSchema()
    .then(() => http.createServer(app).listen(PORT, () => console.log(`Couple Games running on port ${PORT}`)))
    .catch((err) => { console.error('Startup failed:', err.message); process.exit(1); });
}
