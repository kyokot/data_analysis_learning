/**
 * 学ぶ資格を選ぶ・切り替える。
 * 資格を選ぶ前（開いている資格が無く、教材も無いとき）にも開くので、ここでは教材（course など）を読まないこと。
 * 読むのは、資格の一覧（src/qualifications.ts）と、この端末にある資格ごとの記録だけ。
 */
import { APP_NAME, APP_TAGLINE } from '../config.ts';
import { selectableQualifications, type QualificationMeta } from '../qualifications.ts';
import { summarizeProgress } from '../store/persistence.ts';
import { switchQualification } from '../store/session.ts';
import { previewEnabled } from '../store/storage.ts';
import { recordOf, useActiveQualification, useProgress } from '../store/store.ts';
import { Link } from '../ui/router.tsx';

/** この端末にある、その資格の記録のひとこと（学習を始めた記録だけ。無ければ null） */
function recordLine(q: QualificationMeta): string | null {
  const p = recordOf(q.id);
  if (!p?.settings.onboarded) return null;
  const s = summarizeProgress(p);
  const last = s.lastStudiedOn ? `最後の学習日 ${s.lastStudiedOn.replaceAll('-', '/')}` : `始めた日 ${s.createdOn.replaceAll('-', '/')}`;
  return `この端末に記録があります（合格した単元 ${s.passedUnits}・解いた問題 ${s.answered}問・${last}）。`;
}

function Item({ q, open }: { q: QualificationMeta; open: boolean }) {
  const record = recordLine(q);
  return (
    <li className="card stack" data-qualification={q.id}>
      <div className="row">
        <h2 className="section-title">{q.name}</h2>
        {open ? <span className="chip chip--accent">いま開いています</span> : null}
        {q.status === 'draft' ? <span className="chip chip--warn">作成中</span> : null}
        {q.status === 'hidden' ? <span className="chip">公開前</span> : null}
      </div>
      <p className="small">{q.tagline}</p>
      {q.status === 'draft' && q.draftNote ? <p className="notice small">{q.draftNote}</p> : null}
      {record ? <p className="small muted">{record}</p> : null}
      {open ? (
        <Link to={{ name: 'home' }} className="btn btn--block">
          このまま続ける
        </Link>
      ) : (
        <button type="button" className="btn btn--primary btn--block" onClick={() => void switchQualification(q.id)}>
          {record ? 'この資格の続きから学ぶ' : 'この資格で学ぶ'}
        </button>
      )}
    </li>
  );
}

export function ChooserPage() {
  const active = useActiveQualification();
  // 記録が変わったら（別のタブでの学習や復元）、一覧の記録のひとことも描き直す
  const p = useProgress();
  const list = selectableQualifications(previewEnabled());
  const onboarded = active !== null && p.settings.onboarded;

  return (
    <div className="stack stack--lg">
      {active ? (
        <div className="stack">
          <p className="eyebrow">{onboarded ? <Link to={{ name: 'library' }}>資料室</Link> : <Link to={{ name: 'home' }}>はじめに戻る</Link>}</p>
          <h1 className="page-title">学ぶ資格を選ぶ</h1>
          <p className="muted small">切り替えても、どの資格の記録も消えません。記録は資格ごとに、この端末に残ります。</p>
        </div>
      ) : (
        <div className="hero">
          <p className="eyebrow">{APP_TAGLINE}</p>
          <h1 className="hero__title">学ぶ資格を選ぶ</h1>
          <p>
            {APP_NAME}は、資格試験の独学を案内する非公式のサイトです。毎日の<b>次の一歩を1つだけ</b>示し、無料の教材を読んだあとに確認テストで定着を確かめます。
          </p>
          <p className="small">資格はあとから切り替えられます。切り替えても、どの資格の記録も消えません。</p>
        </div>
      )}

      <ul className="stack">
        {list.map((q) => (
          <Item key={q.id} q={q} open={active?.id === q.id} />
        ))}
      </ul>

      <p className="small muted">
        前の端末やブラウザで使っていた人は、<Link to={{ name: 'data' }}>バックアップのファイルから記録を読み込めます</Link>。
      </p>
      {active ? null : <p className="small muted">{APP_NAME}は、個人が作成した非公式の学習支援サイトです。各試験の実施団体とは関係がありません。問題はオリジナルで、合格を保証するものではありません。</p>}
    </div>
  );
}
