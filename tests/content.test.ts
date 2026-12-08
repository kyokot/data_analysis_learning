import { describe, expect, it } from 'vitest';
import { loadBundle, loadCurriculum, qualificationIds } from '../scripts/lib/load-content.ts';
import type { Curriculum, QualificationManifest, ResourceCatalog, UnitContent } from '../src/content/types.ts';
import { validateAll, validateUniqueUnitIds, type Issue } from '../src/content/validate.ts';
import { buildCourse, emptyProgress, gradeUnits, isSupportUnit } from '../src/engine/model.ts';
import { seededRng } from '../src/engine/rng.ts';
import { buildMock, mockAvailable, pickCheckQuestions, pickConfirmQuestions } from '../src/engine/select.ts';

function courseOf(id: string) {
  const bundle = loadBundle(id);
  return buildCourse(bundle.curriculum as Curriculum, Object.values(bundle.units) as UnitContent[], bundle.resources as ResourceCatalog);
}

/* ---------- どの資格にも当てはまること ---------- */

describe.each(qualificationIds())('content/%s', (id) => {
  const loadIssues: Issue[] = [];
  const bundle = loadBundle(id, loadIssues);

  describe('整合性', () => {
    it('JSON として読める', () => {
      expect(loadIssues).toEqual([]);
    });
    it('検証エラーがない', () => {
      const errors = validateAll(bundle).filter((i) => i.level === 'error');
      expect(errors.map((e) => `${e.where}: ${e.message}`)).toEqual([]);
    });
  });

  describe('実際の教材でエンジンが組める', () => {
    const course = buildCourse(bundle.curriculum as Curriculum, Object.values(bundle.units) as UnitContent[], bundle.resources as ResourceCatalog);
    const fresh = emptyProgress('2026-01-01', (bundle.qualification as QualificationManifest).defaultGoal);

    it('すべての単元で、確認テストと定着チェックに別々の問題を出せる', () => {
      for (const unit of course.curriculum.units) {
        const check = pickCheckQuestions(course, fresh, unit.id, seededRng(1));
        expect(check.length, unit.id).toBe(5);
        if (isSupportUnit(course, unit)) continue;
        const p = { ...fresh, units: { [unit.id]: { status: 'passed' as const, attempts: 1, visited: [], lastCheck: { date: '2026-01-01', correct: 5, total: 5, questionIds: check.map((q) => q.id) } } } };
        const confirm = pickConfirmQuestions(course, p, unit.id, seededRng(2));
        expect(confirm.length, unit.id).toBe(3);
        expect(confirm.some((q) => check.includes(q)), unit.id).toBe(false);
      }
    });

    it('すべての模試を、初回は模試専用の初見問題だけで組める', () => {
      for (const bp of course.curriculum.mocks) {
        expect(mockAvailable(course, bp), `grade ${bp.grade}`).toBe(true);
        const paper = buildMock(course, fresh, bp, seededRng(3));
        expect(paper.questionIds.length).toBe(bp.questions);
        expect(new Set(paper.questionIds).size).toBe(bp.questions);
        expect(paper.unseenIds.length).toBe(bp.questions);
        for (const qid of paper.questionIds) {
          expect(course.questions.get(qid)!.question.pool, qid).toBe('exam');
        }
      }
    });
  });
});

describe('資格をまたいだ整合性', () => {
  it('単元 id が、資格をまたいで重ならない', () => {
    const issues = validateUniqueUnitIds(qualificationIds().map((id) => ({ id, curriculum: loadCurriculum(id) })));
    expect(issues.map((e) => `${e.where}: ${e.message}`)).toEqual([]);
  });
});

/* ---------- 統計検定（content/toukei）だけに当てはまること ---------- */

describe('content/toukei（統計検定4級・3級）', () => {
  const course = courseOf('toukei');
  const fresh = emptyProgress('2026-01-01');

  it('4級と3級の模試がある', () => {
    expect(course.curriculum.mocks.map((m) => m.grade)).toEqual([4, 3]);
  });

  it('4級の模試は、4級の問題だけで組む', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    const paper = buildMock(course, fresh, bp, seededRng(3));
    expect(paper.questionIds.length).toBe(bp.questions);
    for (const qid of paper.questionIds) {
      expect(course.questions.get(qid)!.question.grade, qid).toBe(4);
    }
  });

  it('4級コースの単元すべてに主教材のリンクがある', () => {
    for (const unit of gradeUnits(course, 4)) {
      const primary = course.resources.links.filter((l) => l.role === 'primary' && l.unitIds.includes(unit.id));
      expect(primary.length, unit.id).toBeGreaterThan(0);
    }
  });
});
