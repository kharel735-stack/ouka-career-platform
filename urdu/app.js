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
function showHosp(w){
  const H=window.OUKA_HOSP, box=document.getElementById('hospBody'); let h='';
  if(w==='papers'){
    const done=store('ouka_ur_paper');
    h+='<div class="scenenote">時期の順に並べています。✔を付けると、このスマホに残ります（どこにも送られません）。</div>';
    H.papers.forEach((p,i)=>{
      h+=`<div class="pp"><span class="when">${esc(p.when)}</span><h3>${esc(p.title)}</h3><p>${md(esc(p.body))}</p><div class="urt">${p.ur}</div>`
        +(p.src?`<div class="src">出典：<a href="${p.src[1]}" target="_blank" rel="noopener">${esc(p.src[0])}</a></div>`:'')
        +`<label><input type="checkbox" data-i="${i}" ${done[i]?'checked':''}> 済んだ</label> ${repBtn('papers',i,p.title+' / '+p.ur)}</div>`;
    });
    box.innerHTML=h;
    box.querySelectorAll('input[type=checkbox]').forEach(c=>c.addEventListener('change',()=>{const d=store('ouka_ur_paper'); d[c.dataset.i]=c.checked; store('ouka_ur_paper',d);}));
  } else if(w==='scenes'){
    const ok=store('ouka_ur_say');
    H.scenes.forEach(sc=>{
      h+=`<div class="scenehd">${sc.icon} ${esc(sc.title)}</div>`+(sc.note?`<div class="scenenote">${esc(sc.note)}</div>`:'');
      sc.items.forEach((it,j)=>{ const k=sc.id+j;
        h+=`<div class="ph"><div class="ruby-ja">${rb(it.ja)}</div><div class="urt">${it.ur}</div><div class="acts"><button data-sp="${esc(it.ja).replace(/"/g,'&quot;')}">🔊 きく</button>${window.URDU_ONLINE?`<button data-uv="${it.ur.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">🔊 ウルドゥー語</button>`:''}<button data-k="${k}" class="${ok[k]?'done':''}">${ok[k]?'✔ 言えた':'言えた？'}</button>${repBtn('scenes',k,plain(it.ja)+' / '+it.ur)}</div></div>`; });
    });
    box.innerHTML=h;
    box.querySelectorAll('[data-sp]').forEach(b=>b.addEventListener('click',()=>speak(b.dataset.sp.replace(/&amp;/g,'&'))));
    box.querySelectorAll('[data-k]').forEach(b=>b.addEventListener('click',()=>{const d=store('ouka_ur_say'); d[b.dataset.k]=!d[b.dataset.k]; store('ouka_ur_say',d); b.classList.toggle('done',d[b.dataset.k]); b.textContent=d[b.dataset.k]?'✔ 言えた':'言えた？';}));
  } else if(w==='vocab'){
    h='<div class="vgrid">'+H.vocab.map(v=>`<div class="ph"><div class="ruby-ja" style="font-size:18px"><ruby>${esc(v.ja)}<rt>${esc(v.yomi)}</rt></ruby></div><div class="urt" style="font-size:17px">${v.ur}</div>${window.URDU_ONLINE?`<div class="acts"><button data-sp="${esc(v.ja).replace(/"/g,'&quot;')}">🔊 日本語</button><button data-uv="${v.ur.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">🔊 ウルドゥー語</button></div>`:''}${repBtn('vocab',v.ja,v.ja+' / '+v.ur)}</div>`).join('')+'</div>';
    box.innerHTML=h;
    box.querySelectorAll('[data-sp]').forEach(b=>b.addEventListener('click',()=>speak(b.dataset.sp)));
  } else {
    h='<div class="scenenote">どれも公的機関のページです（外部サイトが開きます）。</div>'+H.links.map(l=>`<a class="lk" href="${l.u}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join('');
    box.innerHTML=h;
  }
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
  let startTab = 'hosp';
  try { startTab = localStorage.getItem('ouka_ur_tab') || 'hosp'; } catch (e) {}
  tab(startTab);
  let startDay = 1;
  try { startDay = parseInt(localStorage.getItem('ouka_ur_day'), 10) || 1; } catch (e) {}
  loadDay(startDay);
}
window.ouka_start = oukaStart;
window.addEventListener('DOMContentLoaded', () => { if (!window.URDU_ONLINE) oukaStart(); });
