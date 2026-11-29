/**
 * 公式の出題範囲表との対応の検査。
 * 出題範囲表のすべての用語について、対応する単元の要点か問題のどこかで扱っていることを確かめる。
 * 一覧を見るには: npx vitest run tests/scope.test.ts --reporter=verbose
 */
import { describe, expect, it } from 'vitest';
import scopeJson from '../content/scope.json';
import { course } from '../src/content/index.ts';
import { coverageLevel, termCoverage, type ScopeData } from '../src/content/scope.ts';

const scope = scopeJson as ScopeData;

describe('出題範囲表との対応', () => {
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
