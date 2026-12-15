/**
 * 確認テストの流れ（答えを 1 問ごとに記録する・途中の状態と結果を覚える・結果の文を決める）と、
 * 模試の「選ばなかった問題」の数え方、1 回だけの知らせ、時計の書き方。
 */
import { describe, expect, it } from 'vitest';
import { answersRecorded, checkResultView, decideCheckAnswer, decideCheckFinish, finishedLate, repeatedCheckView } from '../src/engine/checkView.ts';
import { addDays, toDateStr } from '../src/engine/dates.ts';
import { emptyProgress, isCheckId, newCheckId, RULES, unitProgress, type Course, type Progress } from '../src/engine/model.ts';
import { answerMock, checkNeed, completeCheck, completeConfirm, failStreak, finishCheck, finishMock, isFinishedCheck, recordAnswer, recordCheckAnswer, startMock, updateSettings, type Answer } from '../src/engine/progress.ts';
import { seededRng } from '../src/engine/rng.ts';
import { buildMock, pickCheckQuestions, pickConfirmQuestions } from '../src/engine/select.ts';
import { CHECK_SESSION_KEY, createCheckSessions, decideCheckOpening, KEEP, parseCheckRecord, type CheckOpenContext, type CheckRecord, type KeyValue } from '../src/store/checkSession.ts';
import { createRecordEpochs, RECORD_EPOCH_KEY } from '../src/store/recordEpoch.ts';
import { sanitizeProgress } from '../src/store/storage.ts';
import { clock } from '../src/ui/clock.ts';
import { clearFlash, flashFor, flashMoved, setFlash } from '../src/ui/flash.ts';
import { fixtureCourse } from './fixture.ts';

const D0 = '2026-11-26';
const D1 = addDays(D0, 1);
const course = fixtureCourse();
const start = (): Progress => updateSettings(emptyProgress(D0), { onboarded: true, goal: 3, minutesPerDay: 30 });
const practiceOf = (c: Course, unitId: string) => c.content.get(unitId)!.questions.filter((q) => q.pool === 'practice');

/** 確認テストの答えを作る。wrong 問だけ間違える（先頭から） */
function answersFor(c: Course, p: Progress, unitId: string, wrong: number, seed = 42, today?: string): Answer[] {
  return pickCheckQuestions(c, p, unitId, seededRng(seed), today).map((q, i) => ({ questionId: q.id, choice: i < wrong ? (q.answer + 1) % 4 : q.answer }));
}

/** 画面と同じ順番: 1 問ごとに記録して、最後に単元の状態を決める */
function stepwise(c: Course, p: Progress, unitId: string, answers: Answer[], today: string) {
  const recorded = answers.reduce((acc, a) => recordCheckAnswer(c, acc, unitId, a, today), p);
  return finishCheck(c, recorded, unitId, answers, today);
}

describe('確認テスト: 答えを 1 問ごとに記録して、最後に単元の状態を決める', () => {
  it('同じ日のうちなら、まとめて記録したとき（completeCheck）と同じ結果になる', () => {
    // 新しい単元・学習中・合格済み・定着・補習、合格・不合格・「わからない」を混ぜて比べる
    let p = start();
    for (const [unitId, wrong, day] of [
      ['a1', 3, D0],
      ['a1', 0, D0],
      ['a1', 2, D1],
      ['m1', 0, D1],
      ['m1', 4, addDays(D0, 2)],
      ['a2', 1, addDays(D0, 2)],
      ['b1', 5, addDays(D0, 3)],
    ] as const) {
      const answers = answersFor(course, p, unitId, wrong).map((a, i) => (i === 0 && wrong > 1 ? { ...a, choice: null } : a));
      const whole = completeCheck(course, p, unitId, answers, day);
      const steps = stepwise(course, p, unitId, answers, day);
      expect(steps).toEqual(whole);
      p = whole.progress;
    }
    // 定着した単元でも同じ
    p = completeConfirm(course, p, 'a2', pickConfirmQuestions(course, p, 'a2', seededRng(1)).map((q) => ({ questionId: q.id, choice: q.answer })), addDays(D0, 3)).progress;
    expect(unitProgress(p, 'a2').status).toBe('mastered');
    for (const wrong of [0, 4]) {
      const answers = answersFor(course, p, 'a2', wrong);
      expect(stepwise(course, p, 'a2', answers, addDays(D0, 4))).toEqual(completeCheck(course, p, 'a2', answers, addDays(D0, 4)));
    }
  });
  it('finishCheck は、答えを記録しない（見た回数・その日に解いた数・復習の予定は変えない）', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const done = finishCheck(course, p, 'a1', answers, D0);
    expect(done.progress.questions).toEqual(p.questions);
    expect(done.progress.days).toEqual(p.days);
    expect(done).toMatchObject({ correct: 3, total: 5, passed: false });
    expect(unitProgress(done.progress, 'a1')).toMatchObject({ status: 'learning', attempts: 1, lastCheck: { date: D0, correct: 3, total: 5, questionIds: answers.map((a) => a.questionId) } });
  });
  it('途中でやめたテストは、解いた分の答えだけが残り、単元の状態・受けた回数・直前のテストの問題は変わらない', () => {
    const first = completeCheck(course, start(), 'a1', answersFor(course, start(), 'a1', 2), D0).progress;
    const answers = answersFor(course, first, 'a1', 1, 7);
    // 2 問だけ答えてやめる（1 問目は間違い）
    const left = answers.slice(0, 2).reduce((acc, a) => recordCheckAnswer(course, acc, 'a1', a, D0), first);
    expect(left.units).toEqual(first.units);
    expect(left.days[D0]).toEqual({ answered: first.days[D0]!.answered + 2, correct: first.days[D0]!.correct + 1 });
    // 間違えた問題は、翌日の復習に回る
    expect(left.questions[answers[0]!.questionId]!.review).toEqual({ stage: 0, due: D1 });
  });
  it('未着手の単元は、確認テストの1問目に答えた時点で学習中になる（受けた回数・直前のテストは、まだ付かない）', () => {
    const p = start();
    expect(unitProgress(p, 'a1').status).toBe('new');
    const answers = answersFor(course, p, 'a1', 1);
    const one = recordCheckAnswer(course, p, 'a1', answers[0]!, D0);
    expect(unitProgress(one, 'a1')).toMatchObject({ status: 'learning', attempts: 0 });
    expect(unitProgress(one, 'a1').lastCheck).toBeUndefined();
    // 答えの記録は、recordAnswer と同じ
    expect(one.questions).toEqual(recordAnswer(course, p, answers[0]!, 'check', D0).questions);
    expect(one.days).toEqual(recordAnswer(course, p, answers[0]!, 'check', D0).days);
    // ほかの単元には触れない
    expect(one.units['a2']).toBeUndefined();
    // 出す日の来ている復習は、確認テストで正解しても進めない（進めるのは、復習で解いたとき）
    const right = answersFor(course, p, 'a1', 0)[0]!;
    const missed = recordCheckAnswer(course, p, 'a1', { ...right, choice: null }, D0);
    expect(missed.questions[right.questionId]!.review).toEqual({ stage: 0, due: D1 });
    const again = recordCheckAnswer(course, missed, 'a1', right, D1);
    expect(again.questions[right.questionId]).toMatchObject({ seen: 2, correct: 1, review: { stage: 0, due: D1 } });
    expect(recordAnswer(course, missed, right, 'review', D1).questions[right.questionId]!.review).not.toEqual({ stage: 0, due: D1 });
  });
  it('合格に要る正解数は、問題の数に合わせて決まる', () => {
    expect([5, 4, 3, 2, 1, 0].map(checkNeed)).toEqual([4, 4, 3, 2, 1, 0]);
    expect(checkNeed(RULES.checkSize)).toBe(RULES.checkPass);
  });
});

describe('確認テストの結果の文（終えた時点で決める）', () => {
  const view = (p: Progress, unitId: string, wrong: number, day: string) => {
    const answers = answersFor(course, p, unitId, wrong);
    const recorded = answers.reduce((acc, a) => recordAnswer(course, acc, a, 'check', day), p);
    const outcome = finishCheck(course, recorded, unitId, answers, day);
    return { view: checkResultView(course, recorded, unitId, outcome, day), progress: outcome.progress };
  };
  it('合格: ふつうの単元は passed、補習の単元は support、定着している単元は mastered', () => {
    const p = start();
    expect(view(p, 'a1', 1, D0).view).toEqual({ correct: 4, total: 5, need: 4, passed: true, kind: 'passed', twice: false, doneOn: D0 });
    const m = view(p, 'm1', 0, D0);
    expect(m.view).toMatchObject({ kind: 'support', passed: true });
    // 定着している補習の単元をもう一度受けても、補習の文
    expect(view(m.progress, 'm1', 0, D1).view.kind).toBe('support');
    let q = view(p, 'a1', 0, D0).progress;
    // 合格済みの単元をもう一度受けて合格: 定着チェックの案内を出す（passed）
    expect(view(q, 'a1', 0, D0).view.kind).toBe('passed');
    q = completeConfirm(course, q, 'a1', pickConfirmQuestions(course, q, 'a1', seededRng(1)).map((x) => ({ questionId: x.id, choice: x.answer })), D1).progress;
    expect(view(q, 'a1', 0, D1).view).toMatchObject({ kind: 'mastered', passed: true, twice: false });
  });
  it('届かない: まだ合格していない単元は retry、合格済み・定着の単元は kept（合格の扱いを変えない）', () => {
    const p = start();
    expect(view(p, 'a1', 2, D0).view).toEqual({ correct: 3, total: 5, need: 4, passed: false, kind: 'retry', twice: false, doneOn: D0 });
    const passed = view(p, 'a1', 0, D0).progress;
    const kept = view(passed, 'a1', 3, D0);
    expect(kept.view).toMatchObject({ kind: 'kept', passed: false, twice: false });
    expect(unitProgress(kept.progress, 'a1').status).toBe('passed');
    // 続けて届かなくても、合格済みの単元には、教材を替える案内を出さない
    expect(view(kept.progress, 'a1', 3, D0).view).toMatchObject({ kind: 'kept', twice: false });
    // 定着している単元も同じ
    const mastered = completeConfirm(course, passed, 'a1', pickConfirmQuestions(course, passed, 'a1', seededRng(1)).map((x) => ({ questionId: x.id, choice: x.answer })), D1).progress;
    expect(unitProgress(mastered, 'a1').status).toBe('mastered');
    const keptMastered = view(mastered, 'a1', 3, D1);
    expect(keptMastered.view).toMatchObject({ kind: 'kept', passed: false, twice: false });
    expect(unitProgress(keptMastered.progress, 'a1').status).toBe('mastered');
  });
  it('「2回続けて届かない」の案内は、続けて届かなかったときだけ（受けた回数では決めない）', () => {
    const p = start();
    const first = view(p, 'a1', 2, D0);
    expect(first.view.twice).toBe(false);
    const second = view(first.progress, 'a1', 2, D0);
    expect(second.view).toMatchObject({ kind: 'retry', twice: true });
    // 合格 → 定着チェックに届かず学習中に戻る → 確認テストに 1 回届かない: 受けた回数は 2 回だが、続けて届かなかったのは 1 回
    let q = view(p, 'a1', 0, D0).progress;
    q = completeConfirm(course, q, 'a1', pickConfirmQuestions(course, q, 'a1', seededRng(1)).map((x) => ({ questionId: x.id, choice: null })), D1).progress;
    expect(unitProgress(q, 'a1')).toMatchObject({ status: 'learning', attempts: 1 });
    const again = view(q, 'a1', 2, D1);
    expect(unitProgress(again.progress, 'a1').attempts).toBe(2);
    expect(again.view).toMatchObject({ kind: 'retry', twice: false });
    expect(view(again.progress, 'a1', 2, D1).view.twice).toBe(true);
  });
  it('2 回続けて届かないとき、まだ合格していない前提の単元があれば、その単元を添える', () => {
    const p = start();
    // a2 の前提は a1（まだ合格していない）
    const first = view(p, 'a2', 3, D0);
    expect(first.view.prereq).toBeUndefined();
    expect(view(first.progress, 'a2', 3, D0).view).toMatchObject({ twice: true, prereq: 'a1' });
    // 前提に合格していれば、添えない
    const ready = view(p, 'a1', 0, D0).progress;
    const one = view(ready, 'a2', 3, D0);
    expect(view(one.progress, 'a2', 3, D0).view).toMatchObject({ twice: true });
    expect(view(one.progress, 'a2', 3, D0).view.prereq).toBeUndefined();
  });
  it('まだ合格していない前提の単元が 2 つあれば、先に書いてあるほうを添える', () => {
    // a2 の前提を a1・b1 の 2 つにした教材で確かめる
    const two: Course = { ...course, units: new Map(course.units) };
    two.units.set('a2', { ...course.units.get('a2')!, prerequisites: ['a1', 'b1'] });
    const fail = (p: Progress) => {
      const answers = answersFor(two, p, 'a2', 3);
      const outcome = completeCheck(two, p, 'a2', answers, D0);
      return { progress: outcome.progress, view: checkResultView(two, p, 'a2', outcome, D0) };
    };
    const first = fail(start());
    expect(fail(first.progress).view).toMatchObject({ twice: true, prereq: 'a1' });
  });
  it('合格済みの単元の受け直しで届かなかった回も、「続けて届かなかった」回に数える', () => {
    // 合格 → 受け直しで届かない（kept）→ 定着チェックに届かず学習中に戻る → 確認テストに届かない: 確認テストに 2 回続けて届いていないので、案内を出す
    const passed = view(start(), 'a1', 0, D0).progress;
    const kept = view(passed, 'a1', 3, D0);
    expect(kept.view).toMatchObject({ kind: 'kept', twice: false });
    const demoted = completeConfirm(course, kept.progress, 'a1', pickConfirmQuestions(course, kept.progress, 'a1', seededRng(1)).map((q) => ({ questionId: q.id, choice: (q.answer + 1) % 4 })), D1).progress;
    expect(unitProgress(demoted, 'a1').status).toBe('learning');
    expect(view(demoted, 'a1', 3, D1).view).toMatchObject({ kind: 'retry', twice: true });
  });
  it('failStreak: 合格なら 0、直前のテストにも届かなかったなら 2', () => {
    expect(failStreak({}, true)).toBe(0);
    expect(failStreak({}, false)).toBe(1);
    expect(failStreak({ lastCheck: { date: D0, correct: 4, total: 5, questionIds: [] } }, false)).toBe(1);
    expect(failStreak({ lastCheck: { date: D0, correct: 3, total: 5, questionIds: [] } }, false)).toBe(2);
    expect(failStreak({ lastCheck: { date: D0, correct: 3, total: 5, questionIds: [] } }, true)).toBe(0);
    // 問題の少ない単元は、その数に合わせた合格の線で比べる
    expect(failStreak({ lastCheck: { date: D0, correct: 3, total: 3, questionIds: [] } }, false)).toBe(1);
    expect(failStreak({ lastCheck: { date: D0, correct: 2, total: 3, questionIds: [] } }, false)).toBe(2);
  });
});

describe('確認テストの出題: 今日すでに解いた問題を後ろにする', () => {
  const ids = (p: Progress, today?: string, seed = 3) => pickCheckQuestions(course, p, 'a1', seededRng(seed), today).map((q) => q.id);
  it('今日の日付を渡さなければ、これまでと同じ選び方', () => {
    const practice = practiceOf(course, 'a1');
    let p = start();
    for (const q of practice.slice(0, 3)) p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'drill', D0);
    for (const seed of [1, 2, 3, 4, 5]) expect(ids(p, undefined, seed)).toEqual(ids(p, addDays(D0, 9), seed));
  });
  it('見た回数が少なくても、今日解いた問題は、今日解いていない問題のあとにする', () => {
    const practice = practiceOf(course, 'a1');
    expect(practice.length).toBeGreaterThanOrEqual(8);
    let p = start();
    // 前の日に、後ろの 5 問を 2 回ずつ解いた。今日、前の 3 問を 1 回ずつ解いた（解説を読んだばかり）
    for (const q of practice.slice(3)) for (let i = 0; i < 2; i++) p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'drill', D0);
    for (const q of practice.slice(0, 3)) p = recordAnswer(course, p, { questionId: q.id, choice: q.answer }, 'drill', D1);
    const today3 = new Set(practice.slice(0, 3).map((q) => q.id));
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      // 日付を渡さない（これまでの選び方）: 見た回数の少ない、今日の 3 問が入る
      expect(ids(p, undefined, seed).filter((id) => today3.has(id))).toHaveLength(3);
      // 日付を渡す: 今日解いていない 5 問だけで足りるが、基礎（難しさ 1）を 1 問は入れる決まりが先なので、今日の問題は多くて 1 問
      const picked = ids(p, D1, seed);
      expect(picked).toHaveLength(5);
      expect(picked.filter((id) => today3.has(id)).length).toBeLessThanOrEqual(1);
    }
  });
  it('直前のテストに出なかった問題を先にする順番は、変えない（今日解いていても先）', () => {
    let p = start();
    const first = answersFor(course, p, 'a1', 0);
    p = completeCheck(course, p, 'a1', first, D0).progress;
    const last = new Set(first.map((a) => a.questionId));
    const others = practiceOf(course, 'a1').filter((q) => !last.has(q.id));
    // 翌日、直前のテストに出なかった問題を解いた（定着チェックに出た、など）
    for (const q of others) p = recordAnswer(course, p, { questionId: q.id, choice: null }, 'drill', D1);
    for (const seed of [1, 2, 3]) {
      const picked = ids(p, D1, seed);
      for (const q of others) expect(picked).toContain(q.id);
    }
  });
});

describe('模試: 選ばなかった問題の数え方と、結果の日付', () => {
  const bp = course.curriculum.mocks.find((m) => m.grade === 4)!;
  const begin = (startedAt: number) => {
    const p = updateSettings(emptyProgress(D0), { onboarded: true, goal: 4, minutesPerDay: 30 });
    return startMock(p, 4, buildMock(course, p, bp, seededRng(42)), bp.minutes, startedAt);
  };
  /** D0 の朝 9:30 に始めた模試と、その 1 分後 */
  const T0 = new Date(2026, 10, 26, 9, 30).getTime();
  const soon = T0 + 60_000;
  it('答えを選ばなかった問題は「解いた問題」に数えない。見た回数と復習の予定には入れる', () => {
    expect(toDateStr(new Date(T0))).toBe(D0);
    let p = begin(T0);
    const paper = p.activeMock!.questionIds;
    // 2 問だけ答える（1 問は正解、1 問は間違い）
    p = answerMock(p, 0, course.questions.get(paper[0]!)!.question.answer);
    p = answerMock(p, 1, (course.questions.get(paper[1]!)!.question.answer + 1) % 4);
    const done = finishMock(course, p, soon, D0);
    expect(done.progress.days[D0]).toEqual({ answered: 2, correct: 1 });
    for (const id of paper) expect(done.progress.questions[id]!.seen).toBe(1);
    // 間違えた問題と、選ばなかった問題は、翌日の復習に出る
    expect(Object.values(done.progress.questions).filter((s) => s.review?.due === D1)).toHaveLength(paper.length - 1);
    expect(done.result).toMatchObject({ correct: 1, date: D0 });
  });
  it('1 問も答えなかった模試は、その日の記録を作らない（学習した日が増えない）', () => {
    const done = finishMock(course, begin(T0), soon, D0);
    expect(done.progress.days[D0]).toBeUndefined();
    expect(done.result!.correct).toBe(0);
  });
  it('模試のほかでは、「わからない」も解いた問題に数える', () => {
    const q = practiceOf(course, 'a1')[0]!;
    for (const context of ['check', 'drill', 'review', 'confirm', 'maintain'] as const) {
      expect(recordAnswer(course, start(), { questionId: q.id, choice: null }, context, D0).days[D0]).toEqual({ answered: 1, correct: 0 });
    }
  });
  it('結果の日付は、採点した日。閉じている間に時間が切れていたら、時間が切れた日', () => {
    const startedAt = new Date(2026, 10, 26, 9, 30).getTime();
    const p = begin(startedAt);
    const endsAt = p.activeMock!.endsAt;
    const day = toDateStr(new Date(startedAt));
    expect(toDateStr(new Date(endsAt))).toBe(day);
    // 時間内に終えた・時間切れと同時に採点した
    expect(finishMock(course, p, endsAt - 1000, day).result!.date).toBe(day);
    expect(finishMock(course, p, endsAt, day).result!.date).toBe(day);
    // 時間切れのあと、同じ日に採点した
    expect(finishMock(course, p, endsAt + 3_600_000, day).result!.date).toBe(day);
    // 時間切れのあと、次の日に採点した: 模試を受けた日（時間が切れた日）にする。答えの記録は、採点した日に付く
    const next = addDays(day, 1);
    const late = finishMock(course, answerMock(p, 0, course.questions.get(p.activeMock!.questionIds[0]!)!.question.answer), endsAt + 26 * 3_600_000, next);
    expect(late.result!.date).toBe(day);
    expect(late.progress.days[next]).toEqual({ answered: 1, correct: 1 });
    expect(late.progress.days[day]).toBeUndefined();
    // 日付をまたぐ模試を、時間内に終えた: 終えた日（日付が変わる前に終えたら、始めた日。時間が切れる日ではない）
    const nightStart = new Date(2026, 10, 26, 23, 50).getTime();
    const night = begin(nightStart);
    expect(toDateStr(new Date(night.activeMock!.endsAt))).toBe(next);
    expect(finishMock(course, night, nightStart + 5 * 60_000, day).result!.date).toBe(day);
    expect(finishMock(course, night, night.activeMock!.endsAt - 1000, next).result!.date).toBe(next);
  });
});

describe('確認テストの途中の状態と結果を、履歴の項目ごとに覚える', () => {
  /** 作り物の保存先。failOn に入れた操作は例外にする */
  function fakeStorage(failOn: Set<'get' | 'set' | 'remove'> = new Set()) {
    const data = new Map<string, string>();
    const calls = { set: 0, remove: 0 };
    const storage: KeyValue = {
      getItem(key) {
        if (failOn.has('get')) throw new Error('blocked');
        return data.get(key) ?? null;
      },
      setItem(key, value) {
        calls.set++;
        if (failOn.has('set')) throw new Error('quota');
        data.set(key, value);
      },
      removeItem(key) {
        calls.remove++;
        if (failOn.has('remove')) throw new Error('blocked');
        data.delete(key);
      },
    };
    return { storage, data, calls, failOn };
  }
  const base = (over: Partial<Omit<CheckRecord, 'at'>> = {}): Omit<CheckRecord, 'at'> => ({
    qualification: 'toukei',
    unitId: 'a1',
    day: D0,
    epoch: 0,
    id: 't-1',
    questionIds: ['a1-q01', 'a1-q02', 'a1-q03'],
    answers: [{ questionId: 'a1-q01', choice: 2 }],
    index: 0,
    ...over,
  });
  const result = { correct: 2, total: 3, need: 3, passed: false, kind: 'retry' as const, twice: false, doneOn: D0 };
  const full: Answer[] = [
    { questionId: 'a1-q01', choice: 2 },
    { questionId: 'a1-q02', choice: null },
    { questionId: 'a1-q03', choice: 0 },
  ];

  it('覚えたものを、同じ項目の番号で読める。別の入れ物（再読み込みのあと）からも読める', () => {
    const f = fakeStorage();
    const a = createCheckSessions(f.storage);
    expect(a.get(10)).toBeNull();
    a.put(10, base(), 1000);
    expect(a.get(10)).toEqual({ ...base(), at: 1000 });
    expect(a.get(11)).toBeNull();
    // 再読み込み: 同じ保存先から、新しく作り直す
    const b = createCheckSessions(f.storage);
    expect(b.get(10)).toEqual({ ...base(), at: 1000 });
    b.put(10, base({ answers: full.slice(0, 2), index: 1 }), 2000);
    expect(a.get(10)).toMatchObject({ index: 1, at: 2000 });
    b.put(10, base({ answers: full, index: 2, result }), 3000);
    expect(createCheckSessions(f.storage).get(10)).toEqual({ ...base({ answers: full, index: 2, result }), at: 3000 });
  });
  it('読むだけでは、何も書かない', () => {
    const f = fakeStorage();
    const s = createCheckSessions(f.storage);
    s.get(1);
    s.clear(1);
    expect(f.calls).toEqual({ set: 0, remove: 0 });
    expect(f.data.size).toBe(0);
  });
  it('忘れる（すぐにもう一度受ける）と、その項目だけが消える', () => {
    const f = fakeStorage();
    const s = createCheckSessions(f.storage);
    s.put(1, base(), 1000);
    s.put(2, base({ unitId: 'a2', questionIds: ['a2-q01'], answers: [], index: 0 }), 1001);
    s.clear(1);
    expect(s.get(1)).toBeNull();
    expect(createCheckSessions(f.storage).get(1)).toBeNull();
    expect(s.get(2)).toMatchObject({ unitId: 'a2' });
  });
  it(`最後に書いた時刻の新しい順に ${KEEP} 件だけ残す（項目の番号の大きさでは決めない）`, () => {
    const f = fakeStorage();
    const s = createCheckSessions(f.storage);
    for (let i = 1; i <= KEEP; i++) s.put(i, base(), 1000 + i);
    // いちばん古い項目（番号 1）に戻って続きを解いた: 最後に書いた時刻が新しくなる
    s.put(1, base({ answers: full.slice(0, 2), index: 1 }), 5000);
    s.put(99, base(), 6000);
    expect(s.get(1)).toMatchObject({ index: 1 });
    expect(s.get(99)).not.toBeNull();
    // 捨てられるのは、最後に書いた時刻がいちばん古い項目（番号 2）
    expect(s.get(2)).toBeNull();
    for (let i = 3; i <= KEEP; i++) expect(s.get(i)).not.toBeNull();
    expect(Object.keys(JSON.parse(f.data.get(CHECK_SESSION_KEY)!) as object)).toHaveLength(KEEP);
  });
  it('書き込みに失敗したら、保存してある古い状態を消し、以後はメモリに持つ（再読み込みのあとで、答えた問題にもう一度答えさせない）', () => {
    const f = fakeStorage();
    const s = createCheckSessions(f.storage);
    s.put(1, base(), 1000);
    f.failOn.add('set');
    s.put(1, base({ answers: full.slice(0, 2), index: 1 }), 2000);
    // このページを開いている間は、続きの状態を読める
    expect(s.get(1)).toMatchObject({ index: 1, at: 2000 });
    // 保存先に、古い状態（1 問目まで）は残っていない
    expect(f.data.has(CHECK_SESSION_KEY)).toBe(false);
    expect(createCheckSessions(f.storage).get(1)).toBeNull();
    // そのあとは、保存先に書こうとしない（メモリだけ）
    const sets = f.calls.set;
    s.put(1, base({ answers: full, index: 2 }), 3000);
    s.clear(7);
    expect(f.calls.set).toBe(sets);
    expect(s.get(1)).toMatchObject({ index: 2 });
    s.clear(1);
    expect(s.get(1)).toBeNull();
  });
  it('書くことも消すこともできない保存先でも、例外にせず、メモリに持つ', () => {
    const f = fakeStorage(new Set(['get', 'set', 'remove']));
    const s = createCheckSessions(f.storage);
    expect(s.get(1)).toBeNull();
    s.put(1, base(), 1000);
    expect(s.get(1)).toEqual({ ...base(), at: 1000 });
  });
  it('保存先が無いとき（null）は、メモリに持つ', () => {
    const s = createCheckSessions(null);
    s.put(1, base(), 1000);
    expect(s.get(1)).toEqual({ ...base(), at: 1000 });
    for (let i = 2; i <= KEEP + 1; i++) s.put(i, base(), 1000 + i);
    expect(s.get(1)).toBeNull();
    expect(createCheckSessions(null).get(2)).toBeNull();
  });
  it('壊れた内容は読まない（形の合う項目だけを読む）', () => {
    const f = fakeStorage();
    f.data.set(CHECK_SESSION_KEY, 'not json');
    expect(createCheckSessions(f.storage).get(1)).toBeNull();
    f.data.set(CHECK_SESSION_KEY, '[1,2]');
    expect(createCheckSessions(f.storage).get(0)).toBeNull();
    f.data.set(CHECK_SESSION_KEY, JSON.stringify({ 1: { ...base(), at: 1 }, 2: { ...base(), at: 'x' }, 3: null }));
    const s = createCheckSessions(f.storage);
    expect(s.get(1)).not.toBeNull();
    expect(s.get(2)).toBeNull();
    expect(s.get(3)).toBeNull();
    // 壊れた項目は、次に書くときに捨てる
    s.put(4, base(), 5);
    expect(Object.keys(JSON.parse(f.data.get(CHECK_SESSION_KEY)!) as object).sort()).toEqual(['1', '4']);
  });
  it('parseCheckRecord: 答えと問題が食い違う記録・見ている問題の番号がおかしい記録は読まない', () => {
    const ok = { ...base(), at: 1 };
    expect(parseCheckRecord(ok)).toEqual(ok);
    // 答える前（1 問目を見ている）・答えた直後・次の問題へ進んだあと
    expect(parseCheckRecord({ ...ok, answers: [], index: 0 })).not.toBeNull();
    expect(parseCheckRecord({ ...ok, answers: full.slice(0, 1), index: 1 })).not.toBeNull();
    expect(parseCheckRecord({ ...ok, answers: full, index: 2 })).not.toBeNull();
    const bad: unknown[] = [
      null,
      'x',
      [],
      { ...ok, qualification: 1 },
      { ...ok, unitId: undefined },
      { ...ok, day: '2026/11/26' },
      { ...ok, day: 20261126 },
      { ...ok, questionIds: [] },
      { ...ok, questionIds: ['a1-q01', 'a1-q01', 'a1-q03'] },
      { ...ok, questionIds: ['a1-q01', 2, 'a1-q03'] },
      { ...ok, questionIds: Array.from({ length: 51 }, (_, i) => `q${i}`), answers: [], index: 0 },
      { ...ok, answers: [{ questionId: 'a1-q02', choice: 2 }] },
      { ...ok, answers: [{ questionId: 'a1-q01', choice: 'a' }] },
      { ...ok, answers: [{ questionId: 'a1-q01', choice: -1 }] },
      { ...ok, answers: [...full, { questionId: 'a1-q04', choice: 0 }], index: 2 },
      { ...ok, answers: 'x' },
      { ...ok, index: 1.5 },
      { ...ok, index: -1 },
      { ...ok, index: 3 },
      { ...ok, answers: [], index: 1 },
      { ...ok, answers: full, index: 0 },
      { ...ok, answers: full.slice(0, 2), index: 0 },
      { ...ok, at: Number.NaN },
      { ...ok, at: undefined },
      // 結果があるのに、答えがそろっていない
      { ...ok, result },
      // 結果の形がおかしい
      { ...ok, answers: full, index: 2, result: { ...result, kind: 'other' } },
      { ...ok, answers: full, index: 2, result: { ...result, total: 5 } },
      { ...ok, answers: full, index: 2, result: { ...result, correct: 4 } },
      { ...ok, answers: full, index: 2, result: { ...result, doneOn: 'today' } },
      { ...ok, answers: full, index: 2, result: { ...result, passed: 'yes' } },
      { ...ok, answers: full, index: 2, result: { ...result, twice: 'no' } },
      { ...ok, answers: full, index: 2, result: { ...result, prereq: 3 } },
      { ...ok, answers: full, index: 2, result: 'x' },
    ];
    for (const b of bad) expect(parseCheckRecord(b), JSON.stringify(b)).toBeNull();
    expect(parseCheckRecord({ ...ok, answers: full, index: 2, result: { ...result, prereq: 'a0', extra: 1 } })!.result).toEqual({ ...result, prereq: 'a0' });
    // もう終えてあったテストの結果の印（repeated）は、true のときだけ残す。ほかの値の結果は読まない
    expect(parseCheckRecord({ ...ok, answers: full, index: 2, result: { ...result, repeated: true } })!.result).toEqual({ ...result, repeated: true });
    expect(parseCheckRecord({ ...ok, answers: full, index: 2, result })!.result).not.toHaveProperty('repeated');
    for (const r of [false, 'true', 1, null]) expect(parseCheckRecord({ ...ok, answers: full, index: 2, result: { ...result, repeated: r } }), String(r)).toBeNull();
    // 余分な項目は捨てる
    expect(parseCheckRecord({ ...ok, extra: 1 })).toEqual(ok);
    // 記録の代が無い・数でない記録は読まない
    const { epoch: _epoch, ...noEpoch } = ok;
    for (const b of [noEpoch, { ...ok, epoch: -1 }, { ...ok, epoch: 1.5 }, { ...ok, epoch: '0' }, { ...ok, epoch: null }]) expect(parseCheckRecord(b), JSON.stringify(b)).toBeNull();
    expect(parseCheckRecord({ ...ok, epoch: 7 })!.epoch).toBe(7);
    // テストの番号が無い・空・長すぎる・文字列でない記録は読まない
    const { id: _id, ...noId } = ok;
    for (const b of [noId, { ...ok, id: '' }, { ...ok, id: 'x'.repeat(41) }, { ...ok, id: 5 }, { ...ok, id: null }]) expect(parseCheckRecord(b), JSON.stringify(b)).toBeNull();
    expect(parseCheckRecord({ ...ok, id: 'x'.repeat(40) })!.id).toBe('x'.repeat(40));
  });
});

describe('覚えてある確認テストの開き方（decideCheckOpening）と、資格ごとに忘れる（forget）', () => {
  const record = (over: Partial<CheckRecord> = {}): CheckRecord => ({
    qualification: 'toukei',
    unitId: 'a1',
    day: D0,
    epoch: 0,
    id: 't-1',
    questionIds: ['a1-q01', 'a1-q02', 'a1-q03'],
    answers: [
      { questionId: 'a1-q01', choice: 2 },
      { questionId: 'a1-q02', choice: null },
    ],
    index: 1,
    at: 1,
    ...over,
  });
  /** いまの進み具合で、それぞれの問題に最後に答えた日 */
  const ctx = (last: Record<string, string | undefined>, over: Partial<CheckOpenContext> = {}): CheckOpenContext => ({
    qualification: 'toukei',
    unitId: 'a1',
    today: D0,
    epoch: 0,
    isCheckQuestion: () => true,
    lastAnswered: (q) => last[q],
    ...over,
  });
  const answered = { 'a1-q01': D0, 'a1-q02': D0 };
  const done = {
    answers: [
      { questionId: 'a1-q01', choice: 2 },
      { questionId: 'a1-q02', choice: null },
      { questionId: 'a1-q03', choice: 0 },
    ],
    index: 2,
    result: { correct: 2, total: 3, need: 3, passed: false, kind: 'retry' as const, twice: false, doneOn: D0 },
  };

  it('覚えていない・別の資格・別の単元なら、新しいテスト（知らせは出さない）', () => {
    expect(decideCheckOpening(null, ctx(answered))).toEqual({ kind: 'new' });
    expect(decideCheckOpening(record({ qualification: 'takken' }), ctx(answered))).toEqual({ kind: 'new' });
    expect(decideCheckOpening(record({ unitId: 'a2' }), ctx(answered))).toEqual({ kind: 'new' });
    // 1 問も答えていない記録は、途中のテストとして扱わない
    expect(decideCheckOpening(record({ answers: [], index: 0, day: addDays(D0, -1) }), ctx({}))).toEqual({ kind: 'new' });
  });
  it('今日始めて、答えが記録に入っていて、問題がいまも出せるなら、続きから', () => {
    const r = record();
    expect(decideCheckOpening(r, ctx(answered))).toEqual({ kind: 'resume', record: r });
  });
  it('別の日に始めたテストは終わりにして、その日付を伝える', () => {
    expect(decideCheckOpening(record(), ctx(answered, { today: D1 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'day' } });
  });
  it('全部の問題に答えてあるテスト（「結果を見る」を押す前に閉じた）は、別の日でも、最後の問題から開く', () => {
    const all = record({ questionIds: ['a1-q01', 'a1-q02'], answers: [{ questionId: 'a1-q01', choice: 1 }, { questionId: 'a1-q02', choice: null }], index: 1 });
    expect(decideCheckOpening(all, ctx(answered, { today: D1 }))).toEqual({ kind: 'resume', record: all });
    expect(decideCheckOpening(all, ctx(answered, { today: addDays(D0, 9) }))).toEqual({ kind: 'resume', record: all });
    // 答えが記録に無ければ・問題が出せなくなっていれば、別の日でも続きから始めない
    expect(decideCheckOpening(all, ctx({ 'a1-q01': D0 }, { today: D1 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
    expect(decideCheckOpening(all, ctx(answered, { today: D1, isCheckQuestion: (q) => q !== 'a1-q02' }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
  });
  it('答えがいまの記録に入っていなければ（記録を消した・前のバックアップに戻した）、続きから始めない', () => {
    // 1 問でも記録に無い・記録のほうが古い
    for (const last of [{}, { 'a1-q01': D0 }, { 'a1-q01': D0, 'a1-q02': addDays(D0, -1) }]) {
      expect(decideCheckOpening(record(), ctx(last))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
    }
    // 別の日でも、記録に入っていないなら「記録に入っています」とは言わない
    expect(decideCheckOpening(record(), ctx({}, { today: D1 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
  });
  it('記録の代が変わっていれば（別のタブで記録を消した・戻した）、同じ問題に答え直してあっても、続きから始めない', () => {
    // 答えた日だけを見ると、「記録に入っている」と区別できない場合
    expect(decideCheckOpening(record(), ctx(answered))).toMatchObject({ kind: 'resume' });
    expect(decideCheckOpening(record(), ctx(answered, { epoch: 1 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
    expect(decideCheckOpening(record({ epoch: 3 }), ctx(answered, { epoch: 2 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
    expect(decideCheckOpening(record({ epoch: 3 }), ctx(answered, { epoch: 3 }))).toMatchObject({ kind: 'resume' });
    // 全部に答えてあるテストも同じ（別の日でも、今日でも）
    const full = record({ answers: [...record().answers, { questionId: 'a1-q03', choice: 0 }], index: 2 });
    const all = { ...answered, 'a1-q03': D1 };
    expect(decideCheckOpening(full, ctx(all, { today: D1 }))).toMatchObject({ kind: 'resume' });
    expect(decideCheckOpening(full, ctx(all, { today: D1, epoch: 1 }))).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
    // 終えたテストの結果は、その日の記録としてだけ見せる
    expect(decideCheckOpening(record(done), ctx(all, { epoch: 1 }))).toMatchObject({ kind: 'result', stale: true });
    // 1 問も答えていないテストは、知らせなしに新しいテスト
    expect(decideCheckOpening(record({ answers: [], index: 0 }), ctx({}, { epoch: 1 }))).toEqual({ kind: 'new' });
  });
  it('出した問題が、もう確認テストの問題でなければ（教材が変わった）、続きから始めない', () => {
    const c = ctx(answered, { isCheckQuestion: (q) => q !== 'a1-q03' });
    expect(decideCheckOpening(record(), c)).toEqual({ kind: 'new', dropped: { day: D0, reason: 'changed' } });
  });
  it('終えたテストは結果を見せる。答えがいまの記録に入っていなければ、その印（stale）を付ける', () => {
    const r = record(done);
    const all = { ...answered, 'a1-q03': D0 };
    expect(decideCheckOpening(r, ctx(all))).toEqual({ kind: 'result', record: r, stale: false });
    // 別の日に開いても、あとで同じ問題に答えていても、結果は見せる
    expect(decideCheckOpening(r, ctx({ ...all, 'a1-q01': D1 }, { today: D1 }))).toMatchObject({ kind: 'result', stale: false });
    // 記録を消したあと・問題が無くなったあとでも、結果は見せる（印を付ける／問題の有無は見ない）
    expect(decideCheckOpening(r, ctx({}))).toMatchObject({ kind: 'result', stale: true });
    expect(decideCheckOpening(r, ctx(all, { isCheckQuestion: () => false }))).toMatchObject({ kind: 'result', stale: false });
  });
  it('forget: 指定した資格のテストだけを忘れる。該当が無ければ、何も書かない', () => {
    const data = new Map<string, string>();
    let sets = 0;
    const storage: KeyValue = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        sets++;
        data.set(k, v);
      },
      removeItem: (k) => void data.delete(k),
    };
    const sessions = createCheckSessions(storage);
    const { at: _at, ...toukei } = record();
    sessions.put(1, toukei, 10);
    sessions.put(2, { ...toukei, qualification: 'takken', unitId: 'g1' }, 20);
    sessions.put(3, { ...toukei, unitId: 'a2' }, 30);
    const before = sets;
    sessions.forget(['other']);
    expect(sets).toBe(before);
    sessions.forget(['toukei']);
    expect(sessions.get(1)).toBeNull();
    expect(sessions.get(3)).toBeNull();
    expect(sessions.get(2)).toMatchObject({ qualification: 'takken' });
    // 別の入れ物（再読み込みのあと）から読んでも、忘れたまま
    expect(createCheckSessions(storage).get(1)).toBeNull();
    // 保存先が無いとき（メモリ）でも同じ
    const memory = createCheckSessions(null);
    memory.put(1, toukei, 10);
    memory.put(2, { ...toukei, qualification: 'takken' }, 20);
    memory.forget(['toukei', 'takken']);
    expect(memory.get(1)).toBeNull();
    expect(memory.get(2)).toBeNull();
  });
});

describe('進み具合の記録の代（消す・戻すと進む）', () => {
  const fake = () => {
    const data = new Map<string, string>();
    let sets = 0;
    let fail = false;
    const storage: KeyValue = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        sets++;
        if (fail) throw new Error('quota');
        data.set(k, v);
      },
      removeItem: (k) => void data.delete(k),
    };
    return { storage, data, sets: () => sets, failWrites: () => void (fail = true) };
  };
  it('はじめは 0。進めた資格だけが 1 つ進み、保存される（別の入れ物・別のタブからも読める）', () => {
    const f = fake();
    const a = createRecordEpochs(f.storage);
    expect(a.get('toukei')).toBe(0);
    a.bump(['toukei']);
    a.bump(['toukei', 'takken']);
    expect([a.get('toukei'), a.get('takken'), a.get('other')]).toEqual([2, 1, 0]);
    expect(JSON.parse(f.data.get(RECORD_EPOCH_KEY)!)).toEqual({ toukei: 2, takken: 1 });
    // 別のタブ（別の入れ物）が進めた分を、毎回読み直して拾う
    const b = createRecordEpochs(f.storage);
    expect(b.get('toukei')).toBe(2);
    b.bump(['takken']);
    expect(a.get('takken')).toBe(2);
    // 空の指定では、何も書かない
    const before = f.sets();
    a.bump([]);
    expect(f.sets()).toBe(before);
  });
  it('保存できない・保存先が無い・壊れているときも、例外にせず、このページの間は進んだ値を覚える', () => {
    const f = fake();
    const a = createRecordEpochs(f.storage);
    a.bump(['toukei']);
    f.failWrites();
    a.bump(['toukei']);
    expect(a.get('toukei')).toBe(2);
    // 保存されているのは、失敗する前の値（別のタブからは 1 に見える）
    expect(createRecordEpochs(f.storage).get('toukei')).toBe(1);
    const none = createRecordEpochs(null);
    none.bump(['takken']);
    expect([none.get('takken'), none.get('toukei')]).toEqual([1, 0]);
    for (const broken of ['x', '[]', 'null', '{"toukei":-1,"takken":1.5,"a":"2","b":1e12}', '{"toukei":1000000000}']) {
      const g = fake();
      g.data.set(RECORD_EPOCH_KEY, broken);
      const e = createRecordEpochs(g.storage);
      expect(['toukei', 'takken', 'a', 'b'].map((q) => e.get(q)), broken).toEqual([0, 0, 0, 0]);
      e.bump(['toukei']);
      expect(e.get('toukei')).toBe(1);
    }
    // 読むと例外になる保存先
    const throwing: KeyValue = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => undefined,
    };
    const t = createRecordEpochs(throwing);
    expect(t.get('toukei')).toBe(0);
    t.bump(['toukei']);
    expect(t.get('toukei')).toBe(1);
  });
});

describe('同じテストを 2 回終えない（複製したタブ）', () => {
  it('テストの番号: 時刻と乱数から作る。空・長すぎる・文字列でない値は、番号として使わない', () => {
    const id = newCheckId(1_800_000_000_000, () => 0.5);
    expect(id).toMatch(/^[0-9a-z]+-[0-9a-z]{8}$/);
    expect(isCheckId(id)).toBe(true);
    // 乱数か時刻が違えば、違う番号
    expect(newCheckId(1_800_000_000_000, () => 0.25)).not.toBe(id);
    expect(newCheckId(1_800_000_000_001, () => 0.5)).not.toBe(id);
    // 乱数の端（0、1 のすぐ下）と、ありえない時刻でも、使える番号になる
    for (const [now, r] of [[0, 0], [1_800_000_000_000, 0.999999999], [-5, 0.1], [1.7, 0.1]] as const) {
      expect(newCheckId(now, () => r), `${now} ${r}`).toMatch(/^[0-9a-z]+-[0-9a-z]{8}$/);
      expect(isCheckId(newCheckId(now, () => r)), `${now} ${r}`).toBe(true);
    }
    expect(newCheckId(0, () => 0)).toBe('0-00000000');
    for (const bad of ['', 'x'.repeat(41), 5, null, undefined, {}]) expect(isCheckId(bad), JSON.stringify(bad)).toBe(false);
    expect(isCheckId('x'.repeat(40))).toBe(true);
  });
  it('finishCheck: 番号を渡すと、直前のテストに番号を残す。渡さない・使えない値なら、残さない', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const recorded = answers.reduce((acc, a) => recordCheckAnswer(course, acc, 'a1', a, D0), p);
    expect(unitProgress(finishCheck(course, recorded, 'a1', answers, D0, 't-9').progress, 'a1').lastCheck).toEqual({ date: D0, correct: 3, total: 5, questionIds: answers.map((a) => a.questionId), id: 't-9' });
    for (const none of [undefined, '', 'x'.repeat(41)]) {
      const last = unitProgress(finishCheck(course, recorded, 'a1', answers, D0, none).progress, 'a1').lastCheck!;
      expect('id' in last, String(none)).toBe(false);
    }
    // 番号のほかは、番号なしのときと同じ
    const withId = finishCheck(course, recorded, 'a1', answers, D0, 't-9');
    const without = finishCheck(course, recorded, 'a1', answers, D0);
    expect({ ...withId, progress: { ...withId.progress, units: {} } }).toEqual({ ...without, progress: { ...without.progress, units: {} } });
    expect({ ...unitProgress(withId.progress, 'a1'), lastCheck: undefined }).toEqual({ ...unitProgress(without.progress, 'a1'), lastCheck: undefined });
  });
  it('直前のテストの番号は、保存した記録を読み直しても残る。使えない値は捨てる（sanitizeProgress）', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const done = finishCheck(course, p, 'a1', answers, D0, 't-9').progress;
    expect(sanitizeProgress(JSON.parse(JSON.stringify(done)))!.units.a1!.lastCheck).toEqual({ date: D0, correct: 3, total: 5, questionIds: answers.map((a) => a.questionId), id: 't-9' });
    for (const bad of ['', 'x'.repeat(41), 5, null]) {
      const raw = JSON.parse(JSON.stringify(done));
      raw.units.a1.lastCheck.id = bad;
      const last = sanitizeProgress(raw)!.units.a1!.lastCheck!;
      expect('id' in last, JSON.stringify(bad)).toBe(false);
      expect(last.correct).toBe(3);
    }
  });
  it('isFinishedCheck: 直前に終えたテストの番号が同じときだけ、同じテスト（問題の並びでは比べない）', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const done = unitProgress(stepwise(course, p, 'a1', answers, D0).progress, 'a1');
    // 番号の無い記録（前の版で受けたテスト・まとめて記録したテスト）は、どの番号とも同じにならない
    expect('id' in done.lastCheck!).toBe(false);
    expect(isFinishedCheck(done, 't-1')).toBe(false);
    const numbered = { lastCheck: { ...done.lastCheck!, id: 't-1' } };
    expect(isFinishedCheck(numbered, 't-1')).toBe(true);
    expect(isFinishedCheck(numbered, 't-2')).toBe(false);
    // まだ 1 回も終えていない単元・使えない番号
    expect(isFinishedCheck(unitProgress(p, 'a1'), 't-1')).toBe(false);
    expect(isFinishedCheck({ lastCheck: { ...done.lastCheck!, id: '' } }, '')).toBe(false);
    expect(isFinishedCheck({}, '')).toBe(false);
  });
  it('repeatedCheckView: 記録にある結果を、そのまま見せる（「2回続けて」は出さない。終えた日は、はじめに終えた日）', () => {
    const p = start();
    // 届かなかった（まだ合格していない単元）
    const failed = stepwise(course, p, 'a1', answersFor(course, p, 'a1', 2), D0).progress;
    expect(repeatedCheckView(course, failed, 'a1', unitProgress(failed, 'a1').lastCheck!)).toEqual({ correct: 3, total: 5, need: 4, passed: false, kind: 'retry', twice: false, doneOn: D0, repeated: true });
    // 合格（ふつうの単元）
    const passed = stepwise(course, p, 'a1', answersFor(course, p, 'a1', 1), D0).progress;
    expect(repeatedCheckView(course, passed, 'a1', unitProgress(passed, 'a1').lastCheck!)).toEqual({ correct: 4, total: 5, need: 4, passed: true, kind: 'passed', twice: false, doneOn: D0, repeated: true });
    // 合格済みの単元を受け直して届かなかった
    const kept = stepwise(course, passed, 'a1', answersFor(course, passed, 'a1', 3, 7), D1).progress;
    expect(repeatedCheckView(course, kept, 'a1', unitProgress(kept, 'a1').lastCheck!)).toMatchObject({ passed: false, kind: 'kept', twice: false, doneOn: D1, repeated: true });
    // 定着済みの単元: 合格なら「定着済み」のまま、届かなくても扱いは変わらない
    const mastered = (from: Progress): Progress => ({ ...from, units: { ...from.units, a1: { ...unitProgress(from, 'a1'), status: 'mastered' } } });
    expect(repeatedCheckView(course, mastered(passed), 'a1', unitProgress(passed, 'a1').lastCheck!)).toMatchObject({ passed: true, kind: 'mastered', twice: false });
    expect(repeatedCheckView(course, mastered(kept), 'a1', unitProgress(kept, 'a1').lastCheck!)).toMatchObject({ passed: false, kind: 'kept', twice: false });
    // 補習の単元の合格
    const support = stepwise(course, p, 'm1', answersFor(course, p, 'm1', 0), D0).progress;
    expect(repeatedCheckView(course, support, 'm1', unitProgress(support, 'm1').lastCheck!)).toMatchObject({ passed: true, kind: 'support', repeated: true });
  });
});

describe('「結果を見る」を押したときの決め方（decideCheckFinish）', () => {
  const now = (today: string, epoch = 0) => ({ today, epoch });
  /** 1 問ごとに記録したあとの進み具合（画面と同じ） */
  const recorded = (p: Progress, unitId: string, answers: Answer[], day: string) => answers.reduce((acc, a) => recordCheckAnswer(course, acc, unitId, a, day), p);

  it('ふつうに終える: 単元の状態を決め、直前のテストに番号を残す。結果の文は checkResultView と同じ', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const before = recorded(p, 'a1', answers, D0);
    const d = decideCheckFinish(course, before, 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0));
    const outcome = finishCheck(course, before, 'a1', answers, D0, 't-1');
    expect(d).toEqual({ kind: 'finished', view: checkResultView(course, before, 'a1', outcome, D0), progress: outcome.progress });
    if (d.kind !== 'finished') throw new Error('unreachable');
    expect(unitProgress(d.progress, 'a1')).toMatchObject({ attempts: 1, status: 'learning', lastCheck: { id: 't-1', correct: 3 } });
    expect(d.view).toMatchObject({ kind: 'retry', twice: false, doneOn: D0 });
    // 次の日に受けた別のテスト: 終えた日は、その日（前のテストの日ではない）
    const next = answersFor(course, d.progress, 'a1', 0, 5, D1);
    const d2 = decideCheckFinish(course, recorded(d.progress, 'a1', next, D1), 'a1', next, { id: 't-2', epoch: 0, day: D1 }, now(D1));
    if (d2.kind !== 'finished') throw new Error('unreachable');
    expect(unitProgress(d2.progress, 'a1')).toMatchObject({ attempts: 2, status: 'passed', passedOn: D1, lastCheck: { id: 't-2', date: D1, correct: 5 } });
    expect(d2.view).toMatchObject({ kind: 'passed', doneOn: D1 });
  });
  it('複製したタブ: 同じ番号のテストを、もう終えてあれば、記録は変えずに、記録にある結果を見せる', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 2);
    const first = decideCheckFinish(course, recorded(p, 'a1', answers, D0), 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0));
    if (first.kind !== 'finished') throw new Error('unreachable');
    // 同じ日に、もう一方のタブで押した
    const again = decideCheckFinish(course, first.progress, 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0));
    expect(again).toEqual({ kind: 'repeated', view: { correct: 3, total: 5, need: 4, passed: false, kind: 'retry', twice: false, doneOn: D0, repeated: true } });
    // はじめに終えたときの結果には、この印は付かない（間違えた問題の一覧を出す）
    expect(first.view).not.toHaveProperty('repeated');
    // 次の日に押しても同じ（終えた日は、はじめに終えた日のまま）
    expect(decideCheckFinish(course, first.progress, 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D1))).toEqual(again);
    // 合格したテストでも同じ
    const good = answersFor(course, p, 'a2', 0);
    const passed = decideCheckFinish(course, recorded(p, 'a2', good, D0), 'a2', good, { id: 't-7', epoch: 0, day: D0 }, now(D0));
    if (passed.kind !== 'finished') throw new Error('unreachable');
    expect(decideCheckFinish(course, passed.progress, 'a2', good, { id: 't-7', epoch: 0, day: D0 }, now(D0))).toMatchObject({ kind: 'repeated', view: { passed: true, kind: 'passed', twice: false } });
  });
  it('別々に開いた 2 つのテストは、問題の並びと正解数が同じでも、別のテストとして数える', () => {
    const p = start();
    // 2 つのタブが、答える前に同じ単元を開いた: 同じ問題が、同じ順に出ることがある
    const answers = answersFor(course, p, 'a1', 2);
    const first = decideCheckFinish(course, recorded(p, 'a1', answers, D0), 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0));
    if (first.kind !== 'finished') throw new Error('unreachable');
    const second = decideCheckFinish(course, recorded(first.progress, 'a1', answers, D0), 'a1', answers, { id: 't-2', epoch: 0, day: D0 }, now(D0));
    expect(second).toMatchObject({ kind: 'finished', view: { kind: 'retry', twice: true } });
    if (second.kind !== 'finished') throw new Error('unreachable');
    expect(unitProgress(second.progress, 'a1')).toMatchObject({ attempts: 2, lastCheck: { id: 't-2' } });
  });
  it('テストを始めたあとで、進み具合の記録が消された・戻された（記録の代が違う）: 終えない', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 0);
    const before = recorded(p, 'a1', answers, D0);
    expect(decideCheckFinish(course, before, 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0, 1))).toEqual({ kind: 'changed' });
    expect(decideCheckFinish(course, before, 'a1', answers, { id: 't-1', epoch: 2, day: D0 }, now(D0, 1))).toEqual({ kind: 'changed' });
    // 同じ番号のテストを終えた記録があっても、代が違えば「変わった」が先
    const done = finishCheck(course, before, 'a1', answers, D0, 't-1').progress;
    expect(decideCheckFinish(course, done, 'a1', answers, { id: 't-1', epoch: 0, day: D0 }, now(D0, 1))).toEqual({ kind: 'changed' });
    // 代が同じなら終える
    expect(decideCheckFinish(course, before, 'a1', answers, { id: 't-1', epoch: 1, day: D0 }, now(D0, 1))).toMatchObject({ kind: 'finished', view: { passed: true } });
  });
  it('答えが記録に無いテストは終えない（記録の代を保存できないブラウザで、別のタブが記録を消した・戻したとき）', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 0);
    const before = recorded(p, 'a1', answers, D0);
    const test = { id: 't-1', epoch: 0, day: D0 };
    // 記録が、答える前のものに置き換わった（代は同じまま）
    expect(decideCheckFinish(course, p, 'a1', answers, test, now(D0))).toEqual({ kind: 'changed' });
    // 1 問だけ記録に無い
    expect(decideCheckFinish(course, recorded(p, 'a1', answers.slice(1), D0), 'a1', answers, test, now(D0))).toEqual({ kind: 'changed' });
    // 記録にあるのは、テストを始める前の日の答えだけ（このテストの答えではない）
    expect(decideCheckFinish(course, before, 'a1', answers, { ...test, day: D1 }, now(D1))).toEqual({ kind: 'changed' });
    // 全部に答えてから、次の日に終える（答えた日は、始めた日）: 終える
    expect(decideCheckFinish(course, before, 'a1', answers, test, now(D1))).toMatchObject({ kind: 'finished', view: { doneOn: D1 } });
    // もう終えてあるテスト（複製したタブ）でも、答えが記録から消えていれば「変わった」が先
    const done = finishCheck(course, before, 'a1', answers, D0, 't-1').progress;
    const wiped: Progress = { ...done, questions: {} };
    expect(decideCheckFinish(course, wiped, 'a1', answers, test, now(D0))).toEqual({ kind: 'changed' });
    expect(decideCheckFinish(course, done, 'a1', answers, test, now(D0))).toMatchObject({ kind: 'repeated' });
  });
  it('答えたときの決め方（decideCheckAnswer）: 記録の代が違うか、ここまでの答えが記録に無ければ、記録しない', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 0);
    const test = { epoch: 3, day: D0 };
    // 1 問目（ここまでの答えは無い）
    expect(decideCheckAnswer(p, [], test, 3)).toBe('record');
    // 代が違う（進んでいても、戻っていても）
    expect(decideCheckAnswer(p, [], test, 4)).toBe('changed');
    expect(decideCheckAnswer(p, [], test, 2)).toBe('changed');
    // 3 問目: ここまでの 2 問が記録にある
    const two = recorded(p, 'a1', answers.slice(0, 2), D0);
    expect(decideCheckAnswer(two, answers.slice(0, 2), test, 3)).toBe('record');
    expect(decideCheckAnswer(two, answers.slice(0, 2), test, 4)).toBe('changed');
    // 記録が置き換わって、ここまでの答えが無い・1 問しか無い（代は同じ）
    expect(decideCheckAnswer(p, answers.slice(0, 2), test, 3)).toBe('changed');
    expect(decideCheckAnswer(recorded(p, 'a1', answers.slice(0, 1), D0), answers.slice(0, 2), test, 3)).toBe('changed');
    // 記録にあるのが、テストを始める前の日の答えだけ
    expect(decideCheckAnswer(two, answers.slice(0, 2), { epoch: 3, day: D1 }, 3)).toBe('changed');
    // 始めた日より後に答え直してある分は、記録にあるものとして数える
    expect(decideCheckAnswer(recorded(p, 'a1', answers.slice(0, 2), D1), answers.slice(0, 2), test, 3)).toBe('record');
  });
  it('answersRecorded: 答えた問題が、始めた日以後の答えとして記録にあるか', () => {
    const p = start();
    const answers = answersFor(course, p, 'a1', 0);
    expect(answersRecorded(p, [], D0)).toBe(true);
    expect(answersRecorded(p, answers, D0)).toBe(false);
    const all = recorded(p, 'a1', answers, D0);
    expect(answersRecorded(all, answers, D0)).toBe(true);
    expect(answersRecorded(all, answers, D1)).toBe(false);
    expect(answersRecorded(recorded(p, 'a1', answers.slice(0, 4), D0), answers, D0)).toBe(false);
  });
  it('finishedLate: 始めた日より後に終えたテストだけ', () => {
    expect(finishedLate(D0, { doneOn: D0 })).toBe(false);
    expect(finishedLate(D0, { doneOn: D1 })).toBe(true);
  });
});

describe('1 回だけの知らせ（flash）', () => {
  it('用意したあと、最初に見せた履歴の項目でだけ出る。ほかの項目へ移ると消える', () => {
    clearFlash();
    expect(flashFor(1)).toBeNull();
    setFlash('復元しました');
    // 見せる前にページを移っても（資格を選ぶ画面 → 今日）、消えない
    flashMoved(5);
    expect(flashFor(5)).toBe('復元しました');
    // 同じ項目のまま（描き直し・同じアドレスを開き直した）
    flashMoved(5);
    expect(flashFor(5)).toBe('復元しました');
    // 別の項目からは見えない
    expect(flashFor(6)).toBeNull();
    expect(flashFor(5)).toBe('復元しました');
    // ほかの項目へ移ったら消える。「戻る」で戻ってきても、もう出ない
    flashMoved(6);
    expect(flashFor(6)).toBeNull();
    flashMoved(5);
    expect(flashFor(5)).toBeNull();
  });
  it('ページを移った直後（いまの項目の番号がまだ分からない間）に描いても、知らせは消えない', () => {
    clearFlash();
    setFlash('復元しました');
    // 番号が分からない間: 見せるが、項目は覚えない
    expect(flashFor(null)).toBe('復元しました');
    expect(flashFor(null)).toBe('復元しました');
    // ブラウザが知らせてきた（移った先の項目は 8）
    flashMoved(8);
    expect(flashFor(8)).toBe('復元しました');
    // そのあとで、また番号が分からない間に描いたとき（別のページへ移る途中）は、出さない
    expect(flashFor(null)).toBeNull();
    flashMoved(9);
    expect(flashFor(9)).toBeNull();
    expect(flashFor(null)).toBeNull();
  });
  it('見せる前に取り消せる。新しく用意すると、前の知らせを置き換える', () => {
    setFlash('a');
    clearFlash();
    expect(flashFor(1)).toBeNull();
    setFlash('a');
    expect(flashFor(1)).toBe('a');
    setFlash('b');
    expect(flashFor(2)).toBe('b');
    expect(flashFor(1)).toBeNull();
    clearFlash();
  });
});

describe('時計の書き方（模試の残り時間）', () => {
  it('分:秒で書く。端数は切り上げ、0 より小さくはしない', () => {
    expect(clock(120 * 60_000)).toBe('120:00');
    expect(clock(61_000)).toBe('01:01');
    expect(clock(60_001)).toBe('01:01');
    expect(clock(999)).toBe('00:01');
    expect(clock(0)).toBe('00:00');
    expect(clock(-5000)).toBe('00:00');
  });
});
