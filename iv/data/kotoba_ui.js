/* ことば帳（きいて いう）― 両アプリ共用の画面部品。正本＝OUKA_INTERVIEW_APP/_tools/ことば帳_部品.js（data/kotoba_ui.js は自動コピー）
 * 目的：文字は読めるのに、文字なしだと言えない → 「聞く→まねして言う→録音して くらべる」を中心に、文字を隠して練習できる。
 * 使い方：OUKA_KOTOBA_UI.mount(要素, { lang: "ne" | "ur" })　※データ＝window.OUKA_KOTOBA
 * 声：端末の音声合成（ja-JP）。録音はこの端末の中だけ（外へ送らない）。 */
(function () {
  "use strict";
  var D = window.OUKA_KOTOBA;
  var CSS = ".kt{font-family:inherit;color:#1B1F27;max-width:860px;margin:0 auto;padding:6px 4px 40px}" +
    ".kt *{box-sizing:border-box}" +
    ".kt h1{font-size:22px;margin:6px 0 2px;color:#12294B}.kt .kt-sub{font-size:13px;color:#4A5468;margin:0 0 10px}" +
    ".kt-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}" +
    ".kt-chip{border:2px solid #D9DDE4;background:#fff;border-radius:999px;padding:8px 12px;font:inherit;font-size:14px;font-weight:700;cursor:pointer;color:#12294B}" +
    ".kt-chip.on{background:#12294B;color:#fff;border-color:#12294B}" +
    ".kt-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}" +
    ".kt-tab{border:2px solid #12294B;background:#fff;color:#12294B;border-radius:10px;padding:9px 14px;font:inherit;font-size:15px;font-weight:800;cursor:pointer}" +
    ".kt-tab.on{background:#C8362B;border-color:#C8362B;color:#fff}" +
    ".kt-tog{margin-left:auto;border:2px dashed #C8362B;background:#fff;color:#C8362B;border-radius:10px;padding:9px 12px;font:inherit;font-size:14px;font-weight:800;cursor:pointer}" +
    ".kt-tog.on{background:#C8362B;color:#fff;border-style:solid}" +
    ".kt-how{background:#FFF8E6;border:1.5px solid #E8D18A;border-radius:12px;padding:10px 12px;font-size:14px;line-height:1.55;margin:8px 0}" +
    ".kt-how b{color:#C8362B}" +
    ".kt-card{background:#fff;border:2px solid #D9DDE4;border-radius:16px;padding:12px 14px;margin:10px 0}" +
    ".kt-card.done{border-color:#3F8F5A;background:#F3FAF5}" +
    ".kt-top{display:flex;align-items:flex-start;gap:10px;justify-content:space-between}" +
    ".kt-ja{font-size:30px;font-weight:800;color:#12294B;line-height:1.25;word-break:keep-all}" +
    ".kt-ja.sent{font-size:23px}" +
    ".kt-k{font-size:14px;color:#4A5468;margin-left:6px;font-weight:600}" +
    ".kt-ro{font-size:15px;color:#C8362B;font-weight:700;letter-spacing:.3px;margin-top:2px}" +
    ".kt-me{font-size:20px;font-weight:700;margin-top:6px;line-height:1.5}" +
    ".kt-en{font-size:13px;color:#4A5468}" +
    ".kt-hid{background:#EEF1F6;border-radius:12px;padding:18px;text-align:center;color:#4A5468;font-size:16px;font-weight:700;margin:4px 0}" +
    ".kt-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}" +
    ".kt-b{border:2px solid #12294B;background:#fff;color:#12294B;border-radius:12px;min-height:46px;min-width:46px;padding:6px 12px;font:inherit;font-size:16px;font-weight:800;cursor:pointer}" +
    ".kt-b:active{background:#EEF1F6}.kt-b.rec{background:#C8362B;border-color:#C8362B;color:#fff}.kt-b.ok{background:#3F8F5A;border-color:#3F8F5A;color:#fff}.kt-b[disabled]{opacity:.35}" +
    ".kt-b.big{min-height:58px;font-size:19px;padding:8px 18px}.kt-b.pri{background:#12294B;color:#fff}" +
    ".kt-progress{font-size:13px;color:#4A5468;margin:6px 0}" +
    ".kt-quiz{background:#fff;border:2px solid #12294B;border-radius:16px;padding:14px;margin:10px 0}" +
    ".kt-choice{display:block;width:100%;text-align:left;border:2px solid #D9DDE4;background:#fff;border-radius:12px;padding:12px 14px;margin:8px 0;font:inherit;font-size:18px;font-weight:700;cursor:pointer}" +
    ".kt-choice.good{border-color:#3F8F5A;background:#E6F4EA}.kt-choice.bad{border-color:#C8362B;background:#FDECEA}" +
    ".kt-why{background:#EEF1F6;border-radius:10px;padding:10px 12px;font-size:15px;line-height:1.6;margin-top:8px}" +
    ".kt-rule{border-left:6px solid #C8362B;background:#fff;border-radius:10px;padding:10px 12px;margin:8px 0;font-size:16px;line-height:1.6;font-weight:700}" +
    ".kt-pm{font-size:56px;font-weight:900;color:#C8362B;line-height:1;margin-right:12px}" +
    ".kt-ex{border-top:1px dashed #D9DDE4;padding:8px 0;margin-top:6px}.kt-ex:first-of-type{border-top:0}" +
    ".kt-mem{background:#E6EEF8;border-radius:10px;padding:8px 10px;margin-top:8px;font-size:15px;font-weight:700}" +
    ".kt-note{font-size:12px;color:#4A5468;margin-top:14px;line-height:1.6}" +
    ".kt [dir=auto]{unicode-bidi:plaintext}.kt-rtl .kt-me,.kt-rtl .kt-how .tr,.kt-rtl .kt-why .tr{direction:rtl;text-align:right}" +
    ".kt-ph{font-size:21px;color:#12294B;font-weight:700;margin-top:3px;line-height:1.5}.kt-rtl .kt-ph{direction:rtl;text-align:right;font-size:23px}" +
    ".kt-pic{flex:0 0 auto;width:76px;height:76px;border-radius:16px;background:#F3F6FB;border:2px solid #E3E8F0;display:flex;align-items:center;justify-content:center;font-size:52px;line-height:1}" +
    ".kt-pair{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.kt-pair .kt-b{font-size:20px}";

  var UI = {
    ne: {
      title: "शब्द पुस्तिका — सुन्नुहोस् र बोल्नुहोस्", sub: "अक्षर पढ्न सक्नुहुन्छ भने अब आवाजले बोल्ने अभ्यास।",
      how: "<b>① सुन्नुहोस्</b> 🔊 → <b>② नक्कल गरी बोल्नुहोस्</b> → <b>③ रेकर्ड 🎤</b> गरी आफ्नो आवाज तुलना गर्नुहोस्। अक्षर नहेरी बोल्न <b>👁 अक्षर लुकाउनुहोस्</b> थिच्नुहोस्।",
      words: "शब्द", sents: "वाक्य", quiz: "सुनेर क्विज", hide: "👁 अक्षर लुकाउनुहोस्", show: "👁 अक्षर देखाउनुहोस्",
      reveal: "👁 हेर्नुहोस्", say: "सुनेर बोल्नुहोस्", slow: "बिस्तारै", mine: "मेरो आवाज", cmp: "तुलना", done: "बोल्न सकें", tips: "उच्चारणका टिप्स", part: "は・が・を (पदसर्ग)",
      next: "अर्को", start: "सुरु", again: "फेरि", score: "अंक", listen: "▶ सुन्नुहोस्", which: "यो के हो? सुनेर छान्नुहोस्।",
      correct: "सही!", wrong: "गलत — सही उत्तर:", norec: "यो फोनमा रेकर्ड हुँदैन", nosound: "यो फोनमा जापानी आवाज छैन",
      reading: "पढाइ", wagaT: "は र が को फरक", pq: "は・が・を छान्नुहोस्", wagaQ: "प्रश्न", wagaA: "उत्तर", rules: "३ नियम",
      cat: "विषय", memo: "सम्झने तरिका", note: "नेपाली अनुवाद मस्यौदा (draft) हो — शिक्षकको पुष्टि बाँकी। अन्तिम निर्णय सधैं कार्यालय/अस्पताल/आप्रवासनमा सोध्नुहोस्।"
    },
    ur: {
      title: "لفظوں کی کاپی — سنیں اور بولیں", sub: "حروف پڑھ لیتے ہیں تو اب آواز سے بولنے کی مشق کریں۔",
      how: "<b>① سنیں</b> 🔊 → <b>② نقل کر کے بولیں</b> → <b>③ ریکارڈ 🎤</b> کر کے اپنی آواز سنیں۔ حروف دیکھے بغیر بولنے کے لیے <b>👁 حروف چھپائیں</b> دبائیں۔",
      words: "الفاظ", sents: "جملے", quiz: "سن کر کوئز", hide: "👁 حروف چھپائیں", show: "👁 حروف دکھائیں",
      reveal: "👁 دیکھیں", say: "سن کر بولیں", slow: "آہستہ", mine: "میری آواز", cmp: "موازنہ", done: "بول سکتا ہوں", tips: "تلفظ کے نکات", part: "は・が・を (حروفِ ربط)",
      next: "اگلا", start: "شروع", again: "دوبارہ", score: "نمبر", listen: "▶ سنیں", which: "یہ کیا ہے؟ سن کر چنیں۔",
      correct: "درست!", wrong: "غلط — درست جواب:", norec: "اس فون پر ریکارڈنگ نہیں ہو سکتی", nosound: "اس فون میں جاپانی آواز نہیں ہے",
      reading: "پڑھائی", wagaT: "は اور が کا فرق", pq: "は・が・を چنیں", wagaQ: "سوال", wagaA: "جواب", rules: "3 اصول",
      cat: "موضوع", memo: "یاد رکھنے کا طریقہ", note: "اردو ترجمہ مسودہ (draft) ہے — تصدیق باقی ہے۔ حتمی بات ہمیشہ دفتر/ہسپتال/امیگریشن سے پوچھیں۔"
    }
  };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  /* ── 声（端末の ja-JP）── */
  var voiceJa = null;
  function pickVoice() { try { var vs = speechSynthesis.getVoices(); voiceJa = vs.filter(function (v) { return /^ja/i.test(v.lang); })[0] || null; } catch (e) {} }
  if (window.speechSynthesis) { pickVoice(); try { speechSynthesis.onvoiceschanged = pickVoice; } catch (e) {} }
  function speak(text, rate, cb) {
    try {
      if (!window.speechSynthesis) { return false; }
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text); u.lang = "ja-JP"; u.rate = rate || 0.85;
      if (!voiceJa) pickVoice();
      if (voiceJa) u.voice = voiceJa;
      if (cb) u.onend = cb;
      speechSynthesis.speak(u); return true;
    } catch (e) { return false; }
  }

  function mountPron(x, lang) { var t = x && (lang === "ur" ? x.ud : x.dv); return t ? '<div class="kt-ph" dir="auto">' + esc(t) + "</div>" : ""; }
  function mount(el, opt) {
    opt = opt || {}; var lang = opt.lang === "ur" ? "ur" : "ne"; var T = UI[lang];
    if (!D) { el.innerHTML = "<p>データがありません。</p>"; return; }
    var KEY = "ouka_kotoba_done_" + lang;
    var doneMap = {}; try { doneMap = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    function saveDone() { try { localStorage.setItem(KEY, JSON.stringify(doneMap)); } catch (e) {} }
    var S = { cat: "nichijo", sec: "words", hide: false, revealed: {}, q: null };
    var rec = { mr: null, key: null, stream: null, urls: {}, audio: null };
    if (!document.getElementById("kt-css")) { var st = document.createElement("style"); st.id = "kt-css"; st.textContent = CSS; document.head.appendChild(st); }
    function toast(m) { if (opt.toast) opt.toast(m); else { var t = el.querySelector(".kt-toast"); if (t) { t.textContent = m; setTimeout(function () { t.textContent = ""; }, 2500); } } }
    function sayOK(text, rate) { if (!speak(text, rate)) toast(T.nosound); }
    function me(x) { return esc(x[lang] || ""); }
    function tr(x) { return '<span class="tr" dir="auto">' + me(x) + "</span>"; }

    function getCat() { return D.cats.filter(function (c) { return c.id === S.cat; })[0]; }
    function chips() {
      var h = '<div class="kt-chips">' + D.cats.map(function (c) {
        return '<button class="kt-chip' + (S.cat === c.id ? " on" : "") + '" data-a="cat" data-v="' + c.id + '">' + c.icon + " " + esc(c.kj.split("（")[0]) + "</button>";
      }).join("") +
        '<button class="kt-chip' + (S.cat === "tips" ? " on" : "") + '" data-a="cat" data-v="tips">🎧 ' + "はつおんの コツ" + "</button>" +
        '<button class="kt-chip' + (S.cat === "part" ? " on" : "") + '" data-a="cat" data-v="part">✏️ は・が・を</button></div>';
      return h;
    }
    function bar() {
      var tabs = [["words", "📚 ことば", T.words], ["sents", "💬 ぶん", T.sents], ["quiz", "🎧 きいて クイズ", T.quiz]];
      return '<div class="kt-bar">' + tabs.map(function (t) {
        return '<button class="kt-tab' + (S.sec === t[0] ? " on" : "") + '" data-a="sec" data-v="' + t[0] + '">' + t[1] + "</button>";
      }).join("") + (S.sec !== "quiz" ? '<button class="kt-tog' + (S.hide ? " on" : "") + '" data-a="hide">' + (S.hide ? T.show : T.hide) + "</button>" : "") + "</div>";
    }
    function btns(key, text, extra) {
      var has = !!rec.urls[key];
      return '<div class="kt-btns">' +
        '<button class="kt-b pri" data-a="say" data-t="' + esc(text) + '" data-r="0.9">🔊</button>' +
        '<button class="kt-b" data-a="say" data-t="' + esc(text) + '" data-r="0.5">🐢 ' + esc(T.slow) + "</button>" +
        '<button class="kt-b' + (rec.key === key ? " rec" : "") + '" data-a="rec" data-k="' + esc(key) + '">' + (rec.key === key ? "■" : "🎤") + "</button>" +
        '<button class="kt-b" data-a="mine" data-k="' + esc(key) + '"' + (has ? "" : " disabled") + ">▶ " + esc(T.mine) + "</button>" +
        '<button class="kt-b" data-a="cmp" data-k="' + esc(key) + '" data-t="' + esc(text) + '"' + (has ? "" : " disabled") + ">🔁 " + esc(T.cmp) + "</button>" +
        (extra || "") + "</div>";
    }
    function dk(key) { return '<button class="kt-b' + (doneMap[key] ? " ok" : "") + '" data-a="done" data-k="' + esc(key) + '">' + (doneMap[key] ? "✓ " : "") + esc(T.done) + "</button>"; }
    function itemCard(x, key, isSent) {
      var shown = !S.hide || S.revealed[key];
      var head;
      if (shown) {
        head = '<div class="kt-ja' + (isSent ? " sent" : "") + '">' + esc(x.y) + (x.k ? '<span class="kt-k">' + esc(x.k) + "</span>" : "") + '</div><div class="kt-ro">' + esc(x.r) + "</div>" + mountPron(x, lang);
      } else {
        head = '<div class="kt-hid">🔊 ' + esc(T.say) + "</div>";
      }
      var rev = (S.hide && !S.revealed[key]) ? '<button class="kt-b" data-a="reveal" data-k="' + esc(key) + '">' + T.reveal + "</button>" : "";
      var pic = x.i ? '<div class="kt-pic" aria-hidden="true">' + x.i + "</div>" : "";
      return '<div class="kt-card' + (doneMap[key] ? " done" : "") + '" data-key="' + esc(key) + '"><div class="kt-top">' + pic + '<div style="flex:1;min-width:0">' + head +
        '<div class="kt-me">' + tr(x) + "</div>" + (x.en ? '<div class="kt-en">' + esc(x.en) + "</div>" : "") + "</div></div>" +
        btns(key, x.y, rev + dk(key)) + "</div>";
    }
    function counts(c) {
      var n = 0, all = 0; c.words.forEach(function (w) { all++; if (doneMap["w:" + c.id + ":" + w.y]) n++; }); c.phrases.forEach(function (p) { all++; if (doneMap["p:" + c.id + ":" + p.y]) n++; });
      return n + " / " + all;
    }

    function viewCat() {
      var c = getCat(); var h = "";
      h += '<div class="kt-progress">' + c.icon + " <b>" + esc(c.kj) + "</b> ／ " + '<span dir="auto">' + esc(c[lang]) + "</span> ／ ✓ " + counts(c) + "</div>";
      h += bar();
      if (S.sec === "words") h += c.words.map(function (w) { return itemCard(w, "w:" + c.id + ":" + w.y, false); }).join("");
      else if (S.sec === "sents") h += c.phrases.map(function (p) { return itemCard(p, "p:" + c.id + ":" + p.y, true); }).join("");
      else h += viewQuiz(c);
      return h;
    }

    /* 聞いてクイズ：音を聞いて 意味を えらぶ */
    function newQuiz(kind, pool) { S.q = { kind: kind, list: shuffle(pool), i: 0, score: 0, ans: null, started: false }; }
    function viewQuiz(c) {
      if (!S.q || S.q.kind !== "cat:" + c.id) newQuiz("cat:" + c.id, c.words.concat(c.phrases));
      var q = S.q;
      if (q.i >= q.list.length) return '<div class="kt-quiz"><b>' + esc(T.score) + ": " + q.score + " / " + q.list.length + '</b><div class="kt-btns"><button class="kt-b big pri" data-a="qagain">' + esc(T.again) + "</button></div></div>";
      var cur = q.list[q.i];
      if (!q.opts) { var others = shuffle(q.list.filter(function (x) { return x !== cur && x[lang] !== cur[lang]; })).slice(0, 2); q.opts = shuffle([cur].concat(others)); }
      var h = '<div class="kt-quiz"><div class="kt-progress">' + (q.i + 1) + " / " + q.list.length + " ／ " + esc(T.score) + " " + q.score + "</div><div><b>" + esc(T.which) + "</b></div>" +
        '<div class="kt-btns"><button class="kt-b big pri" data-a="say" data-t="' + esc(cur.y) + '" data-r="0.85">' + esc(T.listen) + '</button><button class="kt-b big" data-a="say" data-t="' + esc(cur.y) + '" data-r="0.5">🐢</button></div>';
      h += q.opts.map(function (o, k) {
        var cl = ""; if (q.ans != null) cl = o === cur ? " good" : (k === q.ans ? " bad" : "");
        return '<button class="kt-choice' + cl + '" data-a="qans" data-k="' + k + '"' + (q.ans != null ? " disabled" : "") + '><span dir="auto">' + esc(o[lang]) + "</span></button>";
      }).join("");
      if (q.ans != null) {
        var ok = q.opts[q.ans] === cur;
        h += '<div class="kt-why"><b>' + (ok ? esc(T.correct) : esc(T.wrong)) + "</b><div class='kt-ja sent'>" + esc(cur.y) + "</div><div class='kt-ro'>" + esc(cur.r) + "</div>" + mountPron(cur, lang) + btns("q:" + cur.y, cur.y, "") +
          '<div class="kt-btns"><button class="kt-b big pri" data-a="qnext">' + esc(T.next) + " ›</button></div></div>";
      }
      return h + "</div>";
    }

    /* 発音のコツ */
    function viewTips() {
      var h = '<div class="kt-progress"><b>🎧 はつおんの コツ</b> ／ <span dir="auto">' + esc(T.tips) + "</span></div>";
      h += D.tips.map(function (t, ti) {
        return '<div class="kt-card"><div class="kt-ja sent">' + esc(t.t) + '</div><div class="kt-me" style="font-size:16px">' + esc(t.ja) + '</div><div class="kt-me" style="font-size:16px">' + '<span class="tr" dir="auto">' + esc(t[lang]) + "</span></div>" +
          '<div class="kt-pair">' + t.pairs.map(function (p, pi) {
            return '<div style="min-width:46%;flex:1"><button class="kt-b big" style="width:100%" data-a="say" data-t="' + esc(p.y) + '" data-r="0.8">🔊 ' + esc(p.y) + '</button><div class="kt-ro" style="text-align:center">' + esc(p.r) + '</div><div class="kt-ph" style="text-align:center">' + esc(lang === "ur" ? p.ud : p.dv) + '</div><div class="kt-en" style="text-align:center" dir="auto">' + esc(p[lang]) + "</div></div>";
          }).join("") + "</div>" +
          '<div class="kt-btns"><button class="kt-b pri" data-a="tipquiz" data-i="' + ti + '">🎧 ' + esc(T.quiz) + "</button></div></div>";
      }).join("");
      if (S.tq) {
        var t = D.tips[S.tq.ti], q = S.tq, cur = t.pairs[q.cur];
        h += '<div class="kt-quiz"><b>' + esc(t.t) + " — " + esc(T.which.replace(/\?.*/, "")) + '</b><div class="kt-btns"><button class="kt-b big pri" data-a="say" data-t="' + esc(cur.y) + '" data-r="0.7">' + esc(T.listen) + "</button></div>" +
          t.pairs.map(function (p, k) { var cl = ""; if (q.ans != null) cl = k === q.cur ? " good" : (k === q.ans ? " bad" : ""); return '<button class="kt-choice' + cl + '" data-a="tipans" data-k="' + k + '"' + (q.ans != null ? " disabled" : "") + ">" + esc(p.y) + " <span class='kt-en'>" + esc(p.r) + "</span></button>"; }).join("") +
          (q.ans != null ? '<div class="kt-why"><b>' + (q.ans === q.cur ? esc(T.correct) : esc(T.wrong) + " " + esc(cur.y)) + '</b><div class="kt-btns"><button class="kt-b big pri" data-a="tipnext">' + esc(T.next) + " ›</button></div></div>" : "") + "</div>";
      }
      return h;
    }

    /* 助詞 */
    function sentCard(e, key, label) {
      return '<div class="kt-ex"><div class="kt-ja sent" style="font-size:20px">' + esc(e.y) + '</div><div class="kt-ro">' + esc(e.r) + "</div>" + mountPron(e, lang) + '<div class="kt-me" style="font-size:16px">' + tr(e) + "</div>" +
        '<div class="kt-btns"><button class="kt-b pri" data-a="say" data-t="' + esc(e.y) + '" data-r="0.9">🔊</button><button class="kt-b" data-a="say" data-t="' + esc(e.y) + '" data-r="0.5">🐢</button>' +
        '<button class="kt-b' + (rec.key === key ? " rec" : "") + '" data-a="rec" data-k="' + esc(key) + '">' + (rec.key === key ? "■" : "🎤") + "</button>" +
        '<button class="kt-b" data-a="mine" data-k="' + esc(key) + '"' + (rec.urls[key] ? "" : " disabled") + ">▶</button>" +
        '<button class="kt-b" data-a="cmp" data-k="' + esc(key) + '" data-t="' + esc(e.y) + '"' + (rec.urls[key] ? "" : " disabled") + ">🔁</button></div></div>";
    }
    function viewPart() {
      var h = '<div class="kt-progress"><b>✏️ は・が・を・に・で …</b> ／ <span dir="auto">' + esc(T.part) + "</span></div>";
      h += '<div class="kt-bar"><button class="kt-tab' + (S.psec === "wg" ? " on" : "") + '" data-a="psec" data-v="wg">は ⇄ が</button><button class="kt-tab' + (S.psec !== "wg" && S.psec !== "pq" ? " on" : "") + '" data-a="psec" data-v="list">ぜんぶ</button><button class="kt-tab' + (S.psec === "pq" ? " on" : "") + '" data-a="psec" data-v="pq">✔ クイズ</button></div>';
      if (S.psec === "wg") {
        h += '<h2 style="font-size:18px;margin:12px 0 4px">は と が の ちがい <span class="kt-en" dir="auto">' + esc(T.wagaT) + "</span></h2>";
        h += D.waga.rules.map(function (r) { return '<div class="kt-rule">' + esc(r.ja) + '<div class="kt-en" style="font-weight:600;font-size:14px" dir="auto">' + esc(r[lang]) + "</div></div>"; }).join("");
        h += D.waga.pairs.map(function (p, i) {
          return '<div class="kt-card"><div class="kt-en"><b>' + esc(T.wagaQ) + '</b></div><div class="kt-ja sent" style="font-size:20px">' + esc(p.q.y) + '</div><div class="kt-ro">' + esc(p.q.r) + "</div>" + mountPron(p.q, lang) + '<div class="kt-me" style="font-size:15px">' + tr(p.q) + "</div>" +
            '<div class="kt-btns"><button class="kt-b" data-a="say" data-t="' + esc(p.q.y) + '" data-r="0.85">🔊</button></div>' +
            '<div class="kt-en" style="margin-top:8px"><b>' + esc(T.wagaA) + '</b></div><div class="kt-ja sent" style="font-size:20px">' + esc(p.a.y).replace(/(は|が)/, '<span style="color:#C8362B;text-decoration:underline">$1</span>') + '</div><div class="kt-ro">' + esc(p.a.r) + "</div>" + mountPron(p.a, lang) + '<div class="kt-me" style="font-size:15px">' + tr(p.a) + "</div>" +
            '<div class="kt-why" dir="auto"><b>' + esc(p[lang]) + "</b></div>" +
            '<div class="kt-btns"><button class="kt-b pri" data-a="say" data-t="' + esc(p.a.y) + '" data-r="0.9">🔊</button><button class="kt-b" data-a="say" data-t="' + esc(p.a.y) + '" data-r="0.5">🐢</button>' +
            '<button class="kt-b' + (rec.key === "wg:" + i ? " rec" : "") + '" data-a="rec" data-k="wg:' + i + '">' + (rec.key === "wg:" + i ? "■" : "🎤") + "</button>" +
            '<button class="kt-b" data-a="mine" data-k="wg:' + i + '"' + (rec.urls["wg:" + i] ? "" : " disabled") + ">▶</button></div></div>";
        }).join("");
      } else if (S.psec === "pq") {
        if (!S.pq) S.pq = { list: shuffle(D.pquiz), i: 0, score: 0, ans: null };
        var q = S.pq;
        if (q.i >= q.list.length) h += '<div class="kt-quiz"><b>' + esc(T.score) + ": " + q.score + " / " + q.list.length + '</b><div class="kt-btns"><button class="kt-b big pri" data-a="pqagain">' + esc(T.again) + "</button></div></div>";
        else {
          var cur = q.list[q.i];
          h += '<div class="kt-quiz"><div class="kt-progress">' + (q.i + 1) + " / " + q.list.length + " ／ " + esc(T.score) + " " + q.score + '</div><div class="kt-ja sent">' + esc(cur.s) + '</div><div class="kt-me" style="font-size:16px"><span dir="auto">' + esc(cur[lang === "ne" ? "mne" : "mur"]) + "</span></div>" +
            '<div class="kt-bar">' + cur.c.map(function (o, k) { var cl = ""; if (q.ans != null) cl = k === cur.a ? " good" : (k === q.ans ? " bad" : ""); return '<button class="kt-choice' + cl + '" style="width:44%;text-align:center;font-size:30px" data-a="pqans" data-k="' + k + '"' + (q.ans != null ? " disabled" : "") + ">" + esc(o) + "</button>"; }).join("") + "</div>";
          if (q.ans != null) {
            var full = cur.s.replace("＿＿", cur.c[cur.a]);
            h += '<div class="kt-why"><b>' + (q.ans === cur.a ? esc(T.correct) : esc(T.wrong) + " " + esc(cur.c[cur.a])) + '</b><div class="kt-ja sent" style="font-size:20px">' + esc(full) + '</div><div class="kt-ro">' + esc(cur.r) + '</div><div dir="auto" style="margin-top:4px">' + esc(cur[lang]) + "</div>" +
              '<div class="kt-btns"><button class="kt-b pri" data-a="say" data-t="' + esc(full) + '" data-r="0.9">🔊</button><button class="kt-b big pri" data-a="pqnext">' + esc(T.next) + " ›</button></div></div>";
          }
          h += "</div>";
        }
      } else {
        h += D.particles.map(function (p, pi) {
          return '<div class="kt-card"><div style="display:flex;align-items:center"><div class="kt-pm">' + esc(p.m) + '</div><div><div class="kt-ro">' + esc(p.rd) + '</div><div class="kt-me" style="font-size:17px;margin-top:0">' + esc(p.ja) + "</div></div></div>" +
            '<div class="kt-me" style="font-size:16px"><span class="tr" dir="auto">' + esc(p[lang]) + "</span></div>" +
            '<div class="kt-mem"><span class="kt-en">' + esc(T.memo) + ': </span><span dir="auto">' + esc(lang === "ne" ? p.memne : p.memur) + "</span></div>" +
            p.ex.map(function (e, ei) { return sentCard(e, "pt:" + pi + ":" + ei); }).join("") + "</div>";
        }).join("");
      }
      return h;
    }

    function render() {
      var body = S.cat === "tips" ? viewTips() : S.cat === "part" ? viewPart() : viewCat();
      el.innerHTML = '<div class="kt' + (lang === "ur" ? " kt-rtl" : "") + '"><h1>🔊 ことば帳 <span style="font-size:15px" dir="auto">— ' + esc(T.title) + '</span></h1><p class="kt-sub">きいて、まねして、いう。<span dir="auto"> ' + esc(T.sub) + "</span></p>" +
        '<div class="kt-how" dir="' + (lang === "ur" ? "rtl" : "ltr") + '">' + T.how + '</div><div class="kt-toast kt-en" role="status"></div>' + chips() + body + '<p class="kt-note">' + esc(T.note) + "</p></div>";
    }

    /* 録音 */
    function stopRec() { try { if (rec.mr && rec.mr.state !== "inactive") rec.mr.stop(); } catch (e) {} }
    function startRec(key) {
      if (!navigator.mediaDevices || !window.MediaRecorder) { toast(T.norec); return; }
      if (rec.key) { stopRec(); return; }
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        var chunks = []; var mr = new MediaRecorder(stream); rec.mr = mr; rec.key = key; rec.stream = stream;
        mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
        mr.onstop = function () {
          try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
          if (rec.urls[key]) { try { URL.revokeObjectURL(rec.urls[key]); } catch (e) {} }
          if (chunks.length) rec.urls[key] = URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || "audio/webm" }));
          rec.key = null; rec.mr = null; keepScroll(render);
        };
        mr.start(); keepScroll(render);
        setTimeout(function () { if (rec.key === key) stopRec(); }, 15000);
      }).catch(function () { toast(T.norec); });
    }
    function playMine(key, cb) {
      var u = rec.urls[key]; if (!u) return;
      try { if (rec.audio) rec.audio.pause(); rec.audio = new Audio(u); if (cb) rec.audio.onended = cb; rec.audio.play(); } catch (e) {}
    }
    function keepScroll(fn) { var y = window.pageYOffset; fn(); window.scrollTo(0, y); }

    el.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-a]"); if (!b || !el.contains(b)) return;
      var a = b.getAttribute("data-a"), k = b.getAttribute("data-k"), v = b.getAttribute("data-v");
      if (a === "cat") { stopRec(); S.cat = v; S.q = null; S.tq = null; S.psec = S.psec || "wg"; S.sec = "words"; render(); window.scrollTo(0, 0); }
      else if (a === "sec") { S.sec = v; if (v === "quiz") S.q = null; render(); }
      else if (a === "hide") { S.hide = !S.hide; S.revealed = {}; keepScroll(render); }
      else if (a === "reveal") { S.revealed[k] = 1; keepScroll(render); }
      else if (a === "say") { sayOK(b.getAttribute("data-t"), parseFloat(b.getAttribute("data-r")) || 0.85); }
      else if (a === "rec") { startRec(k); }
      else if (a === "mine") { playMine(k); }
      else if (a === "cmp") { var t = b.getAttribute("data-t"); sayOK(t, 0.85); var wait = function () { if (window.speechSynthesis && speechSynthesis.speaking) setTimeout(wait, 150); else playMine(k); }; setTimeout(wait, 400); }
      else if (a === "done") { if (doneMap[k]) delete doneMap[k]; else doneMap[k] = 1; saveDone(); keepScroll(render); }
      else if (a === "qans") { S.q.ans = parseInt(k, 10); if (S.q.opts[S.q.ans] === S.q.list[S.q.i]) S.q.score++; keepScroll(render); }
      else if (a === "qnext") { S.q.i++; S.q.ans = null; S.q.opts = null; render(); var c = S.q.list[S.q.i]; if (c) speak(c.y, 0.85); }
      else if (a === "qagain") { S.q = null; render(); }
      else if (a === "tipquiz") { var ti = parseInt(b.getAttribute("data-i"), 10); S.tq = { ti: ti, cur: Math.floor(Math.random() * D.tips[ti].pairs.length), ans: null }; render(); speak(D.tips[ti].pairs[S.tq.cur].y, 0.7); }
      else if (a === "tipans") { S.tq.ans = parseInt(k, 10); keepScroll(render); }
      else if (a === "tipnext") { var t2 = D.tips[S.tq.ti]; S.tq.cur = Math.floor(Math.random() * t2.pairs.length); S.tq.ans = null; keepScroll(render); speak(t2.pairs[S.tq.cur].y, 0.7); }
      else if (a === "psec") { S.psec = v; if (v === "pq") S.pq = null; render(); }
      else if (a === "pqans") { S.pq.ans = parseInt(k, 10); if (S.pq.ans === S.pq.list[S.pq.i].a) S.pq.score++; keepScroll(render); }
      else if (a === "pqnext") { S.pq.i++; S.pq.ans = null; keepScroll(render); }
      else if (a === "pqagain") { S.pq = null; render(); }
    });
    S.psec = "wg";
    render();
  }
  window.OUKA_KOTOBA_UI = { mount: mount, speak: speak };
})();
