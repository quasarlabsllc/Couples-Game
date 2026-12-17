const base = 'http://localhost:' + process.env.PORT;
const call = async (tok, m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(m + ' ' + p + ' ' + r.status + ' ' + j.error); return j; };
(async () => {
  const meta = await call(null, 'GET', '/api/meta');
  console.log('shelves', JSON.stringify(meta.shelves));
  const mk = async (n) => (await call(null, 'POST', '/api/signup', { name: n, avatar: meta.avatars[0], color: meta.colors[0], lang: 'en' }));
  const U = []; for (const n of ['Ann', 'Ben', 'Cy']) U.push(await mk(n));
  const tok = U.map((u) => u.token), id = U.map((u) => u.user.id);
  // friends + couple space
  await call(tok[0], 'POST', '/api/friends/request', { userId: id[1] });
  await call(tok[1], 'POST', '/api/friends/request', { userId: id[0] });
  let c = (await call(tok[0], 'GET', '/api/couple?with=' + id[1])).couple;
  console.log('couple start', c.sparks, c.streak, c.daily.q, c.daily.mine, c.skipsLeft);
  c = (await call(tok[0], 'POST', '/api/couple/daily', { with: id[1], text: 'Coffee first' })).couple;
  console.log('after my answer: theirs', c.daily.theirs, 'they answered', c.daily.theyAnswered, 'streak', c.streak);
  c = (await call(tok[1], 'POST', '/api/couple/daily', { with: id[0], text: 'You first' })).couple;
  console.log('both answered:', c.daily.mine, '|', c.daily.theirs, 'streak', c.streak, 'sparks', c.sparks);
  try { await call(tok[1], 'POST', '/api/couple/daily', { with: id[0], text: 'again' }); console.log('BAD: double answer'); } catch (e) { console.log('double answer blocked'); }
  c = (await call(tok[0], 'POST', '/api/couple/place', { with: id[1], slot: 'floorC', item: 'couch' })).couple;
  c = (await call(tok[0], 'POST', '/api/couple/frame', { with: id[1], item: 'gold' })).couple;
  console.log('placed', JSON.stringify(c.placed), 'frames', JSON.stringify(c.frames), 'sparks', c.sparks);
  try { await call(tok[0], 'POST', '/api/couple/place', { with: id[1], slot: 'floorC', item: 'piano' }); console.log('BAD bought piano'); } catch (e) { console.log('too poor ok:', e.message.split(' ').slice(3).join(' ')); }
  c = (await call(tok[0], 'POST', '/api/couple/keep', { with: id[1], q: 'Test q', lines: [{ name: 'Ann', text: 'hi' }] })).couple;
  console.log('keeps', c.keeps.length);
  try { await call(tok[2], 'GET', '/api/couple?with=' + id[0]); console.log('BAD non-friend'); } catch (e) { console.log('non-friend blocked'); }
  // 2 player couple room: sparks per round
  const { code: c2 } = await call(tok[0], 'POST', '/api/rooms', { friendId: id[1] });
  await call(tok[0], 'POST', `/api/rooms/${c2}/mode`, { mode: 'meld' });
  let v = (await call(tok[0], 'GET', '/api/rooms/' + c2)).view;
  const spotI = v.spot.id === id[0] ? 0 : 1, other = 1 - spotI;
  const vs = (await call(tok[spotI], 'GET', '/api/rooms/' + c2)).view;
  console.log('meld ends', JSON.stringify(vs.card.ends), 'target seen by spot', vs.meldTarget, 'other sees', (await call(tok[other], 'GET', '/api/rooms/' + c2)).view.meldTarget);
  await call(tok[spotI], 'POST', `/api/rooms/${c2}/submit`, { t: 'pineapple pizza' });
  const vg = (await call(tok[other], 'GET', '/api/rooms/' + c2)).view;
  console.log('guesser sees clue', vg.meldClue, 'phase', vg.phase);
  await call(tok[other], 'POST', `/api/rooms/${c2}/submit`, { n: vs.meldTarget });
  v = (await call(tok[0], 'GET', '/api/rooms/' + c2)).view;
  console.log('meld reveal', JSON.stringify(v.reveal.meld), JSON.stringify(v.reveal.rows.map((r) => [r.name, r.role, r.answer, r.point])));
  c = (await call(tok[0], 'GET', '/api/couple?with=' + id[1])).couple;
  console.log('sparks after round', c.sparks);
  // party room of 3, all games
  const { code } = await call(tok[0], 'POST', '/api/rooms', { audience: 'friends' });
  await call(tok[1], 'POST', '/api/rooms/join', { code });
  await call(tok[2], 'POST', '/api/rooms/join', { code });
  const view = async (i) => (await call(tok[i], 'GET', '/api/rooms/' + code)).view;
  console.log('audience', (await view(0)).audience);
  await call(tok[0], 'POST', `/api/rooms/${code}/heat`, { heat: 2 });
  const answer = async (i, vi) => {
    const c = vi.card, t = c.type, g = vi.phase === 'guess';
    const S = (b) => call(tok[i], 'POST', `/api/rooms/${code}/submit`, b);
    if (t === 'pick' || t === 'spotlight' || t === 'pick_write') return S({ i: i % 2 });
    if (t === 'mlt') return S({ u: c.choices[0].u });
    if (t === 'nhie') return S({ v: 'yes' });
    if (t === 'hotseat') return g ? S({ v: 'answer' }) : S({ skip: true });
    if (t === 'ttl') return g ? S({ i: 1 }) : S({ s: ['a', 'b', 'c'], lie: 1 });
    if (t === 'meld') return g ? S({ n: 5 }) : S({ t: 'clue' });
    if (t === 'funny' && g) return S({ k: vi.anon[0].k });
    if (t === 'whosaid' && g) { const others = vi.players.filter((p) => p.id !== vi.me); return S({ map: Object.fromEntries(vi.anon.map((a) => [a.k, others[0].id])) }); }
    return S({ t: 'answer ' + i });
  };
  for (const mode of Object.keys(meta.games.reduce((o, g) => (o[g.id] = 1, o), {}))) {
    await call(tok[0], 'POST', `/api/rooms/${code}/mode`, { mode, sips: true });
    let guard = 0;
    while (guard++ < 20) {
      v = await view(0);
      if (v.phase === 'over' || (v.phase === 'reveal' && (v.played >= 2 || mode === 'nhie'))) { console.log(mode.padEnd(6), v.phase, JSON.stringify(v.reveal.rows.map((r) => [r.name, r.answer, r.point, r.drink ? '🍺' : ''])), v.reveal.top ? 'top:' + v.reveal.top : ''); break; }
      if (v.phase === 'reveal') { await call(tok[0], 'POST', `/api/rooms/${code}/next`); continue; }
      for (let i = 0; i < 3; i++) { const vi = await view(i); if (vi.outMe) continue; if (vi.phase === 'answer' || vi.phase === 'guess') { if (!(vi.phase === 'answer' ? vi.answered[vi.me] : vi.guessed[vi.me])) { try { await answer(i, vi); } catch (e) { if (!/Not your turn/.test(e.message)) throw e; } } } }
    }
    if (guard >= 20) console.log(mode, 'STUCK', v.phase);
    await call(tok[0], 'POST', `/api/rooms/${code}/mode`, { mode: null });
  }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
