'use strict';
{
const $=id=>document.getElementById(id);
const DAYS=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const KIND={buy:'شراء',sell:'بيع'};
const fmt=n=>Math.round(+n||0).toLocaleString('en-US');
const toEn=s=>String(s).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const parse=s=>{const v=toEn(s).replace(/[^\d.]/g,'');return v?Math.round(parseFloat(v)):0};
const iso=d=>new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const shift=(s,k)=>{const d=new Date(s+'T12:00:00');d.setDate(d.getDate()+k);return iso(d)};
const dmy=s=>s.split('-').reverse().join('/');
const dayN=s=>DAYS[new Date(s+'T12:00:00').getDay()];
const hm=t=>t?new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):'';
const dt=t=>t?dayN(iso(new Date(t)))+' '+dmy(iso(new Date(t))).slice(0,5)+' ':'';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ini=n=>(String(n||'؟').trim()[0]||'؟');

const CFG=window.WASAT_CONFIG||{};
const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:false,autoRefreshToken:false}});
const KEY='wasat.session';
let S=null;try{S=JSON.parse(localStorage.getItem(KEY)||'null')}catch(e){}
let kind='buy',rates={buy:0,sell:0},rateTouched=false,date=iso(new Date()),docs=[],names=new Set(),filterBy=null,view='day',busy=false,editing=null,editKind='buy',undoRow=null,seen=new Set(),first=true,ch=null,online=[],teamData=null,logs=[],loadSeq=0;
const isMgr=()=>S&&S.role==='manager';
const mine=x=>isMgr()||(S&&x.by===S.id);

async function rpc(fn,args){
  const {data,error}=await sb.rpc(fn,{tok:S&&S.token,...args});
  if(error){const m=String(error.message||'');if(m.includes('AUTH')){logout(true)}throw new Error(m)}
  return data;
}
const live=(t,on)=>{$('status').textContent=t;$('dot').classList.toggle('on',!!on)};
let tt=null;
function toast(msg,undo){$('tmsg').textContent=msg;$('tundo').style.display=undo?'':'none';$('toast').classList.add('show');clearTimeout(tt);tt=setTimeout(()=>$('toast').classList.remove('show'),undo?6000:2800)}
function fail(e){const m=String(e&&e.message||e);if(m.includes('FORBIDDEN'))toast('ما عندك صلاحية لهذي العملية');else if(m.includes('AUTH'))toast('انتهت الجلسة، سجّل دخول مرة ثانية');else toast('ما انحفظت، تأكد من الإنترنت وجرّب مرة ثانية')}
function ask(title,text,okLabel,noCancel){return new Promise(res=>{$('cT').textContent=title;$('cP').textContent=text;$('cOk').textContent=okLabel||'تأكيد';$('cNo').hidden=!!noCancel;$('cOk').className=noCancel?'primary':'danger';const d=$('cdlg');
  const done=v=>{d.close();$('cOk').onclick=$('cNo').onclick=null;res(v)};$('cOk').onclick=()=>done(true);$('cNo').onclick=()=>done(false);d.showModal()})}
function fmtIn(inp){inp.addEventListener('input',()=>{const n=parse(inp.value);inp.value=n?fmt(n):''})}
['am','rt','eAm','eRt','rB','rS'].forEach(i=>fmtIn($(i)));
const iqdOf=(u,r)=>Math.round(u*r/100);

/* ---------- auth ---------- */
function showAuth(join){$('vApp').hidden=true;$('vAuth').hidden=false;$('loginBox').hidden=!!join;$('joinBox').hidden=!join;if(join&&joinCode)$('jc').value=fmtCode(joinCode);setTimeout(()=>(join?(joinCode?$('jn'):$('jc')):$('lp')).focus(),50)}
const fmtCode=c=>{const d=toEn(c).replace(/\D/g,'');return d.length>4?d.slice(0,4)+' '+d.slice(4,8):d};
function saveSession(s){S=s;try{localStorage.setItem(KEY,JSON.stringify(s))}catch(e){}keepInUrl()}
const IOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
// iPhone home-screen apps get their own storage, so the session rides in the saved URL
function keepInUrl(){if(IOS&&S&&S.token)history.replaceState(null,'',location.pathname+'#s='+S.token)}
function logout(silent){try{if(S)sb.rpc('mark',{tok:S.token,st:'out'})}catch(e){}S=null;try{localStorage.removeItem(KEY)}catch(e){}history.replaceState(null,'',location.pathname);if(ch){sb.removeChannel(ch);ch=null}document.body.classList.remove('mgr');showAuth(false);if(silent)$('lErr').textContent='انتهت الجلسة أو انوقف حسابك، تواصل وي المدير.'}
$('lBtn').addEventListener('click',async()=>{
  const u=$('lu').value.trim(),p=toEn($('lp').value);const weak=p==='1998';if(!u||!p)return;$('lBtn').disabled=true;$('lErr').textContent='';
  try{const {data,error}=await sb.rpc('manager_login',{u,p});if(error)throw error;saveSession(data);start();if(weak)setTimeout(()=>openPass(true),700)}
  catch(e){$('lErr').textContent=String(e.message).includes('BADLOGIN')?'الاسم أو الرمز غلط':'ما گدرنا نتصل، تأكد من الإنترنت'}
  $('lBtn').disabled=false});
$('lp').addEventListener('keydown',e=>{if(e.key==='Enter')$('lBtn').click()});
let joinCode=null;
$('jBtn').addEventListener('click',async()=>{
  const n=$('jn').value.trim(),code=toEn($('jc').value).replace(/\D/g,'');if(code.length!==8){$('jErr').textContent='كود الفريق 8 أرقام';$('jc').focus();return}if(n.length<2){$('jErr').textContent='اكتب اسمك';return}$('jBtn').disabled=true;$('jErr').textContent='';
  try{const {data,error}=await sb.rpc('join_team',{code,nm:n});if(error)throw error;history.replaceState(null,'',location.pathname);saveSession(data);start();if(IOS&&!standalone)setTimeout(iosGuide,600)}
  catch(e){const m=String(e.message);$('jErr').textContent=m.includes('BADCODE')?'الكود غلط أو قديم، اطلب الكود الجديد من المدير':m.includes('BADNAME')?'الاسم لازم يكون بين 2 و 40 حرف':'ما گدرنا نتصل، تأكد من الإنترنت'}
  $('jBtn').disabled=false});
$('jn').addEventListener('keydown',e=>{if(e.key==='Enter')$('jBtn').click()});
$('jc').addEventListener('input',()=>{const v=fmtCode($('jc').value);$('jc').value=v;if(v.length===9)$('jn').focus()});
$('toJoin').onclick=()=>{$('jErr').textContent='';showAuth(true)};$('toLogin').onclick=()=>showAuth(false);

/* ---------- day ---------- */
const safi=(hi,hu)=>hu?fmt(Math.abs(Math.round(hi*100/hu))):'—';
const sgn=n=>(n>0?'+':n<0?'−':'')+fmt(Math.abs(n));
const sums=list=>{const t={buy:{u:0,i:0,n:0},sell:{u:0,i:0,n:0}};for(const x of list){const k=t[x.kind];k.u+=+x.usd;k.i+=+x.iqd;k.n++}return t};
function renderRates(){
  $('rBuy').textContent=rates.buy?fmt(rates.buy):'—';$('rSell').textContent=rates.sell?fmt(rates.sell):'—';
  $('rMeta').textContent=rates.at?'آخر تحديث '+dt(rates.at)+hm(rates.at)+(rates.who?' · '+rates.who:''):(isMgr()?'حط سعر اليوم من زر «تعديل السعر»':'المدير بعده ما حط سعر اليوم');
  if(!rateTouched){const r=rates[kind];$('rt').value=r?fmt(r):''}
  calc();
}
function setKind(k){kind=k;document.querySelectorAll('.kind button').forEach(b=>b.classList.toggle('on',b.dataset.k===k));
  $('bGo').className='go '+k;$('bGo').textContent=k==='buy'?'تسجيل الشراء':'تسجيل البيع';rateTouched=false;renderRates()}
function calc(){const u=parse($('am').value),r=parse($('rt').value);$('calc').textContent=fmt(iqdOf(u,r))}
function render(){
  $('dday').textContent=dayN(date)+' '+dmy(date);$('date').value=date;
  const t=sums(docs);
  $('tBuyU').textContent='$ '+fmt(t.buy.u);$('tBuyI').textContent=fmt(t.buy.i);$('tBuyN').textContent=t.buy.n;
  $('tSellU').textContent='$ '+fmt(t.sell.u);$('tSellI').textContent=fmt(t.sell.i);$('tSellN').textContent=t.sell.n;
  const hu=t.sell.u-t.buy.u,hi=t.sell.i-t.buy.i;$('hU').textContent='$ '+sgn(hu);$('hI').textContent=sgn(hi)+' دينار';
  $('hU').className='num'+(hu>0?' pos':hu<0?' neg2':'');$('hS').textContent=safi(hi,hu);
  const ids=[...new Map(docs.map(x=>[x.by||'',x.who||'']))];
  if(filterBy!==null&&!ids.some(([i])=>i===filterBy))filterBy=null;
  $('chips').style.display=ids.length>1||filterBy!==null?'':'none';
  $('chips').innerHTML=`<button data-u="*" class="${filterBy===null?'on':''}">الكل</button>`+ids.map(([i,w])=>`<button data-u="${esc(i)}" class="${filterBy===i?'on':''}">${esc(i===S.id?'أنا':(w||'بدون اسم'))}</button>`).join('');
  const q=$('q').value.trim(),list=docs.filter(x=>(filterBy===null||(x.by||'')===filterBy)&&(!q||String(x.name).includes(q)));
  const f=sums(list);
  let body=list.map((x,k)=>{const nw=!first&&!seen.has(x.id)?' new':'',w=x.by===S.id?'أنت':(x.who||''),id=esc(x.id),c=x.kind==='buy'?'b':'s';
    return `<tr><td class="x${nw}" data-id="${id}" style="text-align:center;color:var(--mute)">${k+1}</td><td class="nm${nw}" data-id="${id}">${x.name?esc(x.name):'<span style="color:var(--mute);font-weight:400">بدون اسم</span>'}<span class="w">${esc(w)}${w?' · ':''}<span class="num">${hm(x.ts)}</span></span></td>`+
      `<td class="k ${c}${nw}" data-id="${id}">${KIND[x.kind]}</td><td class="x ${x.kind==='buy'?'cout':'cin'}${nw}" data-id="${id}">${fmt(x.usd)}</td><td class="x${nw}" data-id="${id}">${fmt(x.rate)}</td><td class="x${nw}" data-id="${id}">${fmt(x.iqd)}</td></tr>`}).join('');
  if(!list.length)body=`<tr><td colspan="6" class="e" style="text-align:center;color:var(--mute);height:70px">${q||filterBy!==null?'ماكو نتائج':'ماكو عمليات بهذا اليوم بعد'}</td></tr>`;
  $('led').innerHTML=`<colgroup><col style="width:8%"><col style="width:24%"><col style="width:11%"><col style="width:17%"><col style="width:17%"><col style="width:23%"></colgroup>`+
    `<thead><tr><th>#</th><th>الاسم</th><th style="text-align:center">النوع</th><th class="x">دولار $</th><th class="x">السعر</th><th class="x">دينار</th></tr></thead><tbody>${body}</tbody>`+
    `<tfoot><tr><td></td><td>مجموع الشراء</td><td class="k b">${f.buy.n}</td><td class="x cout">${fmt(f.buy.u)}</td><td class="x">${f.buy.u?fmt(Math.round(f.buy.i*100/f.buy.u)):''}</td><td class="x">${fmt(f.buy.i)}</td></tr>`+
    `<tr><td></td><td>مجموع البيع</td><td class="k s">${f.sell.n}</td><td class="x cin">${fmt(f.sell.u)}</td><td class="x">${f.sell.u?fmt(Math.round(f.sell.i*100/f.sell.u)):''}</td><td class="x">${fmt(f.sell.i)}</td></tr></tfoot>`;
  docs.forEach(x=>seen.add(x.id));first=false;
}
async function loadDay(quiet){
  const seq=++loadSeq,d=date;
  try{const data=await rpc('get_day',{day:d});if(seq!==loadSeq)return;docs=data||[];docs.forEach(x=>x.name&&names.add(x.name));render();if(!quiet)live(ch&&chOk?'متصل · مباشر':'متصل',true)}
  catch(e){if(seq===loadSeq)live('ما گدرنا نوصل، تأكد من الإنترنت')}
}
async function loadRates(){try{rates=await rpc('get_rates')||rates;renderRates()}catch(e){}}
function setDate(d){date=d;docs=[];first=true;seen=new Set();render();loadDay();if(view==='team')loadTeam();if(view==='log')loadLog()}
function notify(d,what){try{ch&&ch.send({type:'broadcast',event:'chg',payload:{d:d||date,what}})}catch(e){}}

async function add(){
  const name=$('nm').value.trim(),usd=parse($('am').value),rate=parse($('rt').value);
  if(!usd){$('am').focus();return toast('اكتب المبلغ بالدولار')}
  if(!rate){$('rt').focus();return toast('اكتب السعر لكل 100$')}
  if(rates[kind]&&Math.abs(rate-rates[kind])>rates[kind]*0.05&&!await ask('السعر بعيد عن سعر اليوم',`سعر ${KIND[kind]} اليوم ${fmt(rates[kind])} وكتبت ${fmt(rate)}. متأكد؟`,'نعم، سجّل'))return;
  $('nm').value='';$('am').value='';rateTouched=false;renderRates();$('nm').focus();
  const tmp={id:'tmp'+Date.now(),kind,name,usd,rate,iqd:iqdOf(usd,rate),by:S.id,who:S.name,ts:new Date().toISOString()};
  docs=docs.concat(tmp);render();
  try{await rpc('add_trade',{day:date,k:kind,nm:name,u:usd,r:rate});if(name)names.add(name);renderNames();notify();await loadDay(true);toast(`انسجل ${KIND[kind]} $ ${fmt(usd)} = ${fmt(iqdOf(usd,rate))} دينار`)}
  catch(e){docs=docs.filter(x=>x!==tmp);render();fail(e)}
}
function renderNames(){$('names').innerHTML=[...names].slice(0,500).map(n=>`<option value="${esc(n)}">`).join('')}

function eCalc(){$('eCalc').textContent=fmt(iqdOf(parse($('eAm').value),parse($('eRt').value)))}
function openEdit(id){const x=docs.find(d=>d.id===id);if(!x||String(x.id).startsWith('tmp'))return;if(!mine(x))return toast('تگدر تعدل بس على عملياتك');editing=x;$('eNm').value=x.name;$('eAm').value=fmt(x.usd);$('eRt').value=fmt(x.rate);setEK(x.kind);eCalc();$('dlg').showModal()}
function setEK(v){editKind=v;$('eIn').classList.toggle('on',v==='buy');$('eOut').classList.toggle('on',v==='sell')}
$('eIn').onclick=()=>setEK('buy');$('eOut').onclick=()=>setEK('sell');$('eCancel').onclick=()=>$('dlg').close();
$('eAm').addEventListener('input',eCalc);$('eRt').addEventListener('input',eCalc);
$('eSave').onclick=async()=>{const x=editing;if(!x)return;const name=$('eNm').value.trim(),u=parse($('eAm').value),r=parse($('eRt').value);if(!u||!r)return toast('المبلغ والسعر مطلوبات');$('dlg').close();
  if(name===x.name&&u===+x.usd&&r===+x.rate&&editKind===x.kind)return;
  try{await rpc('update_trade',{tid:x.id,k:editKind,nm:name,u,r});toast('انحفظ التعديل');notify();loadDay(true)}catch(e){fail(e)}};
$('eDel').onclick=async()=>{const x=editing;if(!x)return;$('dlg').close();
  try{undoRow=await rpc('delete_trade',{tid:x.id});toast('انحذفت العملية',true);notify();loadDay(true)}catch(e){fail(e)}};
$('tundo').onclick=async()=>{const r=undoRow;undoRow=null;$('toast').classList.remove('show');if(!r)return;try{await rpc('undo_delete',{r});notify();loadDay(true)}catch(e){fail(e)}};

$('rEdit').onclick=()=>{$('rB').value=rates.buy?fmt(rates.buy):'';$('rS').value=rates.sell?fmt(rates.sell):'';$('rErr').textContent='';$('rdlg').showModal();setTimeout(()=>$('rB').focus(),50)};
$('rNo').onclick=()=>$('rdlg').close();
$('rOk').onclick=async()=>{const b=parse($('rB').value),s=parse($('rS').value);if(!b||!s){$('rErr').textContent='اكتب سعر الشراء والبيع';return}
  if(b<50000||s<50000){$('rErr').textContent='السعر لكل 100 دولار، مثلاً 146,000';return}
  try{await rpc('set_rates',{b,s});$('rdlg').close();rateTouched=false;await loadRates();notify(date,'rates');toast('انحفظ سعر اليوم')}catch(e){$('rErr').textContent='ما انحفظ، جرّب مرة ثانية'}};

async function resetDay(){if(!isMgr()||busy)return;if(!docs.length)return toast('اليوم فارغ أصلاً');
  if(!await ask('تصفير اليوم؟',`راح تنمسح كل عمليات يوم ${dayN(date)} ${dmy(date)} (${docs.length} عملية). تنحفظ نسخة بالسجل وتگدر تسترجعها.`,'نعم، صفّر'))return;
  busy=true;try{const n=await rpc('reset_day',{day:date});toast('انصفّر اليوم ('+n+' عملية) وانحفظت نسخة بالسجل');notify();loadDay(true)}catch(e){fail(e)}busy=false}
async function copySum(){const t=sums(docs);
  const txt=`برنامج الوسط · ${dayN(date)} ${dmy(date)}\nسعر الشراء: ${fmt(rates.buy)} · سعر البيع: ${fmt(rates.sell)} (لكل 100$)\nمجموع الشراء: $ ${fmt(t.buy.u)} = ${fmt(t.buy.i)} دينار (${t.buy.n} عملية)\nمجموع البيع: $ ${fmt(t.sell.u)} = ${fmt(t.sell.i)} دينار (${t.sell.n} عملية)\nالحمل: $ ${sgn(t.sell.u-t.buy.u)} · ${sgn(t.sell.i-t.buy.i)} دينار\nالصافي: ${safi(t.sell.i-t.buy.i,t.sell.u-t.buy.u)} لكل 100$`;
  try{await navigator.clipboard.writeText(txt);toast('انسخ الملخص')}catch(e){try{await navigator.share({text:txt})}catch(_){toast('ما گدرت أنسخ')}}}

/* ---------- team ---------- */
const inviteLink=code=>location.origin+location.pathname+'#join='+code;
function qrSvg(text){const q=qrcode(0,'M');q.addData(text);q.make();return q.createSvgTag({cellSize:4,margin:2,scalable:true})}
async function loadTeam(){if(!isMgr())return;try{teamData=await rpc('team',{day:date});renderTeam()}catch(e){fail(e)}}
function renderTeam(){
  if(view!=='team'||!teamData)return;
  $('qr').innerHTML=qrSvg(inviteLink(teamData.invite));$('code8').textContent=fmtCode(teamData.invite);
  $('ut').textContent='الفريق · '+dayN(date)+' '+dmy(date);
  const onIds=new Set(online.map(p=>p.id));
  const on=[...new Map(online.map(p=>[p.id,p])).values()];
  $('online').innerHTML=on.length?on.map(p=>{const n=p.id===S.id?'أنت':p.name;return`<span class="pp"><span class="av on">${esc(ini(n))}</span>${esc(n)}</span>`}).join(''):'<span style="color:var(--mute)">ماكو أحد متصل غيرك</span>';
  const ms=teamData.members||[];
  $('mems').innerHTML=ms.length?ms.map(m=>{const n=m.id===S.id?m.name+' (أنت)':m.name,isOn=onIds.has(m.id);
    const st=isOn?'<span class="badge ok">متصل</span>':'<span class="badge">غير متصل</span>';
    const btn=m.role==='manager'?'<span class="role">مدير</span>':`<button data-mid="${esc(m.id)}" data-on="${m.active?0:1}" style="min-height:34px;font-size:13px;${m.active?'color:var(--out)':''}">${m.active?'إيقاف':'تفعيل'}</button>`;
    return`<div class="mem${m.active?'':' off'}"><div class="mh"><span class="av${isOn?' on':''}">${esc(ini(m.name))}</span><span><div class="t">${esc(n)}</div>
      <div class="m">${m.last_in?'دخل '+dt(m.last_in)+'<span class="num">'+hm(m.last_in)+'</span>':'ما دخل بعد'}${m.last_out?' · خرج <span class="num">'+hm(m.last_out)+'</span>':''}${m.active?'':' · موقوف'}</div></span>
      <span class="sp">${m.active?st:''}${btn}</span></div>
      ${+m.n?`<div class="ug"><span class="h">${m.n} عملية</span><span class="h a">دولار</span><span class="h a">دينار</span><span>شراء</span><span class="a num cout">${fmt(m.buy_usd)}</span><span class="a num">${fmt(m.buy_iqd)}</span><span>بيع</span><span class="a num cin">${fmt(m.sell_usd)}</span><span class="a num">${fmt(m.sell_iqd)}</span></div>`:''}</div>`}).join(''):'<div class="empty">ماكو أعضاء بعد</div>';
}
$('mems').addEventListener('click',async e=>{const b=e.target.closest('button[data-mid]');if(!b)return;const on=b.dataset.on==='1';
  if(!on&&!await ask('إيقاف الموظف؟','ما يگدر يدخل للتطبيق بعد، وحركاته تبقى محفوظة.','إيقاف'))return;
  try{await rpc('set_active',{mid:b.dataset.mid,on_:on});loadTeam()}catch(er){fail(er)}});
async function shareQr(){if(!teamData)return;const link=inviteLink(teamData.invite);
  try{const q=qrcode(0,'M');q.addData(link);q.make();const n=q.getModuleCount(),cs=12,pad=48,W=n*cs+pad*2,H=W+110;
    const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,W,H);x.fillStyle='#14234b';
    for(let r=0;r<n;r++)for(let k=0;k<n;k++)if(q.isDark(r,k))x.fillRect(pad+k*cs,pad+r*cs,cs,cs);
    x.textAlign='center';x.direction='rtl';x.font='bold 30px "IBM Plex Sans Arabic",Tahoma';x.fillText('برنامج الوسط · امسح وادخل',W/2,W+20);x.direction='ltr';x.font='bold 44px "IBM Plex Sans Arabic",Tahoma';x.fillText(fmtCode(teamData.invite),W/2,W+72);
    const blob=await new Promise(r=>c.toBlob(r,'image/png'));const f=new File([blob],'باركود-برنامج-الوسط.png',{type:'image/png'});
    if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f],title:'باركود برنامج الوسط'});return}
    await navigator.share({title:'برنامج الوسط',text:'ادخل لبرنامج الوسط من هذا الرابط، أو اكتب كود الفريق: '+fmtCode(teamData.invite),url:link})}catch(e){if(e&&e.name!=='AbortError'){copyLink()}}}
async function copyLink(){if(!teamData)return;try{await navigator.clipboard.writeText('برنامج الوسط\nالرابط: '+inviteLink(teamData.invite)+'\nكود الفريق: '+fmtCode(teamData.invite));toast('انسخ الرابط والكود')}catch(e){toast('ما گدرت أنسخ')}}
$('qrShare').onclick=shareQr;$('qrCopy').onclick=copyLink;
$('qrNew').onclick=async()=>{if(!await ask('باركود جديد؟','الباركود والكود القدام يبطلون، واللي دخلوا قبل يبقون داخلين.','سوّي جديد'))return;try{await rpc('new_invite');loadTeam();toast('انعمل باركود جديد')}catch(e){fail(e)}};
function openPass(first){$('p0').value=first?'1998':'';$('p1').value='';$('pErr').textContent='';$('pNote').hidden=!first;$('pNo').textContent=first?'بعدين':'إلغاء';$('pdlg').showModal();setTimeout(()=>$(first?'p1':'p0').focus(),50)}
$('chPass').onclick=()=>openPass(false);$('keyBtn').onclick=()=>openPass(false);
$('pNo').onclick=()=>$('pdlg').close();
$('pOk').onclick=async()=>{const a=toEn($('p0').value),b=toEn($('p1').value);if(b.length<4){$('pErr').textContent='الرمز الجديد لازم 4 أحرف أو أكثر';return}if(b==='1998'){$('pErr').textContent='اختار رمز غير 1998';return}
  try{await rpc('change_pass',{oldp:a,newp:b});$('pdlg').close();toast('تغيّر الرمز')}catch(e){$('pErr').textContent=String(e.message).includes('BADLOGIN')?'الرمز الحالي غلط':'ما انحفظ'}};
$('logout1').onclick=async()=>{if(await ask('تسجيل خروج؟','تحتاج اسمك ورمزك حتى ترجع تدخل.','خروج'))logout()};

/* ---------- log ---------- */
function logText(l){const x=l.data||{},on=x.d?' · يوم '+dmy(x.d):'';
  switch(l.act){
    case'add':return[x.kind==='buy'?'+':'−',x.kind==='buy'?'del':'add',`${KIND[x.kind]||''} $ ${fmt(x.usd)} × ${fmt(x.rate)} = ${fmt(x.iqd)}${x.name?' · '+x.name:''}${on}`];
    case'edit':return['✎','edit',`تعديل ${x.name}: $ ${fmt(x.from_usd)} × ${fmt(x.from_rate)} ← $ ${fmt(x.usd)} × ${fmt(x.rate)}${on}`];
    case'del':return['×','del',`حذف ${KIND[x.kind]||''} $ ${fmt(x.usd)} · ${x.name}${on}`];
    case'rates':return['₪','edit',`سعر جديد: شراء ${fmt(x.buy)} · بيع ${fmt(x.sell)} (كان ${fmt(x.old_buy)} / ${fmt(x.old_sell)})`];
    case'reset':return['↺','reset',`تصفير يوم ${dmy(x.d)} (${x.count} عملية)`];
    case'restore':return['↻','restore',`استرجاع يوم ${dmy(x.d)} (${x.count} عملية)`];
    case'open':return['↗','open','فتح التطبيق (دخول)'];
    case'close':return['↙','close','سكّر التطبيق (خروج)'];
    case'join':return['+','join',`انضم للفريق: ${x.name}`];
    case'kick':return['⊘','kick',`إيقاف ${x.name}`];
    case'enable':return['✓','join',`تفعيل ${x.name}`];
    case'invite':return['▦','edit','باركود جديد للفريق'];
    default:return['•','edit',l.act]}}
async function loadLog(){if(!isMgr())return;try{logs=await rpc('get_log',{day:date})||[];renderLog()}catch(e){fail(e)}}
function renderLog(){if(view!=='log')return;if(!logs.length){$('logl').innerHTML='<div class="empty">ماكو عمليات بيوم '+dayN(date)+' '+dmy(date)+'</div>';return}
  const cnt=a=>logs.filter(l=>l.act===a).length;
  $('logl').innerHTML=`<div class="lday">${dayN(date)} ${dmy(date)} · ${cnt('add')} عملية · ${cnt('rates')} تغيير سعر · ${cnt('edit')} تعديل · ${cnt('del')} حذف · ${cnt('open')} دخول · ${cnt('close')} خروج</div>`+logs.map(l=>{const[ic,k,t]=logText(l),w=l.by===S.id?'أنت':(l.who||'');
    const h='';
    const btn=l.act==='reset'&&!l.restored?`<button data-aid="${esc(l.data.aid)}">استرجاع</button>`:'';
    return h+`<div class="lgi"><span class="ic ${k}">${ic}</span><span><div class="t">${esc(t)}</div><div class="m">${esc(w)} · <span class="num">${hm(l.ts)}</span></div></span>${btn}</div>`}).join('')}
$('logl').addEventListener('click',async e=>{const b=e.target.closest('button[data-aid]');if(!b)return;b.disabled=true;
  try{const d=await rpc('restore_day',{aid:b.dataset.aid});toast('انسترجع يوم '+dmy(d));notify(d);showView('day');setDate(d)}catch(er){fail(er);b.disabled=false}});

function showView(v){if(v!=='day'&&!isMgr())v='day';view=v;$('vDay').hidden=v!=='day';$('vLog').hidden=v!=='log';$('vTeam').hidden=v!=='team';
  $('datebar').style.visibility='';document.querySelector('.bar').hidden=v!=='day';
  $('tDay').classList.toggle('on',v==='day');$('tLog').classList.toggle('on',v==='log');$('tTeam').classList.toggle('on',v==='team');
  if(v==='team')loadTeam();if(v==='log')loadLog();scrollTo(0,0)}

/* ---------- realtime ---------- */
let chOk=false;
function connect(){
  if(ch)sb.removeChannel(ch);chOk=false;
  ch=sb.channel('wasat-'+S.channel,{config:{broadcast:{self:false},presence:{key:S.id}}});
  ch.on('broadcast',{event:'chg'},({payload})=>{if(payload&&payload.what==='rates')loadRates();if(!payload||payload.d===date)loadDay(true);if(view==='team')loadTeam();if(view==='log')loadLog()});
  ch.on('presence',{event:'sync'},()=>{const st=ch.presenceState();online=Object.values(st).flat().map(p=>({id:p.id,name:p.name})).filter(p=>p.id);renderTeam()});
  ch.subscribe(async s=>{if(s==='SUBSCRIBED'){chOk=true;live('متصل · مباشر',true);try{await ch.track({id:S.id,name:S.name})}catch(e){}}else if(s==='CHANNEL_ERROR'||s==='TIMED_OUT'){chOk=false;live('متصل · تحديث كل 20 ثانية',true)}});
}
setInterval(()=>{if(S&&!document.hidden&&!$('vApp').hidden){loadDay(true);loadRates();if(view==='team')loadTeam()}},20000);
let lastMark='';
function mark(st){if(!S||st===lastMark)return;lastMark=st;sb.rpc('mark',{tok:S.token,st}).then(()=>{},()=>{})}
document.addEventListener('visibilitychange',()=>{if(!S)return;mark(document.hidden?'out':'in');if(!document.hidden)loadDay(true)});
addEventListener('pagehide',()=>mark('out'));

/* ---------- PDF (paper layout) ---------- */
function loadScript(src){return new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.appendChild(s)})}
function buildPages(){
  const rows=docs.length?docs:[];
  const head=`<div class="ph"><span class="pd">اليوم\\${dayN(date)}</span><span class="pt num">${dmy(date)}</span><span class="pr">برنامج الوسط</span></div>`;
  const th=`<thead><tr><th style="width:6%">#</th><th style="width:9%">الوقت</th><th style="width:25%">الاسم</th><th style="width:9%">النوع</th><th style="width:16%">الدولار</th><th style="width:13%">السعر</th><th style="width:22%">الدينار</th></tr></thead>`;
  const ROW=22,TOP=26+58+28,BOT=34,H=1123,SUMH=8*32+16;
  const pages=[];let i=0;const n=rows.length;
  while(i<n||!pages.length){
    const cap=Math.floor((H-TOP-BOT)/ROW);let body='';const start=i;
    for(;i<n&&i-start<cap;i++){const x=rows[i],c=x.kind==='buy'?'rd':'bl';
      body+=`<tr><td class="c">${i+1}</td><td class="c num">${hm(x.ts)}</td><td class="n">${esc(x.name)}</td><td class="c ${c}" style="font-weight:700">${KIND[x.kind]}</td>`+
        `<td class="x"><span class="am ${c}"><i>$</i><span>${fmt(x.usd)}</span></span></td><td class="x" style="text-align:left">${fmt(x.rate)}</td><td class="x"><span class="am"><i>د.ع.</i><span>${fmt(x.iqd)}</span></span></td></tr>`}
    const used=TOP+(i-start)*ROW;let fits=false;
    if(i>=n){fits=used+SUMH+BOT<=H;const spare=Math.max(0,Math.min(4,Math.floor((H-BOT-used-(fits?SUMH:0))/ROW)));for(let k=0;k<spare;k++)body+='<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>'}
    pages.push({html:head+`<table>${th}<tbody>${body}</tbody></table>`,fits});
    if(i>=n)break;
  }
  const t=sums(docs),avg=k=>t[k].u?fmt(Math.round(t[k].i*100/t[k].u)):'—';
  const sum=`<table class="sum"><tr class="w"><td class="l">سعر اليوم (لكل 100$)</td><td class="v num">شراء ${fmt(rates.buy)} · بيع ${fmt(rates.sell)}</td></tr>`+
    `<tr class="b"><td class="l">مجموع الشراء (${t.buy.n} عملية)</td><td class="v num">$ ${fmt(t.buy.u)}</td></tr><tr class="b"><td class="l">دينار مدفوع · معدل ${avg('buy')}</td><td class="v num">د.ع. ${fmt(t.buy.i)}</td></tr>`+
    `<tr class="r"><td class="l">مجموع البيع (${t.sell.n} عملية)</td><td class="v num">$ ${fmt(t.sell.u)}</td></tr><tr class="r"><td class="l">دينار مستلم · معدل ${avg('sell')}</td><td class="v num">د.ع. ${fmt(t.sell.i)}</td></tr>`+
    `<tr class="w"><td class="l">الحمل بالدولار (البيع − الشراء)</td><td class="v" style="font-size:20px;direction:rtl;text-align:left">${(t.sell.u-t.buy.u)<0?'سالب ':(t.sell.u-t.buy.u)>0?'موجب ':''}<span class="num">$ ${fmt(Math.abs(t.sell.u-t.buy.u))}</span></td></tr><tr class="w"><td class="l">الحمل بالدينار</td><td class="v" style="font-size:20px;direction:rtl;text-align:left">${(t.sell.i-t.buy.i)<0?'سالب ':(t.sell.i-t.buy.i)>0?'موجب ':''}<span class="num">${fmt(Math.abs(t.sell.i-t.buy.i))}</span> د.ع.</td></tr><tr class="w"><td class="l">الصافي (لكل 100$)</td><td class="v num" style="font-size:20px">${safi(t.sell.i-t.buy.i,t.sell.u-t.buy.u)}</td></tr></table>`;
  const lastP=pages[pages.length-1];
  if(lastP.fits)lastP.html+=sum;else pages.push({html:head+sum});
  return pages.map((p,k)=>`<div class="pg">${p.html}<div class="pf"><span>برنامج الوسط</span><span>${pages.length>1?'صفحة '+(k+1)+' من '+pages.length:''}</span></div></div>`);
}
async function makePdf(){
  if(busy)return;if(!docs.length)return toast('ماكو عمليات بهذا اليوم');
  busy=true;const b=$('bPdf'),lbl=b.querySelector('span'),old=lbl.textContent;lbl.textContent='جارِ التجهيز…';b.disabled=true;
  try{
    if(!window.jspdf)await loadScript('lib/jspdf.umd.min.js');
    if(!window.html2canvas)await loadScript('lib/html2canvas.min.js');
    await document.fonts.ready;
    const root=$('pdfroot');root.innerHTML=buildPages().join('');
    const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true});const els=root.querySelectorAll('.pg');
    for(let k=0;k<els.length;k++){lbl.textContent='صفحة '+(k+1)+'/'+els.length;
      const cv=await window.html2canvas(els[k],{scale:3,backgroundColor:'#ffffff',logging:false,scrollX:0,scrollY:0});
      if(k)pdf.addPage();pdf.addImage(cv.toDataURL('image/jpeg',0.95),'JPEG',0,0,210,297,undefined,'FAST')}
    root.innerHTML='';
    const blob=pdf.output('blob'),fname=`الوسط-${dayN(date)}-${date}.pdf`,file=new File([blob],fname,{type:'application/pdf'});
    lbl.textContent=old;b.disabled=false;busy=false;
    if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],title:'برنامج الوسط '+dayN(date)+' '+dmy(date)})}catch(e){}return}
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=fname;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  }catch(e){toast('ما گدرت أسوي الـ PDF، تأكد من الإنترنت')}
  lbl.textContent=old;b.disabled=false;busy=false;
}
window.__buildPages=buildPages;

/* ---------- install ---------- */
function iosGuide(){ask('خطوة أخيرة: ثبّت التطبيق','من Safari اضغط زر المشاركة ⬆️ بالأسفل، انزل واختار «إضافة إلى الشاشة الرئيسية»، ثم «إضافة». بعدها افتحه من الأيقونة وراح تدخل تلقائياً.','تمام',true)}
let deferred=null;const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;if(!standalone)$('inst').hidden=false});
if(isIOS&&!standalone)$('inst').hidden=false;
$('instBtn').onclick=async()=>{if(deferred){deferred.prompt();await deferred.userChoice;deferred=null;$('inst').hidden=true}
  else if(isIOS)toast('من Safari: اضغط زر المشاركة ⬆️ ثم "إضافة إلى الشاشة الرئيسية"');else toast('من قائمة المتصفح ⋮ اختار "تثبيت التطبيق"')};
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});

/* ---------- wiring ---------- */
$('bGo').onclick=add;
$('addf').addEventListener('submit',e=>e.preventDefault());
document.querySelectorAll('.kind button').forEach(b=>b.onclick=()=>setKind(b.dataset.k));
$('nm').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('am').focus()}});
$('am').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('rt').focus()}});
$('rt').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add()}});
$('am').addEventListener('input',calc);$('rt').addEventListener('input',()=>{rateTouched=true;calc()});
$('prev').onclick=()=>setDate(shift(date,-1));$('next').onclick=()=>setDate(shift(date,1));
$('date').addEventListener('change',()=>{if($('date').value)setDate($('date').value)});
$('q').addEventListener('input',render);
$('led').addEventListener('click',e=>{const c=e.target.closest('td[data-id]');if(c)openEdit(c.dataset.id)});
$('chips').addEventListener('click',e=>{const b=e.target.closest('button[data-u]');if(!b)return;filterBy=b.dataset.u==='*'?null:b.dataset.u;render()});
$('bCopy').onclick=copySum;$('bPdf').onclick=makePdf;$('bReset').onclick=resetDay;
$('tDay').onclick=()=>showView('day');$('tTeam').onclick=()=>showView('team');$('tLog').onclick=()=>showView('log');

async function start(){
  $('vAuth').hidden=true;$('vApp').hidden=false;document.body.classList.toggle('mgr',isMgr());
  $('meName').textContent='· '+S.name;showView('day');setKind(kind);render();loadDay();loadRates();connect();lastMark='';mark('in');
  try{(await rpc('recent_names')||[]).forEach(n=>names.add(n));renderNames()}catch(e){}
}
(async()=>{
  const hs=location.hash.match(/s=([0-9a-f-]{36})/i);
  if(hs&&(!S||S.token!==hs[1]))S={token:hs[1],id:'',name:'',role:'user',channel:''};
  const m=location.hash.match(/join=([0-9]{8})/);
  if(m&&!S){joinCode=m[1];showAuth(true);return}
  if(m)history.replaceState(null,'',location.pathname);keepInUrl();
  if(!S){showAuth(false);return}
  try{const s=await rpc('whoami');S={...S,...s};saveSession(S)}catch(e){if(!S||!S.id){if(S)logout(true);return}}
  start();
})();
}
