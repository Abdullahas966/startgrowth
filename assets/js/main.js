/* Start Growth website behavior: rendering, language and theme switching, routing, interactions. */
{
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const root=document.documentElement;
const AR='<svg><use href="#ar"/></svg>';
const list=a=>`<ul>${a.map(x=>`<li>${x}</li>`).join('')}</ul>`;

const TE={};$$('[data-t]').forEach(el=>{if(!(el.dataset.t in TE))TE[el.dataset.t]=el.innerHTML});

let lang=root.lang==='ar'?'ar':'en';
const nm=c=>lang==='ar'?c.a:c.n, sc=c=>lang==='ar'?c.sa:c.s;
/* Logo files: put assets/clients/<slug>.svg (or .png) and they load automatically. See assets/clients/README.md */
const slug=c=>c.n.toLowerCase().replace(/[’'.]/g,'').replace(/&/g,'and').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const inner=c=>`<span class="lgc"><img src="${c.logo||`assets/clients/${slug(c)}.svg`}" alt="${nm(c)}" data-try="${c.logo?'x':'svg'}" hidden><span class="nm">${nm(c)}</span></span><span class="sec2">${sc(c)}</span>`;
const tile=c=>`<div class="lg" data-n="${c.n}">${inner(c)}</div>`;
document.addEventListener('load',e=>{const i=e.target;if(i.matches?.('.lg img')){i.hidden=false;i.parentElement.classList.add('logo')}},true);
document.addEventListener('error',e=>{const i=e.target;if(!i.matches?.('.lg img'))return;if(i.dataset.try==='svg'){i.dataset.try='png';i.src=i.src.replace(/\.svg$/,'.png')}else i.remove()},true);

/* Map */
const P=(lo,la)=>[(lo-28)/30*600,(32-la)/12*380];
const mapSVG=(L)=>{const [hx,hy]=P(46.68,24.71);let g='';for(let lo=30;lo<=58;lo+=4){const x=P(lo,0)[0];g+=`<line class="gr" x1="${x}" y1="0" x2="${x}" y2="380"/>`}for(let la=21;la<=32;la+=3){const y=P(0,la)[1];g+=`<line class="gr" x1="0" y1="${y}" x2="600" y2="${y}"/>`}
 let a='',p='';GEO.forEach(([lo,la,hub,[dx,dy,an]],i)=>{const [x,y]=P(lo,la);const [,c,,short]=L.MK[i];if(!hub){const mx=(x+hx)/2,my=Math.min(y,hy)-Math.abs(x-hx)*.35-12;a+=`<path class="arc" d="M${hx} ${hy} Q${mx} ${my} ${x} ${y}"/>`}
  p+=hub?`<circle class="ring pulse" cx="${x}" cy="${y}" r="14"/><circle class="ring" cx="${x}" cy="${y}" r="11"/><circle class="hub" cx="${x}" cy="${y}" r="5.5"/>`:`<rect class="pt" x="${x-3.5}" y="${y-3.5}" width="7" height="7"/>`;
  p+=`<text x="${x+dx}" y="${y+dy}" text-anchor="${an}">${short}</text><text class="sm" x="${x+dx}" y="${y+dy+15}" text-anchor="${an}">${c}</text>`});
 return `<svg viewBox="0 0 600 380" role="img" aria-label="${L.MK.map(m=>m[0]).join(', ')}">${g}<text class="sm" x="${P(36.5,22)[0]}" y="${P(36.5,22)[1]}">${L.UI.red}</text><text class="sm" x="${P(49.6,28.8)[0]}" y="${P(49.6,28.8)[1]}">${L.UI.gulf}</text>${a}${p}</svg>`};

/* ===================== RENDER (per language) ===================== */
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
let io,tocIO;
function render(){
 const L=D[lang],U=L.UI;
 $('#heroWall').innerHTML=CLIENTS.filter(c=>c.feat).map(tile).join('');
 const stat=L.STATS.map(([a,u,l])=>`<div><b class="num">${a}${u.startsWith('<')?u:`<i>${u}</i>`}</b><small>${l}</small></div>`).join('');
 $('#stats').innerHTML=$('#stats2').innerHTML=stat;
 $('#srows').innerHTML=L.SERVICES.map((s,i)=>`<div class="srow"><button aria-expanded="false" aria-controls="sb-${i}"><span class="nm">${s.n}</span><span class="ds">${s.d}</span><span class="tgl">${s.t}</span><span class="pm"><svg><use href="#pl"/></svg></span></button>
  <div class="sbody" id="sb-${i}"><div><div class="sin"><div></div><div class="c"><h4>${U.cap}</h4>${list(s.c)}</div><div class="o"><h4>${U.out}</h4><p>${s.o}</p><p style="margin-top:20px"><a href="#${s.id}" class="al">${U.full} ${AR}</a></p></div></div></div></div></div>`).join('');
 $('#fw').innerHTML='<span class="bar"></span>'+L.FW.map(([t,d,a],i)=>`<div><span class="st"><b>${U.stage} ${i+1}</b><span>${U.of}</span></span><h3>${t}</h3><p>${d}</p>${list(a)}</div>`).join('');
 $('#opp').innerHTML=L.OPP.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#v30a').innerHTML=$('#v30b').innerHTML=L.V30.map(([h,p],i)=>`<div><small>${U.v30} ${i+1}</small><h3 class="d3">${h}</h3><p>${p}</p></div>`).join('');
 $('#teamSteps').innerHTML=L.TEAM.map(([h,p],i)=>`<div><span class="n num">0${i+1}</span><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#fitCells').innerHTML=L.FIT.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('')+`<a href="#contact" class="fitcta"><span class="d4">${U.fit}</span>${AR}</a>`;
 $('#indHome').innerHTML=L.IND.slice(0,6).map(([n,,t])=>`<a href="#industries"><h3 class="d4">${n}</h3><p class="ar">${t.slice(0,4).join(' · ')}</p></a>`).join('');
 $('#indFull').innerHTML=L.IND.map(([n,d,t])=>`<article class="rv"><h2 class="d3">${n}</h2><p>${d}</p><p class="ar"><b>${U.areas}</b><br>${t.join(' · ')}</p></article>`).join('');
 $('#why').innerHTML=L.WHY.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#eng').innerHTML=$('#eng2').innerHTML=`<div class="hd">${U.hd.map(x=>`<span>${x}</span>`).join('')}</div>`+L.ENG.map(([h,p,s])=>`<div><h3 class="d4">${h}</h3><p>${p}</p><small><em>${U.suit}</em>${s}</small></div>`).join('');
 $('#faqList').innerHTML=L.FAQ.map(([q,a])=>`<details><summary>${q}<i aria-hidden="true"></i></summary><p>${a}</p></details>`).join('');
 $('#sectors').innerHTML=L.SECTORS.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#consider').innerHTML=L.CONSIDER.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#beliefs').innerHTML=L.BELIEFS.map(([h,p])=>`<div><h3 class="d4">${h}</h3><p>${p}</p></div>`).join('');
 $('#mkts').innerHTML=L.MK.map(([n,c,r])=>`<li>${n}<span>${c} · ${r}</span></li>`).join('');
 $('#mapA').innerHTML=$('#mapB').innerHTML=mapSVG(L);
 $('#toc').innerHTML=L.SERVICES.map(s=>`<a href="#${s.id}" data-t2="${s.id}">${s.n}</a>`).join('');
 $('#footSvc').innerHTML=L.SERVICES.map(s=>`<li><a href="#${s.id}">${s.n}</a></li>`).join('');
 $('#sblocks').innerHTML=L.SERVICES.map(s=>`<article class="sb" id="${s.id}"><div class="top rv"><span class="tag">${s.n}</span><h2 class="d2">${s.head}</h2><p class="lede">${s.intro}</p></div>
  <div class="blk rv"><div class="q"><h4>${U.qs}</h4>${list(s.q)}</div><div><h4>${U.del}</h4>${list(s.del)}</div></div>
  <div class="rv"><h4 class="caph">${U.cap}</h4><div class="chipz">${s.c.map(x=>`<span>${x}</span>`).join('')}</div></div>
  <div class="outc rv"><div><h4>${U.ideal}</h4><p>${s.i}</p></div><div class="em"><h4>${U.out}</h4><p>${s.o}</p></div></div>
  <div class="rv"><a href="#contact" class="btn"><span>${s.cta}</span> ${AR}</a></div></article>`).join('');
 const counts=Object.fromEntries(L.GROUPS.map(([k])=>[k,CLIENTS.filter(c=>c.cat===k).length]));
 $('#filt').innerHTML=`<button type="button" data-f="all" aria-pressed="true">${U.all}<span>${CLIENTS.length}</span></button>`+L.GROUPS.map(([k,l])=>`<button type="button" data-f="${k}" aria-pressed="false">${l}<span>${counts[k]}</span></button>`).join('');
 $('#groups').innerHTML=L.GROUPS.map(([k,l])=>{const a=CLIENTS.filter(c=>c.cat===k);return `<div class="grp rv" data-k="${k}"><h3>${l}<span>${a.length}</span></h3><div class="lw c4">${a.map(tile).join('')}${'<div class="lg" aria-hidden="true"></div>'.repeat((4-a.length%4)%4)}</div></div>`}).join('');
 /* form options: keep current selections where possible */
 const keep={};$$('#form input[type=radio],#form input[type=checkbox]').forEach(e=>keep[e.id]=e.checked);const fv=$('#find').selectedIndex,sv=$('#fsize').selectedIndex;
 const pills=(id,name,arr,type)=>$(id).innerHTML=arr.map((x,i)=>`<label><input type="${type}" name="${name}" id="${name}-${i}" value="${D.en[{stage:'STAGE',support:'SUPPORT',when:'WHEN'}[name]][i]}"${keep[name+'-'+i]?' checked':''}><span>${x}</span></label>`).join('');
 pills('#pStage','stage',L.STAGE,'radio');pills('#pSupport','support',L.SUPPORT,'checkbox');pills('#pWhen','when',L.WHEN,'radio');
 $('#find').innerHTML=`<option value="">${U.sel}</option>`+L.IND.map(([n],i)=>`<option value="${D.en.IND[i][0]}">${n}</option>`).join('')+`<option value="Other">${U.other}</option>`;
 $('#fsize').innerHTML=`<option value="">${U.sel}</option>`+U.sizes.map((x,i)=>`<option value="${D.en.UI.sizes[i]}">${x}</option>`).join('');
 if(fv>0)$('#find').selectedIndex=fv;if(sv>0)$('#fsize').selectedIndex=sv;
 /* static strings */
 $$('[data-t]').forEach(el=>{const k=el.dataset.t;el.innerHTML=lang==='ar'&&TA[k]!=null?TA[k]:TE[k]});
 $('#langBtn').textContent=lang==='ar'?'EN':'ع';$('#langBtn').setAttribute('aria-label',U.lang);$('#modeBtn').setAttribute('aria-label',U.mode);
 $$('.f.err').forEach(f=>f.classList.remove('err'));
 /* observers */
 if(io){$$('.rv:not(.on)').forEach(n=>io.observe(n))}
 if(tocIO){tocIO.disconnect();$$('.sb').forEach(s=>tocIO.observe(s))}
 rotPool();tick();
}

/* ===================== BEHAVIOR ===================== */
/* Riyadh clock */
const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',minute:'2-digit'});
function tick(){$('#clock').textContent=(fmt.format(new Date())+' '+D[lang].UI.ast).trim()}
setInterval(tick,20000);

/* Hero logo wall rotation */
let pool=[],last=-1;
function rotPool(){pool=CLIENTS.filter(c=>!c.feat)}
setInterval(()=>{if(document.hidden||reduce.matches||curView!=='home'||!pool.length)return;const cells=$$('#heroWall .lg');let i;do{i=Math.floor(Math.random()*cells.length)}while(i===last&&cells.length>1);last=i;
 const cell=cells[i],inc=pool.shift(),out=CLIENTS.find(c=>c.n===cell.dataset.n);
 cell.classList.add('out');setTimeout(()=>{cell.classList.add('pre');cell.classList.remove('out');cell.innerHTML=inner(inc);cell.dataset.n=inc.n;void cell.offsetWidth;cell.classList.remove('pre');if(out)pool.push(out)},420)},2200);

/* Service rows */
$('#srows').addEventListener('click',e=>{const b=e.target.closest('.srow > button');if(!b)return;const r=b.parentElement,open=r.hasAttribute('data-open');$$('#srows .srow').forEach(x=>{x.removeAttribute('data-open');x.firstElementChild.setAttribute('aria-expanded','false')});if(!open){r.setAttribute('data-open','');b.setAttribute('aria-expanded','true')}});

/* Experience filter */
$('#filt').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;$$('#filt button').forEach(x=>x.setAttribute('aria-pressed',x===b));const f=b.dataset.f;$$('#groups .grp').forEach(g=>{g.hidden=!(f==='all'||g.dataset.k===f);if(!g.hidden)g.classList.add('on')})});

/* Reveal */
io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('on');io.unobserve(e.target)}}),{rootMargin:'0px 0px -6% 0px'});
tocIO=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)$$('#toc a').forEach(a=>a.classList.toggle('on',a.dataset.t2===e.target.id))}),{rootMargin:'-35% 0px -60% 0px'});

/* Router */
const VIEWS=['home','services','industries','experience','saudi','about','contact'];
const OWNER={approach:'home',faq:'home'};D.en.SERVICES.forEach(s=>OWNER[s.id]='services');
var curView=null;
function setTitle(){const t=D[lang].UI.titles[curView];document.title=t?`${t} · ${D[lang].UI.brand}`:D[lang].UI.home}
function route(){const h=decodeURIComponent(location.hash.slice(1));const v=VIEWS.includes(h)?h:(OWNER[h]||'home');
 if(v!==curView){$$('.view').forEach(x=>{const on=x.dataset.view===v;x.hidden=!on;if(on&&curView!==null){x.classList.remove('enter');void x.offsetWidth;x.classList.add('enter')}});curView=v;$(`.view[data-view="${v}"]`).querySelectorAll('.rv:not(.on)').forEach(n=>io.observe(n))}
 $$('.menu a').forEach(a=>{if(a.getAttribute('href')==='#'+v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 const t=!VIEWS.includes(h)&&h?document.getElementById(h):null;
 if(t)requestAnimationFrame(()=>t.scrollIntoView({block:'start'}));else scrollTo(0,0);
 setTitle();closeSheet(false)}
addEventListener('hashchange',route);

/* Language */
function setLang(l){lang=l;root.lang=l;root.dir=l==='ar'?'rtl':'ltr';try{localStorage.setItem('sg-lang',l)}catch(e){}
 document.body.classList.remove('swapping');void document.body.offsetWidth;document.body.classList.add('swapping');render();setTitle()}
$('#langBtn').addEventListener('click',()=>setLang(lang==='ar'?'en':'ar'));

/* Theme: follows the system until the visitor picks one */
const sysDark=matchMedia('(prefers-color-scheme: dark)');
function isDark(){const m=root.dataset.mode||root.dataset.theme;return m?m==='dark':sysDark.matches}
function syncMode(){root.classList.toggle('is-dark',isDark())}
$('#modeBtn').addEventListener('click',()=>{const next=isDark()?'light':'dark';root.classList.add('no-tr');root.dataset.mode=next;requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('no-tr')));try{localStorage.setItem('sg-mode',next)}catch(e){}syncMode()});
sysDark.addEventListener('change',syncMode);
new MutationObserver(syncMode).observe(root,{attributes:true,attributeFilter:['data-theme']});

/* Sheet */
const sheet=$('#sheet'),burger=$('#burger');
function closeSheet(f=true){if(!sheet.classList.contains('open'))return;sheet.classList.remove('open');burger.setAttribute('aria-expanded','false');document.body.style.overflow='';if(f)burger.focus()}
burger.addEventListener('click',()=>{sheet.classList.add('open');burger.setAttribute('aria-expanded','true');document.body.style.overflow='hidden';$('#closeSheet').focus()});
$('#closeSheet').addEventListener('click',()=>closeSheet());
addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet()});
sheet.addEventListener('click',e=>{if(e.target.closest('a'))closeSheet(false)});
const nav=$('.nav');addEventListener('scroll',()=>nav.classList.toggle('s',scrollY>8),{passive:true});

/* Form */
const form=$('#form'),thanks=$('#thanks');
form.addEventListener('submit',e=>{e.preventDefault();let first=null;const E=D[lang].UI.err;
 ['fname','femail','fco','fmsg'].forEach((id,i)=>{const el=$('#'+id),f=el.closest('.f');const ok=el.value.trim()&&el.checkValidity();f.classList.toggle('err',!ok);f.dataset.err=ok?'':E[i];if(!ok&&!first)first=el});
 if(first){first.focus();return}
 form.reset();form.hidden=true;thanks.hidden=false;thanks.focus()});
form.addEventListener('input',e=>{const f=e.target.closest('.f.err');if(f&&e.target.value.trim())f.classList.remove('err')});
$('#again').addEventListener('click',()=>{thanks.hidden=true;form.hidden=false;$('#fname').focus()});

render();syncMode();route();
}
