/**
 * コンテンツの検証。スキーマ（形）に加えて、参照の整合・数式の構文・図表の数値・
 * 問題構成の偏りなど、機械的に確かめられることをすべて確かめる。
 * 内容の正しさはここでは保証できない。content/AUTHORING.md の検証手順を参照。
 */
import katex from 'katex';
import type { z } from 'zod';
import { extractMath, RichTextError } from './richtext.ts';
import { cardDeckSchema, curriculumSchema, examGuideSchema, qualificationSchema, resourceCatalogSchema, unitContentSchema } from './schema.ts';
import type { CardDeck, ContentRules, Curriculum, Figure, QualificationGoal, QualificationManifest, ResourceCatalog, SingleFigure, Unit, UnitContent } from './types.ts';

export interface Issue {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

/**
 * 1 単元あたりに必要な問題数・カードの枚数の既定値。
 * 資格ごとに変えるときは qualification.json の rules に書く
 * （統計検定は、4級の単元だけ模試専用を 5 問にしている。模試 1 回分を初見でまかなうため）。
 */
export const DEFAULT_RULES: ContentRules = {
  practiceMin: 8,
  examMin: 4,
  supportPracticeMin: 6,
  cardMin: 6,
  cardMax: 24,
};

export function resolveRules(rules?: Partial<ContentRules>): ContentRules {
  return { ...DEFAULT_RULES, ...rules };
}

/** その級の単元に必要な模試専用問題の数 */
export function examMinFor(rules: ContentRules, grade: number): number {
  if (typeof rules.examMin === 'number') return rules.examMin;
  return rules.examMin[String(grade)] ?? (DEFAULT_RULES.examMin as number);
}

/** 検証のときに使う、資格ごとの決まり（省くと既定値を使い、級の照合はしない） */
export interface ValidateContext {
  rules?: ContentRules;
  /** 使える級と、その名前（qualification.json の goals） */
  goals?: QualificationGoal[];
}

/** メッセージに出す級の名前（goals に無ければ数字のまま） */
function gradeName(goals: QualificationGoal[] | undefined, grade: number): string {
  return goals?.find((g) => g.grade === grade)?.label ?? `grade ${grade}`;
}

function zodIssues(where: string, error: z.ZodError): Issue[] {
  return error.issues.map((i) => ({
    level: 'error' as const,
    where: `${where}${i.path.length ? ` › ${i.path.join('.')}` : ''}`,
    message: i.message,
  }));
}

function checkTex(tex: string, display: boolean): string | null {
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: display, strict: 'error' });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export function checkRich(where: string, value: string | undefined, issues: Issue[]) {
  if (!value) return;
  try {
    for (const m of extractMath(value)) {
      const err = checkTex(m.tex, m.display);
      if (err) issues.push({ level: 'error', where, message: `数式エラー: ${err}（${m.tex}）` });
    }
  } catch (e) {
    if (e instanceof RichTextError) issues.push({ level: 'error', where, message: e.message });
    else throw e;
  }
  if (/\\\(|\\\[/.test(value)) issues.push({ level: 'error', where, message: '数式は \\( \\) ではなく $...$ で書いてください' });
}

const approx = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

function checkSingleFigure(where: string, f: SingleFigure, issues: Issue[]) {
  const err = (message: string) => issues.push({ level: 'error', where, message });
  switch (f.type) {
    case 'table':
      for (const [i, row] of f.rows.entries()) {
        if (row.length !== f.columns.length) err(`表の ${i + 1} 行目の列数（${row.length}）が見出し（${f.columns.length}）と一致しません`);
        row.forEach((c) => typeof c === 'string' && checkRich(where, c, issues));
      }
      f.columns.forEach((c) => checkRich(where, c, issues));
      break;
    case 'bar':
      for (const s of f.series) {
        if (s.values.length !== f.categories.length) err(`棒グラフの系列「${s.name ?? ''}」の値の数が項目数と一致しません`);
        if (s.values.some((v) => v < 0)) err('棒グラフに負の値は使えません');
      }
      if (f.series.length > 1 && f.series.some((s) => !s.name)) err('系列が複数ある棒グラフには系列名（name）が必要です');
      break;
    case 'band':
      for (const s of f.segments) {
        if (!s.name) err('帯グラフの区分には name が必要です');
        if (s.values.length !== f.rows.length) err(`帯グラフの区分「${s.name ?? ''}」の値の数が行数と一致しません`);
      }
      f.rows.forEach((r, i) => {
        const sum = f.segments.reduce((a, s) => a + (s.values[i] ?? 0), 0);
        if (Math.abs(sum - 100) > 0.11) err(`帯グラフ「${r}」の合計が 100 になりません（${sum}）`);
      });
      break;
    case 'line':
      for (const s of f.series) {
        if (s.values.length !== f.x.length) err(`折れ線グラフの系列「${s.name ?? ''}」の値の数が横軸の数と一致しません`);
      }
      if (f.series.length > 1 && f.series.some((s) => !s.name)) err('系列が複数ある折れ線グラフには系列名（name）が必要です');
      break;
    case 'histogram': {
      if (f.edges.length !== f.counts.length + 1) err('ヒストグラムの edges の長さは counts の長さ + 1 にしてください');
      const w = (f.edges[1] ?? 0) - (f.edges[0] ?? 0);
      for (let i = 1; i < f.edges.length; i++) {
        const d = f.edges[i]! - f.edges[i - 1]!;
        if (d <= 0) err('ヒストグラムの edges は昇順にしてください');
        else if (!approx(d, w)) err('ヒストグラムの階級幅は等間隔にしてください');
      }
      if (f.relative && !approx(f.counts.reduce((a, b) => a + b, 0), 1, 1e-3)) err('相対度数の合計が 1 になりません');
      break;
    }
    case 'boxplot':
      for (const b of f.boxes) {
        if (!(b.min <= b.q1 && b.q1 <= b.median && b.median <= b.q3 && b.q3 <= b.max)) {
          err(`箱ひげ図「${b.label}」は min ≤ q1 ≤ median ≤ q3 ≤ max を満たしません`);
        }
        for (const o of b.outliers ?? []) {
          if (o >= b.min && o <= b.max) err(`箱ひげ図「${b.label}」の外れ値 ${o} がひげの内側にあります`);
        }
      }
      if (f.boxes.length > 1 && f.boxes.some((b) => !b.label)) err('箱が複数ある箱ひげ図には label が必要です');
      break;
    case 'dotplot':
      break;
    case 'stemleaf':
      break;
    case 'normal':
      for (const s of f.shade ?? []) {
        if (s.from !== undefined && s.to !== undefined && s.from >= s.to) err('正規分布の塗り区間は from < to にしてください');
      }
      break;
    case 'pie':
    case 'scatter':
      break;
  }
}

export function checkFigure(where: string, f: Figure | undefined, issues: Issue[]) {
  if (!f) return;
  if (f.type === 'panels') f.panels.forEach((p) => checkSingleFigure(`${where} › ${p.label}`, p.figure, issues));
  else checkSingleFigure(where, f, issues);
}

/* ---------- 資格の設定 ---------- */

/** qualification.json を検査する。dirId を渡すと、フォルダ名と id が合っているかも確かめる */
export function validateQualification(raw: unknown, dirId?: string): { manifest: QualificationManifest | null; issues: Issue[] } {
  const parsed = qualificationSchema.safeParse(raw);
  if (!parsed.success) return { manifest: null, issues: zodIssues('qualification.json', parsed.error) };
  const m = parsed.data as QualificationManifest;
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where: `qualification.json › ${where}`, message });
  if (dirId !== undefined && m.id !== dirId) err('id', `フォルダ名（${dirId}）と id（${m.id}）が一致しません`);
  const grades = m.goals.map((g) => g.grade);
  if (new Set(grades).size !== grades.length) err('goals', '同じ grade の目標が複数あります');
  if (new Set(m.goals.map((g) => g.label)).size !== m.goals.length) err('goals', '同じ label の目標が複数あります');
  if (!grades.includes(m.defaultGoal)) err('defaultGoal', `goals に無い grade です: ${m.defaultGoal}`);
  const rules = resolveRules(m.rules);
  if (rules.cardMin > rules.cardMax) err('rules', `cardMin（${rules.cardMin}）が cardMax（${rules.cardMax}）を超えています`);
  if (typeof rules.examMin !== 'number') {
    for (const g of Object.keys(rules.examMin)) {
      if (!grades.includes(Number(g))) err('rules.examMin', `goals に無い grade です: ${g}`);
    }
  }
  return { manifest: m, issues };
}

/* ---------- カリキュラム ---------- */

export function validateCurriculum(raw: unknown, ctx: ValidateContext = {}): { curriculum: Curriculum | null; issues: Issue[] } {
  const parsed = curriculumSchema.safeParse(raw);
  if (!parsed.success) return { curriculum: null, issues: zodIssues('curriculum.json', parsed.error) };
  const c = parsed.data as Curriculum;
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where: `curriculum.json › ${where}`, message });
  const name = (grade: number) => gradeName(ctx.goals, grade);
  const declared = (grade: number) => !ctx.goals || ctx.goals.some((g) => g.grade === grade);
  const undeclared = (grade: number) => `qualification.json の goals に無い grade です: ${grade}`;

  const stageIds = new Set(c.stages.map((s) => s.id));
  const domainSet = new Set(c.domains.map((d) => d.id));
  if (domainSet.size !== c.domains.length) err('domains', '分野 id が重複しています');
  const stageOrder = new Map(c.stages.map((s, i) => [s.id, i]));
  /** 補習の単元（support: true のステージの単元）かどうか */
  const isSupport = (u: Unit) => c.stages.find((s) => s.id === u.stageId)?.support === true;
  for (const s of c.stages) {
    if (!declared(s.grade)) err(s.id, undeclared(s.grade));
  }
  const seen = new Map<string, number>();
  let lastStage = -1;
  c.units.forEach((u, index) => {
    if (seen.has(u.id)) err(u.id, '単元 id が重複しています');
    if (!stageIds.has(u.stageId)) err(u.id, `存在しないステージ: ${u.stageId}`);
    if (!domainSet.has(u.domain)) err(u.id, `domains に無い分野: ${u.domain}`);
    if (!declared(u.grade)) err(u.id, undeclared(u.grade));
    const so = stageOrder.get(u.stageId) ?? -1;
    if (so < lastStage) err(u.id, '単元はステージの順に並べてください');
    lastStage = Math.max(lastStage, so);
    u.goals.forEach((g, gi) => checkRich(`curriculum.json › ${u.id}.goals[${gi}]`, g, issues));
    for (const r of u.refreshers ?? []) {
      const ri = seen.get(r);
      if (ri === undefined || !isSupport(c.units[ri]!)) err(u.id, `refreshers には、先に定義された補習単元（support: true のステージの単元）を指定してください: ${r}`);
    }
    for (const p of u.prerequisites) {
      const pi = seen.get(p);
      if (pi === undefined) err(u.id, `前提単元 ${p} が、この単元より前に定義されていません（並び順が学習順になります）`);
      else if (isSupport(c.units[pi]!)) err(u.id, `補習単元 ${p} は prerequisites ではなく refreshers に書いてください`);
      else if (c.units[pi]!.grade < u.grade) err(u.id, `${name(u.grade)}の単元が${name(c.units[pi]!.grade)}の単元 ${p} を前提にしています`);
    }
    seen.set(u.id, index);
  });
  const mockGrades = new Set<number>();
  for (const m of c.mocks) {
    const where = `mocks(${name(m.grade)})`;
    if (!declared(m.grade)) err(where, undeclared(m.grade));
    if (mockGrades.has(m.grade)) err(where, '同じ grade の模試が複数あります');
    mockGrades.add(m.grade);
    for (const d of Object.keys(m.domains)) {
      if (!domainSet.has(d)) err(where, `domains に無い分野: ${d}`);
    }
    const sum = Object.values(m.domains).reduce((a, b) => a + b, 0);
    if (sum !== m.questions) err(where, `分野別の出題数の合計（${sum}）が questions（${m.questions}）と一致しません`);
    if (m.passRange && !(m.passRange.min <= m.passRange.max && m.passRange.max <= m.questions)) {
      err(where, `passRange は min ≤ max ≤ questions（${m.questions}）にしてください`);
    }
  }
  return { curriculum: c, issues };
}

/* ---------- 単元コンテンツ ---------- */

export function validateUnitContent(
  fileUnitId: string,
  raw: unknown,
  curriculum: Curriculum,
  ctx: ValidateContext = {},
): { content: UnitContent | null; issues: Issue[] } {
  const rules = ctx.rules ?? DEFAULT_RULES;
  const name = (grade: number) => gradeName(ctx.goals, grade);
  const file = `units/${fileUnitId}.json`;
  const parsed = unitContentSchema.safeParse(raw);
  if (!parsed.success) return { content: null, issues: zodIssues(file, parsed.error) };
  const content = parsed.data as UnitContent;
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where: `${file} › ${where}`, message });
  const warn = (where: string, message: string) => issues.push({ level: 'warning', where: `${file} › ${where}`, message });

  const unit = curriculum.units.find((u) => u.id === fileUnitId);
  if (!unit) {
    err('unitId', `curriculum.json に無い単元です: ${fileUnitId}`);
    return { content, issues };
  }
  if (content.unitId !== fileUnitId) err('unitId', `ファイル名（${fileUnitId}）と unitId（${content.unitId}）が一致しません`);
  /** 補習の単元（support: true のステージの単元）。模試には出さない */
  const support = curriculum.stages.find((s) => s.id === unit.stageId)?.support === true;

  // 要点
  const L = content.lesson;
  checkRich(`${file} › lesson.intro`, L.intro, issues);
  L.points.forEach((p, i) => {
    checkRich(`${file} › lesson.points[${i}]`, `${p.title}\n${p.body}`, issues);
    checkFigure(`${file} › lesson.points[${i}].figure`, p.figure, issues);
  });
  (L.formulas ?? []).forEach((f, i) => {
    const e = checkTex(f.tex, true);
    if (e) err(`lesson.formulas[${i}]`, `数式エラー: ${e}（tex には $ を付けずに書きます）`);
    checkRich(`${file} › lesson.formulas[${i}].note`, f.note, issues);
  });
  checkRich(`${file} › lesson.example.problem`, L.example.problem, issues);
  checkFigure(`${file} › lesson.example.figure`, L.example.figure, issues);
  L.example.steps.forEach((s, i) => checkRich(`${file} › lesson.example.steps[${i}]`, s, issues));
  checkRich(`${file} › lesson.example.answer`, L.example.answer, issues);
  L.pitfalls.forEach((s, i) => checkRich(`${file} › lesson.pitfalls[${i}]`, s, issues));
  L.examTips.forEach((s, i) => checkRich(`${file} › lesson.examTips[${i}]`, s, issues));

  // 問題
  const ids = new Set<string>();
  const stems = new Set<string>();
  const positions: number[] = [];
  content.questions.forEach((q, i) => {
    const w = q.id || `questions[${i}]`;
    const expected = `${fileUnitId}-q${String(i + 1).padStart(2, '0')}`;
    if (q.id !== expected) err(w, `id は並び順に ${expected} としてください`);
    if (ids.has(q.id)) err(w, 'id が重複しています');
    ids.add(q.id);
    if (q.answer >= q.choices.length) err(w, `answer（${q.answer}）が選択肢の範囲外です`);
    if (new Set(q.choices.map((c) => c.trim())).size !== q.choices.length) err(w, '同じ選択肢が複数あります');
    if (ctx.goals && !ctx.goals.some((g) => g.grade === q.grade)) err(w, `qualification.json の goals に無い grade です: ${q.grade}`);
    else if (q.grade > unit.grade) err(w, `${name(unit.grade)}の単元に ${name(q.grade)}の問題は置けません（grade は数字が小さいほど上の級）`);
    // 模試専用の問題は、その単元の級の模試で使えるようにする（上の級だけの問題にすると、単元の級の模試で数が足りなくなる）
    else if (q.pool === 'exam' && q.grade !== unit.grade) err(w, `${name(unit.grade)}の単元の模試用問題は grade: ${unit.grade} にしてください`);
    if (support && q.pool === 'exam') err(w, '補習単元に模試用問題は置けません');
    const key = `${q.stem}|${JSON.stringify(q.figure ?? null)}`;
    if (stems.has(key)) err(w, '同じ問題文・同じ図の問題があります');
    stems.add(key);
    checkRich(`${file} › ${w}.stem`, q.stem, issues);
    q.choices.forEach((c, j) => checkRich(`${file} › ${w}.choices[${j}]`, c, issues));
    checkRich(`${file} › ${w}.explanation`, q.explanation, issues);
    if (q.choiceNotes.length !== q.choices.length) err(w, 'choiceNotes は choices と同じ数だけ書いてください');
    if (q.choiceBasis && q.choiceBasis.length !== q.choices.length) err(w, 'choiceBasis は choices と同じ数だけ書いてください');
    if (q.statementSkip) {
      if (q.statementSkip.some((n) => n >= q.choices.length)) err(w, `statementSkip に選択肢の範囲外の添字があります: ${q.statementSkip.join(', ')}`);
      if (new Set(q.statementSkip).size !== q.statementSkip.length) err(w, 'statementSkip に同じ添字が複数あります');
      if (q.statementSkip.length >= q.choices.length) err(w, 'statementSkip で、すべての選択肢を外すことはできません');
    }
    q.choiceNotes.forEach((c, j) => checkRich(`${file} › ${w}.choiceNotes[${j}]`, c, issues));
    checkFigure(`${file} › ${w}.figure`, q.figure, issues);
    if (/上記|以上のすべて|いずれでもない|どれでもない/.test(q.choices.join(''))) {
      warn(w, '「上記すべて」「どれでもない」型の選択肢は避けてください');
    }
    positions.push(q.answer);
  });

  const practice = content.questions.filter((q) => q.pool === 'practice');
  const exam = content.questions.filter((q) => q.pool === 'exam');
  if (support) {
    if (practice.length < rules.supportPracticeMin) err('questions', `practice の問題が ${rules.supportPracticeMin} 問以上必要です（現在 ${practice.length}）`);
  } else {
    const examMin = examMinFor(rules, unit.grade);
    if (practice.length < rules.practiceMin) err('questions', `practice の問題が ${rules.practiceMin} 問以上必要です（現在 ${practice.length}）`);
    if (exam.length < examMin) err('questions', `exam（模試専用）の問題が ${examMin} 問以上必要です（現在 ${exam.length}）`);
    if (exam.some((q) => q.difficulty === 1) && exam.every((q) => q.difficulty === 1)) warn('questions', '模試専用の問題がすべて difficulty 1 です');
  }
  if (!practice.some((q) => q.difficulty === 1)) err('questions', 'practice に difficulty 1（基礎の確認）が 1 問以上必要です');
  if (practice.filter((q) => q.difficulty >= 2).length < 3) err('questions', 'practice に difficulty 2 以上が 3 問以上必要です');
  if (positions.length >= 8) {
    const counts = new Map<number, number>();
    positions.forEach((p) => counts.set(p, (counts.get(p) ?? 0) + 1));
    const max = Math.max(...counts.values());
    if (max / positions.length > 0.4) err('questions', `正答の位置が偏っています（同じ位置が ${max}/${positions.length} 問）。位置を散らしてください`);
    if (counts.size < 3) err('questions', '正答の位置が 2 種類以下です');
  }
  return { content, issues };
}

/* ---------- 暗記カード ---------- */

export function validateCardDeck(fileUnitId: string, raw: unknown, curriculum: Curriculum, ctx: ValidateContext = {}): { deck: CardDeck | null; issues: Issue[] } {
  const rules = ctx.rules ?? DEFAULT_RULES;
  const file = `cards/${fileUnitId}.json`;
  const parsed = cardDeckSchema.safeParse(raw);
  if (!parsed.success) return { deck: null, issues: zodIssues(file, parsed.error) };
  const deck = parsed.data as CardDeck;
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where: `${file} › ${where}`, message });
  if (!curriculum.units.some((u) => u.id === fileUnitId)) err('unitId', `curriculum.json に無い単元です: ${fileUnitId}`);
  if (deck.unitId !== fileUnitId) err('unitId', `ファイル名（${fileUnitId}）と unitId（${deck.unitId}）が一致しません`);
  if (deck.cards.length < rules.cardMin) err('cards', `カードは ${rules.cardMin} 枚以上にしてください（現在 ${deck.cards.length}）`);
  if (deck.cards.length > rules.cardMax) err('cards', `カードは ${rules.cardMax} 枚以下にしてください（現在 ${deck.cards.length}）`);
  const fronts = new Set<string>();
  deck.cards.forEach((c, i) => {
    const w = c.id || `cards[${i}]`;
    const expected = `${fileUnitId}-c${String(i + 1).padStart(2, '0')}`;
    if (c.id !== expected) err(w, `id は並び順に ${expected} としてください`);
    if (fronts.has(c.front)) err(w, '同じ表のカードがあります');
    fronts.add(c.front);
    checkRich(`${file} › ${w}.front`, c.front, issues);
    checkRich(`${file} › ${w}.back`, c.back, issues);
    if (c.front.includes('$') && !c.sayFront) err(w, '表に数式があるときは sayFront（読み上げ用の文）が必要です');
    if (c.back.includes('$') && !c.sayBack) err(w, '裏に数式があるときは sayBack（読み上げ用の文）が必要です');
    for (const [k, v] of [['sayFront', c.sayFront], ['sayBack', c.sayBack]] as const) {
      if (v && /[$\\{}^_]/.test(v)) err(w, `${k} には数式の記号を使わず、読み上げる言葉で書いてください`);
    }
  });
  return { deck, issues };
}

/* ---------- 外部教材 ---------- */

export function validateResources(
  raw: unknown,
  curriculum: Curriculum,
  opts: { requirePrimary: boolean; skipUnits?: ReadonlySet<string> },
): { catalog: ResourceCatalog | null; issues: Issue[] } {
  const parsed = resourceCatalogSchema.safeParse(raw);
  if (!parsed.success) return { catalog: null, issues: zodIssues('resources.json', parsed.error) };
  const catalog = parsed.data as ResourceCatalog;
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where: `resources.json › ${where}`, message });

  const providers = new Set<string>();
  for (const p of catalog.providers) {
    if (providers.has(p.id)) err(p.id, '提供元 id が重複しています');
    providers.add(p.id);
  }
  const unitIds = new Set(curriculum.units.map((u) => u.id));
  const linkIds = new Set<string>();
  const urlsByUnit = new Set<string>();
  const primary = new Map<string, number>();
  for (const l of catalog.links) {
    if (linkIds.has(l.id)) err(l.id, 'リンク id が重複しています');
    linkIds.add(l.id);
    if (!providers.has(l.providerId)) err(l.id, `存在しない提供元: ${l.providerId}`);
    for (const u of l.unitIds) {
      if (!unitIds.has(u)) err(l.id, `存在しない単元: ${u}`);
      const key = `${u}|${l.url}`;
      if (urlsByUnit.has(key)) err(l.id, `単元 ${u} に同じ URL が重複しています`);
      urlsByUnit.add(key);
      if (l.role === 'primary') primary.set(u, (primary.get(u) ?? 0) + 1);
    }
  }
  for (const u of curriculum.units) {
    const n = primary.get(u.id) ?? 0;
    // 補習の単元は、当サイトの要点と確認テストだけで完結する（外部教材は補助）
    const support = curriculum.stages.find((s) => s.id === u.stageId)?.support === true;
    if (n === 0 && !support && !opts.skipUnits?.has(u.id)) {
      issues.push({
        level: opts.requirePrimary ? 'error' : 'warning',
        where: `resources.json › ${u.id}`,
        message: 'この単元に主教材（role: primary）のリンクがありません',
      });
    }
  }
  return { catalog, issues };
}

/* ---------- 受験ガイド ---------- */

/** exam-guide.json の形を確かめる（受験ガイドのページは、この内容をそのまま並べて出す） */
export function validateExamGuide(raw: unknown): Issue[] {
  const parsed = examGuideSchema.safeParse(raw);
  return parsed.success ? [] : zodIssues('exam-guide.json', parsed.error);
}

/* ---------- 全体 ---------- */

export interface ContentBundle {
  /** 資格の id（content/<id>/ のフォルダ名） */
  id?: string;
  /** 資格の設定（qualification.json）。あれば、教材の量の決まりと使える級をここから取る */
  qualification?: unknown;
  curriculum: unknown;
  resources: unknown;
  /** 単元 id（ファイル名）→ JSON */
  units: Record<string, unknown>;
  /** 単元 id（ファイル名）→ 暗記カードの JSON */
  cards?: Record<string, unknown>;
  /** 受験ガイド（exam-guide.json）。あれば形を確かめる */
  examGuide?: unknown;
}

/**
 * 教材を作っている途中の資格か（qualification.json の status が draft か hidden）。
 * 途中の資格では、教材の無い単元があってもエラーにしない（そろったら status を ready にして、欠けを検査する）。
 */
export function inPreparation(qualification: unknown): boolean {
  const status = (qualification as { status?: unknown } | null | undefined)?.status;
  return status === 'draft' || status === 'hidden';
}

/**
 * 資格 1 つ分の教材を検査する。
 *
 * allowMissing: 未作成の単元・主教材のリンクを警告にとどめ、模試の問題数が足りるかは見ない。
 *   省くと、資格の status で決まる（draft・hidden なら true、ready なら false）。
 *   status で true になったときは、教材の無い単元は当たり前なので、その単元については何も言わない
 *   （教材のある単元は、ready の資格と同じに検査する）。
 */
export function validateAll(bundle: ContentBundle, opts: { allowMissing?: boolean; only?: string[] } = {}): Issue[] {
  const all: Issue[] = [];
  const ctx: ValidateContext = {};
  if (bundle.qualification !== undefined) {
    const q = validateQualification(bundle.qualification, bundle.id);
    all.push(...q.issues);
    if (q.manifest) {
      ctx.rules = resolveRules(q.manifest.rules);
      ctx.goals = q.manifest.goals;
    }
  }
  const preparing = inPreparation(bundle.qualification);
  const allowMissing = opts.allowMissing ?? preparing;
  /** 教材の無い単元について、何も言わない（作成中・公開前の資格で、呼び出し側が allowMissing を指定していないとき） */
  const quiet = preparing && opts.allowMissing === undefined;
  const { curriculum, issues } = validateCurriculum(bundle.curriculum, ctx);
  all.push(...issues);
  if (!curriculum) return all;
  const loaded = new Map<string, UnitContent>();
  for (const [id, raw] of Object.entries(bundle.units)) {
    if (opts.only && !opts.only.includes(id)) continue;
    const r = validateUnitContent(id, raw, curriculum, ctx);
    all.push(...r.issues);
    if (r.content) loaded.set(id, r.content);
  }
  for (const [id, raw] of Object.entries(bundle.cards ?? {})) {
    if (opts.only && !opts.only.includes(id)) continue;
    all.push(...validateCardDeck(id, raw, curriculum, ctx).issues);
  }
  if (opts.only) return all;
  /** 教材がまだ無く、そのことを問わない単元 */
  const pending = new Set(quiet ? curriculum.units.filter((u) => !(u.id in bundle.units)).map((u) => u.id) : []);
  for (const u of curriculum.units) {
    // 単元より先にカードだけ作ることもあるので、カードの無い単元を挙げるのは、教材のある単元だけにする
    if (pending.has(u.id)) continue;
    if (!(u.id in (bundle.cards ?? {}))) all.push({ level: 'warning', where: `cards/${u.id}.json`, message: '暗記カードがありません' });
  }

  for (const u of curriculum.units) {
    if (!(u.id in bundle.units) && !pending.has(u.id)) {
      all.push({ level: allowMissing ? 'warning' : 'error', where: `units/${u.id}.json`, message: '単元コンテンツがありません' });
    }
  }
  all.push(...validateResources(bundle.resources, curriculum, { requirePrimary: !allowMissing, skipUnits: pending }).issues);
  if (bundle.examGuide !== undefined) all.push(...validateExamGuide(bundle.examGuide));

  // 模試の配分を、模試専用問題だけでまかなえるか
  if (!allowMissing) {
    for (const m of curriculum.mocks) {
      for (const [domain, need] of Object.entries(m.domains)) {
        const have = curriculum.units
          .filter((u) => u.domain === domain && u.grade >= m.grade)
          .flatMap((u) => loaded.get(u.id)?.questions ?? [])
          .filter((q) => q.pool === 'exam' && q.grade >= m.grade).length;
        if (have < need) {
          all.push({
            level: 'error',
            where: `curriculum.json › mocks(${gradeName(ctx.goals, m.grade)}) › ${domain}`,
            message: `模試専用問題が足りません（必要 ${need} / 現在 ${have}）`,
          });
        }
      }
    }
  }
  return all;
}

/**
 * 単元 id が資格をまたいで重なっていないかを確かめる
 * （画面の URL も、検証用のコマンドも、単元 id だけで単元を指すため）。
 */
export function validateUniqueUnitIds(curricula: { id: string; curriculum: unknown }[]): Issue[] {
  const issues: Issue[] = [];
  const owner = new Map<string, string>();
  for (const { id, curriculum } of curricula) {
    const parsed = curriculumSchema.safeParse(curriculum);
    if (!parsed.success) continue;
    for (const u of parsed.data.units) {
      const other = owner.get(u.id);
      if (other !== undefined && other !== id) {
        issues.push({ level: 'error', where: `${id}/curriculum.json › ${u.id}`, message: `単元 id がほかの資格（${other}）と重複しています` });
      } else {
        owner.set(u.id, id);
      }
    }
  }
  return issues;
}
