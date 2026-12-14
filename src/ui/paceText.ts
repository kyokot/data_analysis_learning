/**
 * 「今日」の上に出す、ペースの一文。画面を描かずにテストできるよう、文だけを作る。
 */
import { formatJa } from '../engine/dates.ts';
import { PACE_LIMIT_PER_DAY, type Pace } from '../engine/planner.ts';

/** 分を「40分」「約2.5時間」の形にする */
export function hours(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  const h = Math.round((minutes / 60) * 2) / 2;
  return `約${h}時間`;
}

/** 30分単位に切り上げた時間（「約8.5時間」）。目安を超えることを伝える文で、丸めて目安ちょうどに見えないようにする */
function hoursUp(minutes: number): string {
  return `約${Math.ceil(minutes / 30) / 2}時間`;
}

export function paceLine(pace: Pace, ready: { available: number; total: number }, minutesPerDay: number): string {
  // 教材ができていない単元が残る資格（作成中）では、終わる日の見込みは出さず、いま学べる単元の数を伝える
  if (ready.available < ready.total) return `教材を作っているところです。いま学べるのは、${ready.total}単元のうち${ready.available}単元です。`;
  if (pace.remainingMinutes === 0) return '学習ルートを最後まで進みました。';
  if (pace.daysLeft === 0) return `今日が受験予定日です。残りの学習は${hours(pace.remainingMinutes)}。`;
  if (pace.daysLeft !== undefined && pace.daysLeft < 0) return `残りの学習は${hours(pace.remainingMinutes)}。受験予定日を過ぎています（資料室で変更できます）。`;
  // 1日に学べる量の目安を超えるときは、できない量を「ペース」として出さない。
  // 1日あたりの数字は出さず「目安を超える」とだけ書く（481分を「約8時間」と丸めると、目安ちょうどの480分と見分けがつかない）。
  // 残りの時間も切り上げる（485分・あと1日で「残り約8時間で、8時間を超える」と読めてしまわないように）
  if (pace.requiredPerDay && pace.overload)
    return `受験予定日まであと${pace.daysLeft}日。残りの学習は${hoursUp(pace.remainingMinutes)}で、1日あたり${PACE_LIMIT_PER_DAY / 60}時間を超える計算になります。予定日までに全部を終えるのは難しい量です。`;
  if (pace.requiredPerDay) return `受験予定日まであと${pace.daysLeft}日。残り${hours(pace.remainingMinutes)}なので、1日${pace.requiredPerDay}分のペースで間に合います。`;
  if (pace.daysLeft !== undefined) return `受験予定日まであと${pace.daysLeft}日。今のペース（1日${minutesPerDay}分）なら${formatJa(pace.finishOn)}ごろに終わります。`;
  return `残りの学習は${hours(pace.remainingMinutes)}。1日${minutesPerDay}分のペースなら${formatJa(pace.finishOn)}ごろに終わります。`;
}
