/**
 * 確認テストの結果の画面に出す内容。テストを終えた時点で決めて、そのまま覚えておく（store/checkSession.ts）。
 * あとで結果の画面を開き直しても（再読み込み・「戻る」）、そのあとの学習で文が変わらないようにするため。
 */
import type { DateStr } from './dates.ts';
import { isSupportUnit, unitProgress, type Course, type Progress } from './model.ts';
import { missingPrerequisites } from './planner.ts';
import { checkNeed, failStreak, type CheckOutcome } from './progress.ts';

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
