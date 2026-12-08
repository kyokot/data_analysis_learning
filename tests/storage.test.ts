/**
 * 資格ごとの保存とバックアップ（src/store/storage.ts）、資格の切り替え・復元・やり直し（src/store/store.ts・session.ts）のテスト。
 * 統計検定のほかに、級が 1 つだけのテスト用の資格（tests/fixture.ts の oneGradeMeta）を使う。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** ブラウザの保存領域（localStorage）と window の代わり（テストは Node で動くので、読み込みより先に用意する） */
const env = vi.hoisted(() => {
  const items = new Map<string, string>();
  const flags = { failing: false };
  const localStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (flags.failing) throw new Error('QuotaExceededError');
      items.set(k, String(v));
    },
    removeItem: (k: string) => void items.delete(k),
  };
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  const window = {
    location: { hash: '' },
    history: { replaceState: () => {} },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers.get(type) ?? handlers.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (e: unknown) => void) => void handlers.get(type)?.delete(fn),
    dispatchEvent: (e: { type: string }) => {
      handlers.get(e.type)?.forEach((fn) => fn(e));
      return true;
    },
  };
  Object.assign(globalThis, { localStorage, window, HashChangeEvent: class extends Event {} });
  return { items, flags, window, handlers };
});

import type { QualificationId } from '../src/content/types.ts';
import { addDays } from '../src/engine/dates.ts';
import { emptyProgress, type Course, type Progress } from '../src/engine/model.ts';
import { completeCheck, updateSettings, type Answer } from '../src/engine/progress.ts';
import { seededRng } from '../src/engine/rng.ts';
import { pickCheckQuestions } from '../src/engine/select.ts';
import { qualificationMeta, type QualificationMeta } from '../src/qualifications.ts';
import {
  applyPreviewParam,
  bootQualification,
  chooseBootQualification,
  exportBackup,
  importBackup,
  loadProgress,
  POINTER_KEY,
  PREVIEW_KEY,
  previewEnabled,
  readRecord,
  sanitizeProgress,
  saveProgress,
  STORAGE_KEY,
} from '../src/store/storage.ts';
import { fixtureCourse, oneGradeCourse, oneGradeMeta } from './fixture.ts';

const D0 = '2026-11-26';
const TODAY = '2026-12-08';
const toukei = qualificationMeta('toukei')!;
const takken = oneGradeMeta();
const both = [toukei, takken];

/** 確認テストに全問正解する */
function passCheck(course: Course, p: Progress, unitId: string, today: string): Progress {
  const answers: Answer[] = pickCheckQuestions(course, p, unitId, seededRng(42)).map((q) => ({ questionId: q.id, choice: q.answer }));
  return completeCheck(course, p, unitId, answers, today).progress;
}

/** 統計検定の記録（4級が目標。単元 a1 に合格し、4級の模試と外部の得点が 1 つずつある） */
function toukeiRecord(): Progress {
  const p = passCheck(fixtureCourse(), updateSettings(emptyProgress(D0), { onboarded: true, goal: 4, minutesPerDay: 30 }), 'a1', D0);
  return {
    ...p,
    mocks: [{ id: 'mock-1', grade: 4, date: D0, seconds: 600, questionIds: ['a1-q09', 'a2-q09'], answers: [0, null], correct: 1, unseen: 2, unseenCorrect: 1 }],
    external: [{ id: 'ext-1', date: D0, grade: 3, label: '公式問題集', percent: 70 }],
  };
}

/** 級が 1 つだけの資格の記録（単元 g1 に合格し、模試が 1 つある） */
function oneGradeRecord(): Progress {
  const p = passCheck(oneGradeCourse(), updateSettings(emptyProgress(addDays(D0, 3), 1), { onboarded: true, minutesPerDay: 60 }), 'g1', addDays(D0, 3));
  return { ...p, mocks: [{ id: 'mock-2', grade: 1, date: addDays(D0, 4), seconds: 900, questionIds: ['g1-q09'], answers: [1], correct: 0, unseen: 1, unseenCorrect: 0 }] };
}

/** 資格を選べるようになる前の画面が書き出していたバックアップ（外側に version: 1 がある） */
function legacyBackup(p: Progress): string {
  const { activeMock: _m, away: _a, ...rest } = p;
  return JSON.stringify({ app: 'toukei-michishirube', ...rest });
}

/** 資格を選べるようになる前の画面が、バックアップを受け付けるかどうかを決めていた条件（外側の version と settings だけを見る） */
function oldScreenAccepts(text: string): boolean {
  const raw = JSON.parse(text.trim()) as Record<string, unknown> | null;
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) && raw.version === 1 && typeof raw.settings === 'object' && raw.settings !== null && !Array.isArray(raw.settings);
}

const stored = (key: string): Progress => JSON.parse(env.items.get(key)!) as Progress;

beforeEach(() => {
  env.items.clear();
  env.flags.failing = false;
  env.handlers.clear();
  env.window.location.hash = '';
});

describe('記録の検査（資格ごとの決まり）', () => {
  const mock = (grade: unknown) => ({ id: 'm', grade, date: D0, seconds: 1, questionIds: ['q'], answers: [0], correct: 1, unseen: 0, unseenCorrect: 0 });
  const ext = (grade: unknown) => ({ id: 'e', grade, date: D0, label: '問題集', percent: 50 });
  const activeMock = (grade: unknown) => ({ grade, questionIds: ['q'], answers: [null], flags: [false], startedAt: 1, endsAt: 2, unseenIds: [] });
  const raw = (goal: unknown, grades: unknown[]) => ({ version: 1, settings: { onboarded: true, goal }, mocks: grades.map(mock), external: grades.map(ext), activeMock: activeMock(grades[0]) });

  it('級が 1 つだけの資格: 目標も級も、その資格の級だけを通し、ほかは最初の目標にする', () => {
    for (const goal of [3, 4, 9, '1', undefined]) {
      const p = sanitizeProgress(raw(goal, [4, 3, 1, 'x', undefined]), takken)!;
      expect(p.settings.goal).toBe(1);
      expect(p.mocks.map((m) => m.grade)).toEqual([1, 1, 1, 1, 1]);
      expect(p.external.map((e) => e.grade)).toEqual([1, 1, 1, 1, 1]);
      expect(p.activeMock!.grade).toBe(1);
    }
    expect(sanitizeProgress(raw(1, [1]), takken)!.settings.goal).toBe(1);
  });
  it('統計検定: これまでどおり 4 と 3 だけを通し、ほかは 3 にする（資格を省いたときも同じ）', () => {
    for (const meta of [undefined, toukei]) {
      const p = sanitizeProgress(raw(4, [4, 3, 1, 9, 'x']), meta)!;
      expect(p.settings.goal).toBe(4);
      expect(p.mocks.map((m) => m.grade)).toEqual([4, 3, 3, 3, 3]);
      expect(p.external.map((e) => e.grade)).toEqual([4, 3, 3, 3, 3]);
      expect(p.activeMock!.grade).toBe(4);
      expect(sanitizeProgress(raw(1, [1]), meta)!.settings.goal).toBe(3);
      expect(sanitizeProgress(raw(1, [1]), meta)!.activeMock!.grade).toBe(3);
    }
  });
  it('その資格の記録は、検査しても変わらない', () => {
    expect(sanitizeProgress(JSON.parse(JSON.stringify(toukeiRecord())))).toEqual(toukeiRecord());
    expect(sanitizeProgress(JSON.parse(JSON.stringify(oneGradeRecord())), takken)).toEqual(oneGradeRecord());
  });
  it('記録が無いときは、その資格の最初の目標で新しく始める', () => {
    expect(readRecord(takken)).toBeNull();
    expect(loadProgress(takken).settings).toEqual({ onboarded: false, goal: 1, minutesPerDay: 40 });
    expect(loadProgress(toukei).settings).toEqual({ onboarded: false, goal: 3, minutesPerDay: 40 });
    env.items.set(takken.storageKey, '{こわれた');
    expect(readRecord(takken)).toBeNull();
    expect(loadProgress(takken).settings.goal).toBe(1);
  });
});

describe('資格ごとの保存場所', () => {
  it('資格ごとに別の場所へ保存し、ほかの資格の記録には触れない', () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    expect(saveProgress(toukei, a)).toBe(true);
    const before = env.items.get(STORAGE_KEY);
    expect(saveProgress(takken, b)).toBe(true);
    expect([...env.items.keys()].sort()).toEqual([toukei.storageKey, takken.storageKey].sort());
    expect(env.items.get(STORAGE_KEY)).toBe(before);
    expect(readRecord(toukei)).toEqual(a);
    expect(readRecord(takken)).toEqual(b);
    saveProgress(takken, updateSettings(b, { minutesPerDay: 90 }));
    expect(env.items.get(STORAGE_KEY)).toBe(before);
  });
  it('保存場所は、資格どうしでも、ほかの用途の場所とも重ならない', () => {
    const keys = [...both.map((q) => q.storageKey), POINTER_KEY, PREVIEW_KEY, 'toukei-michishirube.cardprefs'];
    expect(new Set(keys).size).toBe(keys.length);
    expect(POINTER_KEY).toBe('toukei-michishirube.qualification');
  });
  it('統計検定の記録は、これまでと同じ場所に、同じ形（version 1・項目を足さない）で保存する', () => {
    expect(STORAGE_KEY).toBe('toukei-michishirube.progress.v1');
    expect(toukei.storageKey).toBe(STORAGE_KEY);
    const a: Progress = { ...toukeiRecord(), lastBackupOn: D0, away: { unitId: 'a1', linkId: 'l', at: 1 } };
    saveProgress(toukei, a);
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));
    expect(stored(STORAGE_KEY).version).toBe(1);
    expect(Object.keys(stored(STORAGE_KEY)).sort()).toEqual(['away', 'cards', 'createdOn', 'days', 'external', 'lastBackupOn', 'mocks', 'questions', 'settings', 'units', 'version']);
    expect(Object.keys(stored(STORAGE_KEY).settings).sort()).toEqual(['goal', 'minutesPerDay', 'onboarded']);
  });
  it('保存領域が使えないときは false を返す（落ちない）', () => {
    env.flags.failing = true;
    expect(saveProgress(takken, oneGradeRecord())).toBe(false);
    expect(env.items.size).toBe(0);
  });
});

describe('起動時に開く資格', () => {
  const ids: QualificationId[] = ['toukei', 'takken'];
  it('最後に開いた資格（いまも選べるもの）を開く', () => {
    expect(chooseBootQualification({ pointer: 'takken', hasLegacyRecord: true, selectable: ids })).toBe('takken');
    expect(chooseBootQualification({ pointer: 'toukei', hasLegacyRecord: false, selectable: ids })).toBe('toukei');
  });
  it('覚えていた資格が無くなった・選べなくなったときは、覚えていないときと同じに決める', () => {
    expect(chooseBootQualification({ pointer: 'nope', hasLegacyRecord: true, selectable: ids })).toBe('toukei');
    expect(chooseBootQualification({ pointer: 'takken', hasLegacyRecord: true, selectable: ['toukei'] })).toBe('toukei');
    expect(chooseBootQualification({ pointer: 'takken', hasLegacyRecord: false, selectable: ['toukei'] })).toBe('toukei');
    expect(chooseBootQualification({ pointer: 'nope', hasLegacyRecord: false, selectable: ids })).toBeNull();
  });
  it('覚えていなくても、統計検定の記録があれば統計検定を開く', () => {
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: true, selectable: ids })).toBe('toukei');
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: true, selectable: ['takken'] })).toBe('toukei');
  });
  it('何も無ければ、選べる資格が 1 つならそれを開き、2 つ以上なら選ぶ画面から始める', () => {
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: false, selectable: ['takken'] })).toBe('takken');
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: false, selectable: ['toukei'] })).toBe('toukei');
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: false, selectable: ids })).toBeNull();
    expect(chooseBootQualification({ pointer: null, hasLegacyRecord: false, selectable: [] })).toBeNull();
  });
  it('この端末の保存内容から決める（公開前の資格は、印があるときだけ選べる）', () => {
    const hidden = [toukei, oneGradeMeta({ status: 'hidden' })];
    // 何も無い
    expect(bootQualification([toukei])).toBe('toukei');
    expect(bootQualification(both)).toBeNull();
    expect(bootQualification(hidden)).toBe('toukei');
    // 統計検定の記録だけがある（資格を選べるようになる前から使っている人）
    env.items.set(STORAGE_KEY, JSON.stringify(toukeiRecord()));
    expect(bootQualification(both)).toBe('toukei');
    // 最後に開いた資格を覚えている
    env.items.set(POINTER_KEY, 'takken');
    expect(bootQualification(both)).toBe('takken');
    expect(bootQualification(hidden)).toBe('toukei');
    env.items.set(PREVIEW_KEY, '1');
    expect(bootQualification(hidden)).toBe('takken');
    env.items.set(POINTER_KEY, 'nope');
    expect(bootQualification(both)).toBe('toukei');
    // 決めるだけで、何も書き込まない
    expect([...env.items.keys()].sort()).toEqual([PREVIEW_KEY, STORAGE_KEY, POINTER_KEY].sort());
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(toukeiRecord()));
  });
  it('URL の ?preview=1 で公開前の資格を選べるようにし、?preview=0 で元に戻す（ほかの値や、印の無い URL では何も変えない）', () => {
    const hidden = [toukei, oneGradeMeta({ status: 'hidden' })];
    env.items.set(POINTER_KEY, 'takken');
    expect(previewEnabled()).toBe(false);
    for (const search of ['', '?', '?preview', '?preview=', '?preview=2', '?preview=true', '?other=1']) applyPreviewParam(search);
    expect(env.items.has(PREVIEW_KEY)).toBe(false);
    expect(bootQualification(hidden)).toBe('toukei');

    applyPreviewParam('?preview=1');
    expect(env.items.get(PREVIEW_KEY)).toBe('1');
    expect(previewEnabled()).toBe(true);
    expect(bootQualification(hidden)).toBe('takken');
    // 印は端末に残るので、次からは URL に付けなくてよい
    for (const search of ['', '?preview=2', '?other=1']) applyPreviewParam(search);
    expect(previewEnabled()).toBe(true);

    applyPreviewParam('?a=b&preview=0');
    expect(env.items.has(PREVIEW_KEY)).toBe(false);
    expect(previewEnabled()).toBe(false);
    expect(bootQualification(hidden)).toBe('toukei');
    // 進み具合と「最後に開いた資格」には触れない
    expect([...env.items.keys()]).toEqual([POINTER_KEY]);
  });
  it('保存領域が使えないときは、?preview=1 でも何も起きない（落ちない）', () => {
    env.flags.failing = true;
    expect(() => applyPreviewParam('?preview=1')).not.toThrow();
    expect(previewEnabled()).toBe(false);
  });
});

describe('バックアップの形式', () => {
  it('これまでの形式（資格の区別がないファイル）は、統計検定の記録として読む', () => {
    const a = toukeiRecord();
    expect(importBackup(legacyBackup(a), both)).toEqual({ records: { toukei: a } });
    expect(importBackup(`\n ${legacyBackup(a)} \n`)).toEqual({ records: { toukei: a } });
  });
  it('いまの形式: 2 つの資格の記録を 1 つのファイルに入れ、読み込むと同じ記録に戻る', () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    const text = exportBackup({ toukei: a, takken: b }, 'takken');
    const raw = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(raw)).toEqual(['app', 'format', 'exportedFrom', 'records']);
    expect(raw).toMatchObject({ app: 'toukei-michishirube', format: 2, exportedFrom: 'takken' });
    expect(Object.keys(raw.records as object)).toEqual(['toukei', 'takken']);
    expect(importBackup(text, both)).toEqual({ records: { toukei: a, takken: b }, exportedFrom: 'takken' });
    // 記録の順は、書き出したときの順ではなく、資格の一覧の順
    expect(Object.keys(importBackup(exportBackup({ takken: b, toukei: a }, 'toukei'), both)!.records)).toEqual(['toukei', 'takken']);
  });
  it('学習中の模試と離席の記録は入れない', () => {
    const a: Progress = {
      ...toukeiRecord(),
      activeMock: { grade: 4, questionIds: ['a1-q09'], answers: [null], flags: [false], startedAt: 1, endsAt: 2, unseenIds: [] },
      away: { unitId: 'a1', linkId: 'l', at: 1 },
    };
    const text = exportBackup({ toukei: a }, 'toukei');
    expect(text).not.toContain('activeMock');
    expect(text).not.toContain('away');
    expect(importBackup(text)).toEqual({ records: { toukei: toukeiRecord() }, exportedFrom: 'toukei' });
  });
  it('資格ごとに、その資格の決まりで検査する', () => {
    const text = exportBackup({ toukei: oneGradeRecord(), takken: toukeiRecord() }, 'toukei');
    const file = importBackup(text, both)!;
    expect(file.records.toukei!.settings.goal).toBe(3);
    expect(file.records.toukei!.mocks[0]!.grade).toBe(3);
    expect(file.records.takken!.settings.goal).toBe(1);
    expect(file.records.takken!.mocks[0]!.grade).toBe(1);
    expect(file.records.takken!.external[0]!.grade).toBe(1);
  });
  it('外側に version: 1 があるファイルは、どんな中身でも統計検定の記録にしかならない', () => {
    const b = oneGradeRecord();
    // 級が 1 つだけの資格の記録を、これまでの形式で書いたファイル
    const plain = importBackup(legacyBackup(b), both)!;
    expect(Object.keys(plain.records)).toEqual(['toukei']);
    expect(plain.exportedFrom).toBeUndefined();
    expect(plain.records.toukei!.settings.goal).toBe(3);
    // いまの形式の項目（format・exportedFrom・records）が一緒に書いてあっても、外側の version があれば同じ
    const mixed = importBackup(JSON.stringify({ ...JSON.parse(legacyBackup(b)), format: 2, exportedFrom: 'takken', records: { takken: b } }), both)!;
    expect(Object.keys(mixed.records)).toEqual(['toukei']);
    expect(mixed.exportedFrom).toBeUndefined();
    // 外側の version が 1 でなければ、読まない
    expect(importBackup(JSON.stringify({ app: 'toukei-michishirube', version: 2, format: 2, records: { takken: b } }), both)).toBeNull();
  });
  it('いまの形式のファイルは外側に version を持たないので、古い画面は受け付けない（ほかの資格の記録が統計検定の場所に入らない）', () => {
    for (const text of [exportBackup({ toukei: toukeiRecord(), takken: oneGradeRecord() }, 'toukei'), exportBackup({ toukei: toukeiRecord() }, 'toukei'), exportBackup({ takken: oneGradeRecord() }, 'takken')]) {
      expect('version' in JSON.parse(text)).toBe(false);
      expect(oldScreenAccepts(text)).toBe(false);
      expect(sanitizeProgress(JSON.parse(text))).toBeNull();
    }
    // 古い画面の条件が、これまでの形式のファイルは受け付けることも確かめておく
    expect(oldScreenAccepts(legacyBackup(toukeiRecord()))).toBe(true);
  });
  it('ほかの資格の記録だけのファイルは、統計検定の記録にならない', () => {
    const file = importBackup(exportBackup({ takken: oneGradeRecord() }, 'takken'), both)!;
    expect(Object.keys(file.records)).toEqual(['takken']);
    expect(file.exportedFrom).toBe('takken');
  });
  it('知らない資格の記録は読まない。読める記録が 1 つも無ければ受け付けない', () => {
    const text = exportBackup({ toukei: toukeiRecord(), takken: oneGradeRecord() }, 'takken');
    // 一覧に無い資格（takken）の記録は読まず、書き出したときの資格も、記録を読めたときだけ伝える
    expect(importBackup(text, [toukei])).toEqual({ records: { toukei: toukeiRecord() } });
    expect(importBackup(exportBackup({ takken: oneGradeRecord() }, 'takken'), [toukei])).toBeNull();
    const envelope = (records: unknown, more: object = {}) => JSON.stringify({ app: 'toukei-michishirube', format: 2, exportedFrom: 'toukei', records, ...more });
    expect(importBackup(envelope({}), both)).toBeNull();
    expect(importBackup(envelope([]), both)).toBeNull();
    expect(importBackup(envelope({ toukei: { version: 2, settings: {} }, takken: 'x' }), both)).toBeNull();
    expect(importBackup(envelope({ toukei: { version: 2 }, takken: oneGradeRecord() }), both)).toEqual({ records: { takken: oneGradeRecord() } });
    expect(importBackup(envelope({ other: toukeiRecord(), constructor: toukeiRecord() }), both)).toBeNull();
    expect(importBackup(envelope({ toukei: toukeiRecord() }, { format: 3 }), both)).toBeNull();
    expect(importBackup(envelope({ toukei: toukeiRecord() }, { app: 'other' }), both)).toBeNull();
    for (const broken of ['', 'こんにちは', 'null', '[]', '1', '{"format":2}']) expect(importBackup(broken, both)).toBeNull();
  });
});

/* ---------- 資格の切り替え・復元（store.ts・session.ts） ---------- */

/**
 * アプリを起動し直したのと同じ状態を作る（保存内容は残し、メモリ上の状態だけを作り直す）。
 * 資格の一覧は、統計検定（教材はテスト用の小さなコース）と、級が 1 つだけのテスト用の資格にする。
 */
async function freshApp(opts: { takken?: 'ready' | 'hidden' | 'none' } = {}) {
  vi.resetModules();
  env.handlers.clear();
  env.window.location.hash = '';
  const q = await import('../src/qualifications.ts');
  const fx = await import('./fixture.ts');
  const real = q.qualificationMeta('toukei')!;
  const tk: QualificationMeta = { ...real, load: async () => ({ meta: tk, course: fx.fixtureCourse(), examGuide: fx.emptyExamGuide, blindVerified: {} }) };
  const tn = fx.oneGradeMeta({ status: opts.takken === 'hidden' ? 'hidden' : 'ready' });
  q.QUALIFICATIONS.splice(0, q.QUALIFICATIONS.length, tk, ...(opts.takken === 'none' ? [] : [tn]));
  return {
    tk,
    tn,
    qualifications: q,
    content: await import('../src/content/index.ts'),
    storage: await import('../src/store/storage.ts'),
    store: await import('../src/store/store.ts'),
    session: await import('../src/store/session.ts'),
    persistence: await import('../src/store/persistence.ts'),
  };
}

/** ほかのタブが保存領域を書き換えたときの合図 */
const storageEvent = (key: string, p: Progress) => env.window.dispatchEvent({ type: 'storage', key, newValue: JSON.stringify(p) } as never);

describe('起動', () => {
  it('統計検定の記録だけがある端末: これまでどおり統計検定で始まり、記録にも保存内容にも手を加えない', async () => {
    const a = toukeiRecord();
    env.items.set(STORAGE_KEY, JSON.stringify(a));
    const app = await freshApp();
    await app.session.boot();
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(app.store.activeQualification()).toBe(app.tk);
    expect(app.content.qualification).toBe(app.tk);
    expect(app.store.getProgress()).toEqual(a);
    expect([...env.items.keys()]).toEqual([STORAGE_KEY]);
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));
    // 開いているページは変えない（ブックマークした単元のページなどを、そのまま開く）
    expect(env.window.location.hash).toBe('');
    // 学習を進めても、書き込むのは統計検定の場所だけで、形も変わらない
    app.store.update((p) => passCheck(app.content.course, p, 'a2', TODAY));
    expect([...env.items.keys()]).toEqual([STORAGE_KEY]);
    expect(stored(STORAGE_KEY)).toEqual(app.store.getProgress());
    expect(stored(STORAGE_KEY).version).toBe(1);
    expect(Object.keys(stored(STORAGE_KEY)).sort()).toEqual(Object.keys(a).sort());
  });
  it('何も無い端末: 選べる資格が 1 つならそれを開く（最初の設定を終えるまで、何も保存しない）', async () => {
    const app = await freshApp({ takken: 'hidden' });
    // 公開前の資格は、印を付けたときだけ選べる
    expect(app.qualifications.selectableQualifications(app.storage.previewEnabled())).toEqual([app.tk]);
    expect(app.qualifications.selectableQualifications(true)).toEqual([app.tk, app.tn]);
    await app.session.boot();
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(app.store.getProgress().settings).toEqual({ onboarded: false, goal: 3, minutesPerDay: 40 });
    expect(env.items.size).toBe(0);
  });
  it('何も無い端末: 選べる資格が 2 つ以上なら、選ぶまで待つ（進み具合の更新は捨て、何も保存しない）', async () => {
    const app = await freshApp();
    await app.session.boot();
    expect(app.session.getSession()).toEqual({ status: 'none' });
    expect(app.store.activeQualification()).toBeNull();
    expect(app.content.course).toBeUndefined();
    app.store.update((p) => updateSettings(p, { onboarded: true }));
    app.store.replaceProgress(toukeiRecord());
    app.store.resetActiveRecord(TODAY);
    app.store.markBackedUp(TODAY);
    expect(app.store.getProgress().settings.onboarded).toBe(false);
    expect(env.items.size).toBe(0);
  });
});

describe('資格の切り替え', () => {
  it('切り替えの入口を出すのは、選べる資格が 2 つ以上あるときだけ（公開前の資格は、印があるときだけ数える）', async () => {
    expect((await freshApp()).session.canSwitchQualification()).toBe(true);
    expect((await freshApp({ takken: 'none' })).session.canSwitchQualification()).toBe(false);
    const hidden = await freshApp({ takken: 'hidden' });
    expect(hidden.session.canSwitchQualification()).toBe(false);
    hidden.storage.applyPreviewParam('?preview=1');
    expect(hidden.session.canSwitchQualification()).toBe(true);
    hidden.storage.applyPreviewParam('?preview=0');
    expect(hidden.session.canSwitchQualification()).toBe(false);
  });
  it('教材・進み具合・最後に開いた資格をまとめて入れ替え、最初の画面へ移る', async () => {
    const a = toukeiRecord();
    env.items.set(STORAGE_KEY, JSON.stringify(a));
    const app = await freshApp();
    await app.session.boot();
    env.window.location.hash = '#unit-a1';

    // 画面（React）が切り替えの合図を受ける時点で、資格・教材・進み具合・ページのすべてが、新しい資格のものになっている
    // （合図は、進み具合と、開いている資格の 2 か所から届く。どちらの時点でも食い違いがないこと）
    const seen: unknown[] = [];
    const look = (from: string) => () => {
      const s = app.session.getSession();
      if (s.status !== 'loading') seen.push([from, s.status, 'id' in s ? s.id : null, app.content.qualification.id, app.store.activeQualification()?.id, app.store.getProgress().settings.goal, env.window.location.hash]);
    };
    const stop = [app.store.subscribeProgress(look('progress')), app.session.subscribeSession(look('session'))];
    await app.session.switchQualification('takken');
    stop.forEach((f) => f());
    expect(seen).toEqual([
      ['progress', 'ready', 'takken', 'takken', 'takken', 1, '#home'],
      ['session', 'ready', 'takken', 'takken', 'takken', 1, '#home'],
    ]);

    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'takken' });
    expect(app.content.qualification).toBe(app.tn);
    expect([...app.content.course.units.keys()]).toEqual(['g1', 'g2', 'k1']);
    expect(app.store.getProgress().settings).toEqual({ onboarded: false, goal: 1, minutesPerDay: 40 });
    expect(env.items.get(POINTER_KEY)).toBe('takken');
    expect(env.items.has(app.tn.storageKey)).toBe(false);

    // 新しい資格で学習を進めると、その資格の場所にだけ保存する
    app.store.update((p) => passCheck(app.content.course, updateSettings(p, { onboarded: true }), 'g1', TODAY));
    expect(stored(app.tn.storageKey)).toEqual(app.store.getProgress());
    expect(stored(app.tn.storageKey).version).toBe(1);
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));

    // 次に起動したときは、最後に開いた資格を、その記録で開く
    const b = app.store.getProgress();
    const next = await freshApp();
    await next.session.boot();
    expect(next.session.getSession()).toEqual({ status: 'ready', id: 'takken' });
    expect(next.store.getProgress()).toEqual(b);

    // 戻すと、統計検定の記録がそのまま出てくる
    await next.session.switchQualification('toukei');
    expect(next.store.getProgress()).toEqual(a);
    expect(next.content.qualification).toBe(next.tk);
    expect(env.items.get(POINTER_KEY)).toBe('toukei');
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));
    expect(stored(next.tn.storageKey)).toEqual(b);
  });
  it('教材を読み込めなければ切り替えず、記録にも「最後に開いた資格」にも手を加えない', async () => {
    env.items.set(STORAGE_KEY, JSON.stringify(toukeiRecord()));
    const app = await freshApp();
    await app.session.boot();
    app.tn.load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    await app.session.switchQualification('takken');
    expect(app.session.getSession()).toEqual({ status: 'error', id: 'takken' });
    expect(app.content.qualification).toBe(app.tk);
    expect(app.store.activeQualification()).toBe(app.tk);
    expect(app.store.getProgress()).toEqual(toukeiRecord());
    expect([...env.items.keys()]).toEqual([STORAGE_KEY]);
    // 再読み込みすると、もとの資格で始まる
    const next = await freshApp();
    await next.session.boot();
    expect(next.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
  });
  it('ほかのタブの変更は、開いている資格の記録にだけ追従する', async () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    env.items.set(STORAGE_KEY, JSON.stringify(a));
    const app = await freshApp();
    await app.session.boot();
    let notified = 0;
    app.store.subscribeProgress(() => notified++);

    // 統計検定を開いているタブ: ほかの資格の記録や、最後に開いた資格が変わっても、画面は変えない
    storageEvent(app.tn.storageKey, b);
    env.window.dispatchEvent({ type: 'storage', key: POINTER_KEY, newValue: 'takken' } as never);
    env.window.dispatchEvent({ type: 'storage', key: null, newValue: null } as never);
    expect(notified).toBe(0);
    expect(app.store.getProgress()).toEqual(a);
    const a2 = updateSettings(a, { minutesPerDay: 60 });
    storageEvent(STORAGE_KEY, a2);
    expect(notified).toBe(1);
    expect(app.store.getProgress()).toEqual(a2);

    // ほかの資格を開いているタブ: 統計検定の記録が変わっても、画面は変えない（統計検定の記録として読み込まない）
    await app.session.switchQualification('takken');
    const before = app.store.getProgress();
    notified = 0;
    storageEvent(STORAGE_KEY, updateSettings(a, { minutesPerDay: 90 }));
    expect(notified).toBe(0);
    expect(app.store.getProgress()).toBe(before);
    storageEvent(app.tn.storageKey, b);
    expect(notified).toBe(1);
    expect(app.store.getProgress()).toEqual(b);
    // 追従するときも、その資格の決まりで検査する
    storageEvent(app.tn.storageKey, { ...b, settings: { ...b.settings, goal: 3 } });
    expect(app.store.getProgress().settings.goal).toBe(1);
  });
});

describe('バックアップ・復元・やり直し', () => {
  /** 統計検定と、もう 1 つの資格の記録がある端末で、統計検定を開く */
  async function twoRecords() {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    env.items.set(STORAGE_KEY, JSON.stringify(a));
    env.items.set(takken.storageKey, JSON.stringify(b));
    const app = await freshApp();
    await app.session.boot();
    return { app, a, b };
  }

  it('この端末にある記録をすべてバックアップに入れ、入れた記録すべてにバックアップした日を付ける', async () => {
    const { app, a, b } = await twoRecords();
    expect(app.store.startedRecords()).toEqual({ toukei: a, takken: b });
    const text = app.storage.exportBackup(app.store.startedRecords(), app.store.activeQualification()!.id);
    expect(app.storage.importBackup(text)).toEqual({ records: { toukei: a, takken: b }, exportedFrom: 'toukei' });

    app.store.markBackedUp(TODAY);
    expect(app.store.getProgress()).toEqual({ ...a, lastBackupOn: TODAY });
    expect(stored(STORAGE_KEY)).toEqual({ ...a, lastBackupOn: TODAY });
    expect(stored(app.tn.storageKey)).toEqual({ ...b, lastBackupOn: TODAY });
    expect([...env.items.keys()].sort()).toEqual([STORAGE_KEY, app.tn.storageKey].sort());
  });
  it('学習を始めていない記録（最初の設定の前・やり直した直後）は、バックアップに入れない', async () => {
    const { app, b } = await twoRecords();
    app.store.resetActiveRecord(TODAY);
    expect(app.store.startedRecords()).toEqual({ takken: b });
    app.store.markBackedUp(TODAY);
    expect(stored(STORAGE_KEY).lastBackupOn).toBeUndefined();
    expect(stored(app.tn.storageKey).lastBackupOn).toBe(TODAY);
  });
  it('復元は、バックアップにあった資格の記録だけを置き換える（開いている資格・開いていない資格のどちらも）', async () => {
    const { app, a, b } = await twoRecords();
    const a2 = passCheck(fixtureCourse(), a, 'a2', addDays(D0, 5));
    const b2 = passCheck(oneGradeCourse(), b, 'g2', addDays(D0, 6));

    // 開いていない資格の記録だけのバックアップ: 開いている資格の記録（画面も保存内容も）は変わらない
    const onlyOther = app.storage.importBackup(app.storage.exportBackup({ takken: b2 }, 'takken'))!;
    expect(app.persistence.summarizeRestore(onlyOther.records, app.store.recordOf)).toEqual([
      { id: 'takken', name: app.tn.name, next: app.persistence.summarizeProgress(b2), current: app.persistence.summarizeProgress(b) },
    ]);
    const shown = app.store.getProgress();
    expect(app.store.restoreRecords(onlyOther.records, TODAY)).toEqual([]);
    expect(app.store.getProgress()).toBe(shown);
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));
    expect(stored(app.tn.storageKey)).toEqual({ ...b2, lastBackupOn: TODAY });

    // 開いている資格の記録だけのバックアップ（これまでの形式）: ほかの資格の記録は変わらない
    const otherBefore = env.items.get(app.tn.storageKey);
    const legacy = app.storage.importBackup(legacyBackup(a2))!;
    expect(app.store.restoreRecords(legacy.records, TODAY)).toEqual([]);
    expect(app.store.getProgress()).toEqual({ ...a2, lastBackupOn: TODAY });
    expect(stored(STORAGE_KEY)).toEqual({ ...a2, lastBackupOn: TODAY });
    expect(env.items.get(app.tn.storageKey)).toBe(otherBefore);
    expect(env.items.has(POINTER_KEY)).toBe(false);
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
  });
  it('復元の前に見せる要約: 資格ごとに、読み込む記録と、この端末にいまある記録（学習を始めたものだけ）を並べる', async () => {
    const a = toukeiRecord();
    env.items.set(STORAGE_KEY, JSON.stringify(a));
    env.items.set(takken.storageKey, JSON.stringify(emptyProgress(D0, 1)));
    const app = await freshApp();
    await app.session.boot();
    const rows = app.persistence.summarizeRestore({ takken: oneGradeRecord(), toukei: a }, app.store.recordOf);
    expect(rows.map((r) => [r.id, r.name, r.next.passedUnits, r.current?.passedUnits])).toEqual([
      ['toukei', app.tk.name, 1, 1],
      ['takken', app.tn.name, 1, undefined],
    ]);
  });
  it('やり直しは、開いている資格の記録だけを消す', async () => {
    const { app, a } = await twoRecords();
    await app.session.switchQualification('takken');
    app.store.resetActiveRecord(TODAY);
    expect(app.store.getProgress()).toEqual(emptyProgress(TODAY, 1));
    expect(stored(app.tn.storageKey)).toEqual(emptyProgress(TODAY, 1));
    expect(env.items.get(STORAGE_KEY)).toBe(JSON.stringify(a));
    await app.session.switchQualification('toukei');
    app.store.resetActiveRecord(TODAY);
    expect(stored(STORAGE_KEY)).toEqual(emptyProgress(TODAY, 3));
    expect(stored(app.tn.storageKey)).toEqual(emptyProgress(TODAY, 1));
  });
});

describe('資格を選ぶ前・最初の設定の前に復元する', () => {
  it('資格を選ぶ前: 復元したあと、書き出したときに開いていた資格を開いて、最初の画面へ移る', async () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    const app = await freshApp();
    await app.session.boot();
    expect(app.session.getSession()).toEqual({ status: 'none' });
    env.window.location.hash = '#data';

    const file = app.storage.importBackup(exportBackup({ toukei: a, takken: b }, 'takken'))!;
    expect(app.persistence.summarizeRestore(file.records, app.store.recordOf).map((r) => [r.id, r.current])).toEqual([['toukei', undefined], ['takken', undefined]]);
    expect(app.store.restoreRecords(file.records, TODAY)).toEqual([]);
    expect(stored(STORAGE_KEY)).toEqual({ ...a, lastBackupOn: TODAY });
    expect(stored(app.tn.storageKey)).toEqual({ ...b, lastBackupOn: TODAY });

    await app.session.continueFromBackup(file);
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'takken' });
    expect(app.content.qualification).toBe(app.tn);
    expect(app.store.getProgress()).toEqual({ ...b, lastBackupOn: TODAY });
    expect(app.store.isPersisted()).toBe(true);
    expect(env.items.get(POINTER_KEY)).toBe('takken');
    expect(env.window.location.hash).toBe('#home');
  });
  it('資格を選ぶ前: 書き出したときの資格が分からなければ、入っていた最初の記録の資格を開く', async () => {
    const app = await freshApp();
    await app.session.boot();
    // これまでの形式のファイル → 統計検定
    const legacy = app.storage.importBackup(legacyBackup(toukeiRecord()))!;
    app.store.restoreRecords(legacy.records, TODAY);
    await app.session.continueFromBackup(legacy);
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(app.store.getProgress()).toEqual({ ...toukeiRecord(), lastBackupOn: TODAY });
    expect([...env.items.keys()].sort()).toEqual([STORAGE_KEY, POINTER_KEY].sort());

    // ほかの資格の記録だけのファイル → その資格（統計検定の記録には触れない）
    const again = await freshApp();
    env.items.delete(POINTER_KEY);
    const before = env.items.get(STORAGE_KEY);
    const only = again.storage.importBackup(JSON.stringify({ app: 'toukei-michishirube', format: 2, records: { takken: oneGradeRecord() } }))!;
    expect(only.exportedFrom).toBeUndefined();
    again.store.restoreRecords(only.records, TODAY);
    await again.session.continueFromBackup(only);
    expect(again.session.getSession()).toEqual({ status: 'ready', id: 'takken' });
    expect(again.store.getProgress()).toEqual({ ...oneGradeRecord(), lastBackupOn: TODAY });
    expect(env.items.get(STORAGE_KEY)).toBe(before);
  });
  it('最初の設定の前: 開いている資格の記録がバックアップにあれば、そのまま最初の画面へ。なければ、バックアップの資格を開く', async () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    // 選べる資格が 1 つだけ（いまの公開状態）: これまでどおり
    const app = await freshApp({ takken: 'hidden' });
    await app.session.boot();
    env.window.location.hash = '#data';
    const legacy = app.storage.importBackup(legacyBackup(a))!;
    app.store.restoreRecords(legacy.records, TODAY);
    await app.session.continueFromBackup(legacy);
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(app.store.getProgress()).toEqual({ ...a, lastBackupOn: TODAY });
    expect(env.window.location.hash).toBe('#home');
    expect([...env.items.keys()]).toEqual([STORAGE_KEY]);

    // 統計検定を開いたが、最初の設定はまだ。バックアップには、ほかの資格の記録しかない
    env.items.clear();
    const other = await freshApp();
    await other.session.switchQualification('toukei');
    env.window.location.hash = '#data';
    const file = other.storage.importBackup(exportBackup({ takken: b }, 'takken'))!;
    other.store.restoreRecords(file.records, TODAY);
    expect(other.store.getProgress().settings.onboarded).toBe(false);
    await other.session.continueFromBackup(file);
    expect(other.session.getSession()).toEqual({ status: 'ready', id: 'takken' });
    expect(other.store.getProgress()).toEqual({ ...b, lastBackupOn: TODAY });
    expect(env.items.has(STORAGE_KEY)).toBe(false);
    expect(env.window.location.hash).toBe('#home');
  });
  it('保存領域が使えない端末でも、復元した記録は、このタブを閉じるまで使える', async () => {
    const a = toukeiRecord();
    const b = oneGradeRecord();
    const app = await freshApp();
    await app.session.boot();
    env.flags.failing = true;
    const file = app.storage.importBackup(exportBackup({ toukei: a, takken: b }, 'toukei'))!;
    expect(app.store.restoreRecords(file.records, TODAY)).toEqual(['toukei', 'takken']);
    await app.session.continueFromBackup(file);
    expect(app.session.getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(app.store.getProgress()).toEqual({ ...a, lastBackupOn: TODAY });
    expect(app.store.isPersisted()).toBe(false);
    await app.session.switchQualification('takken');
    expect(app.store.getProgress()).toEqual({ ...b, lastBackupOn: TODAY });
    expect(app.store.isPersisted()).toBe(false);
    expect(env.items.size).toBe(0);
  });
});
