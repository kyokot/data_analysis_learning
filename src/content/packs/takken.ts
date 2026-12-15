/**
 * 宅地建物取引士（宅建）の教材一式（content/takken/ の JSON）。
 * この資格を開くときにだけ読み込む（src/qualifications.ts の load）。ほかの場所から直接 import しない。
 * 類題ジェネレーターと、公式の出題範囲表との対応（scope.json）は無い。
 */
import curriculumJson from '../../../content/takken/curriculum.json';
import examGuideJson from '../../../content/takken/exam-guide.json';
import resourcesJson from '../../../content/takken/resources.json';
import verificationJson from '../../../content/takken/verification.json';
import { buildCourse } from '../../engine/model.ts';
import { qualificationMeta, type QualificationPack } from '../../qualifications.ts';
import type { CardDeck, Curriculum, ExamGuide, ResourceCatalog, UnitContent } from '../types.ts';

// 単元の教材と暗記カードは、content/takken/units/・cards/ に置く（54単元すべてにある。公開中（ready）の資格なので、欠けると検査がエラーにする）
const modules = import.meta.glob<UnitContent>('../../../content/takken/units/*.json', { eager: true, import: 'default' });
const cardModules = import.meta.glob<CardDeck>('../../../content/takken/cards/*.json', { eager: true, import: 'default' });

const pack: QualificationPack = {
  meta: qualificationMeta('takken')!,
  course: buildCourse(curriculumJson as unknown as Curriculum, Object.values(modules), resourcesJson as unknown as ResourceCatalog, [], Object.values(cardModules)),
  examGuide: examGuideJson as ExamGuide,
  // 解き直し検証を終えた単元と、その日付（verification.json の blindVerified）
  blindVerified: (verificationJson as { blindVerified?: Record<string, string> }).blindVerified ?? {},
};

export default pack;
