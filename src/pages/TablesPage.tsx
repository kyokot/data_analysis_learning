/**
 * 整理の表の一覧: 各単元の要点に付けている表を、分野（ステージ）ごとに並べて見返す。
 * 表の中身は単元のページと同じ（新しい内容は無い）。どの分野を開いているかは、アドレス（#tables-<ステージ>）に持つ。
 * 単元のページから来たときのアドレスは #tables-<単元>。その単元のある分野を開き、その単元の表まで動かす。
 */
import { useEffect } from 'react';
import { course, qualification } from '../content/index.ts';
import { locateTables, stageTables } from '../engine/tables.ts';
import { FigureView } from '../ui/figures/Figure.tsx';
import { Inline } from '../ui/RichText.tsx';
import { Link, navigate } from '../ui/router.tsx';
import { lawAsOfText } from '../ui/wording.ts';

/** 単元の見出しまで動かし、フォーカスも移す（キーボードと読み上げで、続きがその単元から始まるように） */
function jumpTo(unitId: string): void {
  const heading = document.getElementById(`tables-${unitId}`);
  if (!heading) return;
  heading.scrollIntoView({ block: 'start' });
  heading.focus({ preventScroll: true });
}

export function TablesPage({ id }: { id?: string }) {
  const groups = stageTables(course);
  const total = groups.reduce((n, g) => n + g.count, 0);
  const { group: current, unitId: target } = locateTables(groups, id);
  const lawAsOf = lawAsOfText(qualification);

  // 単元のページから来たときは、その単元の表まで動かす。
  // ページを開いた直後に、App がスクロールを上に戻すので、そのあと（次の描画の前）に動かす
  useEffect(() => {
    if (!target) return;
    const handle = requestAnimationFrame(() => jumpTo(target));
    return () => cancelAnimationFrame(handle);
  }, [target]);

  if (!current) {
    return (
      <div className="stack stack--lg">
        <h1 className="page-title">整理の表の一覧</h1>
        <p>この資格の教材には、整理の表がありません。</p>
        <p>
          <Link to={{ name: 'library' }}>資料室に戻る</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="stack stack--lg">
      <div className="stack">
        <h1 className="page-title">整理の表の一覧</h1>
        <p className="muted small">
          各単元の「要点を整理する」に付けている表を、分野ごとに並べました（全部で{total}個）。中身は単元の要点と同じです。ひととおり学んだあとの見直しや、試験の前の確認に使えます。
        </p>
      </div>

      {groups.length > 1 ? (
        <div className="segmented" role="radiogroup" aria-label="分野">
          {groups.map((g) => (
            <label key={g.stage.id}>
              <input type="radio" name="tables-stage" checked={g.stage.id === current.stage.id} onChange={() => navigate({ name: 'tables', id: g.stage.id }, { replace: true })} />
              <span>
                {g.stage.title}
                <small>
                  {g.units.length}単元・{g.count}個
                </small>
              </span>
            </label>
          ))}
        </div>
      ) : null}

      {current.units.length > 3 ? (
        <details className="tables-jump">
          <summary>単元から探す（{current.units.length}単元）</summary>
          <ul className="tables-jump__list">
            {current.units.map(({ unit }) => (
              <li key={unit.id}>
                <button type="button" className="linklike" onClick={() => jumpTo(unit.id)}>
                  {unit.title}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {current.units.map(({ unit, tables }) => (
        <section key={unit.id} className="stack tables-unit" aria-labelledby={`tables-${unit.id}`} data-unit={unit.id}>
          <h2 className="section-title" id={`tables-${unit.id}`} tabIndex={-1}>
            {unit.title}
          </h2>
          <ul className="points">
            {tables.map((t, i) => (
              <li key={i}>
                <h3>
                  <Inline text={t.title} />
                </h3>
                <FigureView figure={t.figure} />
              </li>
            ))}
          </ul>
          <p className="small">
            <Link to={{ name: 'unit', id: unit.id }}>この単元の要点を読む</Link>
          </p>
        </section>
      ))}

      {lawAsOf ? <p className="muted small">{lawAsOf}</p> : null}
      <p>
        <Link to={{ name: 'library' }}>資料室に戻る</Link>
      </p>
    </div>
  );
}
