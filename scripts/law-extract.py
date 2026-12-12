#!/usr/bin/env python3
"""e-Gov 法令検索の条文を、指定した条だけ読みやすいテキストにして出す。

教材（問題・カード）の根拠を条文と突き合わせるときに使う（content/takken/AUTHORING.md「確かめ方」）。

使い方:
  python3 scripts/law-extract.py <法令ID> <条,条,...>
  python3 scripts/law-extract.py <法令ID> all          # 条の見出しの一覧
  python3 scripts/law-extract.py <法令ID> full         # 本則の全文と別表（語で検索するとき。grep に渡す）

  条は 3、3_2（第3条の2）、16_19（第16条の19）のように書く。附則は対象外。
  例: python3 scripts/law-extract.py 327AC1000000176 3,7,9,11

法令ID（e-Gov 法令検索の URL の末尾）:
  宅地建物取引業法 327AC1000000176 ／ 同施行令 339CO0000000383 ／ 同施行規則 332M50004000012
  宅地建物取引業者営業保証金規則 332M50004010001 ／ 宅地建物取引業保証協会弁済業務保証金規則 348M50004010002

条を指定したときは、長い表を 400 字で切る。full は切らずに出し、別表・別記も出す（様式の図は文字にならない）。

取得した法令は node_modules/.cache/law/ に 1 日だけ保存する（取り直すときは --refresh）。
法令ID の代わりに、保存済みの JSON ファイルのパスを渡してもよい。
"""
import os, signal, subprocess, time
import json, sys

FULL = False  # full のとき True。表を途中で切らない

def table_text(node):
    t = text_of(node)
    return t if FULL else t[:400]

def text_of(node):
    if isinstance(node, str):
        return node
    if isinstance(node, dict):
        tag = node.get('tag')
        if tag in ('Rt',):  # ルビの読みは捨てる
            return ''
        body = ''.join(text_of(c) for c in node.get('children', []))
        return body + ('　' if tag == 'Column' else '')
    if isinstance(node, list):
        return ''.join(text_of(c) for c in node)
    return ''

def walk(node, out, in_suppl=False):
    if not isinstance(node, dict):
        return
    tag = node.get('tag')
    if tag == 'SupplProvision':
        return  # 附則は対象外
    if tag == 'Article':
        out.append(node)
        return
    for c in node.get('children', []):
        walk(c, out)

KANSUJI = '〇一二三四五六七八九'
def render(node, depth=0):
    """Article 以下を、項・号の番号つきの行にする"""
    lines = []
    tag = node.get('tag')
    kids = [c for c in node.get('children', []) if isinstance(c, dict)]
    if tag == 'Article':
        cap = ''.join(text_of(c) for c in kids if c.get('tag') == 'ArticleCaption')
        title = ''.join(text_of(c) for c in kids if c.get('tag') == 'ArticleTitle')
        lines.append(f'■ {title} {cap}'.strip())
        for c in kids:
            if c.get('tag') == 'Paragraph':
                lines += render(c, 0)
        return lines
    if tag == 'Paragraph':
        num = ''.join(text_of(c) for c in kids if c.get('tag') == 'ParagraphNum') or '１'
        sent = ''.join(text_of(c) for c in kids if c.get('tag') == 'ParagraphSentence')
        lines.append(f'  [{num}項] {sent}' if num != '１' or True else sent)
        for c in kids:
            if c.get('tag') in ('Item',):
                lines += render(c, 1)
            if c.get('tag') in ('TableStruct', 'List'):
                lines.append('    （表・列記）' + table_text(c))
        return lines
    if tag in ('Item', 'Subitem1', 'Subitem2', 'Subitem3'):
        t = [c for c in kids if c.get('tag', '').endswith('Title')]
        s = [c for c in kids if c.get('tag', '').endswith('Sentence')]
        lines.append('    ' + '  ' * depth + f'{text_of(t)}　{text_of(s)}')
        for c in kids:
            if c.get('tag', '').startswith('Subitem') and not c.get('tag', '').endswith(('Title', 'Sentence')):
                lines += render(c, depth + 1)
            if c.get('tag') in ('TableStruct', 'List'):  # 号の中の表
                lines.append('      ' + '  ' * depth + '（表・列記）' + table_text(c))
        return lines
    return lines

def appendices(node, out):
    """別表・別記など（本則の外にあるもの）を集める。附則は対象外"""
    if not isinstance(node, dict):
        return
    tag = node.get('tag') or ''
    if tag == 'SupplProvision':
        return
    if tag.startswith('Appdx'):
        out.append(node)
        return
    for c in node.get('children', []):
        appendices(c, out)

def load(arg, refresh):
    if os.path.exists(arg):
        return json.load(open(arg, encoding='utf8'))
    cache_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'node_modules', '.cache', 'law')
    os.makedirs(cache_dir, exist_ok=True)
    path = os.path.join(cache_dir, arg + '.json')
    fresh = os.path.exists(path) and time.time() - os.path.getmtime(path) < 86400
    if refresh or not fresh:
        url = f'https://laws.e-gov.go.jp/api/2/law_data/{arg}?response_format=json'
        # curl は、環境のプロキシと証明書の設定をそのまま使える
        r = subprocess.run(['curl', '-sS', '-f', '-m', '60', '-o', path + '.tmp', url])
        if r.returncode != 0:
            sys.exit(f'取得できませんでした: {url}')
        os.replace(path + '.tmp', path)
    return json.load(open(path, encoding='utf8'))


def main():
    global FULL
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # head や grep -q が先に終わっても、黙って終わる
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 2:
        sys.exit(__doc__)
    d = load(args[0], '--refresh' in sys.argv)
    want = args[1]
    arts = []
    walk(d['law_full_text'], arts)
    title = d['revision_info'].get('law_title')
    if want == 'all':
        for a in arts:
            kids = [c for c in a.get('children', []) if isinstance(c, dict)]
            print(a.get('attr', {}).get('Num'), ''.join(text_of(c) for c in kids if c.get('tag') in ('ArticleTitle', 'ArticleCaption')))
        return
    by = {a.get('attr', {}).get('Num'): a for a in arts}
    head = f'【{title}】（{d["law_info"].get("law_num")}。e-Gov 法令検索。{d["revision_info"].get("amendment_enforcement_date")} 施行の改正まで反映）'
    if want == 'full':
        FULL = True
        print(head)
        for a in arts:
            print('\n'.join(render(a)))
            print()
        extra = []
        appendices(d['law_full_text'], extra)
        for a in extra:
            print('■ （別表・別記）' + text_of(a))
            print()
        return
    print(head)
    missing = False
    for n in want.split(','):
        a = by.get(n)
        if not a:
            print(f'!! 条 {n} が見つかりません（all で一覧を確かめる）')
            missing = True
            continue
        print('\n'.join(render(a)))
        print()
    if missing:
        sys.exit(1)


if __name__ == '__main__':
    main()
