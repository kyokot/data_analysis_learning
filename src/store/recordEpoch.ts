/**
 * 進み具合の記録の「代」。「進み具合をすべて消す」と、バックアップからの復元で、その資格の代を 1 つ進める。
 *
 * 受けている途中の確認テスト（store/checkSession.ts）は、始めたときの代を覚えておく。
 * 開き直したとき・次に答えたとき・「結果を見る」を押したときに代が変わっていたら、そのテストの答えは、いまの記録のものではない
 * （別のタブで記録を消した・戻したあと、同じ問題に答え直していても、古い答えで合否や受けた回数を決めないため。
 *   答えた日だけでは、「答え直した」と「記録に残っている」を見分けられない）。
 * 結果の画面を開いたままのときも、代が変わっていれば、その結果を、いまの記録のものとしては見せない。
 *
 * 進み具合とは別のキーに置く（ただの目印なので、バックアップには入れない）。
 * 保存場所の値は毎回読み直す（別のタブが進めた分を拾う）。保存できないときは、このページの間だけ覚える
 * （このとき、別のタブが記録を消した・戻したことは、開いたままのページからは分からない。分かっている限界）。
 * window には触らない（保存先は呼び出し側が渡す。テストで作り物を渡せるように）。
 */
import type { KeyValue } from './checkSession.ts';

export const RECORD_EPOCH_KEY = 'toukei-michishirube.epoch.v1';
/** これ以上の値は、壊れた値として扱う（ふつうの使い方では届かない） */
const LIMIT = 1_000_000_000;

export interface RecordEpochs {
  /** その資格の、いまの代（進めたことが無ければ 0） */
  get(qualification: string): number;
  /** これらの資格の代を、1 つずつ進める */
  bump(qualifications: readonly string[]): void;
}

export function createRecordEpochs(storage: KeyValue | null): RecordEpochs {
  /** このページが知っている、いちばん進んだ値（保存できないときの置き場所でもある） */
  const memory = new Map<string, number>();

  const stored = (): Map<string, number> => {
    const all = new Map<string, number>();
    if (!storage) return all;
    try {
      const raw: unknown = JSON.parse(storage.getItem(RECORD_EPOCH_KEY) ?? '{}');
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        for (const [key, value] of Object.entries(raw)) {
          if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < LIMIT) all.set(key, value);
        }
      }
    } catch {
      // 読めない・壊れている: 何も進めていないものとして扱う
    }
    return all;
  };

  /** 保存されている値と、このページで進めた値の、進んでいるほう */
  const current = (): Map<string, number> => {
    const all = stored();
    for (const [key, value] of memory) all.set(key, Math.max(value, all.get(key) ?? 0));
    return all;
  };

  return {
    get: (qualification) => current().get(qualification) ?? 0,
    bump(qualifications) {
      if (qualifications.length === 0) return;
      const all = current();
      for (const q of qualifications) {
        const next = (all.get(q) ?? 0) + 1;
        all.set(q, next);
        memory.set(q, next);
      }
      try {
        storage?.setItem(RECORD_EPOCH_KEY, JSON.stringify(Object.fromEntries(all)));
      } catch {
        // 保存できなくても、このページの間は効く
      }
    },
  };
}

/** このブラウザの localStorage を使う置き場所（使えなければ、メモリ） */
function browserStorage(): KeyValue | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    // 保存を止めているブラウザでは、触っただけで例外になることがある
    return null;
  }
}

export const recordEpochs = createRecordEpochs(browserStorage());
