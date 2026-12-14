import { useEffect, useState, type ReactNode } from 'react';
import { APP_NAME } from './config.ts';
import { course, qualification } from './content/index.ts';
import { buildReview, reviewQuestionCount } from './engine/select.ts';
import { clearAway } from './engine/progress.ts';
import { Home } from './pages/Home.tsx';
import { AboutPage, DataPage, FiguresPage, GuidePage, LibraryPage } from './pages/LibraryPages.tsx';
import { MockHub, MockResultPage, MockRun } from './pages/MockPages.tsx';
import { ProgressPage } from './pages/ProgressPage.tsx';
import { CheckPage, DrillPage, ReviewPage } from './pages/QuizPages.tsx';
import { RoutePage } from './pages/RoutePage.tsx';
import { ScopePage } from './pages/ScopePage.tsx';
import { StatementPage } from './pages/StatementPage.tsx';
import { TablesPage } from './pages/TablesPage.tsx';
import { CardsHub, FlashRun } from './pages/CardsPage.tsx';
import { ChooserPage } from './pages/ChooserPage.tsx';
import { UnitPage } from './pages/UnitPage.tsx';
import { Welcome } from './pages/Welcome.tsx';
import { canSwitchQualification, useSession } from './store/session.ts';
import { getProgress, update, useProgress } from './store/store.ts';
import { rng, watchesVideo } from './ui/common.tsx';
import { useToday } from './ui/hooks.ts';
import { Link, navigate, useRoute, type Route } from './ui/router.tsx';

const ICONS: Record<string, ReactNode> = {
  home: <path d="M12 3v18M12 5h7l-2 3 2 3h-7M12 12H6l-2 2.5L6 17h6" />,
  route: <path d="M6 20a2 2 0 100-4 2 2 0 000 4zm12-12a2 2 0 100-4 2 2 0 000 4zM6 16V9a3 3 0 013-3h7M18 8v7a3 3 0 01-3 3H8" />,
  cards: <path d="M8 5h11a1 1 0 011 1v11a1 1 0 01-1 1H8a1 1 0 01-1-1V6a1 1 0 011-1zM4 8v11a1 1 0 001 1h11M10.5 11.5h6M10.5 14h4" />,
  mock: <path d="M9 4h6v3H9zM7 5.5H5.5v15h13v-15H17M9 12l2 2 4-4M9 17h6" />,
  progress: <path d="M5 20V11M12 20V5M19 20v-6M3 20h18" />,
  library: <path d="M5 4h5v16H5zM10 4h4v16h-4zM15.5 6.5l3.5-1 3 13.5-3.5 1z" />,
};

const NAV: { key: string; label: string; to: Route; match: Route['name'][] }[] = [
  { key: 'home', label: '今日', to: { name: 'home' }, match: ['home', 'review'] },
  { key: 'route', label: 'ルート', to: { name: 'route' }, match: ['route', 'unit', 'check', 'drill', 'ox'] },
  { key: 'cards', label: 'カード', to: { name: 'cards' }, match: ['cards', 'flash'] },
  { key: 'mock', label: '模試', to: { name: 'mock' }, match: ['mock', 'mockrun', 'result'] },
  { key: 'progress', label: '進み具合', to: { name: 'progress' }, match: ['progress'] },
  { key: 'library', label: '資料室', to: { name: 'library' }, match: ['library', 'guide', 'data', 'about', 'figures', 'tables', 'scope', 'switch'] },
];

/** 問題を解いている間は、ナビを隠して集中できるようにする */
const FOCUS: Route['name'][] = ['check', 'review', 'drill', 'ox', 'mockrun', 'flash'];

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case 'home':
      return <Home />;
    case 'route':
      return <RoutePage />;
    case 'unit':
      return <UnitPage id={route.id} />;
    case 'check':
      return <CheckPage id={route.id} />;
    case 'review':
      return <ReviewPage />;
    case 'drill':
      return <DrillPage id={route.id} />;
    case 'ox':
      return <StatementPage id={route.id} />;
    case 'mock':
      return <MockHub />;
    case 'mockrun':
      return <MockRun />;
    case 'result':
      return <MockResultPage id={route.id} />;
    case 'progress':
      return <ProgressPage />;
    case 'library':
      return <LibraryPage />;
    case 'guide':
      return <GuidePage />;
    case 'data':
      return <DataPage />;
    case 'about':
      return <AboutPage />;
    case 'figures':
      return <FiguresPage />;
    case 'tables':
      return <TablesPage id={route.id} />;
    case 'scope':
      return <ScopePage />;
    case 'cards':
      return <CardsHub unitId={route.id} />;
    case 'flash':
      return <FlashRun />;
    case 'switch':
      return <ChooserPage />;
  }
}

/** 外部教材から戻ってきたときの声かけ */
function AwaySheet({ route }: { route: Route }) {
  const p = useProgress();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const check = () => {
      const away = getProgress().away;
      if (!away || document.visibilityState !== 'visible') return;
      const elapsed = Date.now() - away.at;
      if (elapsed > 24 * 3600_000) update(clearAway);
      else if (elapsed > 15_000) setVisible(true);
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  const away = p.away;
  const unit = away ? course.units.get(away.unitId) : undefined;
  if (!visible || !away || !unit || FOCUS.includes(route.name)) return null;
  const close = () => {
    update(clearAway);
    setVisible(false);
  };
  const hasCheck = course.content.has(unit.id);
  return (
    <div className="sheet" role="dialog" aria-label="おかえりなさい">
      <div className="sheet__inner">
        <p>
          <b>おかえりなさい。</b>「{unit.title}」の教材は{watchesVideo(unit.id) ? '見終わりましたか？ 見た内容は' : '読めましたか？ 読んだ内容は'}、思い出して使うと定着します。
        </p>
        <div className="row">
          {hasCheck ? (
            <button type="button" className="btn btn--primary" onClick={() => { close(); navigate({ name: 'check', id: unit.id }); window.scrollTo(0, 0); }}>
              確認テストへ
            </button>
          ) : null}
          <button
            type="button"
            className="btn"
            onClick={() => {
              close();
              navigate({ name: 'unit', id: unit.id });
              window.setTimeout(() => document.getElementById('points')?.scrollIntoView({ block: 'start' }), 60);
            }}
          >
            先に要点を見る
          </button>
          <button type="button" className="btn btn--ghost" onClick={close}>
            まだ途中
          </button>
        </div>
      </div>
    </div>
  );
}

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 26 26" aria-hidden="true">
      <path d="M12 2v22" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d="M12 4h9l3 3.5-3 3.5h-9z" fill="var(--accent)" />
      <path d="M12 13H5l-3 3 3 3h7z" fill="var(--ink-3)" />
    </svg>
  );
}

/** 教材が入る前の画面（資格を選ぶ・読み込み中・読み込めなかったとき）の枠。教材を読まない */
function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`shell${className ? ` ${className}` : ''}`}>
      <header className="topbar">
        <div className="topbar__inner">
          <span className="brand">
            <BrandMark />
            {APP_NAME}
            <span className="brand__sub">非公式</span>
          </span>
        </div>
      </header>
      <main className="main">{children}</main>
    </div>
  );
}

/** 教材を読み込めなかったとき（通信が切れている、サイトが新しくなって古いファイルが消えた、など） */
function LoadError() {
  return (
    <Frame>
      <section className="card stack" role="alert">
        <h1 className="page-title">教材を読み込めませんでした</h1>
        <p>通信の状態を確かめてから、もう一度読み込んでください。サイトが新しくなった直後にも、この画面が出ることがあります。</p>
        <p className="small muted">これまでの記録は、この端末に残っています。</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          再読み込み
        </button>
      </section>
    </Frame>
  );
}

/**
 * アプリの入口。資格の教材が入ってから、画面全体（App）を描く。
 * 資格が変わったら key で作り直し、前の資格の教材から作った状態を残さない。
 * まだ資格を選んでいないとき（none）は、資格を選ぶ画面を出す。「バックアップから続きを始める」も開ける
 * （どちらも教材を読まないページ。選べる資格が 1 つだけのうちは、none にならない）。
 */
export function Root() {
  const session = useSession();
  const route = useRoute();
  // ブラウザのタブに出す名前: 資格を開いている間は、その資格の名前（例: 統計みちしるべ）
  const title = session.status === 'ready' ? qualification.appName : APP_NAME;
  useEffect(() => {
    document.title = title;
  }, [title]);
  if (session.status === 'ready') return <App key={session.id} />;
  if (session.status === 'error') return <LoadError />;
  if (session.status === 'none') return <Frame>{route.name === 'data' ? <DataPage /> : <ChooserPage />}</Frame>;
  // 読み込みはふつう一瞬で終わるので、しばらくは何も出さない（長引いたときだけ案内を出す）
  return (
    <Frame className="shell--wait">
      <p className="muted" role="status">
        教材を読み込んでいます…
      </p>
    </Frame>
  );
}

function App() {
  const route = useRoute();
  const p = useProgress();
  const today = useToday();
  const onboarded = p.settings.onboarded;
  const focus = FOCUS.includes(route.name);
  const due = onboarded ? reviewQuestionCount(buildReview(course, p, today, rng)) : 0;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.name, 'id' in route ? route.id : '']);

  // 最初の設定の前でも開けるページ（「設定とバックアップ」は、別の端末のバックアップから始める人のため）
  const infoPage = ['about', 'guide', 'figures', 'scope', 'data', 'switch'].includes(route.name);
  // 資格の切り替えは、選べる資格が 2 つ以上あるときだけ出す
  const canSwitch = canSwitchQualification();

  return (
    <div className={`shell${focus ? ' shell--focus' : ''}`}>
      <header className="topbar">
        <div className="topbar__inner">
          <Link to={{ name: 'home' }} className="brand">
            <BrandMark />
            {qualification.appName}
            <span className="brand__sub">非公式</span>
          </Link>
          {canSwitch && !focus ? (
            <Link to={{ name: 'switch' }} className="brand-switch" aria-label="資格を切り替える" title="資格を切り替える" aria-current={route.name === 'switch' ? 'page' : undefined}>
              切り替え
            </Link>
          ) : null}
          {onboarded && !focus ? (
            <nav className="topnav" aria-label="メインメニュー">
              {NAV.map((n) => (
                <Link key={n.key} to={n.to} aria-current={n.match.includes(route.name) ? 'page' : undefined}>
                  {n.label}
                </Link>
              ))}
            </nav>
          ) : null}
          {focus ? (
            <Link to={route.name === 'mockrun' ? { name: 'mock' } : route.name === 'flash' ? { name: 'cards' } : { name: 'home' }} className="small" style={{ marginLeft: 'auto' }}>
              {route.name === 'mockrun' ? '中断して戻る' : 'やめる'}
            </Link>
          ) : null}
        </div>
      </header>

      <main className="main">{onboarded || infoPage ? <Page route={route} /> : <Welcome />}</main>

      <footer className="footer">
        <p>
          {qualification.appName}は非公式の学習支援サイトです。{qualification.texts.trademark}問題はオリジナルで、合格を保証するものではありません。
          <Link to={{ name: 'about' }}>このサイトについて</Link>
        </p>
      </footer>

      {onboarded ? (
        <nav className="tabbar" aria-label="メインメニュー">
          <ul>
            {NAV.map((n) => (
              <li key={n.key}>
                <Link to={n.to} aria-current={n.match.includes(route.name) ? 'page' : undefined}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {ICONS[n.key]}
                  </svg>
                  {n.label}
                  {n.key === 'home' && due > 0 ? (
                    <span className="tabbar__badge num" aria-label={`復習${due}問`}>
                      {due}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {onboarded ? <AwaySheet route={route} /> : null}
    </div>
  );
}
