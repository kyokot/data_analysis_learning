import { afterEach, describe, expect, it, vi } from 'vitest';

/** 保存場所の代わり。broken にすると、読み書きで例外を投げる（プライベートブラウズなど） */
function fakeWindow(initial: Record<string, string> = {}, broken = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    localStorage: {
      getItem: (k: string) => {
        if (broken) throw new Error('blocked');
        return data.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (broken) throw new Error('blocked');
        data.set(k, v);
      },
    },
  };
}

async function load(win?: ReturnType<typeof fakeWindow>) {
  vi.resetModules();
  if (win) vi.stubGlobal('window', win);
  return import('../src/store/reviewTurn.ts');
}

describe('復習を開いた回数の目印', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('開くたびに 1 つ進み、保存される。読み込み直しても続きから', async () => {
    const win = fakeWindow();
    const a = await load(win);
    expect(a.reviewTurn()).toBe(0);
    a.bumpReviewTurn();
    a.bumpReviewTurn();
    expect(a.reviewTurn()).toBe(2);
    expect(win.data.get('toukei-michishirube.reviewturn')).toBe('2');
    // 再読み込み（モジュールを読み直す）
    const b = await load(win);
    expect(b.reviewTurn()).toBe(2);
    b.bumpReviewTurn();
    expect(win.data.get('toukei-michishirube.reviewturn')).toBe('3');
  });
  it('保存されていた値がおかしいときは 0 から', async () => {
    for (const bad of ['abc', '-4', '']) {
      const m = await load(fakeWindow({ 'toukei-michishirube.reviewturn': bad }));
      expect(m.reviewTurn()).toBe(0);
    }
    expect((await load(fakeWindow({ 'toukei-michishirube.reviewturn': '41' }))).reviewTurn()).toBe(41);
  });
  it('保存できなくても、このページの間は進む（window が無い環境でも落ちない）', async () => {
    const blocked = await load(fakeWindow({}, true));
    expect(blocked.reviewTurn()).toBe(0);
    blocked.bumpReviewTurn();
    expect(blocked.reviewTurn()).toBe(1);
    const none = await load();
    expect(none.reviewTurn()).toBe(0);
    none.bumpReviewTurn();
    expect(none.reviewTurn()).toBe(1);
  });
});
