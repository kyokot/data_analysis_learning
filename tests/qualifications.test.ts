/**
 * 資格の一覧（src/qualifications.ts）、資格ごとの教材（src/content/packs）、
 * 「いま開いている資格」の切り替え（src/content/index.ts・src/store/session.ts）のテスト。
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentDir, findUnit, loadBundle, qualificationIds } from '../scripts/lib/load-content.ts';
import * as content from '../src/content/index.ts';
import { emptyProgress, lookup } from '../src/engine/model.ts';
import { updateSettings } from '../src/engine/progress.ts';
import { variantId } from '../src/generators/types.ts';
import { QUALIFICATIONS, qualificationMeta, selectableQualifications } from '../src/qualifications.ts';
import { getSession, openQualification } from '../src/store/session.ts';
import { chooseBootQualification, exportBackup, importBackup, POINTER_KEY, PREVIEW_KEY, sanitizeProgress, STORAGE_KEY } from '../src/store/storage.ts';

describe('資格の一覧', () => {
  it('content/ の下の資格をすべて載せていて、どれも content/<id>/ の qualification.json と同じ内容', () => {
    const ids = QUALIFICATIONS.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(qualificationIds());
    for (const q of QUALIFICATIONS) {
      const { storageKey: _key, load: _load, ...manifest } = q;
      expect(manifest).toEqual(loadBundle(q.id).qualification);
    }
  });
  it('保存場所（storageKey）が重ならない', () => {
    const keys = QUALIFICATIONS.map((q) => q.storageKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('統計検定: これまでの保存場所・目標の級をそのまま使う', () => {
    const toukei = qualificationMeta('toukei')!;
    expect(toukei.storageKey).toBe('toukei-michishirube.progress.v1');
    expect(toukei.storageKey).toBe(STORAGE_KEY);
    expect(toukei).toMatchObject({ name: '統計検定4級・3級', appName: '統計みちしるべ', status: 'ready', defaultGoal: 3 });
    expect(toukei.goals.map((g) => [g.grade, g.label])).toEqual([[4, '4級'], [3, '3級']]);
  });
  it('知らない id は undefined', () => {
    expect(qualificationMeta('nope')).toBeUndefined();
    expect(qualificationMeta('')).toBeUndefined();
  });
  it('宅建: 統計検定とは別の場所に保存し、目標は「宅建試験」の 1 つだけ', () => {
    const takken = qualificationMeta('takken')!;
    expect(takken.storageKey).toBe('toukei-michishirube.progress.v1.takken');
    expect(takken).toMatchObject({ name: '宅地建物取引士（宅建）', shortName: '宅建', appName: '宅建みちしるべ', defaultGoal: 1 });
    expect(takken.goals).toEqual([{ grade: 1, label: '宅建試験' }]);
    // 級の名前を「統計検定3級」のように組み立てるための言葉は、目標が 1 つだけの資格には要らない
    expect(takken.texts.goalPrefix).toBeUndefined();
    expect(takken.texts.gradeWord).toBeUndefined();
  });
  it('保存場所は、統計検定の記録の場所から作った名前で、ほかの用途の場所と重ならない', () => {
    for (const q of QUALIFICATIONS) {
      expect(q.storageKey === STORAGE_KEY || q.storageKey === `${STORAGE_KEY}.${q.id}`, q.id).toBe(true);
      expect([POINTER_KEY, PREVIEW_KEY, 'toukei-michishirube.cardprefs']).not.toContain(q.storageKey);
    }
  });
});

describe('選べる資格と、起動時に開く資格（実際の一覧で）', () => {
  const open = selectableQualifications(false).map((q) => q.id);
  const all = selectableQualifications(true).map((q) => q.id);

  it('公開前（status: hidden）の資格は、確認用の印があるときだけ選べる', () => {
    expect(all).toEqual(QUALIFICATIONS.map((q) => q.id));
    expect(open).toEqual(QUALIFICATIONS.filter((q) => q.status !== 'hidden').map((q) => q.id));
    expect(open).toContain('toukei');
  });
  it('初めての人: 選べる資格が 1 つならその資格で始まり、2 つ以上なら選ぶ画面から始まる', () => {
    for (const selectable of [open, all]) {
      expect(chooseBootQualification({ pointer: null, hasLegacyRecord: false, selectable })).toBe(selectable.length === 1 ? selectable[0] : null);
    }
  });
  it('統計検定を使ってきた人（記録だけがあり、最後に開いた資格の覚えが無い）は、いつも統計検定で始まる', () => {
    for (const selectable of [open, all]) {
      expect(chooseBootQualification({ pointer: null, hasLegacyRecord: true, selectable })).toBe('toukei');
    }
  });
  it('最後に開いた資格が選べなくなっていたら（公開前の資格を、印なしで開いたとき）、その資格では始めない', () => {
    for (const q of QUALIFICATIONS.filter((x) => x.status === 'hidden')) {
      expect(chooseBootQualification({ pointer: q.id, hasLegacyRecord: true, selectable: open })).toBe('toukei');
      expect(chooseBootQualification({ pointer: q.id, hasLegacyRecord: false, selectable: open })).not.toBe(q.id);
      expect(chooseBootQualification({ pointer: q.id, hasLegacyRecord: true, selectable: all })).toBe(q.id);
    }
  });
});

describe('記録とバックアップ（実際の一覧で）', () => {
  const D = '2026-12-08';
  const toukei = qualificationMeta('toukei')!;
  const takken = qualificationMeta('takken')!;
  const mock = (grade: number) => ({ id: `m${grade}`, grade, date: D, seconds: 60, questionIds: ['q'], answers: [0], correct: 1, unseen: 1, unseenCorrect: 1 });
  const toukeiRecord = () => ({ ...updateSettings(emptyProgress(D, toukei.defaultGoal), { onboarded: true, goal: 4 }), mocks: [mock(4)] });
  const takkenRecord = () => ({ ...updateSettings(emptyProgress(D, takken.defaultGoal), { onboarded: true, minutesPerDay: 60 }), mocks: [mock(1)] });

  it('どの資格でも、新しい記録の目標はその資格の最初の目標で、検査しても変わらない', () => {
    for (const q of QUALIFICATIONS) {
      const p = emptyProgress(D, q.defaultGoal);
      expect(q.goals.map((g) => g.grade)).toContain(p.settings.goal);
      expect(sanitizeProgress(JSON.parse(JSON.stringify(p)), q)).toEqual(p);
      expect(p.version).toBe(1);
    }
  });
  it('記録は、その資格の級だけを通す（宅建の記録に統計検定の級は入らず、その逆もない）', () => {
    const asTakken = sanitizeProgress(JSON.parse(JSON.stringify(toukeiRecord())), takken)!;
    expect(asTakken.settings.goal).toBe(1);
    expect(asTakken.mocks.map((m) => m.grade)).toEqual([1]);
    const asToukei = sanitizeProgress(JSON.parse(JSON.stringify(takkenRecord())), toukei)!;
    expect(asToukei.settings.goal).toBe(3);
    expect(asToukei.mocks.map((m) => m.grade)).toEqual([3]);
  });
  it('2 つの資格の記録を 1 つのファイルに入れ、読み込むと同じ記録に戻る', () => {
    const text = exportBackup({ toukei: toukeiRecord(), takken: takkenRecord() }, 'takken');
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['app', 'format', 'exportedFrom', 'records']);
    expect(importBackup(text)).toEqual({ records: { toukei: toukeiRecord(), takken: takkenRecord() }, exportedFrom: 'takken' });
  });
  it('これまでの形式のファイルは、統計検定の記録として読む。宅建の記録だけのファイルは、統計検定の記録にならない', () => {
    const { activeMock: _m, away: _a, ...rest } = toukeiRecord();
    expect(importBackup(JSON.stringify({ app: 'toukei-michishirube', ...rest }))).toEqual({ records: { toukei: toukeiRecord() } });
    const only = exportBackup({ takken: takkenRecord() }, 'takken');
    expect(importBackup(only)).toEqual({ records: { takken: takkenRecord() }, exportedFrom: 'takken' });
    // 資格を選べるようになる前の画面は、外側の version が 1 のファイルだけを統計検定の記録として受け付ける
    expect('version' in (JSON.parse(only) as object)).toBe(false);
    expect(sanitizeProgress(JSON.parse(only))).toBeNull();
  });
});

describe('教材フォルダ（scripts/lib/load-content.ts）', () => {
  it('資格ごとのフォルダを見つける', () => {
    expect(qualificationIds()).toContain('toukei');
    for (const id of qualificationIds()) expect(existsSync(contentDir(id)), id).toBe(true);
  });
  it('単元 id から、その単元の資格とファイルを探せる', () => {
    const found = findUnit('central');
    expect(found).toMatchObject({ qualification: 'toukei', dir: contentDir('toukei') });
    expect(existsSync(found!.file)).toBe(true);
    expect(findUnit('no-such-unit')).toBeUndefined();
    expect(findUnit('../curriculum')).toBeUndefined();
    expect(findUnit('central', [])).toBeUndefined();
  });
});

describe.each(QUALIFICATIONS.map((q) => [q.id, q] as const))('教材一式（%s）', (id, meta) => {
  it('content/<id>/ の単元・カードをすべて含む', async () => {
    const pack = await meta.load();
    const bundle = loadBundle(id);
    expect(pack.meta).toBe(meta);
    expect([...pack.course.content.keys()].sort()).toEqual(Object.keys(bundle.units).sort());
    expect([...pack.course.decks.keys()].sort()).toEqual(Object.keys(bundle.cards ?? {}).sort());
    expect(pack.course.curriculum).toEqual(bundle.curriculum);
    expect(pack.course.resources).toEqual(bundle.resources);
  });
});

describe('いま開いている資格', () => {
  it('開く前は教材が空で、開くと course などが入る', async () => {
    expect(getSession()).toEqual({ status: 'none' });
    expect(content.course).toBeUndefined();
    expect(content.officialRowsFor('central')).toEqual([]);

    const opening = openQualification('toukei');
    expect(getSession()).toEqual({ status: 'loading', id: 'toukei' });
    expect(content.course).toBeUndefined();
    await opening;
    expect(getSession()).toEqual({ status: 'ready', id: 'toukei' });

    const pack = await qualificationMeta('toukei')!.load();
    expect(content.qualification).toBe(pack.meta);
    expect(content.course).toBe(pack.course);
    expect(content.examGuide).toBe(pack.examGuide);
    expect(content.scope).toBe(pack.scope);
    expect(content.blindVerified).toBe(pack.blindVerified);
    expect(content.course.generators.size).toBeGreaterThan(0);
    expect(content.officialRowsFor('central').length).toBeGreaterThan(0);
  });
  it('教材を読み込めなければ error になり、開いていた教材はそのまま残る', async () => {
    const before = content.course;
    // サイトが新しくなって古いファイルが消えたときなど、教材のファイルを取れない場合をまねる
    const meta = qualificationMeta('toukei')!;
    const load = meta.load;
    meta.load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    try {
      await openQualification('toukei');
      expect(getSession()).toEqual({ status: 'error', id: 'toukei' });
      expect(content.course).toBe(before);
    } finally {
      meta.load = load;
    }
    await openQualification('toukei');
    expect(getSession()).toEqual({ status: 'ready', id: 'toukei' });
    expect(content.course).toBe(before);
  });
  it('教材を切り替えると、類題の控えを捨てる', async () => {
    const pack = await content.activateQualification('toukei');
    const gen = [...pack.course.generators.values()][0]!;
    const first = lookup(pack.course, variantId(gen.id, 7));
    expect(first).toBeDefined();
    expect(lookup(pack.course, variantId(gen.id, 7))).toBe(first);
    content.setActivePack(pack);
    const again = lookup(pack.course, variantId(gen.id, 7));
    expect(again).not.toBe(first);
    expect(again).toEqual(first);
  });
});
