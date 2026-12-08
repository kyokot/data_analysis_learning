/**
 * 公式の出題範囲表（content/<資格>/scope.json。無い資格もある）と、当サイトの教材の対応を調べる。
 * 各用語について、対応する単元の「到達目標」「要点」「問題」「類題」の中で扱っているかを数える。
 */
import type { Grade, Question } from './types.ts';
import type { Course } from '../engine/model.ts';
import { makeQuestion } from '../generators/types.ts';

export interface ScopeTerm {
  label: string;
  /** すべてが見つかれば、その用語を扱っているとみなす正規表現 */
  patterns: string[];
  /** true なら、部分（patterns の各要素）ごとに別の問題で扱っていればよい（例:「母平均・母比率の区間推定」） */
  each?: boolean;
}

export interface ScopeRow {
  major: string;
  minor: string;
  units: string[];
  terms: ScopeTerm[];
}

export interface ScopeGrade {
  grade: Grade;
  title: string;
  version: string;
  pdf: string;
  page: string;
  rows: ScopeRow[];
}

export interface ScopeData {
  /** 作成者向けの覚え書き（画面には出さない） */
  note: string;
  checkedOn: string;
  /** ページの冒頭の説明（このあとに「（◯◯に公式サイトで確認）。」と leadNote を続けて出す） */
  lead: string;
  leadNote: string;
  /** ページの末尾に出す、出題範囲表の出どころと、対応づけが当サイトによるものであることの説明 */
  source: string;
  grades: ScopeGrade[];
}

export interface TermCoverage {
  label: string;
  /** 到達目標に出てくるか */
  goals: boolean;
  /** 要点カードで説明しているか */
  lesson: boolean;
  /** 練習用の問題のうち、この用語を扱う問題数 */
  practice: number;
  /** 模試専用の問題のうち、この用語を扱う問題数 */
  exam: number;
  /** この用語を扱う類題ジェネレーターの数 */
  generators: number;
}

function lessonText(course: Course, unitId: string): string {
  const c = course.content.get(unitId);
  if (!c) return '';
  const L = c.lesson;
  return [
    L.intro,
    ...L.points.flatMap((p) => [p.title, p.body]),
    ...(L.formulas ?? []).flatMap((f) => [f.name, f.note ?? '']),
    L.example.problem,
    ...L.example.steps,
    L.example.answer,
    ...L.pitfalls,
    ...L.examTips,
  ].join('\n');
}

function questionText(q: Question): string {
  const fig = q.figure ? JSON.stringify(q.figure) : '';
  return [q.skill, q.stem, fig, ...q.choices, q.explanation, ...q.choiceNotes].join('\n');
}

const sampleCache = new Map<string, string>();

/** 類題の見本の控えを捨てる。控えはジェネレーター id だけで引くので、教材（資格）を切り替えるときに呼ぶ */
export function clearSampleCache(): void {
  sampleCache.clear();
}

function generatorText(course: Course, genId: string): string {
  let t = sampleCache.get(genId);
  if (t === undefined) {
    const g = course.generators.get(genId);
    t = g ? [1, 2, 3].map((s) => questionText(makeQuestion(g, s))).join('\n') : '';
    sampleCache.set(genId, t);
  }
  return t;
}

function matchesAll(text: string, patterns: RegExp[]): boolean {
  return patterns.every((p) => p.test(text));
}

function countFor(course: Course, row: ScopeRow, res: RegExp[]): { goals: boolean; lesson: boolean; practice: number; exam: number; generators: number } {
  const units = row.units.filter((u) => course.units.has(u));
  const goals = units.some((u) => matchesAll(course.units.get(u)!.goals.join('\n'), res));
  const lesson = units.some((u) => matchesAll(lessonText(course, u), res));
  let practice = 0;
  let exam = 0;
  let generators = 0;
  for (const u of units) {
    for (const q of course.content.get(u)?.questions ?? []) {
      if (!matchesAll(questionText(q), res)) continue;
      if (q.pool === 'exam') exam++;
      else practice++;
    }
    for (const g of course.generatorsByUnit.get(u) ?? []) {
      if (matchesAll(generatorText(course, g.id), res)) generators++;
    }
  }
  return { goals, lesson, practice, exam, generators };
}

export function termCoverage(course: Course, row: ScopeRow, term: ScopeTerm): TermCoverage {
  const res = term.patterns.map((p) => new RegExp(p));
  if (!term.each) return { label: term.label, ...countFor(course, row, res) };
  // 部分ごとに数え、いちばん少ない部分の数をその用語の数とする
  const parts = res.map((r) => countFor(course, row, [r]));
  return {
    label: term.label,
    goals: parts.every((p) => p.goals),
    lesson: parts.every((p) => p.lesson),
    practice: Math.min(...parts.map((p) => p.practice)),
    exam: Math.min(...parts.map((p) => p.exam)),
    generators: Math.min(...parts.map((p) => p.generators)),
  };
}

/** 扱いの度合い: none = どこにも出てこない / mention = 目標・要点だけ / practiced = 問題で練習できる */
export function coverageLevel(c: TermCoverage): 'none' | 'mention' | 'practiced' {
  if (c.practice + c.exam + c.generators > 0) return 'practiced';
  if (c.lesson || c.goals) return 'mention';
  return 'none';
}
