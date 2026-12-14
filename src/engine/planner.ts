/**
 * 「次に何をするか」を決める。学習者に選ばせず、決まった優先順位で 1 つに絞る。
 *
 *   1. 今日の復習（定着チェック・間違えた問題の出し直し）
 *   2. 学習中の単元の続き
 *   3. 下の級の範囲を終えた直後の、その級の模試（統計検定で 3級が目標の人には、4級模試を腕試しとして）
 *   4. 次の単元
 *   5. すべての単元を終えたら、目標の級の模試 → 弱点の補強 → 受験の目安
 *
 * 教材がまだ無い単元（作成中の資格）へは進ませない。教材のある単元を先へ進み、
 * 残りが教材の無い単元だけになったら「この先の単元は準備中」として休みにする。
 */
import type { Grade, MockBlueprint, Unit } from '../content/types.ts';
import { addDays, diffDays, type DateStr } from './dates.ts';
import { RULES, gradeUnits, lookup, routeUnits, unitProgress, type Course, type MockResult, type Progress } from './model.ts';
import type { Rng } from './rng.ts';
import { buildReview, mockAvailable, reviewQuestionCount, type ReviewPlan } from './select.ts';

export type Step =
  | { kind: 'review'; plan: ReviewPlan; questions: number }
  | { kind: 'unit'; unitId: string; phase: 'start' | 'continue' }
  | { kind: 'mock'; grade: Grade; reason: 'milestone' | 'first' | 'retry' }
  | { kind: 'weak'; grade: Grade; unitIds: string[] }
  | { kind: 'ready'; grade: Grade }
  /** 今日やることは無い。unready があるときは、この先の単元（その数）が準備中で進めない */
  | { kind: 'rest'; unready?: number };

export function isDone(p: Progress, unitId: string): boolean {
  const s = unitProgress(p, unitId).status;
  return s === 'passed' || s === 'mastered';
}

export function blueprintFor(course: Course, grade: Grade): MockBlueprint | undefined {
  return course.curriculum.mocks.find((m) => m.grade === grade);
}

export function mockPercent(m: MockResult): number {
  return m.questionIds.length ? Math.round((m.correct / m.questionIds.length) * 100) : 0;
}

export function latestMock(p: Progress, grade: Grade): MockResult | undefined {
  return [...p.mocks].reverse().find((m) => m.grade === grade);
}

/** 直近の模試で間違えた問題がある単元（学習順） */
export function missedUnits(course: Course, m: MockResult): string[] {
  const missed = new Set<string>();
  m.questionIds.forEach((id, i) => {
    const entry = lookup(course, id);
    if (entry && m.answers[i] !== entry.question.answer) missed.add(entry.unitId);
  });
  return course.curriculum.units.filter((u) => missed.has(u.id)).map((u) => u.id);
}

/** 今日やることを、優先順位の高い順に並べる。先頭が「今日の一歩」。 */
export function planToday(course: Course, p: Progress, today: DateStr, rng: Rng): Step[] {
  const steps: Step[] = [];
  const goal = p.settings.goal;

  const plan = buildReview(course, p, today, rng);
  const reviewCount = reviewQuestionCount(plan);
  if (reviewCount > 0) steps.push({ kind: 'review', plan, questions: reviewCount });

  // 学習者を進ませるのは、教材のある単元だけ（教材の無い単元は飛ばして、次の教材のある単元へ）
  const whole = routeUnits(course, goal);
  const route = whole.filter((u) => course.content.has(u.id));
  /** まだ終えていない、教材の無い単元の数 */
  const unready = whole.filter((u) => !course.content.has(u.id) && !isDone(p, u.id)).length;
  const learning = route.find((u) => unitProgress(p, u.id).status === 'learning');
  if (learning) steps.push({ kind: 'unit', unitId: learning.id, phase: 'continue' });

  // 目標より下の級の模試: その級の単元をすべて終えたら（教材の無い単元が残っていれば、まだ）、腕試しとして 1 回だけ勧める
  for (const m of course.curriculum.mocks.filter((b) => b.grade > goal)) {
    const lower = gradeUnits(course, m.grade);
    if (lower.length > 0 && lower.every((u) => isDone(p, u.id)) && !latestMock(p, m.grade) && mockAvailable(course, m)) {
      steps.push({ kind: 'mock', grade: m.grade, reason: 'milestone' });
    }
  }

  const next = route.find((u) => unitProgress(p, u.id).status === 'new');
  if (next && !learning) steps.push({ kind: 'unit', unitId: next.id, phase: 'start' });

  if (unready > 0) {
    // 教材のある単元を終えても、ルートはまだ途中。総仕上げ（模試・受験の目安）へは進めず、続きができるまで待つ
    if (!learning && !next) steps.push({ kind: 'rest', unready });
  } else if (route.length > 0 && route.every((u) => isDone(p, u.id))) {
    const bp = blueprintFor(course, goal);
    const last = latestMock(p, goal);
    // 問題がそろっていない模試は勧めない
    const available = !!bp && mockAvailable(course, bp);
    if (bp && !last) {
      if (available) steps.push({ kind: 'mock', grade: goal, reason: 'first' });
    } else if (bp && last) {
      if (mockPercent(last) >= bp.safeLine) {
        steps.push({ kind: 'ready', grade: goal });
      } else {
        const weak = missedUnits(course, last);
        if (weak.length) steps.push({ kind: 'weak', grade: goal, unitIds: weak });
        if (available) steps.push({ kind: 'mock', grade: goal, reason: 'retry' });
      }
    }
  }

  if (steps.length === 0) steps.push({ kind: 'rest' });
  return steps;
}

/* ---------- ペース ---------- */

export interface Pace {
  /** 残りの学習時間の目安（分）。単元の目安時間 ＋ 模試 */
  remainingMinutes: number;
  /** 今のペースで終えるのに必要な日数 */
  daysNeeded: number;
  finishOn: DateStr;
  /** 受験予定日までの日数（予定日があるとき） */
  daysLeft?: number;
  /** 予定日に間に合わせるのに必要な 1 日あたりの分数（間に合っていれば undefined） */
  requiredPerDay?: number;
  /** requiredPerDay が、1 日に学べる量の目安（PACE_LIMIT_PER_DAY）を超えている。予定日までに全部を終えるのは難しい */
  overload?: boolean;
}

/** 1 日に学べる量の目安（分）。これを超えるペースが要るときは、「そのペースで間に合います」とは言わない */
export const PACE_LIMIT_PER_DAY = 480;

export function computePace(course: Course, p: Progress, today: DateStr): Pace {
  const goal = p.settings.goal;
  const route = routeUnits(course, goal);
  let remaining = route.filter((u) => !isDone(p, u.id)).reduce((n, u) => n + u.minutes, 0);
  const bp = blueprintFor(course, goal);
  if (bp && !latestMock(p, goal)) remaining += bp.minutes;
  const perDay = Math.max(5, p.settings.minutesPerDay);
  const daysNeeded = Math.ceil(remaining / perDay);
  const pace: Pace = { remainingMinutes: remaining, daysNeeded, finishOn: addDays(today, daysNeeded) };
  if (p.settings.examDate) {
    const daysLeft = diffDays(today, p.settings.examDate);
    pace.daysLeft = daysLeft;
    if (daysLeft > 0 && daysNeeded > daysLeft) {
      pace.requiredPerDay = Math.ceil(remaining / daysLeft);
      if (pace.requiredPerDay > PACE_LIMIT_PER_DAY) pace.overload = true;
    }
  }
  return pace;
}

/* ---------- 進み具合のまとめ ---------- */

export interface UnitSummary {
  unit: Unit;
  seen: number;
  /** 直近の解答が正解だった問題の割合（見た問題のうち） */
  accuracy: number | null;
  weak: boolean;
}

export function unitSummary(course: Course, p: Progress, unit: Unit): UnitSummary {
  const qs = course.content.get(unit.id)?.questions ?? [];
  const seen = qs.filter((q) => (p.questions[q.id]?.seen ?? 0) > 0);
  const right = seen.filter((q) => p.questions[q.id]?.lastCorrect === true).length;
  const accuracy = seen.length ? right / seen.length : null;
  return { unit, seen: seen.length, accuracy, weak: seen.length >= 3 && accuracy !== null && accuracy < RULES.weakAccuracy };
}

export interface Readiness {
  goal: Grade;
  total: number;
  /** total のうち、教材ができていて学べる単元の数（作成中の資格では total より少ない） */
  available: number;
  done: number;
  mastered: number;
  lastMock?: MockResult;
  lastMockPercent?: number;
  /** 直近の模試のうち初見だった問題の正答率 */
  lastMockUnseenPercent?: number;
  weakUnits: UnitSummary[];
  /** 復習待ちの問題数（期限に関係なく） */
  pendingReviews: number;
  /** 「受験の目安」に届いているか: 全単元に合格し、直近の模試が安全圏以上 */
  ready: boolean;
}

export function computeReadiness(course: Course, p: Progress): Readiness {
  const goal = p.settings.goal;
  const route = routeUnits(course, goal);
  const done = route.filter((u) => isDone(p, u.id)).length;
  const mastered = route.filter((u) => unitProgress(p, u.id).status === 'mastered').length;
  const lastMock = latestMock(p, goal);
  const bp = blueprintFor(course, goal);
  const lastMockPercent = lastMock ? mockPercent(lastMock) : undefined;
  return {
    goal,
    total: route.length,
    available: route.filter((u) => course.content.has(u.id)).length,
    done,
    mastered,
    lastMock,
    lastMockPercent,
    lastMockUnseenPercent: lastMock && lastMock.unseen > 0 ? Math.round((lastMock.unseenCorrect / lastMock.unseen) * 100) : undefined,
    weakUnits: route.map((u) => unitSummary(course, p, u)).filter((s) => s.weak),
    pendingReviews: Object.values(p.questions).filter((s) => s.review).length,
    ready: route.length > 0 && done === route.length && !!bp && lastMockPercent !== undefined && lastMockPercent >= bp.safeLine,
  };
}

/** まだ合格していない前提単元（単元ページで「先にこちら」を案内する）。教材がまだ無い単元は、終えようがないので案内しない */
export function missingPrerequisites(course: Course, p: Progress, unit: Unit): Unit[] {
  return unit.prerequisites
    .map((id) => course.units.get(id))
    .filter((u): u is Unit => !!u && course.content.has(u.id) && !isDone(p, u.id));
}

/** まだ確認していない補習単元 */
export function pendingRefreshers(course: Course, p: Progress, unit: Unit): Unit[] {
  return (unit.refreshers ?? [])
    .map((id) => course.units.get(id))
    .filter((u): u is Unit => !!u && course.content.has(u.id) && !isDone(p, u.id));
}

/** 合格済みの単元の id（学習順）。補強ドリルの出題範囲に使う */
export function doneUnitIds(course: Course, p: Progress): string[] {
  return routeUnits(course, p.settings.goal)
    .filter((u) => isDone(p, u.id))
    .map((u) => u.id);
}
