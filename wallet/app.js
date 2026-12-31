'use strict';
/* TRONVEX standalone wallet — tronvex.site/wallet
   Supabase Auth + profiles + deposit_orders; Bybit auto-credit Edge Function
   credits deposits server-side. Publishable key only (safe in client). */
const SB_URL='https://qufhwukquejtkcmnuumu.supabase.co';
const SB_KEY='sb_publishable_UL7xkmjv3WDq8tOQvE8ajw_vsJIO_Zm';
const ADDRESSES={TRC20:'TLPVBmQnS6VTV7MwzLzYy7EjUKqsKob7hs',
  BEP20:'0xe4484af8794b0fe2eccf433f7da7ac81935fc4a0',
  ERC20:'0xe4484af8794b0fe2eccf433f7da7ac81935fc4a0'};
const PLANS=[{name:'Starter',pct:4,min:5,max:150},{name:'Growth',pct:6,min:150,max:500},
  {name:'Pro',pct:8,min:500,max:1500},{name:'Elite',pct:12,min:1500,max:5000}];
const sb=window.supabase.createClient(SB_URL,SB_KEY);
const $=s=>document.querySelector(s), app=$('#app');
let me=null, profile=null, page='home', hideBal=false, pollTimer=null, cdTimer=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
const trimAmt=n=>String(Number(n));
const isAdmin=()=>profile&&(profile.is_admin||profile.uid==='VX100001');
function toast(title,body){const t=$('#toast');t.innerHTML='<b>'+esc(title)+'</b>'+esc(body||'');
  t.classList.add('show');setTimeout(()=>t.classList.remove('show'),4200);}
async function copy(txt,label){try{await navigator.clipboard.writeText(txt);
  toast('Copied',(label||'Text')+' copied.');}catch(e){toast('Copy failed','Long-press to copy manually.');}}
function maskAddr(a){return a.length>24?a.slice(0,9)+'*******'+a.slice(-14):a;}
function chip(s){return '<span class="chip '+esc(s)+'">'+esc(String(s).toUpperCase())+'</span>';}
const NET_META={TRC20:{label:'TRC20',sub:'Tron',color:'#eb0029'},BEP20:{label:'BEP20',sub:'BNB Chain',color:'#f0b90b'},ERC20:{label:'ERC20',sub:'Ethereum',color:'#627eea'}};
function netLogo(n,sz){sz=sz||36;
 const bg=n==='TRC20'?'#eb0029':n==='BEP20'?'#14181d':'#627eea';
 const shape=n==='TRC20'
  ?'<path d="M8 9l32 5.5L25 41l-5.2-16.8z" fill="#fff"/><path d="M8 9l11.8 15.2L40 14.5 25 41l-5.2-16.8z" fill="rgba(0,0,0,.14)"/><path d="M19.8 24.2L25 41l-5.2-16.8z" fill="rgba(255,255,255,.55)"/>'
  :n==='BEP20'
  ?'<g fill="#f0b90b"><path d="M24 5l6.5 6.5L24 18l-6.5-6.5z"/><path d="M10.5 18.5L17 24l-6.5 6.5L4 24z"/><path d="M37.5 18.5L44 24l-6.5 6.5L31 24z"/><path d="M24 30l6.5 6.5L24 43l-6.5-6.5z"/><path d="M24 20.2L27.8 24 24 27.8 20.2 24z"/></g>'
  :'<path d="M24 4l11 20.5L24 31 13 24.5z" fill="#fff"/><path d="M24 4v27l11-6.5z" fill="rgba(0,0,0,.18)"/><path d="M13 27.5L24 34l11-6.5L24 44z" fill="rgba(255,255,255,.78)"/><path d="M24 34v10l11-16.5z" fill="rgba(0,0,0,.14)"/>';
 return `<span class="net-logo net-${n.toLowerCase()}" style="background:${bg};width:${sz}px;height:${sz}px" title="${n}" aria-hidden="true"><svg width="${Math.round(sz*0.82)}" height="${Math.round(sz*0.82)}" viewBox="0 0 48 48">${shape}</svg></span>`;}
function netBtn(n,on){return `<button data-n="${n}" class="net-btn ${on?'on':''}">${netLogo(n,40)}<span><b>${n}</b><small>${NET_META[n].sub}</small></span></button>`;}
function legalModal(t,b){const m=document.createElement('div');m.className='modal';
 m.innerHTML=`<div class="sheet"><h3>${t}</h3><p class="mut">${b}</p><button class="btn" id="legal-ok">Done</button></div>`;
 document.body.appendChild(m);m.querySelector('#legal-ok').onclick=()=>m.remove();}
function stopTimers(){clearInterval(pollTimer);clearInterval(cdTimer);pollTimer=cdTimer=null;}
const ICONS={
home:'<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M9 20v-6h6v6"/>',
history:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
profile:'<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
admin:'<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
bell:'<path d="M18 9a6 6 0 10-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10 20a2 2 0 004 0"/>',
moon:'<path d="M20 14A8 8 0 1110 4a6.5 6.5 0 0010 10z"/>',
sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M19 5l-1 1M6 18l-1 1"/>',
eye:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
eyeOff:'<path d="M3 3l18 18"/><path d="M10 6c.6-.2 1.3-.3 2-.3 6.5 0 10 6.3 10 6.3a17 17 0 01-3 3.4M6 7A16 16 0 002 12s3.5 6.3 10 6.3c1.5 0 2.9-.4 4.1-1"/>',
down:'<path d="M12 4v13M6 12l6 6 6-6"/><path d="M5 21h14"/>',
up:'<path d="M12 20V7M6 12l6-6 6 6"/><path d="M5 3h14"/>',
swap:'<path d="M7 8h12M15 4l4 4-4 4"/><path d="M17 16H5M9 12l-4 4 4 4"/>',
chart:'<path d="M4 19V5"/><path d="M4 19h16"/><path d="M7 15l4-5 3 3 5-7"/>',
gift:'<rect x="3" y="8" width="18" height="4"/><path d="M5 12v9h14v-9M12 8v13"/><path d="M12 8a3 3 0 110-6c2 0 3 3 0 6zM12 8a3 3 0 100-6c-2 0-3 3 0 6z"/>',
copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/>',
qr:'<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM21 14v.01M14 21v.01M18 18h3v3h-3z"/>',
users:'<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.8-3.4 3-5 6-5s5.2 1.6 6 5"/><path d="M16 5a3.5 3.5 0 010 7M21 20c-.5-2.4-1.8-4-4-4.7"/>',
wallet:'<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h.01"/>',
alert:'<path d="M12 3L2 20h20z"/><path d="M12 10v4M12 17.5v.01"/>',
support:'<path d="M4 13a8 8 0 0116 0"/><rect x="3" y="13" width="4" height="6" rx="2"/><rect x="17" y="13" width="4" height="6" rx="2"/><path d="M19 19a3 3 0 01-3 3h-3"/>',
mega:'<path d="M3 11v3l4 1 11 5V5L7 10z"/><path d="M7 15v4a2 2 0 004 0v-2"/>',
key:'<circle cx="8" cy="15" r="5"/><path d="M12 11l9-9M17 6l3 3M14 9l2 2"/>',
location:'<path d="M12 21s-7-5.5-7-11a7 7 0 0114 0c0 5.5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
list:'<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
adjust:'<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5c.5-1 4.5-1 5 .5.4 1.2-1 1.8-2.5 2s-2.8.8-2.4 2c.5 1.5 4.6 1.4 5.2-.2"/>',
freeze:'<path d="M12 2v20M4 6l16 12M20 6L4 18M12 2l-2 3M12 2l2 3M12 22l-2-3M12 22l2-3"/>',
gear:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
ticket:'<path d="M3 8a2 2 0 012-2h14a2 2 0 012 2v2a2 2 0 000 4v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-2a2 2 0 000-4z"/><path d="M13 6v2M13 11v2M13 16v2"/>',
overview:'<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
tool:'<path d="M14 7a4 4 0 015-5l-3 3 2 2 3-3a4 4 0 01-5 5L7 18a2 2 0 01-3-3z"/>'};
const icon=(n,sz)=>`<svg class="ic-svg" width="${sz||22}" height="${sz||22}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]||''}</svg>`;
let theme=localStorage.getItem('tronvex-theme')||'light';
function applyTheme(){document.documentElement.dataset.theme=theme;}
function toggleTheme(){theme=theme==='dark'?'light':'dark';localStorage.setItem('tronvex-theme',theme);applyTheme();
 document.querySelectorAll('.theme-btn').forEach(b=>b.innerHTML=icon(theme==='dark'?'sun':'moon',20));}
applyTheme();
let tickerCache=null;
async function loadTicker(){
 const el=document.getElementById('ticker');if(!el)return;
 const render=d=>{el.innerHTML=d.map(x=>`<span class="tick"><b>${x.s}</b> $${x.p} <i class="${x.c>=0?'up':'dn'}">${x.c>=0?'▲':'▼'} ${Math.abs(x.c).toFixed(2)}%</i></span>`).join('');};
 if(tickerCache)render(tickerCache);
 try{const r=await fetch('https://api.kraken.com/0/public/Ticker?pair=USDTUSD,XBTUSD,ETHUSD');
  const j=await r.json();const res=j.result||{};
  const get=(k,s)=>{const v=res[k];if(!v)return null;const p=parseFloat(v.c[0]),o=parseFloat(v.o);
   return{s,p:p.toLocaleString('en-US',{maximumFractionDigits:p<10?4:2}),c:o?(p-o)/o*100:0};};
  const d=[get('USDTZUSD','USDT'),get('XXBTZUSD','BTC'),get('XETHZUSD','ETH')].filter(Boolean);
  // BNB/TRX not on Kraken USD pairs everywhere: static fallback labels appended
  d.push({s:'BNB',p:'—',c:0},{s:'TRX',p:'—',c:0});
  if(d.length>2){tickerCache=d;render(d);}
 }catch(e){if(!tickerCache)render([{s:'USDT',p:'1.00',c:0},{s:'BTC',p:'—',c:0},{s:'ETH',p:'—',c:0},{s:'BNB',p:'—',c:0},{s:'TRX',p:'—',c:0}]);}
}

/* ---------------- Auth ---------------- */
function authView(mode){
  stopTimers(); mode=mode||'login';
  const ref=new URLSearchParams(location.search).get('ref')||'';
  app.innerHTML=`<div class="auth"><div class="auth-inner">
  <button class="iconbtn theme-btn" id="theme-btn" aria-label="Toggle theme">${icon(theme==='dark'?'sun':'moon',20)}</button>
  <div class="brand"><div class="logo">T</div><h1>TRONVEX</h1>
  <div class="sub">SECURE · FAST · GLOBAL</div></div>
  <div class="card auth-card">
  <div class="tabs"><button id="t-login" class="${mode==='login'?'on':''}">Log in</button>
  <button id="t-signup" class="${mode==='signup'?'on':''}">Sign up</button></div>
  <div id="auth-body"></div></div>
  <p class="mut center auth-foot">USDT wallet · TRC20 · BEP20 · ERC20<br>
  <a class="site-link" href="../">tronvex.site</a> · <button class="link" id="terms-link">Terms</button> · <button class="link" id="privacy-link">Privacy</button></p></div></div>`;
  $('#theme-btn').onclick=toggleTheme;
  const legal=(t,b)=>{const m=document.createElement('div');m.className='modal';
    m.innerHTML=`<div class="sheet"><h3>${t}</h3><p class="mut">${b}</p><button class="btn" id="legal-ok">Done</button></div>`;
    document.body.appendChild(m);m.querySelector('#legal-ok').onclick=()=>m.remove();};
  $('#terms-link').onclick=()=>legal('Terms of Service','Deposits use exact amounts within 19 minutes and credit automatically when the exact amount arrives. Minimum deposit 5 USDT, no deposit or withdrawal fees. Withdrawals are processed manually. Investment, bonus, referral and promo rewards carry risk and are not guaranteed. Never enter a private key or seed phrase.');
  $('#privacy-link').onclick=()=>legal('Privacy Policy','TRONVEX stores your account email, User ID, balances and transaction history to operate your wallet. We do not sell your personal data.');
  $('#t-login').onclick=()=>authView('login');
  $('#t-signup').onclick=()=>authView('signup');
  const b=$('#auth-body');
  const wirePw=()=>b.querySelectorAll('.pw-eye').forEach(btn=>{btn.innerHTML=icon('eye',20);
    btn.onclick=()=>{const inp=document.getElementById(btn.dataset.pw);const show=inp.type==='password';
      inp.type=show?'text':'password';btn.innerHTML=icon(show?'eyeOff':'eye',20);
      btn.setAttribute('aria-label',show?'Hide password':'Show password');inp.focus();};});
  if(mode==='forgot'){
    b.innerHTML=`<h3>Reset password</h3><label>Email</label><input id="f-email" type="email" placeholder="you@example.com" autocomplete="email">
    <button class="btn" id="f-go">Send reset email</button><div id="f-msg"></div>
    <button class="link" id="f-back">← Back to log in</button>`;
    wirePw();
    $('#f-back').onclick=()=>authView('login');
    $('#f-go').onclick=async()=>{const{error}=await sb.auth.resetPasswordForEmail(
      $('#f-email').value.trim(),{redirectTo:location.origin+location.pathname});
      $('#f-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
        :'<p class="ok">✅ Reset email sent. Check your inbox.</p>';};
    return;
  }
  if(mode==='signup'){
    b.innerHTML=`<label>Full name</label><input id="s-name" placeholder="Your full name" autocomplete="name">
    <label>Email</label><input id="s-email" type="email" placeholder="you@example.com" autocomplete="email">
    <label>Password</label><div class="pw-wrap"><input id="s-pass" type="password" placeholder="Create a password" autocomplete="new-password"><button type="button" class="pw-eye" data-pw="s-pass" aria-label="Show password"></button></div>
    <label>Referral code (optional)</label><input id="s-ref" placeholder="VX100001" value="${esc(ref)}">
    <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="s-agree" style="width:auto;margin-top:2px">
    <span>I agree to the Terms of Service and Privacy Policy. Deposits use exact amounts within 19 minutes; withdrawals are processed manually.</span></label>
    <button class="btn" id="s-go">Create account</button><div id="s-msg"></div>`;
    wirePw();
    $('#s-go').onclick=async()=>{
      if(!$('#s-agree').checked){$('#s-msg').innerHTML='<p class="err">Please accept the Terms to continue.</p>';return;}
      const btn=$('#s-go');btn.disabled=true;btn.textContent='Creating…';
      const{data,error}=await sb.auth.signUp({email:$('#s-email').value.trim(),
        password:$('#s-pass').value,
        options:{data:{name:$('#s-name').value.trim(),ref:$('#s-ref').value.trim()},
          emailRedirectTo:location.origin+location.pathname}});
      btn.disabled=false;btn.textContent='Create account';
      if(error){$('#s-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
      if(data.session){boot();}
      else b.innerHTML=`<div class="card" style="margin:0"><h3>Check your email</h3>
        <p class="mut">We sent a confirmation link from noreply@tronvex.site. Tap it, then log in.</p>
        <button class="btn" onclick="location.reload()">Go to log in</button></div>`;
    };
    return;
  }
  b.innerHTML=`<label>Email</label><input id="l-email" type="email" placeholder="you@example.com" autocomplete="email">
  <label>Password</label><div class="pw-wrap"><input id="l-pass" type="password" placeholder="Enter your password" autocomplete="current-password"><button type="button" class="pw-eye" data-pw="l-pass" aria-label="Show password"></button></div>
  <button class="btn" id="l-go">Log in</button><div id="l-msg"></div>
  <button class="link" id="l-forgot">Forgot password?</button>`;
  wirePw();
  $('#l-forgot').onclick=()=>authView('forgot');
  const go=async()=>{const btn=$('#l-go');btn.disabled=true;btn.textContent='Logging in…';
    const{error}=await sb.auth.signInWithPassword({email:$('#l-email').value.trim(),password:$('#l-pass').value});
    if(error){btn.disabled=false;btn.textContent='Log in';
      $('#l-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    boot();};
  $('#l-go').onclick=go;
  $('#l-pass').onkeydown=e=>{if(e.key==='Enter')go();};
}

/* ---------------- Shell ---------------- */
async function loadProfile(){
  const{data}=await sb.from('profiles').select('*').eq('id',me.id).maybeSingle();
  if(data){profile=data;return;}
  const meta=me.user_metadata||{};
  const{data:created,error}=await sb.rpc('ensure_profile',
    {p_name:meta.name||null,p_ref:meta.ref||null});
  if(!error&&created)profile=Array.isArray(created)?created[0]:created;
}
async function refreshProfile(){
  const{data}=await sb.from('profiles').select('*').eq('id',me.id).maybeSingle();
  if(data)profile=data;
}
function shell(inner){
  const tabs=[['home','home','Home'],['history','history','History'],['profile','profile','Profile']];
  if(isAdmin())tabs.push(['admin','admin','Admin']);
  app.innerHTML=`<div class="page">
  <header><div class="logo logo-sm">T</div><div class="avatar">${esc((profile?.name||'T')[0].toUpperCase())}</div>
    <div class="grow"><b>Hello, ${esc(profile?.name||'User')}</b>
    <small>Main wallet · UID ${esc(profile?.uid||'')}</small></div>
    <button class="iconbtn" id="bell" aria-label="Notifications">${icon('bell',20)}<span class="badge" id="bell-badge" style="display:none"></span></button>
    <button class="iconbtn theme-btn" id="theme-btn" aria-label="Toggle theme">${icon(theme==='dark'?'sun':'moon',20)}</button></header>
  ${profile?.frozen?'<div class="card" style="background:#fdecea">Your account is temporarily restricted. Please contact TRONVEX Support.</div>':''}
  <div id="view">${inner}</div></div>
  <nav>${tabs.map(t=>`<button data-page="${t[0]}" class="${page===t[0]?'on':''}"><span class="nav-ic">${icon(t[1],21)}</span>${t[2]}</button>`).join('')}</nav>`;
  document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>go(b.dataset.page));
  $('#bell').onclick=()=>go('notifications');
  const tb=$('#theme-btn');if(tb)tb.onclick=toggleTheme;
  updateBadge();
}
async function updateBadge(){
  const{count}=await sb.from('notifications').select('*',{count:'exact',head:true})
    .eq('user_id',me.id).eq('is_read',false);
  const el=$('#bell-badge');if(el&&count){el.textContent=count;el.style.display='grid';}
}
function go(p){page=p;stopTimers();({home:homeView,history:historyView,profile:profileView,
  admin:adminView,notifications:notifView,deposit:depositView,withdraw:withdrawView,
  transfer:transferView,invest:investView,bonus:bonusView,support:supportView}[p]||homeView)();}

/* ---------------- Home ---------------- */
async function homeView(){
  await sb.rpc('settle_investments').then(()=>{},()=>{});
  await refreshProfile();
  const[{data:tx},{data:inv}]=await Promise.all([
    sb.from('transactions').select('*').eq('user_id',me.id).order('created_at',{ascending:false}).limit(5),
    sb.from('investments').select('*').eq('user_id',me.id).eq('status','active')]);
  const invested=(inv||[]).reduce((s,i)=>s+Number(i.amount),0);
  shell(`
  <div class="balance"><small><span class="bal-t">T</span> TOTAL BALANCE</small>
    <button class="eye-btn" id="eye" aria-label="Show or hide balance">${icon(hideBal?'eyeOff':'eye',20)}</button>
    <div class="amt">${hideBal?'••••':fmt(profile.balance)} <span>USDT</span></div>
    ${Number(profile.promo_locked)>0?`<small class="bal-locked">Locked bonus: ${fmt(profile.promo_locked)} USDT (unlocks after first deposit of 5+)</small>`:''}
  </div>
  <div class="actions">
    <button data-go="deposit"><span class="ic ic-fill">${icon('down',23)}</span>Deposit</button>
    <button data-go="withdraw"><span class="ic">${icon('up',23)}</span>Withdraw</button>
    <button data-go="transfer"><span class="ic">${icon('swap',23)}</span>Transfer</button>
    <button data-go="invest"><span class="ic">${icon('chart',23)}</span>Invest</button>
  </div>
  <div class="ticker" id="ticker"><span class="tick"><b>USDT</b> $1.00</span><span class="tick"><b>BTC</b> —</span><span class="tick"><b>ETH</b> —</span><span class="tick"><b>BNB</b> —</span><span class="tick"><b>TRX</b> —</span></div>
  <div class="grid2">
    <div class="card mini-card" id="invested-card"><div class="mini-top"><span class="mini-ic">${icon('chart',20)}</span><span class="chev">›</span></div>
      <h3>Invested</h3><b class="mini-amt">${fmt(invested)}</b> <span class="mut">USDT</span>
      <p class="mut">${(inv||[]).length} active plan(s)${invested?' · +'+fmt((inv||[]).reduce((s,i)=>s+Number(i.amount)*Number(i.percent||0)/100/7,0))+' USDT/day':''}</p></div>
    <div class="card mini-card" id="bonus-card"><div class="mini-top"><span class="mini-ic gift-ic">${icon('gift',20)}</span><span class="chev">›</span></div>
      <h3>Daily bonus</h3><b class="mini-amt">Ready to claim</b>
      <p class="mut">${profile.bonus_streak||0}-day streak · 7-day rewards</p></div>
  </div>
  <div class="sec-head"><h2>Recent activity</h2><button class="view-all" id="view-all">View all ›</button></div>
  <div class="card">
  ${(tx||[]).length?tx.map(txRow).join(''):'<p class="mut">No transactions yet. Tap Deposit to start.</p>'}
  </div>`);
  loadTicker();wireTxRows();
  $('#view-all').onclick=()=>go('history');
  const icard=$('#invested-card');if(icard)icard.onclick=()=>go('invest');
  $('#eye').onclick=()=>{hideBal=!hideBal;homeView();};
  document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
  $('#bonus-card').onclick=()=>go('bonus');
}
const TX_NAMES={deposit:'Deposit',withdrawal:'Withdrawal',transfer_in:'Transfer received',
 transfer_out:'Transfer sent',investment:'Investment',investment_payout:'Investment payout',
 bonus:'Daily bonus',referral:'Referral reward',promo:'Promo code',adjustment:'Balance adjustment'};
let txCache={};
function txRow(t){txCache[t.id]=t;const pos=Number(t.amount)>=0;
 return `<button class="row tx-row" data-tx="${t.id}" aria-label="View receipt">
 ${t.network?netLogo(t.network,40):`<span class="tx-ic ${pos?'pos':'neg'}">${icon(pos?'down':'up',19)}</span>`}
 <span class="grow tx-main"><b>${esc(TX_NAMES[t.type]||t.type)}</b>
 <small class="mut">${new Date(t.created_at).toLocaleString()}${t.network?' · '+esc(t.network):''}</small></span>
 <span class="tx-right"><b class="${pos?'amt-pos':'amt-neg'}">${pos?'+':'−'}${fmt(Math.abs(t.amount))}</b>
 ${chip(t.status||'completed')}</span><span class="chev tx-chev">›</span></button>`;}
function wireTxRows(root){(root||document).querySelectorAll('[data-tx]').forEach(b=>b.onclick=()=>receipt(txCache[b.dataset.tx]));}
function receipt(t){if(!t)return;const pos=Number(t.amount)>=0;
 const ref=t.reference||('TX-'+String(t.id).slice(0,8).toUpperCase());
 const lines=['TRONVEX Receipt',TX_NAMES[t.type]||t.type,(pos?'+':'-')+fmt(Math.abs(t.amount))+' USDT','Status: '+t.status,'Reference: '+ref,'UID: '+(profile?.uid||''),'Date: '+new Date(t.created_at).toLocaleString(),t.network?'Network: '+t.network:'',t.txid?'TxID: '+t.txid:'','Total: '+fmt(Math.abs(t.amount))+' USDT'].filter(Boolean).join('\n');
 const m=document.createElement('div');m.className='modal modal-center';
 m.innerHTML=`<div class="sheet receipt">
 <div class="rc-head"><div class="logo logo-sm">T</div><div class="grow"><b>TRONVEX</b><small>${esc(TX_NAMES[t.type]||t.type)}</small></div>${chip(t.status||'completed')}</div>
 <div class="rc-amt ${pos?'amt-pos':'amt-neg'}">${pos?'+':'−'}${fmt(Math.abs(t.amount))} <span>USDT</span></div>
 <div class="rc-rows">
 <div class="kv"><span>Reference</span><b>${esc(ref)}</b></div>
 <div class="kv"><span>UID</span><b>${esc(profile?.uid||'')}</b></div>
 <div class="kv"><span>Date</span><b>${new Date(t.created_at).toLocaleString()}</b></div>
 ${t.network?`<div class="kv"><span>Network</span><b class="rc-net">${netLogo(t.network,24)} ${esc(t.network)}</b></div>`:''}
 ${t.txid?`<div class="kv"><span>TxID</span><b class="mono-sm">${esc(maskAddr(t.txid))}</b></div>`:''}
 <div class="kv rc-total"><span>Total</span><b>${fmt(Math.abs(t.amount))} USDT</b></div></div>
 <div class="rc-btns"><button class="btn btn2" id="rc-copy">Copy receipt</button>
 <button class="btn btn2" id="rc-dl">Download</button></div>
 <button class="btn" id="rc-done">Done</button></div>`;
 document.body.appendChild(m);
 m.onclick=e=>{if(e.target===m)m.remove();};
 m.querySelector('#rc-copy').onclick=()=>copy(lines,'Receipt');
 m.querySelector('#rc-dl').onclick=()=>{const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([lines],{type:'text/plain'}));a.download=ref+'.txt';a.click();};
 m.querySelector('#rc-done').onclick=()=>m.remove();}

/* ---------------- Deposit ---------------- */
let depNet='BEP20', depOrder=null;
async function depositView(){
  const{data:recent}=await sb.from('deposit_orders').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(6);
  const open=(recent||[]).find(o=>o.status==='pending'&&new Date(o.expires_at)>new Date());
  shell(`<h2>Deposit</h2>${open?'<div id="dep-order"></div>':`<div class="card">
    <label>Network</label><div class="net" id="dep-net">
    ${['TRC20','BEP20','ERC20'].map(n=>netBtn(n,n===depNet)).join('')}</div>
    <label>Amount (USDT)</label><input id="dep-amt" type="number" min="5" step="any" placeholder="Minimum deposit: 5 USDT">
    <div class="chips">${[5,10,20,50,100].map(a=>`<button data-amt="${a}">${a}</button>`).join('')}</div><button class="btn" id="dep-go">Continue</button><div id="dep-msg"></div></div>
    <div id="dep-order"></div>`}
    <h2>Recent deposits</h2><div class="card">
    ${(recent||[]).length?recent.map(o=>`<div class="row dep-row">${netLogo(o.network,38)}<div class="grow"> <b>${trimAmt(o.exact_amount)} USDT</b> ${esc(o.network)}<br>
      <small class="mut">${new Date(o.created_at).toLocaleString()}</small></div>${chip(displayStatus(o))}</div>`).join('')
      :'<p class="mut">No deposits yet.</p>'}</div>`);
  if(open){showOrder(open);return;}
  document.querySelectorAll('#dep-net button').forEach(b=>b.onclick=()=>{
    depNet=b.dataset.n;document.querySelectorAll('#dep-net button').forEach(x=>x.classList.toggle('on',x===b));});
  document.querySelectorAll('[data-amt]').forEach(b=>b.onclick=()=>{$('#dep-amt').value=b.dataset.amt;});
  $('#dep-go').onclick=createOrder;
}
function displayStatus(o){
  if(o.status==='pending'&&new Date(o.expires_at)<=new Date())return 'expired';
  return o.status;
}
async function createOrder(){
  const base=Number($('#dep-amt').value),msg=$('#dep-msg');
  if(!base||base<5){msg.innerHTML='<p class="err">Minimum deposit: 5.00 USDT</p>';return;}
  const btn=$('#dep-go');btn.disabled=true;btn.textContent='Creating order…';
  for(let attempt=0;attempt<8;attempt++){
    const suffix=Math.round((0.01+Math.random()*0.0899)*10000)/10000;
    const exact=Math.round((base+suffix)*10000)/10000;
    const{data,error}=await sb.from('deposit_orders').insert({
      user_id:me.id,uid:profile.uid,network:depNet,base_amount:base,exact_amount:exact,
      status:'pending',expires_at:new Date(Date.now()+19*60000).toISOString()})
      .select().single();
    if(!error){btn.disabled=false;btn.textContent='Continue';
      toast('Deposit order created','Send exactly '+trimAmt(exact)+' USDT ('+depNet+') within 19 minutes.');
      depositView();return;}
    if(error.code!=='23505'){msg.innerHTML='<p class="err">'+esc(error.message)+'</p>';break;}
  }
  btn.disabled=false;btn.textContent='Continue';
}
function showOrder(o){
  depOrder=o;stopTimers();
  const addr=ADDRESSES[o.network],box=$('#dep-order');if(!box)return;
  const masked=maskAddr(addr),mParts=masked.split('*******');
  box.innerHTML=`<div class="card ord-card">
    <div class="ord-top">${netLogo(o.network,46)}<div class="grow"><small class="mut">Send exactly · ${esc(o.network)} (${esc(NET_META[o.network].sub)})</small>
    <div class="ord-amt">${trimAmt(o.exact_amount)} <span>USDT</span></div></div></div>
    <button class="btn ord-copyamt" id="ord-copyamt">${icon('copy',18)} Copy amount</button>
    <div class="ord-status"><span class="dot"></span><span class="chip pending" id="ord-chip">PENDING</span>
    <b>Waiting for transfer</b><span class="chip ord-cd" id="ord-cd">19:00</span></div>
    <div class="bar"><i id="ord-bar" style="width:100%"></i></div>
    <div class="steps"><b>✓ Order created</b><i></i><b class="step-pend">● Pending</b><i></i><span>Completed</span></div>
    <p class="mut center ord-note">Credited automatically when the exact amount arrives. If time runs out, the order expires.</p>
    <label class="ord-label">DEPOSIT ADDRESS</label>
    <div class="addr"><span class="addr-masked"><b>${esc(mParts[0])}</b>*******<b>${esc(mParts[1]||'')}</b></span>
    <button class="addr-copy" id="ord-copyaddr" aria-label="Copy full address">${icon('copy',19)}</button></div>
    <button class="btn btn2 ord-qr" id="ord-qr-btn">${icon('qr',19)} Show QR code</button><div id="qr" style="display:none"></div>
    <p class="ord-warn">Send only USDT (${esc(o.network)}) — exact amount only.</p>
    <div class="ord-btns"><button class="btn btn2" id="ord-check">Check now</button>
    <button class="btn btnred" id="ord-cancel">Cancel order</button></div></div>`;
  $('#ord-copyamt').onclick=()=>copy(trimAmt(o.exact_amount),'Amount');
  $('#ord-copyaddr').onclick=()=>copy(addr,'Address');
  let qrShown=false;
  $('#ord-qr-btn').onclick=()=>{qrShown=!qrShown;const q=$('#qr');
    q.style.display=qrShown?'grid':'none';$('#ord-qr-btn').innerHTML=icon('qr',19)+(qrShown?' Hide QR code':' Show QR code');
    if(qrShown&&!q.innerHTML&&window.QRCode)new QRCode(q,{text:addr,width:190,height:190});};
  $('#ord-check').onclick=()=>pollOrder(true);
  $('#ord-cancel').onclick=async()=>{
    await sb.from('deposit_orders').update({status:'expired'}).eq('id',o.id);
    stopTimers();toast('Order cancelled','The deposit order was cancelled.');depositView();};
  const tick=()=>{const left=new Date(o.expires_at)-new Date();
    const cd=$('#ord-cd');if(!cd){stopTimers();return;}
    if(left<=0){cd.textContent='00:00';pollOrder(false);return;}
    const s=Math.floor(left/1000);
    cd.textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
    $('#ord-bar').style.width=Math.max(0,left/(19*60000)*100)+'%';};
  tick();cdTimer=setInterval(tick,1000);
  pollTimer=setInterval(()=>pollOrder(false),5000);
}
async function pollOrder(manual){
  if(!depOrder)return;
  const{data}=await sb.from('deposit_orders').select('*').eq('id',depOrder.id).maybeSingle();
  if(!data)return;
  if(data.status==='completed'){
    stopTimers();await refreshProfile();
    toast('✅ Successful deposit','+'+trimAmt(data.exact_amount)+' USDT has been credited to your balance.');
    const box=$('#dep-order');
    if(box)box.innerHTML=`<div class="card center"><div class="success-ic">✅</div>
      <h3>Successful deposit</h3><div class="bigamt">+${trimAmt(data.exact_amount)} USDT</div>
      <p class="mut">${esc(data.network)} · Completed<br>Balance: ${fmt(profile.balance)} USDT</p>
      <button class="btn" id="ord-done">Done</button></div>`;
    const d=$('#ord-done');if(d)d.onclick=()=>go('home');
    return;
  }
  if(displayStatus(data)==='expired'){
    stopTimers();
    const box=$('#dep-order');
    if(box)box.innerHTML=`<div class="card center"><div class="success-ic expired-ic">◷</div>
      <h3>Expired</h3><p class="mut">The 19 minutes ran out. No credit was made.<br>
      If you already sent the funds, contact TRONVEX Support.</p>
      <button class="btn" id="ord-new">New deposit</button></div>`;
    const n=$('#ord-new');if(n)n.onclick=()=>depositView();
    return;
  }
  if(manual)toast('Still pending','Waiting for the exact amount to arrive.');
}

/* ---------------- Withdraw / Transfer / Invest / Bonus ---------------- */
async function withdrawView(){
  await refreshProfile();
  const{data:saved}=await sb.from('saved_addresses').select('*').eq('user_id',me.id);
  let net='TRC20';
  shell(`<h2>Withdraw USDT</h2><div class="card">
    <div class="kv"><span>Balance</span><b>${fmt(profile.balance)} USDT</b></div>
    <div class="kv"><span>Locked bonus</span><b>${fmt(profile.promo_locked)} USDT</b></div>
    <label>Network</label><div class="net" id="w-net">
    ${['TRC20','BEP20','ERC20'].map(n=>netBtn(n,n===net)).join('')}</div>
    <label>Withdrawal address</label><input id="w-addr" placeholder="Paste address">
    ${(saved||[]).map(s=>`<button class="link" data-saved="${esc(s.address)}" data-net="${esc(s.network)}">${esc(s.label||s.network)} ${esc(maskAddr(s.address))}</button>`).join('')}
    <label>Amount (USDT)</label><input id="w-amt" type="number" min="5" step="any">
    <div class="chips">${[25,50,75,100].map(p=>`<button data-pct="${p}">${p}%</button>`).join('')}</div><p class="mut">Minimum withdrawal: 5.00 USDT · Daily limit: 1,000.00 USDT · No fee</p><div class="kv"><span>Balance after</span><b id="w-after">${fmt(profile.balance)} USDT</b></div>
    <button class="btn" id="w-go">Request withdrawal</button><div id="w-msg"></div></div>`);
  document.querySelectorAll('#w-net button').forEach(b=>b.onclick=()=>{net=b.dataset.n;
    document.querySelectorAll('#w-net button').forEach(x=>x.classList.toggle('on',x===b));});
  const updAfter=()=>{const a=Number($('#w-amt').value)||0;$('#w-after').textContent=fmt(Math.max(0,Number(profile.balance)-a))+' USDT';};
  $('#w-amt').oninput=updAfter;
  document.querySelectorAll('[data-pct]').forEach(b=>b.onclick=()=>{$('#w-amt').value=(Number(profile.balance)*+b.dataset.pct/100).toFixed(2);updAfter();});
  document.querySelectorAll('[data-saved]').forEach(b=>b.onclick=()=>{$('#w-addr').value=b.dataset.saved;net=b.dataset.net;document.querySelectorAll('#w-net button').forEach(x=>x.classList.toggle('on',x.dataset.n===net));});
  $('#w-go').onclick=async()=>{
    const amt=Number($('#w-amt').value),addr=$('#w-addr').value.trim();
    if(amt<5){$('#w-msg').innerHTML='<p class="err">Minimum withdrawal: 5.00 USDT</p>';return;}
    if(addr.length<20){$('#w-msg').innerHTML='<p class="err">Enter a valid withdrawal address.</p>';return;}
    const{error}=await sb.rpc('request_withdrawal',{p_amount:amt,p_network:net,p_address:addr});
    if(error){$('#w-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('Withdrawal Processing',amt+' USDT withdrawal is being processed.');go('home');};
}
function transferView(){
  shell(`<h2>Transfer by UID</h2><div class="card">
    <label>Recipient User ID</label><input id="t-uid" placeholder="VX100002">
    <button class="btn btn2" id="t-lookup">Check recipient</button><div id="t-who"></div>
    <label>Amount (USDT, min 1)</label><input id="t-amt" type="number" min="1" step="any">
    <button class="btn" id="t-go">Send transfer</button><div id="t-msg"></div></div>`);
  $('#t-lookup').onclick=async()=>{
    const{data}=await sb.rpc('lookup_uid',{p_uid:$('#t-uid').value.trim()});
    const r=Array.isArray(data)?data[0]:data;
    $('#t-who').innerHTML=r?'<p class="ok">Recipient: '+esc(r.masked_name)+' · '+esc(r.uid)+'</p>'
      :'<p class="err">User not found — check the User ID and try again.</p>';};
  $('#t-go').onclick=async()=>{
    const{error}=await sb.rpc('transfer_by_uid',
      {p_uid:$('#t-uid').value.trim(),p_amount:Number($('#t-amt').value)});
    if(error){$('#t-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('✅ Transfer sent','Transfer completed instantly.');go('home');};
}
async function investView(){
  await sb.rpc('settle_investments').then(()=>{},()=>{});
  await refreshProfile();
  const{data:inv}=await sb.from('investments').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(20);
  const list=inv||[], active=list.filter(i=>i.status==='active');
  const invested=active.reduce((s,i)=>s+Number(i.amount||0),0);
  const dailyTotal=active.reduce((s,i)=>s+Number(i.amount||0)*Number(i.percent||0)/100/7,0);
  const available=Math.max(0,Number(profile.balance||0)-invested);
  let plan=PLANS[0], shownProfit=0, animId=null;
  const dayMs=864e5, now=Date.now();
  const invCard=i=>{
    const amt=Number(i.amount||0), pct=Number(i.percent||0), profit=amt*pct/100;
    const start=new Date(i.created_at).getTime(), end=new Date(i.matures_at).getTime();
    const span=Math.max(dayMs,end-start), elapsed=Math.min(span,Math.max(0,now-start));
    const days=Math.min(7,Math.floor(elapsed/dayMs)), pctDone=Math.round(elapsed/span*100);
    const accrued=i.status==='completed'?profit:profit*days/7;
    const claimed=Number(i.claimed_profit||0);
    const claimable=i.status==='active'?Math.max(0,accrued-claimed):0;
    return `<div class="inv-item">
      <div class="inv-item-top"><div><b>${esc(i.plan||'Plan')}</b> <span class="inv-pct">+${pct}% · 7 days</span>
      <small class="mut">${fmt(amt)} USDT · Payout ${fmt(amt+profit)} USDT</small></div>${chip(i.status)}</div>
      <div class="inv-bar"><i style="width:${i.status==='completed'?100:pctDone}%"></i></div>
      <div class="inv-meta"><span>Day ${i.status==='completed'?7:days} of 7 · ${i.status==='completed'?100:pctDone}%</span>
      <span>${i.status==='completed'?'Completed':'Matures '+new Date(end).toLocaleDateString()}</span></div>
      <div class="inv-nums"><div><small>Daily profit</small><b>+${fmt(profit/7)}</b></div>
      <div><small>Accrued</small><b>+${fmt(accrued)}</b></div>
      <div><small>Claimed</small><b>${fmt(claimed)}</b></div></div>
      ${i.status==='active'?`<button class="btn btn2 inv-claim" data-claim="${esc(i.id)}" ${claimable<0.000001?'disabled':''}>
        ${claimable>=0.000001?'Claim daily profit · +'+fmt(claimable)+' USDT':'Daily profit claimed · next tomorrow'}</button>`:''}
    </div>`;};
  shell(`<h2>Invest</h2>
  <div class="inv-summary">
    <div><small>Available</small><b>${fmt(available)} <span>USDT</span></b></div>
    <div><small>Invested</small><b>${fmt(invested)} <span>USDT</span></b></div>
    <div><small>Daily profit</small><b class="inv-green">+${fmt(dailyTotal)} <span>USDT</span></b></div>
  </div>
  <div class="card inv-card">
    <div class="inv-plans">${PLANS.map((p,i)=>`<button class="plan ${i===0?'on':''}" data-i="${i}" aria-pressed="${i===0}">
      <span class="plan-check">✓</span><b>${p.name}</b><span class="plan-pct">+${p.pct}%</span>
      <small>7 days · ${p.min.toLocaleString()}–${p.max.toLocaleString()} USDT</small></button>`).join('')}</div>
    <label>Amount (USDT)</label>
    <input id="i-amt" type="number" step="any" value="100" inputmode="decimal">
    <input id="i-slider" class="inv-slider" type="range" min="5" max="150" step="1" value="100" aria-label="Investment amount">
    <div class="inv-range"><span id="i-min">5 USDT</span><span id="i-max">150 USDT</span></div>
    <div class="chips" id="i-chips"></div>
    <div class="inv-hero">
      <small id="i-hero-label">STARTER · +4% IN 7 DAYS</small>
      <div class="inv-hero-amt">+<span id="i-profit">0.00</span> <span>USDT</span></div>
      <div class="inv-hero-grid">
        <div><small>Daily profit</small><b id="i-daily">+0.00 USDT</b></div>
        <div><small>Total payout</small><b id="i-payout">0.00 USDT</b></div>
        <div><small>End date</small><b id="i-end"></b></div>
      </div>
    </div>
    <button class="btn" id="i-go">Start investment</button><div id="i-msg"></div>
    <p class="mut inv-note">Principal stays locked until the 7-day term ends. Daily profit can be claimed as it accrues. Returns are not guaranteed and carry risk.</p>
  </div>
  <h2>My investments</h2><div class="card">
    ${list.length?list.map(invCard).join(''):'<p class="mut">No investments yet. Choose a plan above to start.</p>'}
  </div>`);
  const amtEl=$('#i-amt'), slider=$('#i-slider');
  const chipVals=()=>[...new Set([plan.min,Math.round(plan.min+(plan.max-plan.min)*.25),
    Math.round(plan.min+(plan.max-plan.min)*.5),Math.round(plan.min+(plan.max-plan.min)*.75),plan.max])];
  const renderChips=()=>{$('#i-chips').innerHTML=chipVals().map(a=>
    `<button data-iamt="${a}" class="${Number(amtEl.value)===a?'on':''}">${a.toLocaleString()}</button>`).join('');
    document.querySelectorAll('[data-iamt]').forEach(b=>b.onclick=()=>{amtEl.value=b.dataset.iamt;calc();});};
  const calc=()=>{
    const a=Number(amtEl.value)||0, profit=a*plan.pct/100;
    slider.min=plan.min;slider.max=plan.max;slider.step=plan.max>500?10:1;
    slider.value=Math.min(plan.max,Math.max(plan.min,a||plan.min));
    slider.style.setProperty('--fill',((slider.value-plan.min)/(plan.max-plan.min)*100)+'%');
    $('#i-min').textContent=plan.min.toLocaleString()+' USDT';
    $('#i-max').textContent=plan.max.toLocaleString()+' USDT';
    $('#i-hero-label').textContent=(plan.name+' · +'+plan.pct+'% in 7 days').toUpperCase();
    $('#i-daily').textContent='+'+fmt(profit/7)+' USDT';
    $('#i-payout').textContent=fmt(a+profit)+' USDT';
    $('#i-end').textContent=new Date(Date.now()+7*dayMs).toLocaleDateString();
    cancelAnimationFrame(animId);
    const from=shownProfit,t0=performance.now();
    const tick=t=>{const k=Math.min(1,(t-t0)/450),e=1-Math.pow(1-k,3);
      shownProfit=from+(profit-from)*e;$('#i-profit').textContent=fmt(shownProfit);
      if(k<1)animId=requestAnimationFrame(tick);};
    animId=requestAnimationFrame(tick);
    const valid=a>=plan.min&&a<=plan.max&&a<=available;
    $('#i-go').disabled=!valid;
    $('#i-msg').innerHTML=a>available?'<p class="err">Insufficient available balance.</p>'
      :(a<plan.min||a>plan.max)?`<p class="err">Amount must be ${plan.min.toLocaleString()}–${plan.max.toLocaleString()} USDT for ${plan.name}.</p>`:'';
    renderChips();
  };
  document.querySelectorAll('.plan').forEach(b=>b.onclick=()=>{
    plan=PLANS[+b.dataset.i];
    document.querySelectorAll('.plan').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b);});
    let a=Number(amtEl.value)||plan.min;
    amtEl.value=Math.min(plan.max,Math.max(plan.min,a));
    calc();});
  amtEl.oninput=calc;
  slider.oninput=()=>{amtEl.value=slider.value;calc();};
  calc();
  $('#i-go').onclick=async()=>{
    const btn=$('#i-go');btn.disabled=true;btn.textContent='Starting…';
    const{error}=await sb.rpc('invest',{p_plan:plan.name,p_amount:Number(amtEl.value)});
    if(error){$('#i-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';
      btn.disabled=false;btn.textContent='Start investment';return;}
    toast('Investment started','Your 7-day '+plan.name+' plan is active.');investView();};
  document.querySelectorAll('[data-claim]').forEach(b=>b.onclick=async()=>{
    b.disabled=true;const old=b.textContent;b.textContent='Claiming…';
    const{data,error}=await sb.rpc('claim_investment_profit',{p_id:b.dataset.claim});
    if(error){toast('Daily claim',error.message);b.disabled=false;b.textContent=old;return;}
    toast('✅ Daily profit claimed','+'+fmt(data)+' USDT credited to your balance.');investView();});
}
async function bonusView(){
  await refreshProfile();
  const amounts=[0.05,0.10,0.15,0.20,0.30,0.40,1.00];
  shell(`<h2>Daily bonus</h2><div class="card center">
    <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px">
    ${amounts.map((a,i)=>`<div style="background:${(profile.bonus_streak||0)>i?'#dff3ea':'#eef4f1'};border-radius:10px;padding:10px 2px">
      <small>Day ${i+1}</small><br><b>${a}</b></div>`).join('')}</div>
    <p class="mut" style="margin-top:12px">Streak: ${profile.bonus_streak||0} day(s). Bonus unlocks after your first successful deposit of at least 5 USDT.</p>
    <button class="btn" id="b-go">Claim today's bonus</button><div id="b-msg"></div></div>`);
  $('#b-go').onclick=async()=>{
    const{data,error}=await sb.rpc('claim_bonus');
    if(error){$('#b-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('Daily bonus','+'+data+' USDT credited.');bonusView();};
}

/* ---------------- History / Notifications / Profile / Support ---------------- */
async function historyView(){
  const{data:tx}=await sb.from('transactions').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(100);
  shell(`<div class="sec-head"><h2>History</h2><button class="view-all" id="h-export">Statement CSV</button></div><div class="card">
    ${(tx||[]).length?tx.map(txRow).join(''):'<p class="mut">No transactions yet.</p>'}</div>`);
  wireTxRows();
  $('#h-export').onclick=()=>{const csv='date,type,amount,network,status,reference\n'+(tx||[]).map(t=>[t.created_at,t.type,t.amount,t.network||'',t.status,t.reference||''].join(',')).join('\n');
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='tronvex-statement.csv';a.click();};
}
async function notifView(){
  const{data}=await sb.from('notifications').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(50);
  shell(`<h2>Notifications</h2><div class="card">
    ${(data||[]).length?data.map(n=>`<div class="row" style="${n.is_read?'':'background:#f2faf6'}">
      <div class="grow"><b>${esc(n.title)}</b><br><span class="mut">${esc(n.body||'')}</span><br>
      <small class="mut">${new Date(n.created_at).toLocaleString()}</small></div></div>`).join('')
      :'<p class="mut">No notifications.</p>'}</div>`);
  await sb.from('notifications').update({is_read:true}).eq('user_id',me.id).eq('is_read',false);
  updateBadge();
}
async function profileView(){
  await refreshProfile();
  const[{data:saved},{data:tx},{data:inv}]=await Promise.all([
    sb.from('saved_addresses').select('*').eq('user_id',me.id),
    sb.from('transactions').select('*').eq('user_id',me.id),
    sb.from('investments').select('*').eq('user_id',me.id).eq('status','active')]);
  const invite=location.origin+location.pathname+'?ref='+encodeURIComponent(profile.referral_code||'');
  const dep=(tx||[]).filter(t=>t.type==='deposit'&&t.status==='completed').reduce((s,t)=>s+Number(t.amount),0);
  const wd=(tx||[]).filter(t=>t.type==='withdrawal'&&t.status==='completed').reduce((s,t)=>s+Math.abs(Number(t.amount)),0);
  const invested=(inv||[]).reduce((s,i)=>s+Number(i.amount),0);
  const since=profile.created_at?new Date(profile.created_at).toLocaleDateString():'';
  shell(`<h2>Profile</h2>
  <div class="card profile-head"><div class="avatar avatar-lg">${esc((profile.name||'T')[0].toUpperCase())}</div>
    <div class="grow"><b style="font-size:18px">${esc(profile.name||'User')}</b>
    <small class="mut" style="display:block">UID ${esc(profile.uid)}${since?' · Member since '+since:''}</small></div>
    <button class="link" id="p-copyuid">Copy UID</button></div>
  <div class="card menu-card">
    <button class="menu-row" data-scroll="overview"><span class="menu-ic">${icon('overview',19)}</span><span class="grow">Account overview<small>Balance, available, locked</small></span><span class="chev">›</span></button>
    <button class="menu-row" data-scroll="referral"><span class="menu-ic">${icon('users',19)}</span><span class="grow">Referral invite<small>Earn 3 USDT per friend</small></span><span class="chev">›</span></button>
    <button class="menu-row" data-scroll="promo"><span class="menu-ic">${icon('ticket',19)}</span><span class="grow">Promo code<small>Redeem a reward code</small></span><span class="chev">›</span></button>
    <button class="menu-row" data-scroll="saved"><span class="menu-ic">${icon('location',19)}</span><span class="grow">Saved addresses<small>Withdrawal addresses</small></span><span class="chev">›</span></button>
    <button class="menu-row" data-scroll="security"><span class="menu-ic">${icon('key',19)}</span><span class="grow">Security<small>Password and devices</small></span><span class="chev">›</span></button>
    <button class="menu-row" id="p-support-row"><span class="menu-ic">${icon('support',19)}</span><span class="grow">Support center<small>Tickets and help</small></span><span class="chev">›</span></button>
    <button class="menu-row" id="p-terms"><span class="menu-ic">${icon('list',19)}</span><span class="grow">Terms of Service<small>Rules and risks</small></span><span class="chev">›</span></button>
    <button class="menu-row" id="p-privacy"><span class="menu-ic">${icon('admin',19)}</span><span class="grow">Privacy Policy<small>Your data</small></span><span class="chev">›</span></button>
    ${isAdmin()?`<button class="menu-row" id="p-admin"><span class="menu-ic">${icon('admin',19)}</span><span class="grow">Admin Center<small>Owner only</small></span><span class="chev">›</span></button>`:''}
    <button class="menu-row menu-danger" id="p-logout"><span class="menu-ic">${icon('up',19)}</span><span class="grow">Log out<small>Sign out of this device</small></span><span class="chev">›</span></button>
  </div>
  <div class="card" id="sec-overview"><h3>Account overview</h3>
    <div class="kv"><span>Balance</span><b>${fmt(profile.balance)} USDT</b></div>
    <div class="kv"><span>Available</span><b>${fmt(profile.balance)} USDT</b></div>
    <div class="kv"><span>Locked bonus</span><b>${fmt(profile.promo_locked)} USDT</b></div>
    <div class="kv"><span>Invested</span><b>${fmt(invested)} USDT</b></div>
    <div class="kv"><span>Total deposited</span><b>${fmt(dep)} USDT</b></div>
    <div class="kv"><span>Total withdrawn</span><b>${fmt(wd)} USDT</b></div></div>
  <div class="card"><h3>Personal info</h3>
    <label>Full name</label><input id="p-name" value="${esc(profile.name||'')}">
    <label>Email</label><input readonly value="${esc(profile.email)}">
    <button class="btn btn2" id="p-save">Save name</button><div id="p-save-msg"></div>
    <div class="kv" style="margin-top:8px"><span>Theme</span>
    <button class="link" id="p-theme">${theme==='dark'?'Dark':'Light'} — tap to switch</button></div></div>
  <div class="card" id="sec-referral"><h3>Referral</h3>
    <p class="mut">Earn 3 USDT when your invited friend makes a first deposit of at least 5 USDT.</p>
    <label>Your invite code</label><input readonly value="${esc(profile.referral_code||'')}">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <button class="btn btn2" id="p-copyref">Copy invite link</button>
    <button class="btn btn2" id="p-share">Share invite</button></div></div>
  <div class="card" data-sec="promo" id="sec-promo"><h3>Promo code</h3>
    <input id="p-promo" placeholder="Enter promo code">
    <button class="btn btn2" id="p-redeem">Redeem</button><div id="p-msg"></div></div>
  <div class="card" id="sec-saved"><h3>Saved withdrawal addresses</h3>
    ${(saved||[]).map(s=>`<div class="row">${netLogo(s.network,36)}<div class="grow"><b>${esc(s.label||s.network)}</b><br>
      <small class="mut">${esc(s.network)} · ${esc(maskAddr(s.address))}</small></div>
      <button class="link" data-del="${s.id}">Remove</button></div>`).join('')||'<p class="mut">None saved.</p>'}
    <label>Label</label><input id="sa-label" placeholder="My Bybit">
    <label>Network</label><select id="sa-net"><option>TRC20</option><option>BEP20</option><option>ERC20</option></select>
    <label>Address</label><input id="sa-addr">
    <button class="btn btn2" id="sa-add">Save address</button></div>
  <div class="card" id="sec-security"><h3>Security</h3>
    <label>New password</label><div class="pw-wrap"><input id="p-newpass" type="password" placeholder="New password">
    <button type="button" class="pw-eye" data-pw="p-newpass" aria-label="Show password"></button></div>
    <button class="btn btn2" id="p-changepass">Change password</button><div id="p-pass-msg"></div>
    <button class="btn btn2" id="p-pass">Change password (email link)</button>
    <div class="kv" style="margin-top:10px"><span>Current session</span><b>${esc(navigator.userAgent.includes('Android')?'Android':'This device')}</b></div>
    <p class="mut">Login history is kept by Supabase Auth for your account.</p>
    <button class="btn btn2" id="p-logout-others">Log out other devices</button></div>
  <p class="mut center" style="margin:4px 18px 16px">TRONVEX is a ledger service. Never enter a private key or seed phrase here.</p>`);
  document.querySelectorAll('.pw-eye').forEach(btn=>{btn.innerHTML=icon('eye',20);
    btn.onclick=()=>{const inp=document.getElementById(btn.dataset.pw);const show=inp.type==='password';
      inp.type=show?'text':'password';btn.innerHTML=icon(show?'eyeOff':'eye',20);};});
  $('#p-copyuid').onclick=()=>copy(profile.uid,'UID');
  document.querySelectorAll('[data-scroll]').forEach(b=>b.onclick=()=>{
    const el=document.getElementById('sec-'+b.dataset.scroll);
    if(el)el.scrollIntoView({behavior:'smooth',block:'start'});});
  $('#p-support-row').onclick=()=>go('support');
  $('#p-save').onclick=async()=>{const name=$('#p-name').value.trim();if(!name)return;
    const{error}=await sb.from('profiles').update({name}).eq('id',me.id);
    $('#p-save-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>':'<p class="ok">Saved.</p>';
    if(!error){profile.name=name;}};
  $('#p-theme').onclick=()=>{toggleTheme();profileView();};
  $('#p-copyref').onclick=()=>copy(invite,'Invite link');
  $('#p-share').onclick=async()=>{const text='Join TRONVEX with my invite code '+(profile.referral_code||'')+': '+invite;
    if(navigator.share){try{await navigator.share({title:'TRONVEX',text});}catch(e){}}
    else copy(text,'Invite');};
  $('#p-redeem').onclick=async()=>{
    const{data,error}=await sb.rpc('redeem_promo',{p_code:$('#p-promo').value.trim()});
    $('#p-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
      :'<p class="ok">+'+data+' USDT credited.</p>';};
  $('#sa-add').onclick=async()=>{
    const addr=$('#sa-addr').value.trim(),net=$('#sa-net').value;
    const valid=net==='TRC20'?/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr):/^0x[0-9a-fA-F]{40}$/.test(addr);
    if(!valid){toast('Invalid address','Enter a valid '+net+' address.');return;}
    const{error}=await sb.from('saved_addresses').insert({user_id:me.id,
      label:$('#sa-label').value,network:net,address:addr});
    if(error)toast('Error',error.message);else{toast('Saved','Valid '+net+' address saved.');profileView();}};
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{
    await sb.from('saved_addresses').delete().eq('id',b.dataset.del);profileView();});
  $('#p-terms').onclick=()=>legalModal('Terms of Service','Deposits use exact amounts within 19 minutes and credit automatically when the exact amount arrives. Minimum deposit 5 USDT, no deposit or withdrawal fees. Withdrawals are processed manually. Investment, bonus, referral and promo rewards carry risk and are not guaranteed. Never enter a private key or seed phrase.');
  $('#p-privacy').onclick=()=>legalModal('Privacy Policy','TRONVEX stores your account email, User ID, balances and transaction history to operate your wallet. We do not sell your personal data.');
  $('#p-changepass').onclick=async()=>{const pw=$('#p-newpass').value;
    if(pw.length<6){$('#p-pass-msg').innerHTML='<p class="err">Password must be at least 6 characters.</p>';return;}
    const{error}=await sb.auth.updateUser({password:pw});
    $('#p-pass-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>':'<p class="ok">Password changed.</p>';};
  $('#p-pass').onclick=async()=>{
    await sb.auth.resetPasswordForEmail(profile.email,{redirectTo:location.origin+location.pathname});
    toast('Email sent','Check your inbox to change your password.');};
  $('#p-logout-others').onclick=async()=>{
    const{error}=await sb.auth.signOut({scope:'others'});
    toast(error?'Error':'Done',error?error.message:'Other devices logged out.');};
  const adm=$('#p-admin');if(adm)adm.onclick=()=>go('admin');
  $('#p-logout').onclick=async()=>{await sb.auth.signOut();me=null;profile=null;authView('login');};
}
async function supportView(){
  const{data:tickets}=await sb.from('support_tickets').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false});
  shell(`<h2>Support center</h2><div class="card"><h3>New ticket</h3>
    <label>Category</label><select id="su-cat"><option>Deposit</option><option>Withdrawal</option>
    <option>Account</option><option>Other</option></select>
    <label>Subject</label><input id="su-sub">
    <label>Message</label><textarea id="su-body" rows="4"></textarea>
    <button class="btn" id="su-go">Send ticket</button><div id="su-msg"></div></div>
    <h2>My tickets</h2><div class="card">
    ${(tickets||[]).length?tickets.map(t=>`<div class="row"><div class="grow">
      <b>${esc(t.reference||'')} · ${esc(t.subject||'')}</b><br>
      <small class="mut">${esc(t.category||'')} · ${new Date(t.created_at).toLocaleString()}</small></div>
      ${chip(t.status)}<button class="link" data-ticket="${t.id}">Open</button></div>`).join('')
      :'<p class="mut">No tickets yet.</p>'}</div><div id="su-thread"></div>`);
  $('#su-go').onclick=async()=>{
    const{error}=await sb.rpc('create_ticket',{p_category:$('#su-cat').value,
      p_subject:$('#su-sub').value,p_body:$('#su-body').value});
    if(error){$('#su-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('Ticket sent','TRONVEX Support will reply here.');supportView();};
  document.querySelectorAll('[data-ticket]').forEach(b=>b.onclick=()=>ticketThread(b.dataset.ticket,false));
}
async function ticketThread(id,admin){
  const{data:msgs}=await sb.from('support_messages').select('*').eq('ticket_id',id)
    .order('created_at');
  const host=admin?$('#adm-thread'):$('#su-thread');if(!host)return;
  host.innerHTML=`<div class="card"><h3>Ticket thread</h3>
    ${(msgs||[]).map(m=>`<div class="row"><div class="grow">
      <b>${m.sender==='support'?'TRONVEX Support':'You'}</b><br>${esc(m.body)}<br>
      <small class="mut">${new Date(m.created_at).toLocaleString()}</small></div></div>`).join('')}
    <label>Reply</label><textarea id="th-body" rows="3"></textarea>
    <button class="btn" id="th-go">Send reply</button></div>`;
  host.scrollIntoView({behavior:'smooth'});
  $('#th-go').onclick=async()=>{
    const{error}=await sb.rpc('reply_ticket',{p_ticket:id,p_body:$('#th-body').value});
    if(error){toast('Error',error.message);return;}
    ticketThread(id,admin);};
}

/* ---------------- Admin ---------------- */
async function adminView(){
  if(!isAdmin()){go('home');return;}
  shell(`<h2>Admin Center</h2><div id="adm-menu"></div><div id="adm-body"><div class="card">Loading…</div></div>`);
  const[{data:users},{data:wds},{data:deps},{data:tickets}]=await Promise.all([
    sb.rpc('admin_users'),sb.rpc('admin_withdrawals'),
    sb.rpc('admin_deposits'),sb.rpc('admin_tickets')]);
  const pendingW=(wds||[]).filter(w=>w.status==='processing');
  const totalBal=(users||[]).reduce((s,u)=>s+Number(u.balance),0);
  $('#adm-body').innerHTML=`
  <div class="grid2" data-sec="overview">
    <div class="card"><h3>Users</h3><b style="font-size:24px">${(users||[]).length}</b></div>
    <div class="card"><h3>Total balances</h3><b style="font-size:24px">${fmt(totalBal)}</b> USDT</div>
    <div class="card"><h3>Pending payouts</h3><b style="font-size:24px">${pendingW.length}</b></div>
    <div class="card"><h3>Open tickets</h3><b style="font-size:24px">${(tickets||[]).filter(t=>t.status==='open').length}</b></div>
  </div>
  <div class="card" data-sec="adjust"><h3>Adjust balance</h3>
    <label>Enter User ID or email</label><input id="a-uid" placeholder="VX100002">
    <label>Amount (+ credit / − debit)</label><input id="a-amt" type="number" step="any">
    <label>Reason</label><input id="a-reason">
    <button class="btn" id="a-go">Apply adjustment</button><div id="a-msg"></div></div>
  <div class="card" data-sec="freeze"><h3>Freeze / Unfreeze</h3>
    <label>Enter User ID or email</label><input id="f-uid" placeholder="VX100002">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <button class="btn btnred" id="f-freeze">Freeze user</button>
    <button class="btn btn2" id="f-unfreeze">Unfreeze</button></div><div id="f-msg"></div></div>
  <div class="card" data-sec="users"><h3>Users</h3><input id="adm-user-q" placeholder="Search UID, name or email" style="margin-bottom:8px"><div id="adm-user-list">
    ${(users||[]).map(u=>`<div class="row"><div class="grow"><b>${esc(u.name||'')}</b> ${u.frozen?'FROZEN':''}<br>
      <small class="mut">${esc(u.uid)} · ${esc(u.email)}</small></div>
      <b>${fmt(u.balance)} USDT</b></div>`).join('')}</div></div>
  <div class="card" data-sec="withdrawals"><h3>Withdrawals (payout queue)</h3>
    ${(wds||[]).length?wds.map(w=>`<div class="row"><div class="grow">${netLogo(w.network,34)} <b>${fmt(w.amount)} USDT</b> ${esc(w.network)}<br>
      <small class="mut">${esc(maskAddr(w.address))} · ${new Date(w.created_at).toLocaleString()}</small></div>
      ${chip(w.status)}
      ${w.status==='processing'?`<button class="link" data-pay="${w.id}">Pay</button>
      <button class="link" data-cancelw="${w.id}">Cancel</button>`:''}</div>`).join('')
      :'<p class="mut">No withdrawals.</p>'}</div>
  <div class="card" data-sec="deposits"><h3>Deposits</h3>
    ${(deps||[]).length?deps.slice(0,30).map(d=>`<div class="row"><div class="grow">
      ${netLogo(d.network,34)} <b>${trimAmt(d.exact_amount)} USDT</b> ${esc(d.network)}<br>
      <small class="mut">${esc(d.uid)} · ${new Date(d.created_at).toLocaleString()}</small></div>
      ${chip(displayStatus(d))}
      ${d.status!=='completed'?`<button class="link" data-credit="${d.id}">Manual credit</button>`:''}</div>`).join('')
      :'<p class="mut">No deposits.</p>'}</div>
  <div class="card" data-sec="promo"><h3>Promo code</h3>
    <label>Code</label><input id="pr-code"><label>Reward (USDT)</label><input id="pr-reward" type="number" step="any">
    <label>Total uses</label><input id="pr-max" type="number" value="100">
    <button class="btn btn2" id="pr-go">Create promo</button><div id="pr-msg"></div></div>
  <div class="card" data-sec="announce"><h3>Announce</h3>
    <label>Title</label><input id="an-title"><label>Message</label><textarea id="an-body" rows="3"></textarea>
    <button class="btn btn2" id="an-go">Send to all users</button><div id="an-msg"></div></div>
  <div class="card" data-sec="support"><h3>Support inbox</h3>
    ${(tickets||[]).length?tickets.map(t=>`<div class="row"><div class="grow">
      <b>${esc(t.reference||'')} · ${esc(t.subject||'')}</b><br>
      <small class="mut">${new Date(t.created_at).toLocaleString()}</small></div>
      ${chip(t.status)}<button class="link" data-aticket="${t.id}">Open</button></div>`).join('')
      :'<p class="mut">No tickets.</p>'}</div><div id="adm-thread"></div>`;

  // extra sections + menu grid (one section at a time)
  const expiredDeps=(deps||[]).filter(d=>displayStatus(d)==='expired');
  $('#adm-body').insertAdjacentHTML('beforeend',`
  <div class="card" data-sec="issues"><h3>Issues</h3>
    <div class="kv"><span>Pending payouts</span><b>${pendingW.length}</b></div>
    <div class="kv"><span>Open support tickets</span><b>${(tickets||[]).filter(t=>t.status==='open').length}</b></div>
    <div class="kv"><span>Expired deposits (review)</span><b>${expiredDeps.length}</b></div>
    <p class="mut">Late or wrong-amount deposits: credit manually from Deposits only after confirming arrival in Bybit.</p></div>
  <div class="card" data-sec="resets"><h3>Resets</h3>
    <p class="mut">Password resets are sent by email from noreply@tronvex.site (Forgot password). No manual codes needed.</p></div>
  <div class="card" data-sec="addresses"><h3>Official deposit addresses</h3>
    ${Object.entries(ADDRESSES).map(([n,a])=>`<div class="kv"><span>${netLogo(n,28)} ${n}</span><b>${esc(maskAddr(a))}</b></div>`).join('')}
    <p class="mut">Shown to every depositor for the selected network.</p></div>
  <div class="card" data-sec="audit"><h3>Audit log</h3><div id="adm-audit"><p class="mut">Loading…</p></div></div>
  <div class="card" data-sec="settings"><h3>Settings</h3>
    <div class="kv"><span>Minimum deposit</span><b>5 USDT</b></div>
    <div class="kv"><span>Minimum withdrawal</span><b>5 USDT</b></div>
    <div class="kv"><span>Daily withdrawal limit</span><b>1,000 USDT</b></div>
    <div class="kv"><span>Referral reward</span><b>3 USDT</b></div>
    <div class="kv"><span>Networks</span><b>${netLogo('TRC20',20)} TRC20 · ${netLogo('BEP20',20)} BEP20 · ${netLogo('ERC20',20)} ERC20 on</b></div><p class="mut">Plan percentages: Starter 4% · Growth 6% · Pro 8% · Elite 12% (7 days).</p></div>
  <div class="card maint-card" data-sec="overview"><h3>Maintenance mode</h3>
    <p class="mut">Pause deposits, withdrawals, transfers, invest and bonus for normal users.</p>
    <button class="btn btn2" id="maint-btn">Maintenance: OFF</button></div>
  <button class="freeze-open" data-sec="overview" id="freeze-open">${icon('freeze',20)} Freeze users — Open ›</button>`);
  sb.from('admin_audit').select('*').order('created_at',{ascending:false}).limit(30)
    .then(({data})=>{const el=$('#adm-audit');if(el)el.innerHTML=(data||[]).length
      ?data.map(a=>`<div class="row"><div class="grow"><b>${esc(a.action)}</b><br><small class="mut">${esc(a.detail||'')} · ${new Date(a.created_at).toLocaleString()}</small></div></div>`).join('')
      :'<p class="mut">No audit entries yet.</p>';},()=>{});
  const MENU=[['overview','overview','Overview'],['users','users','Users'],['deposits','down','Deposits'],
   ['withdrawals','up','Withdrawals'],['issues','alert','Issues'],['support','support','Support'],
   ['announce','mega','Announce'],['resets','key','Resets'],['addresses','location','Addresses'],
   ['audit','list','Audit log'],['adjust','adjust','Adjust'],['freeze','freeze','Freeze'],
   ['settings','gear','Settings'],['promo','ticket','Promo']];
  const badges={withdrawals:pendingW.length,support:(tickets||[]).filter(t=>t.status==='open').length,
   issues:pendingW.length+expiredDeps.length};
  $('#adm-menu').innerHTML='<div class="adm-grid">'+MENU.map(m=>
   `<button data-sec-btn="${m[0]}">${icon(m[1],22)}<span>${m[2]}</span>${badges[m[0]]?`<i class="adm-badge">${badges[m[0]]}</i>`:''}</button>`).join('')+'</div>';
  let maintOn=false;
  const showSec=sec=>{document.querySelectorAll('#adm-body [data-sec]').forEach(el=>{
     el.style.display=el.dataset.sec===sec?'':'none';});
   document.querySelectorAll('[data-sec-btn]').forEach(b=>b.classList.toggle('on',b.dataset.secBtn===sec));
   const th=$('#adm-thread');if(th&&sec!=='support')th.innerHTML='';};
  document.querySelectorAll('[data-sec-btn]').forEach(b=>b.onclick=()=>showSec(b.dataset.secBtn));
  showSec('overview');
  const uq=$('#adm-user-q');if(uq)uq.oninput=()=>{const q=uq.value.toLowerCase();
    document.querySelectorAll('#adm-user-list .row').forEach(r=>r.style.display=r.textContent.toLowerCase().includes(q)?'':'none');};
  const fo=$('#freeze-open');if(fo)fo.onclick=()=>showSec('freeze');
  const mb=$('#maint-btn');if(mb)mb.onclick=async()=>{maintOn=!maintOn;
    mb.textContent='Maintenance: '+(maintOn?'ON':'OFF');
    const{error}=await sb.from('app_settings').upsert({key:'maintenance',value:maintOn?'on':'off'});
    toast(error?'Maintenance':'Maintenance '+(maintOn?'ON':'OFF'),
      error?'Saved locally only — app_settings update failed.':'Users '+(maintOn?'are paused.':'can use the wallet again.'));};

  $('#a-go').onclick=async()=>{
    const{data,error}=await sb.rpc('admin_adjust',{p_uid:$('#a-uid').value.trim(),
      p_amount:Number($('#a-amt').value),p_reason:$('#a-reason').value});
    $('#a-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
      :'<p class="ok">✅ Done. New balance: '+fmt(data)+' USDT</p>';};
  const freeze=async(flag)=>{
    const{error}=await sb.rpc('admin_freeze',{p_uid:$('#f-uid').value.trim(),
      p_frozen:flag,p_reason:null});
    $('#f-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
      :'<p class="ok">✅ '+(flag?'User frozen.':'User unfrozen.')+'</p>';};
  $('#f-freeze').onclick=()=>freeze(true);
  $('#f-unfreeze').onclick=()=>freeze(false);
  document.querySelectorAll('[data-pay]').forEach(b=>b.onclick=async()=>{
    const txid=prompt('Pay externally first, then enter the payout TxID:');
    if(!txid)return;
    const{error}=await sb.rpc('admin_complete_withdrawal',{p_id:b.dataset.pay,p_txid:txid});
    if(error)toast('Error',error.message);else adminView();});
  document.querySelectorAll('[data-cancelw]').forEach(b=>b.onclick=async()=>{
    const reason=prompt('Cancellation reason (user will see it):')||'';
    const{error}=await sb.rpc('admin_cancel_withdrawal',{p_id:b.dataset.cancelw,p_reason:reason});
    if(error)toast('Error',error.message);else adminView();});
  document.querySelectorAll('[data-credit]').forEach(b=>b.onclick=async()=>{
    if(!confirm('Only credit if the funds really arrived in Bybit. Continue?'))return;
    const{error}=await sb.rpc('admin_manual_credit',{p_order:b.dataset.credit});
    if(error)toast('Error',error.message);else adminView();});
  $('#pr-go').onclick=async()=>{
    const{error}=await sb.rpc('admin_create_promo',{p_code:$('#pr-code').value,
      p_reward:Number($('#pr-reward').value),p_max:Number($('#pr-max').value),p_expires:null});
    $('#pr-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>':'<p class="ok">✅ Promo created.</p>';};
  $('#an-go').onclick=async()=>{
    const{data,error}=await sb.rpc('admin_announce',
      {p_title:$('#an-title').value,p_body:$('#an-body').value});
    $('#an-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
      :'<p class="ok">✅ Sent to '+data+' users.</p>';};
  document.querySelectorAll('[data-aticket]').forEach(b=>b.onclick=()=>ticketThread(b.dataset.aticket,true));
}

/* ---------------- Boot ---------------- */
async function boot(){
  const{data:{session}}=await sb.auth.getSession();
  if(!session){authView('login');return;}
  me=session.user;
  await loadProfile();
  if(!profile){authView('login');
    toast('Setup needed','Run supabase-setup.sql in Supabase SQL Editor, then log in again.');
    return;}
  go('home');
}
sb.auth.onAuthStateChange((event,session)=>{
  if(event==='PASSWORD_RECOVERY'){
    const pw=prompt('Enter your new password:');
    if(pw)sb.auth.updateUser({password:pw}).then(()=>toast('✅ Password changed',''));
  }
});
boot();
