/**
 * 復習の画面に出す文（画面を描かずに確かめられるよう、文を作る所だけを分けてある）。
 */
import type { ReviewPlan } from '../engine/select.ts';

/**
 * 1回の量をしぼって持ち越した復習の内訳（例: 「定着チェック1単元、間違えた問題の出し直し8問」）。
 * 定着チェック・おさらいは、単元 1 つが 2〜3 問になるので、問題の数とまとめて「N件」とは書かない
 * （「あと9件」のあとに 11 問の復習が出る、という食い違いになる）。持ち越しが無ければ空文字
 */
export function deferredLabel(parts: ReviewPlan['deferredParts']): string {
  const out: string[] = [];
  if (parts.confirmUnits > 0) out.push(`定着チェック${parts.confirmUnits}単元`);
  if (parts.maintainUnits > 0) out.push(`おさらい${parts.maintainUnits}単元`);
  if (parts.retries > 0) out.push(`間違えた問題の出し直し${parts.retries}問`);
  return out.join('、');
}

/** 「今日」の復習の説明に足す一文（持ち越しがあるときだけ） */
export function deferredHomeNote(plan: Pick<ReviewPlan, 'deferred' | 'deferredParts'>): string {
  if (plan.deferred <= 0) return '';
  return `1回の量をしぼっているので、残り（${deferredLabel(plan.deferredParts)}）は、この復習のあとに続けて出ます（明日以降でもかまいません）。`;
}

/**
 * いま残っている復習の内訳。next は、いまの記録で組んだ次の復習。
 * 次の復習に出る分と、その先へ持ち越す分を合わせる
 */
export function remainingParts(next: Pick<ReviewPlan, 'confirms' | 'maintenance' | 'retries' | 'deferredParts'>): ReviewPlan['deferredParts'] {
  return {
    confirmUnits: next.confirms.length + next.deferredParts.confirmUnits,
    maintainUnits: next.maintenance.length + next.deferredParts.maintainUnits,
    retries: next.retries.length + next.deferredParts.retries,
  };
}

/**
 * 復習の結果に出す知らせ（終えた時点で、復習が残っているときだけ）。next は、終えたあとの記録で組んだ次の復習。
 * 始めたときの持ち越しの数は使わない。答えによって変わることがあるため
 * （持ち越した出し直しのもとの問題を、同じ回の定着チェック・おさらいで間違えると、その出し直しは明日に回る）
 */
export function remainingResultNote(next: Pick<ReviewPlan, 'confirms' | 'maintenance' | 'retries' | 'deferredParts'>): string {
  const label = deferredLabel(remainingParts(next));
  return label === '' ? '' : `復習は、まだ残っています（${label}）。続けて取り組めます（明日以降でもかまいません。1回の量をしぼっています）。`;
}

/**
 * 「間違えた問題の出し直し」の結果の下に出す説明。
 * heldBack は、出し直しに正解したのに明日また出る問題の数（engine/progress.ts の heldBackCount）
 */
export function retryResultNote(heldBack: number): string {
  const base = '正解した問題は、間隔を空けて（3日後・7日後）もう一度出ます。7日後の出し直しにも正解すると、その問題の出し直しは終わりです。間違えた問題は明日また出ます。';
  return heldBack > 0 ? `${base}ただし、正解のうち${heldBack}問は、この回の定着チェック・おさらいで間違えた問題の出し直しなので、明日また出ます。` : base;
}

/**
 * 復習の結果に出す、定着チェックの一文。
 * applied が false なのは、その単元の定着チェックを、もう済ませていたとき（2 つのタブで同じ復習を終えた、など）。
 * そのときは、今回の結果で単元の状態を変えていないので、「定着です」「学習中に戻します」とは書かない
 */
export function confirmResultNote(passed: boolean, applied: boolean): string {
  if (!applied) return 'この単元の定着チェックは、もう済んでいます（別のタブで終えたときなど）。今回の結果では、単元の状態を変えていません。';
  return passed ? '日を空けても解けました。この単元は定着です。' : '今回は届きませんでした。学習中に戻します。教材を見直して、確認テストからやり直しましょう。';
}

/**
 * 復習の結果に出す、おさらいの一文。nextInDays は、次のおさらいまでの日数。
 * 予定を変えなかったとき（その日のおさらいを、もう済ませていた）は undefined で、そのときは次の予定を書かない。
 * 間隔は日数で書く（いちばん長い間隔まで進んだあとは、全問正解でも間隔は延びないので、「もっと間を空けて」とは書かない）。
 * 間違えたときは、いつも予定を書き直すので（completeMaintenance）、「間違えた・日数なし」の文は、いまの画面からは出ない（備え）
 */
export function maintainResultNote(passed: boolean, nextInDays?: number): string {
  if (nextInDays === undefined) {
    return passed
      ? '忘れていませんでした。この単元のおさらいは、今日もう済んでいるので（別のタブで終えたときなど）、次の予定は変えていません。'
      : '少し忘れかけています。間違えた問題は明日また出します。';
  }
  return passed
    ? `忘れていませんでした。次のおさらいは、${nextInDays}日後に出します。`
    : `少し忘れかけています。間違えた問題は明日また出し、次のおさらいは${nextInDays}日後に出します。`;
}
