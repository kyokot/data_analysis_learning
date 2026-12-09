/**
 * 端末への保存まわり: ブラウザに「このサイトのデータを消さないで」と頼む（永続化）、
 * バックアップをファイルとして端末に保存する、ファイルから読み込む。
 *
 * 進み具合そのものは localStorage に保存している（storage.ts）。データは数十KBなので、
 * IndexedDB などのデータベースは使わない。IndexedDB も localStorage と同じく
 * 「サイトのデータ」として一緒に消えるので、消えにくさは変わらないため。
 */
import { useSyncExternalStore } from 'react';
import type { QualificationId } from '../content/types.ts';
import type { DateStr } from '../engine/dates.ts';
import type { Progress } from '../engine/model.ts';
import { QUALIFICATIONS } from '../qualifications.ts';
import type { BackupRecords } from './storage.ts';

export type PersistState = 'persisted' | 'best-effort' | 'unsupported';

type StorageManagerLike = { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean>; estimate?: () => Promise<{ usage?: number; quota?: number }> };

function storageManager(): StorageManagerLike | undefined {
  try {
    return (navigator as Navigator & { storage?: StorageManagerLike }).storage;
  } catch {
    return undefined;
  }
}

/** 今の保存が「消えにくい（永続）」扱いになっているか */
export async function persistState(): Promise<PersistState> {
  const sm = storageManager();
  if (!sm?.persisted) return 'unsupported';
  try {
    return (await sm.persisted()) ? 'persisted' : 'best-effort';
  } catch {
    return 'unsupported';
  }
}

/**
 * ブラウザに、このサイトのデータを消さないよう頼む。Chrome・Safari はブラウザが自動で決め
 * （ホーム画面に追加したアプリや、よく使うサイトは認められやすい）、Firefox は利用者に確認の画面で尋ねる。
 */
export async function requestPersist(): Promise<PersistState> {
  const sm = storageManager();
  if (!sm?.persist) return 'unsupported';
  try {
    return (await sm.persist()) ? 'persisted' : 'best-effort';
  } catch {
    return 'unsupported';
  }
}

/** iPhone・iPad か（ホーム画面のアプリと Safari で保存場所が別になる） */
export function isIOS(): boolean {
  try {
    const ua = navigator.userAgent;
    return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  } catch {
    return false;
  }
}

/**
 * ほかのページに埋め込まれて表示されているか（claude.ai のプレビューなど）。
 * このときホーム画面に追加されるのは埋め込んだ側のページなので、アプリとしては開けない。
 * ファイルのダウンロードや共有も、埋め込んだ側の設定で止められていることがある。
 */
export function isEmbedded(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** ホーム画面に追加したアプリとして開いているか */
export function isStandalone(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

export function backupFileName(today: DateStr): string {
  return `michishirube-backup-${today}.json`;
}

/** 指で操作する端末（スマホ・タブレット）か */
function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export type SaveResult = 'shared' | 'downloaded' | 'cancelled' | 'failed';

/**
 * バックアップをファイルとして保存する。
 * スマホでは共有メニュー（「ファイルに保存」やメモ、自分へのメールなど）を開き、
 * それ以外ではダウンロードとして保存する。
 */
export async function saveBackupFile(text: string, fileName: string): Promise<SaveResult> {
  let file: File | null = null;
  try {
    file = new File([text], fileName, { type: 'application/json' });
  } catch {
    file = null;
  }
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (file && isTouchDevice() && typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      // 共有できなければダウンロードを試す
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error ?? new Error('read error'));
    r.readAsText(file);
  });
}

export interface ProgressSummary {
  createdOn: DateStr;
  /** 最後に問題を解いた日（まだなら undefined） */
  lastStudiedOn?: DateStr;
  goal: number;
  passedUnits: number;
  masteredUnits: number;
  answered: number;
  mocks: number;
  cardsLearned: number;
}

/** 復元する前に見せる、進み具合の要約 */
export function summarizeProgress(p: Progress): ProgressSummary {
  const units = Object.values(p.units);
  const days = Object.keys(p.days).filter((d) => (p.days[d]?.answered ?? 0) > 0).sort();
  return {
    createdOn: p.createdOn,
    lastStudiedOn: days[days.length - 1],
    goal: p.settings.goal,
    passedUnits: units.filter((u) => u.status === 'passed' || u.status === 'mastered').length,
    masteredUnits: units.filter((u) => u.status === 'mastered').length,
    answered: Object.values(p.days).reduce((n, d) => n + d.answered, 0),
    mocks: p.mocks.length,
    cardsLearned: Object.values(p.cards).filter((c) => c.box >= 1).length,
  };
}

/**
 * 資格を選ぶ画面に出す、その資格の記録のひとこと。
 * 合格した単元の数は書かない（ここでは教材を読まないので、学習ルートの単元だけを数えられず、最初の画面の数と食い違うため）。
 */
export function recordLine(s: Pick<ProgressSummary, 'answered' | 'lastStudiedOn' | 'createdOn'>): string {
  const last = s.lastStudiedOn ? `最後の学習日 ${s.lastStudiedOn.replaceAll('-', '/')}` : `始めた日 ${s.createdOn.replaceAll('-', '/')}`;
  return `この端末に記録があります（解いた問題 ${s.answered}問・${last}）。`;
}

export interface RestoreSummary {
  id: QualificationId;
  /** 資格の名前 */
  name: string;
  /** 読み込む記録 */
  next: ProgressSummary;
  /** この端末にいまある記録（学習を始めたものだけ。無ければ undefined） */
  current?: ProgressSummary;
}

/**
 * 復元する前に見せる、資格ごとの要約。バックアップに入っていた資格だけを、資格の一覧の順に並べる。
 * currentOf は、その資格の、この端末にいまある記録を返す（store.ts の recordOf）。
 */
export function summarizeRestore(records: BackupRecords, currentOf: (id: QualificationId) => Progress | null): RestoreSummary[] {
  return QUALIFICATIONS.flatMap((q) => {
    const next = records[q.id];
    if (!next) return [];
    const current = currentOf(q.id);
    return [{ id: q.id, name: q.name, next: summarizeProgress(next), ...(current?.settings.onboarded ? { current: summarizeProgress(current) } : {}) }];
  });
}

// ---------- ホーム画面に追加（インストール） ----------

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let installEvent: InstallEvent | null = null;
const installListeners = new Set<() => void>();
const emitInstall = () => installListeners.forEach((l) => l());

/**
 * 起動時に一度だけ呼ぶ。
 * - Chrome などが出す「アプリとして追加できます」の合図は止めずに受け取っておき、資料室のボタンからも出せるようにする
 * - ホーム画面のアプリとして開いているときは、データを消さないようブラウザに頼んでおく
 *   （確認の画面は出ない。ブラウザで開いているときは、確認が出るブラウザもあるので資料室のボタンから頼む）
 */
export function initPersistence(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    // preventDefault() は呼ばない（Android の Chrome が自分で出す「ホーム画面に追加」の案内を残す）
    const ev = e as InstallEvent;
    installEvent = ev;
    emitInstall();
    // どちらかの画面で答えが出たら、この合図は使えなくなる（まだ追加できるなら、ブラウザがまた合図を出す）
    void ev.userChoice
      .then(() => {
        if (installEvent === ev) {
          installEvent = null;
          emitInstall();
        }
      })
      .catch(() => {});
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    emitInstall();
  });
  if (isStandalone()) void requestPersist();
}

/** アプリとして追加するボタンを出せるか（Chrome・Edge など） */
function subscribeInstall(l: () => void): () => void {
  installListeners.add(l);
  return () => installListeners.delete(l);
}

export function useCanInstall(): boolean {
  return useSyncExternalStore(subscribeInstall, () => installEvent !== null, () => false);
}

export async function promptInstall(): Promise<boolean> {
  const e = installEvent;
  if (!e) return false;
  installEvent = null;
  emitInstall();
  try {
    await e.prompt();
    return (await e.userChoice).outcome === 'accepted';
  } catch {
    return false;
  }
}
