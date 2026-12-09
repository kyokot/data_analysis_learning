import { describe, expect, it } from 'vitest';
import { addDays, diffDays } from '../src/engine/dates.ts';
import { emptyProgress, RULES, routeUnits, unitProgress, type Course, type Progress } from '../src/engine/model.ts';
import { computePace, computeReadiness, missingPrerequisites, planToday, pendingRefreshers } from '../src/engine/planner.ts';
import {
  completeCheck,
  completeConfirm,
  finishMock,
  recordAnswer,
  startMock,
  answerMock,
  updateSettings,
  type Answer,
} from '../src/engine/progress.ts';
import { seededRng } from '../src/engine/rng.ts';
import { buildMock, buildReview, mockAvailable, pickCheckQuestions, pickConfirmQuestions, pickDrillQuestions, reviewQuestionCount } from '../src/engine/select.ts';
import { exportBackup, importBackup, sanitizeProgress } from '../src/store/storage.ts';
import { backupFileName, recordLine, summarizeProgress } from '../src/store/persistence.ts';
import { fixtureCourse, oneGradeCourse } from './fixture.ts';
import { buildCardSession, cardCounts, gradeCard, markCardSeen, startedUnitIds } from '../src/engine/cards.ts';
import { completeMaintenance } from '../src/engine/progress.ts';
import { isVariant, lookup, statKey } from '../src/engine/model.ts';
import { makeQuestion } from '../src/generators/types.ts';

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
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', day);
    expect(p.questions[q.id]!.review).toBeUndefined();
  });
  it('復習で間違えると最初の間隔に戻る', () => {
    const q = course.content.get('a1')!.questions[0]!;
    let p = recordAnswer(course, start(), { questionId: q.id, choice: null }, 'check', D0);
    p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'review', addDays(D0, 1));
    p = recordAnswer(course, p, { questionId: q.id, choice: (q.answer + 1) % 4 }, 'review', addDays(D0, 4));
    expect(p.questions[q.id]!.review).toEqual({ stage: 0, due: addDays(D0, 5) });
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
  });
});

describe('模試', () => {
  const course = fixtureCourse();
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
