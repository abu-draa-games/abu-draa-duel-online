
// Authoritative synced 1v1 duel engine. Developer: Mohamed Alnaghi
// Server owns decks/hands/LP/field/turn/phases; clients only send actions
// and render the perspective state returned here. No AI anywhere in here.
'use strict';
const crypto = require('crypto');
const MON_STATS = [[2600,2000],[2400,1800],[2100,1700],[2700,1900],[2600,2400],[2300,1800],[2400,1700],[2550,2200],[2800,3000],[2600,2100],[2900,2500],[2200,2600],[3000,2800],[2700,2300],[2500,2100],[2400,1900],[2950,2700],[2650,2000],[2550,2150],[3500,3000],[2800,2300],[2400,1900],[2400,2000],[3000,2500],[2800,2200],[2100,2400],[2400,2000],[2200,2600],[3000,2500],[2300,2100],[2700,3000],[2400,1800],[3200,2600],[2000,1600],[2600,2300],[2500,1900],[2900,2400],[2300,2500],[3100,2700],[3000,2800],[2400,2000],[2600,2100],[2300,1900],[2900,2400],[2600,2200],[2300,2000],[2700,2100],[3000,2500],[3000,2600],[2200,2300],[2600,2000],[2550,2700],[2650,2100],[3100,2400],[2600,2800],[2400,2100],[2900,2700],[2400,1800],[2950,2800],[2700,2300],[2600,2400],[2700,2000],[2400,1800],[2900,2300],[2500,2200],[2600,2100],[2400,2300],[2300,2700],[3100,2600],[2400,1900],[2200,2400],[2600,2000],[3000,2600],[2400,2200],[2800,2400],[2600,2000],[2700,2500],[2500,2000],[2900,2400],[2600,2300],[3200,2800],[2800,2400],[2800,2400],[3000,2500],[2800,2400],[2800,2400],[2600,2000],[2800,2400],[3300,2800],[2800,2300],[3200,2900],[2900,2400],[3000,2500],[2800,2400],[3000,2500],[2800,2400],[3000,2500],[2800,2400],[3200,2800],[3000,2500]];
const EXCLUSIVE = {
  g001:{atk:4000,def:4000,level:10,tributes:3}, g002:{atk:3800,def:3800,level:10,tributes:3},
  g003:{atk:3700,def:3900,level:10,tributes:3},
  x001:{atk:1000,def:1000,level:1,tributes:0,sealed:true},
  x002:{atk:200,def:300,level:1,tributes:0,sealed:true},
  x003:{atk:200,def:300,level:1,tributes:0,sealed:true},
  x004:{atk:200,def:300,level:1,tributes:0,sealed:true},
  x005:{atk:200,def:300,level:1,tributes:0,sealed:true},
  // Exclusive Exodia-support spells (buffed: assemble in ~2-3 turns):
  // fx5 search 2 sealed, fx6 draw 3, fx7 recover/search 2 sealed,
  // fx8 search 1 sealed + draw 2.
  e001:{kind:'s',fx:5}, e002:{kind:'s',fx:6}, e003:{kind:'s',fx:7}, e004:{kind:'s',fx:8},
};
const SEALED=['x001','x002','x003','x004','x005'];
const PHASES=['DP','SP','M1','BP','M2','EP'];
const TRAP_TIMEOUT_MS=Math.max(1000,Number(process.env.TRAP_TIMEOUT_MS)||20000);
function cardOf(id){
  if(EXCLUSIVE[id]) return {id,kind:EXCLUSIVE[id].kind||'m',...EXCLUSIVE[id]};
  const kind=id[0], n=parseInt(id.slice(1),10);
  if(kind==='m'){const [atk,def]=MON_STATS[n-1];
    const level=atk<=2400?4:atk<=2500?5:atk<=2700?6:atk<=3000?7:8;
    return {id,kind,atk,def,level,tributes:level<=4?0:level<=6?1:2};}
  if(kind==='s') return {id,kind,fx:(n-1)%5};
  return {id,kind,fx:(n-1)%4};
}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
function defaultDeck(){ // balanced fallback if a player never saved a deck
  const low=[],mid=[],high=[];
  MON_STATS.forEach((v,i)=>{const id='m'+String(i+1).padStart(3,'0');
    (v[0]<=2400?low:v[0]<=2700?mid:high).push(id);});
  const deck=[...low.slice(0,13),...mid.slice(0,5),...high.slice(0,2)];
  for(let k=0;k<10;k++)deck.push('s'+String(k+1).padStart(3,'0'));
  for(let k=0;k<10;k++)deck.push('t'+String(k+1).padStart(3,'0'));
  return deck;
}
let nextMatchId=1;
const matches=new Map();       // id -> match (in-memory, single Render instance)
const byUser=new Map();        // userId -> matchId (active or just-finished)
const pendingDecks=new Map();  // challengeId -> challenger deck ids

function newSide(user,deckIds){
  const deck=shuffle(deckIds.slice());
  return {userId:user.id,username:user.username,deckIds:deckIds.slice(),
    lp:8000,deck,hand:deck.splice(0,5),
    mon:[null,null,null,null,null],st:[null,null,null,null,null],grave:[],
    summoned:false,lastSeen:Date.now(),rematch:false};
}
function createMatch(fromUser,toUser,fromDeck,toDeck){
  // A new match replaces any finished match these users were in.
  [fromUser.id,toUser.id].forEach(uid=>{const old=matches.get(byUser.get(uid));
    if(old&&old.over){matches.delete(old.id);}});
  const m={id:nextMatchId++,players:[newSide(fromUser,fromDeck),newSide(toUser,toDeck)],
    turn:0,phase:'DP',turnCount:1,over:false,winner:null,reason:null,sealedWinBy:null,
    version:1,message:'حان وقت المبارزة! دور '+fromUser.username,
    lastAction:{type:'start',by:0},createdAt:Date.now(),finishedAt:null,timers:[],pendingTrap:null,nextTrapId:1};
  matches.set(m.id,m);
  byUser.set(fromUser.id,m.id); byUser.set(toUser.id,m.id);
  checkSealed(m,0); if(!m.over)checkSealed(m,1);
  schedulePhase(m);
  return m;
}
function matchForUser(userId){
  const m=matches.get(byUser.get(userId));
  if(!m)return null;
  if(m.over&&Date.now()-m.finishedAt>10*60*1000){matches.delete(m.id);return null;}
  return m;
}
function touch(m,idx){m.players[idx].lastSeen=Date.now();checkDisconnect(m);}
function checkDisconnect(m){
  if(m.over)return;
  const now=Date.now();
  for(let i=0;i<2;i++){
    if(now-m.players[i].lastSeen>60000&&now-m.players[1-i].lastSeen<=60000){
      finish(m,1-i,m.players[i].username+' انقطع عن المبارزة، فكسب '+m.players[1-i].username+'!');
      return;
    }
  }
}
function finish(m,winner,reason,sealed){
  if(m.over)return;
  if(m.pendingTrap){clearTimeout(m.pendingTrap.timer);m.pendingTrap=null;}
  m.over=true;m.winner=winner;m.reason=reason;m.finishedAt=Date.now();
  if(sealed){m.sealedWinBy=winner;m.lastAction={type:'sealedWin',by:winner};}
  m.message=reason;m.version++;
  m.timers.forEach(clearTimeout);m.timers=[];
}
function checkSealed(m,idx){
  if(SEALED.every(id=>m.players[idx].hand.includes(id)))
    finish(m,idx,m.players[idx].username+' جمع أجزاء المختوم الأبدي الخمسة وكسب المبارزة فورًا!',true);
}
function checkEnd(m){
  if(m.over)return true;
  for(let i=0;i<2;i++)if(m.players[i].lp<=0){
    finish(m,1-i,m.players[1-i].username+' كسب المبارزة!');return true;}
  return false;
}
function schedulePhase(m){
  // DP/SP auto-advance on the server so a slow/idle current player
  // cannot freeze the match in Draw/Standby.
  if(m.over||m.pendingTrap||(m.phase!=='DP'&&m.phase!=='SP'))return;
  const v=m.version,ph=m.phase;
  m.timers.push(setTimeout(()=>{if(!m.over&&m.version===v&&m.phase===ph)advance(m,m.turn);},1600));
}
function bump(m,msg,lastAction){m.version++;if(msg)m.message=msg;if(lastAction)m.lastAction=lastAction;schedulePhase(m);}
function freeSlot(slots){return slots.findIndex(s=>!s);}
function fieldIdx(side){const o=[];side.mon.forEach((s,i)=>{if(s)o.push(i);});return o;}
function strongest(side){let b=-1;side.mon.forEach((s,i)=>{
  if(s&&(b<0||cardOf(s.id).atk+(s.boost||0)>cardOf(side.mon[b].id).atk+(side.mon[b].boost||0)))b=i;});return b;}
function draw(m,idx,n){
  const side=m.players[idx];
  for(let i=0;i<n;i++){if(!side.deck.length){finish(m,1-idx,side.username+' مجموعته خلصت ومعرفش يسحب، فكسب '+m.players[1-idx].username+'!');return false;}
    side.hand.push(side.deck.pop());}
  checkSealed(m,idx);return true;
}
function advance(m,idx){
  if(m.phase==='EP'){ // end turn -> other player, draw, DP
    if(m.players[idx].hand.length>6)return 'إيدك فيها أكتر من 6 كروت، ارمي كارت الأول.';
    m.turn=1-idx;m.turnCount++;
    const side=m.players[m.turn];
    side.summoned=false;side.mon.forEach(s=>{if(s)s.attacked=false;});
    m.phase='DP';
    bump(m,'دور '+side.username,{type:'turn',by:m.turn});
    draw(m,m.turn,1);
    return null;
  }
  let next=PHASES[PHASES.indexOf(m.phase)+1];
  if(next==='BP'&&m.turnCount===1)next='M2'; // first turn: no battle phase
  m.phase=next;
  bump(m,null,{type:'phase',by:idx,phase:next});
  return null;
}
function sealedMissing(self){return SEALED.filter(id=>!self.hand.includes(id));}
function takeSealed(m,idx,fromGrave,count){
  const self=m.players[idx],got=[];
  for(const id of sealedMissing(self)){
    if(got.length>=(count||1))break;
    let at=fromGrave?self.grave.indexOf(id):-1;
    if(at>=0){self.grave.splice(at,1);self.hand.push(id);got.push({id,from:'grave'});continue;}
    at=self.deck.indexOf(id);
    if(at>=0){self.deck.splice(at,1);self.hand.push(id);got.push({id,from:'deck'});}
  }
  if(got.some(g=>g.from==='deck'))shuffle(self.deck);
  if(got.length)checkSealed(m,idx);
  return got;
}
function safeDraw(m,idx,n){ // exclusive spells never deck-out their owner
  const side=m.players[idx];
  return draw(m,idx,Math.min(n,side.deck.length));
}
function resolveSpell(m,idx,cardId){
  const self=m.players[idx],foe=m.players[1-idx],c=cardOf(cardId),who=self.username;
  let msg;
  if(c.fx===5){const got=takeSealed(m,idx,false,2);
    msg=got.length?who+' فعّل سحر البحث عن المختوم: جاب '+got.length+' جزء من المختوم الأبدي من مجموعته لإيده!'
      :who+' فعّل سحر البحث عن المختوم: مفيش جزء ناقص في المجموعة، سحب كارتين بدل كده'; if(!got.length)safeDraw(m,idx,2);}
  else if(c.fx===6){msg=who+' فعّل سحر عين المختوم: سحب 3 كروت!';safeDraw(m,idx,3);}
  else if(c.fx===7){const got=takeSealed(m,idx,true,2);
    msg=got.length?who+' فعّل سحر إحياء المختوم: رجّع '+got.length+' جزء من المختوم لإيده!'
      :who+' فعّل سحر إحياء المختوم: مفيش جزء ناقص، سحب كارتين بدل كده'; if(!got.length)safeDraw(m,idx,2);}
  else if(c.fx===8){const got=takeSealed(m,idx,false,1);
    msg=who+' فعّل سحر نداء المختوم: '+(got.length?'جاب جزء من المختوم الأبدي لإيده':'مفيش جزء ناقص')+' وسحب كارتين!';
    if(!m.over)safeDraw(m,idx,2);}
  else if(c.fx===0){self.lp+=1000;msg=who+' فعّل سحر الشفاء: +1000 نقطة حياة';}
  else if(c.fx===1){msg=who+' فعّل سحر: سحب كارت';draw(m,idx,1);}
  else if(c.fx===2){const t=strongest(foe);
    if(t>=0){foe.grave.push(foe.mon[t].id);foe.mon[t]=null;msg=who+' فعّل سحر التدمير: أقوى وحش عند الخصم اتدمر!';}
    else msg=who+' فعّل سحر التدمير بس مفيش وحوش عند الخصم';}
  else if(c.fx===3){const o=strongest(self);
    if(o>=0){self.mon[o].boost=(self.mon[o].boost||0)+500;msg=who+' فعّل سحر القوة: وحشه كسب 500 هجوم';}
    else msg=who+' فعّل سحر القوة بس معندوش وحوش';}
  else{let best=-1;self.hand.forEach((id,xi)=>{const x=cardOf(id);
      if(x.kind==='m'&&(best<0||x.atk>cardOf(self.hand[best]).atk))best=xi;});
    if(best>=0&&freeSlot(self.mon)>=0){const id=self.hand.splice(best,1)[0];
      self.mon[freeSlot(self.mon)]={id,pos:'atk',faceDown:false,attacked:false,boost:0,
        summonedTurn:m.turnCount,setTurn:m.turnCount,posChangedTurn:0};
      msg=who+' فعّل سحر الاستدعاء الخاص: وحش ★'+cardOf(id).level+' ATK/'+cardOf(id).atk+' نزل من غير تضحية!';}
    else msg=who+' فعّل سحر الاستدعاء الخاص بس مفيش وحش ينزل';}
  return msg;
}
function spellBlock(m,idx,c){
  const self=m.players[idx],foe=m.players[1-idx];
  if((c.fx===1||c.fx===6)&&!self.deck.length)return 'مجموعتك خلصت، مفيش كارت تسحبه';
  if(c.fx===1&&!self.deck.length)return 'مجموعتك خلصت، مفيش كارت تسحبه';
  if(c.fx===2&&!fieldIdx(foe).length)return 'مفيش وحوش عند الخصم تدمرها';
  if(c.fx===3&&!fieldIdx(self).length)return 'لازم وحش عندك في الملعب عشان تزود هجومه';
  if(c.fx===4){if(!self.hand.some(id=>cardOf(id).kind==='m'))return 'مفيش وحش في إيدك تستدعيه استدعاء خاص';
    if(freeSlot(self.mon)<0)return 'مربعات الوحوش مليانة';}
  return null;
}

// ---- trap response window: exactly one prompt, exactly one resolution ----
// Attack declaration pauses here until the trap owner answers تفعيل / لا
// or the timeout expires (timeout = لا, trap stays face-down).
function expireTrap(m,id){
  const p=m.pendingTrap;
  if(!p||p.id!==id||m.over)return;
  resolveAttack(m,p,false,true);
}
function resolveAttack(m,p,activate,timedOut){
  // Claim the pending prompt first: any duplicate/late answer finds nothing.
  if(m.pendingTrap!==p)return 'الفخ ده اتحسم خلاص.';
  m.pendingTrap=null;
  clearTimeout(p.timer);
  const idx=p.attacker,ai=p.attackerSlot,ti=p.target;
  const self=m.players[idx],foe=m.players[1-idx];
  const atk=self.mon[ai];
  const action={type:'attack',by:idx,attacker:ai,target:ti,cardId:atk?atk.id:p.cardId,
    trapPromptId:p.id};
  if(!atk){bump(m,'الوحش المهاجم مبقاش في الملعب، الهجوم وقف.',action);return null;}
  const atkCard=cardOf(atk.id);
  let atkVal=atkCard.atk+(atk.boost||0);
  if(activate){
    const trap=foe.st[p.trapSlot];
    if(!trap||trap.id!==p.trapId){ // trap vanished meanwhile: attack proceeds
      action.trapGone=true;
    }else{
      foe.st[p.trapSlot]=null;foe.grave.push(trap.id); // consumed exactly once
      action.trapId=trap.id;action.trapSlot=p.trapSlot;
      const fx=cardOf(trap.id).fx;
      if(fx===0){bump(m,foe.username+' فعّل فخ: هجوم '+self.username+' اتلغى!',action);return null;}
      if(fx===1){self.grave.push(self.mon[ai].id);self.mon[ai]=null;
        bump(m,foe.username+' فعّل فخ: وحش '+self.username+' المهاجم اتدمر!',action);
        checkEnd(m);return null;}
      if(fx===2){atk.boost=(atk.boost||0)-Math.floor(atkVal/2);atkVal=atkCard.atk+atk.boost;
        action.trapMsg=foe.username+' فعّل فخ: هجوم الوحش قل للنص!';}
      else{self.lp-=800;action.trapMsg=foe.username+' فعّل فخ: '+self.username+' خسر 800 نقطة حياة!';}
      if(checkEnd(m)){bump(m,m.message,action);return null;}
    }
  }else{
    // Declined (or timeout): trap stays face-down and hidden; no trapId leaks.
    if(p.trapSlot>=0){action.trapDeclined=true;action.trapTimedOut=!!timedOut;}
  }
  let msg;
  if(ti<0||!foe.mon[ti]){foe.lp-=atkVal;action.damage=atkVal;action.damageTo=1-idx;
    msg=self.username+' هاجم مباشرة على نقاط حياة '+foe.username+'! ضرر '+atkVal;}
  else{
    const t=foe.mon[ti],tc=cardOf(t.id);action.targetId=t.id;
    let flipped='';
    if(t.faceDown){t.faceDown=false;t.pos='def';
      flipped='الوحش المقلوب اتقلب: ★'+tc.level+' DEF/'+tc.def+'. ';}
    if(t.pos==='atk'){const tVal=tc.atk+(t.boost||0);
      if(atkVal>tVal){foe.grave.push(foe.mon[ti].id);foe.mon[ti]=null;foe.lp-=atkVal-tVal;action.damage=atkVal-tVal;action.damageTo=1-idx;action.destroyed='target';
        msg=flipped+'وحش '+foe.username+' اتدمر! ضرر '+(atkVal-tVal);}
      else if(atkVal<tVal){self.grave.push(self.mon[ai].id);self.mon[ai]=null;self.lp-=tVal-atkVal;action.damage=tVal-atkVal;action.damageTo=idx;action.destroyed='attacker';
        msg=flipped+'وحش '+self.username+' اتدمر! ضرر '+(tVal-atkVal);}
      else{foe.grave.push(foe.mon[ti].id);self.grave.push(self.mon[ai].id);foe.mon[ti]=null;self.mon[ai]=null;action.destroyed='both';
        msg=flipped+'الوحشين قوتهم متعادلة واتدمروا مع بعض!';}
    }else{
      if(atkVal>tc.def){foe.grave.push(foe.mon[ti].id);foe.mon[ti]=null;action.destroyed='target';
        msg=flipped+self.username+' كسر دفاع وحش '+foe.username+' ودمره من غير ضرر نقاط!';}
      else if(atkVal<tc.def){self.lp-=tc.def-atkVal;action.damage=tc.def-atkVal;action.damageTo=idx;
        msg=flipped+'دفاع وحش '+foe.username+' أقوى! ضرر '+(tc.def-atkVal);}
      else msg=flipped+'الهجوم والدفاع متعادلين، الوحش فضل ومفيش ضرر';
    }
  }
  if(action.trapMsg)msg=action.trapMsg+' '+msg;
  bump(m,msg,action);
  checkEnd(m);
  return null;
}
// Returns error string or null. All rules enforced here, authoritatively.
function applyAction(m,idx,a){
  if(!a||typeof a.type!=='string')return 'حركة مش معروفة.';
  touch(m,idx);
  if(a.type==='forfeit'){if(!m.over)finish(m,1-idx,m.players[idx].username+' انسحب من المبارزة، فكسب '+m.players[1-idx].username+'!');return null;}
  if(a.type==='rematch'){
    if(!m.over)return 'المبارزة لسه شغالة.';
    m.players[idx].rematch=true;bump(m,m.players[idx].username+' عايز مبارزة تانية…',{type:'rematch',by:idx});
    if(m.players[0].rematch&&m.players[1].rematch){
      const nm=createMatch({id:m.players[1].userId,username:m.players[1].username},
        {id:m.players[0].userId,username:m.players[0].username},
        m.players[1].deckIds,m.players[0].deckIds); // swap who starts
      return {rematchMatch:nm};
    }
    return null;
  }
  if(m.over)return 'المبارزة خلصت.';
  if(m.pendingTrap){
    const p=m.pendingTrap;
    if(Date.now()>=p.deadline){expireTrap(m,p.id);if(m.over)return 'المبارزة خلصت.';}
    else{
      if(a.type!=='trapResponse')
        return idx===p.defender?'اختار الأول: تفعّل فخك ولا لا؟':'استنى، الخصم بيقرر يفعّل فخ ولا لا.';
      if(idx!==p.defender)return 'قرار الفخ لصاحب الفخ بس.';
      if(Number(a.promptId)!==p.id)return 'قرار الفخ ده قديم واتحسم خلاص.';
      return resolveAttack(m,p,a.activate===true,false);
    }
  }
  if(a.type==='trapResponse')return 'مفيش فخ مستني قرار دلوقتي.';
  if(m.turn!==idx)return 'مش دورك دلوقتي، استنى دورك.';
  const self=m.players[idx],foe=m.players[1-idx];
  const inMain=m.phase==='M1'||m.phase==='M2';
  const handCard=()=>{const i=Number(a.handIdx);
    return Number.isInteger(i)&&i>=0&&i<self.hand.length?{i,id:self.hand[i],c:cardOf(self.hand[i])}:null;};

  if(a.type==='phase'){
    const target=a.phase;
    if(target==='EP'&&m.phase==='EP')return advance(m,idx);
    const cur=PHASES.indexOf(m.phase),tgt=PHASES.indexOf(target);
    if(tgt<0)return 'مرحلة مش معروفة.';
    if(tgt<=cur)return 'المرحلة دي عدت خلاص في الدور ده.';
    if(target==='BP'&&m.turnCount===1)return 'أول دور مفيهوش مرحلة معركة.';
    if(self.hand.length>6&&target==='EP')return 'إيدك فيها أكتر من 6 كروت، ارمي كارت الأول.';
    m.phase=target;bump(m,null,{type:'phase',by:idx,phase:target});return null;
  }
  if(a.type==='advance')return advance(m,idx);
  if(a.type==='discard'){
    if(m.phase!=='EP')return 'الرمي في نهاية الدور بس.';
    const h=handCard();if(!h)return 'كارت مش موجود في إيدك.';
    self.grave.push(self.hand.splice(h.i,1)[0]);
    bump(m,self.username+' رمى كارت، إيده بقت '+self.hand.length,{type:'discard',by:idx});
    return null;
  }
  if(a.type==='summon'){
    if(!inMain)return 'الاستدعاء في المرحلة الرئيسية بس.';
    const h=handCard();if(!h||h.c.kind!=='m')return 'اختار وحش من إيدك.';
    if(self.summoned)return 'استدعيت أو حطيت وحش الدور ده خلاص! مرة واحدة بس في الدور.';
    const tributes=Array.isArray(a.tributes)?a.tributes.map(Number):[];
    if(tributes.length!==h.c.tributes)
      return 'الوحش ده محتاج '+h.c.tributes+' تضحية.';
    if(new Set(tributes).size!==tributes.length||tributes.some(i=>!self.mon[i]))
      return 'اختار وحوش تضحية صح من ملعبك.';
    const faceDown=a.faceDown===true,pos=faceDown?'def':(a.pos==='def'?'def':'atk');
    if(freeSlot(self.mon)<0&&!tributes.length)return 'مربعات الوحوش مليانة.';
    self.summoned=true;
    tributes.forEach(i=>{self.grave.push(self.mon[i].id);self.mon[i]=null;});
    self.hand.splice(h.i,1);
    const slot=freeSlot(self.mon);
    self.mon[slot]={id:h.id,pos,faceDown,attacked:false,boost:0,
      summonedTurn:m.turnCount,setTurn:m.turnCount,posChangedTurn:0};
    bump(m,self.username+(tributes.length?' ضحى بـ'+tributes.length+' ونزّل':' استدعى')+
      (faceDown?' وحش مقلوب في وضع الدفاع':' وحش ★'+h.c.level+' ATK/'+h.c.atk+(pos==='def'?' في وضع الدفاع':'')+'!'),
      {type:'summon',by:idx,slot,cardId:faceDown?null:h.id,faceDown});
    return null;
  }
  if(a.type==='set'){
    if(!inMain)return 'وضع الورق في المرحلة الرئيسية بس.';
    const h=handCard();if(!h||h.c.kind==='m')return 'اختار سحر أو فخ من إيدك.';
    const slot=freeSlot(self.st);if(slot<0)return 'مربعات السحر والفخاخ مليانة.';
    self.hand.splice(h.i,1);
    self.st[slot]={id:h.id,faceDown:true,setTurn:m.turnCount};
    bump(m,self.username+' حط كارت مقلوب تحت…',{type:'set',by:idx,slot});
    return null;
  }
  if(a.type==='spell'){
    if(!inMain)return 'تفعيل السحر في المرحلة الرئيسية بس.';
    let cardId;
    if(a.fromField!=null){const s=self.st[Number(a.fromField)];
      if(!s||!s.faceDown||cardOf(s.id).kind!=='s')return 'مفيش سحر مقلوب هنا.';
      if(s.setTurn>=m.turnCount)return 'مينفعش تفعّل السحر في نفس الدور اللي حطيته فيه مقلوب.';
      cardId=s.id;const block=spellBlock(m,idx,cardOf(cardId));if(block)return block;
      self.st[Number(a.fromField)]=null;self.grave.push(cardId);
    }else{const h=handCard();if(!h||h.c.kind!=='s')return 'اختار سحر من إيدك.';
      const block=spellBlock(m,idx,h.c);if(block)return block;
      cardId=h.id;self.grave.push(self.hand.splice(h.i,1)[0]);}
    const msg=resolveSpell(m,idx,cardId);
    bump(m,msg,{type:'spell',by:idx,cardId});
    checkEnd(m);return null;
  }
  if(a.type==='flip'||a.type==='pos'){
    if(!inMain)return 'ده في المرحلة الرئيسية بس.';
    const s=self.mon[Number(a.slot)];if(!s)return 'مفيش وحش هنا.';
    if(a.type==='flip'){
      if(!s.faceDown)return 'الوحش مكشوف أصلًا.';
      if(s.setTurn>=m.turnCount)return 'لسه حاطط الوحش مقلوب الدور ده، اقلبه من الدور اللي جاي.';
      s.faceDown=false;s.pos='atk';s.posChangedTurn=m.turnCount;
      bump(m,self.username+' قلب وحشه: ★'+cardOf(s.id).level+' ATK/'+cardOf(s.id).atk+'!',
        {type:'flip',by:idx,slot:Number(a.slot),cardId:s.id});
    }else{
      if(s.faceDown)return 'الوحش مقلوب، اقلبه الأول.';
      if(s.attacked)return 'الوحش هاجم الدور ده، مينفعش تغيّر وضعه.';
      if(s.summonedTurn>=m.turnCount)return 'الوحش لسه مستدعى الدور ده، تغيير الوضع من الدور اللي جاي.';
      if(s.posChangedTurn===m.turnCount)return 'غيّرت وضع الوحش الدور ده خلاص.';
      s.pos=s.pos==='atk'?'def':'atk';s.posChangedTurn=m.turnCount;
      bump(m,self.username+' حوّل وحشه '+(s.pos==='def'?'دفاع':'هجوم'),
        {type:'pos',by:idx,slot:Number(a.slot),cardId:s.id});
    }
    return null;
  }
  if(a.type==='attack'){
    if(m.phase!=='BP')return 'الهجوم في مرحلة المعركة بس.';
    if(m.turnCount===1)return 'أول دور مفيهوش هجوم.';
    const ai=Number(a.attacker),ti=a.target==null?-1:Number(a.target);
    const atk=self.mon[ai];
    if(!atk)return 'اختار وحشك المهاجم.';
    if(atk.faceDown||atk.pos!=='atk')return 'الوحش لازم يكون مكشوف في وضع الهجوم.';
    if(atk.attacked)return 'الوحش ده هاجم الدور ده خلاص.';
    if(ti>=0&&!foe.mon[ti])return 'مفيش وحش خصم هنا.';
    if(ti<0&&fieldIdx(foe).length)return 'لازم تهاجم وحوش الخصم الأول، الهجوم المباشر بس لو معندوش وحوش.';
    atk.attacked=true; // declaration counts once, even while trap decision pends
    const trapIdx=foe.st.findIndex(s=>s&&s.faceDown&&cardOf(s.id).kind==='t');
    const p={id:m.nextTrapId++,attacker:idx,defender:1-idx,attackerSlot:ai,target:ti,
      cardId:atk.id,trapSlot:trapIdx,trapId:trapIdx>=0?foe.st[trapIdx].id:null,
      deadline:Date.now()+TRAP_TIMEOUT_MS,timer:null};
    m.pendingTrap=p;
    if(trapIdx<0)return resolveAttack(m,p,false,false); // no trap: resolve now
    p.timer=setTimeout(()=>expireTrap(m,p.id),TRAP_TIMEOUT_MS);
    if(p.timer.unref)p.timer.unref();
    bump(m,self.username+' أعلن الهجوم! '+foe.username+' بيقرر يفعّل فخ ولا لا…',
      {type:'trapPrompt',by:idx,attacker:ai,target:ti,cardId:atk.id,trapPromptId:p.id});
    return null;
  }
  return 'حركة مش معروفة.';
}
function sideView(m,idx,viewer){
  const s=m.players[idx],mine=idx===viewer;
  const slotView=(slot)=>slot?{
    id:(mine||!slot.faceDown)?slot.id:null,
    pos:slot.pos||null,faceDown:!!slot.faceDown,boost:slot.boost||0,
    attacked:!!slot.attacked,summonedTurn:slot.summonedTurn||0,
    setTurn:slot.setTurn||0,posChangedTurn:slot.posChangedTurn||0}:null;
  return {username:s.username,lp:Math.max(0,s.lp),
    deckCount:s.deck.length,
    hand:mine?s.hand.slice():s.hand.map(()=>null),
    handCount:s.hand.length,
    mon:s.mon.map(slotView),st:s.st.map(slotView),
    summoned:s.summoned,rematch:s.rematch,
    connected:Date.now()-s.lastSeen<=20000};
}
function stateFor(m,viewer){
  if(m.pendingTrap&&Date.now()>=m.pendingTrap.deadline)expireTrap(m,m.pendingTrap.id);
  checkDisconnect(m);
  const p=m.pendingTrap;
  const pendingTrap=p?{id:p.id,mine:p.defender===viewer,deadline:p.deadline,
    timeoutMs:TRAP_TIMEOUT_MS,
    // Only the trap owner ever sees which trap it is.
    trapId:p.defender===viewer?p.trapId:null,
    trapSlot:p.defender===viewer?p.trapSlot:null,
    attackerSlot:p.attackerSlot,target:p.target}:null;
  return {matchId:m.id,version:m.version,you:viewer,
    me:sideView(m,viewer,viewer),opp:sideView(m,1-viewer,viewer),
    myTurn:m.turn===viewer,turnName:m.players[m.turn].username,
    phase:m.phase,turnCount:m.turnCount,over:m.over,
    winner:m.winner==null?null:(m.winner===viewer?'me':'opp'),
    winnerName:m.winner==null?null:m.players[m.winner].username,
    reason:m.reason,message:m.message,lastAction:m.lastAction,pendingTrap,
    sealedWin:m.sealedWinBy==null?null:{by:m.sealedWinBy===viewer?'me':'opp',
      name:m.players[m.sealedWinBy].username}};
}
module.exports={createMatch,matchForUser,applyAction,stateFor,touch,defaultDeck,
  pendingDecks,cardOf,TRAP_TIMEOUT_MS};
