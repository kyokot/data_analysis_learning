/**
 * 復習を開いた回数の目印。復習を開くたびに 1 つ進める。
 *
 * 今日の復習は、日付・記録・この目印から決まる乱数で組む（engine/select.ts の reviewRng）。
 * 「今日」の問題数、下のナビの数、実際に始まる復習が、同じ組み方になるようにするため。
 * 日付と記録だけで決めると、定着チェック・おさらいの途中で「やめる」と（答えは、単元の分がそろうまで記録しない）、
 * 開き直したときに、解説を読んだばかりの同じ問題が、同じ数値で出てしまう。
 * 開くたびに目印を進めておけば、次に開く復習は別の組み方になり、「今日」の問題数は、その次の復習と合う。
 *
 * 進み具合とは別のキーに置く（ただの目印なので、バックアップには入れない）。保存できないときは、このページの間だけ覚える
 */
const KEY = 'toukei-michishirube.reviewturn';
let memory: number | null = null;

export function reviewTurn(): number {
  if (memory !== null) return memory;
  let n = 0;
  try {
    n = Number.parseInt(window.localStorage.getItem(KEY) ?? '0', 10);
  } catch {
    // 保存場所が使えない（プライベートブラウズなど）
  }
  memory = Number.isInteger(n) && n >= 0 ? n : 0;
  return memory;
}

export function bumpReviewTurn(): void {
  memory = (reviewTurn() + 1) % 1_000_000_000;
  try {
    window.localStorage.setItem(KEY, String(memory));
  } catch {
    // 保存できなくても、このページの間は効く
  }
}
