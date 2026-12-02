// 台本（FLOWS）を進める。画面に依存しない（node のテストからも使う）
var Story = (function () {
  function L(who, text, face) { return { who: who, text: text, face: face }; }

  function start(p) { return { p: p, flow: FLOWS[p.id], st: Engine.newState(p), idx: 0, miss: 0, epDone: {} }; }

  // 質問しだいで起きる「エピソード」。聞き出した話題にエピソードがあれば、その場面を流す
  function episodes(g) {
    var out = [];
    g.p.topics.forEach(function (tp) {
      if (!tp.episode || !g.st.seen[tp.id] || g.epDone[tp.id]) return;
      g.epDone[tp.id] = true;
      out.push({ who: 'narr', text: T('✦ エピソード「') + tp.episode.title + '」', episode: tp.episode.title, item: tp.episode.item });
      out = out.concat(tp.episode.scene);
    });
    return out;
  }
  function current(g) { return g.flow[g.idx] || null; }

  // ask の前に、聞き出す話題に必要な信頼度を下回っていたら補う（行き詰まり防止）
  function ensureTrust(g, s) {
    s.expect.forEach(function (id) {
      var tp = g.p.topics.filter(function (t) { return t.id === id; })[0];
      if (tp && tp.minTrust && g.st.trust < tp.minTrust && !g.p.hidden) g.st.trust = tp.minTrust; // 隠しステージは補わない（信頼は自分で積む）
    });
  }
  function seenAll(g, s) { return s.expect.every(function (id) { return g.st.seen[id]; }); }

  // 自動で進むところを進め、入力待ちの場所で止まる
  function run(g, opts) {
    opts = opts || {};
    var out = [];
    while (g.idx < g.flow.length) {
      if (g.st.phase === 'left') return { lines: out, waiting: null };
      var s = g.flow[g.idx];
      // unless の話題をもう聞いていたら、その地の文は出さない（話の順番が変わっても矛盾しないように）
      if (s.type === 'auto') { out = out.concat(s.lines.filter(function (l) { return !(l.unless && g.st.seen[l.unless]); })); g.idx++; continue; }
      if (s.type === 'say' && s.topic && g.st.seen[s.topic]) { g.idx++; continue; } // もう聞いた話なら、声かけを飛ばす
      if (s.type === 'say' && opts.ai) return { lines: out, say: s, sayText: (g.bridge && g.bridge[g.idx]) || s.text };
      if (s.type === 'say') {
        out.push(L('me', s.text));
        out = out.concat(Engine.ask(g.p, g.st, s.text, { noHint: true }).lines).concat(episodes(g));
        g.idx++; continue;
      }
      if (s.type === 'ask' && seenAll(g, s)) { g.idx++; continue; } // もう聞き出していたら飛ばす
      g.miss = 0;
      if (s.type === 'ask') ensureTrust(g, s);
      if (s.type === 'truth' && !g.recapped) out = out.concat(recap(g));
      out.push(think(g, s));
      return { lines: out, waiting: s };
    }
    return { lines: out, waiting: null, done: true };
  }

  // 推理モード：決まった順番どおりに聞いていなくても、隠していることを言いあてたら「真実」の場面へ進める
  function jumpToTruth(g, text) {
    var s = current(g);
    if (!g.noGuide || !s || s.type !== 'ask' || !g.p.truth || !keyMatch(text, g.p.truth.groups)) return null; // 隠しステージの1〜2日目は、真実の場面がない
    for (var i = g.idx + 1; i < g.flow.length; i++) {
      if (g.flow[i].type === 'truth') { g.idx = i; g.recapped = true; return g.flow[i]; }
    }
    return null;
  }
  // 同じせりふのくり返しをさける（聞き方がずれたときに、同じ返事が何度も出ないように）
  var DEFLECT = [T('（小さくうなずいた）'), T('…はい。（少し表情がやわらいだ）'), T('えっと…。（言葉をさがしながら、こちらを見ている）'), T('……ありがとうございます。')];
  function noRepeat(g, lines) {
    g.said = g.said || {}; g.deflect = g.deflect || 0;
    return lines.map(function (l) {
      if (l.who !== 'p') return l;
      var k = String(l.text).replace(/[【】\s]/g, '');
      if (g.said[k]) return L('p', DEFLECT[g.deflect++ % DEFLECT.length], l.face);
      g.said[k] = true; return l;
    });
  }
  function exec(g, s, text) {
    if (s.type === 'ask') {
      var r = Engine.ask(g.p, g.st, text, { noHint: true, quiet: !autoHint(g) });
      return { lines: r.lines, ev: r.ev, ok: seenAll(g, s) };
    }
    if (s.type === 'truth') { var d = Engine.diagnose(g.p, g.st, text, { noHint: true, noPenalty: true }); return { lines: d.lines, ev: d.ev, ok: d.ok }; }
    var c = Engine.counsel(g.p, g.st, text, { noHint: true });
    return { lines: c.lines, ev: {}, ok: c.ok };
  }

  // プレイヤーの入力
  function answer(g, text) {
    var s = jumpToTruth(g, text) || current(g);
    if (!s) return { lines: [], ev: {} };
    var r = exec(g, s, text), out = noRepeat(g, r.lines.slice()), ep = episodes(g);
    out = out.concat(ep);
    if (r.ok) { g.idx++; return { lines: out, ev: r.ev, ok: true }; }
    if (g.st.phase === 'left') return { lines: out, ev: r.ev };
    if (ep.length || (r.ev && r.ev.clue)) { out.push(think(g, s, true)); return { lines: out, ev: r.ev }; } // 寄り道でも、新しい話が聞けたらミスに数えない
    var m = miss(g, s, out);
    return m || { lines: out, ev: r.ev };
  }

  // プルル（最初の患者）だけは練習なので、自動でヒントを出す。リュミエ以降はヒントボタンを押したときだけ
  // 推理モード（案内なし）では、助手が代わりに聞く・ヒントを出すことはしない
  function autoHint(g) { return !g.noGuide && (g.p.difficulty || 1) <= 1; }
  var THINK = [T('（なにを聞いてみよう…？）'), T('（もう少し、話を聞いてみよう）'), T('（次は、なにを聞こう…）')];
  function think(g, s, gotNew) {
    if (s.type !== 'ask' || autoHint(g)) return L('think', (gotNew && s.type === 'ask' ? T('（大事な話が聞けた。でも、まだ気になることが…）') : '') + s.prompt);
    g.thinkN = (g.thinkN || 0) + 1;
    return L('think', THINK[g.thinkN % THINK.length]);
  }
  // 真実をつげる前に、ここまでの手がかりをふりかえる（急に答えを求められた感じにならないように）
  function recap(g) {
    g.recapped = true;
    var c = g.st.clues.slice(-3);
    if (!c.length) return [];
    return [L('think', T('（手がかりがそろってきた。カルテを見かえしてみよう…）'))].concat(c.map(function (x) { return L('narr', '📋 ' + x); }));
  }
  // 外したとき。プルルは2回目でヒント、3回目で助手が代わりに聞く。リュミエ以降は何も教えない
  function miss(g, s, out) {
    g.miss++;
    if (g.noGuide && s.type === 'ask' && g.miss >= 3 && !g.p.hidden) { // 隠しステージでは、外しても患者から話しだすことはない
      var tp = g.p.topics.filter(function (t) { return s.expect.indexOf(t.id) >= 0 && !g.st.seen[t.id]; })[0];
      if (tp) {
        g.st.seen[tp.id] = true;
        if (tp.clue && g.st.clues.indexOf(tp.clue) < 0) g.st.clues.push(tp.clue);
        out.push(L('narr', T('（あなたの言葉に、') + g.p.name + T('は少し肩の力をぬいた）')));
        (tp.reply || []).forEach(function (t, i) { out.push(L('p', (i ? '' : T('…実は、')) + t, tp.face)); });
        out = out.concat(episodes(g));
        if (seenAll(g, s)) { g.idx++; return { lines: out, ev: { clue: tp.clue || null }, ok: true, opened: true }; }
        g.miss = 0;
        return { lines: out, ev: { clue: tp.clue || null } };
      }
    }
    if (!autoHint(g)) {
      if (g.miss === 3 && !g.toldButton) { g.toldButton = true; out.push(L('nurse', T('先生、困ったら💡ヒントを押してくださいね。'))); }
      out.push(think(g, s));
      return null;
    }
    if (g.miss === 2) {
      out.push(L('nurse', s.hint));
      out.push(L('think', s.prompt));
    } else if (g.miss >= 3) {
      out.push(L('nurse', T('先生、こんなふうに言ってみてはどうでしょう？')));
      out.push(L('me', s.example));
      var r2 = exec(g, s, s.example);
      g.idx++;
      return { lines: out.concat(r2.lines), ev: r2.ev, ok: true, assisted: true };
    } else out.push(L('think', s.prompt));
    return null;
  }

  // 💡ヒントボタン：1回目は考えるヒント、2回目からは言い方の例
  function hint(g) {
    var s = current(g);
    if (!s || !s.hint) return [];
    g.hintAt = g.hintAt || {};
    var n = g.hintAt[g.idx] = (g.hintAt[g.idx] || 0) + 1;
    if (n >= 2 && s.example) return [L('nurse', T('先生、こんなふうに言ってみてはどうでしょう？「') + s.example + '」'), L('think', s.prompt)];
    return [L('nurse', s.hint), L('think', s.prompt)];
  }

  // ---- AIの返事を使う ----
  function topicById(g, id) { return g.p.topics.filter(function (t) { return t.id === id; })[0]; }
  function canReveal(g, tp) {
    if (!tp) return false;
    if (tp.needs && !tp.needs.every(function (n) { return g.st.seen[n]; })) return false;
    return !(tp.minTrust && g.st.trust < tp.minTrust);
  }
  // キーワードでも正解とみなせるか（AIの判定が厳しすぎたときの保険）
  function keyMatch(text, groups) {
    var t = Engine.norm(text);
    return groups.every(function (gr) { return gr.some(function (k) { return t.indexOf(Engine.norm(k)) >= 0; }); });
  }
  // AIが書きかえた「あなた」の声かけが、プレイヤー自身の言葉をなぞっていないか
  // （「気のせいじゃないの？」と聞いたあとに「気のせいだと言われると不安ですよね」と言ってしまう、のような食いちがいを防ぐ）
  // 漢字かカタカナをふくむ3文字が両方に出てきたら「なぞっている」とみなし、台本どおりの言葉にもどす（迷ったら台本の言葉＝食いちがいは起きない）
  function echoes(bridge, said) {
    var clean = function (x) { return String(x || '').replace(/[\s、。！？!?…「」『』（）()【】・,.ー〜~]/g, ''); };
    var a = clean(bridge), b = clean(said);
    for (var i = 0; i + 3 <= b.length; i++) {
      var w3 = b.substr(i, 3);
      if (/[\u4e00-\u9fff\u30a0-\u30ff]/.test(w3) && a.indexOf(w3) >= 0) return true;
    }
    return false;
  }
  // AIの返事の言いまちがいを直す（ニアの「ハルモのハと、ニアのニア」→「ハルモと、ニア」）
  function fixLine(t) { return String(t).replace(/ハルモの「?ハ(?:ルモ)?」?と、?ニアの「?ニア」?/g, 'ハルモと、ニア'); }
  // サーバーに送る今の状態
  // この発言のあとに来る「あなた」の決まった声かけ（AIに、聞いた言葉をふまえた言い方へ書きかえてもらう）
  function nextSay(g) {
    for (var i = g.idx + 1; i < g.flow.length; i++) {
      var t = g.flow[i].type;
      if (t === 'say') return i;
      if (t !== 'auto') return -1;
    }
    return -1;
  }
  function aiPayload(g, kind, text, history) {
    var s = current(g), ns = nextSay(g);
    g.bridgeFor = ns;
    return {
      next_say: ns >= 0 ? g.flow[ns].text : '',
      pid: g.p.id, kind: kind, utterance: text, lang: (typeof LANG !== 'undefined' ? LANG : 'ja'),
      history: history, trust: g.st.trust, anger: g.st.anger || 0,
      seen: Object.keys(g.st.seen),
      goal: s && s.type === 'ask' ? s.expect : []
    };
  }
  // AIの返事を状態に反映する。say のときは必ず次へ進む
  function applyAI(g, text, res, isSay) {
    var s = current(g), st = g.st, out = [], ev = { clue: null };
    if (st.phase !== 'talk' && st.phase !== 'counsel') return { lines: [], ok: false };
    st.turns++;
    if (res.bridge && g.bridgeFor >= 0 && (isSay || !echoes(res.bridge, text))) { g.bridge = g.bridge || {}; g.bridge[g.bridgeFor] = res.bridge; }
    st.trust = Math.max(0, Math.min(5, st.trust + (res.trust_change || 0)));
    var fresh = false, revealed = (res.revealed || []).slice();
    // AIが話したのに「話した」と記録し忘れたときの保険：今聞き出したい話題を、プレイヤーがはっきり聞いていれば記録する
    if (!isSay && s && s.type === 'ask') s.expect.forEach(function (id) {
      var tp = topicById(g, id);
      if (tp && !st.seen[id] && revealed.indexOf(id) < 0 && keyMatch(text, tp.keys) && canReveal(g, tp)) revealed.push(id);
    });
    // エピソードのある話題も同じく：プレイヤーがはっきりそれを聞いていれば記録する（気になる物を聞いたのに何も起きない、を防ぐ）
    if (!isSay) g.p.topics.forEach(function (tp) {
      if (tp.episode && !st.seen[tp.id] && revealed.indexOf(tp.id) < 0 && keyMatch(text, tp.keys) && canReveal(g, tp)) revealed.push(tp.id);
    });
    var freshIds = [];
    revealed.forEach(function (id) {
      var tp = topicById(g, id);
      if (!st.seen[id] && canReveal(g, tp)) { st.seen[id] = true; fresh = true; freshIds.push(id); if (tp.clue && st.clues.indexOf(tp.clue) < 0) { st.clues.push(tp.clue); ev.clue = tp.clue; } }
    });
    // 新しい手がかりを話していないのに赤字（【】）になっていたら、ただの言葉にもどす
    (noSpoil(g, s, text, res.lines || [], freshIds)).forEach(function (l) { var t = fixLine(l.text); out.push(L('p', fresh ? t : t.replace(/[【】]/g, ''), l.face)); });
    out = noRepeat(g, out);
    // 怒りメーター（古いサーバーで anger_change がないときは、信頼の下がり方から決める）
    var da = typeof res.anger_change === 'number' ? res.anger_change : Math.max(0, -(res.trust_change || 0));
    out = out.concat(Engine.changeAnger(g.p, st, da));
    if (st.phase === 'left') return { lines: out, ev: ev };
    var ep = episodes(g); out = out.concat(ep);
    if (isSay) { g.idx++; return { lines: out, ev: ev, ok: true }; }
    var ok = false;
    var jumped = !isSay && jumpToTruth(g, text); if (jumped) s = jumped;
    if (s.type === 'ask') ok = seenAll(g, s);
    else if (s.type === 'truth') {
      if (res.truth !== 'correct' && keyMatch(text, g.p.truth.groups)) res.truth = 'correct';
      if (res.truth === 'correct') {
        // 図星の一言も告白も台本の言葉で語る（AIの一言は、どの患者でも同じ言い方になりやすいので使わない）
        ok = true; st.phase = 'counsel';
        out = g.p.truth.success.slice();
        out.push(L('nurse', T('真実にたどりついた！ さいごに、どんな言葉で背中を押してあげる？')));
      } else if (res.truth === 'partial' && autoHint(g)) {
        out.push(L('nurse', T('（おしい！ だれが・何を・どうしたのか、もう少しくわしく言ってみよう）')));
      }
    } else if (s.type === 'counsel') {
      if (!res.counsel_ok && g.p.counsel.good.some(function (c) { return keyMatch(text, c.groups); })) res.counsel_ok = true;
      if (res.counsel_ok) { ok = true; st.phase = 'done'; out = out.concat(Engine.endingLines(g.p, st)); }
    }
    if (ok) { g.idx++; return { lines: out, ev: ev, ok: true }; }
    if (ep.length || ev.clue) { out.push(think(g, s, true)); return { lines: out, ev: ev }; } // 寄り道でも、新しい話が聞けたらミスに数えない
    var m = miss(g, s, out);
    return m || { lines: out, ev: ev };
  }
  // 真相の段階の前に、AIが真相（ナースが当てさせたい答え）を先に話してしまったら、台本の言葉にもどす
  // （サーバーの話題データが古いときなどの保険。プレイヤー自身が真相を言ったときは、そのまま）
  function noSpoil(g, s, said, lines, freshIds) {
    var tr = g.p.truth;
    if (!tr || !tr.groups || !s || s.type === 'truth' || s.type === 'counsel' || keyMatch(said, tr.groups)) return lines;
    var bad = function (l) { return keyMatch(String(l.text || '').replace(/[【】]/g, ''), tr.groups); };
    if (!lines.some(bad)) return lines;
    var out = [];
    freshIds.forEach(function (id) {
      var tp = topicById(g, id);
      if (tp && tp.reply) tp.reply.forEach(function (x) { out.push({ text: x, face: tp.face || 'normal' }); });
    });
    if (out.some(bad)) out = [];
    if (!out.length) out = lines.filter(function (l) { return !bad(l); });
    if (!out.length) out = [{ text: (g.p.locked && g.p.locked[0]) || '……', face: 'sad' }];
    return out;
  }
  // AIが使えないときの say（キーワードの返事）
  function localSay(g) {
    var s = current(g), out = Engine.ask(g.p, g.st, s.text, { noHint: true }).lines.concat(episodes(g));
    g.idx++;
    return { lines: out, ok: true };
  }

  function episodeCount(g) {
    var all = g.p.topics.filter(function (t) { return t.episode; });
    return { found: all.filter(function (t) { return g.epDone[t.id]; }).map(function (t) { return t.episode.title; }), total: all.length };
  }
  return { episodeCount: episodeCount, start: start, run: run, answer: answer, hint: hint, current: current, aiPayload: aiPayload, applyAI: applyAI, localSay: localSay };
})();
if (typeof module !== 'undefined') module.exports = Story;
