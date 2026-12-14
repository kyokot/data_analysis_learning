import { describe, expect, it } from 'vitest';
import { addDays, diffDays } from '../src/engine/dates.ts';
import { emptyProgress, RULES, routeUnits, unitProgress, type Course, type Progress } from '../src/engine/model.ts';
import { computePace, computeReadiness, missingPrerequisites, PACE_LIMIT_PER_DAY, planToday, pendingRefreshers } from '../src/engine/planner.ts';
import {
  completeCheck,
  completeConfirm,
  finishMock,
  heldBackCount,
  mockResumeIndex,
  recordAnswer,
  startMock,
  answerMock,
  updateSettings,
  type Answer,
} from '../src/engine/progress.ts';
import { seededRng } from '../src/engine/rng.ts';
import { buildMock, buildReview, mockAvailable, pickCheckQuestions, pickConfirmQuestions, pickDrillQuestions, reviewQuestionCount, reviewRng } from '../src/engine/select.ts';
import { exportBackup, importBackup, sanitizeProgress } from '../src/store/storage.ts';
import { backupFileName, recordLine, summarizeProgress } from '../src/store/persistence.ts';
import { fixtureCourse, oneGradeCourse } from './fixture.ts';
import { buildCardSession, cardCounts, gradeCard, markCardSeen, startedUnitIds, todayCardCount } from '../src/engine/cards.ts';
import { completeMaintenance } from '../src/engine/progress.ts';
import { isVariant, lookup, statKey } from '../src/engine/model.ts';
import { makeQuestion } from '../src/generators/types.ts';
import { paceLine } from '../src/ui/paceText.ts';
import { confirmResultNote, deferredHomeNote, deferredLabel, maintainResultNote, remainingParts, remainingResultNote, retryResultNote } from '../src/ui/reviewText.ts';

const D0 = '2026-11-26';
const rng = () => seededRng(42);

function start(goal: 4 | 3 = 3): Progress {
  return updateSettings(emptyProgress(D0), { onboarded: true, goal, minutesPerDay: 30 });
}

/** 統計検定の記録 1 つだけのバックアップを作る・読む（バックアップの形式そのもののテストは tests/storage.test.ts） */
const backupOf = (p: Progress): string => exportBackup({ toukei: p }, 'toukei');
const restore = (text: string): Progress | null => importBackup(text)?.records.toukei ?? null;

/** 単元の確認テストを受ける。wrong 問だけ間違える */
function takeCheck(course: Course, p: Progress, unitId: string, today: string, wrong = 0) {
  const qs = pickCheckQuestions(course, p, unitId, rng());
  const answers: Answer[] = qs.map((q, i) => ({ questionId: q.id, choice: i < wrong ? (q.answer + 1) % 4 : q.answer }));
  return { ...completeCheck(course, p, unitId, answers, today), questionIds: qs.map((q) => q.id) };
}

function passAll(course: Course, p: Progress, unitIds: string[], today: string): Progress {
  return unitIds.reduce((acc, id) => takeCheck(course, acc, id, today).progress, p);
}

describe('dates', () => {
  it('月末・年末をまたいで日付を進める', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDays('2026-11-26', '2026-12-03')).toBe(7);
  });
});

describe('確認テストの出題', () => {
  const course = fixtureCourse();
  it('practice から 5 問、基礎と標準以上を混ぜて出す', () => {
    const qs = pickCheckQuestions(course, start(), 'a1', rng());
    expect(qs).toHaveLength(RULES.checkSize);
    expect(qs.every((q) => q.pool === 'practice')).toBe(true);
    expect(qs.some((q) => q.difficulty === 1)).toBe(true);
    expect(qs.filter((q) => q.difficulty >= 2).length).toBeGreaterThanOrEqual(2);
    expect(new Set(qs.map((q) => q.id)).size).toBe(RULES.checkSize);
  });
  it('受け直しでは、直前に出なかった問題を優先する', () => {
    const first = takeCheck(course, start(), 'a1', D0, 3);
    expect(first.passed).toBe(false);
    const second = pickCheckQuestions(course, first.progress, 'a1', rng()).map((q) => q.id);
    const fresh = second.filter((id) => !first.questionIds.includes(id));
    expect(fresh).toHaveLength(3); // practice 8 問のうち、まだ出ていない 3 問がすべて入る
  });
  it('定着チェックは、確認テストに出なかった 3 問を出す', () => {
    const first = takeCheck(course, start(), 'a1', D0);
    const confirm = pickConfirmQuestions(course, first.progress, 'a1', rng()).map((q) => q.id);
    expect(confirm).toHaveLength(RULES.confirmSize);
    expect(confirm.some((id) => first.questionIds.includes(id))).toBe(false);
  });
});

describe('習得の判定', () => {
  const course = fixtureCourse();
  it('4 問以上の正解で合格、定着チェックは翌日以降', () => {
    const r = takeCheck(course, start(), 'a1', D0, 1);
    expect(r.passed).toBe(true);
    const u = unitProgress(r.progress, 'a1');
    expect(u.status).toBe('passed');
    expect(u.confirmDue).toBe(addDays(D0, 1));
    expect(reviewQuestionCount(buildReview(course, r.progress, D0, rng()))).toBe(0);
    // 間違えた 1 問は復習に回るが、定着チェックに含まれる場合は重複して出さない
    const tomorrow = buildReview(course, r.progress, addDays(D0, 1), rng());
    expect(tomorrow.confirms.map((c) => c.unitId)).toEqual(['a1']);
    const ids = [...tomorrow.confirms.flatMap((c) => c.questions.map((q) => q.id)), ...tomorrow.retries.map((x) => x.question.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('3 問以下の正解では合格にならず、学習中のまま', () => {
    const r = takeCheck(course, start(), 'a1', D0, 2);
    expect(r.passed).toBe(false);
    expect(unitProgress(r.progress, 'a1').status).toBe('learning');
    expect(unitProgress(r.progress, 'a1').attempts).toBe(1);
  });
  it('定着チェックに合格すると mastered、落ちると学習中に戻る', () => {
    const passed = takeCheck(course, start(), 'a1', D0).progress;
    const day1 = addDays(D0, 1);
    const qs = pickConfirmQuestions(course, passed, 'a1', rng());
    const ok = completeConfirm(course, passed, 'a1', qs.map((q) => ({ questionId: q.id, choice: q.answer })), day1);
    expect(unitProgress(ok.progress, 'a1').status).toBe('mastered');
    const ng = completeConfirm(course, passed, 'a1', qs.map((q) => ({ questionId: q.id, choice: null })), day1);
    expect(ng.passed).toBe(false);
    expect(unitProgress(ng.progress, 'a1').status).toBe('learning');
    expect(unitProgress(ng.progress, 'a1').confirmDue).toBeUndefined();
  });
  it('補習単元は確認テストだけで完了する', () => {
    const r = takeCheck(course, start(), 'm1', D0);
    expect(unitProgress(r.progress, 'm1').status).toBe('mastered');
    expect(buildReview(course, r.progress, addDays(D0, 1), rng()).confirms).toHaveLength(0);
  });
  it('合格済みの単元を受け直して落ちても、状態は下がらない', () => {
    const passed = takeCheck(course, start(), 'a1', D0).progress;
    const again = takeCheck(course, passed, 'a1', D0, 5);
    expect(again.passed).toBe(false);
    expect(unitProgress(again.progress, 'a1').status).toBe('passed');
  });
});

describe('間違えた問題の復習', () => {
  const course = fixtureCourse();
  it('1 → 3 → 7 日の間隔で出し直し、最後まで正解すると外れる', () => {
    const q = course.content.get('a1')!.questions[0]!;
    let p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'check', D0);
    expect(p.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    let day = addDays(D0, 1);
    expect(buildReview(course, p, day, rng()).retries.map((r) => r.question.id)).toEqual([q.id]);
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', day);
    expect(p.questions[q.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
    day = addDays(day, 3);
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', day);
    expect(p.questions[q.id]!.review).toEqual({ stage: 2, due: addDays(day, 7) });
    day = addDays(day, 7);
    // 2 段目以上に進んだ問題は、「正解したのに明日また出る」には数えない
    expect(heldBackCount(p, [q.id])).toBe(0);
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', day);
    expect(p.questions[q.id]!.review).toBeUndefined();
    // 出し直しが終わった問題も、記録に無い問題も、数えない
    expect(heldBackCount(p, [q.id, 'no-such-question'])).toBe(0);
  });
  it('出す日が来ていない問題は、復習で正解しても進めない（同じ回の前のほうで間違えた直後など。間違えた問題は必ず翌日に出る）', () => {
    const q = course.content.get('a1')!.questions[0]!;
    const p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'maintain', D0);
    expect(p.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    const same = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', D0);
    expect(same.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    // 復習の結果に出す「正解したのに、明日また出る問題」の数に入る
    expect(heldBackCount(same, [q.id])).toBe(1);
    // 1 日に 2 段階は進まない
    const day = addDays(D0, 1);
    const once = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', day);
    expect(once.questions[q.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
    expect(recordAnswer(course, once, { questionId: q.id, choice: q.answer }, 'review', day).questions[q.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
  });
  it('「今日」に出す問題数と、実際に始まる復習が食い違わないよう、同じ日・同じ記録なら同じ組み方にする', () => {
    // a1 は定着していて、おさらいの日。練習用の 8 問は、どれも同じ日に 1 回ずつ見ていて（おさらいにどの 2 問が入るかは乱数しだい）、
    // そのうち 2 問は出し直しの日が来ている
    const day = addDays(D0, 20);
    const practice = course.content.get('a1')!.questions.filter((x) => x.pool === 'practice');
    const base = start();
    const p: Progress = {
      ...base,
      units: { ...base.units, a1: { ...unitProgress(base, 'a1'), status: 'mastered', maintain: { stage: 0, due: day } } },
      questions: Object.fromEntries(
        practice.map((x, i) => [x.id, { seen: 1, correct: i < 2 ? 0 : 1, lastDate: D0, lastCorrect: i >= 2, ...(i < 2 ? { review: { stage: 0, due: day } } : {}) }]),
      ),
    };
    // 乱数がばらばらだと、おさらいに入る問題しだいで、問題数が変わる（出し直しと重なった分だけ減る）
    const counts = new Set(Array.from({ length: 40 }, (_, i) => reviewQuestionCount(buildReview(course, p, day, seededRng(i + 1)))));
    expect(counts.size).toBeGreaterThan(1);
    // 日付と記録から決まる乱数なら、何度組んでも同じ
    const first = buildReview(course, p, day, reviewRng(p, day));
    for (let i = 0; i < 5; i++) expect(buildReview(course, p, day, reviewRng(p, day))).toEqual(first);
    const step = planToday(course, p, day, reviewRng(p, day))[0]!;
    expect(step.kind === 'review' && step.questions).toBe(reviewQuestionCount(first));
    // どの問題も 1 回だけ
    const ids = [...first.maintenance.flatMap((m) => m.items.map((it) => it.question.id)), ...first.retries.map((r) => r.question.id)];
    expect(new Set(ids).size).toBe(ids.length);
    // 1 問解けば記録が変わり、次は別の並びになる。日が変わっても同じ
    const next = recordAnswer(course, p, { questionId: practice[5]!.id, choice: practice[5]!.answer }, 'drill', day);
    expect(reviewRng(next, day)()).not.toBe(reviewRng(p, day)());
    expect(reviewRng(p, addDays(day, 1))()).not.toBe(reviewRng(p, day)());
    // 復習を開くたびに進む目印が変われば、同じ日・同じ記録でも別の並びになる（途中でやめて開き直したとき、同じ問題を出さないため）。
    // 目印が同じなら、同じ
    expect(reviewRng(p, day, 1)()).not.toBe(reviewRng(p, day, 0)());
    expect(reviewRng(p, day, 0)()).toBe(reviewRng(p, day)());
    // 「1 問解いた」と「目印が 1 つ進んだ」は、別の並びになる（解いた回数と目印を、足し合わせて種にしない）
    expect(reviewRng(next, day, 0)()).not.toBe(reviewRng(p, day, 1)());
    const seeds = new Set<number>();
    let q0 = p;
    for (let seen = 0; seen < 6; seen++) {
      for (let turn = 0; turn < 6; turn++) seeds.add(reviewRng(q0, day, turn)());
      q0 = recordAnswer(course, q0, { questionId: practice[5]!.id, choice: practice[5]!.answer }, 'drill', day);
    }
    expect(seeds.size).toBe(36);
    expect(buildReview(course, p, day, reviewRng(p, day, 3))).toEqual(buildReview(course, p, day, reviewRng(p, day, 3)));
    const picks = new Set(Array.from({ length: 30 }, (_, turn) => buildReview(course, p, day, reviewRng(p, day, turn)).maintenance[0]!.items.map((it) => it.question.id).join('+')));
    expect(picks.size).toBeGreaterThan(5);
  });
  it('復習で間違えると最初の間隔に戻る', () => {
    const q = course.content.get('a1')!.questions[0]!;
    let p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'check', D0);
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', addDays(D0, 1));
    p = recordAnswer(course, p, { questionId: q.id, choice: (q.answer + 1) % 4 }, 'review', addDays(D0, 4));
    expect(p.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 5) });
  });
  it('定着チェックで正解した問題は、出す日が来ていれば、次の間隔へ進める。来ていなければ動かさない', () => {
    const q = course.content.get('a1')!.questions[0]!;
    let p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'drill', D0);
    // まだ出す日ではない
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'confirm', D0);
    expect(p.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    // 出す日
    const day = addDays(D0, 1);
    const advanced = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'confirm', day);
    expect(advanced.questions[q.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
    // 定着チェックで間違えたら、最初の間隔に戻る
    const missed = recordAnswer(course, p, { questionId: q.id, choice: null }, 'confirm', day);
    expect(missed.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(day, 1) });
    // おさらいに出た同じ問題も、定着チェックと同じ扱い（出す日が来ていれば進め、来ていなければ動かさない）
    expect(recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'maintain', D0).questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    expect(recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'maintain', day).questions[q.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
    expect(recordAnswer(course, p, { questionId: q.id, choice: null }, 'maintain', day).questions[q.id]!.review).toEqual({ stage: 0, due: addDays(day, 1) });
    // 確認テスト・練習・模試で正解しても、復習の間隔は動かさない（復習は、復習として解く）
    for (const context of ['check', 'drill', 'mock'] as const) {
      expect(recordAnswer(course, p, { questionId: q.id, choice: q.answer }, context, day).questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 1) });
    }
  });
  it('定着チェックを終えた直後に、そこで正解した問題が「出し直し」として残らない', () => {
    // a1 に合格（定着チェックは翌日）。確認テストに出なかった問題を、練習で全部間違えておく（出す日は翌日）
    let p = takeCheck(course, start(), 'a1', D0).progress;
    const inCheck = new Set(unitProgress(p, 'a1').lastCheck!.questionIds);
    const others = course.content.get('a1')!.questions.filter((x) => x.pool === 'practice' && !inCheck.has(x.id));
    expect(others.length).toBeGreaterThanOrEqual(RULES.confirmSize);
    for (const x of others) p = recordAnswer(course, p, { questionId: x.id, choice: null }, 'drill', D0);
    const day = addDays(D0, 1);
    const plan = buildReview(course, p, day, rng());
    const asked = plan.confirms.find((c) => c.unitId === 'a1')!.questions;
    expect(asked).toHaveLength(RULES.confirmSize);
    // 定着チェックに出る問題は、どれも出す日が来ている。その回の「出し直し」には入れない（同じ問題を2回出さない）
    expect(asked.every((x) => p.questions[x.id]?.review?.due === day)).toBe(true);
    const askedIds = new Set(asked.map((x) => x.id));
    expect(plan.retries.some((r) => askedIds.has(r.question.id))).toBe(false);
    // 全部正解して終える
    const after = completeConfirm(course, p, 'a1', asked.map((x) => ({ questionId: x.id, choice: x.answer })), day).progress;
    expect(unitProgress(after, 'a1').status).toBe('mastered');
    for (const x of asked) expect(after.questions[x.id]!.review).toEqual({ stage: 1, due: addDays(day, 3) });
    const again = buildReview(course, after, day, rng());
    expect(again.retries.some((r) => askedIds.has(r.question.id))).toBe(false);
  });
  it('おさらいに、出し直しの日が来ている問題が入ったら、その回の「出し直し」には入れず、正解で次の間隔へ進める', () => {
    // a1 に合格。確認テストに出なかった 3 問を練習で間違え、翌日の定着チェックで正解して定着（出し直しは 3 日後）
    let p = takeCheck(course, start(), 'a1', D0).progress;
    const inCheck = [...unitProgress(p, 'a1').lastCheck!.questionIds];
    const others = course.content.get('a1')!.questions.filter((x) => x.pool === 'practice' && !inCheck.includes(x.id));
    expect(others).toHaveLength(RULES.confirmSize);
    for (const x of others) p = recordAnswer(course, p, { questionId: x.id, choice: null }, 'drill', D0);
    // 確認テストに出た問題は、練習でよく見たことにする（おさらいは、見た回数の少ない問題から出る）
    for (const id of inCheck) for (let i = 0; i < 3; i++) p = recordAnswer(course, p, { questionId: id, choice: course.questions.get(id)!.question.answer }, 'drill', D0);
    const day1 = addDays(D0, 1);
    p = completeConfirm(course, p, 'a1', others.map((x) => ({ questionId: x.id, choice: x.answer })), day1).progress;
    expect(unitProgress(p, 'a1').status).toBe('mastered');
    // おさらいの日（14 日後）。3 問とも、出し直しの日（3 日後）をとうに過ぎている
    const day = addDays(day1, 14);
    const plan = buildReview(course, p, day, rng());
    const items = plan.maintenance.find((m) => m.unitId === 'a1')!.items;
    expect(items).toHaveLength(RULES.maintainSize);
    const inMaintain = new Set(items.map((it) => it.question.id));
    expect([...inMaintain].every((id) => others.some((x) => x.id === id))).toBe(true);
    // 同じ問題を、おさらいと出し直しの両方では出さない。おさらいに入らなかった 1 問だけが、出し直しに出る
    expect(plan.retries.map((r) => r.question.id)).toEqual(others.filter((x) => !inMaintain.has(x.id)).map((x) => x.id));
    // おさらいで正解すると、出し直しも次の間隔へ進む（終えた直後に、同じ問題がまた出ない）
    const done = completeMaintenance(course, p, 'a1', items.map((it) => ({ questionId: it.question.id, choice: it.question.answer, reviewKey: it.reviewKey })), day).progress;
    for (const id of inMaintain) expect(done.questions[id]!.review).toEqual({ stage: 2, due: addDays(day, 7) });
    expect(buildReview(course, done, day, rng()).retries.some((r) => inMaintain.has(r.question.id))).toBe(false);
    // おさらいで間違えた問題は、翌日の出し直しに出る
    const missed = completeMaintenance(course, p, 'a1', items.map((it) => ({ questionId: it.question.id, choice: null, reviewKey: it.reviewKey })), day).progress;
    for (const id of inMaintain) expect(missed.questions[id]!.review).toEqual({ stage: 0, due: addDays(day, 1) });
  });
  it('1 回の復習は上限までにとどめ、残りは持ち越す', () => {
    let p = start();
    for (const id of ['a1', 'a2', 'b1', 'b2']) {
      for (const q of course.content.get(id)!.questions.slice(0, 6)) {
        p = recordAnswer(course, p, { questionId: q.id, choice: null }, 'drill', D0);
      }
    }
    const plan = buildReview(course, p, addDays(D0, 1), rng());
    expect(reviewQuestionCount(plan)).toBe(RULES.reviewCap);
    expect(plan.deferred).toBe(24 - RULES.reviewCap);
    expect(plan.deferredParts).toEqual({ confirmUnits: 0, maintainUnits: 0, retries: 24 - RULES.reviewCap });
    expect(deferredLabel(plan.deferredParts)).toBe('間違えた問題の出し直し12問');
  });
  it('持ち越す定着チェックは、単元の数で数える。画面の文は、単元と問題を 1 つの数にまとめない（「あとN件」のあとに、N 問より多い復習が出ないように）', () => {
    // 3 単元に合格 → 翌日は定着チェックが 3 単元。1 回に出すのは 2 単元まで。ほかに、間違えた問題が 1 問
    let p = passAll(course, start(), ['a1', 'a2', 'b1'], D0);
    const wrong = course.content.get('b2')!.questions[0]!;
    p = recordAnswer(course, p, { questionId: wrong.id, choice: null }, 'drill', D0);
    const day1 = addDays(D0, 1);
    const plan = buildReview(course, p, day1, rng());
    expect(plan.confirms.map((c) => c.unitId)).toEqual(['a1', 'a2']);
    expect(plan.deferredParts).toEqual({ confirmUnits: 1, maintainUnits: 0, retries: 0 });
    expect(plan.deferred).toBe(1);
    expect(deferredHomeNote(plan)).toBe('1回の量をしぼっているので、残り（定着チェック1単元）は、この復習のあとに続けて出ます（明日以降でもかまいません）。');
    // この回を終えると、持ち越した 1 単元の定着チェック（3 問）が、次の復習として出る（「1件」ではなく 3 問）
    for (const c of plan.confirms) p = completeConfirm(course, p, c.unitId, c.questions.map((x) => ({ questionId: x.id, choice: x.answer })), day1).progress;
    for (const r of plan.retries) p = recordAnswer(course, p, { questionId: r.question.id, choice: r.question.answer }, 'review', day1, r.reviewKey);
    const next = buildReview(course, p, day1, rng());
    expect(next.confirms.map((c) => c.unitId)).toEqual(['b1']);
    expect(reviewQuestionCount(next)).toBe(RULES.confirmSize);
    expect(next.deferred).toBe(0);
    expect(deferredHomeNote(next)).toBe('');
    // 1 回目の結果に出す知らせは、終えた時点で残っている分（次に出る 1 単元）
    expect(remainingParts(next)).toEqual({ confirmUnits: 1, maintainUnits: 0, retries: 0 });
    expect(remainingResultNote(next)).toBe('復習は、まだ残っています（定着チェック1単元）。続けて取り組めます（明日以降でもかまいません。1回の量をしぼっています）。');
    // 残りも終えると、知らせは出ない
    for (const c of next.confirms) p = completeConfirm(course, p, c.unitId, c.questions.map((x) => ({ questionId: x.id, choice: x.answer })), day1).progress;
    expect(remainingResultNote(buildReview(course, p, day1, rng()))).toBe('');
    // 内訳の書き方
    expect(deferredLabel({ confirmUnits: 1, maintainUnits: 2, retries: 8 })).toBe('定着チェック1単元、おさらい2単元、間違えた問題の出し直し8問');
    expect(deferredLabel({ confirmUnits: 0, maintainUnits: 1, retries: 0 })).toBe('おさらい1単元');
    expect(deferredLabel({ confirmUnits: 0, maintainUnits: 0, retries: 0 })).toBe('');
    // ちょうど 1 のときも、落とさずに書く
    expect(deferredLabel({ confirmUnits: 0, maintainUnits: 0, retries: 1 })).toBe('間違えた問題の出し直し1問');
    expect(deferredLabel({ confirmUnits: 1, maintainUnits: 0, retries: 0 })).toBe('定着チェック1単元');
    expect(deferredLabel({ confirmUnits: 0, maintainUnits: 1, retries: 1 })).toBe('おさらい1単元、間違えた問題の出し直し1問');
  });
  it('持ち越すおさらいも、単元の数で数える。次の復習には、その単元のおさらいが出る', () => {
    // 3 単元を定着させる（定着チェックは 1 回に 2 単元までなので、同じ日に 2 回に分けて終える）
    let p = passAll(course, start(), ['a1', 'a2', 'b1'], D0);
    const day1 = addDays(D0, 1);
    for (let i = 0; i < 2; i++) {
      for (const c of buildReview(course, p, day1, rng()).confirms) {
        p = completeConfirm(course, p, c.unitId, c.questions.map((x) => ({ questionId: x.id, choice: x.answer })), day1).progress;
      }
    }
    expect(['a1', 'a2', 'b1'].map((id) => unitProgress(p, id).status)).toEqual(['mastered', 'mastered', 'mastered']);
    // 14 日後は、おさらいが 3 単元。1 回に出すのは 2 単元まで
    const due = addDays(day1, 14);
    const plan = buildReview(course, p, due, rng());
    expect(plan.maintenance).toHaveLength(RULES.maintainUnitsCap);
    expect(plan.deferredParts).toEqual({ confirmUnits: 0, maintainUnits: 1, retries: 0 });
    expect(plan.deferred).toBe(1);
    expect(deferredHomeNote(plan)).toBe('1回の量をしぼっているので、残り（おさらい1単元）は、この復習のあとに続けて出ます（明日以降でもかまいません）。');
    for (const m of plan.maintenance) {
      p = completeMaintenance(course, p, m.unitId, m.items.map((it) => ({ questionId: it.question.id, choice: it.question.answer, reviewKey: it.reviewKey })), due).progress;
    }
    const served = new Set(plan.maintenance.map((m) => m.unitId));
    const next = buildReview(course, p, due, rng());
    expect(next.maintenance).toHaveLength(1);
    expect(served.has(next.maintenance[0]!.unitId)).toBe(false);
    expect(reviewQuestionCount(next)).toBe(RULES.maintainSize);
    expect(next.deferredParts).toEqual({ confirmUnits: 0, maintainUnits: 0, retries: 0 });
    expect(next.deferred).toBe(0);
    // 1 回目の結果に出す知らせ: 終えた時点で残っているのは、次に出るおさらい 1 単元
    expect(remainingParts(next)).toEqual({ confirmUnits: 0, maintainUnits: 1, retries: 0 });
    expect(remainingResultNote(next)).toBe('復習は、まだ残っています（おさらい1単元）。続けて取り組めます（明日以降でもかまいません。1回の量をしぼっています）。');
  });
  it('復習の結果の知らせは、終えた時点で残っている分から作る（始めたときの持ち越しの数は、答えによって変わる）', () => {
    // 類題のある教材で確かめる（a1-q03 の出し直しは、数値を変えた類題で出る）
    const course = fixtureCourse({ withGenerators: true });
    // 出し直しを 12 問、1 日早くためておく。a1 に合格し（翌日に定着チェック）、a1-q03 を練習で間違える
    let p = start();
    for (const id of ['a2', 'b1', 'b2']) {
      for (const q of course.content.get(id)!.questions.slice(0, 4)) p = recordAnswer(course, p, { questionId: q.id, choice: null }, 'drill', addDays(D0, -1));
    }
    p = passAll(course, p, ['a1'], D0);
    p = recordAnswer(course, p, { questionId: 'a1-q03', choice: null }, 'drill', D0);
    // a1-q03 が定着チェックに入る形にする: ほかの問題はよく見たことにし（見た回数の少ない問題から選ぶ）、
    // 直前の確認テストの記録は外す（直前の確認テストに出た問題は、あと回しになる）
    for (const q of course.content.get('a1')!.questions.filter((x) => x.pool === 'practice' && x.id !== 'a1-q03')) {
      for (let i = 0; i < 4; i++) p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'drill', D0);
    }
    const { lastCheck: _last, ...a1 } = p.units.a1!;
    p = { ...p, units: { ...p.units, a1 } };
    const day1 = addDays(D0, 1);
    const plan = buildReview(course, p, day1, rng());
    // a1-q03 は定着チェックにそのまま出る。出し直し（類題）は、ほかの 12 問より日が遅いので、持ち越しに入る
    expect(plan.confirms.map((c) => c.unitId)).toEqual(['a1']);
    expect(plan.confirms[0]!.questions.map((q) => q.id)).toContain('a1-q03');
    expect(plan.retries).toHaveLength(RULES.reviewCap - RULES.confirmSize);
    expect(plan.retries.some((r) => r.reviewKey === 'a1-q03')).toBe(false);
    expect(plan.deferredParts).toEqual({ confirmUnits: 0, maintainUnits: 0, retries: 4 });
    // 定着チェックで a1-q03 だけ間違える。出し直しは全問正解
    p = completeConfirm(course, p, 'a1', plan.confirms[0]!.questions.map((q) => ({ questionId: q.id, choice: q.id === 'a1-q03' ? null : q.answer })), day1).progress;
    for (const r of plan.retries) p = recordAnswer(course, p, { questionId: r.question.id, choice: r.question.answer }, 'review', day1, r.reviewKey);
    // a1-q03 の出し直しは明日に回る。今日残っているのは 3 問（始めたときに数えた 4 問ではない）
    expect(p.questions['a1-q03']!.review).toEqual({ stage: 0, due: addDays(day1, 1) });
    const left = buildReview(course, p, day1, rng());
    expect(reviewQuestionCount(left)).toBe(3);
    expect(remainingParts(left)).toEqual({ confirmUnits: 0, maintainUnits: 0, retries: 3 });
    expect(remainingResultNote(left)).toBe('復習は、まだ残っています（間違えた問題の出し直し3問）。続けて取り組めます（明日以降でもかまいません。1回の量をしぼっています）。');
    // 次の復習と、その先へ持ち越す分を合わせて数える
    expect(remainingParts({ confirms: plan.confirms, maintenance: [], retries: plan.retries, deferredParts: { confirmUnits: 2, maintainUnits: 1, retries: 4 } })).toEqual({
      confirmUnits: 3,
      maintainUnits: 1,
      retries: RULES.reviewCap - RULES.confirmSize + 4,
    });
  });
  it('教材から無くなった問題の出し直しは、出さないし、持ち越しにも数えない', () => {
    let p = start();
    const q = course.content.get('a1')!.questions[0]!;
    p = recordAnswer(course, p, { questionId: q.id, choice: null }, 'drill', D0);
    const { [q.id]: stat, ...others } = p.questions;
    p = { ...p, questions: { ...others, 'gone-q01': stat! } };
    const plan = buildReview(course, p, addDays(D0, 1), rng());
    expect(plan.retries).toHaveLength(0);
    expect(plan.deferredParts).toEqual({ confirmUnits: 0, maintainUnits: 0, retries: 0 });
    expect(plan.deferred).toBe(0);
    expect(deferredHomeNote(plan)).toBe('');
  });
  it('出し直しの結果の文: 7日後の出し直しにも正解すると終わること。正解したのに明日また出る問題があれば、その数', () => {
    expect(retryResultNote(0)).toBe('正解した問題は、間隔を空けて（3日後・7日後）もう一度出ます。7日後の出し直しにも正解すると、その問題の出し直しは終わりです。間違えた問題は明日また出ます。');
    expect(retryResultNote(2)).toBe(`${retryResultNote(0)}ただし、正解のうち2問は、この回の定着チェック・おさらいで間違えた問題の出し直しなので、明日また出ます。`);
    expect(retryResultNote(1)).toBe(`${retryResultNote(0)}ただし、正解のうち1問は、この回の定着チェック・おさらいで間違えた問題の出し直しなので、明日また出ます。`);
  });
});

describe('模試', () => {
  const course = fixtureCourse();
  it('開き直した模試は、直前に見ていた問題から。覚えていなければ、まだ答えていない最初の問題から', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    const begin = () => startMock(start(4), 4, buildMock(course, start(4), bp, rng()), bp.minutes, 1_000);
    let p = begin();
    const m0 = p.activeMock!;
    expect(mockResumeIndex(m0)).toBe(0);
    // 1・2 問目に答えた → 3 問目から
    p = answerMock(answerMock(p, 0, 1), 1, 2);
    expect(mockResumeIndex(p.activeMock!)).toBe(2);
    // 1 問目を飛ばして 2 問目だけ答えた → 1 問目から
    expect(mockResumeIndex(answerMock(begin(), 1, 2).activeMock!)).toBe(0);
    // 直前に見ていた番号を覚えていれば、そこから（範囲の外は端に寄せる）
    expect(mockResumeIndex(p.activeMock!, 4)).toBe(4);
    expect(mockResumeIndex(p.activeMock!, 99)).toBe(m0.questionIds.length - 1);
    expect(mockResumeIndex(p.activeMock!, -3)).toBe(0);
    // 覚えた番号が整数でなければ使わない。答えの並びが短くても、答えていない最初の問題を探せる
    expect(mockResumeIndex(p.activeMock!, 2.5)).toBe(2);
    expect(mockResumeIndex(p.activeMock!, Number.NaN)).toBe(2);
    expect(mockResumeIndex({ ...p.activeMock!, answers: [1] })).toBe(1);
    // 全部答えてあれば 1 問目
    let all = p;
    for (let i = 0; i < m0.questionIds.length; i++) all = answerMock(all, i, 0);
    expect(mockResumeIndex(all.activeMock!)).toBe(0);
  });
  it('分野ごとの配分どおりに、模試専用の初見問題から組む', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    const paper = buildMock(course, start(4), bp, rng());
    expect(paper.questionIds).toHaveLength(6);
    expect(new Set(paper.questionIds).size).toBe(6);
    const qs = paper.questionIds.map((id) => course.questions.get(id)!);
    expect(qs.every((e) => e.question.pool === 'exam' && e.question.grade === 4)).toBe(true);
    expect(qs.filter((e) => e.unitId === 'a1')).toHaveLength(3);
    expect(paper.unseenIds).toHaveLength(6);
  });
  it('3級の模試は 3級の単元を中心に、4級の範囲も含める', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 3)!;
    const paper = buildMock(course, start(3), bp, rng());
    expect(paper.questionIds).toHaveLength(8);
    const byUnit = (u: string) => paper.questionIds.filter((id) => course.questions.get(id)!.unitId === u).length;
    expect(byUnit('b1')).toBeGreaterThanOrEqual(3); // summary 4 問のうち 3 分の 2 以上
    expect(byUnit('a1') + byUnit('b1')).toBe(4);
    expect(byUnit('a2')).toBe(2);
    expect(byUnit('b2')).toBe(2);
  });
  it('2 回目は、まだ出ていない模試専用問題を優先し、初見の数を正しく数える', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    let p = start(4);
    const first = buildMock(course, p, bp, rng());
    p = startMock(p, 4, first, bp.minutes, 1000);
    first.questionIds.forEach((id, i) => {
      p = answerMock(p, i, course.questions.get(id)!.question.answer);
    });
    const done = finishMock(course, p, 1000 + 60_000, D0);
    expect(done.result).toMatchObject({ correct: 6, unseen: 6, unseenCorrect: 6, seconds: 60 });
    expect(done.progress.activeMock).toBeUndefined();
    const second = buildMock(course, done.progress, bp, rng());
    // exam は各単元 5 問。1 回目に 3 問ずつ使ったので、初見は 2 問ずつ = 4 問
    expect(second.unseenIds).toHaveLength(4);
    expect(second.questionIds.filter((id) => course.questions.get(id)!.question.pool === 'exam')).toHaveLength(6);
  });
  it('未回答は不正解として採点し、復習に回す', () => {
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    let p = start(4);
    const paper = buildMock(course, p, bp, rng());
    p = startMock(p, 4, paper, bp.minutes, 0);
    const done = finishMock(course, p, 5_000_000, D0);
    expect(done.result!.correct).toBe(0);
    expect(done.result!.seconds).toBe(bp.minutes * 60); // 制限時間を超えては数えない
    expect(Object.values(done.progress.questions).filter((s) => s.review).length).toBe(6);
  });
});

describe('今日の一歩', () => {
  const course = fixtureCourse();
  it('最初は、ルートの先頭の単元から始める', () => {
    expect(planToday(course, start(3), D0, rng())[0]).toEqual({ kind: 'unit', unitId: 'a1', phase: 'start' });
  });
  it('目標が 4級なら、ルートは 4級の単元だけ', () => {
    expect(routeUnits(course, 4).map((u) => u.id)).toEqual(['a1', 'a2']);
    expect(routeUnits(course, 3).map((u) => u.id)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });
  it('学習中の単元があれば、その続きを先に出す', () => {
    const p = takeCheck(course, start(3), 'a1', D0, 3).progress;
    expect(planToday(course, p, D0, rng())[0]).toEqual({ kind: 'unit', unitId: 'a1', phase: 'continue' });
  });
  it('復習があれば最優先、そのあとに次の単元', () => {
    const p = takeCheck(course, start(3), 'a1', D0).progress;
    const steps = planToday(course, p, addDays(D0, 1), rng());
    expect(steps.map((s) => s.kind)).toEqual(['review', 'unit']);
    expect(steps[1]).toMatchObject({ unitId: 'a2', phase: 'start' });
  });
  it('3級が目標でも、4級の範囲を終えたら 4級の模試を腕試しとして勧める', () => {
    const p = passAll(course, start(3), ['a1', 'a2'], D0);
    const steps = planToday(course, p, D0, rng());
    expect(steps[0]).toEqual({ kind: 'mock', grade: 4, reason: 'milestone' });
    expect(steps[1]).toMatchObject({ kind: 'unit', unitId: 'b1' });
  });
  it('全単元に合格したら模試、安全圏に届かなければ弱点の補強、届けば受験の目安', () => {
    let p = passAll(course, start(4), ['a1', 'a2'], D0);
    expect(planToday(course, p, D0, rng())[0]).toEqual({ kind: 'mock', grade: 4, reason: 'first' });
    const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
    const paper = buildMock(course, p, bp, rng());
    const low = finishMock(course, startMock(p, 4, paper, bp.minutes, 0), 1000, D0).progress;
    const steps = planToday(course, low, D0, rng());
    expect(steps.map((s) => s.kind)).toEqual(['weak', 'mock']);
    expect(steps[0]).toMatchObject({ unitIds: ['a1', 'a2'] });
    expect(computeReadiness(course, low).ready).toBe(false);

    p = startMock(p, 4, paper, bp.minutes, 0);
    paper.questionIds.forEach((id, i) => {
      p = answerMock(p, i, course.questions.get(id)!.question.answer);
    });
    const high = finishMock(course, p, 1000, D0).progress;
    expect(planToday(course, high, D0, rng())[0]).toEqual({ kind: 'ready', grade: 4 });
    const r = computeReadiness(course, high);
    expect(r).toMatchObject({ ready: true, done: 2, total: 2, lastMockPercent: 100, lastMockUnseenPercent: 100 });
  });
  it('補習単元は、まだ確認していないものだけを案内する', () => {
    const unit = course.units.get('a1')!;
    expect(pendingRefreshers(course, start(), unit).map((u) => u.id)).toEqual(['m1']);
    const p = takeCheck(course, start(), 'm1', D0).progress;
    expect(pendingRefreshers(course, p, unit)).toHaveLength(0);
  });
});

describe('ペース', () => {
  const course = fixtureCourse();
  it('残りの目安時間と、受験日に間に合わせるための 1 日あたりの時間を出す', () => {
    const p = updateSettings(start(3), { examDate: addDays(D0, 4) });
    const pace = computePace(course, p, D0);
    expect(pace.remainingMinutes).toBe(30 + 30 + 40 + 40 + 16);
    expect(pace.daysNeeded).toBe(Math.ceil(156 / 30));
    expect(pace.daysLeft).toBe(4);
    expect(pace.requiredPerDay).toBe(39);
  });
  it('受験日の当日は、過ぎた日と分けて分かる（残りの日数が 0）', () => {
    const onTheDay = computePace(course, updateSettings(start(3), { examDate: D0 }), D0);
    expect(onTheDay.daysLeft).toBe(0);
    expect(onTheDay.requiredPerDay).toBeUndefined();
    expect(computePace(course, updateSettings(start(3), { examDate: addDays(D0, -1) }), D0).daysLeft).toBe(-1);
  });
  it('1 日に学べる量の目安を超えるペースが要るときは、難しい量だと分かるようにする', () => {
    // 残り 156 分。4 日あれば 1 日 39 分（目安の内）
    const near = computePace(course, updateSettings(start(3), { examDate: addDays(D0, 4) }), D0);
    expect(near.overload).toBeUndefined();
    // 単元の目安時間を 10 倍にした教材（残り 1,416 分）。受験日が明日なら 1 日 1,416 分で、目安を超える
    const heavy: Course = { ...course, curriculum: { ...course.curriculum, units: course.curriculum.units.map((u) => ({ ...u, minutes: u.minutes * 10 })) } };
    const tomorrow = computePace(heavy, updateSettings(start(3), { examDate: addDays(D0, 1) }), D0);
    expect(tomorrow.remainingMinutes).toBe(1416);
    expect(tomorrow.requiredPerDay).toBe(1416);
    expect(tomorrow.overload).toBe(true);
    // 目安の内に収まる日数なら、まだ「そのペースで間に合う」
    const days = Math.ceil(1416 / PACE_LIMIT_PER_DAY);
    const edge = computePace(heavy, updateSettings(start(3), { examDate: addDays(D0, days) }), D0);
    expect(edge.requiredPerDay).toBeLessThanOrEqual(PACE_LIMIT_PER_DAY);
    expect(edge.overload).toBeUndefined();
    expect(computePace(heavy, updateSettings(start(3), { examDate: addDays(D0, days - 1) }), D0).overload).toBe(true);
  });
  it('目安ちょうどの量（1 日 480 分）は「間に合う」、1 分でも超えたら「難しい量」', () => {
    // 4 単元を 236 分ずつにすると、模試の 16 分と合わせて残り 960 分。受験日が 2 日後なら、1 日ちょうど 480 分
    const sized = (minutes: number[]): Course => {
      const route = routeUnits(course, 3).map((u) => u.id);
      return { ...course, curriculum: { ...course.curriculum, units: course.curriculum.units.map((u) => ({ ...u, minutes: minutes[route.indexOf(u.id)] ?? u.minutes })) } };
    };
    const p = updateSettings(start(3), { examDate: addDays(D0, 2) });
    const exact = computePace(sized([236, 236, 236, 236]), p, D0);
    expect(exact.remainingMinutes).toBe(960);
    expect(exact.requiredPerDay).toBe(PACE_LIMIT_PER_DAY);
    expect(exact.overload).toBeUndefined();
    const over = computePace(sized([236, 236, 236, 237]), p, D0);
    expect(over.requiredPerDay).toBe(PACE_LIMIT_PER_DAY + 1);
    expect(over.overload).toBe(true);
    // 画面の文。目安ちょうどは分数を出し、超えたら数字は出さずに「8時間を超える」と書く
    const all = { available: 4, total: 4 };
    expect(paceLine(exact, all, 30)).toBe('受験予定日まであと2日。残り約16時間なので、1日480分のペースで間に合います。');
    // 残りの時間は切り上げて出す（961 分 → 約16.5時間。「約16時間を2日で、8時間を超える」と読めないように）
    expect(paceLine(over, all, 30)).toBe('受験予定日まであと2日。残りの学習は約16.5時間で、1日あたり8時間を超える計算になります。予定日までに全部を終えるのは難しい量です。');
    const oneDay = paceLine({ remainingMinutes: 485, daysNeeded: 17, finishOn: addDays(D0, 17), daysLeft: 1, requiredPerDay: 485, overload: true }, all, 30);
    expect(oneDay).toContain('残りの学習は約8.5時間で、1日あたり8時間を超える');
  });
  it('ペースの文: 受験日の当日・過ぎた日・予定日なし・学び終えたとき・教材を作っている途中', () => {
    const all = { available: 4, total: 4 };
    const onTheDay = paceLine(computePace(course, updateSettings(start(3), { examDate: D0 }), D0), all, 30);
    expect(onTheDay).toBe('今日が受験予定日です。残りの学習は約2.5時間。');
    const past = paceLine(computePace(course, updateSettings(start(3), { examDate: addDays(D0, -1) }), D0), all, 30);
    expect(past).toContain('受験予定日を過ぎています');
    expect(past).not.toContain('今日が受験予定日');
    const noDate = paceLine(computePace(course, start(3), D0), all, 30);
    expect(noDate).toMatch(/^残りの学習は約2\.5時間。1日30分のペースなら.+ごろに終わります。$/);
    // 予定日に十分間に合うとき
    expect(paceLine(computePace(course, updateSettings(start(3), { examDate: addDays(D0, 30) }), D0), all, 30)).toMatch(/^受験予定日まであと30日。今のペース（1日30分）なら.+ごろに終わります。$/);
    expect(paceLine({ remainingMinutes: 0, daysNeeded: 0, finishOn: D0, daysLeft: 0 }, all, 30)).toBe('学習ルートを最後まで進みました。');
    expect(paceLine(computePace(course, updateSettings(start(3), { examDate: D0 }), D0), { available: 2, total: 4 }, 30)).toContain('教材を作っているところです');
  });
  it('受験日を消せる', () => {
    const p = updateSettings(updateSettings(start(3), { examDate: addDays(D0, 4) }), { examDate: undefined });
    expect(p.settings.examDate).toBeUndefined();
    expect(computePace(course, p, D0).daysLeft).toBeUndefined();
  });
});

describe('バックアップ', () => {
  const course = fixtureCourse();
  it('書き出した内容を読み込むと、同じ進み具合に戻る', () => {
    const p = takeCheck(course, start(3), 'a1', D0, 1).progress;
    const restored = restore(backupOf(p));
    expect(restored).toEqual(p);
  });
  it('ファイル名に日付が入り、復元前の要約が中身と合う', () => {
    expect(backupFileName('2026-12-08')).toBe('michishirube-backup-2026-12-08.json');
    const fresh = summarizeProgress(start(3));
    expect(fresh).toMatchObject({ createdOn: D0, passedUnits: 0, answered: 0, mocks: 0, cardsLearned: 0 });
    expect(fresh.lastStudiedOn).toBeUndefined();
    const p = takeCheck(course, start(3), 'a1', addDays(D0, 2), 1).progress;
    const s = summarizeProgress(restore(backupOf(p))!);
    expect(s.passedUnits).toBe(1);
    expect(s.answered).toBe(Object.values(p.days).reduce((n, d) => n + d.answered, 0));
    expect(s.answered).toBeGreaterThan(0);
    expect(s.lastStudiedOn).toBe(addDays(D0, 2));
  });
  it('資格を選ぶ画面の記録のひとこと: 解いた問題の数と、最後の学習日（まだなら始めた日）を書く。合格した単元の数は書かない', () => {
    // 補習の単元（m1）にも合格した記録: 要約の「合格した単元」は補習も数えるので、学習ルートの単元だけを数える最初の画面とは数が合わない
    const p = passAll(course, start(3), ['m1', 'a1'], addDays(D0, 2));
    const s = summarizeProgress(p);
    expect(s.passedUnits).toBe(2);
    expect(computeReadiness(course, p).done).toBe(1);
    expect(recordLine(s)).toBe(`この端末に記録があります（解いた問題 ${s.answered}問・最後の学習日 2026/11/28）。`);
    expect(recordLine(s)).not.toContain('単元');
    expect(recordLine({ answered: 120, lastStudiedOn: '2026-12-01', createdOn: '2026-11-01' })).toBe('この端末に記録があります（解いた問題 120問・最後の学習日 2026/12/01）。');
    expect(recordLine(summarizeProgress(start(3)))).toBe('この端末に記録があります（解いた問題 0問・始めた日 2026/11/26）。');
  });
  it('壊れたデータは受け付けない・一部が壊れていても落ちない', () => {
    expect(importBackup('こんにちは')).toBeNull();
    expect(importBackup('{"version":2}')).toBeNull();
    const p = sanitizeProgress({ version: 1, settings: { goal: 9 }, units: { a1: { status: 'bogus' }, a2: { status: 'passed' } }, mocks: [{}], questions: { x: 1 } });
    expect(p).not.toBeNull();
    expect(p!.settings.goal).toBe(3);
    expect(Object.keys(p!.units)).toEqual(['a2']);
    expect(p!.units.a2!.confirmDue).toBeDefined();
    expect(p!.mocks).toHaveLength(0);
  });
});

describe('類題', () => {
  const course = fixtureCourse({ withGenerators: true });
  const fixedQ = course.content.get('a1')!.questions[2]!; // a1-q03（類題で置き換えられる）
  it('問題番号から類題を再現でき、記録はジェネレーター単位にまとめる', () => {
    const q = makeQuestion(course.generators.get('a1-add')!, 123);
    expect(lookup(course, q.id)?.question).toEqual(q);
    expect(lookup(course, q.id)?.unitId).toBe('a1');
    expect(statKey(q.id)).toBe('gen:a1-add');
    const p = recordAnswer(course, start(), { questionId: q.id, choice: (q.answer + 1) % 4 }, 'drill', D0);
    expect(p.questions['gen:a1-add']).toMatchObject({ seen: 1, correct: 0, review: { stage: 0 } });
    expect(Object.keys(p.questions).some((k) => k.includes('~'))).toBe(false);
  });
  it('置き換え先のある問題を間違えると、出し直しは同じ技能の類題になり、正解でもとの問題の復習が進む', () => {
    let p = recordAnswer(course, start(), { questionId: fixedQ.id, choice: null }, 'check', D0);
    const day1 = addDays(D0, 1);
    const plan = buildReview(course, p, day1, rng());
    expect(plan.retries).toHaveLength(1);
    const item = plan.retries[0]!;
    expect(isVariant(item.question.id)).toBe(true);
    expect(item.reviewKey).toBe(fixedQ.id);
    p = recordAnswer(course, p, { questionId: item.question.id, choice: item.question.answer }, 'review', day1, item.reviewKey);
    expect(p.questions[fixedQ.id]!.review).toEqual({ stage: 1, due: addDays(day1, 3) });
  });
  it('出し直しが類題になる問題は、定着チェック・おさらいで正解しても、出し直しを進めない（数値の違う問題として出し直す）', () => {
    // 固定の問題（類題で置き換えられる）を間違える。出し直しは、翌日に類題で出る
    const p = recordAnswer(course, start(), { questionId: fixedQ.id, choice: null }, 'drill', D0);
    const day1 = addDays(D0, 1);
    for (const context of ['confirm', 'maintain'] as const) {
      const after = recordAnswer(course, p, { questionId: fixedQ.id, choice: fixedQ.answer }, context, day1);
      expect(after.questions[fixedQ.id]!.review).toEqual({ stage: 0, due: day1 });
      expect(buildReview(course, after, day1, rng()).retries.map((r) => r.reviewKey)).toEqual([fixedQ.id]);
    }
    // 類題そのものの出し直し（ジェネレーター単位）も同じ。おさらいの類題に正解しても、出し直しは別に出る
    const v = makeQuestion(course.generators.get('a1-add')!, 7);
    const q = recordAnswer(course, start(), { questionId: v.id, choice: null }, 'drill', D0);
    const other = makeQuestion(course.generators.get('a1-add')!, 8);
    const after = recordAnswer(course, q, { questionId: other.id, choice: other.answer }, 'maintain', day1);
    expect(after.questions['gen:a1-add']!.review).toEqual({ stage: 0, due: day1 });
  });
  it('定着チェックに入った問題の出し直しが類題になるときは、同じ回に類題を出す（終えた直後に、その類題だけの復習が出ない）', () => {
    // a1-q03 を除く 5 問で確認テストに合格（定着チェックは、残りの 3 問。a1-q03 が入る）。a1-q03 は練習で間違えておく
    const practice = course.content.get('a1')!.questions.filter((x) => x.pool === 'practice');
    const five = practice.filter((x) => x.id !== fixedQ.id).slice(0, RULES.checkSize);
    let p = completeCheck(course, start(), 'a1', five.map((x) => ({ questionId: x.id, choice: x.answer })), D0).progress;
    p = recordAnswer(course, p, { questionId: fixedQ.id, choice: null }, 'drill', D0);
    const day1 = addDays(D0, 1);
    const plan = buildReview(course, p, day1, rng());
    const asked = plan.confirms[0]!.questions;
    expect(asked.map((x) => x.id)).toContain(fixedQ.id);
    // 出し直しは類題（別の問題）なので、同じ回に出す
    expect(plan.retries.map((r) => r.reviewKey)).toEqual([fixedQ.id]);
    expect(isVariant(plan.retries[0]!.question.id)).toBe(true);
    const retry = plan.retries[0]!;
    // 定着チェックで正解しても、出し直しは進めない。類題に正解して進む（1 回だけ）。終えたあとに、復習は残らない
    let ok = completeConfirm(course, p, 'a1', asked.map((x) => ({ questionId: x.id, choice: x.answer })), day1).progress;
    expect(ok.questions[fixedQ.id]!.review).toEqual({ stage: 0, due: day1 });
    ok = recordAnswer(course, ok, { questionId: retry.question.id, choice: retry.question.answer }, 'review', day1, retry.reviewKey);
    expect(ok.questions[fixedQ.id]!.review).toEqual({ stage: 1, due: addDays(day1, 3) });
    expect(heldBackCount(ok, [fixedQ.id])).toBe(0);
    expect(reviewQuestionCount(buildReview(course, ok, day1, rng()))).toBe(0);
    // 定着チェックで間違えたら翌日に回り、同じ回の類題に正解しても、翌日のまま
    let ng = completeConfirm(course, p, 'a1', asked.map((x) => ({ questionId: x.id, choice: x.id === fixedQ.id ? null : x.answer })), day1).progress;
    expect(ng.questions[fixedQ.id]!.review).toEqual({ stage: 0, due: addDays(day1, 1) });
    ng = recordAnswer(course, ng, { questionId: retry.question.id, choice: retry.question.answer }, 'review', day1, retry.reviewKey);
    expect(ng.questions[fixedQ.id]!.review).toEqual({ stage: 0, due: addDays(day1, 1) });
    // 類題に正解したのに、明日また出る（結果の文に、その数を添える）
    expect(heldBackCount(ng, [fixedQ.id])).toBe(1);
  });
  it('類題を間違えると、ジェネレーター単位で出し直しに入り、次は別の数値の類題が出る', () => {
    const q = makeQuestion(course.generators.get('a1-add')!, 7);
    const p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'drill', D0);
    const plan = buildReview(course, p, addDays(D0, 1), seededRng(9));
    expect(plan.retries).toHaveLength(1);
    expect(plan.retries[0]!.reviewKey).toBe('gen:a1-add');
    expect(plan.retries[0]!.question.id).not.toBe(q.id);
  });
  it('補強ドリルには類題が混ざる', () => {
    const qs = pickDrillQuestions(course, start(), ['a1'], 10, rng());
    expect(qs).toHaveLength(10);
    expect(qs.filter((q) => isVariant(q.id)).length).toBeGreaterThanOrEqual(5);
    expect(qs.every((q) => q.pool === 'practice')).toBe(true);
  });
});

describe('定着後のおさらい', () => {
  const course = fixtureCourse({ withGenerators: true });
  function mastered(): Progress {
    const passed = takeCheck(course, start(), 'a1', D0).progress;
    const qs = pickConfirmQuestions(course, passed, 'a1', rng());
    return completeConfirm(course, passed, 'a1', qs.map((q) => ({ questionId: q.id, choice: q.answer })), addDays(D0, 1)).progress;
  }
  it('定着すると14日後におさらいが入り、全問正解で次は30日後', () => {
    const p = mastered();
    const day1 = addDays(D0, 1);
    expect(unitProgress(p, 'a1').maintain).toEqual({ stage: 0, due: addDays(day1, 14) });
    expect(buildReview(course, p, addDays(day1, 13), rng()).maintenance).toHaveLength(0);
    const due = addDays(day1, 14);
    const plan = buildReview(course, p, due, rng());
    expect(plan.maintenance).toHaveLength(1);
    const items = plan.maintenance[0]!.items;
    expect(items).toHaveLength(RULES.maintainSize);
    const ok = completeMaintenance(course, p, 'a1', items.map((it) => ({ questionId: it.question.id, choice: it.question.answer, reviewKey: it.reviewKey })), due);
    expect(ok.passed).toBe(true);
    expect(unitProgress(ok.progress, 'a1').maintain).toEqual({ stage: 1, due: addDays(due, 30) });
    expect(unitProgress(ok.progress, 'a1').status).toBe('mastered');
  });
  it('間違えると14日に戻し、間違えた問題は出し直しにも入る（定着の状態は下げない）', () => {
    const p = mastered();
    const due = addDays(D0, 15);
    const items = buildReview(course, p, due, rng()).maintenance[0]!.items;
    const ng = completeMaintenance(course, p, 'a1', items.map((it, i) => ({ questionId: it.question.id, choice: i === 0 ? null : it.question.answer, reviewKey: it.reviewKey })), due);
    expect(ng.passed).toBe(false);
    expect(unitProgress(ng.progress, 'a1')).toMatchObject({ status: 'mastered', maintain: { stage: 0, due: addDays(due, 14) } });
    expect(buildReview(course, ng.progress, addDays(due, 1), rng()).retries).toHaveLength(1);
  });
  it('同じ日におさらいを 2 回終えても（別のタブ）、進むのは 1 段階だけ。間違えたときは、これまでどおり14日に戻す', () => {
    const p = mastered();
    const due = addDays(D0, 15);
    const items = buildReview(course, p, due, rng()).maintenance[0]!.items;
    const right = items.map((it) => ({ questionId: it.question.id, choice: it.question.answer, reviewKey: it.reviewKey }));
    const wrong = items.map((it, i) => ({ questionId: it.question.id, choice: i === 0 ? null : it.question.answer, reviewKey: it.reviewKey }));
    // 全問正解 → 全問正解: 2 回目は進めない（30日後のまま）
    const first = completeMaintenance(course, p, 'a1', right, due);
    const once = first.progress;
    expect(first).toMatchObject({ passed: true, applied: true, nextInDays: 30 });
    expect(unitProgress(once, 'a1').maintain).toEqual({ stage: 1, due: addDays(due, 30) });
    const twice = completeMaintenance(course, once, 'a1', right, due);
    expect(twice.passed).toBe(true);
    expect(twice.applied).toBe(false);
    expect(twice.nextInDays).toBeUndefined();
    expect(unitProgress(twice.progress, 'a1').maintain).toEqual({ stage: 1, due: addDays(due, 30) });
    // 予定は変えなくても、答えは記録する
    for (const it of items) {
      const key = statKey(it.question.id);
      expect(twice.progress.questions[key]!.seen).toBe(once.questions[key]!.seen + 1);
    }
    // 全問正解 → 間違い: 14日に戻す
    const thenWrong = completeMaintenance(course, once, 'a1', wrong, due);
    expect(thenWrong).toMatchObject({ passed: false, applied: true, nextInDays: 14 });
    expect(unitProgress(thenWrong.progress, 'a1').maintain).toEqual({ stage: 0, due: addDays(due, 14) });
    // 間違い → 全問正解: 14日のまま（その日の間違いを、取り消さない）。結果の文も、次の予定を「延びた」とは書かない
    const failed = completeMaintenance(course, p, 'a1', wrong, due).progress;
    const thenRight = completeMaintenance(course, failed, 'a1', right, due);
    expect(thenRight).toMatchObject({ passed: true, applied: false });
    expect(thenRight.nextInDays).toBeUndefined();
    expect(unitProgress(thenRight.progress, 'a1').maintain).toEqual({ stage: 0, due: addDays(due, 14) });
    // 日が来れば、次の全問正解で進む。いちばん長い間隔（60日）まで進んだあとは、全問正解でも60日のまま
    const later = addDays(due, 30);
    const third = completeMaintenance(course, twice.progress, 'a1', right, later);
    expect(third).toMatchObject({ applied: true, nextInDays: 60 });
    expect(unitProgress(third.progress, 'a1').maintain).toEqual({ stage: 2, due: addDays(later, 60) });
    const last = addDays(later, 60);
    const fourth = completeMaintenance(course, third.progress, 'a1', right, last);
    expect(fourth).toMatchObject({ applied: true, nextInDays: 60 });
    expect(unitProgress(fourth.progress, 'a1').maintain).toEqual({ stage: 2, due: addDays(last, 60) });
  });
  it('おさらいの結果の文: 次のおさらいまでの日数を書く。予定を変えなかったときは、変えていないと書く', () => {
    expect(maintainResultNote(true, 30)).toBe('忘れていませんでした。次のおさらいは、30日後に出します。');
    expect(maintainResultNote(true, 60)).toBe('忘れていませんでした。次のおさらいは、60日後に出します。');
    expect(maintainResultNote(false, 14)).toBe('少し忘れかけています。間違えた問題は明日また出し、次のおさらいは14日後に出します。');
    expect(maintainResultNote(true)).toBe('忘れていませんでした。この単元のおさらいは、今日もう済んでいるので（別のタブで終えたときなど）、次の予定は変えていません。');
    expect(maintainResultNote(false)).toBe('少し忘れかけています。間違えた問題は明日また出します。');
  });
  it('同じ単元の定着チェックを 2 回終えても（別のタブ）、単元の状態は 1 回目の結果のまま。結果の文も、変えていないと書く', () => {
    const passed = takeCheck(course, start(), 'a1', D0).progress;
    const day1 = addDays(D0, 1);
    const qs = pickConfirmQuestions(course, passed, 'a1', rng());
    const right = qs.map((q) => ({ questionId: q.id, choice: q.answer }));
    const wrong = qs.map((q) => ({ questionId: q.id, choice: null }));
    // 合格 → 不合格: 定着のまま。間違えた問題は、明日の出し直しに入る
    const ok = completeConfirm(course, passed, 'a1', right, day1);
    expect(ok).toMatchObject({ passed: true, applied: true });
    // 定着チェックは、おさらいの日数を返さない（日数を返すのは completeMaintenance だけ）
    expect(ok.nextInDays).toBeUndefined();
    const again = completeConfirm(course, ok.progress, 'a1', wrong, day1);
    expect(again).toMatchObject({ passed: false, applied: false });
    expect(unitProgress(again.progress, 'a1')).toMatchObject({ status: 'mastered', maintain: { stage: 0, due: addDays(day1, 14) } });
    expect(buildReview(course, again.progress, addDays(day1, 1), rng()).retries).toHaveLength(qs.length);
    // 不合格 → 合格: 学習中のまま
    const ng = completeConfirm(course, passed, 'a1', wrong, day1);
    expect(ng).toMatchObject({ passed: false, applied: true });
    expect(ng.nextInDays).toBeUndefined();
    const after = completeConfirm(course, ng.progress, 'a1', right, day1);
    expect(after).toMatchObject({ passed: true, applied: false });
    expect(unitProgress(after.progress, 'a1').status).toBe('learning');
    // 結果の文
    expect(confirmResultNote(true, true)).toBe('日を空けても解けました。この単元は定着です。');
    expect(confirmResultNote(false, true)).toBe('今回は届きませんでした。学習中に戻します。教材を見直して、確認テストからやり直しましょう。');
    expect(confirmResultNote(true, false)).toBe('この単元の定着チェックは、もう済んでいます（別のタブで終えたときなど）。今回の結果では、単元の状態を変えていません。');
    expect(confirmResultNote(false, false)).toBe(confirmResultNote(true, false));
  });
  it('おさらいに入った問題の出し直しが類題になるときは、出し直しを外さない（数値の違う問題なので、両方出す）', () => {
    // a1 が定着したあと、a1-q03（類題で置き換えられる）を練習で間違える。ほかの問題は、よく見たことにする
    let p = mastered();
    const day1 = addDays(D0, 1);
    const fixed = course.content.get('a1')!.questions.find((q) => q.id === 'a1-q03')!;
    p = recordAnswer(course, p, { questionId: fixed.id, choice: null }, 'drill', day1);
    for (const q of course.content.get('a1')!.questions.filter((x) => x.pool === 'practice' && x.id !== fixed.id)) {
      for (let i = 0; i < 4; i++) p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'drill', day1);
    }
    const due = addDays(day1, 14);
    const plan = buildReview(course, p, due, rng());
    const items = plan.maintenance[0]!.items;
    // おさらいは、類題 1 問と、見た回数のいちばん少ない固定の問題（a1-q03）
    expect(items.map((it) => (isVariant(it.question.id) ? 'variant' : it.question.id)).sort()).toEqual(['a1-q03', 'variant']);
    // a1-q03 の出し直しは、類題で出る。おさらいの a1-q03 とは別の問題なので、同じ回に出す
    expect(plan.retries.map((r) => r.reviewKey)).toEqual(['a1-q03']);
    expect(isVariant(plan.retries[0]!.question.id)).toBe(true);
    // おさらいで a1-q03 に正解しても、出し直しは進めない。類題に正解して、はじめて進む（1 回だけ）
    let done = completeMaintenance(course, p, 'a1', items.map((it) => ({ questionId: it.question.id, choice: it.question.answer, reviewKey: it.reviewKey })), due).progress;
    expect(done.questions['a1-q03']!.review).toEqual({ stage: 0, due: addDays(day1, 1) });
    const retry = plan.retries[0]!;
    done = recordAnswer(course, done, { questionId: retry.question.id, choice: retry.question.answer }, 'review', due, retry.reviewKey);
    expect(done.questions['a1-q03']!.review).toEqual({ stage: 1, due: addDays(due, 3) });
  });
  it('おさらいが入る前に定着した単元にも、読み込み時に予定を付ける', () => {
    const p = mastered();
    const { maintain: _m, ...rest } = p.units.a1!;
    const old = { ...p, units: { ...p.units, a1: rest } };
    const restored = sanitizeProgress(JSON.parse(JSON.stringify(old)));
    expect(restored!.units.a1!.maintain).toEqual({ stage: 0, due: addDays(p.units.a1!.masteredOn!, 14) });
  });
});

describe('暗記カード', () => {
  const course = fixtureCourse();
  it('今日のカードは、学習を始めた単元から（まだ無ければ最初の単元から）', () => {
    expect(startedUnitIds(course, start())).toEqual(['a1']);
    const p = takeCheck(course, start(), 'a1', D0, 3).progress; // a1 を学習中に
    const p2 = { ...p, units: { ...p.units, b1: { status: 'learning' as const, attempts: 0, visited: [] } } };
    expect(startedUnitIds(course, p2)).toEqual(['a1', 'b1']);
    const session = buildCardSession(course, p2, D0, { kind: 'today' }, rng());
    expect(session).toHaveLength(RULES.cardNewPerSession); // 新しいカードは上限まで
    expect(session.every((c) => c.id.startsWith('a1') || c.id.startsWith('b1'))).toBe(true);
  });
  it('覚えたカードは 1→3→7 日後に、もう一度のカードは同じ日に出る', () => {
    let p = start();
    p = gradeCard(p, 'a1-c01', true, D0);
    expect(p.cards['a1-c01']).toEqual({ box: 1, due: addDays(D0, 1), seen: 1 });
    p = gradeCard(p, 'a1-c01', true, addDays(D0, 1));
    expect(p.cards['a1-c01']).toEqual({ box: 2, due: addDays(D0, 4), seen: 2 });
    p = gradeCard(p, 'a1-c01', false, addDays(D0, 4));
    expect(p.cards['a1-c01']).toEqual({ box: 0, due: addDays(D0, 4), seen: 3 });
    // 箱は最大 5 まで
    for (let i = 0; i < 8; i++) p = gradeCard(p, 'a1-c02', true, D0);
    expect(p.cards['a1-c02']!.box).toBe(RULES.cardIntervals.length);
  });
  it('出す日のカードを先に、まだ先のカードは今日のカードに入れない', () => {
    let p = start();
    p = gradeCard(p, 'a1-c01', true, D0); // 明日
    p = gradeCard(p, 'a1-c02', false, D0); // 今日
    const today = buildCardSession(course, p, D0, { kind: 'today' }, rng()).map((c) => c.id);
    expect(today[0]).toBe('a1-c02');
    expect(today).not.toContain('a1-c01');
    const tomorrow = buildCardSession(course, p, addDays(D0, 1), { kind: 'today' }, rng()).map((c) => c.id);
    expect(tomorrow.slice(0, 2).sort()).toEqual(['a1-c01', 'a1-c02']);
    expect(cardCounts(course, p, ['a1'], addDays(D0, 1))).toMatchObject({ total: 6, due: 2, fresh: 4 });
  });
  it('「今日」の入口に出す枚数は、今日のカードの束の枚数と同じ（新しいカードと1回の枚数の上限を含む）', () => {
    const same = (p: Progress, day: string) => expect(todayCardCount(course, p, day)).toBe(buildCardSession(course, p, day, { kind: 'today' }, rng()).length);
    let p = start();
    same(p, D0);
    expect(todayCardCount(course, p, D0)).toBe(6); // a1 の新しいカード 6 枚（上限 8 の内）
    p = gradeCard(p, 'a1-c01', true, D0);
    p = gradeCard(p, 'a1-c02', false, D0);
    same(p, D0);
    same(p, addDays(D0, 1));
    // 始めた単元を増やし、出す日のカードを 1 回の枚数より多くする
    const learning = { status: 'learning' as const, attempts: 0, visited: [] };
    p = { ...p, units: { ...p.units, a1: learning, b1: learning } };
    same(p, D0);
    for (const id of ['a1', 'b1']) for (const c of course.decks.get(id)!) p = gradeCard(p, c.id, false, D0);
    expect(cardCounts(course, p, startedUnitIds(course, p), D0).due).toBe(18);
    expect(todayCardCount(course, p, D0)).toBe(RULES.cardSessionSize);
    same(p, D0);
    // 出す日のカードが少し、新しいカードが多いとき（新しいカードは上限まで）
    let q: Progress = { ...start(), units: { b1: learning } };
    q = gradeCard(q, 'b1-c01', false, D0);
    same(q, D0);
    expect(todayCardCount(course, q, D0)).toBe(1 + RULES.cardNewPerSession);
  });
  it('単元を選んだときは、まだ先のカードも含めて全部めくれる', () => {
    let p = start();
    for (const c of course.decks.get('b1')!) p = gradeCard(p, c.id, true, D0);
    expect(buildCardSession(course, p, D0, { kind: 'today' }, rng())).toHaveLength(6); // b1 は始めていないので a1 の新しいカードだけ
    expect(buildCardSession(course, p, D0, { kind: 'unit', unitId: 'b1' }, rng(), 50)).toHaveLength(12);
  });
  it('流し見は箱を動かさず、初めてのカードは翌日に確かめる', () => {
    let p = markCardSeen(start(), 'a1-c03', D0);
    expect(p.cards['a1-c03']).toEqual({ box: 0, due: addDays(D0, 1), seen: 1 });
    p = gradeCard(p, 'a1-c03', true, addDays(D0, 1));
    p = markCardSeen(p, 'a1-c03', addDays(D0, 1));
    expect(p.cards['a1-c03']).toMatchObject({ box: 1, seen: 3 });
  });
  it('バックアップに含まれ、読み込み時に範囲外の値は直す', () => {
    const p = gradeCard(start(), 'a1-c01', true, D0);
    expect(restore(backupOf(p))!.cards).toEqual(p.cards);
    const broken = sanitizeProgress({ ...JSON.parse(backupOf(p)).records.toukei, cards: { x: { box: 99, due: D0, seen: 1 }, y: { box: 1, due: 'bad' } } });
    expect(broken!.cards).toEqual({ x: { box: RULES.cardIntervals.length, due: D0, seen: 1 } });
  });
});

describe('級が 1 つだけの資格', () => {
  const course = oneGradeCourse();
  const bp = course.curriculum.mocks[0]!;
  const begin = (): Progress => updateSettings(emptyProgress(D0, 1), { onboarded: true, minutesPerDay: 30 });

  it('最初の目標は、渡した級になる（省くと 3級: 統計検定の既定）', () => {
    expect(emptyProgress(D0, 1).settings.goal).toBe(1);
    expect(emptyProgress(D0).settings.goal).toBe(3);
  });
  it('ルートは補習を除くすべての単元で、途中の腕試しの模試は出ない', () => {
    expect(routeUnits(course, 1).map((u) => u.id)).toEqual(['g1', 'g2', 'k1']);
    let p = begin();
    for (const id of ['g1', 'g2', 'k1']) {
      const steps = planToday(course, p, D0, rng());
      expect(steps.some((s) => s.kind === 'mock'), id).toBe(false);
      expect(steps.find((s) => s.kind === 'unit')).toMatchObject({ unitId: id, phase: 'start' });
      p = takeCheck(course, p, id, D0).progress;
    }
    expect(planToday(course, p, D0, rng())[0]).toEqual({ kind: 'mock', grade: 1, reason: 'first' });
  });
  it('模試は、同じ級の単元から偏りなく取る（3 分の 2 の規則は働かない）', () => {
    const paper = buildMock(course, begin(), bp, rng());
    const byUnit = (u: string) => paper.questionIds.filter((id) => course.questions.get(id)!.unitId === u).length;
    expect(paper.questionIds).toHaveLength(6);
    expect([byUnit('k1'), byUnit('g1'), byUnit('g2')]).toEqual([2, 2, 2]);
    expect(paper.questionIds.every((id) => course.questions.get(id)!.question.pool === 'exam')).toBe(true);
  });
  it("order: 'domain' の模試は、配分に書いた分野の順（本試験の出題順）に並べ、分野の中は学習順にする", () => {
    const units = (ids: string[]) => ids.map((id) => course.questions.get(id)!.unitId);
    expect(units(buildMock(course, begin(), bp, rng()).questionIds)).toEqual(['k1', 'k1', 'g1', 'g1', 'g2', 'g2']);
    // order が無ければ、これまでどおり学習順（カリキュラムの単元の順）
    const { order: _order, ...plain } = bp;
    expect(units(buildMock(course, begin(), plain, rng()).questionIds)).toEqual(['g1', 'g1', 'g2', 'g2', 'k1', 'k1']);
  });
});

describe('模試を組めるかどうか', () => {
  it('すべての分野で配分どおりの数をまかなえれば、組める', () => {
    const two = fixtureCourse();
    expect(two.curriculum.mocks.map((m) => mockAvailable(two, m))).toEqual([true, true]);
    const one = oneGradeCourse();
    expect(mockAvailable(one, one.curriculum.mocks[0]!)).toBe(true);
  });
  it('問題の数は、模試専用でない問題も含めて数える（ちょうど足りれば組めて、1 問でも足りなければ組めない）', () => {
    const course = oneGradeCourse();
    const bp = course.curriculum.mocks[0]!;
    // 権利関係の単元 k1 は、練習用 8 問 + 模試専用 3 問 = 11 問
    const exact = { ...bp, questions: 15, domains: { kenri: 11, gyoho: 4 } };
    expect(mockAvailable(course, exact)).toBe(true);
    expect(buildMock(course, emptyProgress(D0, 1), exact, rng()).questionIds).toHaveLength(15);
    const short = { ...bp, questions: 16, domains: { kenri: 12, gyoho: 4 } };
    expect(mockAvailable(course, short)).toBe(false);
    expect(buildMock(course, emptyProgress(D0, 1), short, rng()).questionIds.length).toBeLessThan(16);
  });
  it('教材がまだ無い分野があれば、組めない', () => {
    const course = oneGradeCourse({ missing: ['k1'] });
    expect(mockAvailable(course, course.curriculum.mocks[0]!)).toBe(false);
  });
  it('補習の単元と、範囲外の級の単元の問題は数えない', () => {
    const course = fixtureCourse();
    const bp4 = course.curriculum.mocks.find((m) => m.grade === 4)!;
    // 補習 m1（分野 math）には 6 問あるが、模試には出さない
    expect(mockAvailable(course, { ...bp4, questions: 7, domains: { ...bp4.domains, math: 1 } })).toBe(false);
    // 分野 inference の単元は 3級の b2 だけ。4級の模試には出せないが、3級の模試には出せる
    expect(mockAvailable(course, { ...bp4, questions: 7, domains: { ...bp4.domains, inference: 1 } })).toBe(false);
    expect(mockAvailable(course, { ...bp4, grade: 3, questions: 7, domains: { ...bp4.domains, inference: 1 } })).toBe(true);
  });
  it('組めない模試は、今日の一歩として勧めない', () => {
    // 総仕上げの模試
    const one = oneGradeCourse({ missing: ['k1'] });
    let p = updateSettings(emptyProgress(D0, 1), { onboarded: true, minutesPerDay: 30 });
    p = passAll(one, p, ['g1', 'g2'], D0);
    expect(planToday(one, p, D0, rng()).some((s) => s.kind === 'mock')).toBe(false);
    // 途中の腕試しの模試（4級の模試を組めなくする）
    const two = fixtureCourse();
    const bp4 = two.curriculum.mocks.find((m) => m.grade === 4)!;
    const done4 = passAll(two, start(3), ['a1', 'a2'], D0);
    expect(planToday(two, done4, D0, rng())[0]).toEqual({ kind: 'mock', grade: 4, reason: 'milestone' });
    bp4.domains = { summary: 99 };
    expect(planToday(two, done4, D0, rng())[0]).toMatchObject({ kind: 'unit', unitId: 'b1' });
    // 受け直し: 弱点の補強は勧めるが、模試は勧めない
    const again = fixtureCourse();
    const bp = again.curriculum.mocks.find((m) => m.grade === 4)!;
    const all4 = passAll(again, start(4), ['a1', 'a2'], D0);
    const low = finishMock(again, startMock(all4, 4, buildMock(again, all4, bp, rng()), bp.minutes, 0), 1000, D0).progress;
    expect(planToday(again, low, D0, rng()).map((s) => s.kind)).toEqual(['weak', 'mock']);
    bp.domains = { summary: 99 };
    expect(planToday(again, low, D0, rng()).map((s) => s.kind)).toEqual(['weak']);
  });
});

describe('教材がまだ無い単元（作成中の資格）', () => {
  const begin = (): Progress => updateSettings(emptyProgress(D0, 1), { onboarded: true, minutesPerDay: 30 });
  /** 模試を受けて、全問正解で終える */
  const aceMock = (course: Course, p: Progress): Progress => {
    const bp = course.curriculum.mocks.find((m) => m.grade === p.settings.goal)!;
    const paper = buildMock(course, p, bp, rng());
    let q = startMock(p, bp.grade, paper, bp.minutes, 0);
    paper.questionIds.forEach((id, i) => {
      q = answerMock(q, i, course.questions.get(id)!.question.answer);
    });
    return finishMock(course, q, 1000, D0).progress;
  };

  it('教材の無い単元へは進ませず、次の、教材のある単元を出す', () => {
    const course = oneGradeCourse({ missing: ['g2'] });
    let p = begin();
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'unit', unitId: 'g1', phase: 'start' }]);
    p = takeCheck(course, p, 'g1', D0).progress;
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'unit', unitId: 'k1', phase: 'start' }]);
    // 学習中の単元の続きも、これまでどおり出す
    const retrying = takeCheck(course, p, 'k1', D0, 3).progress;
    expect(planToday(course, retrying, D0, rng())).toEqual([{ kind: 'unit', unitId: 'k1', phase: 'continue' }]);
  });
  it('教材のある単元を終えたら、準備中の単元の数を添えて休みにする（総仕上げの模試・受験の目安へは進めない）', () => {
    const course = oneGradeCourse({ missing: ['g2'] });
    const p = passAll(course, begin(), ['g1', 'k1'], D0);
    // 模試そのものは組めるが、ルートの途中なので勧めない
    expect(mockAvailable(course, course.curriculum.mocks[0]!)).toBe(true);
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'rest', unready: 1 }]);
    // 模試を自分で受けて安全圏に届いても、「受験の目安に届いた」とは言わない
    const aced = aceMock(course, p);
    expect(planToday(course, aced, D0, rng())).toEqual([{ kind: 'rest', unready: 1 }]);
    expect(computeReadiness(course, aced)).toMatchObject({ total: 3, available: 2, done: 2, lastMockPercent: 100, ready: false });
    // 復習があれば、復習が先
    const steps = planToday(course, p, addDays(D0, 1), rng());
    expect(steps.map((s) => s.kind)).toEqual(['review', 'rest']);
    expect(steps[1]).toEqual({ kind: 'rest', unready: 1 });
  });
  it('教材が 1 つも無ければ、最初から準備中になる', () => {
    const course = oneGradeCourse({ missing: ['g1', 'g2', 'k1'] });
    expect(planToday(course, begin(), D0, rng())).toEqual([{ kind: 'rest', unready: 3 }]);
    expect(computeReadiness(course, begin())).toMatchObject({ total: 3, available: 0, done: 0, ready: false });
  });
  it('教材がそろっていれば、準備中にはしない（今日の分を終えたときの休みには、数が付かない）', () => {
    const course = oneGradeCourse();
    const p = passAll(course, begin(), ['g1', 'g2', 'k1'], D0);
    expect(computeReadiness(course, p)).toMatchObject({ total: 3, available: 3, done: 3 });
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'mock', grade: 1, reason: 'first' }]);
    // 模試を組めないときは、やることが無いので休み
    course.curriculum.mocks[0]!.domains = { kenri: 99 };
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'rest' }]);
  });
  it('前提の単元は、まだ合格していないものだけを案内する。教材の無い単元は、終えようがないので案内しない', () => {
    const full = fixtureCourse();
    // a2・b1 は a1 を、b2 は b1 を前提にしている
    expect(missingPrerequisites(full, start(), full.units.get('a1')!)).toEqual([]);
    expect(missingPrerequisites(full, start(), full.units.get('a2')!).map((u) => u.id)).toEqual(['a1']);
    expect(missingPrerequisites(full, start(), full.units.get('b2')!).map((u) => u.id)).toEqual(['b1']);
    expect(missingPrerequisites(full, passAll(full, start(), ['a1'], D0), full.units.get('a2')!)).toEqual([]);

    // a1 の教材がまだ無いコース: a1 を先に終えるようには案内しない（教材のある b1 は、これまでどおり案内する）
    const course = fixtureCourse({ missing: ['a1'] });
    expect(course.content.has('a1')).toBe(false);
    expect(missingPrerequisites(course, start(), course.units.get('a2')!)).toEqual([]);
    expect(missingPrerequisites(course, start(), course.units.get('b1')!)).toEqual([]);
    expect(missingPrerequisites(course, start(), course.units.get('b2')!).map((u) => u.id)).toEqual(['b1']);
    // 級が 1 つだけの資格でも同じ
    const one = oneGradeCourse({ missing: ['g1'] });
    expect(missingPrerequisites(one, { ...start(), settings: { ...start().settings, goal: 1 } }, one.units.get('g2')!)).toEqual([]);
    expect(missingPrerequisites(oneGradeCourse(), { ...start(), settings: { ...start().settings, goal: 1 } }, one.units.get('g2')!).map((u) => u.id)).toEqual(['g1']);
  });
  it('下の級に教材の無い単元が残っているうちは、その級の腕試しの模試を勧めず、教材のある単元を先へ進む', () => {
    const course = fixtureCourse({ missing: ['a2'] });
    const bp4 = course.curriculum.mocks.find((m) => m.grade === 4)!;
    // 4級の模試は、a1 の問題だけで組めるようにしておく（組めるのに勧めないことを確かめる）
    bp4.domains = { summary: 6 };
    expect(mockAvailable(course, bp4)).toBe(true);
    let p = passAll(course, start(3), ['a1'], D0);
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'unit', unitId: 'b1', phase: 'start' }]);
    p = passAll(course, p, ['b1', 'b2'], D0);
    expect(planToday(course, p, D0, rng())).toEqual([{ kind: 'rest', unready: 1 }]);
    expect(computeReadiness(course, p)).toMatchObject({ total: 4, available: 3, done: 3, ready: false });
  });
});
