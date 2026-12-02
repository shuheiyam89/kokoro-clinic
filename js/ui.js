// 画面まわり
(function () {
  I18N.applyStatic(); // 英語のときは index.html の文字を英語に
  var $ = function (id) { return document.getElementById(id); };
  var SAVE_KEY = 'kokoro_clinic_v1';
  var save = load();
  function load() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || { cleared: {} }; } catch (e) { return { cleared: {} }; } }
  function store() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
  if (!save.cleared) save.cleared = {};
  if (!save.stars) save.stars = {};
  // 本編の6人（予約リスト・課金・記録の順番はこちら）と、隠しステージ（ニア：3日間）
  var MAIN = PATIENTS.filter(function (p) { return !p.hidden; });
  var HID = PATIENTS.filter(function (p) { return p.hidden; });
  // テスト用：?clear=6 で本編6人を解決済みにして、ニアを1日目から（隠しステージから遊べる）
  //         ?niaday=2|3 で、ニアの2日目／3日目から（前の日までの手がかり・エピソードはぜんぶ見つけた状態）
  (function () {
    var q = location.search, d = +((q.match(/[?&]niaday=([123])/) || [])[1] || 0);
    if (/[?&]clear=6/.test(q) || d) { MAIN.forEach(function (p) { save.cleared[p.id] = true; save.stars[p.id] = save.stars[p.id] || 1; }); }
    if (/[?&]clear=6/.test(q) && !d) save.hidden = null; // ニアは1日目から
    if (d) {
      var h = { day: d, clues: [], ep: {} };
      HID.filter(function (p) { return p.day < d; }).forEach(function (p) {
        p.topics.forEach(function (t) { if (t.clue) h.clues.push(T('{n}日目：').replace('{n}', p.day) + t.clue); if (t.episode) h.ep[t.id] = true; });
      });
      save.hidden = h;
    }
    if (/[?&]clear=6/.test(q) || d) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
  })();
  // 文字サイズ（大きくすると、会話・候補ボタン・入力欄の字が大きくなる）
  function applyFont() {
    document.body.classList.toggle('bigtext', !!save.big);
    var b = document.getElementById('btn-font'); if (b) b.textContent = T('🔠 文字：') + (save.big ? T('大きい') : T('ふつう'));
  }
  applyFont();
  document.getElementById('btn-font').onclick = function () { save.big = !save.big; store(); applyFont(); };
  // 設定：文字の速さ（ふつう／はやい／一瞬）・案内（💭と候補ボタン）・制限時間（10分／なし）
  var SPEED_MS = { normal: 22, fast: 10, instant: 0 };
  function speedMs() { var v = SPEED_MS[save.speed]; return v == null ? SPEED_MS.normal : v; }
  function guideOn() { return save.guide !== false; }
  function timerOn() { return save.timer !== false; }

  // ---------- スマホの画面高さ（キーボード対応） ----------
  var app = $('app');
  function fitHeight() {
    var h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    app.style.setProperty('--app-h', h + 'px');
    var focused = document.activeElement === $('inp');
    app.classList.toggle('kb', focused && (h < window.innerHeight * 0.8 || h < 480));
    window.scrollTo(0, 0);
    sizeCanvases();
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitHeight);
  window.addEventListener('resize', fitHeight);

  // ---------- BGM ----------
  function updateMusicBtns() {
    document.querySelectorAll('.music-btn').forEach(function (b) { b.classList.toggle('off', BGM.isMuted()); });
  }
  document.querySelectorAll('.music-btn').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); BGM.setMuted(!BGM.isMuted()); updateMusicBtns(); });
  });
  updateMusicBtns();
  function music() { if (!BGM.isMuted()) BGM.start(); }

  // ---------- キャンバス ----------
  var cvScene = $('cv-scene'), cvTitle = $('cv-title'), cvNurse = $('cv-nurse'), cvOp = $('cv-op');
  function sizeCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var cssW = cv.parentNode.clientWidth || 360;
    var k = Math.max(1, Math.min(4, cssW * dpr / Pixel.W));
    var cw = Math.round(Pixel.W * k), ch = Math.round(Pixel.H * k);
    if (cv.width !== cw) { cv.width = cw; cv.height = ch; }
    var c = cv.getContext('2d'); c.setTransform(cw / Pixel.W, 0, 0, ch / Pixel.H, 0, 0);
    return c;
  }
  var ctxScene, ctxTitle, ctxOp;
  function sizeCanvases() { ctxScene = sizeCanvas(cvScene); ctxTitle = sizeCanvas(cvTitle); ctxOp = sizeCanvas(cvOp); }

  // 看護師ミケの表情：言葉の調子で選ぶ
  var nurseMood = 'normal';
  function moodOf(t) {
    if (/おしい|まだ|大丈夫|気をつけ|怒|帰って|so close|not yet|careful|angry|leave|hurry/i.test(t)) return 'worry';
    if (/[！!]/.test(t) && !/[？?]/.test(t)) return 'happy';
    return 'normal';
  }
  // 手がかりが出たときの「ピキーン」（同じ瞬間に2回鳴らさない）
  var lastPikiin = 0;
  function pikiin() {
    var now = Date.now(); if (now - lastPikiin < 600) return; lastPikiin = now;
    Pixel.fx('pikiin'); BGM.sfx('pikiin');
  }
  var reactNext = false, lastFace = 'normal', trustAtSpeak = 0;
  var scene = { fx: true, sprite: null, expr: 'normal', talk: false, blink: false, t: 0, alpha: 1, scale: 1 };
  var nextBlink = 2000, blinkEnd = 0;
  function active(id) { return $(id).classList.contains('active'); }

  // ---------- 診察の制限時間（1人10分）とヒント（1回） ----------
  // ?time=秒 で短くできる（動作確認用）
  var TIME_LIMIT = (Number((location.search.match(/[?&]time=(\d+)/) || [])[1]) || 600) * 1000, timer = { left: TIME_LIMIT, on: false, warned: {} }, lastTs = 0;
  function renderTimer() {
    var el = $('s-timer'), sec = Math.max(0, Math.ceil(timer.left / 1000));
    el.textContent = '⏱ ' + Math.floor(sec / 60) + ':' + ('0' + sec % 60).slice(-2);
    el.classList.toggle('low', sec <= 60 && sec > 0);
    el.classList.toggle('off', !!(ST && ST.phase === 'done') || !!(G && G.noTimer));
  }
  function tickTimer(dt) {
    var before = Math.ceil(timer.left / 1000);
    timer.left -= dt;
    var sec = Math.ceil(timer.left / 1000);
    if (sec !== before) renderTimer();
    if (sec <= 180 && !timer.warned[180]) { timer.warned[180] = true; toast(T('⏱ のこり3分です')); }
    if (sec <= 60 && !timer.warned[60]) { timer.warned[60] = true; nurseWarn(); }
    if (timer.left <= 0) timeUp();
  }
  // 時間切れ：会話を止めて、患者は帰ってしまう
  function timeUp() {
    $('d-wait').hidden = true;
    if (!(P.hidden && P.day < 3)) BGM.sfx('fail'); // 隠しステージの1〜2日目は、時間でその日が終わるだけ
    timer.on = false; timer.left = 0; renderTimer();
    talkSeq++; clearInterval(typing); typing = null; queue = []; onQueueEnd = null; busy = false;
    setInput(null); $('inp').blur();
    if (P.hidden && P.day < 3) { hiddenDayEnd(); return; }
    scene.fade = -0.03;
    if (P.hidden) { hiddenFail(); return; }
    setTimeout(function () {
      var p = P;
      openModal(T('<div class="result gameover"><h3>TIME UP</h3><p class="big">⏱ 診察の時間が終わってしまった…</p><p>') + esc(p.name) + T('は「また来ます」と言って、帰っていった。<br>1人の診察は10分まで。聞きたいことをしぼって、もう一度ためしてみよう。</p></div>') + leaveButtons() + fbButton(), T('もう一度'), function () { startSession(p); });
      hookLeave();
      hookFeedback({ where: T('診察'), patient: p.name, result: T('時間切れ'), after: function () { startSession(p); } });
    }, 900);
  }
  // 1分前：看護師ミケが声をかける（入力待ちなら今すぐ、会話中なら次のせりふの前、返事待ちならその次の会話の頭に）
  var WARN_LINE = { who: 'nurse', keep: true, mood: 'worry', text: T('先生、次の患者様の時間が迫っています。あと1分です！') }, pendingWarn = false;
  function nurseWarn() {
    BGM.sfx('warn');
    if (waiting && !busy) { var s = waiting; setInput(null); play([WARN_LINE], function () { setInput(s); }); }
    else if (busy) queue.unshift(WARN_LINE);
    else pendingWarn = true;
  }
  // ゲームオーバー後に、タイトル・予約リストへ戻るボタン
  function leaveButtons() {
    return T('<p class="fb-row"><button class="btn ghost" id="btn-go-title">🏠 タイトルへ戻る</button><button class="btn ghost" id="btn-go-list">📋 予約リストへ</button></p>');
  }
  function hookLeave() {
    var close = function () { $('modal').classList.remove('open'); modalOnClose = null; clearInterval(typing); typing = null; queue = []; busy = false; setInput(null); };
    $('btn-go-title').onclick = function () { BGM.sfx('close'); close(); show('scr-title'); };
    $('btn-go-list').onclick = function () { BGM.sfx('close'); close(); buildList(); show('scr-select'); };
  }
  function hintUsed() { return !!(G && ((G.hints || 0) >= 1 || (P && P.hidden))); } // 隠しステージはヒントなし
  function resetHint() {
    var b = $('btn-hint');
    b.innerHTML = P && P.hidden ? T('💡 なし') : hintUsed() ? T('💡 使用済み') : T('💡 ヒント<small>1回</small>');
    if (hintUsed()) b.disabled = true;
  }
  function loop(ts) {
    var dt = Math.min(1000, ts - (lastTs || ts)); lastTs = ts;
    var typingNow = document.activeElement === $('inp');
    $('s-timer').classList.toggle('paused', !!(timer.on && typingNow));
    if (timer.on && !timer.hold && active('scr-session') && !document.hidden && !typingNow && !(ST && ST.phase === 'done')) tickTimer(dt); // 報告画面を開いている間も止める // 入力中・結末の場面は止める
    scene.t = ts;
    if (ts > nextBlink) { blinkEnd = ts + 130; nextBlink = ts + 2200 + Math.random() * 2500; }
    scene.blink = ts < blinkEnd;
    if (active('scr-session')) {
      if (scene.fade) { scene.alpha += scene.fade; if (scene.alpha >= 1) { scene.alpha = 1; scene.fade = 0; } if (scene.alpha <= 0) { scene.alpha = 0; scene.fade = 0; } }
      Pixel.render(ctxScene, scene);
      if (cvNurse.offsetParent) Pixel.nurse(cvNurse.getContext('2d'), ts, nurseMood);
    }
    var opN = $('cv-op-nurse'); if (opN && opN.offsetParent) Pixel.nurse(opN.getContext('2d'), ts, 'happy');
    if (active('scr-title')) {
      var p = MAIN[((ts / 3500) | 0) % MAIN.length];
      Pixel.render(ctxTitle, { sprite: p.sprite, expr: 'happy', t: ts, blink: scene.blink, scale: 1 });
    } else if (active('scr-opening')) {
      var op = OPENING[Math.min(opIdx, OPENING.length - 1)], el = ts - opStart;
      if (op.scene === 'room') {
        // ミケが話すところから、診察室にミケが出てくる（はじめのせりふでふわっと）
        var firstN = OPENING.map(function (o) { return o.who; }).indexOf('nurse');
        var nOn = firstN >= 0 && opIdx >= firstN;
        // 文字の枠の上の端が、絵の中でどの高さにあたるか（画面の大きさで変わる）。ミケの口がかくれないように使う
        var cr = cvOp.getBoundingClientRect(), sc = Math.max(cr.width / Pixel.W, cr.height / Pixel.H), oy = (cr.height - Pixel.H * sc) / 2;
        // 枠は文字が出るにつれて高くなるので、いちばん高くなったとき（下の端から168px）を基準にする（ミケが上下に動かないように）
        var boxTop = ($('op-box').getBoundingClientRect().bottom - 168 - cr.top - oy) / sc;
        Pixel.render(ctxOp, { sprite: null, t: ts, nurseBust: nOn ? 'happy' : null, nurseAlpha: opIdx > firstN ? 1 : Math.min(1, el / 500), boxTop: boxTop });
      }
      else if (op.scene === 'near') Pixel.renderSpace(ctxOp, ts, Math.min(1.7, 0.75 + el / 3000));
      else Pixel.renderSpace(ctxOp, ts, 0.62 + Math.min(0.12, el / 30000));
    }
    requestAnimationFrame(loop);
  }

  function show(id) {
    if (id !== 'scr-session') BGM.setTheme('default'); // 診察室の外では、いつもの曲
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.toggle('active', s.id === id); });
    setTimeout(fitHeight, 0);
  }

  // ---------- モーダル ----------
  var modalOnClose = null;
  function openModal(html, closeLabel, onClose) {
    $('modal-body').innerHTML = html;
    setTimeout(updateScrollHint, 30); setTimeout(updateScrollHint, 400);
    $('modal-close').textContent = closeLabel || T('とじる');
    modalOnClose = onClose || null;
    $('modal').classList.add('open');
  }
  // 中身が下に続くときは「▼ 下にもあります」を出し、下まで見たら消す
  function updateScrollHint() {
    var b = $('modal-body'), h = $('scroll-hint');
    var more = b.scrollHeight - b.clientHeight - b.scrollTop > 8;
    b.classList.toggle('more', more); if (h) h.hidden = !more;
  }
  $('modal-body').addEventListener('scroll', updateScrollHint);
  // 右上の × は、下のボタンと同じ働き
  $('modal-x').onclick = function () { $('modal-close').click(); };
  // タイトルの言語ボタン（日本語のときは「English」、英語のときは「日本語」）
  $('btn-lang').textContent = LANG === 'en' ? '🌐 日本語' : '🌐 English';
  $('btn-lang').onclick = function () { BGM.sfx('pikon'); save.lang = LANG === 'en' ? 'ja' : 'en'; store(); location.href = location.pathname; };
  $('modal-close').onclick = function () {
    BGM.sfx('close');
    $('modal').classList.remove('open');
    var f = modalOnClose; modalOnClose = null; if (f) f();
  };
  // ---------- ♥と💢の説明 ----------
  function metersHelp() {
    return T('<h4><span style="color:#ff5a7e">♥</span> 信頼度（5つまで）</h4><p>患者があなたをどれだけ信頼しているか。気持ちに寄り添う言葉や、相手の誇りを認める言葉で上がり、きつい言い方で下がります。<b>信頼が足りないと、心の奥の話はしてくれません。</b></p>') +
      T('<h4>💢 怒りメーター</h4><p>患者が嫌だと感じる言い方をするとたまります。<b>満タンになると怒って帰ってしまいます</b>（真実を打ち明けたあとは帰りません）。謝ったり寄り添ったりすると、少し下がります。</p>');
  }
  $('s-meters').onclick = function () { openModal(T('<h3>メーターの見かた</h3>') + metersHelp()); };

  // ---------- スコア・記録 ----------
  // クリア1000点＋エピソード1つ300点＋信頼♥1つ100点＋質問が少ないほど最大600点－怒り1つ100点－ヒント1回100点
  function scoreOf(p, st, g) {
    var rt = Engine.route(p, st), asked = g.asked || 0, hints = g.hints || 0;
    var parts = [
      [T('クリア'), 1000],
      [T('エピソード ') + rt.found + T('個'), rt.found * 300],
      [T('信頼度 ♥') + st.trust, st.trust * 100],
      [T('質問 ') + asked + T('回'), Math.max(0, 30 - asked) * 20],
      [T('怒り 💢') + (st.anger || 0), -(st.anger || 0) * 100],
      [T('ヒント ') + hints + T('回'), -hints * 100]
    ];
    if (g.noGuide) parts.push([p.hidden ? T('隠しステージボーナス') : T('案内なしボーナス'), 300]); // 隠しステージは案内なしが決まりなので、自分で選んだ「案内なし」とは呼ばない
    var total = Math.max(0, parts.reduce(function (a, x) { return a + x[1]; }, 0));
    var rank = total >= 2700 ? 'S' : total >= 2200 ? 'A' : total >= 1700 ? 'B' : 'C';
    return { total: total, rank: rank, parts: parts, route: rt };
  }
  function record(p, sc) {
    save.records = save.records || {};
    var r = save.records[p.id] || { best: 0, rank: '', clears: 0, routes: {} };
    r.clears++; r.routes[sc.route.key] = sc.route.name;
    var isBest = sc.total > r.best;
    if (isBest) { r.best = sc.total; r.rank = sc.rank; r.found = sc.route.found; r.total = sc.route.total; }
    save.records[p.id] = r; store();
    return isBest;
  }
  function openRecords() {
    var recs = save.records || {}, sum = 0;
    var list = MAIN.slice(); if (save.cleared.nia3) list.push(HID[HID.length - 1]);
    var rows = list.map(function (p, i) {
      var r = recs[p.id];
      if (!r) return '<div class="rec locked"><b>' + (!p.hidden && unlocked(i) ? esc(p.name) : '？？？') + T('</b><span>まだクリアしていません</span></div>');
      sum += r.best;
      var ends = ['normal', 'good', 'best'].map(function (k, j) { return '<span class="end' + (r.routes[k] ? ' got' : '') + '">' + '★'.repeat(j + 1) + (r.routes[k] ? T('「') + esc(r.routes[k]) + T('」') : '？') + '</span>'; }).join('');
      return '<div class="rec"><b>' + esc(p.name) + '</b><span class="rank r' + r.rank + '">' + r.rank + '</span><span class="pts">' + r.best + T('点</span>') +
        '<div class="ends">' + ends + T('</div><small>クリア ') + r.clears + T('回　エピソード最高 ') + (r.found || 0) + ' / ' + (r.total || 2) + '</small></div>';
    }).join('');
    openModal(T('<h3>🏆 記録</h3>') + rows + T('<p class="rec-sum">合計スコア <b>') + sum + T('</b> 点</p><p class="rec-note">スコアは、クリア＋見つけたエピソード＋信頼度＋質問の少なさ。怒らせたりヒントを使ったりすると下がります。</p>'));
  }
  $('btn-records').onclick = openRecords;
  $('btn-records2').onclick = openRecords;

  // ---------- クリア画面のシェア ----------
  var SHARE_URL = 'https://shuheiyam89.github.io/kokoro-clinic/';
  var STARS = { normal: 1, good: 2, best: 3 };
  function shareText(p, sc) {
    return T('「こころ診療所」で') + p.name + T('の悩みを解決！ ') + '★'.repeat(STARS[sc.route.key]) + T(' エンディング「') + sc.route.name + T('」 スコア') + sc.total + T('点（') + sc.rank + T('ランク）');
  }
  function shareImage(p, sc, cb) {
    var W = 1200, H = 630, c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d'), sc2 = document.createElement('canvas'); sc2.width = Pixel.W * 4; sc2.height = Pixel.H * 4;
    var s2 = sc2.getContext('2d'); s2.setTransform(4, 0, 0, 4, 0, 0);
    var cg = sc.route.key === 'best' ? 'end_' + (p.hidden ? 'nia' : p.id) : null;
    Pixel.render(s2, { sprite: p.sprite, expr: 'happy', t: 0, alpha: 1, night: (p.night || p.id === 'gald'), cg: cg, cgT0: -1e9 });
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(sc2, 0, 120, 1280, 672, 0, 0, W, 630);
    var gr = x.createLinearGradient(0, 330, 0, H);
    gr.addColorStop(0, 'rgba(255,246,232,0)'); gr.addColorStop(0.35, 'rgba(255,246,232,.9)'); gr.addColorStop(1, 'rgba(255,246,232,.97)');
    x.fillStyle = gr; x.fillRect(0, 330, W, H - 330);
    var font = "bold 'Zen Maru Gothic', 'Hiragino Maru Gothic ProN', sans-serif";
    x.textAlign = 'center'; x.fillStyle = '#c0603a'; x.font = font.replace('bold', 'bold 58px');
    x.fillText(p.name + T('の悩みを解決！'), W / 2, 470);
    x.fillStyle = '#5a3a28'; x.font = font.replace('bold', 'bold 36px');
    x.fillText('★'.repeat(STARS[sc.route.key]) + T('  エンディング「') + sc.route.name + T('」'), W / 2, 530);
    x.fillStyle = '#e0803a'; x.font = font.replace('bold', 'bold 38px');
    x.fillText(T('スコア ') + sc.total + T(' 点　') + sc.rank + T('ランク'), W / 2, 590);
    var logo = new Image();
    logo.onload = function () { x.drawImage(logo, 24, 18, 300, Math.round(logo.height * 300 / logo.width)); done(); };
    logo.onerror = done; logo.src = 'img/logo.png?v=' + (window.V || '');
    function done() { c.toBlob(function (b) { cb(b, c.toDataURL('image/png')); }, 'image/png'); }
  }
  function shareResult(p, sc, after) {
    var text = shareText(p, sc), NL = String.fromCharCode(10);
    shareImage(p, sc, function (blob, url) {
      var file = blob && window.File ? new File([blob], 'kokoro-clinic.png', { type: 'image/png' }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], text: text + NL + SHARE_URL }).catch(function () {});
        return;
      }
      // 画像つきで共有できない端末：画像を見せて、X・LINE・リンクのコピーを選べるようにする
      var enc = encodeURIComponent;
      openModal(T('<div class="share"><h3>📣 シェアする</h3><img src="') + url + T('" alt="クリア画面"><p class="share-note">画像は長押し（右クリック）で保存できます</p>') +
        '<a class="btn" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=' + enc(text) + '&url=' + enc(SHARE_URL) + T('">Xでシェア</a>') +
        '<a class="btn" target="_blank" rel="noopener" href="https://line.me/R/share?text=' + enc(text + NL + SHARE_URL) + T('">LINEで送る</a>') +
        T('<button class="btn ghost" id="share-copy">文とリンクをコピー</button></div>'), T('とじる'), after);
      $('share-copy').onclick = function () {
        var t = text + NL + SHARE_URL;
        (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { $('share-copy').textContent = T('コピーしました！'); }, function () { prompt(T('コピーしてください'), t); });
      };
    });
  }

  // ---------- テストプレイの感想 ----------
  var FB_URL = 'https://kokoro-clinic-api.netlify.app/api/feedback';
  var FB_MAIL = 'kokoroclinic.game@gmail.com'; // 感想・お問い合わせのメールアドレス
  function mailLink() {
    return '<a href="mailto:' + FB_MAIL + '?subject=' + encodeURIComponent(T('こころ診療所の感想')) + '">' + FB_MAIL + '</a>';
  }
  function fbButton() { return T('<p class="fb-row"><button class="btn ghost fb-open">📝 感想を送る</button></p>'); }
  function hookFeedback(ctx) {
    var b = document.querySelector('#modal-body .fb-open');
    if (b) b.onclick = function () { openFeedback(ctx); };
  }
  function openFeedback(ctx) {
    ctx = ctx || {};
    var rating = 0;
    openModal(T('<div class="fb"><h3>📝 感想を送る</h3><p class="fb-lead">テストプレイありがとうございます！ 気づいたことを、なんでも教えてください。</p>') +
      '<div class="fb-stars">' + [1, 2, 3, 4, 5].map(function (n) { return '<button data-n="' + n + '">☆</button>'; }).join('') + '</div>' +
      T('<textarea id="fb-text" maxlength="1000" rows="5" placeholder="よかったところ、わかりにくかったところ、こまったところ、ふしぎな返事をされた場面…"></textarea>') +
      T('<button class="btn" id="fb-send">送る</button><p class="fb-note">送られるのは、この感想・評価・遊んでいた場面・端末の種類だけです。</p><p id="fb-msg"></p>') +
      T('<p class="fb-mail">📮 メールでも受け付けています<br>') + mailLink() + '</p></div>',
      T('とじる'), ctx.after);
    var stars = document.querySelectorAll('.fb-stars button');
    Array.prototype.forEach.call(stars, function (s) {
      s.onclick = function () {
        rating = +s.getAttribute('data-n');
        Array.prototype.forEach.call(stars, function (x) { x.textContent = +x.getAttribute('data-n') <= rating ? '★' : '☆'; });
      };
    });
    $('fb-send').onclick = function () {
      var text = $('fb-text').value.trim();
      if (!text && !rating) { $('fb-msg').textContent = T('星をえらぶか、感想を書いてください。'); return; }
      $('fb-send').disabled = true; $('fb-msg').textContent = T('送っています…');
      fetch(FB_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, rating: rating, where: ctx.where || '', patient: ctx.patient || '', result: ctx.result || '', version: window.V || '' }) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); })
        .then(function () { $('modal-body').innerHTML = T('<div class="result"><h3>ありがとうございました！</h3><p>感想を受け取りました。<br>これからのゲームづくりに役立てます。</p></div>'); })
        .catch(function () { $('fb-send').disabled = false; $('fb-msg').textContent = T('うまく送れませんでした。少し時間をおいて、もう一度お願いします。'); });
    };
  }
  $('btn-feedback').onclick = function () { openFeedback({ where: T('タイトル') }); };
  // ---------- AIの返事を報告（直前のAIの返事をそえて、感想と同じ窓口へ送る） ----------
  var SCENE = { ask: T('質問'), say: T('声かけ'), truth: T('真実をつげる'), counsel: T('背中を押す') };
  function openReport() {
    if (!G || !G.lastAI) return;
    var r = G.lastAI; timer.hold = true; BGM.sfx('open');
    var scene0 = (SCENE[r.kind] || r.kind || '') + (P.hidden ? ' ' + T('{n}日目').replace('{n}', P.day) : '');
    openModal(T('<div class="fb"><h3>⚠ 返事を報告</h3><p class="fb-lead">ふさわしくない言葉や、おかしな内容のAIの返事を、作者に知らせます。</p>') +
      T('<p class="rp-label">報告する返事</p>') + '<blockquote class="rp-quote">' + esc(r.reply).replace(/\n/g, '<br>') + '<small>' + esc(P.name) + T('（') + esc(scene0) + T('）') + '</small></blockquote>' +
      T('<textarea id="rp-text" maxlength="500" rows="3" placeholder="どこが気になりましたか？（書かなくても送れます）"></textarea>') +
      T('<button class="btn" id="rp-send">報告を送る</button><p class="fb-note">送られるのは、この返事・その前のあなたの言葉・患者と場面・コメント・端末の種類だけです。</p><p id="rp-msg"></p></div>'),
      T('とじる'), function () { timer.hold = false; });
    $('rp-send').onclick = function () {
      $('rp-send').disabled = true; $('rp-msg').textContent = T('送っています…');
      fetch(FB_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', text: $('rp-text').value.trim(), rating: 0, reply: r.reply, utterance: r.you, where: T('会話'), patient: P.name, result: scene0, version: window.V || '' }) })
        .then(function (x) { if (!x.ok) throw new Error(x.status); })
        .then(function () { $('modal-body').innerHTML = T('<div class="result"><h3>報告を受け取りました</h3><p>知らせてくれて、ありがとうございます。<br>内容を確かめて、ゲームをよりよくするために使います。</p></div>'); })
        .catch(function () { $('rp-send').disabled = false; $('rp-msg').textContent = T('うまく送れませんでした。少し時間をおいて、もう一度お願いします。'); });
    };
  }
  $('btn-report').onclick = function (e) { e.stopPropagation(); openReport(); };

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- タイトル ----------
  // タイトルの2つのボタン：ふつうモード／推理モード（⚙設定の「案内と候補ボタン」と同じ）
  $('btn-start-reason').onclick = function () { BGM.sfx('pikon'); save.guide = false; store(); startGame(); };
  $('btn-start').onclick = function () { BGM.sfx('pikon'); save.guide = true; store(); startGame(); };
  function startGame() {
    music();
    buildList(); show('scr-select');
  };
  $('btn-opening').onclick = function () { music(); startOpening(); };
  function seg(key, opts, cur) {
    return '<div class="seg" data-key="' + key + '">' + opts.map(function (o) { return '<button type="button" data-v="' + o[0] + '" class="' + (String(cur) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>'; }).join('') + '</div>';
  }
  $('btn-settings').onclick = function () {
    openModal(T('<h3>⚙ 設定</h3>') +
      '<div class="set-row"><b>🌐 Language / 言語</b>' + seg('lang', [['ja', '日本語'], ['en', 'English']], LANG) + '</div>' +
      T('<div class="set-row"><b>🔠 文字の大きさ</b>') + seg('big', [['false', T('ふつう')], ['true', T('大きい')]], !!save.big) + T('<p class="set-note">老眼の方や、スマホの字が読みにくいときは「大きい」がおすすめです。</p></div>') +
      T('<div class="set-row"><b>文字の出る速さ</b>') + seg('speed', [['normal', T('ふつう')], ['fast', T('はやい')], ['instant', T('一瞬')]], save.speed || 'normal') + T('<p class="set-note">会話中に画面をタップしても、その文をすぐ全部出せます。</p></div>') +
      T('<div class="set-row"><b>💭 案内と候補ボタン</b>') + seg('guide', [['true', T('あり')], ['false', T('なし（推理モード）')]], guideOn()) + T('<p class="set-note">「なし」にすると、次に聞くことの案内・看護師ミケの助言・質問の候補が出ません（💡ヒントは使えます）。自分の力で解くと、クリア時に <b>+300点</b>。</p></div>') +
      T('<div class="set-row"><b>⏱ 診察の制限時間</b>') + seg('timer', [['true', T('10分')], ['false', T('なし（ゆっくり）')]], timerOn()) + T('<p class="set-note">「なし」にすると、時間を気にせずじっくり話せます。</p></div>'));
    document.querySelectorAll('#modal-body .seg button').forEach(function (b) {
      b.onclick = function () {
        var key = b.parentNode.getAttribute('data-key'), v = b.getAttribute('data-v');
        save[key] = v === 'true' ? true : v === 'false' ? false : v; store();
        b.parentNode.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
        if (key === 'big') applyFont();
        if (key === 'lang') { setTimeout(function () { location.href = location.pathname; }, 150); } // 言語を変えたら読み直す
      };
    });
  };
  $('btn-howto').onclick = function () {
    openModal(T('<h3>あそびかた</h3><ol class="howto">') +
      T('<li>あなたは宇宙ステーションの「こころ診療所」のカウンセラー。いろいろな星の患者が悩みを話しにきます。</li>') +
      T('<li>会話は自動で進みます。画面の会話欄をタップすると次のセリフへ。</li>') +
      T('<li><b>💭のところで、あなたが質問を入力</b>します。自分の言葉でOK！（最初の患者プルルのときだけ、何を聞けばいいかが💭に出ます）</li>') +
      T('<li>患者は何かを<b>隠しています</b>。📋カルテの記述や、話の中の言いよどみがヒントです。</li>') +
      T('<li>さいごに、隠している真実を言いあて、背中を押す言葉をかけたらクリア！</li>') +
      T('<li>文字を打つのが大変なときは、入力欄の上の<b>候補ボタン</b>をタップ。赤い字の言葉について聞いたり、真実を言うときに言葉を足したりできます（推理モードと隠しステージでは、質問の候補は出ません）。</li><li>困ったら💡ヒント。使えるのは<b>1人の診察につき1回</b>で、使うとスコアは少し下がります（推理モードでも使えます。隠しステージにはありません）。</li><li>気になったことを自由に聞くと「エピソード」が起きて、結末が変わることも。</li><li>赤い字は大事な手がかり。</li></ol>') + metersHelp() + T('<h4>📮 感想・お問い合わせ</h4><p>') + mailLink() + '</p>');
  };

  // ---------- オープニング ----------
  var OPENING = [
    { scene: 'space', text: T('銀河のはずれに浮かぶ、宇宙ステーション「ハルモニア」。') },
    { scene: 'space', text: T('いくつもの星から、旅人や商人や、ちょっと変わった住人たちが集まる場所。') },
    { scene: 'near', text: T('その片すみに、小さな診療所がある。') },
    { scene: 'room', text: T('あなたは、ここでただひとりの——\n宇宙の、こころのカウンセラー。') },
    { scene: 'room', text: T('種族も、星も、ことばもちがう患者たちが、今日も悩みを抱えて来院する。') },
    { scene: 'room', text: T('けれど彼らは、本当の悩みを心の奥に隠している。') },
    { scene: 'room', text: T('話を聞き、カルテを読み、隠された真実を見つけ出す。\nそして、そっと背中を押す。') },
    { scene: 'room', text: T('それが、あなたの仕事だ。') },
    { scene: 'room', who: 'nurse', text: T('おはようございます、先生！ 今日も予約が入っていますよ。') },
    { scene: 'room', who: 'nurse', text: T('会話の💭のところで、先生の言葉で質問してくださいね。さあ、診察をはじめましょう！') }
  ];
  var opIdx = 0, opStart = 0, opTyping = null;
  function startOpening() { opIdx = 0; show('scr-opening'); showOp(); }
  function showOp() {
    var op = OPENING[opIdx], el = $('op-text'), i = 0;
    if (!op) return endOpening();
    if (opIdx === 0 || OPENING[opIdx - 1].scene !== op.scene) opStart = performance.now();
    $('op-box').className = 'op-box' + (op.who ? ' ' + op.who : '');
    el.textContent = '';
    clearInterval(opTyping);
    opTyping = setInterval(function () { i++; el.textContent = op.text.slice(0, i); if (i >= op.text.length) { clearInterval(opTyping); opTyping = null; } }, 55);
  }
  function endOpening() { clearInterval(opTyping); opTyping = null; opIdx = OPENING.length; show('scr-title'); }
  var lastOpTap = 0;
  $('scr-opening').addEventListener('click', function () {
    var now = Date.now();
    if (now - lastOpTap < 250) return;
    lastOpTap = now;
    music();
    if (opTyping) { clearInterval(opTyping); opTyping = null; $('op-text').textContent = OPENING[opIdx].text; return; }
    opIdx++; showOp();
  });
  $('btn-skip').addEventListener('click', function (e) { e.stopPropagation(); music(); endOpening(); });

  // ---------- 予約リスト ----------
  $('btn-sel-back').onclick = function () { show('scr-title'); };
  // 物語の上で予約が入っているか（前の患者をクリア）。課金のロックとは別に数える
  function reached(i) { return i === 0 || !!save.cleared[MAIN[i - 1].id] || !!save.cleared[MAIN[i].id]; }
  function unlocked(i) { return reached(i) && !Paywall.locked(i); }

  // ---------- 開放画面（課金ゲート。Play版だけ） ----------
  function openPaywall(after) {
    var rest = MAIN.length - Paywall.free;
    openModal(T('<div class="result paywall"><h3>🔓 続きの患者さんを開放</h3>') +
      '<div class="res-art"><img src="img/group.webp?v=' + (window.V || '') + T('" alt="診療所のみんな"></div>') +
      '<p class="warm">' + MAIN.slice(Paywall.free).map(function (q) { return esc(q.name); }).join('、') + T('…… <b>あと') + rest + T('人の患者さんが、先生を待っています。</b></p>') +
      '<p class="big">' + Paywall.price + T('（税込）・買い切り</p>') +
      '<p class="fb-row"><button class="btn" id="pw-buy">' + Paywall.price + T('で開放する</button></p>') +
      '<p id="pw-msg" class="small"></p>' +
      T('<ul class="pw-points"><li>一度買えば、残りの患者さん') + rest + T('人が全員開きます</li><li>追加の支払い・広告・月額料金はありません</li><li>機種変更のときは「購入を復元」で戻せます</li></ul>') +
      T('<p>ここまで遊んでくれてありがとうございます！<br>') + (Paywall.free + 1) + T('人目〜') + MAIN.length + T('人目の患者さん（') + rest + T('人）の悩みを聞くには、開放が必要です。</p>') +
      T('<p class="fb-row"><button class="btn ghost" id="pw-restore">購入を復元</button></p></div>'), T('あとで'), after);
    function done(ok, failMsg) {
      if (ok) {
        $('modal-body').innerHTML = T('<div class="result"><h3>開放しました！</h3><p>') + (Paywall.free + 1) + T('人目からの患者さんが、予約リストに入りました。</p></div>');
      } else { $('pw-msg').textContent = failMsg; $('pw-buy').disabled = false; $('pw-restore').disabled = false; }
    }
    $('pw-buy').onclick = function () {
      $('pw-buy').disabled = true; $('pw-restore').disabled = true;
      Paywall.buy().then(function (ok) { done(ok, T('購入は完了していません。')); }, function () { done(false, T('うまく購入できませんでした。少し時間をおいて、もう一度お願いします。')); });
    };
    $('pw-restore').onclick = function () {
      $('pw-buy').disabled = true; $('pw-restore').disabled = true;
      Paywall.restore().then(function (ok) { done(ok, T('購入の記録が見つかりませんでした。')); }, function () { done(false, T('復元できませんでした。通信できる場所でもう一度お願いします。')); });
    };
  }
  var listRetry = 0;
  function buildList() {
    var ul = $('patient-list'), allReady = true; ul.innerHTML = '';
    MAIN.forEach(function (p, i) {
      var li = document.createElement('li'), open = unlocked(i), paid = reached(i) && Paywall.locked(i);
      if (!open) li.className = 'locked' + (paid ? ' paid' : '');
      var cv = document.createElement('canvas'); cv.width = 96; cv.height = 96;
      if (!Pixel.portrait(cv.getContext('2d'), p.sprite, !open)) allReady = false; // 患者ごとの顔（予約前はシルエット）
      li.appendChild(cv);
      var chief = (p.karte.filter(function (k) { return k[0] === T('主訴') || /complaint/i.test(k[0]); })[0] || ['', ''])[1];
      var info = document.createElement('div'); info.className = 'info';
      info.innerHTML = open
        ? '<b>' + esc(p.name) + '</b>' + (LANG === 'en' ? ' (' + esc(p.species) + ')<br>“' + esc(chief) + '”<br>' : '（' + esc(p.species) + '）<br>「' + esc(chief) + '」<br>') + '<span class="stars">' + '★'.repeat(p.difficulty) + '☆'.repeat(3 - p.difficulty) + '</span>'
        : Paywall.locked(i)
          ? '<b>？？？</b><br>🔒 ' + Paywall.price + T('（買い切り）で') + (Paywall.free + 1) + T('人目以降が全員開きます')
          : T('<b>？？？</b><br>前の患者の悩みを解決すると予約が入ります');
      li.appendChild(info);
      if (save.cleared[p.id]) { var s = document.createElement('span'); s.className = 'stamp'; s.textContent = T('解決') + (save.stars[p.id] ? ' ' + '★'.repeat(save.stars[p.id]) : ''); li.appendChild(s); }
      if (open) li.onclick = function () { music(); startSession(p); };
      else if (Paywall.locked(i)) li.onclick = function () { openPaywall(function () { buildList(); }); };
      ul.appendChild(li);
    });
    if (hiddenOpen()) {
      var hp = HID[0], hl = document.createElement('li'); hl.className = 'hidden-stage';
      var hc = document.createElement('canvas'); hc.width = 96; hc.height = 96;
      if (!Pixel.portrait(hc.getContext('2d'), hp.sprite, false)) allReady = false;
      hl.appendChild(hc);
      var hi = document.createElement('div'); hi.className = 'info';
      hi.innerHTML = '<b>' + (save.cleared.nia3 ? esc(hp.name) : '？？？') + T('</b>（13時の予約）<br>') + (LANG === 'en' ? '“' : '「') + esc(hp.karte[2][1]) + (LANG === 'en' ? '”' : '」') +
        '<br><span class="stars">★★★</span> <small>' + TN('3日間の通院・いまは{n}日目', hState().day) + '</small>';
      hl.appendChild(hi);
      if (save.cleared.nia3) { var hs = document.createElement('span'); hs.className = 'stamp'; hs.textContent = T('解決') + (save.stars.nia3 ? ' ' + '★'.repeat(save.stars.nia3) : ''); hl.appendChild(hs); }
      hl.onclick = function () { music(); startHidden(); };
      ul.appendChild(hl);
    }
    // 絵の読みこみが間に合わなかったら、少し待って描きなおす
    if (!allReady && listRetry++ < 20) setTimeout(buildList, 250); else if (allReady) listRetry = 0;
  }

  // ---------- 診察 ----------
  var P = null, G = null, ST = null, log = [], newClues = 0, busy = false, waiting = null;
  var queue = [], typing = null, curLine = null, onQueueEnd = null, lastTrust = 0, lastAnger = 0, knownClues = 0;

  function startSession(p) {
    BGM.setTheme(p.theme || p.id); // 患者の性格に合わせた曲
    clearInterval(typing); typing = null; queue = [];
    P = p; G = Story.start(p); ST = G.st; log = []; newClues = 0; waiting = null;
    lastTrust = ST.trust; lastAnger = 0; knownClues = 0; lastFace = 'normal'; reactNext = false;
    scene.sprite = p.sprite; scene.expr = 'normal'; scene.alpha = 0; scene.fade = 0.03;
    scene.flower = false; scene.night = (p.night || p.id === 'gald'); scene.companion = null; scene.item = null; scene.cg = null;
    $('s-name').textContent = p.name; $('s-species').textContent = p.species;
    setInput(null); renderTrust(0); renderAnger(0); updateBadge();
    G.noGuide = !guideOn(); G.noTimer = !timerOn();
    // 隠しステージ：案内なし・制限時間あり。前の日までの手がかりと、見つけたエピソードを引きつぐ
    if (p.hidden) {
      var hs0 = hState(); G.noGuide = true; G.noTimer = false;
      ST.clues = hs0.clues.slice(); G.carried = ST.clues.length; knownClues = ST.clues.length;
      Object.keys(hs0.ep).forEach(function (id) { ST.seen[id] = true; G.epDone[id] = true; });
    }
    resetHint(); timer.left = TIME_LIMIT; timer.on = false; timer.hold = false; timer.warned = {}; pendingWarn = false; renderTimer();
    G.lastAI = null; $('btn-report').hidden = true; // AIの返事が来てから「⚠ 返事を報告」を出す
    show('scr-session');
    $('d-text').textContent = ''; $('d-name').textContent = '';
    if (!save.tutorial) {
      save.tutorial = true; store();
      setTimeout(function () { openModal(tutorialHtml(), T('はじめる'), function () { setTimeout(advance, 300); }); }, 400);
    } else setTimeout(advance, 500);
  }
  function tutorialHtml() {
    return T('<h3>はじめての診察</h3><ol class="tut">') +
      T('<li><span class="ti">👆</span><span>会話は<b>タップ</b>で進みます。</span></li>') +
      T('<li><span class="ti">💭</span><span>💭が出たら、聞きたいことを<b>下の入力欄</b>に書いて「送信」。<br><b>文字を打たなくても大丈夫。</b>入力欄の上の<b>候補ボタン</b>をタップするだけで、さいごまで遊べます（推理モードと隠しステージでは、質問の候補は出ません）。</span></li>') +
      T('<li><span class="ti">❤️</span><span>上の<b>♥信頼度</b>は、やさしい言葉で上がります。<b>💢怒り</b>が満タンになると、患者は帰ってしまいます。</span></li>') +
      T('<li><span class="ti">📋</span><span><b>赤い字</b>は大事な手がかり。📋カルテにたまります。気になる持ち物などを聞くと<b>✦エピソード</b>が起き、結末が変わります。</span></li>') +
      T('<li><span class="ti">⏱</span><span>1人の診察は<b>10分</b>まで。時間が来ると患者は帰ってしまいます（右上に残り時間。文字を入力している間は止まります）。タイトル画面の「⚙ 設定」で、時間なし・文字の速さ・案内なし（推理モード）を選べます。</span></li>') +
      T('<li><span class="ti">💡</span><span>困ったら<b>💡ヒント</b>。使えるのは<b>1人の診察につき1回</b>です。</span></li></ol>') +
      T('<p class="tut-note"><b>字が小さいときは</b>、タイトル画面の「🔠 文字」か「⚙ 設定」で大きくできます。</p>');
  }

  // 台本を入力待ちまで進める（あなたの声かけ say も、AIが患者の返事を作る）
  function advance() {
    if (!timer.on && timer.left === TIME_LIMIT && !G.noTimer) timer.on = true; // はじめの会話から時間を計る
    var r = Story.run(G, { ai: true });
    play(r.lines, function () {
      syncStatus();
      if (ST.phase === 'left') return leftPatient();
      if (r.say) return speak(r.sayText || r.say.text, 'say');
      if (r.waiting) setInput(r.waiting);
      else if (r.done || ST.phase === 'done') finish();
    });
  }

  // 会話ログから、AIに渡す直近のやりとりを作る
  function history() {
    return log.filter(function (l) { return l.who === 'me' || l.who === 'p'; }).slice(-24)
      .map(function (l) { return { who: l.who, text: l.text }; });
  }

  // あなたの発言 → AIが患者の返事を作る（だめならキーワードの返事）
  var talkSeq = 0;
  function speak(text, kind) {
    var seq = ++talkSeq;
    var promise = AI.talk(Story.aiPayload(G, kind, text, history()));
    reactNext = true; trustAtSpeak = ST.trust;
    if (kind !== 'say') G.asked = (G.asked || 0) + 1; // スコア用：あなたが入力した回数
    play([{ who: 'me', text: text, auto: kind !== 'say' }], function () {
      waitReply(promise, function (res) {
        if (seq !== talkSeq) return;
        if (res && res.lines && res.lines.length) {
          G.lastAI = { you: text, kind: kind, reply: res.lines.map(function (l) { return String(l.text).replace(/[【】]/g, ''); }).join('\n') };
          $('btn-report').hidden = false;
        }
        var a;
        if (kind === 'say') a = res ? Story.applyAI(G, text, res, true) : Story.localSay(G);
        else a = res ? Story.applyAI(G, text, res, false) : Story.answer(G, text);
        play(a.lines, function () {
          syncStatus();
          if (ST.phase === 'left') return leftPatient();
          if (kind === 'say' || a.ok) advance();
          else setInput(Story.current(G));
        });
      });
    });
  }
  // 返事を待つあいだ「……」を出す
  // 返事を待つあいだ：あなたの言葉はそのまま読めるように残し、下に「〇〇が考えています…」を出す
  // 返事が早く来ても、あなたの言葉は少なくとも MIN_SHOW ミリ秒は表示する
  var MIN_SHOW = 1500;
  function waitReply(promise, cb) {
    var t0 = Date.now(), dots = 0, timer = null, w = $('d-wait');
    var show = setTimeout(function () {
      w.hidden = false; w.textContent = P.name + T('が考えています…');
      timer = setInterval(function () { dots = (dots + 1) % 3; w.textContent = P.name + T('が考えています') + '…'.repeat(dots + 1); }, 450);
    }, 400);
    promise.then(function (res) {
      setTimeout(function () {
        clearTimeout(show); clearInterval(timer); w.hidden = true;
        cb(res);
      }, Math.max(0, MIN_SHOW - (Date.now() - t0)));
    });
  }

  function setInput(s) {
    waiting = s;
    var bar = $('form'), tag = $('phase-tag'), inp = $('inp');
    var type = s ? s.type : null;
    bar.className = 'inputbar' + (s ? ' wait' : '') + (type === 'truth' ? ' diagnose' : type === 'counsel' ? ' counsel' : '');
    inp.disabled = !s; $('btn-send').disabled = !s; $('btn-hint').disabled = !s || hintUsed();
    inp.placeholder = !s ? T('（会話を聞いています…）') : type === 'truth' ? T('あなたが隠しているのは…') : type === 'counsel' ? T('さいごに声をかける…') : (G && G.noGuide ? T('質問を入力…') : T('質問を入力（↑の候補をタップでもOK）'));
    renderChips(s);
    tag.className = 'phase-tag' + (type === 'counsel' ? ' counsel' : '');
    tag.textContent = type === 'truth' ? T('🔍 真実をつげる') : type === 'counsel' ? T('💗 背中を押す言葉をかけよう') : '';
  }

  // ---------- 候補ボタン（文字を打たなくても遊べるように） ----------
  // 質問の場面：赤い字の言葉について聞く／ふつうの聞き方。タップでそのまま送る
  // 真実・背中を押す場面：赤い字の言葉を入力欄に足す（文は自分で仕上げる）
  var ASK_CHIPS = [T('くわしく教えてください'), T('いつからですか？'), T('それは、つらかったですね'), T('ほかに気になっていることは？'), T('ふだんの毎日はどうですか？'), T('だれかに話せていますか？')];
  var COUNSEL_CHIPS = [T('ひとりで抱えなくていいんですよ'), T('本当の気持ちを、伝えてみませんか？'), T('いっしょに方法を考えましょう')];
  function chip(label, cls, fn) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'chip' + (cls ? ' ' + cls : ''); b.textContent = label;
    b.onclick = function (e) { e.preventDefault(); if (busy || !waiting) return; fn(); };
    return b;
  }
  function freshWords() {
    return (G.words || []).filter(function (w) { return !(G.usedWords || {})[w]; }).slice(-3).reverse();
  }
  function renderChips(s) {
    var box = $('chips'); box.innerHTML = '';
    box.classList.toggle('on', !!s && !(G.noGuide && s.type === 'ask'));
    if (!s || (G.noGuide && s.type === 'ask')) return;
    G.usedChips = G.usedChips || {}; G.usedWords = G.usedWords || {};
    var send = function (t, mark) { return function () { mark(); var k = waiting.type; setInput(null); speak(t, k); }; };
    if (s.type === 'ask') {
      if (s.example && (P.difficulty || 1) <= 1) box.appendChild(chip(s.example, 'rec', send(s.example, function () {})));
      freshWords().slice(0, 1).forEach(function (w) {
        var t = T('「') + w + T('」について、もう少し教えてください。');
        box.appendChild(chip(T('「') + w + T('」って？'), 'word', send(t, function () { G.usedWords[w] = true; })));
      });
      var rec = s.example && (P.difficulty || 1) <= 1 ? s.example : '';
      ASK_CHIPS.filter(function (c) { return !G.usedChips[c] && !(rec && rec.indexOf(c.slice(0, 2)) >= 0); }).slice(0, 2).forEach(function (c) {
        box.appendChild(chip(c, '', send(c, function () { G.usedChips[c] = true; })));
      });
    } else {
      var words = (G.words || []).slice(-3).reverse();
      words.forEach(function (w) {
        box.appendChild(chip('＋' + w, 'word', function () {
          var inp = $('inp'); inp.value = (inp.value ? inp.value + '、' : '') + w; inp.scrollLeft = inp.scrollWidth;
        }));
      });
      if (s.type === 'counsel' && !G.noGuide) COUNSEL_CHIPS.slice(0, 2).forEach(function (c) { box.appendChild(chip(c, '', send(c, function () {}))); });
    }
    box.scrollLeft = 0;
  }
  // 赤い字の言葉をおぼえておく（候補ボタンに使う）
  function noteWords(text) {
    var m, re = /【([^】]+)】/g;
    G.words = G.words || [];
    while ((m = re.exec(text))) {
      var w = m[1].replace(/[「」『』。、！？…]/g, '').trim();
      if (w && w.length <= 16 && G.words.indexOf(w) < 0) G.words.push(w);
    }
  }

  function renderTrust(delta) {
    var el = $('s-trust'), h = '';
    for (var i = 0; i < Engine.MAX_TRUST; i++) h += i < ST.trust ? '♥' : '<span class="off">♥</span>';
    el.innerHTML = h;
    el.classList.remove('pulse', 'down'); void el.offsetWidth;
    if (delta > 0) { el.classList.add('pulse'); BGM.sfx('trust'); } if (delta < 0) el.classList.add('down');
  }
  function renderAnger(delta) {
    var el = $('s-anger'), a = ST.anger || 0;
    $('s-anger-fill').style.width = (a / Engine.MAX_ANGER * 100) + '%';
    el.classList.toggle('hot', a > 0);
    el.classList.toggle('danger', a >= Engine.MAX_ANGER - 1 && ST.phase !== 'left');
    el.classList.remove('up'); void el.offsetWidth;
    if (delta > 0) { el.classList.add('up'); Pixel.fx('angry'); BGM.sfx('anger'); }
    if (delta > 0 && a === Engine.MAX_ANGER - 1) toast('💢 ' + P.name + T('は、かなりイライラしている…！'));
    else if (delta > 0) toast('💢 ' + P.name + T('は、むっとしたようだ'));
    else if (delta < 0) toast('😌 ' + P.name + T('は、少し落ちついたようだ'));
  }
  function updateBadge() { var b = $('karte-badge'); b.textContent = newClues; b.classList.toggle('on', newClues > 0); }

  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  // 信頼度と手がかりの表示を、エンジンの状態に合わせる
  function syncStatus() {
    if (ST.trust !== lastTrust) { renderTrust(ST.trust - lastTrust); lastTrust = ST.trust; }
    if ((ST.anger || 0) !== lastAnger) { renderAnger((ST.anger || 0) - lastAnger); lastAnger = ST.anger || 0; }
    if (ST.clues.length > knownClues) {
      newClues += ST.clues.length - knownClues; knownClues = ST.clues.length; updateBadge();
      toast(T('📋 カルテに追記：') + ST.clues[ST.clues.length - 1]);
      pikiin();
    }
  }

  // セリフを順に表示する
  function play(lines, done) {
    // 推理モード：💭の案内と、看護師ミケの案内のせりふを出さない（💡ヒント・残り1分の声かけ・物語のせりふは出す）
    if (G && G.noGuide) lines = lines.filter(function (l) { return l.who !== 'think' && (l.who !== 'nurse' || l.keep); });
    if (pendingWarn) { pendingWarn = false; lines = [WARN_LINE].concat(lines); }
    queue = lines.slice(); onQueueEnd = done || null; busy = true;
    nextLine();
  }
  function nextLine() {
    var dlg = $('dialog');
    if (!queue.length) {
      busy = false; dlg.classList.remove('more'); scene.talk = false; scene.item = null;
      if (scene.companion) scene.companion.talk = false;
      var f = onQueueEnd; onQueueEnd = null; if (f) f();
      return;
    }
    curLine = queue.shift();
    var who = curLine.who, st = Story.current(G), wt = st ? st.type : null;
    dlg.className = 'dialog ' + who;
    // 物語の演出：となりに登場する人・品物・結末の絵
    if (curLine.show !== undefined) {
      scene.companion = curLine.show ? { key: curLine.show.key, face: curLine.show.face, t0: performance.now() } : null;
      scene.cg = null;
    }
    if (curLine.item) { scene.item = curLine.item; scene.itemT0 = performance.now(); }
    if (curLine.cg) { scene.cg = curLine.cg; scene.cgT0 = performance.now(); }
    if (scene.companion) scene.companion.talk = who === 'c';
    if (who === 'c' && curLine.cface && scene.companion) scene.companion.face = curLine.cface;
    if (who === 'c') dlg.className = 'dialog p';
    $('d-name').textContent = who === 'c' ? (curLine.name || '') : who === 'p' ? P.name : who === 'nurse' ? T('看護師ミケ') : who === 'me' ? T('あなた')
      : who === 'think' ? (wt === 'truth' ? T('💭 真実は…？') : wt === 'counsel' ? T('💭 どう声をかける？') : T('💭 なにを聞こう？')) : '';
    if (who === 'p') {
      var face = curLine.face || scene.expr;
      // あなたの言葉への反応や、表情が変わったときにエフェクト
      // ハートは、本当に信頼が上がったときだけ（ほほえんだだけでは出さない）
      if (reactNext || face !== lastFace) { if (face !== 'happy' || ST.trust > trustAtSpeak) Pixel.fx(face); }
      reactNext = false; lastFace = face;
      if (curLine.face) scene.expr = curLine.face; syncStatus();
    }
    if ((who === 'p' || who === 'narr') && curLine.text.indexOf('【') >= 0) { pikiin(); noteWords(curLine.text); }
    if (who === 'nurse') nurseMood = curLine.mood || moodOf(curLine.text);
    log.push({ who: who, text: curLine.text, name: curLine.name });
    if (curLine.episode) { toast(T('✦ エピソード発見！ 結末が変わるかも…')); BGM.sfx('episode'); }
    var text = curLine.text, plain = text.replace(/[【】]/g, ''), i = 0, el = $('d-text');
    el.textContent = '';
    scene.talk = who === 'p';
    clearInterval(typing);
    if (!speedMs()) { finishTyping(); return; } // 一瞬で全部出す
    typing = setInterval(function () {
      i += save.speed === 'fast' ? 2 : 1; el.innerHTML = rich(text, i);
      if (i >= plain.length) finishTyping();
    }, speedMs());
  }
  // 【】でかこんだ大事なフレーズを赤字にする（n = 表示する文字数）
  function rich(text, n) {
    if (n == null) n = Infinity;
    var html = '', red = false, count = 0;
    for (var k = 0; k < text.length && count < n; k++) {
      var ch = text.charAt(k);
      if (ch === '【') { html += '<em class="key">'; red = true; continue; }
      if (ch === '】') { if (red) html += '</em>'; red = false; continue; }
      html += esc(ch); count++;
    }
    return red ? html + '</em>' : html;
  }
  // 文を出し終えたら、必ずタップを待つ（💭の入力待ちだけはそのまま入力へ）
  var shownAt = 0;
  function finishTyping() {
    clearInterval(typing); typing = null; scene.talk = false; shownAt = Date.now();
    $('d-text').innerHTML = rich(curLine.text);
    if (!queue.length && (curLine.who === 'think' || curLine.auto)) { nextLine(); return; }
    if (queue.length || onQueueEnd) $('dialog').classList.add('more');
    else nextLine();
  }
  var lastTap = 0;
  $('dialog').onclick = function () {
    var now = Date.now();
    if (now - lastTap < 250) return; // 1回のタップが2回分に数えられるのを防ぐ
    lastTap = now;
    if (busy || typing) BGM.sfx('tap');
    if (typing) { finishTyping(); return; }
    if (curLine && curLine.episode && now - shownAt < 900) return; // ✦エピソードの見出しは、見えてから少しのあいだ飛ばさない
    if (busy) { $('dialog').classList.remove('more'); nextLine(); }
  };

  $('form').onsubmit = function (e) {
    e.preventDefault();
    var inp = $('inp'), text = inp.value.trim();
    if (!text || busy || !waiting) return;
    inp.value = ''; updateCount();
    BGM.sfx('send');
    var kind = waiting.type;
    setInput(null);
    speak(text, kind);
  };
  $('btn-hint').onclick = function () {
    if (busy || !waiting || hintUsed()) return;
    var s = waiting; setInput(null);
    G.hints = (G.hints || 0) + 1; // スコア用
    BGM.sfx('hint');
    resetHint();
    play(Story.hint(G).map(function (l) { return l.who === 'nurse' ? Object.assign({ keep: true }, l) : l; }), function () { setInput(s); });
  };
  // 長く書いたときだけ、残りの文字数を出す
  function updateCount() {
    var inp = $('inp'), c = $('inp-count'), left = inp.maxLength - inp.value.length;
    c.hidden = inp.value.length < 100; c.textContent = T('あと') + left + T('文字'); c.classList.toggle('low', left <= 15);
  }
  $('inp').addEventListener('input', updateCount);
  $('inp').addEventListener('focus', function () { setTimeout(fitHeight, 300); });
  $('inp').addEventListener('blur', function () { setTimeout(fitHeight, 100); });

  function leftPatient() {
    timer.on = false;
    BGM.sfx('fail');
    setInput(null); scene.fade = -0.03; $('inp').blur();
    setTimeout(function () {
      openModal('<div class="result gameover"><h3>GAME OVER</h3><p class="big">💢 ' + esc(P.name) + T('は怒って帰ってしまった…</p><p>怒りメーターが満タンになってしまった。<br>相手が嫌がる言い方をしていなかったか、思い出してみよう。</p></div>') + leaveButtons() + fbButton(), T('もう一度'), function () { startSession(P); });
      hookLeave();
      var p = P; hookFeedback({ where: T('診察'), patient: p.name, result: T('怒って帰った'), after: function () { startSession(p); } });
    }, 900);
  }
  // 見のがしたエピソードの手がかり（答えそのものは言わず、聞く方向だけ）
  var EP_HINT = {
    'pururu.work': T('プルルのお仕事のことを聞いてみよう'),
    'pururu.message': T('♥2つ以上で、鳴っていた通信機のことを聞いてみよう'),
    'lumie.rule': T('♥3つ以上で、里の決まりや言い伝えのことを聞いてみよう'),
    'lumie.gift': T('♥3つ以上で、町で出会った人の話のあと、大切に持っている物のことを聞いてみよう'),
    'gald.drawing': T('♥2つ以上で、ガルドが大事そうに持っている物のことを聞いてみよう'),
    'gald.wife': T('♥3つ以上で、ガルドの奥さんのことを聞いてみよう'),
    'konoha.photo': T('♥2つ以上で、通信機の待ち受け写真のことを聞いてみよう'),
    'konoha.boss': T('♥3つ以上で、夜のお仕事の話のあと、お店の店長のことを聞いてみよう'),
    'mii.misanga': T('♥2つ以上で、手首につけている物のことを聞いてみよう'),
    'mii.letter': T('♥3つ以上で、リュックにしまってある物のことを聞いてみよう'),
    'noa.spanner': T('♥2つ以上で、ノアの工具のことを聞いてみよう'),
    'noa.musicbox': T('♥3つ以上で、歌の話のあと、オルゴールのことを聞いてみよう'),
    'nia3.tea': T('1日目に、ニアにお茶をすすめてみよう'),
    'nia3.sandwich': T('2日目に、お父さんのお昼ごはんのことを聞いてみよう'),
    'nia3.plate': T('3日目に、入口の銘板のことを聞いてみよう')
  };
  // 結果画面の絵（★★★なら結末の1枚絵、それ以外は笑顔の患者さん）
  function resultArt() {
    var r = Engine.route(P, ST);
    if (r.key === 'best') return '<div class="res-art"><img src="img/end_' + (P.hidden ? 'nia' : P.id) + '.webp?v=' + (window.V || '') + '" alt=""></div>';
    try {
      var c = document.createElement('canvas'); c.width = Pixel.W * 3; c.height = Pixel.H * 3;
      var x = c.getContext('2d'); x.setTransform(3, 0, 0, 3, 0, 0);
      Pixel.render(x, { sprite: P.sprite, expr: 'happy', t: 0, alpha: 1, night: scene.night, companion: scene.companion ? { key: scene.companion.key, face: scene.companion.face, t0: -1e9 } : null });
      return '<div class="res-art"><img src="' + c.toDataURL('image/jpeg', 0.85) + '" alt=""></div>';
    } catch (e) { return ''; }
  }
  // 結果画面のひとことの後半（患者ごと。どの患者でも同じ言葉にならないように）
  var WARM = {
    pururu: T('もう、モチのことをひとりで抱えなくていいんですね。'),
    lumie: T('トマスさんとの今の時間を、大切にできそうですね。'),
    gald: T('リノくんとのお祭りは、きっと忘れられない夜になりますね。'),
    konoha: T('家族に、本当の自分で会いに行けそうですね。'),
    mii: T('ピピに、ごめんねを言いに行けそうですね。'),
    noa: T('さみしいと言えた歌声は、きっと博士にも届いています。'),
    nia3: T('13時の時計は、もう止まりません。')
  };
  // 結果画面のはじめに出す、温かいひとこと（点数のかわりに）
  function warmWords() {
    var r = Engine.route(P, ST), n = P.name;
    var a = ST.trust >= 5 ? n + T('の心に、まっすぐ寄り添えました。') : ST.trust >= 3 ? n + T('の気持ちに、やさしく寄り添えました。') : n + T('の話に、さいごまで耳をかたむけました。');
    var b = WARM[P.id] || (r.found >= r.total && r.total ? T('たくさんの思い出を聞かせてもらえましたね。') : r.found ? T('大切な思い出も、ひとつ聞かせてもらえました。') : T('また話したくなったら、いつでもここへ。'));
    return a + (LANG === 'en' ? ' ' : '') + b;
  }
  function routeHtml() {
    var r = Engine.route(P, ST), stars = r.key === 'best' ? '★★★' : r.key === 'good' ? '★★☆' : '★☆☆';
    var more = r.found < r.total ? T('<br><small>ちがう質問をすると、べつの結末が見られるかも…</small>') : T('<br><small>すべてのエピソードを見つけた！</small>');
    var missed = P.topics.filter(function (t) { return t.episode && !ST.seen[t.id]; }).map(function (t) {
      return '<li>？？？ … ' + esc(EP_HINT[P.id + '.' + t.id] || T('気になる持ち物や、話に出てきたものについて聞いてみよう')) + '</li>';
    });
    var miss = missed.length ? T('<div class="missed"><b>💡 見のがしたエピソードの手がかり</b><ul style="margin:4px 0 0;padding-left:1.2em">') + missed.join('') + '</ul></div>' : '';
    return '<p class="route">' + stars + T(' エンディング「') + esc(r.name) + T('」<br>見つけたエピソード：') + r.found + ' / ' + r.total + more + '</p>' + miss;
  }
  function finish() {
    if (P.hidden && P.day < 3) return hiddenDayEnd();
    timer.on = false;
    setTimeout(function () { BGM.sfx('clear'); }, 900);
    setInput(null); $('inp').blur();
    if (P.id === 'lumie') scene.flower = true;
    scene.expr = 'happy';
    save.cleared[P.id] = true;
    var rk = { normal: 1, good: 2, best: 3 }[Engine.route(P, ST).key];
    save.stars[P.id] = Math.max(save.stars[P.id] || 0, rk); store();
    // 手がかりの総数。隠しステージは前の日から引きついだ分も数えるので、3日分を合わせる
    var total = (P.hidden ? HID : [P]).reduce(function (n, q) { return n + q.topics.filter(function (t) { return t.clue; }).length; }, 0);
    var sc = scoreOf(P, ST, G), isBest = record(P, sc), pp = P;
    var scoreHtml = T('<details class="score-wrap"><summary>📊 スコアを見る') + (isBest ? T('（自己ベスト！）') : '') + '</summary><div class="score"><span class="rank r' + sc.rank + '">' + sc.rank + '</span><b>' + sc.total + T('</b> 点') + (isBest ? T(' <em>自己ベスト！</em>') : '') +
      '<table>' + sc.parts.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td>' + (x[1] >= 0 ? '+' : '') + x[1] + '</td></tr>'; }).join('') + T('</table><p class="score-clues">集めた手がかり：') + ST.clues.length + ' / ' + total + '</p></div></details>';
    setTimeout(function () {
      var idx = MAIN.indexOf(P), gate = !P.hidden && idx + 1 < MAIN.length && Paywall.locked(idx + 1);
      if (P.hidden) { save.hidden = null; store(); } // もう一度遊ぶときは1日目から
      var next = P.hidden ? T('<p>🏅 隠しステージ クリア！ 称号「ハルモニアの先生」</p>') : MAIN.every(function (q) { return save.cleared[q.id]; }) && !save.cleared.nia3 ? T('<p>……予約リストに、13時の予約が入ったようです。</p>') : idx + 1 < MAIN.length ? (gate ? T('<p>次の患者さんから予約を開放できます！</p>') : T('<p>あたらしい予約が入りました！</p>')) : T('<p>本日の予約はすべて終わりました。おつかれさまでした！</p>');
      openModal(T('<div class="result"><h3>カウンセリング成功！</h3>') + resultArt() + '<p class="big">' + esc(P.name) + T('の悩みが晴れた</p>') + '<p class="warm">' + esc(warmWords()) + '</p>' +
        T('<p class="fb-row"><button class="btn" id="btn-retry">🔁 もう一度診察する</button> <button class="btn" id="btn-share">📣 シェアする</button></p>') + routeHtml() +
        scoreHtml + next + '</div>' + fbButton(),
        T('予約リストへ'), function () {
          buildList(); show('scr-select');
          if (gate) setTimeout(function () { openPaywall(function () { buildList(); }); }, 300); // 2人目をクリアしたら開放画面
        });
      var rt = Engine.route(P, ST);
      hookFeedback({ where: T('診察'), patient: P.name, result: T('クリア ') + rt.key + T('「') + rt.name + '」 ' + sc.total + T('点'), after: function () { buildList(); show('scr-select'); } });
      $('btn-share').onclick = function () { shareResult(pp, sc, function () { buildList(); show('scr-select'); }); };
      // 見のがしたエピソードを取りに、同じ患者さんをもう一度（記録とクリアはそのまま残る）
      $('btn-retry').onclick = function () { $('modal').classList.remove('open'); modalOnClose = null; if (pp.hidden) startHidden(); else startSession(pp); };
    }, 1000);
  }

  // ---------- 隠しステージ（ニア：1日10分の通院を3日） ----------
  function TN(key, n) { return T(key).replace('{n}', n); } // 数字の入る文（英語では語順がかわる）
  function hiddenOpen() { return HID.length && MAIN.every(function (p) { return save.cleared[p.id]; }); }
  function hState() { if (!save.hidden || !save.hidden.day) save.hidden = { day: 1, clues: [], ep: {} }; return save.hidden; }
  function cluesHtml(list) { return '<ul class="clues">' + list.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>'; }
  function startHidden() {
    var h = hState(), p = HID.filter(function (q) { return q.day === h.day; })[0] || HID[0];
    var rules = h.day === 1 ? T('<ul class="pw-points"><li>1日10分の診察を、3日間つづけます。</li><li>💡ヒント・質問の候補・看護師ミケの案内は<b>ありません</b>。</li><li>見つけた手がかりは、次の日のカルテに引きつがれます。</li><li>3日目に、3日分の手がかりをつなげて、真実を言いあててください。</li><li>3日目の10分で真実にたどりつけないと、<b>1日目からやり直し</b>です。</li></ul>') : '';
    var past = h.clues.length ? T('<h4>📋 これまでの手がかり</h4>') + cluesHtml(h.clues) : '';
    openModal('<div class="result"><h3>🕐 ' + TN('{n}日目', h.day) + T('</h3><p class="big">13時の予約</p>') + rules + past + '</div>', T('診察をはじめる'), function () { startSession(p); });
  }
  // 1〜2日目のおわり（手がかりがそろった／10分たった）。手がかりとエピソードを次の日へ
  function hiddenDayEnd() {
    timer.on = false; setInput(null);
    var h = hState(), d = P.day, found = ST.clues.slice(G.carried || 0);
    found.forEach(function (c) { h.clues.push(TN('{n}日目：', d) + c); });
    P.topics.forEach(function (t) { if (t.episode && ST.seen[t.id]) h.ep[t.id] = true; });
    h.day = d + 1; store();
    play(P.dayEnd || [], function () {
      scene.fade = -0.03;
      setTimeout(function () {
        openModal('<div class="result"><h3>🕐 ' + TN('{n}日目 おわり', d) + T('</h3><p class="big">「また明日、13時に」</p>') +
          (found.length ? T('<h4>今日見つけた手がかり</h4>') + cluesHtml(found) : T('<p>今日は、手がかりを見つけられなかった…。</p>')) +
          '<p>' + (d + 1 === 3 ? T('次は3日目（最終日）です。') : TN('次は{n}日目です。', d + 1)) + '</p></div>' + leaveButtons(), TN('{n}日目へ', d + 1), startHidden);
        hookLeave();
      }, 900);
    });
  }
  // 3日目に間に合わなかった：1日目からやり直し
  function hiddenFail() {
    save.hidden = null; store();
    setTimeout(function () {
      openModal(T('<div class="result gameover"><h3>13:10</h3><p class="big">ニアは、さびしそうに笑って、消えてしまった…</p><p>3日目のうちに、真実へたどりつけなかった。<br>3日間の手がかりを、もう一度集めなおそう。</p></div>') + leaveButtons() + fbButton(), T('1日目から'), startHidden);
      hookLeave();
      hookFeedback({ where: T('隠しステージ'), patient: 'nia', result: T('3日目 時間切れ'), after: startHidden });
    }, 900);
  }

  $('btn-karte').onclick = function () {
    BGM.sfx('open');
    var rows = P.karte.map(function (k) { return '<tr><th>' + esc(k[0]) + '</th><td>' + esc(k[1]) + '</td></tr>'; }).join('');
    var n = ST.clues.length, start = n - newClues;
    var clues = n ? ST.clues.map(function (c, i) { return '<li class="' + (i >= start ? 'new' : '') + '">' + esc(c) + '</li>'; }).join('') : T('<li>まだ手がかりはない。話を聞いて集めよう。</li>');
    var ep = Story.episodeCount(G), epHtml = T('<h4>✦ エピソード ') + ep.found.length + ' / ' + ep.total + '</h4><ul class="eps">' +
      ep.found.map(function (t) { return '<li class="got">✦ ' + esc(t) + '</li>'; }).join('') +
      new Array(ep.total - ep.found.length + 1).join('<li>？？？</li>') + '</ul>' +
      (ep.found.length < ep.total ? T('<p class="ep-tip">持ち物や、話に出てきた気になるものについて聞くと見つかるかも。見つけた数で結末が変わります。</p>') : '');
    openModal(T('<h3>📋 カルテ</h3><table class="karte">') + rows + T('</table><h4>聞き出した手がかり</h4><ul class="clues">') + clues + '</ul>' + epHtml);
    newClues = 0; updateBadge();
  };
  $('btn-log').onclick = function () {
    BGM.sfx('open');
    var h = log.filter(function (l) { return l.who !== 'think'; }).map(function (l) {
      var name = l.who === 'me' ? T('あなた') : l.who === 'p' ? P.name : l.who === 'nurse' ? T('ミケ') : l.who === 'c' ? (l.name || '') : '';
      return '<p class="' + l.who + '">' + (name ? '<b>' + esc(name) + '</b>：' : '') + rich(l.text) + '</p>';
    }).join('');
    openModal(T('<h3>💬 会話ログ</h3><div class="log">') + (h || T('<p>まだ会話はありません</p>')) + '</div>');
    setTimeout(function () { var b = $('modal-body'); b.scrollTop = b.scrollHeight; }, 0);
  };
  $('btn-quit').onclick = function () {
    if (ST && ST.phase === 'done') { buildList(); show('scr-select'); return; }
    openModal(T('<h3>診察を中断する？</h3><p>ここまでの会話は消えてしまいます。</p><button class="btn" id="btn-quit-yes" style="width:100%">中断して予約リストへ</button>'), T('続ける'));
    $('btn-quit-yes').onclick = function () { $('modal').classList.remove('open'); modalOnClose = null; clearInterval(typing); queue = []; busy = false; buildList(); show('scr-select'); };
  };

  sizeCanvases();
  fitHeight();
  requestAnimationFrame(loop);
  // 起動したらオープニングから始める
  // はじめて開いたときは、オープニングの前に言語を選んでもらう（スマホの言語で選んだほうを目立たせる）
  // 自動操作（テスト・撮影）や ?lang= のときは出さない
  if (!save.lang && !navigator.webdriver && !/[?&]lang=/.test(location.search)) {
    openModal('<div class="result lang-pick"><h3>🌐 Language / 言語</h3><p>Please choose a language.<br>言語を選んでください。</p>' +
      '<p class="fb-row"><button class="btn' + (LANG === 'ja' ? '' : ' ghost-btn') + '" data-lang="ja">日本語</button> <button class="btn' + (LANG === 'en' ? '' : ' ghost-btn') + '" data-lang="en">English</button></p>' +
      '<p class="set-note">あとから「⚙ 設定」で変えられます / You can change it later in ⚙ Settings.</p></div>', LANG === 'en' ? 'Continue' : T('はじめる'), function () { save.lang = LANG; store(); startOpening(); });
    document.querySelectorAll('.lang-pick [data-lang]').forEach(function (b) {
      b.onclick = function () {
        var v = b.getAttribute('data-lang'); save.lang = v; store();
        if (v !== LANG) { location.href = location.pathname; return; } // 言語を変えたら読み直して、その言語でオープニング
        $('modal').classList.remove('open'); modalOnClose = null; startOpening();
      };
    });
  } else startOpening();
})();
