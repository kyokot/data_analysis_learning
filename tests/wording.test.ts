/**
 * 資格ごとに変わる言い回し（src/ui/wording.ts）のテスト。
 * 統計検定は、資格を選べるようになる前の画面と同じ言葉になること、
 * 合格点が年ごとに決まる試験（宅建など）は、正答率の基準を点数のように書かないことを確かめる。
 */
import { describe, expect, it } from 'vitest';
import { loadBundle } from '../scripts/lib/load-content.ts';
import type { Curriculum, MockBlueprint, QualificationManifest } from '../src/content/types.ts';
import { cardTopics, choiceNotesTitle, goalFieldName, goalLabel, goalTitle, hasGoalChoice, lawAsOfText, mockFormat, mockName, passWording, pointsFor, ratioJa, routeGrades, ymdJa } from '../src/ui/wording.ts';
import { oneGradeCourse, oneGradeMeta } from './fixture.ts';

const bundle = loadBundle('toukei');
const toukei = bundle.qualification as QualificationManifest;
const toukeiMocks = (bundle.curriculum as Curriculum).mocks;
const mock = (grade: number) => toukeiMocks.find((m) => m.grade === grade)!;

/** 級が 1 つだけの資格（目標の名前は「本試験」） */
const single = oneGradeMeta();
/** 宅建試験の模試の配分（50問・合格点は年ごとに決まる） */
const takkenMock: MockBlueprint = {
  grade: 1,
  label: '宅建試験',
  questions: 50,
  minutes: 120,
  passLine: 70,
  safeLine: 76,
  passRange: { min: 33, max: 38 },
  passNote: '合格基準は年ごとに決まります（過去10年は50問中33〜38点）。',
  order: 'domain',
  domains: { kenri: 14, seigen: 8, zei: 3, gyoho: 20, menjo: 5 },
};

describe('目標（級）の言い方', () => {
  it('統計検定: 級の名前と、資格の名前を付けた目標の名前', () => {
    expect([goalLabel(toukei, 4), goalLabel(toukei, 3)]).toEqual(['4級', '3級']);
    expect([goalTitle(toukei, 4), goalTitle(toukei, 3)]).toEqual(['統計検定4級', '統計検定3級']);
    expect(hasGoalChoice(toukei)).toBe(true);
    expect(goalFieldName(toukei)).toBe('目標の級');
  });
  it('級が 1 つだけの資格: 目標は選ばせず、目標の名前をそのまま使う', () => {
    expect(goalLabel(single, 1)).toBe('本試験');
    expect(goalTitle(single, 1)).toBe('本試験');
    expect(hasGoalChoice(single)).toBe(false);
    expect(goalFieldName(single)).toBe('目標');
  });
  it('設定に無い級は、数字のまま出す（落ちない）', () => {
    expect(goalLabel(toukei, 2)).toBe('2');
  });
  it('目標までに通る級を、やさしい順に並べる', () => {
    expect(routeGrades(toukei, 3)).toEqual([4, 3]);
    expect(routeGrades(toukei, 4)).toEqual([4]);
    expect(routeGrades(single, 1)).toEqual([1]);
    // 設定の並び順には左右されない
    expect(routeGrades({ goals: [...toukei.goals].reverse() }, 3)).toEqual([4, 3]);
  });
});

describe('模試の言い方', () => {
  it('模試の名前は、配分に名前があればそれを、無ければ級の名前を使う', () => {
    expect(mockName(toukei, 4, mock(4))).toBe('4級の模試');
    expect(mockName(toukei, 3)).toBe('3級の模試');
    expect(mockName(single, 1, takkenMock)).toBe('宅建試験の模試');
    expect(mockName(single, 1)).toBe('本試験の模試');
  });
  it('形式の一言は、並べる模試の問題数と時間がそろっているときだけ数字を出す', () => {
    expect(mockFormat(toukeiMocks)).toBe('本試験と同じ30問・60分。');
    expect(mockFormat([takkenMock])).toBe('本試験と同じ50問・120分。');
    expect(mockFormat([mock(4), takkenMock])).toBe('本試験と同じ問題数・制限時間。');
    expect(mockFormat([])).toBe('本試験と同じ問題数・制限時間。');
  });
  it('暗記カードで覚えるもの: 統計検定はこれまでどおり「用語・公式・判断のコツ」。宅建は「公式」と言わない', () => {
    // 統計検定の設定には書いていない（書かなければ、これまでの言葉になる）
    expect(toukei.texts.cardTopics).toBeUndefined();
    expect(cardTopics(toukei)).toBe('用語・公式・判断のコツ');
    expect(cardTopics(single)).toBe('用語・公式・判断のコツ');
    const takken = loadBundle('takken').qualification as QualificationManifest;
    expect(cardTopics(takken)).toBe('用語・数字・判断のコツ');
    expect(cardTopics(takken)).not.toContain('公式');
  });
  it('選択肢ごとの説明の見出し: 統計検定はこれまでどおり。宅建は、正しい記述も並ぶので「なぜ違う」と言わない', () => {
    expect(toukei.texts.choiceNotesTitle).toBeUndefined();
    expect(choiceNotesTitle(toukei)).toBe('ほかの選択肢はなぜ違う？');
    const takken = loadBundle('takken').qualification as QualificationManifest;
    expect(choiceNotesTitle(takken)).toBe('選択肢ごとの正誤と根拠');
  });
  it('割合は、きりのよい数だけ「割」で言う', () => {
    expect([ratioJa(80), ratioJa(70), ratioJa(76), ratioJa(65), ratioJa(100), ratioJa(0)]).toEqual(['8割', '7割', '76%', '65%', '100%', '0%']);
  });
});

describe('合格基準の言い方', () => {
  it('統計検定（100点満点で合格点が決まっている試験）: これまでの画面と同じ言葉', () => {
    const w4 = passWording(mock(4));
    expect(w4.hub).toBe('30問・60分・本試験の合格基準は60点。');
    expect(w4.brief).toBe('基準60');
    expect(w4.target).toBe('模試で80%以上を取る（合格基準は60点）');
    expect(w4.note).toBeUndefined();
    expect(w4.verdict(80)).toEqual({ level: 'safe', text: '安全圏（80%以上）' });
    expect(w4.verdict(79)).toEqual({ level: 'pass', text: '合格基準（60点）以上・安全圏まであと少し' });
    expect(w4.verdict(60)).toEqual({ level: 'pass', text: '合格基準（60点）以上・安全圏まであと少し' });
    expect(w4.verdict(59)).toEqual({ level: 'below', text: '合格基準（60点）に届いていません' });
    const w3 = passWording(mock(3));
    expect(w3.hub).toBe('30問・60分・本試験の合格基準は65点。');
    expect(w3.target).toBe('模試で80%以上を取る（合格基準は65点）');
    expect(w3.verdict(64).text).toBe('合格基準（65点）に届いていません');
  });
  it('合格点が年ごとに決まる試験: 「50問中◯点」と書き、このサイトの目安として示す（正答率の 70 を点数のように書かない）', () => {
    const w = passWording(takkenMock);
    expect(w.hub).toBe('50問・120分。このサイトでは、50問中35点を合格の目安にしています。');
    expect(w.brief).toBe('目安70%');
    expect(w.target).toBe('模試で50問中38点以上を取る（合格の目安は50問中35点）');
    expect(w.note).toBe(takkenMock.passNote);
    expect(w.verdict(76)).toEqual({ level: 'safe', text: '安全圏（50問中38点以上）' });
    expect(w.verdict(74)).toEqual({ level: 'pass', text: '合格の目安（50問中35点）以上・安全圏まであと少し' });
    expect(w.verdict(68)).toEqual({ level: 'below', text: '合格の目安（50問中35点）に届いていません' });
    const all = [w.hub, w.brief, w.target, w.verdict(76).text, w.verdict(74).text, w.verdict(68).text].join(' ');
    expect(all).not.toMatch(/70点|76点|本試験の合格基準/);
  });
  it('点数の言い方は、模試の判定（正答率を四捨五入して比べる）と食い違わない', () => {
    const small = oneGradeCourse().curriculum.mocks[0]!;
    for (const bp of [takkenMock, small, { ...takkenMock, questions: 45 }, { ...takkenMock, questions: 7 }]) {
      const w = passWording(bp);
      const pass = pointsFor(bp, bp.passLine);
      const safe = pointsFor(bp, bp.safeLine);
      expect(w.target).toContain(`${bp.questions}問中${safe}点以上`);
      for (let correct = 0; correct <= bp.questions; correct++) {
        const percent = Math.round((correct / bp.questions) * 100);
        const level = correct >= safe ? 'safe' : correct >= pass ? 'pass' : 'below';
        expect(w.verdict(percent).level, `${bp.questions}問中${correct}問`).toBe(level);
      }
    }
    expect([pointsFor(takkenMock, 70), pointsFor(takkenMock, 76), pointsFor(small, 70), pointsFor(takkenMock, 0), pointsFor(takkenMock, 101)]).toEqual([35, 38, 5, 0, 50]);
  });
});

describe('日付と、法令の基準日', () => {
  it('日付を「2026年12月8日」の形にする', () => {
    expect(ymdJa('2026-12-08')).toBe('2026年12月8日');
    expect(ymdJa('2027-01-31')).toBe('2027年1月31日');
  });
  it('法令の基準日は、設定にある資格だけ一文にする', () => {
    expect(lawAsOfText({ lawAsOf: '2026-12-08' })).toBe('2026年12月8日時点の法令に基づいています。');
    expect(lawAsOfText({})).toBeUndefined();
    expect(lawAsOfText(toukei)).toBeUndefined();
  });
});
