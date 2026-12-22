// ウルドゥー語アプリ オンライン版：ログイン（Supabase）＋教材の読み込み＋動画の署名URL＋「間違いを送る」
// ★ネパール語アプリ・OUKA PLATFORM（iv）とは別。使うのは urdu_ で始まるテーブルと urdu-private の置き場だけ。
(function () {
  var URL = 'https://zolhsqgmgrdjbkeywrnx.supabase.co';
  var KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpvbGhzcWdtZ3JkamJrZXl3cm54Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkzOTQ4OTksImV4cCI6MjEwNDk3MDg5OX0.xuqfdRJk2c8G7OwW-5iOoqRb3vDlDff6iDBg2TfRmIE';
  var DOMAIN = '@urdu.ouka-app.example';
  var FILES = ['lessons_ur.js', 'kana_strokes.js', 'urdu_vocab.js', 'hospital_ur.js', 'life_ur.js', 'plan_ur.js', 'media_ur.js', 'lesson_ur.js', 'yomi_ur.js', 'ecard_ur.js', 'kotoba.js', 'kotoba_ui.js'];
  var $ = function (id) { return document.getElementById(id); };
  var sess = null;
  window.URDU_ONLINE = true;

  function save() { try { localStorage.setItem('urdu_sess', JSON.stringify(sess)); } catch (e) {} }
  function load() { try { sess = JSON.parse(localStorage.getItem('urdu_sess') || 'null'); } catch (e) { sess = null; } }
  function post(path, body, token) {
    return fetch(URL + path, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + (token || KEY), 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(body) });
  }
  function keep(j) { sess = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() / 1000 + (j.expires_in || 3600), user: sess && sess.user }; save(); }
  async function token() {
    if (!sess) throw new Error('no session');
    if (sess.exp - 60 < Date.now() / 1000) {
      var r = await post('/auth/v1/token?grant_type=refresh_token', { refresh_token: sess.refresh });
      if (!r.ok) { sess = null; save(); throw new Error('expired'); }
      keep(await r.json());
    }
    return sess.access;
  }
  async function get(path) {
    var t = await token();
    return fetch(URL + path, { headers: { apikey: KEY, Authorization: 'Bearer ' + t } });
  }
  function msg(t, bad) { var e = $('lgMsg'); e.textContent = t; e.className = bad ? 'bad' : ''; }

  async function login(u, p) {
    u = (u || '').trim().toLowerCase();
    if (!u || !p) { msg('ユーザー名とパスワードを入れてください。', true); return; }
    msg('確認しています…');
    var r;
    try { r = await post('/auth/v1/token?grant_type=password', { email: u + DOMAIN, password: p }); }
    catch (e) { msg('ネットにつながりません。つながってからもう一度。', true); return; }
    if (!r.ok) { msg('ユーザー名かパスワードが違います。（نام یا پاس ورڈ غلط ہے）', true); return; }
    var j = await r.json(); sess = { user: u }; keep(j);
    await enter();
  }
  async function enter() {
    try {
      msg('教材を読み込んでいます…');
      var m = await get('/rest/v1/urdu_members?select=username,display_name,is_admin,enabled');
      var rows = m.ok ? await m.json() : [];
      if (!rows.length || !rows[0].enabled) { msg('このアカウントは使えません。送ってくれた人に聞いてください。', true); return; }
      sess.user = rows[0].username; sess.admin = rows[0].is_admin; save();
      var t = await token();
      for (var i = 0; i < FILES.length; i++) {
        var f = await fetch(URL + '/storage/v1/object/authenticated/urdu-private/data/' + FILES[i], { headers: { apikey: KEY, Authorization: 'Bearer ' + t } });
        if (!f.ok) throw new Error('教材 ' + FILES[i] + ' (' + f.status + ')');
        (0, eval)(await f.text());
      }
      $('login').style.display = 'none'; $('who').textContent = sess.user; $('logout').style.display = ''; $('repFab').style.display = '';
      window.ouka_start();
      if (window.urVoiceInit) window.urVoiceInit({ URL: URL, KEY: KEY, token: token, user: function () { return sess.user; } });
    } catch (e) {
      msg('入れませんでした。もう一度やってみてください。（' + (e && e.message || e) + '）', true);
    }
  }

  // 動画：非公開の置き場から 署名つきURLをもらって再生
  window.videoSrc = async function (v, name) {
    try {
      var t = await token();
      var r = await post('/storage/v1/object/sign/urdu-private/videos/' + name + '.mp4', { expiresIn: 3600 }, t);
      if (!r.ok) throw new Error('nofile');
      var j = await r.json();
      v.src = URL + '/storage/v1' + j.signedURL;
    } catch (e) { if (v.onerror) v.onerror(); }
  };

  // 間違いを送る
  var cur = { area: '', key: '' };
  function context() {
    var tabBtn = document.querySelector('nav button.active'); var area = tabBtn ? tabBtn.dataset.tab : '';
    var key = '';
    if (area === 'ja') key = 'Day ' + ($('daySelect') ? $('daySelect').value : '');
    if (area === 'kana') key = 'O' + ($('oSelect') ? $('oSelect').value : '') + ' / ' + (document.querySelector('#kvRoman') || {}).textContent;
    if (area === 'life') { var s2 = document.querySelector('#lifeSub .active'); key = s2 ? s2.dataset.h : ''; }
    if (area === 'hosp') { var s = document.querySelector('#hospSub .active'); key = s ? s.dataset.h : ''; }
    return { area: area, key: key };
  }
  function openRep(area, key, shown) {
    var sel = (window.getSelection && String(window.getSelection())) || '';
    cur = { area: area, key: key };
    $('repWhere').textContent = area + (key ? ' ／ ' + key : '');
    $('repShown').value = sel.trim() || shown || '';
    $('repSug').value = ''; $('repNote').value = ''; $('repOut').textContent = '';
    $('repDlg').style.display = 'flex';
  }
  async function sendRep() {
    var sug = $('repSug').value.trim(), note = $('repNote').value.trim(), shown = $('repShown').value.trim();
    if (!sug && !note) { $('repOut').textContent = '正しい言い方か、ひとことを書いてください。'; $('repOut').className = 'bad'; return; }
    $('repOut').textContent = '送っています…'; $('repOut').className = '';
    try {
      var t = await token();
      var r = await post('/rest/v1/urdu_reports', { user_id: JSON.parse(atob(t.split('.')[1])).sub, username: sess.user, area: cur.area, item_key: cur.key, shown: shown.slice(0, 2000), suggestion: sug.slice(0, 2000), note: note.slice(0, 2000) }, t);
      if (!r.ok) throw new Error(r.status);
      $('repOut').textContent = '送りました ✔ ありがとうございます！すぐ直します。'; $('repOut').className = 'ok';
      setTimeout(function () { $('repDlg').style.display = 'none'; }, 1400);
    } catch (e) { $('repOut').textContent = '送れませんでした。もう一度押してください。'; $('repOut').className = 'bad'; }
  }

  window.addEventListener('DOMContentLoaded', function () {
    $('lgBtn').addEventListener('click', function () { login($('lgUser').value, $('lgPass').value); });
    $('lgPass').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('lgBtn').click(); });
    $('logout').addEventListener('click', function () { sess = null; save(); location.reload(); });
    $('repFab').addEventListener('click', function () { var c = context(); openRep(c.area, c.key, ''); });
    $('repCancel').addEventListener('click', function () { $('repDlg').style.display = 'none'; });
    $('repSend').addEventListener('click', sendRep);
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.rep'); if (!b) return;
      openRep(b.dataset.area, b.dataset.key, b.dataset.shown);
    });
    load();
    if (sess && sess.refresh) { enter(); }
  });
})();
