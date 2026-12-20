'use strict';
// Game list + prompt decks. Prompts live in prompts.json as { id, aud: 'c'|'f'|'b', row } per game.
// Row formats: wyr [heat, aEn, aPt, bEn, bPt] · deep [level, en, pt] · meld [heat, leftEn, leftPt, rightEn, rightPt] · others [heat, en, pt, optsEn?, optsPt?]

const GAMES = {
  truths: { type: 'pick_write', icon: '💬', color: '#8b7bff', name: { en: 'Pick & Tell', pt: 'Escolhe e Conta' },
            desc: { en: 'Tap an answer or write your own, then compare.', pt: 'Toque numa resposta ou escreva a sua, depois comparem.' } },
  deep:   { type: 'write', icon: '🌊', color: '#e86bff', name: { en: 'Deep Talk', pt: 'Papo Profundo' },
            desc: { en: 'Three levels, from easy to real. No scoring.', pt: 'Três níveis, do leve ao profundo. Sem pontos.' } },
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
  spill:  { type: 'hotseat', icon: '😈', color: '#ff5e5e', minHeat: 1, name: { en: 'Spill or Sip', pt: 'Conta ou Bebe' },
            desc: { en: 'Hot seat: answer a spicy question or sip. Others bet which.', pt: 'Banquinho quente: responda ou beba. Os outros apostam.' } },
  funny:  { type: 'funny', icon: '😂', color: '#ffd24d', players: [3, 8], name: { en: 'Funniest Answer', pt: 'Resposta Mais Engraçada' },
            desc: { en: 'Everyone answers. Vote for the one that made you laugh.', pt: 'Todos respondem. Vote na que te fez rir.' } },
  mlt:    { type: 'mlt', icon: '👉', color: '#5ee0a0', name: { en: 'Most Likely To', pt: 'Quem é Mais Provável' },
            desc: { en: 'Point at who fits best.', pt: 'Aponte quem combina mais.' } },
  who:    { type: 'whosaid', icon: '🕵️', color: '#3dd6c6', players: [4, 8], name: { en: 'Who Said It?', pt: 'Quem Disse?' },
            desc: { en: 'Everyone writes. Match each answer to its author.', pt: 'Todos escrevem. Descubra quem escreveu cada resposta.' } },
};
// Prompts per game before it wraps up (turn-based games use even numbers so each player gets equal turns)
// [normal, long]. Normal aims for about 5-10 minutes for a couple; "long" (sips on, or Naughty heat) for about 10-20.
const ROUNDS = { wyr: [25, 50], mlt: [25, 50], nhie: [30, 50], truths: [15, 15], deep: [10, 25], meld: [10, 25], guess: [15, 30], ttl: [10, 15], spill: [15, 30], funny: [15, 30], who: [10, 20] };
for (const [id, n] of Object.entries(ROUNDS)) if (GAMES[id]) GAMES[id].rounds = n;
// what shows on each side of the app, in order
const SHELVES = {
  couple: ['truths', 'meld', 'deep', 'guess', 'ttl', 'wyr', 'mlt', 'nhie', 'spill'],
  friends: ['funny', 'mlt', 'who', 'nhie', 'wyr', 'spill', 'meld', 'ttl', 'guess'],
};
// games with a sips rule
const SIPS_GAMES = ['wyr', 'nhie', 'mlt', 'guess', 'spill', 'ttl', 'meld', 'funny'];

const PROMPTS = require('./prompts.json');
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
for (const mode of Object.keys(GAMES)) DECKS[mode] = (PROMPTS[mode] || []).map((p) => build(mode, p));
const TYPES = Object.fromEntries(Object.entries(GAMES).map(([k, g]) => [k, g.type]));
const LABELS = {
  en: { yes: 'Yes', no: 'No', have: 'I have 🙋', never: 'Never 😇', willAnswer: 'Will answer', willSkip: 'Will sip 🍺', skipped: 'Skipped and sipped 🍺', lieMark: '🤥 The lie' },
  pt: { yes: 'Sim', no: 'Não', have: 'Eu já fiz 🙋', never: 'Nunca 😇', willAnswer: 'Vai responder', willSkip: 'Vai beber 🍺', skipped: 'Pulou e bebeu 🍺', lieMark: '🤥 A mentira' },
};
const AVATARS = ['🦊', '🐻', '🐰', '🐱', '🐶', '🦉', '🐼', '🦝', '🐕', '🐙', '🦄', '🌻', '🌙', '⭐', '💜', '🔥'];
const COLORS = ['#ff6fa8', '#8b7bff', '#5ee0a0', '#ffb84d', '#4dc3ff', '#ff8a65'];

module.exports = { DECKS, TYPES, GAMES, SHELVES, SIPS_GAMES, LABELS, AVATARS, COLORS };
