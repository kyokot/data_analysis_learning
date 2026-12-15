import { useMemo } from 'react';
import { course, qualification } from '../content/index.ts';
import { diffDays } from '../engine/dates.ts';
import { unitProgress } from '../engine/model.ts';
import { blueprintFor, computePace, computeReadiness, doneUnitIds, mockPercent, pendingRefreshers, planToday, type Readiness, type Step } from '../engine/planner.ts';
import { statementCount } from '../engine/statements.ts';
import { isPersisted, useProgress } from '../store/store.ts';
import { watchesVideo } from '../ui/common.tsx';
import { reviewRng } from '../engine/select.ts';
import { useReviewTurn } from '../store/reviewTurn.ts';
import { paceLine } from '../ui/paceText.ts';
import { deferredHomeNote } from '../ui/reviewText.ts';
import { cardCounts, startedUnitIds, todayCardCount } from '../engine/cards.ts';
import { clock } from '../ui/clock.ts';
import { flashFor } from '../ui/flash.ts';
import { useNow, useToday } from '../ui/hooks.ts';
import { entrySettled, Link, useEntry, type Route } from '../ui/router.tsx';
import { goalLabel, goalTitle, mockName, passWording, ratioJa, routeGrades } from '../ui/wording.ts';

interface StepView {
  eyebrow: string;
  title: string;
  body: string;
  cta: string;
  to: Route;
}

function describe(step: Step, p: ReturnType<typeof useProgress>, ready: Readiness): StepView {
  const texts = qualification.texts;
  switch (step.kind) {
    case 'review': {
      const confirms = step.plan.confirms.map((c) => course.units.get(c.unitId)?.title ?? '').filter(Boolean);
      const parts: string[] = [];
      const maint = step.plan.maintenance.map((m) => course.units.get(m.unitId)?.title ?? '').filter(Boolean);
      if (confirms.length) parts.push(`定着チェック: ${confirms.join('・')}`);
      if (maint.length) parts.push(`おさらい: ${maint.join('・')}`);
      if (step.plan.retries.length) parts.push(`間違えた問題の出し直し ${step.plan.retries.length}問`);
      return {
        eyebrow: '復習',
        title: `今日の復習（${step.questions}問）`,
        body: `${parts.join('／')}。忘れかけた頃に思い出すのが、いちばん記憶に残ります。${deferredHomeNote(step.plan)}`,
        cta: '復習を始める',
        to: { name: 'review' },
      };
    }
    case 'unit': {
      const u = course.units.get(step.unitId)!;
      const up = unitProgress(p, u.id);
      const refresh = pendingRefreshers(course, p, u);
      return step.phase === 'start'
        ? {
            eyebrow: '次の単元',
            title: u.title,
            body: `目安${u.minutes}分。${watchesVideo(u.id) ? '無料の講義動画を見て' : '無料教材を読んで'}、5問の確認テストまで進みます。${refresh.length ? `${texts.refresherLead ?? '不安があれば'}、先に補習「${refresh[0]!.title}」を。` : ''}`,
            cta: 'この単元を始める',
            to: { name: 'unit', id: u.id },
          }
        : {
            eyebrow: '学習中の単元',
            title: u.title,
            body: up.passedOn
              ? '定着チェックに届かなかったので、学習中に戻しました。教材と要点を見直して、確認テストからやり直しましょう。'
              : up.attempts > 0
                ? `確認テストは${up.lastCheck?.correct ?? 0}/${up.lastCheck?.total ?? 5}問でした。解説と教材を見直して、もう一度挑戦しましょう。`
                : `教材を${watchesVideo(u.id) ? '見終えたら' : '読み終えたら'}、確認テストへ進みましょう。`,
            cta: '続きから',
            to: { name: 'unit', id: u.id },
          };
    }
    case 'mock': {
      const bp = blueprintFor(course, step.grade);
      const base = bp ? `${bp.questions}問・${bp.minutes}分。` : '';
      const name = mockName(qualification, step.grade, bp);
      if (step.reason === 'milestone') {
        // 腕試しの模試は、目標より下の級を終えたところで出る。次に進む級の名前を添える
        const grades = routeGrades(qualification, p.settings.goal);
        const here = goalLabel(qualification, step.grade);
        const onward = goalLabel(qualification, grades[grades.indexOf(step.grade) + 1] ?? p.settings.goal);
        return { eyebrow: '腕試し', title: `${name}を受けてみる`, body: `${here}の範囲をひととおり終えました。${base}${onward}へ進む前に、土台が固まっているかを確かめられます（あとで受けても構いません）。`, cta: '模試のページへ', to: { name: 'mock' } };
      }
      if (step.reason === 'first')
        return { eyebrow: '総仕上げ', title: `${name}を受ける`, body: `全単元の確認テストに合格しました。${base}まだ見ていない模試専用の問題で、初見の実力を確かめます。`, cta: '模試のページへ', to: { name: 'mock' } };
      return { eyebrow: '総仕上げ', title: `${name}にもう一度挑戦`, body: `${base}弱点を補強したら、もう一度測りましょう。`, cta: '模試のページへ', to: { name: 'mock' } };
    }
    case 'weak': {
      const names = step.unitIds.map((id) => course.units.get(id)?.title ?? '').slice(0, 4);
      return {
        eyebrow: '弱点の補強',
        title: '模試で落とした単元を補強する',
        body: `${names.join('・')}${step.unitIds.length > 4 ? ' ほか' : ''}。単元の教材を見直してから、補強ドリルで確かめます。`,
        cta: '補強ドリル（10問）',
        to: { name: 'drill' },
      };
    }
    case 'ready': {
      const bp = blueprintFor(course, step.grade);
      return {
        eyebrow: '受験の目安',
        title: '受験の目安に届きました',
        body: `全単元に合格し、${mockName(qualification, step.grade, bp)}で${ratioJa(bp?.safeLine ?? 80)}を超えました。${texts.externalLabel}で初見の実力を最終確認し、受験を申し込みましょう。`,
        cta: '受験ガイドを見る',
        to: { name: 'guide' },
      };
    }
    case 'rest':
      // この先の単元の教材が、まだできていないとき（作成中の資格）
      if (step.unready)
        return {
          eyebrow: '今日の分',
          title: 'この先の単元は準備中です',
          body:
            ready.available > 0
              ? `いま学べる${ready.available}単元は、ひととおり終えました。残りの${step.unready}単元は、教材ができしだい学べるようになります。それまでは、復習と暗記カードで定着させましょう。`
              : 'この資格の教材は、いま作っているところです。できた単元から、順に学べるようになります。',
          cta: 'ルートを見る',
          to: { name: 'route' },
        };
      return { eyebrow: '今日の分', title: '今日やることは終わりです', body: '定着チェックは明日以降に出ます。余力があれば、ルートから好きな単元を復習できます。', cta: 'ルートを見る', to: { name: 'route' } };
  }
}

export function Home() {
  const p = useProgress();
  const today = useToday();
  // 復習の組み方は、日付・記録・目印で決まる（下のナビ・ルート・実際の復習と同じ組み方になる）
  const turn = useReviewTurn();
  const steps = useMemo(() => planToday(course, p, today, reviewRng(p, today, turn)), [p, today, turn]);
  const pace = useMemo(() => computePace(course, p, today), [p, today]);
  const ready = useMemo(() => computeReadiness(course, p), [p]);
  const first = describe(steps[0]!, p, ready);
  const rest = steps.slice(1).map((s) => describe(s, p, ready));
  const bp = blueprintFor(course, ready.goal);
  const todayLog = p.days[today];
  const needBackup = ready.done > 0 && (!p.lastBackupOn || diffDays(p.lastBackupOn, today) > 14);

  const paceText = paceLine(pace, ready, p.settings.minutesPerDay);
  // 直前の操作の知らせ（最初の画面でバックアップから始めた直後に 1 回だけ出す）
  const entry = useEntry();
  const flash = flashFor(entrySettled() ? entry : null);

  return (
    <div className="stack stack--lg">
      <div className="hero">
        <p className="eyebrow">目標: {goalTitle(qualification, ready.goal)}</p>
        <div className="meter" role="img" aria-label={`${ready.total}単元のうち${ready.done}単元に合格、そのうち${ready.mastered}単元が定着`}>
          <span className="meter__a" style={{ width: `${(ready.mastered / Math.max(1, ready.total)) * 100}%` }} />
          <span className="meter__b" style={{ width: `${((ready.done - ready.mastered) / Math.max(1, ready.total)) * 100}%` }} />
        </div>
        <p className="hero__meta">{paceText}</p>
      </div>

      {flash ? (
        <p className="notice" role="status">
          {flash}
        </p>
      ) : null}

      {!isPersisted() ? <p className="notice notice--warn">このブラウザでは進み具合を保存できません（プライベートブラウズなど）。ページを閉じると記録が消えます。</p> : null}

      <MockInProgress />

      <section className="step-card" aria-labelledby="today-step">
        <p className="eyebrow">今日の一歩｜{first.eyebrow}</p>
        <h1 className="step-card__title" id="today-step">
          {first.title}
        </h1>
        <p>{first.body}</p>
        <Link to={first.to} className="btn btn--primary btn--block">
          {first.cta}
        </Link>
      </section>

      <CardsNudge />
      <StatementsNudge />

      {rest.length > 0 ? (
        <section className="card stack" aria-labelledby="after-step">
          <h2 className="section-title" id="after-step">
            そのあと
          </h2>
          <ol className="step-list">
            {rest.map((s, i) => (
              <li key={i}>
                <span className="step-list__n num">{i + 2}</span>
                <div className="step-list__body">
                  <p className="small muted">{s.eyebrow}</p>
                  <p>
                    <Link to={s.to}>{s.title}</Link>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section className="stats" aria-label="進み具合の要約">
        <div className="stat">
          <p className="stat__label">合格した単元</p>
          <p className="stat__value num">
            {ready.done}
            <small> / {ready.total}</small>
          </p>
        </div>
        <div className="stat">
          <p className="stat__label">直近の模試</p>
          <p className="stat__value num">
            {ready.lastMock ? mockPercent(ready.lastMock) : '—'}
            <small>{ready.lastMock ? `% ${bp ? `（${passWording(bp).brief}）` : ''}` : ' 未受験'}</small>
          </p>
        </div>
        <div className="stat">
          <p className="stat__label">今日解いた問題</p>
          <p className="stat__value num">
            {todayLog?.answered ?? 0}
            <small> 問</small>
          </p>
        </div>
      </section>

      {needBackup ? (
        <p className="notice">
          進み具合はこの端末のブラウザにだけ保存されています。ブラウザのデータ消去や機種変更に備えて、<Link to={{ name: 'data' }}>ファイルに保存</Link>しておくと安心です。
        </p>
      ) : null}
    </div>
  );
}

/** 受験中の模試があるときの知らせ。時計は閉じている間も進むので、「今日」からも戻れるようにする（文は模試のページと同じ） */
function MockInProgress() {
  const p = useProgress();
  const m = p.activeMock;
  // 残り時間を 1 秒ごとに進める（模試が無いときは、ほとんど動かさない）
  const now = useNow(m ? 1000 : 60_000);
  if (!m) return null;
  const over = m.endsAt <= now;
  return (
    <section className="card stack" aria-labelledby="mock-in-progress">
      <p className="eyebrow">受験中の模試</p>
      <h2 className="section-title" id="mock-in-progress">
        {mockName(qualification, m.grade, blueprintFor(course, m.grade))}が途中です
      </h2>
      {over ? (
        <p>時間切れです。答えたところまでを採点して、結果を見られます。</p>
      ) : (
        <p>
          残り時間 <span className="num">{clock(m.endsAt - now)}</span>
          （時計は止まりません）。
        </p>
      )}
      <Link to={{ name: 'mockrun' }} className="btn btn--block">
        {over ? '採点して結果を見る' : '再開する'}
      </Link>
    </section>
  );
}

/** 一問一答（○×）への入口。確認テストに合格した単元に、出せる記述があるときだけ出す */
function StatementsNudge() {
  const p = useProgress();
  const n = useMemo(() => doneUnitIds(course, p).reduce((sum, id) => sum + statementCount(course, id), 0), [p]);
  if (n === 0) return null;
  return (
    <Link to={{ name: 'ox' }} className="card row row--between" style={{ textDecoration: 'none', color: 'inherit' }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="eyebrow">スキマ時間に</p>
        <p style={{ fontWeight: 700 }}>一問一答（○×）</p>
        <p className="small muted">合格した単元の問題の選択肢を、1つずつ「正しいか、誤りか」で確かめる（1回10問）。</p>
      </div>
      <span className="btn" style={{ minHeight: 44, padding: '6px 14px' }}>
        解く
      </span>
    </Link>
  );
}

/** スキマ時間の暗記カードへの入口 */
function CardsNudge() {
  const p = useProgress();
  const today = useToday();
  const c = cardCounts(course, p, startedUnitIds(course, p), today);
  if (c.total === 0) return null;
  // 暗記カードのページの「今日のカード」と同じ枚数
  const n = todayCardCount(course, p, today);
  return (
    <Link to={{ name: 'cards' }} className="card row row--between" style={{ textDecoration: 'none', color: 'inherit' }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <p className="eyebrow">スキマ時間に</p>
        <p style={{ fontWeight: 700 }}>暗記カード{n > 0 ? `（今日 ${n}枚）` : ''}</p>
        <p className="small muted">読む時間がないときは、カードをめくるか流し見で。</p>
      </div>
      <span className="btn" style={{ minHeight: 44, padding: '6px 14px' }}>
        めくる
      </span>
    </Link>
  );
}
