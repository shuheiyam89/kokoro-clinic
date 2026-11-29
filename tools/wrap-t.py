# 画面に出る日本語の文字列を T('…') で包む（英語のときに辞書で置きかえるため）: python tools/wrap-t.py
# ・すでに T( で包まれているもの、正規表現・置きかえの対象、コメントは包まない
# ・包んだ文字列の一覧を tools/i18n-strings.json に書き出す（翻訳のもと）
import json, re, sys

FILES = ['js/ui.js', 'js/story.js', 'js/engine.js', 'js/paywall.js']
JP = re.compile(r'[぀-ヿ一-鿿]')
SKIP_LINE = re.compile(r'\.replace\(/|/\[|new RegExp')
SKIP_STR = {'気持ち', 'きもち'}


def literals(line):
    """1行の中の文字列リテラル（開始, 終了, 引用符）を返す。// 以降（文字列の外）は見ない"""
    out, i, n = [], 0, len(line)
    while i < n:
        c = line[i]
        if c == '/' and i + 1 < n and line[i + 1] == '/':
            break
        if c in '\'"':
            j = i + 1
            while j < n and line[j] != c:
                j += 2 if line[j] == '\\' else 1
            out.append((i, j, c))
            i = j + 1
            continue
        i += 1
    return out


strings = []
for f in FILES:
    src = open(f, encoding='utf-8').read().split('\n')
    changed = 0
    for li, line in enumerate(src):
        if line.lstrip().startswith('//') or SKIP_LINE.search(line):
            continue
        new, last = [], 0
        for (a, b, q) in literals(line):
            body = line[a + 1:b]
            if not JP.search(body) or body in SKIP_STR:
                continue
            if line[max(0, a - 2):a] == 'T(':
                strings.append(body)
                continue
            new.append(line[last:a] + 'T(' + line[a:b + 1] + ')')
            last = b + 1
            strings.append(body)
            changed += 1
        if new:
            src[li] = ''.join(new) + line[last:]
    open(f, 'w', encoding='utf-8').write('\n'.join(src))
    print(f, 'wrapped', changed)

seen, uniq = set(), []
for s in strings:
    if s not in seen:
        seen.add(s); uniq.append(s)
json.dump(uniq, open('tools/i18n-strings.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print('unique strings', len(uniq))
