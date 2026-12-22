/* ============================================================================
 * app.js ― OUKA 会話面接アプリ（Phase1：ブラウザだけで動く・保存は localStorage）
 *
 *  前半 Core  … 質問の組み立て・集計・レベル判定・CSV読込（Node からテストできる純粋関数）
 *  後半 UI    … 画面（ホーム → 開始 → 1問ずつ採点 → 結果 → 全結果）
 *
 *  データは data/candidates.js と data/questions.js にだけ書く。ここは書き換えない。
 * ==========================================================================*/
(function (root) {
  "use strict";

  /* ======================================================================
   * Core
   * ==================================================================== */
  var LEVELS = [
    { min: 4.5, label: "非常に高い会話力" },
    { min: 3.8, label: "日本での就労会話にかなり対応可能" },
    { min: 3.0, label: "基本会話可能・弱点研修推奨" },
    { min: 2.0, label: "企業面接前に会話研修が必要" },
    { min: 1.0, label: "基礎日本語から再教育" }
  ];

  var SCORE_GUIDE = [
    { score: 5, short: "自然に詳しく", text: "質問を一度で理解し、自然な日本語で詳しく説明できる。追加質問にも対応できる。" },
    { score: 4, short: "普通に会話", text: "ほぼ質問を理解し、普通に会話できる。多少の文法ミスや言い直しは問題なし。" },
    { score: 3, short: "短文・補助あり", text: "内容は理解できるが短文中心。少し言い換えや補助が必要。" },
    { score: 2, short: "単語・短い返答", text: "単語や非常に短い返答が中心。何度も質問を言い換える必要がある。" },
    { score: 1, short: "ほぼ回答できない", text: "日本語だけではほぼ回答できない。質問の理解または会話成立が難しい。" }
  ];

  function round2(n) { return Math.round(n * 100) / 100; }

  function normText(s) { return String(s || "").replace(/[\s　、。,.!?！？「」]/g, ""); }

  /* 候補者1人分の質問リストを作る。並び＝カテゴリー順 → (first, 共通, 経歴セット, 個別, 辞めた理由, last) */
  function buildQuestions(cand, bank) {
    var catOrder = {};
    bank.categories.forEach(function (c, i) { catOrder[c.code] = i; });
    var skip = cand.skip || [];
    var ended = cand.work_ended === true;
    var job = cand.job || "この";
    var places = bank.template_places || {};
    function fill(t, setName) {
      var place = cand.work_place || places[setName] || "前の職場";
      return t.replace(/\{place\}/g, place).replace(/\{job\}/g, job);
    }
    var items = [];

    function push(id, cat, text, rank, hint) {
      if (!(cat in catOrder)) throw new Error("カテゴリーが不正です: " + cat + "（" + text + "）");
      items.push({ question_id: id, category: cat, text: text, rank: rank, seq: items.length, hint: hint });
    }

    /* no_common: true の候補者は共通質問を出さない（質問セットだけで面接する） */
    (cand.no_common ? [] : bank.common).forEach(function (q) {
      if (skip.indexOf(q.id) >= 0) return;
      push(q.id, q.cat, q.text, q.last ? 4 : 1);
    });
    (cand.question_sets || []).forEach(function (setName) {
      var set = bank.templates[setName];
      if (!set) throw new Error("質問セットがありません: " + setName + "（" + cand.name + "）");
      set.forEach(function (q) {
        if (skip.indexOf(q.id) >= 0) return;
        if (q.only === "ended" && !ended) return;
        var t = (ended && q.text_past) ? q.text_past : q.text;
        push(q.id, q.cat, fill(t, setName), q.only === "ended" ? 3.5 : 2, q.hint);
      });
    });
    (cand.extra_questions || []).forEach(function (q, i) {
      push("X" + (i < 9 ? "0" : "") + (i + 1), q.cat, fill(q.text), q.first ? 0 : 3);
    });

    items.sort(function (a, b) {
      return (catOrder[a.category] - catOrder[b.category]) || (a.rank - b.rank) || (a.seq - b.seq);
    });

    var seen = {};
    var out = [];
    items.forEach(function (q) {
      var k = normText(q.text);
      if (seen[k]) return;
      seen[k] = true;
      out.push(q);
    });

    /* 上限（既定40問）を超えたら、質問が一番多いカテゴリーから経歴セットの質問を後ろから減らす */
    var max = bank.max_questions || 40;
    while (out.length > max) {
      var cnt = {};
      out.forEach(function (q) { if (q.rank === 2) cnt[q.category] = (cnt[q.category] || 0) + 1; });
      var cats = Object.keys(cnt);
      if (!cats.length) break;
      var total = {};
      out.forEach(function (q) { total[q.category] = (total[q.category] || 0) + 1; });
      cats.sort(function (x, y) { return total[y] - total[x]; });
      for (var i = out.length - 1; i >= 0; i--) {
        if (out[i].rank === 2 && out[i].category === cats[0]) { out.splice(i, 1); break; }
      }
    }
    return out.map(function (q) {
      var r = { question_id: q.question_id, category: q.category, text: q.text };
      if (q.hint) r.hint = q.hint;
      return r;
    });
  }

  /* 短縮版：各カテゴリーの先頭から short_limits の数だけ残す */
  function shortList(questions, bank) {
    var lim = bank.short_limits || {}, used = {};
    return questions.filter(function (q) {
      used[q.category] = (used[q.category] || 0) + 1;
      return used[q.category] <= (lim[q.category] || 0);
    });
  }

  function catName(bank, code) {
    for (var i = 0; i < bank.categories.length; i++) if (bank.categories[i].code === code) return bank.categories[i].name;
    return code;
  }

  function levelFor(avg) {
    if (avg == null) return "";
    for (var i = 0; i < LEVELS.length; i++) if (avg >= LEVELS[i].min) return LEVELS[i].label;
    return LEVELS[LEVELS.length - 1].label;
  }

  /* 集計。平均は採点済みの質問だけで割る（未採点は0点にしない）。判定は小数2桁に丸めた値で行う。 */
  function stats(questions, answers, bank) {
    answers = answers || {};
    var dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    var sum = 0, answered = 0, skipped = 0;
    var byCat = {};
    bank.categories.forEach(function (c) { byCat[c.code] = { code: c.code, name: c.name, count: 0, answered: 0, sum: 0 }; });
    questions.forEach(function (q) {
      var c = byCat[q.category];
      c.count++;
      var a = answers[q.question_id];
      var s = a && a.score;
      if (a && a.skipped) skipped++;
      else if (s >= 1 && s <= 5) {
        dist[s]++; sum += s; answered++;
        c.answered++; c.sum += s;
      }
    });
    var avg = answered ? round2(sum / answered) : null;
    var cats = bank.categories.map(function (c) {
      var x = byCat[c.code];
      return { code: x.code, name: x.name, count: x.count, answered: x.answered, avg: x.answered ? round2(x.sum / x.answered) : null };
    }).filter(function (x) { return x.count > 0; });
    return {
      total: questions.length, answered: answered, skipped: skipped, unscored: questions.length - answered - skipped,
      sum: sum, avg: avg, level: levelFor(avg), dist: dist, byCat: cats
    };
  }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    text = String(text || "").replace(/^\uFEFF/, "");
    var rows = [], row = [], field = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
        } else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += ch;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ""; }); });
  }

  function splitList(s) {
    return String(s || "").split(/[;|、]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function parseEnded(s) {
    s = String(s || "").trim().toLowerCase();
    if (/^(yes|y|true|1|ended|辞めた|退職|済)$/.test(s)) return true;
    if (/^(no|n|false|0|current|在職|現職|今も)$/.test(s)) return false;
    return null;
  }

  /* 候補者CSV → 候補者データ。列名は data/candidates_template.csv と同じ。 */
  function candidatesFromCSV(text) {
    var rows = parseCSV(text);
    if (rows.length < 2) throw new Error("CSVに候補者の行がありません");
    var head = rows[0].map(function (h) { return String(h).trim(); });
    var col = function (r, name) { var i = head.indexOf(name); return i >= 0 ? String(r[i] == null ? "" : r[i]).trim() : ""; };
    ["candidate_id", "name"].forEach(function (h) {
      if (head.indexOf(h) < 0) throw new Error("CSVに「" + h + "」列がありません");
    });
    var out = [];
    rows.slice(1).forEach(function (r, idx) {
      var id = col(r, "candidate_id"), name = col(r, "name");
      if (!id || !name) throw new Error((idx + 2) + "行目：candidate_id と name は必須です");
      var extras = String(col(r, "extra_questions")).split("|").map(function (x) { return x.trim(); }).filter(Boolean).map(function (x) {
        var m = x.match(/^([A-Ga-g])\s*[:：]\s*(.+)$/);
        if (!m) throw new Error((idx + 2) + "行目：extra_questions は「D:質問文」の形で書いてください → " + x);
        return { cat: m[1].toUpperCase(), text: m[2].trim() };
      });
      var no = parseInt(col(r, "no"), 10);
      out.push({
        no: isNaN(no) ? 9999 : no,
        candidate_id: id,
        name: name,
        job: col(r, "job"),
        japanese_cert: col(r, "japanese_cert"),
        ssw_cert: col(r, "ssw_cert"),
        work_history: col(r, "work_history"),
        question_sets: splitList(col(r, "question_sets")),
        work_place: col(r, "work_place"),
        work_ended: parseEnded(col(r, "work_ended")),
        extra_questions: extras,
        skip: splitList(col(r, "skip"))
      });
    });
    return out;
  }

  function mergeCandidates(base, extra) {
    var map = {};
    (base || []).concat(extra || []).forEach(function (c) { map[c.candidate_id] = c; });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
      return (a.no - b.no) || (a.candidate_id < b.candidate_id ? -1 : 1);
    });
  }

  /* 面接当日の登録フォーム → 候補者データ。番号と候補者番号は既存の続きを自動で振る。 */
  var WORK_TYPES = [
    { code: "restaurant", set: "restaurant", label: "レストラン" },
    { code: "school", set: "school", label: "学校" },
    { code: "agriculture", set: "agriculture", label: "農業" },
    { code: "hospital", set: "hospital", label: "病院・受付" },
    { code: "care", set: "care_exp", label: "介護の仕事" },
    { code: "other", set: "work_general", label: "その他の仕事" },
    { code: "none", set: "no_work", label: "職歴なし" }
  ];

  function newCandidateFromForm(f, existing) {
    var name = String(f.name || "").trim();
    if (!name) throw new Error("名前を入れてください");
    var job = String(f.job || "").trim() || "介護";
    var works = (f.works || []).filter(function (w) { return WORK_TYPES.some(function (t) { return t.code === w; }); });
    if (!works.length) works = ["none"];
    var sets = works.map(function (w) { return WORK_TYPES.filter(function (t) { return t.code === w; })[0].set; });
    if (/介護/.test(job)) { if (works.indexOf("care") < 0) sets.push("care_new"); }
    else sets.push("job_general");
    var realWorks = works.filter(function (w) { return w !== "none"; });
    var place = realWorks.length === 1 ? String(f.work_place || "").trim() : "";
    var ended = f.work_ended === "yes" ? true : f.work_ended === "no" ? false : null;
    var maxNo = 0, maxId = 0;
    (existing || []).forEach(function (c) {
      if (c.no < 9999 && c.no > maxNo) maxNo = c.no;
      var m = String(c.candidate_id).match(/^OUKA-C(\d+)$/);
      if (m && +m[1] > maxId) maxId = +m[1];
    });
    var labels = works.map(function (w) { return WORK_TYPES.filter(function (t) { return t.code === w; })[0].label; });
    var hist = labels.join("・") + (place ? "（" + place + "）" : "") +
      (realWorks.length ? (ended === true ? "／辞めた" : ended === false ? "／今も働いている" : "") : "");
    return {
      no: maxNo + 1,
      candidate_id: "OUKA-C" + ("00" + (maxId + 1)).slice(-3),
      name: name, job: job,
      japanese_cert: String(f.japanese_cert || "").trim(),
      ssw_cert: String(f.ssw_cert || "").trim(),
      work_history: hist + "（面接当日に登録）",
      question_sets: sets, work_place: place, work_ended: ended,
      extra_questions: [], skip: [], added_on: f.today || ""
    };
  }

  /* スプレッドシートへ送る1件分（schema ouka.interview.v1）。sig は「前回送った内容から変わったか」の判定用。 */
  function buildSyncPayload(cand, questions, rec, bank, mode) {
    var st = stats(questions, rec.answers, bank);
    var cats = {};
    st.byCat.forEach(function (x) { cats[x.code] = x.avg; });
    var record = {
      candidate_id: cand.candidate_id, name: cand.name, job: cand.job || "", interview_date: rec.interview_date || "",
      status: rec.interview_status || "", mode: mode === "short" ? "short" : "full",
      total: st.total, answered: st.answered, skipped: st.skipped, unscored: st.unscored, sum: st.sum,
      avg: st.avg, level: st.level, cats: cats, memo: rec.memo || "",
      answers: questions.map(function (q, i) {
        var a = rec.answers[q.question_id];
        return { no: i + 1, question_id: q.question_id, category: q.category, text: q.text,
          score: a && !a.skipped ? a.score : null, skipped: !!(a && a.skipped) };
      })
    };
    var str = JSON.stringify(record), h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return { schema: "ouka.interview.v1", record: record, sig: h.toString(16) + ":" + str.length };
  }

  /* バックアップの合流。同じ候補者は updated_at が新しい方を残す（古い方で上書きしない）。 */
  function mergeBackup(current, incoming) {
    var cur = (current && current.records) || {}, inc = (incoming && incoming.records) || {};
    if (!incoming || incoming.app !== "ouka-interview") throw new Error("このアプリのバックアップではありません");
    var out = {}, added = 0, updated = 0, kept = 0;
    Object.keys(cur).forEach(function (k) { out[k] = cur[k]; });
    Object.keys(inc).forEach(function (k) {
      var a = out[k], b = inc[k];
      if (!a) { out[k] = b; added++; return; }
      if (String(b.updated_at || "") > String(a.updated_at || "")) { out[k] = b; updated++; }
      else kept++;
    });
    var cands = mergeCandidates((incoming.candidates || []), (current && current.candidates) || []);
    return { records: out, candidates: cands, added: added, updated: updated, kept: kept };
  }

  /* ----------------------------------------------------------------------
   * 履歴書テキストの読み取り（キーワードの拾い上げ。AI解析ではない）
   *   ★書いてあった文字だけを返す。書いていないことは空のままにして、面接で確認する。
   * -------------------------------------------------------------------- */
  var RESUME_RULES = [
    { code: "care", words: ["介護", "care giver", "caregiver", "care work", "caretaker", "nursing home", "old age home", "care home", "elderly"] },
    { code: "hospital", words: ["病院", "hospital", "clinic", "medical", "診療所"] },  /* 「受付」は職種であって職場ではないので入れない */
    { code: "restaurant", words: ["レストラン", "restaurant", "cafe", "café", "hotel", "ホテル", "kitchen", "waiter", "waitress", "cook", "chef", "厨房", "調理"] },
    { code: "school", words: ["teacher", "teaching", "tutor", "教師", "講師", "教員"] },  /* 「school」「学校」だけでは入れない＝学歴欄・学校名で「生徒は何人？」という先生向けの質問が出ていた（2026-11-19） */
    { code: "agriculture", words: ["農業", "agriculture", "farm", "farming", "farmer", "畑"] },
    { code: "other", words: ["建設", "construction", "factory", "工場", "driver", "運転", "shop", "store", "security", "警備", "sales", "営業"] }
  ];
  var NO_WORK_WORDS = ["職歴なし", "no work experience", "no experience", "fresher", "未経験"];
  var WORK_HEAD = /(work\s*experience|employment|職歴|勤務|経歴|experience)/i;
  var OTHER_HEAD = /(education|学歴|qualification|資格|language|skill|training|certificate|personal|reference|hobby|address|contact)/i;
  var EDU_LINE = /(school|college|university|campus|bachelor|diploma|\bSEE\b|\bSLC\b|\+2|学校|大学|高校|学歴)/i;
  var TEACH_WORD = /(teacher|teaching|tutor|教師|講師|教員)/i;
  var CERT_LINE = /(jft|jlpt|\bn[1-5]\b|skill\s*(evaluation\s*)?test|技能測定|介護技能|介護日本語|試験|passed|合格|certificate)/i;

  function resumeLines(text) {
    return String(text || "").split(/[\r\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  /* 職歴の欄だけを取り出す。見出しが無ければ、資格・試験の行を除いた全体を使う。 */
  function workSection(lines) {
    var inWork = false, out = [], sawHead = false;
    lines.forEach(function (l) {
      var isWork = WORK_HEAD.test(l) && l.length < 40;
      var isOther = OTHER_HEAD.test(l) && l.length < 40;
      if (isWork) { inWork = true; sawHead = true; return; }
      if (isOther) { inWork = false; return; }
      if (inWork) out.push(l);
    });
    if (sawHead && out.length) return { lines: out, section: true };
    /* 職歴の見出しが無い時：資格の行に加え、学歴の行（学校名・大学など）も除く。先生の職歴は teacher 等の語が同じ行にあれば残す */
    return { lines: lines.filter(function (l) { return !CERT_LINE.test(l) && !(EDU_LINE.test(l) && !TEACH_WORD.test(l)); }), section: false };
  }

  function parseResume(text) {
    var lines = resumeLines(text);
    var name = "";
    for (var i = 0; i < lines.length && !name; i++) {
      var m = lines[i].match(/^(?:name|氏名|名前)\s*[:：]\s*(.+)$/i);
      if (m) name = m[1].trim();
    }
    if (!name) {
      for (var j = 0; j < Math.min(lines.length, 8) && !name; j++) {
        if (/^[A-Z][A-Z .'-]{4,40}$/.test(lines[j])) name = lines[j].replace(/\s+/g, " ").trim();
      }
    }
    var job = "";
    for (var k = 0; k < lines.length && !job; k++) {
      var jm = lines[k].match(/(?:position\s*applied(?:\s*for)?|applying\s*for|applied\s*for|desired\s*(?:job|position)|希望職種|応募職種)\s*[:：]\s*(.+)$/i);
      if (jm) {
        var jt = jm[1].trim();
        job = /care|介護/i.test(jt) ? "介護" : /agri|farm|農/i.test(jt) ? "農業" : /construct|建設/i.test(jt) ? "建設" : jt.slice(0, 20);
      }
    }
    var noWork = NO_WORK_WORDS.filter(function (w) { return String(text).toLowerCase().indexOf(w.toLowerCase()) >= 0; });
    var ws = workSection(lines.filter(function (l) {
      return !NO_WORK_WORDS.some(function (w) { return l.toLowerCase().indexOf(w.toLowerCase()) >= 0; });
    }));
    var workText = ws.lines.join("\n");
    var low = workText.toLowerCase();
    var found = [], works = [];
    RESUME_RULES.forEach(function (r) {
      var hit = r.words.filter(function (w) { return low.indexOf(w.toLowerCase()) >= 0; });
      if (hit.length) { works.push(r.code); found.push(r.code + "：" + hit.slice(0, 3).join(" / ")); }
    });
    /* 「職歴なし」と書いてある時は、それを優先する（学校名などを職歴にしない） */
    if (noWork.length) { works = ["none"]; found = ["none：「" + noWork[0] + "」の記載"]; }
    var jp = [], ssw = [];
    lines.forEach(function (l) {
      if (/(JFT|JLPT|N[1-5]\b|A2|日本語能力|日本語試験)/i.test(l)) jp.push(l);
      if (/(介護技能|介護日本語|skill\s*(evaluation\s*)?test|特定技能|SSW|技能測定)/i.test(l)) ssw.push(l);
    });
    var place = "";
    if (!noWork.length) ws.lines.forEach(function (l) {
      if (place || (name && l.indexOf(name) >= 0)) return;
      var p = l.match(/(?:at|勤務先|会社|職場)\s*[:：]?\s*([A-Za-z][A-Za-z0-9 .&'-]{3,40})/);
      if (p) { place = p[1].trim(); return; }
      var q = l.match(/\b([A-Z][A-Za-z&.'-]*(?:\s+[A-Z][A-Za-z&.'-]*){0,4})\b/);
      if (q && q[1].length >= 4 && !OTHER_HEAD.test(q[1]) && !WORK_HEAD.test(q[1])) place = q[1].trim();
    });
    var ended = null;
    if (/(現在|present|current|now|〜現在)/i.test(low)) ended = false;
    else if (/(until|まで|退職|辞め|to\s*20\d\d)/i.test(low)) ended = true;
    return {
      name: name, job: job, works: works, work_place: place,
      japanese_cert: jp.slice(0, 2).join(" / "), ssw_cert: ssw.slice(0, 2).join(" / "),
      work_ended: ended === false ? "no" : ended === true ? "yes" : "",
      evidence: found, from_section: ws.section, lines: lines.length
    };
  }

  /* 宿題の文（「①… ②… ③… ④…」）を、書き込む欄に分ける。
     番号が無い時は1つの欄として扱う（勝手に作らない）。 */
  function splitHomework(text) {
    var t = String(text || "").trim();
    if (!t) return [];
    var marks = ["①", "②", "③", "④", "⑤", "⑥"];
    var pos = [];
    marks.forEach(function (m) { var i = t.indexOf(m); if (i >= 0) pos.push({ m: m, i: i }); });
    pos.sort(function (a, b) { return a.i - b.i; });
    if (!pos.length) return [{ no: "①", text: t }];
    return pos.map(function (p, k) {
      var end = k + 1 < pos.length ? pos[k + 1].i : t.length;
      return { no: p.m, text: t.slice(p.i + p.m.length, end).trim() };
    });
  }

  function csvCell(v) {
    var s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* ---------- 週次ふるい（金曜）の判定 ----------
   * 正本＝SOP/週次ふるい_レベル判定_第1期.md ／ 評価シート＝教材26
   *   A：合計80以上 かつ 話す16以上 かつ 実行16以上
   *   B：合計60〜79
   *   C：合計60未満、または 話す・実行のどちらかが10点未満
   * ★「Aでも基準を割ったらBに戻す」（SOP）ので、Cでなく Aの条件を満たさない物は B とする。
   * ★新しい基準を作らない。ここを直す時は先にSOPを直す。 */
  var FURUI = { KEYS: ["R", "L", "W", "S", "A"],
    LABEL: { R: "読む", L: "聞く", W: "書く", S: "話す", A: "実行" },
    OBS: [["taido", "態度"], ["shiji", "指示理解"], ["kyocho", "協調"], ["shuchu", "集中"]],
    MARKS: ["◎", "○", "△", "×"] };

  function furuiScore(sc) {
    var t = 0, filled = 0;
    FURUI.KEYS.forEach(function (k) {
      var v = sc && sc[k];
      if (v === "" || v == null) return;
      var n = Number(v);
      if (!isFinite(n)) return;
      t += Math.max(0, Math.min(20, n));
      filled++;
    });
    return { total: t, filled: filled, done: filled === FURUI.KEYS.length };
  }

  function furuiLevel(sc) {
    var r = furuiScore(sc);
    if (!r.done) return "";                        /* 5つ全部そろうまで判定しない */
    var sp = Number(sc.S), ac = Number(sc.A);
    if (sp < 10 || ac < 10) return "C";            /* 話す・実行は他で代替できない */
    if (r.total >= 80 && sp >= 16 && ac >= 16) return "A";
    if (r.total >= 60) return "B";
    return "C";
  }

  /* 金曜の日付（その週の金曜。日曜なら前の金曜） */
  function fridayOf(d) {
    var x = new Date(d || new Date());
    x.setHours(12, 0, 0, 0);
    x.setDate(x.getDate() + ((5 - x.getDay()) + 7) % 7 - (x.getDay() === 6 || x.getDay() === 0 ? 7 : 0));
    return x.toISOString().slice(0, 10);
  }


  var Core = {
    LEVELS: LEVELS, SCORE_GUIDE: SCORE_GUIDE, buildQuestions: buildQuestions, stats: stats, levelFor: levelFor,
    parseCSV: parseCSV, candidatesFromCSV: candidatesFromCSV, mergeCandidates: mergeCandidates,
    catName: catName, csvCell: csvCell, round2: round2,
    shortList: shortList, newCandidateFromForm: newCandidateFromForm, WORK_TYPES: WORK_TYPES,
    buildSyncPayload: buildSyncPayload, mergeBackup: mergeBackup, parseResume: parseResume, splitHomework: splitHomework,
    FURUI: FURUI, furuiScore: furuiScore, furuiLevel: furuiLevel, fridayOf: fridayOf
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  if (typeof document === "undefined") return;
  root.OUKA_IV = Core;

  /* ======================================================================
   * UI
   * ==================================================================== */
  var BANK = window.OUKA_INTERVIEW_QUESTIONS;
  var KEY = "ouka_interview_v1";
  var IMPORT_KEY = "ouka_interview_imported_v1";
  var SETTINGS_KEY = "ouka_interview_settings_v1";
  var HW_KEY = "ouka_homework_v1";
  /* 日の見出し：1001〜1010 は オリエンテーション O1〜O10（2026-10-01）。それ以外は Day */
  function dayLabel(n) { n = Number(n); return n > 1000 ? "O" + (n - 1000) : "Day " + n; }
  function dayLabels(a) { return a.map(dayLabel).join(", "); }
  var TS_KEY = "ouka_teacher_study_v1";   /* 先生の勉強の記録 */
  var DR_KEY = "ouka_drill_v1";          /* 問題（546問）の答えと正誤 */
  var GR_KEY = "ouka_grade_v1";          /* 週次ふるい（金曜）の採点 */
  var ROSTER_KEY = "ouka_roster_v1";     /* 代表が入れる名簿（先生・生徒） */
  var AUTO_DELAY = 300;
  /* config.local.js（このパソコンだけの設定・リポジトリに入れない）に送り先と合言葉がある時だけ送信機能が動く */
  var CONFIG = window.OUKA_INTERVIEW_CONFIG || {};
  var SYNC_ON = !!(CONFIG.sync_url && CONFIG.sync_token);
  /* オンライン版（abas-globalgroup.com/iv/）の時だけ入る。ログイン・役割・自動送信は online.js が持つ。
     ★Mac の中で動くローカル版では null＝下の分岐は1つも効かない（今までどおり）。 */
  var ONLINE = window.OUKA_ONLINE || null;

  var view = document.getElementById("view");
  var headName = document.getElementById("headName");
  var modal = document.getElementById("modal");
  var autoTimer = null;

  /* ---------- 保存 ---------- */
  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { toast("保存できませんでした（ブラウザの保存領域を確認してください）"); return false; }
    if (ONLINE && ONLINE.changed) ONLINE.changed(key);     /* 記録が変わった＝自動で送る */
    return true;
  }
  function db() { var d = readJSON(KEY, null); return d && d.records ? d : { records: {} }; }
  function getRec(cid) { return db().records[cid] || null; }
  function putRec(rec) { var d = db(); rec.updated_at = new Date().toISOString(); d.records[rec.candidate_id] = rec; writeJSON(KEY, d); }
  function settings() { return readJSON(SETTINGS_KEY, { auto_next: true }); }

  /* ---------- 録音・録画の保存（IndexedDB。localStorageには入らない大きさのため） ---------- */
  var MDB = { name: "ouka_media", store: "items", ver: 1, db: null };
  function mediaOpen() {
    if (MDB.db) return Promise.resolve(MDB.db);
    return new Promise(function (res, rej) {
      var r = indexedDB.open(MDB.name, MDB.ver);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains(MDB.store)) {
          var st = db.createObjectStore(MDB.store, { keyPath: "id" });
          st.createIndex("day", "day", { unique: false });
        }
      };
      r.onsuccess = function () { MDB.db = r.result; res(MDB.db); };
      r.onerror = function () { rej(r.error || new Error("保存領域を開けません")); };
    });
  }
  function mediaTx(mode, fn) {
    return mediaOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(MDB.store, mode);
        var out = fn(tx.objectStore(MDB.store));
        tx.oncomplete = function () { res(out && out.result !== undefined ? out.result : out); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function mediaPut(item) { return mediaTx("readwrite", function (st) { return st.put(item); }); }
  function mediaDel(id) { return mediaTx("readwrite", function (st) { return st.delete(id); }); }
  function mediaAll() {
    return mediaOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var out = [];
        var req = db.transaction(MDB.store, "readonly").objectStore(MDB.store).openCursor();
        req.onsuccess = function () {
          var c = req.result;
          if (!c) { res(out.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); })); return; }
          out.push(c.value); c.continue();
        };
        req.onerror = function () { rej(req.error); };
      });
    });
  }
  function mediaSize(list) { return list.reduce(function (n, x) { return n + (x.size || 0); }, 0); }
  function mb(n) { return (n / 1048576).toFixed(1) + " MB"; }

  /* ---------- 書く宿題＝ノートに書いて写真で出す（2026-09-28 代表指示） ----------
   * 「キーボードで打てると変換で書けてしまう＝本人の成長が分からない」。
   * だから「書く」宿題には入力欄を置かない。問題は画面に出し、答えはノートに手で書き、写真を撮って出す。
   * 話す・聞く・ACTION はチェック（先生が次の授業で確かめる）、アプリの問題は解いた数が自動で入る。
   * 写真は端末で縮小（長辺1600px・JPEG）して、録音と同じ端末の保存箱に入れる。
   * オンライン版は online.js が自動で受け口へ送る（圏外なら「未送信」に貯まる）。 */
  function plainText(t) { return String(t || "").replace(/<rt>[\s\S]*?<\/rt>/g, "").replace(/<[^>]+>/g, ""); }
  function taskKind(t) {
    t = plainText(t);
    if (/問題バンク/.test(t)) return "drill";
    if (/ACTION/.test(t)) return "action";
    if (/書|作文|練習\s*[A-ZＡ-Ｚ]/.test(t)) return "write";
    return "say";
  }
  var TASK_LABEL = { write: "ノートに書く→写真", say: "声に出す・聞く", drill: "アプリの問題", action: "ACTION" };
  var PHOTO_MAX = 3;                       /* 1つの宿題に3枚まで（ノートが2ページ以上になる時） */
  var PH_COUNT = {};                       /* 画面を描く時に使う枚数の控え（保存箱は非同期のため） */
  function photoDay(scope, no) { return "photo-" + scope + "-" + no; }
  function photoOwner(scope) { return scope === "study" ? teacherName() : studentName(); }
  function photoAllMine(scope, no) {
    var owner = photoOwner(scope);
    return mediaAll().then(function (all) {
      return all.filter(function (x) { return x.kind === "photo" && x.day === photoDay(scope, no) && x.owner === owner; })
        .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
    });
  }
  function photoCount(scope, no, item) { return PH_COUNT[scope + "|" + no + "|" + item] || 0; }
  function shrinkImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var M = 1600, w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, M / Math.max(w, h));
        var c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
        var g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { if (b) res(b); else rej(new Error("写真を読めません")); }, "image/jpeg", 0.72);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("写真を読めません（画像ではない？）")); };
      img.src = url;
    });
  }
  function photoAdd(scope, no, item, text, file) {
    var owner = photoOwner(scope);
    if (!owner) { toast("先に名前を入れてください"); return Promise.resolve(); }
    if (photoCount(scope, no, item) >= PHOTO_MAX) { toast("1つの宿題に " + PHOTO_MAX + " 枚までです"); return Promise.resolve(); }
    toast("写真を入れています…");
    return shrinkImage(file).then(function (blob) {
      return mediaPut({
        id: "ph_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        kind: "photo", scope: scope, owner: owner, day: photoDay(scope, no), no: no, item: item,
        text: plainText(text).slice(0, 200), blob: blob, mime: "image/jpeg", size: blob.size,
        created_at: new Date().toISOString(), sent_at: ""
      });
    }).then(function () {
      toast("写真を入れました");
      if (ONLINE && ONLINE.photosChanged) ONLINE.photosChanged();
      return photoFill(scope, no);
    }).catch(function (e) { toast(e.message || "写真を入れられませんでした"); });
  }
  /* 宿題の画面の写真欄を埋める。★送った写真は消せない（先生の手元にもう届いているため） */
  function photoFill(scope, no) {
    var locked = !!document.querySelector('.ph-box[data-locked="1"]');
    return photoAllMine(scope, no).then(function (list) {
      Object.keys(PH_COUNT).forEach(function (k) { if (k.indexOf(scope + "|" + no + "|") === 0) delete PH_COUNT[k]; });
      list.forEach(function (x) { var k = scope + "|" + no + "|" + x.item; PH_COUNT[k] = (PH_COUNT[k] || 0) + 1; });
      Array.prototype.forEach.call(document.querySelectorAll('.ph-box[data-scope="' + scope + '"][data-no="' + no + '"]'), function (box) {
        var item = parseInt(box.getAttribute("data-item"), 10);
        var mine = list.filter(function (x) { return x.item === item; });
        var th = box.querySelector(".ph-thumbs");
        th.innerHTML = mine.length ? mine.map(function (x) {
          var url = URL.createObjectURL(x.thumb || x.blob);
          return '<div class="ph-th"><img src="' + url + '" alt="ノートの写真" data-act="ph-zoom" data-src="' + url + '">' +
            (x.sent_at ? '<span class="ph-sent">送信ずみ</span>'
              : locked ? "" : '<button class="btn btn-sm" data-act="ph-del" data-id="' + esc(x.id) + '" data-scope="' + scope + '" data-no="' + no + '">消す</button>') +
            "</div>";
        }).join("") : '<span class="ph-none">まだ写真がありません</span>';
        var btn = box.querySelector(".ph-btn");
        if (btn) btn.style.display = locked || mine.length >= PHOTO_MAX ? "none" : "";
        var st = box.closest(".hw-item, .ts-hw");
        if (st) st.classList.toggle("ph-ok", mine.length > 0);
      });
      return list;
    });
  }
  /* 写真欄のHTML（中身は photoFill が後から入れる） */
  function photoBox(scope, no, item, text, locked) {
    return '<div class="ph-box" data-scope="' + scope + '" data-no="' + no + '" data-item="' + item + '"' +
      (locked ? ' data-locked="1"' : "") + ">" +
      '<div class="ph-thumbs"><span class="ph-none">まだ写真がありません</span></div>' +
      (locked ? "" : '<label class="btn btn-primary ph-btn">ノートを撮る（写真）' +
        '<input type="file" accept="image/*" capture="environment" class="ph-in" data-scope="' + scope + '" data-no="' + no +
        '" data-item="' + item + '" data-text="' + esc(plainText(text)) + '"></label>') +
      '<div class="ph-help">答えは<b>ノートに手で書く</b>。書いたページを撮って出します（キーボードでは出せません）。</div></div>';
  }
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (el.classList && el.classList.contains("ph-note")) {          /* ひとことを書いたら、いまの印のまま保存 */
      var card = el.closest(".ph-card"), on = card && card.querySelector(".ph-m.on");
      (PH_VIEW.src || photoSource()).mark(el.getAttribute("data-id"), on ? on.getAttribute("data-m") : "", el.value)
        .then(function () { toast("ひとことを保存しました"); }, function (er) { toast("保存できませんでした（" + er.message + "）"); });
      return;
    }
    if (!el.classList || !el.classList.contains("ph-in") || !el.files || !el.files.length) return;
    var f = el.files[0];
    photoAdd(el.getAttribute("data-scope"), parseInt(el.getAttribute("data-no"), 10),
      parseInt(el.getAttribute("data-item"), 10), el.getAttribute("data-text"), f).then(function () {
      el.value = "";
      var scope = el.getAttribute("data-scope"), no = parseInt(el.getAttribute("data-no"), 10);
      if (scope === "hw") hwSave(no, false); else if (scope === "cls") { /* 終わりの5分＝「できた」で出す */ } else tsSave(no, false);
    });
  });
  function photoZoom(src) {
    var z = document.createElement("div");
    z.className = "ph-zoom";
    z.innerHTML = '<img src="' + src + '" alt="ノートの写真"><div class="ph-zoom-x">とじる</div>';
    z.addEventListener("click", function () { z.remove(); });
    document.body.appendChild(z);
  }

  /* 見る側（先生・代表）。オンライン＝受け口から、ローカル＝この端末の保存箱から。形はそろえる。 */
  function photoSource() {
    if (ONLINE) {
      return {
        list: function (kind) {
          return ONLINE.api("photo_list", kind ? { kind: kind } : {}).then(function (r) {
            if (!r || !r.ok) throw new Error((r && r.error) || "応答なし");
            return r.photos;
          });
        },
        img: function (id) {
          return ONLINE.api("photo_get", { id: id }).then(function (r) {
            if (!r || !r.ok) throw new Error((r && r.error) || "応答なし");
            var bin = atob(r.data), buf = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
            return URL.createObjectURL(new Blob([buf], { type: r.type || "image/jpeg" }));
          });
        },
        mark: function (id, mark, note) {
          return ONLINE.api("photo_mark", { mark: { id: id, mark: mark, note: note } }).then(function (r) {
            if (!r || !r.ok) throw new Error((r && r.error) || "応答なし");
          });
        }
      };
    }
    var cache = {};
    return {
      list: function () {
        return mediaAll().then(function (all) {
          return all.filter(function (x) { return x.kind === "photo"; }).map(function (x) {
            cache[x.id] = x;
            return { id: x.id, type: x.scope, who: x.owner, no: x.no, item: x.item + 1, text: x.text,
              taken_at: x.created_at, kb: Math.round((x.size || 0) / 1024), mark: x.mark || "", note: x.note || "",
              marked_by: x.marked_by || "", marked_at: x.marked_at || "" };
          });
        });
      },
      img: function (id) { return Promise.resolve(cache[id] ? URL.createObjectURL(cache[id].blob) : ""); },
      mark: function (id, mark, note) {
        var x = cache[id];
        if (!x) return Promise.reject(new Error("見つかりません"));
        x.mark = mark; x.note = note; x.marked_by = teacherName() || "先生"; x.marked_at = new Date().toISOString();
        return mediaPut(x);
      }
    };
  }

  /* ---------- 宿題の提出（この端末に保存する。先生は「提出物確認」で見る） ---------- */
  function hwAll() { return readJSON(HW_KEY, {}); }
  function hwKey(student, day) { return String(day) + "|" + String(student || "").trim(); }
  function hwGet(student, day) { return hwAll()[hwKey(student, day)] || null; }
  function hwPut(rec) {
    var all = hwAll();
    rec.saved_at = new Date().toISOString();
    all[hwKey(rec.student, rec.day)] = rec;
    writeJSON(HW_KEY, all);
  }
  function hwOfDay(day) {
    var all = hwAll();
    return Object.keys(all).map(function (k) { return all[k]; })
      .filter(function (r) { return String(r.day) === String(day); })
      .sort(function (a, b) { return String(b.submitted_at || b.saved_at).localeCompare(String(a.submitted_at || a.saved_at)); });
  }
  /* ---------- 週次ふるい（金曜）の採点 ---------- */
  function grAll() { return readJSON(GR_KEY, {}); }
  function grKey(week, student) { return String(week) + "|" + String(student || "").trim(); }
  function grGet(week, student) { return grAll()[grKey(week, student)] || null; }
  function grPut(rec) {
    var all = grAll();
    rec.saved_at = new Date().toISOString();
    rec.total = Core.furuiScore(rec.score).total;
    rec.level = Core.furuiLevel(rec.score);
    all[grKey(rec.week, rec.student)] = rec;
    writeJSON(GR_KEY, all);
  }
  function grWeeks() {
    var w = {};
    Object.keys(grAll()).forEach(function (k) { w[grAll()[k].week] = 1; });
    return Object.keys(w).sort().reverse();
  }
  /* その生徒の「先週のレベル」＝いまの週より前で一番新しい物 */
  function grPrevLevel(week, student) {
    var rows = Object.keys(grAll()).map(function (k) { return grAll()[k]; })
      .filter(function (r) { return String(r.student).trim() === String(student).trim() && r.week < week && r.level; })
      .sort(function (a, b) { return a.week < b.week ? 1 : -1; });
    return rows.length ? rows[0].level : "";
  }
  /* 3週続けて C（赤信号。SOP 5） */
  function grStuckC(student) {
    var rows = Object.keys(grAll()).map(function (k) { return grAll()[k]; })
      .filter(function (r) { return String(r.student).trim() === String(student).trim() && r.level; })
      .sort(function (a, b) { return a.week < b.week ? 1 : -1; }).slice(0, 3);
    return rows.length === 3 && rows.every(function (r) { return r.level === "C"; });
  }
  /* 採点する相手＝名簿＋すでに記録のある人 */
  function gradeNames() {
    var names = roster("student").slice().concat(ONLINE && ONLINE.students ? ONLINE.students : []);
    var add = function (n) { n = String(n || "").trim(); if (n && names.indexOf(n) < 0) names.push(n); };
    Object.keys(hwAll()).forEach(function (k) { add(hwAll()[k].student); });
    Object.keys(drAll()).forEach(function (k) { add(drAll()[k].student); });
    Object.keys(grAll()).forEach(function (k) { add(grAll()[k].student); });
    return names.sort();
  }

  /* ---------- 問題の記録（学習履歴の材料。生徒に入力させない＝答えた物から自動で残す） ---------- */
  function drAll() { return readJSON(DR_KEY, {}); }
  function drKey(student, day) { return String(day) + "|" + String(student || "").trim(); }
  function drGet(student, day) { return drAll()[drKey(student, day)] || null; }
  function drSave(day, ids, picked, field) {
    var name = studentName();
    if (!name) return null;                      /* 名前が無い時は残さない（誰のか分からないため） */
    var all = drAll();
    var answered = ids.filter(function (id) { return picked[id] != null; });
    var correct = answered.filter(function (id) { return picked[id] === LESSONS.problems[id].answer; });
    var rec = {
      student: name, day: day, field: field || "",
      total: ids.length, answered: answered.length, correct: correct.length,
      wrong_ids: answered.filter(function (id) { return picked[id] !== LESSONS.problems[id].answer; }),
      saved_at: new Date().toISOString()
    };
    all[drKey(name, day)] = rec;
    writeJSON(DR_KEY, all);
    return rec;
  }
  /* 1人分の学習履歴＝やった物を日付順に並べたもの（新しい入力は1つも要らない） */
  function historyOf(name) {
    name = String(name || "").trim();
    var rows = {};
    var put = function (day, k, v, at) {
      var r = rows[day] || (rows[day] = { day: day, at: "" });
      r[k] = v;
      if (at && at > r.at) r.at = at;
    };
    Object.keys(drAll()).forEach(function (k) {
      var r = drAll()[k];
      if (String(r.student).trim() === name) put(r.day, "drill", r, r.saved_at);
    });
    Object.keys(hwAll()).forEach(function (k) {
      var r = hwAll()[k];
      if (String(r.student).trim() === name) put(r.day, "hw", r, r.submitted_at || r.saved_at);
    });
    return Object.keys(rows).map(function (d) { return rows[d]; })
      .sort(function (a, b) { return b.day - a.day; });
  }

  /* ---------- 先生の勉強の記録（この端末に保存する。代表は「代表の確認」で見る） ---------- */
  function tsAll() { return readJSON(TS_KEY, {}); }
  function tsKey(teacher, unit) { return String(unit) + "|" + String(teacher || "").trim(); }
  function tsGet(teacher, unit) { return tsAll()[tsKey(teacher, unit)] || null; }
  function tsPut(rec) {
    var all = tsAll();
    rec.saved_at = new Date().toISOString();
    all[tsKey(rec.teacher, rec.unit)] = rec;
    writeJSON(TS_KEY, all);
  }
  function tsList() {
    var all = tsAll();
    return Object.keys(all).map(function (k) { return all[k]; });
  }
  function tsByTeacher() {
    var by = {};
    tsList().forEach(function (r) {
      var n = String(r.teacher || "").trim();
      if (!n) return;
      (by[n] = by[n] || []).push(r);
    });
    return by;
  }
  function teacherName() { return String(settings().teacher_name || "").trim(); }
  function setTeacherName(v) { var s2 = settings(); s2.teacher_name = String(v || "").trim(); writeJSON(SETTINGS_KEY, s2); }
  /* 名簿（代表が1行1人で入れる）。空でよい＝入れた時だけ「出していない人」が出せる */
  function roster(kind) {
    var r = readJSON(ROSTER_KEY, {});
    return String(r[kind] || "").split("\n").map(function (x) { return x.trim(); })
      .filter(function (x) { return x; });
  }
  function setRoster(kind, text) {
    var r = readJSON(ROSTER_KEY, {});
    r[kind] = String(text || "");
    writeJSON(ROSTER_KEY, r);
  }

  function studentName() { return String(settings().student_name || "").trim(); }
  function setStudentName(v) { var s2 = settings(); s2.student_name = String(v || "").trim(); writeJSON(SETTINGS_KEY, s2); }

  function candidates() { return mergeCandidates(window.OUKA_INTERVIEW_CANDIDATES || [], readJSON(IMPORT_KEY, [])); }
  function findCand(cid) { var l = candidates(); for (var i = 0; i < l.length; i++) if (l[i].candidate_id === cid) return l[i]; return null; }

  /* mode: "full"＝全問 / "short"＝短縮版。面接を始めた時に候補者ごとに記録する。 */
  var qCache = {};
  function questionsFor(c, mode) {
    var k = mode + JSON.stringify(c);
    if (!qCache[k]) {
      var all = buildQuestions(c, BANK);
      qCache[k] = mode === "short" ? shortList(all, BANK) : all;
    }
    return qCache[k];
  }
  function modeOf(c) { var r = getRec(c.candidate_id); return r && r.mode === "short" ? "short" : "full"; }
  function questionsOf(c) { return questionsFor(c, modeOf(c)); }
  function isAdded(c) { return readJSON(IMPORT_KEY, []).some(function (x) { return x.candidate_id === c.candidate_id; }); }

  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }

  function ensureRec(c) {
    return getRec(c.candidate_id) || {
      candidate_id: c.candidate_id, candidate_name: c.name, interview_date: "",
      interview_status: "未実施", mode: "full", current_index: 0, memo: "", answers: {}
    };
  }

  function statusOf(c) {
    var r = getRec(c.candidate_id);
    if (!r) return "未実施";
    if (r.interview_status === "完了") return "完了";
    var any = Object.keys(r.answers || {}).some(function (k) { return r.answers[k].score || r.answers[k].skipped; });
    return any ? "面接中" : "未実施";
  }

  /* score に null を渡すと「飛ばした」として記録する（平均には入れない） */
  function saveScore(c, idx, score) {
    var qs = questionsOf(c), q = qs[idx];
    var rec = ensureRec(c);
    if (!rec.interview_date) rec.interview_date = today();
    if (rec.interview_status === "未実施") rec.interview_status = "面接中";
    rec.candidate_name = c.name;
    rec.answers[q.question_id] = {
      candidate_id: c.candidate_id, candidate_name: c.name, question_id: q.question_id,
      question_text: q.text, category: q.category, score: score,
      interview_date: rec.interview_date, scored_at: new Date().toISOString()
    };
    if (score == null) rec.answers[q.question_id].skipped = true;
    rec.current_index = idx;
    if (stats(qs, rec.answers, BANK).unscored === 0) rec.interview_status = "完了";
    putRec(rec);
  }

  function setIndex(c, idx) {
    var rec = getRec(c.candidate_id);
    if (!rec) return;
    rec.current_index = idx;
    putRec(rec);
  }

  /* ---------- 共通部品 ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
    });
  }
  function fmt(n) { return n == null ? "—" : n.toFixed(2); }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  function cHash(c) { return "#/c/" + encodeURIComponent(c.candidate_id); }

  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }

  function openModal(html) {
    modal.innerHTML = '<div class="modal-box" role="dialog" aria-modal="true">' + html +
      '<button class="btn modal-close" data-act="close-modal">閉じる</button></div>';
    modal.hidden = false;
  }
  function closeModal() { modal.hidden = true; modal.innerHTML = ""; }
  function modalOpen() { return !modal.hidden; }

  function showGuide() {
    openModal('<h2>採点基準（会話力だけを見る）</h2><p class="muted">漢字・読み・書き・文法試験は採点しません。</p><dl class="guide">' +
      SCORE_GUIDE.map(function (g) { return "<dt>" + g.score + "</dt><dd>" + esc(g.text) + "</dd>"; }).join("") +
      '</dl><h3>平均点の目安（参考評価）</h3><ul class="levels">' +
      '<li><b>4.50〜5.00</b> 非常に高い会話力</li><li><b>3.80〜4.49</b> 日本での就労会話にかなり対応可能</li>' +
      '<li><b>3.00〜3.79</b> 基本会話可能・弱点研修推奨</li><li><b>2.00〜2.99</b> 企業面接前に会話研修が必要</li>' +
      '<li><b>1.00〜1.99</b> 基礎日本語から再教育</li></ul><p class="muted">採用可否は自動で決めません。最終判断は面接官が行います。</p>');
  }

  function showMemo(c) {
    var rec = ensureRec(c);
    openModal('<h2>面接官メモ <span class="muted">（任意）</span></h2><p class="muted">例：日本在住経験あり／聞き返し多い／介護経験は詳しく説明できた</p>' +
      '<textarea id="memoBox" rows="5" maxlength="500">' + esc(rec.memo || "") + "</textarea>");
    var box = document.getElementById("memoBox");
    box.focus();
    box.addEventListener("input", function () {
      var r = ensureRec(c);
      r.memo = box.value;
      putRec(r);
    });
  }

  /* ---------- OUKA PLATFORM（入口の一覧） ----------
   * 「候補者・面接」だけが中身入り。「生徒・学習」「先生」は入口だけで、中身はこれから入れる。
   * ここに嘘の機能を置かない＝空の入口は「まだ中身がありません」と正直に出す。 */
  var HUBS = {
    student: {
      title: "生徒・学習", icon: "▶",
      items: [
        { key: "start", label: "はじめての人の入口（試作）／ सुरु", note: "日本語を習ったことがない人のための入口。習った分だけ日本語が増える・漢字は必ずふりがな" },
        { key: "kana", label: "あいうえお（声で・試作）／ अ इ उ ए ओ", note: "いちばん最初。お手本を聞いて言う → このMacが聞いて「い が え に聞こえた」と教える。終わったらオリエンテーションへ" },
        { key: "ai", label: "AIの授業（試作）／ AI शिक्षक", note: "AIの せんせいが ネパール語・English・日本語で、さいしょ（O1 あ行・か行）から 教える。書き順・なぞる・言う" },
        { key: "class", nopf: 1, label: "出席・終わりの5分", note: "朝 出席を押す。各コマの終わり5分で 1文＋ノートの写真を出す" },
        { key: "homework", label: "宿題 ／ गृहकार्य", note: "今日の しゅくだい（たんご・じゅぎょうの ふくしゅう・ノートの しゃしん）。ここから 出す" },
        { key: "today", label: "今日の教材", note: "その日に使う教材（プリント・スライド）がここに並ぶ" },
        { key: "drill", label: "問題", note: "ドリル・小テスト。問題バンクから出す" },
        { key: "media", label: "動画・音声", note: "動画学習シートとシャドーイング用の音声" },
        { key: "kotoba", label: "ことば帳（きいて いう）／ शब्द पुस्तिका", note: "日常生活・仕事・病院・コンビニ・市役所・行政・入管の ことばを 聞いて 言う。は・が・を の つかいかたも" },
        { key: "emergency", label: "緊急のとき", note: "119・110・#9910などの番号と、電話で言うこと" },
        { key: "interview", nopf: 1, label: "面接の れんしゅう", note: "面接の質問ごとに、こたえ方が3つ（フランク・きっちり・むずかしい）。ならべかえ・自分の答え・面接ごっこ" },
        { key: "speak", label: "声・動画で出す", note: "発音を録音する／はっぴょうの動画を出す" },
        { key: "submit", label: "提出", note: "宿題・作文・録音の提出口" },
        { key: "history", label: "学習履歴", note: "いつ何を勉強したかの記録" },
        { key: "progress", label: "進捗", note: "技能別Level（R/L/W/S/A）と週次の位置" }
      ]
    },
    teacher: {
      title: "先生", icon: "▶",
      items: [
        { key: "class", nopf: 1, label: "毎コマの確認", note: "全員が出たか・出したかを毎コマ確認。出席は先生が決める。ACTION・態度もここで" },
        { key: "today", label: "今日の授業", note: "日次授業指示書（9ステップ）を1日1枚で表示" },
        { key: "materials", label: "教材", note: "その授業で配る教材の一覧" },
        { key: "report", label: "報告を送る", note: "生徒のこと・授業のこと・直してほしい所を書いて送る（Claudeが読んで、直すか代表に聞くか決める）" },
        { key: "study", label: "先生の勉強", note: "先生が自分で日本語を勉強する本（N5→N1・雑学・漢字・教え方メモ）" },
        { key: "nepali", label: "ネパール語を学ぶ（さくら先生・試作）", note: "日本人向け。ネパール語ゼロから、さくら先生と 聞いて・まねして・言う（あいさつ・数字・教室・命を守ることば）" },
        { key: "nepali_answer", label: "ネパール語の質問に答える", note: "ネパール語を学ぶ人から来た「わからない」に答える（オンライン版）" },
        { key: "guide", label: "Teacher Guide", note: "教え方・板書・つまずきへの対応（SOP/教師授業マニュアル を入れる予定）" },
        { key: "assign", label: "宿題を出す", note: "クラス・生徒を選んで宿題を割り当てる" },
        { key: "inbox", label: "提出物確認", note: "誰が出した・出していないかの一覧" },
        { key: "photos", label: "ノートの写真", note: "書く宿題の写真を見て ○△× を付ける" },
        { key: "voices", label: "生徒の声", note: "宿題で録音した声を聞いて ○△× を付ける（オンライン版）" },
        { key: "grade", label: "採点", note: "小テスト・作文の採点入力" },
        { key: "progress", label: "生徒進捗", note: "クラス全体と生徒ごとの到達状況" }
      ]
    }
  };  /* AIの授業（試作）は データ（声つき）がある時だけ入口を出す＝いまは学校のMac版だけ */
  HUBS.teacher.items = HUBS.teacher.items.filter(function (it) { return (it.key !== "nepali" || window.OUKA_AI_NEPALI) && (it.key !== "nepali_answer" || ONLINE); });
  /* ネパール語を学ぶ人（日本人）＝画面は日本語だけ（2026-10-04 代表「ネパール語を勉強したい人は ネパール語の生徒画面」） */
  HUBS.nepali = { title: "ネパール語の勉強", icon: "▶", items: [
    { key: "home", label: "さくら先生の ネパール語", note: "授業・ことばカード・クイズ・書き順・なぞる・質問" },
    { key: "qa", label: "❓ 質問と答え", note: "わからない所を 送ると、先生が 答えます" }
  ] };
  if (!(window.OUKA_AI_NEPALI) || !ONLINE) delete HUBS.nepali;   /* 学校のMac版は 先生メニューの「ネパール語」から入る（入口の区画を増やさない） */
  /* はじめての人の入口（試作・承認前）は 学校のMac版だけ（オンラインの生徒には まだ出さない） */
  if (ONLINE) HUBS.student.items = HUBS.student.items.filter(function (it) { return it.key !== "start" && it.key !== "kana"; });
  HUBS.student.items = HUBS.student.items.filter(function (it) {
    return it.key !== "ai" || window.OUKA_AI_LESSON || (window.OUKA_LESSONS && window.OUKA_LESSONS.ai_lesson);
  });


  function renderPlatform() {
    headName.textContent = "";
    var list = candidates();
    var done = list.filter(function (c) { return statusOf(c) === "完了"; }).length;
    var doing = list.filter(function (c) { return statusOf(c) === "面接中"; }).length;
    view.innerHTML =
      '<section class="platform">' +
      fileWarning() +
      '<h1 class="pf-title">OUKA PLATFORM</h1>' +
      (!ONLINE || ONLINE.can.teacher ? '<div class="pf-top"><a class="btn" href="#/check">' +
        (ONLINE && !ONLINE.can.check ? "提出状況（生徒）" : "代表の確認（誰がやっていないか）") + "</a>" +
        ' <a class="btn btn-primary" href="#/teacher/class">毎コマの確認（出席）</a></div>' : "") +
      (LESSONS ? fieldPicker() : "") +
      '<div class="pf-grid">' +
      (ONLINE ? (ONLINE.can.interview
        ? '<div class="pf-card"><h2>候補者・面接</h2><p class="pf-stat pf-empty">面接は、いまは学校のMacの面接アプリで行います（オンライン版は次の段階）。</p></div>'
        : "") : '<div class="pf-card pf-live"><h2>候補者・面接</h2>' +
      '<p class="pf-stat">候補者 ' + list.length + "人　／　面接中 " + doing + "　完了 " + done + "</p>" +
      '<div class="pf-links">' +
      '<a class="btn btn-primary btn-xl" id="pfUpload" href="#/upload">＋ 履歴書をアップロード</a>' +
      '<a class="btn btn-xl" id="pfNew" href="#/new">＋ 新規候補者</a>' +
      '<a class="btn btn-xl" id="pfList" href="#/candidates">候補者一覧・面接</a>' +
      '<a class="btn btn-xl" href="#/results">全結果・評価資料</a>' +
      "</div></div>") +
      Object.keys(HUBS).filter(function (k) { return !ONLINE || ONLINE.can[k]; }).map(function (k) {
        var h = HUBS[k];
        var hasData = k === "nepali" ? !!window.OUKA_AI_NEPALI : LESSONS;   /* 2026-10-14 ネパール語の 枠は ネパール語の 授業データで 決める（日本語の 教材で 決めて「準備中」に なっていた） */
        var liveN = h.items.filter(function (it) { return LIVE[k + "/" + it.key] && hasData; }).length;
        return '<div class="pf-card' + (liveN ? " pf-live" : "") + '"><h2>' + esc(h.title) + "</h2>" +
          (liveN ? '<p class="pf-stat">' + (currentField().code ? esc(currentField().label) + "コース" : "コース未選択") + "　／　教材 Day1〜" + dayCount() + "　／　今日＝Day " + currentDay() + "</p>"
            : '<p class="pf-stat pf-empty">入口だけ（中身はこれから）</p>') +
          '<div class="pf-links pf-small">' +
          h.items.filter(function (it) { return !it.nopf; }).map(function (it) {   /* nopf＝入口（OUKA PLATFORM）には出さない（入口が 1画面に 収まらなくなる）。生徒の画面からは 入れる */
            var live = LIVE[k + "/" + it.key] && hasData;
            return '<a class="btn' + (live ? "" : " btn-soon") + '" href="#/' + k + "/" + it.key + '">' + esc(it.label) + (live ? "" : "<small>準備中</small>") + "</a>";
          }).join("") +
          "</div></div>";
      }).join("") +
      "</div>" +
      '<p class="muted small">面接の評価は会話力だけを見ます。参考評価であり、採用可否は面接官が判断します。</p>' +
      "</section>";
  }

  /* ---------- 辞書（2026-10-26 代表「押したら辞書で見れる」）＝生徒の画面の 日本語を 押すと 意味が 出る。
   * 元＝JMdict・KANJIDIC2（© EDRDG・CC BY-SA 4.0）＝出典を 消さない。小さい辞書（data/jisho.js）を 初めて 押した時に 読む。 */
  var JISHO = null, JISHO_LOADING = false;
  function jishoLoad(cb) {
    if (window.OUKA_JISHO) { JISHO = window.OUKA_JISHO; cb(); return; }
    if (JISHO_LOADING) return;
    JISHO_LOADING = true;
    var el = document.createElement("script");
    el.src = "data/jisho.js"; el.onload = function () { JISHO = window.OUKA_JISHO; JISHO_LOADING = false; cb(); };
    el.onerror = function () { JISHO_LOADING = false; };
    document.body.appendChild(el);
  }
  function jishoEn() { return window.OUKA_LANG === "en"; }
  function jishoPoint(x, y) {
    var r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) { var p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
    return r && r.startContainer && r.startContainer.nodeType === 3 ? { node: r.startContainer, off: r.startOffset } : null;
  }
  function jishoFind(text, off) {
    var JP = /[\u3040-\u30ff\u3400-\u9fff々ー]/;
    if (off >= text.length || !JP.test(text[off])) { if (off > 0 && JP.test(text[off - 1])) off--; else return null; }
    var best = null, max = JISHO.max || 12;
    for (var st = Math.max(0, off - max + 1); st <= off; st++) {
      if (!JP.test(text[st])) continue;
      for (var len = Math.min(max, text.length - st); len >= 1; len--) {
        if (st + len <= off) break;
        var w = text.substr(st, len);
        if (!JP.test(w[w.length - 1]) && len > 1) continue;
        if (JISHO.w[w] && (!best || len > best.w.length)) { best = { w: w, st: st }; break; }
      }
    }
    if (best) return best;
    var ch = text[off];
    return JISHO.k[ch] ? { w: ch, st: off } : null;
  }
  function jishoShow(hit) {
    var en = jishoEn(), d = JISHO.w[hit.w], pop = document.getElementById("jishoPop");
    if (!pop) { pop = document.createElement("div"); pop.id = "jishoPop"; pop.className = "jisho-pop"; document.body.appendChild(pop); }
    var kan = hit.w.split("").filter(function (c) { return JISHO.k[c]; }).map(function (c) {
      var k = JISHO.k[c];
      return '<div class="jp-k"><b class="jp-kc">' + esc(c) + "</b> " + esc(k[0]) + (k[1] || k[2] ? '<br><small>' + (k[1] ? "音 " + esc(k[1]) : "") + (k[1] && k[2] ? "　" : "") + (k[2] ? "訓 " + esc(k[2]) : "") + (k[3] ? "　" + k[3] + (en ? " strokes" : "画") : "") + "</small>" : "") + "</div>";
    }).join("");
    pop.innerHTML = '<button class="jp-x" type="button" aria-label="close">✕</button>' +
      '<div class="jp-w">' + esc(hit.w) + (d && d[0] && d[0] !== hit.w ? ' <span class="jp-r">' + esc(d[0]) + "</span>" : "") + "</div>" +
      (d ? (d[2] ? '<div class="jp-base">' + esc(d[2]) + "</div>" : "") + '<div class="jp-m">' + esc(d[1]) + "</div>" : "") +
      (kan && hit.w.length > 0 ? '<div class="jp-kl">' + kan + "</div>" : "") +
      '<div class="jp-c">' + esc(JISHO.credit) + "</div>";
    pop.hidden = false;
    pop.querySelector(".jp-x").onclick = function () { pop.hidden = true; };
  }
  function jishoClick(ev) {
    if (!ONLINE || window.OUKA_JISHO_OFF) return;
    var t = ev.target;
    if (!t || !t.closest || t.closest("a,button,input,textarea,select,label,[data-act],[data-nh],.cand,.jisho-pop,.ai-ctl")) return;
    var pt = jishoPoint(ev.clientX, ev.clientY);
    if (!pt) return;
    /* ふりがな（ruby）で文字が 分かれていても 語を 探せるように、まわりの文を ふりがな抜きで つなげて 探す */
    var nd = pt.node, par = nd.parentNode;
    if (par && par.closest && par.closest("rt")) return;
    var blk = par && par.closest ? par.closest("p,li,td,th,h1,h2,h3,h4,div,section,button,span") : null;
    var text = nd.nodeValue, off = pt.off;
    if (blk) {
      var tw = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT, null), m, acc = "", at = -1;
      while ((m = tw.nextNode())) {
        if (m.parentNode.closest && m.parentNode.closest("rt")) continue;
        if (m === nd) at = acc.length;
        acc += m.nodeValue;
      }
      if (at >= 0) { text = acc; off = at + pt.off; }
    }
    jishoLoad(function () {
      var hit = jishoFind(text, off);
      if (hit) jishoShow(hit);
    });
  }
  view.addEventListener("click", jishoClick);

  /* 線のアイコン（絵文字は使わない＝有料の教材として見られる見た目に。2026-10-26 代表「AI感満載」） */
  var SVG_ICONS = {
    sprout: '<path d="M12 21v-8"/><path d="M12 13c0-4 3-6 7-6 0 4-3 6-7 6z"/><path d="M12 15c0-3-2-5-6-5 0 3 2 5 6 5z"/>',
    book: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H20v15H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M4 20.5A1.5 1.5 0 0 1 5.5 19H20"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
    chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 15l4-4 3 3 5-6"/>',
    alert: '<path d="M12 3 2.5 20h19z"/><path d="M12 10v4.5"/><path d="M12 17.5v.1"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    chevron: '<path d="M9 5l7 7-7 7"/>',
    chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/><path d="M8 9.5h8M8 12.5h5"/>'
  };
  function svgIcon(name) {
    return '<svg class="ic" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (SVG_ICONS[name] || "") + "</svg>";
  }
  /* マナーと日本の文化（2026-10-26）＝シリーズ（ゴミ出し・交通安全…）→ 項目を 1つずつ 読む。日本語だけ・漢字は押すと辞書 */
  function renderMannersSeries(fi) {
    var S = mannersData() || [];
    headName.textContent = STUDENT_FOLDERS[fi].title;
    view.innerHTML = '<section class="home"><div class="home-head"><h1>' + esc(STUDENT_FOLDERS[fi].title) + "</h1>" +
      '<div class="tools"><a class="btn btn-sm" href="#/student">← 生徒・学習</a></div></div><div class="cand-grid">' +
      S.map(function (x, k) { return studentRow("#/student/manners/" + k, "chevron", esc(x.title), x.items.length + (window.OUKA_LANG === "en" ? " lessons" : " 本")); }).join("") + "</div></section>";
  }
  function renderMannersList(k) {
    var S = mannersData() || [], x = S[k];
    if (!x) { location.replace("#/student"); return; }
    headName.textContent = x.title;
    var cur = "", rows = "";
    x.items.forEach(function (it, j) {
      if (it.set !== cur) { cur = it.set; rows += '<h2 class="sec-h">' + esc(cur) + "</h2>"; }
      rows += studentRow("#/student/mannersitem/" + (k * 1000 + j), "chevron", esc(it.t), esc(it.id));
    });
    view.innerHTML = '<section class="home"><div class="home-head"><h1>' + esc(x.title) + "</h1>" +
      '<div class="tools"><a class="btn btn-sm" href="#/student/folder/' + STUDENT_FOLDERS.findIndex(function (f) { return f.manners; }) + '">← back</a></div></div><div class="cand-grid">' + rows + "</div></section>";
  }
  function ytId(u) { var m = /(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/.exec(u || ""); return m ? m[1] : ""; }
  var MN_LANG = "ja";
  function mannersVideoBox(it, code) {
    var v = it.v, en = window.OUKA_LANG === "en";
    if (!v) return "";
    var lg = MN_LANG === "ne" && v.ne ? "ne" : "ja", id = ytId(v[lg] || v.ja);
    if (!id) return "";
    return '<div class="mn-video"><h2 class="sec-h">' + (en ? "Our video" : "桜花の動画") + (v.title ? " · " + esc(v.title) : "") + "</h2>" +
      (v.ne && v.ja ? '<div class="mn-vl"><button class="btn btn-sm' + (lg === "ja" ? " btn-primary" : "") + '" data-mn="ja">日本語</button> <button class="btn btn-sm' + (lg === "ne" ? " btn-primary" : "") + '" data-mn="ne">नेपाली</button></div>' : "") +
      '<div class="mn-frame"><iframe src="https://www.youtube-nocookie.com/embed/' + id + '" title="video" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>' +
      '<a class="btn btn-sm" target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + id + '">' + (en ? "Open in YouTube" : "YouTubeで開く") + "</a></div>";
  }
  function renderMannersItem(code) {
    var S = mannersData() || [], k = Math.floor(code / 1000), j = code % 1000, x = S[k], it = x && x.items[j];
    if (!it) { location.replace("#/student"); return; }
    headName.textContent = x.title;
    var prev = j > 0 ? "#/student/mannersitem/" + (k * 1000 + j - 1) : "", next = j < x.items.length - 1 ? "#/student/mannersitem/" + (k * 1000 + j + 1) : "";
    var en = window.OUKA_LANG === "en";
    view.innerHTML = '<section class="lesson manners"><div class="nh-top"><a class="btn btn-sm" href="#/student/manners/' + k + '">' + (en ? "\u2190 List" : "\u2190 \u4e00\u89a7") + "</a><b>" + esc(x.title) + " \u00b7 " + esc(it.id) + "</b></div>" +
      '<h1 class="mn-t">' + esc(it.t) + "</h1>" +
      (it.scr ? '<p class="mn-scr muted small">' + (en ? "Picture: " : "\u753b\u9762\uff1a") + esc(it.scr) + "</p>" : "") +
      '<div class="mn-ja">' + esc(it.ja).replace(/\n/g, "<br>") + "</div>" + mannersVideoBox(it, code) +
      '<p class="muted small">' + (en ? "Tap any Japanese word to see its meaning." : "\u65e5\u672c\u8a9e\u3092\u62bc\u3059\u3068\u610f\u5473\u304c\u51fa\u307e\u3059\u3002") + "</p>" +
      '<div class="ai-ctl">' + (prev ? '<a class="btn" href="' + prev + '">\u2039 ' + (en ? "Back" : "\u307e\u3048") + "</a>" : "<span></span>") +
      (next ? '<a class="btn btn-primary" href="' + next + '">' + (en ? "Next" : "\u3064\u304e") + " \u203a</a>" : "") + "</div></section>";
    nhBind("[data-mn]", function (el) { MN_LANG = el.getAttribute("data-mn"); renderMannersItem(code); });
  }
  /* 生徒ホームの「フォルダ」（2026-10-26 代表「日本語風と同じ感じに」）＝押すと中の項目が一覧で出る。
   * 項目の鍵は HUBS.student.items の key。足す時は ここに 1行（中身が 無い フォルダは 出ない） */
  var STUDENT_FOLDERS = [
    { icon: "sprout", title: "はじめての人の 入口", sub: "あいうえお・AIの授業", keys: ["start", "kana", "ai"] },
    { icon: "book", title: "今日の 勉強", sub: "宿題・教材・問題・動画", keys: ["homework", "today", "kotoba", "drill", "media", "study"] },
    { icon: "mic", title: "出す", sub: "声・動画・提出", keys: ["speak", "submit"] },
    { icon: "heart", title: "マナーと日本の文化", sub: "ゴミ・交通・近所・まち・職場", manners: true, keys: [] },
    { icon: "chat", title: "面接の れんしゅう", sub: "こたえ方3つ・ならべかえ・面接ごっこ", direct: "#/student/interview", keys: [] },
    { icon: "chart", title: "記録", sub: "学習履歴・進捗", keys: ["history", "progress"] }
  ];
  function mannersData() { var m = (LESSONS && LESSONS.manners) || window.OUKA_MANNERS || null; return m && m.series && m.series.length ? m.series : null; }
  function studentItems(f) {
    if (f.manners) return mannersData() ? [1] : [];
    if (f.direct) return ivpData() ? [1] : [];
    return f.keys.map(function (k) { return k === "study" ? { key: "study", label: "N5 → N1 の勉強", note: "ことば・ぶんぽう・日本のはなし・漢字（第1巻 N5前半）" } : HUBS.student.items.filter(function (x) { return x.key === k; })[0]; })
      .filter(function (x) { return x && LIVE["student/" + x.key] && LESSONS; });
  }
  function studentRow(href, icon, name, sub) {
    return '<a class="cand nh-row" href="' + href + '"><span class="cand-name"><span class="nh-ic">' + svgIcon(icon) + '</span><span class="nh-t">' + name + "</span>" +
      '<span class="nh-sub">' + sub + "</span></span></a>";
  }
  function renderStudentHome() {
    headName.textContent = HUBS.student.title;
    var rows = STUDENT_FOLDERS.map(function (f, i) {
      var n = studentItems(f).length;
      return n ? studentRow(f.direct || "#/student/folder/" + i, f.icon, esc(f.title), esc(f.sub)) : "";
    }).join("") + studentRow("#/student/emergency", "alert", "緊急のとき", "119・110・#9910");
    view.innerHTML = '<section class="home"><div class="home-head"><h1>' + esc(HUBS.student.title) + "</h1>" +
      ((window.OUKA_ONLINE && !window.OUKA_ONLINE.can.teacher) ? "" : '<div class="tools"><a class="btn btn-primary" href="#/">OUKA PLATFORM へ</a></div>') +
      '</div><div class="cand-grid">' + rows + "</div></section>";
  }
  function renderStudentFolder(i) {
    var f = STUDENT_FOLDERS[i];
    if (!f) { location.replace("#/student"); return; }
    headName.textContent = f.title;
    if (f.manners) { renderMannersSeries(i); return; }
    view.innerHTML = '<section class="home"><div class="home-head"><h1>' + esc(f.title) + "</h1>" +
      '<div class="tools"><a class="btn btn-sm" href="#/student">← 生徒・学習</a></div></div><div class="cand-grid">' +
      studentItems(f).map(function (x) { return studentRow("#/student/" + x.key, "chevron", esc(x.label), (window.OUKA_LANG === "en" ? "" : esc(x.note || "").slice(0, 60))); }).join("") +
      "</div></section>";
  }

  function renderHub(key) {
    if (key === "student" && window.OUKA_ONLINE) return renderStudentHome();   /* 生徒に配るオンライン版だけ。学校のMac版は 今までの一覧 */
    var h = HUBS[key];
    headName.textContent = h.title;
    view.innerHTML = '<section class="home"><div class="home-head"><h1>' + esc(h.title) + '</h1>' +
      '<div class="tools"><a class="btn btn-primary" href="#/">OUKA PLATFORM へ</a></div></div>' +
      '<div class="cand-grid">' + h.items.map(function (it) {
        var live = LIVE[key + "/" + it.key] && (key === "nepali" ? !!window.OUKA_AI_NEPALI : LESSONS);
        return '<a class="cand" href="#/' + key + "/" + it.key + '" data-item="' + it.key + '"><span class="cand-name">' + esc(it.label) + "</span>" +
          (live ? '<span class="chip st-完了">使える</span>' : '<span class="chip st-未実施">準備中</span>') + "</a>";
      }).join("") + "</div></section>";
  }

  function renderSoon(key, item) {
    var h = HUBS[key] || { title: "", items: [] };
    var it = h.items.filter(function (x) { return x.key === item; })[0] || { label: item, note: "" };
    headName.textContent = h.title + "／" + it.label;
    view.innerHTML = '<section class="start"><div class="start-name"><h1>' + esc(it.label) + "</h1>" +
      '<span class="chip st-未実施">準備中</span></div>' +
      '<div class="soon"><p><b>ここにはまだ中身がありません。</b></p>' +
      "<p>入る予定のもの：" + esc(it.note) + "</p>" +
      "<p class='muted small'>データ（生徒・教材・宿題）を入れると、この画面に出るようになります。" +
      "面接の機能はそのまま使えます。</p></div>" +
      '<div class="start-btns"><a class="btn btn-xl" href="#/' + key + '">' + esc(h.title) + 'の入口へ戻る</a>' +
      '<a class="btn btn-primary btn-xl" href="#/">OUKA PLATFORM へ</a></div></section>';
  }

  /* ---------- 教材（data/lessons.js ＝ 6ヶ月標準教育パッケージ Ver1.0 をそのまま取り込んだもの） ----------
   * 文言は日次授業指示書PDFと一字一句同じ（_tools/教材データを取り込む.py が同じ関数から作る）。
   * ここで教育内容を書き足さない。 */
  var LESSONS = window.OUKA_LESSONS || null;
  /* もっと問題（試作 2026-10-14）＝128日で使っていない問題。正本＝_tools/追加問題.py（ここで問題を書き足さない） */
  var DREX = window.OUKA_DRILL_EXTRA || { groups: [], problems: {} };
  if (LESSONS) Object.keys(DREX.problems).forEach(function (id) { if (!LESSONS.problems[id]) LESSONS.problems[id] = DREX.problems[id]; });
  var STUDY = window.OUKA_TEACHER_STUDY || null;
  var FIELDS = window.OUKA_FIELDS || { list: [], common_media: [], neutral_categories: [] };
  var VIDEOS = window.OUKA_VIDEOS || { life_nepali: { items: [] }, fields: {} };
  var EMG = window.OUKA_EMERGENCY || null;
  function fieldList() { return (FIELDS.list || []).filter(function (f) { return f.active; }); }
  var NO_FIELD = { code: "", label: "コース未選択", media: [] };
  function currentField() {
    var c = settings().field;
    var l = fieldList();
    for (var i = 0; i < l.length; i++) if (l[i].code === c) return l[i];
    return NO_FIELD;   /* ★勝手に建設にしない。選ぶまで未選択 */
  }
  function setField(code) { var s2 = settings(); s2.field = code; writeJSON(SETTINGS_KEY, s2); }
  function isKensetsu() { return currentField().code === "kensetsu"; }
  function neutralCat(cat) { return (FIELDS.neutral_categories || []).indexOf(cat) >= 0; }
  function fieldPicker() {
    var cur = currentField();
    return '<div class="field-pick' + (cur.code ? "" : " field-pick-need") + '">' +
      "<span class='field-label'>" + (cur.code ? "コース：" : "コースを選んでください →") + "</span>" +
      fieldList().map(function (f) {
        return '<button class="btn btn-field' + (f.code === cur.code ? " btn-primary" : "") + '" data-act="set-field" data-field="' + f.code + '">' + esc(f.label) + "</button>";
      }).join("") + "</div>";
  }
  /* コース未選択のときに、その場で選べる案内を出す（空の画面を出さない） */
  function needField(where) {
    return '<div class="warn"><b>コースが選ばれていません。</b>上の［' +
      fieldList().map(function (f) { return f.label; }).join("］［") + "］から選ぶと、" + where + "がその分野のものに変わります。</div>";
  }
  /* 押したらすぐ動画が出るカード。直リンクが無いものは「行き方」を出す。 */
  function videoCard(v) {
    if (v.own) {
      return '<div class="video-card own"><span class="v-badge own">これから作る</span>' +
        '<span class="v-title">' + esc(v.label) + "</span>" +
        '<span class="v-meta">' + esc(v.org || "") + (v.lang ? "　／　" + esc(v.lang) : "") + "</span>" +
        (v.note ? '<span class="v-note">' + esc(v.note) + "</span>" : "") + "</div>";
    }
    if (v.url) {
      return '<a class="video-card" target="_blank" rel="noopener" href="' + esc(v.url) + '">' +
        '<span class="v-badge">▶ すぐ見る</span><span class="v-title">' + esc(v.label) + "</span>" +
        '<span class="v-meta">' + esc(v.org || "") + (v.lang ? "　／　" + esc(v.lang) : "") + "</span></a>";
    }
    var steps = (v.steps || []).map(function (t, i) { return "<li>" + esc(t) + "</li>"; }).join("");
    return '<div class="video-card steps-card">' +
      '<span class="v-badge way">行き方</span><span class="v-title">' + esc(v.label) + "</span>" +
      '<span class="v-meta">' + esc(v.org || "") + (v.lang ? "　／　" + esc(v.lang) : "") + "</span>" +
      (steps ? "<ol class='v-steps'>" + steps + "</ol>" : "") +
      (v.url_page ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(v.url_page) + '">ページを開く</a>' : "") + "</div>";
  }

  function mediaCard(m) {
    return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(m.url) + '">' +
      '<span class="media-type">' + esc(m.type) + "</span>" +
      '<span class="media-title">' + esc(m.title) + "</span>" +
      '<span class="media-meta">' + esc(m.org) + "　／　" + esc(m.lang) + "</span></a>";
  }
  var LIVE = { "student/interview": 1, "student/kana": 1, "student/kaki": 1, "teacher/guide": 1, "teacher/assign": 1, "nepali/learn": 1, "nepali/home": 1, "nepali/words": 1, "nepali/quiz": 1, "nepali/kaki": 1, "nepali/nazoru": 1, "student/start": 1, "student/ai": 1, "teacher/report": 1, "teacher/today": 1, "teacher/materials": 1, "student/today": 1, "student/drill": 1, "student/more": 1, "student/kaigo": 1, "student/kensetsu": 1, "student/homework": 1,
    "student/class": 1, "teacher/class": 1, "student/media": 1, "student/emergency": 1, "student/kotoba": 1, "student/submit": 1, "student/speak": 1, "teacher/inbox": 1,
    "teacher/study": 1, "student/study": 1, "student/history": 1, "teacher/grade": 1, "teacher/photos": 1, "teacher/voices": 1, "teacher/nepali": 1, "nepali/qa": 1, "nepali/check": 1, "nepali/practice": 1, "nepali/ecard": 1, "student/ecard": 1, "student/folder": 1, "student/manners": 1, "student/mannersitem": 1, "nepali/folder": 1, "nepali/pack": 1, "nepali/ask": 1, "teacher/nepali_qa": 1, "teacher/nepali_answer": 1 };
  var MAT_BASE = "materials/";

  function dayCount() { return LESSONS ? LESSONS.days.length : 0; }
  function currentDay() {
    var n = parseInt(settings().current_day, 10);
    return n >= 1 && n <= dayCount() ? n : 1;
  }
  function setCurrentDay(n) { var s = settings(); s.current_day = n; writeJSON(SETTINGS_KEY, s); }
  function dayData(n) { return LESSONS && LESSONS.days[n - 1]; }
  /* あとから作った教材（書き順・オリエンテーション・先生の勉強 ほか）＝data/materials_extra.js（正本＝_tools/教材一覧.py） */
  var MEX = window.OUKA_MATERIALS_EXTRA || (LESSONS && LESSONS.materials_extra) || { groups: [] };
  function matExtraItems() { var o = []; MEX.groups.forEach(function (g) { g.items.forEach(function (m) { o.push(m); }); }); return o; }
  function matInfo(file) {
    var list = ((LESSONS && LESSONS.materials) || []).concat(matExtraItems().map(function (m) { return { file: m.file, no: "", title: m.title, for: m.for }; }));
    for (var i = 0; i < list.length; i++) if (list[i].file === file) return list[i];
    return null;
  }
  function matLink(file, cls) {
    var m = matInfo(file);
    var title = m ? (m.no ? m.no + " " : "") + m.title : file;
    if (!m) return '<span class="muted">' + esc(title) + "（ファイルなし）</span>";
    return '<a class="btn ' + (cls || "") + '" target="_blank" rel="noopener" href="' + MAT_BASE + encodeURIComponent(m.file) + '">' + esc(title) + "</a>";
  }

  function dayNav(role, item, n) {
    var max = dayCount(), cur = currentDay();
    var opts = "";
    for (var i = 1; i <= max; i++) {
      var dd = dayData(i);
      opts += '<option value="' + i + '"' + (i === n ? " selected" : "") + ">Day " + i + (dd.is_test ? "（ふるい）" : "") + (i === cur ? " ← 今日" : "") + "</option>";
    }
    return '<div class="day-nav">' +
      '<a class="btn" id="dayPrev" href="#/' + role + "/" + item + "/" + Math.max(1, n - 1) + '"' + (n <= 1 ? ' aria-disabled="true"' : "") + ">← 前のDay</a>" +
      '<select id="daySel" data-role="' + role + '" data-item="' + item + '">' + opts + "</select>" +
      '<a class="btn" id="dayNext" href="#/' + role + "/" + item + "/" + Math.min(max, n + 1) + '">次のDay →</a>' +
      (role === "teacher" ? (n === cur ? '<span class="chip st-完了">今日のDay</span>' :
        '<button class="btn btn-primary" id="setToday" data-act="set-today" data-day="' + n + '">このDayを「今日」にする</button>') : "") +
      "</div>";
  }

  function noLessons() {
    view.innerHTML = '<section class="start"><div class="soon"><p><b>教材データが入っていません。</b></p>' +
      "<p>パソコンで <code>python3 _tools/教材データを取り込む.py</code> を実行すると入ります。</p></div></section>";
  }

  function kv(k, v) { return "<tr><th>" + k + "</th><td>" + v + "</td></tr>"; }

  /* 先生：今日の授業（日次授業指示書 1日分） */
  /* ネパール語版（2026-10-02）＝ネパール語版PDFと同じ正本から作った data/lessons_ne.js。草案＝マドゥ先生の確認前 */
  var LNE = window.OUKA_LESSONS_NE || (LESSONS && LESSONS.ne) || null;
  var UPD = window.OUKA_APP_UPDATE || (LESSONS && LESSONS.update) || null;
  function langSwitch(cur) {
    if (!LNE) return "";
    return '<div class="lang-sw"><button class="btn' + (cur === "ja" ? " btn-primary" : "") + '" data-act="set-lang" data-lang="ja">日本語</button>' +
      '<button class="btn' + (cur === "ne" ? " btn-primary" : "") + '" data-act="set-lang" data-lang="ne">नेपाली</button></div>';
  }
  /* 「いつ・何が」変わったか（アプリに反映したツールが書く data/update.js）。授業中には入れ替えない */
  function updateNote() {
    if (!UPD || !UPD.applied_at) return "";
    return '<div class="upd-note">教材の更新 ' + esc(String(UPD.applied_at).slice(5, 16).replace("T", " ")) +
      (UPD.changed && UPD.changed.length ? "　変わった所：" + esc(UPD.changed.join("・")) : "") + "</div>";
  }
  function teacherLang() { return LNE && settings().teacher_lang === "ne" ? "ne" : "ja"; }

  function renderTeacherDay(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    headName.textContent = "先生／今日の授業 Day " + n;
    if (teacherLang() === "ne" && LNE.days[n - 1]) {
      view.innerHTML = '<style>' + LNE.css + "</style>" + '<section class="lesson">' + dayNav("teacher", "today", n) + langSwitch("ne") + updateNote() +
        '<div class="nep">' + LNE.days[n - 1] + "</div></section>";
      bindDaySel();
      return;
    }
    var steps = d.steps.map(function (s, i) {
      return '<div class="step"><span class="step-no">' + (i + 1) + "</span><b>" + esc(s.name) + "</b><div>" + s.text + "</div></div>";
    }).join("");
    var tests = d.tests.map(function (t) { return "<tr><td>" + t.item + "</td><td class='num'>" + esc(t.count) + "</td><td class='num'>" + esc(t.points) + "</td></tr>"; }).join("");
    view.innerHTML = '<section class="lesson">' + dayNav("teacher", "today", n) + langSwitch("ja") + updateNote() + fieldPicker() +
      '<div class="lesson-head"><h1>Day ' + d.day + ' <small>Week ' + d.week + (d.is_test ? "　／　週次ふるい（テスト日）" : "") + "</small></h1>" +
      '<span class="chip lv">' + esc(d.level) + "</span></div>" +
      (d.note ? '<div class="warn"><b>' + d.note.title + "</b>　" + d.note.text + "</div>" : "") +
      '<table class="profile lesson-tab">' +
      kv("目標LEVEL", esc(d.level + "　／　" + d.phase)) + kv("みん日", esc(d.lesson)) +
      kv("今日の文法", "<b>" + esc(d.grammar) + "</b>") + kv("今日の語彙", esc(d.vocab)) + kv("今日の漢字", esc(d.kanji)) +
      kv("安全・仕事", "共通仕事：" + esc(d.work) + "<br>安全：" + esc(d.safety) + "<br>" +
        (isKensetsu() || !currentField().code ? esc(d.kensetsu_label) + "：" + esc(d.kensetsu)
          : '<span class="muted">' + esc(d.kensetsu_label) + "：" + esc(d.kensetsu) +
            '</span><br><span class="warn-inline">↑ これは建設の内容。' + esc(currentField().label) +
            'コースでは、この行の代わりに' + (d.day > 62 ? esc(currentField().label) + "の実技" : "日本語の指示で動く訓練（Language Action）") +
            "を行う。" + esc(currentField().label) + "の実技教材はまだ作っていない。</span>")) +
      "</table>" +
      '<h2 class="sec-h">使う物</h2><div class="mat-row">' + d.materials.map(function (f) { return matLink(f); }).join("") + "</div>" +
      '<p class="small">問題バンク：' + d.bank_text + "</p>" +
      '<p class="small">動画：' + (d.video ? '<a target="_blank" rel="noopener" href="' + esc(d.video.url) + '">' + esc(d.video.title) + "</a>" : "この日は動画なし（前回の動画学習シートの未完了分を仕上げる）") + "</p>" +
      '<h2 class="sec-h">授業（9ステップ）</h2>' + steps +
      '<div class="step"><span class="step-no">8</span><b>TEST</b><div><table class="rtable test-tab"><thead><tr><th>項目</th><th>問数</th><th>配点</th></tr></thead><tbody>' + tests +
      "</tbody></table><p class='small'><b>合格点</b>　" + d.total + "</p></div></div>" +
      '<div class="step"><span class="step-no">9</span><b>ACTION</b><div>' + d.action + "</div></div>" +
      '<div class="box"><b>宿題</b>　' + d.homework + "</div>" +
      '<div class="box"><b>不合格ルート</b>　' + d.fail_route + "</div>" +
      '<p class="muted small">出典：6ヶ月標準教育パッケージ Ver1.0（凍結）の日次授業指示書と同じ内容。Day1〜128は標準進度で、暦日とは一致しない。</p>' +
      "</section>";
    bindDaySel();
  }

  /* 先生：教材（PDF一覧） */
  function renderTeacherMaterials() {
    if (!LESSONS) return noLessons();
    headName.textContent = "先生／教材";
    var group = function (who, title) {
      return '<h2 class="sec-h">' + title + '</h2><div class="mat-grid">' + LESSONS.materials.filter(function (m) { return m.for === who; })
        .map(function (m) { return matLink(m.file, "mat-btn"); }).join("") + "</div>";
    };
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>教材</h1>' +
      '<div class="tools"><a class="btn btn-primary" href="#/teacher/today">今日の授業</a></div></div>' +
      MEX.groups.map(function (g) {
        return '<h2 class="sec-h">' + esc(g.title) + (g.for === "student" ? "（生徒にも見せる）" : "") + '</h2><div class="mat-grid">' +
          g.items.map(function (m) { return matLink(m.file, "mat-btn"); }).join("") + "</div>";
      }).join("") +
      group("student", "教材 01〜33：生徒にも見せる") + group("teacher", "教材 01〜33：先生用（テスト・記録用紙・先生向け説明）") +
      '<p class="muted small">押すとPDFが別のタブで開きます。中身は配布用PDF／教材_第1期 と同じもの（' + esc(LESSONS.source.imported_at) + " 取り込み）。</p></section>";
  }

  /* 先生：先生の勉強（N5→N1。本体のPDFはこのアプリの materials に入っている） */
  var STUDY_BOOKS = [
    { file: "P1_先生の勉強ノート_第1巻_N5.pdf", title: "第1巻", note: "N5前半／A4 26枚・ユニット12・漢字62字・宿題72こ", ready: true },
    { title: "第2巻", note: "N5後半／みん日 L1-25 の残り・自動詞と他動詞の入口", ready: false },
    { title: "第3巻", note: "N4／みん日 L26-50・普通体・受身・敬語の入口", ready: false },
    { title: "第4巻", note: "N3／職場の文書・新聞の見出し", ready: false },
    { title: "第5巻", note: "N2→N1／読解・聴解・語彙1万語", ready: false }
  ];
  var STUDY_ROAD = [
    ["第1段", "N5", "文字・あいさつ・数字・基本文型", "3ヶ月", "桜花の模試 80点"],
    ["第2段", "N4", "みん日 L26-50・敬語の入口", "4ヶ月", "JLPT N4 合格"],
    ["第3段", "N3", "新聞の見出し・職場の文書", "6ヶ月", "JLPT N3 合格"],
    ["第4段", "N2 → N1", "読解・聴解・語彙1万語", "12〜18ヶ月", "JLPT N2 → N1 合格"]
  ];
  var STUDY_WEEK = [
    ["月〜金", "授業の予習で自分の教材を1ユニット進める", "各30分"],
    ["火・木", "みなと／いろどりで聞く・話す", "各45分"],
    ["土", "漢字と雑学（書き取り＋背景を読む）", "90分"],
    ["毎月最終土", "模試（段に合わせたレベル）", "120分"]
  ];
  var STUDY_LINKS = [
    { title: "JFにほんごeラーニング みなと", org: "国際交流基金", url: "https://minato-jf.jp/" },
    { title: "いろどり 生活の日本語", org: "国際交流基金", url: "https://www.irodori.jpf.go.jp/" },
    { title: "まるごとサイト", org: "国際交流基金", url: "https://www.marugoto.org/" },
    { title: "NEWS WEB EASY", org: "NHK", url: "https://www3.nhk.or.jp/news/easy/" }
  ];

  /* ---------- 代表の確認（誰がやっていないかを1枚で見る） ---------- */
  function jdate(v) { return String(v || "").slice(0, 16).replace("T", " "); }

  function checkTeacherRows() {
    var by = tsByTeacher(), total = studyUnits().length;
    var names = Object.keys(by);
    roster("teacher").forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    names.sort();
    return names.map(function (n) {
      var rs = (by[n] || []);
      var sub = rs.filter(function (r) { return r.submitted_at; });
      var scores = sub.map(function (r) { return r.score; }).filter(function (v) { return typeof v === "number"; });
      var last = rs.map(function (r) { return r.submitted_at || r.saved_at || ""; }).sort().pop() || "";
      return {
        name: n, total: total, submitted: sub.length, writing: rs.length - sub.length,
        units: sub.map(function (r) { return r.unit; }).sort(function (a, b) { return a - b; }),
        avg: scores.length ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / scores.length) : null,
        hw_done: sub.reduce(function (t, r) { return t + (r.hw || []).filter(function (x) { return x; }).length; }, 0),
        hw_total: sub.reduce(function (t, r) { return t + ((r.hw_items || []).length); }, 0),
        last: last,
        notes: sub.filter(function (r) { return String(r.note || "").trim(); })
      };
    });
  }
  function checkStudentRows() {
    var by = {};
    Object.keys(hwAll()).forEach(function (k) {
      var r = hwAll()[k], n = String(r.student || "").trim();
      if (n) (by[n] = by[n] || []).push(r);
    });
    var names = Object.keys(by);
    Object.keys(drAll()).forEach(function (k) {
      var n = String(drAll()[k].student || "").trim();
      if (n && names.indexOf(n) < 0) names.push(n);
    });
    roster("student").forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    names.sort();
    return names.map(function (n) {
      var rs = by[n] || [];
      var sub = rs.filter(function (r) { return r.submitted_at; });
      var dr = Object.keys(drAll()).map(function (k) { return drAll()[k]; })
        .filter(function (r) { return String(r.student).trim() === n; });
      return {
        name: n, submitted: sub.length, writing: rs.length - sub.length,
        days: sub.map(function (r) { return r.day; }).sort(function (a, b) { return a - b; }),
        q: dr.reduce(function (t, r) { return t + r.answered; }, 0),
        ok: dr.reduce(function (t, r) { return t + r.correct; }, 0),
        last: rs.concat(dr).map(function (r) { return r.submitted_at || r.saved_at || ""; }).sort().pop() || ""
      };
    });
  }

  /* オンライン版：記録はスプレッドシートにある＝そこから読んで出す（この端末の中は見ない）。
     先生には生徒の分だけ、代表・校長には先生の勉強も。書いた文・録音はサーバーに無い。 */
  function renderCheckOnline() {
    headName.textContent = ONLINE.can.check ? "代表の確認" : "提出状況";
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>' + esc(headName.textContent) + "</h1>" +
      '<div class="tools"><a class="btn" href="#/">ホーム</a></div></div><p class="muted">読み込み中…</p></section>';
    ONLINE.api("learn_list", {}).then(function (res) {
      if (route().name !== "check") return;
      if (!res || !res.ok) throw new Error((res && res.error) || "応答なし");
      var by = {};
      var get = function (n) { return by[n] || (by[n] = { name: n, hw: 0, q: 0, ok: 0, days: [], last: "", lv: "", week: "" }); };
      (res.hw || []).forEach(function (r) {
        var x = get(r["生徒"]);
        if (r["状態"] === "提出") x.hw++;
        if (r["提出日時"] > x.last) x.last = r["提出日時"];
      });
      (res.drill || []).forEach(function (r) {
        var x = get(r["生徒"]);
        x.q += Number(r["解いた"]) || 0; x.ok += Number(r["正解"]) || 0;
        if (x.days.indexOf(r.Day) < 0) x.days.push(r.Day);
        if (r["記録日時"] > x.last) x.last = r["記録日時"];
      });
      (res.grade || []).forEach(function (r) {
        var x = get(r["生徒"]);
        if (r["週(金)"] >= x.week) { x.week = r["週(金)"]; x.lv = r["今週"]; }
      });
      (ONLINE.students || []).forEach(get);
      var rows = Object.keys(by).sort().map(function (k) { return by[k]; });
      var zero = rows.filter(function (x) { return !x.hw && !x.q; }).map(function (x) { return x.name; });
      var srows = rows.length ? rows.map(function (x) {
        return "<tr><td><b>" + esc(x.name) + "</b></td><td class='num'>" + x.hw + "</td>" +
          "<td class='num'>" + (x.q ? x.ok + " / " + x.q : "—") + "</td>" +
          "<td>" + (x.days.length ? esc(dayLabels(x.days.sort(function (a, b) { return a - b; }).slice(-8))) : '<span class="muted">まだ0</span>') + "</td>" +
          "<td>" + (x.lv ? esc(x.week) + "　<b>" + esc(x.lv) + "</b>" : "—") + "</td>" +
          "<td>" + (x.last ? esc(jdate(x.last)) : '<span class="chip st-未実施">記録なし</span>') + "</td></tr>";
      }).join("") : '<tr><td colspan="6" class="muted">まだ記録がありません。</td></tr>';
      var trows = "";
      if (res.study) {
        var tb = {};
        res.study.forEach(function (r) {
          var x = tb[r["先生"]] || (tb[r["先生"]] = { name: r["先生"], sub: 0, units: [], hw: 0, last: "" });
          if (r["状態"] === "提出") { x.sub++; x.units.push(r["ユニット"]); }
          x.hw += Number(r["宿題できた"]) || 0;
          if (r["提出日時"] > x.last) x.last = r["提出日時"];
        });
        trows = Object.keys(tb).sort().map(function (k) {
          var x = tb[k];
          return "<tr><td><b>" + esc(x.name) + "</b></td><td class='num'>" + x.sub + "</td><td>" + esc(x.units.join(", ")) + "</td>" +
            "<td class='num'>" + x.hw + "</td><td>" + (x.last ? esc(jdate(x.last)) : "—") + "</td></tr>";
        }).join("") || '<tr><td colspan="5" class="muted">まだ記録がありません。</td></tr>';
      }
      view.innerHTML = '<section class="lesson"><div class="home-head"><h1>' + esc(headName.textContent) + "</h1>" +
        '<div class="tools"><a class="btn" href="#/">ホーム</a></div></div>' +
        '<div class="box"><b>スプレッドシート「OUKA_会話面接結果」に届いている記録です。</b>' +
        "生徒が問題を解く・宿題を出すと、その場で自動で届きます（送るボタンは要りません）。" +
        "書く宿題は<b>ノートの写真</b>、言う宿題は<b>録音</b>で届きます（1つ録音するたびに すぐ届く）。</div>" +
        '<div class="pf-top"><a class="btn btn-primary" href="#/teacher/photos">ノートの写真を見る（○△×を付ける）</a>' +
        ' <a class="btn btn-primary" href="#/teacher/voices">🎙️ 生徒の声を聞く</a></div>' +
        '<h2 class="sec-h">生徒</h2>' +
        '<table class="rtable"><thead><tr><th>生徒</th><th>宿題提出</th><th>問題 正解/解いた</th><th>やったDay</th><th>週次ふるい（最新）</th><th>最後</th></tr></thead><tbody>' +
        srows + "</tbody></table>" +
        (zero.length ? '<div class="warn">まだ1つもやっていない生徒：<b>' + esc(zero.join("、")) + "</b></div>" : "") +
        (res.study ? '<h2 class="sec-h">先生の勉強（N5→N1）</h2>' +
          '<table class="rtable"><thead><tr><th>先生</th><th>提出ユニット数</th><th>番号</th><th>宿題できた</th><th>最後</th></tr></thead><tbody>' +
          trows + "</tbody></table>" : "") +
        "</section>";
    }).catch(function (err) {
      if (route().name !== "check") return;
      view.innerHTML = '<section class="lesson"><h1>' + esc(headName.textContent) + "</h1>" +
        '<div class="warn">読めませんでした（' + esc(err.message) + "）。電波を確かめて、もう一度開いてください。</div>" +
        '<a class="btn" href="#/">ホーム</a></section>';
    });
  }

  function renderCheck() {
    if (ONLINE) return renderCheckOnline();
    headName.textContent = "代表の確認";
    var T = checkTeacherRows(), S = checkStudentRows();
    var tnames = roster("teacher"), snames = roster("student");
    var bar = function (a, b) {
      var pc = b ? Math.round(a / b * 100) : 0;
      return '<div class="bar-wrap"><div class="bar-in" style="width:' + pc + '%"></div></div><span class="num">' + a + " / " + b + "</span>";
    };
    var trows = T.length ? T.map(function (r) {
      return "<tr><td><b>" + esc(r.name) + "</b></td><td>" + bar(r.submitted, r.total) + "</td>" +
        "<td>" + (r.units.length ? esc(r.units.join(", ")) : '<span class="muted">まだ0</span>') + "</td>" +
        "<td class='num'>" + (r.hw_total ? r.hw_done + " / " + r.hw_total : "—") + "</td>" +
        "<td class='num'>" + (r.avg == null ? "—" : r.avg) + "</td>" +
        "<td>" + (r.last ? esc(jdate(r.last)) : '<span class="chip st-未実施">記録なし</span>') + "</td></tr>";
    }).join("") : '<tr><td colspan="6" class="muted">まだ記録がありません。</td></tr>';
    var notes = [];
    T.forEach(function (r) {
      r.notes.slice(-3).forEach(function (x) {
        notes.push('<div class="hw-card"><div class="hw-head"><b>' + esc(r.name) + "</b>" +
          '<span class="chip st-完了">UNIT ' + esc(x.unit) + "　" + esc(jdate(x.submitted_at)) + "</span></div>" +
          '<div class="hw-ans">' + esc(x.note) + "</div></div>");
      });
    });
    var srows = S.length ? S.map(function (r) {
      return "<tr><td><b>" + esc(r.name) + "</b></td><td class='num'>" + r.submitted + "</td>" +
        "<td class='num'>" + (r.q ? r.ok + " / " + r.q : "—") + "</td>" +
        "<td>" + (r.days.length ? esc(dayLabels(r.days.slice(-8))) : '<span class="muted">まだ0</span>') + "</td>" +
        "<td>" + (r.last ? esc(jdate(r.last)) : '<span class="chip st-未実施">記録なし</span>') + "</td></tr>";
    }).join("") : '<tr><td colspan="5" class="muted">まだ提出がありません。</td></tr>';
    var zeroT = T.filter(function (r) { return !r.submitted; }).map(function (r) { return r.name; });
    var zeroS = S.filter(function (r) { return !r.submitted; }).map(function (r) { return r.name; });
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>代表の確認</h1>' +
      '<div class="tools">' +
      (SYNC_ON ? '<button class="btn btn-primary" data-act="study-send">スプレッドシートへ送る</button>' : "") +
      '<button class="btn" data-act="check-export">CSVで書き出す</button>' +
      '<a class="btn" href="#/">ホーム</a></div></div>' +
      '<div class="pf-top"><a class="btn btn-primary" href="https://abas-globalgroup.com/iv/#/teacher/voices" target="_blank" rel="noopener">' +
        '🎙️ 生徒の声を聞く（オンライン版で開く）</a></div>' +
      '<p class="muted small">生徒がオンライン版の宿題で録音した声は、オンライン版に届きます（このMacの中には来ません）。代表のアカウントでログインして聞いてください。</p>' +
      (SYNC_ON
        ? '<div class="box"><b>この画面に出るのは、この端末の中にある記録です。</b>' +
          '<b>「スプレッドシートへ送る」</b>を押すと、スプレッドシート「OUKA_会話面接結果」の' +
          '<b>先生の勉強／宿題／問題</b>の3つのタブに入ります（同じ人・同じ番号は上書き）。' +
          '送るのは<b>やったかどうかと数だけ</b>です。宿題に書いた文・録音・動画は送りません。</div>'
        : '<div class="box"><b>この画面に出るのは、この端末（このブラウザ）の中にある記録だけです。</b>' +
          '送信の設定（config.local.js）がこのパソコンにありません。CSVで書き出して渡してください。</div>') +
      '<h2 class="sec-h">先生の勉強（N5→N1）</h2>' +
      '<table class="rtable"><thead><tr><th>先生</th><th>提出したユニット</th><th>番号</th><th>宿題</th><th>平均点</th><th>最後</th></tr></thead><tbody>' +
      trows + "</tbody></table>" +
      (zeroT.length ? '<div class="warn">まだ1つも出していない先生：<b>' + esc(zeroT.join("、")) + "</b></div>" : "") +
      (notes.length ? '<h2 class="sec-h">先生が書いた「わからない所」（新しい順に3つずつ）</h2>' + notes.join("") : "") +
      '<h2 class="sec-h">生徒の宿題</h2>' +
      '<table class="rtable"><thead><tr><th>生徒</th><th>宿題提出</th><th>問題 正解/解いた</th><th>出したDay</th><th>最後</th></tr></thead><tbody>' +
      srows + "</tbody></table>" +
      (zeroS.length ? '<div class="warn">まだ1つも出していない生徒：<b>' + esc(zeroS.join("、")) + "</b></div>" : "") +
      '<h2 class="sec-h">名簿（入れると「出していない人」が出ます）</h2>' +
      '<div class="two-col">' +
      '<label class="ts-row ts-note">先生の名前（1行に1人）<textarea id="rosterT" rows="4" placeholder="MADHU&#10;SHANTI">' + esc(tnames.join("\n")) + "</textarea></label>" +
      '<label class="ts-row ts-note">生徒の名前（1行に1人）<textarea id="rosterS" rows="4" placeholder="SITA RAI&#10;RAM THAPA">' + esc(snames.join("\n")) + "</textarea></label>" +
      "</div>" +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="roster-save">名簿を保存</button></div>' +
      '<p class="muted small">名簿はこの端末に保存されます。School OS の名簿とはつながっていません。</p>' +
      "</section>";
  }

  /* ---------- 学習の記録をスプレッドシートへ送る（2026-09-24） ----------
   * 面接と同じ口・同じ合言葉。School OS には触れない。
   * 送るのは「やったかどうかと数」だけ＝宿題に書いた文・録音・動画は送らない。 */
  function studyRecords() {
    var out = [];
    tsList().forEach(function (r) {
      if (!String(r.teacher || "").trim()) return;
      out.push({ type: "study", who: r.teacher, no: r.unit, title: r.title || "",
        check: r.check || [], hw: r.hw || [], score: r.score,
        note: r.note || "", submitted_at: r.submitted_at || "", saved_at: r.saved_at || "" });
    });
    var all = hwAll();
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      if (!String(r.student || "").trim()) return;
      var written = Object.keys(r.answers || {}).filter(function (i) { return String(r.answers[i]).trim(); }).length;
      out.push({ type: "hw", who: r.student, no: r.day, written: written,
        questions: (r.questions || []).length,
        submitted_at: r.submitted_at || "", saved_at: r.saved_at || "" });
    });
    var dall = drAll();
    Object.keys(dall).forEach(function (k) {
      var r = dall[k];
      if (!String(r.student || "").trim()) return;
      out.push({ type: "drill", who: r.student, no: r.day, field: r.field || "",
        answered: r.answered, correct: r.correct, total: r.total, saved_at: r.saved_at || "" });
    });
    /* ネパール語の勉強（2026-10-04）＝回ごとに 進み・なぞり・声・テスト。集計は 同じスプレッドシート */
    var nall = readJSON("ouka_ai_nepali_v1", {});
    Object.keys(nall).forEach(function (k) {
      var r = nall[k], nm = String(r.student || "").trim(), m = /^N(\d+)$/.exec(String(r.lesson || ""));
      if (!nm || !m) return;
      out.push({ type: "nepali", who: nm, no: parseInt(m[1], 10), done: !!r.done, recs: r.recs || 0, traced: r.traced || 0,
        test: r.test || 0, total: r.total || 0, saved_at: r.saved_at || "" });
    });
    /* 宿題を出す（2026-10-04）＝どの Day を どの班に 出したか */
    asAll().forEach(function (r) { if (String(r.who || "").trim()) out.push(asRecord(r)); });
    /* 生徒の声（2026-10-04）＝押した気持ちと理由（文は 書いた人だけ） */
    readJSON(FB_KEY, []).forEach(function (r) { if (String(r.who || "").trim()) out.push(fbRecord(r)); });
    /* ネパール語の質問（2026-10-10）＝読んで 答えるために送る文なので、本文も送る */
    nqAll().forEach(function (r) { if (String(r.who || "").trim()) out.push(nqRecord(r)); });
    /* 先生の報告（2026-10-02）＝読むために送る文なので、本文も送る */
    rpAll().forEach(function (r) { if (String(r.who || "").trim()) out.push(rpRecord(r)); });
    var gall = grAll();
    Object.keys(gall).forEach(function (k) {
      var r = gall[k];
      if (!String(r.student || "").trim()) return;
      out.push({ type: "grade", who: r.student, no: 0, week: r.week,
        score: r.score || {}, obs: r.obs || {}, total: r.total,
        level: r.level || "", prev: grPrevLevel(r.week, r.student),
        note: r.note || "", saved_at: r.saved_at || "" });
    });
    return out;
  }

  function studySend(btn) {
    if (!SYNC_ON) { toast("送信の設定がありません（config.local.js）"); return; }
    var recs = studyRecords();
    if (!recs.length) { toast("送る記録がありません"); return; }
    if (btn) { btn.disabled = true; btn.textContent = "送っています…"; }
    var done = 0, chunks = [];
    for (var i = 0; i < recs.length; i += 200) chunks.push(recs.slice(i, i + 200));
    var step = function (i) {
      if (i >= chunks.length) {
        toast(done + " 件を送りました");
        render();
        return;
      }
      fetch(CONFIG.sync_url, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ token: CONFIG.sync_token, kind: "study", records: chunks[i] })
      }).then(function (res) { return res.json(); }).then(function (out) {
        if (!out || !out.ok) throw new Error((out && out.error) || "応答なし");
        done += chunks[i].length;
        step(i + 1);
      }).catch(function (err) {
        toast("送れませんでした（" + err.message + "）。記録はこのパソコンに残っています");
        if (btn) { btn.disabled = false; btn.textContent = "スプレッドシートへ送る"; }
      });
    };
    step(0);
  }

  function checkExport() {
    var lines = ["kind,name,unit_or_day,title,state,score,note,submitted_at"];
    tsList().forEach(function (r) {
      var hd = (r.hw || []).filter(function (x) { return x; }).length;
      lines.push(["先生の勉強", r.teacher, r.unit,
        (r.title || "") + "（宿題 " + hd + " / " + ((r.hw_items || []).length) + "）",
        r.submitted_at ? "提出" : "書きかけ",
        r.score == null ? "" : r.score, r.note || "", r.submitted_at || r.saved_at || ""].map(csvCell).join(","));
    });
    var all = hwAll();
    Object.keys(all).forEach(function (k) {
      var r = all[k];
      var w = Object.keys(r.answers || {}).filter(function (i) { return String(r.answers[i]).trim(); }).length;
      lines.push(["宿題", r.student, r.day, "書いた " + w + " / " + ((r.questions || []).length),
        r.submitted_at ? "提出" : "書きかけ", "", "", r.submitted_at || r.saved_at || ""].map(csvCell).join(","));
    });
    var dall = drAll();
    Object.keys(dall).forEach(function (k) {
      var r = dall[k];
      lines.push(["問題", r.student, r.day, "正解 " + r.correct + " / 解いた " + r.answered + "（全" + r.total + "問）",
        "", "", "", r.saved_at || ""].map(csvCell).join(","));
    });
    if (lines.length === 1) { toast("書き出すものがありません"); return; }
    var blob = new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "OUKA_提出状況_" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    toast("CSVに書き出しました（" + (lines.length - 1) + "行）");
  }

  /* 先生の勉強：ユニットの一覧（画面で読める＋やった記録が残る） */
  function studyUnits() { return (STUDY && STUDY.units) || []; }
  function studyUnit(n) {
    var us = studyUnits();
    for (var i = 0; i < us.length; i++) if (us[i].no === n) return us[i];
    return null;
  }
  function tsState(rec) {
    if (!rec) return "";
    if (rec.submitted_at) return "提出";
    return "書きかけ";
  }
  function studyUnitsBlock() {
    var us = studyUnits();
    if (!us.length) {
      return '<h2 class="sec-h">画面で読む</h2><div class="soon"><p>まだ中身がありません。</p>' +
        '<p class="muted small">data/teacher_study.js がありません。' +
        '<b>python3 配布用PDF/P_先生の勉強/_tools/先生の勉強ブック出力.py</b> で作られます。</p></div>';
    }
    var name = teacherName();
    var mine = us.map(function (u) { return name ? tsGet(name, u.no) : null; });
    var done = mine.filter(function (r) { return r && r.submitted_at; }).length;
    var rules = (STUDY.kanji_rules_r || STUDY.kanji_rules || []).map(function (t) { return "<li>" + t + "</li>"; }).join("");
    var w20 = (STUDY.source.write20 || []).map(function (c) { return '<span class="w20">' + esc(c) + "</span>"; }).join("");
    return (rules ?
      '<h2 class="sec-h">漢字の はじめかた</h2>' +
      '<div class="box"><b>漢字は やめません。</b>生徒に N4（漢字 300字ぐらい）を 教えます。' +
      '登録日本語教員の 試験も 日本語です。<b>でも ぜんぶ 同じように やりません。</b>' +
      '<ol class="kj-rules">' + rules + "</ol>" +
      '<div class="w20-lab">書けるように する 20字</div><div class="w20row">' + w20 + "</div></div>" : "") +
      '<h2 class="sec-h">画面で読む（読んだら記録が残ります）</h2>' +
      '<div class="hw-name"><label>先生の名前<input id="tsName" value="' + esc(name) + '" placeholder="例：MADHU" autocomplete="off"></label>' +
      '<span class="muted small">名前を入れると、どこまで進んだかが残ります。</span></div>' +
      (name ? '<p class="small">提出ずみ <b>' + done + " / " + us.length + "</b> ユニット　／　宿題 <b>" +
        mine.reduce(function (t, r) { return t + ((r && r.hw) || []).filter(function (x) { return x; }).length; }, 0) +
        "</b> こ できた</p>" : '<div class="warn">名前を入れてから始めてください。</div>') +
      '<div class="mat-grid">' + us.map(function (u, i) {
        var st = tsState(mine[i]);
        return '<a class="btn mat-btn" href="#/teacher/study/' + u.no + '">' +
          "UNIT " + u.no + "　" + esc(u.title) +
          "<small>" + esc(u.sub) + (st ? "／" + st : "") + "</small></a>";
      }).join("") + "</div>";
  }

  /* 先生の勉強：1ユニットを読む＋記録する＋提出する */
  function renderTeacherStudyUnit(n) {
    var u = studyUnit(n);
    if (!u) { go("#/teacher/study"); return; }
    var name = teacherName();
    var rec = name ? tsGet(name, n) : null;
    var done = rec && rec.submitted_at;
    var us = studyUnits();
    headName.textContent = "先生／勉強 UNIT " + n;
    var nav = '<div class="day-nav">' +
      (n > 1 ? '<a class="btn btn-sm" href="#/teacher/study/' + (n - 1) + '">← 前</a>' : '<span class="btn btn-sm btn-soon">← 前</span>') +
      '<a class="btn btn-sm" href="#/teacher/study">一覧</a>' +
      (n < us.length ? '<a class="btn btn-sm" href="#/teacher/study/' + (n + 1) + '">次 →</a>' : '<span class="btn btn-sm btn-soon">次 →</span>') +
      "</div>";
    var kot = u.kotoba.map(function (k) { return "<b>" + esc(k.w) + "</b>" + (k.mean ? "（" + esc(k.mean) + "）" : ""); }).join("　");
    var bun = u.bunpou.map(function (b) { return "<li><b>" + esc(b.pattern) + '</b>　<span class="muted">' + esc(b.example) + "</span></li>"; }).join("");
    var kj = u.kanji.map(function (k) {
      return '<tr><td class="kj">' + esc(k.c) + (k.write ? '<span class="wbadge">書く</span>' : "") +
        '</td><td class="en3" data-l="意味">' + esc(k.en || "") + '</td><td data-l="くん"><b>' + esc(k.kun) + "</b></td>" +
        '<td class="on" data-l="おん">' + esc(k.on) + '</td><td class="num" data-l="画">' + esc(k.strokes || "") + '</td><td data-l="成り立ち">' +
        (k.origin_r || k.origin) + '</td><td data-l="語例">' + esc(k.words) + "</td></tr>";
    }).join("");
    var osh = (u.oshie_r || u.oshie).map(function (t) { return "<li>" + t + "</li>"; }).join("");
    var chkTexts = u.check_r || u.check;
    var chk = u.check.map(function (t, i) {
      var on = rec && rec.check && rec.check[i];
      return '<label class="ts-chk"><input type="checkbox" class="ts-c" data-i="' + i + '"' +
        (on ? " checked" : "") + (done ? " disabled" : "") + '> <span class="ts-t">' + chkTexts[i] + "</span></label>";
    }).join("");
    var hwItems = u.shukudai || [];
    var hwTexts = u.shukudai_r || hwItems;
    /* 書く宿題＝写真（チェックでは「できた」にしない）／言う・聞く宿題＝チェック */
    var hwBox = hwItems.map(function (t, i) {
      var on = rec && rec.hw && rec.hw[i];
      var kind = taskKind(t);
      if (kind === "write") {
        return '<div class="ts-hw ts-hw-w"><div class="ts-t"><span class="tk tk-write">' + TASK_LABEL.write + "</span>" + hwTexts[i] + "</div>" +
          photoBox("study", n, i, t, !!done) + "</div>";
      }
      return '<label class="ts-chk ts-hw"><input type="checkbox" class="ts-h" data-i="' + i + '"' +
        (on ? " checked" : "") + (done ? " disabled" : "") + '> <span class="ts-t"><span class="tk tk-say">' + TASK_LABEL[kind] + "</span>" + hwTexts[i] + "</span></label>";
    }).join("");
    view.innerHTML = '<section class="lesson">' + nav +
      '<div class="lesson-head"><h1>UNIT ' + u.no + "　" + (u.title_r || esc(u.title)) + "</h1>" +
      (done ? '<span class="chip st-完了">提出しました</span>' : (rec ? '<span class="chip st-面接中">書きかけ</span>' : "")) + "</div>" +
      '<p class="muted small">' + esc(u.sub) + "</p>" +
      '<div class="sec-box"><h2 class="sec-h">① ことば</h2><p class="small">' + kot + "</p></div>" +
      '<div class="sec-box"><h2 class="sec-h">① 文法（この回で言えるようにする形）</h2><ul class="small">' + bun + "</ul></div>" +
      '<div class="sec-box zat"><h2 class="sec-h">② 雑学 ― ' + (u.zatsugaku.title_r || esc(u.zatsugaku.title)) + "</h2>" +
      '<div class="easy"><div class="easy-t">やさしい日本語</div><p>' + (u.easy_r || esc(u.easy || "")) + "</p>" +
      '<p class="en2">' + esc(u.en || "") + "</p></div>" +
      '<details class="kuwa"><summary>くわしく（あとで 読む）</summary><p class="small">' +
      (u.zatsugaku.body_r || u.zatsugaku.body) + "</p></details></div>" +
      '<div class="sec-box"><h2 class="sec-h">③ 漢字</h2>' +
      '<p class="kj-rule">おぼえるのは <b>「くん」と「意味」</b>だけ。<b>「おん」は あとで</b>。' +
      '<b class="wtext">書く</b> の 字は 書けるように、ほかは <b>読めれば いい</b>。' +
      '<a href="#/teacher/study">漢字の はじめかた →</a></p>' +
      '<table class="rtable kjt"><thead><tr><th>字</th><th>意味</th><th>くん</th><th>おん</th><th>画</th><th>成り立ち</th><th>語例</th></tr></thead><tbody>' +
      kj + "</tbody></table></div>" +
      '<div class="sec-box"><h2 class="sec-h">④ 教え方メモ（生徒に教えるとき）</h2><ul class="small">' + osh + "</ul></div>" +
      '<h2 class="sec-h">やったことを書く（これが提出になります）</h2>' +
      (name ? "" : '<div class="warn">「一覧」で先生の名前を入れてから書いてください。</div>') +
      '<div class="ts-form">' +
      '<div class="ts-lab">自分の確認</div><div class="ts-chks">' + chk + "</div>" +
      (hwBox ? '<div class="ts-lab">宿題　つぎの じゅぎょうまでに やる</div><div class="ts-chks">' + hwBox + "</div>" : "") +
      '<label class="ts-row">自分のテストの点（100点満点）<input id="tsScore" type="number" min="0" max="100" value="' +
      esc(rec && rec.score != null ? rec.score : "") + '"' + (done ? " readonly" : "") + "></label>" +
      '<label class="ts-row ts-note">わからなかった所・代表に聞きたいこと（宿題の答えはノートに書いて写真で出す）<textarea id="tsNote" rows="4" placeholder="例：「は」と「が」のちがいがまだ分かりません。"' +
      (done ? " readonly" : "") + ">" + esc(rec && rec.note ? rec.note : "") + "</textarea></label></div>" +
      '<div class="start-btns">' +
      (done ? '<button class="btn btn-xl" data-act="ts-edit">直す</button>'
            : '<button class="btn btn-primary btn-xl" data-act="ts-submit">提出する</button>') +
      '<button class="btn btn-xl" data-act="ts-save">とちゅうで保存</button>' +
      '<a class="btn btn-xl" target="_blank" rel="noopener" href="' + MAT_BASE + encodeURIComponent(STUDY.source.pdf) + '">紙のPDF</a></div>' +
      (done ? '<p class="muted small">提出 ' + esc(String(rec.submitted_at).slice(0, 16).replace("T", " ")) + "</p>" : "") +
      '<p class="muted small">保存されるのは<b>この端末の中だけ</b>です。代表に見せるときは「代表の確認」でCSVに書き出します。</p>' +
      "</section>";
    bindTeacherName();
    if (name) photoFill("study", n);
  }

  function tsCollect(n) {
    var u = studyUnit(n);
    var check = [];
    Array.prototype.forEach.call(document.querySelectorAll(".ts-c"), function (el) {
      check[parseInt(el.getAttribute("data-i"), 10)] = el.checked;
    });
    var hw = [];
    Array.prototype.forEach.call(document.querySelectorAll(".ts-h"), function (el) {
      hw[parseInt(el.getAttribute("data-i"), 10)] = el.checked;
    });
    /* 書く宿題は「写真が1枚以上ある」＝できた（本人のチェックでは数えない） */
    (u.shukudai || []).forEach(function (t, i) {
      if (taskKind(t) === "write") hw[i] = photoCount("study", n, i) > 0;
    });
    var sc = document.getElementById("tsScore");
    var nt = document.getElementById("tsNote");
    var old = tsGet(teacherName(), n) || {};
    return {
      teacher: teacherName(), unit: n, title: u.title,
      check: check, items: u.check,
      hw: hw, hw_items: u.shukudai || [],
      score: sc && String(sc.value).trim() !== "" ? Math.max(0, Math.min(100, parseInt(sc.value, 10) || 0)) : null,
      note: nt ? nt.value : "",
      submitted_at: old.submitted_at || ""
    };
  }
  function tsSave(n, tell) {
    if (!teacherName()) { toast("先に名前を入れてください"); return; }
    tsPut(tsCollect(n));
    if (tell) toast("保存しました");
  }
  function tsSubmit(n) {
    if (!teacherName()) { toast("先に名前を入れてください"); return; }
    var rec = tsCollect(n);
    var ok = (rec.check || []).filter(function (x) { return x; }).length +
      (rec.hw || []).filter(function (x) { return x; }).length;
    if (!ok && !String(rec.note).trim() && rec.score == null) { toast("まだ何も していません"); return; }
    rec.submitted_at = new Date().toISOString();
    tsPut(rec);
    toast("提出しました");
    render();
  }

  /* ---------- 生徒の勉強（N5→N1）・2026-10-30 代表「先生たちに作ったみたいに生徒たちも作って」----------
   * 中身は 先生の勉強ノート（data/teacher_study.js）の「ことば・文法・雑学・漢字・宿題」だけ。
   * ★先生用の「教え方メモ」「自分の確認」は 生徒に出さない（オンラインでは 作る時に 外して lessons.student_study に入れる）。
   * ★いまあるのは 第1巻（N5前半）だけ。第2〜5巻は まだ書いていない＝「まだありません」と出す（動くふりをしない）。
   * ★記録は この端末の中だけ（できた・宿題のチェック）。サーバーには 送らない。 */
  var SS_KEY = "ouka_student_study_v1";
  var STUDENT_ROAD = [
    { t: "N5 前半", b: "第1巻", n: "ひらがな・かんたんな ぶん・漢字62字", ready: true },
    { t: "N5 後半", b: "第2巻", n: "みんなの日本語 L1-25 の のこり", ready: false },
    { t: "N4", b: "第3巻", n: "みんなの日本語 L26-50・ふつうの ことば", ready: false },
    { t: "N3", b: "第4巻", n: "しごとの ぶんしょ・しんぶんの みだし", ready: false },
    { t: "N2 → N1", b: "第5巻", n: "よむ・きく・ことば 1万", ready: false }
  ];
  function ssUnits() { var d = LESSONS && LESSONS.student_study; return (d && d.units) || (STUDY && STUDY.units) || []; }
  function ssAll() { return readJSON(SS_KEY, {}); }
  function ssGet(n) { var a = ssAll()[studentName() || "（なまえなし）"] || {}; return a[n] || {}; }
  function ssPut(n, rec) {
    var all = ssAll(), who = studentName() || "（なまえなし）";
    all[who] = all[who] || {}; all[who][n] = rec; writeJSON(SS_KEY, all);
  }
  function renderStudentStudy() {
    var en = window.OUKA_LANG === "en", us = ssUnits();
    headName.textContent = en ? "Study N5 → N1" : "N5 → N1 の 勉強";
    var road = STUDENT_ROAD.map(function (r) {
      return r.ready
        ? '<div class="box"><b>' + esc(r.t) + "（" + esc(r.b) + "）</b>　" + esc(r.n) + "</div>"
        : '<div class="box muted"><b>' + esc(r.t) + "（" + esc(r.b) + "）</b>　" + esc(r.n) + "　<b>" + (en ? "Not ready yet" : "まだありません") + "</b></div>";
    }).join("");
    var list = us.length ? '<div class="mat-grid">' + us.map(function (u) {
      var r = ssGet(u.no);
      return '<a class="btn mat-btn" href="#/student/study/' + u.no + '">UNIT ' + u.no + "　" + esc(u.title) +
        "<small>" + esc(u.sub) + (r.done ? "／" + (en ? "done" : "できた") : "") + "</small></a>";
    }).join("") + "</div>" : '<div class="soon"><p>' + (en ? "Not ready yet." : "まだ中身がありません。") + "</p></div>";
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>' + (en ? "Study N5 → N1" : "N5 → N1 の 勉強") + "</h1>" +
      '<div class="tools"><a class="btn btn-sm" href="#/student">← ' + (en ? "Student" : "生徒・学習") + "</a></div></div>" +
      '<p class="small">' + (en ? "Read one unit a day. Words, grammar, a short story about Japan, and kanji. Do the homework in your notebook." :
        "1日に 1ユニット よみます。ことば・ぶんぽう・日本の はなし・漢字。宿題は ノートに 書きます。") + "</p>" +
      '<h2 class="sec-h">' + (en ? "The road" : "道のり") + "</h2>" + road +
      '<h2 class="sec-h">' + (en ? "Book 1 (N5 first half)" : "第1巻（N5 前半）") + "</h2>" + list +
      '<p class="muted small">' + (en ? "Your progress is saved on this device only." : "進み具合は この たんまつの 中だけに 残ります。") + "</p></section>";
  }
  function renderStudentStudyUnit(n) {
    var u = null, us = ssUnits(), en = window.OUKA_LANG === "en";
    us.forEach(function (x) { if (x.no === n) u = x; });
    if (!u) { go("#/student/study"); return; }
    var rec = ssGet(n);
    headName.textContent = (en ? "Study / UNIT " : "勉強 / UNIT ") + n;
    var nav = '<div class="day-nav">' +
      (n > 1 ? '<a class="btn btn-sm" href="#/student/study/' + (n - 1) + '">← ' + (en ? "Prev" : "前") + "</a>" : '<span class="btn btn-sm btn-soon">←</span>') +
      '<a class="btn btn-sm" href="#/student/study">' + (en ? "List" : "一覧") + "</a>" +
      (n < us.length ? '<a class="btn btn-sm" href="#/student/study/' + (n + 1) + '">' + (en ? "Next" : "次") + " →</a>" : '<span class="btn btn-sm btn-soon">→</span>') + "</div>";
    var kot = (u.kotoba || []).map(function (k) { return "<b>" + esc(k.w) + "</b>" + (k.mean ? " (" + esc(k.mean) + ")" : ""); }).join("　");
    var bun = (u.bunpou || []).map(function (b) { return "<li><b>" + esc(b.pattern) + '</b>　<span class="muted">' + esc(b.example) + "</span></li>"; }).join("");
    var kj = (u.kanji || []).map(function (k) {
      return '<tr><td class="kj">' + esc(k.c) + (k.write ? '<span class="wbadge">' + (en ? "write" : "書く") + "</span>" : "") +
        '</td><td class="en3" data-l="' + (en ? "meaning" : "意味") + '">' + esc(k.en || "") + '</td><td data-l="' + (en ? "kun" : "くん") + '"><b>' + esc(k.kun) + "</b></td>" +
        '<td class="num" data-l="' + (en ? "strokes" : "画") + '">' + esc(k.strokes || "") + '</td><td data-l="' + (en ? "words" : "語例") + '">' + esc(k.words) + "</td></tr>";
    }).join("");
    var hwT = u.shukudai_r || u.shukudai || [];
    var hw = hwT.map(function (t, i) {
      var on = rec.hw && rec.hw[i];
      return '<label class="ts-chk ts-hw"><input type="checkbox" class="ss-h" data-i="' + i + '"' + (on ? " checked" : "") + '> <span class="ts-t">' + t + "</span></label>";
    }).join("");
    view.innerHTML = '<section class="lesson">' + nav +
      '<div class="lesson-head"><h1>UNIT ' + u.no + "　" + (u.title_r || esc(u.title)) + "</h1>" +
      (rec.done ? '<span class="chip st-完了">' + (en ? "Done" : "できた") + "</span>" : "") + "</div>" +
      '<p class="muted small">' + esc(u.sub) + "</p>" +
      '<div class="sec-box"><h2 class="sec-h">① ' + (en ? "Words" : "ことば") + '</h2><p class="small">' + kot + "</p></div>" +
      '<div class="sec-box"><h2 class="sec-h">② ' + (en ? "Grammar" : "ぶんぽう") + '</h2><ul class="small">' + bun + "</ul></div>" +
      '<div class="sec-box zat"><h2 class="sec-h">③ ' + (en ? "Story about Japan" : "日本の はなし") + " ― " + (u.zatsugaku && (u.zatsugaku.title_r || esc(u.zatsugaku.title)) || "") + "</h2>" +
      '<div class="easy"><p>' + (u.easy_r || esc(u.easy || "")) + "</p>" + '<p class="en2">' + esc(u.en || "") + "</p></div></div>" +
      '<div class="sec-box"><h2 class="sec-h">④ ' + (en ? "Kanji" : "漢字") + '</h2><p class="kj-rule">' +
      (en ? "Learn the meaning and the kun reading. Read the others; write only the marked ones." :
        "おぼえるのは <b>「くん」と「意味」</b>。<b>書く</b> の 字は 書けるように。ほかは 読めれば いい。") + "</p>" +
      '<table class="rtable kjt"><thead><tr><th>' + (en ? "Kanji" : "字") + "</th><th>" + (en ? "Meaning" : "意味") + "</th><th>" + (en ? "kun" : "くん") + "</th><th>" + (en ? "Strokes" : "画") + "</th><th>" + (en ? "Words" : "語例") + "</th></tr></thead><tbody>" + kj + "</tbody></table></div>" +
      (hw ? '<h2 class="sec-h">⑤ ' + (en ? "Homework (do it in your notebook)" : "宿題（ノートに 書く）") + '</h2><div class="ts-chks">' + hw + "</div>" : "") +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" id="ssDone">' + (rec.done ? (en ? "Not done" : "まだにする") : (en ? "I finished this unit" : "このユニットは できた")) + "</button></div></section>";
    function collect() {
      var h = []; Array.prototype.forEach.call(document.querySelectorAll(".ss-h"), function (el) { h[parseInt(el.getAttribute("data-i"), 10)] = el.checked; });
      return { hw: h, done: !!ssGet(n).done };
    }
    Array.prototype.forEach.call(document.querySelectorAll(".ss-h"), function (el) { el.addEventListener("change", function () { ssPut(n, collect()); }); });
    document.getElementById("ssDone").addEventListener("click", function () { var r = collect(); r.done = !r.done; ssPut(n, r); render(); });
  }

  function renderTeacherStudy() {
    headName.textContent = "先生／先生の勉強";
    var books = STUDY_BOOKS.map(function (b) {
      return b.ready
        ? '<a class="btn mat-btn" target="_blank" rel="noopener" href="' + MAT_BASE + encodeURIComponent(b.file) + '">' +
            esc(b.title) + "<small>" + esc(b.note) + "</small></a>"
        : '<span class="btn mat-btn btn-soon">' + esc(b.title) + "<small>" + esc(b.note) + "／まだありません</small></span>";
    }).join("");
    var road = STUDY_ROAD.map(function (r) {
      return "<tr><td>" + esc(r[0]) + "</td><td><b>" + esc(r[1]) + "</b>　" + esc(r[2]) + "</td><td>" + esc(r[3]) + "</td><td>" + esc(r[4]) + "</td></tr>";
    }).join("");
    var week = STUDY_WEEK.map(function (r) {
      return "<tr><td>" + esc(r[0]) + "</td><td>" + esc(r[1]) + "</td><td>" + esc(r[2]) + "</td></tr>";
    }).join("");
    var links = STUDY_LINKS.map(function (l) {
      return '<a class="btn" target="_blank" rel="noopener" href="' + esc(l.url) + '">' + esc(l.title) + "<small>" + esc(l.org) + "</small></a>";
    }).join("");
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>先生の勉強</h1>' +
      '<div class="tools"><a class="btn" href="#/teacher">先生トップ</a></div></div>' +
      '<div class="big-card"><div class="big-k">この本は</div><div class="big-v">生徒に教えるための本ではありません。先生が自分で勉強するための本です。</div></div>' +
      '<p class="small">1ユニット＝A4 2枚。<b>1枚目＝よむ</b>（ことば・文法／雑学／漢字）、' +
      '<b>2枚目＝やる</b>（教え方メモ／自分の確認／<b>宿題6つ</b>／書く練習）。</p>' +
      '<h2 class="sec-h">本（押すとPDFが開きます）</h2><div class="mat-grid">' + books + "</div>" +
      studyUnitsBlock() +
      '<h2 class="sec-h">N5 から N1 までの道のり</h2>' +
      '<table class="rtable"><thead><tr><th>段</th><th>目標</th><th>目安</th><th>出口の確認</th></tr></thead><tbody>' + road + "</tbody></table>" +
      '<p class="small">まじめにやって <b>2〜3年</b>です。「1年でN1」とは言いません。ただし<b>N4までは早くできます</b>。生徒用のDay1〜128を教えながら、自分も復習できるからです。</p>' +
      '<h2 class="sec-h">1週間の回し方</h2>' +
      '<table class="rtable"><thead><tr><th>いつ</th><th>やること</th><th>時間</th></tr></thead><tbody>' + week + "</tbody></table>" +
      '<h2 class="sec-h">無料で使えるもの（公式）</h2><div class="mat-grid">' + links + "</div>" +
      '<h2 class="sec-h">その先 ― 登録日本語教員（日本の国家資格）</h2>' +
      '<table class="profile">' +
      kv("受験資格", "年齢・国籍・学歴・母語を問いません。だれでも受験できます") +
      kv("試験", "基礎試験と応用試験。日本語で行われます") +
      kv("会場", "<b>日本国内のみ</b>（全国9地域）。海外会場は確認できていません") +
      kv("資格になる条件", "試験の合格に加えて、<b>日本国内の登録実践研修機関で実践研修を修了</b>する必要があります") +
      "</table>" +
      '<div class="box"><b>正直に言います。</b>ネパールにいるままでは、この資格は取れません。受験と実践研修のために日本へ行く必要があります（日程・渡航費・滞在費）。' +
      '応用試験は日本語で行われ、N1に近い読解と聴解の力が必要です。だから<b>まずN1を目指すのが正しい順番</b>です。<br>' +
      '費用が動くことは、このアプリでは決めません（かのんの許可→代表の承認）。<b>ここが決めるのは勉強の道すじだけです。</b></div>' +
      '<p class="muted small">設計の正本＝SOP/先生の学習OS_N5からN1.md ／ 本体＝配布用PDF/P_先生の勉強/</p>' +
      "</section>";
    bindTeacherName();
  }

  /* 先生の名前を入れたら覚える（一覧・ユニットのどちらの画面でも使う） */
  function bindTeacherName() {
    var nm = document.getElementById("tsName");
    if (!nm) return;
    nm.addEventListener("change", function () { setTeacherName(nm.value); render(); });
  }

  /* 生徒：今日の教材 */
  function renderStudentToday(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    headName.textContent = "生徒／今日の教材 Day " + n;
    var mats = d.materials.filter(function (f) { var m = matInfo(f); return m && m.for === "student"; });
    view.innerHTML = '<section class="lesson">' + dayNav("student", "today", n) +
      '<div class="lesson-head"><h1>Day ' + d.day + (d.is_test ? " <small>今日は週次ふるい（テスト）</small>" : "") + "</h1></div>" +
      '<div class="big-card"><div class="big-k">今日の文型</div><div class="big-v">' + esc(d.focus) + "</div></div>" +
      '<table class="profile lesson-tab">' + kv("教科書", esc(d.lesson) + "　練習A・B") + kv("ことば", esc(d.vocab)) + kv("漢字", esc(d.kanji)) +
      kv("仕事", esc(d.work)) + kv("安全", esc(d.safety)) + "</table>" +
      '<h2 class="sec-h">今日使うプリント</h2><div class="mat-row">' + (mats.length ? mats.map(function (f) { return matLink(f); }).join("") : '<span class="muted">この日に配るプリントはありません（先生の指示を聞く）</span>') + "</div>" +
      MEX.groups.filter(function (g) { return g.for === "student"; }).map(function (g) {
        return '<h2 class="sec-h">' + esc(g.title) + '</h2><div class="mat-row">' + g.items.map(function (m) { return matLink(m.file); }).join("") + "</div>";
      }).join("") +
      '<div class="start-btns"><a class="btn btn-primary btn-xl" href="#/student/drill/' + n + '">問題をやる</a>' +
      '<a class="btn btn-xl" href="#/student/media/' + n + '">動画</a><a class="btn btn-xl" href="#/student/homework/' + n + '">宿題</a></div>' +
      "</section>";
    bindDaySel();
  }

  /* 生徒：宿題（書いて出す。紙で出したい人はPDFを印刷する） */
  /* ---------- 宿題（2026-10-01 代表「今の感じでいい。ちゃんと提出できるように、簡単に。使いやすく」） ----------
   * 1日の宿題＝ ①分野の単語（テスト・録音） ②授業の復習（ことば・ならべかえ・録音） ③ノートの写真 の6つ。
   * ★1つ終わるごとに自動で保存する（保存ボタンを置かない）。生徒が押すのは最後の「提出する」1回だけ。
   * ★数えるのは機械で確かめられる物だけ＝テストの点・録音した回数・写真の枚数。カードの「言った」は練習なので数えない。
   * ★録音は端末の中だけ（声は送らない・残さない）。送るのは「やったかどうかと数」。
   * 中身＝data/homework.js（正本＝配布用PDF/V_わかりやすい授業_試作/_tools/。ここで書き足さない）。 */
  var HWD = window.OUKA_HOMEWORK || (LESSONS && LESSONS.homework) || null;
  var HW_TASKS = [
    { key: "wtest", part: 1, icon: "🎧", ja: "たんご テスト", ne: "शब्द परीक्षा" },
    { key: "wrec", part: 1, icon: "🎙️", ja: "たんごを いって ろくおん", ne: "शब्द भनेर रेकर्ड गर्ने" },
    { key: "ltest", part: 2, icon: "📘", ja: "じゅぎょうの ことば", ne: "कक्षाका शब्द" },
    { key: "order", part: 2, icon: "🧩", ja: "れいぶんを ならべる", ne: "वाक्य मिलाउने" },
    { key: "erec", part: 2, icon: "🎙️", ja: "れいぶんを いって ろくおん", ne: "वाक्य भनेर रेकर्ड गर्ने" },
    { key: "photo", part: 3, icon: "📷", ja: "ノートの しゃしん", ne: "कापीको फोटो" }
  ];
  /* オリエンテーション O1〜O10（2026-10-01 代表決定）＝ひらがなの2週間。単語は ひらがな＋O6〜O9で習ったカタカナだけ（漢字なし。2026-11-20 カタカナも2週間で）。
   * 分野の単語（漢字入り）と 例文の ならべかえは 出さない＝その日の単語だけを 意味・聞く・言う・書く で 回す。
   * day は 1001〜1010（Day1〜128 と ぶつからない数）。画面では「O1」と出す。 */
  var HW_TASKS_ORI = [
    { key: "otest", part: 1, icon: "📘", ja: "いみ テスト", ne: "अर्थ परीक्षा" },
    { key: "olisten", part: 1, icon: "🎧", ja: "きいて えらぶ", ne: "सुनेर छान्ने" },
    { key: "orec", part: 1, icon: "🎙️", ja: "いって ろくおん", ne: "भनेर रेकर्ड गर्ने" },
    { key: "photo", part: 3, icon: "📷", ja: "ノートの しゃしん", ne: "कापीको फोटो" }
  ];
  var HW_NO = ["①", "②", "③", "④", "⑤", "⑥"];
  var HW_REC_TIMES = { wrec: 3, erec: 2, orec: 1 };
  function hwIsOri(n) { return n > 1000; }
  function hwTasks(n) { return hwIsOri(n) ? HW_TASKS_ORI : HW_TASKS; }
  function hwTaskIndex(key, n) { var L = hwTasks(n); for (var i = 0; i < L.length; i++) if (L[i].key === key) return i; return -1; }
  /* 日の並び（O1〜O10 → Day1〜128）と 見出し */
  function hwOrder() { return (HWD.ori || []).map(function (x) { return x.day; }).concat(HWD.days.map(function (x) { return x.day; })); }
  function hwLabel(n) { var d = hwDayData(n); return hwIsOri(n) ? (d ? d.label : "O" + (n - 1000)) : "Day " + n; }
  function hwStep(n, k) { var L = hwOrder(), i = L.indexOf(n); return L[Math.max(0, Math.min(L.length - 1, i + k))]; }
  /* オリエンテーションの 単語（O10 のように 新しい単語が無い日は、それまでの 全部） */
  function hwOriWords(n) {
    var d = hwDayData(n);
    if (d.words.length) return d.words.map(function (w) { return { ja: w.ja, yomi: w.ja, ne: w.ne, icon: "🔤" }; });
    var all = [];
    (HWD.ori || []).forEach(function (x) { if (x.day < n) x.words.forEach(function (w) { all.push({ ja: w.ja, yomi: w.ja, ne: w.ne, icon: "🔤" }); }); });
    return all;
  }
  function canRecord() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.isSecureContext !== false); }
  function hwDayData(n) { return HWD && (n > 1000 ? (HWD.ori || [])[n - 1001] : HWD.days[n - 1]); }
  function hwFieldData() { var c = currentField().code; return HWD && c ? HWD.fields[c] || null : null; }
  function hwDayNo() {
    var n = parseInt(settings().hw_day, 10);
    return (n >= 1 && n <= 128) || (n > 1000 && hwDayData(n)) ? n : currentDay();
  }
  function ja2(ja, ne) { return esc(ja) + ' <span class="ne">' + esc(ne) + "</span>"; }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  /* 先生用の書き込み（（先生）や〇〇）を外す＝読み上げ・ならべかえ用 */
  function hwClean(s) { return String(s).replace(/（[^）]*）/g, "").replace(/…/g, "、").trim(); }
  /* 宿題の声（2026-10-13）＝Mac で 先に 作った 録音（ai_lesson/hw/）を 流す。
   * スマホの 読み上げは 日本語の声が 無い Android で 無音になる（S002「きこえない」）。ファイルが 無い時だけ 読み上げに たよる。
   * 名前＝"ja_" + sha1("hw|"+言葉) の先頭12字（正本＝_tools/宿題の声.py の name と 同じ。片方だけ 変えない）。
   * sha1 を 同期で 計算する＝押した その時に play() する（iPhone は 待つと 鳴らさない）。 */
  function hwSha1(str) {
    var b = unescape(encodeURIComponent(str)), n = b.length, w = [], i;
    for (i = 0; i < n; i++) w[i >> 2] |= b.charCodeAt(i) << (24 - (i % 4) * 8);
    w[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
    w[(((n + 8) >> 6) << 4) + 15] = n * 8;
    var h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0, x = [];
    var rol = function (v, s) { return (v << s) | (v >>> (32 - s)); };
    for (var o = 0; o < w.length; o += 16) {
      var a = h0, bb = h1, c = h2, d = h3, e = h4;
      for (var t = 0; t < 80; t++) {
        x[t] = t < 16 ? (w[o + t] | 0) : rol(x[t - 3] ^ x[t - 8] ^ x[t - 14] ^ x[t - 16], 1);
        var f = t < 20 ? ((bb & c) | (~bb & d)) + 0x5A827999 : t < 40 ? (bb ^ c ^ d) + 0x6ED9EBA1
          : t < 60 ? ((bb & c) | (bb & d) | (c & d)) + 0x8F1BBCDC : (bb ^ c ^ d) + 0xCA62C1D6;
        var tmp = (rol(a, 5) + f + e + x[t]) | 0;
        e = d; d = c; c = rol(bb, 30); bb = a; a = tmp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    return [h0, h1, h2, h3, h4].map(function (v) { return ("00000000" + (v >>> 0).toString(16)).slice(-8); }).join("");
  }
  function hwAudioName(t) { return "ja_" + hwSha1("hw|" + t).slice(0, 12) + ".m4a"; }
  var HW_AUDIO = null, HW_NOFILE = {};
  function hwSpeak(text) {
    var t = hwClean(text).replace(/〇〇|△△/g, "なになに");
    if (!t) return;
    if (!HW_NOFILE[t] && window.Audio) {
      try {
        if (window.speechSynthesis) speechSynthesis.cancel();
        if (!HW_AUDIO) HW_AUDIO = new Audio();
        var a = HW_AUDIO, my = (a._my = (a._my || 0) + 1);
        var fall = function () { if (a._my !== my) return; HW_NOFILE[t] = 1; hwTts(t); };
        a.pause(); a.onerror = fall;
        a.src = "ai_lesson/hw/" + hwAudioName(t);
        var p = a.play(); if (p && p.catch) p.catch(function (e) { if (e && (e.name === "AbortError" || e.name === "NotAllowedError")) return; fall(); });   /* 自動で 鳴らせない時は 何もしない＝「きく」を 押せば 鳴る */
        return;
      } catch (e) { /* 下の 読み上げへ */ }
    }
    hwTts(t);
  }
  function hwTts(t) {
    try {
      if (!window.speechSynthesis) return;
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(t);
      u.lang = "ja-JP"; u.rate = 0.85;
      var v = speechSynthesis.getVoices().filter(function (x) { return /^ja/i.test(x.lang); })[0];
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) { /* 声が無い端末では鳴らない */ }
  }

  /* 今日の新しい単語＝1日6語（①試験→②仕事→③生活の順）。1周した後は もう1周（総復習） */
  function hwNewWords(f, day) {
    var per = HWD.per_day, len = f.words.length, out = [];
    var s = ((day - 1) * per) % len;
    for (var k = 0; k < per; k++) out.push(f.words[(s + k) % len]);
    return out;
  }
  function hwLap(f, day) { return Math.floor(((day - 1) * HWD.per_day) / f.words.length) + 1; }
  /* 復習＝きのう・3日前・7日前の語＋きのう まちがえた語 */
  function hwReviewWords(f, day) {
    var seen = {}, out = [];
    hwNewWords(f, day).forEach(function (w) { seen[w.ja] = 1; });
    var add = function (w) { if (w && !seen[w.ja]) { seen[w.ja] = 1; out.push(w); } };
    var prev = studentName() ? hwGet(studentName(), day - 1) : null;
    var wrong = prev && prev.res && prev.res.wtest ? prev.res.wtest.wrong || [] : [];
    f.words.forEach(function (w) { if (wrong.indexOf(w.ja) >= 0) add(w); });
    [1, 3, 7].forEach(function (b) { if (day - b >= 1) hwNewWords(f, day - b).forEach(add); });
    return out;
  }

  /* 記録：answers は今までと同じ形（先生の提出物確認・スプレッドシート送信がそのまま読める） */
  function hwRec(day) {
    var name = studentName();
    var r = (name && hwGet(name, day)) || { student: name, day: day, answers: {}, res: {}, submitted_at: "" };
    r.res = r.res || {};
    return r;
  }
  function hwAnswers(r, day) {
    var a = {};
    hwTasks(day).forEach(function (t, i) {
      var x = r.res[t.key];
      if (t.key === "photo") {
        if (!HW_PH[day]) { a[i] = (r.answers || {})[i] || ""; return; }   /* 写真の数をまだ読んでいない＝前の答えを残す */
        var c = photoCount("hw", day, i); a[i] = c ? "写真 " + c + " 枚" : "";
      }
      else if (!x || !x.done) a[i] = "";
      else if (x.score != null) a[i] = x.score + " / " + x.total;
      else a[i] = "ろくおん " + x.count + " 回";
    });
    return a;
  }
  function hwStore(day, key, result) {
    var name = studentName();
    if (!name) { toast("先に 名前を 入れてください"); return false; }
    var r = hwRec(day);
    if (key) r.res[key] = result;
    r.student = name; r.day = day; r.field = currentField().code || r.field || "";
    r.answers = hwAnswers(r, day);
    r.questions = hwTasks(day).map(function (t, i) { return HW_NO[i] + " " + t.ja; });
    hwPut(r);
    return true;
  }
  function hwDone(r, key) {
    if (key === "photo") return photoCount("hw", r.day, hwTaskIndex("photo", r.day)) > 0;
    return !!(r.res[key] && r.res[key].done);
  }
  /* やらなくていい物：録音できない端末の録音・分野未選択の単語 */
  function hwNeeded(key) {
    if ((key === "wrec" || key === "erec" || key === "orec") && !canRecord()) return false;
    return true;
  }

  /* 写真の欄から呼ばれる（写真を足した・消した時） */
  function hwOnList(n) { var r = route(); return r.item === "homework" && !r.sub && (r.day || hwDayNo()) === n; }
  function hwSave(day, tell) {
    if (!studentName()) { if (tell) toast("先に名前を入れてください"); return false; }
    hwStore(day, null);
    if (hwOnList(day)) renderHwList(day);   /* 写真を足した・消した＝「できた数」をすぐ変える */
    if (tell) toast("保存しました");
    return true;
  }

  function hwSubmit(day) {
    var name = studentName();
    if (!name) { toast("先に名前を入れてください"); return; }
    hwStore(day, null);
    var r = hwRec(day);
    var left = hwTasks(day).filter(function (t) { return hwNeeded(t.key) && !hwDone(r, t.key); }).length;
    var did = hwTasks(day).filter(function (t) { return hwDone(r, t.key); }).length;
    if (!did) { toast("まだ 何も やっていません"); return; }
    if (left && !confirm("まだ " + left + " こ あります。このまま 出しますか？\nअझै " + left + " वटा बाँकी छ। यसै पेश गर्ने？")) return;
    r.submitted_at = new Date().toISOString();
    hwPut(r);
    toast("ていしゅつ しました ／ पेश भयो");
    render();
  }

  var HW_PH = {};   /* 写真の数を読み終えた Day */
  var HWS = null;   /* いまやっている宿題（画面の中だけ。録音もここだけ） */

  function renderStudentHomework(n) {
    if (!HWD) {
      view.innerHTML = '<section class="start"><div class="soon"><p><b>宿題のデータが入っていません。</b></p>' +
        "<p class='muted'>パソコンで <code>python3 配布用PDF/V_わかりやすい授業_試作/_tools/アプリ宿題データ.py</code> を実行すると入ります。</p></div></section>";
      return;
    }
    /* 先生が出した宿題（📣）が 新しく 来ていたら、その Day を 開く（1回だけ。あとは 生徒が えらべる） */
    var a0 = asForMe();
    if (!n && a0 && String(a0.id) !== String(settings().hw_assign_seen || "")) {
      n = parseInt(a0.day, 10); var s3 = settings(); s3.hw_assign_seen = a0.id; writeJSON(SETTINGS_KEY, s3);
    }
    n = n || hwDayNo();
    if (!hwDayData(n)) n = 1;
    var s2 = settings(); if (s2.hw_day !== n) { s2.hw_day = n; writeJSON(SETTINGS_KEY, s2); }
    var sub = route().sub || "";
    if (sub && HWS && (HWS.key !== sub || HWS.day !== n)) hwStop();
    if (sub && hwTaskIndex(sub, n) >= 0 && sub !== "photo") return renderHwTask(n, sub);
    if (sub === "card") return renderHwCard(n);
    hwStop();
    renderHwList(n);
  }

  function renderHwList(n) {
    var d = hwDayData(n), f = hwFieldData(), name = studentName();
    var r = hwRec(n), done = !!r.submitted_at;
    var ori = hwIsOri(n);
    var need = hwTasks(n).filter(function (t) { return hwNeeded(t.key); });
    var did = need.filter(function (t) { return hwDone(r, t.key); }).length;
    headName.textContent = "しゅくだい " + hwLabel(n);
    /* オンライン版ではアカウントの名前が入り、打ち変えられない（online.js が読むだけにする） */
    var nameBox =
      '<div class="hw-name"><label>なまえ ／ <span class="ne">नाम</span><input id="hwName" value="' + esc(name) + '" placeholder="例：SITA RAI" autocomplete="off"></label></div>';
    var row = function (t) {
      var i = hwTaskIndex(t.key, n), x = r.res[t.key], ok = hwDone(r, t.key);
      var off = !name || (t.part === 1 && !f && !ori);
      var cant = !hwNeeded(t.key);
      var sub = cant ? "この たんまつでは ろくおん できません（先生の 前で いう）"
        : t.key === "wtest" ? "10もん・じどうで まる"
        : t.key === "wrec" ? "1語 " + HW_REC_TIMES.wrec + "かい ＝ " + HWD.per_day * HW_REC_TIMES.wrec + "かい"
        : t.key === "ltest" ? "いみを えらぶ " + Math.min(10, d.words.length) + "もん"
        : t.key === "order" ? hwOrderItems(d).length + "もん"
        : t.key === "erec" ? "1文 " + HW_REC_TIMES.erec + "かい ＝ " + d.ex.length * HW_REC_TIMES.erec + "かい"
        : t.key === "otest" ? "いみを えらぶ " + Math.min(10, hwOriWords(n).length) + "もん・じどうで まる"
        : t.key === "olisten" ? "きいて ことばを えらぶ " + Math.min(10, hwOriWords(n).length) + "もん"
        : t.key === "orec" ? "1語 1かい ＝ " + Math.min(hwOriWords(n).length, 30) + "かい" : "";
      var res = ok ? '<span class="hw-ok">✓ ' + esc(hwAnswers(r, n)[i]) + "</span>" : "";
      return '<a class="hw-task' + (ok ? " is-done" : "") + (off || cant ? " is-off" : "") + '" href="' +
        (off || cant ? "javascript:void(0)" : "#/student/homework/" + n + "/" + t.key) + '"' + (off ? ' data-act="hw-need"' : "") + ">" +
        '<span class="hw-ic">' + (ok ? "✅" : t.icon) + "</span>" +
        '<span class="hw-tx"><b>' + HW_NO[i] + " " + esc(t.ja) + '</b><span class="ne">' + esc(t.ne) + "</span>" +
        '<span class="hw-sub">' + esc(sub) + "</span>" + res + "</span>" +
        '<span class="hw-go">' + (ok ? "もう一度" : "›") + "</span></a>";
    };
    var part = function (p) { return hwTasks(n).filter(function (t) { return t.part === p; }).map(row).join(""); };
    var nw = f && !ori ? hwNewWords(f, n) : [];
    var ow = ori ? hwOriWords(n) : [];
    var asg = asForMe();
    var daySel = (asg ? '<a class="hw-assign" href="#/student/homework/' + esc(asg.day) + '">📣 Teacher / 先生から：<b>' + esc(asLabel(asg.day)) +
        "</b>（つぎの授業まで）" + (parseInt(asg.day, 10) === n ? " ✓" : " ›") + "</a>" : "") +
      '<div class="hw-day"><a class="btn" href="#/student/homework/' + hwStep(n, -1) + '">‹</a>' +
        '<select id="hwDaySel">' + hwOrder().map(function (x) {
          return '<option value="' + x + '"' + (x === n ? " selected" : "") + ">" + (x > 1000 ? hwLabel(x) + " オリエンテーション" : "Day " + x) + "</option>"; }).join("") + "</select>" +
        '<a class="btn" href="#/student/homework/' + hwStep(n, 1) + '">›</a>';
    /* オリエンテーション＝今日の字と 今日の単語だけ（分野の単語・例文は 出さない） */
    var oriMid = !ori ? "" :
      '<h2 class="hw-h">🔤 きょうの じ ／ <span class="ne">आजका अक्षर</span></h2>' +
      '<div class="hw-goal"><b style="font-size:1.6em;letter-spacing:.2em">' + esc(d.letters || "ぜんぶの ふくしゅう") + '</b>' +
        '<span class="ne">' + esc(d.title.ne) + "</span></div>" +
      '<h2 class="hw-h">📝 きょうの たんご ' + (d.words.length ? d.words.length + "ご" : "（これまでの ぜんぶ " + ow.length + "ご）") +
        " ／ <span class='ne'>आजका शब्द</span></h2>" +
      (d.words.length ? '<div class="hw-words">' + d.words.map(function (w) { return "<span>" + esc(w.ja) + " <small>" + esc(w.ne) + (w.en ? " · " + esc(w.en) : "") + "</small></span>"; }).join("") + "</div>" : "") +
      '<a class="hw-task hw-practice" href="#/student/homework/' + n + '/card"><span class="hw-ic">🃏</span><span class="hw-tx"><b>カードで おぼえる（れんしゅう）</b>' +
        '<span class="ne">कार्डले याद गर्ने（अभ्यास）</span><span class="hw-sub">きく → いみ → いう</span></span><span class="hw-go">›</span></a>' +
      part(1);
    view.innerHTML = '<section class="lesson hw2">' + daySel +
        (done ? '<span class="chip st-完了">ていしゅつ ずみ ／ पेश भयो</span>' : "") + "</div>" +
      nameBox + (name ? "" : '<div class="warn">さいしょに なまえを 入れてください ／ <span class="ne">पहिले आफ्नो नाम लेख्नुहोस्</span></div>') +
      '<div class="hw-prog"><div class="hw-bar"><i style="width:' + Math.round(did / Math.max(1, need.length) * 100) + '%"></i></div>' +
        "<b>" + did + " / " + need.length + "</b> できた ／ <span class='ne'>सकियो</span></div>" +
      '<div class="hw-goal"><span class="muted">今日の ゴール ／ <span class="ne">आजको लक्ष्य</span></span><b>' + esc(d.goal.ja) + '</b><span class="ne">' + esc(d.goal.ne) + "</span></div>" +

      oriMid + (ori ? "" :
      '<h2 class="hw-h">' + (f ? f.icon + " " + esc(f.ja) : "") + "の たんご ／ <span class='ne'>" + (f ? esc(f.ne) + "का " : "") + "शब्द</span></h2>" +
      fieldPicker() +
      (f ? '<div class="hw-words">' + nw.map(function (w) { return "<span>" + esc(w.icon || f.icon) + " " + esc(w.ja) + " <small>" + esc(w.yomi) + "</small></span>"; }).join("") + "</div>" +
           (hwLap(f, n) > 1 ? '<p class="muted small">2しゅうめ（ふくしゅう）／ <span class="ne">दोस्रो फेरा（दोहोर्याइ）</span></p>' : "") +
           '<a class="hw-task hw-practice" href="#/student/homework/' + n + '/card"><span class="hw-ic">🃏</span><span class="hw-tx"><b>カードで おぼえる（れんしゅう）</b>' +
           '<span class="ne">कार्डले याद गर्ने（अभ्यास）</span><span class="hw-sub">きく → いみ → いう</span></span><span class="hw-go">›</span></a>'
         : '<div class="warn">コースを えらぶと たんごが 出ます ／ <span class="ne">कोर्स छान्नुहोस्</span></div>') +
      part(1) +
      '<h2 class="hw-h">📘 じゅぎょうの ふくしゅう ／ <span class="ne">कक्षाको दोहोर्याइ</span></h2>' + part(2)) +
      '<h2 class="hw-h">✍️ かみの しゅくだい ／ <span class="ne">कागजको गृहकार्य</span></h2>' +
      '<div class="hw-item' + (hwDone(r, "photo") ? " ph-ok" : "") + '"><div class="hw-q">' + HW_NO[hwTaskIndex("photo", n)] + " ノートの しゃしん ／ <span class='ne'>कापीको फोटो</span></div>" +
        '<div class="hw-paper">' + esc(d.hw.ja) + '</div><div class="ne hw-ne">' + esc(d.hw.ne) + "</div>" +
        (name ? photoBox("hw", n, hwTaskIndex("photo", n), HW_NO[hwTaskIndex("photo", n)] + " " + d.hw.ja, false) : "") + "</div>" +
      '<div class="start-btns hw-submit">' +
        (done ? '<p class="muted small">ていしゅつ ' + esc(jdate(r.submitted_at)) + "（あとから やった 分も 自動で 先生に とどきます）</p>"
              : '<button class="btn btn-primary btn-xl" data-act="hw-submit"' + (name ? "" : " disabled") + ">ていしゅつ する ／ <span class='ne'>पेश गर्ने</span></button>") +
      "</div>" +
      '<p class="muted small">やった 分は じどうで ほぞん されます ／ <span class="ne">गरेको काम आफैं सेभ हुन्छ</span>。' +
        "ろくおんは この たんまつの 中だけ（おくりません）。</p>" +
      "</section>";
    var sel = document.getElementById("hwDaySel");
    sel.addEventListener("change", function () { go("#/student/homework/" + sel.value); });
    var nm = document.getElementById("hwName");
    if (nm) nm.addEventListener("change", function () { setStudentName(nm.value); render(); });
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);   /* 描き直した時も、名前は読むだけのまま */
    var shown = hwDone(r, "photo");
    if (name) photoFill("hw", n).then(function () {
      HW_PH[n] = true;
      var rr = hwRec(n), a = hwAnswers(rr, n), k = hwTaskIndex("photo", n);
      if (rr.answers && rr.answers[k] !== a[k] && hwGet(name, n)) hwStore(n, null);
      if (hwDone(hwRec(n), "photo") !== shown && hwOnList(n)) renderHwList(n);   /* 写真の有無が変わった時だけ「できた数」を出し直す */
    });
  }

  function hwHead(n, title, sub) {
    headName.textContent = title;
    return '<div class="hw-top"><a class="btn" href="#/student/homework/' + n + '">‹ もどる ／ <span class="ne">फर्कने</span></a>' +
      '<span class="hw-cnt">' + sub + "</span></div>";
  }

  /* 語の意味＝ネパール語だけでなく 英語の意味＋その仕事での一言の説明（語の意味_*.txt が正本） */
  function hwGloss(w) {
    if (!w || !w.en) return "";
    return '<span class="hw-en"><b>' + esc(w.en) + "</b>" + (w.ex ? "<small>" + esc(w.ex) + "</small>" : "") + "</span>";
  }

  /* カード（れんしゅう＝数えない） */
  function renderHwCard(n) {
    var f = hwFieldData();
    if (!f && !hwIsOri(n)) { go("#/student/homework/" + n); return; }
    var list = hwIsOri(n) ? hwOriWords(n) : hwNewWords(f, n).concat(hwReviewWords(f, n));
    if (!f) f = { icon: "🔤" };
    if (!HWS || HWS.key !== "card" || HWS.day !== n) HWS = { key: "card", day: n, i: 0, open: false };
    var w = list[HWS.i], isNew = hwIsOri(n) || HWS.i < HWD.per_day;
    view.innerHTML = '<section class="lesson hw2">' + hwHead(n, "たんご カード", (HWS.i + 1) + " / " + list.length) +
      '<button class="hw-card2" data-act="hw-flip"><span class="hw-em">' + esc(w.icon || f.icon) + "</span>" +
        '<span class="hw-kj">' + esc(w.ja) + '</span><span class="hw-yo">' + esc(w.yomi) + "</span>" +
        (HWS.open ? '<span class="hw-mn ne">' + esc(w.ne) + "</span>" + hwGloss(w) : '<span class="hw-hint">タップ ＝ いみ ／ <span class="ne">थिच्नुहोस् ＝ अर्थ</span></span>') +
        '<span class="chip ' + (isNew ? "st-完了" : "st-面接中") + '">' + (isNew ? "あたらしい ／ नयाँ" : "ふくしゅう ／ दोहोर्याइ") + "</span></button>" +
      '<button class="btn btn-xl hw-wide" data-act="hw-say" data-say="' + esc(w.yomi) + '">🔊 きく ／ <span class="ne">सुन्ने</span></button>' +
      '<div class="hw-nav"><button class="btn btn-xl" data-act="hw-card-prev"' + (HWS.i ? "" : " disabled") + ">‹ まえ</button>" +
        '<button class="btn btn-primary btn-xl" data-act="hw-card-next">' + (HWS.i < list.length - 1 ? "つぎ ›" : "おわり ✓") + "</button></div>" +
      "</section>";
  }

  /* 数える宿題（テスト・ならべかえ・録音）を1つの形で回す */
  function hwOrderItems(d) {
    return d.ex.map(function (x) { return { ja: hwClean(x.ja), ne: x.ne }; })
      .filter(function (x) { return x.ja.split(/\s+/).length >= 2; });
  }
  function hwBuild(n, key) {
    var d = hwDayData(n), f = hwFieldData(), s = { key: key, day: n, i: 0, score: 0, picked: null, wrong: [], items: [] };
    if (key === "wtest") {
      var pool = hwNewWords(f, n).concat(hwReviewWords(f, n)), kinds = ["A", "B", "C"];
      for (var k = 0; k < 10; k++) {
        var w = pool[k % pool.length];
        var others = shuffle(f.words.filter(function (x) { return x.ja !== w.ja; })).slice(0, 3);
        s.items.push({ w: w, kind: kinds[k % 3], ch: shuffle([w].concat(others)) });
      }
    } else if (key === "ltest") {
      var all = [];
      HWD.days.forEach(function (x) { x.words.forEach(function (y) { all.push(y); }); });
      shuffle(d.words).slice(0, 10).forEach(function (w) {
        var near = d.words.filter(function (x) { return x.ja !== w.ja; });
        var others = shuffle(near).slice(0, 3);
        if (others.length < 3) others = others.concat(shuffle(all.filter(function (x) { return x.ja !== w.ja && x.ne !== w.ne; })).slice(0, 3 - others.length));
        s.items.push({ w: w, ch: shuffle([w].concat(others)) });
      });
    } else if (key === "order") {
      s.items = hwOrderItems(d).map(function (x) {
        var toks = x.ja.split(/\s+/);
        return { x: x, toks: toks, pool: shuffle(toks.map(function (t, i) { return { t: t, i: i }; })), got: [], checked: null };
      });
    } else if (key === "otest" || key === "olisten") {
      /* その日の単語から 10問。選ぶ肢も その日（足りなければ 前の日まで）の単語から＝まだ習っていない字は 出ない */
      var ow = hwOriWords(n), back = [];
      (HWD.ori || []).forEach(function (x) { if (x.day <= n) x.words.forEach(function (y) { back.push({ ja: y.ja, yomi: y.ja, ne: y.ne, icon: "🔤" }); }); });
      shuffle(ow).slice(0, 10).forEach(function (w) {
        var others = shuffle(ow.filter(function (x) { return x.ja !== w.ja && x.ne !== w.ne; })).slice(0, 3);
        if (others.length < 3) others = others.concat(shuffle(back.filter(function (x) { return x.ja !== w.ja && x.ne !== w.ne && others.indexOf(x) < 0; })).slice(0, 3 - others.length));
        s.items.push({ w: w, kind: key === "otest" ? "L" : "B", ch: shuffle([w].concat(others)) });
      });
    } else if (key === "orec") {
      s.items = hwOriWords(n).slice(0, 30).map(function (w) { return { ja: w.ja, sub: "", say: w.ja, ne: w.ne, icon: "🔤", takes: [] }; });
    } else if (key === "wrec") {
      s.items = hwNewWords(f, n).map(function (w) { return { ja: w.ja, sub: w.yomi, say: w.yomi, ne: w.ne, icon: w.icon || f.icon, takes: [] }; });
    } else if (key === "erec") {
      s.items = d.ex.map(function (x) { return { ja: hwClean(x.ja), sub: "", say: x.ja, ne: x.ne, icon: "💬", takes: [] }; });
    }
    s.total = s.items.length;
    return s;
  }
  function hwFinish(s) {
    var res;
    if (s.key === "wrec" || s.key === "erec" || s.key === "orec") res = { done: true, count: s.items.reduce(function (t, x) { return t + x.takes.length; }, 0) };
    else res = { done: true, score: s.score, total: s.total, wrong: s.wrong, at: new Date().toISOString() };
    var old = hwRec(s.day).res[s.key];
    if (old && old.done && old.score != null && res.score < old.score) res = old;   /* 何回やってもいい。いちばん良い点を残す */
    hwStore(s.day, s.key, res);
    s.finished = true;
  }
  function hwStop() {
    if (HWS && HWS.mr && HWS.mr.state === "recording") { try { HWS.mr.stop(); } catch (e) { /* もう止まっている */ } }
    if (HWS && HWS.stream) HWS.stream.getTracks().forEach(function (t) { t.stop(); });
    if (HWS && HWS.key !== "card") HWS = null;
  }

  function renderHwTask(n, key) {
    var f = hwFieldData(), t = hwTasks(n)[hwTaskIndex(key, n)];
    if (!t || !studentName() || (t.part === 1 && !f && !hwIsOri(n)) || !hwNeeded(key)) { go("#/student/homework/" + n); return; }
    if (!HWS || HWS.key !== key || HWS.day !== n) HWS = hwBuild(n, key);
    var s = HWS;
    if (s.finished) {
      var isRec = key === "wrec" || key === "erec" || key === "orec";
      view.innerHTML = '<section class="lesson hw2">' + hwHead(n, t.ja, "おわり") +
        '<div class="hw-result"><div class="hw-big">' + (isRec ? "✅" : s.score + " / " + s.total) + "</div>" +
        "<p>" + (isRec ? "できました！ ／ <span class='ne'>सकियो！</span>" : s.score >= s.total * 0.8 ? "よく できました ／ <span class='ne'>धेरै राम्रो！</span>" : "もう一度 やると 点が 上がります ／ <span class='ne'>फेरि गर्दा अंक बढ्छ</span>") + "</p>" +
        (s.wrong.length ? '<p class="muted">まちがえた ことば（あした また 出ます）</p><p>' + s.wrong.map(esc).join("・") + "</p>" : "") +
        '<a class="btn btn-primary btn-xl hw-wide" href="#/student/homework/' + n + '">しゅくだいに もどる ／ <span class="ne">गृहकार्यमा फर्कने</span></a>' +
        (isRec ? "" : '<button class="btn btn-xl hw-wide" data-act="hw-again">もう一度 ／ <span class="ne">फेरि</span></button>') +
        "</div></section>";
      return;
    }
    var head = hwHead(n, t.ja, (s.i + 1) + " / " + s.total) + '<div class="hw-bar"><i style="width:' + Math.round(s.i / s.total * 100) + '%"></i></div>';
    var body = "";
    if (key === "wtest" || key === "ltest" || key === "otest" || key === "olisten") {
      var q = s.items[s.i], w = q.w, kind = q.kind || "L";
      if (kind === "A" || kind === "L") body = '<div class="hw-em">' + esc(w.icon || (f ? f.icon : "📘")) + '</div><div class="hw-kj">' + esc(w.ja) + "</div>" +
        (w.yomi ? '<div class="hw-yo">' + esc(w.yomi) + "</div>" : "") + '<p class="muted center">いみは？ ／ <span class="ne">अर्थ के हो？</span></p>';
      else if (kind === "B") body = '<div class="hw-em">🎧</div><button class="btn btn-xl hw-wide" data-act="hw-say" data-say="' + esc(w.yomi) + '">🔊 きく ／ <span class="ne">सुन्ने</span></button>' +
        '<p class="muted center">きいた ことばは？ ／ <span class="ne">सुनेको शब्द कुन？</span></p>';
      else body = '<div class="hw-kj ne">' + esc(w.ne) + '</div><p class="muted center">日本語で？ ／ <span class="ne">जापानीमा？</span></p>';
      body += q.ch.map(function (c, k) {
        var cls = "";
        if (s.picked !== null) { if (c.ja === w.ja) cls = " ok"; else if (k === s.picked) cls = " ng"; }
        var label = (kind === "A" || kind === "L") ? '<span class="ne">' + esc(c.ne) + "</span>" + (c.en ? ' <small class="muted">' + esc(c.en) + "</small>" : "") : esc(c.ja) + (c.yomi ? ' <small class="muted">' + esc(c.yomi) + "</small>" : "");
        return '<button class="hw-choice' + cls + '" data-act="hw-pick" data-k="' + k + '">' + label + "</button>";
      }).join("");
      if (s.picked !== null && w.en) body += '<div class="hw-gloss"><b>' + esc(w.ja) + "</b> " + hwGloss(w) + "</div>";
      if (s.picked !== null) body += '<button class="btn btn-primary btn-xl hw-wide" data-act="hw-next">つぎ ／ <span class="ne">अर्को</span> ›</button>';
    } else if (key === "order") {
      var o = s.items[s.i], rest = o.pool.filter(function (p) { return o.got.indexOf(p) < 0; });
      body = '<div class="hw-mn ne center">' + esc(o.x.ne) + "</div>" +
        '<button class="btn hw-wide" data-act="hw-say" data-say="' + esc(o.x.ja) + '">🔊 きく ／ <span class="ne">सुन्ने</span></button>' +
        '<div class="hw-slot">' + o.got.map(function (p, k) { return '<button class="hw-tok" data-act="hw-back" data-k="' + k + '">' + esc(p.t) + "</button>"; }).join("") + "</div>" +
        '<div class="hw-pool">' + rest.map(function (p) { return '<button class="hw-tok" data-act="hw-tok" data-k="' + o.pool.indexOf(p) + '">' + esc(p.t) + "</button>"; }).join("") + "</div>" +
        (o.checked === null
          ? '<button class="btn btn-primary btn-xl hw-wide" data-act="hw-check"' + (rest.length ? " disabled" : "") + ">こたえを みる ／ <span class='ne'>उत्तर हेर्ने</span></button>"
          : '<div class="hw-ans2 ' + (o.checked ? "ok" : "ng") + '">' + (o.checked ? "◎ せいかい" : "× こたえ：" + esc(o.x.ja)) + "</div>" +
            '<button class="btn btn-primary btn-xl hw-wide" data-act="hw-next">つぎ ›</button>');
    } else {
      var it = s.items[s.i], need = HW_REC_TIMES[key];
      body = '<div class="hw-em">' + esc(it.icon) + '</div><div class="hw-kj hw-say-t">' + esc(it.ja) + "</div>" +
        (it.sub ? '<div class="hw-yo">' + esc(it.sub) + "</div>" : "") + '<div class="hw-mn ne center">' + esc(it.ne) + "</div>" +
        '<button class="btn btn-xl hw-wide" data-act="hw-say" data-say="' + esc(it.say) + '">🔊 ① きく ／ <span class="ne">सुन्ने</span></button>' +
        (s.recording && s.live && !s.stopping ? '<div class="hw-live">🔴 いま はなして！ ／ <span class="ne">अहिले बोल्नुहोस्！</span></div>' : "") +
        '<button class="btn btn-xl hw-wide hw-recbtn' + (s.recording && s.live ? " is-rec" : s.recording ? " is-wait" : "") + '" data-act="hw-rec"' +
          (s.recording && (!s.live || s.stopping) ? " disabled" : "") + ">" +
          (!s.recording ? "🎙️ ② いって ろくおん ／ <span class='ne'>भनेर रेकर्ड</span>"
            : !s.live ? "⏳ じゅんび… まって ／ <span class='ne'>पर्खनुहोस्…</span>"
            : s.stopping ? "… とめています ／ <span class='ne'>रोकिँदैछ</span>"
            : "■ ③ とめる ／ <span class='ne'>रोक्ने</span>") + "</button>" +
        '<div class="hw-dots">' + Array.apply(null, Array(need)).map(function (_, k) { return '<i class="' + (k < it.takes.length ? "on" : "") + '"></i>'; }).join("") + "</div>" +
        it.takes.map(function (u, k) { return '<div class="hw-take"><span>' + (k + 1) + 'かいめ</span><audio controls src="' + u + '"></audio></div>'; }).join("") +
        '<button class="btn btn-primary btn-xl hw-wide" data-act="hw-next"' + (it.takes.length >= need ? "" : " disabled") + ">" +
          (s.i < s.total - 1 ? "つぎ ›" : "おわり ✓") + "</button>" +
        '<p class="muted small center">' + need + "かい ろくおん すると「つぎ」が おせます ／ <span class='ne'>" + need + " पटक रेकर्ड गरेपछि अर्को</span></p>";
    }
    view.innerHTML = '<section class="lesson hw2">' + head + '<div class="hw-card3">' + body + "</div></section>";
    if ((key === "wrec" || key === "erec" || key === "orec") && canRecord() && !s.stream && !s.micP) hwMic(s).catch(function () { /* 押した時に もう一度 たずねる */ });
    if ((key === "wtest" || key === "olisten") && s.items[s.i].kind === "B" && s.picked === null && !s.spoke) { s.spoke = true; setTimeout(function () { hwSpeak(s.items[s.i].w.yomi); }, 300); }
  }

  function hwAct(act, el) {
    var s = HWS, n = route().day || hwDayNo();
    if (act === "hw-need") { toast(studentName() ? "さきに コースを えらんでください" : "さきに なまえを 入れてください"); return true; }
    if (act === "hw-say") { hwSpeak(el.getAttribute("data-say")); return true; }
    if (!s) return false;
    if (act === "hw-flip") { s.open = !s.open; render(); return true; }
    if (act === "hw-card-prev") { s.i = Math.max(0, s.i - 1); s.open = false; render(); return true; }
    if (act === "hw-card-next") {
      var f = hwFieldData(), len = hwIsOri(n) ? hwOriWords(n).length : f ? hwNewWords(f, n).length + hwReviewWords(f, n).length : 0;
      if (s.i < len - 1) { s.i++; s.open = false; render(); } else { HWS = null; go("#/student/homework/" + n); }
      return true;
    }
    if (act === "hw-pick" && s.picked === null) {
      var q = s.items[s.i];
      s.picked = parseInt(el.getAttribute("data-k"), 10);
      if (q.ch[s.picked].ja === q.w.ja) s.score++; else s.wrong.push(q.w.ja);
      hwSpeak(q.w.yomi || q.w.ja);
      render(); return true;
    }
    if (act === "hw-tok") { var o = s.items[s.i]; if (o.checked === null) o.got.push(o.pool[parseInt(el.getAttribute("data-k"), 10)]); render(); return true; }
    if (act === "hw-back") { var o2 = s.items[s.i]; if (o2.checked === null) o2.got.splice(parseInt(el.getAttribute("data-k"), 10), 1); render(); return true; }
    if (act === "hw-check") {
      var o3 = s.items[s.i];
      o3.checked = o3.got.map(function (p) { return p.t; }).join(" ") === o3.toks.join(" ");
      if (o3.checked) s.score++; else s.wrong.push(o3.x.ja);
      hwSpeak(o3.x.ja); render(); return true;
    }
    if (act === "hw-next") {
      if (s.recording) return true;
      s.picked = null; s.spoke = false;
      if (s.i < s.total - 1) s.i++; else hwFinish(s);
      render(); return true;
    }
    if (act === "hw-again") { HWS = hwBuild(s.day, s.key); render(); return true; }
    if (act === "hw-rec") { hwRecToggle(s); return true; }
    return false;
  }

  /* 録音の「頭が切れる」対策（2026-10-01 代表「タイムラグがあるから、せっかちな人のは録音できない」）
   * ① マイクは 録音の画面を開いた時に つないでおき、1語ごとに つなぎ直さない（押した瞬間に録れる）
   * ② 録音が本当に始まるまでは「じゅんび…」、始まったら「🔴 いま はなして！」と出す（それまで話させない）
   * ③ 「とめる」を押しても 0.4秒だけ録り続ける（言い終わりも切らない）
   * マイクを切るのは 録音の画面を出た時（hwStop）だけ。 */
  var HW_TAIL_MS = 400;
  function hwMic(s) {
    if (s.stream && s.stream.getTracks().some(function (x) { return x.readyState === "live"; })) return Promise.resolve(s.stream);
    if (s.micP) return s.micP;
    s.micP = navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      s.stream = stream; s.micP = null;
      if (HWS !== s) stream.getTracks().forEach(function (x) { x.stop(); });   /* 待つ間に画面を出た */
      return stream;
    }, function (e) { s.micP = null; throw e; });
    return s.micP;
  }
  function hwRecToggle(s) {
    if (s.recording) {
      if (!s.live || s.stopping) return;                    /* 始まる前・止めている途中は 何もしない */
      s.stopping = true; render();
      setTimeout(function () { if (s.mr && s.mr.state === "recording") s.mr.stop(); }, HW_TAIL_MS);
      return;
    }
    s.recording = true; s.live = false; s.stopping = false; render();
    hwMic(s).then(function (stream) {
      if (HWS !== s) return;
      var chunks = [], mr = new MediaRecorder(stream), item = s.items[s.i];
      s.mr = mr;
      mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstart = function () { s.live = true; if (HWS === s) render(); };
      mr.onstop = function () {
        s.recording = false; s.live = false; s.stopping = false;
        if (chunks.length) {
          var blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          item.takes.push(URL.createObjectURL(blob));
          voiceAdd(s, item, blob, item.takes.length);
        }
        if (HWS === s) render();
      };
      mr.start(100);
    }).catch(function () {
      s.recording = false; s.live = false; if (HWS === s) render();
      toast("マイクが つかえません（ゆるして ください）／ माइक अनुमति दिनुहोस्");
    });
  }

  /* 宿題の録音を 先生・代表に届ける（2026-10-01 代表「録音を俺に来るようにして」）。
   * ★オンライン版だけ＝ログインした生徒の声を、写真と同じ非公開フォルダへ送る。送れたら端末からは消す（容量をふさがない）。
   * ★学校のMac版（ローカル）は今までどおり その場で聞くだけ（送り先が無いので 保存箱に ためない）。 */
  function voiceAdd(s, item, blob, take) {
    if (!ONLINE || !studentName() || blob.size > 2 * 1024 * 1024) return;
    var t = hwTasks(s.day)[hwTaskIndex(s.key, s.day)];
    mediaPut({
      id: "vo_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      kind: "voice", scope: "voice", owner: studentName(), day: "voice-" + s.day, no: s.day, item: s.i,
      text: (hwLabel(s.day) + " " + (t ? t.ja : "") + "：" + hwClean(item.ja) + "（" + take + "かいめ）").slice(0, 200),
      blob: blob, mime: String(blob.type || "audio/webm").split(";")[0], size: blob.size,
      created_at: new Date().toISOString(), sent_at: ""
    }).then(function () { if (ONLINE.photosChanged) ONLINE.photosChanged(); }, function () { /* 保存できない端末＝その場で聞くだけ */ });
  }

  /* 生徒：声・動画で提出（発音練習と60秒発表） */
  var REC = { rec: null, chunks: [], stream: null, startedAt: 0, timer: null, kind: "audio", phrase: "" };

  function speakPhrases(d) {
    var out = [{ label: "今日の文型で1文", text: d.focus }];
    if (d.vocab) out.push({ label: "今日のことば", text: d.vocab });
    if (d.work) out.push({ label: "仕事のことば", text: d.work });
    out.push({ label: "60秒はっぴょう（PRESENT）", text: "今日の内容を " + (d.day > 62 ? "60秒" : "30秒") + " で話す（原稿を見ない）" });
    return out;
  }

  function renderStudentSpeak(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    var name = studentName();
    headName.textContent = "生徒／声・動画 Day " + n;
    view.innerHTML = '<section class="lesson">' + dayNav("student", "speak", n) +
      '<div class="lesson-head"><h1>声・動画で出す</h1><span class="chip st-面接中">この端末に保存</span></div>' +
      '<div class="hw-name"><label>名前（なまえ）<input id="hwName" value="' + esc(name) + '" placeholder="例：SITA RAI" autocomplete="off"></label></div>' +
      (name ? "" : '<div class="warn">名前を入れてから録音してください。</div>') +
      '<h2 class="sec-h">声を録る（言ってみる）</h2>' +
      '<div class="rec-list">' + speakPhrases(d).map(function (p, i) {
        return '<div class="rec-item"><div class="rec-q"><span class="rec-k">' + esc(p.label) + "</span>" + esc(p.text) + "</div>" +
          '<button class="btn btn-primary rec-btn" data-act="rec-start" data-kind="audio" data-i="' + i + '">● 録音する</button></div>';
      }).join("") + "</div>" +
      '<h2 class="sec-h">動画で出す</h2>' +
      '<div class="rec-item"><div class="rec-q"><span class="rec-k">はっぴょうの動画</span>' +
      "スマホやタブレットのカメラで撮って、ここから出します（60秒まで）。</div>" +
      '<label class="btn btn-primary rec-btn">動画をえらぶ／撮る<input type="file" id="vidIn" accept="video/*" capture="user" hidden></label></div>' +
      '<div id="recNow"></div>' +
      '<h2 class="sec-h">出したもの</h2><div id="mediaList" class="muted">読み込み中…</div>' +
      '<p class="muted small">声と動画はこの端末の中だけに保存されます。先生は「先生 → 提出物確認」で聞けます。' +
      "端末がいっぱいにならないよう、確認した分は消してください。</p></section>";
    bindDaySel();
    var nm = document.getElementById("hwName");
    nm.addEventListener("change", function () { setStudentName(nm.value); render(); });
    document.getElementById("vidIn").addEventListener("change", function (e) {
      var f = e.target.files[0];
      if (!f) return;
      if (!studentName()) { toast("先に名前を入れてください"); return; }
      if (f.size > 60 * 1048576) { toast("動画が大きすぎます（60MBまで）。短く撮ってください"); return; }
      saveMedia({ kind: "video", phrase: "はっぴょうの動画", blob: f, mime: f.type || "video/mp4", day: n });
    });
    refreshMediaList(n);
  }

  function saveMedia(o) {
    var item = {
      id: (o.kind === "video" ? "V" : "A") + Date.now() + "-" + Math.random().toString(16).slice(2, 8),
      student: studentName(), day: o.day, kind: o.kind, phrase: o.phrase,
      blob: o.blob, mime: o.mime, size: o.blob.size, created_at: new Date().toISOString(), submitted_at: new Date().toISOString()
    };
    return mediaPut(item).then(function () {
      toast((o.kind === "video" ? "動画" : "声") + "を出しました（" + mb(item.size) + "）");
      refreshMediaList(o.day);
    }).catch(function (e) { toast("保存できません：" + e.message); });
  }

  function refreshMediaList(day) {
    var box = document.getElementById("mediaList");
    if (!box) return;
    mediaAll().then(function (all) {
      var mine = all.filter(function (x) { return x.student === studentName() && String(x.day) === String(day); });
      if (!mine.length) { box.className = "soon"; box.innerHTML = "<p>まだありません。</p>"; return; }
      box.className = "rec-list";
      box.innerHTML = mine.map(function (x) {
        var url = URL.createObjectURL(x.blob);
        return '<div class="rec-item done"><div class="rec-q"><span class="rec-k">' + (x.kind === "video" ? "動画" : "声") + "</span>" +
          esc(x.phrase) + '　<span class="muted small">' + mb(x.size) + "　" + esc(String(x.created_at).slice(11, 16)) + "</span></div>" +
          (x.kind === "video" ? '<video src="' + url + '" controls playsinline class="rec-media"></video>'
            : '<audio src="' + url + '" controls class="rec-media"></audio>') +
          '<button class="btn btn-sm" data-act="media-del" data-id="' + esc(x.id) + '" data-day="' + esc(day) + '">消す</button></div>';
      }).join("");
    }).catch(function (e) { box.textContent = "読み込めません：" + e.message; });
  }

  function recStart(kind, phrase, day) {
    if (!studentName()) { toast("先に名前を入れてください"); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast("この端末では録音できません"); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      REC.stream = stream; REC.chunks = []; REC.kind = kind; REC.phrase = phrase; REC.startedAt = Date.now();
      var mr = new MediaRecorder(stream);
      REC.rec = mr;
      mr.ondataavailable = function (e) { if (e.data && e.data.size) REC.chunks.push(e.data); };
      mr.onstop = function () {
        var blob = new Blob(REC.chunks, { type: mr.mimeType || "audio/webm" });
        stream.getTracks().forEach(function (t) { t.stop(); });
        clearInterval(REC.timer);
        var el = document.getElementById("recNow"); if (el) el.innerHTML = "";
        REC.rec = null;
        if (blob.size > 0) saveMedia({ kind: "audio", phrase: phrase, blob: blob, mime: blob.type, day: day });
      };
      mr.start();
      var el = document.getElementById("recNow");
      if (el) el.innerHTML = '<div class="rec-now"><span class="rec-dot"></span><b>録音中</b>　<span id="recSec">0</span> 秒　' +
        esc(phrase) + '<button class="btn btn-primary" data-act="rec-stop">■ とめる</button></div>';
      REC.timer = setInterval(function () {
        var sec = Math.floor((Date.now() - REC.startedAt) / 1000);
        var e2 = document.getElementById("recSec"); if (e2) e2.textContent = sec;
        if (sec >= 90) recStop();   /* 長すぎる録音を止める（端末がいっぱいになるため） */
      }, 250);
    }).catch(function (e) { toast("マイクが使えません（許可を押してください）"); });
  }
  function recStop() { if (REC.rec && REC.rec.state !== "inactive") REC.rec.stop(); }

  /* 生徒：自分の提出を見る */
  function renderStudentSubmit() {
    var name = studentName();
    headName.textContent = "生徒／提出";
    var mine = Object.keys(hwAll()).map(function (k) { return hwAll()[k]; })
      .filter(function (r) { return r.student === name; })
      .sort(function (a, b) { return b.day - a.day; });
    view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>' + (name ? esc(name) + " の提出" : "提出") + "</h1></div>" +
      (name ? "" : '<div class="warn">名前が入っていません。「宿題」の画面で名前を入れてください。</div>') +
      (mine.length ? '<table class="rtable"><thead><tr><th>Day</th><th>状態</th><th>書いた数</th><th>日時</th><th></th></tr></thead><tbody>' +
        mine.map(function (r) {
          var w = Object.keys(r.answers || {}).filter(function (k) { return String(r.answers[k]).trim(); }).length;
          return "<tr><td>" + esc(dayLabel(r.day)) + "</td><td>" + (r.submitted_at ? '<span class="chip st-完了">提出</span>' : '<span class="chip st-面接中">書きかけ</span>') +
            "</td><td class='num'>" + w + " / " + (r.questions || []).length + "</td><td>" +
            esc(String(r.submitted_at || r.saved_at || "").slice(0, 16).replace("T", " ")) +
            '</td><td><a class="btn btn-sm" href="#/student/homework/' + esc(r.day) + '">開く</a></td></tr>';
        }).join("") + "</tbody></table>"
        : '<div class="soon"><p>まだ提出はありません。</p></div>') +
      '<div class="start-btns"><a class="btn btn-primary btn-xl" href="#/student/homework">今日の宿題へ</a></div></section>';
  }

  /* ---------- 出席と 終わりの5分（2026-12-09 代表「毎授業、全員出たか 先生が毎日確認できるように」・試作） ----------
   * 生徒＝朝「出席」を押す／各コマの終わり5分で 1文＋ノートの写真。
   * 先生＝毎コマ「確認した」を押す（出席は 先生が 出/遅/欠 を決める＝生徒が押しただけでは確定しない）。
   * ACTION（実行）と態度は 毎日の記録表（教材_第1期/34）と同じ ◎○△×。月〜木の ACTION を足すと 実行20点。
   * ★AIは 数えて知らせるだけ。点・Levelは 決めない。★空欄は「やった」にしない。 */
  var CL_KEY = "ouka_class_v1", CT_KEY = "ouka_class_t_v1";
  var CL_PERIODS = [
    { n: 1, l: "① 128日", t: "10:15〜11:00", end: "11:00" },
    { n: 2, l: "② みんなの日本語", t: "11:10〜12:00", end: "12:00" },
    { n: 3, l: "③ 体で覚える・分野", t: "13:00〜13:45", end: "13:45" },
    { n: 4, l: "④ 文化とメディア", t: "13:45〜14:30", end: "14:30" },
    { n: 5, l: "⑤ 会話・作文", t: "14:40〜15:20", end: "15:20" },
    { n: 6, l: "⑥ 発表＋テスト", t: "15:20〜15:50", end: "15:50" }
  ];
  var CL_DATE = "";   /* 先生が見ている日（空＝今日） */
  function clAll() { return readJSON(CL_KEY, {}); }
  function clGet(date, name) { return clAll()[date + "|" + String(name || "").trim()] || null; }
  function clPut(date, name, fn) {
    var all = clAll(), k = date + "|" + String(name).trim();
    var r = all[k] || { student: String(name).trim(), date: date, att: "", per: {} };
    fn(r); r.saved_at = new Date().toISOString(); all[k] = r; writeJSON(CL_KEY, all);
  }
  function ctAll() { return readJSON(CT_KEY, {}); }
  function ctGet(date) { return ctAll()[date] || { date: date, att: {}, act: {}, tai: {}, memo: {}, done: {} }; }
  function ctPut(date, fn) { var all = ctAll(), r = ctGet(date); fn(r); r.saved_at = new Date().toISOString(); all[date] = r; writeJSON(CT_KEY, all); }
  function clNo(date, p) { return parseInt(date.replace(/-/g, ""), 10) * 10 + p; }   /* 写真の箱の番号 */
  function clHM(iso) { return iso ? String(new Date(iso).toTimeString()).slice(0, 5) : ""; }
  function clNowHM() { return new Date().toTimeString().slice(0, 5); }
  function clWeekDays(date) {   /* その週の 月〜金 */
    var d = new Date(date + "T00:00:00"), wd = (d.getDay() + 6) % 7, out = [];
    for (var i = 0; i < 5; i++) { var x = new Date(d); x.setDate(d.getDate() - wd + i);
      out.push(x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2)); }
    return out;
  }
  var CL_ACT_PT = { "◎": 5, "○": 4, "△": 3, "×": 0 };
  function clJikko(date, name) {   /* 月〜木の ACTION を足す＝実行（20点）。空欄は0点・何日つけたかも返す */
    var days = clWeekDays(date).slice(0, 4), pt = 0, n = 0;
    days.forEach(function (d) { var m = (ctGet(d).act || {})[name]; if (m) { n++; pt += CL_ACT_PT[m] || 0; } });
    return { pt: pt, n: n };
  }
  function clNames(date) {
    var names = gradeNames().slice(), add = function (n) { n = String(n || "").trim(); if (n && names.indexOf(n) < 0) names.push(n); };
    Object.keys(clAll()).forEach(function (k) { if (k.indexOf(date + "|") === 0) add(clAll()[k].student); });
    return names.sort();
  }

  /* 生徒：きょうの じゅぎょう（出席＋終わりの5分） */
  function renderStudentClass() {
    var name = studentName(), date = today(), r = name ? clGet(date, name) : null, ct = ctGet(date);
    headName.textContent = "生徒／きょうの じゅぎょう";
    var tAtt = name ? ct.att[name] : "";
    var html = '<section class="lesson cl"><div class="lesson-head"><h1>きょうの じゅぎょう ／ <span class="ne">आजको कक्षा</span></h1>' +
      '<p class="muted">' + esc(date) + "</p></div>" +
      (name ? "" : '<div class="warn">なまえを いれてください ／ <span class="ne">नाम लेख्नुहोस्</span>' +
        '<input id="clName" class="ts-in" placeholder="SITA RAI"></div>') +
      '<div class="cl-att">' + (!name ? "" : r && r.att
        ? '<div class="cl-ok">✓ しゅっせき を おしました ' + esc(clHM(r.att)) + '<br><span class="muted small">' +
          (tAtt ? "せんせいの かくにん：<b>" + esc(tAtt) + "</b>" : "せんせいの かくにんを まっています") + "</span></div>"
        : '<button class="btn btn-primary btn-xl" data-act="cl-att">✋ しゅっせき します ／ <span class="ne">उपस्थित</span></button>') + "</div>";
    if (name) html += CL_PERIODS.map(function (p) {
      var pr = (r && r.per && r.per[p.n]) || {}, done = !!pr.at;
      return '<div class="hw-item cl-per' + (done ? " cl-fin" : "") + '"><div class="hw-q">' + esc(p.l) + '　<span class="muted small">' + esc(p.t) + "</span>" +
        (done ? '　<span class="chip st-完了">できた ' + esc(clHM(pr.at)) + "</span>" : "") + "</div>" +
        '<div class="small">おわりの 5ふん：きょう ならった ことばで 1ぶん かく ／ <span class="ne">आज सिकेको शब्दले १ वाक्य</span></div>' +
        '<textarea class="ts-in cl-txt" data-p="' + p.n + '" rows="2" placeholder="きょう、○○を ならいました。">' + esc(pr.text || "") + "</textarea>" +
        photoBox("cls", clNo(date, p.n), p.n, p.l, false) +
        '<div class="start-btns"><button class="btn' + (done ? "" : " btn-primary") + '" data-act="cl-done" data-p="' + p.n + '">' +
        (done ? "なおして もういちど だす" : "できた ／ <span class='ne'>भयो</span>") + "</button></div></div>";
    }).join("");
    html += '<p class="muted small">しゃしんは ノートや プリント（さくぶん・ワークシート）を とります。</p></section>';
    view.innerHTML = html;
    var nm = document.getElementById("clName");
    if (nm) nm.addEventListener("change", function () { setStudentName(nm.value); render(); });
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);
    if (name) CL_PERIODS.forEach(function (p) { photoFill("cls", clNo(date, p.n)); });
  }

  /* 先生：毎コマの確認 */
  function renderTeacherClass() {
    var date = CL_DATE || today(), isToday = date === today(), ct = ctGet(date), names = clNames(date), tn = teacherName(), now = clNowHM();
    headName.textContent = "先生／毎コマの確認";
    var recs = {}; names.forEach(function (n) { recs[n] = clGet(date, n) || { per: {} }; });
    var cnt = function (p) { return names.filter(function (n) { return recs[n].per && recs[n].per[p] && recs[n].per[p].at; }).length; };
    var present = names.filter(function (n) { return ct.att[n] === "出" || ct.att[n] === "遅"; }).length;
    var late = function (p) { return isToday ? now > p.end : date < today(); };
    var head = '<div class="cl-bar">' +
      '<button class="btn btn-sm" data-act="cl-day" data-d="-1">← 前の日</button> <b>' + esc(date) + "</b> " +
      (isToday ? '<span class="chip st-完了">今日</span>' : '<button class="btn btn-sm" data-act="cl-day" data-d="0">今日へ</button>') +
      ' <button class="btn btn-sm" data-act="cl-day" data-d="1">次の日 →</button>' +
      '　先生：<input id="clT" class="ts-in" style="width:9em" value="' + esc(tn) + '" placeholder="MADHU"></div>';
    /* そのコマを 確認したか（先生が押す）。終わりの時刻を過ぎて 未確認なら 赤 */
    var doneRow = '<div class="cl-done-row">' + [{ n: 0, l: "朝 出席", end: "10:15" }].concat(CL_PERIODS).map(function (p) {
      var d = ct.done[p.n];
      return '<div class="cl-dbox' + (d ? " ok" : late(p) ? " ng" : "") + '"><b>' + esc(p.l) + "</b><br>" +
        (d ? "✓ " + esc(d.who) + " " + esc(clHM(d.at)) : (late(p) ? "<b>未確認</b><br>" : "") +
          '<button class="btn btn-sm btn-primary" data-act="cl-confirm" data-p="' + p.n + '">確認した</button>') +
        (p.n ? '<div class="small">出した ' + cnt(p.n) + " / " + names.length + "</div>" : '<div class="small">出席 ' + present + " / " + names.length + "</div>") + "</div>";
    }).join("") + "</div>";
    var table = names.length ? '<div class="cl-scroll"><table class="rtable cl-t"><thead><tr><th>名前</th><th>本人が押した</th><th>出席<br><span class="small">押して決める</span></th>' +
      CL_PERIODS.map(function (p) { return "<th>" + esc(p.l.slice(0, 1)) + "</th>"; }).join("") +
      "<th>ACTION<br><span class='small'>◎○△×</span></th><th>態度</th><th>今週の実行</th><th>△×のメモ（事実だけ）</th></tr></thead><tbody>" +
      names.map(function (n) {
        var r = recs[n], jk = clJikko(date, n);
        return "<tr><td class='nm'>" + esc(n) + "</td><td>" + (r.att ? "✋ " + esc(clHM(r.att)) : "—") + "</td>" +
          '<td><button class="btn btn-sm cl-mark m-' + esc(ct.att[n] || "none") + '" data-act="cl-mark" data-k="att" data-n="' + esc(n) + '">' + esc(ct.att[n] || "　") + "</button></td>" +
          CL_PERIODS.map(function (p) { var pr = r.per && r.per[p.n];
            return "<td>" + (pr && pr.at ? '<span class="cl-y" title="' + esc(pr.text || "") + '">✓</span>' : '<span class="cl-n">—</span>') + "</td>"; }).join("") +
          '<td><button class="btn btn-sm cl-mark" data-act="cl-mark" data-k="act" data-n="' + esc(n) + '">' + esc(ct.act[n] || "　") + "</button></td>" +
          '<td><button class="btn btn-sm cl-mark" data-act="cl-mark" data-k="tai" data-n="' + esc(n) + '">' + esc(ct.tai[n] || "　") + "</button></td>" +
          "<td class='num'>" + jk.pt + " / 20" + (jk.n < 4 ? '<br><span class="small muted">' + jk.n + "日分</span>" : "") + "</td>" +
          '<td><input class="ts-in cl-memo" data-n="' + esc(n) + '" value="' + esc(ct.memo[n] || "") + '"></td></tr>';
      }).join("") + "</tbody></table></div>"
      : '<div class="warn">生徒の名前がありません。「代表の確認」の名簿に入れると、ここに並びます。</div>';
    /* まだの人（今のコマ） */
    var cur = CL_PERIODS.filter(function (p) { return !isToday || now >= p.t.slice(0, 5); }).slice(-1)[0];
    var mada = cur ? names.filter(function (n) { return !(recs[n].per && recs[n].per[cur.n] && recs[n].per[cur.n].at) && ct.att[n] !== "欠"; }) : [];
    var week = clWeekDays(date).map(function (d) { var c = ctGet(d);
      var k = [0].concat(CL_PERIODS.map(function (p) { return p.n; })).filter(function (n) { return c.done[n]; }).length;
      return "<td" + (d === date ? ' class="cl-cur"' : "") + ">" + esc(d.slice(5)) + "<br><b>" + k + " / 7</b></td>"; }).join("");
    view.innerHTML = '<section class="lesson cl"><div class="lesson-head"><h1>毎コマの確認</h1>' +
      '<p class="muted small">コマが終わったら「確認した」を押す。<b>出席は 先生が 出／遅／欠 を押して決める</b>（生徒が押しただけでは決まらない）。<b>空欄は「やった」にしない。</b>点と記録は本人に言わない（月曜の朝礼）。</p></div>' +
      head + '<div class="cl-btns"><button class="btn" data-act="cl-allin">本人が押した人を まとめて「出」にする</button></div>' + doneRow +
      (cur && mada.length ? '<div class="warn"><b>' + esc(cur.l) + " まだ出していない人（" + mada.length + "人）</b>：" + mada.map(esc).join("、") + "</div>" : "") +
      table +
      '<h2 class="hw-h">この週、先生が確認したコマ（朝の出席＋6コマ＝7）</h2><table class="rtable"><tr>' + week + "</tr></table>" +
      '<p class="muted small">ACTION：◎5 ○4 △3 ×0 → 月〜木を足して実行20点（毎日の記録表と同じ）。態度は点にしない＝観察4項目の材料。' +
      "<br>★試作：記録は この端末の中だけ。生徒のスマホから 先生の画面に届くのは オンライン版に入れてから。</p></section>";
    var t = document.getElementById("clT");
    if (t) t.addEventListener("change", function () { setTeacherName(t.value); render(); });
    Array.prototype.forEach.call(document.querySelectorAll(".cl-memo"), function (el) {
      el.addEventListener("change", function () { var n = el.getAttribute("data-n"); ctPut(date, function (c) { c.memo[n] = el.value.slice(0, 120); }); toast("メモを保存しました"); });
    });
  }
  var CL_CYCLE = { att: ["", "出", "遅", "欠"], act: ["", "◎", "○", "△", "×"], tai: ["", "◎", "○", "△", "×"] };
  function clAct(act, el) {
    var date = CL_DATE || today();
    if (act === "cl-att") { var nm = studentName(); if (!nm) return true; clPut(today(), nm, function (r) { if (!r.att) r.att = new Date().toISOString(); }); toast("しゅっせき を おしました"); render(); return true; }
    if (act === "cl-done") {
      var p = el.getAttribute("data-p"), ta = document.querySelector('.cl-txt[data-p="' + p + '"]'), txt = ta ? ta.value.trim() : "";
      var box = document.querySelector('.ph-box[data-scope="cls"][data-no="' + clNo(today(), +p) + '"]'), hasPh = box && box.querySelector(".ph-th");
      if (!txt && !hasPh) { toast("1ぶん かくか、しゃしんを とってください"); return true; }
      clPut(today(), studentName(), function (r) { r.per = r.per || {}; r.per[p] = { text: txt.slice(0, 200), photo: !!hasPh, at: new Date().toISOString() }; });
      toast("できた！"); render(); return true;
    }
    if (act === "cl-day") {
      var d = +el.getAttribute("data-d");
      if (!d) CL_DATE = ""; else { var x = new Date((CL_DATE || today()) + "T00:00:00"); x.setDate(x.getDate() + d);
        CL_DATE = x.getFullYear() + "-" + ("0" + (x.getMonth() + 1)).slice(-2) + "-" + ("0" + x.getDate()).slice(-2); }
      render(); return true;
    }
    if (act === "cl-mark") {
      var k = el.getAttribute("data-k"), n = el.getAttribute("data-n"), cy = CL_CYCLE[k];
      ctPut(date, function (c) { var i = cy.indexOf(c[k][n] || ""); c[k][n] = cy[(i + 1) % cy.length]; });
      render(); return true;
    }
    if (act === "cl-allin") {
      var c0 = 0; ctPut(date, function (c) { clNames(date).forEach(function (n) { var r = clGet(date, n); if (r && r.att && !c.att[n]) { c.att[n] = "出"; c0++; } }); });
      toast(c0 + "人を「出」にしました"); render(); return true;
    }
    if (act === "cl-confirm") {
      if (!teacherName()) { toast("先に先生の名前を入れてください"); return true; }
      var pn = el.getAttribute("data-p");
      if (pn === "0") { var un = clNames(date).filter(function (n) { return !ctGet(date).att[n]; }); if (un.length) { toast("出席が決まっていない人がいます：" + un.join("、")); return true; } }
      ctPut(date, function (c) { c.done[pn] = { who: teacherName(), at: new Date().toISOString() }; });
      toast("確認しました"); render(); return true;
    }
    return false;
  }

  /* 先生：採点（週次ふるい・金曜）＝評価シート26と同じ形 */
  function renderTeacherGrade() {
    var r = route();
    var week = (settings().grade_week || "").match(/^\d{4}-\d{2}-\d{2}$/) ? settings().grade_week : Core.fridayOf();
    var names = gradeNames();
    headName.textContent = "先生／採点 " + week;
    var weeks = grWeeks();
    if (weeks.indexOf(week) < 0) weeks.unshift(week);
    var rows = names.map(function (n, i) {
      var rec = grGet(week, n) || { score: {}, obs: {}, note: "" };
      var sc = rec.score || {};
      var lv = Core.furuiLevel(sc), tot = Core.furuiScore(sc);
      var prev = grPrevLevel(week, n);
      var cells = Core.FURUI.KEYS.map(function (k) {
        return '<td><input class="gr-n" type="number" min="0" max="20" data-n="' + esc(n) + '" data-k="' + k + '"' +
          ' value="' + esc(sc[k] == null ? "" : sc[k]) + '"></td>';
      }).join("");
      var obs = Core.FURUI.OBS.map(function (o) {
        return '<td><select class="gr-o" data-n="' + esc(n) + '" data-k="' + o[0] + '">' +
          '<option value=""></option>' +
          Core.FURUI.MARKS.map(function (m) {
            return '<option value="' + m + '"' + ((rec.obs || {})[o[0]] === m ? " selected" : "") + ">" + m + "</option>";
          }).join("") + "</select></td>";
      }).join("");
      return "<tr" + (grStuckC(n) ? ' class="gr-stuck"' : "") + "><td class='num'>" + (i + 1) + "</td>" +
        "<td class='gr-name'>" + esc(n) + (grStuckC(n) ? '<span class="chip st-未実施">3週C</span>' : "") + "</td>" +
        cells +
        "<td class='num gr-tot'>" + (tot.filled ? tot.total : "") + "</td>" +
        "<td class='gr-lv'>" + (lv ? '<span class="lv lv-' + lv + '">' + lv + "</span>" : '<span class="muted">—</span>') + "</td>" +
        "<td class='muted'>" + (prev || "—") + "</td>" +
        obs +
        '<td><input class="gr-note" data-n="' + esc(n) + '" value="' + esc(rec.note || "") + '" placeholder="上がる方法"></td></tr>';
    }).join("");
    var done = names.filter(function (n) { return Core.furuiLevel((grGet(week, n) || {}).score || {}); });
    var cnt = { A: 0, B: 0, C: 0 };
    done.forEach(function (n) { cnt[Core.furuiLevel(grGet(week, n).score)]++; });
    var half = done.length && cnt.C > done.length / 2;
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>採点（週次ふるい）</h1>' +
      '<div class="tools"><label class="gr-week">週（金曜）<input id="grWeek" type="date" value="' + esc(week) + '"></label>' +
      '<a class="btn" href="#/teacher">先生トップ</a></div></div>' +
      (names.length
        ? '<div class="box small"><b>5つ×20点＝100点。</b>' +
          '<b>A</b>＝合計80以上 かつ 話す16以上 かつ 実行16以上／<b>B</b>＝合計60〜79／' +
          '<b>C</b>＝合計60未満、または <b>話す・実行のどちらかが10点未満</b>。' +
          '5つ全部入れるまで判定は出ません。<b>結果は金曜に本人へ言わない（月曜の朝礼で発表）。</b></div>' +
          '<div class="pf-grid hist-sum"><div class="big-card"><div class="big-k">A</div><div class="big-v">' + cnt.A + " 人</div></div>" +
          '<div class="big-card"><div class="big-k">B</div><div class="big-v">' + cnt.B + " 人</div></div>" +
          '<div class="big-card"><div class="big-k">C</div><div class="big-v">' + cnt.C + " 人</div></div>" +
          '<div class="big-card"><div class="big-k">入力できた</div><div class="big-v">' + done.length + "<small> / " + names.length + "</small></div></div></div>" +
          (half ? '<div class="warn"><b>赤信号：Cが半数を超えました。</b>生徒ではなく<b>授業のやり方</b>を見直す合図です（校長と代表で進度を確認）。</div>' : "") +
          '<div class="gr-wrap"><table class="rtable gr-tab"><thead><tr><th>#</th><th>氏名</th>' +
          Core.FURUI.KEYS.map(function (k) { return "<th>" + Core.FURUI.LABEL[k] + "<small>20</small></th>"; }).join("") +
          "<th>計</th><th>今週</th><th>先週</th>" +
          Core.FURUI.OBS.map(function (o) { return "<th>" + o[1] + "</th>"; }).join("") +
          "<th>ひとこと（上がる方法）</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
          '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="gr-save">保存する</button>' +
          (SYNC_ON ? '<button class="btn btn-xl" data-act="study-send">スプレッドシートへ送る</button>' : "") +
          '<a class="btn btn-xl" href="#/check">代表の確認</a></div>' +
          '<p class="muted small">観察4項目（◎○△×）は<b>0〜3ヶ月</b>の記録＝Day62の職種適性の再判定に使います。' +
          '言い方は「<b>今週はC</b>」。「Cの人」とは言いません。</p>'
        : '<div class="soon"><p>採点する生徒がいません。</p>' +
          '<p class="muted small"><a href="#/check">代表の確認</a>の「名簿」に生徒の名前を入れてください（1行に1人）。</p></div>') +
      "</section>";
    var wk = document.getElementById("grWeek");
    if (wk) wk.addEventListener("change", function () {
      var s2 = settings(); s2.grade_week = wk.value; writeJSON(SETTINGS_KEY, s2); render();
    });
  }

  function gradeCollect(week) {
    var box = {};
    var pick = function (n) { return box[n] || (box[n] = { week: week, student: n, score: {}, obs: {}, note: "" }); };
    Array.prototype.forEach.call(document.querySelectorAll(".gr-n"), function (el) {
      var v = String(el.value).trim();
      if (v !== "") pick(el.getAttribute("data-n")).score[el.getAttribute("data-k")] = Math.max(0, Math.min(20, parseInt(v, 10) || 0));
    });
    Array.prototype.forEach.call(document.querySelectorAll(".gr-o"), function (el) {
      if (el.value) pick(el.getAttribute("data-n")).obs[el.getAttribute("data-k")] = el.value;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".gr-note"), function (el) {
      if (String(el.value).trim()) pick(el.getAttribute("data-n")).note = el.value;
    });
    return box;
  }
  function gradeSave(week) {
    var box = gradeCollect(week), n = 0;
    Object.keys(box).forEach(function (k) { grPut(box[k]); n++; });
    toast(n ? n + " 人分を保存しました" : "まだ何も入っていません");
    if (n) render();
  }

  /* 生徒：学習履歴（新しい入力は1つも無い。やった物から自動で作る） */
  function renderStudentHistory() {
    var name = studentName();
    headName.textContent = "生徒／学習履歴";
    var rows = name ? historyOf(name) : [];
    var q = rows.reduce(function (t, r) { return t + (r.drill ? r.drill.answered : 0); }, 0);
    var ok = rows.reduce(function (t, r) { return t + (r.drill ? r.drill.correct : 0); }, 0);
    var hw = rows.filter(function (r) { return r.hw && r.hw.submitted_at; }).length;
    var pct = q ? Math.round(ok / q * 100) : 0;
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>' +
      (name ? esc(name) + " の学習履歴" : "学習履歴") + "</h1>" +
      '<div class="tools"><a class="btn" href="#/student">生徒トップ</a></div></div>' +
      (name ? "" : '<div class="warn">名前が入っていません。「宿題」の画面で名前を入れてください。</div>') +
      (rows.length
        ? '<div class="pf-grid hist-sum">' +
            '<div class="big-card"><div class="big-k">やった日</div><div class="big-v">' + rows.length + " 日</div></div>" +
            '<div class="big-card"><div class="big-k">解いた問題</div><div class="big-v">' + q + " 問</div></div>" +
            '<div class="big-card"><div class="big-k">正解</div><div class="big-v">' + ok + "<small> / " + q + "（" + pct + "%）</small></div></div>" +
            '<div class="big-card"><div class="big-k">宿題を出した</div><div class="big-v">' + hw + " 日</div></div>" +
          "</div>" +
          '<table class="rtable"><thead><tr><th>Day</th><th>問題</th><th>正解</th><th>宿題</th><th>いつ</th></tr></thead><tbody>' +
          rows.map(function (r) {
            var d = r.drill;
            return "<tr><td>" + esc(dayLabel(r.day)) + "</td>" +
              "<td class='num'>" + (d ? d.answered + " / " + d.total : "—") + "</td>" +
              "<td class='num'>" + (d ? d.correct + (d.answered ? "（" + Math.round(d.correct / d.answered * 100) + "%）" : "") : "—") + "</td>" +
              "<td>" + (r.hw ? (r.hw.submitted_at ? '<span class="chip st-完了">提出</span>' : '<span class="chip st-面接中">書きかけ</span>') : '<span class="muted">—</span>') + "</td>" +
              "<td>" + esc(jdate(r.at)) + "</td></tr>";
          }).join("") + "</tbody></table>"
        : '<div class="soon"><p>まだ記録がありません。</p>' +
          '<p class="muted small">「問題」を解くと、その日の点がここに残ります。名前を入れてから始めてください。</p></div>') +
      '<div class="start-btns"><a class="btn btn-primary btn-xl" href="#/student/drill">問題をやる</a>' +
      '<a class="btn btn-xl" href="#/student/homework">宿題</a></div>' +
      '<p class="muted small">この記録は<b>この端末の中だけ</b>にあります。先生・代表に届くようにするには送信の口が要ります。</p>' +
      "</section>";
  }

  /* 先生：提出物確認 */
  function renderTeacherInbox(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var list = hwOfDay(n);
    var d = dayData(n);
    headName.textContent = "先生／提出物確認 Day " + n;
    view.innerHTML = '<section class="lesson">' + dayNav("teacher", "inbox", n) +
      (ONLINE ? '<div class="box small"><b>オンライン版では、ここに出るのはこの端末で書かれた宿題だけです。</b>' +
        '生徒ごとに「出したか」は <a href="#/check">提出状況</a> で見られます（書いた文はサーバーに送っていません）。</div>' : "") +
      '<div class="lesson-head"><h1>Day ' + n + " の提出</h1>" +
      '<span class="chip ' + (list.length ? "st-完了" : "st-未実施") + '">' + list.length + " 人</span>" +
      '<div class="tools"><button class="btn" data-act="hw-export">提出をCSVで保存</button></div></div>' +
      '<div class="box small"><b>この日の宿題</b>　' + (HWD ? HW_TASKS.map(function (t, i) { return HW_NO[i] + " " + esc(t.ja); }).join("　") +
        "<br><span class='muted'>テストは点、録音は回数、ノートは写真の枚数が入ります（録音の声そのものは届きません）。</span>" : d.homework) + "</div>" +
      (list.length ? list.map(function (r) {
        var qs = r.questions || [];
        return '<div class="hw-card"><div class="hw-head"><b>' + esc(r.student) + "</b>" +
          (r.submitted_at ? '<span class="chip st-完了">提出 ' + esc(String(r.submitted_at).slice(0, 16).replace("T", " ")) + "</span>"
            : '<span class="chip st-面接中">書きかけ</span>') + "</div>" +
          Object.keys(r.answers || {}).sort().map(function (k) {
            var a = String(r.answers[k] || "").trim();
            return '<div class="hw-ans"><span class="hw-no">' + esc(qs[k] ? qs[k].slice(0, 1) : "・") + "</span>" +
              (a ? esc(a) : '<span class="muted">（書いていない）</span>') + "</div>";
          }).join("") + "</div>";
      }).join("")
        : '<div class="soon"><p>この日の提出はまだありません。</p><p class="muted small">生徒が「宿題」の画面で名前を入れて提出すると、ここに出ます（同じ端末の中だけ）。</p></div>') +
      '<h2 class="sec-h">声・動画の提出</h2><div id="tMedia" class="muted">読み込み中…</div>' +
      "</section>";
    bindDaySel();
    mediaAll().then(function (all) {
      var box = document.getElementById("tMedia");
      if (!box) return;
      var today2 = all.filter(function (x) { return String(x.day) === String(n); });
      if (!today2.length) { box.className = "soon"; box.innerHTML = "<p>この日の声・動画はありません。</p>"; return; }
      box.className = "rec-list";
      box.innerHTML = today2.map(function (x) {
        var url = URL.createObjectURL(x.blob);
        return '<div class="rec-item done"><div class="rec-q"><b>' + esc(x.student || "（名前なし）") + "</b>　" +
          '<span class="rec-k">' + (x.kind === "video" ? "動画" : "声") + "</span>" + esc(x.phrase) +
          '　<span class="muted small">' + mb(x.size) + "</span></div>" +
          (x.kind === "video" ? '<video src="' + url + '" controls playsinline class="rec-media"></video>'
            : '<audio src="' + url + '" controls class="rec-media"></audio>') +
          '<a class="btn btn-sm" download="' + esc((x.student || "x") + "_Day" + x.day + (x.kind === "video" ? ".webm" : ".webm")) + '" href="' + url + '">保存</a>' +
          '<button class="btn btn-sm" data-act="media-del" data-id="' + esc(x.id) + '" data-day="' + esc(n) + '">消す</button></div>';
      }).join("") + '<p class="muted small">合計 ' + mb(mediaSize(today2)) + "　／　端末に保存されています。確認したら消してください。</p>";
    });
  }

  function hwExport(day) {
    var list = hwOfDay(day);
    if (!list.length) { toast("この日の提出はありません"); return; }
    var lines = ["day,student,field,no,question,answer,submitted_at"];
    list.forEach(function (r) {
      (r.questions || []).forEach(function (q, i) {
        lines.push([r.day, r.student, r.field, q.slice(0, 1), q, (r.answers || {})[i] || "", r.submitted_at || ""].map(csvCell).join(","));
      });
    });
    var blob = new Blob(["\uFEFF" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "OUKA_宿題提出_Day" + day + "_" + today() + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* 生徒：動画（押したらすぐ見られるものを先に出す） */
  /* 桜花の自作動画（マナーと日本の文化）＝動画一覧.csv に 入れた物だけ。公式の動画より 上に 出す */
  function ownVideosSection() {
    var S = mannersData() || [], en = window.OUKA_LANG === "en", rows = "";
    S.forEach(function (x, k) { x.items.forEach(function (it, j) {
      if (it.v && ytId(it.v.ja || it.v.ne)) rows += studentRow("#/student/mannersitem/" + (k * 1000 + j), "chevron", esc(it.t), esc(x.title + " · " + it.id));
    }); });
    return rows ? '<h2 class="sec-h">' + (en ? "Our videos (Ouka)" : "桜花の動画") + '</h2><div class="cand-grid">' + rows + "</div>" : "";
  }
  /* 授業の動画（さくら先生・O1〜O10＋Day1〜128）＝ai_lesson/jugyo/ に mp4 がある物だけ出す。この Mac 版のみ（オンラインへは未公開） */
  /* 動画を見た記録＝この端末の中だけ。8割まで再生したら「見た」。早送りで飛ばした分は数えない（連続再生の位置で見る） */
  var WATCH_KEY = "ouka_watch_v1";
  function watchMap() { return readJSON(WATCH_KEY, {}); }
  function watchDone(id) { var w = watchMap()[id]; return !!(w && w.done); }
  function watchMark(id, done, pct) {
    var m = watchMap(), w = m[id] || {};
    if (done && !w.done) { w.done = new Date().toISOString(); }
    w.pct = Math.max(w.pct || 0, Math.round(pct || 0));
    m[id] = w; writeJSON(WATCH_KEY, m);
    return w;
  }
  function onVideoTime(ev) {
    var v = ev.target;
    if (!v || v.tagName !== "VIDEO" || !v.getAttribute("data-wid") || !(v.duration > 0)) return;
    var id = v.getAttribute("data-wid");
    /* 先へ飛ばしたら その点は数えない：前回の位置から2秒以内で進んだ時だけ「見た量」に足す */
    var last = parseFloat(v.getAttribute("data-last") || "0"), cur = v.currentTime, seen = parseFloat(v.getAttribute("data-seen") || "0");
    if (cur >= last && cur - last <= 2) seen += cur - last;
    v.setAttribute("data-last", String(cur)); v.setAttribute("data-seen", String(seen));
    var pct = Math.min(100, seen / v.duration * 100);
    if (ev.type === "ended" || pct >= 80) {
      if (!watchDone(id)) { watchMark(id, true, pct); var el = document.getElementById("watchMsg"); if (el) el.textContent = "✔ 見ました"; }
    }
  }
  document.addEventListener("timeupdate", onVideoTime, true);
  document.addEventListener("ended", onVideoTime, true);
  function watchProgress(n) {
    var late = [], ok = 0, have = 0;
    for (var d = 1; d <= n; d++) { have++; if (watchDone("Day" + ("00" + d).slice(-3))) ok++; else late.push(d); }
    var oDone = 0, oLate = [];
    for (var k = 1; k <= 10; k++) { if (watchDone("O" + (k < 10 ? "0" : "") + k)) oDone++; else oLate.push(k); }
    var chips = late.slice(-14).map(function (d) { return '<a class="btn btn-sm" href="#/student/media/' + d + '">Day' + d + "</a>"; }).join(" ");
    var student = studentName();
    return '<div class="box" style="border-left:6px solid ' + (late.length ? "#C8362B" : "#2e7d32") + '"><b>動画の すすみ ' + (student ? "（" + esc(student) + "）" : "") + "</b><br>" +
      "Day1〜" + n + "：見た " + ok + " ／ <b>まだ " + late.length + "本</b>" + (late.length > 14 ? "（新しい14本だけ表示）" : "") + "<br>" +
      "オリエン O1〜O10：見た " + oDone + " ／ まだ " + oLate.length + "本" +
      (chips ? '<div style="margin-top:6px">まだの日：' + chips + "</div>" : '<div class="muted small" style="margin-top:6px">今日までの動画は ぜんぶ 見ました。</div>') +
      '<p class="muted small">動画を8割まで 通して見ると「見た」になります（早送りで飛ばした分は数えません）。この端末の中だけの記録です。</p></div>';
  }
  /* O1〜O10 の切り替え。オンライン版（online.js が OUKA_VIDEO_URL を持つ）は 受け口から 期限つきURLをもらう／Mac版は 手元のファイル */
  window.oukaPickO = function (kk) {
    var v = document.getElementById("jgO"); if (!v) return;
    var file = "O" + kk + ".mp4";
    v.setAttribute("data-wid", "O" + kk); v.setAttribute("data-vid", file); v.setAttribute("data-last", "0"); v.setAttribute("data-seen", "0");
    var go = function (u) { v.src = u; var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); };
    if (window.OUKA_VIDEO_URL) window.OUKA_VIDEO_URL(file).then(go, function () { toast("動画を よみこめません。電波を たしかめて、もういちど おしてください"); });
    else go("ai_lesson/jugyo/" + file);
  };
  function jugyoVideos(n) {
    var did = "Day" + ("00" + n).slice(-3);
    function box(title, file, wid) {
      return '<div class="box"><b>' + esc(title) + '</b>　<span id="watchMsg" class="muted small">' + (watchDone(wid) ? "✔ 見ました" : "まだ") + "</span><br>" +
        '<video controls preload="none" playsinline data-wid="' + wid + '" data-vid="' + file + '" style="width:100%;max-width:720px;margin-top:6px" ' +
        'src="ai_lesson/jugyo/' + file + '" onerror="this.outerHTML=\'<span class=&quot;muted small&quot;>この動画はまだありません</span>\'"></video></div>';
    }
    var o = "";
    for (var k = 1; k <= 10; k++) {
      var kk = (k < 10 ? "0" : "") + k;
      o += '<a class="btn" onclick="oukaPickO(\'' + kk + '\')">O' + k + (watchDone("O" + kk) ? " ✔" : "") + "</a> ";
    }
    return '<h2 class="sec-h">さくら先生の授業動画</h2>' + watchProgress(n) +
      box("今日の授業（Day " + n + "）", did + ".mp4", did) +
      '<div class="box"><b>ひらがなオリエンテーション（O1〜O10）</b><div style="margin:6px 0">' + o + "</div>" +
      '<video id="jgO" controls preload="none" playsinline data-wid="O01" data-vid="O01.mp4" style="width:100%;max-width:720px" src="ai_lesson/jugyo/O01.mp4"></video></div>';
  }
  /* 桜花が作った動画（JFT形式5問 J01〜J10）＝教材一覧の「生徒用」の動画を、動画の画面にも出す */
  function madeVideos() {
    var rows = [];
    MEX.groups.forEach(function (g) { g.items.forEach(function (m) { if (m.for === "student" && /\.mp4$/i.test(m.file)) rows.push(m); }); });
    if (!rows.length) return "";
    return '<h2 class="sec-h">桜花の動画（JFT形式 5問ずつ）</h2><div class="box">' + rows.map(function (m) {
      var wid = m.file.replace(/_.*$/, "");
      return '<div style="margin-bottom:10px"><b>' + esc(m.title.replace(/^▶\s*/, "")) + "</b>　" + (watchDone(wid) ? "✔ 見ました" : '<span class="muted small">まだ</span>') +
        '<br><video controls preload="none" playsinline data-wid="' + esc(wid) + '" data-vid="' + esc(wid) + '.mp4" style="width:100%;max-width:560px;margin-top:4px" src="' + MAT_BASE + encodeURIComponent(m.file) + '"></video></div>';
    }).join("") + "</div>";
  }
  function renderStudentMedia(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    var f = currentField();
    headName.textContent = "生徒／動画 Day " + n;
    var vids = (VIDEOS.fields && VIDEOS.fields[f.code]) || [];
    var ready = vids.filter(function (v) { return v.url; });
    var ways = vids.filter(function (v) { return !v.url && !v.own; });
    var own = vids.filter(function (v) { return v.own; });
    var life = VIDEOS.life_nepali || { items: [] };
    var dayVideo = d.video && (isKensetsu() || !f.code || !/建設|現場|入場者|KY/.test(d.video.title)) ? d.video : null;

    view.innerHTML = '<section class="lesson">' + dayNav("student", "media", n) + fieldPicker() +
      '<div class="lesson-head"><h1>動画' + (f.code ? "　<small>" + esc(f.label) + "コース</small>" : "") + "</h1></div>" +
      (f.code ? "" : needField("この下の動画")) +
      jugyoVideos(n) + madeVideos() +
      (dayVideo ? '<div class="box"><b>今日（Day ' + n + "）の動画</b>　" +
        '<a target="_blank" rel="noopener" href="' + esc(dayVideo.url) + '">' + esc(dayVideo.title) + "</a></div>" : "") +
      (ready.length ? '<h2 class="sec-h">押したらすぐ見られる（' + esc(f.label) + "）</h2><div class=\"video-grid\">" + ready.map(videoCard).join("") + "</div>" : "") +
      ownVideosSection() +
      '<h2 class="sec-h">' + (window.OUKA_LANG === "en" ? "Official videos (Immigration Services Agency, MEXT)" : "公式の動画（出入国在留管理庁・文部科学省）") + "</h2>" +
      '<h2 class="sec-h">日本の生活を知る（知りたいことから探す）</h2>' +
      '<p class="muted small">ネパール語＝出入国在留管理庁の動画／日本語＝文部科学省「つながる ひろがる にほんごでのくらし」。どちらも無料です。</p>' +
      '<div class="topic-grid">' + (VIDEOS.life_topics || []).map(function (t) {
        return '<div class="topic-card"><span class="t-name">' + esc(t.topic) + "</span>" +
          '<span class="t-q">' + esc(t.q) + "</span><span class='t-btns'>" +
          (t.ne ? '<a class="btn btn-primary" target="_blank" rel="noopener" href="' + esc(t.ne.url) + '">▶ ネパール語</a>' : '<span class="muted small">ネパール語なし</span>') +
          (t.ja ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(t.ja.url) + '">▶ 日本語</a>' : "") +
          "</span></div>";
      }).join("") + "</div>" +
      '<h2 class="sec-h">日本の生活（ネパール語・1本ずつ全部）</h2>' +
      '<div class="video-grid life">' + life.items.map(function (it) {
        return videoCard({ label: it.label, url: it.url, org: life.org, lang: "ネパール語" });
      }).join("") + "</div>" +
      (ways.length ? '<h2 class="sec-h">ページから探して見るもの（行き方）</h2><div class="video-grid">' + ways.map(videoCard).join("") + "</div>" : "") +
      (own.length ? '<h2 class="sec-h">桜花でこれから作る動画</h2>' +
        '<p class="muted small">外国人むけの動画が世の中にないところです。学校で撮って、やさしい日本語とネパール語字幕を付けます。</p>' +
        '<div class="video-grid">' + own.map(videoCard).join("") + "</div>" : "") +
      /* テキスト・学習サイト（ネパール語版など。動画ではないが授業で使う） */
      (f.code
        ? '<h2 class="sec-h">' + esc(f.label) + "の教材（テキスト・学習サイト）</h2>" +
          (f.media && f.media.length ? '<div class="media-grid">' + f.media.map(mediaCard).join("") + "</div>"
            : '<div class="box">この分野の教材リンクはまだ入れていません。</div>') +
          (f.code === "kaigo" ? '<div class="start-btns"><a class="btn btn-primary btn-xl" href="#/student/kaigo">介護の学習（要点・ことば・問題）</a></div>' : "") +
          (f.code === "kensetsu" ? '<div class="start-btns"><a class="btn btn-primary btn-xl" href="#/student/kensetsu">建設の試験対策（要点・模擬試験）</a></div>' : "") +
          (f.path ? '<h2 class="sec-h">介護福祉士までの道のり（確認日 ' + esc(f.path.confirmed) + '）</h2><ol class="steps-ol">' +
            f.path.steps.map(function (x) { return "<li><b>" + esc(x.t) + "</b><br>" + esc(x.d) + "</li>"; }).join("") + "</ol>" +
            '<div class="box">' + f.path.notes.map(function (x) { return "<p class=\"small\">" + esc(x) + "</p>"; }).join("") + "</div>" +
            '<div class="media-grid">' + f.path.links.map(function (l) {
              return '<a class="btn" target="_blank" rel="noopener" href="' + esc(l.url) + '">' + esc(l.title) + "</a>"; }).join("") + "</div>" : "")
        : fieldList().map(function (x) {
            return '<h2 class="sec-h">' + esc(x.label) + "の教材（テキスト・学習サイト）</h2>" +
              (x.media.length ? '<div class="media-grid">' + x.media.map(mediaCard).join("") + "</div>" : '<div class="box">まだありません。</div>');
          }).join("")) +
      '<h2 class="sec-h">分野に関係なく使えるもの</h2><div class="media-grid">' + (FIELDS.common_media || []).map(mediaCard).join("") + "</div>" +
      '<h2 class="sec-h">動画は見るだけにしない</h2>' +
      '<ol class="steps-ol"><li>見る</li><li>シャドーイング5回</li><li>内容を確認する</li><li>作文する</li><li>ペアで話す</li><li>60秒で発表する</li><li>撮影して自分で見る</li><li>翌週もう一度</li></ol>' +
      '<div class="mat-row">' + matLink("27_動画学習シート.pdf") + '<a class="btn" href="#/student/today/' + n + '">今日の教材へ</a></div>' +
      '<p class="muted small">リンク先は外部の公式サイト（出入国在留管理庁・農林水産省・厚生労働省・建災防など）です。' +
      "リンクは先方の都合で変わることがあるので、授業で使う前に先生が1回開いて確かめてください。</p>" +
      "</section>";
    bindDaySel();
  }

  /* 生徒：問題（1問ずつ・その場で答え合わせ。記録はまだ残さない） */
  var quiz = null;
  function renderStudentDrill(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    var ids = [], srcOf = {}, hidden = 0;
    d.bank.forEach(function (b) {
      b.ids.forEach(function (id) {
        if (!LESSONS.problems[id] || ids.indexOf(id) >= 0) return;
        if (currentField().code && !isKensetsu() && !neutralCat(b.category)) { hidden++; return; }   /* 建設固有の問題は他コースでは出さない */
        ids.push(id); srcOf[id] = b.source + "／" + b.category;
      });
    });
    if (!quiz || quiz.day !== n) quiz = { day: n, ids: ids, idx: 0, picked: {} };
    if (quiz.retry) ids = quiz.ids;                  /* まちがえた問題だけ やり直している時 */
    headName.textContent = "生徒／問題 Day " + n;
    if (!ids.length) {
      view.innerHTML = '<section class="lesson">' + dayNav("student", "drill", n) + fieldPicker() +
        '<div class="soon"><p><b>' + esc(currentField().label) + "コースで使える問題が、この日はありません。</b></p>" +
        (hidden ? "<p>この日の問題 " + hidden + "問は建設の内容（工具・施工など）なので出していません。</p>" : "") +
        "<p>" + esc(currentField().label) + "の問題はこれから作ります。今日は「動画・教材」の公式テキストを使ってください。</p></div>" +
        '<div class="start-btns"><a class="btn btn-xl" href="#/student/media/' + n + '">' + esc(currentField().label) + 'の教材へ</a></div></section>';
      return bindDaySel();
    }
    if (quiz.idx >= ids.length) {
      var ok = ids.filter(function (id) { return quiz.picked[id] === LESSONS.problems[id].answer; }).length;
      var ng = ids.length - ok;
      view.innerHTML = '<section class="lesson">' + dayNav("student", "drill", n) +
        '<div class="big-card"><div class="big-k">Day ' + n + (quiz.retry ? ' まちがえた問題' : ' の問題') + '　おわり</div><div class="big-v" id="drillScore">' + ok + " / " + ids.length + "</div></div>" +
        '<div class="start-btns">' +
        (ng ? '<button class="btn btn-primary btn-xl" data-act="drill-wrong">まちがえた ' + ng + ' 問だけ もう一度</button>' : "") +
        '<button class="btn ' + (ng ? "" : "btn-primary ") + 'btn-xl" data-act="drill-again">' + (quiz.retry ? "Day の問題を はじめから" : "もう一度") + '</button>' +
        '<a class="btn btn-xl" href="#/student/today/' + n + '">今日の教材へ</a>' +
        (DREX.groups.length ? '<a class="btn btn-xl" href="#/student/more">もっと問題</a>' : "") + '</div>' +
        (studentName()
          ? '<p class="muted small">この点数は <b>' + esc(studentName()) + '</b> の学習履歴に残りました。' +
            '<a href="#/student/history">学習履歴を見る</a></p>'
          : '<div class="warn">名前が入っていないので<b>記録が残りません</b>。「宿題」の画面で名前を入れてください。</div>') +
        "</section>";
      return bindDaySel();
    }
    var id = ids[quiz.idx], p = LESSONS.problems[id], picked = quiz.picked[id];
    var choices = p.choices.map(function (c, i) {
      var cls = "choice";
      if (picked != null) cls += c === p.answer ? " ok" : (c === picked ? " ng" : " dim");
      return '<button class="' + cls + '" data-act="drill-pick" data-i="' + i + '"' + (picked != null ? " disabled" : "") + ">" + esc(c) + "</button>";
    }).join("");
    view.innerHTML = '<section class="q-screen drill">' + dayNav("student", "drill", n) +
      (DREX.groups.length ? '<p class="small drill-more"><a href="#/student/more">もっと問題（試作）→</a></p>' : "") +
      '<p class="small drill-more"><a href="#/student/kensetsu">建設の試験対策（要点・模擬試験）→</a></p>' +
      (hidden ? '<p class="muted small drill-note">建設の問題 ' + hidden + "問は" + esc(currentField().label) + "コースでは出していません。</p>" : "") +
      '<div class="q-top"><span class="q-count" id="drillCount">' + (quiz.idx + 1) + " / " + ids.length + "</span>" +
      '<span class="q-cat">' + esc(srcOf[id] || p.bank + "／" + p.category) + "</span>" +
      (p.status && p.status !== "公開" ? '<span class="q-done">問題は作成中（' + esc(p.status) + "）</span>" : "") + "</div>" +
      '<div class="q-text drill-q" id="drillQ">' + esc(p.q) + "</div>" +
      (p.hint_ne ? '<p class="muted drill-hint">' + esc(p.hint_ne) + "</p>" : "") +
      '<div class="choices">' + choices + "</div>" +
      (picked != null ? '<div class="box drill-exp" id="drillExp"><b>' + (picked === p.answer ? "正解" : "正解は「" + esc(p.answer) + "」") + "</b>　" + esc(p.explain) + "</div>" : "") +
      '<div class="q-nav"><button class="btn btn-nav" data-act="drill-prev"' + (quiz.idx === 0 ? " disabled" : "") + ">← 前へ</button><div class='q-mid'></div>" +
      '<button class="btn btn-primary btn-nav" id="drillNext" data-act="drill-next">' + (quiz.idx === ids.length - 1 ? "おわり" : "次へ →") + "</button></div>" +
      "</section>";
    bindDaySel();
  }

  /* 生徒：もっと問題（試作）＝グループを選ぶ → 問題の画面は「問題」と同じ形。記録はまだ残さない */
  function moreGroups() {
    var f = currentField().code;
    return DREX.groups.map(function (g, i) {
      var ok = g.field ? (!f || g.field === f) : (!f || f === "kensetsu" || neutralCat(g.cat));
      return { i: i + 1, g: g, ok: ok };
    });
  }
  /* 介護の学習ページ（章の要点＋語彙リスト）。中身＝data/kaigo_study.js（_tools/kaigo_q/学習ページを作る.py） */
  function renderKaigoStudy(n, sub) {
    var KS = window.OUKA_KAIGO_STUDY;
    if (!KS) return noLessons();
    var CHAP_GROUP = { c1: "介護の基本", c2: "介護の基本", c3: "介護の基本", c4: "こころとからだのしくみ", c5: "こころとからだのしくみ", c6: "こころとからだのしくみ", c7: "コミュニケーション技術", c8: "コミュニケーション技術", c9: "生活支援技術", c10: "生活支援技術", c11: "生活支援技術", c12: "生活支援技術", c13: "生活支援技術" };
    function groupLink(cid) {
      var t = "介護：" + CHAP_GROUP[cid], gi = -1;
      DREX.groups.forEach(function (g, i) { if (g.title === t) gi = i + 1; });
      return gi > 0 ? '<a class="btn btn-primary" href="#/student/more/' + gi + '">この 部の 問題を とく</a>' : "";
    }
    var note = '<div class="warn small">桜花が 学習テキスト（日本介護福祉士会／厚生労働省の補助事業）の 範囲を やさしい 日本語に まとめた 試作です。状態＝レビュー中（介護の 経験が ある 人の 確認前）。試験の 合格や 就職を 約束する ものでは ありません。</div>';
    if (sub === "plan") {
      headName.textContent = "生徒／介護／128日の計画";
      var PL = KS.plan || [];
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>介護の 128日の 計画</h1><span class="chip">試作</span></div>' + note +
        '<div class="warn small">この 計画だけで 合格は 約束できません。特定技能「介護」は 日本語（JFT か N4）と 介護技能と 介護の日本語の 3つに 合格が 必要です。</div>' +
        '<table class="kv">' + PL.map(function (p) {
          var d = p.from === p.to ? "Day" + p.from : "Day" + p.from + "〜" + p.to;
          var lnk = p.chapter ? '<a href="#/student/kaigo/' + p.chapter + '">章' + p.chapter + "</a>" : (p.kind === "vocab" ? '<a href="#/student/kaigo/0/vocab">ことば</a>' : "");
          return "<tr><td><b>" + d + "</b></td><td>" + esc(p.title) + "</td><td>" + lnk + "</td></tr>";
        }).join("") + '</table><div class="start-btns"><a class="btn" href="#/student/kaigo">← 介護の 学習</a></div></section>';
      return;
    }
    if (sub === "vocab") {
      headName.textContent = "生徒／介護／ことば";
      var cats = [], by = {};
      KS.vocab.forEach(function (v) { if (!by[v.cat]) { by[v.cat] = []; cats.push(v.cat); } by[v.cat].push(v); });
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>介護の ことば</h1><span class="chip">' + KS.vocab.length + "語</span></div>" + note +
        cats.map(function (c) {
          return '<h2 class="sec-h">' + esc(c) + "</h2><table class=\"kv\">" + by[c].map(function (v) {
            return "<tr><td><b>" + esc(v.w) + '</b></td><td class="muted">' + esc(v.r) + "</td><td>" + esc(v.m) + "</td></tr>";
          }).join("") + "</table>";
        }).join("") + '<div class="start-btns"><a class="btn" href="#/student/kaigo">← 介護の 学習</a></div></section>';
      return;
    }
    if (n) {
      var c = KS.chapters[n - 1];
      if (!c) { location.hash = "#/student/kaigo"; return; }
      headName.textContent = "生徒／介護／" + c.title;
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>' + esc(c.title) + '</h1><span class="chip">' + esc(c.part) + "</span></div>" + note +
        '<p class="muted small">もとに した ところ：学習テキスト ' + esc(c.page) + "</p>" +
        '<ol class="steps-ol">' + c.points.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ol>" +
        '<div class="start-btns">' + groupLink("c" + n) +
        (n > 1 ? '<a class="btn" href="#/student/kaigo/' + (n - 1) + '">← まえ</a>' : "") +
        (n < KS.chapters.length ? '<a class="btn" href="#/student/kaigo/' + (n + 1) + '">つぎ →</a>' : "") +
        '<a class="btn" href="#/student/kaigo">もくじ</a></div></section>';
      return;
    }
    headName.textContent = "生徒／介護の学習";
    var lastPart = "";
    view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>介護の 学習</h1><span class="chip">試作</span></div>' + note +
      '<p class="muted">読む → 問題を とく → ことばを 覚える、の 順番で 進めます。</p>' +
      '<div class="start-btns"><a class="btn btn-xl" href="#/student/kaigo/0/plan">128日の 計画</a><a class="btn btn-primary btn-xl" href="#/student/kaigo/0/vocab">介護の ことば（' + KS.vocab.length + '語）</a></div>' +
      KS.chapters.map(function (c, i) {
        var h = c.part !== lastPart ? '<h2 class="sec-h">' + esc(c.part) + "</h2>" : "";
        lastPart = c.part;
        return h + '<a class="media-card" href="#/student/kaigo/' + (i + 1) + '"><span class="media-title">' + (i + 1) + "　" + esc(c.title) +
          '</span><span class="media-meta">' + esc(c.page) + "</span></a>";
      }).join("") + '<div class="start-btns"><a class="btn" href="#/student/more">問題へ</a><a class="btn" href="#/student/media">教材リンク</a></div></section>';
  }

  /* ===== 建設の試験対策（2026-11-17）＝学習ページ＋本番形式の模擬試験（学科30問・60分・65%）。
   * 中身＝data/kensetsu_study.js。問題は 既存の問題（lessons.js＋drill_extra.js）の建設の カテゴリーから 出す＝新しく 書かない */
  var KM_SECTIONS = [
    { key: "jac", label: "JAC公式サンプル", n: 12, cats: ["JAC公式サンプル"] },
    { key: "safe", label: "安全", n: 7, cats: ["朝礼・KY", "安全施工サイクル", "ヒューマンエラー", "安全標識", "重機災害", "熱中症", "保護具", "安全作業", "災害", "死亡災害", "安全装備", "怪我", "体調", "身体", "足場", "足場工事"] },
    { key: "law", label: "法令・仕組み", n: 4, cats: ["法令", "労働安全衛生法", "労働基準法", "施工体制", "資格・講習", "制度", "雇用・能力", "キャリアアップ", "労災保険"] },
    { key: "work", label: "施工（土木・建築）", n: 6, cats: ["施工知識", "土工事", "土工用語", "基礎用語", "工種", "土木", "建築", "鉄筋工事", "鉄骨工事", "杭工事", "舗装工事", "鉄筋コンクリート用語", "設備", "電気設備用語", "納まり用語", "墨出し", "寸法"] },
    { key: "tool", label: "道具・機械・材料", n: 1, cats: ["電動工具", "手工具", "建設機械", "材料", "計測器", "工具"] },
    { key: "word", label: "専門用語", n: 0, cats: ["専門用語", "用語"] }
  ];
  var KM_KEY = "ouka_kmock_v1", KM_MIN = 60, KM_PASS = 0.65;
  var KM = null, KM_TIMER = 0;
  function kmSectionOf(p) {
    for (var i = 0; i < KM_SECTIONS.length; i++) if (KM_SECTIONS[i].cats.indexOf(p.category) >= 0) return KM_SECTIONS[i].key;
    return "";
  }
  function kmPool() {
    var by = {};
    Object.keys(LESSONS.problems).forEach(function (id) {
      var p = LESSONS.problems[id];
      if (p.image || (p.format && !/択/.test(p.format))) return;           /* 画像・4択でない問題は 入れない */
      var s = kmSectionOf(p);
      if (s) (by[s] = by[s] || []).push(id);
    });
    return by;
  }
  function kmShuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function kmStart() {
    var by = kmPool(), ids = [], rest = [];
    KM_SECTIONS.forEach(function (s) {
      var l = kmShuffle(by[s.key] || []);
      ids = ids.concat(l.slice(0, s.n)); rest = rest.concat(l.slice(s.n));
    });
    var want = KM_SECTIONS.reduce(function (t, s) { return t + s.n; }, 0);
    if (ids.length < want) ids = ids.concat(kmShuffle(rest).slice(0, want - ids.length));
    ids = kmShuffle(ids);
    KM = { ids: ids, idx: 0, picked: {}, start: Date.now(), fin: false };
  }
  function kmLeft() { return Math.max(0, KM_MIN * 60 - Math.floor((Date.now() - KM.start) / 1000)); }
  function kmFmt(sec) { var m = Math.floor(sec / 60), s = sec % 60; return m + ":" + (s < 10 ? "0" : "") + s; }
  function kmFinish() {
    if (!KM || KM.fin) return;
    KM.fin = true; KM.used = KM_MIN * 60 - kmLeft();
    var ok = KM.ids.filter(function (id) { return KM.picked[id] === LESSONS.problems[id].answer; }).length;
    var name = studentName();
    if (name) {   /* 名前が あるときだけ この端末に 残す（先生には 届かない） */
      var all = readJSON(KM_KEY, {}); var l = all[name] || [];
      l.push({ t: Date.now(), ok: ok, total: KM.ids.length, sec: KM.used });
      all[name] = l.slice(-30); writeJSON(KM_KEY, all);
    }
  }
  function jacGroup(re) {
    var gi = 0;
    DREX.groups.forEach(function (g, i) { if ((re || /JAC公式サンプル/).test(g.title)) gi = i + 1; });
    return gi;
  }
  function renderKensetsuStudy(n, sub) {
    var KS = window.OUKA_KENSETSU_STUDY;
    if (!KS || !LESSONS) return noLessons();
    var note = '<div class="warn small">桜花が 国の 試験の 範囲（国土交通省・JAC）に あわせて やさしい 日本語に まとめた 試作です。状態＝レビュー中。試験の 合格や 就職を 約束する ものでは ありません。かならず JAC の 公式テキスト・サンプル問題も 使って ください。</div>';
    if (sub !== "mock") clearInterval(KM_TIMER);
    if (sub === "mock") return renderKensetsuMock();
    var kb = null;
    KS.kubun.forEach(function (k) { if (k.code === sub) kb = k; });
    if (kb) {
      headName.textContent = "生徒／建設／" + kb.name;
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>' + esc(kb.name) + '</h1><span class="chip">JAC 公式の 教材</span></div>' + note +
        '<p class="muted">' + esc(kb.note) + "</p>" +
        '<div class="warn small">ここの PDFは JAC（建設技能人材機構）の 公式サイトに あります。下の ボタンは 公式の ファイルを ひらきます。ネパール語は まず「勉強資料」から。</div>' +
        '<h2 class="sec-h">この 区分の 教材</h2><div class="media-grid">' + KS.kubun_files.map(function (x) {
          var f = x.f.replace(/\{c\}/g, kb.code);
          return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.base + f) + '"><span class="media-title">' + esc(x.t) + '</span><span class="media-meta">' + esc(f) + "</span></a>";
        }).join("") + "</div>" +
        '<h2 class="sec-h">問題を とく（外部の 無料ドリル・非公式）</h2><div class="warn small">' + esc(KS.ext.note) + "</div>" +
        '<div class="media-grid"><a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext.drill1[kb.code]) + '"><span class="media-title">' + esc(kb.name) + ' 1号 問題ドリル（240問・解説つき）</span><span class="media-meta">zuttonihon.jp</span></a>' +
        '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext.quiz.u) + '"><span class="media-title">' + esc(KS.ext.quiz.t) + '</span><span class="media-meta">zuttonihon.jp</span></a>' +
        '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext2.base + KS.ext2.drill1[kb.code]) + '"><span class="media-title">' + esc(kb.name) + ' 1号 問題演習（スタディ ポータル）</span><span class="media-meta">sswjapanstudyportal.com</span></a></div>' +
        '<div class="warn small">' + esc(KS.ext2.note) + "</div>" +
        '<h2 class="sec-h">3つの 区分 ぜんぶ に 共通</h2><div class="media-grid">' + KS.common.map(function (x) {
          return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.base + x.f) + '"><span class="media-title">' + esc(x.t) + '</span><span class="media-meta">' + esc(x.f) + "</span></a>";
        }).join("") + "</div>" +
        '<div class="start-btns"><a class="btn btn-primary" href="#/student/kensetsu/0/mock">模擬試験</a><a class="btn" href="#/student/kensetsu">← 建設の 試験対策</a></div></section>';
      return;
    }
    if (sub === "apply") {
      headName.textContent = "生徒／建設／申込みと お金";
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>試験の 申込みと お金</h1><span class="chip">確認日 ' + esc(KS.apply.confirmed) + "</span></div>" +
        '<table class="kv">' + KS.apply.rows.map(function (r) { return "<tr><td><b>" + esc(r[0]) + "</b></td><td>" + esc(r[1]) + "</td></tr>"; }).join("") + "</table>" +
        '<div class="warn small">' + esc(KS.apply.note) + "</div>" +
        '<div class="media-grid">' + KS.apply_links.concat([KS.trial]).map(function (l) {
          return '<a class="btn" target="_blank" rel="noopener" href="' + esc(l.u) + '">' + esc(l.t) + "</a>"; }).join("") + "</div>" +
        '<div class="start-btns"><a class="btn" href="#/student/kensetsu">← 建設の 試験対策</a></div></section>';
      return;
    }
    if (n) {
      var c = KS.chapters[n - 1];
      if (!c) { location.hash = "#/student/kensetsu"; return; }
      headName.textContent = "生徒／建設／" + c.title;
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>' + esc(c.title) + '</h1><span class="chip">' + esc(c.part) + "</span></div>" + note +
        '<ol class="steps-ol">' + c.points.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ol>" +
        '<div class="start-btns">' +
        (n > 1 ? '<a class="btn" href="#/student/kensetsu/' + (n - 1) + '">← まえ</a>' : "") +
        (n < KS.chapters.length ? '<a class="btn btn-primary" href="#/student/kensetsu/' + (n + 1) + '">つぎ →</a>' : "") +
        '<a class="btn" href="#/student/kensetsu">もくじ</a><a class="btn" href="#/student/more">問題を とく</a></div></section>';
      return;
    }
    headName.textContent = "生徒／建設の試験対策";
    var lastPart = "", best = null, mine = readJSON(KM_KEY, {})[studentName()] || [];
    mine.forEach(function (r) { if (!best || r.ok > best.ok) best = r; });
    view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>建設の 試験対策</h1><span class="chip">試作</span></div>' + note +
      '<h2 class="sec-h">試験の 形（国の 公式）</h2><table class="kv">' + KS.exam.rows.map(function (r) { return "<tr><td><b>" + esc(r[0]) + "</b></td><td>" + esc(r[1]) + "</td></tr>"; }).join("") + "</table>" +
      '<p class="muted small">' + esc(KS.exam.note) + "</p>" +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="km-start">本番と 同じ 模擬試験（30問・60分）</button></div>' +
      (best ? '<p class="muted small">この 端末での ベスト：' + best.ok + " / " + best.total + "（" + mine.length + "回 うけた）</p>" : "") +
      '<p class="muted">すすめ方：①章を 読む → ②公式サンプル問題を とく → ③模擬試験で 力だめし → ④まちがえた ところの 章を もう一度 読む。</p>' +
      '<h2 class="sec-h">区分を えらぶ（JAC 公式の 教材・ネパール語あり）</h2><div class="media-grid">' + KS.kubun.map(function (k) {
        return '<a class="media-card" href="#/student/kensetsu/0/' + k.code + '"><span class="media-title">' + esc(k.name) + '</span><span class="media-meta">' + esc(k.note) + "</span></a>";
      }).join("") + "</div>" +
      '<h2 class="sec-h">重機（建設機械）の 運転・施工は 別の 試験</h2><div class="warn small">' + esc(KS.other[0].note) + "</div>" +
      '<div class="media-grid"><a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.other[0].u) + '"><span class="media-title">' + esc(KS.other[0].t) + '</span><span class="media-meta">jemca.jp</span></a></div>' +
      '<h2 class="sec-h">もっと 問題を とく（外部の 無料ドリル・非公式）</h2><div class="warn small">' + esc(KS.ext.note) + "</div>" +
      '<div class="media-grid">' + KS.kubun.map(function (k) {
        return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext.drill1[k.code]) + '"><span class="media-title">' + esc(k.name) + ' 1号 ドリル（240問）</span><span class="media-meta">zuttonihon.jp</span></a>';
      }).join("") + '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext.quiz.u) + '"><span class="media-title">' + esc(KS.ext.quiz.t) + '</span><span class="media-meta">zuttonihon.jp</span></a></div>' +
      '<h2 class="sec-h">もっと 問題を とく その2（' + esc(KS.ext2.name) + '）</h2><div class="warn small">' + esc(KS.ext2.note) + "</div>" +
      '<div class="media-grid">' + KS.kubun.map(function (k) {
        return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext2.base + KS.ext2.drill1[k.code]) + '"><span class="media-title">' + esc(k.name) + ' 1号 問題演習</span><span class="media-meta">sswjapanstudyportal.com</span></a>';
      }).join("") + KS.ext2.pages.map(function (x) {
        return '<a class="media-card" target="_blank" rel="noopener" href="' + esc(KS.ext2.base + x.p) + '"><span class="media-title">' + esc(x.t) + '</span><span class="media-meta">sswjapanstudyportal.com</span></a>';
      }).join("") + "</div>" +
      '<div class="start-btns">' + (jacGroup(/やさしい 第1集/) ? '<a class="btn btn-primary btn-xl" href="#/student/more/' + jacGroup(/やさしい 第1集/) + '">まず これ：やさしい 20問（第1集）</a>' : "") + (jacGroup(/やさしい 第2集/) ? '<a class="btn btn-xl" href="#/student/more/' + jacGroup(/やさしい 第2集/) + '">つぎ：やさしい 20問（第2集・法令）</a>' : "") + (jacGroup() ? '<a class="btn btn-primary btn-xl" href="#/student/more/' + jacGroup() + '">公式サンプル問題（学科）を とく</a>' : "") +
      '<a class="btn btn-xl" href="#/student/kensetsu/0/apply">申込み・お金・日程</a></div>' +
      KS.chapters.map(function (c, i) {
        var h = c.part !== lastPart ? '<h2 class="sec-h">' + esc(c.part) + "</h2>" : "";
        lastPart = c.part;
        return h + '<a class="media-card" href="#/student/kensetsu/' + (i + 1) + '"><span class="media-title">' + (i + 1) + "　" + esc(c.title) +
          '</span><span class="media-meta">' + c.points.length + "こ</span></a>";
      }).join("") +
      '<h2 class="sec-h">公式の 教材（JAC）</h2><div class="media-grid">' + KS.links.map(function (l) {
        return '<a class="btn" target="_blank" rel="noopener" href="' + esc(l.u) + '">' + esc(l.t) + "</a>"; }).join("") + "</div>" +
      '<div class="start-btns"><a class="btn" href="#/student/more">問題（カテゴリーべつ）</a><a class="btn" href="#/student/media">動画・教材リンク</a></div></section>';
  }
  function renderKensetsuMock() {
    headName.textContent = "生徒／建設／模擬試験";
    if (!KM) {
      view.innerHTML = '<section class="lesson"><div class="lesson-head"><h1>模擬試験（学科）</h1></div>' +
        '<ul class="steps-ol"><li>30問・60分・4つから 1つ えらぶ。</li><li>本番と 同じで、とちゅうでは 答え合わせを しない。答えは あとで 変えられる。</li>' +
        '<li>20問（約65%）以上で「合格の 目安」。おわったら 分野べつの 点と 解説が 出る。</li>' +
        '<li>これは 練習です。本番の 合格を 約束する ものでは ありません。</li></ul>' +
        '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="km-start">はじめる</button><a class="btn" href="#/student/kensetsu">もくじ</a></div></section>';
      return;
    }
    if (!KM.fin && kmLeft() <= 0) kmFinish();
    var ids = KM.ids;
    if (KM.fin) {
      clearInterval(KM_TIMER);
      var ok = ids.filter(function (id) { return KM.picked[id] === LESSONS.problems[id].answer; }).length;
      var need = Math.ceil(ids.length * KM_PASS), pass = ok >= need;
      var rows = KM_SECTIONS.map(function (s) {
        var l = ids.filter(function (id) { return kmSectionOf(LESSONS.problems[id]) === s.key; });
        if (!l.length) return "";
        var g = l.filter(function (id) { return KM.picked[id] === LESSONS.problems[id].answer; }).length, pc = Math.round(g * 100 / l.length);
        return "<tr><td><b>" + esc(s.label) + "</b></td><td>" + g + " / " + l.length + "</td><td>" + pc + "%" + (pc < 65 ? "　← ここを もう一度 勉強" : "") + "</td></tr>";
      }).join("");
      var wrong = ids.filter(function (id) { return KM.picked[id] !== LESSONS.problems[id].answer; });
      view.innerHTML = '<section class="lesson"><div class="big-card"><div class="big-k">模擬試験　おわり（' + kmFmt(KM.used) + ' で 終了）</div><div class="big-v">' + ok + " / " + ids.length + "</div></div>" +
        '<div class="' + (pass ? "box" : "warn") + '"><b>' + (pass ? "合格の 目安に 届きました（" + need + "問以上）" : "あと " + (need - ok) + " 問で 合格の 目安（" + need + "問）") + "</b>　これは 練習の 点です。本番の 合格を 約束する ものでは ありません。</div>" +
        '<h2 class="sec-h">分野べつ</h2><table class="kv">' + rows + "</table>" +
        (wrong.length ? '<h2 class="sec-h">まちがえた 問題（' + wrong.length + "問）</h2>" + wrong.map(function (id) {
          var p = LESSONS.problems[id], mine = KM.picked[id];
          return '<div class="box"><b>' + esc(p.q) + "</b><br>" + (mine ? "あなた：" + esc(mine) : "あなた：（答えなし）") + "<br><b>正解：" + esc(p.answer) + "</b><br>" + esc(p.explain || "") + "</div>";
        }).join("") : '<div class="box">ぜんぶ 正解！</div>') +
        '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="km-again">もう一回（べつの 問題）</button><a class="btn btn-xl" href="#/student/kensetsu">もくじ</a></div></section>';
      return;
    }
    var i = KM.idx, id = ids[i], p = LESSONS.problems[id], picked = KM.picked[id];
    var choices = p.choices.map(function (c, k) {
      return '<button class="choice' + (picked === c ? " ok" : "") + '" data-act="km-pick" data-i="' + k + '">' + esc(c) + "</button>";
    }).join("");
    var grid = ids.map(function (x, k) {
      return '<button class="btn btn-sm' + (k === i ? " btn-primary" : "") + '" data-act="km-go" data-i="' + k + '">' + (k + 1) + (KM.picked[x] != null ? "●" : "") + "</button>";
    }).join(" ");
    var answered = ids.filter(function (x) { return KM.picked[x] != null; }).length;
    view.innerHTML = '<section class="q-screen drill"><div class="q-top"><span class="q-count">' + (i + 1) + " / " + ids.length + '</span><span class="q-cat" id="kmTimer">のこり ' + kmFmt(kmLeft()) + "</span></div>" +
      '<div class="q-text drill-q">' + esc(p.q) + "</div>" +
      (p.hint_ne ? '<p class="muted drill-hint">' + esc(p.hint_ne) + "</p>" : "") +
      '<div class="choices">' + choices + "</div>" +
      '<div class="q-nav"><button class="btn btn-nav" data-act="km-prev"' + (i === 0 ? " disabled" : "") + ">← 前へ</button><div class='q-mid'></div>" +
      '<button class="btn btn-primary btn-nav" data-act="km-next"' + (i === ids.length - 1 ? " disabled" : "") + ">次へ →</button></div>" +
      '<p class="small" style="margin-top:12px">' + grid + "</p>" +
      '<div class="start-btns"><button class="btn btn-xl" data-act="km-end">' + (answered < ids.length ? "答えて いない 問題が " + (ids.length - answered) + " こ ありますが 終わる" : "答え合わせ（終わる）") + "</button></div></section>";
    clearInterval(KM_TIMER);
    KM_TIMER = setInterval(function () {
      var e = document.getElementById("kmTimer");
      if (!e || !KM || KM.fin) { clearInterval(KM_TIMER); return; }
      var l = kmLeft(); e.textContent = "のこり " + kmFmt(l);
      if (l <= 0) { clearInterval(KM_TIMER); kmFinish(); render(); }
    }, 1000);
  }
  function kmAct(act, el) {
    if (act === "km-start" || act === "km-again") { kmStart(); go("#/student/kensetsu/0/mock"); render(); return true; }
    if (!KM) return false;
    var i = parseInt(el.getAttribute("data-i"), 10);
    if (act === "km-pick") { KM.picked[KM.ids[KM.idx]] = LESSONS.problems[KM.ids[KM.idx]].choices[i]; render(); return true; }
    if (act === "km-next") { KM.idx = Math.min(KM.ids.length - 1, KM.idx + 1); render(); return true; }
    if (act === "km-prev") { KM.idx = Math.max(0, KM.idx - 1); render(); return true; }
    if (act === "km-go") { KM.idx = i; render(); return true; }
    if (act === "km-end") {
      var left = KM.ids.filter(function (x) { return KM.picked[x] == null; }).length;
      if (left && !window.confirm("答えて いない 問題が " + left + " こ あります。終わりますか？")) return true;
      kmFinish(); render(); return true;
    }
    return false;
  }

  function renderStudentMore(n) {
    if (!LESSONS || !DREX.groups.length) return noLessons();
    var all = moreGroups();
    if (!n) {
      headName.textContent = "生徒／もっと問題";
      var show = all.filter(function (x) { return x.ok; }), hide = all.length - show.length;
      var total = show.reduce(function (t, x) { return t + x.g.ids.length; }, 0);
      view.innerHTML = '<section class="lesson">' + fieldPicker() +
        '<div class="lesson-head"><h1>もっと問題</h1><span class="chip">試作・' + total + "問</span></div>" +
        '<p class="muted">128日の授業で まだ使っていない問題です。やりたい グループを えらんでください。</p>' +
        '<div class="warn small">試作なので、点数は まだ 学習履歴に残りません。問題は すべて「レビュー中」です。</div>' +
        '<div class="media-grid">' + show.map(function (x) {
          return '<a class="media-card" href="#/student/more/' + x.i + '"><span class="media-title">' + esc(x.g.title) +
            '</span><span class="media-meta">' + x.g.ids.length + "問</span></a>";
        }).join("") + "</div>" +
        (hide ? '<p class="muted small">建設の内容（工具・施工など）や ほかの分野の グループ ' + hide + "こは、" + esc(currentField().label) + "コースでは 出していません。</p>" : "") +
        '<div class="start-btns"><a class="btn btn-xl" href="#/student/drill">Day の問題へ</a></div></section>';
      return;
    }
    var x = all[n - 1];
    if (!x || !x.ok) { location.hash = "#/student/more"; return; }
    var key = "more" + n;
    if (!quiz || quiz.day !== key) quiz = { day: key, extra: true, ids: x.g.ids.slice(), idx: 0, picked: {} };
    var ids = quiz.ids, back = '<div class="start-btns"><a class="btn" href="#/student/more">← グループを えらぶ</a></div>';
    headName.textContent = "生徒／もっと問題／" + x.g.title;
    if (quiz.idx >= ids.length) {
      var ok = ids.filter(function (id) { return quiz.picked[id] === LESSONS.problems[id].answer; }).length;
      view.innerHTML = '<section class="lesson"><div class="big-card"><div class="big-k">' + esc(x.g.title) + '　おわり</div><div class="big-v" id="drillScore">' + ok + " / " + ids.length + "</div></div>" +
        '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="drill-again">もう一度</button>' +
        '<a class="btn btn-xl" href="#/student/more">ほかの グループ</a></div></section>';
      return;
    }
    var id = ids[quiz.idx], p = LESSONS.problems[id], picked = quiz.picked[id];
    var choices = p.choices.map(function (c, i) {
      var cls = "choice";
      if (picked != null) cls += c === p.answer ? " ok" : (c === picked ? " ng" : " dim");
      return '<button class="' + cls + '" data-act="drill-pick" data-i="' + i + '"' + (picked != null ? " disabled" : "") + ">" + esc(c) + "</button>";
    }).join("");
    view.innerHTML = '<section class="q-screen drill">' + back +
      '<div class="q-top"><span class="q-count" id="drillCount">' + (quiz.idx + 1) + " / " + ids.length + "</span>" +
      '<span class="q-cat">' + esc(x.g.title + "／" + p.category) + "</span>" +
      (p.status && p.status !== "公開" ? '<span class="q-done">問題は作成中（' + esc(p.status) + "）</span>" : "") + "</div>" +
      '<div class="q-text drill-q" id="drillQ">' + esc(p.q) + "</div>" +
      (p.hint_ne ? '<p class="muted drill-hint">' + esc(p.hint_ne) + "</p>" : "") +
      '<div class="choices">' + choices + "</div>" +
      (picked != null ? '<div class="box drill-exp" id="drillExp"><b>' + (picked === p.answer ? "正解" : "正解は「" + esc(p.answer) + "」") + "</b>　" + esc(p.explain) + "</div>" : "") +
      '<div class="q-nav"><button class="btn btn-nav" data-act="drill-prev"' + (quiz.idx === 0 ? " disabled" : "") + ">← 前へ</button><div class='q-mid'></div>" +
      '<button class="btn btn-primary btn-nav" id="drillNext" data-act="drill-next">' + (quiz.idx === ids.length - 1 ? "おわり" : "次へ →") + "</button></div>" +
      "</section>";
  }

  /* 生徒：緊急のとき（番号・言うこと・場面ごとの動き方） */
  /* ことば帳（2026-12-22 代表）＝日常・仕事・病院・コンビニ・市役所・行政・入管の ことばと、は・が・を。文字なしで 聞いて 言う練習。部品＝data/kotoba_ui.js */
  function renderKotoba() {
    headName.textContent = "ことば帳";
    if (!window.OUKA_KOTOBA || !window.OUKA_KOTOBA_UI) return noLessons();
    view.innerHTML = '<section class="lesson"><div id="ktRoot"></div></section>';
    window.OUKA_KOTOBA_UI.mount(document.getElementById("ktRoot"), { lang: "ne", toast: toast });
  }
  function renderEmergency() {
    if (!EMG) return noLessons();
    var EN = window.OUKA_LANG === "en" ? (window.OUKA_EMERGENCY_EN || {}) : null;
    var L = function (x) { return EN && EN[x] ? EN[x] : x; };
    headName.textContent = L("緊急のとき");
    view.innerHTML = '<section class="lesson emg">' +
      '<div class="lesson-head"><h1>' + esc(L("緊急のとき")) + '</h1><span class="chip st-完了">' + esc(L("全国共通・24時間・無料（110／119）")) + "</span></div>" +
      (EN ? '<div class="warn"><p><b>' + esc(EN["いのちが危ないときは、日本語が下手でも電話してよい。"]) + "</b></p><p>Say \u300ctasukete kudasai\u300d (\u201cplease help\u201d), then give your location. Do not hang up \u2014 wait on the line.</p></div>"
          : '<div class="warn"><b>いのちが危ないときは、日本語が下手でも電話してよい。</b>「たすけてください」と言って、<b>場所</b>を言う。切らないで待つ。</div>') +
      '<div class="emg-grid">' + EMG.numbers.map(function (n) {
        return '<div class="emg-card ' + esc(n.color) + '">' +
          '<div class="emg-no">' + esc(n.no) + "</div>" +
          '<div class="emg-name">' + esc(L(n.name)) + "</div>" +
          '<div class="emg-k">' + esc(L("こんな時")) + '</div><ul>' + n.when.map(function (w) { return "<li>" + esc(L(w)) + "</li>"; }).join("") + "</ul>" +
          '<div class="emg-k">' + esc(L("電話で言うこと")) + '</div><ol>' + n.say.map(function (w) { return "<li>" + esc(L(w)) + "</li>"; }).join("") + "</ol>" +
          '<p class="emg-note">' + esc(L(n.note)) + "</p>" +
          '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + esc(n.url) + '">' + esc(L("出典：")) + esc(L(n.src)) + "</a></div>";
      }).join("") + "</div>" +
      '<h2 class="sec-h">' + esc(L("こんな時どうする（順番）")) + "</h2>" +
      '<table class="rtable emg-tab"><thead><tr><th>' + esc(L("こんな時")) + "</th><th>" + esc(L("すること（順番）")) + "</th><th>" + esc(L("電話")) + "</th></tr></thead><tbody>" +
      EMG.cases.map(function (c) {
        return "<tr><td><b>" + esc(L(c.case)) + "</b></td><td>" +
          c.steps.map(function (x, i) { return (i + 1) + "．" + esc(L(x)); }).join("<br>") + "</td><td class='num'>" + esc(c.call || "—") + "</td></tr>";
      }).join("") + "</tbody></table>" +
      '<h2 class="sec-h">' + esc(L("電話の前に、書いておく")) + "</h2>" +
      '<ol class="steps-ol">' + EMG.before.map(function (b) { return "<li>" + esc(L(b)) + "</li>"; }).join("") + "</ol>" +
      '<h2 class="sec-h">' + esc(L("読む・見る")) + '</h2><div class="media-grid">' +
      EMG.materials.map(function (m) { return mediaCard({ title: L(m.title), url: m.url, org: L(m.org), lang: L(m.lang), type: L(/youtube/.test(m.url) ? "動画" : "資料") }); }).join("") +
      "</div>" +
      (EN ? '<p class="muted small">These numbers were checked on the official sites on ' + esc(EMG.updated) + ". Your teacher will check them again before class. Phone numbers of your company, school and support organisation are not on this page — write them on paper and keep it with you.</p>"
          : '<p class="muted small">番号は ' + esc(EMG.updated) + " に公式サイトで確認したものです。授業で使う前に先生がもう一度確かめてください。" +
          "会社・学校・支援機関の電話番号は、この画面には入っていません。紙に書いて持たせてください。</p>") +
      "</section>";
  }

  function bindDaySel() {
    var sel = document.getElementById("daySel");
    if (sel) sel.addEventListener("change", function () {
      go("#/" + sel.getAttribute("data-role") + "/" + sel.getAttribute("data-item") + "/" + sel.value);
    });
  }

  /* ---------- 先生の報告（2026-10-02 代表「先生が生徒・カリキュラム・直す所を報告できるように。Claudeが見て直すか、代表に聞くか決める」） ----------
   * 先生は 種類を選んで・書いて・「送る」を押すだけ。日本語・नेपाली・English どれで書いてもいい。
   * 届く先＝「OUKA_会話面接結果」の「先生の報告」タブ。Claude が読んで「報告の仕分け」タブに 判断と返事を書く。
   * ★この画面で先生が見られるのは自分の報告と、それへの返事だけ。 */
  var RP_KEY = "ouka_report_v1";
  var RP_KINDS = [
    { k: "student", ja: "生徒について", ne: "विद्यार्थीबारे", ex: "例：SITA さんは 録音が できない（スマホが こわれている）" },
    { k: "curriculum", ja: "授業・カリキュラム", ne: "कक्षा・पाठ्यक्रम", ex: "例：Day 12 は 時間が たりない。ゲームが むずかしい" },
    { k: "fix", ja: "直してほしい所", ne: "सच्याउनुपर्ने", ex: "例：Day 8 の ネパール語の 意味が ちがう／アプリの ボタンが 動かない" },
    { k: "other", ja: "その他", ne: "अन्य", ex: "" }
  ];
  var RP_STATE = { "受け取った": "うけとりました", "直した": "なおしました", "代表の返事待ち": "代表に きいています", "終わり": "おわり" };
  var RP_FORM = { kind: "", day: "", student: "", where: "", text: "", urgent: false };
  var RP_REMOTE = null;   /* 受け口から読んだ 仕分け（返事） */
  function rpAll() { return readJSON(RP_KEY, []); }
  function rpPut(list) { return writeJSON(RP_KEY, list); }
  function rpKindLabel(k) { var x = RP_KINDS.filter(function (y) { return y.k === k; })[0]; return x ? x.ja : k; }

  function renderTeacherReport() {
    var name = teacherName();
    headName.textContent = "先生／報告を送る";
    var mine = rpAll().filter(function (r) { return r.who === name; }).sort(function (a, b) { return b.no - a.no; });
    var tri = {};
    (RP_REMOTE || []).forEach(function (t) { tri[t["報告ID"]] = t; });
    var kind = RP_KINDS.filter(function (x) { return x.k === RP_FORM.kind; })[0];
    view.innerHTML = '<section class="lesson hw2 rp">' +
      '<div class="lesson-head"><h1>報告を送る <small>／ <span class="ne">रिपोर्ट पठाउने</span></small></h1></div>' +
      '<p class="muted">生徒のこと・授業のこと・直してほしい所を 書いて 送ってください。日本語・नेपाली・English どれでも いいです。' +
        "<br>送った報告は Claude が読んで、<b>直す／代表に きく／ようすを見る</b> を決めます。返事は この下に 出ます。</p>" +
      '<div class="hw-name"><label>先生の なまえ<input id="rpName" value="' + esc(name) + '" placeholder="例：MADHU" autocomplete="off"></label></div>' +
      (name ? "" : '<div class="warn">さいしょに 先生の なまえを 入れてください</div>') +
      '<h2 class="hw-h">① なにについて？ ／ <span class="ne">केबारे？</span></h2><div class="rp-kinds">' +
        RP_KINDS.map(function (x) {
          return '<button class="btn btn-xl' + (x.k === RP_FORM.kind ? " btn-primary" : "") + '" data-act="rp-kind" data-k="' + x.k + '">' +
            esc(x.ja) + '<span class="ne">' + esc(x.ne) + "</span></button>";
        }).join("") + "</div>" +
      (kind ? '<h2 class="hw-h">② くわしく ／ <span class="ne">विवरण</span></h2>' +
        '<div class="rp-row"><label>Day（わかれば）<input id="rpDay" inputmode="numeric" value="' + esc(RP_FORM.day) + '" placeholder="12"></label>' +
          (kind.k === "student" ? '<label>生徒の なまえ<input id="rpStudent" value="' + esc(RP_FORM.student) + '" placeholder="SITA RAI"></label>' : "") +
          '<label>どこ（画面・教材・ページ）<input id="rpWhere" value="' + esc(RP_FORM.where) + '" placeholder="宿題 ③ ／ 教材 24 ／ 先生の勉強 UNIT 3"></label></div>' +
        '<textarea id="rpText" rows="6" placeholder="' + esc(kind.ex || "書いてください") + '">' + esc(RP_FORM.text) + "</textarea>" +
        '<label class="rp-urgent"><input type="checkbox" id="rpUrgent"' + (RP_FORM.urgent ? " checked" : "") + "> いそぎ（今日・明日の 授業に かかわる）</label>" +
        '<button class="btn btn-primary btn-xl hw-wide" data-act="rp-send"' + (name ? "" : " disabled") + ">送る ／ <span class='ne'>पठाउने</span></button>"
        : "") +
      '<h2 class="hw-h">送った 報告 ／ <span class="ne">पठाएका रिपोर्ट</span></h2>' +
      (mine.length ? mine.map(function (r) {
        var t = tri[r.id];
        var st = t ? (RP_STATE[t["状態"]] || t["状態"]) : (r.sent_at ? "とどきました（まだ 読んでいません）" : (ONLINE || SYNC_ON ? "まだ 送れていません（つながったら 送ります）" : "この たんまつに あります"));
        return '<div class="rp-item' + (r.urgent ? " is-urgent" : "") + '"><div class="rp-head"><b>' + esc(rpKindLabel(r.kind)) + "</b>" +
          (r.day ? "　Day " + esc(r.day) : "") + (r.student ? "　" + esc(r.student) : "") +
          '<span class="muted small">' + esc(jdate(r.saved_at)) + "</span></div>" +
          '<div class="rp-text">' + esc(r.text) + "</div>" +
          '<div class="rp-st">' + esc(st) + "</div>" +
          (t && t["先生への返事"] ? '<div class="rp-reply"><b>返事</b>　' + esc(t["先生への返事"]) + "</div>" : "") + "</div>";
      }).join("") : '<div class="soon"><p>まだ ありません。</p></div>') +
      (SYNC_ON && !ONLINE && mine.some(function (r) { return !r.sent_at; }) ? '<button class="btn hw-wide" data-act="rp-resend">まだの 報告を もう一度 送る</button>' : "") +
      "</section>";
    var nm = document.getElementById("rpName");
    if (nm) nm.addEventListener("change", function () { setTeacherName(nm.value); render(); });
    ["rpDay", "rpStudent", "rpWhere", "rpText"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("input", function () { RP_FORM[{ rpDay: "day", rpStudent: "student", rpWhere: "where", rpText: "text" }[id]] = el.value; });
    });
    var ug = document.getElementById("rpUrgent");
    if (ug) ug.addEventListener("change", function () { RP_FORM.urgent = ug.checked; });
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);
    rpLoadReplies();
  }

  function rpSend() {
    var name = teacherName();
    if (!name) { toast("先に 先生の なまえを 入れてください"); return; }
    var text = String(RP_FORM.text || "").trim();
    if (!RP_FORM.kind) { toast("なにについてか えらんでください"); return; }
    if (!text) { toast("内容を 書いてください"); return; }
    var now = Date.now();
    var day = parseInt(String(RP_FORM.day).replace(/[^\d]/g, ""), 10);
    var rec = { id: "R-" + now + "-" + Math.random().toString(36).slice(2, 6), no: now, who: name, kind: RP_FORM.kind,
      day: day >= 1 && day <= 1010 ? day : "", student: RP_FORM.kind === "student" ? String(RP_FORM.student || "").trim().slice(0, 80) : "",
      where: String(RP_FORM.where || "").trim().slice(0, 200), text: text.slice(0, 4000), urgent: !!RP_FORM.urgent,
      saved_at: new Date(now).toISOString(), sent_at: "" };
    var list = rpAll(); list.push(rec);
    if (!rpPut(list)) return;
    RP_FORM = { kind: "", day: "", student: "", where: "", text: "", urgent: false };
    toast("送りました ／ पठाइयो");
    if (SYNC_ON && !ONLINE) rpSendLocal(); else render();
  }

  /* ローカル版（学校のMac）＝その場で スプレッドシートへ送る。オンライン版は自動送信（online.js）が送る */
  function rpSendLocal() {
    var todo = rpAll().filter(function (r) { return !r.sent_at; });
    if (!todo.length) { render(); return; }
    fetch(CONFIG.sync_url, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "study", records: todo.map(rpRecord) })
    }).then(function (res) { return res.json(); }).then(function (out) {
      if (!out || !out.ok) throw new Error((out && out.error) || "応答なし");
      var ids = {}; todo.forEach(function (r) { ids[r.id] = 1; });
      var stamp = new Date().toISOString();
      rpPut(rpAll().map(function (r) { if (ids[r.id]) r.sent_at = stamp; return r; }));
      render();
    }).catch(function (err) {
      toast("まだ 送れていません（" + err.message + "）。この たんまつに 残っています");
      render();
    });
  }
  function rpRecord(r) {
    return { type: "report", who: r.who, no: r.no, id: r.id, kind: r.kind, day: r.day, student: r.student,
      where: r.where, text: r.text, urgent: !!r.urgent, saved_at: r.saved_at };
  }
  /* 返事を読む（オンライン＝自分の分だけ届く／ローカル＝合言葉で読み、自分の分だけ出す） */
  var RP_LOADING = false;
  function rpLoadReplies() {
    if (RP_LOADING || RP_REMOTE) return;
    var p = null;
    if (ONLINE && ONLINE.api) p = ONLINE.api("report_list", {});
    else if (SYNC_ON) p = fetch(CONFIG.sync_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "report_list" }) }).then(function (r) { return r.json(); });
    if (!p) return;
    RP_LOADING = true;
    p.then(function (res) {
      RP_LOADING = false;
      if (!res || !res.ok) return;
      RP_REMOTE = res.triage || [];
      /* 受け口に届いている報告は「とどいた」にする（オンライン版の自動送信の分） */
      var got = {}; (res.reports || []).forEach(function (r) { got[r["報告ID"]] = 1; });
      var changedAny = false;
      var list = rpAll().map(function (r) { if (got[r.id] && !r.sent_at) { r.sent_at = new Date().toISOString(); changedAny = true; } return r; });
      if (changedAny) rpPut(list);
      if (route().item === "report") render();
    }, function () { RP_LOADING = false; });
  }

  /* ---------- AIの授業（試作・2026-10-02） ----------
   * 代表：「AI先生は ネパール語・英語・日本語を話す フランクな人に。最初から（あ の書き順・バランス）。教えた順に日本語を増やす」
   * 中身＝data/ai_lesson.js（正本＝_tools/AI授業.py）。授業＝場面（scenes）×段取り（beats）。この画面は上から順に進めるだけ。
   *   say＝AIが話す／stroke＝書き順を1本ずつ見せる／trace＝指でなぞる／record＝言って録音／word＝ことば／pick＝聞いて選ぶ
   * ★「言った」かどうか＝録音中の声の大きさを この端末で測る（声が聞こえないと進めない）。何と言ったか・正しいかは 先生が録音を聞く。
   * ★録音は この端末の中だけ（送らない）。声は 日本語 Kyoko／英語 Rishi／ネパール語 Lekha（ヒンディー語の声・仮）。 */
  var AIL_JA = window.OUKA_AI_LESSON || (LESSONS && LESSONS.ai_lesson) || null;
  var AIL = AIL_JA;
  var AIC = null;   /* いま やっている 回（O1〜O10）。AIL.lessons の 1つ */
  function aiLessonById(id) { var l = (AIL && AIL.lessons) || []; for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return l[0] || null; }
  var AI_KEY = "ouka_ai_lesson_v1";
  var AIS = null, AI_AUDIO = null, AI_MODE = "ja";
  /* 2026-10-04 さくら先生の ネパール語（試作）＝同じ画面を 向きだけ逆にして使う（説明＝日本語、学ぶ＝ネパール語）。
   * 中身＝data/ai_nepali.js（正本＝_tools/AIネパール語.py）。画面の文言は データの ui で上書き（無ければ 下の 日本語の授業のまま） */
  var AI_UI = { next: "अर्को ▶ Next", again: "🔊 फेरि सुन ／ Again", rec: "🎙️ भन र रेकर्ड ／ Say it", stop: "■ रोक ／ Stop",
    novoice: "आवाज सुनिएन। ठूलो स्वरमा फेरि भन। ／ I couldn't hear you. Say it louder.", pause: "⏸ रोक ／ Pause", play: "▶ चलाऊ ／ Play",
    quit: "बन्द गर（पछि जारी राख्न सकिन्छ） ／ Close", done: " सकियो！", said: "भनेको（आवाज सुनिएको）", test: "परीक्षा",
    next_lesson: "अर्को पाठ ", list: "पाठको सूची ／ All lessons", norec: "यो फोनमा रेकर्ड हुँदैन ／ Recording is not available on this device",
    mic: "माइक अनुमति दिनुहोस् ／ Please allow the microphone", back: "#/student", homework: true };
  function aiT(k) {
    if (k === "back" && AI_MODE === "ne" && route().hub === "nepali") return "#/nepali/home";   /* ネパール語を学ぶ人は 先生の画面へ 戻さない */
    var u = AIL && AIL.ui; return u && u[k] != null ? u[k] : AI_UI[k];
  }
  function aiUse(mode) {
    if (AI_MODE !== mode) { aiStop(); AIS = null; AIC = null; }
    AI_MODE = mode;
    AIL = mode === "ne" ? window.OUKA_AI_NEPALI || null : AIL_JA;
    /* 2026-10-14 代表「授業も 書き順から 始めて」＝ネパール語は 文字の回（M1〜）を 先に 並べる（中身は 変えない・並びだけ） */
    if (mode === "ne" && AIL && AIL.lessons && !AIL._mFirst) {
      AIL.lessons = AIL.lessons.filter(function (l) { return /^M/.test(l.id); }).concat(AIL.lessons.filter(function (l) { return !/^M/.test(l.id); }));
      AIL._mFirst = true;
      /* 2026-10-14 代表「言う（シャンティ先生の声 1回）→ 書く → 書き順 → また 言う → 書く」＝文字の回の 1字ごとの 並び（中身は 同じ・並びだけ） */
      AIL.lessons.forEach(function (l) {
        if (!/^M/.test(l.id)) return;
        l.scenes.forEach(function (sc) {
          var out = [], bs = sc.beats;
          for (var i = 0; i < bs.length; i++) {
            var w = bs[i], st = bs[i + 1], tr = bs[i + 2];
            if (w.t === "nword" && st && st.t === "stroke" && tr && tr.t === "trace") { out.push(w, tr, st, w, tr); i += 2; }
            else out.push(w);
          }
          sc.beats = out;
        });
      });
    }
    AI_KEY = mode === "ne" ? "ouka_ai_nepali_v1" : "ouka_ai_lesson_v1";
  }
  /* ネパール語版の 回をえらぶ画面（日本語の授業の一覧とは 別に持つ＝あちらの文言を 変えない） */
  function aiStartUi() {
    var u = AIL.ui, next = null;
    var rows = AIL.lessons.map(function (l) {
      var sv = aiSaved(l.id), st = sv && sv.done ? "done" : sv && sv.scene > 0 ? "mid" : "";
      if (!next && st !== "done") next = l;
      return '<div class="ai-les' + (st ? " is-" + st : "") + '"><div class="ai-les-t"><b>' + esc(l.id) + "</b> " + esc(l.title.replace(l.id + " ", "")) +
        '<span class="muted small">' + esc(l.title_ne || "") + "</span></div>" +
        (st === "mid" ? '<button class="btn btn-primary" data-act="ai-resume" data-l="' + esc(l.id) + '">' + esc(u.resume) + "</button>" : "") +
        '<button class="btn' + (st ? "" : " btn-primary") + '" data-act="ai-start" data-l="' + esc(l.id) + '">' + esc(st === "done" ? u.again_done : st === "mid" ? "↺ 最初から" : u.start) + "</button></div>";
    }).join("");
    view.innerHTML = '<section class="lesson hw2 ai">' + (route().hub === "nepali" ? '<div class="nh-top"><a class="btn btn-sm" href="#/nepali/home">← ホーム</a></div>' : "") +
      '<div class="ai-start"><div class="ai-em">🧑‍🏫</div>' +
      "<h1>" + esc(AIL.teacher.name) + "</h1>" + '<p class="ai-goal"><b>' + esc(u.title) + "</b><br>" + u.goal + "</p>" +
      '<button class="btn hw-wide ai-mute-sw' + (aiMute() ? " is-on" : "") + '" data-act="ai-mute">' + (aiMute() ? "🔇 音なしモード：オン（押すと 音あり）" : "🔈 音なしモードに する（電車の中など）") + "</button>" +
      (next ? '<button class="btn btn-primary btn-xl hw-wide" data-act="ai-start" data-l="' + esc(next.id) + '">' + esc(next.id) + esc(u.start_next) + "</button>" : "") +
      '<a class="btn hw-wide" href="' + nqHome() + '">❓ 質問と答え（わからない所を 先生に きく）</a>' +
      '<div class="ai-les-list">' + rows + "</div>" +
      '<button class="btn hw-wide ai-reset" data-act="ai-reset">↺ 進み具合を ぜんぶ リセット（この端末）</button>' +
      '<p class="muted small">' + esc(u.note) + "</p></div></section>";
  }
  /* 2026-10-08 試作：音なしモード（要望「電車の中でも イヤホンなしで」）。ネパール語版だけ。
   * 声を流さず、字を読む時間だけ待って 進む。録音の場面は「心の中で 言って 次へ」にする（声は出せない前提）。
   * 記録の「言えた回数」には 数えない（言っていないので）。 */
  function aiMute() { return AI_MODE === "ne" && readJSON("ouka_ai_mute", false) === true; }
  var AI_LANG_MARK = { ne: "नेपाली", en: "English", ja: "日本語", jb: "日本語 B" };
  function aiAudioEl() { if (!AI_AUDIO) { AI_AUDIO = new Audio(); AI_AUDIO.preload = "auto"; } return AI_AUDIO; }
  /* 声の並び（[[lang,text],…]）を 順に話す。話している所は 画面で 光る */
  function aiPlay(seg, then) {
    seg = seg || [];
    var my = (AIS.playId = (AIS.playId || 0) + 1), i = 0;
    AIS.speaking = true; AIS.segAt = 0;
    var step = function () {
      if (!AIS || AIS.playId !== my) return;
      if (i >= seg.length) { AIS.speaking = false; AIS.segAt = -1; aiRefresh(); if (then) then(); return; }
      AIS.segAt = i; aiMark();
      var s = seg[i++], f = AIL.audio[s[0] + "|" + s[1]], a = aiAudioEl();
      if (readJSON("ouka_ai_fast", false)) { setTimeout(step, 20); return; }
      if (aiMute()) { setTimeout(step, Math.min(2600, 700 + String(s[1]).length * 70)); return; }   /* 音なし＝読む時間だけ 待つ */   /* 自動テストの時だけ 声を飛ばす（声のファイルは テストが別に確かめる） */
      if (!f) { if (s[0] === "ja") hwSpeak(s[1]); setTimeout(step, 900); return; }
      a.onended = step; a.onerror = function () { setTimeout(step, 300); };
      a.src = AIL.audio_base + f;
      var p = a.play(); if (p && p.catch) p.catch(function () { setTimeout(step, 300); });
    };
    step();
  }
  function aiMark() {
    Array.prototype.forEach.call(document.querySelectorAll(".ai-seg"), function (el, k) { el.classList.toggle("is-now", k === AIS.segAt); });
  }
  function aiRefresh() {
    if (!AIS || AIS.speaking) return;
    Array.prototype.forEach.call(document.querySelectorAll("[data-wait]"), function (b) { b.disabled = false; b.removeAttribute("data-wait"); });
    var f = document.querySelector(".ai-face.is-talk"); if (f) f.classList.remove("is-talk");
    aiMark();
  }
  function aiStopMine() {
    if (AIS && AIS.mineA) { try { AIS.mineA.pause(); } catch (e) { /* もう止まっている */ } AIS.mineA = null; }
    Array.prototype.forEach.call(document.querySelectorAll(".hw-take audio"), function (x) { try { x.pause(); } catch (e) { /* もう止まっている */ } });
  }
  document.addEventListener("play", function (e) {
    if (e.target && e.target.closest && e.target.closest(".hw-take") && AIS && AIS.mineA) { try { AIS.mineA.pause(); } catch (x) { /* もう止まっている */ } }
  }, true);
  function aiStop() {
    aiStopMine();
    if (AIS) AIS.playId = (AIS.playId || 0) + 1;
    if (AI_AUDIO) { try { AI_AUDIO.pause(); } catch (e) { /* もう止まっている */ } }
    if (AIS && AIS.mr && AIS.mr.state === "recording") { try { AIS.mr.stop(); } catch (e) { /* もう止まっている */ } }
  }
  function aiKey(id) { return (studentName() || "（なまえなし）") + "|" + (id || (AIC ? AIC.id : "")); }
  function aiSaved(id) { return readJSON(AI_KEY, {})[aiKey(id)] || null; }
  function aiSave() {
    var all = readJSON(AI_KEY, {});
    all[aiKey()] = { student: studentName() || "", lesson: AIC.id, scene: AIS.si, done: !!AIS.finished, recs: AIS.recs,
      traced: AIS.traced, test: AIS.test, total: AIS.testTotal, saved_at: new Date().toISOString() };
    writeJSON(AI_KEY, all);
  }
  function aiBeat() { var sc = AIC.scenes[AIS.si]; return sc && sc.beats[AIS.bi]; }
  /* 2026-11-10 代表「上から見た設計図。話すたびに そこに丸がついて、これが鳥居です」＝神社・お寺を 上から見た図。話している場所に 赤い丸 */
var AI_MAPS = {
  jinja: { img: "img/culture/map_jinja.jpg", vb: [540, 722], parts: [   /* 2026-11-10 写真風の 図（AIで 作成）＋ 名前と 丸を 重ねる */
    { id: "honden", ja: "ほんでん", at: [[270, 62]], r: 44, lab: [270, 14, "middle"] },
    { id: "haiden", ja: "はいでん", at: [[270, 195]], r: 70, lab: [270, 120, "middle"] },
    { id: "saisen", ja: "さいせんばこ", at: [[270, 281]], r: 30, lab: [345, 276, "start"] },
    { id: "komainu", ja: "こまいぬ", at: [[218, 406], [322, 406]], r: 38, lab: [150, 360, "middle"] },
    { id: "temizu", ja: "てみずや", at: [[112, 410]], r: 52, lab: [112, 480, "middle"] },
    { id: "sando", ja: "さんどう", at: [[270, 500]], r: 58, lab: [330, 520, "start"] },
    { id: "torii", ja: "とりい", at: [[270, 622]], r: 62, lab: [345, 665, "start"] }
  ] },
  tera: { img: "img/culture/map_tera.jpg", vb: [540, 720], parts: [
    { id: "hondo", ja: "ほんどう", at: [[270, 110]], r: 95, lab: [270, 24, "middle"] },
    { id: "saisen", ja: "さいせんばこ", at: [[272, 197]], r: 30, lab: [340, 212, "start"] },
    { id: "koro", ja: "こうろ", at: [[430, 310]], r: 52, lab: [430, 392, "middle"] },
    { id: "temizu", ja: "てみずや", at: [[88, 292]], r: 62, lab: [88, 385, "middle"] },
    { id: "sando", ja: "さんどう", at: [[270, 350]], r: 60, lab: [270, 452, "middle"] },
    { id: "sanmon", ja: "さんもん", at: [[270, 560]], r: 100, lab: [270, 690, "middle"] }
  ] }
};
function aiMapSvg(id, hl) {
  var m = AI_MAPS[id]; if (!m) return "";
  if (m.img) {
    var q = '<svg class="ai-map" viewBox="0 0 ' + m.vb[0] + " " + m.vb[1] + '" role="img"><image href="' + m.img + '" width="' + m.vb[0] + '" height="' + m.vb[1] + '"/>';
    m.parts.forEach(function (p) {
      q += '<text class="ai-map-lab' + (hl === p.id ? " on" : "") + '" x="' + p.lab[0] + '" y="' + p.lab[1] + '" text-anchor="' + p.lab[2] + '">' + p.ja + "</text>";
      if (hl === p.id) p.at.forEach(function (c) { q += '<circle class="ai-map-ring" cx="' + c[0] + '" cy="' + c[1] + '" r="' + p.r + '"/>'; });
    });
    return q + "</svg>";
  }
  var o = '<svg class="ai-map" viewBox="0 0 300 380" role="img"><rect width="300" height="380" rx="12" fill="#DDE8C8"/>';
  m.parts.forEach(function (p) {
    o += '<g opacity="' + (hl && hl !== p.id ? ".7" : "1") + '">' + p.svg + '<text x="' + p.lab[0] + '" y="' + p.lab[1] + '" text-anchor="' + p.lab[2] +
      '" font-size="12" font-weight="700" fill="' + (p.lab[3] || "#233") + '">' + p.ja + "</text></g>";
  });
  o += '<text x="150" y="368" text-anchor="middle" font-size="12" fill="#233">⬆ いりぐち（したから すすむ）</text>';
  m.parts.forEach(function (p) {
    if (hl === p.id) o += '<circle class="ai-map-ring" cx="' + p.at[0] + '" cy="' + p.at[1] + '" r="' + (p.id === "komainu" ? 62 : p.id === "sando" ? 34 : 26) + '"/>';
  });
  return o + "</svg>";
}

function aiSegHtml(seg, en) {
    return '<div class="ai-segs">' + (seg || []).map(function (s, k) {
      return '<div class="ai-seg ai-' + s[0] + (k === AIS.segAt ? " is-now" : "") + '"><span class="ai-lang">' + AI_LANG_MARK[s[0]] + "</span>" + esc(s[1]) + "</div>";
    }).join("") + (en ? '<div class="ai-en">' + esc(en) + "</div>" : "") + "</div>";   /* 英語＝画面に小さく（声にしない） */
  }
  /* 書き順の図（KanjiVG の 109×109）。upto＝何本目まで濃く出すか、num＝番号を出すか */
  function aiKanaSvg(b, upto, cls) {
    /* 2026-10-12 本物の字（b.glyph）の上を 1画ずつ なぞっていく（先生が パーツを 押して 決めた 書き順） */
    return '<svg class="ai-kana ' + (b.glyph ? "is-glyph " : "") + (cls || "") + '" viewBox="0 0 109 109">' +
      (b.glyph ? '<path class="glyph" d="' + b.glyph + '"/>' : "") +
      b.paths.map(function (d, k) {
        return '<path d="' + d + '" class="' + (k < upto ? "on" : "off") + (k === upto - 1 ? " now" : "") + '" data-k="' + k + '"/>';
      }).join("") +
      b.nums.map(function (n) { return '<text x="' + n[0] + '" y="' + n[1] + '" class="' + (n[2] <= upto ? "on" : "") + '">' + n[2] + "</text>"; }).join("") + "</svg>";
  }

  /* ---------- ネパール語を学ぶ人の ホーム（2026-10-14 代表「ホームから 授業・クイズ・書き順・なぞる・じぶんで・質問・意見を えらべる形に。
   *   勉強するやつは勉強、クイズを楽しみたいやつはクイズ」）
   * ★中身は 作らない＝AIの授業データ（data/ai_nepali.js の 各回の nword／pick／stroke／trace）を 取り出して 並べるだけ。
   * ★AIの授業（話しながら）は 今までどおり #/nepali/learn。ここは 自分のペースで・とばせる 練習。 */
  var NH = { quiz: null, w: 0, k: 0, at: 0, z: 0 };
  function nhAll(t) {
    var out = [], seen = {};
    if (!AIL) return out;
    AIL.lessons.forEach(function (l) {
      (l.scenes || []).forEach(function (s) {
        (s.beats || []).forEach(function (b) {
          if (b.t !== t) return;
          var key = t === "pick" ? b.play[0][1] + "|" + b.answer : (b.ne || b.char);
          if (seen[key]) return; seen[key] = 1;
          out.push({ b: b, l: l.id });
        });
      });
    });
    return out;
  }
  function nhSay(ne) {
    var f = AIL && AIL.audio["ne|" + ne];
    if (!f || aiMute()) return;
    var a = aiAudioEl(); a.onended = a.onerror = null; a.src = AIL.audio_base + f; var p = a.play(); if (p && p.catch) p.catch(function () {});
  }
  function nhTop(title) {
    return '<div class="nh-top"><a class="btn btn-sm" href="#/nepali/home">← ホーム</a><b>' + title + "</b></div>";
  }
  function nhBind(sel, fn) { Array.prototype.forEach.call(view.querySelectorAll(sel), function (el) { el.addEventListener("click", function () { fn(el); }); }); }
  function renderNepaliHome() {
    aiUse("ne");
    headName.textContent = "さくら先生の ネパール語";
    if (!AIL) { view.innerHTML = '<section class="start"><div class="soon"><p>授業の データを 読みこみ中です…</p></div></section>'; return; }
    var done = AIL.lessons.filter(function (l) { var s = aiSaved(l.id); return s && s.done; }).length;
    var card = function (icon, title, sub, href, act) {
      var inner = '<span class="cand-name"><span class="nh-ic">' + icon + '</span>' + title + '<span class="nh-sub">' + sub + "</span></span>";
      return act ? '<button class="cand nh-row" data-act="' + act + '">' + inner + "</button>" : '<a class="cand nh-row" href="' + href + '">' + inner + "</a>";
    };
    view.innerHTML = '<section class="lesson hw2 beg nh">' +
      '<div class="beg-hello">🙏 ナマステ' + (studentName() ? '<span class="beg-name">' + esc(studentName()) + "</span>" : "") + "</div>" +
      '<p class="muted">すきな ものから どうぞ。授業は さくら先生が 話しながら 教えます。ほかは 自分の ペースで、とばしても OK。</p>' +
      '<div class="cand-grid">' +
        card("🧑‍🏫", "さくら先生の 授業", "話しながら 教える（" + done + " / " + AIL.lessons.length + " 回 おわり）", "#/nepali/learn") +
        card("📁", "練習", "ことばカード・クイズ・書き順・指でなぞる", "#/nepali/practice") +
        nhFolders().map(function (f, i) { return card(f.icon, f.name, f.sub + (f.sub ? "・" : "") + f.n + "パック", "#/nepali/folder/" + i); }).join("") +
        card("📁", "先生に 聞く・意見", "質問と答え・意見を送る", "#/nepali/ask") +
        (ONLINE && ONLINE.can.check ? card("📁", "学ぶ人の 確認", "代表・校長だけ", "#/nepali/check") : "") +
      "</div>" +
      '<button class="btn hw-wide ai-mute-sw' + (aiMute() ? " is-on" : "") + '" data-act="ai-mute">' + (aiMute() ? "🔇 音なしモード：オン（押すと 音あり）" : "🔈 音なしモードに する（電車の中など）") + "</button>" +
      "</section>";
  }
  /* コンテンツ置き場（ネパール語学習/コンテンツ/）から 来た ことばの パック。中身が入った フォルダだけ ホームに出る */
  function nhPacks() { return (AIL && AIL.packs) || []; }
  function nhFolders() {
    var by = [], ix = {};
    nhPacks().forEach(function (p) {
      if (!(p.folder in ix)) { ix[p.folder] = by.length; by.push({ name: p.folder, icon: p.icon || "📁", sub: p.sub || "", n: 0 }); }
      by[ix[p.folder]].n++;
    });
    return by;
  }
  function renderNepaliPackFolder(i) {
    aiUse("ne");
    var f = nhFolders()[i];
    if (!f) { location.replace("#/nepali/home"); return; }
    headName.textContent = f.name;
    var rows = nhPacks().map(function (p, k) { return p.folder === f.name ? '<a class="cand nh-row" href="#/nepali/pack/' + k + '"><span class="cand-name"><span class="nh-ic">🃏</span>' +
      esc(p.title) + '<span class="nh-sub">' + p.words.length + " ことば</span></span></a>" : ""; }).join("");
    view.innerHTML = '<section class="lesson nh">' + nhTop(esc(f.icon) + " " + esc(f.name)) + '<div class="cand-grid">' + rows + "</div></section>";
  }
  var NHP = { k: -1, w: 0 };
  function renderNepaliPack(k) {
    aiUse("ne");
    var p = nhPacks()[k];
    if (!p) { location.replace("#/nepali/home"); return; }
    if (NHP.k !== k) { NHP.k = k; NHP.w = 0; }
    NHP.w = (NHP.w + p.words.length) % p.words.length;
    var b = p.words[NHP.w];
    headName.textContent = p.title;
    view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("🃏 " + esc(p.title)) +
      '<div class="hw-cnt">' + (NHP.w + 1) + " / " + p.words.length + " ・ " + esc(p.folder) + "</div>" +
      '<div class="ai-big ai-dev">' + esc(b.ne) + '</div><div class="ai-kana-read">' + esc(b.kana) + " <small>" + esc(b.roma) + "</small></div>" +
      '<button class="btn hw-wide" data-nh="mean">👀 いみを 見る</button><div class="nh-mean" hidden>' + esc(b.ja) + "</div>" +
      '<div class="ai-ctl"><button class="btn" data-nh="prev">‹ まえ</button><button class="btn btn-primary" data-nh="next">つぎ ›</button></div>' +
      '<button class="btn hw-wide" data-nh="rand">🔀 ランダムに とぶ</button>' +
      '<p class="muted small">声は じゅんび中です（ことばは 草案・マドゥ先生の確認前）。</p></section>';
    nhBind('[data-nh="mean"]', function () { view.querySelector(".nh-mean").hidden = false; });
    nhBind('[data-nh="prev"]', function () { NHP.w--; renderNepaliPack(k); });
    nhBind('[data-nh="next"]', function () { NHP.w++; renderNepaliPack(k); });
    nhBind('[data-nh="rand"]', function () { NHP.w = Math.floor(Math.random() * p.words.length); renderNepaliPack(k); });
    nhSay(b.ne);
  }
  /* 絵カード（2026-12-22）＝絵（文字なし）＋ネパール語＋日本語。ネパール語は草案（マドゥ先生の確認前）。絵は ウルドゥー語アプリと 共通 */
  var NEC = { cat: "", quiz: false };
  function renderNepaliEcard(student) {
    if (student !== undefined) NEC.student = !!student; student = NEC.student;
    if (!student) aiUse("ne");
    var top = function (t) { return student ? '<div class="nh-top"><a class="btn btn-sm" href="#/student/start">← ホーム</a><b>' + t + "</b></div>" : nhTop(t); };
    headName.textContent = "絵カード";
    var all = window.OUKA_ECARD || [];
    if (!all.length) { view.innerHTML = '<section class="lesson nh">' + top("🖼 絵カード") + '<p class="muted">まだ 中身が ありません。</p></section>'; return; }
    var cats = []; all.forEach(function (c) { if (cats.indexOf(c.cat) < 0) cats.push(c.cat); });
    var list = all.filter(function (c) { return !NEC.cat || c.cat === NEC.cat; });
    var btn = function (v, t) { return '<button class="btn btn-sm' + (NEC.cat === v ? " btn-primary" : "") + '" data-ec="' + esc(v) + '">' + esc(t) + "</button>"; };
    view.innerHTML = '<section class="lesson nh">' + top("🖼 絵カード") +
      '<p class="muted small">' + (student ? "絵を 見て 日本語を 言ってみよう。押すと 答えが 出ます。" : "絵を 見て ネパール語を 言ってみよう。押すと 答えが 出ます。（ネパール語は 草案＝先生の 確認前）") + "</p>" +
      '<div class="nh-chars">' + btn("", "ぜんぶ") + cats.map(function (c) { return btn(c, c); }).join("") + "</div>" +
      '<label class="muted small"><input type="checkbox" id="necQuiz"' + (NEC.quiz ? " checked" : "") + '> 答えを かくす（クイズ）</label>' +
      '<div class="cand-grid">' + list.map(function (c, i) {
        return '<button class="cand nh-row nec" data-i="' + i + '"><img src="' + esc(c.img) + '" alt="" style="width:96px;height:96px;object-fit:contain">' +
          '<span class="cand-name nec-ans" style="' + (NEC.quiz ? "visibility:hidden" : "") + '"><b>' + (student ? rb(c.k || c.y) : esc(c.ne)) + '</b><span class="nh-sub">' + (student ? (c.k && c.y !== c.k ? esc(c.y) + " ／ " : "") + esc(c.ne) + " ／ " + esc(c.en) : esc(c.k || c.y) + (c.k && c.y !== c.k ? "（" + esc(c.y) + "）" : "") + " ／ " + esc(c.en)) + "</span></span></button>";
      }).join("") + "</div></section>";
    nhBind("[data-ec]", function (el) { NEC.cat = el.getAttribute("data-ec"); renderNepaliEcard(NEC.student); });
    var q = document.getElementById("necQuiz"); if (q) q.addEventListener("change", function () { NEC.quiz = q.checked; renderNepaliEcard(NEC.student); });
    nhBind(".nec", function (el) { var s = el.querySelector(".nec-ans"); s.style.visibility = s.style.visibility === "hidden" ? "visible" : "hidden"; });
  }
  /* ネパール語ホームの「フォルダ」＝押すと 中の項目が 一覧で出る（日本語の「生徒・学習」と同じ形） */
  function renderNepaliFolder(which) {
    aiUse("ne");
    var F = {
      practice: { title: "練習", items: [["🃏", "ことばカード", "自分で・とばせる", "#/nepali/words"], ["❓", "クイズ", "聞いて えらぶ", "#/nepali/quiz"],
        ["🖼", "絵カード", "絵を 見て ことばを おぼえる", "#/nepali/ecard"], ["✏️", "書き順", "1画ずつ 見る", "#/nepali/kaki"], ["👆", "指で なぞる", "書いて おぼえる", "#/nepali/nazoru"]] },
      ask: { title: "先生に 聞く・意見", items: [["💬", "質問と答え", "わからない所を きく", "#/nepali/qa"], ["🙋", "意見を 送る", "わかった・わかりにくい", "", "fb-open"]] }
    }[which];
    headName.textContent = F.title;
    view.innerHTML = '<section class="lesson nh">' + nhTop("📁 " + F.title) + '<div class="cand-grid">' + F.items.map(function (x) {
      var inner = '<span class="cand-name"><span class="nh-ic">' + x[0] + '</span>' + x[1] + '<span class="nh-sub">' + x[2] + "</span></span>";
      return x[4] ? '<button class="cand nh-row" data-act="' + x[4] + '">' + inner + "</button>" : '<a class="cand nh-row" href="' + x[3] + '">' + inner + "</a>";
    }).join("") + "</div></section>";
  }
  /* ネパール語を学ぶ人の確認（代表・校長だけ）＝誰が どの回まで やったか。サーバーが check 権限のない人には返さない */
  function renderNepaliCheck() {
    headName.textContent = "学ぶ人の確認";
    if (!ONLINE || !ONLINE.can.check) { view.innerHTML = nhTop("学ぶ人の確認") + '<div class="warn">この画面は 代表・校長だけが 見られます。</div>'; return; }
    view.innerHTML = '<section class="lesson nh">' + nhTop("👀 学ぶ人の確認") + '<p class="muted">読み込み中…</p></section>';
    ONLINE.api("learn_list", {}).then(function (res) {
      if (route().name === "hub" && route().item !== "check") return;
      if (!res || !res.ok) throw new Error((res && res.error) || "応答なし");
      var by = {};
      (res.nepali || []).forEach(function (r) {
        var nm = r["学ぶ人"]; if (!nm) return;
        var x = by[nm] || (by[nm] = { name: nm, done: [], going: [], rec: 0, traced: 0, best: "", last: "" });
        var no = Number(r["回"]) || 0, lbl = "N" + no;
        if (r["状態"] === "終わり") x.done.push(lbl); else x.going.push(lbl);
        x.rec += Number(r["声"]) || 0; x.traced += Number(r["なぞり"]) || 0;
        if (Number(r["全問"]) && (!x.bt || Number(r["テスト"]) / Number(r["全問"]) > x.bt)) { x.bt = Number(r["テスト"]) / Number(r["全問"]); x.best = r["テスト"] + " / " + r["全問"]; }
        if (String(r["記録日時"]) > x.last) x.last = String(r["記録日時"]);
      });
      var rows = Object.keys(by).sort().map(function (k) { return by[k]; });
      var body = rows.length ? rows.map(function (x) {
        return "<tr><td><b>" + esc(x.name) + "</b></td><td>" + (x.done.length ? esc(x.done.join(", ")) : '<span class="muted">まだ0</span>') + "</td>" +
          "<td>" + esc(x.going.join(", ") || "—") + "</td><td class='num'>" + x.traced + "</td><td class='num'>" + x.rec + "</td>" +
          "<td>" + esc(x.best || "—") + "</td><td>" + (x.last ? esc(jdate(x.last)) : "—") + "</td></tr>";
      }).join("") : '<tr><td colspan="7" class="muted">まだ記録がありません。</td></tr>';
      view.innerHTML = '<section class="lesson nh">' + nhTop("👀 学ぶ人の確認") +
        '<div class="box">授業の回ごとの記録です（学ぶ人が授業を進めると自動で届きます）。N＝ことばの回。</div>' +
        '<table class="rtable"><thead><tr><th>学ぶ人</th><th>終わった回</th><th>とちゅう</th><th>なぞり</th><th>声</th><th>テスト（最高）</th><th>最後</th></tr></thead><tbody>' +
        body + "</tbody></table>" +
        '<a class="btn btn-primary hw-wide" href="#/nepali/qa">💬 質問に答える</a></section>';
    }).catch(function (err) {
      view.innerHTML = '<section class="lesson nh">' + nhTop("学ぶ人の確認") + '<div class="warn">読めませんでした（' + esc(err.message) + "）。電波を確かめて、もう一度開いてください。</div></section>";
    });
  }
  function renderNepaliWords() {
    aiUse("ne"); headName.textContent = "ことばカード";
    var all = nhAll("nword"); if (!all.length) { view.innerHTML = nhTop("ことばカード") + '<p class="muted">まだ ありません。</p>'; return; }
    NH.w = (NH.w + all.length) % all.length;
    var b = all[NH.w].b;
    view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("🃏 ことばカード") +
      '<div class="hw-cnt">' + (NH.w + 1) + " / " + all.length + " ・ " + esc(all[NH.w].l) + "</div>" +
      '<div class="ai-big ai-dev">' + esc(b.ne) + '</div><div class="ai-kana-read">' + esc(b.kana) + " <small>" + esc(b.roma || "") + "</small></div>" +
      '<button class="btn hw-wide" data-nh="mean">👀 いみを 見る</button><div class="nh-mean" hidden>' + esc(b.ja) + "</div>" +
      '<button class="btn hw-wide" data-nh="say">🔊 きく</button>' +
      '<div class="ai-ctl"><button class="btn" data-nh="prev">‹ まえ</button><button class="btn btn-primary" data-nh="next">つぎ ›</button></div>' +
      '<button class="btn hw-wide" data-nh="rand">🔀 ランダムに とぶ</button></section>';
    nhBind('[data-nh="mean"]', function () { view.querySelector(".nh-mean").hidden = false; });
    nhBind('[data-nh="say"]', function () { nhSay(b.ne); });
    nhBind('[data-nh="prev"]', function () { NH.w--; renderNepaliWords(); });
    nhBind('[data-nh="next"]', function () { NH.w++; renderNepaliWords(); });
    nhBind('[data-nh="rand"]', function () { NH.w = Math.floor(Math.random() * all.length); renderNepaliWords(); });
    nhSay(b.ne);
  }
  function renderNepaliQuiz() {
    aiUse("ne"); headName.textContent = "クイズ";
    var all = nhAll("pick");
    if (!NH.quiz) {
      var pool = all.slice().sort(function () { return Math.random() - 0.5; }).slice(0, 10);
      NH.quiz = { qs: pool, i: 0, ok: 0, picked: null };
    }
    var Q = NH.quiz;
    if (Q.i >= Q.qs.length) {
      view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("❓ クイズ") + '<div class="ai-big">' + Q.ok + " / " + Q.qs.length + "</div>" +
        '<p class="ai-goal">' + (Q.ok === Q.qs.length ? "ぜんぶ 正解！" : "おつかれさま！") + "</p>" +
        '<button class="btn btn-primary btn-xl hw-wide" data-nh="again">もう 1回（10問）</button></section>';
      nhBind('[data-nh="again"]', function () { NH.quiz = null; renderNepaliQuiz(); });
      return;
    }
    var q = Q.qs[Q.i].b, ne = q.play[0][1];
    view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("❓ クイズ") +
      '<div class="hw-cnt">' + (Q.i + 1) + " / " + Q.qs.length + " ・ 正解 " + Q.ok + "</div>" +
      '<div class="ai-big ai-dev">' + esc(ne) + '</div><div class="ai-kana-read">' + esc(q.kana || "") + "</div>" +
      '<button class="btn hw-wide" data-nh="say">🔊 もう一度 きく</button>' +
      '<div class="nh-choices">' + q.choices.map(function (c) {
        var cls = Q.picked == null ? "" : c === q.answer ? " is-ok" : c === Q.picked ? " is-ng" : "";
        return '<button class="btn btn-xl hw-wide nh-ch' + cls + '" data-c="' + esc(c) + '"' + (Q.picked != null ? " disabled" : "") + ">" + esc(c) + "</button>";
      }).join("") + "</div>" +
      (Q.picked != null ? '<p class="ai-goal">' + (Q.picked === q.answer ? "⭕ 正解！" : "❌ 正解は「" + esc(q.answer) + "」") + "</p>" +
        '<button class="btn btn-primary btn-xl hw-wide" data-nh="next">つぎ ▶</button>' : '<button class="btn hw-wide" data-nh="skip">とばす ▶</button>') +
      "</section>";
    nhBind(".nh-ch", function (el) { Q.picked = el.getAttribute("data-c"); if (Q.picked === q.answer) Q.ok++; renderNepaliQuiz(); });
    nhBind('[data-nh="say"]', function () { nhSay(ne); });
    nhBind('[data-nh="next"],[data-nh="skip"]', function () { Q.i++; Q.picked = null; renderNepaliQuiz(); });
    if (Q.picked == null && String(ne).length > 3) nhSay(ne);   /* 字の問題は 答える前に 声を流さない（2026-11-06 テスター） */
    else if (Q.picked != null && String(ne).length <= 3 && Q.said !== Q.i) { Q.said = Q.i; nhSay(ne); }
  }
  function nhCharPicker(list, cur, act) {
    return '<div class="nh-chars">' + list.map(function (x, k) { return '<button class="btn nh-chr' + (k === cur ? " btn-primary" : "") + '" data-' + act + '="' + k + '">' + esc(x.b.char) + "</button>"; }).join("") + "</div>";
  }
  /* なぞるの 見本（2026-10-14 代表「後ろの 汚い線は 何？」「1を押したら その画の所まで 枠の中が 赤く うっすら なっていく」）
   * ＝きれいな字（うすい灰色）＋番号だけ。番号を押すと その画が 字の形の中だけ 赤く うっすら 塗られていく（clipPath）＋声で 数える */
  function nhGuideSvg(b, upto, anim) {
    /* 2026-10-14 代表「数字と矢印が ぐちゃっと なる。もっと 優しく」＝番号と 矢印は 今の1画の 分だけ（最初は 1）。小さい丸の 番号を 書き始めの 手前に */
    var id = "nhc" + (NH.cid = (NH.cid || 0) + 1), cur = Math.max(1, upto) - 1;
    /* 2026-10-23 テスター「アーの①で横線も書き、②でも横線を書くの？」＝太い筆（18）の丸い先が となりの画まで 塗っていた。
     * 画ごとの mask＝自分の太い筆 − ほかの画の芯 ＋ 自分の芯 で、となりの画の所は 塗らない */
    var masks = b.glyph ? b.paths.slice(0, upto).map(function (d, k) {
      return '<mask id="' + id + "m" + k + '" maskUnits="userSpaceOnUse" x="0" y="0" width="109" height="109">' +
        '<path d="' + d + '" fill="none" stroke="#fff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>' +
        b.paths.map(function (o, j) { return j === k ? "" : '<path d="' + o + '" fill="none" stroke="#000" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>'; }).join("") +
        '<path d="' + d + '" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></mask>';
    }).join("") : "";
    return '<svg class="ai-kana nh-g" viewBox="0 0 109 109">' +
      (b.glyph ? '<defs><clipPath id="' + id + '"><path d="' + b.glyph + '"/></clipPath>' + masks + '</defs><path class="glyph" d="' + b.glyph + '"/>' : "") +
      (b.glyph ? '<g class="fills" clip-path="url(#' + id + ')">' : "") +
      b.paths.slice(0, upto).map(function (d, k) {
        return '<path d="' + d + '" pathLength="1" class="fill' + (k === anim ? " anim" : "") + '"' + (b.glyph ? ' mask="url(#' + id + "m" + k + ')"' : "") + "/>";
      }).join("") + (b.glyph ? "</g>" : "") + nhMark(b, cur, id) + "</svg>";
  }
  /* 1画分の しるし＝書き始めの 小さい矢印（書く向き）＋ その手前の 小さい丸の 番号 */
  function nhMark(b, k, id) {
    var d = b.paths[k]; if (!d) return "";
    var pts = (d.match(/-?[\d.]+,-?[\d.]+/g) || []).map(function (q) { return q.split(",").map(Number); });
    if (pts.length < 2) return "";
    var p0 = pts[0], p1 = null, len = 0;
    for (var i = 1; i < pts.length; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (len >= 8) { p1 = pts[i]; break; } }
    p1 = p1 || pts[pts.length - 1];
    var dx = p1[0] - p0[0], dy = p1[1] - p0[1], L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    var cx = Math.min(102, Math.max(7, p0[0] - dx * 9)), cy = Math.min(102, Math.max(7, p0[1] - dy * 9));
    return '<defs><marker id="' + id + 'a" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="nh-ah"/></marker></defs>' +
      '<line class="nh-ar" x1="' + p0[0] + '" y1="' + p0[1] + '" x2="' + (p0[0] + dx * 7).toFixed(1) + '" y2="' + (p0[1] + dy * 7).toFixed(1) + '" marker-end="url(#' + id + 'a)"/>' +
      '<circle class="nh-badge" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4.2"/>' +
      '<text class="nh-bn" x="' + cx.toFixed(1) + '" y="' + cy.toFixed(1) + '" dominant-baseline="central">' + (k + 1) + "</text>";
  }
  var NH_NE_NUM = ["एक", "दुई", "तीन", "चार", "पाँच", "छ", "सात", "आठ", "नौ", "दस", "एघार", "बाह्र", "तेह्र", "चौध", "पन्ध्र"];
  /* 2026-10-14 代表「数えるのは シャンティ先生の 日本語の いち・に・さん（録音が ある）」＝ai_lesson/ne_learn/count/ja_N.m4a。11画から先は ネパール語の 数 */
  function nhCount(k, then) {
    var f = k <= 10 ? "count/ja_" + k + ".m4a" : AIL && AIL.audio["ne|" + NH_NE_NUM[k - 1]];
    if (!f || aiMute() || !AIL) { if (then) setTimeout(then, 700); return; }
    var a = aiAudioEl(), done = false, fin = function () { if (!done) { done = true; if (then) then(); } };
    a.onended = fin; a.onerror = fin; a.src = AIL.audio_base + f; var p = a.play(); if (p && p.catch) p.catch(fin);
  }
  function renderNepaliKaki() {
    /* 2026-10-14 代表「なぞるの 見せ方を 書き順として」＝同じ 見本（字の中が 赤く うっすら・今の1画の 番号と 矢印・ネパール語で 数える） */
    aiUse("ne"); headName.textContent = "書き順";
    var all = nhAll("stroke"); if (!all.length) { view.innerHTML = nhTop("書き順") + '<p class="muted">まだ ありません。</p>'; return; }
    NH.k = Math.min(NH.k, all.length - 1);
    var b = all[NH.k].b;
    view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("✏️ 書き順") + nhCharPicker(all, NH.k, "k") +
      '<div class="ai-trace-wrap nh-kaki">' + nhGuideSvg(b, 0, -1) + "</div>" +
      '<div class="nh-nums">' + b.paths.map(function (_, k) { return '<button class="btn" data-kn="' + (k + 1) + '">' + (k + 1) + "</button>"; }).join("") +
      '<button class="btn btn-primary" data-nh="order">▶ ぜんぶ</button></div>' +
      '<p class="muted">番号を 押すと、その画が 赤く うっすら 出ます（' + b.paths.length + ' 画）</p>' +
      '<a class="btn hw-wide" href="#/nepali/nazoru">👆 この字を なぞる</a>' +
      /* 2026-10-23 テスター「公的な 書き順は 無いの？」＝ネパール政府の 1年生用 練習帳に 合わせた（出典を 必ず 出す・CC BY） */
      '<p class="muted nh-src"><small>書き順は ネパール政府 カリキュラム開発センターの 小学1年生用 練習帳（अभ्यास पुस्तिका कक्षा १）に 合わせています。<br>' +
      'Source: Nepal CDC, RTI International, Room to Read — Workbook Grade 1 (CC BY)</small></p></section>';
    nhBind("[data-k]", function (el) { NH.k = +el.getAttribute("data-k"); NH.z = NH.k; renderNepaliKaki(); });
    var show = function (k) { var old = view.querySelector(".nh-g"); if (!old) return; old.outerHTML = nhGuideSvg(b, k, k - 1); nhCount(k); };
    nhBind("[data-kn]", function (el) { NH.play = (NH.play || 0) + 1; show(+el.getAttribute("data-kn")); });
    nhBind('[data-nh="order"]', function () {
      var at = 1, my = (NH.play = (NH.play || 0) + 1);
      var tick = function () { if (NH.play !== my || route().item !== "kaki") return; show(at); if (at++ < b.paths.length) setTimeout(tick, 1200); };
      tick();
    });
  }
  function renderNepaliNazoru() {
    aiUse("ne"); headName.textContent = "指で なぞる";
    var all = nhAll("trace"); if (!all.length) { view.innerHTML = nhTop("なぞる") + '<p class="muted">まだ ありません。</p>'; return; }
    NH.z = Math.min(NH.z, all.length - 1);
    var b = all[NH.z].b;
    view.innerHTML = '<section class="lesson hw2 ai nh">' + nhTop("👆 指で なぞる") + nhCharPicker(all, NH.z, "z") +
      '<div class="ai-trace-wrap">' + nhGuideSvg(b, 0, -1) + '<canvas id="nhCv" width="300" height="300"></canvas></div>' +
      '<div class="nh-nums">' + b.paths.map(function (_, k) { return '<button class="btn" data-zn="' + (k + 1) + '">' + (k + 1) + "</button>"; }).join("") +
      '<button class="btn btn-primary" data-nh="order">▶ ぜんぶ</button></div>' +
      '<p class="muted">番号を 押すと、その画が 赤く うっすら 出ます。見たら 指で なぞってね（' + b.paths.length + ' 画）</p>' +
      '<div class="ai-ctl"><button class="btn" data-nh="clear">消す</button><button class="btn btn-primary" data-nh="next">つぎの 字 ›</button></div>' +
      '<a class="btn hw-wide" href="#/nepali/kaki">✏️ 書き順を 見る</a></section>';
    nhBind("[data-z]", function (el) { NH.z = +el.getAttribute("data-z"); NH.k = NH.z; renderNepaliNazoru(); });
    nhBind('[data-nh="next"]', function () { NH.z = (NH.z + 1) % all.length; NH.k = NH.z; renderNepaliNazoru(); });
    var cv = document.getElementById("nhCv"), ctx = cv.getContext("2d"), down = false;
    ctx.lineWidth = 16; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#12294B";
    var pos = function (e) { var r = cv.getBoundingClientRect(), p = e.touches ? e.touches[0] : e; return [(p.clientX - r.left) * cv.width / r.width, (p.clientY - r.top) * cv.height / r.height]; };
    var st = function (e) { e.preventDefault(); down = true; var p = pos(e); ctx.beginPath(); ctx.moveTo(p[0], p[1]); };
    var mv = function (e) { if (!down) return; e.preventDefault(); var p = pos(e); ctx.lineTo(p[0], p[1]); ctx.stroke(); };
    var en = function () { down = false; };
    cv.addEventListener("mousedown", st); cv.addEventListener("mousemove", mv); cv.addEventListener("mouseup", en); cv.addEventListener("mouseleave", en);
    cv.addEventListener("touchstart", st, { passive: false }); cv.addEventListener("touchmove", mv, { passive: false }); cv.addEventListener("touchend", en);
    nhBind('[data-nh="clear"]', function () { ctx.clearRect(0, 0, cv.width, cv.height); });
    /* 見本だけ 描き直す（なぞった 線は 消さない） */
    var show = function (k) {
      var old = view.querySelector(".nh-g"); if (!old) return;
      old.outerHTML = nhGuideSvg(b, k, k - 1); nhCount(k);
    };
    nhBind("[data-zn]", function (el) { NH.play = (NH.play || 0) + 1; show(+el.getAttribute("data-zn")); });
    nhBind('[data-nh="order"]', function () {
      var at = 1, my = (NH.play = (NH.play || 0) + 1);
      var tick = function () {
        if (NH.play !== my || route().item !== "nazoru") return;
        show(at);
        if (at++ < b.paths.length) setTimeout(tick, 1200);
      };
      tick();
    });
  }

  function renderAiLesson() {
    headName.textContent = AI_MODE === "ne" ? "さくら先生の ネパール語（しさく）" : "AIの じゅぎょう（しさく）";
    if (!AIL) {
      view.innerHTML = '<section class="start"><div class="soon"><p><b>AIの授業のデータが入っていません。</b></p>' +
        "<p class='muted'>パソコンで <code>python3 OUKA_INTERVIEW_APP/_tools/" + (AI_MODE === "ne" ? "AIネパール語.py" : "AI授業.py") + "</code> を実行すると入ります。</p></div></section>";
      return;
    }
    if (!AIS && AIL.ui) return aiStartUi();
    if (!AIS) {
      /* 回をえらぶ（O1〜O10）。おわった回は ✓、とちゅうの回は「つづき」 */
      var next = null;
      var lastG = "";
      var rows = AIL.lessons.map(function (l) {
        var sv = aiSaved(l.id), st = sv && sv.done ? "done" : sv && sv.scene > 0 ? "mid" : "";
        if (!next && st !== "done") next = l;
        var gh = (l.group && l.group !== lastG) ? '<h3 class="ai-grp">' + esc(l.group) + "</h3>" : ""; if (l.group) lastG = l.group;
        return gh + '<div class="ai-les' + (st ? " is-" + st : "") + '"><div class="ai-les-t"><b>' + esc(l.id) + "</b> " + esc(l.title.replace(l.id + " ", "")) +
          '<span class="ne">' + esc(l.title_ne || "") + "</span></div>" +
          (st === "mid" ? '<button class="btn btn-primary" data-act="ai-resume" data-l="' + esc(l.id) + '">जारी ▶</button>' : "") +
          '<button class="btn' + (st ? "" : " btn-primary") + '" data-act="ai-start" data-l="' + esc(l.id) + '">' + (st === "done" ? '✓ もういちど<small class="btn-ne">फेरि</small>' : 'はじめる ▶<small class="btn-ne">सुरु</small>') + "</button></div>";
      }).join("");
      view.innerHTML = '<section class="lesson hw2 ai"><div class="ai-start"><div class="ai-em">🧑‍🏫</div>' +
        "<h1>" + esc(AIL.teacher.name) + "</h1>" +
        '<p class="ai-goal"><b>ひらがなを ゼロから おしえます</b><span class="ai-goal-ne">म नेपाली र जापानीमा, एकदम सुरुबाट सिकाउँछु।</span></p>' +
        '<p class="ai-sound">🔊 おとを だしてね<span class="ai-goal-ne">आवाज खोल</span></p>' +
        (next ? '<button class="btn btn-primary btn-xl hw-wide" data-act="ai-start" data-l="' + esc(next.id) + '">' + esc(next.id) + ' を はじめる ▶<small class="btn-ne">सुरु गरौं</small></button>' : "") +
        '<div class="ai-les-list">' + rows + "</div>" +
        '<p class="muted small">しさく：ネパール語の 声は ヒンディー語の 声で 読んでいる 仮の声です（Mac に ネパール語の 声が ない）。' +
        "ろくおんは この たんまつの 中だけ。" + esc(AIL.credit) + "</p></div></section>";
      return;
    }
    if (AIS.finished) return aiFinish();
    var sc = AIC.scenes[AIS.si], b = aiBeat(), tot = AIC.scenes.length;
    var head = '<div class="ai-top"><span class="ai-step">' + esc(sc.icon) + " " + esc(sc.step) + '</span>' +
      (AI_MODE === "ne" && studentName() ? '<button class="btn btn-sm nq-btn" data-act="nq-open">❓ 質問</button>' : "") +
      '<button class="btn btn-sm ai-skipall" data-act="ai-skipall">' + (AI_MODE === "ne" ? "とばす ▶" : "छोड्ने ／ とばす ▶") + "</button>" +   /* 2026-11-09 代表「飛ばすも入れて」＝日本語の授業にも */
      '<span class="hw-cnt">' + (AIS.si + 1) + " / " + tot + "</span></div>" +
      '<div class="hw-bar"><i style="width:' + Math.round(AIS.si / tot * 100) + '%"></i></div>';
    var wait = AIS.speaking ? ' disabled data-wait="1"' : "";
    var next = function (ok, label) {
      /* 2026-10-14 代表「普通に 次の ボタンが あればいい」＝ネパール語は 話している 途中でも 書く前でも 押せる（言えた・書けた には 数えない） */
      if (AI_MODE === "ne") return '<button class="btn btn-primary btn-xl hw-wide" data-act="' + (ok ? "ai-next" : "ai-skipall") + '">' + (label || aiT("next")) + "</button>";
      return '<button class="btn btn-primary btn-xl hw-wide" data-act="ai-next"' + (ok ? wait : " disabled") + ">" + (label || aiT("next")) + "</button>";
    };
    var again = '<button class="btn hw-wide" data-act="ai-replay">' + aiT("again") + "</button>";
    var body = '<div class="ai-teacher"><span class="ai-face' + (AIS.speaking ? " is-talk" : "") + '">🧑‍🏫</span>';
    if (b.t === "say") {
      body += aiSegHtml(b.seg, b.en) + "</div>" + (b.map ? aiMapSvg(b.map, b.hl) : "") + (b.img ? '<img class="ai-photo" src="' + esc(b.img) + '" alt="">' : "") +
        (b.video ? '<video class="ai-video ai-flow-video" src="' + esc(b.video) + '" controls playsinline></video>' : "") +   /* 2026-11-15 代表「授業の流れ（ながれの せつめい）を 動画で」＝二人の会話の流れを 1つずつ見せる（音なし・声は 説明の ナレーション） */
        (b.big ? '<div class="ai-big">' + esc(b.big).replace(/\n/g, "<br>") + "</div>" : "") + again + next(true);
    } else if (b.t === "stroke") {
      body += aiSegHtml(b.intro.concat(AIS.strokeAt > 0 ? b.count[AIS.strokeAt - 1] : []), b.en) + "</div>" +
        (AI_MODE === "ne" ? '<div class="ai-trace-wrap nh-kaki">' + nhGuideSvg(b, AIS.strokeAt, AIS.strokeAt - 1) + "</div>" : aiKanaSvg(b, AIS.strokeAt, "ai-anim")) +   /* 2026-10-14 ネパール語は 書き順画面と 同じ 見せ方 */
        '<button class="btn hw-wide" data-act="ai-replay">' + (AI_MODE === "ne" ? "🔁 もう一度 見る" : "🔁 फेरि हेर ／ Watch again") + "</button>" + next(AIS.strokeAt >= b.paths.length);
    } else if (b.t === "trace") {
      body += aiSegHtml(b.seg, b.en) + "</div>" +
        '<div class="ai-trace-wrap">' + (AI_MODE === "ne" ? nhGuideSvg(b, 0, -1) : aiKanaSvg(b, 0, "ai-ghost2")) + '<canvas id="aiCv" width="300" height="300"></canvas></div>' +
        '<div class="ai-ctl"><button class="btn" data-act="ai-clear">' + (AI_MODE === "ne" ? "消す" : "मेटाऊ ／ Clear") + '</button><button class="btn" data-act="ai-showorder">' + (AI_MODE === "ne" ? "書き順" : "लेख्ने क्रम ／ Order") + "</button></div>" +
        next(AIS.ink > 40, AI_MODE === "ne" ? "書けた ▶" : "लेखें ▶ Done");
    } else if (b.t === "record" && aiMute()) {
      body += aiSegHtml(b.seg, b.en) + "</div>" + '<div class="ai-big' + (b.sub ? " ai-dev" : "") + '">' + esc(b.ja) + "</div>" +
        (b.sub ? '<div class="ai-kana-read">' + esc(b.sub) + "</div>" : "") +
        '<div class="ai-compare">🔇 音なしモード：心の中で 3回 言ってから「次へ」。<br><small>声を出せる所では 音ありに して 録音してみてください。</small></div>' + next(true);
    } else if (b.t === "record") {
      var t = AIS.takes[AIS.si + "|" + AIS.bi] || [];
      body += aiSegHtml(b.seg, b.en) + "</div>" + '<div class="ai-big' + (b.sub ? " ai-dev" : "") + '">' + esc(b.ja) + "</div>" +
        (b.sub ? '<div class="ai-kana-read">' + esc(b.sub) + "</div>" : "") + again +
        '<button class="btn btn-xl hw-wide hw-recbtn' + (AIS.recording ? " is-rec" : "") + '" data-act="ai-rec"' + (AIS.speaking && !AIS.recording ? " disabled data-wait=\"1\"" : "") + ">" +
          (AIS.recording ? aiT("stop") : aiT("rec")) + "</button>" +
        (AIS.recording ? '<div class="ai-meter"><i id="aiMeter"></i></div>' : "") +
        (AIS.noVoice ? '<div class="ai-novoice">' + esc(aiT("novoice")) + "</div>" : "") +
        (AI_MODE === "ne" && t.length && !AIS.noVoice ? '<div class="ai-compare">🔊 お手本 → 🎙️ あなたの声。同じに 聞こえますか？<br><small>ちがったら もう一度 録音。アプリは 正しいか どうかを 判定していません。</small></div>' : "") +
        t.map(function (u, k) { return '<div class="hw-take"><span>' + (k + 1) + "</span><audio controls src=\"" + u + '"></audio></div>'; }).join("") +
        next(t.length >= (b.need || 1) && !AIS.recording) +
        (t.length < (b.need || 1) && !AIS.recording ? '<button class="btn hw-wide ai-skip" data-act="ai-skipall">' + (AI_MODE === "ne" ? "とばす ▶<small>（言えた回数には 数えません）</small>" : "छोड्ने ／ とばす ▶<small>（言えた回数には 数えません）</small>") + "</button>" : "");
    } else if (b.t === "nword") {   /* ネパール語の ことば：大きい字＋カタカナ読み＋ローマ字＋意味 */
      body += aiSegHtml([["ne", b.ne], ["ja", b.ja]]) + "</div>" + '<div class="ai-big ai-dev">' + esc(b.ne) + "</div>" +
        '<div class="ai-kana-read">' + esc(b.kana) + " <small>" + esc(b.roma) + "</small></div>" +
        '<div class="ai-mean">' + esc(b.ja) + "</div>" +
        /* 2026-10-12 代表「先生が 実際に やってみせる 動画が 見れる欄」＝撮った物だけ 出す。無い時は 無いと 書く（動くふりを しない） */
        (b.video ? '<video class="ai-video" src="' + esc(b.video) + '" controls playsinline preload="none"></video>'
                 : '<div class="ai-video-none">🎬 先生が やってみせる 動画：じゅんび中</div>') +
        again + next(true);
    } else if (b.t === "gesture") {   /* 2026-10-23 代表「章の 最後に 自然な 動作の 動画」＝しぐさ。撮った物だけ 流す・無い時は じゅんび中 */
      body += aiSegHtml(b.seg, b.en) + "</div>" + '<div class="ai-big">' + esc(b.big || "") + "</div>" +
        '<div class="ai-mean">' + esc(b.title) + "</div>" +
        (b.video ? '<video class="ai-video" src="' + esc(b.video) + '" controls playsinline preload="none"></video>'
                 : '<div class="ai-video-none">🎬 先生の お手本動画：じゅんび中</div>') +
        again + next(true);
    } else if (b.t === "parts") {   /* 2026-10-06 試作：ことばの 分解（部品ごとの 意味）＋ 同じ部品で 作れる ほかの文 */
      body += aiSegHtml([["ja", "ことばを 分けてみよう"]], b.en) + "</div>" +
        '<div class="ai-parts-src ai-dev">' + esc(b.ne) + '<small>' + esc(b.ja) + "</small></div>" +
        '<div class="ai-parts">' + b.parts.map(function (x) {
          return '<div class="ai-part"><b class="ai-dev">' + esc(x.ne) + "</b><span>" + esc(x.kana) + "</span><i>" + esc(x.ja) + "</i></div>";
        }).join('<div class="ai-plus">＋</div>') + "</div>" +
        '<div class="ai-uses-h">同じ 形で ほかにも 言えます</div><div class="ai-uses">' + b.uses.map(function (u, k) {
          return '<button class="ai-use" data-act="ai-sayne" data-k="' + k + '"><span class="ai-dev">🔊 ' + esc(u.ne) + "</span><small>" + esc(u.kana) + "</small><i>" + esc(u.ja) + "</i></button>";
        }).join("") + "</div>" + again + next(true);
    } else if (b.t === "word") {
      body += aiSegHtml([["ja", b.ja], ["ne", b.ne]]) + "</div>" + '<div class="ai-big">' + esc(b.ja) + "</div>" + again + next(true);
    } else if (b.t === "pick" && AI_MODE === "ne") {   /* 2026-10-09 試作：クイズ番組ふう（代表「NHKのクイズ番組みたいに 色とキャラ」） */
      var qs = [], qi = 0;
      AIC.scenes.forEach(function (sc, si) { sc.beats.forEach(function (bb, bi) { if (bb.t === "pick") { if (si === AIS.si && bi === AIS.bi) qi = qs.length; qs.push(1); } }); });
      var ans = AIS.picked != null, hit = ans && b.choices[AIS.picked] === b.answer;
      body += aiSegHtml(b.play) + "</div>" +
        '<div class="qs-stage' + (ans ? (hit ? " is-hit" : " is-miss") : "") + '">' +
          '<div class="qs-top"><span class="qs-no">第' + (qi + 1) + "問</span><span class=\"qs-score\">⭐ " + AIS.test + " / " + AIS.testTotal +
            (AIS.combo > 1 ? '　<b class="qs-combo">🔥' + AIS.combo + "連続！</b>" : "") + "</span></div>" +
          '<div class="qs-q ai-dev">' + esc((b.play && b.play[0] && b.play[0][1]) || "") +
            (b.kana ? '<small class="qs-kana">' + esc(b.kana) + "</small>" : "") + "</div>" +   /* 2026-10-12 代表「読めない人がいる」＝読み方を 必ず 下に */
          '<div class="qs-host">' +   /* 2026-10-12 司会の キャラ（代表の絵）は 外した＝キャラは 使わない */
            '<div class="qs-bubble">' + (!ans ? ((b.play && b.play[0] && String(b.play[0][1]).length <= 3) ? "この 字の 読み方は？" : "この ことばの 意味は？") : hit ? "⭕ 正解！ すごい！" : "❌ ざんねん！ 正解は「" + esc(b.answer) + "」") + "</div></div>" +
          again +
          '<div class="qs-choices' + (b.ne ? " is-ne" : "") + '">' + b.choices.map(function (c, k) {
            var cls = !ans ? "" : (c === b.answer ? " ok" : (k === AIS.picked ? " ng" : " off"));
            return '<button class="qs-btn qs-c' + k + cls + '" data-act="ai-pick" data-k="' + k + '"' + (ans ? " disabled" : "") + '><span class="qs-mark">' + "ABC".charAt(k) + "</span>" + esc(c) + "</button>";
          }).join("") + "</div></div>" + (ans ? next(true) : "");
    } else if (b.t === "pick") {
      body += aiSegHtml(b.play) + "</div>" + again +
        '<div class="ai-choices' + (b.ne ? " is-ne" : "") + (AI_MODE === "ne" && !b.ne ? " is-mean" : "") + '">' + b.choices.map(function (c, k) {
          var cls = AIS.picked == null ? "" : (c === b.answer ? " ok" : (k === AIS.picked ? " ng" : ""));
          return '<button class="ai-choice' + cls + '" data-act="ai-pick" data-k="' + k + '"' + (AIS.picked != null ? " disabled" : "") + ">" + esc(c) + "</button>";
        }).join("") + "</div>" + (AIS.picked != null ? next(true) : "");
    }
    view.innerHTML = '<section class="lesson hw2 ai">' + head + '<div class="hw-card3">' + body + "</div>" +
      '<button class="btn ai-pause" data-act="ai-pause">' + (AIS.paused ? aiT("play") : aiT("pause")) + "</button>" +
      '<button class="btn ai-quit" data-act="ai-quit">' + esc(aiT("quit")) + "</button></section>";
    if (b.t === "trace") aiCanvas(b);
  }

  /* なぞる＝書き順の番号と うすい字の上に 指で書く。書いた量（ink）が たりないと 進めない */
  function aiCanvas(b) {
    var cv = document.getElementById("aiCv");
    if (!cv) return;
    var ctx = cv.getContext("2d"), down = false;
    ctx.lineWidth = 16; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#12294B";
    var pos = function (e) { var r = cv.getBoundingClientRect(), p = e.touches ? e.touches[0] : e; return [(p.clientX - r.left) * cv.width / r.width, (p.clientY - r.top) * cv.height / r.height]; };
    var start = function (e) { e.preventDefault(); down = true; var p = pos(e); ctx.beginPath(); ctx.moveTo(p[0], p[1]); };
    var move = function (e) {
      if (!down) return; e.preventDefault(); var p = pos(e); ctx.lineTo(p[0], p[1]); ctx.stroke();
      AIS.ink++;
      if (AIS.ink === 41) { var nb = document.querySelector('[data-act="ai-next"]'); if (nb && !AIS.speaking) nb.disabled = false; }
    };
    var end = function () { down = false; };
    cv.addEventListener("mousedown", start); cv.addEventListener("mousemove", move); window.addEventListener("mouseup", end);
    cv.addEventListener("touchstart", start, { passive: false }); cv.addEventListener("touchmove", move, { passive: false }); cv.addEventListener("touchend", end);
  }

  /* 書き順＝1本ずつ 線を出しながら AI が「いち・に・さん」と数える */
  function aiStrokeRun() {
    var b = aiBeat(); AIS.strokeAt = 0; render();
    aiPlay(b.intro, function () {
      var go1 = function () {
        if (!AIS || aiBeat() !== b) return;
        if (AIS.strokeAt >= b.paths.length) { render(); aiAuto(900); return; }
        AIS.strokeAt++; render();
        var el = document.querySelector('.ai-anim path[data-k="' + (AIS.strokeAt - 1) + '"]');
        if (el && el.getTotalLength) { var L = el.getTotalLength(); el.style.strokeDasharray = L; el.style.strokeDashoffset = L; el.getBoundingClientRect(); el.style.transition = "stroke-dashoffset 1.1s ease"; el.style.strokeDashoffset = "0"; }
        if (AI_MODE === "ne") { var myp = AIS.playId; nhCount(AIS.strokeAt, function () { if (AIS && AIS.playId === myp) setTimeout(go1, 350); }); return; }   /* シャンティ先生の いち・に・さん */
        aiPlay(b.count[AIS.strokeAt - 1], function () { setTimeout(go1, 350); });
      };
      go1();
    });
  }

  /* 話すだけの所は 話し終わったら 自動で次へ（代表 2026-10-03「書くまで 5分以上。プロセスが長い」）。
     生徒が押すのは 自分で やる所（なぞる・言う・選ぶ）だけ。⏸ で止められる */
  function aiAuto(delay) {
    var si = AIS.si, bi = AIS.bi;
    setTimeout(function () {
      if (AIS && !AIS.paused && !AIS.finished && AIS.si === si && AIS.bi === bi && !AIS.recording) aiForward();
    }, delay || 600);
  }
  function aiEnterBeat() {
    var b = aiBeat();
    AIS.picked = null; AIS.ink = 0; AIS.noVoice = false;
    if (b.t === "stroke") return aiStrokeRun();
    var seg = b.t === "say" ? b.seg : b.t === "word" ? [["ja", b.ja], ["ne", b.ne], ["ja", b.ja]] : b.t === "nword" ? (AI_MODE === "ne" && /^M/.test(AIC.id) ? [["ne", b.ne]] : [["ne", b.ne], ["ja", b.ja], ["ne", b.ne]]) :   /* 2026-10-14 代表「文字は シャンティ先生の अ だけで いい。日本語の 読みは いらない」 */ b.t === "pick" ? (AI_MODE === "ne" && b.play && b.play[0] && String(b.play[0][1]).length <= 3 ? [] : b.play) : b.seg;   /* 2026-11-06 テスター「字を当てるクイズは 声が流れると 答えが分かる」＝字の問題は 答える前に 声を流さない（「もう一度 きく」は 押せる） */
    if (b.t === "say" && b.video) {   /* 流れ動画＝動画の声が説明の声。声が重ならないよう 別の ナレーションは流さない。終わったら 次へ */
      AIS.speaking = false; render();
      var fv = document.querySelector("video.ai-flow-video");
      if (fv) { fv.onended = function () { aiAuto(700); }; var pr = fv.play(); if (pr && pr.catch) pr.catch(function () {}); }
      return;
    }
    aiPlay(seg, b.t === "say" || b.t === "word" || b.t === "nword" ? function () { aiAuto(700); } :
      b.t === "trace" && AI_MODE === "ne" ? function () { aiStrokeRunTrace(b); } : null);   /* 2026-10-14 なぞる前に 自動で 書き順を 見せる（数えながら） */   /* 分解（parts）は 自分で 読んで 押してから 次へ＝自動で 進めない */
    render();
  }
  function aiForward() {
    var sc = AIC.scenes[AIS.si];
    if (AIS.bi < sc.beats.length - 1) { AIS.bi++; }
    else if (AIS.si < AIC.scenes.length - 1) { AIS.si++; AIS.bi = 0; aiSave(); }
    else { AIS.finished = true; aiStop(); aiSave(); render(); return; }
    aiEnterBeat();
  }

  function aiFinish() {
    var idx = AIL.lessons.indexOf(AIC), nx = AIL.lessons[idx + 1];
    var hw = aiT("homework");   /* ネパール語版は 書く・宿題画面が無い */
    setTimeout(function () { if (route().item === "ai" || route().item === "learn") fbOpen(); }, 1200);   /* 授業のあとに「どうだった？」（押すだけ） */
    view.innerHTML = '<section class="lesson hw2 ai"><div class="hw-result"><div class="ai-em">🎉</div><h1>' + esc(AIC.id) + esc(aiT("done")) + "</h1>" +
      '<div class="ai-sum">' + (hw ? "<div><b>" + AIS.traced + "</b><span>लेखेको अक्षर</span></div>" : "") +
      "<div><b>" + AIS.recs + "</b><span>" + esc(aiT("said")) + "</span></div>" +
      "<div><b>" + AIS.test + " / " + AIS.testTotal + "</b><span>" + esc(aiT("test")) + "</span></div></div>" +
      (hw ? '<a class="btn btn-primary btn-xl hw-wide" href="#/student/homework/' + esc(AIC.day) + '">गृहकार्य ▶ Homework</a>' : "") +
      (nx ? '<button class="btn btn-xl hw-wide' + (hw ? "" : " btn-primary") + '" data-act="ai-start" data-l="' + esc(nx.id) + '">' + esc(aiT("next_lesson")) + esc(nx.id) + " ▶</button>" : "") +
      '<button class="btn btn-xl hw-wide" data-act="ai-list">' + esc(aiT("list")) + "</button></div></section>";
  }

  /* 録音＝声の大きさを測る。0.3秒以上 声が出ていなければ 数えない（「言った」と押すだけ にしない） */
  function aiRecToggle() {
    if (AIS.recording) { if (AIS.mr && AIS.mr.state === "recording") AIS.mr.stop(); return; }
    if (!canRecord()) { toast(aiT("norec")); return; }
    var key = AIS.si + "|" + AIS.bi;
    /* ★音を測る部品は ボタンを押した その時に作る（あとで作ると 端末の決まりで 止まったまま＝いつも「聞こえない」になる） */
    var actx = null;
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.resume) actx.resume(); } catch (e) { actx = null; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var chunks = [], mr = new MediaRecorder(stream), voiced = 0, an = null, buf = null, raf = 0, last = performance.now();
      try {
        if (actx && actx.state === "suspended" && actx.resume) actx.resume();
        an = actx.createAnalyser(); an.fftSize = 1024; buf = new Float32Array(an.fftSize);
        actx.createMediaStreamSource(stream).connect(an);
      } catch (e) { an = null; }
      var meter = function () {
        if (!an) return;
        an.getFloatTimeDomainData(buf);
        var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        var rms = Math.sqrt(sum / buf.length), now = performance.now();
        if (rms > 0.02) voiced += now - last;
        last = now;
        var m = document.getElementById("aiMeter"); if (m) m.style.width = Math.min(100, Math.round(rms * 600)) + "%";
        raf = requestAnimationFrame(meter);
      };
      AIS.mr = mr;
      mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = function () {
        cancelAnimationFrame(raf);
        /* 測れない端末（部品が止まったまま等）では 数える＝声を出した生徒を 止めない（何と言ったかは 先生が録音を聞く）。★閉じる前に 判定する */
        var heard = an && actx && actx.state === "running" ? voiced >= 300 : true;
        stream.getTracks().forEach(function (t) { t.stop(); }); if (actx) actx.close();
        if (!AIS) return;   /* 録音中に 授業を とじた（2026-10-08 テストで 見つかった：画面のエラーで 落ちていた） */
        AIS.recording = false;
        if (chunks.length && heard) {
          (AIS.takes[key] = AIS.takes[key] || []).push(URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || "audio/webm" })));
          AIS.recs++; AIS.noVoice = false;
        } else AIS.noVoice = true;
        render();
        if (heard && chunks.length) {
          var bb = aiBeat(), tk = AIS.takes[key] || [], enough = tk.length >= ((bb && bb.need) || 1);
          /* 2026-10-05 代表「いいですね って 誰が検証してるの」＝声の大きさしか 見ていない＝ほめない。
           * ネパール語版は お手本 → 自分の声 を 続けて流し、同じに 聞こえるかを 本人が 比べる（正しいかは アプリは 決めない） */
          if (AI_MODE === "ne" && bb && bb.ja) {
            AIS.compare = true;
            aiPlay([["ne", bb.ja]], function () {
              /* 2026-10-23 テスター「自分の声が 2回 重なって 流れる」＝前の 再生・下の 再生ボタンを 止めてから 流す */
              aiStopMine();
              var a = AIS.mineA = new Audio(tk[tk.length - 1]);
              a.onended = a.onerror = function () { if (enough) aiAuto(800); };
              a.play().catch(function () { if (enough) aiAuto(800); });
            });
          } else aiPlay(aiOk(), enough ? function () { aiAuto(500); } : null);
        }
      };
      mr.start(); AIS.recording = true; render(); meter();
      setTimeout(function () { if (mr.state === "recording") mr.stop(); }, 8000);   /* 8秒で とまる */
    }).catch(function () { if (actx) actx.close(); toast(aiT("mic")); });
  }

  /* ほめる声（ネパール語版は 回ごとに変わる＝「राम्रो」を 教えた後は ネパール語でほめる） */
  function aiChime() {
    try {
      var c = new (window.AudioContext || window.webkitAudioContext)(), t = c.currentTime;
      [[880, 0], [1320, 0.12]].forEach(function (n) {
        var o = c.createOscillator(), g = c.createGain();
        o.frequency.value = n[0]; o.connect(g); g.connect(c.destination);
        g.gain.setValueAtTime(0.0001, t + n[1]); g.gain.exponentialRampToValueAtTime(0.25, t + n[1] + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + n[1] + 0.35);
        o.start(t + n[1]); o.stop(t + n[1] + 0.4);
      });
      setTimeout(function () { if (c.close) c.close(); }, 800);
    } catch (e) { /* 音が出せない端末は 色だけ */ }
  }
  function aiOk() { return (AIC && AIC.ok) || AIL.ok || [["ja", "いい"]]; }
  function aiAct(act, el) {
    if (act === "ai-list") { aiStop(); AIS = null; render(); return true; }
    if (act === "ai-start" || act === "ai-restart" || act === "ai-resume") {
      aiStop();
      if (el && el.getAttribute("data-l")) AIC = aiLessonById(el.getAttribute("data-l"));
      if (!AIC) AIC = AIL.lessons[0];
      var sv = act === "ai-resume" ? aiSaved() : null;
      AIS = { si: sv ? sv.scene : 0, bi: 0, takes: {}, recs: sv ? sv.recs || 0 : 0, traced: sv ? sv.traced || 0 : 0,
        test: sv ? sv.test || 0 : 0, testTotal: sv ? sv.total || 0 : 0, picked: null, ink: 0, strokeAt: 0, finished: false, segAt: -1 };
      aiAudioEl().play().catch(function () { /* 音を出す許可を ここで取る */ });
      aiEnterBeat(); return true;
    }
    if (act === "ai-mute") { writeJSON("ouka_ai_mute", !aiMute()); render(); return true; }   /* 一覧の画面で 押す（授業の前） */
    /* 2026-10-14 代表「授業を いつでも 飛ばせるように。話している時も 書く所も。めんどくさい時 飛ばしたい」＝止めて 次へ（言えた・書けた には 数えない） */
    if (act === "ai-skipall") { if (!AIS || AIS.finished) return true; aiStop(); AIS.recording = false; aiForward(); return true; }
    if (act === "ai-reset") {   /* 2026-10-09 代表「リセットはできない？」＝この端末の 進み具合だけ 消す（送った 記録は 消えない） */
      if (window.confirm("この端末の 進み具合（つづき・✓）を ぜんぶ 消して、最初からに しますか？\n（先生・代表に 送った 記録は 消えません）")) {
        var pre = (studentName() || "（なまえなし）") + "|", all = readJSON(AI_KEY, {});   /* この人の 分だけ（共用の端末でも ほかの人の 進み具合は 消さない） */
        Object.keys(all).forEach(function (k) { if (k.indexOf(pre) === 0) delete all[k]; });
        writeJSON(AI_KEY, all); toast("リセットしました"); render();
      }
      return true;
    }
    if (!AIS) return false;
    var b = aiBeat();
    if (act === "ai-quit") { aiStop(); aiSave(); AIS = null; go(aiT("back")); return true; }
    if (act === "ai-replay") { if (b.t === "stroke") aiStrokeRun(); else aiEnterBeat(); return true; }
    if (act === "ai-showorder") { var keep = AIS.ink; AIS.strokeAt = 0; aiStrokeRunTrace(b, keep); return true; }
    if (act === "ai-rec") { aiStopMine(); aiRecToggle(); return true; }
    if (act === "ai-sayne" && b.uses) { var u = b.uses[parseInt(el.getAttribute("data-k"), 10)]; if (u) { aiStop(); aiPlay([["ne", u.ne], ["ja", u.ja]], null); } return true; }
    if (act === "ai-pause") {
      AIS.paused = !AIS.paused;
      if (AIS.paused) aiStop(); else if ((b.t === "say" || b.t === "word" || b.t === "nword") && !AIS.speaking) aiForward();
      render(); return true;
    }
    if (act === "ai-clear") { var cv = document.getElementById("aiCv"); if (cv) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); AIS.ink = 0; var nb = document.querySelector('[data-act="ai-next"]'); if (nb) nb.disabled = true; return true; }
    if (act === "ai-pick" && AIS.picked == null) {
      AIS.picked = parseInt(el.getAttribute("data-k"), 10);
      var ok = b.choices[AIS.picked] === b.answer;
      AIS.testTotal++; if (ok) AIS.test++;
      AIS.combo = ok ? (AIS.combo || 0) + 1 : 0;   /* クイズ番組ふう：連続正解 */
      /* ネパール語版は 正解の時 声でほめない＝「ピンポン」だけ（代表 2026-10-05「いいですね が イライラする」） */
      if (ok && AI_MODE === "ne") { aiChime(); aiAuto(900); }
      else aiPlay(ok ? aiOk() : (AIL.ng || [["ne", "होइन, सही उत्तर："]]).concat(b.ne ? [] : b.play), function () { aiAuto(ok ? 600 : 1200); });
      render(); return true;
    }
    if (act === "ai-next") {
      if (b.t === "trace") AIS.traced++;
      aiStop(); aiForward(); return true;
    }
    return false;
  }
  /* なぞる画面で「書く順番」を もう一度 見る（書いた線は 消さない） */
  function aiStrokeRunTrace(b) {
    if (AI_MODE === "ne") {   /* 2026-10-14 なぞる画面と 同じ：字の中を 1画ずつ 赤く うっすら＋ネパール語で 数える（書いた線は 消さない） */
      var at = 1, my = (NH.play = (NH.play || 0) + 1);
      var tick = function () {
        if (NH.play !== my || !AIS || aiBeat() !== b) return;
        var old = view.querySelector(".nh-g"); if (!old) return;
        old.outerHTML = nhGuideSvg(b, at, at - 1);
        nhCount(at, function () { if (at++ < b.paths.length) setTimeout(tick, 350); });   /* 声が おわってから 次の画 */
      };
      tick(); return;
    }
    var svg = document.querySelector(".ai-ghost2");
    if (!svg) return;
    var ps = svg.querySelectorAll("path"), k = 0;
    var one = function () {
      if (k >= ps.length) return;
      var el = ps[k]; el.setAttribute("class", "on now");
      var L = el.getTotalLength(); el.style.strokeDasharray = L; el.style.strokeDashoffset = L; el.getBoundingClientRect();
      el.style.transition = "stroke-dashoffset 1s ease"; el.style.strokeDashoffset = "0";
      var c = b.paths.length ? AIC.scenes[AIS.si].beats.filter(function (x) { return x.t === "stroke"; })[0] : null;
      aiPlay(c ? c.count[k] : [], function () { el.setAttribute("class", "off"); el.style.transition = ""; el.style.strokeDasharray = ""; el.style.strokeDashoffset = ""; k++; setTimeout(one, 250); });
    };
    one();
  }

  /* ---------- 初心者の入口（試作・2026-10-04） ----------
   * 代表「今のプラットフォームは俺仕様。日本語を習ったことがない人向けに。勉強した分だけ日本語を増やして。
   *       漢字は振り仮名を上に。N4 を取り終わるまで徹底」
   * ★画面の ことば（data/ui_words.js）は「習う回」を持つ。進み具合で 見せ方が 3段階に変わる：
   *    習う前〜習った次の回＝日本語が大きく・ネパール語は下に小さく添える／2回あと＝日本語だけ（ネパール語を主役にしない＝2026-10-04 代表）
   * ★漢字は rb() で 必ず上に ふりがな（data/yomi.js）。辞書に無い漢字は 赤い下線で 見つかるようにする（出さないための検査）。
   * ★オリエンテーション中（O1〜O10）は かなで出す。本科（11〜）からは 漢字＋ふりがな。 */
  var YOMI = window.OUKA_YOMI || [];
  var UIW = window.OUKA_UI_WORDS || [];
  var YOMI_IDX = null, RB_MISS = 0;
  var KANJI_RE = /[一-鿿々]/;
  function rb(text) {
    if (!YOMI_IDX) {
      YOMI_IDX = {};
      YOMI.forEach(function (r) { (YOMI_IDX[r[0].charAt(0)] = YOMI_IDX[r[0].charAt(0)] || []).push(r); });
    }
    var s = String(text == null ? "" : text), out = "", i = 0;
    while (i < s.length) {
      var hit = null, list = YOMI_IDX[s.charAt(i)] || [];
      for (var k = 0; k < list.length; k++) if (s.substr(i, list[k][0].length) === list[k][0]) { hit = list[k]; break; }
      if (hit) {
        var at = hit[0].indexOf(hit[1]);
        out += esc(hit[0].slice(0, at)) + "<ruby>" + esc(hit[1]) + "<rt>" + esc(hit[2]) + "</rt></ruby>" + esc(hit[0].slice(at + hit[1].length));
        i += hit[0].length;
      } else if (KANJI_RE.test(s.charAt(i))) {
        RB_MISS++; out += '<span class="no-yomi" title="ふりがな無し">' + esc(s.charAt(i)) + "</span>"; i++;
      } else { out += esc(s.charAt(i)); i++; }
    }
    return out;
  }
  /* 進み具合＝終わった オリエンテーションの回の数（AI先生の授業の記録から）。試作では 見せ方を 切り替えて 確かめられる */
  function begProgress() {
    var sim = settings().beginner_sim;
    if (sim != null && sim !== "") return parseInt(sim, 10);
    var all = readJSON("ouka_ai_lesson_v1", {}), name = studentName() || "（なまえなし）", n = 0;
    for (var i = 1; i <= 10; i++) { var r = all[name + "|O" + i]; if (r && r.done) n = i; else break; }
    if (routeOf() === "skip" && all[name + "|O10"] && all[name + "|O10"].done) n = 10;   /* 近道＝O10 修了テストが おわったら 本科へ */
    return n;
  }
  function W(id, p) {
    var u = null; for (var i = 0; i < UIW.length; i++) if (UIW[i].id === id) u = UIW[i];
    if (!u) return esc(id);
    var ja = u.kanji && p >= 11 ? rb(u.kanji) : esc(u.ja);
    /* 2026-10-04 代表「ネパール語がでかすぎる・日本語が灰色で見えない。携帯で使う。日本語を大きく、ネパール語は補助」
     * ＝日本語はいつも主役（大きく・濃く）。ネパール語は 習って2回あとまで 下に小さく添えるだけ。ネパール語を主役にしない */
    if (p < u.lesson + 2) return '<span class="bw-main">' + ja + '</span><span class="bw-sub ne">' + esc(u.ne) + "</span>";
    return '<span class="bw-main">' + ja + "</span>";
  }
  /* ---------- 全画面のふりがな（2026-10-30 代表「ひらがな振られてない漢字は全部ひらがな振りなさいよ」）----------
   * 辞書＝data/yomi_app.js（_tools/アプリのふりがな辞書.py が 画面に出る文から作る）。人が作った data/yomi.js が先。
   * 画面に描いたあと、文字の部分だけ 漢字の上に <ruby> を 付ける（文の中身は 1文字も 変えない）。
   * ★付けない所＝すでに ruby の中／入力欄／辞書の吹き出し／data-nr（わざと付けない所）。
   * ★辞書に無い漢字は そのまま残し、FU_NO に数える（window.OUKA_NO_YOMI で 見える＝次の辞書づくりで直す）。 */
  var FU = null, FU_NO = {}, FU_TIMER = 0;
  var FU_KJ = /[一-鿿々〆]/, FU_DIGIT = /[0-9０-９]/;
  var FU_SKIP = "ruby,rt,script,style,textarea,input,select,option,[data-nr],.jisho-pop,[contenteditable]";
  window.OUKA_NO_YOMI = FU_NO;
  function furiData() {
    if (FU) return FU;
    var d = window.OUKA_YOMI_APP || (LESSONS && LESSONS.yomi) || (window.OUKA_LESSONS && window.OUKA_LESSONS.yomi) || null;
    if (!d) return null;
    var idx = {};
    function add(w, c) { var h = w.charAt(0); (idx[h] = idx[h] || []).push([w, c]); }
    YOMI.forEach(function (r) { var at = r[0].indexOf(r[1]); add(r[0], r[0].slice(0, at) + r[1] + "{" + r[2] + "}" + r[0].slice(at + r[1].length)); });
    (d.words || []).forEach(function (r) { add(r[0], r[1]); });
    Object.keys(idx).forEach(function (h) { idx[h].sort(function (a, b) { return b[0].length - a[0].length; }); });
    FU = { sent: d.sent || {}, idx: idx, counter: d.counter || {},
           ckeys: Object.keys(d.counter || {}).sort(function (a, b) { return b.length - a.length; }) };
    return FU;
  }
  function furiHtml(c) { return esc(c).replace(/([一-鿿々〆]+)\{([^}]+)\}/g, "<ruby>$1<rt>$2</rt></ruby>"); }
  function furiConv(s, F) {
    var core = s.trim(), lead = s.slice(0, s.indexOf(core)), tail = s.slice(lead.length + core.length);
    if (F.sent[core]) return esc(lead) + furiHtml(F.sent[core]) + esc(tail);
    var out = "", i = 0, n = s.length;
    while (i < n) {
      var ch = s.charAt(i), prev = i > 0 ? s.charAt(i - 1) : "", k, hit = null;
      /* 1人・2人（ひとり・ふたり）。ほかの数は 数える字の表 */
      if ((ch === "1" || ch === "１" || ch === "2" || ch === "２") && s.charAt(i + 1) === "人" && !FU_DIGIT.test(prev)) {
        out += "<ruby>" + esc(ch + "人") + "<rt>" + (ch === "1" || ch === "１" ? "ひとり" : "ふたり") + "</rt></ruby>"; i += 2; continue;
      }
      if (i > 0 && FU_DIGIT.test(prev)) {
        for (k = 0; k < F.ckeys.length; k++) if (s.substr(i, F.ckeys[k].length) === F.ckeys[k]) { hit = F.ckeys[k]; break; }
        if (hit) { out += "<ruby>" + esc(hit) + "<rt>" + esc(F.counter[hit]) + "</rt></ruby>"; i += hit.length; continue; }
      }
      if (!FU_KJ.test(ch)) { out += esc(ch); i++; continue; }
      var list = F.idx[ch] || [];
      for (k = 0; k < list.length; k++) if (s.substr(i, list[k][0].length) === list[k][0]) { hit = list[k]; break; }
      if (hit) { out += furiHtml(hit[1]); i += hit[0].length; continue; }
      FU_NO[ch] = (FU_NO[ch] || 0) + 1; out += esc(ch); i++;
    }
    return out.indexOf("<ruby>") < 0 ? null : out;
  }
  function furiRun() {
    FU_TIMER = 0;
    var F = furiData(); if (!F) return;
    [view, document.querySelector(".topbar")].forEach(function (root) {
      if (!root) return;
      var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, list = [];
      while ((n = w.nextNode())) if (FU_KJ.test(n.nodeValue)) list.push(n);
      list.forEach(function (t) {
        var p = t.parentNode;
        if (!p || !p.closest || p.closest(FU_SKIP)) return;
        var h = furiConv(t.nodeValue, F);
        if (h === null) return;
        var tpl = document.createElement("template"); tpl.innerHTML = h;
        /* grid / flex の入れ物の直下では、文字と <ruby> が 別々の枠になって 縦に積まれる（2026-11-06 生徒ホーム・ドリル等）。
         * 1つの <span> で包めば 元の「文字1つ＝枠1つ」のまま */
        var pd = getComputedStyle(p).display;
        if (pd.indexOf("flex") >= 0 || pd.indexOf("grid") >= 0) { var wr = document.createElement("span"); wr.className = "furi-w"; wr.appendChild(tpl.content); p.replaceChild(wr, t); }
        else p.replaceChild(tpl.content, t);
      });
    });
  }
  function furiSoon() { if (!FU_TIMER) FU_TIMER = setTimeout(furiRun, 30); }
  if (window.MutationObserver) new MutationObserver(furiSoon).observe(view, { childList: true, subtree: true });
  furiSoon();

  /* ---------- 面接の れんしゅう（2026-11-11 代表「生徒用に面接練習。どこに住んでますかの答え方を
   *   フランク／きっちり／難しい の3つ置いて、どんどん勉強していく形で。面接用の勉強にも使う」）----------
   * 中身＝data/interview_prep.js（正本＝_tools/面接練習を作る.py）。27問 × 3つの答え。ネパール語は まだ入れない（マドゥ先生の確認後）。
   * 流れ＝①きく → ②3つの答えを 読む・聞く・声に出す → ③ならべかえ → ④自分の答えを つくる → 全部できたら「できた」
   *       → 面接ごっこ（8問・30秒で答える → お手本 → ○△×を 自分で つける）→ 今日の れんしゅう（まだの3問＋ふくしゅう1問）
   * ★記録は この たんまつの 中だけ（localStorage）。「自分の答え」は 個人の話なので 先生にも 送らない。
   * ★うその経歴を作らせない／お金だけを理由にしない／就職・ビザを 約束しない（SOP/面接対策_体系化.md）。 */
  var IVP_KEY = "ouka_interview_prep_v1";
  var IVP_Q = null, IVP_MOCK = null, IVP_TIMER = 0, IVP_DRAFT = {};
  function ivpData() { var d = (LESSONS && LESSONS.interview_prep) || window.OUKA_INTERVIEW_PREP || null; return d && d.questions && d.questions.length ? d : null; }
  function ivpF(s) { return s.replace(/([一-鿿々〆]+)\{([^}]+)\}/g, "<ruby>$1<rt>$2</rt></ruby>"); }
  function ivpPlain(s) { return String(s == null ? "" : s).replace(/\{[^}]*\}/g, "").replace(/[【】]/g, ""); }
  function ivpH(s) { return furiHtml(String(s == null ? "" : s)).replace(/【([\s\S]*?)】/g, '<mark class="ivp-slot">$1</mark>'); }
  function ivpMe() { var a = readJSON(IVP_KEY, {}); return a[studentName() || "（なまえなし）"] || { q: {}, mock: [] }; }
  function ivpSave(me) { var a = readJSON(IVP_KEY, {}); a[studentName() || "（なまえなし）"] = me; writeJSON(IVP_KEY, a); }
  function ivpRec(me, id) { var r = me.q[id] || {}; return { s: (r.s && r.s.length === 3 ? r.s : [0, 0, 0]), o: r.o ? 1 : 0, m: r.m || "", mk: r.mk || "", t: r.t || 0 }; }
  function ivpDone(r) { return r.s[1] >= 3 && !!r.o && !!r.m; }
  function ivpTouched(r) { return r.s[0] + r.s[1] + r.s[2] > 0 || !!r.o || !!r.m || !!r.mk; }
  function ivpTouch(id, fn) { var me = ivpMe(), r = ivpRec(me, id); fn(r); r.t = Date.now(); me.q[id] = r; ivpSave(me); }
  function ivpStatus(r) { return ivpDone(r) ? ["done", "できた ✓"] : ivpTouched(r) ? ["doing", "れんしゅう中"] : ["new", "まだ"]; }
  function ivpDots(c) { c = c || 0; var n = Math.min(c, 3); return new Array(n + 1).join("●") + new Array(4 - n).join("○") + (c > 3 ? " ×" + c : ""); }
  function ivpMark(m) { return m === "o" ? "○" : m === "t" ? "△" : m === "x" ? "×" : "－"; }
  function ivpStash() { var t = document.getElementById("ivpMine"); if (t) IVP_DRAFT[t.getAttribute("data-id")] = t.value; }
  function ivpRerender() { ivpStash(); render(); }
  function ivpSpeak(t, rate) {
    try {
      if (!window.speechSynthesis) { toast("この たんまつでは 声が 出ません"); return; }
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(t); u.lang = "ja-JP"; u.rate = rate || 0.85;
      var v = speechSynthesis.getVoices().filter(function (x) { return /^ja/i.test(x.lang); })[0];
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) { /* 声が無い端末では鳴らない */ }
  }
  function ivpSayBtn(text, rate, label) {
    return '<button class="btn btn-sm" data-act="ivp-say" data-t="' + esc(ivpPlain(text)) + '" data-r="' + rate + '">' + label + "</button>";
  }
  function ivpToday(D, me) {
    var todo = D.questions.filter(function (q) { return !ivpDone(ivpRec(me, q.id)); }).slice(0, 3);
    var rev = D.questions.filter(function (q) { var r = ivpRec(me, q.id); return ivpDone(r) && r.mk !== "o"; })
      .sort(function (a, b) { return ivpRec(me, a.id).t - ivpRec(me, b.id).t; })[0] || null;
    return { todo: todo, review: rev };
  }
  function ivpRow(D, me, q, tag) {
    var n = D.questions.indexOf(q) + 1, st = ivpStatus(ivpRec(me, q.id));
    return '<a class="cand ivp-row" href="#/student/interview/' + n + '"><span class="ivp-no">' + n + '</span><span class="ivp-q">' + ivpH(q.q) + "</span>" +
      (tag ? '<span class="ivp-chip ivp-doing">' + tag + "</span>" : "") + '<span class="ivp-chip ivp-' + st[0] + '">' + st[1] + "</span></a>";
  }

  function renderInterviewPrep(n, sub) {
    if (!ivpData()) { view.innerHTML = '<section class="lesson"><div class="soon"><p>まだ中身がありません。</p></div></section>'; return; }
    if (sub !== "mock") { clearInterval(IVP_TIMER); }
    if (sub === "mock") return renderInterviewMock();
    return n ? renderInterviewQ(n) : renderInterviewHome();
  }

  function renderInterviewHome() {
    var D = ivpData(), me = ivpMe();
    headName.textContent = "面接の れんしゅう";
    var done = D.questions.filter(function (q) { return ivpDone(ivpRec(me, q.id)); }).length, tot = D.questions.length;
    var T = ivpToday(D, me);
    var today = T.todo.map(function (q) { return ivpRow(D, me, q, ""); }).join("") + (T.review ? ivpRow(D, me, T.review, "ふくしゅう") : "");
    var mockBtn = IVP_MOCK && !IVP_MOCK.fin ? "面接{めんせつ}ごっこ（つづき）" : "面接{めんせつ}ごっこ（8問{もん}）";
    var stages = D.stages.map(function (s) {
      var qs = D.questions.filter(function (q) { return q.st === s.id; });
      var d = qs.filter(function (q) { return ivpDone(ivpRec(me, q.id)); }).length;
      return '<h2 class="sec-h">' + ivpH(s.title) + ' <small class="muted">' + ivpH(s.sub) + "　" + d + " / " + qs.length + "</small></h2>" +
        '<div class="cand-grid">' + qs.map(function (q) { return ivpRow(D, me, q, ""); }).join("") + "</div>";
    }).join("");
    view.innerHTML = ivpF('<section class="lesson ivp"><div class="home-head"><h1>面接{めんせつ}の れんしゅう</h1>') +
      '<div class="tools"><a class="btn btn-sm" href="#/student">← 生徒・学習</a></div></div>' +
      '<p class="small ivp-intro">面接{めんせつ}の 質問{しつもん}ごとに、<b>こたえ方{かた}が 3つ</b> あります。　<b>① やさしい（フランク）</b>　<b>② きっちり</b>　<b>③ むずかしい</b>。 ふつうは <b>②</b>が 言{い}えれば 面接{めんせつ}で 通{つう}じます。 ①は 最低{さいてい}ライン、③は 言{い}えたらほめられます。</p>'
        .replace(/([一-鿿々〆]+)\{([^}]+)\}/g, "<ruby>$1<rt>$2</rt></ruby>") +
      '<div class="box ivp-sum">できた <b>' + done + "</b> / " + tot + '<div class="ivp-bar"><i style="width:' + Math.round(done * 100 / tot) + '%"></i></div></div>' +
      ivpF('<h2 class="sec-h">今日{きょう}の れんしゅう</h2>') +
      (today ? '<div class="cand-grid">' + today + "</div>" : ivpF('<div class="box">ぜんぶ できました！ 面接{めんせつ}ごっこで ふくしゅうしよう。</div>')) +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="ivp-mockgo">' + ivpF(mockBtn) + "</button></div>" +
      stages +
      ivpF('<p class="muted small">この れんしゅうの 記録{きろく}は、この たんまつの 中{なか}だけに 残{のこ}ります。「自分{じぶん}の こたえ」は 先生{せんせい}にも 送{おく}られません。</p></section>');
  }

  function renderInterviewQ(n) {
    var D = ivpData(), q = D.questions[n - 1];
    if (!q) { go("#/student/interview"); return; }
    var me = ivpMe(), r = ivpRec(me, q.id), st = ivpStatus(r);
    headName.textContent = "面接の れんしゅう / " + n;
    var nav = '<div class="day-nav">' +
      (n > 1 ? '<a class="btn btn-sm" href="#/student/interview/' + (n - 1) + '">← まえ</a>' : '<span class="btn btn-sm btn-soon">←</span>') +
      '<a class="btn btn-sm" href="#/student/interview">一覧</a>' +
      (n < D.questions.length ? '<a class="btn btn-sm" href="#/student/interview/' + (n + 1) + '">つぎ →</a>' : '<span class="btn btn-sm btn-soon">→</span>') + "</div>";
    var cards = q.a.map(function (a) {
      var L = D.levels[a.k - 1], mark = a.k === 1 ? "①" : a.k === 2 ? "②" : "③";
      return '<div class="ivp-card ivp-l' + a.k + '"><div class="ivp-lv"><b>' + mark + " " + ivpH(L.name) + "</b></div>" +
        '<div class="ivp-tx">' + ivpH(a.t) + "</div>" +
        (a.k === 2 ? '<div class="muted small ivp-en" data-nr>' + esc(q.e2) + "</div>" : "") +
        '<div class="muted small">' + ivpH(L.note) + "</div>" +
        '<div class="ivp-btns">' + ivpSayBtn(a.t, 0.85, "🔊 きく") + ivpSayBtn(a.t, 0.6, "🐢 ゆっくり") +
        '<button class="btn btn-sm btn-primary" data-act="ivp-said" data-id="' + q.id + '" data-k="' + a.k + ivpF('">声{こえ}に出{だ}して 言{い}った ✓</button>') +
        '<span class="ivp-dots" data-k="' + a.k + '">' + ivpDots(r.s[a.k - 1]) + "</span></div>" +
        (a.k === 2 ? ivpF('<div class="muted small">②は 3回 言{い}えたら OK（● ● ●）。</div>') : "") + "</div>";
    }).join("");
    /* ならべかえ（②の文を ただしい じゅんばんに） */
    var l2 = q.a[1].t, sents = l2.split("。").filter(function (x) { return x.length; }).map(function (x) { return x + "。"; });
    if (!IVP_Q || IVP_Q.id !== q.id) {
      IVP_Q = null;
    }
    var quiz;
    if (r.o && !IVP_Q) {
      quiz = '<div class="box ivp-ok">ならべかえ できた ✓ 　<button class="btn btn-sm" data-act="ivp-requiz" data-id="' + q.id + '">もう一度</button></div>';
    } else {
      if (!IVP_Q) {
        var idx = sents.map(function (_, i) { return i; }), tries = 0;
        do { idx.sort(function () { return Math.random() - 0.5; }); tries++; } while (tries < 20 && idx.every(function (v, i) { return v === i; }));
        IVP_Q = { id: q.id, order: idx, picked: [], miss: 0 };
      }
      var done = IVP_Q.picked.length === sents.length;
      quiz = ivpF('<p class="small">② の 文{ぶん}を、ただしい じゅんばんに ならべよう。（さいしょは「けつろん」）</p>') +
        '<div class="ivp-picked">' + (IVP_Q.picked.length ? IVP_Q.picked.map(function (i, k) { return '<div class="ivp-ps"><b>' + (k + 1) + "</b> " + ivpH(sents[i]) + "</div>"; }).join("") : '<span class="muted small">ここに ならびます</span>') + "</div>" +
        (done ? "" : '<div class="ivp-pool">' + IVP_Q.order.filter(function (i) { return IVP_Q.picked.indexOf(i) < 0; }).map(function (i) {
          return '<button class="btn ivp-chipbtn" data-act="ivp-pick" data-id="' + q.id + '" data-i="' + i + '">' + ivpH(sents[i]) + "</button>";
        }).join("") + "</div>") +
        '<div class="ivp-btns"><button class="btn btn-sm" data-act="ivp-requiz" data-id="' + q.id + '">やりなおし</button></div>';
    }
    var draft = IVP_DRAFT[q.id] != null ? IVP_DRAFT[q.id] : (r.m || ivpPlain(l2));
    var mine = ivpF('<p class="small">②を 見{み}ながら、<mark class="ivp-slot">黄色{きいろ}</mark>の ところを <b>自分{じぶん}の ほんとうの ことば</b>に かえて 書{か}きます。うその ことは 書{か}きません。</p>') +
      '<textarea id="ivpMine" class="ivp-ta" rows="6" data-id="' + q.id + '">' + esc(draft) + "</textarea>" +
      '<div class="ivp-btns"><button class="btn btn-primary" data-act="ivp-savem" data-id="' + q.id + '">ほぞん</button><button class="btn" data-act="ivp-sayme">🔊 じぶんの こたえを きく</button>' +
      (r.m ? '<span class="ivp-chip ivp-done">ほぞん ずみ ✓</span>' : "") + "</div>";
    var steps = '<div class="ivp-steps">' +
      '<span class="' + (r.s[1] >= 3 ? "on" : "") + ivpF('">② 3回 言{い}う</span>') +
      '<span class="' + (r.o ? "on" : "") + '">ならべかえ</span><span class="' + (r.m ? "on" : "") + ivpF('">自分{じぶん}の こたえ</span></div>');
    view.innerHTML = '<section class="lesson ivp">' + nav +
      ivpF('<div class="ivp-ask"><span class="ivp-who">面接官{めんせつかん}</span><div class="ivp-qt">') + ivpH(q.q) + "</div>" +
      '<div class="ivp-btns">' + ivpSayBtn(q.q, 0.85, "🔊 しつもんを きく") + '<span class="ivp-chip ivp-' + st[0] + '">' + st[1] + "</span></div>" +
      '<div class="muted small" data-nr>' + esc(q.en) + "</div></div>" + steps +
      (ivpDone(r) ? '<div class="box ivp-ok">🎉 この しつもんは できた！' + (n < D.questions.length ? ' <a class="btn btn-sm btn-primary" href="#/student/interview/' + (n + 1) + '">つぎの しつもん →</a>' : ' <button class="btn btn-sm btn-primary" data-act="ivp-mockgo">面接ごっこへ →</button>') + "</div>" : "") +
      ivpF('<h2 class="sec-h">こたえ方{かた}　3つ</h2>') +
      '<p class="muted small">' + furiHtml("【黄色{きいろ}の ところ】は 人{ひと}に よって かわります。自分{じぶん}の ことばに かえて 言{い}います。").replace(/【([\s\S]*?)】/g, '<mark class="ivp-slot">$1</mark>') + "</p>" + cards +
      '<div class="box ivp-tip">💡 ' + ivpH(q.tip) + "</div>" +
      (q.ng ? '<div class="box ivp-ng"><b>× NG</b>　「' + ivpH(q.ng.t) + "」<br>" + ivpH(q.ng.why) + "</div>" : "") +
      '<h2 class="sec-h">ならべかえ</h2>' + quiz +
      '<h2 class="sec-h">' + furiHtml("自分{じぶん}の こたえ") + "</h2>" + mine +
      '<div class="start-btns"><a class="btn" href="#/student/interview">一覧へ</a><button class="btn btn-primary" data-act="ivp-mockgo">面接ごっこ</button></div></section>';
  }

  /* ---------- 面接ごっこ（8問） ---------- */
  function ivpMockStart() {
    var D = ivpData(), me = ivpMe(), ids = D.questions.map(function (q) { return q.id; });
    var mid = ids.slice(1, -1), seen = mid.filter(function (id) { return ivpTouched(ivpRec(me, id)); });
    var pool = (seen.length >= 6 ? seen : mid).slice().sort(function () { return Math.random() - 0.5; }).slice(0, 6);
    IVP_MOCK = { ids: [ids[0]].concat(pool, [ids[ids.length - 1]]), i: 0, shown: false, marks: {}, fin: false };
  }
  function renderInterviewMock() {
    var D = ivpData(), me = ivpMe();
    if (!IVP_MOCK) ivpMockStart();
    var M = IVP_MOCK, byId = {}, num = {};
    D.questions.forEach(function (q, k) { byId[q.id] = q; num[q.id] = k + 1; });
    headName.textContent = "面接ごっこ";
    var top = ivpF('<div class="nh-top"><a class="btn btn-sm" href="#/student/interview">← 一覧</a><b>面接{めんせつ}ごっこ</b></div>');
    if (M.i >= M.ids.length) {
      clearInterval(IVP_TIMER);
      if (!M.fin) { M.fin = true; var m2 = ivpMe(); m2.mock = (m2.mock || []).concat([{ t: Date.now(), marks: M.marks }]).slice(-20); ivpSave(m2); }
      var cnt = { o: 0, t: 0, x: 0 }, weak = [];
      var rows = M.ids.map(function (id) {
        var mk = M.marks[id] || "x"; cnt[mk]++; if (mk !== "o") weak.push(id);
        return '<a class="cand ivp-row" href="#/student/interview/' + num[id] + '"><span class="ivp-no">' + ivpMark(mk) + '</span><span class="ivp-q">' + ivpH(byId[id].q) + "</span></a>";
      }).join("");
      view.innerHTML = '<section class="lesson ivp">' + top + '<h1 class="mn-t">' + furiHtml("おつかれさま！") + '</h1><div class="box ivp-sum">○ <b>' + cnt.o + "</b>　△ <b>" + cnt.t + "</b>　× <b>" + cnt.x + "</b>（" + M.ids.length + "問）</div>" +
        (weak.length ? '<p class="small">' + furiHtml("△と×の しつもんを もう一度{いちど} れんしゅうしよう。") + "</p>" : '<p class="small">ぜんぶ ○！ すごい！</p>') +
        '<div class="cand-grid">' + rows + '</div><div class="start-btns"><button class="btn btn-primary btn-xl" data-act="ivp-mockreset">もう一回 面接ごっこ</button></div></section>';
      return;
    }
    var id = M.ids[M.i], q = byId[id], r = ivpRec(me, id);
    var prog = '<div class="ivp-sum box">' + (M.i + 1) + " / " + M.ids.length + '<div class="ivp-bar"><i style="width:' + Math.round(M.i * 100 / M.ids.length) + '%"></i></div></div>';
    var ask = ivpF('<div class="ivp-ask"><span class="ivp-who">面接官{めんせつかん}</span><div class="ivp-qt">') + ivpH(q.q) + "</div>" +
      '<div class="ivp-btns">' + ivpSayBtn(q.q, 0.85, "🔊 もう一度 きく") + "</div></div>";
    var body;
    if (!M.shown) {
      body = '<div class="box ivp-think">' + furiHtml("声{こえ}に出{だ}して こたえよう。") + ' <b id="ivpTimer">30 びょう</b></div>' +
        '<div class="start-btns"><button class="btn btn-primary btn-xl" data-act="ivp-mockshow">' + furiHtml("お手本{てほん}を 見{み}る") + "</button></div>";
      clearInterval(IVP_TIMER);
      var left = 30;
      IVP_TIMER = setInterval(function () {
        var e = document.getElementById("ivpTimer");
        if (!e) { clearInterval(IVP_TIMER); return; }
        left--; e.textContent = left > 0 ? left + " びょう" : "おわり。お手本を見よう";
        if (left <= 0) clearInterval(IVP_TIMER);
      }, 1000);
    } else {
      clearInterval(IVP_TIMER);
      body = (r.m ? '<div class="ivp-card ivp-mine"><div class="ivp-lv"><b>' + furiHtml("自分{じぶん}の こたえ") + '</b></div><div class="ivp-tx">' + esc(r.m).replace(/\n/g, "<br>") + "</div></div>" : "") +
        '<div class="ivp-card ivp-l2"><div class="ivp-lv"><b>② ' + ivpH(D.levels[1].name) + '</b></div><div class="ivp-tx">' + ivpH(q.a[1].t) + '</div><div class="muted small" data-nr>' + esc(q.e2) + "</div>" +
        '<div class="ivp-btns">' + ivpSayBtn(q.a[1].t, 0.85, "🔊 きく") + "</div></div>" +
        ivpF('<details class="ivp-more"><summary>① と ③ も 見{み}る</summary>') +
        [0, 2].map(function (k) { return '<div class="ivp-card ivp-l' + (k + 1) + '"><div class="ivp-lv"><b>' + (k ? "③ " : "① ") + ivpH(D.levels[k].name) + '</b></div><div class="ivp-tx">' + ivpH(q.a[k].t) + "</div></div>"; }).join("") + "</details>" +
        '<p class="small">' + furiHtml("言{い}えましたか？ 自分{じぶん}で えらびます。") + '</p><div class="ivp-rate">' +
        '<button class="btn btn-xl" data-act="ivp-mark" data-m="o">○ ' + furiHtml("言{い}えた") + '</button><button class="btn btn-xl" data-act="ivp-mark" data-m="t">△ ' + furiHtml("少{すこ}し") + '</button><button class="btn btn-xl" data-act="ivp-mark" data-m="x">× ' + furiHtml("言{い}えなかった") + "</button></div>";
    }
    view.innerHTML = '<section class="lesson ivp">' + top + prog + ask + body + "</section>";
  }

  function ivpAct(act, el) {
    var D = ivpData(); if (!D) return false;
    var id = el.getAttribute("data-id");
    if (act === "ivp-say") { ivpSpeak(el.getAttribute("data-t"), parseFloat(el.getAttribute("data-r")) || 0.85); return true; }
    if (act === "ivp-sayme") { var t = document.getElementById("ivpMine"); if (t && t.value.trim()) ivpSpeak(t.value, 0.85); return true; }
    if (act === "ivp-said") {
      var k = parseInt(el.getAttribute("data-k"), 10), before = ivpDone(ivpRec(ivpMe(), id));
      ivpTouch(id, function (r) { r.s[k - 1] = (r.s[k - 1] || 0) + 1; });
      var r2 = ivpRec(ivpMe(), id), d = document.querySelector('.ivp-dots[data-k="' + k + '"]');
      if (d) d.textContent = ivpDots(r2.s[k - 1]);
      if (ivpDone(r2) !== before || r2.s[1] === 3 && k === 2) ivpRerender();
      return true;
    }
    if (act === "ivp-pick") {
      var q = D.questions.filter(function (x) { return x.id === id; })[0], i = parseInt(el.getAttribute("data-i"), 10);
      var sents = q.a[1].t.split("。").filter(function (x) { return x.length; });
      if (!IVP_Q || IVP_Q.id !== id) return true;
      if (i === IVP_Q.picked.length) {
        IVP_Q.picked.push(i);
        if (IVP_Q.picked.length === sents.length) { ivpTouch(id, function (r) { r.o = 1; }); IVP_Q = null; toast("できた！ ならべかえ OK"); }
      } else { IVP_Q.miss++; toast("ちがいます。さいしょは「けつろん」です"); }
      ivpRerender(); return true;
    }
    if (act === "ivp-requiz") { ivpForceQuiz(D, id); ivpRerender(); return true; }
    if (act === "ivp-mockgo") { if (!IVP_MOCK || IVP_MOCK.fin) ivpMockStart(); go("#/student/interview/0/mock"); return true; }
    if (act === "ivp-savem") {
      var ta = document.getElementById("ivpMine"), q2 = D.questions.filter(function (x) { return x.id === id; })[0];
      var v = ta ? ta.value.trim() : "";
      if (!v) { toast("こたえを 書いてください"); return true; }
      if (v === ivpPlain(q2.a[1].t)) { toast("まだ サンプルの ままです。じぶんの ことばに かえましょう"); return true; }
      ivpTouch(id, function (r) { r.m = v; }); delete IVP_DRAFT[id]; toast("ほぞんしました"); ivpRerender(); return true;
    }
    if (act === "ivp-mockshow") { if (IVP_MOCK) { IVP_MOCK.shown = true; render(); } return true; }
    if (act === "ivp-mark" && IVP_MOCK) {
      var mk = el.getAttribute("data-m"), cur = IVP_MOCK.ids[IVP_MOCK.i];
      IVP_MOCK.marks[cur] = mk; ivpTouch(cur, function (r) { r.mk = mk; });
      IVP_MOCK.i++; IVP_MOCK.shown = false; render();
      if (IVP_MOCK.i < IVP_MOCK.ids.length) { var nq = D.questions.filter(function (x) { return x.id === IVP_MOCK.ids[IVP_MOCK.i]; })[0]; if (nq) ivpSpeak(ivpPlain(nq.q), 0.85); }
      return true;
    }
    if (act === "ivp-mockreset") { clearInterval(IVP_TIMER); ivpMockStart(); render(); return true; }
    return false;
  }
  /* 「もう一度」「やりなおし」＝ならべかえを 最初から（できた印は 消さない） */
  function ivpForceQuiz(D, id) {
    var q = D.questions.filter(function (x) { return x.id === id; })[0]; if (!q) return;
    var n = q.a[1].t.split("。").filter(function (x) { return x.length; }).length, idx = [], i, tries = 0;
    for (i = 0; i < n; i++) idx.push(i);
    do { idx.sort(function () { return Math.random() - 0.5; }); tries++; } while (tries < 20 && idx.every(function (v, k) { return v === k; }));
    IVP_Q = { id: id, order: idx, picked: [], miss: 0 };
  }

  /* ---------- あいうえお（声で）・2026-10-13 試作 ----------
   * 代表「いちばん最初に あいうえお を教える欄 → オリエンテーション → 本科。オリエンを飛ばす道も」
   *       「音を読み取って ち を さ にしてないか（ちがいます／さがします）」
   * 中身＝data/kana_start.js（正本＝_tools/あいうえお.py）。聞き取り＝このMacの中の音声認識（_tools/発音チェック.py・/asr）。
   * ★1字（あ・い…）は 機械が 聞き取れない＝判定しない。お手本 → 自分の声 を 続けて流して 本人が 聞き比べる。
   * ★判定は 2拍以上の ことばだけ。「い が え に 聞こえました」と 字で 返す。まちがえる事も ある＝点数・Level には 使わない。
   * ★声は このMacの中で 聞いたら すぐ消す（外にも AIの会社にも 出さない）。Macの外（オンライン版）では 判定しない＝動くふりをしない。 */
  var KD = window.OUKA_KANA_START || null;
  var KANA_KEY = "ouka_kana_v1", ROUTE_KEY = "ouka_route_v1";
  var KS = null, KANA_ASR = null, PENDING_AI = null;
  function kanaSaved() { var a = readJSON(KANA_KEY, {}); return a[studentName() || "（なまえなし）"] || { kana: {}, words: {} }; }
  function kanaSave(v) { var a = readJSON(KANA_KEY, {}); a[studentName() || "（なまえなし）"] = v; writeJSON(KANA_KEY, a); }
  function kanaDone() { return !!kanaSaved().done; }
  function routeOf() { var a = readJSON(ROUTE_KEY, {}); return a[studentName() || "（なまえなし）"] || "full"; }
  function routeSet(v) { var a = readJSON(ROUTE_KEY, {}); a[studentName() || "（なまえなし）"] = v; writeJSON(ROUTE_KEY, a); }
  function kanaAsrPing() {
    if (KANA_ASR !== null || location.protocol === "file:" || ONLINE) { if (KANA_ASR === null) KANA_ASR = false; return; }
    KANA_ASR = "wait";
    fetch("asr-ping", { cache: "no-store" }).then(function (r) { return r.json(); })
      .then(function (j) { KANA_ASR = !!(j && j.ok); if (route().item === "kana") render(); })
      .catch(function () { KANA_ASR = false; if (route().item === "kana") render(); });
  }
  function kanaPlay(src, then) {
    var a = new Audio(src);
    a.onended = a.onerror = function () { if (then) then(); };
    a.play().catch(function () { if (then) then(); });
  }
  function kanaItem(kind, i) {
    if (kind === "k") return { want: KD.kana[i].k, audio: KD.kana[i].audio, judge: false };
    if (kind === "w") return { want: KD.words[i].w, audio: KD.words[i].audio, judge: true };
    var p = KD.pairs[Math.floor(i / 2)][i % 2 ? "b" : "a"];
    return { want: p.w, audio: p.audio, judge: true };
  }
  function kanaResultHtml(r) {
    if (!r) return "";
    if (r.wait) return '<div class="kn-res wait">🎧 聞いています…<small>（このMacの中で 聞いています）</small></div>';
    if (r.nojudge) return '<div class="kn-res">🔊 お手本 → 🎙️ あなたの声。同じに 聞こえますか？<small>Same sound?</small></div>';
    if (!r.ok_server) return '<div class="kn-res">機械が 聞けませんでした。お手本と 聞き比べてください。</div>';
    if (r.ok) return '<div class="kn-res ok">✓ 「' + esc(r.heard_kana) + '」と 聞こえました<small>Heard correctly</small></div>';
    if (!r.heard_kana) return '<div class="kn-res ng">声が 聞き取れませんでした。もう少し 大きく、ゆっくり。<small>Say it louder and slower</small></div>';
    var d = (r.diffs || []).map(function (x) {
      if (x.kind === "replace") return "「<b>" + esc(x.want) + "</b>」が「<b>" + esc(x.got) + "</b>」に 聞こえました";
      if (x.kind === "delete") return "「<b>" + esc(x.want) + "</b>」が 聞こえませんでした";
      return "「<b>" + esc(x.got) + "</b>」が 多く 聞こえました";
    }).join("<br>");
    return '<div class="kn-res ng">聞こえた：「' + esc(r.heard_kana) + "」<br>" + d + '<small>もう一度 お手本を 聞いて 言ってみよう</small></div>';
  }
  function kanaRow(kind, i, big, sub) {
    var key = kind + i, it = kanaItem(kind, i), tk = (KS.takes[key] || []), res = KS.res[key], rec = KS.rec === key;
    return '<div class="kn-row' + (res && res.ok ? " is-ok" : "") + '"><div class="kn-big">' + esc(big) + "</div>" +
      '<div class="kn-sub">' + sub + "</div>" +
      '<div class="kn-btns"><button class="btn" data-act="kn-model" data-k="' + key + '">🔊 お手本</button>' +
      '<button class="btn ' + (rec ? "is-rec" : "btn-primary") + '" data-act="kn-rec" data-k="' + key + '"' + (KS.rec && !rec ? " disabled" : "") + ">" + (rec ? "■ とめる" : "🎙️ 言う") + "</button>" +
      (tk.length ? '<button class="btn" data-act="kn-mine" data-k="' + key + '">▶ 自分の声</button>' : "") + "</div>" +
      (rec ? '<div class="ai-meter"><i id="knMeter"></i></div>' : "") + kanaResultHtml(res) + "</div>";
  }
  function renderKanaStart() {
    headName.textContent = "あいうえお（声で）・しさく";
    if (!KD) {
      view.innerHTML = '<section class="start"><div class="soon"><p><b>あいうえお の データが 入っていません。</b></p>' +
        "<p class='muted'>パソコンで <code>python3 OUKA_INTERVIEW_APP/_tools/あいうえお.py</code> を 実行すると 入ります。</p></div></section>";
      return;
    }
    if (!KS) { var sv = kanaSaved(); KS = { takes: {}, res: {}, rec: "", sv: sv }; }
    kanaAsrPing();
    var okN = KD.words.filter(function (w, i) { var r = KS.res["w" + i]; return (r && r.ok) || (KS.sv.words || {})[w.w]; }).length;
    var triedAll = KD.words.every(function (w, i) { return (KS.takes["w" + i] || []).length || (KS.sv.words || {})[w.w] !== undefined; });
    var canDone = KANA_ASR === true ? okN >= KD.pass_words : triedAll;
    var asrNote = KANA_ASR === true ? '<div class="kn-asr on">🎧 このMacが 聞いて「どの字が ちがったか」を 教えます（声は 外に 出しません）</div>'
      : KANA_ASR === "wait" ? '<div class="kn-asr">🎧 しらべています…</div>'
      : '<div class="kn-asr off">🎧 いまは 機械の 聞き取りが ありません（学校のMacで 開いた時だけ）。お手本と 聞き比べて 進めます。</div>';
    view.innerHTML = '<section class="lesson hw2 kn">' +
      '<a class="btn btn-sm" href="#/student/start">← もどる</a>' +
      '<h1 class="kn-h">あいうえお <small>まず 声で</small></h1>' + asrNote +
      '<h2 class="kn-h2">① 字 <small>お手本 → 言う → 聞き比べ（1字は 機械が 聞き分けられないので 自分の耳で）</small></h2>' +
      KD.kana.map(function (x, i) { return kanaRow("k", i, x.k, esc(x.roma) + ' <span class="ne">' + esc(x.ne) + "</span><br><small>" + esc(x.tip) + " / " + esc(x.tip_en) + "</small>"); }).join("") +
      '<h2 class="kn-h2">② ことば <small>言うと 機械が 聞きます（' + KD.pass_words + "つ ✓ で つぎへ）</small></h2>" +
      KD.words.map(function (x, i) { return kanaRow("w", i, x.w, (x.ne ? '<span class="ne">' + esc(x.ne) + "</span> · " : "") + esc(x.en)); }).join("") +
      '<h2 class="kn-h2">③ まちがえやすい音 <small>（しさく）</small></h2>' +
      KD.pairs.map(function (p, j) {
        return '<div class="kn-pair-note">' + esc(p.note) + " / " + esc(p.note_en) + "</div>" +
          kanaRow("p", j * 2, p.a.w, esc(p.a.en)) + kanaRow("p", j * 2 + 1, p.b.w, esc(p.b.en));
      }).join("") +
      '<div class="kn-done">' + (KS.sv.done ? "✓ おわりました。" : "✓ " + okN + " / " + KD.words.length) +
        '<button class="btn btn-primary btn-xl hw-wide" data-act="kn-finish"' + (canDone || KS.sv.done ? "" : " disabled") + ">つぎへ ▶ オリエンテーション</button></div>" +
      '<p class="muted small">' + esc(KD.note) + "</p></section>";
  }
  function kanaRecToggle(key) {
    if (KS.rec) { if (KS.mr && KS.mr.state === "recording") KS.mr.stop(); return; }
    if (!canRecord()) { toast("この端末では録音できません"); return; }
    var it = kanaItem(key.charAt(0), parseInt(key.slice(1), 10));
    var actx = null;
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.resume) actx.resume(); } catch (e) { actx = null; }
    /* マイクの無い端末で 声が 小さい・こもる 対策＝ブラウザの 雑音カット・自動音量を 必ず つける */
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      var chunks = [], mr = new MediaRecorder(stream), an = null, buf = null, raf = 0;
      try { an = actx.createAnalyser(); an.fftSize = 1024; buf = new Float32Array(an.fftSize); actx.createMediaStreamSource(stream).connect(an); } catch (e) { an = null; }
      var meter = function () {
        if (!an) return; an.getFloatTimeDomainData(buf);
        var s = 0; for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i];
        var m = document.getElementById("knMeter"); if (m) m.style.width = Math.min(100, Math.round(Math.sqrt(s / buf.length) * 600)) + "%";
        raf = requestAnimationFrame(meter);
      };
      KS.mr = mr; KS.rec = key;
      mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = function () {
        cancelAnimationFrame(raf); stream.getTracks().forEach(function (t) { t.stop(); }); if (actx) actx.close();
        if (!KS) return;
        KS.rec = "";
        if (!chunks.length) { render(); return; }
        var blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" }), url = URL.createObjectURL(blob);
        (KS.takes[key] = KS.takes[key] || []).push(url);
        if (!it.judge || KANA_ASR !== true) {
          KS.res[key] = { nojudge: true };
          if (key.charAt(0) === "k") { KS.sv.kana = KS.sv.kana || {}; KS.sv.kana[it.want] = 1; }
          if (key.charAt(0) === "w") { KS.sv.words = KS.sv.words || {}; if (KS.sv.words[it.want] === undefined) KS.sv.words[it.want] = false; }
          kanaSave(KS.sv); render();
          kanaPlay(it.audio, function () { kanaPlay(url); });   /* お手本 → 自分の声 */
          return;
        }
        KS.res[key] = { wait: true }; render();
        fetch("asr", { method: "POST", body: blob, headers: { "Content-Type": blob.type, "X-Want": encodeURIComponent(it.want) } })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (!KS) return; KS.res[key] = j;
            if (key.charAt(0) === "w") { KS.sv.words = KS.sv.words || {}; KS.sv.words[it.want] = !!j.ok || !!KS.sv.words[it.want]; kanaSave(KS.sv); }
            render(); if (j.ok) aiChime();
          })
          .catch(function () { if (!KS) return; KS.res[key] = { ok_server: false }; render(); });
      };
      mr.start(); render(); meter();
      setTimeout(function () { if (mr.state === "recording") mr.stop(); }, 5000);   /* 5秒で とまる */
    }).catch(function () { if (actx) actx.close(); toast("マイクを 許可してください"); });
  }
  function kanaAct(act, el) {
    var key = el && el.getAttribute("data-k");
    if (act === "kn-model") { var it = kanaItem(key.charAt(0), parseInt(key.slice(1), 10)); kanaPlay(it.audio); return true; }
    if (act === "kn-mine") { var tk = KS.takes[key] || []; if (tk.length) kanaPlay(tk[tk.length - 1]); return true; }
    if (act === "kn-rec") { kanaRecToggle(key); return true; }
    if (act === "kn-finish") { KS.sv.done = true; kanaSave(KS.sv); KS = null; go("#/student/start"); return true; }
    if (act === "kn-route") { routeSet(el.getAttribute("data-r")); render(); return true; }
    if (act === "kn-go") { PENDING_AI = el.getAttribute("data-l"); go("#/student/ai"); return true; }
    return false;
  }
  /* 道のり：①あいうえお → ②オリエンテーション O1〜O10（近道＝O10 修了テストだけ）→ ③本科 Day1 */
  function routeMapHtml(p) {
    var r = routeOf(), kd = kanaDone(), oriDone = p >= 10;
    var step = function (n, t, sub, st) { return '<div class="rt-step is-' + st + '"><b>' + n + "</b><span>" + t + "</span><small>" + sub + "</small></div>"; };
    var cur = !kd ? 1 : !oriDone ? 2 : 3;
    return '<div class="rt"><div class="rt-steps">' +
      step("①", "あいうえお", "声で", kd ? "done" : cur === 1 ? "now" : "") + '<i class="rt-arr">▶</i>' +
      step("②", r === "skip" ? "O10 テスト" : "オリエン", r === "skip" ? "近道" : "O1〜O10", oriDone ? "done" : cur === 2 ? "now" : "") + '<i class="rt-arr">▶</i>' +
      step("③", "本科", "Day1〜", cur === 3 ? "now" : "") + "</div>" +
      '<div class="rt-pick"><button class="btn btn-sm' + (r === "full" ? " btn-primary" : "") + '" data-act="kn-route" data-r="full">ふつう：O1から</button>' +
      '<button class="btn btn-sm' + (r === "skip" ? " btn-primary" : "") + '" data-act="kn-route" data-r="skip">近道：ひらがなが もう 読める人</button></div>' +
      (r === "skip" ? '<p class="rt-note small">近道＝オリエンテーション（O1〜O9）を とばして、<b>O10 修了テスト</b>だけ。合格したら 本科へ。だめなら O1から。</p>' : "") +
      "</div>";
  }

  /* かきじゅん＝ひらがな・てんてん・カタカナの 書き順シート（配布用PDF/S_文字の練習。KanjiVG CC BY-SA）を 開くだけ（2026-10-13） */
  function renderStudentKaki() {
    var p = begProgress();
    view.innerHTML = '<section class="lesson hw2 beg"><div class="beg-hello">✏️ ' + W("stroke", p) + "</div>" +
      '<p class="muted">1日 7字ずつ。1字を 大きく 見て → なぞる 3回 → じぶんで 3回。</p>' +
      '<div class="start-btns">' + matLink("S1_かきじゅん_ひらがな.pdf", "btn-xl") + matLink("S2_かきじゅん_てんてん_小さい字.pdf", "btn-xl") +
      matLink("S3_かきじゅん_カタカナ.pdf", "btn-xl") + "</div>" +
      '<p><a class="btn" href="#/student/start">← もどる</a></p></section>';
  }

  function renderBeginnerHome() {
    RB_MISS = 0;
    var p = begProgress(), name = studentName();
    headName.textContent = "";
    var nextO = null;
    var all = readJSON("ouka_ai_lesson_v1", {});
    for (var i = 1; i <= 10; i++) { var r = all[(name || "（なまえなし）") + "|O" + i]; if (!(r && r.done)) { nextO = i; break; } }
    if (settings().beginner_sim != null && settings().beginner_sim !== "") nextO = Math.min(10, p + 1);
    var ori = HWD && HWD.ori ? HWD.ori[(nextO || 10) - 1] : null;
    var hwHref = "#/student/homework/" + (ori ? ori.day : 1);
    var dots = "";
    for (var d = 1; d <= 10; d++) dots += '<i class="' + (d <= p ? "on" : "") + '">O' + d + "</i>";
    var sim = settings().beginner_sim;
    var simBar = '<div class="beg-sim"><b>試作：見せ方の確認</b>' + [["", "本当の進み"], [0, "O1の前"], [3, "O3のあと"], [6, "O6のあと"], [10, "O10のあと"], [20, "本科 Day10"]].map(function (x) {
      return '<button class="btn btn-sm' + (String(sim == null ? "" : sim) === String(x[0]) ? " btn-primary" : "") + '" data-act="beg-sim" data-p="' + x[0] + '">' + x[1] + "</button>";
    }).join("") + "</div>";
    var goal = p >= 11 && LESSONS ? (dayData(Math.min(dayCount(), p - 10)) || {}).focus : (ori ? ori.goal.ja : "");
    var goalNe = p >= 11 ? "" : (ori ? ori.goal.ne : "");
    var card = function (id, icon, href, sub) {
      return '<a class="beg-card" href="' + href + '"><span class="beg-ic">' + icon + '</span><span class="beg-w">' + W(id, p) + "</span>" +
        (sub ? '<span class="beg-sub">' + sub + "</span>" : "") + "</a>";
    };
    view.innerHTML = '<section class="lesson hw2 beg">' + simBar +
      '<div class="beg-hello">' + W("hello", p) + (name ? '<span class="beg-name">' + esc(name) + "</span>" : "") + "</div>" +
      (name ? "" : '<div class="hw-name"><label>' + W("name", p) + '<input id="begName" placeholder="SITA RAI" autocomplete="off"></label></div>') +
      '<div class="beg-level"><span>' + W("study", p) + '</span><div class="beg-dots">' + dots + "</div></div>" +
      (KD ? routeMapHtml(p) : "") +
      '<div class="beg-grid">' +
        (KD && !kanaDone() ? card("lesson", "🔤", "#/student/kana", "あいうえお") :
         routeOf() === "skip" && p < 10 ? '<button class="beg-card" data-act="kn-go" data-l="O10"><span class="beg-ic">🧑‍🏫</span><span class="beg-w">' + W("lesson", p) + '</span><span class="beg-sub">O10 テスト</span></button>' :
         card("lesson", "🧑‍🏫", "#/student/ai", nextO && p < 11 ? "O" + nextO : "")) +
        /* 2026-10-13 代表「生徒が10人入る。枠を10個ぐらいに。押したら 書き順は書き順、クイズはクイズ」＝今ある画面を 枠に並べるだけ（中身は作らない） */
        (KD && kanaDone() ? card("kana", "🔤", "#/student/kana", "") : "") +
        card("stroke", "✏️", "#/student/kaki", "") +
        card("quiz", "❓", "#/student/drill", "") +
        card("homework", "✍️", hwHref, "") +
        card("video", "🎬", "#/student/media", "") +
        card("speak", "🎙️", "#/student/speak", "") +
        card("photo", "📷", "#/student/submit", "") +
        card("record", "📈", "#/student/history", "") +
        '<a class="beg-card" href="#/student/ecard"><span class="beg-ic">🖼</span><span class="beg-w"><span class="bw-main">絵カード</span><span class="bw-sub ne">चित्र कार्ड</span></span></a>' +
        '<a class="beg-card" href="#/student/kotoba"><span class="beg-ic">🔊</span><span class="beg-w"><span class="bw-main">ことば帳</span><span class="bw-sub ne">शब्द पुस्तिका</span></span></a>' +
        card("help", "🆘", "#/student/emergency", "") +
      "</div>" +
      (goal ? '<div class="beg-goal"><div class="beg-goal-h">' + W("today", p) + "</div><div class=\"beg-goal-t\">" + rb(goal) + "</div>" +
        (goalNe && p < 6 ? '<div class="beg-goal-ne ne">' + esc(goalNe) + "</div>" : "") + "</div>" : "") +
      '<div class="beg-words"><div class="beg-goal-h">' + W("words", p) + '</div><div class="beg-wl">' +
        ["listen", "say", "write", "read", "look", "yes", "no", "now", "tomorrow", "question"].map(function (id) { return '<span class="beg-chip">' + W(id, p) + "</span>"; }).join("") +
      "</div></div>" +
      '<p class="beg-check muted small">ふりがな検査：' + (RB_MISS ? '<b class="ng">ふりがなの無い漢字 ' + RB_MISS + " 字</b>" : "この画面の漢字は 全部 ふりがな つき") + "</p>" +
      "</section>";
    var nm = document.getElementById("begName");
    if (nm) nm.addEventListener("change", function () { setStudentName(nm.value); render(); });
  }

  /* ---------- 生徒の声（意見書・2026-10-04） ----------
   * 代表「生徒は生徒で報告する。わからないことは自発的に、どんどん言ってもらう。できるだけ簡単に。
   *       わかりやすかった・わかりにくかった。最初から文章を書いて送ってもらうのではなく」
   * ★押すだけ：😊わかった／😐すこし／😣わからない → （😐😣なら）理由を押す → 送る。文章は書きたい人だけ。
   * ★どの画面・どの日かは 自動で付く（生徒に書かせない）。先生の報告とは別に「生徒の声」タブへ（同じスプレッドシート）。
   * ★画面の言葉は 英語＋やさしい日本語（2026-10-04 代表決定）。 */
  var FB_KEY = "ouka_feedback_v1";
  var FB_MOODS = [
    { m: 1, ic: "😊", en: "Easy", ja: "わかった" },
    { m: 2, ic: "😐", en: "So-so", ja: "すこし" },
    { m: 3, ic: "😣", en: "Hard", ja: "わからない" }
  ];
  var FB_TAGS = [
    { k: "fast", en: "Too fast", ja: "はやい" },
    { k: "hear", en: "Can't hear", ja: "きこえない" },
    { k: "words", en: "Words are hard", ja: "ことばが むずかしい" },
    { k: "where", en: "Where to tap?", ja: "どこを おす？" },
    { k: "long", en: "Too long", ja: "ながい" },
    { k: "boring", en: "Boring", ja: "つまらない" },
    { k: "broken", en: "App doesn't work", ja: "うごかない" }
  ];
  var FB = null;   /* いま書いている声 { where, day, mood, tags, text, sent } */
  function fbWhere() {
    var r = route(), lab = { homework: "宿題", today: "今日の教材", drill: "問題", media: "動画", ai: "AIの授業", learn: "ネパール語の授業",
      history: "記録", speak: "声で出す", start: "入口" }[r.item] || r.item || "ホーム";
    var day = r.day || (r.item === "homework" ? hwDayNo() : 0);
    if (r.item === "ai" && AIC) lab += " " + AIC.id;
    if (r.item === "learn" && AIC) lab += " " + AIC.id;
    return { where: lab, day: day >= 1001 ? "O" + (day - 1000) : (day ? "Day " + day : "") };
  }
  function fbFormHtml() {
    var moods = FB_MOODS.map(function (x) {
      return '<button class="fb-mood' + (FB.mood === x.m ? " on" : "") + '" data-act="fb-mood" data-m="' + x.m + '"><span class="fb-ic">' + x.ic +
        "</span><b>" + x.en + "</b><span>" + x.ja + "</span></button>";
    }).join("");
    var tags = FB.mood > 1 ? '<div class="fb-q">What was hard? <span>なにが こまった？（いくつでも）</span></div><div class="fb-tags">' +
      FB_TAGS.map(function (t) {
        return '<button class="fb-tag' + (FB.tags.indexOf(t.k) >= 0 ? " on" : "") + '" data-act="fb-tag" data-k="' + t.k + '">' + t.en + "<span>" + t.ja + "</span></button>";
      }).join("") + "</div>" : "";
    var text = FB.mood ? '<details class="fb-more"' + (FB.text ? " open" : "") + '><summary>Write more (optional) <span>かきたい人だけ</span></summary>' +
      '<textarea id="fbText" rows="3" placeholder="English / नेपाली / 日本語">' + esc(FB.text) + "</textarea></details>" : "";
    return '<div class="fb">' +
      '<div class="fb-q">How was it? <span>きょうの べんきょう、どうだった？</span></div>' +
      '<div class="fb-where">' + esc(FB.where) + (FB.day ? "　" + esc(FB.day) : "") + "</div>" +
      '<div class="fb-moods">' + moods + "</div>" + tags + text +
      (FB.mood ? '<button class="btn btn-primary btn-xl hw-wide" data-act="fb-send">Send <span>おくる</span></button>' : "") +
      "</div>";
  }
  function fbOpen() {
    var w = fbWhere();
    FB = { where: w.where, day: w.day, mood: 0, tags: [], text: "" };
    openModal(fbFormHtml());
  }
  function fbRedraw() {
    var box = modal.querySelector(".modal-box .fb");
    if (box) box.outerHTML = fbFormHtml();
    var t = document.getElementById("fbText");
    if (t) t.addEventListener("input", function () { FB.text = t.value; });
  }
  function fbSend() {
    if (!FB || !FB.mood) return;
    var t = document.getElementById("fbText"); if (t) FB.text = t.value;
    var now = Date.now(), list = readJSON(FB_KEY, []);
    list.push({ id: "F-" + now + "-" + Math.random().toString(36).slice(2, 6), no: now, who: studentName() || "",
      where: FB.where, day: FB.day, mood: FB.mood, tags: FB.tags.slice(), text: String(FB.text || "").trim().slice(0, 1000),
      saved_at: new Date(now).toISOString() });
    writeJSON(FB_KEY, list);
    FB = null;
    modal.querySelector(".modal-box").innerHTML = '<div class="fb fb-thanks"><div class="fb-ic">🙏</div><b>Thank you!</b><span>ありがとう！ せんせいに とどきます</span>' +
      '<button class="btn btn-primary btn-xl hw-wide" data-act="close-modal">OK</button></div>';
    if (SYNC_ON && !ONLINE && studentName()) fbSendLocal();
  }
  /* 学校のMac版＝その場で スプレッドシートへ（オンライン版は 自動送信が 送る） */
  function fbSendLocal() {
    var todo = readJSON(FB_KEY, []).filter(function (r) { return !r.sent_at && r.who; });
    if (!todo.length) return;
    fetch(CONFIG.sync_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "study", records: todo.map(fbRecord) }) })
      .then(function (r) { return r.json(); }).then(function (out) {
        if (!out || !out.ok) return;
        var ids = {}; todo.forEach(function (r) { ids[r.id] = 1; });
        var at = new Date().toISOString();
        writeJSON(FB_KEY, readJSON(FB_KEY, []).map(function (r) { if (ids[r.id]) r.sent_at = at; return r; }));
      }).catch(function () { /* 送れなくても 端末に残る（次に 送る） */ });
  }
  function fbRecord(r) {
    return { type: "feedback", who: r.who, no: r.no, id: r.id, where: r.where, day: r.day, mood: r.mood, tags: r.tags, text: r.text, saved_at: r.saved_at };
  }

  /* ---------- ネパール語の質問と答え（2026-10-10 代表「わからない所を出してもらい、我々が答える。おいおいは オンライン授業へ」） ----------
   * 学ぶ人：授業の画面の「❓ 質問」→ どの授業の どの場面か・画面のことばは 自動で付く → 書いて送る。答えは「質問と答え」に出る。
   * 答える人（先生・代表・校長）：「ネパール語の質問に答える」で まだの質問に 答えを書く（Claude は _tools/ネパール語の質問.py から 下書き）。
   * ★届く先＝「OUKA_会話面接結果」の「ネパール語の質問」「ネパール語の答え」タブ。学ぶ人が見られるのは 自分の質問と 答えだけ。
   * ★オンライン版は 受け口が「質問を受け取れる」と言った時だけ送る（古い受け口に送って ほかの記録まで 止めない）。 */
  var NQ_KEY = "ouka_nepali_q_v1";
  var NQ_CHIPS = ["発音が わからない", "意味が わからない", "いつ 使う？（ていねい・ふつう）", "文字の 読み方", "ほかの 言い方は？"];
  var NQ_FORM = null;      /* いま書いている質問 { where, word, text } */
  var NQ_REMOTE = null;    /* 受け口から読んだ { questions, answers } */
  var NQ_LOADING = false;
  function nqAll() { return readJSON(NQ_KEY, []); }
  function nqPut(list) { return writeJSON(NQ_KEY, list); }
  function nqRecord(r) { return { type: "nq", who: r.who, no: r.no, id: r.id, where: r.where, word: r.word, text: r.text, saved_at: r.saved_at }; }
  function nqHome() { return route().hub === "nepali" ? "#/nepali/qa" : "#/teacher/nepali_qa"; }
  /* 授業の中で 押した時＝いまの 回・場面・画面のことば を付ける */
  function nqWhere() {
    if (!AIC || !AIS || AIS.finished) return { where: "", word: "" };
    var sc = AIC.scenes[AIS.si], b = aiBeat() || {};
    return { where: (AIC.title || AIC.id) + "　" + (AIS.si + 1) + "/" + AIC.scenes.length + (sc && sc.step ? "（" + sc.step + "）" : ""),
             word: String(b.ne || b.ja || "").slice(0, 120) };
  }
  function nqFormHtml() {
    return '<div class="fb nq">' +
      '<div class="fb-q">❓ 質問する <span>わからない所を 書いてください（日本語で OK）</span></div>' +
      (NQ_FORM.where ? '<div class="fb-where">' + esc(NQ_FORM.where) + (NQ_FORM.word ? "　<b>" + esc(NQ_FORM.word) + "</b>" : "") + "</div>" : "") +
      '<div class="fb-tags">' + NQ_CHIPS.map(function (c, i) {
        return '<button class="fb-tag" data-act="nq-chip" data-i="' + i + '">' + esc(c) + "</button>";
      }).join("") + "</div>" +
      '<textarea id="nqText" rows="4" placeholder="例：「नमस्ते」は 夜も 使えますか？">' + esc(NQ_FORM.text) + "</textarea>" +
      '<button class="btn btn-primary btn-xl hw-wide" data-act="nq-send">送る</button>' +
      '<p class="muted small">先生が 答えます。答えは「質問と答え」に 出ます（すぐには 出ません）。</p></div>';
  }
  function nqOpen() {
    var w = nqWhere();
    NQ_FORM = { where: w.where, word: w.word, text: "" };
    openModal(nqFormHtml());
    var t = document.getElementById("nqText");
    if (t) t.addEventListener("input", function () { NQ_FORM.text = t.value; });
  }
  function nqChip(i) {
    var t = document.getElementById("nqText"); if (!t || !NQ_CHIPS[i]) return;
    t.value = (t.value ? t.value.replace(/\s+$/, "") + "\n" : "") + NQ_CHIPS[i] + "：";
    NQ_FORM.text = t.value; t.focus();
  }
  function nqSend() {
    if (!NQ_FORM) return;
    var t = document.getElementById("nqText"); if (t) NQ_FORM.text = t.value;
    var text = String(NQ_FORM.text || "").trim();
    if (!text) { toast("質問を 書いてください"); return; }
    var now = Date.now(), list = nqAll();
    list.push({ id: "Q-" + now + "-" + Math.random().toString(36).slice(2, 6), no: now, who: studentName() || "",
      where: NQ_FORM.where.slice(0, 120), word: NQ_FORM.word.slice(0, 120), text: text.slice(0, 1000),
      saved_at: new Date(now).toISOString(), sent_at: "" });
    if (!nqPut(list)) return;
    NQ_FORM = null; NQ_REMOTE = null;
    modal.querySelector(".modal-box").innerHTML = '<div class="fb fb-thanks"><div class="fb-ic">🙏</div><b>送りました</b><span>先生が 答えます。答えは「質問と答え」に 出ます。</span>' +
      '<button class="btn btn-primary btn-xl hw-wide" data-act="close-modal">OK</button></div>';
    if (SYNC_ON && !ONLINE) nqSendLocal();
  }
  /* 学校のMac版＝その場で スプレッドシートへ（オンライン版は 自動送信が 送る） */
  function nqSendLocal() {
    var todo = nqAll().filter(function (r) { return !r.sent_at && r.who; });
    if (!todo.length) return;
    fetch(CONFIG.sync_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "study", records: todo.map(nqRecord) }) })
      .then(function (r) { return r.json(); }).then(function (out) {
        if (!out || !out.ok) return;
        var ids = {}; todo.forEach(function (r) { ids[r.id] = 1; });
        var at = new Date().toISOString();
        nqPut(nqAll().map(function (r) { if (ids[r.id]) r.sent_at = at; return r; }));
      }).catch(function () { /* 送れなくても 端末に残る（次に 送る） */ });
  }
  /* 受け口から 質問と答えを読む（オンライン＝自分の分だけ届く／ローカル＝合言葉で読み、自分の分だけ出す） */
  function nqLoad() {
    if (NQ_LOADING || NQ_REMOTE) return;
    var p = null;
    if (ONLINE && ONLINE.api) p = ONLINE.api("nq_list", {});
    else if (SYNC_ON) p = fetch(CONFIG.sync_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "nq_list" }) }).then(function (r) { return r.json(); });
    if (!p) return;
    NQ_LOADING = true;
    p.then(function (res) {
      NQ_LOADING = false;
      if (!res || !res.ok) return;
      NQ_REMOTE = { questions: res.questions || [], answers: res.answers || [] };
      var got = {}; NQ_REMOTE.questions.forEach(function (q) { got[q["質問ID"]] = 1; });
      var at = new Date().toISOString(), ch = false;
      var list = nqAll().map(function (r) { if (got[r.id] && !r.sent_at) { r.sent_at = at; ch = true; } return r; });
      if (ch) nqPut(list);
      var it = route().item;
      if (it === "qa" || it === "nepali_qa" || it === "nepali_answer") render();
    }, function () { NQ_LOADING = false; });
  }
  function nqAnsMap() { var m = {}; ((NQ_REMOTE && NQ_REMOTE.answers) || []).forEach(function (a) { m[a["質問ID"]] = a; }); return m; }
  /* 学ぶ人：自分の質問と 答え */
  function renderNepaliQa() {
    headName.textContent = "さくら先生の ネパール語／質問と答え";
    var name = studentName(), ans = nqAnsMap();
    var mine = nqAll().filter(function (r) { return r.who === name; });
    /* ほかの端末から 送った自分の質問（受け口にだけ ある）も 出す */
    var have = {}; mine.forEach(function (r) { have[r.id] = 1; });
    ((NQ_REMOTE && NQ_REMOTE.questions) || []).forEach(function (q) {
      if (!have[q["質問ID"]] && String(q["学ぶ人"]) === name) mine.push({ id: q["質問ID"], where: q["どこ"], word: q["ことば"], text: q["質問"], saved_at: q["書いた日時"], sent_at: q["最終送信"], no: 0 });
    });
    mine.sort(function (a, b) { return String(b.saved_at) < String(a.saved_at) ? -1 : 1; });
    var back = route().hub === "nepali" ? "#/nepali/home" : "#/teacher/nepali";
    view.innerHTML = '<section class="lesson hw2 rp">' +
      '<div class="lesson-head"><h1>❓ 質問と答え</h1></div>' +
      '<p class="muted">授業の 画面の <b>「❓ 質問」</b> から 送れます。ここからも 送れます。先生が 読んで 答えます。</p>' +
      (name ? "" : '<div class="warn">名前が 入っていないので 送れません（ログインして 使ってください）</div>') +
      '<button class="btn btn-primary btn-xl hw-wide" data-act="nq-open"' + (name ? "" : " disabled") + ">❓ 質問を 書く</button>" +
      '<h2 class="hw-h">送った 質問</h2>' +
      (mine.length ? mine.map(function (r) {
        var a = ans[r.id];
        var st = a && a["状態"] === "答えた" ? "" : a ? "先生が 調べています" :
          r.sent_at ? "とどきました（まだ 答えていません）" : (ONLINE || SYNC_ON ? "まだ 送れていません（つながったら 送ります）" : "この たんまつに あります");
        return '<div class="rp-item"><div class="rp-head">' + (r.where ? "<b>" + esc(r.where) + "</b>" : "<b>質問</b>") +
          (r.word ? "　" + esc(r.word) : "") + '<span class="muted small">' + esc(jdate(r.saved_at)) + "</span></div>" +
          '<div class="rp-text">' + esc(r.text) + "</div>" +
          (st ? '<div class="rp-st">' + esc(st) + "</div>" : "") +
          (a && a["状態"] === "答えた" ? '<div class="rp-reply"><b>答え</b>（' + esc(a["答えた人"]) + "）<br>" + esc(a["答え"]).replace(/\n/g, "<br>") + "</div>" : "") + "</div>";
      }).join("") : '<div class="soon"><p>まだ ありません。</p></div>') +
      '<a class="btn hw-wide" href="' + back + '">◀ 授業の 一覧へ</a></section>';
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);
    nqLoad();
  }
  /* 答える人（先生・代表・校長）：まだの質問に 答えを書く。オンライン版だけ（学校のMacからは Claude の道具で） */
  var NQ_DRAFT = {};
  function renderNepaliAnswer() {
    headName.textContent = "先生／ネパール語の質問に答える";
    if (!ONLINE) {
      view.innerHTML = '<section class="start"><div class="soon"><p><b>答えるのは オンライン版から です。</b></p>' +
        "<p class='muted'>学校のMacでは Claude に「ネパール語の質問を見て」と言うと、下書きを作って 書き込みます。</p></div></section>";
      return;
    }
    var ans = nqAnsMap(), qs = ((NQ_REMOTE && NQ_REMOTE.questions) || []).slice();
    qs.sort(function (a, b) { var x = !!(ans[a["質問ID"]] && ans[a["質問ID"]]["状態"] === "答えた"), y = !!(ans[b["質問ID"]] && ans[b["質問ID"]]["状態"] === "答えた");
      return x !== y ? (x ? 1 : -1) : String(a["書いた日時"]) < String(b["書いた日時"]) ? -1 : 1; });
    var todo = qs.filter(function (q) { var a = ans[q["質問ID"]]; return !a || a["状態"] !== "答えた"; }).length;
    view.innerHTML = '<section class="lesson hw2 rp">' +
      '<div class="lesson-head"><h1>ネパール語の質問に答える</h1></div>' +
      '<p class="muted">まだ 答えていない質問 <b>' + todo + "</b> 件 ／ ぜんぶ " + qs.length + " 件。" +
        "<br>答えは やさしい日本語で 短く。ネパール語の 正しさに 自信が ない時は「調べています」に して、マドゥ先生に 確かめてから 答える。</p>" +
      (NQ_REMOTE ? "" : '<div class="soon"><p>読みこんでいます…</p></div>') +
      qs.map(function (q) {
        var id = q["質問ID"], a = ans[id], done = a && a["状態"] === "答えた";
        return '<div class="rp-item' + (done ? "" : " is-urgent") + '"><div class="rp-head"><b>' + esc(q["学ぶ人"]) + "</b>　" + esc(q["どこ"]) +
          (q["ことば"] ? "　" + esc(q["ことば"]) : "") + '<span class="muted small">' + esc(jdate(q["書いた日時"])) + "</span></div>" +
          '<div class="rp-text">' + esc(q["質問"]) + "</div>" +
          '<textarea class="nq-ans" data-id="' + esc(id) + '" rows="3" placeholder="答えを 書く">' + esc(NQ_DRAFT[id] != null ? NQ_DRAFT[id] : (a ? a["答え"] : "")) + "</textarea>" +
          '<div class="rp-row"><button class="btn btn-primary" data-act="nq-answer" data-id="' + esc(id) + '" data-st="答えた">答えを 送る</button>' +
          '<button class="btn" data-act="nq-answer" data-id="' + esc(id) + '" data-st="調べています">調べています</button>' +
          (a ? '<span class="muted small">いま：' + esc(a["状態"]) + "（" + esc(a["答えた人"]) + "）</span>" : "") + "</div></div>";
      }).join("") + "</section>";
    Array.prototype.forEach.call(view.querySelectorAll(".nq-ans"), function (el) {
      el.addEventListener("input", function () { NQ_DRAFT[el.getAttribute("data-id")] = el.value; });
    });
    nqLoad();
  }
  function nqAnswer(id, state) {
    if (!ONLINE || !ONLINE.api) return;
    var el = view.querySelector('.nq-ans[data-id="' + id + '"]'), text = el ? el.value.trim() : "";
    if (state === "答えた" && !text) { toast("答えを 書いてください"); return; }
    ONLINE.api("nq_answer", { answers: [{ id: id, text: text, state: state }] }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "応答なし");
      delete NQ_DRAFT[id]; NQ_REMOTE = null; toast(state === "答えた" ? "答えを 送りました" : "「調べています」に しました"); render();
    }).catch(function (err) { toast("送れませんでした（" + err.message + "）"); });
  }
  /* 生徒の画面では いつも 上の帯に「🙋」＝わからない時に すぐ押せる。
     ★右下に浮かせると「提出する」「次へ」の上に重なって 押せなくなった（2026-10-04）＝上の帯に置く */
  function fbFab() {
    var r = route(), show = (r.name === "soon" || r.name === "hub") && (r.hub === "student" || r.hub === "nepali");
    var b = document.getElementById("fbFab");
    if (!b) {
      var nav = document.querySelector(".bar-nav");
      if (!nav) return;
      b = document.createElement("button");
      b.id = "fbFab"; b.className = "btn btn-sm fb-top"; b.setAttribute("data-act", "fb-open");
      b.innerHTML = '<svg class="ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7"/><path d="M12 17v.1"/></svg> <span>Help</span>';
      nav.insertBefore(b, nav.firstChild);
    }
    b.hidden = !show;
    /* 生徒の画面では 上の帯から 先生・代表向けの「候補者」「全結果」を 外す（はみ出さない・迷わない） */
    Array.prototype.forEach.call(document.querySelectorAll('.bar-nav a[href="#/candidates"], .bar-nav a[href="#/results"]'), function (a) {
      if (ONLINE) return;                       /* オンライン版は もともと 出していない */
      a.style.display = show ? "none" : "";
    });
  }

  /* ---------- はじめての使い方（2026-10-05 代表「アプリに入った 一番最初だけ、やり方を教えて」） ----------
   * 役割ごとに 1回だけ 出す（生徒＝ネパール語＋ひらがな／先生＝ネパール語／ネパール語を学ぶ人＝日本語）。
   * 見たかどうかは この端末に 残す（別の端末では もう1回 出る）。上の「？」で いつでも もう1回 見られる。
   * ★ここに 新しい ルールや 約束は 書かない＝いま アプリに ある ボタンの 押し方だけ。 */
  var TOUR_KEY = "ouka_tour_v1";
  var TOURS = {
    student: { lang: "ne", done: "सुरु गरौं ／ はじめる", steps: [
      { ic: "👋", t: "स्वागत छ！", b: "यो OUKA को पढ्ने एप हो। सुरुमा, कसरी चलाउने ५ वटा कुरा मात्र हेरौं।", ja: "ようこそ。つかいかたを 5つ みます。" },
      { ic: "📝", t: "गृहकार्य（宿題）", b: "हरेक दिन「宿題 ／ गृहकार्य」खोल्नुहोस्। गरेको कुरा आफैं सेभ हुन्छ। सबै सकेपछि अन्तिममा「ていしゅつ する ／ पेश गर्ने」एक पटक मात्र थिच्नुहोस्।", ja: "まいにち しゅくだい。さいごに 1かい「ていしゅつ する」。" },
      { ic: "🌸", t: "AI शिक्षक（さくら先生）", b: "「AIの授業 ／ AI शिक्षक」मा साकुरा सेन्सेईले あ बाट सिकाउनुहुन्छ। सुन्ने → पछि-पछि भन्ने → लेख्ने। माइक माग्यो भने「Allow／अनुमति」थिच्नुहोस्।", ja: "きく → いう → かく。" },
      { ic: "🙋", t: "बुझिएन भने", b: "माथिको「🙋 Help」थिच्नुहोस्।「बुझें／बुझिनँ」थिचे मात्र पुग्छ — लेख्नु पर्दैन। शिक्षकले हेर्नुहुन्छ।", ja: "わからない とき「🙋」。おす だけ。" },
      { ic: "📶", t: "इन्टरनेट नभए पनि ठीक छ", b: "इन्टरनेट नभएको बेला गरेको काम फोनमै बस्छ, जोडिएपछि आफैं पठाइन्छ। माथि「未送信」देखिए, इन्टरनेट भएको ठाउँमा एप खोल्नुहोस्।", ja: "インターネットが なくても だいじょうぶ。" },
      { ic: "✅", t: "अब सुरु गरौं！", b: "फेरि यो हेर्न चाहे, माथिको「？」थिच्नुहोस्।", ja: "もういちど みる とき「？」。" }
    ] },
    teacher: { lang: "ne", done: "सुरु गरौं ／ はじめる", steps: [
      { ic: "👋", t: "स्वागत छ, शिक्षक！", b: "यो OUKA को शिक्षकको एप हो। हरेक दिन प्रयोग गर्ने ठाउँ मात्र छोटकरीमा हेरौं।", ja: "先生の 使い方（6つ）" },
      { ic: "📖", t: "आजको कक्षा（今日の授業）", b: "「今日の授業」मा आजको Day को ९ चरण १ पानामा छ।「नेपाली」थिचे नेपालीमा पढ्न सकिन्छ। Teacher Guide मा आजको व्याकरण・ACTION・नसकेका विद्यार्थीलाई के गर्ने भन्ने छ।", ja: "今日の授業 ／ Teacher Guide" },
      { ic: "📣", t: "गृहकार्य दिने（宿題を出す）", b: "Day छान्ने → समूह（सबै／A／B／C）छान्ने →「出す」। गृहकार्यको विषय Day मा पहिले नै छ — तपाईंले लेख्नु पर्दैन।", ja: "宿題を出す：Day → 班 → 出す" },
      { ic: "📥", t: "बुझाएको काम हेर्ने", b: "「提出物確認」मा कसले बुझायो/बुझाएन देखिन्छ।「ノートの写真」「生徒の声」मा कापीको फोटो र रेकर्ड हेरेर ○△× लगाउनुहोस्।", ja: "提出物確認・ノートの写真・生徒の声" },
      { ic: "🗓", t: "शुक्रबार：अंक दिने（採点）", b: "शुक्रबार「採点」मा ५ सीपको अंक हाल्नुहोस्। A/B/C आफैं तय हुन्छ। विद्यार्थीलाई शुक्रबार नभन्ने — सोमबार बिहानको सभामा घोषणा।", ja: "金曜は 採点。発表は 月曜の朝礼。" },
      { ic: "✉️", t: "समस्या भए（報告を送る）", b: "विद्यार्थीको कुरा, कक्षाको कुरा, सच्याउनु पर्ने ठाउँ —「報告を送る」बाट पठाउनुहोस्। जवाफ पनि त्यहीँ आउँछ। फेरि यो हेर्न: माथिको「？」।", ja: "報告を送る ／ もう一度見る＝「？」" }
    ] },
    nepali: { lang: "ja", done: "はじめる", steps: [
      { ic: "👋", t: "ようこそ", b: "ここは ネパール語を ゼロから 学ぶ 画面です。使い方は 3つだけ。", ja: "" },
      { ic: "🌸", t: "さくら先生の ネパール語", b: "N1 あいさつ から 順番に。聞く → まねして 言う → 次へ。1回 10分くらい。マイクを 聞かれたら「許可」を 押してください。", ja: "" },
      { ic: "🙋", t: "わからない時", b: "上の「🙋 Help」で「わかった／わからない」を 押すだけで 届きます。やった記録は 自動で 届きます（送るボタンは ありません）。", ja: "" },
      { ic: "✅", t: "はじめましょう", b: "もう一度 見たい時は、上の「？」を 押してください。", ja: "" }
    ] }
  };
  function tourKind(r) {
    if (ONLINE) return ONLINE.role === "STUDENT" ? "student" : ONLINE.role === "NEPALI_LEARNER" ? "nepali" : ONLINE.can.teacher ? "teacher" : "";
    return r.name === "hub" || r.name === "soon" ? ({ student: "student", teacher: "teacher", nepali: "nepali" }[r.hub] || "") : "";
  }
  var TOUR_URL_DONE = false;
  function tourSeen() { return readJSON(TOUR_KEY, {}); }
  function tourMaybe(r) {
    var k = tourKind(r), b = document.getElementById("tourBtn");
    if (!b) {
      var nav = document.querySelector(".bar-nav");
      if (nav) {
        b = document.createElement("button");
        b.id = "tourBtn"; b.className = "btn btn-sm tour-q"; b.title = "使い方 ／ प्रयोग गर्ने तरिका"; b.textContent = "？";
        b.addEventListener("click", function () { tourOpen(tourKind(route()) || "teacher", 0); });
        nav.insertBefore(b, nav.firstChild);
      }
    }
    if (b) b.hidden = !k && !!ONLINE;
    qrBtn();
    var q = /[?&]tour=(student|teacher|nepali)/.exec(location.search);   /* ?tour=student 等で 開いた時は すぐ もう一度 見せる（見本を見せる用） */
    if (q && !TOUR_URL_DONE) { TOUR_URL_DONE = true; tourOpen(q[1], 0); return; }
    if (!k || document.getElementById("tour")) return;
    if (localStorage.getItem("ouka_tour_off") === "1") return;   /* テスト用：自動では出さない */
    if (!tourSeen()[k]) tourOpen(k, 0);
  }
  function tourOpen(k, i) {
    var T = TOURS[k]; if (!T) return;
    var old = document.getElementById("tour"); if (old) old.remove();
    var s = T.steps[i], last = i === T.steps.length - 1, ne = T.lang === "ne";
    var el = document.createElement("div");
    el.id = "tour"; el.className = "tour"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = '<div class="tour-card"' + (ne ? ' lang="ne"' : "") + '>' +
      '<div class="tour-ic">' + s.ic + "</div><h2>" + esc(s.t) + "</h2><p>" + esc(s.b) + "</p>" +
      (s.ja ? '<p class="tour-ja" lang="ja">' + esc(s.ja) + "</p>" : "") +
      '<div class="tour-dots">' + T.steps.map(function (x, j) { return "<i" + (j === i ? ' class="on"' : "") + "></i>"; }).join("") + "</div>" +
      '<div class="tour-btns">' +
        (i ? '<button class="btn btn-xl" data-t="back">' + (ne ? "पछाडि ／ もどる" : "もどる") + "</button>" : '<button class="btn btn-xl" data-t="skip">' + (ne ? "छोड्ने ／ とばす" : "とばす") + "</button>") +
        '<button class="btn btn-primary btn-xl" data-t="' + (last ? "done" : "next") + '">' + (last ? T.done : ne ? "अर्को ／ つぎ" : "つぎ") + "</button>" +
      "</div></div>";
    el.addEventListener("click", function (e) {
      var t = e.target.closest("[data-t]"); if (!t) return;
      var a = t.getAttribute("data-t");
      if (a === "next") tourOpen(k, i + 1);
      else if (a === "back") tourOpen(k, i - 1);
      else { var seen = tourSeen(); seen[k] = new Date().toISOString(); writeJSON(TOUR_KEY, seen); el.remove(); }
    });
    document.body.appendChild(el);
    var f = el.querySelector(".btn-primary"); if (f) f.focus();
  }

  /* ---------- QR（2026-10-05 代表「押したら 最新の QR。今までの QR は 全部消して」） ----------
   * 行き先は オンライン版 1つだけ（data/qr.js＝_tools/QRを作る.py）。学校の Mac の Wi-Fi の QR は 出さない（IP が変わると 使えない）。
   * 先生・代表の画面にだけ ボタンを出す＝生徒に 見せて 読み取ってもらう用。 */
  function qrBtn() {
    var Q = window.OUKA_QR, b = document.getElementById("qrBtn");
    var staff = !ONLINE || ONLINE.can.teacher;
    if (!Q || !staff) { if (b) b.hidden = true; return; }
    if (!b) {
      var nav = document.querySelector(".bar-nav"); if (!nav) return;
      b = document.createElement("button");
      b.id = "qrBtn"; b.className = "btn btn-sm tour-q"; b.textContent = "QR"; b.title = "アプリの QR コード";
      b.addEventListener("click", qrOpen);
      nav.insertBefore(b, nav.firstChild);
    }
    var r = route();
    b.hidden = !!ONLINE ? false : (r.hub === "student" || r.hub === "nepali");
  }
  function qrOpen() {
    var Q = window.OUKA_QR; if (!Q) return;
    var old = document.getElementById("tour"); if (old) old.remove();
    var el = document.createElement("div");
    el.id = "tour"; el.className = "tour"; el.setAttribute("role", "dialog");
    el.innerHTML = '<div class="tour-card"><h2>OUKA アプリ</h2>' +
      '<img class="qr-img" alt="QR" src="' + Q.png + '">' +
      '<p class="tour-ja" style="font-size:17px;word-break:break-all"><b>' + esc(Q.url) + "</b></p>" +
      '<p class="tour-ja">カメラで 読み取る → ログイン（ID・パスワードは 学校が 渡します）<br><span lang="ne">क्यामेराले स्क्यान गर्नुहोस् → लगइन</span></p>' +
      '<div class="tour-btns" style="grid-template-columns:1fr"><button class="btn btn-primary btn-xl" data-t="done">とじる</button></div></div>';
    el.addEventListener("click", function (e) { if (e.target === el || e.target.closest("[data-t]")) el.remove(); });
    document.body.appendChild(el);
  }

  /* ---------- Teacher Guide（2026-10-04）＝作らない。出す。（02_残り4つの設計 §2） ----------
   * 今日の Day に 関係する物だけを 並べる索引。中身は 全部 既存の正本（日次指示書・台本・教え方メモ・決まりの文書）。 */
  var GUIDE = window.OUKA_GUIDE || (LESSONS && LESSONS.guide) || null;
  /* 2026-10-04 代表「ティーチャーガイドは ネパール語でいい」＝見出しも 中身も ネパール語。
   * その日の 文型・ACTION・できなかった生徒 は ネパール語版の日次指示書（LNE）から そのまま 抜く（新しく訳さない）。
   * 生徒が言う 日本語（「」の中）は 日本語のまま。決まりの文書は 訳（草案）＋ 日本語の正本を 下に たたんで 置く。 */
  function neDayField(n, label) {
    if (!LNE || !LNE.days[n - 1]) return "";
    var box = document.createElement("div");
    box.innerHTML = LNE.days[n - 1];
    var hit = "";
    [].slice.call(box.querySelectorAll("td.k")).some(function (td) {
      if (td.textContent.trim() !== label || !td.nextElementSibling) return false;
      hit = td.nextElementSibling.innerHTML; return true;
    });
    if (!hit) [].slice.call(box.querySelectorAll(".box > b")).some(function (b) {
      if (b.textContent.trim() !== label) return false;
      var c = b.parentNode.cloneNode(true); c.removeChild(c.querySelector("b")); hit = c.innerHTML.trim(); return true;
    });
    return hit;
  }
  function renderTeacherGuide(n) {
    if (!LESSONS) return noLessons();
    n = n || currentDay();
    var d = dayData(n);
    headName.textContent = "शिक्षक／Teacher Guide Day " + n;
    var units = (STUDY && STUDY.units) || [];
    var scripts = matExtraItems().filter(function (m) { return /^(R|O4|O5|O6)/.test(m.file); });
    var focus = neDayField(n, "आजको व्याकरण") || esc(d.focus);
    var action = neDayField(n, "ACTION（भोलि गर्ने काम）") || d.action;
    var fail = neDayField(n, "फेल भएमा") || d.fail_route;
    view.innerHTML = '<section class="lesson gd" lang="ne">' + dayNav("teacher", "guide", n) +
      '<div class="lesson-head"><h1>Teacher Guide <small>Day ' + n + "</small></h1></div>" +
      '<div class="gd-today">' +
        '<div class="box"><b>आजको व्याकरण</b>　' + focus + "</div>" +
        (d.note ? '<div class="warn"><b>' + d.note.title + "</b>　" + d.note.text + "</div>" : "") +
        '<div class="box"><b>ACTION（भोलि गर्ने काम）</b>　' + action + "</div>" +
        '<div class="box"><b>नसकेका विद्यार्थी</b>　' + fail + "</div>" +
        '<div class="gd-btns"><a class="btn btn-primary" href="#/teacher/today/' + n + '"' + (LNE ? ' data-act="set-lang" data-lang="ne"' : "") + ">आजको कक्षा（९ चरण）</a>" +
          '<a class="btn" href="#/teacher/today/' + n + '" data-act="set-lang" data-lang="ja">日本語</a>' +
          '<a class="btn" href="#/teacher/assign/' + n + '">गृहकार्य दिने</a><a class="btn" href="#/teacher/inbox/' + n + '">बुझाएको काम हेर्ने</a>' +
          '<a class="btn" href="#/teacher/grade">अंक दिने（शुक्रबार）</a></div>' +
      "</div>" +
      (scripts.length ? '<h2 class="sec-h">के भन्ने（कक्षाको स्क्रिप्ट）</h2><div class="mat-row">' + scripts.map(function (m) { return matLink(m.file); }).join("") + "</div>" +
        '<p class="muted small">पूरा दिनको स्क्रिप्ट अहिले Day1 को मात्र छ（शिक्षकले पढेर मात्र कक्षा चलाउन सकिने रूप）।</p>' : "") +
      (units.length ? '<h2 class="sec-h">विद्यार्थी अड्किने ठाउँ・सिकाउने तरिका（शिक्षकको अध्ययन किताबबाट・जापानीमा）</h2>' + units.map(function (u) {
        return '<details class="gd-d"><summary>UNIT ' + esc(u.no) + "　" + esc(u.title) + "</summary><ul>" +
          (u.oshie || []).map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul></details>";
      }).join("") : "") +
      (GUIDE ? '<h2 class="sec-h">नियमहरू（मूल कागजको अनुवाद）</h2>' + GUIDE.docs.map(function (g) {
        var ne = g.html_ne != null;
        return '<details class="gd-d"><summary>' + esc(ne ? g.title_ne : g.title) + '</summary><div class="gd-doc">' +
          (g.stale ? '<div class="warn">जापानी मूल कागज अनुवादपछि बदलिएको छ। तलको जापानी मूल नै सही हो（अनुवाद मिलाउँदै छौं）।</div>' : "") +
          (ne ? g.html_ne + '<details class="gd-d"><summary>日本語（正本）</summary><div lang="ja">' + g.html + "</div></details>" : g.html) +
          '<p class="muted small">' + (ne ? "नेपाली अनुवाद＝मस्यौदा（मधु शिक्षकको जाँचअघि）／" : "") + "正本：" + esc(g.src) + "</p></div></details>";
      }).join("") : "") +
      '<p class="muted small">यहाँ नयाँ सिकाउने तरिका लेखिएको छैन（मूल कागज २ वटा नहोस् भनेर）। मूल कागज सच्याएपछि, अर्को अद्यावधिकमा यहाँ पनि बदलिन्छ।</p>' +
      "</section>";
    bindDaySel();
  }

  /* ---------- 宿題を出す（2026-10-04）＝1クリック（02_残り4つの設計 §3） ----------
   * 先生：Day を選ぶ → 班（全員／A／B／C）を選ぶ → 出す。宿題の中身は Day に もう入っている＝先生に 文章を書かせない。
   * 締切は「つぎの授業まで」の1種類だけ。班は 金曜ふるいの「今週」の A／B／C（新しい分け方を作らない）。 */
  var AS_KEY = "ouka_assign_v1";
  var AS_GROUPS = [{ g: "ALL", ja: "全員" }, { g: "A", ja: "A の班" }, { g: "B", ja: "B の班" }, { g: "C", ja: "C の班" }];
  var AS_PICK = { day: 0, group: "ALL" };
  function asAll() { return readJSON(AS_KEY, []); }
  function asLabel(day) {
    day = parseInt(day, 10);
    if (day >= 1001 && HWD && HWD.ori) { var o = HWD.ori[day - 1001]; return o ? o.label + " " + o.title.ja : "O" + (day - 1000); }
    return "Day " + day;
  }
  function asHwText(day) {
    day = parseInt(day, 10);
    if (!HWD) return "";
    if (day >= 1001) { var o = HWD.ori && HWD.ori[day - 1001]; return o ? o.hw.ja : ""; }
    var h = HWD.days[day - 1]; return h ? "たんごテスト・たんご録音・じゅぎょうのことば・ならべかえ・例文録音・ノートの写真（" + h.hw.ja + "）" : "";
  }
  function asRecord(r) { return { type: "assign", who: r.who, no: r.no, id: r.id, day: r.day, group: r.group, saved_at: r.saved_at }; }
  function renderTeacherAssign(n) {
    var name = teacherName();
    headName.textContent = "先生／宿題を出す";
    if (!AS_PICK.day || n) AS_PICK.day = n || AS_PICK.day || currentDay();
    var opts = "";
    if (HWD && HWD.ori) HWD.ori.forEach(function (o) { opts += '<option value="' + o.day + '"' + (AS_PICK.day == o.day ? " selected" : "") + ">" + esc(o.label + " " + o.title.ja) + "</option>"; });
    for (var i = 1; i <= 128; i++) opts += '<option value="' + i + '"' + (AS_PICK.day == i ? " selected" : "") + ">Day " + i + (i === currentDay() ? " ← 今日" : "") + "</option>";
    var mine = asAll().slice().sort(function (a, b) { return b.no - a.no; }).slice(0, 12);
    view.innerHTML = '<section class="lesson hw2 as">' +
      '<div class="lesson-head"><h1>宿題を出す</h1></div>' +
      '<p class="muted">Day を えらぶ → 班を えらぶ → 出す。宿題の中身は Day に もう入っています。締切は「つぎの授業まで」です。</p>' +
      '<div class="hw-name"><label>先生の なまえ<input id="asName" value="' + esc(name) + '" placeholder="例：MADHU" autocomplete="off"></label></div>' +
      '<h2 class="hw-h">① Day</h2><select id="asDay" class="as-sel">' + opts + "</select>" +
      '<div class="box small">' + esc(asHwText(AS_PICK.day)) + "</div>" +
      '<h2 class="hw-h">② 班（金曜ふるいの 今週）</h2><div class="as-groups">' + AS_GROUPS.map(function (x) {
        return '<button class="btn btn-xl' + (AS_PICK.group === x.g ? " btn-primary" : "") + '" data-act="as-group" data-g="' + x.g + '">' + esc(x.ja) + "</button>";
      }).join("") + "</div>" +
      '<button class="btn btn-primary btn-xl hw-wide" data-act="as-send"' + (name ? "" : " disabled") + ">③ 出す</button>" +
      (name ? "" : '<div class="warn">さいしょに 先生の なまえを 入れてください</div>') +
      '<h2 class="hw-h">出した宿題</h2>' +
      (mine.length ? '<table class="rtable"><thead><tr><th>宿題</th><th>班</th><th>先生</th><th>いつ</th><th></th></tr></thead><tbody>' + mine.map(function (r) {
        return "<tr><td>" + esc(asLabel(r.day)) + "</td><td>" + esc(r.group === "ALL" ? "全員" : r.group) + "</td><td>" + esc(r.who) + "</td><td>" + esc(jdate(r.saved_at)) +
          '</td><td>' + (r.sent_at || ONLINE ? "" : '<span class="muted small">この端末だけ</span>') + "</td></tr>";
      }).join("") + "</tbody></table>" : '<div class="soon"><p>まだ ありません。</p></div>') +
      '<p class="muted small">生徒の「宿題」の画面の上に「📣 先生から」と出て、その宿題が すぐ開きます。班を えらんだ時は、その週の 金曜ふるいで その班の生徒にだけ 出ます。</p>' +
      "</section>";
    var sel = document.getElementById("asDay");
    sel.addEventListener("change", function () { AS_PICK.day = parseInt(sel.value, 10); render(); });
    var nm = document.getElementById("asName");
    nm.addEventListener("change", function () { setTeacherName(nm.value); render(); });
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);
  }
  function asSend() {
    var name = teacherName();
    if (!name) { toast("先に 先生の なまえを 入れてください"); return; }
    var now = Date.now(), list = asAll();
    list.push({ id: "A-" + now + "-" + Math.random().toString(36).slice(2, 6), no: now, who: name, day: AS_PICK.day, group: AS_PICK.group,
      saved_at: new Date(now).toISOString() });
    writeJSON(AS_KEY, list);
    toast(asLabel(AS_PICK.day) + " を " + (AS_PICK.group === "ALL" ? "全員" : AS_PICK.group + " の班") + " に 出しました");
    if (SYNC_ON && !ONLINE) asSendLocal(); else render();
  }
  function asSendLocal() {
    var todo = asAll().filter(function (r) { return !r.sent_at; });
    if (!todo.length) { render(); return; }
    fetch(CONFIG.sync_url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, kind: "study", records: todo.map(asRecord) }) })
      .then(function (r) { return r.json(); }).then(function (out) {
        if (!out || !out.ok) throw new Error((out && out.error) || "応答なし");
        var ids = {}; todo.forEach(function (r) { ids[r.id] = 1; });
        var at = new Date().toISOString();
        writeJSON(AS_KEY, asAll().map(function (r) { if (ids[r.id]) r.sent_at = at; return r; }));
        render();
      }).catch(function () { render(); });
  }
  /* 生徒の側：自分に出ている宿題（オンライン＝受け口が 班を見て 返す／Mac版＝この端末の 指示と 採点から） */
  var AS_REMOTE = null, AS_LOADING = false;
  function asForMe() {
    if (ONLINE && ONLINE.api) {
      if (!AS_REMOTE && !AS_LOADING) {
        AS_LOADING = true;
        ONLINE.api("assign_get", {}).then(function (res) { AS_LOADING = false; AS_REMOTE = res && res.ok ? res : { assign: null };
          if (route().item === "homework" && !route().sub) render(); }, function () { AS_LOADING = false; });
      }
      return AS_REMOTE && AS_REMOTE.assign;
    }
    var name = studentName(), lv = "";
    if (name) {
      var g = Object.keys(grAll()).map(function (k) { return grAll()[k]; }).filter(function (r) { return String(r.student).trim() === name && r.level; })
        .sort(function (a, b) { return a.week < b.week ? 1 : -1; })[0];
      lv = g ? g.level : "";
    }
    var hit = asAll().filter(function (r) { return r.group === "ALL" || r.group === lv; }).sort(function (a, b) { return b.no - a.no; })[0];
    return hit ? { id: hit.id, day: hit.day, group: hit.group, teacher: hit.who, at: hit.saved_at } : null;
  }

  function renderLive(hub, item, n) {
    var k = hub + "/" + item;
    if (k === "teacher/today") return renderTeacherDay(n);
    if (k === "teacher/materials") return renderTeacherMaterials();
    if (k === "teacher/study") return n ? renderTeacherStudyUnit(n) : renderTeacherStudy();
    if (k === "student/study") return n ? renderStudentStudyUnit(n) : renderStudentStudy();
    if (k === "student/interview") return renderInterviewPrep(n, route().sub);
    if (k === "student/today") return renderStudentToday(n);
    if (k === "student/drill") return renderStudentDrill(n);
    if (k === "student/more") return renderStudentMore(n);
    if (k === "student/kaigo") return renderKaigoStudy(n, route().sub);
    if (k === "student/kensetsu") return renderKensetsuStudy(n, route().sub);
    if (k === "student/homework") return renderStudentHomework(n);
    if (k === "student/media") return renderStudentMedia(n);
    if (k === "student/emergency") return renderEmergency();
    if (k === "student/kotoba") return renderKotoba();
    if (k === "student/submit") return renderStudentSubmit();
    if (k === "student/history") return renderStudentHistory();
    if (k === "student/class") return renderStudentClass();
    if (k === "teacher/class") return renderTeacherClass();
    if (k === "teacher/grade") return renderTeacherGrade();
    if (k === "student/speak") return renderStudentSpeak(n);
    if (k === "teacher/inbox") return renderTeacherInbox(n);
    if (k === "teacher/photos") return renderTeacherPhotos();
    if (k === "teacher/report") return renderTeacherReport();
    if (k === "teacher/guide") return renderTeacherGuide(n);
    if (k === "teacher/assign") return renderTeacherAssign(n);
    if (k === "student/ai") {
      aiUse("ja");
      if (PENDING_AI) { var pl = PENDING_AI; PENDING_AI = null; aiAct("ai-start", { getAttribute: function () { return pl; } }); return; }   /* 近道＝O10 から すぐ始める */
      return renderAiLesson();
    }
    if (k === "student/folder") return renderStudentFolder(n);
    if (k === "student/manners") return renderMannersList(n);
    if (k === "student/mannersitem") return renderMannersItem(n);
    if (k === "nepali/home") return renderNepaliHome();
    if (k === "nepali/check") return renderNepaliCheck();
    if (k === "nepali/folder") return renderNepaliPackFolder(n);
    if (k === "nepali/pack") return renderNepaliPack(n);
    if (k === "nepali/practice") return renderNepaliFolder("practice");
    if (k === "nepali/ask") return renderNepaliFolder("ask");
    if (k === "nepali/words") return renderNepaliWords();
    if (k === "nepali/ecard") return renderNepaliEcard(false);
    if (k === "student/ecard") return renderNepaliEcard(true);
    if (k === "nepali/quiz") return renderNepaliQuiz();
    if (k === "nepali/kaki") return renderNepaliKaki();
    if (k === "nepali/nazoru") return renderNepaliNazoru();
    if (k === "teacher/nepali" || k === "nepali/learn") { aiUse("ne"); return renderAiLesson(); }
    if (k === "nepali/qa" || k === "teacher/nepali_qa") return renderNepaliQa();
    if (k === "teacher/nepali_answer") return renderNepaliAnswer();
    if (k === "student/start") return renderBeginnerHome();
    if (k === "student/kana") return renderKanaStart();
    if (k === "student/kaki") return renderStudentKaki();
    if (k === "teacher/voices") return renderTeacherVoices();
  }

  /* 先生・代表：ノートの写真を見て ○△× とひとこと。
     ★生徒の写真＝先生が見る／先生の勉強の写真＝代表・校長が見る（受け口が分けて返す）。
     ★○△× は「本人に言う結果」ではなく先生の確認の印。 */
  var PH_VIEW = { who: "", type: "", todo: false };
  function renderTeacherPhotos() {
    headName.textContent = "先生／ノートの写真";
    view.innerHTML = '<section class="lesson"><div class="home-head"><h1>ノートの写真</h1>' +
      '<div class="tools"><a class="btn" href="#/teacher">先生トップ</a></div></div><p class="muted">読み込み中…</p></section>';
    var src = photoSource();
    src.list().then(function (list) {
      if (route().item !== "photos") return;
      var names = {};
      list.forEach(function (x) { names[x.who] = 1; });
      var shown = list.filter(function (x) {
        return (!PH_VIEW.who || x.who === PH_VIEW.who) && (!PH_VIEW.type || x.type === PH_VIEW.type) && (!PH_VIEW.todo || !x.mark);
      });
      var todo = list.filter(function (x) { return !x.mark; }).length;
      var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + ">" + esc(label) + "</option>"; };
      view.innerHTML = '<section class="lesson"><div class="home-head"><h1>ノートの写真</h1>' +
        '<div class="tools"><a class="btn" href="#/teacher">先生トップ</a></div></div>' +
        '<div class="box small">書く宿題は<b>ノートに手で書いて写真で出します</b>（キーボードでは出せません）。' +
        "字の形・書き順・前の週より良くなったかを見て、<b>○（できた）△（もう少し）×（やり直し）</b>を付けてください。" +
        "印は先生の確認用です。結果の言い方は今までどおり（本人を責めない）。</div>" +
        '<div class="ph-filter"><select id="phWho">' + opt("", "全員", PH_VIEW.who) +
        Object.keys(names).sort().map(function (n2) { return opt(n2, n2, PH_VIEW.who); }).join("") + "</select>" +
        '<select id="phType">' + opt("", "生徒と先生", PH_VIEW.type) + opt("hw", "生徒の宿題", PH_VIEW.type) + opt("study", "先生の勉強", PH_VIEW.type) + "</select>" +
        '<label class="ph-todo"><input type="checkbox" id="phTodo"' + (PH_VIEW.todo ? " checked" : "") + "> まだ見ていない物だけ（" + todo + "）</label></div>" +
        (shown.length ? '<div class="ph-grid">' + shown.map(function (x) {
          return '<div class="ph-card' + (x.mark ? " ph-marked" : "") + '" data-id="' + esc(x.id) + '">' +
            '<div class="ph-head"><b>' + esc(x.who) + "</b>　" + (x.type === "study" ? "先生の勉強 UNIT " : "Day ") + esc(x.no) +
            "　の " + esc(x.item) + " 番目</div>" +
            '<div class="ph-q">' + esc(x.text || "") + "</div>" +
            '<div class="ph-img" data-id="' + esc(x.id) + '"><span class="muted small">写真を読み込み中…</span></div>' +
            '<div class="ph-marks">' + ["○", "△", "×"].map(function (m) {
              return '<button class="btn ph-m' + (x.mark === m ? " on" : "") + '" data-act="ph-mark" data-id="' + esc(x.id) + '" data-m="' + m + '">' + m + "</button>";
            }).join("") +
            '<input class="ph-note" data-id="' + esc(x.id) + '" value="' + esc(x.note || "") + '" placeholder="ひとこと（例：「ぬ」の形）" maxlength="200"></div>' +
            '<div class="muted small">' + esc(jdate(x.taken_at)) + (x.marked_by ? "　／　確認：" + esc(x.marked_by) : "") + "</div></div>";
        }).join("") + "</div>"
          : '<div class="soon"><p>' + (list.length ? "この条件の写真はありません。" : "まだ写真がありません。") + "</p>" +
            '<p class="muted small">生徒が「宿題」で、先生が「先生の勉強」で、ノートを撮って出すとここに出ます。</p></div>') +
        "</section>";
      document.getElementById("phWho").addEventListener("change", function (e) { PH_VIEW.who = e.target.value; render(); });
      document.getElementById("phType").addEventListener("change", function (e) { PH_VIEW.type = e.target.value; render(); });
      document.getElementById("phTodo").addEventListener("change", function (e) { PH_VIEW.todo = e.target.checked; render(); });
      /* 写真は1枚ずつ順に読む（20人分を一度に頼むと回線が細い日に止まる） */
      var boxes = Array.prototype.slice.call(document.querySelectorAll(".ph-img"));
      (function next(i) {
        if (i >= boxes.length || route().item !== "photos") return;
        var b = boxes[i];
        src.img(b.getAttribute("data-id")).then(function (url) {
          b.innerHTML = url ? '<img src="' + url + '" alt="ノートの写真" data-act="ph-zoom" data-src="' + url + '">' : '<span class="muted small">写真がありません</span>';
        }, function (e) { b.innerHTML = '<span class="muted small">読めませんでした（' + esc(e.message) + "）</span>"; })
          .then(function () { next(i + 1); });
      })(0);
      PH_VIEW.src = src;
    }).catch(function (e) {
      view.innerHTML = '<section class="lesson"><h1>ノートの写真</h1><div class="warn">読めませんでした（' + esc(e.message) +
        "）。" + (/NOT_CONFIGURED/.test(e.message) ? "写真の置き場がまだ作られていません（代表の設定待ち）。" : "電波を確かめて、もう一度開いてください。") +
        '</div><a class="btn" href="#/teacher">先生トップ</a></section>';
    });
  }
  /* 生徒の声（2026-10-01）。生徒ごと・日ごとにまとめて ▶ で聞く。○△× は写真と同じ表に入る。 */
  var VO_VIEW = { who: "", todo: false };
  function renderTeacherVoices() {
    headName.textContent = "先生／生徒の声";
    var top = '<div class="home-head"><h1>🎙️ 生徒の声</h1><div class="tools"><a class="btn" href="#/teacher">先生トップ</a></div></div>';
    if (!ONLINE) {
      view.innerHTML = '<section class="lesson">' + top + '<div class="soon"><p><b>声が届くのはオンライン版だけです。</b></p>' +
        '<p class="muted">学校のMac版では、録音はその端末の中で聞くだけです（送り先がありません）。' +
        "生徒がオンライン版（ログインして使う画面）で宿題を録音すると、ここ（オンライン版の先生・代表の画面）に届きます。</p></div></section>";
      return;
    }
    view.innerHTML = '<section class="lesson">' + top + '<p class="muted">読み込み中…</p></section>';
    var src = photoSource();
    src.list("voice").then(function (list) {
      if (route().item !== "voices") return;
      var names = {};
      list.forEach(function (x) { names[x.who] = 1; });
      var shown = list.filter(function (x) { return (!VO_VIEW.who || x.who === VO_VIEW.who) && (!VO_VIEW.todo || !x.mark); });
      var todo = list.filter(function (x) { return !x.mark; }).length;
      /* 生徒＋日 で まとめる */
      var groups = [], gi = {};
      shown.forEach(function (x) {
        var k = x.who + "|" + x.no;
        if (!(k in gi)) { gi[k] = groups.length; groups.push({ who: x.who, no: x.no, items: [] }); }
        groups[gi[k]].items.push(x);
      });
      var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + ">" + esc(label) + "</option>"; };
      view.innerHTML = '<section class="lesson">' + top +
        '<div class="box small">生徒が宿題で<b>言って録音した声</b>です。見本と同じに聞こえるかを聞いて、' +
        "<b>○（言えた）△（もう少し）×（ちがう）</b>を付けてください。聞けるのは<b>先生・代表と本人だけ</b>（ほかの生徒には聞こえません）。</div>" +
        '<div class="ph-filter"><select id="voWho">' + opt("", "全員", VO_VIEW.who) +
        Object.keys(names).sort().map(function (n2) { return opt(n2, n2, VO_VIEW.who); }).join("") + "</select>" +
        '<label class="ph-todo"><input type="checkbox" id="voTodo"' + (VO_VIEW.todo ? " checked" : "") + "> まだ聞いていない物だけ（" + todo + "）</label></div>" +
        (groups.length ? groups.map(function (g) {
          return '<div class="box"><b>' + esc(g.who) + "</b>　" + esc(dayLabel(g.no)) + "　（" + g.items.length + " こ）" +
            g.items.map(function (x) {
              return '<div class="ph-card' + (x.mark ? " ph-marked" : "") + '" data-id="' + esc(x.id) + '" style="margin-top:6px">' +
                '<div class="ph-q">' + esc(x.text || "") + "</div>" +
                '<div class="vo-play" data-id="' + esc(x.id) + '"><button class="btn" data-act="vo-load" data-id="' + esc(x.id) + '">▶ きく</button></div>' +
                '<div class="ph-marks">' + ["○", "△", "×"].map(function (m) {
                  return '<button class="btn ph-m' + (x.mark === m ? " on" : "") + '" data-act="ph-mark" data-id="' + esc(x.id) + '" data-m="' + m + '">' + m + "</button>";
                }).join("") +
                '<input class="ph-note" data-id="' + esc(x.id) + '" value="' + esc(x.note || "") + '" placeholder="ひとこと（例：「つ」が「ちゅ」）" maxlength="200"></div>' +
                '<div class="muted small">' + esc(jdate(x.taken_at)) + (x.marked_by ? "　／　確認：" + esc(x.marked_by) : "") + "</div></div>";
            }).join("") + "</div>";
        }).join("")
          : '<div class="soon"><p>' + (list.length ? "この条件の声はありません。" : "まだ声が届いていません。") + "</p>" +
            '<p class="muted small">生徒がオンライン版の「宿題」で「いって ろくおん」をすると、ここに届きます。</p></div>') +
        "</section>";
      document.getElementById("voWho").addEventListener("change", function (e) { VO_VIEW.who = e.target.value; render(); });
      document.getElementById("voTodo").addEventListener("change", function (e) { VO_VIEW.todo = e.target.checked; render(); });
      PH_VIEW.src = src;
    }).catch(function (e) {
      view.innerHTML = '<section class="lesson">' + top + '<div class="warn">読めませんでした（' + esc(e.message) + "）。" +
        (/NOT_CONFIGURED/.test(e.message) ? "置き場がまだ作られていません（代表の設定待ち）。" : "電波を確かめて、もう一度開いてください。") + "</div></section>";
    });
  }
  /* ▶ を押した時だけ その1つを取りに行く（20人分を一度に取ると回線が細い日に止まる） */
  function voiceLoad(el) {
    var id = el.getAttribute("data-id"), box = el.parentNode;
    box.innerHTML = '<span class="muted small">読み込み中…</span>';
    (PH_VIEW.src || photoSource()).img(id).then(function (url) {
      box.innerHTML = '<audio controls autoplay src="' + url + '"></audio>';
    }, function (e) { box.innerHTML = '<span class="muted small">聞けませんでした（' + esc(e.message) + "）</span>"; });
  }

  function photoMark(el) {
    var id = el.getAttribute("data-id"), m = el.getAttribute("data-m");
    var card = el.closest(".ph-card");
    var note = card ? card.querySelector(".ph-note").value : "";
    var cur = card && card.querySelector(".ph-m.on");
    if (cur && cur.getAttribute("data-m") === m) m = "";          /* もう一度押したら消す */
    (PH_VIEW.src || photoSource()).mark(id, m, note).then(function () {
      Array.prototype.forEach.call(card.querySelectorAll(".ph-m"), function (b) { b.classList.toggle("on", b.getAttribute("data-m") === m); });
      card.classList.toggle("ph-marked", !!m);
      toast(m ? m + " を付けました" : "印を消しました");
    }, function (e) { toast("付けられませんでした（" + e.message + "）"); });
  }

  /* ---------- 画面：履歴書アップロード ---------- */
  /* いま選ばれている履歴書ファイル（ドラッグでも「選ぶ」でも、ここに1つだけ入る） */
  var cvPicked = null;
  var cvExtract = { method: "", chars: 0 };

  /* 読み取りサーバー（面接アプリを開く.command で一緒に立ち上がる）が居るか確かめる */
  function cvServerReady() {
    if (location.protocol === "file:") return Promise.resolve(false);
    return fetch("cv-ping", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return !!(j && j.ok); })
      .catch(function () { return false; });
  }

  function cvSay(html, kind) {
    var el = document.getElementById("cvStatus");
    if (!el) return;
    el.className = "cv-status" + (kind ? " cv-" + kind : "");
    el.innerHTML = html;
  }

  /* ファイルをこのMacの中の読み取りサーバーに渡して、文字にして返してもらう。
     ★ネットには出さない。読み取ったのは「書いてある文字」だけで、中身の解釈はしない。 */
  function cvRead(file) {
    if (!file) return;
    cvPicked = file;
    cvExtract = { method: "", chars: 0 };
    var box = document.getElementById("cvResult");
    if (box) box.innerHTML = "";
    var mb = (file.size / 1048576).toFixed(1);
    cvSay("「" + esc(file.name) + "」（" + mb + "MB）を読んでいます…　<span class=\"muted\">写真・スキャンの履歴書は少し時間がかかります</span>", "busy");
    fetch("cv-extract", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file
    }).then(function (r) { return r.json(); }).then(function (j) {
      var ta = document.getElementById("cvText");
      if (!ta) return;
      var notes = (j.notes || []).map(esc).join("　／　");
      if (!j.ok || !j.text) {
        cvSay("<b>このファイルからは文字を読めませんでした。</b>" + (notes ? "<br>" + notes : "") +
          "<br>下の欄に手で貼り付けてください（履歴書ファイル自体は記録に残ります）。", "ng");
        return;
      }
      ta.value = j.text;
      cvExtract = { method: j.method || "", chars: j.chars || j.text.length };
      var how = j.method === "ocr" ? "写真から文字を読みました（OCR）"
        : j.method === "text+ocr" ? "PDFの文字＋写真から読みました"
        : "PDFの文字をそのまま読みました";
      cvSay("<b>" + esc(how) + "</b>　" + (j.chars || 0) + "文字" +
        (j.pages ? "・" + j.pages + "ページ" : "") + "・" + (j.seconds || 0) + "秒" +
        (notes ? "<br><span class=\"muted\">" + notes + "</span>" : "") +
        "<br><b>読み間違いがあります。下の文字を見て直してください。</b>", "ok");
      cvParse();
    }).catch(function (e) {
      cvSay("<b>読み取りサーバーに届きませんでした。</b>「面接アプリを開く.command」から開き直すと自動で読めます。" +
        "いまは下の欄に貼り付けてください。<br><span class=\"muted\">（" + esc(e.message) + "）</span>", "ng");
    });
  }

  function renderUpload() {
    headName.textContent = "履歴書から候補者を作る";
    view.innerHTML =
      '<section class="newform"><h1>履歴書を入れる</h1>' +
      '<p class="muted small">① 履歴書のPDF・写真を入れる → <b>自動で文字を読みます</b>　② 読んだ文字を見て直す　③「読み取る」→ 内容を確認して直す　④ 登録して面接へ</p>' +
      '<div class="cv-drop" id="cvDrop">' +
      '<div class="cv-drop-big">ここに履歴書をドラッグしてください</div>' +
      '<div class="muted small">PDF・写真（スマホで撮ったものでも可）・Word・テキスト　／　40MBまで</div>' +
      '<label class="btn btn-primary btn-xl">ファイルを選ぶ<input type="file" id="cvFile" accept=".pdf,.png,.jpg,.jpeg,.heic,.heif,.tif,.tiff,.webp,.txt,.csv,.doc,.docx,.rtf" hidden></label>' +
      "</div>" +
      '<div class="cv-status" id="cvStatus">確認しています…</div>' +
      '<div class="f-grid">' +
      '<label class="f-wide">履歴書の文字（自動で入ります。直せます）<textarea id="cvText" rows="10" placeholder="履歴書を上に入れると、ここに文字が入ります。読めなかった時は、ここに貼り付けてください。"></textarea></label>' +
      "</div>" +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" id="cvParse" data-act="cv-parse">読み取る</button>' +
      '<a class="btn btn-xl" href="#/new">手で入力する</a>' +
      '<a class="btn btn-xl" href="#/">やめる</a></div>' +
      '<div id="cvResult"></div>' +
      '<p class="note-inline muted small">★読み取りは<b>このMacの中だけ</b>で行います（ネットに送りません）。取り出すのは<b>書いてある文字だけ</b>で、AIの解析ではありません。' +
      "写真・手書き・ネパール語（デーヴァナーガリー文字）は読み間違い・読み落としがあります。" +
      "拾えなかった項目は空のままにして、面接で確認してください。履歴書に書いていないことを、こちらで作ることはありません。</p>" +
      "</section>";

    cvPicked = null;
    cvExtract = { method: "", chars: 0 };

    var input = document.getElementById("cvFile");
    var drop = document.getElementById("cvDrop");
    input.addEventListener("change", function () { cvRead(input.files[0]); });
    ["dragenter", "dragover"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); });
    });
    drop.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) cvRead(f); else toast("ファイルを1つ入れてください");
    });

    cvServerReady().then(function (ok) {
      if (ok) cvSay("履歴書を入れてください。<b>PDFも写真も、このMacの中で自動で文字にします。</b>");
      else cvSay("<b>いまは自動で読めません。</b>「面接アプリを開く.command」から開き直すと、PDF・写真から自動で文字を読めます。" +
        "このままでも、下の欄に貼り付ければ使えます。", "ng");
    });
  }

  function cvParse() {
    var text = document.getElementById("cvText").value;
    var file = cvPicked;
    if (!text.trim()) { toast("履歴書を入れるか、文字を貼り付けてください"); return; }
    var r = parseResume(text);
    var box = document.getElementById("cvResult");
    var checked = function (code) { return r.works.indexOf(code) >= 0 ? " checked" : ""; };
    box.innerHTML =
      '<h2 class="cv-h">読み取った内容（必ず確認して直してください）</h2>' +
      '<p class="muted small">' + (r.evidence.length ? "拾えた言葉：" + esc(r.evidence.join("　／　")) : "職歴らしい言葉は拾えませんでした。下で選んでください。") +
      "　（" + r.lines + "行を確認" + (r.from_section ? "・職歴欄から" : "") + "）</p>" +
      '<form id="cvForm" autocomplete="off"><div class="f-grid">' +
      '<label class="f-wide">名前 <b class="req">必須</b><input name="name" id="cvName" value="' + esc(r.name) + '" placeholder="例：SITA RAI"></label>' +
      '<label>職種（日本で行きたい仕事） <b class="req">必須</b><input name="job" value="' + esc(r.job) + '" placeholder="例：介護／農業／建設" required></label>' +
      '<label>職場名<input name="work_place" value="' + esc(r.work_place) + '"></label>' +
      '<fieldset class="f-wide"><legend>職歴（直せます）</legend><div class="chips">' +
      WORK_TYPES.map(function (t) {
        return '<label class="pick"><input type="checkbox" name="works" value="' + t.code + '"' + checked(t.code) + "><span>" + t.label + "</span></label>";
      }).join("") + "</div></fieldset>" +
      '<fieldset class="f-wide"><legend>その仕事は今も続けている？</legend><div class="chips">' +
      ['<label class="pick"><input type="radio" name="work_ended" value="no"' + (r.work_ended === "no" ? " checked" : "") + "><span>今も働いている</span></label>",
       '<label class="pick"><input type="radio" name="work_ended" value="yes"' + (r.work_ended === "yes" ? " checked" : "") + "><span>辞めた</span></label>",
       '<label class="pick"><input type="radio" name="work_ended" value=""' + (r.work_ended ? "" : " checked") + "><span>分からない</span></label>"].join("") +
      "</div></fieldset>" +
      '<label>日本語資格<input name="japanese_cert" value="' + esc(r.japanese_cert) + '"></label>' +
      '<label>SSW資格<input name="ssw_cert" value="' + esc(r.ssw_cert) + '"></label>' +
      "</div>" +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" type="submit" id="cvSubmit">この内容で登録して面接へ</button></div></form>';
    document.getElementById("cvForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      try {
        var cand = newCandidateFromForm({
          name: fd.get("name"), job: fd.get("job"), works: fd.getAll("works"), work_place: fd.get("work_place"),
          work_ended: fd.get("work_ended"), japanese_cert: fd.get("japanese_cert"), ssw_cert: fd.get("ssw_cert"), today: today()
        }, candidates());
        cand.resume = { file: file ? file.name : "", size: file ? file.size : 0, added_on: today(), text_lines: r.lines,
          read_by: cvExtract.method || "貼り付け", read_chars: cvExtract.chars || text.length };
        cand.work_history = (cand.work_history || "") + (file ? "／履歴書：" + file.name : "");
        buildQuestions(cand, BANK);
        writeJSON(IMPORT_KEY, mergeCandidates(readJSON(IMPORT_KEY, []), [cand]));
        go(cHash(cand));
      } catch (err) { toast(err.message); }
    });
    document.getElementById("cvName").focus();
  }

  /* ---------- 画面：ホーム ---------- */
  function renderHome() {
    headName.textContent = "";
    var list = candidates();
    var imported = readJSON(IMPORT_KEY, []).length;
    view.innerHTML =
      '<section class="home">' +
      '<div class="home-head"><h1>候補者を選んでください</h1>' +
      '<div class="tools"><a class="btn btn-primary" id="uploadBtn" href="#/upload">＋ 履歴書</a>' +
      '<a class="btn" id="newBtn" href="#/new">＋ 新しい候補者</a>' +
      '<a class="btn" href="#/results">全結果</a>' +
      '<button class="btn" data-act="guide">採点基準</button>' +
      '<label class="btn">CSVで候補者を追加<input type="file" id="csvIn" accept=".csv,text/csv" hidden></label>' +
      (imported ? '<button class="btn btn-ghost" data-act="clear-import">追加分を一覧から消す（' + imported + "人）</button>" : "") +
      "</div></div>" +
      fileWarning() +
      (list.length ? "" : '<div class="soon"><p><b>候補者がまだ登録されていません。</b></p>' +
        "<p>「＋ 履歴書」または「＋ 新しい候補者」から登録すると、ここに並びます。</p></div>") +
      '<div class="cand-grid">' +
      list.map(function (c) {
        var st = statusOf(c);
        var s = stats(questionsOf(c), (getRec(c.candidate_id) || {}).answers, BANK);
        return '<a class="cand" href="' + cHash(c) + '" data-cid="' + esc(c.candidate_id) + '">' +
          '<span class="cand-no">' + esc(c.no) + "</span>" +
          '<span class="cand-name">' + esc(c.name) + "</span>" +
          '<span class="chip st-' + st + '">' + st + (s.avg != null ? " " + fmt(s.avg) : "") + "</span></a>";
      }).join("") + "</div></section>";

    document.getElementById("csvIn").addEventListener("change", function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var add = candidatesFromCSV(fr.result);
          add.forEach(function (c) { buildQuestions(c, BANK); });
          writeJSON(IMPORT_KEY, mergeCandidates(readJSON(IMPORT_KEY, []), add));
          toast(add.length + "人を読み込みました");
          render();
        } catch (err) { toast("読み込めません：" + err.message); }
      };
      fr.readAsText(f, "utf-8");
    });
  }

  /* ---------- 画面：新しい候補者（面接当日にその場で登録） ---------- */
  function renderNew() {
    headName.textContent = "新しい候補者";
    var jobs = ["介護", "外食", "建設", "農業", "工業製品製造", "飲食料品製造", "ビルクリーニング", "宿泊", "自動車運送"];
    view.innerHTML =
      '<section class="newform"><h1>新しい候補者を登録して面接する</h1>' +
      '<form id="newForm" autocomplete="off">' +
      '<div class="f-grid">' +
      '<label class="f-wide">名前 <b class="req">必須</b><input name="name" id="fName" placeholder="例：SITA RAI"></label>' +
      '<label>職種<input name="job" id="fJob" value="介護" list="jobList"><datalist id="jobList">' +
      jobs.map(function (j) { return '<option value="' + j + '">'; }).join("") + "</datalist></label>" +
      '<label>職場名 <span class="muted">（職歴を1つ選んだ時だけ質問に入る）</span><input name="work_place" id="fPlace" placeholder="例：CALM RESTAURANT"></label>' +
      '<fieldset class="f-wide"><legend>職歴（当てはまるものを全部）</legend><div class="chips">' +
      WORK_TYPES.map(function (t) {
        return '<label class="pick"><input type="checkbox" name="works" value="' + t.code + '"><span>' + t.label + "</span></label>";
      }).join("") + "</div></fieldset>" +
      '<fieldset class="f-wide"><legend>その仕事は今も続けている？</legend><div class="chips">' +
      '<label class="pick"><input type="radio" name="work_ended" value="no"><span>今も働いている</span></label>' +
      '<label class="pick"><input type="radio" name="work_ended" value="yes"><span>辞めた</span></label>' +
      '<label class="pick"><input type="radio" name="work_ended" value="" checked><span>分からない</span></label></div></fieldset>' +
      '<label>日本語資格<input name="japanese_cert" placeholder="例：JFT-Basic A2 合格"></label>' +
      '<label>SSW資格<input name="ssw_cert" placeholder="例：介護技能評価試験 合格"></label>' +
      "</div>" +
      '<p class="muted small">職歴と職種から質問を自動で作ります（介護なら介護の質問、それ以外は「なぜ日本で○○の仕事をしたいですか？」など）。</p>' +
      '<div class="start-btns"><button class="btn btn-primary btn-xl" type="submit" id="newSubmit">登録して面接へ</button>' +
      '<a class="btn btn-xl" href="#/">やめる</a></div>' +
      "</form></section>";
    document.getElementById("fName").focus();
    document.getElementById("newForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      try {
        var cand = newCandidateFromForm({
          name: fd.get("name"), job: fd.get("job"), works: fd.getAll("works"), work_place: fd.get("work_place"),
          work_ended: fd.get("work_ended"), japanese_cert: fd.get("japanese_cert"), ssw_cert: fd.get("ssw_cert"), today: today()
        }, candidates());
        buildQuestions(cand, BANK);
        writeJSON(IMPORT_KEY, mergeCandidates(readJSON(IMPORT_KEY, []), [cand]));
        go(cHash(cand));
      } catch (err) { toast(err.message); }
    });
  }

  /* ---------- 画面：面接開始 ---------- */
  function renderStart(c) {
    headName.textContent = c.no + ". " + c.name;
    var qs = questionsOf(c);
    var rec = getRec(c.candidate_id);
    var st = statusOf(c);
    var s = stats(qs, rec && rec.answers, BANK);
    var resumeIdx = rec ? Math.min(rec.current_index || 0, qs.length - 1) : 0;
    var btns;
    if (st === "未実施") {
      btns = '<button class="btn btn-primary btn-xl" id="startBtn" data-act="start" data-mode="full">面接を開始する（全' + questionsFor(c, "full").length + "問）</button>" +
        (c.no_common ? "" : '<button class="btn btn-xl" id="startShortBtn" data-act="start" data-mode="short">短縮版で開始（' + questionsFor(c, "short").length + "問）</button>");
    } else if (st === "面接中") {
      btns = '<a class="btn btn-primary btn-xl" id="startBtn" href="' + cHash(c) + "/q/" + (resumeIdx + 1) + '">続きから再開（Q' + (resumeIdx + 1) + "）</a>" +
        '<a class="btn btn-xl" href="' + cHash(c) + '/q/1">Q1から見直す</a>' +
        '<a class="btn btn-xl" href="' + cHash(c) + '/result">途中の結果を見る</a>';
    } else {
      btns = '<a class="btn btn-primary btn-xl" id="startBtn" href="' + cHash(c) + '/result">結果を見る</a>' +
        '<a class="btn btn-xl" href="' + cHash(c) + '/q/1">質問を見直す</a>';
    }
    var row = function (k, v) { return "<tr><th>" + k + "</th><td>" + esc(v || "—") + "</td></tr>"; };
    view.innerHTML =
      '<section class="start">' +
      '<div class="start-name"><span class="cand-no">' + esc(c.no) + "</span><h1>" + esc(c.name) + "</h1>" +
      '<span class="chip st-' + st + '">' + st + "</span></div>" +
      '<table class="profile">' +
      row("候補者番号", c.candidate_id) + row("職種", c.job) + row("日本語資格", c.japanese_cert) +
      row("SSW資格", c.ssw_cert) + row("主な職歴", c.work_history) +
      row("面接質問数", (st === "未実施" ? questionsFor(c, "full").length + "問" + (c.no_common ? "" : "（短縮版 " + questionsFor(c, "short").length + "問）")
        : qs.length + "問" + (modeOf(c) === "short" ? "・短縮版" : "") + "（採点済み " + s.answered + "問" + (s.skipped ? "・飛ばし " + s.skipped + "問" : "") + "）")) +
      "</table>" +
      '<p class="muted small">資格・職歴は履歴書の記載です（原本は未確認）。</p>' +
      '<div class="start-btns">' + btns + "</div>" +
      '<div class="start-links">' +
      (rec ? '<button class="linkbtn" data-act="reset">この候補者の採点をすべて消す</button>' : "") +
      (isAdded(c) ? '<button class="linkbtn" data-act="remove-cand">この候補者を一覧から消す</button>' : "") + "</div>" +
      "</section>";
  }

  /* ---------- 画面：質問 ---------- */
  function renderQuestion(c, n) {
    var qs = questionsOf(c);
    if (n < 1 || n > qs.length || isNaN(n)) { go(cHash(c) + "/q/1"); return; }
    headName.textContent = c.no + ". " + c.name;
    var idx = n - 1, q = qs[idx];
    var rec = getRec(c.candidate_id);
    if (rec && rec.current_index !== idx) setIndex(c, idx);
    var ans = rec && rec.answers[q.question_id];
    var cur = ans ? ans.score : 0;
    var s = stats(qs, rec && rec.answers, BANK);
    var last = idx === qs.length - 1;
    var auto = settings().auto_next;

    view.innerHTML =
      '<section class="q-screen" data-idx="' + idx + '">' +
      '<div class="q-top"><span class="q-count" id="qCount">Q' + n + " / " + qs.length + "</span>" +
      '<span class="q-cat" id="qCat">' + q.category + " " + esc(catName(BANK, q.category)) + "</span>" +
      (ans && ans.skipped ? '<span class="q-skipped" id="qSkipped">飛ばした質問</span>' : "") +
      '<span class="q-done">採点済み ' + s.answered + " / " + qs.length + (s.skipped ? "・飛ばし " + s.skipped : "") + "</span></div>" +
      '<div class="progress"><i style="width:' + Math.round((n / qs.length) * 100) + '%"></i></div>' +
      '<div class="q-text" id="qText">' + esc(q.text) + "</div>" +
      (q.hint ? '<details class="q-hint" id="qHint"><summary>見るポイント（面接官用）</summary><p>' + esc(q.hint) + "</p></details>" : "") +
      '<div class="scores" role="group" aria-label="採点">' +
      [1, 2, 3, 4, 5].map(function (v) {
        var g = SCORE_GUIDE[5 - v];
        return '<button class="score s' + v + (cur === v ? " on" : "") + '" data-score="' + v + '" aria-pressed="' + (cur === v) + '">' +
          "<b>" + v + "</b><small>" + g.short + "</small></button>";
      }).join("") + "</div>" +
      '<div class="q-nav">' +
      '<button class="btn btn-nav" id="prevBtn" data-act="prev"' + (idx === 0 ? " disabled" : "") + ">← 前へ</button>" +
      '<div class="q-mid">' +
      '<button class="btn" id="skipBtn" data-act="skip">飛ばす</button>' +
      '<button class="btn" data-act="guide">採点基準</button>' +
      '<button class="btn" data-act="memo">メモ' + (rec && rec.memo ? " ✓" : "") + "</button>" +
      '<button class="btn btn-ghost" data-act="toggle-auto" id="autoBtn">自動で次へ：' + (auto ? "ON" : "OFF") + "</button>" +
      "</div>" +
      (last
        ? '<button class="btn btn-primary btn-nav" id="resultBtn" data-act="finish">結果を見る</button>'
        : '<button class="btn btn-primary btn-nav" id="nextBtn" data-act="next">次へ →</button>') +
      "</div></section>";
  }

  /* v＝1〜5 / null＝飛ばす（飛ばした時は自動送りの設定に関係なく次へ） */
  function onScore(v) {
    var r = route();
    if (r.name !== "q") return;
    var c = findCand(r.cid), idx = r.n - 1;
    saveScore(c, idx, v);
    clearTimeout(autoTimer);
    renderQuestion(c, r.n);
    var qs = questionsOf(c);
    if ((settings().auto_next || v == null) && idx < qs.length - 1) {
      autoTimer = setTimeout(function () {
        var now = route();
        if (now.name === "q" && now.cid === r.cid && now.n === r.n && !modalOpen()) go(cHash(c) + "/q/" + (r.n + 1));
      }, AUTO_DELAY);
    } else if (idx === qs.length - 1) {
      toast("最後の質問です。「結果を見る」を押してください");
    }
  }

  function move(delta) {
    var r = route();
    if (r.name !== "q") return;
    clearTimeout(autoTimer);
    var c = findCand(r.cid), qs = questionsOf(c), n = r.n + delta;
    if (n < 1) return;
    if (n > qs.length) { finish(c); return; }
    go(cHash(c) + "/q/" + n);
  }

  function finish(c) {
    var rec = ensureRec(c);
    rec.interview_status = "完了";
    if (!rec.interview_date) rec.interview_date = today();
    putRec(rec);
    go(cHash(c) + "/result");
    if (SYNC_ON) sendResult(c);
  }

  /* ---------- スプレッドシートへ送る ---------- */
  function payloadOf(c) { return buildSyncPayload(c, questionsOf(c), ensureRec(c), BANK, modeOf(c)); }

  function syncState(c) {
    var rec = getRec(c.candidate_id);
    if (!rec || statusOf(c) === "未実施") return "";
    if (rec.synced_sig && rec.synced_sig === payloadOf(c).sig) return "送信済み";
    return rec.synced_at ? "変更あり・未送信" : "未送信";
  }

  var sending = {};
  function sendResult(c, quiet) {
    if (!SYNC_ON || sending[c.candidate_id]) return Promise.resolve(false);
    var rec = getRec(c.candidate_id);
    if (!rec || !rec.interview_date) return Promise.resolve(false);
    var p = payloadOf(c);
    sending[c.candidate_id] = true;
    return fetch(CONFIG.sync_url, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: CONFIG.sync_token, schema: p.schema, record: p.record })
    }).then(function (res) { return res.json(); }).then(function (out) {
      if (!out || !out.ok) throw new Error((out && out.error) || "応答なし");
      var r = getRec(c.candidate_id);
      r.synced_sig = p.sig; r.synced_at = new Date().toISOString();
      putRec(r);
      if (!quiet) toast(c.name + " をスプレッドシートに送りました");
      return true;
    }).catch(function (err) {
      toast("送れませんでした（" + err.message + "）。結果はこのパソコンに残っています");
      return false;
    }).then(function (ok) {
      delete sending[c.candidate_id];
      var r = route();
      if ((r.name === "result" && r.cid === c.candidate_id) || r.name === "results") refreshSyncView();
      return ok;
    });
  }

  function sendAllPending() {
    var list = candidates().filter(function (c) { var s = syncState(c); return s === "未送信" || s === "変更あり・未送信"; });
    if (!list.length) { toast("未送信の結果はありません"); return; }
    var okN = 0, i = 0;
    (function next() {
      if (i >= list.length) { toast(okN + " / " + list.length + " 人を送りました"); return; }
      sendResult(list[i++], true).then(function (ok) { if (ok) okN++; next(); });
    })();
  }

  /* 送信後に画面全体を描き直さず、送信状態の表示だけ更新する（面接官の操作を邪魔しない） */
  function refreshSyncView() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-sync-cid]"), function (el) {
      var c = findCand(el.getAttribute("data-sync-cid"));
      if (c) el.outerHTML = syncChip(c);
    });
  }

  function syncChip(c) {
    if (!SYNC_ON) return "";
    var s = syncState(c);
    if (!s) return '<span class="sync-chip" data-sync-cid="' + esc(c.candidate_id) + '"></span>';
    return '<span class="sync-chip sync-' + (s === "送信済み" ? "ok" : "ng") + '" data-sync-cid="' + esc(c.candidate_id) + '">' + s + "</span>";
  }

  /* ---------- 画面：結果 ---------- */
  function renderResult(c) {
    headName.textContent = c.no + ". " + c.name;
    var qs = questionsOf(c);
    var rec = getRec(c.candidate_id) || ensureRec(c);
    var s = stats(qs, rec.answers, BANK);
    var maxD = Math.max(1, s.dist[5], s.dist[4], s.dist[3], s.dist[2], s.dist[1]);
    var st = statusOf(c);
    view.innerHTML =
      '<section class="result">' +
      '<div class="res-head"><h1>' + esc(c.name) + ' <span class="muted">' + esc(c.candidate_id) + "</span></h1>" +
      '<span class="chip st-' + st + '">' + st + "</span>" +
      '<span class="muted">面接日 ' + esc(rec.interview_date || "—") + "</span>" + syncChip(c) +
      '<div class="res-btns">' + (SYNC_ON && rec.interview_date ? '<button class="btn" id="sendBtn" data-act="send">スプレッドシートに送る</button>' : "") +
      '<a class="btn" href="' + cHash(c) + "/q/" + (Math.min(rec.current_index || 0, qs.length - 1) + 1) + '">質問に戻って修正</a>' +
      '<a class="btn" href="#/results">全結果</a><a class="btn btn-primary" href="#/">ホームへ</a></div></div>' +
      '<div class="res-grid">' +
      '<div class="res-card res-main">' +
      '<div class="avg"><span id="resAvg">' + fmt(s.avg) + '</span><small> / 5</small></div>' +
      '<div class="level" id="resLevel">' + esc(s.level || "未採点") + "</div>" +
      '<p class="muted small">参考評価です。採用可否は自動で決めません。最終判断は面接官が行います。</p>' +
      '<table class="nums">' +
      "<tr><th>総質問数</th><td id='resTotal'>" + s.total + "</td></tr>" +
      "<tr><th>回答済み</th><td id='resAnswered'>" + s.answered + "</td></tr>" +
      "<tr><th>未採点</th><td id='resUnscored'>" + s.unscored + "</td></tr>" +
      (s.skipped ? "<tr><th>飛ばした質問</th><td id='resSkipped'>" + s.skipped + "</td></tr>" : "") +
      "<tr><th>合計点</th><td id='resSum'>" + s.sum + "</td></tr></table></div>" +
      '<div class="res-card res-dist"><h2>点数の内訳</h2><div class="bars">' +
      [5, 4, 3, 2, 1].map(function (v) {
        return '<div class="bar-row"><span class="bar-k">' + v + '点</span><span class="bar"><i class="s' + v + '" style="width:' +
          Math.round((s.dist[v] / maxD) * 100) + '%"></i></span><span class="bar-v" data-dist="' + v + '">' + s.dist[v] + "問</span></div>";
      }).join("") + "</div></div>" +
      '<div class="res-card res-cat"><h2>カテゴリー別平均</h2><div class="bars">' +
      s.byCat.map(function (x) {
        return '<div class="bar-row"><span class="bar-k">' + x.code + " " + esc(x.name) + '</span><span class="bar"><i style="width:' +
          (x.avg == null ? 0 : Math.round((x.avg / 5) * 100)) + '%"></i></span><span class="bar-v" data-cat="' + x.code + '">' +
          fmt(x.avg) + "</span></div>";
      }).join("") + "</div></div>" +
      '<div class="res-card res-memo"><h2>面接官メモ</h2><p class="memo-view">' + (rec.memo ? esc(rec.memo) : '<span class="muted">なし</span>') + "</p>" +
      '<button class="btn" data-act="memo">メモを書く</button></div>' +
      "</div></section>";
  }

  /* ---------- 画面：全結果 ---------- */
  function renderResults() {
    headName.textContent = "";
    var list = candidates();
    view.innerHTML =
      '<section class="results"><div class="home-head"><h1>全候補者の結果</h1>' +
      '<div class="tools">' + (SYNC_ON ? '<button class="btn" id="sendAllBtn" data-act="send-all">未送信をまとめて送る</button>' : "") +
      '<button class="btn" data-act="export">結果をCSVで保存</button>' +
      '<button class="btn" id="backupBtn" data-act="backup">バックアップを保存</button>' +
      '<label class="btn" id="restoreBtn">バックアップを読み込む<input type="file" id="bkIn" accept=".json,application/json" hidden></label>' +
      '<button class="btn btn-ghost" id="wipeBtn" data-act="wipe">データを初期化</button><a class="btn btn-primary" href="#/">ホームへ</a></div></div>' +
      fileWarning() + '<table class="rtable"><thead><tr><th>No</th><th>名前</th><th>面接状況</th><th>平均点</th><th>会話レベル</th><th>採点</th><th>面接日</th>' + (SYNC_ON ? "<th>送信</th>" : "") + "</tr></thead><tbody>" +
      list.map(function (c) {
        var rec = getRec(c.candidate_id);
        var s = stats(questionsOf(c), rec && rec.answers, BANK);
        var st = statusOf(c);
        var href = st === "未実施" ? cHash(c) : cHash(c) + "/result";
        return '<tr data-cid="' + esc(c.candidate_id) + '"><td>' + esc(c.no) + '</td><td><a href="' + href + '">' + esc(c.name) + "</a></td>" +
          '<td><span class="chip st-' + st + '">' + st + "</span></td><td class='num'>" + fmt(s.avg) + "</td><td>" + esc(s.level || "—") +
          "</td><td class='num'>" + s.answered + " / " + s.total + (s.skipped ? "<small class='muted'>（飛ばし" + s.skipped + "）</small>" : "") + "</td><td>" + esc((rec && rec.interview_date) || "—") + "</td>" + (SYNC_ON ? "<td>" + syncChip(c) + "</td>" : "") + "</tr>";
      }).join("") + "</tbody></table>" +
      '<p class="muted small">平均点・会話レベルは参考評価です。採用可否は面接官が判断します。</p></section>';

    document.getElementById("bkIn").addEventListener("change", function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var inc = JSON.parse(fr.result);
          var cur = { records: db().records, candidates: readJSON(IMPORT_KEY, []) };
          var m = mergeBackup(cur, inc);
          writeJSON(KEY, { records: m.records });
          writeJSON(IMPORT_KEY, m.candidates.filter(function (c) {
            return !(window.OUKA_INTERVIEW_CANDIDATES || []).some(function (b) { return b.candidate_id === c.candidate_id; });
          }));
          toast("読み込みました（追加 " + m.added + "人・更新 " + m.updated + "人・そのまま " + m.kept + "人）");
          render();
        } catch (err) { toast("読み込めません：" + err.message); }
      };
      fr.readAsText(f, "utf-8");
    });
  }

  function backup() {
    var data = { app: "ouka-interview", ver: 1, saved_at: new Date().toISOString(),
      records: db().records, candidates: readJSON(IMPORT_KEY, []) };
    var blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "OUKA_会話面接_バックアップ_" + today() + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    toast("バックアップを保存しました（ダウンロードフォルダ）");
  }

  function exportCSV() {
    var cols = ["candidate_id", "candidate_name", "question_id", "question_text", "category", "score", "interview_date", "interview_status", "mode", "memo"];
    var lines = [cols.join(",")];
    candidates().forEach(function (c) {
      var rec = getRec(c.candidate_id);
      if (!rec) return;
      var st = statusOf(c);
      questionsOf(c).forEach(function (q) {
        var a = rec.answers[q.question_id];
        lines.push([c.candidate_id, c.name, q.question_id, q.text, q.category + " " + catName(BANK, q.category),
          a ? (a.skipped ? "飛ばし" : a.score) : "", rec.interview_date, st, modeOf(c) === "short" ? "短縮版" : "全問", rec.memo].map(csvCell).join(","));
      });
    });
    if (lines.length === 1) { toast("まだ保存する結果がありません"); return; }
    var blob = new Blob(["\uFEFF" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "OUKA_会話面接結果_" + today() + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- ルーター ---------- */
  function route() {
    var h = (location.hash || "#/").replace(/^#/, "");
    var m;
    if (h === "/results") return { name: "results" };
    if (h === "/new") return { name: "new" };
    var sf = h.match(/^\/set\/([a-z]+)$/);
    if (sf) return { name: "setfield", code: sf[1] };
    if (h === "/check") return { name: "check" };
    if (h === "/candidates") return { name: "candidates" };
    if (h === "/upload") return { name: "upload" };
    if (h === "/student") return { name: "hub", hub: "student" };
    if (h === "/teacher") return { name: "hub", hub: "teacher" };
    if (h === "/nepali") return { name: "hub", hub: "nepali" };
    var mm = h.match(/^\/(student|teacher|nepali)\/([a-z_]+)(?:\/(\d+))?(?:\/([a-z]+))?$/);
    if (mm) return { name: "soon", hub: mm[1], item: mm[2], day: mm[3] ? parseInt(mm[3], 10) : 0, sub: mm[4] || "" };
    if ((m = h.match(/^\/c\/([^/]+)\/q\/(\d+)$/))) return { name: "q", cid: decodeURIComponent(m[1]), n: parseInt(m[2], 10) };
    if ((m = h.match(/^\/c\/([^/]+)\/result$/))) return { name: "result", cid: decodeURIComponent(m[1]) };
    if ((m = h.match(/^\/c\/([^/]+)$/))) return { name: "start", cid: decodeURIComponent(m[1]) };
    return { name: "home" };
  }

  /* ファイルとして開くと Google へ送れない（Apps Script への送信が返らない）。気づけるように出す。 */
  function fileWarning() {
    if (location.protocol !== "file:") return "";
    return '<div class="warn">この開き方では<b>スプレッドシートに送れません</b>。' +
      '「面接アプリを開く.command」から開き直してください。' +
      (Object.keys(db().records).length ? '採点済みの記録は<b>「バックアップを保存」</b>（下のボタン）→ 新しい画面の「バックアップを読み込む」で移せます。' : "") +
      '<button class="btn btn-sm" data-act="backup">バックアップを保存</button></div>';
  }

  var lastScrollKey = "";
  function render() {
    /* 2026-10-23 テスター「書き順の ①② の たびに 画面が 上に 戻る（iPhone SE）」＝同じ画面・同じ場面の 描き直しでは 位置を 保つ */
    var scrollKey = location.hash + "|" + (AIS ? AIS.si + "/" + AIS.bi : ""), keepY = scrollKey === lastScrollKey ? [view.scrollTop, window.scrollY] : null;
    lastScrollKey = scrollKey;
    /* 入力中の欄を消しながら描き直すとブラウザがエラーを出すので、先に手を離す */
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    clearTimeout(autoTimer);
    clearTimeout(toastTimer);
    document.getElementById("toast").classList.remove("show");
    closeModal();
    var r = route();
    /* オンライン版：役割で開けない画面は、その人のホームへ戻す（生徒は生徒の画面だけ） */
    if (ONLINE && !ONLINE.allow(r)) { location.replace(ONLINE.home()); return; }
    var c = r.cid ? findCand(r.cid) : null;
    if (r.cid && !c) { toast("候補者が見つかりません"); r = { name: "home" }; }
    document.body.setAttribute("data-screen", r.name);
    if (!(r.name === "soon" && r.item === "report")) RP_REMOTE = null;
    if (!(r.name === "soon" && r.item === "kana") && KS) { if (KS.mr && KS.mr.state === "recording") KS.mr.stop(); KS = null; }   /* あいうえお から出たら 録音を止める */
    if (!(r.name === "soon" && (r.item === "qa" || r.item === "nepali_qa" || r.item === "nepali_answer"))) NQ_REMOTE = null;   /* 質問と答えの画面に 入るたびに 読み直す */
    if (!(r.name === "soon" && (r.item === "ai" || r.item === "nepali" || (r.hub === "nepali" && r.item === "learn"))) && AIS) { aiStop(); AIS = null; }   /* 2026-10-05 翔太の入口（#/nepali/learn）を 数え忘れていて「N1を はじめる」が 押せなかった */   /* AIの授業から出たら声と録音を止める（続きは保存してある） */   /* 報告の画面に入るたびに返事を読み直す */
    if (r.name === "setfield") {
      if (fieldList().some(function (f) { return f.code === r.code; })) { setField(r.code); toast(currentField().label + "コースにしました"); }
      go("#/student/media");
      return;
    }
    if (r.name === "home") renderPlatform();
    else if (r.name === "candidates") renderHome();
    else if (r.name === "upload") renderUpload();
    else if (r.name === "hub") renderHub(r.hub);
    else if (r.name === "soon") {
      var kk = r.hub + "/" + r.item;
      if (kk === "teacher/study") renderLive(r.hub, r.item, r.day || 0);
      else if (kk === "student/homework" && LESSONS && r.day > 1000) renderLive(r.hub, r.item, r.day);   /* オリエンテーション O1〜O10＝1001〜1010 */
      else if (LIVE[kk] && (LESSONS || r.hub === "nepali")) renderLive(r.hub, r.item, r.day && r.day <= dayCount() ? r.day : 0);
      else renderSoon(r.hub, r.item);
    }
    else if (r.name === "check") renderCheck();
    else if (r.name === "results") { renderResults(); }
    else if (r.name === "new") renderNew();
    else if (r.name === "start") renderStart(c);
    else if (r.name === "q") renderQuestion(c, r.n);
    else if (r.name === "result") renderResult(c);
    if (keepY) { view.scrollTop = keepY[0]; window.scrollTo(0, keepY[1]); } else view.scrollTop = 0;
    fbFab();
    tourMaybe(r);
    if (ONLINE && ONLINE.afterRender) ONLINE.afterRender(view);
  }

  /* ---------- 操作 ---------- */
  document.addEventListener("click", function (e) {
    var sb = e.target.closest("[data-score]");
    if (sb) { onScore(parseInt(sb.getAttribute("data-score"), 10)); return; }
    var el = e.target.closest("[data-act]");
    if (!el) { if (e.target === modal) closeModal(); return; }
    var act = el.getAttribute("data-act");
    var r = route(), c = r.cid ? findCand(r.cid) : null;
    if (act === "prev") move(-1);
    else if (act === "next") move(1);
    else if (act === "finish") finish(c);
    else if (act === "skip") onScore(null);
    else if (act === "send") sendResult(c);
    else if (act === "send-all") sendAllPending();
    else if (act === "start") {
      var rec = ensureRec(c);
      rec.mode = el.getAttribute("data-mode") === "short" ? "short" : "full";
      putRec(rec);
      go(cHash(c) + "/q/1");
    }
    else if (act === "guide") showGuide();
    else if (act === "memo") showMemo(c);
    else if (act === "close-modal") { closeModal(); if (r.name === "q" || r.name === "result") render(); }
    else if (act === "toggle-auto") { var s = settings(); s.auto_next = !s.auto_next; writeJSON(SETTINGS_KEY, s); render(); }
    else if (act === "export") exportCSV();
    else if (act === "backup") backup();
    else if (act === "cv-parse") cvParse();
    else if (act === "set-field") { setField(el.getAttribute("data-field")); toast(el.textContent + "コースにしました"); render(); }
    else if (act === "set-today") { setCurrentDay(parseInt(el.getAttribute("data-day"), 10)); toast("Day " + el.getAttribute("data-day") + " を「今日」にしました"); render(); }
    else if (act === "drill-pick" && quiz) {
      var pid = quiz.ids[quiz.idx];
      quiz.picked[pid] = LESSONS.problems[pid].choices[parseInt(el.getAttribute("data-i"), 10)];
      if (!quiz.extra && !quiz.retry) drSave(quiz.day, quiz.ids, quiz.picked, currentField().code);   /* もっと問題（試作）は まだ記録しない */
      render();
    }
    else if (act === "drill-next" && quiz) { quiz.idx++; render(); }
    else if (act === "drill-prev" && quiz) { quiz.idx = Math.max(0, quiz.idx - 1); render(); }
    else if (act === "drill-again" && quiz) { quiz = null; render(); }
    else if (act === "drill-wrong" && quiz) {
      var wr = quiz.ids.filter(function (id) { return quiz.picked[id] !== LESSONS.problems[id].answer; });
      if (wr.length) { quiz = { day: quiz.day, ids: wr, idx: 0, picked: {}, retry: true, extra: quiz.extra, key: quiz.key }; render(); }
    }
    else if (/^cl-/.test(act) && clAct(act, el)) { /* 出席と 終わりの5分 */ }
    else if (/^hw-/.test(act) && hwAct(act, el)) { /* 宿題の中の操作 */ }
    else if (/^ai-/.test(act) && aiAct(act, el)) { /* AIの授業の中の操作 */ }
    else if (/^kn-/.test(act) && kanaAct(act, el)) { /* あいうえお（声で）の操作 */ }
    else if (/^km-/.test(act) && kmAct(act, el)) { /* 建設の模擬試験の操作 */ }
    else if (/^ivp-/.test(act) && ivpAct(act, el)) { /* 面接の れんしゅうの操作 */ }
    else if (act === "fb-open") fbOpen();
    else if (act === "as-group") { AS_PICK.group = el.getAttribute("data-g"); render(); }
    else if (act === "as-send") asSend();
    else if (act === "fb-mood" && FB) { FB.mood = parseInt(el.getAttribute("data-m"), 10); if (FB.mood === 1) FB.tags = []; fbRedraw(); }
    else if (act === "fb-tag" && FB) { var tk = el.getAttribute("data-k"), ti = FB.tags.indexOf(tk); if (ti >= 0) FB.tags.splice(ti, 1); else FB.tags.push(tk); fbRedraw(); }
    else if (act === "fb-send") fbSend();
    else if (act === "nq-open") nqOpen();
    else if (act === "nq-chip") nqChip(parseInt(el.getAttribute("data-i"), 10));
    else if (act === "nq-send") nqSend();
    else if (act === "nq-answer") nqAnswer(el.getAttribute("data-id"), el.getAttribute("data-st"));
    else if (act === "beg-sim") { var sb = settings(); sb.beginner_sim = el.getAttribute("data-p"); writeJSON(SETTINGS_KEY, sb); render(); }
    else if (act === "set-lang") { var sl = settings(); sl.teacher_lang = el.getAttribute("data-lang"); writeJSON(SETTINGS_KEY, sl); render(); }
    else if (act === "rp-kind") { RP_FORM.kind = el.getAttribute("data-k"); render(); }
    else if (act === "rp-send") rpSend();
    else if (act === "rp-resend") rpSendLocal();
    else if (act === "hw-save") hwSave(route().day || currentDay(), true);
    else if (act === "hw-submit") hwSubmit(route().day || currentDay());
    else if (act === "hw-edit") {
      var rr = hwGet(studentName(), route().day || currentDay());
      if (rr) { rr.submitted_at = ""; hwPut(rr); render(); }
    }
    else if (act === "hw-export") hwExport(route().day || currentDay());
    else if (act === "ph-zoom") photoZoom(el.getAttribute("data-src"));
    else if (act === "ph-mark") photoMark(el);
    else if (act === "vo-load") voiceLoad(el);
    else if (act === "ph-del") {
      if (confirm("この写真を消しますか？")) {
        mediaDel(el.getAttribute("data-id")).then(function () {
          var sc = el.getAttribute("data-scope"), no = parseInt(el.getAttribute("data-no"), 10);
          return photoFill(sc, no).then(function () { if (sc === "hw") hwSave(no, false); else tsSave(no, false); });
        }).then(function () { if (ONLINE && ONLINE.photosChanged) ONLINE.photosChanged(); toast("消しました"); });
      }
    }
    else if (act === "ts-save") tsSave(route().day || 1, true);
    else if (act === "ts-submit") tsSubmit(route().day || 1);
    else if (act === "ts-edit") {
      var tr = tsGet(teacherName(), route().day || 1);
      if (tr) { tr.submitted_at = ""; tsPut(tr); render(); }
    }
    else if (act === "check-export") checkExport();
    else if (act === "study-send") studySend(el);
    else if (act === "gr-save") gradeSave(document.getElementById("grWeek").value);
    else if (act === "roster-save") {
      setRoster("teacher", (document.getElementById("rosterT") || {}).value);
      setRoster("student", (document.getElementById("rosterS") || {}).value);
      toast("名簿を保存しました");
      render();
    }
    else if (act === "rec-start") {
      var day = route().day || currentDay();
      var ph = speakPhrases(dayData(day))[parseInt(el.getAttribute("data-i"), 10)];
      recStart("audio", ph.label + "：" + ph.text, day);
    }
    else if (act === "rec-stop") recStop();
    else if (act === "media-del") {
      if (confirm("この録音／動画を消しますか？")) {
        mediaDel(el.getAttribute("data-id")).then(function () { toast("消しました"); refreshMediaList(el.getAttribute("data-day")); render(); });
      }
    }
    else if (act === "wipe") {
      if (!confirm("この端末に入っている面接データ（採点・メモ・登録した候補者）をすべて消します。\n先に「バックアップを保存」をしましたか？")) return;
      if (!confirm("本当に消しますか？元に戻せません。")) return;
      writeJSON(KEY, { records: {} });
      writeJSON(IMPORT_KEY, []);
      toast("この端末のデータを消しました");
      go("#/");
    }
    else if (act === "clear-import") {
      if (confirm("追加した候補者（当日登録・CSV）を一覧から消しますか？（採点結果は残ります）")) { writeJSON(IMPORT_KEY, []); render(); }
    } else if (act === "reset") {
      if (confirm(c.name + " の採点とメモをすべて消しますか？元に戻せません。")) {
        var d = db(); delete d.records[c.candidate_id]; writeJSON(KEY, d); render();
      }
    } else if (act === "remove-cand") {
      if (confirm(c.name + " を一覧から消しますか？採点とメモも消えます。元に戻せません。")) {
        writeJSON(IMPORT_KEY, readJSON(IMPORT_KEY, []).filter(function (x) { return x.candidate_id !== c.candidate_id; }));
        var d2 = db(); delete d2.records[c.candidate_id]; writeJSON(KEY, d2);
        go("#/");
      }
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && modalOpen()) { closeModal(); render(); return; }
    var t = e.target;
    if (modalOpen() || (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT"))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (route().name !== "q") return;
    if (/^[1-5]$/.test(e.key)) { e.preventDefault(); onScore(parseInt(e.key, 10)); }
    else if (e.key === "s" || e.key === "S") { e.preventDefault(); onScore(null); }
    else if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
  });

  /* オンライン版の自動送信が、この画面の記録を読むための口（ローカル版では使わない） */
  window.OUKA_APP_API = {
    studyRecords: studyRecords, render: function () { render(); },
    /* まだ送っていない写真（オンライン版が送る） */
    photoQueue: function () {
      return mediaAll().then(function (all) { return all.filter(function (x) { return (x.kind === "photo" || x.kind === "voice") && !x.sent_at; }); });
    },
    /* 送れた写真は、端末には小さい控えだけ残す（端末の容量をふさがない） */
    photoSent: function (x, at) {
      if (x.kind === "voice") return mediaDel(x.id);   /* 声は先生・代表に届いた＝端末には残さない */
      return makeThumb(x.blob).then(function (th) {
        x.thumb = th; x.blob = th; x.sent_at = at || new Date().toISOString();
        return mediaPut(x);
      });
    }
  };
  function makeThumb(blob) {
    return new Promise(function (res) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () {
        var k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { res(b || blob); }, "image/jpeg", 0.7);
      };
      img.onerror = function () { URL.revokeObjectURL(url); res(blob); };
      img.src = url;
    });
  }

  window.addEventListener("hashchange", render);
  render();
})(this);
