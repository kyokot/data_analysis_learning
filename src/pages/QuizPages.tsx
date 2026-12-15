/** 確認テスト・今日の復習・補強ドリル */
import { useEffect, useRef, useState } from 'react';
import { course, qualification } from '../content/index.ts';
import { decideCheckFinish, finishedLate, type CheckFinish, type CheckResultView } from '../engine/checkView.ts';
import { formatJa, type DateStr } from '../engine/dates.ts';
import { isVariant, lookup, newCheckId, RULES, statKey, unitProgress } from '../engine/model.ts';
import { computeReadiness, latestMock, missedUnits, doneUnitIds } from '../engine/planner.ts';
import { completeConfirm, completeMaintenance, heldBackCount, isCorrect, recordAnswer, recordCheckAnswer, type Answer, type ReviewSetOutcome } from '../engine/progress.ts';
import { buildReview, pickCheckQuestions, pickDrillQuestions, reviewRng } from '../engine/select.ts';
import { checkSessions, decideCheckOpening } from '../store/checkSession.ts';
import { recordEpochs } from '../store/recordEpoch.ts';
import { bumpReviewTurn, reviewTurn } from '../store/reviewTurn.ts';
import { getProgress, update, useProgress } from '../store/store.ts';
import { rng } from '../ui/common.tsx';
import { useToday } from '../ui/hooks.ts';
import { QuizRunner, type QuizItem } from '../ui/Quiz.tsx';
import { confirmResultNote, maintainResultNote, remainingResultNote, retryResultNote } from '../ui/reviewText.ts';
import { Link, useEntry } from '../ui/router.tsx';

function Score({ correct, total }: { correct: number; total: number }) {
  return (
    <p className="result-score">
      <b>{correct}</b>
      <span className="num">/ {total} 問正解</span>
    </p>
  );
}

/* ---------- 確認テスト ---------- */

/** 「新しいテストを始める」のボタンを、出してから押せるようにするまでの時間（ミリ秒） */
const GATE_DELAY_MS = 600;
/** 「新しいテストを始める」を押してから（続けて押したときは、最後に押してから）、1 問目を出すまでの時間（ミリ秒） */
const GATE_SETTLE_MS = 500;

export function CheckPage({ id }: { id: string }) {
  // テストは、履歴の項目ごとに 1 つ。「戻る」「進む」で別の項目へ移ったら、その項目のテストで作り直す（key）
  const entry = useEntry();
  const [attempt, setAttempt] = useState(0);
  // 受けている途中で、進み具合の記録が消された・戻された（別のタブ）ために作り直したテスト。知らせを 1 回出す
  const [changed, setChanged] = useState<string | null>(null);
  const key = (n: number) => `${id}-${entry}-${n}`;
  // 先に、この項目に覚えてあるテストを忘れる（作り直した画面が、古い結果や途中の答えを読まないように）
  const restart = (why: 'retry' | 'changed') => {
    checkSessions.clear(entry);
    setChanged(why === 'changed' ? key(attempt + 1) : null);
    setAttempt(attempt + 1);
  };
  return <CheckRun key={key(attempt)} id={id} entry={entry} changed={changed === key(attempt)} onRetry={() => restart('retry')} onChanged={() => restart('changed')} />;
}

/** 確認テストの始め方 */
interface CheckStart {
  /** 出す問題（終えたテストの結果を見せるだけのときは空） */
  items: QuizItem[];
  /** テストを始めた日 */
  day: DateStr;
  /** テストを始めたときの、進み具合の記録の代（store/recordEpoch.ts） */
  epoch: number;
  /** テストの番号（始めたときに付ける。engine/model.ts の newCheckId） */
  id: string;
  /** 途中から続けるときの、見せる問題と、そこまでの答え */
  initial?: { index: number; answers: Answer[] };
  /** 終えたテストの結果（この項目で、もう終えているとき）。stale は、その答えがいまの進み具合に入っていないとき */
  done?: { view: CheckResultView; answers: Answer[]; stale?: boolean };
  /** 途中だったテストを終わりにして、新しく始めるとき: 始めた日と、終わりにした理由（day: 別の日だった。changed: 記録か教材が変わっていた） */
  dropped?: { day: DateStr; reason: 'day' | 'changed' };
}

/**
 * この履歴の項目で受けるテストを決める（読むだけ。何も書かない）。
 *  - この項目でテストを終えていれば、その結果を見せる
 *  - 今日始めたテストの途中か、全部の問題に答えてあるテスト（別の日でも）なら、続きから
 *  - それ以外は、新しいテスト
 */
function openCheck(entry: number, unitId: string, today: DateStr): CheckStart {
  const practice = new Map((course.content.get(unitId)?.questions ?? []).filter((q) => q.pool === 'practice').map((q) => [q.id, q]));
  const p = getProgress();
  const epoch = recordEpochs.get(qualification.id);
  // 開き方の決まりは store/checkSession.ts の decideCheckOpening（テストは tests/check-flow.test.ts）
  const opening = decideCheckOpening(checkSessions.get(entry), {
    qualification: qualification.id,
    unitId,
    today,
    epoch,
    isCheckQuestion: (qid) => practice.has(qid),
    lastAnswered: (qid) => p.questions[qid]?.lastDate,
  });
  if (opening.kind === 'result') {
    const { record } = opening;
    return { items: [], day: record.day, epoch: record.epoch, id: record.id, done: { view: record.result, answers: record.answers, stale: opening.stale } };
  }
  if (opening.kind === 'resume') {
    const { record } = opening;
    const items = record.questionIds.flatMap((qid) => practice.get(qid) ?? []).map((q) => ({ question: q, unitId }));
    return { items, day: record.day, epoch: record.epoch, id: record.id, initial: { index: record.index, answers: record.answers } };
  }
  const items = pickCheckQuestions(course, p, unitId, rng, today).map((q) => ({ question: q, unitId }));
  return { items, day: today, epoch, id: newCheckId(Date.now(), Math.random), ...(opening.dropped ? { dropped: opening.dropped } : {}) };
}

/**
 * changed は、受けている途中で進み具合の記録が変わったために、作り直したテストのとき（知らせを出す）。
 * onChanged は、それに気づいたときに呼ぶ（このテストをやめて、新しいテストを作り直す）
 */
function CheckRun({ id, entry, changed, onRetry, onChanged }: { id: string; entry: number; changed: boolean; onRetry: () => void; onChanged: () => void }) {
  const today = useToday();
  const p = useProgress();
  const unit = course.units.get(id);
  const [start] = useState(() => openCheck(entry, id, today));
  const [done, setDone] = useState(start.done ?? null);
  // 受けている途中で記録が変わったために作り直したテストは、1 問目をすぐには出さない（知らせを読んで、ボタンを押してから）。
  // 気づくのは、前のテストの選択肢か「結果を見る」を押したときなので、続けて押した 2 回目を、新しいテストの答えにしないため
  const [waiting, setWaiting] = useState(changed);
  // ボタンは、出してから少しの間は押せない。押していた所の下にボタンが来ることがあるので、
  // 続けて押した 2 回目がボタンに当たっても、知らせを読まないうちに新しいテストを始めないため。
  // 知らせには、出したときにフォーカスを移す（押していた選択肢が無くなるので。読み上げと、キーボードの次の移動先のため）
  const [armed, setArmed] = useState(false);
  const gateNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!waiting) return;
    gateNotice.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setArmed(true), GATE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  // ボタンを押しても、1 問目はすぐには出さない。最後に押してから少し待つ（押すたびに、待ち時間を計り直す）。
  // ボタンのあった所に 1 問目の選択肢が来ることがあるので、続けて押した 2 回目を、新しいテストの答えにしないため
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    if (!waiting || presses === 0) return;
    const timer = window.setTimeout(() => setWaiting(false), GATE_SETTLE_MS);
    const again = () => setPresses((n) => n + 1);
    window.addEventListener('pointerdown', again, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', again, true);
    };
  }, [waiting, presses]);
  // 途中だったテストを終わりにした知らせは、1 回だけ出す（覚えてあった古いテストは、ここで忘れる。再読み込みのたびには出さない）
  useEffect(() => {
    if (start.dropped) checkSessions.clear(entry);
  }, [start, entry]);
  // いまの答えと、見ている問題の番号。答えたとき・進んだとき・終えたときに、履歴の項目ごとの置き場所へ書く（store/checkSession.ts）
  const session = useRef({ answers: start.initial?.answers ?? [], index: start.initial?.index ?? 0 });
  const finished = useRef(false);
  const remember = (result?: CheckResultView) =>
    checkSessions.put(
      entry,
      {
        qualification: qualification.id,
        unitId: id,
        day: start.day,
        epoch: start.epoch,
        id: start.id,
        questionIds: start.items.map((it) => it.question.id),
        answers: session.current.answers,
        index: session.current.index,
        ...(result ? { result } : {}),
      },
      Date.now(),
    );

  if (!unit || (!done && start.items.length === 0)) {
    return (
      <div className="stack">
        <p className="notice">この単元の確認テストは準備中です。</p>
        <Link to={{ name: 'route' }} className="btn">
          学習ルートへ
        </Link>
      </div>
    );
  }

  if (!done && waiting) {
    return (
      <div className="stack stack--lg">
        <div>
          <p className="eyebrow">確認テスト</p>
          <h1 className="page-title">{unit.title}</h1>
        </div>
        <p className="notice" tabIndex={-1} ref={gateNotice}>
          進み具合の記録が変わったので、受けていたテストは終わりにしました（別のタブで、記録を消したか、バックアップから戻したためです）。
        </p>
        <button type="button" className="btn btn--primary btn--block" disabled={!armed} aria-busy={presses > 0} onClick={() => setPresses((n) => n + 1)}>
          新しいテストを始める
        </button>
      </div>
    );
  }

  if (!done) {
    return (
      <QuizRunner
        items={start.items}
        initial={start.initial}
        header={
          <div className="stack">
            <div>
              <p className="eyebrow">確認テスト</p>
              <h1 className="page-title">{unit.title}</h1>
            </div>
            {start.dropped ? (
              <p className="notice">
                {start.dropped.reason === 'day'
                  ? `${formatJa(start.dropped.day)}に途中だったテストは、終わりにしました（答えた問題は、記録に入っています）。新しいテストを始めます。`
                  : '途中だったテストは、続きから始められないので、終わりにしました（進み具合の記録か、教材が変わったためです）。新しいテストを始めます。'}
              </p>
            ) : null}
          </div>
        }
        onAnswer={(index, a) => {
          // テストを始めたあとで、進み具合の記録が消された・戻された（別のタブで。このページは開いたまま）:
          // このテストの答えは、いまの記録のものとしては使えない。この答えは記録せず、テストも続けない（知らせとボタンを出す）
          if (recordEpochs.get(qualification.id) !== start.epoch) {
            onChanged();
            return;
          }
          // 答えは 1 問ごとに記録する（途中でやめても、解いた分は残る）
          update((prev) => recordCheckAnswer(course, prev, id, a, today));
          session.current = { answers: [...session.current.answers.slice(0, index), a], index };
          remember();
        }}
        onStep={(index) => {
          session.current = { ...session.current, index };
          remember();
        }}
        onFinish={(answers) => {
          // 終えるのは 1 回だけ（同じ瞬間に 2 回呼ばれても、受けた回数を 2 回分に数えない）
          if (finished.current) return;
          finished.current = true;
          // 答えは記録してあるので、ここでは単元の状態だけを決める。結果の画面に出す内容は、この時点で決めて覚える
          // 決め方は engine/checkView.ts の decideCheckFinish（テストは tests/check-flow.test.ts）:
          // 記録が消された・戻されたあとなら終えない。複製したタブでもう終えてあれば、記録は変えずに、その結果を見せる
          const epoch = recordEpochs.get(qualification.id);
          let decided: CheckFinish | undefined;
          update((prev) => {
            decided = decideCheckFinish(course, prev, id, answers, { id: start.id, epoch: start.epoch }, { today, epoch });
            return decided.kind === 'finished' ? decided.progress : prev;
          });
          if (!decided) return;
          if (decided.kind === 'changed') {
            onChanged();
            return;
          }
          const { view } = decided;
          session.current = { answers, index: answers.length - 1 };
          remember(view);
          setDone({ view, answers });
          window.scrollTo(0, 0);
        }}
      />
    );
  }

  const { view } = done;
  // 間違えた問題（教材が新しくなって無くなった問題は、出さない）。もう終えてあったテストの結果（複製したタブ）では出さない:
  // 記録にあるのは、はじめに終えたタブの点数で、このタブの答えは、それと違うことがある
  const missed = view.repeated ? [] : done.answers.filter((a) => !isCorrect(course, a)).flatMap((a) => lookup(course, a.questionId)?.question ?? []);
  const repeatedNote = view.repeated ? <p className="small muted">このテストは、もう終えてあります（別のタブなどで）。そのときの結果を出しています。</p> : null;
  const missedList =
    missed.length > 0 ? (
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
    ) : null;
  const short = Math.max(1, view.need - view.correct);
  // 始めた日より後に終えたテスト（全部に答えてから、別の日に「結果を見る」を押した。0 時をまたいだ）: 間違えた問題の出し直しは、
  // 答えた日の次の日からなので、「明日」とは書かない
  const late = finishedLate(start.day, view);

  // 前の日に終えたテストの結果（「戻る」などで開いた）と、答えがいまの進み具合に入っていないテストの結果（別のタブで記録を消した・戻したあと。
  // 結果の画面を開いたままのときは、記録の代で気づく）: その日の結果だけを見せる。次にやることは、いまの状態に合う単元のページに任せる
  const stale = done.stale || recordEpochs.get(qualification.id) !== start.epoch;
  if (view.doneOn !== today || stale) {
    return (
      <div className="stack stack--lg">
        <div>
          <p className="eyebrow">確認テストの結果（{formatJa(view.doneOn)}）</p>
          <h1 className="page-title">{unit.title}</h1>
        </div>
        <div className="card stack">
          <Score correct={view.correct} total={view.total} />
          {/* 合格済みの単元の受け直しで届かなかった回（kept）には、「あとN問」を出さない（合格の扱いは変わっていない） */}
          {view.passed ? (
            <p>
              <span className="chip chip--good">合格</span>
            </p>
          ) : view.kind !== 'kept' ? (
            <p>
              <span className="chip chip--warn">あと{short}問</span>
            </p>
          ) : null}
          <p>{formatJa(view.doneOn)}に受けたテストの結果です。この単元のいまの状態は、単元のページで確かめられます。</p>
          {repeatedNote}
          {missedList}
        </div>
        <div className="stack">
          <Link to={{ name: 'unit', id }} className="btn btn--primary btn--block">
            単元のページへ
          </Link>
          <Link to={{ name: 'home' }} className="btn btn--block">
            今日の一歩へ
          </Link>
        </div>
      </div>
    );
  }

  const status = unitProgress(p, id).status;
  const prereq = view.prereq ? course.units.get(view.prereq) : undefined;

  return (
    <div className="stack stack--lg">
      <div>
        <p className="eyebrow">確認テストの結果</p>
        <h1 className="page-title">{unit.title}</h1>
      </div>
      <div className="card stack">
        <Score correct={view.correct} total={view.total} />
        {view.passed ? (
          <>
            <p>
              <span className="chip chip--good">合格</span>
            </p>
            {view.kind === 'support' ? (
              <p>補習は確認できました。もとの単元に戻りましょう。</p>
            ) : view.kind === 'mastered' ? (
              <p>すでに定着している単元です。この調子です。</p>
            ) : (
              <p>
                明日以降の復習に「定着チェック」（{late ? 'このテスト' : '今日'}とは別の{RULES.confirmSize}問）が出ます。日を空けても解ければ、この単元は<b>定着</b>です。
              </p>
            )}
          </>
        ) : view.kind === 'kept' ? (
          // すでに合格・定着している単元を、練習で受け直して届かなかった: 合格の扱いは変えない（下げるのは定着チェックだけ）
          <p>
            この単元は合格済みです。今回は{view.need}問に届きませんでしたが、合格の扱いは変わりません。{late ? '間違えた問題は、答えた日の次の日から、復習に出ます。' : '間違えた問題は、明日の復習に出ます。'}
          </p>
        ) : (
          <>
            <p>
              <span className="chip chip--warn">あと{short}問</span>
            </p>
            <p>
              合格は{view.need}問以上です。{late ? '間違えた問題は、答えた日の次の日から、復習に出ます。' : '間違えた問題は明日の復習にも出ます。'}
              いま、教材の該当箇所と要点を見直してから、もう一度挑戦しましょう（まだ出ていない問題を優先して出します）。
            </p>
            {status === 'passed' || status === 'mastered' ? <p className="small muted">このテストのあとで、この単元は合格しています。</p> : null}
            {view.twice ? (
              <p className="notice notice--accent">
                2回続けて届かないときは、説明の合う教材に替えるのが近道です。単元ページの「合わなかったら・別の角度から」を試してみてください。
                {prereq ? `前提の単元「${prereq.title}」に戻るのも有効です。` : ''}
              </p>
            ) : null}
          </>
        )}
        {repeatedNote}
        {missedList}
      </div>
      {view.passed ? (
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
