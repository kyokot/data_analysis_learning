/**
 * 検証（src/content/validate.ts）の決まりのテスト。
 * 実際の統計検定の教材（検証エラー 0 件）を少しだけ書き換えて、決まりが働くことを確かめる。
 */
import { describe, expect, it } from 'vitest';
import { loadBundle } from '../scripts/lib/load-content.ts';
import type { CardDeck, Curriculum, ExamGuide, QualificationManifest, UnitContent } from '../src/content/types.ts';
import { DEFAULT_RULES, examMinFor, resolveRules, validateAll, validateExamGuide, validateQualification, validateUniqueUnitIds, type ContentBundle } from '../src/content/validate.ts';

const original = loadBundle('toukei');

/** 教材の写しを書き換えて検証し、エラーの文を返す */
function errorsAfter(change: (b: { qualification: QualificationManifest; curriculum: Curriculum; units: Record<string, UnitContent>; bundle: ContentBundle }) => void, opts: { only?: string[] } = {}): string[] {
  const bundle = structuredClone(original);
  change({ qualification: bundle.qualification as QualificationManifest, curriculum: bundle.curriculum as Curriculum, units: bundle.units as Record<string, UnitContent>, bundle });
  return validateAll(bundle, opts)
    .filter((i) => i.level === 'error')
    .map((i) => `${i.where}: ${i.message}`);
}

const supportUnit = (c: Curriculum) => c.units.find((u) => c.stages.find((s) => s.id === u.stageId)?.support)!;
const unitOfGrade = (c: Curriculum, grade: number) => c.units.find((u) => u.grade === grade && !c.stages.find((s) => s.id === u.stageId)?.support)!;

describe('資格の設定（qualification.json）', () => {
  it('そのままならエラーがない', () => {
    expect(errorsAfter(() => {})).toEqual([]);
  });
  it('無い・壊れているとエラーになる', () => {
    expect(errorsAfter(({ bundle }) => { bundle.qualification = null; }).some((e) => e.startsWith('qualification.json'))).toBe(true);
    expect(errorsAfter(({ qualification }) => { (qualification as unknown as Record<string, unknown>).extra = 1; }).some((e) => e.startsWith('qualification.json'))).toBe(true);
    expect(errorsAfter(({ qualification }) => { (qualification as unknown as Record<string, unknown>).status = 'open'; }).some((e) => e.startsWith('qualification.json › status'))).toBe(true);
  });
  it('フォルダ名と id、目標の級の食い違いを見つける', () => {
    const m = structuredClone(original.qualification) as QualificationManifest;
    expect(validateQualification(m, 'toukei').issues).toEqual([]);
    expect(validateQualification(m, 'takken').issues.map((i) => i.where)).toEqual(['qualification.json › id']);
    expect(validateQualification({ ...m, defaultGoal: 2 }).issues.map((i) => i.where)).toEqual(['qualification.json › defaultGoal']);
    expect(validateQualification({ ...m, goals: [...m.goals, { grade: 3, label: '3級（別）' }] }).issues.map((i) => i.where)).toEqual(['qualification.json › goals']);
    expect(validateQualification({ ...m, status: 'draft', draftNote: '問題を順に追加しています。' }).issues).toEqual([]);
    expect(validateQualification({ ...m, rules: { examMin: { '2': 4 } } }).issues.map((i) => i.where)).toEqual(['qualification.json › rules.examMin']);
  });
  it('goals に無い級を、カリキュラムや問題で使うとエラーになる', () => {
    const errors = errorsAfter(({ qualification }) => {
      qualification.goals = qualification.goals.filter((g) => g.grade === 3);
    });
    expect(errors.some((e) => e.startsWith('curriculum.json') && e.includes('goals に無い grade です: 4'))).toBe(true);
    expect(errors.some((e) => e.startsWith('units/') && e.includes('goals に無い grade です: 4'))).toBe(true);
  });
});

describe('教材の量の決まり（rules）', () => {
  it('既定値と、資格ごとの上書き', () => {
    expect(resolveRules()).toEqual(DEFAULT_RULES);
    const toukei = resolveRules((original.qualification as QualificationManifest).rules);
    // 統計検定: 4級の単元は模試専用 5 問、3級の単元は 4 問（これまで検証に直接書いてあった数）
    expect([examMinFor(toukei, 4), examMinFor(toukei, 3)]).toEqual([5, 4]);
    expect(toukei).toMatchObject({ practiceMin: 8, supportPracticeMin: 6, cardMin: 6, cardMax: 24 });
    expect(examMinFor(resolveRules({ examMin: 3 }), 1)).toBe(3);
    expect(examMinFor(resolveRules({ examMin: { '4': 5 } }), 1)).toBe(4);
  });
  it('統計検定の 4級の単元は、模試専用が 5 問に足りないとエラーになる（3級の単元は 4 問でよい）', () => {
    const c = original.curriculum as Curriculum;
    const trim = (unitId: string, keepExam: number) =>
      errorsAfter(
        ({ units }) => {
          const u = units[unitId]!;
          const exam = u.questions.filter((q) => q.pool === 'exam').slice(0, keepExam);
          u.questions = [...u.questions.filter((q) => q.pool === 'practice'), ...exam].map((q, i) => ({ ...q, id: `${unitId}-q${String(i + 1).padStart(2, '0')}` }));
        },
        { only: [unitId] },
      );
    const g4 = unitOfGrade(c, 4).id;
    const g3 = unitOfGrade(c, 3).id;
    expect(trim(g4, 5).filter((e) => e.includes('exam（模試専用）'))).toEqual([]);
    expect(trim(g4, 4).filter((e) => e.includes('exam（模試専用）'))).toEqual([`units/${g4}.json › questions: exam（模試専用）の問題が 5 問以上必要です（現在 4）`]);
    expect(trim(g3, 4).filter((e) => e.includes('exam（模試専用）'))).toEqual([]);
    expect(trim(g3, 3).filter((e) => e.includes('exam（模試専用）'))).toEqual([`units/${g3}.json › questions: exam（模試専用）の問題が 4 問以上必要です（現在 3）`]);
  });
  it('rules を変えると、必要な数も変わる', () => {
    const errors = errorsAfter(({ qualification }) => {
      qualification.rules = { examMin: 99, cardMax: 5 };
    });
    expect(errors.some((e) => e.includes('exam（模試専用）の問題が 99 問以上必要です'))).toBe(true);
    expect(errors.some((e) => e.includes('カードは 5 枚以下にしてください'))).toBe(true);
  });
});

describe('級と分野', () => {
  it('単元の級より下の級の問題は置けない・模試専用の問題は単元と同じ級にする', () => {
    const c = original.curriculum as Curriculum;
    const g3 = unitOfGrade(c, 3).id;
    const g4 = unitOfGrade(c, 4).id;
    const lower = errorsAfter(({ units }) => { units[g3]!.questions[0]!.grade = 4; }, { only: [g3] });
    expect(lower).toEqual([`units/${g3}.json › ${g3}-q01: 3級の単元に 4級の問題は置けません（grade は数字が小さいほど上の級）`]);
    const exam = errorsAfter(({ units }) => { units[g4]!.questions.find((q) => q.pool === 'exam')!.grade = 3; }, { only: [g4] });
    expect(exam).toHaveLength(1);
    expect(exam[0]).toContain('4級の単元の模試用問題は grade: 4 にしてください');
    // 練習用の問題は、上の級だけの問題（grade が小さい）でもよい
    expect(errorsAfter(({ units }) => { units[g4]!.questions.find((q) => q.pool === 'practice')!.grade = 3; }, { only: [g4] })).toEqual([]);
  });
  it('分野の id は自由に決められる（数学の補習も、分野の名前では判定しない）', () => {
    const errors = errorsAfter(({ curriculum }) => {
      for (const d of curriculum.domains) if (d.id === 'math') d.id = 'hoshu';
      for (const u of curriculum.units) if (u.domain === 'math') u.domain = 'hoshu';
    });
    expect(errors).toEqual([]);
    expect(errorsAfter(({ curriculum }) => { curriculum.domains[0]!.id = 'Bad_Id'; }).some((e) => e.startsWith('curriculum.json › domains'))).toBe(true);
  });
  it('模試の配分に、domains に無い分野は書けない', () => {
    const errors = errorsAfter(({ curriculum }) => {
      const m = curriculum.mocks[0]!;
      m.domains = { ...m.domains, nazo: 0 };
    });
    expect(errors).toEqual(['curriculum.json › mocks(4級): domains に無い分野: nazo']);
  });
  it('模試の合格点の幅（passRange）は、問題数の範囲に収める', () => {
    expect(errorsAfter(({ curriculum }) => { curriculum.mocks[0]!.passRange = { min: 18, max: 20 }; })).toEqual([]);
    expect(errorsAfter(({ curriculum }) => { curriculum.mocks[0]!.passRange = { min: 20, max: 18 }; })).toHaveLength(1);
    expect(errorsAfter(({ curriculum }) => { curriculum.mocks[0]!.passRange = { min: 18, max: 31 }; })).toHaveLength(1);
  });
});

describe('補習の単元（support: true のステージの単元）', () => {
  it('模試専用の問題は置けない', () => {
    const id = supportUnit(original.curriculum as Curriculum).id;
    const errors = errorsAfter(({ units }) => { units[id]!.questions[0]!.pool = 'exam'; }, { only: [id] });
    expect(errors.some((e) => e.includes('補習単元に模試用問題は置けません'))).toBe(true);
  });
  it('練習用が 6 問あればよく、模試専用の問題と主教材のリンクは要らない', () => {
    const id = supportUnit(original.curriculum as Curriculum).id;
    const u = (original.units as Record<string, UnitContent>)[id]!;
    expect(u.questions.every((q) => q.pool === 'practice')).toBe(true);
    const errors = errorsAfter(({ units }) => {
      units[id]!.questions = units[id]!.questions.slice(0, 5);
    }, { only: [id] });
    expect(errors.some((e) => e.includes('practice の問題が 6 問以上必要です（現在 5）'))).toBe(true);
  });
  it('補習かどうかは、分野ではなくステージで決まる', () => {
    // 補習の単元の分野を別の分野に変えても、補習のまま（模試専用の問題を求めない）
    const errors = errorsAfter(({ curriculum }) => {
      supportUnit(curriculum).domain = 'survey';
    });
    expect(errors).toEqual([]);
    // 逆に、ステージの support を外すと、ふつうの単元として問題数・前提の決まりがかかる
    const unsupported = errorsAfter(({ curriculum }) => {
      curriculum.stages.find((s) => s.support)!.support = false;
    });
    expect(unsupported.some((e) => e.includes('refreshers には、先に定義された補習単元'))).toBe(true);
    expect(unsupported.some((e) => e.includes('exam（模試専用）の問題が'))).toBe(true);
  });
  it('補習の単元は prerequisites ではなく refreshers に書く', () => {
    const errors = errorsAfter(({ curriculum }) => {
      const s = supportUnit(curriculum);
      const user = curriculum.units.find((u) => (u.refreshers ?? []).includes(s.id))!;
      user.prerequisites = [...user.prerequisites, s.id];
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('は prerequisites ではなく refreshers に書いてください');
  });
});

describe('根拠（法令名＋条など。書くのは、根拠を示す資格だけ）', () => {
  const id = unitOfGrade(original.curriculum as Curriculum, 3).id;
  it('問題の全体・選択肢ごと・カードに書ける', () => {
    const errors = errorsAfter(({ units, bundle }) => {
      const q = units[id]!.questions[0]!;
      q.basis = '宅建業法35条';
      q.choiceBasis = q.choices.map((_, i) => `宅建業法35条1項${i + 1}号`);
      const deck = Object.values(bundle.cards as Record<string, CardDeck>)[0]!;
      deck.cards[0]!.basis = '民法177条';
    });
    expect(errors).toEqual([]);
  });
  it('選択肢ごとの根拠は、選択肢と同じ数だけ書く', () => {
    const errors = errorsAfter(({ units }) => {
      const q = units[id]!.questions.find((x) => x.choices.length === 4)!;
      q.choiceBasis = [...q.choices, '余分'].map(() => '民法177条');
    }, { only: [id] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('choiceBasis は choices と同じ数だけ書いてください');
  });
  it('空の根拠は書けない', () => {
    expect(errorsAfter(({ units }) => { units[id]!.questions[0]!.basis = ''; }, { only: [id] })).toHaveLength(1);
  });
});

describe('要点に置く整理の表（lesson.points[].figure）', () => {
  const id = unitOfGrade(original.curriculum as Curriculum, 3).id;
  it('要点ごとに表を1つ置ける', () => {
    const errors = errorsAfter(({ units }) => {
      units[id]!.lesson.points[0]!.figure = { type: 'table', title: '比べる', columns: ['比べる点', 'A', 'B'], rows: [['期間', '3月', '5年']], headerColumn: true };
    }, { only: [id] });
    expect(errors).toEqual([]);
  });
  it('列の数が見出しと合わない表は、エラーになる', () => {
    const errors = errorsAfter(({ units }) => {
      units[id]!.lesson.points[0]!.figure = { type: 'table', columns: ['比べる点', 'A', 'B'], rows: [['期間', '3月']] };
    }, { only: [id] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('lesson.points[0].figure');
    expect(errors[0]).toContain('列数');
  });
});

describe('受験ガイド（exam-guide.json）', () => {
  const guide = original.examGuide as ExamGuide;
  /** 受験ガイドの写しを書き換えて検証し、エラーの場所を返す */
  const wheres = (change: (g: ExamGuide) => void): string[] => {
    const g = structuredClone(guide);
    change(g);
    return validateExamGuide(g).map((i) => i.where);
  };
  it('そのままならエラーがない（試験ごとの表は、見出しと行をそのまま画面に出す形）', () => {
    expect(validateExamGuide(guide)).toEqual([]);
    expect(guide.exams.map((e) => e.title)).toEqual(['統計検定4級', '統計検定3級']);
    for (const e of guide.exams) expect(e.rows.map((r) => r.label)).toEqual(['レベル', '形式', '問題数', '試験時間', '合格基準', '受験料', '持ち物', '結果', '出題範囲']);
  });
  it('表・リンクの形が崩れているとエラーになる', () => {
    expect(wheres((g) => { g.exams = []; })).toEqual(['exam-guide.json › exams']);
    expect(wheres((g) => { g.exams[0]!.rows = []; })).toEqual(['exam-guide.json › exams.0.rows']);
    expect(wheres((g) => { g.exams[0]!.rows[0]!.value = ''; })).toEqual(['exam-guide.json › exams.0.rows.0.value']);
    expect(wheres((g) => { g.links[0]!.url = 'http://example.com/'; })).toEqual(['exam-guide.json › links.0.url']);
    expect(wheres((g) => { delete (g as Partial<ExamGuide>).summary; })).toEqual(['exam-guide.json › summary']);
    // 資格を選べるようになる前の形（級ごとに決まった項目を持つ grades）は受け付けない
    expect(wheres((g) => { Object.assign(g, { grades: [{ grade: 4, level: 'x' }] }); })).toEqual(['exam-guide.json']);
    expect(validateExamGuide(null).length).toBeGreaterThan(0);
  });
  it('本の紹介と前置きは、無くてもよい', () => {
    expect(wheres((g) => { g.books = []; delete g.booksNote; })).toEqual([]);
  });
  it('教材全体の検証でも確かめる', () => {
    const errors = errorsAfter(({ bundle }) => { (bundle.examGuide as ExamGuide).exams = []; });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^exam-guide\.json › exams: /);
  });
});

describe('単元 id は資格をまたいで重ならない', () => {
  it('重なりを見つける', () => {
    const c = original.curriculum as Curriculum;
    const other = { ...structuredClone(c), units: [structuredClone(c.units[0]!)] };
    expect(validateUniqueUnitIds([{ id: 'toukei', curriculum: c }])).toEqual([]);
    const issues = validateUniqueUnitIds([{ id: 'toukei', curriculum: c }, { id: 'takken', curriculum: other }]);
    expect(issues).toEqual([{ level: 'error', where: `takken/curriculum.json › ${c.units[0]!.id}`, message: '単元 id がほかの資格（toukei）と重複しています' }]);
  });
});
