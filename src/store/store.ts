/**
 * いま開いている資格の進み具合（メモリ上の状態）と、その保存。
 * どの資格を開いているかは、このタブのメモリに持つ（タブごとに別の資格を開ける）。
 * 資格を開く・切り替えるのは session.ts。ここは、資格ごとの記録を読み書きする。
 */
import { useSyncExternalStore } from 'react';
import type { QualificationId } from '../content/types.ts';
import { toDateStr, type DateStr } from '../engine/dates.ts';
import { emptyProgress, type Progress } from '../engine/model.ts';
import { QUALIFICATIONS, qualificationMeta, type QualificationMeta } from '../qualifications.ts';
import { loadProgress, readRecord, sanitizeProgress, saveProgress, type BackupRecords } from './storage.ts';

/** いま開いている資格（まだ選んでいなければ null） */
let active: QualificationMeta | null = null;
/** 開いている資格の進み具合。資格を開く前は空のままで、保存もしない */
let state: Progress = emptyProgress(toDateStr(new Date()));
let persisted = true;
/** 復元したのに保存できなかった、開いていない資格の記録（保存領域が使えないとき）。このタブでその資格を開くときに使う */
const unsavedRestored: BackupRecords = {};
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function getProgress(): Progress {
  return state;
}

export function activeQualification(): QualificationMeta | null {
  return active;
}

/**
 * 資格を開く: その資格の記録を読み込み、以後の読み書きをその資格の保存場所に向ける。
 * 教材の切り替え（content/index.ts の setActivePack）と同じ、待ちのない処理の中で呼ぶこと（session.ts）。
 */
export function openRecord(meta: QualificationMeta): void {
  const kept = unsavedRestored[meta.id];
  delete unsavedRestored[meta.id];
  active = meta;
  state = kept ?? loadProgress(meta);
  persisted = !kept;
  emit();
}

/** 進み具合を更新して保存する。fn は純粋関数（engine/progress.ts）を渡す。 */
export function update(fn: (p: Progress) => Progress): void {
  if (!active) return;
  const next = fn(state);
  if (next === state) return;
  state = next;
  persisted = saveProgress(active, state);
  emit();
}

/** 開いている資格の進み具合を、丸ごと入れ替えて保存する */
export function replaceProgress(next: Progress): void {
  if (!active) return;
  state = next;
  persisted = saveProgress(active, state);
  emit();
}

/** 直近の保存が成功したか（false のとき、この端末には進み具合が残らない） */
export function isPersisted(): boolean {
  return persisted;
}

/** 進み具合（と、開いている資格）が変わったら知らせる。戻り値を呼ぶと、知らせるのをやめる */
export function subscribeProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// 別のタブで、同じ資格の進み具合が変わったら追従する（ほかの資格の記録が変わっても、このタブの画面は変えない）
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!active || e.key !== active.storageKey || !e.newValue) return;
    try {
      const p = sanitizeProgress(JSON.parse(e.newValue), active);
      if (p) {
        state = p;
        emit();
      }
    } catch {
      // 無視
    }
  });
}

export function useProgress(): Progress {
  return useSyncExternalStore(subscribeProgress, getProgress, getProgress);
}

export function useActiveQualification(): QualificationMeta | null {
  return useSyncExternalStore(subscribeProgress, activeQualification, activeQualification);
}

/* ---------- 資格ごとの記録（バックアップ・復元・やり直し） ---------- */

/** その資格の、この端末にある記録（開いている資格は、画面と同じもの）。無ければ null */
export function recordOf(id: QualificationId): Progress | null {
  if (active?.id === id) return state;
  const meta = qualificationMeta(id);
  return meta ? (unsavedRestored[id] ?? readRecord(meta)) : null;
}

/**
 * この端末にある、学習を始めた記録をすべて集める（バックアップに入れる記録）。
 * 最初の設定を終えていない記録は、中身が無いので入れない
 * （入れると、復元した先の記録を、空の記録で置き換えてしまう）。
 */
export function startedRecords(): BackupRecords {
  const records: BackupRecords = {};
  for (const q of QUALIFICATIONS) {
    const p = recordOf(q.id);
    if (p?.settings.onboarded) records[q.id] = p;
  }
  return records;
}

/** バックアップに入れた記録すべてに、バックアップした日を付ける */
export function markBackedUp(today: DateStr): void {
  for (const q of QUALIFICATIONS) {
    if (active?.id === q.id) {
      update((prev) => (prev.settings.onboarded && prev.lastBackupOn !== today ? { ...prev, lastBackupOn: today } : prev));
      continue;
    }
    const p = readRecord(q);
    if (p?.settings.onboarded && p.lastBackupOn !== today) saveProgress(q, { ...p, lastBackupOn: today });
  }
}

/**
 * バックアップから復元する: バックアップに入っていた資格の記録だけを置き換える（ほかの資格の記録には触れない）。
 * 置き換えた記録には、バックアップした日として今日を付ける。
 * 戻り値は、この端末に保存できなかった資格（保存領域が使えないとき。その記録は、このタブを閉じるまではメモリから開ける）。
 */
export function restoreRecords(records: BackupRecords, today: DateStr): QualificationId[] {
  const unsaved: QualificationId[] = [];
  for (const q of QUALIFICATIONS) {
    const p = records[q.id];
    if (!p) continue;
    const next: Progress = { ...p, lastBackupOn: today };
    if (active?.id === q.id) {
      replaceProgress(next);
      if (!persisted) unsaved.push(q.id);
    } else if (saveProgress(q, next)) {
      delete unsavedRestored[q.id];
    } else {
      unsavedRestored[q.id] = next;
      unsaved.push(q.id);
    }
  }
  return unsaved;
}

/** 開いている資格の進み具合だけを消して、最初からやり直す（ほかの資格の記録には触れない） */
export function resetActiveRecord(today: DateStr): void {
  if (!active) return;
  replaceProgress(emptyProgress(today, active.defaultGoal));
}
