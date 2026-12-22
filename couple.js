'use strict';
// Couple space: daily question, shared streak, sparks, "Our Place" room, frames and keepsakes.
// Pure functions on a plain state object so the server (Postgres JSONB) and the preview (memory) share them.

const ITEMS = [
  // slot, icon, price
  { id: 'couch', slot: 'floorC', icon: '🛋️', price: 30, name: { en: 'Couch', pt: 'Sofá' } },
  { id: 'bed', slot: 'floorC', icon: '🛏️', price: 40, name: { en: 'Big bed', pt: 'Cama grande' } },
  { id: 'piano', slot: 'floorC', icon: '🎹', price: 60, name: { en: 'Piano', pt: 'Piano' } },
  { id: 'plant', slot: 'floorL', icon: '🪴', price: 10, name: { en: 'Plant', pt: 'Planta' } },
  { id: 'lamp', slot: 'floorL', icon: '🛋', price: 0, hidden: true, name: { en: '', pt: '' } },
  { id: 'guitar', slot: 'floorL', icon: '🎸', price: 18, name: { en: 'Guitar', pt: 'Violão' } },
  { id: 'tv', slot: 'floorR', icon: '📺', price: 25, name: { en: 'TV', pt: 'TV' } },
  { id: 'books', slot: 'floorR', icon: '📚', price: 15, name: { en: 'Book stack', pt: 'Pilha de livros' } },
  { id: 'gift', slot: 'floorR', icon: '🎁', price: 12, name: { en: 'Gift box', pt: 'Presente' } },
  { id: 'dog', slot: 'pet', icon: '🐕', price: 35, name: { en: 'Dog', pt: 'Cachorro' } },
  { id: 'cat', slot: 'pet', icon: '🐈', price: 35, name: { en: 'Cat', pt: 'Gato' } },
  { id: 'bunny', slot: 'pet', icon: '🐇', price: 30, name: { en: 'Bunny', pt: 'Coelho' } },
  { id: 'art', slot: 'wallL', icon: '🖼️', price: 15, name: { en: 'Painting', pt: 'Quadro' } },
  { id: 'clock', slot: 'wallL', icon: '🕰️', price: 12, name: { en: 'Clock', pt: 'Relógio' } },
  { id: 'heart', slot: 'wallL', icon: '💖', price: 8, name: { en: 'Heart sign', pt: 'Placa de coração' } },
  { id: 'moon', slot: 'window', icon: '🌙', price: 10, name: { en: 'Moon view', pt: 'Vista da lua' } },
  { id: 'sun', slot: 'window', icon: '🌅', price: 10, name: { en: 'Sunset view', pt: 'Vista do pôr do sol' } },
  { id: 'city', slot: 'window', icon: '🌃', price: 14, name: { en: 'City lights', pt: 'Luzes da cidade' } },
  { id: 'beach', slot: 'window', icon: '🏝️', price: 20, name: { en: 'Beach view', pt: 'Vista da praia' } },
  { id: 'candles', slot: 'wallR', icon: '🕯️', price: 8, name: { en: 'Candles', pt: 'Velas' } },
  { id: 'lights', slot: 'wallR', icon: '✨', price: 12, name: { en: 'Fairy lights', pt: 'Luzinhas' } },
  { id: 'flag', slot: 'wallR', icon: '🇧🇷', price: 10, name: { en: 'Brazil flag', pt: 'Bandeira do Brasil' } },
  { id: 'disco', slot: 'top', icon: '🪩', price: 25, name: { en: 'Disco ball', pt: 'Globo de luz' } },
  { id: 'bulb', slot: 'top', icon: '💡', price: 6, name: { en: 'Light bulb', pt: 'Lâmpada' } },
].filter((i) => !i.hidden);
const SLOTS = ['top', 'wallL', 'window', 'wallR', 'floorL', 'floorC', 'floorR', 'pet'];
const THEMES = [
  { id: 'cozy', price: 0, wall: '#3a2f3f', floor: '#5a4436', name: { en: 'Cozy', pt: 'Aconchego' } },
  { id: 'sunset', price: 20, wall: '#6b3a4a', floor: '#8a5a3c', name: { en: 'Sunset', pt: 'Pôr do sol' } },
  { id: 'ocean', price: 20, wall: '#1f4a5a', floor: '#c9b38a', name: { en: 'Ocean', pt: 'Oceano' } },
  { id: 'forest', price: 20, wall: '#2f4a35', floor: '#6b4f33', name: { en: 'Forest', pt: 'Floresta' } },
  { id: 'midnight', price: 30, wall: '#1c1c3a', floor: '#2c2c44', name: { en: 'Midnight', pt: 'Meia-noite' } },
];
const FRAMES = [
  { id: 'none', price: 0, name: { en: 'None', pt: 'Nenhuma' } },
  { id: 'gold', price: 20, name: { en: 'Gold', pt: 'Ouro' } },
  { id: 'hearts', price: 25, name: { en: 'Hearts', pt: 'Corações' } },
  { id: 'neon', price: 25, name: { en: 'Neon', pt: 'Neon' } },
  { id: 'rainbow', price: 35, name: { en: 'Rainbow', pt: 'Arco-íris' } },
];
const SKIPS_PER_WEEK = 2;
const SPARKS = { standard: 30, extended: 60, daily: 10, weekBonus: 15 };

const dayNum = (dayStr) => Math.floor(Date.parse(dayStr + 'T00:00:00Z') / 86400000);
const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const hash = (x) => { let h = 5381; for (const c of String(x)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h; };

function fresh() {
  return { sparks: 60, streak: 0, best: 0, lastDay: null, skips: { week: 0, used: 0 }, daily: null, dailySeen: [],
    owned: ['cozy', 'none'], placed: {}, theme: 'cozy', frames: {}, keeps: [], seen: {}, paid: [] };
}
function norm(s) { return Object.assign(fresh(), s || {}); }

function skipsLeft(s, day) {
  const wk = Math.floor(dayNum(day) / 7);
  return s.skips.week === wk ? SKIPS_PER_WEEK - s.skips.used : SKIPS_PER_WEEK;
}
// streak as it stands today (0 if it already broke)
function liveStreak(s, day) {
  if (!s.lastDay) return 0;
  const gap = dayNum(day) - dayNum(s.lastDay);
  if (gap <= 1) return s.streak;
  return gap - 1 <= skipsLeft(s, day) ? s.streak : 0;
}

function dailyFor(s, day, pool, pairKey) {
  if (s.daily && s.daily.day === day) return s.daily;
  const seen = new Set(s.dailySeen);
  let list = pool.filter((c) => !seen.has(c.id));
  if (!list.length) { s.dailySeen = []; list = pool; }
  const c = list[hash(day + pairKey) % list.length];
  s.daily = { day, qid: c.id, answers: {} };
  s.dailySeen.push(c.id);
  if (s.dailySeen.length > 400) s.dailySeen.shift();
  return s.daily;
}

function answerDaily(s, day, uid, other, text, pool, pairKey) {
  const d = dailyFor(s, day, pool, pairKey);
  if (d.answers[uid]) throw Object.assign(new Error('You already answered today'), { status: 409 });
  d.answers[uid] = text;
  if (d.answers[other]) completeDay(s, day);
}
function completeDay(s, day) {
  if (s.lastDay === day) return;
  const gap = s.lastDay ? dayNum(day) - dayNum(s.lastDay) : null;
  if (gap === 1) s.streak += 1;
  else if (gap !== null && gap - 1 <= skipsLeft(s, day)) {
    const wk = Math.floor(dayNum(day) / 7);
    if (s.skips.week !== wk) s.skips = { week: wk, used: 0 };
    s.skips.used += gap - 1; s.streak += 1;
  } else s.streak = 1;
  s.lastDay = day;
  s.best = Math.max(s.best, s.streak);
  s.sparks += SPARKS.daily + (s.streak % 7 === 0 ? SPARKS.weekBonus : 0);
}

// Seen cards and currency are separate: a room can remember what it played without touching anyone's balance.
function markSeen(s, used) {
  if (!used) return;
  for (const [mode, ids] of Object.entries(used)) {
    const set = new Set(s.seen[mode] || []);
    for (const id of ids) { set.delete(id); set.add(id); }
    s.seen[mode] = [...set].slice(-500);
  }
}
// Pays shared Sparks once per key (session id + round). A repeated key is ignored, so refreshes and retries never double-pay.
function credit(s, key, earned) {
  if (!Number.isSafeInteger(earned) || earned < 0) throw new Error('Invalid round reward');
  s.paid = s.paid || [];
  if (s.paid.includes(key)) return false;
  s.sparks += earned;
  s.paid.push(key);
  if (s.paid.length > 300) s.paid.shift();
  return true;
}

const err = (status, msg) => Object.assign(new Error(msg), { status });
function find(id) { return ITEMS.find((x) => x.id === id) || THEMES.find((x) => x.id === id) || FRAMES.find((x) => x.id === id); }
function buy(s, id) {
  const it = find(id);
  if (!it) throw err(400, 'Unknown item');
  if (s.owned.includes(id)) return;
  if (s.sparks < it.price) throw err(409, 'Not enough sparks yet. Keep playing!');
  s.sparks -= it.price; s.owned.push(id);
}
function place(s, slot, id) {
  if (!SLOTS.includes(slot)) throw err(400, 'Unknown spot');
  if (id === null) { delete s.placed[slot]; return; }
  const it = ITEMS.find((x) => x.id === id);
  if (!it || it.slot !== slot) throw err(400, 'That does not go there');
  if (!s.owned.includes(id)) buy(s, id);
  s.placed[slot] = id;
}
function setTheme(s, id) {
  const th = THEMES.find((x) => x.id === id); if (!th) throw err(400, 'Unknown theme');
  if (!s.owned.includes(id)) buy(s, id);
  s.theme = id;
}
function setFrame(s, uid, id) {
  const fr = FRAMES.find((x) => x.id === id); if (!fr) throw err(400, 'Unknown frame');
  if (!s.owned.includes(id)) buy(s, id);
  s.frames[uid] = id;
}
function keep(s, by, q, lines, key) {
  const clean = (lines || []).slice(0, 8).map((l) => ({ name: String(l.name || '').slice(0, 40), text: String(l.text || '').trim().slice(0, 280) })).filter((l) => l.text);
  const qq = String(q || '').trim().slice(0, 200);
  if (!qq || !clean.length) throw err(400, 'Nothing to keep');
  if (key && s.keeps.some((k) => k.key === key)) return; // one Keepsake per session, however many retries
  if (s.keeps.some((k) => k.q === qq && JSON.stringify(k.lines) === JSON.stringify(clean))) return;
  s.keeps.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), by, q: qq, lines: clean, ...(key ? { key } : {}) });
  if (s.keeps.length > 300) s.keeps.pop();
}
function unkeep(s, id) { s.keeps = s.keeps.filter((k) => k.id !== id); }

function view(s, me, other, day, lang, pool, pairKey, names) {
  const d = dailyFor(s, day, pool, pairKey);
  const q = pool.find((c) => c.id === d.qid) || pool[0];
  const both = !!(d.answers[me] && d.answers[other]);
  return {
    sparks: s.sparks, streak: liveStreak(s, day), best: s.best, skipsLeft: skipsLeft(s, day), doneToday: s.lastDay === day,
    daily: { q: q ? q[lang].text : '', mine: d.answers[me] || null, theirs: both ? d.answers[other] : null, theyAnswered: !!d.answers[other] },
    owned: s.owned, placed: s.placed, theme: s.theme, frames: s.frames, keeps: s.keeps.slice(0, 100),
    catalog: { items: ITEMS, slots: SLOTS, themes: THEMES, frames: FRAMES },
    names,
  };
}

module.exports = { fresh, norm, today, view, answerDaily, markSeen, credit, buy, place, setTheme, setFrame, keep, unkeep, liveStreak, completeDay, ITEMS, THEMES, FRAMES, SLOTS, SPARKS };
