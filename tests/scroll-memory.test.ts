import { describe, expect, it } from 'vitest';
import { createScrollMemory, ENTRY_KEY, type ScrollHost } from '../src/ui/scrollMemory.ts';

/**
 * 作り物のブラウザ。履歴の項目（state）の並びと、いまの位置、スクロール位置を持つ。
 * 本物と同じく、スクロール位置はページ（描かれている画面）のもので、履歴を動いても勝手には変わらない
 * （自動の復元を止めた状態）。
 */
function fakeBrowser(initialState: unknown = null) {
  const entries: unknown[] = [initialState];
  let index = 0;
  let y = 0;
  const calls: number[] = [];
  const host: ScrollHost = {
    getState: () => entries[index],
    setState: (s) => {
      entries[index] = s;
    },
    getY: () => y,
    scrollTo: (to) => {
      calls.push(to);
      y = to;
    },
  };
  return {
    host,
    calls,
    entries,
    /** 利用者がスクロールする */
    userScroll: (to: number) => {
      y = to;
    },
    /** リンクを押す・location.hash を変える（いまの項目より先を捨てて、新しい項目を足す） */
    push: () => {
      entries.splice(index + 1);
      entries.push(null);
      index = entries.length - 1;
    },
    /** navigate(…, { replace: true })（いまの項目の state を null にする） */
    replace: () => {
      entries[index] = null;
    },
    back: () => {
      index -= 1;
    },
    forward: () => {
      index += 1;
    },
    y: () => y,
  };
}

const keyAt = (entries: unknown[], i: number) => (entries[i] as Record<string, number>)[ENTRY_KEY];

describe('スクロール位置を覚える', () => {
  it('読み込んだ直後の項目に番号を付ける。「戻る」で来たことにはしない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    expect(keyAt(b.entries, 0)).toBe(100);
    expect(m.cameBack()).toBe(false);
    m.restore();
    expect(b.calls).toEqual([]);
  });

  it('新しく開いたページは上から（描き直す前に上へ戻す）', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(500);
    b.push();
    m.onNavigate();
    expect(b.calls).toEqual([0]);
    expect(m.cameBack()).toBe(false);
    expect(keyAt(b.entries, 1)).toBe(101);
    // 描き直したあとの restore は、新しく開いたページでは何もしない（ページが自分で動かした位置を打ち消さない）
    b.userScroll(300);
    m.restore();
    expect(b.y()).toBe(300);
  });

  it('「戻る」で来たページは、離れたときの位置に戻す。「進む」も同じ', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(500);
    b.push();
    m.onNavigate(); // A(500) → B
    b.userScroll(1200);
    b.back();
    m.onNavigate(); // B(1200) → A
    expect(m.cameBack()).toBe(true);
    // 描き直す前には動かさない（上にも戻さない）
    expect(b.y()).toBe(1200);
    m.restore();
    expect(b.y()).toBe(500);

    b.userScroll(640);
    b.forward();
    m.onNavigate(); // A(640) → B
    expect(m.cameBack()).toBe(true);
    m.restore();
    expect(b.y()).toBe(1200);

    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(640);
  });

  it('戻ったあとに新しいページを開くと、上から。番号は使い回さない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.push();
    m.onNavigate(); // A → B
    b.userScroll(900);
    b.back();
    m.onNavigate(); // → A
    m.restore();
    b.userScroll(50);
    b.push();
    m.onNavigate(); // A → C（B は捨てられる）
    expect(m.cameBack()).toBe(false);
    expect(b.y()).toBe(0);
    expect(keyAt(b.entries, 1)).toBe(102);
    b.userScroll(70);
    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(50);
    b.forward();
    m.onNavigate();
    m.restore();
    // C を離れたときの位置（B の 900 ではない）
    expect(b.y()).toBe(70);
  });

  it('置き換え（replace）で開いたページは、新しく開いたものとして上から。置き換えたページに戻ると、置き換えたあとの位置', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.push();
    m.onNavigate(); // A → B
    b.userScroll(400);
    b.replace();
    m.onNavigate(); // B を B' に置き換え
    expect(m.cameBack()).toBe(false);
    expect(b.y()).toBe(0);
    b.userScroll(250);
    b.push();
    m.onNavigate(); // B' → C
    b.back();
    m.onNavigate();
    expect(m.cameBack()).toBe(true);
    m.restore();
    expect(b.y()).toBe(250);
  });

  it('同じ項目のまま（同じアドレスをもう一度開いた）なら、何もしない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.push();
    m.onNavigate();
    b.userScroll(333);
    m.onNavigate();
    expect(b.y()).toBe(333);
    expect(m.cameBack()).toBe(false);
    // 「戻る」で来た直後に同じことが起きても、「戻る」で来たことは変わらない
    b.back();
    m.onNavigate();
    m.onNavigate();
    expect(m.cameBack()).toBe(true);
  });

  it('再読み込みのあと: 残っている番号と重ならない番号を付ける。覚えていない項目に戻ると、上から', () => {
    // 再読み込みの前に 100・101 を付けた履歴（いまは 2 つ目の項目にいる）
    const b = fakeBrowser({ [ENTRY_KEY]: 100 });
    b.push();
    b.entries[1] = { [ENTRY_KEY]: 101 };
    const m = createScrollMemory(b.host, 5000);
    // 番号はそのまま。読み込んだ直後は「戻る」で来たことにしない
    expect(keyAt(b.entries, 1)).toBe(101);
    expect(m.cameBack()).toBe(false);
    b.userScroll(800);
    b.push();
    m.onNavigate();
    expect(keyAt(b.entries, 2)).toBe(5000);
    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(800);
    // 再読み込みの前の項目（位置を覚えていない）
    b.back();
    m.onNavigate();
    expect(m.cameBack()).toBe(true);
    m.restore();
    expect(b.y()).toBe(0);
  });

  it('restore は何度呼んでも同じ（開発用では useEffect が2回動く）。「戻る」で来たことも、次にページを移るまで変わらない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(500);
    b.push();
    m.onNavigate();
    b.back();
    m.onNavigate();
    m.restore();
    expect(m.cameBack()).toBe(true);
    b.userScroll(77);
    m.restore();
    expect(b.y()).toBe(500);
    expect(m.cameBack()).toBe(true);
  });

  it('プログラムから移るとき（navigate）: 先に remember で覚えるので、呼び出し側がすぐ上へ戻しても、離れたページの位置は残る', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(641);
    // navigate → location.hash = …（hashchange はあとで届く）→ 呼び出し側の window.scrollTo(0, 0)
    m.remember();
    b.push();
    b.host.scrollTo(0);
    m.onNavigate();
    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(641);
    // remember は、次の onNavigate で使い切る。そのあとリンクで移るときは、そのときの位置を覚える
    b.userScroll(120);
    b.push();
    m.onNavigate();
    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(120);
  });

  it('remember のあと、同じ項目のままだった（同じアドレスへの navigate）なら、覚えた印は残さない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(300);
    m.remember();
    m.onNavigate(); // 同じアドレス: 何もしない
    // 「戻る」で来たことにもしない。番号も変わらない
    expect(m.cameBack()).toBe(false);
    expect(m.entry()).toBe(100);
    expect(b.y()).toBe(300);
    b.userScroll(900);
    b.push();
    m.onNavigate(); // リンクで移る: 900 を覚える
    b.back();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(900);
  });

  it('番号は数だけ。文字列などが入っていたら、番号なし（新しく開いた項目）として扱う', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(200);
    b.push();
    b.entries[1] = { [ENTRY_KEY]: '101' };
    m.onNavigate();
    expect(m.cameBack()).toBe(false);
    expect(b.y()).toBe(0);
    expect(keyAt(b.entries, 1)).toBe(101);
  });

  it('ほかの人が state に入れたものは残す', () => {
    const b = fakeBrowser({ other: 'x' });
    createScrollMemory(b.host, 7);
    expect(b.entries[0]).toEqual({ other: 'x', [ENTRY_KEY]: 7 });
  });

  it('restore(true): 開き直すと最初からになるページは、「戻る」で来たときも上から。新しく開いたときは何もしない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.push();
    m.onNavigate(); // A → B（新しく開いた）
    b.userScroll(35);
    m.restore(true);
    expect(b.y()).toBe(35);
    b.userScroll(420);
    b.push();
    m.onNavigate(); // B(420) → C
    b.userScroll(88);
    b.back();
    m.onNavigate(); // C → B（「戻る」）。描き直す前の位置は、C の 88 のまま
    expect(b.y()).toBe(88);
    m.restore(true);
    expect(b.y()).toBe(0);
    // 覚えた位置は消していない（上から見せるかどうかは、呼ぶ側が決める）
    m.restore();
    expect(b.y()).toBe(420);
  });

  it('entry: ページを移るたびに変わる。「戻る」では前の番号に戻る。置き換えでも変わる。同じ項目のままなら変わらない', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    expect(m.entry()).toBe(100);
    b.push();
    m.onNavigate();
    expect(m.entry()).toBe(101);
    m.onNavigate(); // 同じ項目のまま
    expect(m.entry()).toBe(101);
    b.back();
    m.onNavigate();
    expect(m.entry()).toBe(100);
    b.forward();
    m.onNavigate();
    expect(m.entry()).toBe(101);
    b.replace();
    m.onNavigate();
    expect(m.entry()).toBe(102);
  });

  it('同じ移動で onNavigate が2回呼ばれても（popstate と hashchange）、結果は1回のときと同じ', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    b.userScroll(641);
    m.remember();
    b.push();
    m.onNavigate();
    b.userScroll(15); // 開いたページが自分で動かした
    m.onNavigate();
    expect(b.y()).toBe(15);
    expect(m.cameBack()).toBe(false);
    b.userScroll(50);
    b.back();
    m.onNavigate();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(641);
    b.userScroll(700);
    b.forward();
    m.onNavigate();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(50);
    b.back();
    m.onNavigate();
    m.onNavigate();
    m.restore();
    expect(b.y()).toBe(700);
  });
});

describe('履歴の項目の番号が、いまの項目のものか（settled）', () => {
  it('アドレスを変えてから onNavigate までの間だけ false になる', () => {
    const b = fakeBrowser();
    const m = createScrollMemory(b.host, 100);
    expect(m.settled()).toBe(true);
    // 新しい項目へ移った（ブラウザの知らせは、まだ来ていない）
    b.push();
    expect(m.settled()).toBe(false);
    expect(m.entry()).toBe(100);
    m.onNavigate();
    expect(m.settled()).toBe(true);
    expect(m.entry()).toBe(101);
    // 「戻る」も同じ
    b.back();
    expect(m.settled()).toBe(false);
    m.onNavigate();
    expect(m.settled()).toBe(true);
    expect(m.entry()).toBe(100);
    // 置き換え
    b.replace();
    expect(m.settled()).toBe(false);
    m.onNavigate();
    expect(m.settled()).toBe(true);
    expect(m.entry()).toBe(102);
  });
});
