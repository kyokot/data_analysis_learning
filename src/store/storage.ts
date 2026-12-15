/**
 * 進み具合の保存と、バックアップ（書き出し・読み込み）。
 * 保存先はこの端末のブラウザ（localStorage）だけ。使えない環境ではメモリ上で動かす。
 *
 * 記録は資格ごとに別の場所（キー）へ保存する。
 *   - 統計検定: 'toukei-michishirube.progress.v1'（資格を選べるようになる前からの場所。形も変えない）
 *   - ほかの資格: src/qualifications.ts の storageKey
 *   - 最後に開いた資格: 'toukei-michishirube.qualification'（起動時にだけ読む）
 * 統計検定の記録の中に新しい項目を足したり、version を変えたりしないこと。
 * 古い画面（別のタブや、端末に残った古いファイル）は、知らない項目を捨て、version が 1 でない記録を空として上書きする。
 */
import type { Grade, QualificationId } from '../content/types.ts';
import { addDays, isValidDateStr, toDateStr } from '../engine/dates.ts';
import { RULES, emptyProgress, isCheckId, type Progress, type UnitProgress, type UnitStatus } from '../engine/model.ts';
import { isSelectable, QUALIFICATIONS, type QualificationMeta } from '../qualifications.ts';

/** 統計検定の記録の保存場所（資格を選べるようになる前から使っている。変えない） */
export const STORAGE_KEY = 'toukei-michishirube.progress.v1';
/** 最後に開いた資格の id の保存場所 */
export const POINTER_KEY = 'toukei-michishirube.qualification';
/** 公開前の資格も選べるようにする印（'1' のとき有効）の保存場所 */
export const PREVIEW_KEY = 'toukei-michishirube.preview';

/** 資格を選べるようになる前の記録・バックアップは、すべて統計検定のもの */
const LEGACY_ID: QualificationId = 'toukei';

/** 記録の検査に使う、資格ごとの決まり（目標にできる級と、最初の目標） */
export type GoalRules = Pick<QualificationMeta, 'goals' | 'defaultGoal'>;
/** 記録の保存場所と、検査の決まり */
export type RecordPlace = GoalRules & Pick<QualificationMeta, 'id' | 'storageKey'>;

const legacyPlace = (registry: readonly RecordPlace[] = QUALIFICATIONS): RecordPlace | undefined => registry.find((q) => q.id === LEGACY_ID);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const statuses: UnitStatus[] = ['new', 'learning', 'passed', 'mastered'];

/**
 * 保存データ・バックアップを検査して Progress に整える。
 * 形が合わない部分は捨てる（壊れたデータで画面が落ちないようにする）。読めなければ null。
 * 目標と級は、その資格で使えるもの（meta.goals）だけを通し、ほかは最初の目標（meta.defaultGoal）にする。
 * meta を省くと統計検定として検査する。
 */
export function sanitizeProgress(raw: unknown, meta: GoalRules = legacyPlace()!): Progress | null {
  if (!isObj(raw) || raw.version !== 1 || !isObj(raw.settings)) return null;
  const gradeOf = (v: unknown): Grade => (meta.goals.some((g) => g.grade === v) ? (v as Grade) : meta.defaultGoal);
  const base = emptyProgress(isValidDateStr(raw.createdOn) ? raw.createdOn : toDateStr(new Date()), meta.defaultGoal);
  const s = raw.settings;
  base.settings = {
    onboarded: s.onboarded === true,
    goal: gradeOf(s.goal),
    minutesPerDay: typeof s.minutesPerDay === 'number' && s.minutesPerDay >= 5 && s.minutesPerDay <= 600 ? s.minutesPerDay : 40,
    ...(isValidDateStr(s.examDate) ? { examDate: s.examDate } : {}),
  };
  if (isObj(raw.units)) {
    for (const [id, v] of Object.entries(raw.units)) {
      if (!isObj(v) || !statuses.includes(v.status as UnitStatus)) continue;
      const u: UnitProgress = {
        status: v.status as UnitStatus,
        attempts: typeof v.attempts === 'number' ? v.attempts : 0,
        visited: Array.isArray(v.visited) ? v.visited.filter((x): x is string => typeof x === 'string') : [],
      };
      if (isValidDateStr(v.passedOn)) u.passedOn = v.passedOn;
      if (isValidDateStr(v.confirmDue)) u.confirmDue = v.confirmDue;
      if (isValidDateStr(v.masteredOn)) u.masteredOn = v.masteredOn;
      const mt = v.maintain;
      if (isObj(mt) && typeof mt.stage === 'number' && isValidDateStr(mt.due)) u.maintain = { stage: Math.max(0, Math.floor(mt.stage)), due: mt.due };
      const lc = v.lastCheck;
      if (isObj(lc) && isValidDateStr(lc.date) && typeof lc.correct === 'number' && typeof lc.total === 'number' && Array.isArray(lc.questionIds)) {
        u.lastCheck = {
          date: lc.date,
          correct: lc.correct,
          total: lc.total,
          questionIds: lc.questionIds.filter((x): x is string => typeof x === 'string'),
          ...(isCheckId(lc.id) ? { id: lc.id } : {}),
        };
      }
      // 合格済みなのに定着チェックの日付が無いと、永久に定着しない。今日出せるようにする
      if (u.status === 'passed' && !u.confirmDue) u.confirmDue = toDateStr(new Date());
      // おさらいが入る前に定着した単元にも、おさらいの予定を付ける
      if (u.status === 'mastered' && !u.maintain) u.maintain = { stage: 0, due: addDays(u.masteredOn ?? toDateStr(new Date()), RULES.maintainIntervals[0]) };
      base.units[id] = u;
    }
  }
  if (isObj(raw.questions)) {
    for (const [id, v] of Object.entries(raw.questions)) {
      if (!isObj(v) || typeof v.seen !== 'number' || typeof v.correct !== 'number') continue;
      const r = v.review;
      base.questions[id] = {
        seen: v.seen,
        correct: v.correct,
        ...(isValidDateStr(v.lastDate) ? { lastDate: v.lastDate } : {}),
        ...(typeof v.lastCorrect === 'boolean' ? { lastCorrect: v.lastCorrect } : {}),
        ...(isObj(r) && typeof r.stage === 'number' && isValidDateStr(r.due) ? { review: { stage: r.stage, due: r.due } } : {}),
      };
    }
  }
  if (Array.isArray(raw.mocks)) {
    for (const m of raw.mocks) {
      if (!isObj(m) || !Array.isArray(m.questionIds) || !Array.isArray(m.answers) || !isValidDateStr(m.date)) continue;
      if (m.questionIds.length !== m.answers.length) continue;
      base.mocks.push({
        id: typeof m.id === 'string' ? m.id : `mock-${base.mocks.length}`,
        grade: gradeOf(m.grade),
        date: m.date,
        seconds: typeof m.seconds === 'number' ? m.seconds : 0,
        questionIds: m.questionIds.filter((x): x is string => typeof x === 'string'),
        answers: m.answers.map((a) => (typeof a === 'number' ? a : null)),
        correct: typeof m.correct === 'number' ? m.correct : 0,
        unseen: typeof m.unseen === 'number' ? m.unseen : 0,
        unseenCorrect: typeof m.unseenCorrect === 'number' ? m.unseenCorrect : 0,
      });
    }
  }
  const am = raw.activeMock;
  if (isObj(am) && Array.isArray(am.questionIds) && Array.isArray(am.answers) && Array.isArray(am.flags) && typeof am.startedAt === 'number' && typeof am.endsAt === 'number') {
    const n = am.questionIds.length;
    if (n > 0 && am.answers.length === n && am.flags.length === n && am.questionIds.every((x) => typeof x === 'string')) {
      base.activeMock = {
        grade: gradeOf(am.grade),
        questionIds: am.questionIds as string[],
        answers: am.answers.map((a) => (typeof a === 'number' ? a : null)),
        flags: am.flags.map((f) => f === true),
        startedAt: am.startedAt,
        endsAt: am.endsAt,
        unseenIds: Array.isArray(am.unseenIds) ? am.unseenIds.filter((x): x is string => typeof x === 'string') : [],
      };
    }
  }
  if (Array.isArray(raw.external)) {
    for (const e of raw.external) {
      if (!isObj(e) || !isValidDateStr(e.date) || typeof e.label !== 'string' || typeof e.percent !== 'number') continue;
      base.external.push({
        id: typeof e.id === 'string' ? e.id : `ext-${base.external.length}`,
        date: e.date,
        grade: gradeOf(e.grade),
        label: e.label.slice(0, 80),
        percent: Math.max(0, Math.min(100, e.percent)),
      });
    }
  }
  if (isObj(raw.cards)) {
    for (const [id, v] of Object.entries(raw.cards)) {
      if (isObj(v) && typeof v.box === 'number' && isValidDateStr(v.due)) {
        base.cards[id] = { box: Math.max(0, Math.min(RULES.cardIntervals.length, Math.floor(v.box))), due: v.due, seen: typeof v.seen === 'number' ? v.seen : 0 };
      }
    }
  }
  if (isObj(raw.days)) {
    for (const [d, v] of Object.entries(raw.days)) {
      if (isValidDateStr(d) && isObj(v) && typeof v.answered === 'number' && typeof v.correct === 'number') {
        base.days[d] = { answered: v.answered, correct: v.correct };
      }
    }
  }
  const aw = raw.away;
  if (isObj(aw) && typeof aw.unitId === 'string' && typeof aw.linkId === 'string' && typeof aw.at === 'number') {
    base.away = { unitId: aw.unitId, linkId: aw.linkId, at: aw.at };
  }
  if (isValidDateStr(raw.lastBackupOn)) base.lastBackupOn = raw.lastBackupOn;
  return base;
}

/** その資格の、保存してある記録。まだ無い・読めないときは null */
export function readRecord(meta: RecordPlace): Progress | null {
  try {
    const text = localStorage.getItem(meta.storageKey);
    return text ? sanitizeProgress(JSON.parse(text), meta) : null;
  } catch {
    // 保存領域が使えない・壊れている
    return null;
  }
}

/** その資格の記録を読む。まだ無い・読めないときは、新規に始める */
export function loadProgress(meta: RecordPlace): Progress {
  return readRecord(meta) ?? emptyProgress(toDateStr(new Date()), meta.defaultGoal);
}

/** 保存できたら true。保存領域が使えない場合は false（画面はそのまま動く）。 */
export function saveProgress(meta: RecordPlace, p: Progress): boolean {
  try {
    localStorage.setItem(meta.storageKey, JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/* ---------- 起動時に開く資格 ---------- */

/** 公開前（hidden）の資格も選べるようにしてあるか */
export function previewEnabled(): boolean {
  return readItem(PREVIEW_KEY) === '1';
}

/**
 * URL の ?preview=1 で、公開前の資格も選べるようにする（この端末に印を残す）。?preview=0 で印を消す。
 * 起動時、開く資格を決める前に呼ぶ。search には location.search を渡す。
 */
export function applyPreviewParam(search: string): void {
  const value = new URLSearchParams(search).get('preview');
  if (value !== '1' && value !== '0') return;
  try {
    if (value === '1') localStorage.setItem(PREVIEW_KEY, '1');
    else localStorage.removeItem(PREVIEW_KEY);
  } catch {
    // 保存領域が使えないときは、何もしない
  }
}

/** 最後に開いた資格を覚えておく（次に起動したときに、その資格を開く） */
export function writePointer(id: QualificationId): void {
  try {
    localStorage.setItem(POINTER_KEY, id);
  } catch {
    // 保存領域が使えないときは覚えない（次の起動では、記録のある資格か、選ぶ画面から始まる）
  }
}

export interface BootFacts {
  /** 最後に開いた資格として覚えてある id（無ければ null） */
  pointer: string | null;
  /** 資格を選べるようになる前からの場所（統計検定）に、記録があるか */
  hasLegacyRecord: boolean;
  /** いま選べる資格 */
  selectable: readonly QualificationId[];
}

/**
 * 起動時に開く資格を決める。null なら、資格を選ぶ画面から始める。
 *  1. 最後に開いた資格（いまも選べるもの）
 *  2. 統計検定の記録があれば、統計検定（資格を選べるようになる前から使っている人は、これまでどおり始まる）
 *  3. 選べる資格が 1 つだけなら、それ
 */
export function chooseBootQualification(facts: BootFacts): QualificationId | null {
  const pointed = facts.selectable.find((id) => id === facts.pointer);
  if (pointed) return pointed;
  if (facts.hasLegacyRecord) return LEGACY_ID;
  if (facts.selectable.length === 1) return facts.selectable[0]!;
  return null;
}

/** この端末の保存内容から、起動時に開く資格を決める */
export function bootQualification(registry: readonly QualificationMeta[] = QUALIFICATIONS): QualificationId | null {
  const preview = previewEnabled();
  return chooseBootQualification({
    pointer: readItem(POINTER_KEY),
    hasLegacyRecord: registry.some((q) => q.id === LEGACY_ID) && readItem(STORAGE_KEY) !== null,
    selectable: registry.filter((q) => isSelectable(q, preview)).map((q) => q.id),
  });
}

/* ---------- バックアップ ---------- */

const APP = 'toukei-michishirube';

/** 資格ごとの記録（ある資格だけ） */
export type BackupRecords = Partial<Record<QualificationId, Progress>>;

/** 読み込んだバックアップ */
export interface BackupFile {
  records: BackupRecords;
  /** 書き出したときに開いていた資格（その資格の記録が records にあるときだけ） */
  exportedFrom?: QualificationId;
}

/**
 * バックアップ用の文字列（JSON）。1 つのファイルに、資格ごとの記録をまとめて入れる。
 * 学習中の模試や離席の記録は含めない。
 *
 * いちばん外側に version を置かないこと。古い画面は、外側の version: 1 だけを見て統計検定の記録として読み込むので、
 * version があると、ほかの資格の記録が統計検定の場所に入ってしまう（無ければ「読み込めませんでした」になる）。
 */
export function exportBackup(records: BackupRecords, exportedFrom: QualificationId): string {
  const out: Record<string, unknown> = {};
  for (const [id, p] of Object.entries(records)) {
    if (!p) continue;
    const { activeMock: _m, away: _a, ...rest } = p;
    out[id] = rest;
  }
  return JSON.stringify({ app: APP, format: 2, exportedFrom, records: out });
}

/**
 * バックアップを読む。読めなければ null。
 *  - これまでの形式（外側に version がある。資格の区別がなかったころのファイル）は、統計検定の記録として読む
 *  - いまの形式（format: 2）は、資格ごとの記録を、それぞれの資格の決まりで検査する。知らない資格の記録は読まない
 */
export function importBackup(text: string, registry: readonly RecordPlace[] = QUALIFICATIONS): BackupFile | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim());
  } catch {
    return null;
  }
  if (!isObj(raw)) return null;
  if ('version' in raw) {
    const place = legacyPlace(registry);
    const p = place ? sanitizeProgress(raw, place) : null;
    return p ? { records: { [LEGACY_ID]: p } } : null;
  }
  if (raw.app !== APP || raw.format !== 2 || !isObj(raw.records)) return null;
  const records: BackupRecords = {};
  for (const place of registry) {
    const p = Object.hasOwn(raw.records, place.id) ? sanitizeProgress(raw.records[place.id], place) : null;
    if (p) records[place.id] = p;
  }
  if (Object.keys(records).length === 0) return null;
  const from = registry.find((q) => q.id === raw.exportedFrom && records[q.id])?.id;
  return from ? { records, exportedFrom: from } : { records };
}
