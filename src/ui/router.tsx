/**
 * ハッシュ（#home, #unit-central など）だけで画面を切り替える小さなルーター。
 * サブパスに置いても、ファイルを直接開いても動くようにするため、パスは使わない。
 */
import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { flashMoved } from './flash.ts';
import { createScrollMemory, type ScrollMemory } from './scrollMemory.ts';

export type Route =
  | { name: 'home' }
  | { name: 'route' }
  | { name: 'unit'; id: string }
  | { name: 'check'; id: string }
  | { name: 'review' }
  | { name: 'drill'; id?: string }
  /** 一問一答（○×）。id があればその単元、無ければ確認テストに合格した単元から */
  | { name: 'ox'; id?: string }
  | { name: 'mock' }
  | { name: 'mockrun' }
  | { name: 'result'; id: string }
  | { name: 'progress' }
  | { name: 'library' }
  | { name: 'guide' }
  | { name: 'data' }
  | { name: 'about' }
  | { name: 'scope' }
  | { name: 'cards'; id?: string }
  | { name: 'flash' }
  | { name: 'figures' }
  /** 整理の表の一覧。id はステージ（分野）か単元（その単元の表まで動かす）。無ければ最初のステージ */
  | { name: 'tables'; id?: string }
  /** 学ぶ資格を選ぶ・切り替える */
  | { name: 'switch' };

const SIMPLE = ['home', 'route', 'review', 'drill', 'ox', 'mock', 'mockrun', 'progress', 'library', 'guide', 'data', 'about', 'figures', 'tables', 'scope', 'cards', 'flash', 'switch'] as const;

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  if ((SIMPLE as readonly string[]).includes(h)) return { name: h } as Route;
  const m = /^(unit|check|drill|ox|result|cards|tables)-([a-z0-9-]+)$/.exec(h);
  if (m) return { name: m[1], id: m[2] } as Route;
  return { name: 'home' };
}

export function toHash(r: Route): string {
  return 'id' in r && r.id ? `#${r.name}-${r.id}` : `#${r.name}`;
}

/* ---------- スクロール位置（新しく開いたページは上から、「戻る」「進む」は前に見ていた位置。scrollMemory.ts） ---------- */

let memory: ScrollMemory | undefined;
if (typeof window !== 'undefined') {
  // ブラウザの自動の復元は止める（画面を描き直す前に戻すので、ページの高さが違うと位置がずれる）
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  const scrollMemory = createScrollMemory(
    {
      getState: () => window.history.state,
      setState: (state) => window.history.replaceState(state, ''),
      getY: () => window.scrollY,
      scrollTo: (y) => window.scrollTo(0, y),
    },
    Date.now(),
  );
  memory = scrollMemory;
  // 画面の描き直し（下の subscribe）より先に呼ばれるように、読み込んだときに登録する。
  // popstate は、アドレスが同じ項目へ履歴を飛んだとき（hashchange が出ない）のため。両方が出るときは、あとのほうは何もしない
  // 履歴の項目を数え直したあとで、1 回だけの知らせ（flash.ts）に、ページを移ったことを伝える
  const moved = () => {
    scrollMemory.onNavigate();
    flashMoved(scrollMemory.entry());
  };
  window.addEventListener('popstate', moved);
  window.addEventListener('hashchange', moved);
}

/** いまのページに「戻る」「進む」で来たか。開いたページが自分でスクロールを動かす前に確かめる（来たのなら動かさない） */
export function cameBack(): boolean {
  return memory?.cameBack() ?? false;
}

/**
 * 「戻る」「進む」で来たページを、前に見ていた位置に戻す。ページを描き直したあとに呼ぶ（App）。
 * top が true のページは、「戻る」「進む」で来たときも上から見せる。
 */
export function restoreScroll(top = false): void {
  memory?.restore(top);
}

function subscribe(cb: () => void): () => void {
  window.addEventListener('popstate', cb);
  window.addEventListener('hashchange', cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener('hashchange', cb);
  };
}

const getEntry = (): number => memory?.entry() ?? 0;

/**
 * いまの履歴の項目の番号。ページを移るたびに変わる。
 * アドレスが違っても同じページになる項目（何も付いていないアドレスと #home）の間を「戻る」「進む」で動いたときも、変わる。
 */
export function useEntry(): number {
  return useSyncExternalStore(subscribe, getEntry, getEntry);
}

/**
 * useEntry の番号が、いまの履歴の項目のものか。プログラムからページを移った直後、ブラウザが知らせてくるまでの間は false
 * （その間に画面を描くと、useEntry は離れる前の項目の番号を返す。知らせが来ると、正しい番号で描き直す）
 */
export function entrySettled(): boolean {
  return memory?.settled() ?? true;
}

/**
 * 問題を解くページ。解いている間は、ナビを隠して集中できるようにする（App）。
 * 開き直すと、問題の先頭から見せる画面になるので（確認テストは続きの問題、ほかは最初の問題）、「戻る」「進む」で来たときも上から見せる（useScrollRestore）。
 */
export const FOCUS: Route['name'][] = ['check', 'review', 'drill', 'ox', 'mockrun', 'flash'];

/**
 * ページを描き直したあとに、スクロール位置を決める（App から呼ぶ）。
 * - 新しく開いたページは、ルーターが描き直す前に上へ戻しているので、ここでは何もしない。
 *   開いたページが自分で動かす場合（暗記カードの束、整理の表の単元）は、そのページの useEffect が先に動く。
 * - 「戻る」「進む」で来たページは、前に見ていた位置に戻す（問題を解くページは、上から）。
 * ページ（名前と id）のほかに、履歴の項目の番号も見る。
 * 同じページになる別の項目（何も付いていないアドレスと #home）の間を動いたときも、位置を戻すため。
 */
export function useScrollRestore(route: Route): void {
  const entry = useEntry();
  useEffect(() => {
    restoreScroll(FOCUS.includes(route.name));
  }, [route.name, 'id' in route ? route.id : '', entry]);
}
const getHash = () => window.location.hash;

export function useRoute(): Route {
  return parseHash(useSyncExternalStore(subscribe, getHash, getHash));
}

export function navigate(r: Route, opts: { replace?: boolean } = {}): void {
  const hash = toHash(r);
  // 離れるページの位置を、いまのうちに覚える（呼び出し側が、このあとすぐスクロールを動かしてもよいように）
  memory?.remember();
  if (opts.replace) {
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (window.location.hash !== hash) {
    window.location.hash = hash;
  } else {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
}

export function Link({ to, children, ...rest }: { to: Route; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <a href={toHash(to)} {...rest}>
      {children}
    </a>
  );
}

/** 外部サイトへのリンク（必ず別タブ・参照元を渡さない） */
export function Ext({ href, children, ...rest }: { href: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  );
}
