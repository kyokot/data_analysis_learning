/**
 * コンテンツ検証 CLI。
 *
 *   npm run validate:content                              すべての資格を検証（未作成の単元はエラー）
 *   npm run validate:content -- --qualification toukei    1 つの資格だけ検証
 *   npm run validate:content -- --unit central            1 単元だけ検証（どの資格の単元かは自動で探す）
 *   npm run validate:content -- --allow-missing           未作成の単元・リンクを警告にとどめる
 */
import { findUnit, loadBundle, loadCurriculum, qualificationIds } from './lib/load-content.ts';
import { validateAll, validateUniqueUnitIds, type Issue } from '../src/content/validate.ts';

function main() {
  const args = process.argv.slice(2);
  const only: string[] = [];
  let allowMissing = false;
  let qualification: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--unit' && args[i + 1]) only.push(args[++i]!);
    else if (args[i] === '--qualification' && args[i + 1]) qualification = args[++i]!;
    else if (args[i] === '--allow-missing') allowMissing = true;
  }
  const known = qualificationIds();
  if (qualification !== undefined && !known.includes(qualification)) {
    console.error(`資格が見つかりません: ${qualification}（あるのは ${known.join(', ')}）`);
    process.exit(2);
  }
  const ids = qualification !== undefined ? [qualification] : known;

  const issues: Issue[] = [];
  // --unit で指定された単元を、資格ごとに分ける
  const onlyBy = new Map<string, string[]>();
  for (const unitId of only) {
    const owner = findUnit(unitId, ids);
    if (!owner) issues.push({ level: 'error', where: `units/${unitId}.json`, message: 'ファイルがありません' });
    else onlyBy.set(owner.qualification, [...(onlyBy.get(owner.qualification) ?? []), unitId]);
  }

  const summaries: string[] = [];
  /** どの資格の行にも数えられない指摘の数 */
  let outside = issues.length;
  const count = (list: Issue[]) => `エラー ${list.filter((i) => i.level === 'error').length} 件 / 警告 ${list.filter((i) => i.level === 'warning').length} 件`;
  for (const id of ids) {
    const mine = onlyBy.get(id);
    if (only.length && !mine) continue;
    const local: Issue[] = [];
    const bundle = loadBundle(id, local);
    for (const unitId of mine ?? []) {
      if (!(unitId in bundle.units)) local.push({ level: 'error', where: `units/${unitId}.json`, message: 'ファイルがありません' });
    }
    local.push(...validateAll(bundle, { allowMissing, only: mine }));
    // どの資格の指摘かが分かるよう、場所の先頭に資格の id を付ける
    issues.push(...local.map((i) => ({ ...i, where: `${id}/${i.where}` })));
    summaries.push(`${id}（${mine ? mine.join(', ') : `${Object.keys(bundle.units).length} 単元`}）: ${count(local)}`);
  }
  // 単元 id は、資格をまたいで重ならないこと（1 つの資格だけを検証するときも、全体で確かめる）
  if (!only.length) {
    const cross = validateUniqueUnitIds(known.map((id) => ({ id, curriculum: loadCurriculum(id) })));
    issues.push(...cross);
    outside += cross.length;
  }

  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warning');
  for (const i of warnings) console.log(`warn  ${i.where}: ${i.message}`);
  for (const i of errors) console.log(`ERROR ${i.where}: ${i.message}`);
  console.log('');
  // 資格ごとの行だけでは全体が分からないとき（資格が複数ある、どの行にも数えられない指摘がある）は、合計も出す
  if (summaries.length !== 1 || outside > 0) summaries.push(`合計: ${count(issues)}`);
  for (const line of summaries) console.log(line);
  process.exit(errors.length ? 1 : 0);
}

main();
