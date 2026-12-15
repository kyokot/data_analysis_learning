/**
 * 受けている途中の確認テストと、その結果を、履歴の項目ごとに覚える。
 * 再読み込み・「戻る」「進む」・「やめる」のあとの「戻る」で、同じテストの続き（終えていれば同じ結果）に戻すため。
 *
 * - 置き場所は sessionStorage（このタブを開いている間だけ残る。再読み込みでは残る）。使えないときは、メモリにだけ持つ（再読み込みで消える）。
 * - 履歴の項目は、ルーターが付ける番号（scrollMemory.ts の entry）で見分ける。
 * - 書くのは、答えたとき・次の問題へ進んだとき・終えたときだけ。読むだけなら何も変えない。
 * - 書き込みに失敗したら、保存してある分をすべて消して、メモリに切り替える。
 *   古い状態だけが残ると、再読み込みのあとで、答えた問題にもう一度答えることになる（答えは 1 問ごとに記録しているので、二重に数えてしまう）。
 * - 新しい順に KEEP 件だけ残す（最後に書いた時刻で比べる）。
 * - 進み具合を消したとき・バックアップから戻したときは、その資格の分を忘れる（forget）。
 *   覚えてある答えは、もう進み具合の記録に入っていないので、続きから受けさせない。
 *   別のタブで消した・戻したときにも続きから始めないように、開くときにも、記録の代（store/recordEpoch.ts）が
 *   テストを始めたときと同じか、答えが記録に入っているかを確かめる（decideCheckOpening）。
 *
 * window には触らない（保存先は呼び出し側が渡す。テストで作り物を渡せるように）。
 */
import type { DateStr } from '../engine/dates.ts';
import { isValidDateStr } from '../engine/dates.ts';
import { isCheckId } from '../engine/model.ts';
import type { CheckResultView } from '../engine/checkView.ts';
import { CHECK_RESULT_KINDS } from '../engine/checkView.ts';
import type { Answer } from '../engine/progress.ts';

export interface CheckRecord {
  /** 資格の id（別の資格の記録を、同じ id の単元に使わない） */
  qualification: string;
  unitId: string;
  /** テストを始めた日 */
  day: DateStr;
  /** テストを始めたときの、進み具合の記録の代（store/recordEpoch.ts。消す・戻すと進む） */
  epoch: number;
  /** テストの番号（始めたときに付ける。複製したタブは同じ番号を持つので、同じテストを 2 回終えない。engine/progress.ts の isFinishedCheck） */
  id: string;
  /** 出した問題（出した順） */
  questionIds: string[];
  /** 答え（出した順。答えたところまで） */
  answers: Answer[];
  /** 見ている問題の番号（0 始まり）。答えた直後（解説を見ている間）は、その問題の番号のまま */
  index: number;
  /** 終えたテストの結果（途中なら無い） */
  result?: CheckResultView;
  /** 最後に書いた時刻（ミリ秒）。古いものから捨てる */
  at: number;
}

/** sessionStorage のうち、使う部分 */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const CHECK_SESSION_KEY = 'toukei-michishirube.check.v1';
/** 残す件数 */
export const KEEP = 6;
/** 1 回のテストの問題数の上限（壊れた記録を読まないための目安） */
const MAX_QUESTIONS = 50;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

function parseResult(raw: unknown, total: number): CheckResultView | undefined {
  if (!isObject(raw)) return undefined;
  const { correct, total: t, need, passed, kind, twice, prereq, doneOn, repeated } = raw;
  if (!isCount(correct) || !isCount(t) || !isCount(need) || t !== total || correct > t) return undefined;
  if (typeof passed !== 'boolean' || typeof twice !== 'boolean' || !isValidDateStr(doneOn)) return undefined;
  if (typeof kind !== 'string' || !(CHECK_RESULT_KINDS as readonly string[]).includes(kind)) return undefined;
  if (prereq !== undefined && typeof prereq !== 'string') return undefined;
  if (repeated !== undefined && repeated !== true) return undefined;
  return { correct, total: t, need, passed, kind: kind as CheckResultView['kind'], twice, doneOn, ...(prereq !== undefined ? { prereq } : {}), ...(repeated ? { repeated } : {}) };
}

/** 保存してあった 1 件を確かめる。形が合わなければ null（読んだ値をそのまま信じない） */
export function parseCheckRecord(raw: unknown): CheckRecord | null {
  if (!isObject(raw)) return null;
  const { qualification, unitId, day, epoch, id, questionIds, answers, index, result, at } = raw;
  if (typeof qualification !== 'string' || typeof unitId !== 'string' || !isValidDateStr(day)) return null;
  if (!isCount(epoch)) return null;
  if (!isCheckId(id)) return null;
  if (!Array.isArray(questionIds) || questionIds.length === 0 || questionIds.length > MAX_QUESTIONS) return null;
  if (!questionIds.every((q): q is string => typeof q === 'string')) return null;
  if (new Set(questionIds).size !== questionIds.length) return null;
  if (!Array.isArray(answers) || answers.length > questionIds.length) return null;
  const parsed: Answer[] = [];
  for (let i = 0; i < answers.length; i++) {
    const a: unknown = answers[i];
    if (!isObject(a) || a.questionId !== questionIds[i]) return null;
    if (a.choice !== null && !isCount(a.choice)) return null;
    parsed.push({ questionId: questionIds[i]!, choice: a.choice });
  }
  // 見ている問題は、まだ答えていない最初の問題か、答えた直後の問題
  if (!isCount(index) || index >= questionIds.length || (parsed.length !== index && parsed.length !== index + 1)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  const record: CheckRecord = { qualification, unitId, day, epoch, id, questionIds, answers: parsed, index, at };
  if (result !== undefined) {
    // 結果があるのは、全部に答えたテストだけ
    const view = parsed.length === questionIds.length ? parseResult(result, questionIds.length) : undefined;
    if (!view) return null;
    record.result = view;
  }
  return record;
}

export interface CheckSessions {
  /** この履歴の項目に覚えてあるテスト。無ければ null */
  get(entry: number): CheckRecord | null;
  /** この履歴の項目のテストを覚える（前の分は置き換える）。now は、いまの時刻（ミリ秒） */
  put(entry: number, record: Omit<CheckRecord, 'at'>, now: number): void;
  /** この履歴の項目のテストを忘れる（すぐにもう一度受けるとき、途中だったテストを終わりにしたとき、記録が変わってテストを作り直すとき） */
  clear(entry: number): void;
  /** これらの資格のテストを、すべて忘れる（進み具合を消したとき・バックアップから戻したとき） */
  forget(qualifications: readonly string[]): void;
}

export function createCheckSessions(storage: KeyValue | null): CheckSessions {
  /** 保存先が使えないときの置き場所 */
  let memory: Map<string, CheckRecord> | null = storage ? null : new Map();

  const load = (): Map<string, CheckRecord> => {
    if (memory) return memory;
    const all = new Map<string, CheckRecord>();
    try {
      const raw: unknown = JSON.parse(storage!.getItem(CHECK_SESSION_KEY) ?? '{}');
      if (isObject(raw)) {
        for (const [key, value] of Object.entries(raw)) {
          const record = parseCheckRecord(value);
          if (record) all.set(key, record);
        }
      }
    } catch {
      // 読めない・壊れている: 何も覚えていないものとして扱う
    }
    return all;
  };

  const save = (all: Map<string, CheckRecord>): void => {
    // 新しい順に KEEP 件だけ残す
    const kept = new Map([...all.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, KEEP));
    if (memory) {
      memory = kept;
      return;
    }
    try {
      storage!.setItem(CHECK_SESSION_KEY, JSON.stringify(Object.fromEntries(kept)));
    } catch {
      // 書けなかった: 古い状態を残さない（再読み込みのあとで、答えた問題にもう一度答えさせない）。以後はメモリに持つ
      try {
        storage!.removeItem(CHECK_SESSION_KEY);
      } catch {
        // 消すこともできない保存先には、そもそも何も入っていない
      }
      memory = kept;
    }
  };

  return {
    get: (entry) => load().get(String(entry)) ?? null,
    put(entry, record, now) {
      const all = new Map(load());
      all.set(String(entry), { ...record, at: now });
      save(all);
    },
    clear(entry) {
      const all = new Map(load());
      if (all.delete(String(entry))) save(all);
    },
    forget(qualifications) {
      const all = load();
      const kept = new Map([...all.entries()].filter(([, record]) => !qualifications.includes(record.qualification)));
      if (kept.size !== all.size) save(kept);
    },
  };
}

/** 覚えてあるテストを、この履歴の項目でどう開くか */
export type CheckOpening =
  /** 終えたテストの結果を見せる。stale は、その答えがいまの進み具合に入っていないとき（結果は、その日の記録としてだけ見せる） */
  | { kind: 'result'; record: CheckRecord & { result: CheckResultView }; stale: boolean }
  /** 続きから */
  | { kind: 'resume'; record: CheckRecord }
  /** 新しいテスト。dropped は、途中だったテストを終わりにしたとき（day: 別の日だった。changed: 記録か教材が変わっていた） */
  | { kind: 'new'; dropped?: { day: DateStr; reason: 'day' | 'changed' } };

export interface CheckOpenContext {
  /** いま開いている資格と単元 */
  qualification: string;
  unitId: string;
  today: DateStr;
  /** この資格の、いまの進み具合の記録の代（store/recordEpoch.ts） */
  epoch: number;
  /** いまも、この単元の確認テストに出せる問題か */
  isCheckQuestion(questionId: string): boolean;
  /** その問題に最後に答えた日（進み具合の記録から。答えていなければ undefined） */
  lastAnswered(questionId: string): DateStr | undefined;
}

/**
 * 覚えてあるテストの開き方を決める（読むだけ）。
 *  - 別の資格・別の単元の記録は使わない
 *  - 終えたテストは、結果を見せる
 *  - 途中のテストを続けられるのは、始めたのが今日で、答えが進み具合の記録に入っていて、問題がいまも出せるとき
 *  - 全部の問題に答えてあるテスト（「結果を見る」を押す前に閉じた）は、別の日でも、最後の問題から開く（答えた分の合否を、黙って捨てない）
 *  - 続けられないときは、新しいテスト。1 問でも答えていたら、終わりにした理由を伝える
 */
export function decideCheckOpening(stored: CheckRecord | null, ctx: CheckOpenContext): CheckOpening {
  if (!stored || stored.qualification !== ctx.qualification || stored.unitId !== ctx.unitId) return { kind: 'new' };
  // 覚えてある答えが、いまの進み具合にも入っているか（消した・前のバックアップに戻したあとは、入っていない）。
  // 記録の代が変わっていれば、入っていない（そのあと同じ問題に答え直していても、このテストの答えではない）。
  // 代が同じでも、答えた日を確かめる（代を保存できないブラウザで、別のタブが記録を消したとき）
  const recorded =
    stored.epoch === ctx.epoch &&
    stored.answers.every((a) => {
      const last = ctx.lastAnswered(a.questionId);
      return last !== undefined && last >= stored.day;
    });
  if (stored.result) return { kind: 'result', record: { ...stored, result: stored.result }, stale: !recorded };
  if (stored.answers.length === 0) return { kind: 'new' };
  if (!recorded) return { kind: 'new', dropped: { day: stored.day, reason: 'changed' } };
  // 別の日に続きを解かせない（答える問題が残っているときだけ。全部に答えてあれば、残りは「結果を見る」だけ）
  const answeredAll = stored.answers.length === stored.questionIds.length;
  if (stored.day !== ctx.today && !answeredAll) return { kind: 'new', dropped: { day: stored.day, reason: 'day' } };
  if (!stored.questionIds.every((q) => ctx.isCheckQuestion(q))) return { kind: 'new', dropped: { day: stored.day, reason: 'changed' } };
  return { kind: 'resume', record: stored };
}

/** このタブの sessionStorage を使う置き場所（使えなければ、メモリ） */
function browserStorage(): KeyValue | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    // 保存を止めているブラウザでは、触っただけで例外になることがある
    return null;
  }
}

export const checkSessions: CheckSessions = createCheckSessions(browserStorage());
