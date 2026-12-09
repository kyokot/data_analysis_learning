/**
 * 資格ごとに変わる言い回しを、資格の設定（qualification.json）と模試の配分（curriculum.json の mocks）から作る。
 * 画面には「4級」「60点」のような言葉を直接書かず、ここを通す。React には依存しない（テストから直接呼べる）。
 */
import type { Grade, MockBlueprint, QualificationManifest } from '../content/types.ts';

type Goals = Pick<QualificationManifest, 'goals'>;
type GoalWords = Pick<QualificationManifest, 'goals' | 'texts'>;

/** 目標（級）の名前。例: 4級 / 宅建試験 */
export function goalLabel(meta: Goals, grade: Grade): string {
  return meta.goals.find((g) => g.grade === grade)?.label ?? String(grade);
}

/** 資格の名前を付けた目標の名前。例: 統計検定3級 / 宅建試験 */
export function goalTitle(meta: GoalWords, grade: Grade): string {
  return `${meta.texts.goalPrefix ?? ''}${goalLabel(meta, grade)}`;
}

/** 目標を選べる資格か。目標が 1 つだけの資格では、目標を選ぶ欄も、級の名前の添え書きも出さない */
export function hasGoalChoice(meta: Goals): boolean {
  return meta.goals.length > 1;
}

/** 目標を選ぶ欄の名前。例: 目標の級 */
export function goalFieldName(meta: GoalWords): string {
  return meta.texts.gradeWord ? `目標の${meta.texts.gradeWord}` : '目標';
}

/**
 * 目標までに通る級（やさしい順）。上の級の範囲は下の級の範囲を含むので、3級が目標なら [4, 3]。
 * 学習ルートの区切りと、受けられる模試の並びに使う。
 */
export function routeGrades(meta: Goals, goal: Grade): Grade[] {
  return meta.goals
    .map((g) => g.grade)
    .filter((g) => g >= goal)
    .sort((a, b) => b - a);
}

/** 模試の名前。例: 4級の模試 / 宅建試験の模試 */
export function mockName(meta: Goals, grade: Grade, bp?: MockBlueprint): string {
  return `${bp?.label ?? goalLabel(meta, grade)}の模試`;
}

/** 割合の言い方。きりのよい数は「8割」、ほかは「76%」 */
export function ratioJa(percent: number): string {
  return percent > 0 && percent < 100 && percent % 10 === 0 ? `${percent / 10}割` : `${percent}%`;
}

/** 模試の形式の一言。並べる模試の問題数と時間がそろっていれば、その数字を出す */
export function mockFormat(bps: MockBlueprint[]): string {
  const first = bps[0];
  const same = !!first && bps.every((b) => b.questions === first.questions && b.minutes === first.minutes);
  return same ? `本試験と同じ${first.questions}問・${first.minutes}分。` : '本試験と同じ問題数・制限時間。';
}

/** 解説の下にたたんである、選択肢ごとの説明の見出し。資格が書いていなければ、これまでどおり「ほかの選択肢はなぜ違う？」 */
export function choiceNotesTitle(meta: Pick<QualificationManifest, 'texts'>): string {
  return meta.texts.choiceNotesTitle ?? 'ほかの選択肢はなぜ違う？';
}

/** 暗記カードで覚えるものの言い方。資格が書いていなければ、これまでどおり「用語・公式・判断のコツ」 */
export function cardTopics(meta: Pick<QualificationManifest, 'texts'>): string {
  return meta.texts.cardTopics ?? '用語・公式・判断のコツ';
}

/** 「YYYY-MM-DD」を「2026年12月8日」の形にする */
export function ymdJa(s: string): string {
  const [y, m, d] = s.split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

/** 教材が基づく法令の基準日の一文（法律の試験だけ。無ければ undefined） */
export function lawAsOfText(meta: Pick<QualificationManifest, 'lawAsOf'>): string | undefined {
  return meta.lawAsOf ? `${ymdJa(meta.lawAsOf)}時点の法令に基づいています。` : undefined;
}

/* ---------- 合格基準の言い方 ---------- */

export type PassLevel = 'safe' | 'pass' | 'below';

export interface PassWording {
  /** 模試のページの説明（問題数・時間と、合格基準）。例: 30問・60分・本試験の合格基準は60点。 */
  hub: string;
  /** 今日のページの要約に添える短い形。例: 基準60 */
  brief: string;
  /** 「受験の目安」の項目。例: 模試で80%以上を取る（合格基準は60点） */
  target: string;
  /** 合格基準についての補足（合格点が年ごとに決まる試験など）。無ければ undefined */
  note?: string;
  /** 模試の結果（正答率 %）の判定と、その言い方 */
  verdict: (percent: number) => { level: PassLevel; text: string };
}

/**
 * 合格基準にかかわる言い方は、すべてここで作る（画面ごとに書くと、資格によっては誤った数字が出るため）。
 *
 * - 100点満点で合格点が決まっている試験（統計検定など）: passLine をそのまま点数として「60点」と書く。
 * - 合格点が年ごとに決まる試験（passRange のある模試。宅建など）: 1問1点で数えて「50問中35点」と書き、
 *   本試験の基準ではなく、このサイトの「合格の目安」として示す。passLine の数字（70）を点数のようには書かない。
 */
export function passWording(bp: MockBlueprint): PassWording {
  const levelOf = (percent: number): PassLevel => (percent >= bp.safeLine ? 'safe' : percent >= bp.passLine ? 'pass' : 'below');
  const format = `${bp.questions}問・${bp.minutes}分`;
  if (!bp.passRange) {
    const line = `${bp.passLine}点`;
    return {
      hub: `${format}・本試験の合格基準は${line}。`,
      brief: `基準${bp.passLine}`,
      target: `模試で${bp.safeLine}%以上を取る（合格基準は${line}）`,
      verdict: (percent) => {
        const level = levelOf(percent);
        return {
          level,
          text: level === 'safe' ? `安全圏（${bp.safeLine}%以上）` : level === 'pass' ? `合格基準（${line}）以上・安全圏まであと少し` : `合格基準（${line}）に届いていません`,
        };
      },
    };
  }
  const safe = `${bp.questions}問中${pointsFor(bp, bp.safeLine)}点`;
  const pass = `${bp.questions}問中${pointsFor(bp, bp.passLine)}点`;
  return {
    hub: `${format}。このサイトでは、${pass}を合格の目安にしています。`,
    brief: `目安${bp.passLine}%`,
    target: `模試で${safe}以上を取る（合格の目安は${pass}）`,
    note: bp.passNote,
    verdict: (percent) => {
      const level = levelOf(percent);
      return {
        level,
        text: level === 'safe' ? `安全圏（${safe}以上）` : level === 'pass' ? `合格の目安（${pass}）以上・安全圏まであと少し` : `合格の目安（${pass}）に届いていません`,
      };
    },
  };
}

/** 正答率が percent 以上になる、いちばん少ない正答数（模試の判定と同じく、正答率は四捨五入で比べる） */
export function pointsFor(bp: Pick<MockBlueprint, 'questions'>, percent: number): number {
  for (let c = 0; c <= bp.questions; c++) {
    if (Math.round((c / bp.questions) * 100) >= percent) return c;
  }
  return bp.questions;
}
