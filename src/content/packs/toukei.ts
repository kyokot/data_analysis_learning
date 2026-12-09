/**
 * 統計検定4級・3級の教材一式（content/toukei/ の JSON と、類題ジェネレーター）。
 * この資格を開くときにだけ読み込む（src/qualifications.ts の load）。ほかの場所から直接 import しない。
 */
import curriculumJson from '../../../content/toukei/curriculum.json';
import examGuideJson from '../../../content/toukei/exam-guide.json';
import resourcesJson from '../../../content/toukei/resources.json';
import scopeJson from '../../../content/toukei/scope.json';
import verificationJson from '../../../content/toukei/verification.json';
import { buildCourse } from '../../engine/model.ts';
import { allGenerators } from '../../generators/index.ts';
import { qualificationMeta, type QualificationPack } from '../../qualifications.ts';
import type { ScopeData } from '../scope.ts';
import type { CardDeck, Curriculum, ExamGuide, ResourceCatalog, UnitContent } from '../types.ts';

const modules = import.meta.glob<UnitContent>('../../../content/toukei/units/*.json', { eager: true, import: 'default' });
const cardModules = import.meta.glob<CardDeck>('../../../content/toukei/cards/*.json', { eager: true, import: 'default' });

const pack: QualificationPack = {
  meta: qualificationMeta('toukei')!,
  course: buildCourse(
    curriculumJson as unknown as Curriculum,
    Object.values(modules),
    resourcesJson as unknown as ResourceCatalog,
    allGenerators,
    Object.values(cardModules),
  ),
  examGuide: examGuideJson as ExamGuide,
  scope: scopeJson as unknown as ScopeData,
  blindVerified: verificationJson.blindVerified,
};

export default pack;
