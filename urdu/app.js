// ウルドゥー語学習 アプリ試作 ― 2方向（①アベスが日本語／②日本人がウルドゥー語）＋書き順
// ★ローカル試作＝ログイン・サーバー保存なし。本番化はネパール語学習アプリと同じ仕組み（Supabase連携）を後で足す。

window.videoSrc = window.videoSrc || function (v, name) { v.src = '../動画/' + name + '.mp4'; };
function repBtn(area, key, shown) {
  if (!window.URDU_ONLINE) return '';
  return '<button class="rep" data-area="' + area + '" data-key="' + String(key).replace(/"/g, '&quot;') + '" data-shown="' + String(shown).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '">✏️ 間違い</button>';
}
function tab(name) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  try { localStorage.setItem('ouka_ur_tab', name); } catch (e) {}
  if (name === 'koto' && !window._kotoInit) { window._kotoInit = true; window.OUKA_KOTOBA_UI.mount(document.getElementById('kotoRoot'), { lang: 'ur' }); }
  if (name === 'hosp' && !window._hospInit) initHosp();
  if (name === 'lesson' && !window._lessonInit) initLesson();
  if (name === 'life' && !window._lifeInit) initLife();
  if (name === 'plan' && !window._planInit) initPlan();
  if (name === 'ecard' && !window._ecardInit) initEcard();
  if (name === 'media' && !window._mediaInit) initMedia();
  if (name === 'n2' && !window._n2Init) initN2();
  if (name === 'ja' && !window._dayLoaded) loadDay(1);
  if (name === 'kana' && !window._kanaInit) initKana();
}

// ── ① アベスが日本語を学ぶ：Day1〜128 ──
function loadDay(n) {
  window._dayLoaded = true;
  const data = window.OUKA_LESSONS_UR;
  const i = Math.max(1, Math.min(128, n)) - 1;
  document.getElementById('dayStyle').textContent = data.css;
  document.getElementById('dayView').innerHTML = data.days[i];
  document.getElementById('daySelect').value = String(i + 1);
  const v = document.getElementById('dayVideo'), miss = document.getElementById('vidMiss');
  miss.style.display = 'none'; v.style.display = '';
  v.onerror = () => { v.style.display = 'none'; miss.style.display = 'block'; };
  videoSrc(v, 'Day' + String(i + 1).padStart(3, '0'));
  try { localStorage.setItem('ouka_ur_day', String(i + 1)); } catch (e) {}
}
function setupO() {
  const sel = document.getElementById('oSelect'), v = document.getElementById('oVideo');
  const names = ['O1 あ行・か行','O2 さ行・た行','O3 な行・は行','O4 ま・や・ら・わ行・ん','O5 まとめ（金曜テスト）','O6 が行・ざ行','O7 だ行・ば行・ぱ行','O8 小さい「っ」・のばす音','O9 小さい「ゃゅょ」','O10 修了テスト'];
  names.forEach((n, i) => { const o = document.createElement('option'); o.value = i + 1; o.textContent = n; sel.appendChild(o); });
  const set = () => { videoSrc(v, 'O' + String(sel.value).padStart(2, '0')); };
  sel.addEventListener('change', set); set();
}
function setupDaySelect() {
  const sel = document.getElementById('daySelect');
  for (let i = 1; i <= 128; i++) {
    const o = document.createElement('option'); o.value = i; o.textContent = 'Day ' + i; sel.appendChild(o);
  }
  sel.addEventListener('change', () => loadDay(parseInt(sel.value, 10)));
  document.getElementById('dayPrev').addEventListener('click', () => loadDay(parseInt(sel.value, 10) - 1));
  document.getElementById('dayNext').addEventListener('click', () => loadDay(parseInt(sel.value, 10) + 1));
}

// ── 書き順（ひらがな・カタカナ） ──
let currentKana = null, kvStrokeCount = 0;
function initKana() {
  window._kanaInit = true;
  const grid = document.getElementById('kanaGrid');
  window.OUKA_KANA_UR.forEach((k, idx) => {
    const b = document.createElement('button');
    b.className = 'kanabtn' + (k.kind === 'kata' ? ' kata' : '');
    b.textContent = k.char;
    b.addEventListener('click', () => selectKana(idx));
    grid.appendChild(b);
  });
  selectKana(0);
}
function selectKana(idx) {
  currentKana = window.OUKA_KANA_UR[idx];
  document.querySelectorAll('#kanaGrid .kanabtn').forEach((b, i) => b.classList.toggle('active', i === idx));
  document.getElementById('kvBig').innerHTML = kanaSvg(currentKana, currentKana.strokes.length, true);
  document.getElementById('kvRoman').textContent = currentKana.romaji;
  document.getElementById('kvUrdu').textContent = currentKana.ur || 'ー';
  kvStrokeCount = 0;
  renderSteps();
  clearCanvas();
}
function kanaSvg(k, upto, numbers) {
  let out = '<svg viewBox="0 0 109 109" width="100%" height="100%">';
  out += '<line x1="54.5" y1="0" x2="54.5" y2="109" stroke="#eee" stroke-width="1"/><line x1="0" y1="54.5" x2="109" y2="54.5" stroke="#eee" stroke-width="1"/>';
  for (let i = 0; i < k.strokes.length; i++) {
    const on = i < upto;
    out += `<path d="${k.strokes[i]}" fill="none" stroke="${on ? '#c2185b' : '#ddd'}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  out += '</svg>';
  return out;
}
function renderSteps() {
  const box = document.getElementById('kvSteps'); box.innerHTML = '';
  const total = currentKana.strokes.length;
  for (let n = 1; n <= total; n++) {
    const d = document.createElement('div'); d.className = 'kv-box';
    d.innerHTML = kanaSvg(currentKana, n, true) + `<div class="cap">${n}画目まで</div>`;
    box.appendChild(d);
  }
}
function clearCanvas() {
  const c = document.getElementById('traceCanvas'); const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  // 薄い見本を下敷きに
  const img = new Image();
  const svgStr = kanaSvg(currentKana, currentKana.strokes.length, false).replace(/stroke="#c2185b"/g, 'stroke="#f3c6d6"');
  const blob = new Blob([svgStr], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  img.onload = () => { ctx.globalAlpha = 1; ctx.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); };
  img.src = url;
}
function setupTrace() {
  const c = document.getElementById('traceCanvas'); const ctx = c.getContext('2d');
  let drawing = false;
  const pos = e => {
    const r = c.getBoundingClientRect();
    const p = e.touches ? e.touches[0] : e;
    return [(p.clientX - r.left) * c.width / r.width, (p.clientY - r.top) * c.height / r.height];
  };
  const start = e => { drawing = true; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); e.preventDefault(); };
  const move = e => { if (!drawing) return; const [x, y] = pos(e); ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = '#1a1a1a'; ctx.lineTo(x, y); ctx.stroke(); e.preventDefault(); };
  const end = () => drawing = false;
  c.addEventListener('mousedown', start); c.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
  c.addEventListener('touchstart', start, { passive: false }); c.addEventListener('touchmove', move, { passive: false }); c.addEventListener('touchend', end);
  document.getElementById('traceClear').addEventListener('click', clearCanvas);
}


// ── 🏥 病院・妊娠・出産 ──
function rb(t){ return t.replace(/\{([^|}]+)\|([^}]+)\}/g,'<ruby>$1<rt>$2</rt></ruby>'); }
function plain(t){ return t.replace(/\{([^|}]+)\|[^}]+\}/g,'$1'); }
function md(t){ return t.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>'); }
function esc(t){ return t.replace(/&/g,'&amp;').replace(/</g,'&lt;'); }
function store(k,v){ try{ if(v===undefined) return JSON.parse(localStorage.getItem(k)||'{}'); localStorage.setItem(k,JSON.stringify(v)); }catch(e){ return {}; } }
function speak(t){ if(window.URDU_ONLINE&&window.urJaPlay){ window.urJaPlay(plain(t)); return; } try{ const u=new SpeechSynthesisUtterance(plain(t)); u.lang='ja-JP'; u.rate=.8; speechSynthesis.cancel(); speechSynthesis.speak(u);}catch(e){} }
function initHosp(){
  window._hospInit = true;
  document.querySelectorAll('#hospSub button').forEach(b=>b.addEventListener('click',()=>{
    document.querySelectorAll('#hospSub button').forEach(x=>x.classList.toggle('active',x===b)); showHosp(b.dataset.h);
  }));
  showHosp('papers');
}
function showHosp(w,H,boxId,pre){
  H=H||window.OUKA_HOSP; pre=pre||''; const box=document.getElementById(boxId||'hospBody'); let h='';
  if(w==='papers'){
    const done=store(pre+'ouka_ur_paper');
    h+='<div class="scenenote">時期の順に並べています。✔を付けると、このスマホに残ります（どこにも送られません）。</div>';
    H.papers.forEach((p,i)=>{
      h+=`<div class="pp"><span class="when">${esc(p.when)}</span><h3>${esc(p.title)}</h3><p>${md(esc(p.body))}</p><div class="urt">${p.ur}</div>`
        +(p.src?`<div class="src">出典：<a href="${p.src[1]}" target="_blank" rel="noopener">${esc(p.src[0])}</a></div>`:'')
        +`<label><input type="checkbox" data-i="${i}" ${done[i]?'checked':''}> 済んだ</label> ${repBtn(pre+'papers',i,p.title+' / '+p.ur)}</div>`;
    });
    box.innerHTML=h;
    box.querySelectorAll('input[type=checkbox]').forEach(c=>c.addEventListener('change',()=>{const d=store(pre+'ouka_ur_paper'); d[c.dataset.i]=c.checked; store(pre+'ouka_ur_paper',d);}));
  } else if(w==='scenes'){
    const ok=store(pre+'ouka_ur_say');
    H.scenes.forEach(sc=>{
      h+=`<div class="scenehd">${sc.icon} ${esc(sc.title)}</div>`+(sc.note?`<div class="scenenote">${esc(sc.note)}</div>`:'');
      sc.items.forEach((it,j)=>{ const k=sc.id+j;
        h+=`<div class="ph"><div class="ruby-ja">${rb(it.ja)}</div><div class="urt">${it.ur}</div><div class="acts"><button data-sp="${esc(it.ja).replace(/"/g,'&quot;')}">🔊 きく</button>${window.URDU_ONLINE?`<button data-uv="${it.ur.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">🔊 ウルドゥー語</button>`:''}<button data-k="${k}" class="${ok[k]?'done':''}">${ok[k]?'✔ 言えた':'言えた？'}</button>${repBtn(pre+'scenes',k,plain(it.ja)+' / '+it.ur)}</div></div>`; });
    });
    box.innerHTML=h;
    box.querySelectorAll('[data-sp]').forEach(b=>b.addEventListener('click',()=>speak(b.dataset.sp.replace(/&amp;/g,'&'))));
    box.querySelectorAll('[data-k]').forEach(b=>b.addEventListener('click',()=>{const d=store(pre+'ouka_ur_say'); d[b.dataset.k]=!d[b.dataset.k]; store(pre+'ouka_ur_say',d); b.classList.toggle('done',d[b.dataset.k]); b.textContent=d[b.dataset.k]?'✔ 言えた':'言えた？';}));
  } else if(w==='vocab'){
    h='<div class="vgrid">'+H.vocab.map(v=>`<div class="ph"><div class="ruby-ja" style="font-size:18px"><ruby>${esc(v.ja)}<rt>${esc(v.yomi)}</rt></ruby></div><div class="urt" style="font-size:17px">${v.ur}</div>${window.URDU_ONLINE?`<div class="acts"><button data-sp="${esc(v.ja).replace(/"/g,'&quot;')}">🔊 日本語</button><button data-uv="${v.ur.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">🔊 ウルドゥー語</button></div>`:''}${repBtn(pre+'vocab',v.ja,v.ja+' / '+v.ur)}</div>`).join('')+'</div>';
    box.innerHTML=h;
    box.querySelectorAll('[data-sp]').forEach(b=>b.addEventListener('click',()=>speak(b.dataset.sp)));
  } else {
    h='<div class="scenenote">どれも公的機関のページです（外部サイトが開きます）。</div>'+H.links.map(l=>`<a class="lk" href="${l.u}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join('');
    box.innerHTML=h;
  }
}


// ── 📘 今日の授業（アベス用・奥さん用）──
function initLesson(){
  window._lessonInit = true;
  const L=window.OUKA_LESSON; let P=(store('ouka_ur_lsP').p)||'abes', W=1, D=null;
  const wsel=document.getElementById('lsWeek');
  function fillWeeks(){ wsel.innerHTML=L[P].map(w=>`<option value="${w.n}">第${w.n}週：${esc(w.t)}</option>`).join(''); wsel.value=W; }
  function days(){ const w=L[P][W-1]; const done=store('ouka_ur_ls_'+P);
    document.getElementById('lsDays').innerHTML=w.days.map(d=>`<button data-d="${d}" class="${D===d?'active':''}">${done[d]?'✔ ':''}Day ${d}</button>`).join('');
    document.querySelectorAll('#lsDays button').forEach(b=>b.addEventListener('click',()=>{D=+b.dataset.d; days(); card();})); }
  function phrases(w,di){
    let pool=[];
    if(P==='abes') pool=w.ph.map(x=>({ja:x.ja,ur:x.ur}));
    else w.src.forEach(s=>{ const H=s[0]==='life'?window.OUKA_LIFE:window.OUKA_HOSP; const sc=H.scenes.find(x=>x.id===s[1]); if(sc) sc.items.forEach(i=>pool.push({ja:plain(i.ja),ur:i.ur})); });
    const n=pool.length, out=[]; for(let j=0;j<3;j++) out.push(pool[(di*3+j)%n]); return out;
  }
  function card(){
    const w=L[P][W-1]; if(D==null||w.days.indexOf(D)<0) D=w.days[0];
    const di=w.days.indexOf(D), x=L.days[String(D)], done=store('ouka_ur_ls_'+P), ph=phrases(w,di);
    const flow = P==='abes'
      ? [['教科書 '+x.lesson+' を読む・練習問題','40分'],['授業動画を見て、声をまねる（シャドーイング）','20分'],['今日の3フレーズ：声に出す→録音して聞く','20分'],['聞く：ゆっくりの日本語ニュース／歌（1曲）','15分'],['仕事の単語を5つ（紙に書く）','15分'],['今日の「ひとこと」を、実際に使う','10分']]
      : [['授業動画を見る','20分'],['教科書 '+x.lesson+'（文法だけ）','15分'],['今日の3フレーズを声に出す','15分'],['書き順：かなを7字','10分']];
    const total = P==='abes'?'約2時間':'約1時間';
    let h=`<div class="card"><h3>第${w.n}週・Day ${D}${x.test?'（確認テストの日）':''}</h3>`
     +`<p><b>📖 教科書：</b>${esc(x.lesson)}<br><span class="urt">${x.lu}</span></p>`
     +`<p><b>✍ 今日の文法：</b>${esc(x.g)}<br><span class="urt">${x.gu}</span></p>`
     +`<p><b>🎯 今週のテーマ：</b>${esc(w.t)}　<span class="urt" style="display:inline">${w.ut}</span></p>`
     +`<p><button class="rep" id="lsVid" style="margin:0">📺 その日の授業動画を見る</button></p></div>`;
    h+=`<div class="card"><h3>🗣 今日の3フレーズ</h3>`+ph.map((p,i)=>`<div class="ph"><div class="ruby-ja">${esc(p.ja)}</div><div class="urt">${p.ur}</div><div class="acts"><button data-sp="${esc(p.ja).replace(/"/g,'&quot;')}">🔊 きく</button></div></div>`).join('')+`</div>`;
    h+=`<div class="card"><h3>⏱ 今日の流れ（${total}）</h3><ol>`+flow.map(f=>`<li>${esc(f[0])}　<b>${f[1]}</b></li>`).join('')+`</ol>`
     +(x.test?`<p><b>今日は確認テストの日です。</b>わからなかった所に ✔ を付けて、次の週のはじめに もう一度。</p>`:'')
     +`<label><input type="checkbox" id="lsDone" ${done[D]?'checked':''}> 今日の授業が終わった</label></div>`;
    if(P==='abes'&&w.n===1) h=`<div class="note"><b>第1週は「いまの位置を測る」週です。</b>「📺 その日の授業動画」でDay60の確認を見て、教科書のL23〜L25の練習問題を解いてください。<b>8割できたら、第2週（Day61）から。</b>足りなければ、足りない所に戻ってから進みます。</div>`+h;
    document.getElementById('lessonBody').innerHTML=h;
    document.querySelectorAll('#lessonBody [data-sp]').forEach(b=>b.addEventListener('click',()=>speak(b.dataset.sp.replace(/&amp;/g,'&'))));
    document.getElementById('lsDone').addEventListener('change',e=>{const d=store('ouka_ur_ls_'+P); d[D]=e.target.checked; store('ouka_ur_ls_'+P,d); days();});
    document.getElementById('lsVid').addEventListener('click',()=>{ tab('ja'); loadDay(D); });
  }
  function setP(p){ P=p; W=1; D=null; store('ouka_ur_lsP',{p}); document.querySelectorAll('#lsPerson button').forEach(b=>b.classList.toggle('active',b.dataset.p===P)); fillWeeks(); days(); card(); }
  document.querySelectorAll('#lsPerson button').forEach(b=>b.addEventListener('click',()=>setP(b.dataset.p)));
  wsel.addEventListener('change',()=>{ W=+wsel.value; D=null; days(); card(); });
  setP(P);
}

// ── 🏠 くらし・役所 ──
function initLife(){
  window._lifeInit = true;
  document.querySelectorAll('#lifeSub button').forEach(b=>b.addEventListener('click',()=>{
    document.querySelectorAll('#lifeSub button').forEach(x=>x.classList.toggle('active',x===b)); showHosp(b.dataset.h,window.OUKA_LIFE,'lifeBody','life_');
  }));
  showHosp('papers',window.OUKA_LIFE,'lifeBody','life_');
}

// ── 📅 3月までの計画 ──
function initPlan(){
  window._planInit = true;
  const P=window.OUKA_PLAN, done=store('ouka_ur_plan'); let h='';
  h+=`<div class="note">${md(esc(P.intro))}</div><div class="card"><h3>先に、正直なこと</h3>`+P.honest.map(x=>`<p>${md(esc(x))}</p>`).join('')+'</div>';
  P.tracks.forEach(t=>{
    h+=`<div class="card"><h3>${esc(t.name)}</h3><p><b>目標：</b>${esc(t.goal)}</p><p><b>ペース：</b>${esc(t.pace)}</p><ul>`+t.ids.map(i=>`<li><b>${esc(i[0])}</b>：${md(esc(i[1]))}</li>`).join('')+'</ul></div>';
  });
  h+='<div class="card"><h3>13週の予定（✔を付けると、このスマホに残ります）</h3><div style="overflow-x:auto"><table class="plantbl"><tr><th>週</th><th>日付</th><th>テーマ</th><th>奥さん</th><th>アベス</th></tr>';
  P.weeks.forEach((w,i)=>{ h+=`<tr class="${done[i]?'wdone':''}"><td><label><input type="checkbox" data-w="${i}" ${done[i]?'checked':''}> ${esc(w[0])}</label></td><td>${esc(w[1])}</td><td>${md(esc(w[2]))}</td><td>${md(esc(w[3]))}</td><td>${md(esc(w[4]))}</td></tr>`; });
  h+='</table></div></div>';
  h+='<div class="card"><h3>3月末の合格ライン</h3>'+P.checks.map(c=>`<p><b>${esc(c[0])}</b><br>${md(esc(c[1]))}</p>`).join('')+'</div>';
  h+='<div class="card"><h3>これから決めること（代表）</h3><ul>'+P.need.map(x=>`<li>${md(esc(x))}</li>`).join('')+'</ul></div>';
  document.getElementById('planBody').innerHTML=h;
  document.querySelectorAll('#planBody input[data-w]').forEach(c=>c.addEventListener('change',()=>{const d=store('ouka_ur_plan'); d[c.dataset.w]=c.checked; store('ouka_ur_plan',d); c.closest('tr').classList.toggle('wdone',c.checked);}));
}

// ── 🎵 歌・アニメ・映画 ──
function initMedia(){
  window._mediaInit = true;
  document.querySelectorAll('#mediaSub button').forEach(b=>b.addEventListener('click',()=>{
    document.querySelectorAll('#mediaSub button').forEach(x=>x.classList.toggle('active',x===b)); showMedia(b.dataset.h);
  }));
  showMedia('how');
}
function showMedia(w){
  const M=window.OUKA_MEDIA, box=document.getElementById('mediaBody'); let h='';
  const done=store('ouka_ur_media');
  if(w==='how'){
    h=M.how.map(x=>`<div class="card"><h3>${esc(x.t)}</h3><p>${md(esc(x.b))}</p><div class="urt">${x.ur}</div></div>`).join('')+`<div class="card"><h3>見る順番</h3><p>${esc(M.order)}</p></div>`;
  } else if(w==='weeks'){
    h='<div class="scenenote">1週間に1曲。月曜に意味を読む→毎日1回聞く→水曜からいっしょに言う→金曜に1番だけ。</div><table class="plantbl"><tr><th>週</th><th>日付</th><th>歌</th></tr>'+M.weeks.map(x=>`<tr><td>${esc(x.w)}</td><td>${esc(x.d)}</td><td>${esc(x.s)}</td></tr>`).join('')+'</table>';
  } else {
    h=M[w].map((it,i)=>{ const k=w+i;
      return `<div class="card"><h3>${esc(it.t)}</h3><p style="font-size:12px;color:#666">${esc(it.who)}｜むずかしさ：<b>${esc(it.lv)}</b></p><p>${it.tags.map(t=>'<span class="when">'+esc(t)+'</span> ').join('')}</p>`
        +`<p><b>どんな ${w==='songs'?'歌':w==='anime'?'お話':'映画'}？</b><br>${md(esc(it.sum))}</p><p><b>どうして おすすめ？</b><br>${md(esc(it.why))}</p>`
        +`<div class="urt">${it.ur}</div><p><b>おぼえたい ことば</b><br>${it.words.map(x=>`<span class="ph" style="display:inline-block;margin:2px"><ruby>${esc(x[0])}<rt>${esc(x[1])}</rt></ruby> <span class="urt" style="font-size:15px">${x[2]}</span></span>`).join('')}</p>`
        +`<p style="font-size:13px">⚠ ${md(esc(it.care))}</p><label><input type="checkbox" data-k="${k}" ${done[k]?'checked':''}> ${w==='songs'?'聞いた':'見た'}</label> ${repBtn('media_'+w,i,it.t)}</div>`; }).join('');
  }
  box.innerHTML=h;
  box.querySelectorAll('input[data-k]').forEach(c=>c.addEventListener('change',()=>{const d=store('ouka_ur_media'); d[c.dataset.k]=c.checked; store('ouka_ur_media',d);}));
}

// ── N2への道 ──
function initN2(){
  window._n2Init = true;
  const st=[
   ["いま：ひらがな・カタカナ → やさしい日本語（N5）","「書き順」タブでひらがな・カタカナ。同時に「病院」の言い方を声に出す。病院・役所の日本語は、ほとんどN5〜N4のことばです。ここから始めるのが近道。"],
   ["日本語128日（N5 → N4）","「日本語128日」タブ。1日1ページ。妊娠中・産後は体を優先。<b>1日20〜30分でも、毎日続けるほうが強い。</b>休んだ日は気にせず、次の日にそのDayから。"],
   ["N3（このアプリには、まだ教材がありません）","N4が見えてきたら、次の教材を決めます（桜花で作る／市販を使う）。ここで勝手に作ったふりはしません。"],
   ["N2（最終目標）","N2は仕事で使える日本語の入口です。N2まで合計約2,200時間が桜花の目安です。<b>1日1時間なら約6年、1日2時間なら約3年。</b>「1年でN2」は約束できません。妊娠・出産・育児の時期に合わせて、無理のない速さで。"],
  ];
  document.getElementById('n2Body').innerHTML=
   '<div class="note">N2までの道のりです。試験に合格するかどうかは、勉強の量と本人しだいで、保証はできません。</div>'
   +st.map((x,i)=>`<div class="n2st"><h3>${i+1}. ${x[0]}</h3><p>${x[1]}</p></div>`).join('')
   +'<div class="n2st"><h3>試験について</h3><p>JLPT（日本語能力試験）は、日本では年2回（7月・12月）。日程・会場・申込みは必ず公式サイトで。<br><a href="https://www.jlpt.jp/" target="_blank" rel="noopener">JLPT公式サイト</a>／<a href="https://www.jlpt.jp/samples/sampleindex.html" target="_blank" rel="noopener">公式の問題例（N5〜N1・無料）</a></p></div>';
}

// ── ② 日本人がウルドゥー語を学ぶ：単語カード ──
let vocabFiltered = [], vocabIdx = 0;
function initVocab() {
  const cats = [...new Set(window.OUKA_URDU_VOCAB.map(v => v.cat))];
  const wrap = document.getElementById('vocabCats');
  const names = { greeting: 'あいさつ', number: '数字', car: '車関連', work: '仕事' };
  const mk = (cat, label) => {
    const b = document.createElement('button'); b.textContent = label; b.dataset.cat = cat || '';
    b.addEventListener('click', () => { document.querySelectorAll('#vocabCats button').forEach(x => x.classList.remove('active')); b.classList.add('active'); filterVocab(cat); });
    return b;
  };
  wrap.appendChild(mk('', 'ぜんぶ'));
  cats.forEach(c => wrap.appendChild(mk(c, names[c] || c)));
  wrap.children[0].classList.add('active');
  filterVocab('');
}
function filterVocab(cat) {
  vocabFiltered = cat ? window.OUKA_URDU_VOCAB.filter(v => v.cat === cat) : window.OUKA_URDU_VOCAB.slice();
  vocabIdx = 0;
  renderFlash();
}
function renderFlash() {
  const v = vocabFiltered[vocabIdx];
  const el = document.getElementById('flash');
  el.classList.remove('flip');
  el.innerHTML = `<div class="ur">${v.ur}</div><div class="roman">${v.roman}</div><div class="ja">${v.ja}</div><div class="jaYomi">${v.jaYomi}</div>`;
  document.getElementById('flashPos').textContent = (vocabIdx + 1) + ' / ' + vocabFiltered.length;
}
function setupFlash() {
  document.getElementById('flash').addEventListener('click', e => e.currentTarget.classList.toggle('flip'));
  document.getElementById('flashPrev').addEventListener('click', () => { vocabIdx = (vocabIdx - 1 + vocabFiltered.length) % vocabFiltered.length; renderFlash(); });
  document.getElementById('flashNext').addEventListener('click', () => { vocabIdx = (vocabIdx + 1) % vocabFiltered.length; renderFlash(); });
}

function oukaStart() {
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => tab(b.dataset.tab)));
  setupDaySelect();
  setupO();
  setupTrace();
  initVocab();
  setupFlash();
  let startTab = 'lesson';
  try { startTab = localStorage.getItem('ouka_ur_tab') || 'lesson'; } catch (e) {}
  tab(startTab);
  let startDay = 1;
  try { startDay = parseInt(localStorage.getItem('ouka_ur_day'), 10) || 1; } catch (e) {}
  loadDay(startDay);
}
window.ouka_start = oukaStart;
window.addEventListener('DOMContentLoaded', () => { if (!window.URDU_ONLINE) oukaStart(); });

// ── ふりがな：画面の漢字すべてに、上に ふりがな（<ruby>）を付ける ──
// 辞書＝data/yomi_ur.js（_build/ふりがなの辞書を作る.py）。すでに <ruby> の中は そのまま。辞書に無い漢字は何もしない。
(function(){
  var RUNRE=/[一-鿿々ぁ-んァ-ヶー、。！？「」・（）0-9０-９A-Za-z]+/g, KJ=/[一-鿿々]/;
  function escH(t){ return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function tokenFallback(run){
    var T=window.OUKA_YOMI_T||{}, keys=window._yomiKeys||(window._yomiKeys=Object.keys(T).sort(function(a,b){return b.length-a.length;}));
    var out='', i=0;
    while(i<run.length){
      var hit=null;
      if(KJ.test(run.charAt(i))){ for(var k=0;k<keys.length;k++){ if(run.startsWith(keys[k],i)){ hit=keys[k]; break; } } }
      if(hit){ out+=T[hit]; i+=hit.length; } else { out+=escH(run.charAt(i)); i++; }
    }
    return out;
  }
  window.furiganaHtml=function(text){
    var M=window.OUKA_YOMI||{}, out='', last=0, m; RUNRE.lastIndex=0;
    while((m=RUNRE.exec(text))){
      out+=escH(text.slice(last,m.index));
      out+= !KJ.test(m[0]) ? escH(m[0]) : (M[m[0]]!==undefined ? M[m[0]] : tokenFallback(m[0]));
      last=m.index+m[0].length;
    }
    return out+escH(text.slice(last));
  };
  var busy=false;
  window.furiganaScan=function(root){
    if(!window.OUKA_YOMI||busy) return; busy=true;
    try{
      root=root||document.body; var nodes=[];
      var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
        if(!KJ.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        for(var p=n.parentNode;p&&p!==document.body;p=p.parentNode){ var t=p.tagName; if(t==='RT'||t==='RUBY'||t==='RP'||t==='SCRIPT'||t==='STYLE'||t==='TEXTAREA'||t==='INPUT'||t==='OPTION') return NodeFilter.FILTER_REJECT; }
        return NodeFilter.FILTER_ACCEPT; }});
      while(w.nextNode()) nodes.push(w.currentNode);
      nodes.forEach(function(n){ var tpl=document.createElement('template'); tpl.innerHTML=window.furiganaHtml(n.nodeValue); n.replaceWith(tpl.content); });
    } finally { busy=false; }
  };
  var timer=null;
  function later(){ clearTimeout(timer); timer=setTimeout(function(){ window.furiganaScan(); },40); }
  window.addEventListener('DOMContentLoaded',function(){
    new MutationObserver(function(){ if(!busy) later(); }).observe(document.body,{childList:true,subtree:true,characterData:true});
    later();
  });
})();

// ── 🖼 絵カード：絵だけの画像＋文字は本物のテキスト（絵は全言語・全媒体で使い回す） ──
function initEcard(){
  window._ecardInit = true;
  const D = window.OUKA_ECARD || [], cats = ['全部'].concat([...new Set(D.map(x => x.cat))]);
  let cat = '全部';
  const cEl = document.getElementById('ecardCats'), gEl = document.getElementById('ecardGrid'), q = document.getElementById('ecardQuiz');
  function rub(x){ return x.k ? '<ruby>' + x.k + '<rt>' + x.y + '</rt></ruby>' : x.y; }
  function draw(){
    cEl.innerHTML = cats.map(c => '<button class="ecc' + (c === cat ? ' on' : '') + '" data-c="' + c + '">' + c + '</button>').join('');
    cEl.querySelectorAll('button').forEach(b => b.onclick = () => { cat = b.dataset.c; draw(); });
    gEl.innerHTML = D.filter(x => cat === '全部' || x.cat === cat).map((x, i) =>
      '<div class="eccard' + (q.checked ? ' hide' : '') + '"><img src="' + x.img + '" alt=""><div class="ecj">' + rub(x) + '</div>' +
      '<div class="ecs"><div class="ecr">' + x.r + ' · ' + x.en + '</div><div class="ecu" lang="ur" dir="rtl">' + x.ur + '</div></div></div>').join('');
    gEl.querySelectorAll('.eccard').forEach(c => c.onclick = () => c.classList.toggle('hide'));
  }
  q.onchange = draw; draw();
}
