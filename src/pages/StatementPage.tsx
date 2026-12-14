/**
 * 一問一答（○×）。4 択の問題の選択肢を 1 つずつ出し、「正しいか、誤りか」で答える練習。
 * 出す記述の決め方は src/engine/statements.ts。合否・復習・学習の記録には関係しない（結果は残さない）。
 */
import { useEffect, useRef, useState } from 'react';
import { reportUrl } from '../config.ts';
import { course } from '../content/index.ts';
import { doneUnitIds } from '../engine/planner.ts';
import { pickStatements, spreadStatements, statementCount, statementNote, statementPrompt, type Statement } from '../engine/statements.ts';
import { getProgress } from '../store/store.ts';
import { rng } from '../ui/common.tsx';
import { FigureView } from '../ui/figures/Figure.tsx';
import { Basis, Mark } from '../ui/Quiz.tsx';
import { Rich } from '../ui/RichText.tsx';
import { Ext, Link } from '../ui/router.tsx';

/** 1 回に出す記述の数 */
const ROUND = 10;

/**
 * この画面を開いてから出した記述（id → 回数）。「別の記述でもう一度」で、まだ出していない記述を優先するために使う。
 * 端末には保存しない（ページを読み込み直すと消える）。
 */
const shown = new Map<string, number>();

/** ○ か ×。「わからない」は null */
type Reply = boolean | null;

const truthLabel = (truth: boolean) => (truth ? '正しい' : '誤り');
const replyLabel = (reply: Reply) => (reply === null ? 'わからない' : truthLabel(reply));

export function StatementPage({ id }: { id?: string }) {
  // 単元が変わったら作り直す（前の単元の「間違えた記述をもう一度」を持ち越さない）
  return <StatementSession key={id ?? 'all'} id={id} />;
}

function StatementSession({ id }: { id?: string }) {
  const [round, setRound] = useState(0);
  const [only, setOnly] = useState<Statement[] | null>(null);
  return (
    <StatementRun
      key={`${id ?? 'all'}-${round}`}
      id={id}
      only={only}
      onAgain={(missed) => {
        setOnly(missed ?? null);
        setRound((r) => r + 1);
        window.scrollTo(0, 0);
      }}
    />
  );
}

function StatementRun({ id, only, onAgain }: { id?: string; only: Statement[] | null; onAgain: (missed?: Statement[]) => void }) {
  // 単元の指定が無いときは、確認テストに合格した単元から出す
  const [unitIds] = useState<string[]>(() => (id ? (course.units.has(id) ? [id] : []) : doneUnitIds(course, getProgress())));
  const [items] = useState<Statement[]>(() => {
    // 間違えた記述だけを出し直すときも、同じ問題の記述が続かないように並べ直す
    if (only) return spreadStatements(only, rng);
    return pickStatements(course, unitIds, ROUND, rng, shown);
  });
  const [index, setIndex] = useState(0);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [done, setDone] = useState(false);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const item = items[index];
  const answered = replies.length > index;
  const reply = replies[index] ?? null;

  useEffect(() => {
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [index]);
  useEffect(() => {
    if (!answered) return;
    feedbackRef.current?.focus({ preventScroll: true });
    // 答えた結果が、下の「次の記述へ」の帯に隠れないところまで動かす（見えていれば動かない。余白は .ox-verdict）
    feedbackRef.current?.scrollIntoView({ block: 'nearest' });
  }, [answered]);

  const title = id ? (course.units.get(id)?.title ?? '一問一答') : '学んだ単元の一問一答';
  const back = id ? (
    <Link to={{ name: 'unit', id }} className="btn btn--block">
      単元のページへ戻る
    </Link>
  ) : (
    <Link to={{ name: 'home' }} className="btn btn--block">
      今日の一歩へ
    </Link>
  );

  if (items.length === 0 || !item) {
    return (
      <div className="stack">
        <p className="eyebrow">一問一答（○×）</p>
        <h1 className="page-title">{title}</h1>
        <p className="notice">
          {!course.curriculum.units.some((u) => statementCount(course, u.id) > 0)
            ? 'この資格の教材には、一問一答で出せる問題がありません。'
            : id
              ? 'この単元には、一問一答で出せる記述がありません（選択肢が1つの文になっている問題だけを使います）。'
              : unitIds.length === 0
              ? '確認テストに合格した単元が、まだありません。単元のページの「もっと解きたいとき」からは、どの単元でも一問一答を始められます。'
              : '確認テストに合格した単元には、一問一答で出せる記述がありません（選択肢が1つの文になっている問題だけを使います）。ほかの単元では、単元のページの「もっと解きたいとき」から始められます。'}
        </p>
        {id ? (
          back
        ) : (
          <Link to={{ name: 'route' }} className="btn btn--primary">
            学習ルートへ
          </Link>
        )}
      </div>
    );
  }

  if (done) {
    const right = replies.filter((r, i) => r === items[i]!.truth).length;
    const missed = items.map((s, i) => ({ s, reply: replies[i] ?? null })).filter(({ s, reply }) => reply !== s.truth);
    return (
      <div className="stack stack--lg">
        <div>
          <p className="eyebrow">一問一答（○×）の結果</p>
          <h1 className="page-title">{title}</h1>
        </div>
        <div className="card stack">
          <p className="result-score">
            <b>{right}</b>
            <span className="num">/ {items.length} 問正解</span>
          </p>
          <p className="small muted">この練習の結果は、記録には残りません（合否や復習の予定は変わりません）。</p>
          {missed.length > 0 ? (
            <div>
              <p className="eyebrow">間違えた記述</p>
              <ul className="ox-missed">
                {missed.map(({ s, reply }) => (
                  <li key={s.key}>
                    <Rich text={s.question.choices[s.index] ?? ''} />
                    <p className="ox-missed__answer">
                      <span className="ox-missed__truth">答え: {truthLabel(s.truth)}</span>
                      <span className="small muted">あなた: {replyLabel(reply)}</span>
                    </p>
                    <Rich text={statementNote(s)} className="small muted" />
                    {/* 場面や前提は問題文にある。記述だけでは何の話か分からないときに開く */}
                    <details className="ox-missed__stem">
                      <summary>問題文を見る</summary>
                      <Rich text={statementPrompt(s.question.stem)} className="small" />
                      {s.question.figure ? <FigureView figure={s.question.figure} /> : null}
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="stack">
          {missed.length > 0 ? (
            <button type="button" className="btn btn--primary btn--block" onClick={() => onAgain(missed.map(({ s }) => s))}>
              間違えた記述をもう一度（{missed.length}問）
            </button>
          ) : null}
          <button type="button" className={`btn btn--block${missed.length === 0 ? ' btn--primary' : ''}`} onClick={() => onAgain()}>
            別の記述でもう一度
          </button>
          {back}
        </div>
      </div>
    );
  }

  const q = item.question;
  const answer = (r: Reply) => {
    if (answered) return;
    shown.set(item.key, (shown.get(item.key) ?? 0) + 1);
    setReplies((prev) => [...prev, r]);
  };
  const next = () => {
    if (index + 1 < items.length) setIndex(index + 1);
    else {
      setDone(true);
      window.scrollTo(0, 0);
    }
  };
  const good = answered && reply === item.truth;
  const cls = (value: boolean) => {
    if (!answered) return '';
    if (value === item.truth) return ' ox__btn--correct';
    return reply === value ? ' ox__btn--wrong' : '';
  };
  const unitTitle = course.units.get(item.unitId)?.title;

  return (
    <div className="stack stack--lg" ref={topRef} style={{ scrollMarginTop: 70 }}>
      <div>
        <p className="eyebrow">一問一答（○×）・合否には関係しません</p>
        <h1 className="page-title">{title}</h1>
      </div>
      <div className="quiz-head">
        <span className="num small" aria-label={`${items.length}問中${index + 1}問目`}>
          {index + 1} / {items.length}
        </span>
        <div className="meter" aria-hidden="true">
          <span className="meter__a" style={{ width: `${((index + (answered ? 1 : 0)) / items.length) * 100}%` }} />
        </div>
      </div>
      {!id && unitTitle ? (
        <span className="chip chip--accent" style={{ alignSelf: 'flex-start' }}>
          {unitTitle}
        </span>
      ) : null}
      <div className="question" data-qid={item.key}>
        <Rich text={statementPrompt(q.stem)} className="question__stem" />
        {q.figure ? <FigureView figure={q.figure} /> : null}
        <div className="statement">
          <Rich text={q.choices[item.index] ?? ''} />
        </div>
        <div className="ox" role="group" aria-label="この記述は正しいか、誤りか">
          {[true, false].map((value) => (
            <button key={String(value)} type="button" className={`ox__btn${cls(value)}`} disabled={answered} aria-pressed={answered && reply === value} onClick={() => answer(value)}>
              <Mark good={value} />
              <span>{truthLabel(value)}</span>
              {answered && value === item.truth ? <span className="ox__tag">答え</span> : answered && reply === value ? <span className="ox__tag">あなたの答え</span> : null}
            </button>
          ))}
        </div>
      </div>
      {answered ? (
        <>
          <section className="feedback" aria-live="polite">
            <div className={`verdict ox-verdict ${good ? 'verdict--good' : 'verdict--bad'}`} tabIndex={-1} ref={feedbackRef}>
              <Mark good={good} />
              {good ? '正解' : reply === null ? 'わからない → 解説を読もう' : '不正解'}
            </div>
            <div>
              <p className="feedback__label">この記述は「{truthLabel(item.truth)}」</p>
              <Rich text={statementNote(item)} />
              <Basis text={q.choiceBasis?.[item.index]} />
            </div>
            <p className="small muted">
              問題番号 <span className="num">{q.id}</span> の選択肢{item.index + 1}・{q.skill}　<Ext href={reportUrl('問題', `${q.id} 選択肢${item.index + 1}`)}>誤りを報告</Ext>
            </p>
          </section>
          <div className="sticky-actions">
            <button type="button" className="btn btn--primary" onClick={next}>
              {index + 1 < items.length ? '次の記述へ' : '結果を見る'}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn" onClick={() => answer(null)}>
          わからない（解説を見る）
        </button>
      )}
    </div>
  );
}
