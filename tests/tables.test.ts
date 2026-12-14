import { describe, expect, it } from 'vitest';
import { loadBundle, qualificationIds } from '../scripts/lib/load-content.ts';
import type { Curriculum, Figure, ResourceCatalog, UnitContent } from '../src/content/types.ts';
import { buildCourse, type Course } from '../src/engine/model.ts';
import { locateTables, stageTables, tableCount, unitTables } from '../src/engine/tables.ts';
import { parseHash, toHash } from '../src/ui/router.tsx';

const table = (title: string): Figure => ({ type: 'table', title, columns: ['a', 'b'], rows: [['1', '2']] });

const chart = (title: string) => ({ type: 'bar', title, categories: ['a'], series: [{ values: [1] }] }) as unknown as Figure;

/** points は、単元ごとの要点の見出し。「*」で始まる要点には表を、「#」で始まる要点にはグラフを付ける */
function courseOf(units: { id: string; stageId: string; points: string[] }[], stages = ['s1', 's2', 's3']): Course {
  const curriculum: Curriculum = {
    domains: [{ id: 'd', title: '分野' }],
    stages: stages.map((id) => ({ id, title: `段階 ${id}`, description: 'd', grade: 1 })),
    units: units.map((u) => ({ id: u.id, stageId: u.stageId, title: `単元 ${u.id}`, grade: 1, domain: 'd', prerequisites: [], goals: ['g'], minutes: 10, official: 'o' })),
    mocks: [],
  };
  const contents = units.map(
    (u) =>
      ({
        unitId: u.id,
        lesson: {
          intro: 'i',
          points: u.points.map((t) => (t.startsWith('*') ? { title: t, body: 'b', figure: table(t) } : t.startsWith('#') ? { title: t, body: 'b', figure: chart(t) } : { title: t, body: 'b' })),
          example: { problem: 'p', steps: ['s'], answer: 'a' },
          pitfalls: ['p'],
          examTips: ['t'],
        },
        questions: [],
      }) as unknown as UnitContent,
  );
  return buildCourse(curriculum, contents, { providers: [], links: [] } as unknown as ResourceCatalog);
}

describe('整理の表の一覧', () => {
  const course = courseOf([
    { id: 'u1', stageId: 's1', points: ['x', '*表1', 'y', '*表2'] },
    { id: 'u2', stageId: 's1', points: ['x'] },
    { id: 'u3', stageId: 's3', points: ['*表3'] },
    { id: 'u4', stageId: 's2', points: ['x', 'y'] },
    { id: 'u5', stageId: 's1', points: ['*表4'] },
  ]);

  it('単元の表は、要点の順に、表の付いた要点だけ', () => {
    expect(unitTables(course, 'u1').map((t) => t.title)).toEqual(['*表1', '*表2']);
    // 表そのものも、その要点に付いているもの（作り物の教材では、表の題を要点の見出しと同じにしてある）
    expect(unitTables(course, 'u1').map((t) => t.figure.title)).toEqual(['*表1', '*表2']);
    expect(unitTables(course, 'u2')).toEqual([]);
    expect(unitTables(course, 'no-such-unit')).toEqual([]);
  });

  it('ステージの順・単元の順に並べ、表の無い単元とステージは入れない', () => {
    const groups = stageTables(course);
    expect(groups.map((g) => g.stage.id)).toEqual(['s1', 's3']);
    expect(groups[0]?.units.map((u) => u.unit.id)).toEqual(['u1', 'u5']);
    expect(groups.map((g) => g.count)).toEqual([3, 1]);
    expect(tableCount(course)).toBe(4);
  });

  it('集めるのは表だけ。要点に付けたグラフは入れない', () => {
    const mixed = courseOf([
      { id: 'u1', stageId: 's1', points: ['#グラフ1', '*表1'] },
      { id: 'u2', stageId: 's2', points: ['#グラフ2'] },
    ]);
    expect(unitTables(mixed, 'u1').map((t) => t.title)).toEqual(['*表1']);
    expect(unitTables(mixed, 'u2')).toEqual([]);
    expect(stageTables(mixed).map((g) => g.stage.id)).toEqual(['s1']);
    expect(tableCount(mixed)).toBe(1);
  });

  it('開く場所: ステージならそのステージ、単元ならその単元のあるステージとその単元、どちらでもなければ最初のステージ', () => {
    const groups = stageTables(course);
    expect(locateTables(groups, 's3')).toEqual({ group: groups[1] });
    expect(locateTables(groups, 'u5')).toEqual({ group: groups[0], unitId: 'u5' });
    expect(locateTables(groups, 'u3')).toEqual({ group: groups[1], unitId: 'u3' });
    // 表の無い単元・表の無いステージ・知らない名前・指定なしは、最初のステージ（動かす先は無い）
    for (const id of ['u2', 's2', 'no-such', undefined]) expect(locateTables(groups, id)).toEqual({ group: groups[0] });
    expect(locateTables([], 'u1')).toEqual({ group: undefined });
  });

  it('表が1つも無い教材では、空（入口を出さない）', () => {
    const none = courseOf([{ id: 'u1', stageId: 's1', points: ['x'] }]);
    expect(stageTables(none)).toEqual([]);
    expect(tableCount(none)).toBe(0);
  });

  it('アドレス: #tables と #tables-<ステージ>', () => {
    expect(parseHash('#tables')).toEqual({ name: 'tables' });
    expect(parseHash('#tables-gyoho')).toEqual({ name: 'tables', id: 'gyoho' });
    expect(parseHash('#tables-kenri-shakuchi')).toEqual({ name: 'tables', id: 'kenri-shakuchi' });
    expect(toHash({ name: 'tables', id: 'kenri' })).toBe('#tables-kenri');
    expect(toHash({ name: 'tables' })).toBe('#tables');
  });
});

describe.each(qualificationIds())('実際の教材の整理の表（%s）', (id) => {
  const bundle = loadBundle(id);
  const units = Object.values(bundle.units) as UnitContent[];
  const course = buildCourse(bundle.curriculum as Curriculum, units, bundle.resources as ResourceCatalog);

  it('一覧に出る数は、教材の要点に付いている表の数と同じ（漏れも重なりも無い）', () => {
    const raw = units.flatMap((u) => u.lesson.points.filter((p) => p.figure?.type === 'table').map((p) => `${u.unitId}|${p.title}`));
    const listed = stageTables(course).flatMap((g) => g.units.flatMap((u) => u.tables.map((t) => `${u.unit.id}|${t.title}`)));
    expect([...listed].sort()).toEqual([...raw].sort());
    expect(tableCount(course)).toBe(raw.length);
  });

  it('一覧に出る表は、単元の要点に付いている表そのもの（要点の順）', () => {
    for (const u of units) {
      const own = u.lesson.points.flatMap((p) => (p.figure?.type === 'table' ? [p.figure] : []));
      const listed = unitTables(course, u.unitId).map((t) => t.figure);
      expect(listed.length, u.unitId).toBe(own.length);
      listed.forEach((f, i) => expect(f, u.unitId).toBe(own[i]));
    }
  });

  it('ステージの名前と単元の名前は重ならない（#tables-<名前> で、どちらを指すかが決まる）', () => {
    const stageIds = new Set(course.curriculum.stages.map((s) => s.id));
    expect(course.curriculum.units.filter((u) => stageIds.has(u.id)).map((u) => u.id)).toEqual([]);
  });

  it('ステージごとの数の合計が全体の数と合い、どのステージにも単元がある', () => {
    const groups = stageTables(course);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(tableCount(course));
    for (const g of groups) {
      expect(g.units.length).toBeGreaterThan(0);
      expect(g.count).toBe(g.units.reduce((n, u) => n + u.tables.length, 0));
      for (const u of g.units) expect(u.unit.stageId).toBe(g.stage.id);
    }
  });
});
