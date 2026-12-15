/**
 * 学習の進み具合（端末に保存する状態）の型と、教材データを引くための索引。
 * エンジンは React にも localStorage にも依存しない純粋な関数だけで書く。
 */
import type { Card, CardDeck, Curriculum, Grade, Question, ResourceCatalog, Unit, UnitContent } from '../content/types.ts';
import { GEN_PREFIX, makeQuestion, parseVariantId, type QuestionGenerator } from '../generators/types.ts';
import type { DateStr } from './dates.ts';

/* ---------- 教材データ ---------- */

export interface Course {
  curriculum: Curriculum;
  units: Map<string, Unit>;
  content: Map<string, UnitContent>;
  /** 固定の問題（content/<資格>/units の問題）。類題は含まない */
  questions: Map<string, { question: Question; unitId: string }>;
  resources: ResourceCatalog;
  /** 類題ジェネレーター（id → ジェネレーター） */
  generators: Map<string, QuestionGenerator>;
  /** 単元 id → その単元の類題ジェネレーター */
  generatorsByUnit: Map<string, QuestionGenerator[]>;
  /** 固定の問題 id → その問題の代わりに出せる類題ジェネレーター */
  replacedBy: Map<string, QuestionGenerator[]>;
  /** 単元 id → 暗記カード（学習順） */
  decks: Map<string, Card[]>;
  /** カード id → カードと単元 */
  cards: Map<string, { card: Card; unitId: string }>;
}

export function buildCourse(
  curriculum: Curriculum,
  contents: UnitContent[],
  resources: ResourceCatalog,
  gens: QuestionGenerator[] = [],
  cardDecks: CardDeck[] = [],
): Course {
  const units = new Map(curriculum.units.map((u) => [u.id, u]));
  const content = new Map<string, UnitContent>();
  const questions = new Map<string, { question: Question; unitId: string }>();
  for (const c of contents) {
    if (!units.has(c.unitId)) continue;
    content.set(c.unitId, c);
    for (const q of c.questions) questions.set(q.id, { question: q, unitId: c.unitId });
  }
  const generators = new Map<string, QuestionGenerator>();
  const generatorsByUnit = new Map<string, QuestionGenerator[]>();
  const replacedBy = new Map<string, QuestionGenerator[]>();
  for (const g of gens) {
    if (!units.has(g.unitId)) continue;
    generators.set(g.id, g);
    generatorsByUnit.set(g.unitId, [...(generatorsByUnit.get(g.unitId) ?? []), g]);
    for (const r of g.replaces) {
      if (questions.has(r)) replacedBy.set(r, [...(replacedBy.get(r) ?? []), g]);
    }
  }
  const decks = new Map<string, Card[]>();
  const cards = new Map<string, { card: Card; unitId: string }>();
  for (const d of cardDecks) {
    if (!units.has(d.unitId)) continue;
    decks.set(d.unitId, d.cards);
    for (const c of d.cards) cards.set(c.id, { card: c, unitId: d.unitId });
  }
  return { curriculum, units, content, questions, resources, generators, generatorsByUnit, replacedBy, decks, cards };
}

const variantCache = new Map<string, { question: Question; unitId: string } | null>();

/** 作った類題の控えを捨てる。控えは問題 id だけで引くので、教材（資格）を切り替えるときに呼ぶ */
export function clearVariantCache(): void {
  variantCache.clear();
}

/** 問題 id から問題を引く。類題（gen:…~seed）は種から作り直す。見つからなければ undefined */
export function lookup(course: Course, id: string): { question: Question; unitId: string } | undefined {
  const fixed = course.questions.get(id);
  if (fixed) return fixed;
  const v = parseVariantId(id);
  if (!v) return undefined;
  if (!variantCache.has(id)) {
    const g = course.generators.get(v.genId);
    let entry: { question: Question; unitId: string } | null = null;
    if (g) {
      try {
        entry = { question: makeQuestion(g, v.seed), unitId: g.unitId };
      } catch {
        entry = null;
      }
    }
    if (variantCache.size > 500) variantCache.clear();
    variantCache.set(id, entry);
  }
  return variantCache.get(id) ?? undefined;
}

export function isVariant(id: string): boolean {
  return id.startsWith(GEN_PREFIX) && id.includes('~');
}

/**
 * 解答の記録に使うキー。固定の問題はその id、類題はジェネレーター単位（gen:<id>）にまとめる
 * （類題は種ごとに別の id になるので、種ごとに記録すると際限なく増える）。
 */
export function statKey(id: string): string {
  const v = parseVariantId(id);
  return v ? `${GEN_PREFIX}${v.genId}` : id;
}

/**
 * その復習キーの「出し直し」で、もとの問題そのものが出るか。
 * 類題のキー（gen:<id>）と、類題で置き換える固定の問題は、数値の違う類題が出るので false
 */
export function retryShowsSameQuestion(course: Course, key: string): boolean {
  return !key.startsWith(GEN_PREFIX) && !(course.replacedBy.get(key)?.length);
}

/** 補習の単元（support: true のステージの単元。統計検定では数学の学び直し）かどうか */
export function isSupportUnit(course: Course, unit: Unit): boolean {
  return course.curriculum.stages.find((s) => s.id === unit.stageId)?.support === true;
}

/**
 * 目標の級に対する学習ルート（補習を除く、学習順の単元）。
 * 上の級の範囲は下の級の範囲を含むので、統計検定で 3級が目標なら 4級の範囲 → 3級の範囲の順にすべて。
 * 級が 1 つだけの資格では、補習を除くすべての単元。
 */
export function routeUnits(course: Course, goal: Grade): Unit[] {
  return course.curriculum.units.filter((u) => !isSupportUnit(course, u) && u.grade >= goal);
}

/** ある級「だけ」で新しく学ぶ単元（4級コース / 3級の差分コース） */
export function gradeUnits(course: Course, grade: Grade): Unit[] {
  return course.curriculum.units.filter((u) => !isSupportUnit(course, u) && u.grade === grade);
}

/* ---------- 進み具合 ---------- */

export interface Settings {
  onboarded: boolean;
  goal: Grade;
  /** 1 日の学習時間の目安（分） */
  minutesPerDay: number;
  /** 受験予定日（未定なら undefined） */
  examDate?: DateStr;
}

/**
 * new      まだ始めていない
 * learning 学習中（教材を開いた／確認テストに届かなかった）
 * passed   確認テストに合格（翌日以降の定着チェック待ち）
 * mastered 定着チェックにも合格
 */
export type UnitStatus = 'new' | 'learning' | 'passed' | 'mastered';

export interface UnitProgress {
  status: UnitStatus;
  /** 確認テストを受けた回数 */
  attempts: number;
  /** 直近の確認テスト */
  /** id は、そのテストの番号（画面で受けたテストだけに付く。複製したタブが、同じテストを 2 回終えないための目印） */
  lastCheck?: { date: DateStr; correct: number; total: number; questionIds: string[]; id?: string };
  passedOn?: DateStr;
  /** 定着チェックを出題できる最初の日 */
  confirmDue?: DateStr;
  masteredOn?: DateStr;
  /** 開いた外部教材のリンク id */
  visited: string[];
  /** 定着後のおさらい（間隔をあけて出す）。stage は RULES.maintainIntervals の位置 */
  maintain?: { stage: number; due: DateStr };
}

export interface QuestionStat {
  seen: number;
  correct: number;
  lastDate?: DateStr;
  lastCorrect?: boolean;
  /** 復習待ちなら、復習の段階（0 始まり）と次に出す日 */
  review?: { stage: number; due: DateStr };
}

export interface MockResult {
  id: string;
  grade: Grade;
  date: DateStr;
  /** かかった時間（秒） */
  seconds: number;
  questionIds: string[];
  /** 選んだ選択肢の添字。未回答は null */
  answers: (number | null)[];
  correct: number;
  /** 受験時点で一度も見たことがなかった問題の数と、そのうちの正答数 */
  unseen: number;
  unseenCorrect: number;
}

export interface ActiveMock {
  grade: Grade;
  questionIds: string[];
  answers: (number | null)[];
  flags: boolean[];
  /** 開始時刻・終了予定時刻（エポックミリ秒） */
  startedAt: number;
  endsAt: number;
  /** 開始時点で初見だった問題 id */
  unseenIds: string[];
}

/** 外部の模試・公式問題集の自己採点の記録 */
export interface ExternalScore {
  id: string;
  date: DateStr;
  grade: Grade;
  label: string;
  percent: number;
}

/** 暗記カード 1 枚の覚え具合。box 0 = まだ覚えていない、1〜5 = 覚えた回数に応じた箱 */
export interface CardState {
  box: number;
  /** 次に出す日 */
  due: DateStr;
  seen: number;
}

export interface Progress {
  version: 1;
  createdOn: DateStr;
  settings: Settings;
  units: Record<string, UnitProgress>;
  questions: Record<string, QuestionStat>;
  mocks: MockResult[];
  activeMock?: ActiveMock;
  external: ExternalScore[];
  /** 外部教材を開いて離れた記録（戻ってきたときに声をかける） */
  away?: { unitId: string; linkId: string; at: number };
  /** 暗記カードの覚え具合（カード id → 状態） */
  cards: Record<string, CardState>;
  /** 日ごとの解答数（学習の記録） */
  days: Record<DateStr, { answered: number; correct: number }>;
  lastBackupOn?: DateStr;
}

/** まっさらな進み具合。goal には、その資格の最初の目標（qualification.json の defaultGoal）を渡す */
export function emptyProgress(today: DateStr, goal: Grade = 3): Progress {
  return {
    version: 1,
    createdOn: today,
    settings: { onboarded: false, goal, minutesPerDay: 40 },
    units: {},
    questions: {},
    mocks: [],
    external: [],
    cards: {},
    days: {},
  };
}

export function unitProgress(p: Progress, unitId: string): UnitProgress {
  return p.units[unitId] ?? { status: 'new', attempts: 0, visited: [] };
}

/* ---------- 学習ルールの定数 ---------- */

export const RULES = {
  /** 確認テストの問題数と合格に必要な正答数 */
  checkSize: 5,
  checkPass: 4,
  /** 定着チェック（確認テスト合格の翌日以降）の問題数と合格に必要な正答数 */
  confirmSize: 3,
  confirmPass: 2,
  /** 間違えた問題を出し直す間隔（日）。最後まで正解すると復習待ちから外れる */
  reviewIntervals: [1, 3, 7],
  /** 1 回の復習で出す問題数の上限（復習が溜まっても新しい単元に進めるようにする） */
  reviewCap: 12,
  /** 1 回の復習で扱う定着チェックの単元数の上限 */
  confirmUnitsCap: 2,
  /** 弱点とみなす正答率（直近の解答） */
  weakAccuracy: 0.6,
  /** 定着した単元のおさらいの間隔（日）。最後の間隔をくり返す */
  maintainIntervals: [14, 30, 60],
  /** おさらい 1 単元あたりの問題数と、1 回の復習で扱う単元数の上限 */
  maintainSize: 2,
  maintainUnitsCap: 2,
  /** 暗記カード: 「覚えた」の回数（箱）ごとの次に出すまでの日数。箱 0 は同じ日にもう一度 */
  cardIntervals: [1, 3, 7, 16, 35],
  /** 暗記カード: 1 回のセッションの枚数と、そのうち新しいカードの上限 */
  cardSessionSize: 15,
  cardNewPerSession: 8,
} as const;

/** 確認テストの番号の長さの上限（壊れた値を読まないための目安） */
const CHECK_ID_MAX = 40;

/** 確認テストの番号として使える値か（空でない、短い文字列） */
export function isCheckId(x: unknown): x is string {
  return typeof x === 'string' && x.length > 0 && x.length <= CHECK_ID_MAX;
}

/**
 * 新しい確認テストの番号。時刻と乱数から作る（同じ番号が 2 つのテストに付くことは、まず無い）。
 * now はミリ秒、random は 0 以上 1 未満の数を返す関数
 */
export function newCheckId(now: number, random: () => number): string {
  const part = Math.floor(random() * 36 ** 8)
    .toString(36)
    .padStart(8, '0');
  return `${Math.max(0, Math.floor(now)).toString(36)}-${part}`;
}
