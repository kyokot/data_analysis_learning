/**
 * 次に開くページで 1 回だけ出す知らせ（例: 最初の画面でバックアップから始めた直後の「今日」）。
 * 知らせを見せたページの履歴の項目を覚え、ほかの項目へ移ったら消す（「戻る」で戻ってきても、もう出さない）。
 * このタブのメモリにだけ持つ（再読み込みで消える）。window には触らない（ページを移ったことは、router.tsx が flashMoved で知らせる）。
 */

let flash: { text: string; entry?: number } | null = null;

/** 知らせを用意する。このあと開くページ（flashFor を呼ぶページ）が見せる */
export function setFlash(text: string): void {
  flash = { text };
}

/**
 * いまの履歴の項目（entry）で見せる知らせ。無ければ null。
 * はじめて呼ばれたときの項目を、見せる項目として覚える。同じ項目では、何度呼んでも同じ答えを返す（描き直しても変わらない）。
 * entry が null のとき（ページを移った直後で、いまの項目の番号がまだ分からない）は、項目を覚えずに、用意してある知らせを返す
 * （ここで離れる前の項目の番号を覚えると、番号が分かったとたんに「別の項目へ移った」ことになり、知らせが消えてしまう）
 */
export function flashFor(entry: number | null): string | null {
  if (!flash) return null;
  if (entry === null) return flash.entry === undefined ? flash.text : null;
  if (flash.entry === undefined) flash.entry = entry;
  return flash.entry === entry ? flash.text : null;
}

/** ページを移ったあとに呼ぶ（entry は、移ったあとの履歴の項目）。見せた項目から離れていたら、知らせを消す。まだ見せていない知らせは残す */
export function flashMoved(entry: number): void {
  if (flash && flash.entry !== undefined && flash.entry !== entry) flash = null;
}

/** 知らせを取り消す（見せる前に、見せる理由が無くなったとき） */
export function clearFlash(): void {
  flash = null;
}
