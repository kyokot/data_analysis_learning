/**
 * いま開いている資格の教材。
 * 教材の本体は資格ごとに分けてあり（src/content/packs/<id>.ts）、その資格を開くときに読み込んで、
 * setActivePack でここの変数に入れる。画面からは、これまでどおり `course` などを import して使う。
 *
 * 教材が入るまで `course` などは空なので、教材を読む画面は、資格を開いてから描くこと
 * （App.tsx の Root が、開き終えるまで待つ）。
 */
import { clearVariantCache, type Course } from '../engine/model.ts';
import { qualificationMeta, type QualificationMeta, type QualificationPack } from '../qualifications.ts';
import { clearSampleCache, type ScopeData } from './scope.ts';
import type { ExamGuide, Grade, QualificationId } from './types.ts';

/** いま開いている資格 */
export let qualification!: QualificationMeta;
export let course!: Course;
export let examGuide!: ExamGuide;
/** 正答を隠した解き直し検証を終えた単元（単元 id → 日付） */
export let blindVerified: Record<string, string> = {};
/** 公式の出題範囲表と単元の対応（無い資格では undefined） */
export let scope: ScopeData | undefined;

/** 資格の教材を読み込む（まだ切り替えない）。読み込めなければ失敗する */
export function loadPack(id: QualificationId): Promise<QualificationPack> {
  const meta = qualificationMeta(id);
  if (!meta) return Promise.reject(new Error(`unknown qualification: ${id}`));
  return meta.load();
}

/**
 * 読み込み済みの教材に切り替える。待ちのない 1 回の処理なので、
 * 進み具合の切り替えと同じ処理の中で呼べば、教材と進み具合が食い違った状態は画面に出ない。
 */
export function setActivePack(pack: QualificationPack): void {
  qualification = pack.meta;
  course = pack.course;
  examGuide = pack.examGuide;
  blindVerified = pack.blindVerified;
  scope = pack.scope;
  // 類題の控えは id だけで引くので、前の資格のものを残さない
  clearVariantCache();
  clearSampleCache();
}

/** 資格の教材を読み込んで、切り替える */
export async function activateQualification(id: QualificationId): Promise<QualificationPack> {
  const pack = await loadPack(id);
  setActivePack(pack);
  return pack;
}

/** 単元が対応する出題範囲表の行（級・大項目・小項目） */
export function officialRowsFor(unitId: string): { grade: Grade; major: string; minor: string; pdf: string }[] {
  if (!scope) return [];
  return scope.grades.flatMap((g) => g.rows.filter((r) => r.units.includes(unitId)).map((r) => ({ grade: g.grade, major: r.major, minor: r.minor, pdf: g.pdf })));
}
