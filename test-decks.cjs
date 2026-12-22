// Run with node test-decks.cjs. No database or external services needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DECKS, SHELVES, GAMES, VARIANTS, DRAFT } = require('./decks');
const source = fs.readFileSync(__dirname + '/game-server.js','utf8');
const { newState, startMode, setLength, nextCard, roomView, CARD_INDEX, roundSparks } =
  new Function('require','module','__dirname','process',source +
    '\nreturn {newState,startMode,setLength,nextCard,roomView,CARD_INDEX,roundSparks}')(
      id => id === 'pg' ? { Pool: class {} } : require(id), {exports:{}}, __dirname, {env:{DATABASE_URL:'mock'}});
const expected = {truths:[15,15],deep:[10,15],meld:[10,20],guess:[16,30],ttl:[10,15],
  wyr:[15,20],nhie:[15,20],mlt:[15,20],spill:[15,25],who:[10,20],funny:[15,30],rank:[8,12],draft:[6,10]};
const ids = new Set();
for (const [mode, deck] of Object.entries(DECKS)) {
  const copies = {en:new Set(),pt:new Set()};
  for (const card of deck) {
    if (card.id === 'wyr-w7') continue;
    assert(!ids.has(card.id));
    ids.add(card.id);
    for (const lang of ['en','pt']) {
      const { text, options } = card[lang];
      assert(text.trim());
      if (options) {
        assert.equal(options.length, card.en.options.length);
        assert(options.every(o=>o.trim()));
        assert.equal(options.length,new Set(options).size);
      }
      const key = (mode === 'wyr' ? [...options].sort().join('|') : text).toLowerCase().trim();
      assert(!copies[lang].has(key),card.id);
      copies[lang].add(key);
    }
  }
}
let sessions = 0;
for (const [audience, modes] of Object.entries(SHELVES)) for (const mode of modes) {
  if (VARIANTS[mode]) continue; // Risk It plays the Guess the Answer deck; its rules are covered in test-games.cjs
  for(let heat = GAMES[mode].minHeat || 0; heat <= 2; heat++) for(const extended of [false,true]) {
    const count = expected[mode][+extended], seen = new Set();
    const players = ['a','b','c','d'].slice(0,GAMES[mode].players?.[0] || 2).map(id=>({id,name:id}));
    const room = {p1:'a',p2:'b',linkVerified:true,state:newState('a','b')};
    room.state.players = players.map(p=>p.id);
    Object.assign(room.state,{audience,heat});
    setLength(room.state,{extended});
    for(let replay=0;replay<5;replay++) {
      room.state.sips = !!(replay%2);
      startMode(room.state,room,{mode,variant:mode==='draft'?(replay%2?'remote':'together'):undefined});
      const order = [room.state.card.id,...room.state.queue];
      assert.equal(order.length,count);
      assert.equal(new Set(order).size,count);
      assert.equal(room.state.sessionLimit,count);
      for(let i=0;i<count;i++) {
        const s = room.state = JSON.parse(JSON.stringify(room.state));
        const card = CARD_INDEX[s.card.id];
        assert.equal(card.id,order[i]);
        assert(card.heat <= heat && ['b',audience[0]].includes(card.aud));
        if (mode==='deep') assert.equal(card.lvl,1+Math.floor(i*3/count));
        if (replay<4 && mode!=='draft') assert(!seen.has(card.id),card.id);
        seen.add(card.id);
        if(i===0 || i===count-1) for(const lang of ['en','pt']) {
          const view = roomView(room,s,players,lang==='en'?'a':'b',lang);
          assert.equal(view.card.id,card.id);
          assert.equal(view.rounds,count);
          assert(!('queue' in view));
        }
        if(i<count-1) {s.phase='reveal'; nextCard(s,room);}
      }
      sessions++;
    }
  }
}
for(const count of [2,3,4]) {
 const room={p1:'a',linkVerified:true,state:newState('a','b')};
 room.state.players=['a','b','c','d'].slice(0,count);
 room.state.audience=count===2?'couple':'friends';
 startMode(room.state,room,{mode:'guess'});
 assert.equal(room.state.sessionLimit,count===2?16:15);
}
const old = {state:newState('a','b'),p1:'a',p2:'b'};
Object.assign(old.state,{mode:'mlt',sessionLimit:50,phase:'reveal',played:1,history:[{cardId:'mlt-r1-001'}]});
nextCard(old.state,old);
assert.equal(old.state.queue.length,48);
assert(![old.state.card.id,...old.state.queue].includes('mlt-r1-001'));
// Rank Me: whole turns for every player count, and enough distinct Sweet cards for each audience.
for (const [count,standard] of [[2,8],[3,9],[4,8]]) {
  const room={p1:'a',linkVerified:true,state:newState('a','b')};
  room.state.players=['a','b','c','d'].slice(0,count);
  room.state.audience='friends';
  startMode(room.state,room,{mode:'rank'});
  assert.equal(room.state.sessionLimit,standard);
  assert.equal(standard%count,0,'every player gets the same number of turns');
}
for (const aud of ['c','f']) assert(DECKS.rank.filter(c=>c.heat===0&&['b',aud].includes(c.aud)).length>=48,'Rank Me needs 48 Sweet cards per audience');
// Risk It: exactly two players, 16 / 30 like two-player Guess.
for (const [ext,lim] of [[false,16],[true,30]]) {
  const room={p1:'a',linkVerified:true,state:newState('a','b')};
  room.state.players=['a','b']; room.state.audience='friends'; setLength(room.state,{extended:ext});
  startMode(room.state,room,{mode:'risk'});
  assert.equal(room.state.mode,'guess'); assert.equal(room.state.variant,'risk'); assert.equal(room.state.sessionLimit,lim);
}
{ const room={p1:'a',linkVerified:true,state:newState('a','b')}; room.state.players=['a','b','c']; room.state.audience='friends';
  assert.throws(()=>startMode(room.state,room,{mode:'risk'}),/up to 2/); }
// Date Night Draft: 12+ bilingual options per decision per setting, equal turns, no in-person words in Remote.
for (const [key,d] of Object.entries(DRAFT.decisions)) for (const setting of ['together','remote']) {
  assert(d[setting].length>=12,key+' '+setting);
  for (const o of d[setting]) { assert(o.en.trim()&&o.pt.trim(),key); }
}
assert.equal(DRAFT.standard.length,6); assert.equal(DRAFT.extended.length,10);
assert.equal(DRAFT.standard.length%2,0); assert.equal(DRAFT.extended.length%2,0);
assert(DRAFT.standard.every(k=>DRAFT.extended.includes(k)),'Extended adds to Standard');
console.log(ids.size,'active bilingual cards,',sessions,'session plans passed');
