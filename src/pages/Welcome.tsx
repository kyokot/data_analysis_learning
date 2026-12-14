import { useState } from 'react';
import { course, qualification } from '../content/index.ts';
import type { Grade } from '../content/types.ts';
import { isValidDateStr } from '../engine/dates.ts';
import { routeUnits } from '../engine/model.ts';
import { updateSettings } from '../engine/progress.ts';
import { canSwitchQualification } from '../store/session.ts';
import { update } from '../store/store.ts';
import { hours } from '../ui/common.tsx';
import { useToday } from '../ui/hooks.ts';
import { Link, navigate } from '../ui/router.tsx';
import { goalFieldName, hasGoalChoice } from '../ui/wording.ts';

export function Welcome() {
  const today = useToday();
  const texts = qualification.texts;
  const [goal, setGoal] = useState<Grade>(qualification.defaultGoal);
  const [minutes, setMinutes] = useState(40);
  const [examDate, setExamDate] = useState('');
  /** その目標までの学習時間の目安（下の級の範囲も含む） */
  const routeMinutes = (g: Grade) => routeUnits(course, g).reduce((n, u) => n + u.minutes, 0);
  const canSwitch = canSwitchQualification();
  /** 過ぎた日付を入れている（保存しないことを、その場で伝える） */
  const examDatePast = isValidDateStr(examDate) && examDate < today;

  const start = () => {
    update((p) => updateSettings(p, { onboarded: true, goal, minutesPerDay: minutes, examDate: isValidDateStr(examDate) && examDate >= today ? examDate : undefined }));
    navigate({ name: 'home' });
    window.scrollTo(0, 0);
  };

  return (
    <div className="stack stack--lg">
      <div className="hero">
        <p className="eyebrow">{qualification.tagline}</p>
        <h1 className="hero__title">{qualification.appName}へようこそ</h1>
        <p>
          無料で読める良い教材は、すでにたくさんあります。足りないのは「どの順に・どこを読み・本当に分かったか」を決めてくれる案内役です。このサイトは、毎日の<b>次の一歩を1つだけ</b>示し、教材を読んだあとに確認テストで定着を確かめます。
        </p>
        <p className="small">
          前の端末やブラウザで使っていた人は、<Link to={{ name: 'data' }}>バックアップのファイルから続きを始められます</Link>。
        </p>
      </div>

      {hasGoalChoice(qualification) ? (
        <section className="card stack">
          <h2 className="section-title">目標を選ぶ</h2>
          <div className="segmented" role="radiogroup" aria-label={goalFieldName(qualification)}>
            {qualification.goals.map((g) => (
              <label key={g.grade}>
                <input type="radio" name="goal" id={`goal-${g.grade}`} checked={goal === g.grade} onChange={() => setGoal(g.grade)} />
                <span>
                  {g.label}まで
                  <small>
                    {g.hint ? `${g.hint}・` : ''}
                    {hours(routeMinutes(g.grade))}の学習
                  </small>
                </span>
              </label>
            ))}
          </div>
          {texts.goalNote ? <p className="small muted">{texts.goalNote}</p> : null}
        </section>
      ) : null}

      <section className="card stack">
        <h2 className="section-title">1日の学習時間</h2>
        <div className="segmented" role="radiogroup" aria-label="1日の学習時間">
          {[20, 40, 60].map((m) => (
            <label key={m}>
              <input type="radio" name="minutes" id={`minutes-${m}`} checked={minutes === m} onChange={() => setMinutes(m)} />
              <span>{m}分</span>
            </label>
          ))}
        </div>
        <div className="field">
          <label htmlFor="exam-date">受験予定日（決まっていれば）</label>
          <input className="input" id="exam-date" type="date" min={today} value={examDate} onChange={(e) => setExamDate(e.target.value)} aria-describedby={examDatePast ? 'exam-date-past' : undefined} />
          {/* 読み上げに伝わるよう、入れ物は先に置いておき、文だけを出し入れする */}
          <div role="status">
            {examDatePast ? (
              <p className="small" id="exam-date-past">
                過ぎた日付は、受験予定日として保存しません（空のままでも始められます）。
              </p>
            ) : null}
          </div>
        </div>
        <p className="small muted">どちらもあとから変えられます。{texts.examDateNote}</p>
      </section>

      <section className="notice stack">
        <p>
          <b>はじめに知っておいてほしいこと</b>
        </p>
        <ul className="bullets small">
          <li>このサイトは個人が作成した非公式の学習支援サイトです。{texts.unofficialNote}</li>
          <li>問題と要点はすべてオリジナルで、AIを使って作成しています。{texts.verifyNote}</li>
          <li>学習の中心は外部の無料教材です。このサイトは、読む順番と読みどころを案内し、理解を確かめる役目に徹します。</li>
          <li>進み具合はこの端末のブラウザにだけ保存されます。登録は不要です。</li>
        </ul>
      </section>

      <button type="button" className="btn btn--primary btn--block" onClick={start}>
        最初の一歩を見る
      </button>
      <p className="small muted" style={{ textAlign: 'center' }}>
        ほかの端末やブラウザで使っていた人は、<Link to={{ name: 'data' }}>バックアップのファイルから続き</Link>を始められます。
      </p>
      {canSwitch ? (
        <p className="small muted" style={{ textAlign: 'center' }}>
          ほかの資格を学ぶときは、<Link to={{ name: 'switch' }}>資格を切り替える</Link>から選べます。
        </p>
      ) : null}
    </div>
  );
}
