// ── PWA: register service worker ─────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    navigator.serviceWorker.register('/service-worker.js').catch(function(){});
  });
}

// ── PWA: install banner ───────────────────────────────────────────────────
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', function(e) {
  e.preventDefault();
  deferredInstall = e;
  document.getElementById('installBanner').classList.remove('hidden');
});
document.getElementById('btnInstall').addEventListener('click', function() {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  deferredInstall.userChoice.then(function() {
    deferredInstall = null;
    document.getElementById('installBanner').classList.add('hidden');
  });
});
document.getElementById('btnDismiss').addEventListener('click', function() {
  document.getElementById('installBanner').classList.add('hidden');
});
window.addEventListener('appinstalled', function() {
  document.getElementById('installBanner').classList.add('hidden');
});

// ── State ─────────────────────────────────────────────────────────────────
const SK  = 'archi_pwa_v1';
const DEF = {
  session:        { serverId: '', playerName: '' },
  spoilerEntries: [],
  events:         [],
  lastSeenAt:     null,
  priorityRequests: [],
  trackerSnapshot:  null,
  autoRefresh:    { enabled: false, seconds: 30 },
  avatarB64:      null,
};

function loadState() {
  try { const r = localStorage.getItem(SK); if (r) return Object.assign(JSON.parse(JSON.stringify(DEF)), JSON.parse(r)); } catch {}
  return JSON.parse(JSON.stringify(DEF));
}
function saveState() { localStorage.setItem(SK, JSON.stringify(state)); }
let state = loadState();

// ── Helpers ───────────────────────────────────────────────────────────────
let selDetail   = 'received';
let autoTimer   = null;
let multiTimer  = null;
let chatPollTimer = null;
let chatRooms   = { lobby: [], hints: [], priority: [], spoil: [] };
let currentRoom = 'lobby';
let lastChatTs  = 0;
let unreadChat  = 0;

function norm(s) { return String(s||'').replace(/\s+/g,' ').trim(); }
function fmtDate(ts) { return new Date(ts).toLocaleString('fr-FR'); }
function fmtRel(ts) {
  const d = Date.now()-ts;
  if (d<60000)   return "à l'instant";
  if (d<3600000) return Math.floor(d/60000)+'min';
  return Math.floor(d/3600000)+'h';
}
function esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function getTU() { const el=document.getElementById('trackerUrl'); return (el&&el.value.trim())||(state.trackerSnapshot&&state.trackerSnapshot.trackerUrl)||''; }
function setSt(tid,lid,msg,ok) { const t=document.getElementById(tid),l=document.getElementById(lid); if(t)t.textContent=msg; if(l)l.classList.toggle('on',Boolean(ok)); }
function $(id) { return document.getElementById(id); }

// ── Bottom nav ────────────────────────────────────────────────────────────
function navTo(pageId) {
  document.querySelectorAll('.page').forEach(function(p) { p.classList.toggle('active', p.id==='page-'+pageId); });
  document.querySelectorAll('.nav-item').forEach(function(n) { n.classList.toggle('active', n.dataset.page===pageId); });
  if (pageId==='chat') { unreadChat=0; $('chatNavLabel').textContent='Chat'; }
}
document.querySelectorAll('.nav-item').forEach(function(n) {
  n.addEventListener('click', function() { navTo(n.dataset.page); });
});

// ── Sub-tabs (tracker page) ───────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(function(t) {
  t.addEventListener('click', function() {
    const id = t.dataset.tab;
    document.querySelectorAll('.tab').forEach(function(x){ x.classList.toggle('active', x.dataset.tab===id); x.style.background=x.dataset.tab===id?'rgba(255,255,255,0.3)':'rgba(0,0,0,0.1)'; });
    document.querySelectorAll('.tab-panel').forEach(function(p){ p.classList.toggle('active', p.id==='tab-'+id); });
  });
});

// ── Window collapse ───────────────────────────────────────────────────────
function setupWin(id) {
  const body=document.getElementById('body'+id);
  const minBtn=document.getElementById('min'+id);
  const clBtn=document.getElementById('cl'+id);
  const tb=document.getElementById('tb'+id);
  if(!body) return;
  function toggle(e){ if(e)e.stopPropagation(); body.classList.toggle('collapsed'); }
  if(minBtn) minBtn.addEventListener('click', toggle);
  if(clBtn)  clBtn.addEventListener('click',  toggle);
  if(tb)     tb.addEventListener('click',     function(){ body.classList.toggle('collapsed'); });
}
['Session','Spoiler','Tracker','Hints','Prio','Chat'].forEach(setupWin);

// ── Avatar ────────────────────────────────────────────────────────────────
function renderAvatar() {
  const img=$('avatarImg'), ini=$('avatarInitials'), topImg=$('topAvatarImg'), topIni=$('topAvatarInitials');
  const name=state.session.playerName||'?';
  const initials=name.slice(0,2).toUpperCase();
  if(state.avatarB64) {
    if(img){img.src=state.avatarB64;img.style.display='block';}
    if(ini)ini.style.display='none';
    if(topImg){topImg.src=state.avatarB64;topImg.style.display='block';}
    if(topIni)topIni.style.display='none';
  } else {
    if(img)img.style.display='none';
    if(ini){ini.style.display='';ini.textContent=initials;}
    if(topImg)topImg.style.display='none';
    if(topIni){topIni.style.display='';topIni.textContent=initials;}
  }
}
$('avatarInput').addEventListener('change', function() {
  const file=this.files&&this.files[0]; if(!file) return;
  const reader=new FileReader();
  reader.onload=function(e){ state.avatarB64=e.target.result; saveState(); renderAvatar(); };
  reader.readAsDataURL(file);
});

// ── Session ───────────────────────────────────────────────────────────────
$('btnSaveSession').addEventListener('click', function() {
  state.session.playerName=$('playerName').value.trim();
  state.session.serverId=$('serverId').value.trim();
  if(!state.lastSeenAt) state.lastSeenAt=Date.now();
  saveState(); renderAll(); updateOnlineStrip();
});
$('autoRef').addEventListener('change', updateAR);
$('autoSec').addEventListener('change', updateAR);
function updateAR() {
  state.autoRefresh={ enabled:$('autoRef').checked, seconds:Math.max(10,Number($('autoSec').value||30)) };
  saveState(); schedAR();
}
function schedAR() {
  clearInterval(autoTimer); autoTimer=null;
  if(!state.autoRefresh.enabled) return;
  autoTimer=setInterval(function(){ doSync({silent:true}); }, Math.max(10,state.autoRefresh.seconds)*1000);
}

// ── Spoiler ───────────────────────────────────────────────────────────────
function parseLine(l) {
  const c=l.trim(); if(!c) return null;
  const m1=c.match(/^\[(.+?)\]\s+(.+?)\s+->\s+(.+)$/);
  if(m1) return{location:m1[1].trim(),item:m1[2].trim(),receiver:m1[3].trim(),owner:m1[1].split(':')[0].trim()};
  const m2=c.match(/^(.+?)\s+\(([^()]+)\):\s+(.+?)\s+\(([^()]+)\)$/);
  if(m2) return{location:m2[1].trim(),item:m2[3].trim(),receiver:m2[4].trim(),owner:m2[2].trim()};
  return null;
}
function parseTxt(t) { const e=[]; for(const l of t.split(/\r?\n/)){ const p=parseLine(l); if(p)e.push(p); } return e; }

$('btnParse').addEventListener('click', parseSpoiler);
function parseSpoiler() {
  const t=$('spText').value.trim();
  if(!t){ setSt('spStatus','spLed','VIDE!',false); return; }
  state.spoilerEntries=parseTxt(t); saveState();
  setSt('spStatus','spLed',state.spoilerEntries.length+' LIGNES',state.spoilerEntries.length>0);
  $('spCount').textContent=state.spoilerEntries.length;
  renderAll();
}
$('btnImport').addEventListener('click', function() {
  const f=$('spFile').files&&$('spFile').files[0]; if(!f) return;
  const r=new FileReader(); r.onload=function(){ $('spText').value=r.result; parseSpoiler(); }; r.readAsText(f,'utf-8');
});
$('btnDemo').addEventListener('click', function() {
  $('spText').value='Eastern Palace - Big Chest (Player2): Bow (Player1)\nDesert Palace - Torch (Player3): Lamp (Player1)\nKakariko Well (Player1): Bomb Bag (Player2)\nIce Cave (Player4): Hookshot (Player1)\nDeath Mountain (Player2): Flippers (Player1)\nTower of Hera (Player1): Moon Pearl (Player3)';
  parseSpoiler(); addSysChat('Demo spoiler charge ! :D');
});

// ── Render all ────────────────────────────────────────────────────────────
function renderAll() { renderHeader(); renderSession(); renderProgress(); renderNews(); renderPriority(); renderAvatar(); }

function renderHeader() {
  const p=state.session.playerName, snap=state.trackerSnapshot;
  $('hdrPlayer').textContent=p||'---';
  $('hdrPlayerInner').textContent=p||'non configuré';
  $('hdrSync').textContent=(snap&&snap.syncedAt)?'SYNC '+fmtRel(snap.syncedAt).toUpperCase():'NOT CONNECTED';
  setSt('sesStatus','sesLed',p?'EN LIGNE : '+p.toUpperCase()+(state.session.serverId?' | '+state.session.serverId:''):'NON CONNECTE',Boolean(p));
}
function renderSession() {
  $('playerName').value=state.session.playerName||'';
  $('serverId').value=state.session.serverId||'';
  $('trackerUrl').value=(state.trackerSnapshot&&state.trackerSnapshot.trackerUrl)||'';
  $('autoRef').checked=Boolean(state.autoRefresh&&state.autoRefresh.enabled);
  $('autoSec').value=(state.autoRefresh&&state.autoRefresh.seconds)||30;
}

// ── Progress ──────────────────────────────────────────────────────────────
function renderProgress() {
  const me=state.session.playerName;
  const recv=state.events.filter(function(e){return e.type==='ITEM_RECEIVED'&&e.toPlayer===me;});
  const sent=state.events.filter(function(e){return e.type==='ITEM_SENT'&&e.fromPlayer===me;});
  const spLen=state.spoilerEntries.filter(function(e){return e.receiver===me;}).length;
  const snap=state.trackerSnapshot, ok=snap&&norm(snap.playerName)===norm(me);
  const stats=ok?[
    {k:'received',l:'RECUS',  v:snap.receivedCount,c:'s0'},
    {k:'sent',    l:'ENVOYES',v:snap.sentCount,    c:'s1'},
    {k:'checks',  l:'CHECKS', v:snap.checksDone+'/'+snap.checksTotal,c:'s2'},
    {k:'progress',l:'PROGRES',v:snap.progressPercent.toFixed(1)+'%', c:'s3'},
  ]:[
    {k:'received',l:'RECUS',  v:recv.length,c:'s0'},
    {k:'sent',    l:'ENVOYES',v:sent.length,c:'s1'},
    {k:'checks',  l:'SPOILER',v:spLen,      c:'s2'},
    {k:'progress',l:'PROGRES',v:spLen?Math.round(recv.length/spLen*100)+'%':'0%',c:'s3'},
  ];
  $('statGrid').innerHTML=stats.map(function(s){
    return'<div class="stat '+s.c+(selDetail===s.k?' active':'')+'" data-key="'+s.k+'"><span class="stat-lbl">'+s.l+'</span><span class="stat-v">'+s.v+'</span></div>';
  }).join('');
  document.querySelectorAll('[data-key]').forEach(function(el){
    el.addEventListener('click',function(){selDetail=el.dataset.key;renderProgress();});
  });
  let pct=0; if(ok)pct=snap.progressPercent; else if(spLen)pct=Math.round(recv.length/spLen*100);
  $('progBar').style.width=Math.min(100,pct)+'%';
  const dl=$('detList'); dl.innerHTML='';
  $('detTitle').textContent={received:'OBJETS RECUS',sent:'OBJETS ENVOYES',checks:'CHECKS',progress:'PROGRESSION'}[selDetail]||'DETAILS';
  function mkItem(text,col,html){
    const d=document.createElement('div'); d.className='detail-item';
    if(col)d.style.color=col;
    if(html)d.innerHTML=html; else d.textContent=text;
    return d;
  }
  if(selDetail==='received'){
    const rows=ok?(snap.receivedItems||[]):[...recv].reverse();
    if(!rows.length){dl.innerHTML='<div class="empty-msg">Aucun objet reçu.</div>';return;}
    rows.forEach(function(r){dl.appendChild(mkItem(ok?r.item+' x'+r.amount:r.item+' ← '+r.fromPlayer));});
  } else if(selDetail==='sent'){
    const rows=ok?(snap.sentItems||[]):[...sent].reverse();
    if(!rows.length){dl.innerHTML='<div class="empty-msg">Aucun envoi.</div>';return;}
    rows.forEach(function(r){dl.appendChild(mkItem(ok?r.item+' → '+r.receiver:r.item+' → '+r.toPlayer));});
  } else if(selDetail==='checks'){
    if(ok){
      const me2=state.session.playerName;
      const reqLocs=new Set();
      state.priorityRequests.forEach(function(req){
        if(req.targetPlayer===me2&&(req.status==='pending'||req.status==='accepted')&&req.location) reqLocs.add(norm(req.location));
      });
      (snap.checkedLocations||[]).forEach(function(l){dl.appendChild(mkItem('[OK] '+l,'#fff'));});
      (snap.uncheckedLocations||[]).slice(0,40).forEach(function(l){
        if(reqLocs.has(norm(l))){
          const d=document.createElement('div');d.className='detail-item';
          d.style.background='rgba(239,68,68,0.25)';d.style.borderLeft='3px solid #ef4444';
          d.style.color='#ef4444';d.style.fontWeight='900';d.style.paddingLeft='4px';
          d.innerHTML='[ ] '+esc(l)+' <span style="background:#ef4444;color:#fff;padding:0 5px;font-size:9px;border:1px solid #111;margin-left:5px;">DEMANDE!</span>';
          dl.appendChild(d);
        } else { dl.appendChild(mkItem('[ ] '+l,'rgba(0,0,0,0.45)')); }
      });
      if((snap.uncheckedLocations||[]).length>40){const m=document.createElement('div');m.className='empty-msg';m.textContent='... et '+((snap.uncheckedLocations.length)-40)+' autres';dl.appendChild(m);}
    } else { dl.innerHTML='<div class="detail-item">'+spLen+' objets spoiler pour toi</div>'; }
  } else {
    dl.innerHTML=ok?'<div class="detail-item">'+snap.checksDone+'/'+snap.checksTotal+' checks ('+snap.progressPercent.toFixed(2)+'%)</div>':'<div class="detail-item">Progression locale.</div>';
  }
}

// ── Multi-player ──────────────────────────────────────────────────────────
$('btnRefreshMulti').addEventListener('click', refreshMulti);
async function refreshMulti(){
  const tu=getTU(); if(!tu){alert('URL tracker requise !');return;}
  try{ const r=await fetch('/api/sessions?trackerUrl='+encodeURIComponent(tu)); const d=await r.json(); renderMulti(d.sessions||{}); }
  catch{ $('multiContent').innerHTML='<div class="empty-msg">Serveur inaccessible :(</div>'; }
}
function renderMulti(sessions){
  const c=$('multiContent');
  if(!sessions||!Object.keys(sessions).length){c.innerHTML='<div class="empty-msg">Synchronise le tracker pour voir les joueurs.</div>';return;}
  const rows=Object.values(sessions).sort(function(a,b){return b.progressPercent-a.progressPercent;});
  const avC=['av0','av1','av2','av3'];
  c.innerHTML='<div class="group-hdr">JOUEURS ('+rows.length+')</div><div class="contact-list">'+
    rows.map(function(p,i){
      const pct=Math.min(100,p.progressPercent||0);
      const dot=pct>=100?'s-on':pct>50?'s-aw':pct>0?'s-bu':'s-of';
      return'<div class="contact-row"><div class="c-av '+avC[i%4]+'">'+p.playerName.slice(0,2).toUpperCase()+'</div><div class="sdot '+dot+'"></div><span class="c-name">'+esc(p.playerName)+'</span><div class="mini-pb"><div class="mini-pb-f" style="width:'+pct+'%"></div></div><span class="c-pct">'+Math.round(pct)+'%</span></div>';
    }).join('')+'</div>';
  updateOnlineStrip(sessions);
}
multiTimer=setInterval(async function(){const tu=getTU();if(!tu)return;try{const r=await fetch('/api/sessions?trackerUrl='+encodeURIComponent(tu));const d=await r.json();renderMulti(d.sessions||{});}catch{}},15000);

// ── News ──────────────────────────────────────────────────────────────────
$('btnRefreshNews').addEventListener('click', renderNews);
$('btnMarkRead').addEventListener('click', function(){ state.lastSeenAt=Date.now(); saveState(); renderNews(); });
function renderNews(){
  const me=state.session.playerName, l=$('newsList');
  if(!state.lastSeenAt){l.innerHTML='<div class="empty-msg">Configure ta session.</div>';return;}
  const news=state.events.filter(function(e){return e.type==='ITEM_RECEIVED'&&e.toPlayer===me&&e.ts>state.lastSeenAt;});
  if(!news.length){l.innerHTML='<div class="empty-msg">Tout est à jour ! :D</div>';return;}
  l.innerHTML=[...news].reverse().map(function(ev){
    return'<div class="news-item"><span style="font-size:16px;flex-shrink:0;">★</span><div><span class="news-from">'+esc(ev.fromPlayer)+'</span> t\'a envoyé <strong>'+esc(ev.item)+'</strong><div class="news-time">'+fmtDate(ev.ts)+'</div></div></div>';
  }).join('');
}

// ── Hints ─────────────────────────────────────────────────────────────────
$('btnHintSearch').addEventListener('click', searchHints);
$('hintSearch').addEventListener('keydown', function(e){ if(e.key==='Enter')searchHints(); });
function getRecvSet(){
  const s=new Set(), snap=state.trackerSnapshot;
  if(snap&&snap.receivedItems&&snap.receivedItems.length){snap.receivedItems.forEach(function(r){if(r.amount>0)s.add(norm(r.item));});return s;}
  const me=state.session.playerName;
  state.events.forEach(function(e){if(e.type==='ITEM_RECEIVED'&&norm(e.toPlayer)===norm(me))s.add(norm(e.item));});
  return s;
}
function searchHints(){
  const me=norm(state.session.playerName); if(!me){alert('Configure ta session !');return;}
  const q=$('hintSearch').value.trim().toLowerCase();
  const c=$('hintResults'); if(!q){c.innerHTML='';return;}
  const recv=getRecvSet();
  const res=state.spoilerEntries.filter(function(e){return norm(e.receiver)===me&&e.item.toLowerCase().includes(q)&&!recv.has(norm(e.item));});
  if(!res.length){c.innerHTML='<div class="empty-msg">Aucun résultat :(</div>';return;}
  c.innerHTML=res.map(function(e){
    const safeE=JSON.stringify(e).replace(/'/g,"&#39;").replace(/"/g,'&quot;');
    const isMe=e.owner===state.session.playerName;
    return'<div class="hint-card">'+
      '<div style="flex:1;">'+
        '<div class="hint-name">'+esc(e.item)+'</div>'+
        '<div style="margin-top:5px;"><span class="loc-badge">📍 '+esc(e.location)+'</span></div>'+
        '<div style="font-size:11px;color:rgba(0,0,0,0.5);margin-top:4px;">chez <strong>'+esc(e.owner)+'</strong></div>'+
      '</div>'+
      (isMe?'<span style="color:rgba(0,0,0,0.4);font-size:10px;font-style:italic;">MA LOC</span>':'<button class="btn bY" onclick=\'reqPriority('+safeE+')\' style="font-size:11px;padding:6px 10px;min-height:36px;">DEMANDER</button>')+
    '</div>';
  }).join('');
}

// ── Priority ──────────────────────────────────────────────────────────────
function renderPriority(){
  const me=state.session.playerName;
  const bmap={pending:'b-pend',accepted:'b-acc',declined:'b-dec'};
  const recv=state.priorityRequests.filter(function(r){return r.targetPlayer===me;});
  const sent=state.priorityRequests.filter(function(r){return r.requester===me;});
  $('priRecv').innerHTML=!recv.length?'<div class="empty-msg">Aucune requête reçue.</div>':
    [...recv].reverse().map(function(r){
      return'<div class="req-row">'+
        '<div style="flex:1;">'+
          '<div class="req-name">'+esc(r.item)+'</div>'+
          '<div style="margin-top:5px;"><span class="loc-badge">📍 '+esc(r.location||'?')+'</span></div>'+
          '<div style="font-size:11px;color:rgba(0,0,0,0.5);margin-top:4px;">demandé par <strong>'+esc(r.requester)+'</strong></div>'+
        '</div>'+
        '<div style="display:flex;flex-direction:column;gap:5px;align-items:flex-end;">'+
          '<span class="badge '+(bmap[r.status]||'b-pend')+'">'+r.status.toUpperCase()+'</span>'+
          (r.status==='pending'?'<button class="btn bG" onclick="updateReq(\''+r.id+'\',\'accepted\')" style="font-size:11px;padding:5px 10px;min-height:34px;">✓ OK</button><button class="btn bR" onclick="updateReq(\''+r.id+'\',\'declined\')" style="font-size:11px;padding:5px 10px;min-height:34px;">✕ NON</button>':'')+
        '</div>'+
      '</div>';
    }).join('');
  $('priSent').innerHTML=!sent.length?'<div class="empty-msg">Aucune requête envoyée.</div>':
    [...sent].reverse().map(function(r){
      return'<div class="req-row">'+
        '<div style="flex:1;">'+
          '<div class="req-name">'+esc(r.item)+'</div>'+
          '<div style="margin-top:5px;"><span class="loc-badge">📍 '+esc(r.location||'?')+'</span></div>'+
          '<div style="font-size:11px;color:rgba(0,0,0,0.5);margin-top:4px;">envoyée à <strong>'+esc(r.targetPlayer)+'</strong></div>'+
        '</div>'+
        '<span class="badge '+(bmap[r.status]||'b-pend')+'">'+r.status.toUpperCase()+'</span>'+
      '</div>';
    }).join('');
}

async function reqPriority(entry){
  const me=state.session.playerName; if(!me){alert('Configure ta session !');return;}
  const p={id:crypto.randomUUID(),requester:me,targetPlayer:entry.owner,item:entry.item,location:entry.location,createdAt:Date.now(),status:'pending',trackerUrl:getTU()};
  try{const r=await fetch('/api/priority-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});if(!r.ok)throw 0;await syncPri();}catch{state.priorityRequests.push(p);saveState();renderPriority();}
  const chatMsg=me+' a besoin de : '+entry.item+' — 📍 '+entry.location+' (chez '+entry.owner+')';
  addSysChat(chatMsg);
  try{await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackerUrl:getTU(),from:'[Hint]',text:chatMsg,room:'hints',ts:Date.now()})});}catch{}
  // Switch to hints room to show the request was sent
  navTo('chat');
}

async function updateReq(id,status){
  const tu=getTU();
  try{const r=await fetch('/api/priority-requests/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackerUrl:tu,status:status})});if(!r.ok)throw 0;await syncPri();return;}catch{}
  const req=state.priorityRequests.find(function(r){return r.id===id;}); if(req){req.status=status;saveState();renderPriority();}
}
async function syncPri(){
  try{const tu=getTU();if(!tu)return;const r=await fetch('/api/priority-requests?trackerUrl='+encodeURIComponent(tu));if(!r.ok)return;const d=await r.json();if(!Array.isArray(d.requests))return;state.priorityRequests=d.requests;saveState();renderPriority();}catch{}
}

// ── Tracker sync ──────────────────────────────────────────────────────────
$('btnSync').addEventListener('click', function(){ doSync({}); });

function parseDom(html){ return new DOMParser().parseFromString(html,'text/html'); }
function parseChecks(t){ const m=norm(t).match(/^(\d+)\s*\/\s*(\d+)$/); return m?{done:Number(m[1]),total:Number(m[2])}:null; }
function getBaseUrl(input){ const m=input.match(/(https:\/\/archipelago\.gg\/tracker\/[^/\s]+)/i); return m?m[1]:null; }
async function fetchFB(url){
  const tries=[]; if(location.protocol.startsWith('http'))tries.push('/proxy?url='+encodeURIComponent(url));
  tries.push(url,'https://api.allorigins.win/raw?url='+encodeURIComponent(url));
  for(let i=0;i<tries.length;i++){try{const r=await fetch(tries[i]);if(!r.ok)throw 0;return await r.text();}catch{}}
  throw new Error('Fetch failed');
}
function parseMP(html,player){
  const doc=parseDom(html);
  for(const row of doc.querySelectorAll('table tr')){const cells=[...row.querySelectorAll('td')];if(cells.length<6)continue;const name=norm(cells[1].textContent);if(name!==norm(player))continue;const slot=Number(norm(cells[0].textContent));const checks=parseChecks(cells[4].textContent);const pct=Number(norm(cells[5].textContent))||0;const game=norm((cells[2]&&cells[2].textContent)||'');if(!checks||!slot)continue;return{slot,checksDone:checks.done,checksTotal:checks.total,progressPercent:pct,game};}return null;
}
function parseAll(html){const doc=parseDom(html);const players=[];for(const row of doc.querySelectorAll('table tr')){const cells=[...row.querySelectorAll('td')];if(cells.length<6)continue;const name=norm(cells[1].textContent);const slot=Number(norm(cells[0].textContent));const checks=parseChecks(cells[4].textContent);const pct=Number(norm(cells[5].textContent))||0;const game=norm((cells[2]&&cells[2].textContent)||'');if(!name||!slot)continue;players.push({playerName:name,slot,checksDone:checks?checks.done:0,checksTotal:checks?checks.total:0,progressPercent:pct,game});}return players;}
function parseSlot(html,player){const doc=parseDom(html);const tables=[...doc.querySelectorAll('table')];if(tables.length<2)return null;let recvCount=0;const recvItems=[];for(const row of[...tables[0].querySelectorAll('tr')].slice(1)){const cells=[...row.querySelectorAll('td')];if(cells.length<3)continue;const item=norm(cells[0].textContent);const amt=Number(norm(cells[1].textContent));if(Number.isFinite(amt)){recvCount+=amt;recvItems.push({item,amount:amt});}}const doneSet=new Set();const todoList=[];for(const row of[...tables[1].querySelectorAll('tr')].slice(1)){const cells=[...row.querySelectorAll('td')];if(cells.length<2)continue;const loc=norm(cells[0].textContent);if(norm(cells[1].textContent).includes('✔'))doneSet.add(loc);else todoList.push(loc);}let sentCount=0;const sentItems=[];for(const e of state.spoilerEntries){if(norm(e.owner)===norm(player)&&norm(e.receiver)!==norm(player)&&doneSet.has(norm(e.location))){sentCount++;sentItems.push({item:e.item,receiver:e.receiver,location:e.location});}}return{receivedCount:recvCount,sentCount,receivedItems:recvItems,sentItems,checkedLocations:[...doneSet],uncheckedLocations:todoList};}

let syncFL=false;
async function doSync(opts){
  opts=opts||{}; if(syncFL)return; syncFL=true;
  const silent=Boolean(opts.silent);
  const player=$('playerName').value.trim(), trackerInput=$('trackerUrl').value.trim();
  if(!player||!trackerInput){if(!silent)alert('Nom joueur + URL tracker requis !');syncFL=false;return;}
  const baseUrl=getBaseUrl(trackerInput); if(!baseUrl){if(!silent)alert('URL invalide !');syncFL=false;return;}
  if(!silent)setSt('sesStatus','sesLed','REFRESH...',true);
  try{
    const mh=await fetchFB(baseUrl);
    const pd=parseMP(mh,player); if(!pd){if(!silent)setSt('sesStatus','sesLed','JOUEUR "'+player+'" INTROUVABLE',false);syncFL=false;return;}
    const sh=await fetchFB(baseUrl+'/0/'+pd.slot);
    const sd=parseSlot(sh,player); if(!sd){if(!silent)setSt('sesStatus','sesLed','ERREUR SLOT',false);syncFL=false;return;}
    state.trackerSnapshot={trackerUrl:baseUrl,playerName:player,checksDone:pd.checksDone,checksTotal:pd.checksTotal,progressPercent:pd.progressPercent,game:pd.game,receivedCount:sd.receivedCount,sentCount:sd.sentCount,receivedItems:sd.receivedItems,sentItems:sd.sentItems,checkedLocations:sd.checkedLocations,uncheckedLocations:sd.uncheckedLocations,syncedAt:Date.now()};
    saveState(); renderAll();
    try{await fetch('/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackerUrl:baseUrl,playerName:player,checksDone:pd.checksDone,checksTotal:pd.checksTotal,progressPercent:pd.progressPercent,receivedCount:sd.receivedCount,sentCount:sd.sentCount,game:pd.game})});}catch{}
    const all=parseAll(mh); const merged={};
    all.forEach(function(p){merged[p.playerName]=Object.assign({},p,{updatedAt:Date.now()});});
    try{const rr=await fetch('/api/sessions?trackerUrl='+encodeURIComponent(baseUrl));const dd=await rr.json();Object.assign(merged,dd.sessions||{});all.forEach(function(p){merged[p.playerName]=Object.assign({},merged[p.playerName],p,{updatedAt:Date.now()});});}catch{}
    renderMulti(merged); await syncPri();
    setSt('sesStatus','sesLed','SYNC OK ! '+fmtDate(state.trackerSnapshot.syncedAt),true);
  }catch{if(!silent)setSt('sesStatus','sesLed','ERREUR — Lance node server.js pour le proxy !',false);}
  finally{syncFL=false;}
}

// ── Chat ──────────────────────────────────────────────────────────────────
document.querySelectorAll('.room-pill').forEach(function(p){
  p.addEventListener('click',function(){
    currentRoom=p.dataset.room;
    document.querySelectorAll('.room-pill').forEach(function(x){x.classList.toggle('active',x.dataset.room===currentRoom);});
    $('chatRoomName').textContent={lobby:'Lobby',hints:'Hints',priority:'Requetes',spoil:'Spoiler'}[currentRoom]||currentRoom;
    lastChatTs=0; if(!chatRooms[currentRoom])chatRooms[currentRoom]=[];
    renderChatMsgs(); pollChat();
  });
});
$('btnSendMsg').addEventListener('click', sendMsg);
$('chatInput').addEventListener('keydown', function(e){ if(e.key==='Enter')sendMsg(); });
$('btnDM') && $('btnDM').addEventListener && null; // no DM btn in mobile, use strip
document.querySelectorAll('.emo').forEach(function(el){
  el.addEventListener('click',function(){ const i=$('chatInput'); i.value+=el.dataset.emo; i.focus(); });
});
document.querySelectorAll('[data-quick]').forEach(function(el){
  el.addEventListener('click',function(){ qMsg(el.dataset.quick); });
});

function renderChatMsgs(){
  const msgs=chatRooms[currentRoom]||[], el=$('chatMessages'), me=state.session.playerName;
  if(!msgs.length){el.innerHTML='<div class="empty-msg">Aucun message. Sois le 1er ! :D</div>';return;}
  el.innerHTML=msgs.map(function(m){
    if(m.system)return'<div class="chat-msg"><span class="chat-sys">*** '+esc(m.text)+' ***</span></div>';
    const nc=m.from==='[ArchiBot]'||m.from==='[Hint]'?'chat-bot':('chat-name'+(m.from===me?' me':''));
    return'<div class="chat-msg"><span class="'+nc+'">'+esc(m.from)+':</span><span class="chat-text"> '+esc(m.text)+'</span><span class="chat-time">'+new Date(m.ts).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})+'</span></div>';
  }).join('');
  el.scrollTop=el.scrollHeight;
}
async function sendMsg(){
  const me=state.session.playerName; if(!me){alert('Configure ton nom !');return;}
  const input=$('chatInput'), text=input.value.trim(); if(!text)return;
  input.value='';
  const msg={from:me,text:text,room:currentRoom,ts:Date.now()};
  if(!chatRooms[currentRoom])chatRooms[currentRoom]=[];
  chatRooms[currentRoom].push(msg); renderChatMsgs();
  try{await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({trackerUrl:getTU()},msg))});}catch{}
}
function qMsg(text){
  const me=state.session.playerName; if(!me){alert('Configure ton nom !');return;}
  const msg={from:me,text:text,room:currentRoom,ts:Date.now()};
  if(!chatRooms[currentRoom])chatRooms[currentRoom]=[];
  chatRooms[currentRoom].push(msg); renderChatMsgs();
  try{fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({trackerUrl:getTU()},msg))});}catch{}
}
function addSysChat(text){
  if(!chatRooms[currentRoom])chatRooms[currentRoom]=[];
  chatRooms[currentRoom].push({system:true,text:text,ts:Date.now()});
  renderChatMsgs();
}
async function pollChat(){
  const tu=getTU(); if(!tu)return;
  try{
    const r=await fetch('/api/chat?trackerUrl='+encodeURIComponent(tu)+'&room='+encodeURIComponent(currentRoom)+'&since='+lastChatTs);
    if(!r.ok)return; const d=await r.json();
    if(!Array.isArray(d.messages)||!d.messages.length)return;
    const me=state.session.playerName; let added=false;
    d.messages.forEach(function(m){
      if(m.from===me&&!m.system)return;
      if(!chatRooms[currentRoom])chatRooms[currentRoom]=[];
      const dup=chatRooms[currentRoom].find(function(x){return x.ts===m.ts&&x.from===m.from&&x.text===m.text;});
      if(!dup){chatRooms[currentRoom].push(m);added=true;}
      if(m.ts>lastChatTs)lastChatTs=m.ts;
    });
    if(added){
      renderChatMsgs();
      // Badge if not on chat page
      const chatPage=$('page-chat');
      if(!chatPage||!chatPage.classList.contains('active')){
        unreadChat++; $('chatNavLabel').textContent='💬 '+unreadChat;
      }
    }
  }catch{}
}
chatPollTimer=setInterval(pollChat,3000);

function updateOnlineStrip(sessions){
  const me=state.session.playerName;
  const avC=['av0','av1','av2','av3'];
  const strip=$('onlineStrip');
  const players=[];
  if(me) players.push({playerName:me,idx:0});
  if(sessions){Object.values(sessions).forEach(function(p,i){if(p.playerName!==me)players.push({playerName:p.playerName,idx:i+1});});}
  strip.innerHTML='<span style="font-size:10px;font-weight:900;color:rgba(0,0,0,0.4);flex-shrink:0;">EN LIGNE :</span>'+
    players.map(function(p,i){
      const isMe=p.playerName===me;
      const av=isMe&&state.avatarB64
        ?'<img src="'+state.avatarB64+'" style="width:34px;height:34px;border-radius:50%;border:2px solid #111;object-fit:cover;"/>'
        :'<div class="c-av '+avC[i%4]+'" style="width:34px;height:34px;font-size:12px;">'+p.playerName.slice(0,2).toUpperCase()+'</div>';
      return'<div class="online-user" onclick="startDM(\''+esc(p.playerName)+'\')">'+av+'<span>'+esc(p.playerName)+'</span></div>';
    }).join('');
}
function startDM(player){
  const me=state.session.playerName; if(!me||player===me)return;
  const room='dm_'+[me,player].sort().join('_');
  if(!chatRooms[room])chatRooms[room]=[];
  currentRoom=room;
  const pills=$('roomPills');
  if(![...pills.querySelectorAll('.room-pill')].find(function(p){return p.dataset.room===room;})){
    const pill=document.createElement('div');pill.className='room-pill';pill.dataset.room=room;pill.textContent='DM: '+player;
    pill.addEventListener('click',function(){
      currentRoom=room;document.querySelectorAll('.room-pill').forEach(function(x){x.classList.toggle('active',x.dataset.room===room);});
      $('chatRoomName').textContent='DM: '+player;renderChatMsgs();
    });
    pills.appendChild(pill);
  }
  document.querySelectorAll('.room-pill').forEach(function(x){x.classList.toggle('active',x.dataset.room===room);});
  $('chatRoomName').textContent='DM: '+player;
  if(!chatRooms[room].length)chatRooms[room].push({system:true,text:'Conv privée avec '+player,ts:Date.now()});
  renderChatMsgs(); navTo('chat'); $('chatInput').focus();
}

// ── Boot ──────────────────────────────────────────────────────────────────
if(!chatRooms.lobby.length){
  chatRooms.lobby.push({system:true,text:'Bienvenue sur Archipelago Chat ! :D',ts:Date.now()});
  chatRooms.lobby.push({from:'[ArchiBot]',text:'Configure ta session et colle ton spoiler pour commencer. GG !',ts:Date.now()});
}
schedAR(); syncPri(); renderAll(); renderAvatar(); updateOnlineStrip(); renderChatMsgs();
