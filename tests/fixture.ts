import type { Curriculum, ExamGuide, Question, UnitContent } from '../src/content/types.ts';
import { buildCourse, type Course } from '../src/engine/model.ts';
import { choicesFrom, int } from '../src/generators/kit.ts';
import type { QuestionGenerator } from '../src/generators/types.ts';
import type { QualificationMeta } from '../src/qualifications.ts';

function questions(unitId: string, grade: number, practice: number, exam: number): Question[] {
  return Array.from({ length: practice + exam }, (_, i) => ({
    id: `${unitId}-q${String(i + 1).padStart(2, '0')}`,
    grade,
    difficulty: i < 2 ? 1 : i === practice - 1 ? 3 : 2,
    pool: i < practice ? 'practice' : 'exam',
    skill: 'skill',
    stem: `${unitId} ${i}`,
    choices: ['a', 'b', 'c', 'd'],
    answer: i % 4,
    explanation: 'explanation',
    choiceNotes: ['a', 'b', 'c', 'd'],
  })) as Question[];
}

const lesson = {
  intro: 'intro',
  points: [{ title: 't', body: 'b' }],
  example: { problem: 'p', steps: ['s1', 's2'], answer: 'a' },
  pitfalls: ['p'],
  examTips: ['t'],
};

/** 足し算の類題（a1-q03 の代わりに出す） */
export const addGen: QuestionGenerator = {
  id: 'a1-add',
  unitId: 'a1',
  skill: '足し算',
  grade: 4,
  difficulty: 1,
  replaces: ['a1-q03'],
  build(rng) {
    const x = int(rng, 1, 50);
    const y = int(rng, 1, 50);
    return {
      stem: `${x}+${y} は？`,
      ...choicesFrom(
        { value: x + y, label: String(x + y), note: '正しい。' },
        [
          { value: x - y, label: String(x - y), note: '引いた。' },
          { value: x * y, label: String(x * y), note: '掛けた。' },
          { value: x + y + 1, label: String(x + y + 1), note: '1 多い。' },
          { value: x + y - 1, label: String(x + y - 1), note: '1 少ない。' },
        ],
        { rng },
      ),
      explanation: `${x}+${y}=${x + y} である。説明文を十分な長さにする。`,
    };
  },
};

/** 補習 1・4級 2・3級 2 の小さなコース（withGenerators で a1 に類題を付ける。missing に書いた単元は、教材がまだ無いものとして作る） */
export function fixtureCourse(opts: { withGenerators?: boolean; missing?: string[] } = {}): Course {
  const deck = (unitId: string, n: number) => ({ unitId, cards: Array.from({ length: n }, (_, i) => ({ id: `${unitId}-c${String(i + 1).padStart(2, '0')}`, kind: 'term' as const, front: `${unitId} ${i}`, back: 'back' })) });
  const curriculum: Curriculum = {
    domains: [
      { id: 'math', title: '数学' },
      { id: 'summary', title: '要約' },
      { id: 'probability', title: '確率' },
      { id: 'inference', title: '推測' },
    ],
    stages: [
      { id: 's0', title: '補習', description: 'd', grade: 4, support: true },
      { id: 's1', title: '入門', description: 'd', grade: 4 },
      { id: 's2', title: '発展', description: 'd', grade: 3 },
    ],
    units: [
      { id: 'm1', stageId: 's0', title: '割合', grade: 4, domain: 'math', prerequisites: [], goals: ['g'], minutes: 10, official: 'o' },
      { id: 'a1', stageId: 's1', title: '代表値', grade: 4, domain: 'summary', prerequisites: [], refreshers: ['m1'], goals: ['g'], minutes: 30, official: 'o' },
      { id: 'a2', stageId: 's1', title: '確率', grade: 4, domain: 'probability', prerequisites: ['a1'], goals: ['g'], minutes: 30, official: 'o' },
      { id: 'b1', stageId: 's2', title: '分散', grade: 3, domain: 'summary', prerequisites: ['a1'], goals: ['g'], minutes: 40, official: 'o' },
      { id: 'b2', stageId: 's2', title: '推定', grade: 3, domain: 'inference', prerequisites: ['b1'], goals: ['g'], minutes: 40, official: 'o' },
    ],
    mocks: [
      { grade: 4, questions: 6, minutes: 12, passLine: 60, safeLine: 80, domains: { summary: 3, probability: 3 } },
      { grade: 3, questions: 8, minutes: 16, passLine: 65, safeLine: 80, domains: { summary: 4, probability: 2, inference: 2 } },
    ],
  };
  const contents: UnitContent[] = [
    { unitId: 'm1', lesson, questions: questions('m1', 4, 6, 0) },
    { unitId: 'a1', lesson, questions: questions('a1', 4, 8, 5) },
    { unitId: 'a2', lesson, questions: questions('a2', 4, 8, 5) },
    { unitId: 'b1', lesson, questions: questions('b1', 3, 8, 4) },
    { unitId: 'b2', lesson, questions: questions('b2', 3, 8, 4) },
  ];
  const ready = contents.filter((c) => !(opts.missing ?? []).includes(c.unitId));
  return buildCourse(curriculum, ready, { providers: [], links: [] }, opts.withGenerators ? [addGen] : [], [deck('a1', 6), deck('a2', 6), deck('b1', 12)]);
}

/**
 * 級が 1 つだけの小さなコース（宅建のような資格）。補習なし・模試は 1 つ。
 * 学習順は「宅建業法（g1, g2）→ 権利関係（k1）」、模試の出題順は「権利関係 → 宅建業法」（order: 'domain'）。
 * missing に書いた単元は、教材がまだ無いものとして作る。
 */
export function oneGradeCourse(opts: { missing?: string[] } = {}): Course {
  const curriculum: Curriculum = {
    domains: [
      { id: 'kenri', title: '権利関係' },
      { id: 'gyoho', title: '宅建業法' },
    ],
    stages: [
      { id: 't1', title: '宅建業法', description: 'd', grade: 1 },
      { id: 't2', title: '権利関係', description: 'd', grade: 1 },
    ],
    units: [
      { id: 'g1', stageId: 't1', title: '免許', grade: 1, domain: 'gyoho', prerequisites: [], goals: ['g'], minutes: 30, official: 'o' },
      { id: 'g2', stageId: 't1', title: '重要事項の説明', grade: 1, domain: 'gyoho', prerequisites: ['g1'], goals: ['g'], minutes: 30, official: 'o' },
      { id: 'k1', stageId: 't2', title: '代理', grade: 1, domain: 'kenri', prerequisites: [], goals: ['g'], minutes: 30, official: 'o' },
    ],
    mocks: [
      {
        grade: 1,
        label: '宅建試験',
        questions: 6,
        minutes: 12,
        passLine: 70,
        safeLine: 76,
        passRange: { min: 4, max: 5 },
        passNote: '合格基準は年ごとに決まります。',
        order: 'domain',
        domains: { kenri: 2, gyoho: 4 },
      },
    ],
  };
  const contents: UnitContent[] = ['g1', 'g2', 'k1']
    .filter((id) => !(opts.missing ?? []).includes(id))
    .map((id) => ({ unitId: id, lesson, questions: questions(id, 1, 8, 3) }));
  return buildCourse(curriculum, contents, { providers: [], links: [] });
}

/** 中身のない受験ガイド（テスト用の教材一式に入れる） */
export const emptyExamGuide: ExamGuide = { checkedOn: '2026-12-08', basis: 'b', summary: 's', exams: [], links: [], books: [] };

/**
 * 級が 1 つだけの、テスト用の資格（目標は grade 1 だけ。保存場所もテスト用）。load は oneGradeCourse の教材を返す。
 * 資格の一覧（src/qualifications.ts）には載せていないので、使うテストが自分で一覧に足すか、一覧を引数で渡す。
 */
export function oneGradeMeta(overrides: Partial<QualificationMeta> = {}): QualificationMeta {
  const meta: QualificationMeta = {
    id: 'takken',
    name: 'テスト用の資格',
    shortName: 'テスト',
    appName: 'テストみちしるべ',
    tagline: 'テスト用の資格の独学ナビ',
    status: 'ready',
    goals: [{ grade: 1, label: '本試験' }],
    defaultGoal: 1,
    disclaimer: 'テスト用です。',
    texts: { examDateNote: 'n', unofficialNote: 'n', verifyNote: 'v', mockTips: [], guideTips: [], curriculumBasis: 'c', makingNote: 'm', reviewer: 'r', reference: 'f', aboutNotes: [], externalLabel: '問題集', trademark: 't' },
    storageKey: 'toukei-michishirube.progress.v1.fixture',
    load: async () => ({ meta, course: oneGradeCourse(), examGuide: emptyExamGuide, blindVerified: {} }),
    ...overrides,
  };
  return meta;
}
