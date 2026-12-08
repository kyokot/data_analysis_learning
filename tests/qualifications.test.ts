/**
 * 資格の一覧（src/qualifications.ts）、資格ごとの教材（src/content/packs）、
 * 「いま開いている資格」の切り替え（src/content/index.ts・src/store/session.ts）のテスト。
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentDir, findUnit, loadBundle, qualificationIds } from '../scripts/lib/load-content.ts';
import * as content from '../src/content/index.ts';
import { lookup } from '../src/engine/model.ts';
import { variantId } from '../src/generators/types.ts';
import { QUALIFICATIONS, qualificationMeta } from '../src/qualifications.ts';
import { getSession, openQualification } from '../src/store/session.ts';
import { STORAGE_KEY } from '../src/store/storage.ts';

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
