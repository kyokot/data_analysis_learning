/**
 * どの資格を開いているか（アプリ全体の状態）。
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): Session {
  return useSyncExternalStore(subscribe, getSession, getSession);
}

/** 資格を開く: 教材を読み込み、読み込めたら切り替えて ready にする。読み込めなければ error にする（例外は投げない） */
export async function openQualification(id: QualificationId): Promise<void> {
  set({ status: 'loading', id });
  try {
    const pack = await loadPack(id);
    // 待っている間に別の資格を開き始めていたら、古いほうは捨てる
    if (session.status !== 'loading' || session.id !== id) return;
    setActivePack(pack);
    set({ status: 'ready', id });
  } catch {
    if (session.status === 'loading' && session.id === id) set({ status: 'error', id });
  }
}

/** 起動時に開く資格を決めて開く。いまは統計検定だけなので、必ず統計検定を開く */
export function boot(): Promise<void> {
  return openQualification('toukei');
}
