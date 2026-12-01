// 物語データ（js/data-*.js）を英語にして js/data-en.js を作る
//   node --env-file=<OpenRouterのキーが入った.env> tools/translate-en.mjs [患者id ...]
// ・文字列だけを取り出して、患者ごとにAI（OpenRouter）で翻訳し、同じ形に戻す
// ・プレイヤーの言葉を判定するキーワード（keys / groups）は、直訳ではなく英語の言いかえ候補を作る
// ・途中結果は tools/translate-cache/<id>.json に残すので、やり直しは失敗した患者だけでよい
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'tools', 'translate-cache');
fs.mkdirSync(CACHE, { recursive: true });
const MODEL = process.env.TR_MODEL || 'anthropic/claude-sonnet-5.5';
const KEY = process.env.OPENROUTER_API_KEY || process.env.MUSE_API_KEY;

const ctx = {}; vm.createContext(ctx);
['data-patients.js', 'data-flow.js', 'data-stage2.js', 'data-hidden.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), ctx));
const PATIENTS = JSON.parse(JSON.stringify(vm.runInContext('PATIENTS', ctx)));
const FLOWS = JSON.parse(JSON.stringify(vm.runInContext('FLOWS', ctx)));

// 訳さない項目（しくみ用の名前）
const SKIP = new Set(['id', 'who', 'face', 'cface', 'sprite', 'cg', 'item', 'needs', 'expect', 'type', 'unless', 'topic', 'key']);
const GLOSSARY = `Names (use exactly): プルル=Pururu, モチ=Mochi, リュミエ=Lumie, トマス=Thomas, ガルド=Gald, リノ=Rino, コノハ=Konoha, ミィ=Mii, ピピ=Pipi, ノア=Noa, ニア=Nia, ハルモ博士=Dr. Harumo, ミケ=Mike (the nurse), ハルモニア=Harmonia (the space station).
Species: ゼリー星人=Jellian, ルミナ星人=Luminan, 竜星人=Dragonian, キツネ星人=Foxian, ネコ星人=Catian, 鳥星人=Birdian, 地球人=Earthling.
Terms: ひからび病=Dry-Out Disease, カルテ=chart, 信頼度=trust, 収穫祭=Harvest Festival, 大灯籠=Great Lantern, おいなりさん=inari sushi, ミサンガ=friendship bracelet, 星の歌=Star Song, 歌い手=singer, 通信機=communicator.
Voices: Pururu = timid, polite young boy, stammers ("Um, I-I..."). Lumie = elegant, formal, slightly old-fashioned lady. Gald = gruff, stubborn old dragon warrior ("Hmph.", "I'll have you know..."). Konoha = bubbly, upbeat young woman ("Ahaha!"). Mii = shy 11-year-old girl, very short sentences ("...yeah.", "...dunno."). Noa = polite, slightly mechanical robot ("Understood.", "I cannot determine that."). The counselor (player) speaks gently and politely. Narration is warm picture-book prose.`;

function collect(obj) {
  const texts = {}, keys = {};
  (function walk(o, p, keyMode) {
    if (Array.isArray(o)) {
      // keys / groups は [ [語, 語, …], [語, …] ] の形。グループごとに英語の候補を作る
      if (keyMode && o.length && o.every((g) => Array.isArray(g) && g.every((w) => typeof w === 'string'))) { o.forEach((g, i) => { keys[p + '.' + i] = g; }); return; }
      o.forEach((v, i) => walk(v, p + '.' + i, keyMode));
      return;
    }
    if (o && typeof o === 'object') { for (const k of Object.keys(o)) if (!SKIP.has(k)) walk(o[k], p ? p + '.' + k : k, k === 'keys' || k === 'groups'); return; }
    if (typeof o === 'string' && /[぀-ヿ一-鿿]/.test(o)) texts[p] = o;
  })(obj, '', false);
  return { texts, keys };
}
function setPath(obj, p, v) {
  const parts = p.split('.'); let o = obj;
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
  o[parts[parts.length - 1]] = v;
}

async function ask(prompt, maxTokens) {
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'kokoro-translate' },
        body: JSON.stringify({ model: MODEL, temperature: 0.3, max_tokens: maxTokens, usage: { include: true }, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
      });
      const j = await r.json();
      cost += Number(j.usage?.cost || 0);
      const text = j.choices?.[0]?.message?.content || '';
      const m = text.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      console.error('no json', JSON.stringify(j).slice(0, 300));
    } catch (e) { console.error('retry', e.message); }
  }
  throw new Error('translation failed');
}
let cost = 0;

function chunks(obj, size) {
  const ks = Object.keys(obj), out = [];
  for (let i = 0; i < ks.length; i += size) out.push(Object.fromEntries(ks.slice(i, i + size).map((k) => [k, obj[k]])));
  return out;
}

async function translatePatient(p, flow) {
  const cacheFile = path.join(CACHE, p.id + '.json');
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  const a = collect({ patient: p, flow });
  const outTexts = {}, outKeys = {};
  for (const part of chunks(a.texts, 70)) {
    const r = await ask(`You are localizing a gentle Japanese counseling adventure game ("Kokoro Clinic") into natural, warm English for a global audience.
${GLOSSARY}
This batch is for the patient "${p.name}".
Translate every value in the JSON below into English. Keep each key exactly. Keep the 【 】 brackets around the same phrases (they mark important clue words). Keep "\\n" line breaks. Keep it concise like game dialogue; do not add explanations. For karte (chart) labels and values, translate as short chart entries. For "hint"/"prompt"/"example" fields: they guide the player on what to ask, keep them short and natural.
Return JSON: {"<same key>": "<English>", ...}
${JSON.stringify(part)}`, 8000);
    Object.assign(outTexts, r);
  }
  for (const part of chunks(a.keys, 40)) {
    const r = await ask(`You are adapting keyword lists for an English version of a Japanese conversation game. The game checks whether the player's free-text message contains ANY word from a group (lowercased, spaces and punctuation removed, simple substring match). Several groups under one entry must ALL match.
For each Japanese group below, write an English group with 4-12 lowercase keywords/stems that an English speaker would naturally type to express the same idea (synonyms, word stems like "lonel" for lonely/loneliness, short phrases written WITHOUT spaces like "howlong"). Avoid very short stems that would match unrelated words (no 2-3 letter stems except exact names). Use these names when relevant: Pururu, Mochi, Lumie, Thomas, Gald, Rino, Konoha, Mii, Pipi, Noa, Harumo.
${GLOSSARY}
Return JSON: {"<same key>": ["word", ...], ...}
${JSON.stringify(part)}`, 6000);
    Object.assign(outKeys, r);
  }
  const res = { texts: outTexts, keys: outKeys, missing: Object.keys(a.texts).filter((k) => !outTexts[k]).concat(Object.keys(a.keys).filter((k) => !outKeys[k])) };
  fs.writeFileSync(cacheFile, JSON.stringify(res, null, 1));
  return res;
}

const only = process.argv.slice(2);
const P_EN = JSON.parse(JSON.stringify(PATIENTS)), F_EN = JSON.parse(JSON.stringify(FLOWS));
for (let i = 0; i < PATIENTS.length; i++) {
  const p = PATIENTS[i];
  if (only.length && !only.includes(p.id)) { const c = path.join(CACHE, p.id + '.json'); if (!fs.existsSync(c)) continue; }
  const r = await translatePatient(p, FLOWS[p.id]);
  const target = { patient: P_EN[i], flow: F_EN[p.id] };
  for (const [k, v] of Object.entries(r.texts)) setPath(target, k, v);
  for (const [k, v] of Object.entries(r.keys)) setPath(target, k, v.map((w) => String(w).toLowerCase()));
  console.log(p.id, 'texts', Object.keys(r.texts).length, 'keys', Object.keys(r.keys).length, 'missing', r.missing.length, r.missing.slice(0, 5));
}
// 日をまたいで引きつぐ話題（carried）は会話に出さないので、キーワードは元のまま（英語の言いかえを作らない）
P_EN.forEach((p, i) => p.topics.forEach((t, j) => { if (t.carried) t.keys = PATIENTS[i].topics[j].keys; }));
fs.writeFileSync(path.join(ROOT, 'js', 'data-en.js'),
  '// 英語版の物語データ（自動生成：tools/translate-en.mjs）。js/i18n.js が英語のときに PATIENTS / FLOWS と入れかえる\n' +
  'var PATIENTS_EN = ' + JSON.stringify(P_EN) + ';\nvar FLOWS_EN = ' + JSON.stringify(F_EN) + ';\n');
console.log('done cost_usd=' + cost.toFixed(3));
