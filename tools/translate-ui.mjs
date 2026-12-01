// 画面の文字（tools/i18n-strings.json）を英語にして js/i18n-en.js を作る
//   node --env-file=<OpenRouterのキーが入った.env> tools/translate-ui.mjs
// すでに訳してある文字列は js/i18n-en.js から引きつぐので、ふえた分だけ訳す
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL = process.env.TR_MODEL || 'anthropic/claude-sonnet-5.5';
const KEY = process.env.OPENROUTER_API_KEY || process.env.MUSE_API_KEY;
const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n-strings.json'), 'utf8'));
const outFile = path.join(ROOT, 'js', 'i18n-en.js');
let dict = {};
if (fs.existsSync(outFile)) { const m = fs.readFileSync(outFile, 'utf8').match(/var I18N_EN = (\{[\s\S]*\});/); if (m) dict = JSON.parse(m[1]); }
const todo = list.filter((s) => !dict[s]);
let cost = 0;

async function ask(part) {
  const prompt = `You are localizing the user interface of a gentle Japanese counseling adventure game "Kokoro Clinic ~Whispering Charts~" (watercolor picture-book style, the player is a counselor on the space station Harmonia) into natural, warm, concise English for a mobile game.
Names: プルル=Pururu, リュミエ=Lumie, ガルド=Gald, コノハ=Konoha, ミィ=Mii, ノア=Noa, ニア=Nia, モチ=Mochi, 看護師ミケ=Nurse Mike, ミケ=Mike, ハルモニア=Harmonia. カルテ=Chart, 信頼度=Trust, 怒り=Anger, エピソード=Episode, 推理モード=Detective Mode, ふつうモード=Normal Mode, ヒント=Hint, 予約リスト=Appointments, 診察=session, 500円=¥500.
IMPORTANT: Many strings are FRAGMENTS that the code concatenates with a name or number placed BEFORE or AFTER them (e.g. NAME + "の悩みが晴れた" => " is feeling better now", "見つけたエピソード：" + N => "Episodes found: "). Translate each fragment so it still reads naturally when joined; keep leading/trailing spaces, punctuation and colons where the joined text needs them (add a leading space when a word will follow a name). Keep all HTML tags, attributes, ids, classes, entities, emoji and "\\n" exactly. Keep it short enough for a phone screen.
Return JSON: {"<original Japanese>": "<English>", ...} with the exact original strings as keys.
${JSON.stringify(part)}`;
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'kokoro-translate-ui' }, body: JSON.stringify({ model: MODEL, temperature: 0.2, max_tokens: 12000, usage: { include: true }, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }) });
      const j = await r.json(); cost += Number(j.usage?.cost || 0);
      const m = (j.choices?.[0]?.message?.content || '').match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
    } catch (e) { console.error('retry', e.message); }
  }
  throw new Error('failed');
}
for (let i = 0; i < todo.length; i += 60) Object.assign(dict, await ask(todo.slice(i, i + 60)));
const missing = list.filter((s) => !dict[s]);
fs.writeFileSync(outFile, '// 画面の文字の英語（自動生成：tools/translate-ui.mjs。手直しはここでしてよい）\nvar I18N_EN = ' + JSON.stringify(dict, null, 0).replace(/","/g, '",\n"') + ';\n');
console.log('translated', todo.length, 'missing', missing.length, 'cost_usd=' + cost.toFixed(3));
