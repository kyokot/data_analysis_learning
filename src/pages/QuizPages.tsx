/** 確認テスト・今日の復習・補強ドリル */
import { useRef, useState } from 'react';
import { course } from '../content/index.ts';
import { isSupportUnit, isVariant, lookup, RULES, statKey, unitProgress } from '../engine/model.ts';
import { computeReadiness, latestMock, missedUnits, missingPrerequisites, doneUnitIds } from '../engine/planner.ts';
import { completeCheck, completeConfirm, completeMaintenance, heldBackCount, isCorrect, recordAnswer, type Answer, type CheckOutcome, type ReviewSetOutcome } from '../engine/progress.ts';
import { buildReview, pickCheckQuestions, pickDrillQuestions, reviewRng } from '../engine/select.ts';
import { bumpReviewTurn, reviewTurn } from '../store/reviewTurn.ts';
import { getProgress, update } from '../store/store.ts';
import { rng } from '../ui/common.tsx';
import { useToday } from '../ui/hooks.ts';
import { QuizRunner, type QuizItem } from '../ui/Quiz.tsx';
import { confirmResultNote, maintainResultNote, remainingResultNote, retryResultNote } from '../ui/reviewText.ts';
import { Link } from '../ui/router.tsx';

function Score({ correct, total }: { correct: number; total: number }) {
  return (
    <p className="result-score">
      <b>{correct}</b>
      <span className="num">/ {total} 問正解</span>
    </p>
  );
}

/* ---------- 確認テスト ---------- */

export function CheckPage({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  return <CheckRun key={`${id}-${attempt}`} id={id} onRetry={() => setAttempt((a) => a + 1)} />;
}

function CheckRun({ id, onRetry }: { id: string; onRetry: () => void }) {
  const today = useToday();
  const unit = course.units.get(id);
  const [items] = useState<QuizItem[]>(() => pickCheckQuestions(course, getProgress(), id, rng).map((q) => ({ question: q, unitId: id })));
  const [outcome, setOutcome] = useState<(CheckOutcome & { answers: Answer[] }) | null>(null);

  if (!unit || items.length === 0) {
    return (
      <div className="stack">
        <p className="notice">この単元の確認テストは準備中です。</p>
        <Link to={{ name: 'route' }} className="btn">
          学習ルートへ
        </Link>
      </div>
    );
  }

  if (!outcome) {
    return (
      <QuizRunner
        items={items}
        header={
          <div>
            <p className="eyebrow">確認テスト</p>
            <h1 className="page-title">{unit.title}</h1>
          </div>
        }
        onFinish={(answers) => {
          let result: CheckOutcome | undefined;
          update((p) => {
            result = completeCheck(course, p, id, answers, today);
            return result.progress;
          });
          if (result) setOutcome({ ...result, answers });
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  const p = getProgress();
  const up = unitProgress(p, id);
  const support = isSupportUnit(course, unit);
  const missed = outcome.answers.filter((a) => !isCorrect(course, a)).map((a) => lookup(course, a.questionId)!.question);
  const prereq = missingPrerequisites(course, p, unit);

  return (
    <div className="stack stack--lg">
      <div>
        <p className="eyebrow">確認テストの結果</p>
        <h1 className="page-title">{unit.title}</h1>
      </div>
      <div className="card stack">
        <Score correct={outcome.correct} total={outcome.total} />
        {outcome.passed ? (
          <>
            <p>
              <span className="chip chip--good">合格</span>
            </p>
            {support ? (
              <p>補習は確認できました。もとの単元に戻りましょう。</p>
            ) : up.status === 'mastered' ? (
              <p>すでに定着している単元です。この調子です。</p>
            ) : (
              <p>
                明日以降の復習に「定着チェック」（今日とは別の{RULES.confirmSize}問）が出ます。日を空けても解ければ、この単元は<b>定着</b>です。
              </p>
            )}
          </>
        ) : (
          <>
            <p>
              <span className="chip chip--warn">あと{Math.max(1, RULES.checkPass - outcome.correct)}問</span>
            </p>
            <p>合格は{RULES.checkPass}問以上です。間違えた問題は明日の復習にも出ます。いま、教材の該当箇所と要点を見直してから、もう一度挑戦しましょう（まだ出ていない問題を優先して出します）。</p>
            {up.attempts >= 2 ? (
              <p className="notice notice--accent">
                2回続けて届かないときは、説明の合う教材に替えるのが近道です。単元ページの「合わなかったら・別の角度から」を試してみてください。
                {prereq.length > 0 ? `前提の単元「${prereq[0]!.title}」に戻るのも有効です。` : ''}
              </p>
            ) : null}
          </>
        )}
        {missed.length > 0 ? (
          <div>
            <p className="eyebrow">間違えた問題で問われていたこと</p>
            <ul className="bullets">
              {missed.map((q) => (
                <li key={q.id}>
                  <span>{q.skill}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {outcome.passed ? (
        <Link to={{ name: 'home' }} className="btn btn--primary btn--block">
          次の一歩へ
        </Link>
      ) : (
        <div className="stack">
          <Link to={{ name: 'unit', id }} className="btn btn--primary btn--block">
            教材と要点を見直す
          </Link>
          <button type="button" className="btn btn--block" onClick={onRetry}>
            すぐにもう一度受ける
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- 今日の復習 ---------- */

type ReviewItemView = QuizItem & { confirmUnit?: string; maintainUnit?: string; reviewKey?: string };

interface SetResult {
  unitId: string;
  passed: boolean;
  correct: number;
  total: number;
  applied: boolean;
  nextInDays: number | undefined;
}

export function ReviewPage() {
  const today = useToday();
  // 「今日」に出した問題数と同じ組み方になるよう、日付・記録・目印（store/reviewTurn.ts）から決まる乱数で組む
  const [plan] = useState(() => {
    const p0 = getProgress();
    return buildReview(course, p0, today, reviewRng(p0, today, reviewTurn()));
  });
  // 1 問でも答えたら（解説を見たら）、目印を進める。途中でやめて開き直したときに、解説を読んだばかりの同じ問題を、同じ形で出さないため。
  // 答えずに出ただけなら進めない（開いて出るだけで、「今日」の問題数が変わらないように）
  const turnBumped = useRef(false);
  const [items] = useState<ReviewItemView[]>(() => [
    ...plan.confirms.flatMap((c) =>
      c.questions.map((q) => ({ question: q, unitId: c.unitId, confirmUnit: c.unitId, label: `定着チェック｜${course.units.get(c.unitId)?.title ?? ''}` })),
    ),
    ...plan.maintenance.flatMap((m) =>
      m.items.map((it) => ({ question: it.question, unitId: m.unitId, maintainUnit: m.unitId, reviewKey: it.reviewKey, label: `おさらい｜${course.units.get(m.unitId)?.title ?? ''}` })),
    ),
    ...plan.retries.map((r) => ({
      question: r.question,
      unitId: r.unitId,
      reviewKey: r.reviewKey,
      label: `${isVariant(r.question.id) ? '類題で出し直し' : '出し直し'}｜${course.units.get(r.unitId)?.title ?? ''}`,
    })),
  ]);
  const buffers = useRef<Record<string, (Answer & { reviewKey?: string })[]>>({});
  // 定着チェック・おさらいを終えた単元の結果（applied と nextInDays は engine/progress.ts の ReviewSetOutcome）
  const [confirmed, setConfirmed] = useState<SetResult[]>([]);
  const [maintained, setMaintained] = useState<SetResult[]>([]);
  const [done, setDone] = useState<Answer[] | null>(null);

  if (items.length === 0) {
    return (
      <div className="stack">
        <h1 className="page-title">今日の復習</h1>
        <p className="notice">
          {/* 「類題があれば…」は、類題のある資格でだけ書く */}
          {`いま出せる復習はありません。確認テストに合格した単元の「定着チェック」は翌日以降に、間違えた問題は1日後・3日後・7日後に${course.generators.size > 0 ? '（類題があれば数値を変えて）' : ''}出ます。定着した単元は、14日後・30日後・60日後に「おさらい」として出ます。`}
        </p>
        <Link to={{ name: 'home' }} className="btn btn--primary">
          今日の一歩へ
        </Link>
      </div>
    );
  }

  if (!done) {
    return (
      <QuizRunner
        items={items}
        header={
          <div>
            <p className="eyebrow">今日の復習</p>
            <h1 className="page-title">思い出して、定着させる</h1>
          </div>
        }
        onAnswer={(i, a) => {
          if (!turnBumped.current) {
            turnBumped.current = true;
            bumpReviewTurn();
          }
          const it = items[i]!;
          if (it.confirmUnit || it.maintainUnit) {
            const kind = it.confirmUnit ? 'confirm' : 'maintain';
            const unitId = (it.confirmUnit ?? it.maintainUnit)!;
            const buf = (buffers.current[`${kind}:${unitId}`] ??= []);
            buf.push({ ...a, reviewKey: it.reviewKey });
            const size = items.filter((x) => (kind === 'confirm' ? x.confirmUnit : x.maintainUnit) === unitId).length;
            if (buf.length === size) {
              let r: ReviewSetOutcome | undefined;
              update((p) => {
                r = kind === 'confirm' ? completeConfirm(course, p, unitId, buf, today) : completeMaintenance(course, p, unitId, buf, today);
                return r.progress;
              });
              const row: SetResult | null = r ? { unitId, passed: r.passed, correct: r.correct, total: r.total, applied: r.applied, nextInDays: r.nextInDays } : null;
              if (row) (kind === 'confirm' ? setConfirmed : setMaintained)((prev) => [...prev, row]);
            }
            return;
          }
          update((p) => recordAnswer(course, p, a, 'review', today, it.reviewKey));
        }}
        onFinish={(answers) => {
          setDone(answers);
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  const retryAnswers = done.filter((_, i) => !items[i]?.confirmUnit && !items[i]?.maintainUnit);
  const retryRight = retryAnswers.filter((a) => isCorrect(course, a)).length;
  // 出し直しに正解しても、明日また出る問題の数（同じ回の定着チェック・おさらいで、その問題を間違えていたとき）
  const heldBack = heldBackCount(
    getProgress(),
    done.flatMap((a, i) => {
      const it = items[i];
      return it && !it.confirmUnit && !it.maintainUnit && isCorrect(course, a) ? [it.reviewKey ?? statKey(it.question.id)] : [];
    }),
  );
  // 終えた時点で残っている復習。「今日」が次に出す復習と同じ組み方で数える（始めたときの持ち越しの数は、答えによって変わることがある）
  const after = getProgress();
  const leftNote = remainingResultNote(buildReview(course, after, today, reviewRng(after, today, reviewTurn())));
  return (
    <div className="stack stack--lg">
      <h1 className="page-title">復習の結果</h1>
      {confirmed.length > 0 ? (
        <div className="card stack">
          <h2 className="section-title">定着チェック</h2>
          <ul className="step-list">
            {confirmed.map((c) => (
              <li key={c.unitId}>
                <div className="step-list__body">
                  <Link to={{ name: 'unit', id: c.unitId }}>{course.units.get(c.unitId)?.title}</Link>
                  <p className="small muted">{confirmResultNote(c.passed, c.applied)}</p>
                </div>
                <span className={`chip ${c.passed ? 'chip--good' : 'chip--warn'} num`}>
                  {c.correct}/{c.total}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {maintained.length > 0 ? (
        <div className="card stack">
          <h2 className="section-title">おさらい</h2>
          <ul className="step-list">
            {maintained.map((c) => (
              <li key={c.unitId}>
                <div className="step-list__body">
                  <Link to={{ name: 'unit', id: c.unitId }}>{course.units.get(c.unitId)?.title}</Link>
                  <p className="small muted">{maintainResultNote(c.passed, c.nextInDays)}</p>
                </div>
                <span className={`chip ${c.passed ? 'chip--good' : 'chip--warn'} num`}>
                  {c.correct}/{c.total}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {retryAnswers.length > 0 ? (
        <div className="card stack">
          <h2 className="section-title">間違えた問題の出し直し</h2>
          <Score correct={retryRight} total={retryAnswers.length} />
          <p className="small muted">{retryResultNote(heldBack)}</p>
        </div>
      ) : null}
      {leftNote !== '' ? <p className="notice">{leftNote}</p> : null}
      <Link to={{ name: 'home' }} className="btn btn--primary btn--block">
        次の一歩へ
      </Link>
    </div>
  );
}

/* ---------- 補強ドリル ---------- */

export function DrillPage({ id }: { id?: string }) {
  const [round, setRound] = useState(0);
  return <DrillRun key={`${id ?? 'weak'}-${round}`} id={id} onAgain={() => setRound((r) => r + 1)} />;
}

function drillUnits(id?: string): string[] {
  if (id) return course.units.has(id) ? [id] : [];
  const p = getProgress();
  const last = latestMock(p, p.settings.goal);
  const fromMock = last ? missedUnits(course, last) : [];
  if (fromMock.length) return fromMock;
  const weak = computeReadiness(course, p).weakUnits.map((s) => s.unit.id);
  return weak.length ? weak : doneUnitIds(course, p);
}

function DrillRun({ id, onAgain }: { id?: string; onAgain: () => void }) {
  const today = useToday();
  const [unitIds] = useState(() => drillUnits(id));
  const [items] = useState<QuizItem[]>(() =>
    pickDrillQuestions(course, getProgress(), unitIds, 10, rng).map((q) => {
      const unitId = lookup(course, q.id)!.unitId;
      const title = course.units.get(unitId)?.title ?? '';
      return { question: q, unitId, label: isVariant(q.id) ? `類題｜${title}` : title };
    }),
  );
  const [done, setDone] = useState<Answer[] | null>(null);
  const title = id ? (course.units.get(id)?.title ?? '練習') : '弱点の補強ドリル';

  if (items.length === 0) {
    return (
      <div className="stack">
        <h1 className="page-title">{title}</h1>
        <p className="notice">出題できる問題がまだありません。単元の確認テストに合格すると、ここで練習できるようになります。</p>
        <Link to={{ name: 'home' }} className="btn btn--primary">
          今日の一歩へ
        </Link>
      </div>
    );
  }
  if (!done) {
    return (
      <QuizRunner
        items={items}
        header={
          <div>
            <p className="eyebrow">練習（合否には関係しません）</p>
            <h1 className="page-title">{title}</h1>
          </div>
        }
        onAnswer={(_, a) => update((p) => recordAnswer(course, p, a, 'drill', today))}
        onFinish={(answers) => {
          setDone(answers);
          window.scrollTo(0, 0);
        }}
      />
    );
  }
  return (
    <div className="stack stack--lg">
      <h1 className="page-title">{title}の結果</h1>
      <div className="card stack">
        <Score correct={done.filter((a) => isCorrect(course, a)).length} total={done.length} />
        <p className="small muted">間違えた問題は、明日の復習に出ます。</p>
      </div>
      <div className="stack">
        <button type="button" className="btn btn--block" onClick={onAgain}>
          もう一度（別の問題を優先）
        </button>
        <Link to={{ name: 'home' }} className="btn btn--primary btn--block">
          今日の一歩へ
        </Link>
      </div>
    </div>
  );
}
