import { describe, expect, it } from 'vitest';
import { loadBundle, qualificationIds } from '../scripts/lib/load-content.ts';
import type { Curriculum, Question, ResourceCatalog, UnitContent } from '../src/content/types.ts';
import { buildCourse, type Course } from '../src/engine/model.ts';
import { seededRng } from '../src/engine/rng.ts';
import { pickStatements, questionStatements, spreadStatements, statementCount, statementNote, statementPolarity, statementPrompt, unitStatements } from '../src/engine/statements.ts';

function q(over: Partial<Question> & { id: string }): Question {
  return {
    grade: 1,
    difficulty: 2,
    pool: 'practice',
    skill: 'skill',
    stem: '免許に関する次の記述のうち、宅地建物取引業法の規定によれば、**正しい**ものはどれか。',
    choices: ['記述アである。', '記述イである。', '記述ウである。', '記述エである。'],
    answer: 1,
    explanation: 'explanation',
    choiceNotes: ['アは違う。', '正しい。', 'ウは違う。', 'エは違う。'],
    ...over,
  };
}

/** 1 単元だけの小さなコース */
function courseOf(questions: Question[], unitId = 'u1'): Course {
  const curriculum: Curriculum = {
    domains: [{ id: 'd', title: '分野' }],
    stages: [{ id: 's', title: '段階', description: 'd', grade: 1 }],
    units: [{ id: unitId, stageId: 's', title: '単元', grade: 1, domain: 'd', prerequisites: [], goals: ['g'], minutes: 10, official: 'o' }],
    mocks: [],
  };
  const lesson = { intro: 'i', points: [{ title: 't', body: 'b' }], example: { problem: 'p', steps: ['s'], answer: 'a' }, pitfalls: ['p'], examTips: ['t'] };
  return buildCourse(curriculum, [{ unitId, lesson, questions } as UnitContent], { providers: [], links: [] } as unknown as ResourceCatalog);
}

describe('一問一答に使える問題の見分け', () => {
  it('「正しいものはどれか」は correct、「誤っているものはどれか」は incorrect', () => {
    expect(statementPolarity(q({ id: 'a' }))).toBe('correct');
    expect(statementPolarity(q({ id: 'b', stem: '次の記述のうち、民法の規定によれば、**誤っている**ものはどれか。' }))).toBe('incorrect');
  });
  it('「最も適当なものはどれか」は correct、「最も不適当なものはどれか」は incorrect（土地・建物の問題の問い方）', () => {
    expect(statementPolarity(q({ id: 'a', stem: '扇状地に関する次の記述のうち、最も**適当**なものはどれか。' }))).toBe('correct');
    expect(statementPolarity(q({ id: 'b', stem: '扇状地に関する次の記述のうち、最も**不適当**なものはどれか。' }))).toBe('incorrect');
    // 個数を問う形は使わない
    expect(statementPolarity(q({ id: 'c', stem: '次の記述ア〜エのうち、**適当**なものはいくつあるか。' }))).toBeNull();
  });
  it('問いのあとに「なお、…ものとする。」が続いても使える', () => {
    expect(statementPolarity(q({ id: 'a', stem: '次の記述のうち、**正しい**ものはどれか。なお、Bは宅地建物取引業者ではないものとする。' }))).toBe('correct');
  });
  it('個数を問う問題・組合せの問題は使わない', () => {
    expect(statementPolarity(q({ id: 'a', stem: '次の記述のうち、**正しい**ものはいくつあるか。' }))).toBeNull();
    expect(statementPolarity(q({ id: 'b', stem: '次の記述ア〜エのうち、**正しい**ものの組合せはどれか。' }))).toBeNull();
    expect(statementPolarity(q({ id: 'c', stem: '次のア〜エの組合せのうち、**正しい**ものはどれか。' }))).toBeNull();
  });
  it('選択肢が文になっていない問題（数や語句を選ぶ問題）は使わない', () => {
    expect(statementPolarity(q({ id: 'a', stem: '報酬の上限額として**正しい**ものはどれか。', choices: ['33万円', '66万円', '99万円', '132万円'] }))).toBeNull();
  });
  it('太字の問いが無い・2 つある問題は使わない', () => {
    expect(statementPolarity(q({ id: 'a', stem: '次の記述のうち、正しいものはどれか。' }))).toBeNull();
    expect(statementPolarity(q({ id: 'b', stem: '**正しい**ものはどれか。また、**誤っている**ものはどれか。' }))).toBeNull();
    // 「当たらないものはどれか」「必要があるものはどれか」などの形は、まだ使わない
    expect(statementPolarity(q({ id: 'c', stem: '宅地建物取引業に**当たらない**ものはどれか。' }))).toBeNull();
    expect(statementPolarity(q({ id: 'd', stem: '許可を受ける**必要がある**ものはどれか。' }))).toBeNull();
  });
});

describe('記述の正誤', () => {
  it('「正しいものはどれか」では、正答だけが正しい', () => {
    expect(questionStatements(q({ id: 'a', answer: 1 }), 'u1').map((s) => s.truth)).toEqual([false, true, false, false]);
  });
  it('「誤っているものはどれか」では、正答だけが誤り', () => {
    const s = questionStatements(q({ id: 'a', answer: 2, stem: '次の記述のうち、**誤っている**ものはどれか。' }), 'u1');
    expect(s.map((x) => x.truth)).toEqual([true, true, false, true]);
    expect(s.map((x) => x.key)).toEqual(['a#0', 'a#1', 'a#2', 'a#3']);
  });
  it('使えない問題からは、記述を作らない', () => {
    expect(questionStatements(q({ id: 'a', stem: '**正しい**ものはいくつあるか。' }), 'u1')).toEqual([]);
  });
  it('statementSkip に書いた選択肢は、記述にしない（添字と正誤は、もとのまま）', () => {
    const s = questionStatements(q({ id: 'a', answer: 1, statementSkip: [0, 3] }), 'u1');
    expect(s.map((x) => x.key)).toEqual(['a#1', 'a#2']);
    expect(s.map((x) => x.truth)).toEqual([true, false]);
    expect(statementCount(courseOf([q({ id: 'u1-q01', statementSkip: [2] }), q({ id: 'u1-q02' })]), 'u1')).toBe(7);
  });
});

describe('記述の前に出す問題文', () => {
  it('「次の記述のうち、…ものはどれか。」を「次の記述は、…正しいか、誤りか。」にする', () => {
    expect(statementPrompt('換地計画に関する次の記述のうち、土地区画整理法の規定によれば、**誤っている**ものはどれか。')).toBe(
      '換地計画に関する次の記述は、土地区画整理法の規定によれば、**正しいか、誤りか**。',
    );
  });
  it('「次の記述のうち」が無い問題文は、「、次の記述は」を補う', () => {
    expect(statementPrompt('Aは免許を受けた。宅地建物取引業法の規定によれば、Aが負う義務として**正しい**ものはどれか。')).toBe(
      'Aは免許を受けた。宅地建物取引業法の規定によれば、Aが負う義務として、次の記述は**正しいか、誤りか**。',
    );
    // 直前が読点なら、読点を重ねない
    expect(statementPrompt('A、B及びCは、甲土地を共有している。民法の規定によれば、**正しい**ものはどれか。')).toBe('A、B及びCは、甲土地を共有している。民法の規定によれば、次の記述は**正しいか、誤りか**。');
  });
  it('「…についての記述として」「…に関する記述として」は、「記述として、次の記述は」と重ねない', () => {
    expect(statementPrompt('民法の規定及び判例によれば、BとCの関係についての記述として**正しい**ものはどれか。')).toBe('民法の規定及び判例によれば、BとCの関係について、次の記述は**正しいか、誤りか**。');
    expect(statementPrompt('区分所有法の規定によれば、甲マンションの共用部分に関する記述として**誤っている**ものはどれか。')).toBe('区分所有法の規定によれば、甲マンションの共用部分に関して、次の記述は**正しいか、誤りか**。');
  });
  it('「…ことができるものとして、」は、「…ことができるかについて、」にする', () => {
    expect(statementPrompt('BがAの担保の責任を追及することができるものとして、民法の規定によれば、**正しい**ものはどれか。')).toBe(
      'BがAの担保の責任を追及することができるかについて、民法の規定によれば、次の記述は**正しいか、誤りか**。',
    );
  });
  it('問いのあとの前提（なお、…）は、そのまま残す', () => {
    expect(statementPrompt('次の記述のうち、**正しい**ものはどれか。なお、Bは宅地建物取引業者ではないものとする。')).toBe('次の記述は**正しいか、誤りか**。なお、Bは宅地建物取引業者ではないものとする。');
  });
  it('「〜の規定によれば、」が間に無いときは、「次の記述は、」の読点を重ねない', () => {
    expect(statementPrompt('印紙税に関する次の記述のうち、**誤っている**ものはどれか。')).toBe('印紙税に関する次の記述は**正しいか、誤りか**。');
  });
  it('「最も適当／不適当なものはどれか」も、「正しいか、誤りか」にする（「最も」は残さない）', () => {
    expect(statementPrompt('地形の区分と定義に関する次の記述のうち、地形調査作業規程準則によれば、最も**適当**なものはどれか。')).toBe(
      '地形の区分と定義に関する次の記述は、地形調査作業規程準則によれば、**正しいか、誤りか**。',
    );
    expect(statementPrompt('扇状地に関する次の記述のうち、最も**不適当**なものはどれか。')).toBe('扇状地に関する次の記述は**正しいか、誤りか**。');
  });
  it('出す記述は 1 つなので、前提の「各記述」は「この記述」にする', () => {
    expect(statementPrompt('免許に関する次の記述のうち、宅地建物取引業法の規定によれば、**正しい**ものはどれか。なお、各記述に書かれた事情のほかに、免許を受けられない理由はないものとする。')).toBe(
      '免許に関する次の記述は、宅地建物取引業法の規定によれば、**正しいか、誤りか**。なお、この記述に書かれた事情のほかに、免許を受けられない理由はないものとする。',
    );
    expect(statementPrompt('Cは、次の各記述にある事情を知らなかった。次の記述のうち、民法の規定によれば、**正しい**ものはどれか。')).toBe(
      'Cは、次の記述にある事情を知らなかった。次の記述は、民法の規定によれば、**正しいか、誤りか**。',
    );
  });
});

describe('記述ごとの解説', () => {
  it('4 択の問題としての言い方「（これが正答）」を取る', () => {
    const [s] = questionStatements(q({ id: 'a', answer: 0, stem: '次の記述のうち、**誤っている**ものはどれか。', choiceNotes: ['誤り（これが正答）。理由はこうである。', '正しい記述。', '正しい記述。', '正しい記述。'] }), 'u1');
    expect(statementNote(s!)).toBe('誤り。理由はこうである。');
  });
  it('「適当・不適当」の書き出しは、画面の「正しい・誤り」に合わせる', () => {
    const notes = ['不適当（これが正答）。扇央部は氾濫が起こりやすい。', '適当な記述。砂礫の堆積地である。', '適当な記述。浸水するおそれがある。', '適当な記述。不適当な点はない。'];
    const s = questionStatements(q({ id: 'a', answer: 0, stem: '扇状地に関する次の記述のうち、最も**不適当**なものはどれか。', choiceNotes: notes }), 'u1');
    expect(s.map((x) => x.truth)).toEqual([false, true, true, true]);
    expect(s.map(statementNote)).toEqual(['誤り。扇央部は氾濫が起こりやすい。', '正しい記述。砂礫の堆積地である。', '正しい記述。浸水するおそれがある。', '正しい記述。不適当な点はない。']);
    const [t] = questionStatements(q({ id: 'b', answer: 0, stem: '次の記述のうち、最も**適当**なものはどれか。', choiceNotes: ['適当。そのとおり。', 'x', 'y', 'z'] }), 'u1');
    expect(statementNote(t!)).toBe('正しい。そのとおり。');
  });
});

describe('出題する記述の選び方', () => {
  const many = Array.from({ length: 12 }, (_, i) =>
    q({ id: `u1-q${String(i + 1).padStart(2, '0')}`, answer: i % 4, pool: i < 8 ? 'practice' : 'exam', stem: i % 3 === 0 ? '次の記述のうち、**誤っている**ものはどれか。' : '次の記述のうち、**正しい**ものはどれか。' }),
  );
  const course = courseOf(many);

  it('練習用の問題だけを使う（模試専用の問題は取り置く）', () => {
    expect(statementCount(course, 'u1')).toBe(8 * 4);
    expect(unitStatements(course, 'u1').every((s) => s.question.pool === 'practice')).toBe(true);
    for (let seed = 1; seed <= 20; seed++) {
      expect(pickStatements(course, ['u1'], 10, seededRng(seed)).every((s) => s.question.pool === 'practice')).toBe(true);
    }
  });
  it('問題の数が足りるときは、1 つの問題から 1 つだけ出す', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picked = pickStatements(course, ['u1'], 8, seededRng(seed));
      expect(picked).toHaveLength(8);
      expect(new Set(picked.map((s) => s.question.id)).size).toBe(8);
    }
  });
  it('○ と × が、ほぼ半分ずつになる（10 問なら ○ は 3〜7 個で、回ごとに変わる）', () => {
    const counts = new Map<number, number>();
    for (let seed = 1; seed <= 400; seed++) {
      const trues = pickStatements(course, ['u1'], 10, seededRng(seed)).filter((s) => s.truth).length;
      expect(trues).toBeGreaterThanOrEqual(3);
      expect(trues).toBeLessThanOrEqual(7);
      counts.set(trues, (counts.get(trues) ?? 0) + 1);
    }
    // いつも同じ数ではない（数えれば終わりのほうの答えが分かる、ということを減らす）。3〜7 のどれも出て、5 がいちばん多い
    expect([...counts.keys()].sort()).toEqual([3, 4, 5, 6, 7]);
    expect(Math.max(...counts.values())).toBe(counts.get(5));
    // 少ないときは、半分（奇数なら、切り上げか切り捨て）
    for (let seed = 1; seed <= 20; seed++) {
      const trues = pickStatements(course, ['u1'], 5, seededRng(seed)).filter((s) => s.truth).length;
      expect([2, 3]).toContain(trues);
    }
  });
  it('記述が足りないときは、同じ問題から間を空けて出し、同じ記述は 2 度出さない', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picked = pickStatements(course, ['u1'], 20, seededRng(seed));
      expect(picked).toHaveLength(20);
      expect(new Set(picked.map((s) => s.key)).size).toBe(20);
      // 最初の 8 つは、8 つの問題から 1 つずつ
      expect(new Set(picked.slice(0, 8).map((s) => s.question.id)).size).toBe(8);
      // 同じ問題の記述は続かない
      for (let i = 1; i < picked.length; i++) expect(picked[i]!.question.id, `seed ${seed} / ${i}`).not.toBe(picked[i - 1]!.question.id);
    }
    // 全部より多くは出せない
    expect(pickStatements(course, ['u1'], 100, seededRng(3))).toHaveLength(32);
  });
  it('1 つの問題の記述が半分を占めていても、続けずに並べる', () => {
    // 2 問で、記述は 4 つと 3 つ。続けない並べ方は「多いほうから交互」だけ
    const two = courseOf([q({ id: 'u1-q01' }), q({ id: 'u1-q02', statementSkip: [3] })]);
    for (let seed = 1; seed <= 30; seed++) {
      const picked = pickStatements(two, ['u1'], 10, seededRng(seed));
      expect(picked).toHaveLength(7);
      expect(picked.map((s) => s.question.id).join(' ')).toBe('u1-q01 u1-q02 u1-q01 u1-q02 u1-q01 u1-q02 u1-q01');
    }
  });
  it('渡した記述を並べ直すだけの関数は、数も中身も変えず、同じ問題の記述を続けない', () => {
    const all = unitStatements(course, 'u1');
    for (let seed = 1; seed <= 30; seed++) {
      // 2 つの問題の記述が交互でない順（q01, q01, q02, q02, q03）で渡す
      const some = [all[0]!, all[1]!, all[4]!, all[5]!, all[8]!];
      const out = spreadStatements(some, seededRng(seed));
      expect(out.map((s) => s.key).sort()).toEqual(some.map((s) => s.key).sort());
      for (let i = 1; i < out.length; i++) expect(out[i]!.question.id, `seed ${seed}`).not.toBe(out[i - 1]!.question.id);
    }
    expect(spreadStatements([], seededRng(1))).toEqual([]);
  });
  it('すでに出した記述より、まだ出していない記述を優先する', () => {
    const first = pickStatements(course, ['u1'], 8, seededRng(5));
    const seen = new Map(first.map((s) => [s.key, 1]));
    const second = pickStatements(course, ['u1'], 8, seededRng(6), seen);
    expect(second.some((s) => seen.has(s.key))).toBe(false);
  });
  it('「別の記述でもう一度」を何回くり返しても、○ と × がかたよらず、出していない記述から先に出る', () => {
    // この単元は ○ が 14、× が 18。10 問ずつ出すと、2 回目の途中で、出していない ○ が足りなくなる
    const all = unitStatements(course, 'u1');
    for (let seed = 1; seed <= 20; seed++) {
      const seen = new Map<string, number>();
      const rng = seededRng(seed);
      for (let round = 1; round <= 6; round++) {
        const picked = pickStatements(course, ['u1'], 10, rng, seen);
        const where = `seed ${seed} / ${round} 回目`;
        expect(picked, where).toHaveLength(10);
        expect(new Set(picked.map((s) => s.key)).size, where).toBe(10);
        const trues = picked.filter((s) => s.truth).length;
        expect(trues, where).toBeGreaterThanOrEqual(3);
        expect(trues, where).toBeLessThanOrEqual(7);
        // ○ の中・× の中では、出した回数の少ない記述から選ばれている
        const keys = new Set(picked.map((s) => s.key));
        for (const truth of [true, false]) {
          const most = Math.max(...picked.filter((s) => s.truth === truth).map((s) => seen.get(s.key) ?? 0));
          const rest = all.filter((s) => s.truth === truth && !keys.has(s.key)).map((s) => seen.get(s.key) ?? 0);
          expect(most, `${where} / ${truth ? '○' : '×'}`).toBeLessThanOrEqual(Math.min(...rest));
        }
        for (const s of picked) seen.set(s.key, (seen.get(s.key) ?? 0) + 1);
      }
    }
  });
  it('使える問題の無い単元・知らない単元では、空になる', () => {
    const none = courseOf([q({ id: 'x1', stem: '**正しい**ものはいくつあるか。' })]);
    expect(statementCount(none, 'u1')).toBe(0);
    expect(pickStatements(none, ['u1'], 10, seededRng(1))).toEqual([]);
    expect(pickStatements(course, ['nope'], 10, seededRng(1))).toEqual([]);
  });
});

/* ---------- 実際の教材で ---------- */

describe.each(qualificationIds())('content/%s の一問一答', (id) => {
  const bundle = loadBundle(id);
  const units = Object.values(bundle.units) as UnitContent[];
  const all = units.flatMap((u) => u.questions.flatMap((question) => questionStatements(question, u.unitId)));

  it('どの問題でも、正誤の数が問いの向きと合う（○ が 1 つ、または × が 1 つ）', () => {
    for (const u of units) {
      for (const question of u.questions) {
        const polarity = statementPolarity(question);
        if (!polarity) continue;
        // 一問一答から外した選択肢（statementSkip）も入れて数える
        const trues = questionStatements({ ...question, statementSkip: undefined }, u.unitId).filter((s) => s.truth).length;
        expect(trues, question.id).toBe(polarity === 'correct' ? 1 : question.choices.length - 1);
      }
    }
  });
  it('一問一答から外す選択肢（statementSkip）は、一問一答に使う問題の、誤りの記述だけに付いている', () => {
    for (const u of units) {
      for (const question of u.questions) {
        if (!question.statementSkip) continue;
        expect(question.pool, question.id).toBe('practice');
        expect(statementPolarity(question), question.id).not.toBeNull();
        const every = questionStatements({ ...question, statementSkip: undefined }, u.unitId);
        for (const index of question.statementSkip) expect(every[index]?.truth, `${question.id}#${index}`).toBe(false);
        // 外したあとにも、記述が残る
        expect(questionStatements(question, u.unitId).length, question.id).toBe(question.choices.length - question.statementSkip.length);
      }
    }
  });
  it('記述の前に出す問題文は、「正しいか、誤りか」で終わる問いになっている', () => {
    for (const s of all) {
      const prompt = statementPrompt(s.question.stem);
      expect(prompt, s.question.id).toContain('次の記述は');
      expect(prompt, s.question.id).toContain('**正しいか、誤りか**。');
      expect(prompt, s.question.id).not.toContain('ものはどれか');
      expect(prompt, s.question.id).not.toContain('最も**');
      expect(prompt, s.question.id).not.toContain('、、');
      // 1 つの記述に合わない言い方が残っていない
      expect(prompt, s.question.id).not.toContain('記述として、次の記述は');
      expect(prompt, s.question.id).not.toContain('各記述');
      expect(prompt, s.question.id).not.toContain('選択肢');
      expect(prompt, s.question.id).not.toContain('次の記述は、**');
      expect(prompt, s.question.id).not.toMatch(/ものとして、[^。]*次の記述は/);
    }
  });
  it('選択肢ごとの解説の書き出しが、決めた正誤と食い違わない', () => {
    // 解説が「正しい」で始まる記述は ○、「誤り」で始まる記述は × のはず（画面に出す形の解説で見る）
    for (const s of all) {
      const note = statementNote(s);
      expect(note, s.key).not.toMatch(/^(不適当|適当)/);
      if (note.startsWith('正しい')) expect(s.truth, s.key).toBe(true);
      if (note.startsWith('誤り')) expect(s.truth, s.key).toBe(false);
      // ○ の記述の解説は、必ず「正しい」で始まる（× の記述の解説は、取り違えの説明から始まることがある）
      if (s.truth) expect(note.startsWith('正しい'), s.key).toBe(true);
    }
  });
});

describe('宅建の一問一答', () => {
  const bundle = loadBundle('takken');
  const course = buildCourse(bundle.curriculum as Curriculum, Object.values(bundle.units) as UnitContent[], bundle.resources as ResourceCatalog);
  const counts = course.curriculum.units.map((u) => statementCount(course, u.id));

  it('すべての単元で、一問一答ができる', () => {
    expect(counts.filter((n) => n >= 10).length).toBe(course.curriculum.units.length);
    expect(counts.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1000);
  });
  it('どの単元でも、10 問の出題を何回くり返しても、同じ記述が重ならず、○ と × がかたよらず、同じ問題の記述が続かない', () => {
    for (const u of course.curriculum.units) {
      const total = statementCount(course, u.id);
      if (total === 0) continue;
      const all = unitStatements(course, u.id);
      const trueTotal = all.filter((s) => s.truth).length;
      const seen = new Map<string, number>();
      const rng = seededRng(7);
      for (let round = 1; round <= 5; round++) {
        const where = `${u.id} / ${round} 回目`;
        const picked = pickStatements(course, [u.id], 10, rng, seen);
        expect(picked, where).toHaveLength(Math.min(10, total));
        expect(new Set(picked.map((s) => s.key)).size, where).toBe(picked.length);
        const trues = picked.filter((s) => s.truth).length;
        // ○ か × が足りない単元でなければ、○ は 3〜7 個
        if (picked.length === 10 && trueTotal >= 7 && total - trueTotal >= 7) {
          expect(trues, where).toBeGreaterThanOrEqual(3);
          expect(trues, where).toBeLessThanOrEqual(7);
        }
        for (let i = 1; i < picked.length; i++) expect(picked[i]!.question.id, `${where} / ${i}`).not.toBe(picked[i - 1]!.question.id);
        for (const s of picked) seen.set(s.key, (seen.get(s.key) ?? 0) + 1);
      }
    }
  });
  it('学んだ単元の全部から出すときも、同じ記述が重ならず、○ と × がかたよらない', () => {
    const ids = course.curriculum.units.map((u) => u.id);
    const seen = new Map<string, number>();
    const rng = seededRng(11);
    for (let round = 1; round <= 30; round++) {
      const picked = pickStatements(course, ids, 10, rng, seen);
      expect(picked).toHaveLength(10);
      // 出していない記述が十分あるうちは、出したことのある記述は出ない
      expect(picked.some((s) => seen.has(s.key)), `${round} 回目`).toBe(false);
      // 1 つの問題からは 1 つだけ
      expect(new Set(picked.map((s) => s.question.id)).size, `${round} 回目`).toBe(10);
      const trues = picked.filter((s) => s.truth).length;
      expect(trues, `${round} 回目`).toBeGreaterThanOrEqual(3);
      expect(trues, `${round} 回目`).toBeLessThanOrEqual(7);
      for (const s of picked) seen.set(s.key, 1);
    }
  });
});
