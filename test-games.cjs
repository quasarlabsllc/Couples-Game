// Integration test for Risk It, Rank Me and Date Night Draft: rules, hidden choices, payouts, replay, keepsakes.
// Run: PORT=3950 node demo.js (in-memory database), then PORT=3950 node test-games.cjs
const base='http://localhost:'+process.env.PORT;
const call=async(tok,m,p,b)=>{const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||r.status);e.status=r.status;throw e}return j};
let pass=0,fail=0;
const ok=(l,c,x)=>{if(c){pass++;console.log('ok  ',l)}else{fail++;console.log('FAIL',l,x===undefined?'':JSON.stringify(x))}};
const rejects=async(l,fn,st)=>{try{await fn();fail++;console.log('FAIL',l,'(expected',st+')')}catch(e){if(st&&e.status!==st){fail++;console.log('FAIL',l,'status',e.status,e.message)}else{pass++;console.log('ok  ',l)}}};
(async()=>{
 const meta=await call(null,'GET','/api/meta');
 const mk=async n=>{const u=await call(null,'POST','/api/signup',{name:n,avatar:meta.avatars[0],color:meta.colors[0],lang:'en'});return {tok:u.token,id:u.user.id,name:n}};
 const befriend=async(a,b)=>{await call(a.tok,'POST','/api/friends/request',{userId:b.id});await call(b.tok,'POST','/api/friends/request',{userId:a.id})};
 const view=async(u,c)=>(await call(u.tok,'GET','/api/rooms/'+c)).view;
 const sparks=async(u,w)=>(await call(u.tok,'GET','/api/couple?with='+w.id)).couple.sparks;
 const post=(u,c,a,b)=>call(u.tok,'POST',`/api/rooms/${c}/${a}`,b||{});
 const [A,B,C,D]=[await mk('Ann'),await mk('Ben'),await mk('Cy'),await mk('Di')];
 await befriend(A,B);await befriend(A,C);await befriend(B,C);await befriend(A,D);await befriend(B,D);await befriend(C,D);
 await call(A.tok,'POST','/api/partner/request',{userId:B.id});await call(B.tok,'POST','/api/partner/accept',{userId:A.id});
 const coupleRoom=async()=>{const r=await call(A.tok,'POST','/api/rooms',{friendId:B.id});await call(B.tok,'POST','/api/rooms/join',{code:r.code});return r.code};
 const friendsRoom=async(host,others)=>{const r=await call(host.tok,'POST','/api/rooms',{audience:'friends'});for(const o of others)await call(o.tok,'POST','/api/rooms/join',{code:r.code});return r.code};
 // play a whole game; handlers decide what each player submits
 const playOut=async(code,users,h)=>{
  for(let g=0;g<120;g++){
   const v=await view(users[0],code);
   if(v.phase==='over')return v;
   if(v.phase==='answer'){const s=users.find(u=>u.id===v.spot.id);await post(s,code,'submit',h.answer(v,s))}
   else if(v.phase==='guess'){await Promise.all(users.filter(u=>u.id!==v.spot.id).map(u=>post(u,code,'submit',h.guess(v,u))))}
   else if(v.phase==='reveal'){await Promise.all(users.map(u=>post(u,code,'next').catch(()=>{})))}
  }
  throw new Error('game did not finish');
 };
 const pickA={answer:()=>({i:0}),guess:()=>({i:0,c:1})};

 console.log('--- Risk It');
 let code=await coupleRoom(),v=await view(A,code);
 ok('Couples room is linked',v.audience==='couple'&&v.couplesOk);
 await post(A,code,'mode',{mode:'risk'});v=await view(A,code);
 ok('Risk It starts as Guess the Answer with variant risk, 16 rounds',v.mode==='guess'&&v.variant==='risk'&&v.rounds===16,[v.mode,v.variant,v.rounds]);
 const spotU=v.spot.id===A.id?A:B,guessU=spotU===A?B:A;
 await post(spotU,code,'submit',{i:0});
 await rejects('guesser must choose a confidence',()=>post(guessU,code,'submit',{i:1}),400);
 await rejects('confidence must be 1, 2 or 3',()=>post(guessU,code,'submit',{i:1,c:4}),400);
 await post(guessU,code,'submit',{i:1,c:3});
 let vs=await view(spotU,code);
 v=await view(guessU,code);
 ok('a miss at confidence 3 scores -3 (negative allowed)',v.players.find(p=>p.id===guessU.id).score===-3,v.players.map(p=>p.score));
 ok('after the reveal the bet is shown',v.reveal.rows.find(r=>r.id===guessU.id).conf===3);
 // hidden until reveal: run a second round and look before the guesser has bet
 await Promise.all([A,B].map(u=>post(u,code,'next').catch(()=>{})));v=await view(A,code);
 const s2=v.spot.id===A.id?A:B,g2=s2===A?B:A;
 await post(s2,code,'submit',{i:2});
 const midOther=JSON.stringify(await view(s2,code));
 ok('before the guess, nothing about the spotlight pick or bets is in the other view',!midOther.includes('"c":')&&(await view(g2,code)).reveal===null);
 await post(g2,code,'submit',{i:2,c:2});v=await view(A,code);
 ok('a match at confidence 2 scores +2',v.players.find(p=>p.id===g2.id).score===(g2.id===guessU.id?-1:2),v.players.map(p=>p.score));
 await post(A,code,'lobby');
 // payout baseline: Guess and Risk It pay the same, and confidence does not matter
 const s0=await sparks(A,B);
 await post(A,code,'mode',{mode:'guess'});await playOut(code,[A,B],pickA);const sG=await sparks(A,B);
 await post(A,code,'mode',{mode:'risk'});await playOut(code,[A,B],{answer:()=>({i:0}),guess:()=>({i:0,c:3})});const sR1=await sparks(A,B);
 await post(A,code,'mode',{mode:'risk'});await playOut(code,[A,B],{answer:()=>({i:0}),guess:()=>({i:1,c:1})});const sR2=await sparks(A,B);
 ok('standard Guess pays 30 for the pair',sG-s0===30,sG-s0);
 ok('standard Risk It pays the same 30, whatever the confidence or result',sR1-sG===30&&sR2-sR1===30,[sR1-sG,sR2-sR1]);
 await post(A,code,'lobby');await post(A,code,'length',{extended:true});
 await post(A,code,'mode',{mode:'risk'});v=await view(A,code);ok('Extended Risk It is 30 rounds',v.rounds===30,v.rounds);
 const sE0=await sparks(A,B);await playOut(code,[A,B],{answer:()=>({i:0}),guess:()=>({i:0,c:2})});
 ok('Extended Risk It pays 60',(await sparks(A,B))-sE0===60);
 await post(A,code,'lobby');
 const fr=await friendsRoom(C,[D]);await post(C,fr,'mode',{mode:'risk'});v=await view(C,fr);ok('Risk It works in Friends rooms',v.variant==='risk'&&v.audience==='friends');
 const fr3=await friendsRoom(C,[D,A]);await rejects('Risk It needs exactly two players',()=>post(C,fr3,'mode',{mode:'risk'}),409);

 console.log('--- Rank Me');
 await post(A,code,'length',{extended:false});
 await post(A,code,'mode',{mode:'rank'});v=await view(A,code);
 ok('Rank Me, 2 players: 8 rounds, 4 options',v.rounds===8&&v.card.choices.length===4,[v.rounds,v.card.choices&&v.card.choices.length]);
 const rs=v.spot.id===A.id?A:B,rg=rs===A?B:A;
 await rejects('an incomplete order is rejected',()=>post(rs,code,'submit',{order:[0,1,2]}),400);
 await rejects('a repeated option is rejected',()=>post(rs,code,'submit',{order:[0,0,1,2]}),400);
 await post(rs,code,'submit',{order:[0,1,2,3]});
 ok('the ranking stays hidden until the guess',!JSON.stringify(await view(rg,code)).includes('"order"'));
 await post(rg,code,'submit',{order:[0,1,3,2]});v=await view(A,code);
 ok('2 correct positions score 2',v.players.find(p=>p.id===rg.id).score===2&&v.reveal.rows.find(r=>r.id===rg.id).hits===2,v.players.map(p=>p.score));
 await Promise.all([A,B].map(u=>post(u,code,'next').catch(()=>{})));v=await view(A,code);
 const rs2=v.spot.id===A.id?A:B,rg2=rs2===A?B:A;
 await post(rs2,code,'submit',{order:[3,2,1,0]});await post(rg2,code,'submit',{order:[3,2,1,0]});v=await view(A,code);
 ok('a perfect order scores 4 + 2 bonus',v.reveal.rows.find(r=>r.id===rg2.id).perfect===true&&v.reveal.rows.find(r=>r.id===rg2.id).point===6,v.reveal.rows.map(r=>[r.hits,r.point]));
 await post(A,code,'lobby');
 const sk0=await sparks(A,B);await post(A,code,'mode',{mode:'rank'});
 const turns={};const vend=await playOut(code,[A,B],{answer:(v,s)=>{turns[s.id]=(turns[s.id]||0)+1;return {order:[0,1,2,3]}},guess:()=>({order:[0,1,2,3]})});
 ok('Rank Me gives each of 2 players the same number of turns (4 each)',turns[A.id]===4&&turns[B.id]===4,turns);
 ok('standard Rank Me pays 30 for the pair',(await sparks(A,B))-sk0===30,(await sparks(A,B))-sk0);
 // 3 and 4 friends
 for(const [n,rounds,each] of [[3,9,3],[4,8,2]]){
  const users=[C,D,A,B].slice(0,n);const rc=await friendsRoom(users[0],users.slice(1));
  await post(users[0],rc,'mode',{mode:'rank'});const t={};
  const before=await sparks(A,B);
  const fv=await playOut(rc,users,{answer:(v,s)=>{t[s.id]=(t[s.id]||0)+1;return {order:[0,1,2,3]}},guess:(v,u)=>({order:[0,1,2,3]})});
  ok(`Rank Me, ${n} friends: ${rounds} rounds, ${each} turns each`,fv.played===rounds&&users.every(u=>t[u.id]===each),[fv.played,t]);
  ok(`Rank Me, ${n} friends: nothing is written to a couple record`,(await sparks(A,B))===before);
 }
 const rc5=await friendsRoom(C,[D,A,B]);const x=await mk('Eve');await befriend(C,x);
 await call(x.tok,'POST','/api/rooms/join',{code:rc5});await rejects('Rank Me is not offered to 5 players',()=>post(C,rc5,'mode',{mode:'rank'}),409);

 console.log('--- Date Night Draft');
 const fd=await friendsRoom(C,[D]);
 await rejects('Date Night Draft is not available to friends',()=>post(C,fd,'mode',{mode:'draft',variant:'together'}),409);
 await rejects('Date Night Draft needs Remote or Together',()=>post(A,code,'mode',{mode:'draft'}),400);
 await post(A,code,'mode',{mode:'draft',variant:'remote'});v=await view(A,code);
 ok('Remote draft: 6 decisions, 3 options on offer',v.rounds===6&&v.draft.setting==='remote'&&v.draft.offer.length===3,[v.rounds,v.draft&&v.draft.offer.length]);
 ok('Standard decisions are setting, food, activity, soundtrack, surprise, ending',v.draft.plan.map(p=>p.key).join()==='setting,food,activity,soundtrack,surprise,ending');
 await post(A,code,'lobby');
 const sd0=await sparks(A,B);
 await post(A,code,'mode',{mode:'draft',variant:'together'});v=await view(A,code);
 const first=v.draft.offer.map(o=>o.id).join();
 const drafter=v.spot.id===A.id?A:B,other=drafter===A?B:A;
 await rejects('only the drafter can choose',()=>post(other,code,'submit',{opt:v.draft.offer[0].id}),409);
 await post(drafter,code,'submit',{redraw:true});v=await view(A,code);
 ok('a free redraw shows 3 different options and pays nothing',v.draft.offer.length===3&&!v.draft.offer.some(o=>first.split(',').includes(o.id))&&v.draft.redraws===1&&(await sparks(A,B))===sd0);
 await rejects('an option that was not offered is refused',()=>post(drafter,code,'submit',{opt:'together.food.99'}),400);
 const turnsD={};
 const endv=await playOut(code,[A,B],{answer:(v,s)=>{turnsD[s.id]=(turnsD[s.id]||0)+1;return turnsD[s.id]===1&&v.played===2?{pass:true}:{opt:v.draft.offer[0].id}},guess:()=>({})});
 ok('equal turns: 3 decisions each',turnsD[A.id]===3&&turnsD[B.id]===3,turnsD);
 const gain=(await sparks(A,B))-sd0;
 ok('six decisions with one pass pay 25 (30 minus the passed round)',gain===25,gain);
 ok('the final plan lists every decision and shows the pass',endv.draft.plan.length===6&&endv.draft.plan.filter(p=>p.passed).length===1&&endv.draft.final.length===6,endv.draft.plan.map(p=>[p.key,p.passed]));
 const kc=async()=>(await call(A.tok,'GET','/api/couple?with='+B.id)).couple.keeps.length;
 const k0=await kc();
 await post(A,code,'keepPlan',{agree:true});ok('one partner agreeing does not create a Keepsake',(await kc())===k0&&(await view(A,code)).draft.keep.agreed.length===1);
 await post(A,code,'plan',{lines:['Setting: A blanket fort and a call','Food: Pizza race']});
 ok('editing the plan clears the agreement so both approve the final text',(await view(A,code)).draft.keep.agreed.length===0&&(await view(A,code)).draft.final[0].startsWith('Setting: A blanket'));
 await post(A,code,'keepPlan',{agree:true});await post(B,code,'keepPlan',{agree:true});
 ok('both agreeing creates exactly one shared Keepsake',(await kc())===k0+1);
 await post(B,code,'keepPlan',{agree:true});await post(A,code,'keepPlan',{agree:true});
 ok('repeating the agreement never adds a second Keepsake',(await kc())===k0+1);
 // replay gets a new session and a fresh plan
 await post(A,code,'mode',{mode:'draft',variant:'together'});v=await view(A,code);
 ok('replay starts a fresh plan',v.draft.plan.every(p=>!p.done)&&!v.draft.keep.saved&&v.played===1);
 await post(A,code,'lobby');
 await post(A,code,'length',{extended:true});await post(A,code,'mode',{mode:'draft',variant:'remote'});v=await view(A,code);
 ok('Extended draft has 10 decisions including timing, budget, backup, keepsake',v.rounds===10&&['timing','budget','backup','keepsake'].every(k=>v.draft.plan.some(p=>p.key===k)));
 console.log(`\n${pass} passed, ${fail} failed`);process.exit(fail?1:0);
})().catch(e=>{console.log('ERR',e.stack);process.exit(1)});
