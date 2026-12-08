import { describe, expect, it } from 'vitest';
import { loadBundle, loadCurriculum, qualificationIds } from '../scripts/lib/load-content.ts';
import type { Curriculum, QualificationManifest, ResourceCatalog, UnitContent } from '../src/content/types.ts';
import { examMinFor, inPreparation, resolveRules, validateAll, validateUniqueUnitIds, type Issue } from '../src/content/validate.ts';
import { buildCourse, emptyProgress, gradeUnits, isSupportUnit, routeUnits } from '../src/engine/model.ts';
import { blueprintFor, planToday } from '../src/engine/planner.ts';
import { updateSettings } from '../src/engine/progress.ts';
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
  const manifest = bundle.qualification as QualificationManifest;
  /**
   * 教材を作っている途中の資格（status が draft・hidden）。教材の無い単元があってよいので、
   * 「すべての単元に教材がある」「模試を組める」は求めず、教材のある分だけを確かめる。
   */
  const preparing = inPreparation(manifest);

  describe('整合性', () => {
    it('JSON として読める', () => {
      expect(loadIssues).toEqual([]);
    });
    it('検証エラーがない', () => {
      const errors = validateAll(bundle).filter((i) => i.level === 'error');
      expect(errors.map((e) => `${e.where}: ${e.message}`)).toEqual([]);
    });
    it('受験ガイド（exam-guide.json）がある', () => {
      expect(bundle.examGuide).toBeDefined();
    });
    it('教材が 1 単元も無い資格は、公開前（status: hidden）にしてある', () => {
      if (Object.keys(bundle.units).length === 0) expect(manifest.status).toBe('hidden');
    });
  });

  describe('カリキュラムの組み立て', () => {
    const curriculum = bundle.curriculum as Curriculum;
    const support = new Set(curriculum.stages.filter((s) => s.support).map((s) => s.id));

    it('どのステージにも単元があり、どの目標にも、そこまでの単元と模試がある', () => {
      for (const s of curriculum.stages) expect(curriculum.units.some((u) => u.stageId === s.id), s.id).toBe(true);
      for (const g of manifest.goals) {
        expect(curriculum.units.some((u) => u.grade >= g.grade && !support.has(u.stageId)), g.label).toBe(true);
        expect(curriculum.mocks.filter((m) => m.grade === g.grade).length, g.label).toBe(1);
      }
    });
    it('どの分野にも単元がある', () => {
      for (const d of curriculum.domains) expect(curriculum.units.some((u) => u.domain === d.id), d.id).toBe(true);
    });
    it('模試の配分は、単元ごとの模試専用問題の最低数がそろえば、まかなえる', () => {
      // 教材を作り終えてから「模試の問題が足りない」と分かることがないように、配分と単元の数のつり合いを先に確かめる
      const rules = resolveRules(manifest.rules);
      for (const m of curriculum.mocks) {
        for (const [domain, need] of Object.entries(m.domains)) {
          const units = curriculum.units.filter((u) => u.domain === domain && u.grade >= m.grade && !support.has(u.stageId));
          const least = units.reduce((n, u) => n + examMinFor(rules, u.grade), 0);
          expect(least, `grade ${m.grade} ${domain}`).toBeGreaterThanOrEqual(need);
        }
      }
    });
  });

  describe('実際の教材でエンジンが組める', () => {
    const course = buildCourse(bundle.curriculum as Curriculum, Object.values(bundle.units) as UnitContent[], bundle.resources as ResourceCatalog);
    const fresh = emptyProgress('2026-01-01', manifest.defaultGoal);

    it('教材のあるすべての単元で、確認テストと定着チェックに別々の問題を出せる（公開している資格では、すべての単元に教材がある）', () => {
      for (const unit of course.curriculum.units) {
        if (!course.content.has(unit.id)) {
          expect(preparing, `${unit.id} の教材が無い`).toBe(true);
          continue;
        }
        const check = pickCheckQuestions(course, fresh, unit.id, seededRng(1));
        expect(check.length, unit.id).toBe(5);
        if (isSupportUnit(course, unit)) continue;
        const p = { ...fresh, units: { [unit.id]: { status: 'passed' as const, attempts: 1, visited: [], lastCheck: { date: '2026-01-01', correct: 5, total: 5, questionIds: check.map((q) => q.id) } } } };
        const confirm = pickConfirmQuestions(course, p, unit.id, seededRng(2));
        expect(confirm.length, unit.id).toBe(3);
        expect(confirm.some((q) => check.includes(q)), unit.id).toBe(false);
      }
    });

    it('模試を、初回は模試専用の初見問題だけで組める（公開している資格では、すべての模試を組める）', () => {
      for (const bp of course.curriculum.mocks) {
        const available = mockAvailable(course, bp);
        if (!preparing) expect(available, `grade ${bp.grade}`).toBe(true);
        // 問題がそろっていない模試は、画面でも出さない
        if (!available) continue;
        const paper = buildMock(course, fresh, bp, seededRng(3));
        expect(paper.questionIds.length).toBe(bp.questions);
        expect(new Set(paper.questionIds).size).toBe(bp.questions);
        expect(paper.unseenIds.length).toBe(bp.questions);
        for (const qid of paper.questionIds) {
          expect(course.questions.get(qid)!.question.pool, qid).toBe('exam');
        }
      }
    });

    it('学習を始めた人の最初の一歩は、教材のある最初の単元になる（教材がまだ無ければ「準備中」）', () => {
      const p = updateSettings(fresh, { onboarded: true });
      const steps = planToday(course, p, '2026-01-01', seededRng(4));
      const route = routeUnits(course, manifest.defaultGoal);
      const first = route.find((u) => course.content.has(u.id));
      if (first) expect(steps[0]).toEqual({ kind: 'unit', unitId: first.id, phase: 'start' });
      else expect(steps).toEqual([{ kind: 'rest', unready: route.length }]);
      // 教材の無い単元と、組めない模試へは案内しない
      for (const s of steps) {
        if (s.kind === 'unit') expect(course.content.has(s.unitId), s.unitId).toBe(true);
        if (s.kind === 'mock') expect(mockAvailable(course, blueprintFor(course, s.grade)!), `grade ${s.grade}`).toBe(true);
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

/* ---------- 宅建（content/takken）だけに当てはまること ---------- */

describe('content/takken（宅地建物取引士）', () => {
  const bundle = loadBundle('takken');
  const manifest = bundle.qualification as QualificationManifest;
  const curriculum = bundle.curriculum as Curriculum;

  it('目標は「宅建試験」の 1 つだけで、単元・ステージ・模試はすべてその級（grade 1）', () => {
    expect(manifest.goals).toEqual([{ grade: 1, label: '宅建試験' }]);
    expect(manifest.defaultGoal).toBe(1);
    expect(new Set([...curriculum.stages, ...curriculum.units, ...curriculum.mocks].map((x) => x.grade))).toEqual(new Set([1]));
  });

  it('分野は本試験で出題される順に、ステージは学ぶ順に並べる', () => {
    expect(curriculum.domains.map((d) => [d.id, d.title])).toEqual([
      ['kenri', '権利関係'],
      ['seigen', '法令上の制限'],
      ['zei', '税・価格'],
      ['gyoho', '宅建業法'],
      ['menjo', '免除科目'],
    ]);
    expect(curriculum.stages.map((s) => s.title)).toEqual(['宅建業法', '権利関係', '法令上の制限', '税・価格', '免除科目']);
    expect(curriculum.stages.some((s) => s.support)).toBe(false);
  });

  it('単元の id は分野の id で始まり、ステージと分野が 1 対 1 に対応する', () => {
    const titleOf = new Map(curriculum.domains.map((d) => [d.id, d.title]));
    for (const u of curriculum.units) {
      expect(u.id.startsWith(`${u.domain}-`), u.id).toBe(true);
      expect(curriculum.stages.find((s) => s.id === u.stageId)!.title, u.id).toBe(titleOf.get(u.domain));
    }
  });

  it('模試は 50問・120分で、分野ごとの問題数は本試験と同じ。合格の目安は、過去の合格基準の幅で示す', () => {
    expect(curriculum.mocks).toEqual([
      {
        grade: 1,
        label: '宅建試験',
        questions: 50,
        minutes: 120,
        passLine: 70,
        safeLine: 76,
        passRange: { min: 33, max: 38 },
        passNote: '合格基準は年ごとに決まります（過去10年は50問中33〜38点）。',
        order: 'domain',
        domains: { kenri: 14, seigen: 8, zei: 3, gyoho: 20, menjo: 5 },
      },
    ]);
    // 分野の並び（出題順）と、配分の並びをそろえておく（模試は、配分の並びの順に出題する）
    expect(Object.keys(curriculum.mocks[0]!.domains)).toEqual(curriculum.domains.map((d) => d.id));
  });

  it('教材が基づく法令の基準日を持つ', () => {
    expect(manifest.lawAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
