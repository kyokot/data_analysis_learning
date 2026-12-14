/**
 * 整理の表の一覧。各単元の要点（lesson.points）に付けている表を、ステージ（分野）ごとに集める。
 * 新しい内容は作らない。単元のページに出ているものを、並べ直すだけ。
 * 集めるのは表（type: 'table'）だけ。要点にグラフなどを付けても、この一覧には入れない。
 */
import type { Stage, TableFigure, Unit } from '../content/types.ts';
import type { Course } from './model.ts';

/** 要点 1 つに付いている表。title は、その要点の見出し */
export interface PointTable {
  title: string;
  figure: TableFigure;
}

export interface UnitTables {
  unit: Unit;
  tables: PointTable[];
}

export interface StageTables {
  stage: Stage;
  units: UnitTables[];
  /** このステージの表の数 */
  count: number;
}

/** 単元の要点に付いている表（要点の順）。教材の無い単元では空 */
export function unitTables(course: Course, unitId: string): PointTable[] {
  const content = course.content.get(unitId);
  if (!content) return [];
  return content.lesson.points.flatMap((p) => (p.figure?.type === 'table' ? [{ title: p.title, figure: p.figure }] : []));
}

/** ステージごとの表（ステージの順・単元の順）。表の無い単元と、表が 1 つも無いステージは入れない */
export function stageTables(course: Course): StageTables[] {
  return course.curriculum.stages.flatMap((stage) => {
    const units = course.curriculum.units
      .filter((u) => u.stageId === stage.id)
      .map((unit) => ({ unit, tables: unitTables(course, unit.id) }))
      .filter((u) => u.tables.length > 0);
    return units.length > 0 ? [{ stage, units, count: units.reduce((n, u) => n + u.tables.length, 0) }] : [];
  });
}

/** 教材全体の表の数。0 なら、一覧の入口を出さない */
export function tableCount(course: Course): number {
  return stageTables(course).reduce((n, s) => n + s.count, 0);
}

/**
 * 一覧で開く場所。id は、ステージか単元（単元のページから来たときは単元。その単元のあるステージを開き、その単元まで動かす）。
 * どちらでもなければ、最初のステージ。表が 1 つも無い教材では group が無い。
 */
export function locateTables(groups: StageTables[], id: string | undefined): { group: StageTables | undefined; unitId?: string } {
  const byStage = groups.find((g) => g.stage.id === id);
  if (byStage) return { group: byStage };
  const byUnit = groups.find((g) => g.units.some((u) => u.unit.id === id));
  if (byUnit) return { group: byUnit, unitId: id };
  return { group: groups[0] };
}
