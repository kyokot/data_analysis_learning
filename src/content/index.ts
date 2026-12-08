/** content/ 以下の JSON をアプリに取り込む（ビルド時に束ねる） */
import curriculumJson from '../../content/curriculum.json';
import examGuideJson from '../../content/exam-guide.json';
import resourcesJson from '../../content/resources.json';
import scopeJson from '../../content/scope.json';
import verificationJson from '../../content/verification.json';
import { buildCourse } from '../engine/model.ts';
import { allGenerators } from '../generators/index.ts';
import type { CardDeck, Curriculum, ResourceCatalog, UnitContent } from './types.ts';

const modules = import.meta.glob<UnitContent>('../../content/units/*.json', { eager: true, import: 'default' });
const cardModules = import.meta.glob<CardDeck>('../../content/cards/*.json', { eager: true, import: 'default' });

export const course = buildCourse(
  curriculumJson as unknown as Curriculum,
  Object.values(modules),
  resourcesJson as unknown as ResourceCatalog,
  allGenerators,
  Object.values(cardModules),
);

export interface ExamGuide {
  checkedOn: string;
  basis: string;
  grades: {
    grade: 4 | 3;
    level: string;
    format: string;
    questions: string;
    minutes: string;
    passLine: string;
    fee: string;
    tools: string;
    result?: string;
    scope?: string;
  }[];
  links: { title: string; url: string; note?: string }[];
  books: { title: string; publisher: string; price: string; note: string }[];
}

export const examGuide = examGuideJson as ExamGuide;

/** 正答を隠した解き直し検証を終えた単元（単元 id → 日付） */
export const blindVerified: Record<string, string> = verificationJson.blindVerified;

/** 公式の出題範囲表と単元の対応 */
export const scope = scopeJson as unknown as import('./scope.ts').ScopeData;

/** 単元が対応する出題範囲表の行（級・大項目・小項目） */
export function officialRowsFor(unitId: string): { grade: 4 | 3; major: string; minor: string; pdf: string }[] {
  return scope.grades.flatMap((g) => g.rows.filter((r) => r.units.includes(unitId)).map((r) => ({ grade: g.grade, major: r.major, minor: r.minor, pdf: g.pdf })));
}
