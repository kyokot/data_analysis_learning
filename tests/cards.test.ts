/**
 * 暗記カードの検査: すべての単元にカードがあり、公式の出題範囲表の全用語がどこかのカードにあること。
 */
import { describe, expect, it } from 'vitest';
import scopeJson from '../content/scope.json';
import { loadBundle } from '../scripts/lib/load-content.ts';
import type { CardDeck, Curriculum } from '../src/content/types.ts';
import type { ScopeData } from '../src/content/scope.ts';

const bundle = loadBundle();
const curriculum = bundle.curriculum as Curriculum;
const decks = (bundle.cards ?? {}) as Record<string, CardDeck>;
const scope = scopeJson as ScopeData;

describe('暗記カード', () => {
  it('すべての単元にカードがある', () => {
    expect(curriculum.units.filter((u) => !decks[u.id]).map((u) => u.id)).toEqual([]);
  });
  it('出題範囲表の全用語が、対応する単元のどこかのカードにある', () => {
    const missing: string[] = [];
    for (const g of scope.grades) {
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
