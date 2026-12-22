// Integration test for partner links, room eligibility and reward integrity.
// Run: PORT=3950 node demo.js (in one shell, in-memory database), then PORT=3950 node test-links.cjs
const base='http://localhost:'+process.env.PORT;
const call=async(tok,m,p,b)=>{const r=await fetch(base+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||r.status);e.status=r.status;throw e}return j};
let pass=0,fail=0;
const ok=(label,cond,extra)=>{if(cond){pass++;console.log('ok  ',label)}else{fail++;console.log('FAIL',label,extra===undefined?'':JSON.stringify(extra))}};
const rejects=async(label,fn,status)=>{try{await fn();fail++;console.log('FAIL',label,'(expected',status+')')}catch(e){if(status&&e.status!==status){fail++;console.log('FAIL',label,'got',e.status,e.message)}else{pass++;console.log('ok  ',label,'->',e.status)}}};
(async()=>{
 const meta=await call(null,'GET','/api/meta');
 const mk=async n=>{const u=await call(null,'POST','/api/signup',{name:n,avatar:meta.avatars[0],color:meta.colors[0],lang:'en'});return {tok:u.token,id:u.user.id,name:n}};
 const befriend=async(a,b)=>{await call(a.tok,'POST','/api/friends/request',{userId:b.id});await call(b.tok,'POST','/api/friends/request',{userId:a.id})};
 const [A,B,C,D,E]=[await mk('Ann'),await mk('Ben'),await mk('Cy'),await mk('Di'),await mk('Ed')];
 await befriend(A,B);await befriend(A,C);await befriend(B,C);await befriend(C,D);await befriend(D,E);await befriend(A,D);
 const sparks=async(u,w)=>(await call(u.tok,'GET','/api/couple?with='+w.id)).couple.sparks;
 const sub=(u,c,b)=>call(u.tok,'POST',`/api/rooms/${c}/submit`,b);
 const view=async(u,c)=>(await call(u.tok,'GET','/api/rooms/'+c)).view;

 console.log('--- no link yet');
 await rejects('couple home blocked without link',()=>call(A.tok,'GET','/api/couple?with='+B.id),403);
 let r=await call(A.tok,'POST','/api/rooms',{friendId:B.id});await call(B.tok,'POST','/api/rooms/join',{code:r.code});
 let v=await view(A,r.code);ok('unlinked friends get a Friends room, not Couples',v.audience==='friends',v.audience);
 await rejects('couple-only game blocked in a friends room',()=>call(A.tok,'POST',`/api/rooms/${r.code}/mode`,{mode:'truths',heat:0}),409);
 await rejects('cannot switch to Couples without a link',()=>call(A.tok,'POST',`/api/rooms/${r.code}/audience`,{audience:'couple'}),409);
 const unlinkedCode=r.code;

 console.log('--- link flow');
 await rejects('cannot link a stranger (not friends)',()=>call(A.tok,'POST','/api/partner/request',{userId:E.id}),403);
 await call(A.tok,'POST','/api/partner/request',{userId:B.id});
 let pa=await call(A.tok,'GET','/api/partner'),pb=await call(B.tok,'GET','/api/partner');
 ok('requester sees outgoing, no active link',pa.outgoing.length===1&&!pa.link);
 ok('other side sees incoming',pb.incoming.length===1&&pb.incoming[0].partner.id===A.id);
 await rejects('a third person cannot accept someone elses request',()=>call(C.tok,'POST','/api/partner/accept',{userId:A.id}),404);
 await call(B.tok,'POST','/api/partner/accept',{userId:A.id});
 pa=await call(A.tok,'GET','/api/partner');ok('link is active for both',pa.link&&pa.link.partner.id===B.id&&(await call(B.tok,'GET','/api/partner')).link.partner.id===A.id);
 await rejects('Ann cannot link a second person',()=>call(A.tok,'POST','/api/partner/request',{userId:C.id}),409);
 await rejects('Cy cannot link someone who is already linked',()=>call(C.tok,'POST','/api/partner/request',{userId:A.id}),409);
 await call(C.tok,'POST','/api/partner/request',{userId:D.id});await call(D.tok,'POST','/api/partner/decline',{userId:C.id});
 ok('decline leaves nobody linked',!(await call(C.tok,'GET','/api/partner')).link&&!(await call(D.tok,'GET','/api/partner')).link);
 ok('couple home opens for the linked pair',(await sparks(A,B))===60);
 await rejects('couple home stays closed to a non-partner friend',()=>call(C.tok,'GET','/api/couple?with='+A.id),403);

 console.log('--- Couples payouts (standard, 15 rounds x 2 = 30)');
 r=await call(A.tok,'POST','/api/rooms',{friendId:B.id});await call(B.tok,'POST','/api/rooms/join',{code:r.code});
 const cc=r.code;v=await view(A,cc);ok('linked pair gets a Couples room',v.audience==='couple',v.audience);
 await call(A.tok,'POST',`/api/rooms/${cc}/mode`,{mode:'wyr',heat:0,sips:false});
 const s0=await sparks(A,B);
 let first=null;
 for(let i=0;i<15;i++){
  await sub(A,cc,{i:0});
  if(i===0){await rejects('same player cannot answer twice',()=>sub(A,cc,{i:1}),409);const par=await Promise.allSettled([sub(B,cc,{i:0}),sub(B,cc,{i:0})]);ok('a doubled-up submit counts once',par.filter(x=>x.status==='fulfilled').length===1,par.map(x=>x.status));}
  else await sub(B,cc,{i:0});
  if(i===0)first=(await sparks(A,B))-s0;
  v=await view(A,cc);if(v.phase==='over')break;await call(A.tok,'POST',`/api/rooms/${cc}/next`).catch(()=>{});
 }
 ok('first round paid 2',first===2,first);
 ok('full standard game paid exactly 30',(await sparks(A,B))-s0===30,(await sparks(A,B))-s0);
 v=await view(A,cc);ok('game ended at its limit',v.phase==='over'&&v.played===15,[v.phase,v.played]);
 await rejects('submit after the game ended is rejected',()=>sub(A,cc,{i:0}),409);
 console.log('--- replay gets a new session and pays again');
 await call(A.tok,'POST',`/api/rooms/${cc}/mode`,{mode:'wyr',heat:0,sips:false});
 await sub(A,cc,{i:0});await sub(B,cc,{i:0});ok('replay round 1 paid again (new session)',(await sparks(A,B))-s0===32,(await sparks(A,B))-s0);

 console.log('--- Friends rooms never touch a couple record');
 const before=await sparks(A,B);
 r=await call(A.tok,'POST','/api/rooms',{friendId:B.id,audience:'friends'});await call(B.tok,'POST','/api/rooms/join',{code:r.code});
 const fc=r.code;await call(A.tok,'POST',`/api/rooms/${fc}/mode`,{mode:'wyr',heat:0,sips:false});
 for(let i=0;i<3;i++){await sub(A,fc,{i:0});await sub(B,fc,{i:0});await call(A.tok,'POST',`/api/rooms/${fc}/next`).catch(()=>{})}
 ok('linked partners playing as friends earn nothing',(await sparks(A,B))===before,(await sparks(A,B))-before);
 r=await call(C.tok,'POST','/api/rooms',{friendId:D.id});await call(D.tok,'POST','/api/rooms/join',{code:r.code});
 await call(C.tok,'POST',`/api/rooms/${r.code}/mode`,{mode:'wyr',heat:0,sips:false});
 await sub(C,r.code,{i:0});await sub(D,r.code,{i:0});
 await rejects('unrelated friends have no couple record to read',()=>call(C.tok,'GET','/api/couple?with='+D.id),403);

 console.log('--- player counts and eligibility (Friends)');
 const mkRoom=async(n)=>{const host=[A,B,C,D,E][0];const x=await call(host.tok,'POST','/api/rooms',{audience:'friends'});return x.code};
 const people=[A,B,C,D,E];const extra=[];for(let i=0;i<5;i++)extra.push(await mk('P'+i));const all=[...people,...extra];
 const start=(c,mode)=>call(A.tok,'POST',`/api/rooms/${c}/mode`,{mode,heat:0,sips:false});
 const room=await mkRoom();
 await rejects('1 player cannot start a game',()=>start(room,'wyr'),409);
 const joined=[A];
 const results={};
 for(const n of [2,3,4,5,8]){
  while(joined.length<n){const u=all[joined.length];await call(u.tok,'POST','/api/rooms/join',{code:room});joined.push(u)}
  const row={};
  for(const g of ['funny','who','guess','wyr','mlt']){try{await start(room,g);row[g]='Y';await call(A.tok,'POST',`/api/rooms/${room}/lobby`)}catch(e){row[g]='-'}}
  results[n]=row;
 }
 console.log('       funny who guess wyr mlt');for(const [n,row] of Object.entries(results))console.log('  n='+n,JSON.stringify(row));
 ok('2 friends: no Funniest/Who, yes Guess',results[2].funny==='-'&&results[2].who==='-'&&results[2].guess==='Y');
 ok('3 friends: Funniest yes, Who no',results[3].funny==='Y'&&results[3].who==='-');
 ok('4 friends: Who and Guess yes',results[4].who==='Y'&&results[4].guess==='Y');
 ok('5 to 8 friends: Guess hidden, Who and Funniest yes',results[5].guess==='-'&&results[8].guess==='-'&&results[8].who==='Y'&&results[8].funny==='Y');
 await rejects('9th player cannot join (room cap is 8)',()=>call(all[8].tok,'POST','/api/rooms/join',{code:room}),409);
 await start(room,'wyr');
 await rejects('late joiner cannot enter a running match',()=>call(all[9].tok,'POST','/api/rooms/join',{code:room}),409);
 await call(A.tok,'POST',`/api/rooms/${room}/lobby`);
 await rejects('cannot flip a 8-person room to Couples',()=>call(A.tok,'POST',`/api/rooms/${room}/audience`,{audience:'couple'}),409);

 console.log('--- unlink keeps data, stops access, relink restores it');
 await call(A.tok,'POST',`/api/rooms/${cc}/mode`,{mode:'mlt',heat:0,sips:false}).catch(()=>{});
 const kept=await sparks(A,B);
 await call(B.tok,'POST','/api/partner/unlink',{});
 ok('unlinked: nobody is linked',!(await call(A.tok,'GET','/api/partner')).link);
 await rejects('unlinked: home closed',()=>call(A.tok,'GET','/api/couple?with='+B.id),403);
 v=await view(A,cc);ok('unlinked: the Couples room went back to the lobby',v.phase==='lobby'&&!v.mode,[v.phase,v.mode]);
 pa=await call(A.tok,'GET','/api/partner');ok('old pair is offered for reconfirmation, not auto-linked',pa.suggestions.length===1&&pa.suggestions[0].partner.id===B.id&&!pa.link,pa.suggestions.length);
 await call(A.tok,'POST','/api/partner/request',{userId:B.id});await call(B.tok,'POST','/api/partner/accept',{userId:A.id});
 ok('relinking the same pair brings back the exact balance',(await sparks(A,B))===kept,[await sparks(A,B),kept]);
 console.log(`\n${pass} passed, ${fail} failed`);
 process.exit(fail?1:0)})().catch(e=>{console.error('CRASH',e.status||'',e.message);process.exit(1)});
