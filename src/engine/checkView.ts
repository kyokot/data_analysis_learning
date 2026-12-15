/**
 * 確認テストの結果の画面に出す内容。テストを終えた時点で決めて、そのまま覚えておく（store/checkSession.ts）。
 * あとで結果の画面を開き直しても（再読み込み・「戻る」）、そのあとの学習で文が変わらないようにするため。
 */
import type { DateStr } from './dates.ts';
import { isSupportUnit, unitProgress, type Course, type Progress, type UnitProgress } from './model.ts';
import { missingPrerequisites } from './planner.ts';
import { checkNeed, failStreak, finishCheck, isFinishedCheck, type Answer, type CheckOutcome } from './progress.ts';

/**
 * 結果の文の種類。
 *  support   補習の単元に合格した（定着チェックは無い）
 *  mastered  すでに定着している単元を、練習で受けて合格した
 *  passed    合格した（翌日以降に定着チェックが出る）
 *  retry     届かなかった（まだ合格していない単元）
 *  kept      届かなかったが、すでに合格・定着している単元（練習で受け直した。合格の扱いは変わらない）
 */
export const CHECK_RESULT_KINDS = ['support', 'mastered', 'passed', 'retry', 'kept'] as const;
export type CheckResultKind = (typeof CHECK_RESULT_KINDS)[number];

export interface CheckResultView {
  correct: number;
  total: number;
  /** 合格に要る正解数 */
  need: number;
  passed: boolean;
  kind: CheckResultKind;
  /** 2 回続けて届かなかった（教材を替える案内を出す）。kind が retry のときだけ true になる */
  twice: boolean;
  /** twice のとき、まだ合格していない前提の単元があれば、その最初の id */
  prereq?: string;
  /** テストを終えた日 */
  doneOn: DateStr;
  /**
   * もう終えてあったテストの結果を、記録から見せている（複製したタブで、あとから「結果を見る」を押した）。
   * このタブの答えは、記録にある結果のものとは限らないので、間違えた問題の一覧は出さない
   */
  repeated?: true;
}

/**
 * before は、このテストの結果を入れる前の進み具合（答えは、もう記録してあってよい）。outcome は finishCheck の結果。
 */
export function checkResultView(course: Course, before: Progress, unitId: string, outcome: CheckOutcome, today: DateStr): CheckResultView {
  const unit = course.units.get(unitId);
  const prev = unitProgress(before, unitId);
  const base = { correct: outcome.correct, total: outcome.total, need: checkNeed(outcome.total), passed: outcome.passed, doneOn: today };
  if (outcome.passed) {
    const kind: CheckResultKind = unit && isSupportUnit(course, unit) ? 'support' : prev.status === 'mastered' ? 'mastered' : 'passed';
    return { ...base, kind, twice: false };
  }
  if (prev.status === 'passed' || prev.status === 'mastered') return { ...base, kind: 'kept', twice: false };
  const twice = failStreak(prev, false) >= 2;
  const prereq = twice && unit ? missingPrerequisites(course, outcome.progress, unit)[0]?.id : undefined;
  return { ...base, kind: 'retry', twice, ...(prereq ? { prereq } : {}) };
}

/**
 * もう終えてあるテストの結果を、記録を変えずに見せるときの内容（複製したタブなどで、同じテストを終えようとしたとき。
 * progress.ts の isFinishedCheck）。now は、いまの進み具合（そのテストの結果が、もう入っている）。last は、その単元の直前のテスト。
 * 「2 回続けて」の案内は出さない（直前のテストは、このテスト自身なので、続けて届かなかったかどうかは、もう分からない）。
 * 終えた日は、はじめに終えた日。repeated の印を付ける（画面は、間違えた問題の一覧を出さず、もう終えてあることを書く。
 * 記録にあるのは点数だけで、どの問題を間違えたかは残っていない。このタブの答えは、はじめに終えたタブの答えと違うことがある）
 */
export function repeatedCheckView(course: Course, now: Progress, unitId: string, last: NonNullable<UnitProgress['lastCheck']>): CheckResultView {
  const unit = course.units.get(unitId);
  const status = unitProgress(now, unitId).status;
  const need = checkNeed(last.total);
  const passed = last.total > 0 && last.correct >= need;
  const base = { correct: last.correct, total: last.total, need, passed, twice: false, doneOn: last.date, repeated: true as const };
  if (passed) {
    const kind: CheckResultKind = unit && isSupportUnit(course, unit) ? 'support' : status === 'mastered' ? 'mastered' : 'passed';
    return { ...base, kind };
  }
  return { ...base, kind: status === 'passed' || status === 'mastered' ? 'kept' : 'retry' };
}

/**
 * 「結果を見る」を押したときに、することを決める（読むだけ。進み具合は、呼び出し側が書く）。
 *  changed   テストを始めたあとで、進み具合の記録が消された・戻された（記録の代が違う。store/recordEpoch.ts。
 *            代を保存できないブラウザのために、答えが記録に入っているかも確かめる）。
 *            このテストの答えは、いまの記録のものではないので、終えない（呼び出し側が、新しいテストを始める）
 *  repeated  このテストは、もう終えてある（複製したタブ）。記録は変えずに、記録にある結果を見せる
 *  finished  テストを終える。progress は、単元の状態を決めたあとの進み具合
 */
export type CheckFinish = { kind: 'changed' } | { kind: 'repeated'; view: CheckResultView } | { kind: 'finished'; view: CheckResultView; progress: Progress };

/**
 * そのテストで答えた問題が、いまの進み具合に入っているか（その問題に最後に答えた日が、テストを始めた日以後か）。
 * 記録の代を保存できないブラウザのための備え: 別のタブが記録を消した・戻したことを、代では知れないときでも、
 * 答えが記録から無くなっていれば分かる（開き直すときの store/checkSession.ts の decideCheckOpening と同じ見方）
 */
export function answersRecorded(p: Progress, answers: Answer[], startedOn: DateStr): boolean {
  return answers.every((a) => {
    const last = p.questions[a.questionId]?.lastDate;
    return last !== undefined && last >= startedOn;
  });
}

/**
 * テストの問題に答えたときに、することを決める（読むだけ）。earlier は、このテストで、ここまでに答えた分。
 *  changed  テストを始めたあとで、進み具合の記録が消された・戻された（記録の代が違うか、ここまでの答えが記録に無い）。
 *           この答えは記録しない（呼び出し側が、新しいテストを始める）
 *  record   答えを記録する
 */
export function decideCheckAnswer(prev: Progress, earlier: Answer[], test: { epoch: number; day: DateStr }, nowEpoch: number): 'record' | 'changed' {
  if (test.epoch !== nowEpoch) return 'changed';
  return answersRecorded(prev, earlier, test.day) ? 'record' : 'changed';
}

export function decideCheckFinish(
  course: Course,
  prev: Progress,
  unitId: string,
  answers: Answer[],
  /** このテストの番号、始めたときの記録の代、始めた日 */
  test: { id: string; epoch: number; day: DateStr },
  /** 今日の日付と、いまの記録の代 */
  now: { today: DateStr; epoch: number },
): CheckFinish {
  if (test.epoch !== now.epoch || !answersRecorded(prev, answers, test.day)) return { kind: 'changed' };
  const last = unitProgress(prev, unitId).lastCheck;
  if (last && isFinishedCheck({ lastCheck: last }, test.id)) return { kind: 'repeated', view: repeatedCheckView(course, prev, unitId, last) };
  const outcome = finishCheck(course, prev, unitId, answers, now.today, test.id);
  return { kind: 'finished', view: checkResultView(course, prev, unitId, outcome, now.today), progress: outcome.progress };
}

/**
 * 始めた日より後に終えたテストか（全部に答えてから、別の日に「結果を見る」を押した。0 時をまたいだ）。
 * このとき、間違えた問題の出し直しは、答えた日の次の日からなので、結果の画面に「明日の復習」とは書かない
 */
export function finishedLate(startedOn: DateStr, view: Pick<CheckResultView, 'doneOn'>): boolean {
  return startedOn !== view.doneOn;
}

