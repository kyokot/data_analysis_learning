/**
 * 学べる資格の一覧。
 * 資格ごとの設定（content/<id>/qualification.json）は小さいので、最初から読み込んでおく。
 * 教材の本体（単元・問題・カード・類題）は資格ごとのファイルに分けてあり、その資格を開くときに load() で読み込む。
 */
import takkenJson from '../content/takken/qualification.json';
import toukeiJson from '../content/toukei/qualification.json';
import type { ScopeData } from './content/scope.ts';
import type { ExamGuide, QualificationManifest } from './content/types.ts';
import type { Course } from './engine/model.ts';

export type { QualificationId } from './content/types.ts';

export interface QualificationMeta extends QualificationManifest {
  /** この資格の進み具合を保存する場所（localStorage のキー）。一度公開したら変えない */
  storageKey: string;
  /** 教材の本体を読み込む */
  load: () => Promise<QualificationPack>;
}

/** 資格 1 つ分の教材一式（src/content/packs/<id>.ts が作る） */
export interface QualificationPack {
  meta: QualificationMeta;
  course: Course;
  examGuide: ExamGuide;
  /** 公式の出題範囲表との対応（無い資格もある） */
  scope?: ScopeData;
  /** 正答を隠した解き直し検証を終えた単元（単元 id → 日付） */
  blindVerified: Record<string, string>;
}

export const QUALIFICATIONS: QualificationMeta[] = [
  {
    ...(toukeiJson as QualificationManifest),
    storageKey: 'toukei-michishirube.progress.v1',
    load: () => import('./content/packs/toukei.ts').then((m) => m.default),
  },
  {
    ...(takkenJson as QualificationManifest),
    storageKey: 'toukei-michishirube.progress.v1.takken',
    load: () => import('./content/packs/takken.ts').then((m) => m.default),
  },
];

/**
 * その資格を選べるか。公開前（status: 'hidden'）の資格は、preview が true のときだけ選べる
 * （preview の印は store/storage.ts の previewEnabled で読む）。
 */
export function isSelectable(q: Pick<QualificationManifest, 'status'>, preview: boolean): boolean {
  return q.status !== 'hidden' || preview;
}

/** いま選べる資格 */
export function selectableQualifications(preview: boolean): QualificationMeta[] {
  return QUALIFICATIONS.filter((q) => isSelectable(q, preview));
}

/** id から資格を引く。保存された値など、知らない id が来ることがあるので string で受ける */
export function qualificationMeta(id: string): QualificationMeta | undefined {
  return QUALIFICATIONS.find((q) => q.id === id);
}
