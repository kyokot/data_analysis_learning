/**
 * どの資格を開いているか（アプリ全体の状態）と、資格を開く・切り替える操作。
 *
 *   none     まだ資格を選んでいない
 *   loading  教材を読み込んでいる
 *   error    教材を読み込めなかった（通信が切れている、サイトが新しくなって古いファイルが消えた、など）
 *   ready    教材が入り、画面を描ける
 *
 * 教材を読む画面は ready になってから描く（App.tsx の Root）。
 */
import { useSyncExternalStore } from 'react';
import { loadPack, setActivePack } from '../content/index.ts';
import type { QualificationId } from '../content/types.ts';
import { isSelectable, qualificationMeta, selectableQualifications, type QualificationPack } from '../qualifications.ts';
import { navigate } from '../ui/router.tsx';
import { bootQualification, previewEnabled, writePointer, type BackupFile } from './storage.ts';
import { activeQualification, openRecord } from './store.ts';

export type Session =
  | { status: 'none' }
  | { status: 'loading'; id: QualificationId }
  | { status: 'error'; id: QualificationId }
  | { status: 'ready'; id: QualificationId };

let session: Session = { status: 'none' };
const listeners = new Set<() => void>();

function set(next: Session) {
  session = next;
  listeners.forEach((l) => l());
}

export function getSession(): Session {
  return session;
}

/** 状態が変わったら知らせる。戻り値を呼ぶと、知らせるのをやめる */
export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): Session {
  return useSyncExternalStore(subscribeSession, getSession, getSession);
}

interface OpenOptions {
  /** 最後に開いた資格として覚える（利用者が選んだとき） */
  remember?: boolean;
  /** 開いたら最初の画面（今日）へ移る */
  goHome?: boolean;
}

/**
 * 読み込んだ教材に切り替える。教材・進み具合・最後に開いた資格・表示するページを、待ちのない 1 回の処理で入れ替えるので、
 * 「教材は新しい資格、進み具合は前の資格」のような食い違った状態は画面に出ない。
 * このあと Root が、資格の id を key にして画面全体を作り直す。
 */
function activate(pack: QualificationPack, opts: OpenOptions): void {
  const id = pack.meta.id;
  setActivePack(pack);
  if (opts.remember) writePointer(id);
  if (opts.goHome && typeof window !== 'undefined') navigate({ name: 'home' });
  session = { status: 'ready', id };
  openRecord(pack.meta);
  listeners.forEach((l) => l());
}

/** 資格を開く: 教材を読み込み、読み込めたら切り替えて ready にする。読み込めなければ error にする（例外は投げない） */
export async function openQualification(id: QualificationId, opts: OpenOptions = {}): Promise<void> {
  set({ status: 'loading', id });
  try {
    const pack = await loadPack(id);
    // 待っている間に別の資格を開き始めていたら、古いほうは捨てる
    if (session.status !== 'loading' || session.id !== id) return;
    activate(pack, opts);
  } catch {
    if (session.status === 'loading' && session.id === id) set({ status: 'error', id });
  }
}

/**
 * 起動時に開く資格を決めて開く（決め方は storage.ts の chooseBootQualification）。
 * 決まらなければ none のままにする（資格を選ぶ画面から始める）。
 * ここでは「最後に開いた資格」を書き換えない。利用者が選んだとき（switchQualification）にだけ覚える。
 */
export function boot(): Promise<void> {
  const id = bootQualification();
  return id ? openQualification(id) : Promise.resolve();
}

/** 資格を切り替えられるか（選べる資格が 2 つ以上あるか）。1 つだけのときは、切り替えの入口を画面に出さない */
export function canSwitchQualification(): boolean {
  return selectableQualifications(previewEnabled()).length > 1;
}

/**
 * 資格を切り替える: 教材を読み込み、その資格の記録に入れ替えて、最初の画面（今日）へ移る。次に起動したときも、この資格を開く。
 * この端末で選べない資格（公開前の資格など）には切り替えない（切り替えると、次に起動したときに開けなくなる）。
 */
export function switchQualification(id: QualificationId): Promise<void> {
  const meta = qualificationMeta(id);
  if (!meta || !isSelectable(meta, previewEnabled())) return Promise.resolve();
  return openQualification(id, { remember: true, goHome: true });
}

/**
 * バックアップを復元したあとに開く資格を決める。開ける資格が無ければ null。
 *  - 開いている資格の記録がバックアップにあれば、その資格（切り替えない）
 *  - なければ、バックアップに記録があり、この端末で選べる資格。
 *    バックアップを書き出したときに開いていた資格を優先し、それを選べなければ、資格の一覧で最初のもの
 * null になるのは、公開前の資格の記録だけのバックアップを、その資格を選べない端末で復元したとき。
 */
export function qualificationAfterRestore(file: BackupFile): QualificationId | null {
  const active = activeQualification();
  if (active && file.records[active.id]) return active.id;
  const ids = selectableQualifications(previewEnabled())
    .map((q) => q.id)
    .filter((id) => file.records[id]);
  return ids.find((id) => id === file.exportedFrom) ?? ids[0] ?? null;
}

/**
 * バックアップを復元したあと、その記録で続きを始める（最初の設定の前や、資格を選ぶ前に復元したとき）。
 * 開いている資格の記録がバックアップにあれば、そのまま最初の画面へ移る。
 * なければ、バックアップにあった資格のうち、この端末で選べるものを開く（決め方は qualificationAfterRestore）。
 * 選べる資格の記録が 1 つも無ければ、何もしない（資格を切り替えず、「最後に開いた資格」も書き換えず、ページも移らない）。
 * 戻り値は、その資格を開けたか（教材を読み込めなかったとき・開ける資格が無かったときは false）。
 */
export function continueFromBackup(file: BackupFile): Promise<boolean> {
  const id = qualificationAfterRestore(file);
  if (!id) return Promise.resolve(false);
  if (activeQualification()?.id === id) {
    if (typeof window !== 'undefined') navigate({ name: 'home' });
    return Promise.resolve(true);
  }
  return switchQualification(id).then(() => session.status === 'ready' && session.id === id);
}
