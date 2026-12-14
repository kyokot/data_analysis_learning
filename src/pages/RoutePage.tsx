import { useMemo } from 'react';
import { course, qualification } from '../content/index.ts';
import type { Grade, Unit } from '../content/types.ts';
import { gradeUnits, isSupportUnit, unitProgress, type Progress } from '../engine/model.ts';
import { blueprintFor, isDone, latestMock, mockPercent, planToday } from '../engine/planner.ts';
import { mockAvailable } from '../engine/select.ts';
import { useProgress } from '../store/store.ts';
import { StatusChip } from '../ui/common.tsx';
import { reviewRng } from '../engine/select.ts';
import { useReviewTurn } from '../store/reviewTurn.ts';
import { useToday } from '../ui/hooks.ts';
import { Link } from '../ui/router.tsx';
import { goalFieldName, goalLabel, hasGoalChoice, mockName, routeGrades } from '../ui/wording.ts';

function Node({ unit, index, p, next }: { unit: Unit; index: number; p: Progress; next: boolean }) {
  const up = unitProgress(p, unit.id);
  const has = course.content.has(unit.id);
  return (
    <li className={`trail__item${isDone(p, unit.id) ? ' trail__item--done' : ''}`}>
      <span className={`trail__node trail__node--${up.status} num`} aria-hidden="true">
        {up.status === 'mastered' ? '✓' : index + 1}
      </span>
      <Link to={{ name: 'unit', id: unit.id }} className={`trail__link${next ? ' trail__link--next' : ''}`}>
        <span className="trail__title">{unit.title}</span>
        <span className="trail__meta">
          {next ? <span className="chip chip--accent">次はここ</span> : null}
          <StatusChip status={up.status} />
          <span>目安{unit.minutes}分</span>
          {up.lastCheck ? (
            <span className="num">
              確認テスト {up.lastCheck.correct}/{up.lastCheck.total}
            </span>
          ) : null}
          {!has ? <span>準備中</span> : null}
        </span>
      </Link>
    </li>
  );
}

function MockNode({ grade, p }: { grade: Grade; p: Progress }) {
  const bp = blueprintFor(course, grade);
  const last = latestMock(p, grade);
  if (!bp) return null;
  return (
    <li className={`trail__item${last ? ' trail__item--done' : ''}`}>
      <span className="trail__node trail__node--mock" aria-hidden="true">
        <span />
      </span>
      <Link to={{ name: 'mock' }} className="trail__link">
        <span className="trail__title">{mockName(qualification, grade, bp)}</span>
        <span className="trail__meta">
          <span>
            {bp.questions}問・{bp.minutes}分
          </span>
          {last ? <span className="num">直近 {mockPercent(last)}%</span> : mockAvailable(course, bp) ? <span>未受験</span> : <span>準備中</span>}
        </span>
      </Link>
    </li>
  );
}

export function RoutePage() {
  const p = useProgress();
  const today = useToday();
  const goal = p.settings.goal;
  const turn = useReviewTurn();
  const nextId = useMemo(() => {
    const s = planToday(course, p, today, reviewRng(p, today, turn)).find((x) => x.kind === 'unit');
    return s?.kind === 'unit' ? s.unitId : undefined;
  }, [p, today, turn]);
  const grades = routeGrades(qualification, goal);
  const choice = hasGoalChoice(qualification);
  const support = course.curriculum.units.filter((u) => isSupportUnit(course, u));
  const supportStage = course.curriculum.stages.find((s) => s.support);

  return (
    <div className="stack stack--lg">
      <div className="stack">
        <h1 className="page-title">学習ルート</h1>
        <p className="muted small">
          上から順に進みます。知っている単元は、確認テストに合格すれば先へ進めます。{choice ? `${goalFieldName(qualification)}は資料室の「設定とバックアップ」で変えられます。` : ''}
        </p>
      </div>
      {grades.map((g, gi) => {
        const units = gradeUnits(course, g);
        const stages = course.curriculum.stages.filter((s) => units.some((u) => u.stageId === s.id));
        if (stages.length === 0) return null;
        // 2 つめからは、前の級からの差分のコース（上の級の範囲は、下の級の範囲を含む）
        const title = `${goalLabel(qualification, g)}コース${gi > 0 ? `（${goalLabel(qualification, grades[gi - 1]!)}からの差分）` : ''}`;
        let n = 0;
        return (
          <section key={g} className="stack" aria-labelledby={choice ? `course-${g}` : undefined} aria-label={choice ? undefined : '学習する単元'}>
            {choice ? (
              <h2 className="section-title" id={`course-${g}`}>
                {title}
              </h2>
            ) : null}
            {stages.map((s) => (
              <div key={s.id} className="stack">
                <div>
                  <p className="eyebrow">{s.title}</p>
                  <p className="small muted">{s.description}</p>
                </div>
                <ol className="trail">
                  {units
                    .filter((u) => u.stageId === s.id)
                    .map((u) => (
                      <Node key={u.id} unit={u} index={n++} p={p} next={u.id === nextId} />
                    ))}
                  {s.id === stages[stages.length - 1]!.id ? <MockNode grade={g} p={p} /> : null}
                </ol>
              </div>
            ))}
          </section>
        );
      })}
      {support.length > 0 ? (
        <section className="card stack" aria-labelledby="support">
          <h2 className="section-title" id="support">
            {supportStage?.title ?? '補習'}（必要なときだけ）
          </h2>
          <p className="small muted">{qualification.texts.supportNote ?? 'つまずいたときに戻る場所です。必要になる単元の直前にも案内します。'}</p>
          <ul className="step-list">
            {support.map((u) => (
              <li key={u.id}>
                <div className="step-list__body">
                  <Link to={{ name: 'unit', id: u.id }}>{u.title}</Link>
                  <p className="small muted">目安{u.minutes}分</p>
                </div>
                <StatusChip status={unitProgress(p, u.id).status} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
