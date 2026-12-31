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
  toast('📋 Copied',(label||'Text')+' copied.');}catch(e){toast('Copy failed','Long-press to copy manually.');}}
function maskAddr(a){return a.length>24?a.slice(0,9)+'*******'+a.slice(-14):a;}
function chip(s){return '<span class="chip '+esc(s)+'">'+esc(String(s).toUpperCase())+'</span>';}
function stopTimers(){clearInterval(pollTimer);clearInterval(cdTimer);pollTimer=cdTimer=null;}

/* ---------------- Auth ---------------- */
function authView(mode){
  stopTimers(); mode=mode||'login';
  const ref=new URLSearchParams(location.search).get('ref')||'';
  app.innerHTML=`<div class="auth"><div class="logo">T</div><h1>TRONVEX</h1>
  <div class="sub">SECURE · FAST · GLOBAL</div>
  <div class="tabs"><button id="t-login" class="${mode==='login'?'on':''}">Log in</button>
  <button id="t-signup" class="${mode==='signup'?'on':''}">Sign up</button></div>
  <div id="auth-body"></div>
  <p class="mut center" style="margin-top:18px">USDT wallet · TRC20 · BEP20 · ERC20<br>
  <a href="../">tronvex.site</a></p></div>`;
  $('#t-login').onclick=()=>authView('login');
  $('#t-signup').onclick=()=>authView('signup');
  const b=$('#auth-body');
  if(mode==='forgot'){
    b.innerHTML=`<h3>Reset password</h3><label>Email</label><input id="f-email" type="email">
    <button class="btn" id="f-go">Send reset email</button><div id="f-msg"></div>
    <button class="link" id="f-back">← Back to log in</button>`;
    $('#f-back').onclick=()=>authView('login');
    $('#f-go').onclick=async()=>{const{error}=await sb.auth.resetPasswordForEmail(
      $('#f-email').value.trim(),{redirectTo:location.origin+location.pathname});
      $('#f-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
        :'<p class="ok">✅ Reset email sent. Check your inbox.</p>';};
    return;
  }
  if(mode==='signup'){
    b.innerHTML=`<label>Full name</label><input id="s-name" autocomplete="name">
    <label>Email</label><input id="s-email" type="email" autocomplete="email">
    <label>Password</label><input id="s-pass" type="password" autocomplete="new-password">
    <label>Referral code (optional)</label><input id="s-ref" value="${esc(ref)}">
    <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="s-agree" style="width:auto;margin-top:2px">
    <span>I agree to the Terms of Service and Privacy Policy. Deposits use exact amounts within 19 minutes; withdrawals are processed manually.</span></label>
    <button class="btn" id="s-go">Create account</button><div id="s-msg"></div>`;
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
      else b.innerHTML=`<div class="card" style="margin:0"><h3>📧 Check your email</h3>
        <p class="mut">We sent a confirmation link from noreply@tronvex.site. Tap it, then log in.</p>
        <button class="btn" onclick="location.reload()">Go to log in</button></div>`;
    };
    return;
  }
  b.innerHTML=`<label>Email</label><input id="l-email" type="email" autocomplete="email">
  <label>Password</label><input id="l-pass" type="password" autocomplete="current-password">
  <button class="btn" id="l-go">Log in</button><div id="l-msg"></div>
  <button class="link" id="l-forgot">Forgot password?</button>`;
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
  const tabs=[['home','⌂','Home'],['history','◷','History'],['profile','👤','Profile']];
  if(isAdmin())tabs.push(['admin','🛡','Admin']);
  app.innerHTML=`<div class="page">
  <header><div class="avatar">${esc((profile?.name||'T')[0].toUpperCase())}</div>
    <div class="grow"><b>Hello, ${esc(profile?.name||'User')}</b><br>
    <small>Main wallet · UID ${esc(profile?.uid||'')}</small></div>
    <button class="iconbtn" id="bell">🔔<span class="badge" id="bell-badge" style="display:none"></span></button></header>
  ${profile?.frozen?'<div class="card" style="background:#fdecea">🔒 Your account is temporarily restricted. Please contact TRONVEX Support.</div>':''}
  <div id="view">${inner}</div></div>
  <nav>${tabs.map(t=>`<button data-page="${t[0]}" class="${page===t[0]?'on':''}"><span>${t[1]}</span>${t[2]}</button>`).join('')}</nav>`;
  document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>go(b.dataset.page));
  $('#bell').onclick=()=>go('notifications');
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
  <div class="balance"><small>T TOTAL BALANCE</small>
    <div class="amt">${hideBal?'••••':fmt(profile.balance)} <span>USDT</span>
    <button class="link" id="eye" style="color:#fff">${hideBal?'👁':'🙈'}</button></div>
    ${Number(profile.promo_locked)>0?`<small>🎁 Locked bonus: ${fmt(profile.promo_locked)} USDT (unlocks after first deposit ≥ 5)</small>`:''}
  </div>
  <div class="actions">
    <button data-go="deposit"><span class="ic">↓</span>Deposit</button>
    <button data-go="withdraw"><span class="ic">↑</span>Withdraw</button>
    <button data-go="transfer"><span class="ic">⇄</span>Transfer</button>
    <button data-go="invest"><span class="ic">📈</span>Invest</button>
  </div>
  <div class="grid2">
    <div class="card"><h3>Invested</h3><b style="font-size:22px">${fmt(invested)}</b> USDT
      <p class="mut">${(inv||[]).length} active plan(s)</p></div>
    <div class="card" id="bonus-card" style="cursor:pointer"><h3>🎁 Daily bonus</h3>
      <b style="font-size:20px">Claim</b><p class="mut">7-day streak rewards</p></div>
  </div>
  <h2>Recent activity</h2><div class="card">
  ${(tx||[]).length?tx.map(txRow).join(''):'<p class="mut">No transactions yet. Tap Deposit to start.</p>'}
  </div>`);
  $('#eye').onclick=()=>{hideBal=!hideBal;homeView();};
  document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
  $('#bonus-card').onclick=()=>go('bonus');
}
function txRow(t){
  const names={deposit:'Deposit',withdrawal:'Withdrawal',transfer_in:'Transfer received',
    transfer_out:'Transfer sent',investment:'Investment',investment_payout:'Investment payout',
    bonus:'Daily bonus',referral:'Referral reward',promo:'Promo code',adjustment:'Balance adjustment'};
  return `<div class="row"><div class="grow"><b>${esc(names[t.type]||t.type)}</b><br>
    <small class="mut">${new Date(t.created_at).toLocaleString()} ${t.network?'· '+esc(t.network):''}</small></div>
    <div style="text-align:right"><b style="color:${Number(t.amount)>=0?'var(--grn)':'var(--ink)'}">
    ${Number(t.amount)>=0?'+':''}${fmt(t.amount)}</b><br>${chip(t.status)}</div></div>`;
}

/* ---------------- Deposit ---------------- */
let depNet='BEP20', depOrder=null;
async function depositView(){
  const{data:recent}=await sb.from('deposit_orders').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(6);
  const open=(recent||[]).find(o=>o.status==='pending'&&new Date(o.expires_at)>new Date());
  shell(`<h2>Deposit USDT</h2><div class="card">
    <label>Network</label><div class="net" id="dep-net">
    ${['TRC20','BEP20','ERC20'].map(n=>`<button data-n="${n}" class="${n===depNet?'on':''}">${n}</button>`).join('')}</div>
    <label>Amount (USDT)</label><input id="dep-amt" type="number" min="5" step="any" placeholder="Minimum deposit: 5 USDT">
    <button class="btn" id="dep-go">Continue</button><div id="dep-msg"></div></div>
    <div id="dep-order"></div>
    <h2>Recent deposits</h2><div class="card">
    ${(recent||[]).length?recent.map(o=>`<div class="row"><div class="grow"><b>${trimAmt(o.exact_amount)} USDT</b> ${esc(o.network)}<br>
      <small class="mut">${new Date(o.created_at).toLocaleString()}</small></div>${chip(displayStatus(o))}</div>`).join('')
      :'<p class="mut">No deposits yet.</p>'}</div>`);
  document.querySelectorAll('#dep-net button').forEach(b=>b.onclick=()=>{
    depNet=b.dataset.n;document.querySelectorAll('#dep-net button').forEach(x=>x.classList.toggle('on',x===b));});
  $('#dep-go').onclick=createOrder;
  if(open)showOrder(open);
}
function displayStatus(o){
  if(o.status==='pending'&&new Date(o.expires_at)<=new Date())return 'expired';
  return o.status;
}
async function createOrder(){
  const base=Number($('#dep-amt').value),msg=$('#dep-msg');
  if(!base||base<5){msg.innerHTML='<p class="err">⚠️ Minimum deposit: 5.00 USDT</p>';return;}
  const btn=$('#dep-go');btn.disabled=true;btn.textContent='Creating order…';
  for(let attempt=0;attempt<8;attempt++){
    const suffix=Math.round((0.01+Math.random()*0.0899)*10000)/10000;
    const exact=Math.round((base+suffix)*10000)/10000;
    const{data,error}=await sb.from('deposit_orders').insert({
      user_id:me.id,uid:profile.uid,network:depNet,base_amount:base,exact_amount:exact,
      status:'pending',expires_at:new Date(Date.now()+19*60000).toISOString()})
      .select().single();
    if(!error){btn.disabled=false;btn.textContent='Continue';showOrder(data);
      toast('⏳ Deposit order created','Send exactly '+trimAmt(exact)+' USDT ('+depNet+') within 19 minutes.');
      return;}
    if(error.code!=='23505'){msg.innerHTML='<p class="err">'+esc(error.message)+'</p>';break;}
  }
  btn.disabled=false;btn.textContent='Continue';
}
function showOrder(o){
  depOrder=o;stopTimers();
  const addr=ADDRESSES[o.network],box=$('#dep-order');if(!box)return;
  box.innerHTML=`<div class="card">
    <div class="center"><span class="chip pending" id="ord-chip">PENDING</span>
    <b> Waiting for transfer</b> <span class="chip" id="ord-cd">19:00</span></div>
    <div class="bar"><i id="ord-bar" style="width:100%"></i></div>
    <div class="steps"><b>✓ Order created</b><b>● Pending</b><span>Completed</span></div>
    <p class="mut center">Credited automatically when the exact amount arrives. If time runs out, the order expires.</p>
    <div class="bigamt">${trimAmt(o.exact_amount)} <span style="font-size:16px;color:var(--grn)">USDT</span></div>
    <button class="btn" id="ord-copyamt">📋 Copy amount</button>
    <label>DEPOSIT ADDRESS (${esc(o.network)})</label>
    <div class="addr"><b>${esc(maskAddr(addr).split('*******')[0])}</b>*******<b>${esc(maskAddr(addr).split('*******')[1]||'')}</b>
    <button class="link" id="ord-copyaddr">📋 Copy</button></div>
    <button class="btn btn2" id="ord-qr-btn">Show QR code</button><div id="qr" style="display:none"></div>
    <p class="center" style="color:var(--amber);margin-top:10px">Send only USDT (${esc(o.network)}) — exact amount only.</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <button class="btn btn2" id="ord-check">Check now</button>
    <button class="btn btnred" id="ord-cancel">Cancel order</button></div></div>`;
  $('#ord-copyamt').onclick=()=>copy(trimAmt(o.exact_amount),'Amount');
  $('#ord-copyaddr').onclick=()=>copy(addr,'Address');
  let qrShown=false;
  $('#ord-qr-btn').onclick=()=>{qrShown=!qrShown;const q=$('#qr');
    q.style.display=qrShown?'grid':'none';$('#ord-qr-btn').textContent=qrShown?'Hide QR code':'Show QR code';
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
    if(box)box.innerHTML=`<div class="card center"><div style="font-size:44px">✅</div>
      <h3>Successful deposit</h3><div class="bigamt">+${trimAmt(data.exact_amount)} USDT</div>
      <p class="mut">${esc(data.network)} · Completed<br>Balance: ${fmt(profile.balance)} USDT</p>
      <button class="btn" id="ord-done">Done</button></div>`;
    const d=$('#ord-done');if(d)d.onclick=()=>go('home');
    return;
  }
  if(displayStatus(data)==='expired'){
    stopTimers();
    const box=$('#dep-order');
    if(box)box.innerHTML=`<div class="card center"><div style="font-size:44px">⌛</div>
      <h3>Expired</h3><p class="mut">The 19 minutes ran out. No credit was made.<br>
      If you already sent the funds, contact TRONVEX Support.</p>
      <button class="btn" id="ord-new">New deposit</button></div>`;
    const n=$('#ord-new');if(n)n.onclick=()=>depositView();
    return;
  }
  if(manual)toast('⏳ Still pending','Waiting for the exact amount to arrive.');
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
    ${['TRC20','BEP20','ERC20'].map(n=>`<button data-n="${n}" class="${n===net?'on':''}">${n}</button>`).join('')}</div>
    <label>Withdrawal address</label><input id="w-addr" placeholder="Paste address">
    ${(saved||[]).map(s=>`<button class="link" data-saved="${esc(s.address)}" data-net="${esc(s.network)}">📌 ${esc(s.label||s.network)} ${esc(maskAddr(s.address))}</button>`).join('')}
    <label>Amount (USDT)</label><input id="w-amt" type="number" min="5" step="any">
    <p class="mut">Minimum withdrawal: 5.00 USDT · Daily limit: 1,000.00 USDT · No fee</p>
    <button class="btn" id="w-go">Request withdrawal</button><div id="w-msg"></div></div>`);
  document.querySelectorAll('#w-net button').forEach(b=>b.onclick=()=>{net=b.dataset.n;
    document.querySelectorAll('#w-net button').forEach(x=>x.classList.toggle('on',x===b));});
  document.querySelectorAll('[data-saved]').forEach(b=>b.onclick=()=>{$('#w-addr').value=b.dataset.saved;});
  $('#w-go').onclick=async()=>{
    const amt=Number($('#w-amt').value),addr=$('#w-addr').value.trim();
    if(amt<5){$('#w-msg').innerHTML='<p class="err">⚠️ Minimum withdrawal: 5.00 USDT</p>';return;}
    if(addr.length<20){$('#w-msg').innerHTML='<p class="err">Enter a valid withdrawal address.</p>';return;}
    const{error}=await sb.rpc('request_withdrawal',{p_amount:amt,p_network:net,p_address:addr});
    if(error){$('#w-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('⏳ Withdrawal Processing',amt+' USDT withdrawal is being processed.');go('home');};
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
  const{data:inv}=await sb.from('investments').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(10);
  let plan=PLANS[0];
  shell(`<h2>Invest · 7-day plans</h2><div class="card">
    ${PLANS.map((p,i)=>`<button class="plan ${i===0?'on':''}" data-i="${i}">
      <b>${p.name}</b> · +${p.pct}% in 7 days<br><small class="mut">${p.min}–${p.max} USDT</small></button>`).join('')}
    <label>Amount (USDT)</label><input id="i-amt" type="number" step="any" value="100">
    <div id="i-calc" class="center" style="margin-top:12px"></div>
    <button class="btn" id="i-go">Start investment</button><div id="i-msg"></div>
    <p class="mut" style="margin-top:10px">Principal and profit stay locked until the 7-day term ends. Returns are not guaranteed and carry risk.</p></div>
    <h2>My investments</h2><div class="card">
    ${(inv||[]).length?inv.map(i=>`<div class="row"><div class="grow"><b>${esc(i.plan)}</b> ${fmt(i.amount)} USDT +${i.percent}%<br>
      <small class="mut">Matures ${new Date(i.matures_at).toLocaleDateString()}</small></div>${chip(i.status)}</div>`).join('')
      :'<p class="mut">No investments yet.</p>'}</div>`);
  const calc=()=>{const a=Number($('#i-amt').value)||0,profit=a*plan.pct/100;
    $('#i-calc').innerHTML=`<div class="bigamt">+${fmt(profit)} USDT</div>
    <p class="mut">Total payout ${fmt(a+profit)} USDT after 7 days</p>`;};
  document.querySelectorAll('.plan').forEach(b=>b.onclick=()=>{plan=PLANS[+b.dataset.i];
    document.querySelectorAll('.plan').forEach(x=>x.classList.toggle('on',x===b));calc();});
  $('#i-amt').oninput=calc;calc();
  $('#i-go').onclick=async()=>{
    const{error}=await sb.rpc('invest',{p_plan:plan.name,p_amount:Number($('#i-amt').value)});
    if(error){$('#i-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('📈 Investment started','Your 7-day plan is active.');investView();};
}
async function bonusView(){
  await refreshProfile();
  const amounts=[0.05,0.10,0.15,0.20,0.30,0.40,1.00];
  shell(`<h2>🎁 Daily bonus</h2><div class="card center">
    <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px">
    ${amounts.map((a,i)=>`<div style="background:${(profile.bonus_streak||0)>i?'#dff3ea':'#eef4f1'};border-radius:10px;padding:10px 2px">
      <small>Day ${i+1}</small><br><b>${a}</b></div>`).join('')}</div>
    <p class="mut" style="margin-top:12px">Streak: ${profile.bonus_streak||0} day(s). Bonus unlocks after your first successful deposit of at least 5 USDT.</p>
    <button class="btn" id="b-go">Claim today's bonus</button><div id="b-msg"></div></div>`);
  $('#b-go').onclick=async()=>{
    const{data,error}=await sb.rpc('claim_bonus');
    if(error){$('#b-msg').innerHTML='<p class="err">'+esc(error.message)+'</p>';return;}
    toast('🎁 Daily bonus','+'+data+' USDT credited.');bonusView();};
}

/* ---------------- History / Notifications / Profile / Support ---------------- */
async function historyView(){
  const{data:tx}=await sb.from('transactions').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false}).limit(100);
  shell(`<h2>History</h2><div class="card">
    ${(tx||[]).length?tx.map(txRow).join(''):'<p class="mut">No transactions yet.</p>'}</div>`);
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
  const{data:saved}=await sb.from('saved_addresses').select('*').eq('user_id',me.id);
  const invite=location.origin+location.pathname+'?ref='+encodeURIComponent(profile.referral_code||'');
  shell(`<h2>Profile</h2><div class="card">
    <div class="kv"><span>Name</span><b>${esc(profile.name||'')}</b></div>
    <div class="kv"><span>Email</span><b>${esc(profile.email)}</b></div>
    <div class="kv"><span>User ID</span><b>UID ${esc(profile.uid)}</b></div>
    <button class="btn btn2" id="p-copyuid">📋 Copy UID</button>
    <div class="kv"><span>Balance</span><b>${fmt(profile.balance)} USDT</b></div>
    <div class="kv"><span>Locked bonus</span><b>${fmt(profile.promo_locked)} USDT</b></div></div>
  <div class="card"><h3>🎁 Referral</h3>
    <p class="mut">Earn 3 USDT when your invited friend makes a first deposit of at least 5 USDT.</p>
    <label>Your invite code</label><input readonly value="${esc(profile.referral_code||'')}">
    <button class="btn btn2" id="p-copyref">📋 Copy invite link</button></div>
  <div class="card"><h3>🎟️ Promo code</h3>
    <input id="p-promo" placeholder="Enter promo code">
    <button class="btn btn2" id="p-redeem">Redeem</button><div id="p-msg"></div></div>
  <div class="card"><h3>Saved withdrawal addresses</h3>
    ${(saved||[]).map(s=>`<div class="row"><div class="grow"><b>${esc(s.label||s.network)}</b><br>
      <small class="mut">${esc(s.network)} · ${esc(maskAddr(s.address))}</small></div>
      <button class="link" data-del="${s.id}">Remove</button></div>`).join('')||'<p class="mut">None saved.</p>'}
    <label>Label</label><input id="sa-label" placeholder="My Bybit">
    <label>Network</label><select id="sa-net"><option>TRC20</option><option>BEP20</option><option>ERC20</option></select>
    <label>Address</label><input id="sa-addr">
    <button class="btn btn2" id="sa-add">Save address</button></div>
  <div class="card">
    <button class="btn btn2" id="p-support">🎫 Support center</button>
    <button class="btn btn2" id="p-pass">Change password (email link)</button>
    ${isAdmin()?'<button class="btn" id="p-admin">🛡 Admin Center</button>':''}
    <button class="btn btnred" id="p-logout">Log out</button>
    <p class="mut" style="margin-top:12px">TRONVEX is a ledger service. Never enter a private key or seed phrase here.</p></div>`);
  $('#p-copyuid').onclick=()=>copy(profile.uid,'UID');
  $('#p-copyref').onclick=()=>copy(invite,'Invite link');
  $('#p-redeem').onclick=async()=>{
    const{data,error}=await sb.rpc('redeem_promo',{p_code:$('#p-promo').value.trim()});
    $('#p-msg').innerHTML=error?'<p class="err">'+esc(error.message)+'</p>'
      :'<p class="ok">🎟️ +'+data+' USDT credited.</p>';};
  $('#sa-add').onclick=async()=>{
    const{error}=await sb.from('saved_addresses').insert({user_id:me.id,
      label:$('#sa-label').value,network:$('#sa-net').value,address:$('#sa-addr').value.trim()});
    if(error)toast('⚠️ Error',error.message);else profileView();};
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{
    await sb.from('saved_addresses').delete().eq('id',b.dataset.del);profileView();});
  $('#p-support').onclick=()=>go('support');
  $('#p-pass').onclick=async()=>{
    await sb.auth.resetPasswordForEmail(profile.email,
      {redirectTo:location.origin+location.pathname});
    toast('📧 Email sent','Check your inbox to change your password.');};
  const adm=$('#p-admin');if(adm)adm.onclick=()=>go('admin');
  $('#p-logout').onclick=async()=>{await sb.auth.signOut();me=null;profile=null;authView('login');};
}
async function supportView(){
  const{data:tickets}=await sb.from('support_tickets').select('*').eq('user_id',me.id)
    .order('created_at',{ascending:false});
  shell(`<h2>🎫 Support center</h2><div class="card"><h3>New ticket</h3>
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
    toast('🎫 Ticket sent','TRONVEX Support will reply here.');supportView();};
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
    if(error){toast('⚠️ Error',error.message);return;}
    ticketThread(id,admin);};
}

/* ---------------- Admin ---------------- */
async function adminView(){
  if(!isAdmin()){go('home');return;}
  shell(`<h2>🛡 Admin Center</h2><div id="adm-body"><div class="card">Loading…</div></div>`);
  const[{data:users},{data:wds},{data:deps},{data:tickets}]=await Promise.all([
    sb.rpc('admin_users'),sb.rpc('admin_withdrawals'),
    sb.rpc('admin_deposits'),sb.rpc('admin_tickets')]);
  const pendingW=(wds||[]).filter(w=>w.status==='processing');
  const totalBal=(users||[]).reduce((s,u)=>s+Number(u.balance),0);
  $('#adm-body').innerHTML=`
  <div class="grid2">
    <div class="card"><h3>Users</h3><b style="font-size:24px">${(users||[]).length}</b></div>
    <div class="card"><h3>Total balances</h3><b style="font-size:24px">${fmt(totalBal)}</b> USDT</div>
    <div class="card"><h3>Pending payouts</h3><b style="font-size:24px">${pendingW.length}</b></div>
    <div class="card"><h3>Open tickets</h3><b style="font-size:24px">${(tickets||[]).filter(t=>t.status==='open').length}</b></div>
  </div>
  <div class="card"><h3>💰 Adjust balance</h3>
    <label>Enter User ID or email</label><input id="a-uid" placeholder="VX100002">
    <label>Amount (+ credit / − debit)</label><input id="a-amt" type="number" step="any">
    <label>Reason</label><input id="a-reason">
    <button class="btn" id="a-go">Apply adjustment</button><div id="a-msg"></div></div>
  <div class="card"><h3>🧊 Freeze / Unfreeze</h3>
    <label>Enter User ID or email</label><input id="f-uid" placeholder="VX100002">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <button class="btn btnred" id="f-freeze">Freeze user</button>
    <button class="btn btn2" id="f-unfreeze">Unfreeze</button></div><div id="f-msg"></div></div>
  <div class="card"><h3>Users</h3>
    ${(users||[]).map(u=>`<div class="row"><div class="grow"><b>${esc(u.name||'')}</b> ${u.frozen?'🧊 FROZEN':''}<br>
      <small class="mut">${esc(u.uid)} · ${esc(u.email)}</small></div>
      <b>${fmt(u.balance)} USDT</b></div>`).join('')}</div>
  <div class="card"><h3>Withdrawals (payout queue)</h3>
    ${(wds||[]).length?wds.map(w=>`<div class="row"><div class="grow"><b>${fmt(w.amount)} USDT</b> ${esc(w.network)}<br>
      <small class="mut">${esc(maskAddr(w.address))} · ${new Date(w.created_at).toLocaleString()}</small></div>
      ${chip(w.status)}
      ${w.status==='processing'?`<button class="link" data-pay="${w.id}">Pay</button>
      <button class="link" data-cancelw="${w.id}">Cancel</button>`:''}</div>`).join('')
      :'<p class="mut">No withdrawals.</p>'}</div>
  <div class="card"><h3>Deposits</h3>
    ${(deps||[]).length?deps.slice(0,30).map(d=>`<div class="row"><div class="grow">
      <b>${trimAmt(d.exact_amount)} USDT</b> ${esc(d.network)}<br>
      <small class="mut">${esc(d.uid)} · ${new Date(d.created_at).toLocaleString()}</small></div>
      ${chip(displayStatus(d))}
      ${d.status!=='completed'?`<button class="link" data-credit="${d.id}">Manual credit</button>`:''}</div>`).join('')
      :'<p class="mut">No deposits.</p>'}</div>
  <div class="card"><h3>🎟️ Promo code</h3>
    <label>Code</label><input id="pr-code"><label>Reward (USDT)</label><input id="pr-reward" type="number" step="any">
    <label>Total uses</label><input id="pr-max" type="number" value="100">
    <button class="btn btn2" id="pr-go">Create promo</button><div id="pr-msg"></div></div>
  <div class="card"><h3>📣 Announce</h3>
    <label>Title</label><input id="an-title"><label>Message</label><textarea id="an-body" rows="3"></textarea>
    <button class="btn btn2" id="an-go">Send to all users</button><div id="an-msg"></div></div>
  <div class="card"><h3>🎫 Support inbox</h3>
    ${(tickets||[]).length?tickets.map(t=>`<div class="row"><div class="grow">
      <b>${esc(t.reference||'')} · ${esc(t.subject||'')}</b><br>
      <small class="mut">${new Date(t.created_at).toLocaleString()}</small></div>
      ${chip(t.status)}<button class="link" data-aticket="${t.id}">Open</button></div>`).join('')
      :'<p class="mut">No tickets.</p>'}</div><div id="adm-thread"></div>`;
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
    if(error)toast('⚠️ Error',error.message);else adminView();});
  document.querySelectorAll('[data-cancelw]').forEach(b=>b.onclick=async()=>{
    const reason=prompt('Cancellation reason (user will see it):')||'';
    const{error}=await sb.rpc('admin_cancel_withdrawal',{p_id:b.dataset.cancelw,p_reason:reason});
    if(error)toast('⚠️ Error',error.message);else adminView();});
  document.querySelectorAll('[data-credit]').forEach(b=>b.onclick=async()=>{
    if(!confirm('Only credit if the funds really arrived in Bybit. Continue?'))return;
    const{error}=await sb.rpc('admin_manual_credit',{p_order:b.dataset.credit});
    if(error)toast('⚠️ Error',error.message);else adminView();});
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
    toast('⚠️ Setup needed','Run supabase-setup.sql in Supabase SQL Editor, then log in again.');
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
