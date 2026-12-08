/**
 * 暗記カードの検査: すべての単元にカードがあり、公式の出題範囲表の全用語がどこかのカードにあること
 * （出題範囲表との対応は、scope.json を持つ資格だけで確かめる）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentDir, loadBundle, qualificationIds } from '../scripts/lib/load-content.ts';
import type { CardDeck, Curriculum } from '../src/content/types.ts';
import type { ScopeData } from '../src/content/scope.ts';
import { inPreparation } from '../src/content/validate.ts';

function scopeOf(id: string): ScopeData | undefined {
  const path = join(contentDir(id), 'scope.json');
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as ScopeData) : undefined;
}

describe('出題範囲表との対応を持つ資格', () => {
  it('統計検定には scope.json がある', () => {
    expect(scopeOf('toukei')).toBeDefined();
  });
});

describe.each(qualificationIds())('暗記カード（content/%s）', (id) => {
  const bundle = loadBundle(id);
  const curriculum = bundle.curriculum as Curriculum;
  const decks = (bundle.cards ?? {}) as Record<string, CardDeck>;
  const scope = scopeOf(id);
  /** 教材を作っている途中の資格（status が draft・hidden）では、カードがそろっているかは見ない */
  const preparing = inPreparation(bundle.qualification);

  it('カードは、カリキュラムにある単元のものだけ', () => {
    const unitIds = new Set(curriculum.units.map((u) => u.id));
    expect(Object.keys(decks).filter((d) => !unitIds.has(d))).toEqual([]);
  });
  it.skipIf(preparing)('すべての単元にカードがある', () => {
    expect(curriculum.units.filter((u) => !decks[u.id]).map((u) => u.id)).toEqual([]);
  });
  it.skipIf(!scope)('出題範囲表の全用語が、対応する単元のどこかのカードにある', () => {
    const missing: string[] = [];
    for (const g of scope!.grades) {
      for (const r of g.rows) {
        const text = r.units.flatMap((u) => decks[u]?.cards ?? []).map((c) => `${c.front}\n${c.back}`);
        for (const t of r.terms) {
          const res = t.patterns.map((p) => new RegExp(p));
          const ok = t.each ? res.every((re) => text.some((x) => re.test(x))) : text.some((x) => res.every((re) => re.test(x)));
          if (!ok) missing.push(`${g.grade}級 ${r.major}${r.minor ? `／${r.minor}` : ''}：${t.label}  [${r.units.join(', ')}]`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
