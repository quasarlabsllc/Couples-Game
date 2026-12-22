'use strict';
// Game list + prompt decks. Prompts live in prompts.json and more-prompts.json as { id, aud: 'c'|'f'|'b', row } per game.
// Row formats: wyr [heat, aEn, aPt, bEn, bPt] · deep [level, en, pt] · meld [heat, leftEn, leftPt, rightEn, rightPt] · others [heat, en, pt, optsEn?, optsPt?]

const GAMES = {
  truths: { type: 'pick_write', icon: '💬', color: '#8b7bff', name: { en: 'Pick & Tell', pt: 'Escolhe e Conta' },
            desc: { en: 'Tap an answer or write your own, then compare.', pt: 'Toque numa resposta ou escreva a sua, depois comparem.' } },
  deep:   { type: 'write', icon: '🌊', color: '#e86bff', name: { en: 'Deep Talk', pt: 'Papo Profundo' },
            desc: { en: 'Three levels, from easy to real. Earn stars together.', pt: 'Três níveis, do leve ao profundo. Ganhem estrelas juntos.' } },
  meld:   { type: 'meld', icon: '🧠', color: '#4dc3ff', name: { en: 'Mind Meld', pt: 'Sintonia' },
            desc: { en: 'One gets a secret spot on a scale and gives a clue. Guess the spot.', pt: 'Um recebe um ponto secreto na escala e dá uma dica. Adivinhe o ponto.' } },
  guess:  { type: 'spotlight', icon: '🎯', color: '#ff8a65', players: [2, 4], name: { en: 'Guess the Answer', pt: 'Adivinhe a Resposta' },
            desc: { en: 'One picks, the rest guess. Take turns in the spotlight.', pt: 'Um escolhe, os outros adivinham. Cada um tem sua vez.' } },
  ttl:    { type: 'ttl', icon: '🤥', color: '#7ab8ff', name: { en: 'Two Truths & a Lie', pt: 'Duas Verdades e Uma Mentira' },
            desc: { en: 'Write two truths and a lie. Can they spot the fake?', pt: 'Escreva duas verdades e uma mentira. Eles descobrem qual é falsa?' } },
  wyr:    { type: 'pick', icon: '⚖️', color: '#ff6fa8', name: { en: 'Would You Rather', pt: 'Você Prefere' },
            desc: { en: 'Two choices. See who picked what.', pt: 'Duas opções. Veja quem escolheu o quê.' } },
  nhie:   { type: 'nhie', icon: '🙈', color: '#ffb84d', name: { en: 'Never Have I Ever', pt: 'Eu Nunca' },
            desc: { en: '5 fingers. Own up and lose one. Last one standing wins.', pt: '5 dedos. Confesse e perca um. Quem sobrar vence.' } },
  spill:  { type: 'hotseat', icon: '😈', color: '#ff5e5e', minHeat: 1, name: { en: 'Spill or Skip', pt: 'Conta ou Pula' },
            desc: { en: 'Hot seat: answer a spicy question or pass.', pt: 'Banquinho quente: responda ou pule.' } },
  funny:  { type: 'funny', icon: '😂', color: '#ffd24d', players: [3, 8], name: { en: 'Funniest Answer', pt: 'Resposta Mais Engraçada' },
            desc: { en: 'Everyone answers. Vote for the one that made you laugh.', pt: 'Todos respondem. Vote na que te fez rir.' } },
  mlt:    { type: 'mlt', icon: '👉', color: '#5ee0a0', name: { en: 'Most Likely To', pt: 'Quem é Mais Provável' },
            desc: { en: 'Point at who fits best.', pt: 'Aponte quem combina mais.' } },
  who:    { type: 'whosaid', icon: '🕵️', color: '#3dd6c6', players: [4, 8], name: { en: 'Who Said It?', pt: 'Quem Disse?' },
            desc: { en: 'Everyone writes. Match each answer to its author.', pt: 'Todos escrevem. Descubra quem escreveu cada resposta.' } },
  rank:   { type: 'rank', icon: '🏅', color: '#9b7bff', players: [2, 4], minutes: [8, 15], name: { en: 'Rank Me', pt: 'Me Ranqueie' },
            desc: { en: 'One ranks four choices in secret. The others guess the order.', pt: 'Um ordena quatro opções em segredo. Os outros adivinham a ordem.' } },
  draft:  { type: 'draft', icon: '🌙', color: '#c28bff', players: [2, 2], minutes: [10, 25], name: { en: 'Date Night Draft', pt: 'Rascunho do Encontro' },
            desc: { en: 'Take turns drafting the plan for a date night, together or from afar.', pt: 'Revezem para montar o plano de um encontro, juntos ou à distância.' } },
};
// Variations of one title. Risk It is Guess the Answer for exactly two players, with a confidence bet.
const VARIANTS = {
  risk: { of: 'guess', icon: '🎲', color: '#ff7a45', players: [2, 2], contexts: ['couple', 'friends'], name: { en: 'Risk It', pt: 'Arrisca' },
          desc: { en: 'Guess the Answer with a bet: how sure are you? Right earns, wrong costs.', pt: 'Adivinhe a Resposta com aposta: quão certo você está? Acertou ganha, errou perde.' } },
};
// Prompts per game. Two-player Guess rounds are adjusted to complete pairs by the server.
// [normal, long]. Normal aims for about 5-10 minutes for a couple; "long" for about 10-20.
const ROUNDS = { wyr: [15, 20], mlt: [15, 20], nhie: [15, 20], truths: [15, 15], deep: [10, 15], meld: [10, 20], guess: [15, 30], ttl: [10, 15], spill: [15, 25], funny: [15, 30], who: [10, 20], rank: [8, 12], draft: [6, 10] };
for (const [id, n] of Object.entries(ROUNDS)) if (GAMES[id]) GAMES[id].rounds = n;
// what shows on each side of the app, in order
const SHELVES = {
  couple: ['truths', 'meld', 'deep', 'guess', 'risk', 'rank', 'draft', 'ttl', 'wyr', 'mlt', 'nhie', 'spill'],
  friends: ['funny', 'mlt', 'who', 'nhie', 'wyr', 'spill', 'meld', 'ttl', 'guess', 'risk', 'rank'],
};
// One definition per title: which contexts can play it, how many players, and which heat levels exist.
// The server, lobby, library and recommendations all read these, so they cannot disagree.
const MAX_ROOM = 8;
for (const [id, g] of Object.entries(GAMES)) {
  g.contexts = ['couple', 'friends'].filter((c) => SHELVES[c].includes(id));
  g.min = g.players ? g.players[0] : 2;
  g.max = g.players ? g.players[1] : MAX_ROOM;
  g.heats = [0, 1, 2].filter((h) => h >= (g.minHeat || 0));
}
// These two titles have Sweet content only, so they show a "Sweet only" tag instead of a heat setting that would do nothing.
GAMES.rank.heats = [0]; GAMES.draft.heats = [0];
// Can this title start with this audience and roster? Couples needs exactly two players with a verified partner link.
function eligibility(id, { audience, count, linked }) {
  const g = GAMES[id] || (VARIANTS[id] && { ...VARIANTS[id], min: VARIANTS[id].players[0], max: VARIANTS[id].players[1] });
  if (!g) return { ok: false, code: 'unknown', message: 'Unknown game' };
  const ctx = audience === 'friends' ? 'friends' : 'couple';
  if (!g.contexts.includes(ctx)) return { ok: false, code: 'audience', message: `${g.name.en} is not available for ${ctx === 'friends' ? 'friends' : 'couples'}` };
  if (ctx === 'couple') {
    if (count !== 2) return { ok: false, code: 'count', message: 'Couples games are for exactly two linked partners' };
    if (!linked) return { ok: false, code: 'link', message: 'Link with your partner to play Couples games, or play as friends' };
    return { ok: true };
  }
  if (count < g.min) return { ok: false, code: 'count_min', message: `${g.name.en} needs at least ${g.min} players` };
  if (count > g.max) return { ok: false, code: 'count_max', message: `${g.name.en} is for up to ${g.max} players` };
  return { ok: true };
}
// Up to three games this room can actually start right now: never-played first, then the one played longest ago.
// Heat-locked titles are left out so a suggestion can never ask the group to turn the heat up.
function recommend(ctx, { heat = 0, recent = [], limit = 3 } = {}) {
  const order = SHELVES[ctx.audience === 'friends' ? 'friends' : 'couple'];
  const ok = order.filter((id) => eligibility(id, ctx).ok && ((GAMES[id] || VARIANTS[id]).minHeat || 0) <= heat);
  const age = (id) => { const i = recent.indexOf(id); return i < 0 ? Infinity : i; };
  const ranked = ok.map((id, k) => ({ id, k })).sort((a, b) => age(b.id) - age(a.id) || a.k - b.k).map((x) => x.id);
  const fresh = ranked.filter((id) => id !== recent[0]);
  return (fresh.length >= limit ? fresh : [...fresh, ...ranked.filter((id) => id === recent[0])]).slice(0, limit);
}
// games with a sips rule
const SIPS_GAMES = ['wyr', 'nhie', 'mlt', 'guess', 'spill', 'ttl', 'meld', 'funny'];

const PROMPTS = require('./prompts.json');
const EXTRA = require('./more-prompts.json');
const RANK = require('./rank-prompts.json');
const DRAFT = require('./draft-data.json');
function build(mode, p) {
  const r = p.row;
  const card = { id: p.id, aud: p.aud, heat: mode === 'deep' ? 0 : r[0] | 0, en: {}, pt: {} };
  if (mode === 'wyr') {
    card.en = { text: 'Would you rather…', options: [r[1], r[3]] };
    card.pt = { text: 'Você prefere…', options: [r[2], r[4]] };
  } else if (mode === 'meld') {
    card.en = { text: `${r[1]} ⟷ ${r[3]}`, ends: [r[1], r[3]] };
    card.pt = { text: `${r[2]} ⟷ ${r[4]}`, ends: [r[2], r[4]] };
  } else {
    card.en.text = r[1]; card.pt.text = r[2];
    if (Array.isArray(r[3])) { card.en.options = r[3]; card.pt.options = r[4]; }
    if (mode === 'deep') card.lvl = Math.min(3, Math.max(1, r[0] | 0));
  }
  card.naughty = card.heat > 0;
  return card;
}
const DECKS = {};
// wyr-w7 duplicates wyr-b1. Keep the original row for historical references.
for (const mode of Object.keys(GAMES)) DECKS[mode] = [...(PROMPTS[mode] || []), ...(EXTRA[mode] || []), ...(RANK[mode] || [])].map(p => build(mode,p));
// Date Night Draft: one card per decision. The option lists live in draft-data.json (at least 12 per decision per setting).
DECKS.draft = Object.entries(DRAFT.decisions).map(([k, d]) => ({ id: 'draft-' + k, aud: 'c', heat: 0, naughty: false, en: { text: d.en }, pt: { text: d.pt } }));
const DRAFT_ORDER = { false: DRAFT.standard.map((k) => 'draft-' + k), true: DRAFT.extended.map((k) => 'draft-' + k) };
const TYPES = Object.fromEntries(Object.entries(GAMES).map(([k, g]) => [k, g.type]));
const LABELS = {
  en: { yes: 'Yes', no: 'No', have: 'I have 🙋', never: 'Never 😇', willAnswer: 'Will answer', willSkip: 'Will pass', skipped: 'Passed', lieMark: '🤥 The lie' },
  pt: { yes: 'Sim', no: 'Não', have: 'Eu já fiz 🙋', never: 'Nunca 😇', willAnswer: 'Vai responder', willSkip: 'Vai pular', skipped: 'Pulou', lieMark: '🤥 A mentira' },
};
const AVATARS = ['🦊', '🐻', '🐰', '🐱', '🐶', '🦉', '🐼', '🦝', '🐕', '🐙', '🦄', '🌻', '🌙', '⭐', '💜', '🔥'];
const COLORS = ['#ff6fa8', '#8b7bff', '#5ee0a0', '#ffb84d', '#4dc3ff', '#ff8a65'];

module.exports = { DECKS, TYPES, GAMES, SHELVES, SIPS_GAMES, LABELS, AVATARS, COLORS, MAX_ROOM, eligibility, recommend, VARIANTS, DRAFT, DRAFT_ORDER };
