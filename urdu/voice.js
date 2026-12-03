// ウルドゥー語の声：録音 → 非公開の置き場へ保存 → 録音があるところから AI の声が人の声に入れ替わる
// ★ネパール語アプリ・iv とは別。使うのは urdu-private の voice/<ユーザー名>/ だけ。
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var A = null;            // online.js から渡される {URL,KEY,token,user}
  var have = {};           // hash -> {user, name}  置き場にある声
  var PREFER = ['abeswife', 'abes'];   // 同じ文を両方録ったら 奥さんの声を先に使う
  var cache = {};          // hash -> blob URL
  var audio = null;
  var recState = null;

  function h(t) { var x = 2166136261; t = String(t).replace(/\s+/g, ' ').trim(); for (var i = 0; i < t.length; i++) { x ^= t.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(16); }
  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function plain(t) { return String(t).replace(/\{([^|}]*)\|[^}]*\}/g, '$1'); }

  function items() {
    var out = [], seen = {};
    function add(ur, ja, grp) { var k = h(ur); if (!ur || seen[k]) return; seen[k] = 1; out.push({ k: k, ur: ur, ja: ja, grp: grp }); }
    var H = window.OUKA_HOSP;
    if (H) { H.scenes.forEach(function (s) { s.items.forEach(function (it) { add(it.ur, plain(it.ja), '💬 ' + s.title); }); }); H.vocab.forEach(function (v) { add(v.ur, v.ja, '📚 単語'); }); }
    (window.OUKA_URDU_VOCAB || []).forEach(function (v) { add(v.ur, v.ja, '🙂 基礎30語'); });
    return out;
  }

  async function authed(path, opt) {
    var t = await A.token(); opt = opt || {}; opt.headers = Object.assign({ apikey: A.KEY, Authorization: 'Bearer ' + t }, opt.headers || {});
    return fetch(A.URL + path, opt);
  }
  async function refresh() {
    have = {};
    for (var i = 0; i < PREFER.length; i++) {
      try {
        var r = await authed('/storage/v1/object/list/urdu-private', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'voice/' + PREFER[i] + '/', limit: 1000 }) });
        if (!r.ok) continue;
        (await r.json()).forEach(function (o) { var k = o.name.replace(/\.[a-z0-9]+$/, ''); if (!have[k]) have[k] = { user: PREFER[i], name: o.name }; });
      } catch (e) {}
    }
    // 他のアカウントの声（管理者など）も拾う
    var u = A.user();
    if (PREFER.indexOf(u) < 0) {
      try {
        var r2 = await authed('/storage/v1/object/list/urdu-private', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'voice/' + u + '/', limit: 1000 }) });
        if (r2.ok) (await r2.json()).forEach(function (o) { var k = o.name.replace(/\.[a-z0-9]+$/, ''); if (!have[k]) have[k] = { user: u, name: o.name }; });
      } catch (e) {}
    }
  }

  async function blobFor(k) {
    if (cache[k]) return cache[k];
    var v = have[k]; if (!v) return null;
    var r = await authed('/storage/v1/object/authenticated/urdu-private/voice/' + v.user + '/' + v.name);
    if (!r.ok) return null;
    var b = await r.blob(); cache[k] = URL.createObjectURL(b); return cache[k];
  }
  // 再生は1つの audio を使い回す。iPhone は「押した直後」に一度鳴らした audio でないと、読み込み後に音が出ないので、先に無音を鳴らす
  var SILENT = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
  var seq = 0;
  // iPhone のマナーモードでも鳴るように「再生」の音として扱う（対応している機種だけ）
  function session(t) { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) {} }
  // 再生バーを画面の下に出す＝自動で鳴らない時も ▶ を直接押せる
  function player() {
    if (!audio) {
      audio = document.createElement('audio'); audio.id = 'vPlayer'; audio.controls = true; audio.preload = 'auto'; audio.setAttribute('playsinline', '');
      audio.style.display = 'none'; if (document.body) document.body.appendChild(audio);
    }
    return audio;
  }
  function stop() { try { if (audio) audio.pause(); if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {} }
  function unlock() { stop(); session('playback'); var a = player(); try { a.src = SILENT; var p = a.play(); if (p) p.catch(function () {}); } catch (e) {} return ++seq; }
  async function ttsFor(k) {
    var c = 'tts_' + k; if (cache[c]) return cache[c];
    var r = await authed('/storage/v1/object/authenticated/urdu-private/tts/' + k + '.mp3');
    if (!r.ok) return null;
    cache[c] = URL.createObjectURL(await r.blob()); return cache[c];
  }
  function sound(url, my) { if (my !== seq) return; var a = player(); a.style.display = 'block'; a.src = url; var p = a.play(); if (p) p.catch(function () { toast('自動で鳴りませんでした。下の ▶ を押してください。'); }); }
  function toast(t) { var e = $('vToast'); if (!e) { e = document.createElement('div'); e.id = 'vToast'; document.body.appendChild(e); } e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(function () { e.style.display = 'none'; }, 4000); }
  function device(text, lang) { try { var s = new SpeechSynthesisUtterance(text); s.lang = lang; s.rate = .85; speechSynthesis.speak(s); } catch (e) { toast('音が出せませんでした。ネットを確認してください。'); } }
  // 人の声があればそれ、無ければ 作っておいた AI の声（それも無ければ端末の声）
  async function play(ur) {
    var my = unlock(), k = h(ur), u = null;
    try { u = await blobFor(k); } catch (e) {}
    if (u) { sound(u, my); return 'human'; }
    try { u = await ttsFor(k); } catch (e) {}
    if (u) sound(u, my); else device(ur, 'ur-PK');
    return 'ai';
  }
  // 日本語の「きく」
  window.urJaPlay = async function (text) {
    var my = unlock(), u = null;
    try { u = await ttsFor('ja_' + h(text)); } catch (e) {}
    if (u) sound(u, my); else device(text, 'ja-JP');
  };
  window.urVoicePlay = play;

  // ---- 録音 ----
  function pickMime() {
    var c = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < c.length; i++) { try { if (window.MediaRecorder && MediaRecorder.isTypeSupported(c[i])) return c[i]; } catch (e) {} }
    return '';
  }
  function extOf(m) { return /mp4/.test(m) ? 'm4a' : /ogg/.test(m) ? 'ogg' : 'webm'; }
  var mine = {};   // k -> {blob, mime}  このスマホで録った物（送信前後とも）

  async function startRec(k, btn) {
    if (recState) return;
    var stream;
    stop(); session('play-and-record');
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { say(k, 'マイクの許可が必要です。ブラウザの設定で許可してください。', true); return; }
    var mime = pickMime(), rec;
    try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); } catch (e) { say(k, 'この端末では録音できません。', true); return; }
    var chunks = [], t0 = Date.now();
    rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
    rec.onstop = function () {
      stream.getTracks().forEach(function (t) { t.stop(); });
      recState = null; session('playback');
      var type = rec.mimeType || mime || 'audio/webm', b = new Blob(chunks, { type: type });
      if (Date.now() - t0 < 700 || b.size < 1500) { render(); say(k, '短すぎます。もう一度。', true); return; }
      mine[k] = { blob: b, mime: type };
      upload(k);
    };
    recState = { rec: rec, k: k };
    rec.start();
    btn.textContent = '■ 止める'; btn.classList.add('recording');
  }
  function stopRec() { if (recState) { try { recState.rec.stop(); } catch (e) {} } }

  async function upload(k) {
    var m = mine[k]; if (!m) return;
    var u = A.user(), name = k + '.' + extOf(m.mime), path = '/storage/v1/object/urdu-private/voice/' + u + '/' + name;
    say(k, '保存しています…');
    try {
      var r = await authed(path, { method: 'POST', headers: { 'Content-Type': m.mime.split(';')[0], 'x-upsert': 'true' }, body: m.blob });
      if (!r.ok) throw new Error(r.status);
      // 同じ文に別の拡張子の古い声があれば残るが、新しいほうを使えるよう have を更新
      have[k] = { user: u, name: name }; delete cache[k];
      if (m.blob) cache[k] = URL.createObjectURL(m.blob);
      render(); say(k, '保存しました ✔', false);
    } catch (e) { say(k, '保存できませんでした。ネットを確認してもう一度。（下の「📤 WhatsAppで送る」でも渡せます）', true); }
  }
  function say(k, t, bad) { var e = document.querySelector('[data-msg="' + k + '"]'); if (e) { e.textContent = t; e.className = 'vmsg' + (bad ? ' bad' : ''); } }

  function render() {
    var box = $('recBody'); if (!box) return;
    var L = items(), n = 0, html = '', last = '';
    L.forEach(function (it) { if (have[it.k] || mine[it.k]) n++; });
    html += '<div class="vprog"><b>' + n + '</b> / ' + L.length + ' 録音済み<span class="bar"><i style="width:' + Math.round(100 * n / Math.max(1, L.length)) + '%"></i></span></div>';
    L.forEach(function (it) {
      if (it.grp !== last) { html += '<div class="scenehd">' + esc(it.grp) + '</div>'; last = it.grp; }
      var done = have[it.k] || mine[it.k];
      html += '<div class="ph"><div class="urt">' + esc(it.ur) + '</div><div style="font-size:12px;color:var(--sub);margin-top:2px">' + esc(it.ja) + '</div>'
        + '<div class="acts"><button class="vrec" data-rec="' + it.k + '">🎙 録音</button><button data-vp="' + it.k + '" ' + (done ? '' : 'disabled') + '>▶ 聞く</button><span class="vtag ' + (done ? 'ok' : '') + '">' + (done ? '✔ 録音済み' : 'AIの声') + '</span></div>'
        + '<div class="vmsg" data-msg="' + it.k + '"></div></div>';
    });
    box.innerHTML = html;
  }

  // ---- WhatsApp ----
  async function shareAll() {
    var files = [];
    var ks = Object.keys(mine);
    ks.forEach(function (k) { files.push(new File([mine[k].blob], 'ur_' + k + '.' + extOf(mine[k].mime), { type: mine[k].mime.split(';')[0] })); });
    var out = $('recShareMsg');
    if (!files.length) { out.textContent = 'このスマホで録った声がまだありません。'; return; }
    try {
      if (navigator.canShare && navigator.canShare({ files: files })) { await navigator.share({ files: files, title: 'OUKA Urdu voice', text: 'OUKA Urdu voice (' + files.length + ')' }); out.textContent = '共有画面を開きました。WhatsAppを選んでください。'; return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    out.textContent = 'この端末では共有できません。保存は自動で済んでいます。';
  }

  function build() {
    if ($('tab-rec')) return;
    var nav = document.querySelector('nav');
    var b = document.createElement('button'); b.dataset.tab = 'rec'; b.textContent = '🎙 声を録る'; nav.appendChild(b);
    var s = document.createElement('section'); s.id = 'tab-rec'; s.className = 'tab';
    s.innerHTML = '<div class="note"><b>やり方</b>：🎙 を押して、ウルドゥー語を<b>ふつうの速さではっきり1回</b>言い、■ で止めます。自動で保存されます。<b>録音した文から、アプリの声がAIからあなたの声に変わります</b>（録っていない文はAIの声のまま）。言い方が変だと思ったら、そのまま正しい言い方で録って、右下の「✏️ 間違いを送る」で教えてください。静かな場所で。</div>'
      + '<div class="card"><button class="btn" id="recShare">📤 WhatsAppで送る（このスマホで録った声）</button><div id="recShareMsg" class="vmsg"></div></div><div id="recBody"></div>';
    document.querySelector('.tab').parentNode.appendChild(s);
    b.addEventListener('click', function () { document.querySelectorAll('nav button').forEach(function (x) { x.classList.toggle('active', x === b); }); document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.id === 'tab-rec'); }); render(); });
    $('recShare').addEventListener('click', shareAll);
    s.addEventListener('click', function (e) {
      var r = e.target.closest('[data-rec]'); if (r) { if (recState) { stopRec(); } else { startRec(r.dataset.rec, r); } return; }
      var p = e.target.closest('[data-vp]'); if (p) { var k = p.dataset.vp; if (mine[k]) { var my = unlock(); sound(URL.createObjectURL(mine[k].blob), my); } else { var it = items().filter(function (x) { return x.k === k; })[0]; if (it) play(it.ur); } }
    });
  }

  window.urVoiceInit = async function (auth) { A = auth; build(); await refresh(); render(); };

  // 病院タブなどの「🔊 ウルドゥー語」ボタン
  document.addEventListener('click', async function (e) {
    var b = e.target.closest && e.target.closest('[data-uv]'); if (!b) return;
    var r = await play(b.dataset.uv.replace(/&amp;/g, '&'));
    var tag = b.parentNode.querySelector('.vtag'); if (tag) { tag.textContent = r === 'human' ? '✔ 人の声' : 'AIの声'; tag.className = 'vtag ' + (r === 'human' ? 'ok' : ''); }
  });
})();
