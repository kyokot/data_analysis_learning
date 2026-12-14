/**
 * 復習の組み方を変えるための目印。復習で 1 問でも答えたら（解説を見たら）、1 つ進める。
 *
 * 今日の復習は、日付・記録・この目印から決まる乱数で組む（engine/select.ts の reviewRng）。
 * 「今日」の問題数、下のナビの数、実際に始まる復習が、同じ組み方になるようにするため。
 * 日付と記録だけで決めると、定着チェック・おさらいの途中で「やめる」と（答えは、単元の分がそろうまで記録しない）、
 * 開き直したときに、解説を読んだばかりの同じ問題が、同じ数値で出てしまう。
 * 答えたときに目印を進めておけば、次に開く復習は、乱数で決まる部分（同じ条件の問題からの選び方・順・類題の数値）が変わり、
 * 「今日」の問題数は、その次の復習と合う。答えずに開いて出ただけなら進めない（「今日」の問題数を、見るたびに変えないため）。
 *
 * 進み具合とは別のキーに置く（ただの目印なので、バックアップには入れない。資格を分けてもいない）。
 * 保存場所の値は毎回読み直す: 別のタブが進めた分も拾って、2 つのタブで同じ組み方の復習を出さないため。
 * 保存できないときは、このページの間だけ覚える
 */
import { useSyncExternalStore } from 'react';

const KEY = 'toukei-michishirube.reviewturn';
/** これ以上の値は、壊れた値として扱う（ふつうの使い方では届かない） */
const LIMIT = 1_000_000_000;

/** このページが知っている、いちばん進んだ値 */
let memory = 0;
const listeners = new Set<() => void>();

function stored(): number {
  try {
    const n = Number.parseInt(window.localStorage.getItem(KEY) ?? '', 10);
    return Number.isInteger(n) && n >= 0 && n < LIMIT ? n : 0;
  } catch {
    // 保存場所が使えない（プライベートブラウズなど）
    return 0;
  }
}

/** いまの目印（このページで進めた分と、保存されている分の、進んでいるほう） */
export function reviewTurn(): number {
  memory = Math.max(memory, stored());
  return memory;
}

export function bumpReviewTurn(): void {
  memory = reviewTurn() + 1;
  try {
    window.localStorage.setItem(KEY, String(memory));
  } catch {
    // 保存できなくても、このページの間は効く
  }
  for (const listener of listeners) listener();
}

/** 目印が変わったら知らせる（このページで進めたとき、別のタブが進めたとき）。戻り値を呼ぶと、知らせるのをやめる */
export function subscribeReviewTurn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// 別のタブが目印を進めたら、このタブの「今日」・ナビの数も組み直す
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) for (const listener of listeners) listener();
  });
}

/** 画面で使う目印。変わると描き直す */
export function useReviewTurn(): number {
  return useSyncExternalStore(subscribeReviewTurn, reviewTurn, () => 0);
}
