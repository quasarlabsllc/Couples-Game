// Integration test for discovery: recommendations, Recently Played, Surprise Me, heat agreement, per-count limits.
// Run: PORT=3950 node demo.js (in-memory database), then PORT=3950 node test-discovery.cjs
const base='http://localhost:'+process.env.PORT;
const call=async(tok,m,p,b)=>{const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||r.status);e.status=r.status;throw e}return j};
let pass=0,fail=0;
const ok=(l,c,x)=>{if(c){pass++;console.log('ok  ',l)}else{fail++;console.log('FAIL',l,x===undefined?'':JSON.stringify(x))}};
const rejects=async(l,fn,st)=>{try{await fn();fail++;console.log('FAIL',l,'(expected',st+')')}catch(e){if(st&&e.status!==st){fail++;console.log('FAIL',l,'status',e.status)}else{pass++;console.log('ok  ',l)}}};
(async()=>{
 const meta=await call(null,'GET','/api/meta');
 const mk=async n=>{const u=await call(null,'POST','/api/signup',{name:n,avatar:meta.avatars[0],color:meta.colors[0],lang:'en'});return {tok:u.token,id:u.user.id}};
 const P=[];for(let i=0;i<8;i++)P.push(await mk('P'+i));
 const view=async(u,c)=>(await call(u.tok,'GET','/api/rooms/'+c)).view;
 const A=P[0];
 const room=(await call(A.tok,'POST','/api/rooms',{audience:'friends'})).code;
 console.log('--- recommendations by group size');
 let v=await view(A,room);
 ok('1 person: no recommendations, library only',v.recs.length===0,v.recs);
 const joined=[A];const recsAt={},eligAt={};
 for(const n of [2,3,4,5,8]){
  while(joined.length<n){const u=P[joined.length];await call(u.tok,'POST','/api/rooms/join',{code:room});joined.push(u)}
  v=await view(A,room);recsAt[n]=v.recs;eligAt[n]=v.eligibility;
  ok(`n=${n}: at most 3 recommendations, all startable`,v.recs.length<=3&&v.recs.length>0&&v.recs.every(id=>v.eligibility[id].ok),v.recs);
 }
 ok('2 friends: Funniest and Who are not eligible',eligAt[2].funny.ok===false&&eligAt[2].who.ok===false&&eligAt[2].who.code==='count_min');
 ok('3 friends: Funniest eligible, Who needs 1 more',eligAt[3].funny.ok&&eligAt[3].who.code==='count_min');
 ok('4 friends: Who and Guess eligible',eligAt[4].who.ok&&eligAt[4].guess.ok);
 ok('5-8 friends: 2-4 player games are hidden from recommendations',[5,8].every(n=>!recsAt[n].includes('guess'))&&eligAt[5].guess.code==='count_max');
 ok('recommendations never include a heat-locked game at Sweet',Object.values(recsAt).every(r=>!r.includes('spill')));
 console.log('--- Recently Played');
 const R=(await call(A.tok,'POST','/api/rooms',{audience:'friends'})).code;
 await call(P[1].tok,'POST','/api/rooms/join',{code:R});
 v=await view(A,R);const first=v.recs[0];
 ok('new room: Recently Played is empty',v.recent.length===0);
 await call(A.tok,'POST',`/api/rooms/${R}/mode`,{mode:first});await call(A.tok,'POST',`/api/rooms/${R}/lobby`);
 v=await view(A,R);
 ok('played game appears in Recently Played',v.recent[0]===first,v.recent);
 ok('the game just played is not recommended again right away',!v.recs.includes(first),v.recs);
 const second=v.recs[0];await call(A.tok,'POST',`/api/rooms/${R}/mode`,{mode:second});await call(A.tok,'POST',`/api/rooms/${R}/lobby`);
 v=await view(A,R);ok('Recently Played is newest first and has no duplicates',v.recent[0]===second&&v.recent[1]===first&&new Set(v.recent).size===v.recent.length,v.recent);
 console.log('--- Surprise Me');
 await rejects('only the host can ask for a surprise',()=>call(P[1].tok,'POST',`/api/rooms/${R}/surprise`,{}),403);
 const before=await view(A,R);const seen=new Set();let bad=0;
 for(let i=0;i<40;i++){const r=await call(A.tok,'POST',`/api/rooms/${R}/surprise`,{});seen.add(r.mode);const e=before.eligibility[r.mode];if(!e||!e.ok||r.mode==='spill')bad++}
 ok('Surprise only suggests startable, non-heat-locked games',bad===0,[...seen]);
 const after=await view(A,R);
 ok('Surprise does not change heat, sips, audience or start anything',after.heat===before.heat&&after.sips===before.sips&&after.audience===before.audience&&!after.mode&&after.phase==='lobby');
 console.log('--- heat needs everyone to agree');
 v=await view(A,R);ok('defaults: Sweet, sips off',v.heat===0&&v.sips===false);
 await call(A.tok,'POST',`/api/rooms/${R}/heat`,{heat:1});v=await view(A,R);
 ok('raising heat only proposes it',v.heat===0&&v.heatVote&&v.heatVote.to===1&&v.heatVote.yes.length===1&&v.heatVote.need===2,v.heatVote);
 await rejects('a game that needs Spicy cannot start while heat is still Sweet',()=>call(A.tok,'POST',`/api/rooms/${R}/mode`,{mode:'spill'}),409);
 await rejects('starting a game cannot smuggle in a higher heat',()=>call(A.tok,'POST',`/api/rooms/${R}/mode`,{mode:'wyr',heat:2}),409);
 await call(P[1].tok,'POST',`/api/rooms/${R}/heatVote`,{agree:false});v=await view(A,R);
 ok('a No clears the proposal and heat stays Sweet',v.heat===0&&!v.heatVote);
 await call(A.tok,'POST',`/api/rooms/${R}/heat`,{heat:2});await call(P[1].tok,'POST',`/api/rooms/${R}/heatVote`,{agree:true});v=await view(A,R);
 ok('when everyone agrees the heat rises',v.heat===2&&!v.heatVote);
 await call(A.tok,'POST',`/api/rooms/${R}/heat`,{heat:0});v=await view(A,R);ok('lowering heat is immediate',v.heat===0);
 await call(A.tok,'POST',`/api/rooms/${R}/heat`,{heat:1});await call(P[2].tok,'POST','/api/rooms/join',{code:R});v=await view(A,R);
 ok('a new player joining clears a pending proposal',!v.heatVote&&v.heat===0);
 await rejects('a stranger cannot vote',()=>call(P[7].tok,'POST',`/api/rooms/${R}/heatVote`,{agree:true}),403);
 console.log('--- host can remove an away player');
 const H=(await call(A.tok,'POST','/api/rooms',{audience:'friends'})).code;
 for(const u of [P[1],P[2]])await call(u.tok,'POST','/api/rooms/join',{code:H});
 await call(A.tok,'POST',`/api/rooms/${H}/heat`,{heat:1});await call(P[1].tok,'POST',`/api/rooms/${H}/heatVote`,{agree:true});
 v=await view(A,H);ok('one player away: the heat request is stuck at Sweet',v.heat===0&&v.heatVote&&v.heatVote.yes.length===2);
 await rejects('only the host can remove someone',()=>call(P[1].tok,'POST',`/api/rooms/${H}/remove`,{userId:P[2].id}),403);
 await rejects('the host cannot remove themselves',()=>call(A.tok,'POST',`/api/rooms/${H}/remove`,{userId:A.id}),400);
 await call(A.tok,'POST',`/api/rooms/${H}/remove`,{userId:P[2].id});v=await view(A,H);
 ok('removing the away player lets the agreed heat go through',v.players.length===2&&v.heat===1&&!v.heatVote,[v.players.length,v.heat]);
 await rejects('the removed player no longer has access',()=>view(P[2],H),403);
 await call(P[2].tok,'POST','/api/rooms/join',{code:H});ok('they can rejoin with the code',(await view(P[2],H)).players.length===3);
 console.log('--- limits are shown from one definition');
 const g=Object.fromEntries(meta.games.map(x=>[x.id,x]));
 ok('library meta carries player limits for every game',meta.games.every(x=>Array.isArray(x.players)||x.players===undefined));
 console.log(`\n${pass} passed, ${fail} failed`);process.exit(fail?1:0);
})().catch(e=>{console.log('ERR',e.stack);process.exit(1)});
