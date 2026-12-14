/**
 * 一問一答（○×）。4 択の問題の選択肢を 1 つずつ取り出し、「正しいか、誤りか」で答える練習。
 *
 * 新しい問題は作らない。使うのは、問題文が「**正しい**ものはどれか。」か「**誤っている**ものはどれか。」で、
 * 選択肢がどれも 1 つの文（「。」で終わる）になっている問題だけ。その形なら、選択肢の正誤は正答から決まる
 * （「正しいものはどれか」なら正答だけが正しく、「誤っているものはどれか」なら正答だけが誤り）。
 * 「最も**適当**なものはどれか。」「最も**不適当**なものはどれか。」（土地・建物の問題の問い方）も、同じに扱う
 * （適当 = 正しい、不適当 = 誤り）。
 * 個数を問う問題・組合せの問題・数や語句を選ぶ問題は、この形にならないので使わない。
 *
 * 模試専用の問題（pool: exam）は、初見の実力を測るために取り置くので、ここでも使わない。
 *
 * 4 択ではほかの選択肢と比べて誤りと分かるが、1 つだけ読むと字面では正しいとも読める記述
 * （正しい決まりよりゆるい数字を書いた誤りの選択肢など）は、問題の statementSkip に添字を書いて外す。
 */
import type { Question } from '../content/types.ts';
import type { Course } from './model.ts';
import { shuffle, type Rng } from './rng.ts';

/** 問いの向き: 'correct' = 正しいものを選ぶ問題、'incorrect' = 誤っているものを選ぶ問題 */
export type Polarity = 'correct' | 'incorrect';

export interface Statement {
  /** 記述の id（問題 id + '#' + 選択肢の添字） */
  key: string;
  unitId: string;
  question: Question;
  /** 選択肢の添字（0 始まり） */
  index: number;
  /** この記述が正しいか */
  truth: boolean;
}

/** 問いの部分（「**正しい**ものはどれか。」「最も**不適当**なものはどれか。」） */
const ASK = '(?:最も)?\\*\\*(正しい|誤っている|適当|不適当)\\*\\*な?ものはどれか。';
const POLAR = new RegExp(ASK, 'g');
/** 個数・組合せを問う問題は、選択肢が記述そのものではない */
const NOT_STATEMENTS = /いくつ|組合せ|組み合わせ/;

/** 一問一答に使える問題なら、問いの向きを返す。使えなければ null */
export function statementPolarity(q: Question): Polarity | null {
  const found = [...q.stem.matchAll(POLAR)];
  if (found.length !== 1) return null;
  if (NOT_STATEMENTS.test(q.stem)) return null;
  if (q.choices.length < 2 || q.choiceNotes.length !== q.choices.length) return null;
  if (!q.choices.every((c) => c.trimEnd().endsWith('。'))) return null;
  const word = found[0]![1];
  return word === '正しい' || word === '適当' ? 'correct' : 'incorrect';
}

/** 1 つの問題から作れる記述（使えない問題なら空） */
export function questionStatements(q: Question, unitId: string): Statement[] {
  const polarity = statementPolarity(q);
  if (!polarity) return [];
  const skip = new Set(q.statementSkip ?? []);
  return q.choices
    .map((_, index) => ({
      key: `${q.id}#${index}`,
      unitId,
      question: q,
      index,
      truth: polarity === 'correct' ? index === q.answer : index !== q.answer,
    }))
    .filter((s) => !skip.has(s.index));
}

/** 単元の一問一答に使える問題（練習用の問題のうち、形の合うもの） */
function statementQuestions(course: Course, unitId: string): Question[] {
  return (course.content.get(unitId)?.questions ?? []).filter((q) => q.pool === 'practice' && statementPolarity(q) !== null);
}

/** 単元の記述をすべて（問題の順・選択肢の順） */
export function unitStatements(course: Course, unitId: string): Statement[] {
  return statementQuestions(course, unitId).flatMap((q) => questionStatements(q, unitId));
}

/** 単元に、一問一答で出せる記述がいくつあるか */
export function statementCount(course: Course, unitId: string): number {
  return unitStatements(course, unitId).length;
}

/**
 * 記述の前に出す問題文。もとの問題文の「…ものはどれか。」を、1 つの記述について問う形に言い換える
 * （前提・場面・「〜の規定によれば」は、もとのまま残す）。
 *   「…に関する次の記述のうち、民法の規定によれば、**正しい**ものはどれか。」
 *     → 「…に関する次の記述は、民法の規定によれば、**正しいか、誤りか**。」
 *   「…Aが負う義務として**正しい**ものはどれか。」
 *     → 「…Aが負う義務として、次の記述は**正しいか、誤りか**。」
 *   「…BとCの関係についての記述として**正しい**ものはどれか。」
 *     → 「…BとCの関係について、次の記述は**正しいか、誤りか**。」（「記述として、次の記述は」と重ねない）
 * 出す記述は 1 つなので、前提の「なお、各記述の…」は「なお、この記述の…」にする。
 */
export function statementPrompt(stem: string): string {
  return reword(stem).replaceAll('次の各記述', '次の記述').replaceAll('各記述', 'この記述');
}

function reword(stem: string): string {
  if (stem.includes('次の記述のうち、')) {
    return (
      stem
        .replace('次の記述のうち、', '次の記述は、')
        .replace(POLAR, '**正しいか、誤りか**。')
        // 「〜の規定によれば、」が間に無いときは、読点を重ねない
        .replace('次の記述は、**正しいか', '次の記述は**正しいか')
    );
  }
  return (
    stem
      .replace(new RegExp(`(について|に関)(?:の|する)記述として(?=、?${ASK})`), (_m, head: string) => (head === 'について' ? 'について' : 'に関して'))
      // 「…ことができるものとして、」の「もの」は選択肢を指すので、1 つの記述には合わない
      .replace(new RegExp(`ことができるものとして、(?=[^。]*${ASK})`), 'ことができるかについて、')
      .replace(POLAR, (_m, _w, offset: number, whole: string) => `${whole[offset - 1] === '、' ? '' : '、'}次の記述は**正しいか、誤りか**。`)
  );
}

/**
 * 記述ごとの解説。選択肢ごとの一言（choiceNotes）をそのまま使うが、
 * 4 択の問題としての言い方「（これが正答）」は、一問一答では意味が通らないので取る。
 * 「最も適当／不適当なものはどれか」の問題の書き出し（適当・不適当）は、画面の「正しい・誤り」に合わせる。
 */
export function statementNote(s: Statement): string {
  return (s.question.choiceNotes[s.index] ?? '')
    .replace('（これが正答）', '')
    .replace(/^不適当。/, '誤り。')
    .replace(/^適当な記述。/, '正しい記述。')
    .replace(/^適当。/, '正しい。');
}

/**
 * 同じ問題の記述が続かないように並べる（続くと、消去法で答えが分かってしまう）。
 * まだ出していない問題から先に出すので、同じ問題の 2 つ目は、ほかの問題を一回りしたあとになる。
 * ただし、残りの半分より多くを占める問題があれば先に出す（あとで続けて出すしかなくなるのを防ぐ）。
 */
export function spreadStatements(picked: readonly Statement[], rng: Rng): Statement[] {
  const groups = new Map<string, Statement[]>();
  for (const s of shuffle(picked, rng)) groups.set(s.question.id, [...(groups.get(s.question.id) ?? []), s]);
  const placed = new Map<string, number>();
  const out: Statement[] = [];
  let last: string | null = null;
  while (out.length < picked.length) {
    const left = picked.length - out.length;
    const open = [...groups.entries()].filter(([, g]) => g.length > 0);
    const others = open.filter(([id]) => id !== last);
    const pool = others.length > 0 ? others : open;
    const heavy = pool.find(([, g]) => g.length * 2 > left);
    const [id, group] = heavy ?? pool.reduce((a, b) => ((placed.get(b[0]) ?? 0) < (placed.get(a[0]) ?? 0) ? b : a));
    out.push(group.shift()!);
    placed.set(id, (placed.get(id) ?? 0) + 1);
    last = id;
  }
  return out;
}

/**
 * 出題する記述を n 個選ぶ。
 *  - ○ と × を、ほぼ半分ずつにする（もとの問題は ○ が 1 つか × が 1 つなので、そのままでは偏る）。
 *    いつも同じ数だと、数えれば終わりのほうの答えが分かるので、8 問以上のときは ○ の数に幅を持たせる
 *    （1 問ごとに五分五分で決めた数を、全体の 3 割〜7 割に収める。10 問なら 3〜7 個）。
 *  - ○ の中・× の中では、seen（この画面を開いてから出した回数）の少ない記述を先に選ぶ。
 *    ○ か × のどちらかを出し尽くしても、半分ずつは崩さない（出したことのある記述を、もう一度出す）。
 *  - 出した回数が同じなら、この回でまだ使っていない問題の記述を先に選ぶ（1 つの問題からは、なるべく 1 つだけ）。
 *  - 並べる順は、同じ問題の記述が続かないようにする。
 */
export function pickStatements(course: Course, unitIds: string[], n: number, rng: Rng, seen: ReadonlyMap<string, number> = new Map()): Statement[] {
  const all = unitIds.flatMap((unitId) => unitStatements(course, unitId));
  const size = Math.min(n, all.length);
  if (size <= 0) return [];
  const trues = shuffle(all.filter((s) => s.truth), rng);
  const falses = shuffle(all.filter((s) => !s.truth), rng);

  // ○ をいくつ出すか
  let wantTrue: number;
  if (size >= 8) {
    let heads = 0;
    for (let i = 0; i < size; i++) if (rng() < 0.5) heads++;
    wantTrue = Math.max(Math.ceil(size * 0.3), Math.min(Math.floor(size * 0.7), heads));
  } else wantTrue = rng() < 0.5 ? Math.floor(size / 2) : Math.ceil(size / 2);
  wantTrue = Math.max(size - falses.length, Math.min(trues.length, wantTrue));

  // ○ と × の順を先に決め、その順に 1 つずつ選ぶ（この回で使った問題を、○ と × で通して数えるため）
  const order = shuffle([...Array<boolean>(wantTrue).fill(true), ...Array<boolean>(size - wantTrue).fill(false)], rng);
  const count = (s: Statement) => seen.get(s.key) ?? 0;
  const inRound = new Map<string, number>();
  const used = (s: Statement) => inRound.get(s.question.id) ?? 0;
  const picked: Statement[] = [];
  for (const truth of order) {
    const pile = truth ? trues : falses;
    let best = 0;
    for (let i = 1; i < pile.length; i++) {
      const a = pile[i]!;
      const b = pile[best]!;
      if (count(a) < count(b) || (count(a) === count(b) && used(a) < used(b))) best = i;
    }
    const [choice] = pile.splice(best, 1);
    picked.push(choice!);
    inRound.set(choice!.question.id, used(choice!) + 1);
  }
  return spreadStatements(picked, rng);
}
