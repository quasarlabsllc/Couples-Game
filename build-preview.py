# Builds public/preview.html: the real UI + real game logic, with a simulated partner and no server.
import re
srv=open('game-server.js',encoding='utf-8').read()
decks=open('decks.js',encoding='utf-8').read().replace("module.exports = { DECKS, TYPES, GAMES, SHELVES, SIPS_GAMES, LABELS, AVATARS, COLORS, MAX_ROOM, eligibility, recommend, VARIANTS, DRAFT, DRAFT_ORDER };","").replace("'use strict';","")
decks=decks.replace("const PROMPTS = require('./prompts.json');","const PROMPTS = "+open('prompts.json',encoding='utf-8').read()+";")
decks=decks.replace("const EXTRA = require('./more-prompts.json');","const EXTRA = "+open('more-prompts.json',encoding='utf-8').read()+";")
decks=decks.replace("const RANK = require('./rank-prompts.json');","const RANK = "+open('rank-prompts.json',encoding='utf-8').read()+";")
decks=decks.replace("const DRAFT = require('./draft-data.json');","const DRAFT = "+open('draft-data.json',encoding='utf-8').read()+";")
assert 'require(' not in decks
cpl=open('couple.js',encoding='utf-8').read().replace("'use strict';","")
cpl=cpl[:cpl.index('module.exports')]
cpl="const C = (() => {\n"+cpl+"\nreturn { fresh, norm, today, view, answerDaily, markSeen, credit, buy, place, setTheme, setFrame, keep, unkeep, liveStreak, completeDay, SPARKS };\n})();\n"

logic=srv[srv.index("/* ---------- game logic ---------- */"):srv.index("/* ---------- API ---------- */")]
logic=logic.replace("crypto.randomInt(","pvRandInt(")
logic=logic.replace("crypto.randomUUID()","('s'+Math.random().toString(36).slice(2))")
logic=logic.replace("const sha = (x) => crypto.createHash('sha1').update(x).digest('hex');","const sha=(x)=>{let h=5381;for(const c of x)h=((h*33)^c.charCodeAt(0))>>>0;return String(h).padStart(12,'0');};")
ns=srv[srv.index("const MAX_PLAYERS"):srv.index("async function loadRoom")]
helpers=r'''
const MODE_IDS = Object.keys(DECKS);
const CARD_INDEX = {};
for (const m of MODE_IDS) for (const c of DECKS[m]) CARD_INDEX[c.id] = { ...c, mode: m, type: TYPES[m] };
const pvRandInt=(n)=>Math.floor(Math.random()*n);
class HttpError extends Error { constructor(s,m){super(m);this.status=s;} }
const fail=(s,m)=>{throw new HttpError(s,m);};
function cleanText(s){return typeof s==='string'?s.trim().slice(0,280):'';}
function normalize(s){return String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();}
'''
mock=r'''
const BOT={id:'bot',name:'Fudge',avatar:'🐻',color:'#5ee0a0',lang:'en',friendCode:'DEMO42',photo:null,username:'fudge'};
const BOT2={id:'bot2',name:'Biscuit',avatar:'🐕',color:'#ffb84d',lang:'en',friendCode:'DEMO43',photo:null,username:'biscuit'};
const BOTS=[BOT,BOT2];
let ME=null, ROOM=null, MSGS=[], botTimers={};
const PV_KEY='cg_preview_state';
function pvLoad(){try{const j=JSON.parse(localStorage.getItem(PV_KEY)||'null');if(j&&localStorage.getItem('cg_token'))return j;}catch(e){}return null;}
function pvSave(){try{if(ME)localStorage.setItem(PV_KEY,JSON.stringify({me:ME,couples:COUPLES,dayoff:DAYOFF}));}catch(e){}}
const botSay=(who,t)=>setTimeout(()=>MSGS.push({id:MSGS.length+1,userId:who,text:t,at:new Date().toISOString()}),900);
function botAct(){
  if(!ROOM)return; const st=ROOM.state;
  for(const b of BOTS){
    if(botTimers[b.id])continue;
    const need=(st.phase==='answer'||st.phase==='guess')&&neededIds(st,ROOM).includes(b.id)&&!(st.phase==='answer'?st.answers:st.guesses)[b.id];
    if(!need)continue;
    botTimers[b.id]=setTimeout(()=>{botTimers[b.id]=null;try{
      const card=CARD_INDEX[st.card.id];let body;const n=card.en.options?card.en.options.length:0;
      if(card.type==='rank')body={order:[0,1,2,3].sort(()=>Math.random()-.5)};
      else if(card.type==='draft')body={opt:st.draft.offer[0]};
      else if(card.type==='spotlight'&&st.variant==='risk'&&st.phase==='guess')body={i:Math.floor(Math.random()*n),c:1+Math.floor(Math.random()*3)};
      else if(card.type==='pick'||card.type==='pick_guess'||card.type==='spotlight'||card.type==='pick_write')body={i:Math.floor(Math.random()*n)};
      else if(card.type==='yesno'||card.type==='nhie')body={v:Math.random()<.5?'yes':'no'};
      else if(card.type==='mlt')body={u:idsOf(ROOM)[Math.floor(Math.random()*idsOf(ROOM).length)]};
      else if(card.type==='meld'&&st.phase==='guess')body={n:Math.max(1,Math.min(10,st.target+Math.floor(Math.random()*5)-2))};
      else if(card.type==='meld')body={t:['pizza','my mom','a wedding','karaoke','socks','Paris','gym bros','candles'][Math.floor(Math.random()*8)]};
      else if(card.type==='funny'&&st.phase==='guess'){const ord=anonOrder(st,ROOM);const ks=ord.map((id,k)=>k).filter(k=>ord[k]!==b.id);body={k:ks[Math.floor(Math.random()*ks.length)]};}
      else if(card.type==='funny')body={t:b===BOT?['a llama in sunglasses','my aunt’s voicemail','three raccoons in a coat','free samples'][Math.floor(Math.random()*4)]:['a very confident goose','the group chat at 3am','tax season','socks with sandals'][Math.floor(Math.random()*4)]};
      else if(card.type==='ttl'&&st.phase==='guess')body={i:Math.floor(Math.random()*3)};
      else if(card.type==='ttl')body={s:['I once met a famous singer','I have never eaten sushi','I can juggle four balls'],lie:Math.floor(Math.random()*3)};
      else if(card.type==='hotseat'&&st.phase==='guess')body={v:Math.random()<.5?'answer':'skip'};
      else if(card.type==='hotseat')body=Math.random()<.3?{skip:true}:{t:'a story I will never tell'};
      else if(card.type==='whosaid'&&st.phase==='guess'){const ord=anonOrder(st,ROOM),ids=idsOf(ROOM).filter(x=>x!==b.id);body={map:Object.fromEntries(ord.map((id,k)=>[k,ids[Math.floor(Math.random()*ids.length)]]))};}
      else body={t:['pizza','the beach','a quiet night in','you','tacos at midnight'][Math.floor(Math.random()*5)]};
      submit(st,ROOM,b.id,body);afterRound();
    }catch(e){}},b===BOT?1800:2800);
  }
}
let LINK={partner:null,pending:null,asked:false};
const linkView=()=>({link:LINK.partner?{partner:LINK.partner,since:new Date().toISOString()}:null,incoming:[],outgoing:LINK.pending?[{partner:LINK.pending}]:[],suggestions:(!LINK.partner&&!LINK.pending&&!LINK.declined)?[{partner:BOT,since:'earlier'}]:[]});
const PV0=pvLoad();if(PV0)ME=PV0.me;
let DAYOFF=PV0?PV0.dayoff||0:0;const COUPLES=PV0?PV0.couples||{}:{};const dayNow=()=>C.today(Date.now()+DAYOFF*86400000);
const DAILY_POOL_P=DECKS.deep.filter(c=>c.aud!=='f'&&c.lvl<=2);
const cpl=(id)=>COUPLES[id]||(COUPLES[id]=C.fresh());
function afterRound(){if(!ROOM)return;const st=ROOM.state;const ids=st.players;const key=(st.phase||'')+':'+st.played+':'+(st.card&&st.card.id);
  if((st.phase==='reveal'||st.phase==='over')&&ids.length===2&&ROOM.__counted!==key){ROOM.__counted=key;const o=ids.find(x=>x!=='me');if(ROOM.linkVerified&&st.audience==='couple'&&st.session){const cs=cpl(o);C.markSeen(cs,{[st.mode]:[st.card.id]});if(st.phase==='reveal'||st.phase==='over')C.credit(cs,st.session.id+':'+st.played,roundSparks(st));}}}
function coupleResp(o){const s=cpl(o);const names={me:ME.name,bot:'Fudge',bot2:'Biscuit'};return {couple:C.view(s,'me',o,dayNow(),ME.lang,DAILY_POOL_P,'me|'+o,names)};}
const realFetch=window.fetch.bind(window);
window.fetch=async(url,opts={})=>{const res=await mockFetch(url,opts);setTimeout(pvSave,0);return res;};
const mockFetch=async(url,opts={})=>{
  if(!String(url).startsWith('/api/'))return realFetch(url,opts);
  const u=new URL(url,'http://x');const path=u.pathname;const m=(opts.method||'GET');
  const body=opts.body?JSON.parse(opts.body):{};
  const ok=(d,s=200)=>new Response(JSON.stringify(d),{status:s});
  const err=(s,e)=>new Response(JSON.stringify({error:e}),{status:s});
  try{
  if(path==='/api/meta')return ok({avatars:AVATARS,colors:COLORS,shelves:SHELVES,games:libraryGames(),variants:Object.entries(VARIANTS).map(([id,v])=>({id,of:v.of,icon:v.icon,color:v.color,name:v.name,desc:v.desc,players:v.players,minHeat:0}))});
  const mk=(o)=>{ME=Object.assign({id:'me',name:'You',avatar:'🦊',color:'#ff6fa8',lang:'en',friendCode:'YOU123',photo:null,savedPhoto:null,usePhoto:true,username:null,email:null,hasAccount:false,admin:true},o);return ME;};
  const sync=()=>{ME.photo=ME.savedPhoto&&ME.usePhoto?ME.savedPhoto:null;return ME;};
  if(path==='/api/signup'){mk({name:String(body.name||'').trim()||'You',avatar:body.avatar,color:body.color,lang:body.lang,savedPhoto:body.photo||null,usePhoto:body.usePhoto!==false});return ok({token:'a'.repeat(64),user:sync()},201);}
  if(path==='/api/register'){if(String(body.password||'').length<8)return err(400,'Password must be at least 8 characters');window.__pend=body;return ok({needsVerify:true,email:body.email},201);}
  if(path==='/api/verify'){if(String(body.code)!=='123456')return err(400,'That code is not right. (Preview code: 123456)');const b=window.__pend||{};mk({name:b.username||'You',username:b.username||'you',email:b.email,lang:b.lang||'en',hasAccount:true});return ok({token:'a'.repeat(64),user:sync()});}
  if(path==='/api/login'){if(String(body.password||'').length<8)return err(401,'Wrong email, username or password (preview: any password with 8+ characters works)');mk({name:'Leo',username:body.login,email:'leo@example.com',hasAccount:true});return ok({token:'a'.repeat(64),user:sync()});}
  if(path==='/api/forgot')return ok({ok:true});
  if(path==='/api/reset'){if(String(body.code)!=='123456')return err(400,'That code is not right. (Preview code: 123456)');mk({name:'Leo',username:'leo',email:body.email,hasAccount:true});return ok({token:'a'.repeat(64),user:sync()});}
  if(path==='/api/resend')return ok({ok:true});
  if(!ME)return err(401,'Sign in first');
  if(path==='/api/account'){Object.assign(ME,{email:body.email,username:body.username,hasAccount:true});return ok({user:sync()});}
  if(path==='/api/users/search'){const q=(u.searchParams.get('q')||'').toLowerCase();return ok({users:[BOT,BOT2].filter(x=>x.username.startsWith(q))});}
  if(path==='/api/me'){if(m==='PATCH'){const b=Object.assign({},body);if('photo' in b){ME.savedPhoto=b.photo;delete b.photo;}Object.assign(ME,b);sync();}return ok({user:sync()});}
  if(path==='/api/friends')return ok({friends:[BOT,BOT2],incoming:[]});
  if(path==='/api/translate'){const D={'Oi! Eu sou o Biscuit 🐕 Bora jogar?':{en:'Hi! I am Biscuit 🐕 Shall we play?'},'Hi! I am Fudge 🦊 Pick a game.':{pt:'Oi! Eu sou o Fudge 🦊 Escolhe um jogo.'},'Hi! I am Fudge 🦊 I just joined with your code.':{pt:'Oi! Eu sou o Fudge 🦊 Acabei de entrar com seu código.'},'Hi! I am Fudge 🦊':{pt:'Oi! Eu sou o Fudge 🦊'},'Woof! I am Biscuit 🐕':{pt:'Au au! Eu sou o Biscuit 🐕'},'Oi! Eu sou o Biscuit 🐕':{en:'Hi! I am Biscuit 🐕'}};
    return ok({translations:(body.texts||[]).map(t=>D[t]&&D[t][body.to]?{text:D[t][body.to],from:body.to==='en'?'pt':'en'}:{text:t,from:body.to})});}
  if(path==='/api/preview/nextday'){DAYOFF++;return ok({ok:true});}
  if(path==='/api/partner'&&m==='GET')return ok(linkView());
  if(path==='/api/partner/request'){const who=body.userId==='bot2'?BOT2:BOT;LINK.pending=who;LINK.declined=false;setTimeout(()=>{if(LINK.pending===who){LINK.partner=who;LINK.pending=null;}},1500);return ok({ok:true});}
  if(path==='/api/partner/decline'){LINK.pending=null;LINK.declined=true;return ok({ok:true});}
  if(path==='/api/partner/accept')return ok({ok:true});
  if(path==='/api/partner/unlink'){LINK.partner=null;LINK.declined=true;if(ROOM&&ROOM.state.audience==='couple'){ROOM.linkVerified=false;resetToLobby(ROOM.state);ROOM.state.session=null;}return ok({ok:true});}
  if(path.startsWith('/api/couple')){const o=m==='POST'?body.with:u.searchParams.get('with');if(!LINK.partner||o!==LINK.partner.id)return err(403,'Link with your partner first');
    const s=cpl(o),act=path.split('/')[3],day=dayNow();
    if(m==='POST'){
      if(act==='daily'){const t=cleanText(body.text);if(!t)return err(400,'Write something first');C.answerDaily(s,day,'me',o,t,DAILY_POOL_P,'me|'+o);
        if(!s.daily.answers[o])setTimeout(()=>{try{C.answerDaily(s,day,o,'me',['Honestly? You.','Pizza at midnight with you','Something with the dog 🐕','I would say the beach, every time'][Math.floor(Math.random()*4)],DAILY_POOL_P,'me|'+o);}catch(e){}},2500);}
      else if(act==='buy')C.buy(s,body.item);else if(act==='place')C.place(s,body.slot,body.item??null);else if(act==='theme')C.setTheme(s,body.item);
      else if(act==='frame')C.setFrame(s,'me',body.item);else if(act==='keep')C.keep(s,'me',body.q,body.lines);else if(act==='unkeep')C.unkeep(s,body.id);}
    return ok(coupleResp(o));}
  if(path==='/api/flag')return ok({ok:true});
  if(path==='/api/report'&&m==='POST'){if(!body.text||body.text.trim().length<3)return err(400,'Please write a few words about it.');(window.PVREP=window.PVREP||[]).unshift({id:String(Date.now()),kind:body.kind,text:body.text,context:body.context,status:'new',at:new Date().toISOString(),name:ME?ME.name:'You'});return ok({ok:true});}
  if(path==='/api/reports'&&m==='GET')return ok({reports:window.PVREP||[]});
  if(/^\/api\/reports\/[^/]+\/done$/.test(path)){const r=(window.PVREP||[]).find(x=>path.includes('/'+x.id+'/'));if(r)r.status=r.status==='done'?'new':'done';return ok({ok:true});}
  if(path==='/api/friends/request')return ok({ok:true});
  if(path==='/api/rooms'&&m==='GET')return ok({rooms:ROOM?[{code:'DEMO01',phase:ROOM.state.phase,partner:ROOM.state.players.includes('bot')?BOT:(ROOM.state.players.includes('bot2')?BOT2:null),count:ROOM.state.players.length,others:[]}]:[]});
  if((path==='/api/rooms'&&m==='POST')||path==='/api/rooms/join'){
    MSGS=[];botTimers={};
    if(path==='/api/rooms'&&m==='POST'&&body.friendId==='bot2'){ROOM={code:'DEMO01',p1:'me',p2:'bot2',state:newState('me','bot2')};ROOM.linkVerified=!!(LINK.partner&&LINK.partner.id==='bot2');if(!ROOM.linkVerified)ROOM.state.audience='friends';else ROOM.state.used=JSON.parse(JSON.stringify(cpl('bot2').seen));botSay('bot2','Oi! Eu sou o Biscuit 🐕 Bora jogar?');setTimeout(()=>{if(ROOM&&ROOM.state.phase==='lobby'){ROOM.state.picks={bot2:'meld'};}},2500);}
    else if(path==='/api/rooms'&&m==='POST'&&body.friendId==='bot'){ROOM={code:'DEMO01',p1:'me',p2:'bot',state:newState('me','bot')};ROOM.linkVerified=!!(LINK.partner&&LINK.partner.id==='bot');if(!ROOM.linkVerified)ROOM.state.audience='friends';else ROOM.state.used=JSON.parse(JSON.stringify(cpl('bot').seen));botSay('bot','Hi! I am Fudge 🦊 Pick a game.');setTimeout(()=>{if(ROOM&&ROOM.state.phase==='lobby'){ROOM.state.picks={bot:'wyr'};}},2500);}
    else if(path==='/api/rooms'&&m==='POST'&&!body.friendId){ROOM={code:'DEMO01',p1:'me',p2:null,state:newState('me')};if(body.audience==='friends')ROOM.state.audience='friends';const r=ROOM;setTimeout(()=>{if(ROOM===r&&!r.state.players.includes('bot')){r.state.players.push('bot');r.state.scores.bot=0;r.p2='bot';botSay('bot','Hi! I am Fudge 🦊 I just joined with your code.');}},2500);}
    else{ROOM={code:'DEMO01',p1:'me',p2:'bot',state:newState('me','bot')};botSay('bot','Hi! I am Fudge 🦊 Pick a game.');setTimeout(()=>{if(ROOM&&ROOM.state.phase==='lobby'){ROOM.state.picks={bot:'wyr'};}},2500);}
    return ok({code:'DEMO01'},201);}
  const mm=path.match(/^\/api\/rooms\/([A-Z0-9]+)(?:\/(\w+))?$/);
  if(mm&&ROOM){
    const act=mm[2];
    if(!act){const since=Number(u.searchParams.get('since'))||0;botAct();
      return ok({view:roomView(ROOM,ROOM.state,ROOM.state.players.map(id=>id==='me'?ME:id==='bot'?BOT:BOT2),'me',ME.lang),messages:MSGS.filter(x=>x.id>since)});}
    const st=ROOM.state;
    if(act==='invite'){const add=['bot','bot2'].find(x=>!st.players.includes(x));if(!add)return err(409,'Everyone is already here');st.players.push(add);st.scores[add]=0;if(st.mode==='nhie')st.fingers[add]=5;botSay(add,add==='bot'?'Hi! I am Fudge 🦊':'Oi! Eu sou o Biscuit 🐕');}
    else if(act==='mode'){startMode(st,ROOM,body);st.picks={};}
    else if(act==='pick'){st.picks=st.picks||{};st.picks.me=st.picks.me===body.mode?null:body.mode;}
    else if(act==='length')setLength(st,body);
    else if(act==='heat')setHeat(st,body,ROOM,'me',['bot','bot2']);
    else if(act==='plan'){if(st.mode!=='draft'||st.phase!=='over')return err(409,'The plan is not finished yet');st.planLines=(body.lines||[]).slice(0,12).map(l=>cleanText(l).slice(0,200));st.keepAgree=[];}
    else if(act==='keepPlan'){if(st.mode!=='draft'||st.phase!=='over')return err(409,'The plan is not finished yet');if(!st.keepSaved){const set=new Set(st.keepAgree||[]);if(body.agree===false)set.delete('me');else{set.add('me');set.add('bot');}st.keepAgree=[...set];
      if(set.has('me')&&set.has('bot')&&ROOM.linkVerified){const pt=ME.lang==='pt';const lines=st.planLines?st.planLines.map(t=>({name:'',text:t})):draftLines(st,pt?'pt':'en',[]).map(l=>({name:l.title,text:l.label||'—'}));C.keep(cpl('bot'),'both',(pt?'Rascunho do Encontro · ':'Date Night Draft · ')+st.variant,lines,'draft:'+st.session.id);st.keepSaved=true;}}}
    else if(act==='heatVote')voteHeat(st,ROOM,'me',body.agree===true);
    else if(act==='surprise'){const mode=pickSurprise(st,ROOM);return ok({mode});}
    else if(act==='sips')setSips(st,body);
    else if(act==='audience')setAudience(st,body,ROOM);
    else if(act==='submit'){submit(st,ROOM,'me',body);afterRound();}
    else if(act==='next')nextCard(st,ROOM);
    else if(act==='chat'){MSGS.push({id:MSGS.length+1,userId:'me',text:cleanText(body.text),at:new Date().toISOString()});botSay(MSGS.length%2?'bot':'bot2',['Haha yes 😄','Tell me more…','Woof 🐕'][MSGS.length%3]);}
    botAct();return ok({ok:true});
  }
  return err(404,'Not found');
  }catch(e){return err(e.status||500,e.message);}
};
'''
pre="<script>\n'use strict';\nconst PREVIEW=true;\nconst H={v:''};function setHash(v){H.v=v;route();}\n"+decks+cpl+helpers+ns+logic+mock+"\n</script>\n"
html=open('public/index.html',encoding='utf-8').read()
i=html.index("const UI")
head,tail=html[:i],html[i:]
tail=re.sub(r"location\.hash = (.*?);",r"setHash(\1);",tail)
tail=tail.replace("location.hash","H.v")
banner='<div style="background:#ffb84d;color:#2a1a00;text-align:center;padding:6px;font-size:13px;font-weight:700">PREVIEW · simulated player · nothing is saved</div>'
head=head.replace('<div id="app"></div>',banner+'<div id="app"></div>').replace("<script>\n'use strict';\n",pre+"<script>\n'use strict';\n",1)
open('public/preview.html','w',encoding='utf-8').write(head+tail)
print('ok')
