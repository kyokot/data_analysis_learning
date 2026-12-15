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
import { checkSessions } from './checkSession.ts';
import { recordEpochs } from './recordEpoch.ts';
import { loadProgress, readRecord, sanitizeProgress, saveProgress, type BackupRecords } from './storage.ts';

/** いま開いている資格（まだ選んでいなければ null） */
let active: QualificationMeta | null = null;
/** 開いている資格の進み具合。資格を開く前は空のままで、保存もしない */
let state: Progress = emptyProgress(toDateStr(new Date()));
let persisted = true;
/**
 * この端末に保存できなかった、開いていない資格の記録（保存領域が使えないとき）。このタブのメモリにだけある。
 *  - バックアップから復元したのに、保存できなかった記録
 *  - 保存できないまま学習を進め、ほかの資格へ切り替えたときの、切り替える前の資格の記録
 * このタブでその資格を開くときに使う（保存できていない、という扱いのまま）。
 * 別のタブがその資格の記録を保存したら、ここの記録は捨てる（古い記録で、新しい記録を上書きしないため）。
 */
const unsavedRecords: BackupRecords = {};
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
  // 保存できていない記録を開いたまま、ほかの資格へ切り替える: 保存領域から読み直すと失われるので、メモリに取っておく
  if (active && !persisted) unsavedRecords[active.id] = state;
  const kept = unsavedRecords[meta.id];
  delete unsavedRecords[meta.id];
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
    if (!e.key || !e.newValue) return;
    if (!active || e.key !== active.storageKey) {
      // 開いていない資格の記録を、別のタブが保存した: メモリに取っておいた記録より新しいので、取っておいた記録は捨てる。
      // ただし、別のタブがバックアップを取って日付を書き込んだだけなら、学習の記録は変わっていないので捨てない
      const other = QUALIFICATIONS.find((q) => q.storageKey === e.key);
      if (other && unsavedRecords[other.id] && readable(e.newValue, other) && !onlyBackupDateChanged(e.oldValue, e.newValue)) delete unsavedRecords[other.id];
      return;
    }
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

/** 保存領域に書かれた文字列が、その資格の記録として読めるか */
/** 保存内容の違いが「最後にバックアップした日」だけか（前の内容が分からないときは false） */
function onlyBackupDateChanged(before: string | null, after: string): boolean {
  if (!before) return false;
  const rest = (text: string): string => {
    const o = JSON.parse(text) as Record<string, unknown>;
    delete o.lastBackupOn;
    return JSON.stringify(o);
  };
  try {
    return rest(before) === rest(after);
  } catch {
    return false;
  }
}

function readable(text: string, meta: QualificationMeta): boolean {
  try {
    return sanitizeProgress(JSON.parse(text), meta) !== null;
  } catch {
    return false;
  }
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
  return meta ? (unsavedRecords[id] ?? readRecord(meta)) : null;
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

/**
 * バックアップに入れた記録に、バックアップした日を付ける。
 * ids には、そのバックアップに実際に入れた記録の資格を渡す（バックアップを作ったときの startedRecords の資格）。
 * ほかの資格の記録には付けない（バックアップを作ったあとに別のタブで始めた資格の記録は、そのバックアップに入っていない）。
 */
export function markBackedUp(today: DateStr, ids: readonly QualificationId[]): void {
  const stamp = (p: Progress): Progress => (p.settings.onboarded && p.lastBackupOn !== today ? { ...p, lastBackupOn: today } : p);
  for (const q of QUALIFICATIONS) {
    if (!ids.includes(q.id)) continue;
    if (active?.id === q.id) {
      update(stamp);
      continue;
    }
    // 保存できずにメモリに取ってある記録は、バックアップに入れたのもその記録なので、そちらに日付を付ける
    const kept = unsavedRecords[q.id];
    if (kept) {
      unsavedRecords[q.id] = stamp(kept);
      continue;
    }
    const p = readRecord(q);
    const next = p ? stamp(p) : null;
    if (next && next !== p) saveProgress(q, next);
  }
}

/**
 * バックアップから復元する: バックアップに入っていた資格の記録だけを置き換える（ほかの資格の記録には触れない）。
 * 置き換えた記録には、バックアップした日として今日を付ける。
 * 戻り値は、この端末に保存できなかった資格（保存領域が使えないとき。その記録は、このタブを閉じるまではメモリから開ける）。
 */
export function restoreRecords(records: BackupRecords, today: DateStr): QualificationId[] {
  const unsaved: QualificationId[] = [];
  // 置き換える資格の、受けている途中の確認テストは忘れる（その答えは、戻した記録には入っていない）
  const replaced = QUALIFICATIONS.filter((q) => records[q.id]).map((q) => q.id);
  checkSessions.forget(replaced);
  // 別のタブで受けている途中のテストも、続きから始めさせない（記録の代を進める。そのタブは、次に答えたとき・「結果を見る」を押したとき・開き直したときに気づく。結果の画面を開いたままなら、その場で、日付を付けた形に変わる）
  recordEpochs.bump(replaced);
  for (const q of QUALIFICATIONS) {
    const p = records[q.id];
    if (!p) continue;
    const next: Progress = { ...p, lastBackupOn: today };
    if (active?.id === q.id) {
      replaceProgress(next);
      if (!persisted) unsaved.push(q.id);
    } else if (saveProgress(q, next)) {
      delete unsavedRecords[q.id];
    } else {
      unsavedRecords[q.id] = next;
      unsaved.push(q.id);
    }
  }
  return unsaved;
}

/** 開いている資格の進み具合だけを消して、最初からやり直す（ほかの資格の記録には触れない） */
export function resetActiveRecord(today: DateStr): void {
  if (!active) return;
  // 受けている途中の確認テストも忘れる（その答えは、消した記録と一緒に無くなる）
  checkSessions.forget([active.id]);
  // 別のタブで受けている途中のテストも、続きから始めさせない（記録の代を進める）
  recordEpochs.bump([active.id]);
  replaceProgress(emptyProgress(today, active.defaultGoal));
}
