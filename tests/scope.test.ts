/**
 * 公式の出題範囲表との対応の検査（出題範囲表との対応を持つ資格だけ。いまは統計検定）。
 * 出題範囲表のすべての用語について、対応する単元の要点か問題のどこかで扱っていることを確かめる。
 * 一覧を見るには: npx vitest run tests/scope.test.ts --reporter=verbose
 */
import { describe, expect, it } from 'vitest';
import { coverageLevel, termCoverage } from '../src/content/scope.ts';
import { QUALIFICATIONS } from '../src/qualifications.ts';

// アプリが読み込むのと同じ教材一式（類題ジェネレーターを含む）で確かめる
const packs = await Promise.all(QUALIFICATIONS.map((q) => q.load()));
const withScope = packs.filter((p) => p.scope);

describe('出題範囲表との対応を持つ資格', () => {
  it('統計検定には、出題範囲表との対応がある', () => {
    expect(withScope.map((p) => p.meta.id)).toContain('toukei');
  });
});

describe.each(withScope.map((p) => [p.meta.id, p] as const))('出題範囲表との対応（%s）', (_id, pack) => {
  const course = pack.course;
  const scope = pack.scope!;

  it('ページに出す説明（冒頭の説明・出どころ）があり、級はその資格の目標にあるもの', () => {
    for (const key of ['lead', 'leadNote', 'source'] as const) expect((scope[key] ?? '').trim().length, key).toBeGreaterThan(0);
    const grades = pack.meta.goals.map((g) => g.grade);
    for (const g of scope.grades) expect(grades, g.title).toContain(g.grade);
  });

  it('対応づけた単元が存在する', () => {
    for (const g of scope.grades) {
      for (const r of g.rows) {
        expect(r.units.length, `${g.grade}級 ${r.major} ${r.minor}`).toBeGreaterThan(0);
        for (const u of r.units) expect(course.units.has(u), `${g.grade}級 ${r.major}: ${u}`).toBe(true);
      }
    }
  });

  it('すべての用語を、要点か問題のどこかで扱っている', () => {
    const lines: string[] = [];
    const missing: string[] = [];
    const mentionOnly: string[] = [];
    for (const g of scope.grades) {
      lines.push(`\n## ${g.grade}級`);
      for (const r of g.rows) {
        for (const t of r.terms) {
          const c = termCoverage(course, r, t);
          const level = coverageLevel(c);
          const where = `${g.grade}級 ${r.major}${r.minor ? `／${r.minor}` : ''}：${t.label}`;
          if (level === 'none') missing.push(where);
          if (level === 'mention') mentionOnly.push(where);
          lines.push(
            `${level === 'practiced' ? '○' : level === 'mention' ? '△' : '×'} ${where}  目標${c.goals ? '○' : '－'} 要点${c.lesson ? '○' : '－'} 練習${c.practice} 模試${c.exam} 類題${c.generators}  [${r.units.join(', ')}]`,
          );
        }
      }
    }
    console.log(lines.join('\n'));
    if (mentionOnly.length) console.log(`\n要点・目標だけで、問題では扱っていない用語:\n${mentionOnly.join('\n')}`);
    expect(missing, 'どこでも扱っていない用語').toEqual([]);
  });
});
