/**
 * 暗記カード: その日にめくるカードを選び、「覚えた／もう一度」を記録する。
 *
 * - 「覚えた」でカードの箱が 1 つ上がり、次に出すまでの日数が延びる（1→3→7→16→35 日）
 * - 「もう一度」で箱 0 に戻り、同じ日のうちにまた出る
 * - 流し見（自動でめくるだけ）は思い出す練習ではないので、箱は動かさない。
 *   初めて見たカードは、翌日の「今日のカード」で思い出せるかを確かめる
 */
import type { Card, Grade } from '../content/types.ts';
import { addDays, type DateStr } from './dates.ts';
import { RULES, isSupportUnit, routeUnits, unitProgress, type CardState, type Course, type Progress } from './model.ts';
import { shuffle, type Rng } from './rng.ts';

export type CardScope = { kind: 'today' } | { kind: 'unit'; unitId: string } | { kind: 'grade'; grade: Grade };

/** 「今日のカード」の対象: 学習を始めた単元（補習を含む）。まだ無ければルートの最初の単元 */
export function startedUnitIds(course: Course, p: Progress): string[] {
  const all = course.curriculum.units.filter((u) => course.decks.has(u.id));
  const started = all.filter((u) => unitProgress(p, u.id).status !== 'new');
  if (started.length) return started.map((u) => u.id);
  const first = routeUnits(course, p.settings.goal).find((u) => course.decks.has(u.id));
  return first ? [first.id] : [];
}

function scopeUnitIds(course: Course, p: Progress, scope: CardScope): string[] {
  if (scope.kind === 'unit') return course.decks.has(scope.unitId) ? [scope.unitId] : [];
  if (scope.kind === 'grade') {
    return course.curriculum.units.filter((u) => course.decks.has(u.id) && (u.grade >= scope.grade || isSupportUnit(course, u))).map((u) => u.id);
  }
  return startedUnitIds(course, p);
}

function cardsOf(course: Course, unitIds: string[]): Card[] {
  return unitIds.flatMap((u) => course.decks.get(u) ?? []);
}

export function isDue(p: Progress, id: string, today: DateStr): boolean {
  const s = p.cards[id];
  return !!s && s.due <= today;
}

export interface CardCounts {
  total: number;
  /** 今日出す日になっているカード */
  due: number;
  /** まだ一度も見ていないカード */
  fresh: number;
  /** 箱 3 以上（3 回続けて覚えていた）のカード */
  solid: number;
}

export function cardCounts(course: Course, p: Progress, unitIds: string[], today: DateStr): CardCounts {
  const cs = cardsOf(course, unitIds);
  return {
    total: cs.length,
    due: cs.filter((c) => isDue(p, c.id, today)).length,
    fresh: cs.filter((c) => !p.cards[c.id]).length,
    solid: cs.filter((c) => (p.cards[c.id]?.box ?? 0) >= 3).length,
  };
}

/**
 * めくるカードを決める。
 * today: 出す日のカード（古い順）→ 新しいカード（学習順、上限あり）で size 枚まで
 * unit / grade: 出す日のカード → 新しいカード → まだ先のカード（箱の小さい順）で、全部または size 枚まで
 */
export function buildCardSession(course: Course, p: Progress, today: DateStr, scope: CardScope, rng: Rng, size: number = RULES.cardSessionSize): Card[] {
  const pool = cardsOf(course, scopeUnitIds(course, p, scope));
  const due = shuffle(
    pool.filter((c) => isDue(p, c.id, today)),
    rng,
  ).sort((a, b) => p.cards[a.id]!.due.localeCompare(p.cards[b.id]!.due) || p.cards[a.id]!.box - p.cards[b.id]!.box);
  const fresh = pool.filter((c) => !p.cards[c.id]);
  if (scope.kind === 'today') {
    const newCap = Math.min(RULES.cardNewPerSession, Math.max(0, size - due.length));
    return [...due, ...fresh.slice(0, newCap)].slice(0, size);
  }
  const later = shuffle(
    pool.filter((c) => p.cards[c.id] && !isDue(p, c.id, today)),
    rng,
  ).sort((a, b) => p.cards[a.id]!.box - p.cards[b.id]!.box);
  return [...due, ...fresh, ...later].slice(0, size);
}

/** 「今日のカード」の枚数（buildCardSession の today と同じ数。並べないので、乱数は要らない） */
export function todayCardCount(course: Course, p: Progress, today: DateStr, size: number = RULES.cardSessionSize): number {
  const pool = cardsOf(course, scopeUnitIds(course, p, { kind: 'today' }));
  const due = pool.filter((c) => isDue(p, c.id, today)).length;
  const fresh = pool.filter((c) => !p.cards[c.id]).length;
  const newCap = Math.min(RULES.cardNewPerSession, Math.max(0, size - due));
  return Math.min(size, due + Math.min(fresh, newCap));
}

/** 「覚えた」（good = true）か「もう一度」（good = false）を記録する */
export function gradeCard(p: Progress, cardId: string, good: boolean, today: DateStr): Progress {
  const prev: CardState = p.cards[cardId] ?? { box: 0, due: today, seen: 0 };
  const box = good ? Math.min(prev.box + 1, RULES.cardIntervals.length) : 0;
  const due = good ? addDays(today, RULES.cardIntervals[box - 1]!) : today;
  return { ...p, cards: { ...p.cards, [cardId]: { box, due, seen: prev.seen + 1 } } };
}

/** 流し見で見ただけのカードを記録する（箱は動かさない。初めてのカードは翌日に確かめる） */
export function markCardSeen(p: Progress, cardId: string, today: DateStr): Progress {
  const prev = p.cards[cardId];
  const next: CardState = prev ? { ...prev, seen: prev.seen + 1 } : { box: 0, due: addDays(today, 1), seen: 1 };
  return { ...p, cards: { ...p.cards, [cardId]: next } };
}
