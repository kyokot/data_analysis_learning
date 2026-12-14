/**
 * ルーターとスクロール位置のつなぎ（src/ui/router.tsx）のテスト。
 * 位置の覚え方そのもの（src/ui/scrollMemory.ts）は tests/scroll-memory.test.ts で確かめている。
 * ここでは、作り物の window（履歴・アドレス・スクロール位置・イベント）を渡して、navigate と、
 * popstate・hashchange の登録が、その覚え方に正しくつながっているかを確かめる。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * React の代わり。このテストは画面を描かない（Node で動く）ので、ルーターのフック（useEntry・useScrollRestore）が
 * React に何を渡したか（購読のしかた、いまの値の読み方、効果とその依存）を控えて、それを直接動かして確かめる。
 */
const react = vi.hoisted(() => ({
  stores: [] as { subscribe: (cb: () => void) => () => void; getSnapshot: () => unknown }[],
  effects: [] as { run: () => void; deps: unknown[] }[],
}));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useSyncExternalStore: (subscribe: (cb: () => void) => () => void, getSnapshot: () => unknown) => {
    react.stores.push({ subscribe, getSnapshot });
    return getSnapshot();
  },
  useEffect: (run: () => void, deps: unknown[]) => {
    react.effects.push({ run, deps });
  },
}));

/**
 * 作り物のブラウザ。本物と同じく、
 * - location.hash を変えると、履歴に項目を足す。hashchange は、あとで（flush で）届く。
 * - popstate は、項目を移ったその場で届く（届けないブラウザのふりもできる）。
 * - 履歴を飛んだ先のアドレスが同じなら、hashchange は出ない。
 * - スクロール位置は、履歴を動いても勝手には変わらない（自動の復元を止めた状態）。
 */
const env = vi.hoisted(() => {
  interface Entry {
    hash: string;
    state: unknown;
  }
  let entries: Entry[] = [{ hash: '', state: null }];
  let index = 0;
  let y = 0;
  let pending = 0;
  const mode = { popstate: true };
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  const fire = (type: string) => handlers.get(type)?.forEach((fn) => fn({ type }));
  const at = () => entries[index]!;
  const location = {
    get hash() {
      return at().hash;
    },
    set hash(hash: string) {
      if (hash === at().hash) return;
      entries.splice(index + 1);
      entries.push({ hash, state: null });
      index = entries.length - 1;
      if (mode.popstate) fire('popstate');
      pending += 1;
    },
  };
  const history = {
    scrollRestoration: 'auto',
    get state() {
      return at().state;
    },
    replaceState: (state: unknown, _title: string, hash?: string) => {
      entries[index] = { hash: hash ?? at().hash, state };
    },
  };
  const window = {
    location,
    history,
    get scrollY() {
      return y;
    },
    scrollTo: (_x: number, to: number) => {
      y = to;
    },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers.get(type) ?? handlers.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (e: unknown) => void) => void handlers.get(type)?.delete(fn),
    dispatchEvent: (e: { type: string }) => {
      fire(e.type);
      return true;
    },
  };
  Object.assign(globalThis, { window, HashChangeEvent: class extends Event {} });
  return {
    history,
    location,
    /** 読み込み直した状態にする（履歴は1項目、登録は空） */
    reset: (popstate: boolean) => {
      entries = [{ hash: '', state: null }];
      index = 0;
      y = 0;
      pending = 0;
      mode.popstate = popstate;
      handlers.clear();
      history.scrollRestoration = 'auto';
    },
    /** あとで届く hashchange を届ける */
    flush: () => {
      for (; pending > 0; pending -= 1) fire('hashchange');
    },
    /** 「戻る」「進む」（履歴を delta だけ動く） */
    go: (delta: number) => {
      const from = at().hash;
      index += delta;
      if (mode.popstate) fire('popstate');
      if (at().hash !== from) pending += 1;
    },
    userScroll: (to: number) => {
      y = to;
    },
    y: () => y,
    length: () => entries.length,
  };
});

/** 読み込み直して、ルーターを取り直す（ルーターは、読み込んだときに登録をする） */
async function load(popstate: boolean) {
  env.reset(popstate);
  vi.resetModules();
  react.stores.length = 0;
  react.effects.length = 0;
  return import('../src/ui/router.tsx');
}

/** フックを1回呼んで（＝1回描いて）、React に渡した効果と依存を受け取る */
function render(hook: () => void) {
  react.effects.length = 0;
  hook();
  expect(react.effects).toHaveLength(1);
  return react.effects[0]!;
}

/** リンクを押す（location.hash が変わる。navigate は通らない） */
const click = (hash: string) => {
  env.location.hash = hash;
};

describe.each([
  ['popstate がその場で届くブラウザ', true],
  ['hashchange だけが、あとで届くブラウザ', false],
])('ルーターとスクロール位置: %s', (_name, popstate) => {
  beforeEach(() => {
    env.reset(popstate);
  });

  it('読み込んだときに、ブラウザの自動の復元を止める', async () => {
    await load(popstate);
    expect(env.history.scrollRestoration).toBe('manual');
  });

  it('リンクで移ると上から。「戻る」で、離れたときの位置に戻る', async () => {
    const r = await load(popstate);
    env.userScroll(300);
    click('#library');
    env.flush();
    expect(env.y()).toBe(0);
    expect(r.cameBack()).toBe(false);
    env.userScroll(120);
    env.go(-1);
    env.flush();
    expect(r.cameBack()).toBe(true);
    // 描き直す前には動かさない
    expect(env.y()).toBe(120);
    r.restoreScroll();
    expect(env.y()).toBe(300);
    env.go(1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(120);
  });

  it('navigate のあと、呼び出し側がすぐ上へ戻しても、離れたページの位置は残る', async () => {
    const r = await load(popstate);
    env.userScroll(641);
    r.navigate({ name: 'flash' });
    // 呼び出し側（hashchange が届く前に動く）
    env.userScroll(0);
    env.flush();
    expect(env.y()).toBe(0);
    env.go(-1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(641);
  });

  it('置き換え（replace）は、履歴を増やさず、その場で上から。「戻る」1回で、前のページの位置に戻る', async () => {
    const r = await load(popstate);
    env.userScroll(210);
    click('#tables');
    env.flush();
    env.userScroll(900);
    r.navigate({ name: 'tables', id: 'kenri' }, { replace: true });
    expect(env.location.hash).toBe('#tables-kenri');
    expect(env.y()).toBe(0);
    expect(env.length()).toBe(2);
    expect(r.cameBack()).toBe(false);
    env.userScroll(55);
    env.go(-1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(210);
    env.go(1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(55);
  });

  it('同じアドレスへの navigate は、位置を変えない。そのあとリンクで移るときは、そのときの位置を覚える', async () => {
    const r = await load(popstate);
    click('#home');
    env.flush();
    env.userScroll(333);
    r.navigate({ name: 'home' });
    env.flush();
    expect(env.y()).toBe(333);
    expect(env.length()).toBe(2);
    // 「戻る」で来たことにもしない
    expect(r.cameBack()).toBe(false);
    env.userScroll(480);
    click('#library');
    env.flush();
    env.go(-1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(480);
  });

  it('アドレスは違うが同じページになる項目（何も付いていないアドレスと #home）の間でも、位置を覚えて戻す', async () => {
    const r = await load(popstate);
    expect(r.parseHash('')).toEqual(r.parseHash('#home'));
    env.userScroll(150);
    click('#home');
    env.flush();
    expect(env.y()).toBe(0);
    env.userScroll(40);
    env.go(-1);
    env.flush();
    expect(r.cameBack()).toBe(true);
    r.restoreScroll();
    expect(env.y()).toBe(150);
    env.go(1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(40);
  });

  it('開き直すと最初からになるページ（restoreScroll(true)）は、「戻る」で来ても上から。新しく開いたときは動かさない', async () => {
    const r = await load(popstate);
    r.navigate({ name: 'check', id: 'u1' });
    env.flush();
    env.userScroll(35); // 開いたページが自分で動かした
    r.restoreScroll(true);
    expect(env.y()).toBe(35);
    env.userScroll(260);
    click('#guide');
    env.flush();
    env.userScroll(77);
    env.go(-1);
    env.flush();
    r.restoreScroll(true);
    expect(env.y()).toBe(0);
  });
});

describe.each([
  ['popstate がその場で届くブラウザ', true],
  ['hashchange だけが、あとで届くブラウザ', false],
])('画面を描き直したあとの位置決め（useScrollRestore）: %s', (_name, popstate) => {
  it('同じページになる別の項目（何も付いていないアドレスと #home）へ動くと、効果が動き直して、位置を戻す', async () => {
    const r = await load(popstate);
    const home = { name: 'home' } as const;
    const first = render(() => r.useScrollRestore(home));
    // 読み込んだ直後: 何もしない
    env.userScroll(150);
    first.run();
    expect(env.y()).toBe(150);
    // 同じ項目のまま描き直しても、依存は変わらない（効果は動き直さない）
    expect(render(() => r.useScrollRestore(home)).deps).toEqual(first.deps);

    click('#home');
    env.flush();
    const second = render(() => r.useScrollRestore(home));
    // ページは同じ（今日）でも、履歴の項目が違うので、依存が変わる
    expect(second.deps).not.toEqual(first.deps);
    second.run();
    expect(env.y()).toBe(0);

    env.userScroll(40);
    env.go(-1);
    env.flush();
    const back = render(() => r.useScrollRestore(home));
    expect(back.deps).toEqual(first.deps);
    expect(back.deps).not.toEqual(second.deps);
    back.run();
    expect(env.y()).toBe(150);
    env.go(1);
    env.flush();
    render(() => r.useScrollRestore(home)).run();
    expect(env.y()).toBe(40);
  });

  it('ページ（名前・id）が変われば、依存が変わる', async () => {
    const r = await load(popstate);
    const a = render(() => r.useScrollRestore({ name: 'unit', id: 'u1' }));
    const b = render(() => r.useScrollRestore({ name: 'unit', id: 'u2' }));
    const c = render(() => r.useScrollRestore({ name: 'check', id: 'u1' }));
    expect(b.deps).not.toEqual(a.deps);
    expect(c.deps).not.toEqual(a.deps);
  });

  it('問題を解くページ（FOCUS）は、「戻る」で来ても上から。ほかのページは、離れたときの位置', async () => {
    const r = await load(popstate);
    expect(r.FOCUS.length).toBeGreaterThan(0);
    for (const name of r.FOCUS) {
      // id が要るページ（確認テストなど）と、要らないページ（模試の途中など）がある
      const withId = r.parseHash(`#${name}-u1`);
      const page = withId.name === name ? withId : r.parseHash(`#${name}`);
      expect(page.name).toBe(name);
      click(r.toHash(page));
      env.flush();
      // 新しく開いたとき: 開いたページが自分で動かした位置は、そのまま
      env.userScroll(35);
      render(() => r.useScrollRestore(page)).run();
      expect(env.y()).toBe(35);
      env.userScroll(260);
      click('#guide');
      env.flush();
      env.userScroll(500);
      env.go(-1);
      env.flush();
      render(() => r.useScrollRestore(page)).run();
      expect(env.y()).toBe(0);
      // 「進む」で来た、ふつうのページ（#guide）は、離れたときの位置
      env.go(1);
      env.flush();
      render(() => r.useScrollRestore({ name: 'guide' })).run();
      expect(env.y()).toBe(500);
    }
  });
});

describe('ルーターとスクロール位置: アドレスが同じ項目へ履歴を飛ぶ（hashchange は出ない。popstate で分かる）', () => {
  it('React には、popstate でも hashchange でも知らせる。項目の番号は、知らせたときにはもう変わっている', async () => {
    const r = await load(true);
    const firstEntry = r.useEntry();
    const store = react.stores.at(-1)!;
    expect(store.getSnapshot()).toBe(firstEntry);
    const seen: unknown[] = [];
    const off = store.subscribe(() => seen.push(store.getSnapshot()));
    click('#home');
    // その場で届く popstate
    expect(seen).toHaveLength(1);
    const homeEntry = seen[0];
    expect(homeEntry).not.toBe(firstEntry);
    env.flush();
    // あとで届く hashchange（番号は同じまま）
    expect(seen).toEqual([homeEntry, homeEntry]);
    click('#unit-u1');
    env.flush();
    click('#home');
    env.flush();
    const lastEntry = store.getSnapshot();
    expect(new Set([firstEntry, homeEntry, seen[2], lastEntry]).size).toBe(4);
    // アドレスが同じ項目へ飛ぶ: 届くのは popstate だけ。それでも React に知らせ、番号は飛んだ先のもの
    seen.length = 0;
    env.go(-2);
    env.flush();
    expect(seen).toEqual([homeEntry]);
    // useRoute（アドレス）も、同じ登録で知らされる
    r.useRoute();
    const routeStore = react.stores.at(-1)!;
    let told = 0;
    const offRoute = routeStore.subscribe(() => (told += 1));
    env.go(2);
    env.flush();
    expect(told).toBe(1);
    expect(routeStore.getSnapshot()).toBe('#home');
    // 登録を外すと、もう知らせない
    off();
    offRoute();
    seen.length = 0;
    told = 0;
    click('#library');
    env.flush();
    expect(seen).toEqual([]);
    expect(told).toBe(0);
  });

  it('飛んだ先の項目の位置に戻す。飛ぶ前の項目の位置も覚えている', async () => {
    const r = await load(true);
    click('#home');
    env.flush();
    env.userScroll(100);
    click('#unit-u1');
    env.flush();
    env.userScroll(700);
    click('#home');
    env.flush();
    env.userScroll(30);
    env.go(-2);
    env.flush();
    expect(env.location.hash).toBe('#home');
    expect(r.cameBack()).toBe(true);
    r.restoreScroll();
    expect(env.y()).toBe(100);
    env.go(2);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(30);
    env.go(-1);
    env.flush();
    r.restoreScroll();
    expect(env.y()).toBe(700);
  });
});
