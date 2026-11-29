// 言語の切りかえ（日本語／英語）
// ・LANG：?lang=ja|en ＞ 設定で選んだ言語 ＞ スマホの言語（日本語以外なら英語）
// ・T('日本語')：英語のときは js/i18n-en.js の辞書で英語にする（辞書になければ日本語のまま）
// ・物語は js/data-en.js（PATIENTS_EN / FLOWS_EN）と入れかえる
var LANG = (function () {
  var q = (location.search.match(/[?&]lang=(ja|en)/) || [])[1];
  if (q) return q;
  try { var s = JSON.parse(localStorage.getItem('kokoro_clinic_v1') || '{}'); if (s.lang === 'ja' || s.lang === 'en') return s.lang; } catch (e) {}
  return /^ja/i.test(navigator.language || 'ja') ? 'ja' : 'en';
})();
document.documentElement.lang = LANG;
// 辞書の見出しはソースの書き方のまま（バックスラッシュ＋n など）なので、実際の文字（改行など）でも引けるようにする
// （i18n-en.js はこのファイルのあとに読みこむので、はじめて T() を使うときに一度だけ整える）
var I18N_READY = false;
function i18nPrepare() {
  I18N_READY = true;
  var BS = String.fromCharCode(92);
  var un = function (s) { return String(s).split(BS + 'n').join('\n').split(BS + "'").join("'").split(BS + '"').join('"'); };
  Object.keys(I18N_EN).forEach(function (k) { var u = un(k); I18N_EN[u] = un(I18N_EN[k]); });
}
function T(s) {
  if (LANG !== 'en' || typeof I18N_EN === 'undefined') return s;
  if (!I18N_READY) i18nPrepare();
  var v = I18N_EN[s];
  return v == null ? s : v;
}
var I18N = {
  // 物語データを英語版に入れかえる（data-*.js と data-en.js を読みこんだあとで呼ぶ）
  applyData: function () {
    if (LANG !== 'en' || typeof PATIENTS_EN === 'undefined') return;
    PATIENTS = PATIENTS_EN; FLOWS = FLOWS_EN;
  },
  // index.html に直接書いてある文字を英語にする
  applyStatic: function () {
    if (LANG !== 'en' || typeof I18N_EN === 'undefined') return;
    if (!I18N_READY) i18nPrepare();
    var walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var n, list = [];
    while ((n = walk.nextNode())) list.push(n);
    list.forEach(function (t) {
      var raw = t.nodeValue, key = raw.trim();
      if (key && I18N_EN[key] != null) t.nodeValue = raw.replace(key, I18N_EN[key]);
    });
    ['placeholder', 'alt', 'title', 'aria-label'].forEach(function (a) {
      document.querySelectorAll('[' + a + ']').forEach(function (el) { var v = el.getAttribute(a); if (I18N_EN[v] != null) el.setAttribute(a, I18N_EN[v]); });
    });
    document.title = 'Kokoro Clinic ~Whispering Charts~';
    // CSS に書いてある名前（オープニングの「看護師ミケ：」）
    document.documentElement.style.setProperty('--nurse-label', '"Nurse Mike: "');
    // タイトルのロゴは日本語なので、下に英語の題名をそえる
    var h1 = document.querySelector('.title-box h1');
    if (h1) { var en = document.createElement('span'); en.className = 'en-title'; en.innerHTML = 'Kokoro Clinic<small>~ Whispering Charts ~</small>'; h1.appendChild(en); }
  }
};
