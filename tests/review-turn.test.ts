import { afterEach, describe, expect, it, vi } from 'vitest';

const KEY = 'toukei-michishirube.reviewturn';

/**
 * 保存場所の代わり。blockRead / blockWrite にすると、読み・書きで例外を投げる（プライベートブラウズ、容量いっぱいなど）。
 * events を渡すと、addEventListener で登録された関数を覚えておく（別のタブからの storage イベントを、テストから起こすため）
 */
function fakeWindow(initial: Record<string, string> = {}, opts: { blockRead?: boolean; blockWrite?: boolean; data?: Map<string, string> } = {}) {
  const data = opts.data ?? new Map(Object.entries(initial));
  const handlers: ((e: { key: string | null }) => void)[] = [];
  return {
    data,
    fire: (key: string | null) => handlers.forEach((h) => h({ key })),
    addEventListener: (type: string, h: (e: { key: string | null }) => void) => {
      if (type === 'storage') handlers.push(h);
    },
    localStorage: {
      getItem: (k: string) => {
        if (opts.blockRead) throw new Error('blocked');
        return data.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (opts.blockWrite) throw new Error('blocked');
        data.set(k, v);
      },
    },
  };
}

async function load(win?: ReturnType<typeof fakeWindow> | { localStorage: unknown }) {
  vi.resetModules();
  if (win) vi.stubGlobal('window', win);
  return import('../src/store/reviewTurn.ts');
}

describe('復習の組み方を変える目印', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('進めるたびに 1 つ増え、保存される。読み込み直しても続きから', async () => {
    const win = fakeWindow();
    const a = await load(win);
    expect(a.reviewTurn()).toBe(0);
    a.bumpReviewTurn();
    a.bumpReviewTurn();
    expect(a.reviewTurn()).toBe(2);
    expect(win.data.get(KEY)).toBe('2');
    // 再読み込み（モジュールを読み直す）
    const b = await load(win);
    expect(b.reviewTurn()).toBe(2);
    b.bumpReviewTurn();
    expect(win.data.get(KEY)).toBe('3');
  });
  it('保存されていた値がおかしいときは 0 から（進めれば、ふつうに 1 になる）', async () => {
    for (const bad of ['abc', '-4', '', '1000000000', '99999999999999999999999']) {
      const win = fakeWindow({ [KEY]: bad });
      const m = await load(win);
      expect(m.reviewTurn(), bad).toBe(0);
      m.bumpReviewTurn();
      expect(m.reviewTurn(), bad).toBe(1);
      expect(win.data.get(KEY), bad).toBe('1');
    }
    expect((await load(fakeWindow({ [KEY]: '41' }))).reviewTurn()).toBe(41);
    expect((await load(fakeWindow({ [KEY]: '999999999' }))).reviewTurn()).toBe(999_999_999);
  });
  it('保存場所が使えなくても、このページの間は進む（window が無い環境、localStorage に触るだけで例外になる環境でも落ちない）', async () => {
    const blocked = await load(fakeWindow({}, { blockRead: true, blockWrite: true }));
    expect(blocked.reviewTurn()).toBe(0);
    blocked.bumpReviewTurn();
    expect(blocked.reviewTurn()).toBe(1);
    const none = await load();
    expect(none.reviewTurn()).toBe(0);
    none.bumpReviewTurn();
    expect(none.reviewTurn()).toBe(1);
    const throwing = await load({
      get localStorage(): never {
        throw new Error('SecurityError');
      },
    });
    expect(throwing.reviewTurn()).toBe(0);
    throwing.bumpReviewTurn();
    expect(throwing.reviewTurn()).toBe(1);
  });
  it('読めるが書けないとき（容量いっぱいなど）も、このページの間は進む。保存されている古い値に戻らない', async () => {
    const win = fakeWindow({ [KEY]: '7' }, { blockWrite: true });
    const m = await load(win);
    expect(m.reviewTurn()).toBe(7);
    m.bumpReviewTurn();
    m.bumpReviewTurn();
    expect(m.reviewTurn()).toBe(9);
    expect(win.data.get(KEY)).toBe('7');
  });
  it('別のタブが進めた分を拾う（2 つのタブで同じ値のまま、同じ組み方の復習を出さない）', async () => {
    // 2 つのタブ: 保存場所は共有、メモリは別々（モジュールを 2 回読み込む）
    const shared = new Map([[KEY, '5']]);
    const tabA = await load(fakeWindow({}, { data: shared }));
    expect(tabA.reviewTurn()).toBe(5);
    const tabB = await load(fakeWindow({}, { data: shared }));
    expect(tabB.reviewTurn()).toBe(5);
    // タブ B で復習に答える → 目印が進む。そのあとタブ A が（読み直さずに）進めても、B の分の続きから（6 を 2 回使わない）
    tabB.bumpReviewTurn();
    expect(shared.get(KEY)).toBe('6');
    tabA.bumpReviewTurn();
    expect(shared.get(KEY)).toBe('7');
    // 読むだけでも、別のタブが進めた値を拾う
    expect(tabB.reviewTurn()).toBe(7);
    tabB.bumpReviewTurn();
    expect(tabA.reviewTurn()).toBe(8);
  });
  it('変わったら知らせる: このページで進めたとき、別のタブが進めたとき（ほかのキーの変更では知らせない）', async () => {
    const win = fakeWindow();
    const m = await load(win);
    let calls = 0;
    const stop = m.subscribeReviewTurn(() => calls++);
    m.bumpReviewTurn();
    expect(calls).toBe(1);
    // 別のタブが保存場所を書き換えた
    win.data.set(KEY, '9');
    win.fire(KEY);
    expect(calls).toBe(2);
    expect(m.reviewTurn()).toBe(9);
    win.fire('toukei-michishirube.progress.v1.toukei');
    expect(calls).toBe(2);
    stop();
    m.bumpReviewTurn();
    win.fire(KEY);
    expect(calls).toBe(2);
  });
});
