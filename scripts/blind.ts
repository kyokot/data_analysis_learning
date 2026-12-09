/**
 * 独立した解き直し（ブラインド検証）のための補助 CLI。
 *
 *   tsx scripts/blind.ts export <単元id>
 *       正答・解説・選択肢メモを除いた問題だけを JSON で出力する。
 *   tsx scripts/blind.ts text <単元id> [<単元id> ...]
 *       同じ内容を、読みやすく短いテキストで出力する（複数の単元をまとめて指定できる）。
 *   tsx scripts/blind.ts check <単元id> <解答ファイル.json>
 *       解答ファイル { "<問題id>": <選んだ添字>, ... } を正答と突き合わせ、不一致を出力する。
 *
 * 単元 id は資格をまたいで重ならないので、どの資格の単元かは指定しなくてよい（content/<資格>/units/ から探す）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { findUnit } from './lib/load-content.ts';
import type { UnitContent } from '../src/content/types.ts';

const [mode, unitId, answersPath] = process.argv.slice(2);
if (!mode || !unitId) {
  console.error('usage: tsx scripts/blind.ts export <unitId> | check <unitId> <answers.json>');
  process.exit(2);
}
const load = (id: string) => {
  const found = findUnit(id);
  if (!found) {
    console.error(`単元が見つかりません: ${id}`);
    process.exit(2);
  }
  // カリキュラムにはあるが、教材がまだ無い単元（作成中・公開前の資格）
  if (!existsSync(found.file)) {
    console.error(`単元 ${id}（${found.qualification}）の教材は、まだありません: ${found.file}`);
    process.exit(2);
  }
  return JSON.parse(readFileSync(found.file, 'utf8')) as UnitContent;
};

if (mode === 'text') {
  for (const id of process.argv.slice(3)) {
    for (const q of load(id).questions) {
      console.log(`### ${q.id}`);
      console.log(q.stem);
      if (q.figure) console.log(`図表: ${JSON.stringify(q.figure)}`);
      q.choices.forEach((c, i) => console.log(`[${i}] ${c}`));
      console.log('');
    }
  }
  process.exit(0);
}

const content = load(unitId);

if (mode === 'export') {
  const blind = content.questions.map((q) => ({
    id: q.id,
    grade: q.grade,
    difficulty: q.difficulty,
    pool: q.pool,
    skill: q.skill,
    stem: q.stem,
    figure: q.figure,
    choices: q.choices.map((c, i) => `[${i}] ${c}`),
  }));
  console.log(JSON.stringify(blind, null, 2));
} else if (mode === 'check') {
  if (!answersPath) {
    console.error('解答ファイルを指定してください');
    process.exit(2);
  }
  const answers = JSON.parse(readFileSync(answersPath, 'utf8')) as Record<string, number>;
  let mismatch = 0;
  for (const q of content.questions) {
    const a = answers[q.id];
    if (a === undefined) {
      mismatch++;
      console.log(`MISSING  ${q.id}: 解答がありません`);
    } else if (a !== q.answer) {
      mismatch++;
      console.log(`MISMATCH ${q.id}: 解き直し = [${a}] ${q.choices[a] ?? '?'} / 正答キー = [${q.answer}] ${q.choices[q.answer]}`);
    }
  }
  console.log(`\n${content.questions.length} 問中 不一致 ${mismatch} 問`);
  process.exit(mismatch ? 1 : 0);
} else {
  console.error(`unknown mode: ${mode}`);
  process.exit(2);
}
