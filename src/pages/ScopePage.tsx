/** 出題範囲との対応: 公式の出題範囲表の用語ごとに、どの単元で扱い、何問練習できるかを示す */
import { useMemo } from 'react';
import { course, scope } from '../content/index.ts';
import { coverageLevel, termCoverage, type ScopeData } from '../content/scope.ts';
import { unitProgress } from '../engine/model.ts';
import { isDone } from '../engine/planner.ts';
import { useProgress } from '../store/store.ts';
import { Ext, Link } from '../ui/router.tsx';

export function ScopePage() {
  // 出題範囲表との対応を持たない資格では、表を出さない
  if (!scope) {
    return (
      <div className="stack">
        <p className="eyebrow">
          <Link to={{ name: 'library' }}>資料室</Link>
        </p>
        <h1 className="page-title">出題範囲との対応</h1>
        <p className="muted">この資格には、出題範囲との対応表はありません。</p>
      </div>
    );
  }
  return <ScopeTable scope={scope} />;
}

function ScopeTable({ scope }: { scope: ScopeData }) {
  const p = useProgress();
  const grades = p.settings.goal === 3 ? scope.grades : scope.grades.filter((g) => g.grade === 4);
  const table = useMemo(
    () =>
      grades.map((g) => ({
        g,
        rows: g.rows.map((r) => ({ r, terms: r.terms.map((t) => ({ t, c: termCoverage(course, r, t) })) })),
      })),
    [grades],
  );

  return (
    <div className="stack stack--lg">
      <div className="stack">
        <p className="eyebrow">
          <Link to={{ name: 'library' }}>資料室</Link>
        </p>
        <h1 className="page-title">出題範囲との対応</h1>
        <p className="small muted">
          統計検定の公式「出題範囲表」の用語（学習しておくべき用語）ごとに、このサイトのどの単元で学べるか、問題で何問練習できるかをまとめました（{scope.checkedOn}に公式サイトで確認）。
          用語は公式の表記のまま載せています。各項目のねらいなど詳しい内容は、公式の出題範囲表を見てください。
        </p>
        <p className="small">
          <span className="chip chip--good">問題あり</span> 練習・模試・類題のどれかで問われる　<span className="chip">要点のみ</span> 要点では説明しているが、問題はまだない
        </p>
      </div>
      {table.map(({ g, rows }) => {
        const all = rows.flatMap((x) => x.terms);
        const practiced = all.filter((x) => coverageLevel(x.c) === 'practiced').length;
        return (
          <section key={g.grade} className="stack" aria-labelledby={`scope-${g.grade}`}>
            <div className="stack" style={{ gap: 4 }}>
              <h2 className="section-title" id={`scope-${g.grade}`}>
                {g.title}
              </h2>
              <p className="small muted">
                {g.version}・用語 {all.length} 個のうち {practiced} 個を問題で練習できます。
                <Ext href={g.pdf}>公式の出題範囲表（PDF） ↗</Ext>
              </p>
            </div>
            {rows.map(({ r, terms }, i) => (
              <div key={i} className="card stack">
                <div>
                  <p className="eyebrow">{r.major}</p>
                  {r.minor ? <h3 className="section-title" style={{ fontSize: '0.9375rem' }}>{r.minor}</h3> : null}
                </div>
                <ul className="step-list">
                  {terms.map(({ t, c }) => {
                    const level = coverageLevel(c);
                    const n = c.practice + c.exam;
                    return (
                      <li key={t.label}>
                        <div className="step-list__body">
                          <p>{t.label}</p>
                          <p className="small muted num">
                            {level === 'practiced'
                              ? `練習${c.practice}問・模試${c.exam}問${c.generators ? `・類題${c.generators}種類` : ''}`
                              : level === 'mention'
                                ? '要点で説明'
                                : '未対応'}
                          </p>
                        </div>
                        <span className={`chip ${level === 'practiced' ? 'chip--good' : level === 'none' ? 'chip--warn' : ''}`}>
                          {level === 'practiced' ? (n >= 3 || c.generators ? '問題あり' : '問題あり（少なめ）') : level === 'mention' ? '要点のみ' : '未対応'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p className="small">
                  学ぶ単元:{' '}
                  {r.units.map((u, j) => (
                    <span key={u}>
                      {j > 0 ? '、' : ''}
                      <Link to={{ name: 'unit', id: u }}>{course.units.get(u)?.title ?? u}</Link>
                      {isDone(p, u) ? '（合格）' : unitProgress(p, u).status === 'learning' ? '（学習中）' : ''}
                    </span>
                  ))}
                </p>
              </div>
            ))}
          </section>
        );
      })}
      <p className="notice small">
        出題範囲表は、統計検定（一般財団法人統計質保証推進協会）の公式資料です。このサイトは非公式で、出題範囲表の解釈や単元への割り当ては当サイトによるものです。
      </p>
    </div>
  );
}
