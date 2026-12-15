/**
 * スクロール位置の覚え方。
 * - 新しく開いたページは、上から見せる。
 * - 「戻る」「進む」で来たページは、前に見ていた位置に戻す。
 *
 * ブラウザに任せると、位置を戻すのが画面を描き直す前になるので、ページの高さが違うと位置がずれる。
 * そこで、ブラウザの自動の復元は止め（router.tsx）、履歴の項目ごとに位置を覚えて、描き直したあとに自分で戻す。
 *
 * 履歴の項目は、history.state に入れた番号で見分ける。番号の無い項目は、新しく開いた項目。
 * window に触る部分は host として受け取る（テストで、作り物の履歴を渡せるように）。
 *
 * 戻らないもの: 覚えるのは縦の位置だけ。開いていた折りたたみ（details）は閉じた状態に戻るので、
 * その下を読んでいたときは、位置がずれる。再読み込みすると、それより前のページの位置は忘れる（上から）。
 */
export interface ScrollHost {
  /** いまの履歴の項目の state */
  getState(): unknown;
  /** いまの履歴の項目の state を置き換える（アドレスは変えない） */
  setState(state: unknown): void;
  getY(): number;
  scrollTo(y: number): void;
}

export interface ScrollMemory {
  /**
   * プログラムからページを移る直前に呼ぶ（navigate）。いまの位置を、離れるページの位置として覚える。
   * アドレスを変えても、onNavigate が呼ばれるのは少しあとになることがある。その間に呼び出し側がスクロールを動かしても、
   * 覚える位置が変わらないようにする。
   */
  remember(): void;
  /** アドレスが変わったときに呼ぶ（画面を描き直す前）。離れるページの位置を覚え、新しく開くページなら上に戻す */
  onNavigate(): void;
  /** いまのページに「戻る」「進む」で来たか。開いたページが自分でスクロールを動かす前に確かめる */
  cameBack(): boolean;
  /**
   * 「戻る」「進む」で来たページを、前に見ていた位置に戻す。画面を描き直したあとに呼ぶ。
   * top が true のページ（開き直すと最初からになるページ）は、「戻る」「進む」で来たときも上から見せる。
   * 新しく開いたページでは、何もしない（onNavigate がもう上に戻している。開いたページが自分で動かした位置を打ち消さない）。
   */
  restore(top?: boolean): void;
  /**
   * いまの履歴の項目の番号。ページを移るたびに変わる（置き換えでも変わる。同じアドレスを開き直したときは変わらない）。
   * 同じページ（同じ名前）でも、履歴の項目が違えば番号が違うので、「項目が変わった」ことの目印に使える。
   */
  entry(): number;
  /**
   * entry() の番号が、いまの履歴の項目のものか。
   * アドレスを変えてから onNavigate が呼ばれるまでの間（ブラウザが知らせるのが少しあとになることがある）は false。
   * その間の entry() は、離れる前の項目の番号のまま
   */
  settled(): boolean;
}

/** history.state に入れる番号の名前 */
export const ENTRY_KEY = 'michishirubeEntry';

function keyOf(state: unknown): number | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const key = (state as Record<string, unknown>)[ENTRY_KEY];
  return typeof key === 'number' ? key : undefined;
}

/**
 * firstKey は、このページを読み込んでから付ける最初の番号。
 * 再読み込みの前に付けた番号と重ならないように、読み込むたびに大きくなる数（時刻）を渡す。
 */
export function createScrollMemory(host: ScrollHost, firstKey: number): ScrollMemory {
  /** 履歴の項目の番号 → そのページを離れたときの位置 */
  const positions = new Map<number, number>();
  let nextKey = firstKey;
  let current = -1;
  let back = false;
  /** remember で、離れるページの位置をもう覚えたか（次の onNavigate で使い切る） */
  let remembered = false;

  /** いまの項目に入る。番号が無ければ付ける（新しく開いた項目）。あれば、前に開いた項目（「戻る」「進む」） */
  const enter = (): void => {
    const state = host.getState();
    const key = keyOf(state);
    if (key === undefined) {
      current = nextKey++;
      host.setState({ ...(typeof state === 'object' && state !== null ? state : {}), [ENTRY_KEY]: current });
      back = false;
    } else {
      current = key;
      back = true;
    }
  };

  // 読み込んだ直後の項目。再読み込みでは番号が残っているが、位置は覚えていないので、新しく開いたものとして扱う
  enter();
  back = false;

  return {
    remember() {
      positions.set(current, host.getY());
      remembered = true;
    },
    onNavigate() {
      const known = remembered;
      remembered = false;
      // 同じ項目のまま（同じアドレスをもう一度開いた）なら、何もしない
      if (keyOf(host.getState()) === current) return;
      if (!known) positions.set(current, host.getY());
      enter();
      // 新しく開くページは上から。描き直す前に戻しておくので、開いたページが自分で動かしても、あとから打ち消さない
      if (!back) host.scrollTo(0);
    },
    cameBack: () => back,
    restore(top = false) {
      if (back) host.scrollTo(top ? 0 : (positions.get(current) ?? 0));
    },
    entry: () => current,
    settled: () => keyOf(host.getState()) === current,
  };
}
