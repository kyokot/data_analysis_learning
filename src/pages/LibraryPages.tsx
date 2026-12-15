/** 資料室: 教材リスト・受験ガイド・設定とバックアップ・このサイトについて・図表ギャラリー */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { REPO_URL } from '../config.ts';
import { blindVerified, course, examGuide, qualification, scope } from '../content/index.ts';
import type { Provider, QualificationId } from '../content/types.ts';
import { isValidDateStr, toDateStr } from '../engine/dates.ts';
import { tableCount } from '../engine/tables.ts';
import { updateSettings } from '../engine/progress.ts';
import { QUALIFICATIONS } from '../qualifications.ts';
import {
  backupFileName,
  isEmbedded,
  isIOS,
  isStandalone,
  type PersistState,
  persistState,
  type ProgressSummary,
  promptInstall,
  readFileText,
  requestPersist,
  saveBackupFile,
  summarizeRestore,
  useCanInstall,
} from '../store/persistence.ts';
import { canSwitchQualification, continueFromBackup, qualificationAfterRestore } from '../store/session.ts';
import { clearFlash, setFlash } from '../ui/flash.ts';
import { type BackupFile, type BackupRecords, exportBackup, importBackup } from '../store/storage.ts';
import { isPersisted, markBackedUp, recordOf, resetActiveRecord, restoreRecords, startedRecords, update, useActiveQualification, useProgress } from '../store/store.ts';
import { typeLabel } from '../ui/common.tsx';
import { FigureView } from '../ui/figures/Figure.tsx';
import { useToday } from '../ui/hooks.ts';
import { Rich } from '../ui/RichText.tsx';
import { Ext, Link, navigate } from '../ui/router.tsx';
import { goalFieldName, hasGoalChoice, lawAsOfText, ymdJa } from '../ui/wording.ts';

const KIND: Record<Provider['kind'], string> = {
  official: '公式',
  public: '公的機関',
  university: '大学',
  textbook: 'Web教科書',
  math: '数学の学び直し',
  video: '動画',
  interactive: '触って学ぶ',
  practice: '問題演習・模試',
  data: '実データ',
};
const TIER: Record<Provider['tier'], string> = { S: '主教材', A: '補助', B: '必要に応じて' };

export function LibraryPage() {
  const kinds = Object.keys(KIND) as Provider['kind'][];
  const used = new Set(course.resources.links.map((l) => l.providerId));
  const general = course.resources.links.filter((l) => l.unitIds.length === 0);
  const canSwitch = canSwitchQualification();
  /** 要点に付けている整理の表の数。0 の資格では、一覧の入口を出さない */
  const tables = tableCount(course);
  return (
    <div className="stack stack--lg">
      <div className="stack">
        <h1 className="page-title">資料室</h1>
        <p className="muted small">学習は「今日の一歩」から進めれば足ります。ここは、試験の手続きや教材の全体像を確かめたいときの置き場です。</p>
      </div>
      <nav className="card" aria-label="資料室の項目">
        <ul className="step-list">
          <li>
            <div className="step-list__body">
              <Link to={{ name: 'guide' }}>受験ガイド</Link>
              <p className="small muted">{examGuide.summary}</p>
            </div>
          </li>
          {scope ? (
            <li>
              <div className="step-list__body">
                <Link to={{ name: 'scope' }}>出題範囲との対応</Link>
                <p className="small muted">公式の出題範囲表の用語ごとに、学ぶ単元と練習できる問題の数</p>
              </div>
            </li>
          ) : null}
          {tables > 0 ? (
            <li>
              <div className="step-list__body">
                <Link to={{ name: 'tables' }}>整理の表の一覧</Link>
                <p className="small muted">各単元の要点に付けている表（{tables}個）を、分野ごとに並べて見返す</p>
              </div>
            </li>
          ) : null}
          <li>
            <div className="step-list__body">
              <Link to={{ name: 'data' }}>設定とバックアップ</Link>
              <p className="small muted">
                {hasGoalChoice(qualification) ? `${goalFieldName(qualification)}・` : ''}1日の学習時間・受験予定日・進み具合の書き出し
              </p>
            </div>
          </li>
          {canSwitch ? (
            <li>
              <div className="step-list__body">
                <Link to={{ name: 'switch' }}>資格を切り替える</Link>
                <p className="small muted">いまは「{qualification.name}」を学んでいます。切り替えても、どの資格の記録も消えません。</p>
              </div>
            </li>
          ) : null}
          <li>
            <div className="step-list__body">
              <Link to={{ name: 'about' }}>このサイトについて</Link>
              <p className="small muted">非公式である旨・問題の作り方（AIでの作成と、監修を受けていないこと）・リンクの方針</p>
            </div>
          </li>
        </ul>
      </nav>

      <section className="stack" aria-labelledby="providers">
        <h2 className="section-title" id="providers">
          案内している無料教材
        </h2>
        <p className="small muted">各単元のページで、読む順番と読みどころを付けて案内しているサイトの一覧です。内容の著作権は各サイトにあり、当サイトはリンクで案内するだけです。</p>
        {kinds.map((k) => {
          const ps = course.resources.providers.filter((p) => p.kind === k && used.has(p.id));
          if (ps.length === 0) return null;
          return (
            <div className="card stack" key={k}>
              <h3 className="eyebrow">{KIND[k]}</h3>
              <ul className="stack">
                {ps.map((p) => (
                  <li key={p.id} className="stack" style={{ gap: 2 }}>
                    <div className="row">
                      <Ext href={p.url} style={{ fontWeight: 700 }}>
                        {p.name} ↗
                      </Ext>
                      <span className="chip">{TIER[p.tier]}</span>
                      {p.free !== 'free' ? <span className="chip chip--warn">{p.free === 'freemium' ? '一部有料' : '有料'}</span> : null}
                      {p.loginRequired === 'yes' ? <span className="chip">要登録</span> : null}
                    </div>
                    <p className="small">{p.description}</p>
                    <p className="small muted">運営: {p.operator}</p>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {course.resources.providers.length === 0 ? <p className="notice">教材リストは準備中です。</p> : null}
      </section>

      {general.length > 0 ? (
        <section className="card stack" aria-labelledby="general">
          <h2 className="section-title" id="general">
            試験全体に関わる資料・追加の演習
          </h2>
          <ul className="stack">
            {general.map((l) => (
              <li key={l.id} className="stack" style={{ gap: 2 }}>
                <div className="row">
                  <span className="chip">{typeLabel(l.type)}</span>
                  <Ext href={l.url} style={{ fontWeight: 700 }}>
                    {l.title} ↗
                  </Ext>
                </div>
                <p className="small">{l.focus}</p>
                {l.note ? <p className="small muted">{l.note}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function GuidePage() {
  const tips = qualification.texts.guideTips;
  return (
    <div className="stack stack--lg">
      <div className="stack">
        <p className="eyebrow">
          <Link to={{ name: 'library' }}>資料室</Link>
        </p>
        <h1 className="page-title">受験ガイド</h1>
        <p className="notice small">
          {examGuide.checkedOn}時点。{examGuide.basis}
        </p>
      </div>
      {examGuide.exams.map((exam) => (
        <section className="card stack" key={exam.title}>
          <h2 className="section-title">{exam.title}</h2>
          <div className="table-wrap">
            <table className="data-table">
              <tbody>
                {exam.rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td className="is-text">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {tips.length > 0 ? (
        <section className="card stack">
          <h2 className="section-title">当日までにやっておくこと</h2>
          <ul className="bullets">
            {tips.map((tip, i) => (
              <li key={i}><span>{tip}</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      {examGuide.links.length > 0 ? (
        <section className="card stack">
          <h2 className="section-title">公式ページ</h2>
          <ul className="stack">
            {examGuide.links.map((l) => (
              <li key={l.url}>
                <Ext href={l.url}>{l.title} ↗</Ext>
                {l.note ? <span className="small muted">（{l.note}）</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {examGuide.books.length > 0 ? (
        <section className="card stack">
          <h2 className="section-title">買うなら、この本</h2>
          {examGuide.booksNote ? <p className="small muted">{examGuide.booksNote}</p> : null}
          <ul className="stack">
            {examGuide.books.map((b) => (
              <li key={b.title} className="stack" style={{ gap: 2 }}>
                <p style={{ fontWeight: 700 }}>{b.title}</p>
                <p className="small muted">
                  {b.publisher}・{b.price}
                </p>
                <p className="small">{b.note}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

const SUMMARY_ROWS: [string, (s: ProgressSummary) => string][] = [
  ['始めた日', (s) => s.createdOn.replaceAll('-', '/')],
  ['最後の学習日', (s) => (s.lastStudiedOn ? s.lastStudiedOn.replaceAll('-', '/') : 'まだ')],
  ['合格した単元', (s) => `${s.passedUnits}`],
  ['解いた問題', (s) => `${s.answered}問`],
  ['模試', (s) => `${s.mocks}回`],
  ['覚えたカード', (s) => `${s.cardsLearned}枚`],
];

/** 置き換える前に、読み込む記録（と、いまの記録）を並べて見せる。caption には、どの資格の記録かを書く（1 つだけのときは省く） */
function SummaryTable({ next, current, caption }: { next: ProgressSummary; current?: ProgressSummary; caption?: string }) {
  return (
    <div className="table-wrap">
      <table className="data-table data-table--compare">
        {caption ? <caption>{caption}</caption> : null}
        <thead>
          <tr>
            <td />
            <th scope="col">読み込む記録</th>
            {current ? <th scope="col">いまの記録</th> : null}
          </tr>
        </thead>
        <tbody>
          {SUMMARY_ROWS.map(([label, f]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{f(next)}</td>
              {current ? <td>{f(current)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 結果を知らせる場所。いつも置いておき、中身だけを入れ替える（あとから足した読み上げ領域は、読まれないことがあるため） */
function Status({ text }: { text: string | null }) {
  return (
    <p role="status" className={text ? 'notice' : 'sr-only'}>
      {text ?? ''}
    </p>
  );
}

/** この端末への保存のようす（自動保存・消えにくさ・ホーム画面に追加） */
function DeviceStorage({ onboarded }: { onboarded: boolean }) {
  const [state, setState] = useState<PersistState | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const canInstall = useCanInstall();
  const standalone = isStandalone();
  const embedded = isEmbedded();
  const ios = isIOS();
  const saving = isPersisted();
  useEffect(() => {
    let alive = true;
    void persistState().then((s) => alive && setState(s));
    return () => {
      alive = false;
    };
  }, []);

  const ask = async () => {
    const s = await requestPersist();
    setState(s);
    setResult(
      s === 'persisted'
        ? '認められました。このサイトのデータは消えにくくなりました。'
        : '今回は認められませんでした。Chrome や Safari では、ブラウザが自動で決めます（ホーム画面に追加したり、よく使ったりしていると認められやすくなります）。Firefox では、確認の画面で「許可」を選ぶと認められます。ファイルへの保存もしておくと確実です。',
    );
  };

  return (
    <section className="card stack" aria-labelledby="dev">
      <h2 className="section-title" id="dev">
        この端末への保存
      </h2>
      {saving ? (
        <p className="small">
          進み具合は、問題に答えるたびにこの端末のブラウザへ自動で保存しています。サーバーには送っていません。データは小さい（数十KB）ので、容量の心配はありません。なお、プライベートブラウズ（シークレットモード）で開いているときは、そのウインドウを閉じると消えてしまうので、ふだんのウインドウで開いてください。
        </p>
      ) : (
        <p className="notice notice--warn">
          いまこの端末には保存できていません（ブラウザの設定で、サイトのデータの保存が止められているときなどに起こります）。このままだと画面を閉じると進み具合が消えてしまいます。
          {onboarded ? '上の「ファイルに保存」で書き出しておいてください。' : ''}
        </p>
      )}

      {state === 'persisted' ? (
        <p className="notice notice--accent" id="persist-status">
          消えにくい保存になっています。ブラウザが空き容量の整理をしても、このサイトのデータは残されます。
        </p>
      ) : state === 'best-effort' ? (
        <div className="stack" id="persist-status">
          <p className="small muted">いまは「ふつうの保存」です。端末の空き容量が少なくなったときなどに、ブラウザがデータを消すことがあります。</p>
          <button type="button" className="btn" onClick={() => void ask()}>
            データを消さないようブラウザに頼む
          </button>
        </div>
      ) : null}
      <Status text={result} />

      {standalone ? (
        <p className="small muted">ホーム画面に追加したアプリとして開いています。</p>
      ) : embedded ? (
        <p className="notice" id="embedded-note">
          いまは、ほかのページ（claude.ai のプレビューなど）に埋め込まれた表示で開いています。この表示のままホーム画面に追加しても、アプリとしては開けません。ホーム画面に追加するときは、公開したサイトをブラウザで直接開いてから追加してください。
        </p>
      ) : (
        <>
          {canInstall ? (
            <button type="button" className="btn" onClick={() => void promptInstall()}>
              アプリとしてホーム画面に追加
            </button>
          ) : null}
          <details>
            <summary>ホーム画面に追加すると、さらに消えにくくなります</summary>
            <div className="stack small">
              <p>
                Safari などは、サイトを<strong>7日ほど開かないと、そのサイトのデータを消すことがあります</strong>。ホーム画面に追加したアプリはこの対象外です。追加するとオフラインでも開けます。
              </p>
              <ul className="bullets">
                <li>iPhone（Safari）: 画面下の共有ボタン、または画面下の「…」→「共有」→ 一覧を下へ送って「ホーム画面に追加」→「Webアプリとして開く」が出たらオンのまま「追加」</li>
                <li>iPad（Safari）: 画面上の共有ボタン（見当たらないときは「…」→「共有」）→「ホーム画面に追加」→「Webアプリとして開く」が出たらオンのまま「追加」</li>
                <li>Android（Chrome）: 右上のメニュー →「ホーム画面に追加」または「アプリをインストール」</li>
                <li>パソコン（Chrome・Edge）: アドレスバー右端のインストールのボタン</li>
              </ul>
              {ios ? (
                <p className="notice">
                  iPhone・iPadでは、ホーム画面のアプリとSafariとで保存場所が別になります。
                  {onboarded
                    ? 'いまの進み具合を引き継ぐには、先にこのページの「ファイルに保存」で書き出し、ホーム画面のアプリを開いてから「ファイルから復元」してください。'
                    : 'ホーム画面に追加して使うときは、追加したアプリでこのページを開いてから、バックアップのファイルを選んでください。'}
                </p>
              ) : null}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

type At = 'file' | 'copy' | 'text';

/** その記録の集まりに入っている資格 */
const idsOf = (records: BackupRecords) => Object.keys(records) as QualificationId[];

/**
 * 設定とバックアップ。資格を選ぶ前（開いている資格が無いとき）にも、バックアップから始めるために開ける。
 * そのときは教材が無いので、ここでは教材（course など）を読まないこと。
 */
export function DataPage() {
  const p = useProgress();
  const active = useActiveQualification();
  const today = useToday();
  const onboarded = active !== null && p.settings.onboarded;
  const [text, setText] = useState('');
  const [message, setMessage] = useState<{ text: string; at: At } | null>(null);
  const [asking, setAsking] = useState<'reset' | null>(null);
  const [pending, setPending] = useState<{ file: BackupFile; from: string } | null>(null);
  const [copied, setCopied] = useState(false);
  /** 受験予定日の欄に入れたが、保存しなかった日付（過ぎた日付）。保存できる値を入れ直すと null に戻る */
  const [examDraft, setExamDraft] = useState<string | null>(null);
  /** 増やすと、このページを描き直す（文字列の欄を、いまこの端末にある記録で作り直すため） */
  const [, setRedraw] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const restoreBtnRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  // この端末にある記録を（ほかの資格のものも）、1 つのバックアップにまとめる。
  // ここで作るのは、画面に見せる分（入る資格の名前と、文字列の欄）。保存・コピーするときは、その時点の記録で作り直す（makeBackup）
  const records = onboarded ? startedRecords() : {};
  const backup = active && onboarded ? exportBackup(records, active.id) : '';
  const fileName = backupFileName(today);
  /** バックアップに入る資格の名前 */
  const storedNames = QUALIFICATIONS.filter((q) => records[q.id]).map((q) => `「${q.name}」`);
  // 資格が 1 つだけのときは、これまでどおりの文にする。ほかにも資格があるときだけ、どの資格の話かを書き添える
  const canSwitch = canSwitchQualification();
  const several = storedNames.length > 1 || canSwitch;

  const say = (t: string, at: At) => setMessage({ text: t, at });
  const statusAt = (at: At) => <Status text={message?.at === at ? message.text : null} />;

  /**
   * バックアップを、いまこの端末にある記録から作る（保存・コピーの操作をした時点で呼ぶ）。
   * このページを描いたときの記録で作ると、そのあと別のタブで学習した分が入らない。
   * ids は、このバックアップに入れた記録の資格（バックアップした日は、この資格の記録にだけ付ける）。
   */
  const makeBackup = () => {
    const now = active && onboarded ? startedRecords() : {};
    return { text: active ? exportBackup(now, active.id) : '', ids: idsOf(now) };
  };
  /** 文字列の欄を、いまこの端末にある記録で作り直す（すぐに描き直すので、続けて欄の文字列を選択できる） */
  const redrawOut = () => flushSync(() => setRedraw((n) => n + 1));

  // 読み込んだら確認の枠を画面に出し、フォーカスを移す（スマホではタブバーの下に隠れることがあるため）。
  // 「置き換える」ではなく枠に移すので、Enter の押し間違いで置き換わることはない。
  useEffect(() => {
    const el = confirmRef.current;
    if (!pending || !el) return;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  }, [pending]);

  const saveFile = async () => {
    setMessage(null);
    const made = makeBackup();
    const r = await saveBackupFile(made.text, fileName);
    if (r === 'downloaded') {
      markBackedUp(today, made.ids);
      say(`「${fileName}」を保存しました（ふつうは「ダウンロード」フォルダに入ります）。`, 'file');
    } else if (r === 'shared') {
      markBackedUp(today, made.ids);
      say(`「${fileName}」を書き出しました。保存した場所を覚えておいてください。`, 'file');
    } else if (r === 'cancelled') {
      say('保存をやめました。', 'file');
    } else {
      say('ファイルに保存できませんでした。下の「文字列でコピー・貼り付けする」を使ってください。', 'file');
    }
  };

  const copy = async () => {
    const made = makeBackup();
    try {
      await navigator.clipboard.writeText(made.text);
      setCopied(true);
      markBackedUp(today, made.ids);
    } catch {
      // 手動でコピーしてもらう文字列も、いまの記録で作り直してから選択する
      redrawOut();
      (document.getElementById('backup-out') as HTMLTextAreaElement | null)?.select();
      setCopied(false);
      say('自動でコピーできませんでした。選択された文字列を手動でコピーしてください。', 'copy');
    }
  };

  /** 読み込んだ内容を確かめて、置き換えるかどうかを聞く */
  const offer = (raw: string, from: string) => {
    const at: At = from === 'text' ? 'text' : 'file';
    const file = importBackup(raw);
    if (!file) {
      setPending(null);
      say(
        from === 'text'
          ? '読み込めませんでした。バックアップの文字列を、最初の { から最後の } まで貼り付けてください。'
          : '読み込めませんでした。このサイトの「ファイルに保存」で書き出したファイル（michishirube-backup-….json）を選んでください。',
        at,
      );
      return;
    }
    setMessage(null);
    setPending({ file, from });
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      offer(await readFileText(file), file.name);
    } catch {
      say('ファイルを読み込めませんでした。', 'file');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  /** 確認の枠を閉じる前に、フォーカスを始めた場所へ戻す */
  const backToStart = (from: string) => (from === 'text' ? textRef.current : restoreBtnRef.current)?.focus();

  /** 復元する記録の要約（資格ごと）。plain は、開いている資格の記録 1 つだけを読み込む、これまでどおりの場合 */
  const rows = pending ? summarizeRestore(pending.file.records, recordOf) : [];
  const plain = rows.length === 1 && rows[0]!.id === active?.id;
  const replacing = rows.some((r) => r.current);
  /**
   * 最初の設定の前・資格を選ぶ前に復元するとき、読み込んだ記録で続きを始められるか。
   * 始められないのは、公開前の資格の記録だけのファイルを、その資格を選べない端末で読み込むとき（記録は保存するが、開けない）。
   */
  const starting = !onboarded && pending !== null && qualificationAfterRestore(pending.file) !== null;
  const names = (list: { name: string }[]) => list.map((r) => `「${r.name}」`).join('と');

  const doImport = () => {
    if (!pending) return;
    const { file, from } = pending;
    // 読み込んだ記録のうち、この端末で開ける資格のものが 1 つも無い（公開前の資格の記録だけのファイル）
    const nothingToOpen = qualificationAfterRestore(file) === null;
    // バックアップに入っていた資格の記録だけを置き換える。ほかの資格の記録には触れない
    const unsaved = restoreRecords(file.records, today);
    setPending(null);
    if (from === 'text') setText('');
    // このあと開いている資格（最初の設定の前・資格を選ぶ前は、復元した記録で開く資格）。その資格の記録を保存できなかったことは、「今日」の知らせが伝える
    const opened = starting ? qualificationAfterRestore(file) : active?.id;
    const lost = rows.filter((r) => r.id !== opened && unsaved.includes(r.id));
    const done =
      lost.length > 0
        ? `${names(lost)}の記録は、この端末に保存できませんでした（ブラウザの設定で、サイトのデータの保存が止められているときなどに起こります）。`
        : nothingToOpen
          ? // 公開前の資格の記録だけだった: 記録は保存したが、その資格へは切り替えず、このページにとどまる
            `${from === 'text' ? '貼り付けた記録' : 'このファイルの記録'}は、この端末に保存しました。ただし、まだ公開していない資格の記録なので、いまは開けません。`
          : plain
            ? 'バックアップから復元しました。'
            : `${names(rows)}の記録を、バックアップから復元しました。`;
    if (starting) {
      // 最初の設定の前・資格を選ぶ前: 復元した記録で続きを始める。このページからは離れるので、移った先の「今日」で 1 回だけ知らせる。
      // 教材を読み込めず、開けなかったときは、知らせを取り消す（あとで関係のない時に出さない）
      setFlash(done);
      void continueFromBackup(file).then((ok) => {
        if (!ok) clearFlash();
      });
      return;
    }
    backToStart(from);
    say(done, from === 'text' ? 'text' : 'file');
  };

  const cancel = () => {
    if (pending) backToStart(pending.from);
    setPending(null);
  };

  const source = pending ? (pending.from === 'text' ? '貼り付けたバックアップ' : `「${pending.from}」`) : '';
  const confirmBox = pending ? (
    <div className="notice notice--warn stack" id="restore-confirm" ref={confirmRef} tabIndex={-1} role="group" aria-labelledby="restore-confirm-title">
      <p id="restore-confirm-title">
        <strong>
          {plain && replacing
            ? `いまの進み具合を、${source}の内容で置き換えます。`
            : !replacing && starting
              ? `${source}の記録で続きを始めます。`
              : replacing
                ? `${source}の内容で、次の資格の記録を置き換えます。`
                : `${source}から、次の資格の記録を読み込みます。`}
        </strong>
      </p>
      {replacing ? <p>いまの記録は消えます。{onboarded ? '残しておきたいときは、先に「ファイルに保存」してください。' : ''}</p> : null}
      {rows.map((r) => (
        <SummaryTable key={r.id} next={r.next} current={r.current} caption={plain ? undefined : r.name} />
      ))}
      {onboarded && active && !rows.some((r) => r.id === active.id) ? <p>いま開いている「{active.name}」の記録は変わりません。</p> : null}
      <div className="row">
        <button type="button" className="btn btn--primary" onClick={doImport}>
          {replacing ? '置き換える' : starting ? 'この記録で始める' : '読み込む'}
        </button>
        <button type="button" className="btn" onClick={cancel}>
          やめる
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="stack stack--lg">
      <div className="stack">
        <p className="eyebrow">{onboarded ? <Link to={{ name: 'library' }}>資料室</Link> : <Link to={{ name: 'home' }}>はじめに戻る</Link>}</p>
        <h1 className="page-title">{onboarded ? '設定とバックアップ' : 'バックアップから続きを始める'}</h1>
      </div>

      <section className="card stack" aria-labelledby="bk">
        <h2 className="section-title" id="bk">
          {onboarded ? 'バックアップ（ファイルに保存）' : 'バックアップのファイルを選ぶ'}
        </h2>
        <p className="small muted">
          {onboarded
            ? 'ブラウザのデータを消したり、機種変更したりすると、進み具合は失われます。ときどきファイルに書き出して、「ファイル」アプリやクラウドのフォルダ、自分宛てのメールなどに残しておけば、いつでも元に戻せます。別の端末やブラウザへの引っ越しにも使えます。'
            : '前の端末やブラウザの「設定とバックアップ」で保存したファイル（michishirube-backup-….json）を選んでください。中身を確かめてから始めます。'}
        </p>
        {storedNames.length > 1 ? <p className="small muted">この端末にある{storedNames.join('と')}の記録を、1つのファイルにまとめて保存します。</p> : null}
        {onboarded ? (
          <div className="row">
            <button type="button" className="btn btn--primary" onClick={() => void saveFile()}>
              ファイルに保存
            </button>
            <button type="button" className="btn" ref={restoreBtnRef} onClick={() => fileRef.current?.click()}>
              ファイルから復元
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn--primary btn--block" ref={restoreBtnRef} onClick={() => fileRef.current?.click()}>
            ファイルを選ぶ
          </button>
        )}
        {isEmbedded() ? <p className="small muted">埋め込まれた表示（claude.ai のプレビューなど）では、ファイルの保存や読み込みが止められていることがあります。うまくいかないときは、下の「文字列で…」を使ってください。</p> : null}
        <input ref={fileRef} id="restore-file" className="sr-only" type="file" accept=".json,application/json,text/plain" tabIndex={-1} aria-hidden="true" onChange={(e) => void pickFile(e.target.files?.[0])} />
        {onboarded ? <p className="small muted">{p.lastBackupOn ? `最後にバックアップした日: ${ymdJa(p.lastBackupOn)}` : 'まだバックアップしていません。'}</p> : null}
        {pending && pending.from !== 'text' ? confirmBox : null}
        {statusAt('file')}

        <details
          onToggle={(e) => {
            // 開いたときに、文字列の欄を、いまこの端末にある記録で作り直す
            if (e.currentTarget.open) setRedraw((n) => n + 1);
          }}
        >
          <summary>{onboarded ? '文字列でコピー・貼り付けする（ファイルが使えないとき）' : '文字列を貼り付けて始める（ファイルが使えないとき）'}</summary>
          <div className="stack">
            {onboarded ? (
              <>
                <div className="field">
                  <label htmlFor="backup-out">この端末の進み具合（バックアップ用の文字列）</label>
                  <textarea
                    className="input"
                    id="backup-out"
                    readOnly
                    value={backup}
                    onFocus={(e) => {
                      const el = e.currentTarget;
                      redrawOut();
                      el.select();
                    }}
                    onCopy={() => {
                      // 日付の記録は、ブラウザがコピーを済ませてから。先に記録すると、文字列が描き直されて選択が外れ、何もコピーされない
                      const ids = idsOf(records);
                      window.setTimeout(() => markBackedUp(today, ids), 0);
                    }}
                  />
                </div>
                <button type="button" className="btn" onClick={() => void copy()}>
                  {copied ? 'コピーしました' : 'バックアップをコピー'}
                </button>
                {statusAt('copy')}
              </>
            ) : null}
            <div className="field">
              <label htmlFor="backup-in">文字列から復元する</label>
              <textarea className="input" id="backup-in" ref={textRef} value={text} onChange={(e) => setText(e.target.value)} placeholder="保存しておいた文字列を貼り付け" />
            </div>
            {pending?.from === 'text' ? (
              confirmBox
            ) : (
              <button type="button" className="btn" disabled={!text.trim()} onClick={() => offer(text, 'text')}>
                復元する
              </button>
            )}
            {statusAt('text')}
          </div>
        </details>
      </section>

      {onboarded && active && canSwitch ? (
        <section className="card stack" aria-labelledby="qual">
          <h2 className="section-title" id="qual">
            学ぶ資格
          </h2>
          <p>いまは「{active.name}」を学んでいます。</p>
          <p className="small muted">切り替えても、どの資格の記録も消えません。記録は資格ごとに、この端末に残ります。</p>
          <Link to={{ name: 'switch' }} className="btn">
            資格を切り替える
          </Link>
        </section>
      ) : null}

      {onboarded ? (
      <section className="card stack" aria-labelledby="set">
        <h2 className="section-title" id="set">
          学習の設定
        </h2>
        {active && hasGoalChoice(active) ? (
        <div className="field">
          <span className="label">{goalFieldName(active)}</span>
          <div className="segmented" role="radiogroup" aria-label={goalFieldName(active)}>
            {active.goals.map((g) => (
              <label key={g.grade}>
                <input type="radio" name="goal" id={`set-goal-${g.grade}`} checked={p.settings.goal === g.grade} onChange={() => update((prev) => updateSettings(prev, { goal: g.grade }))} />
                <span>{g.label}まで</span>
              </label>
            ))}
          </div>
        </div>
        ) : null}
        <div className="field">
          <span className="label">1日の学習時間</span>
          <div className="segmented" role="radiogroup" aria-label="1日の学習時間">
            {[20, 40, 60, 90].map((m) => (
              <label key={m}>
                <input type="radio" name="minutes" id={`set-min-${m}`} checked={p.settings.minutesPerDay === m} onChange={() => update((prev) => updateSettings(prev, { minutesPerDay: m }))} />
                <span>{m}分</span>
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="set-exam">受験予定日（空欄で未定）</label>
          <input
            className="input"
            id="set-exam"
            type="date"
            min={today}
            value={examDraft ?? p.settings.examDate ?? ''}
            aria-describedby={examDraft !== null ? 'set-exam-past' : undefined}
            onChange={(e) => {
              const v = e.target.value;
              // 過ぎた日付は保存しない（最初の画面と同じ決まり）。入力は欄に残し、保存しなかったことを知らせる
              if (isValidDateStr(v) && v < today) {
                setExamDraft(v);
                return;
              }
              setExamDraft(null);
              update((prev) => updateSettings(prev, { examDate: isValidDateStr(v) ? v : undefined }));
            }}
          />
          {/* 読み上げに伝わるよう、入れ物は先に置いておき、文だけを出し入れする */}
          <div role="status">
            {examDraft !== null ? (
              <p className="small" id="set-exam-past">
                過ぎた日付は、受験予定日として保存しません（設定は、前のままです）。
              </p>
            ) : null}
          </div>
        </div>
      </section>
      ) : null}

      <DeviceStorage onboarded={onboarded} />

      {onboarded ? (
      <section className="card stack" aria-labelledby="reset">
        <h2 className="section-title" id="reset">
          最初からやり直す
        </h2>
        {asking === 'reset' ? (
          <div className="notice notice--warn stack">
            <p>
              {several && active
                ? `「${active.name}」の進み具合（合格した単元・模試の結果・復習の予定・暗記カードの記録）と、学習の設定（1日の学習時間・受験予定日など）をすべて消します。ほかの資格の記録は消えません。`
                : 'すべての進み具合（合格した単元・模試の結果・復習の予定・暗記カードの記録）と、学習の設定（1日の学習時間・受験予定日など）を消します。'}
              消す前に「ファイルに保存」しておけば、あとで戻せます。
            </p>
            <div className="row">
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  // 開いている資格の記録だけを消す
                  resetActiveRecord(toDateStr(new Date()));
                  setAsking(null);
                  navigate({ name: 'home' });
                }}
              >
                すべて消す
              </button>
              <button type="button" className="btn" onClick={() => setAsking(null)}>
                やめる
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn--danger" onClick={() => setAsking('reset')}>
            進み具合をすべて消す
          </button>
        )}
      </section>
      ) : null}
    </div>
  );
}

export function AboutPage() {
  const units = course.content.size;
  const questions = course.questions.size;
  const verified = [...course.content.keys()].filter((id) => blindVerified[id]).length;
  const texts = qualification.texts;
  const lawAsOf = lawAsOfText(qualification);
  return (
    <div className="stack stack--lg">
      <div className="stack">
        <p className="eyebrow">
          <Link to={{ name: 'library' }}>資料室</Link>
        </p>
        <h1 className="page-title">このサイトについて</h1>
      </div>
      <section className="card stack">
        <h2 className="section-title">非公式の学習支援サイトです</h2>
        <p>
          {qualification.appName}は、個人が作成した非公式の学習支援サイトです。{qualification.disclaimer}
        </p>
      </section>
      <section className="card stack">
        <h2 className="section-title">何をするサイトか</h2>
        <ul className="bullets">
          <li><span>{texts.curriculumBasis}、学ぶ内容を小さな単元に分け、学ぶ順番を決めています。</span></li>
          <li><span>各単元で、無料の外部教材（記事や講義動画）を選び、読みどころを添えて案内します。教材の本文は転載せず、リンクで案内するだけです。</span></li>
          <li><span>読んだかどうかではなく、確認テストに合格したかどうかで先へ進みます。翌日以降の「定着チェック」に通って、はじめて定着とみなします。</span></li>
          <li><span>間違えた問題は1日後・3日後・7日後に出し直します。模試は、練習では出さない専用の問題から出します。</span></li>
        </ul>
      </section>
      <section className="card stack">
        <h2 className="section-title">問題と要点について</h2>
        <p>
          {units === 0 ? (
            // 教材がまだ 1 単元も無い資格（作っている途中）
            <>この資格の教材は、いま作っているところです。問題と要点は、まだ収録していません。</>
          ) : (
            <>
              現在 <b className="num">{units}</b> 単元・<b className="num">{questions}</b> 問を収録しています。
            </>
          )}
          {course.generators.size > 0 ? (
            <>
              このほか、計算問題は <b className="num">{course.generators.size}</b> 種類の「類題」を、数値を変えて何問でも作れます（正答はプログラムで計算し、誤答はよくある取り違えから作ります。模試には使いません）。
            </>
          ) : null}
          問題と要点はすべてこのサイトのオリジナルで、公式問題・市販の問題集・他サイトの問題を写したものではありません（題材とデータは、実際の統計を使うと書いてある箇所を除き、架空です）。
        </p>
        <p>
          作成にはAIを使い、{texts.makingNote}
          {units > 0 ? (
            <>
              正答を隠した別のAIによる解き直し検証は、
              {verified >= units ? (
                <>
                  全<b className="num">{units}</b>単元で完了しています。
                </>
              ) : (
                <>
                  {units}単元のうち <b className="num">{verified}</b> 単元で完了しています。
                </>
              )}
            </>
          ) : null}
          ただし作成と検証は同じ系統のAIなので、共通の思い込みは見逃すおそれがあり、{texts.reviewer}による監修も受けていません。誤りが残っている可能性があるので、疑問に思ったら{texts.reference}で確かめ、各問題の「誤りを報告」から知らせてください。
        </p>
        {lawAsOf ? <p className="small muted">{lawAsOf}</p> : null}
        {texts.aboutNotes.map((note, i) => (
          <p className="small muted" key={i}>
            {note}
          </p>
        ))}
      </section>
      <section className="card stack">
        <h2 className="section-title">データの扱い</h2>
        <p>登録は不要です。進み具合はお使いの端末のブラウザにだけ保存され、外部には送信しません。アクセス解析や広告は入れていません。外部教材のリンクを開いた先では、各サイトの方針が適用されます。</p>
      </section>
      <section className="card stack">
        <h2 className="section-title">誤りの報告・ソースコード</h2>
        <p>
          <Ext href={`${REPO_URL}/issues`}>問題・リンクの誤りを報告する ↗</Ext>
        </p>
        <p className="small muted">
          数式の表示に KaTeX、画面に React を使っています（どちらも MIT ライセンス）。<Link to={{ name: 'figures' }}>図表の一覧（作成者向け）</Link>
        </p>
      </section>
    </div>
  );
}

/** 作成者向け: すべての図表を並べて、表示崩れがないかを目で確かめる */
export function FiguresPage() {
  return (
    <div className="stack stack--lg">
      <h1 className="page-title">図表の一覧（作成者向け）</h1>
      {course.curriculum.units.map((u) => {
        const c = course.content.get(u.id);
        if (!c) return null;
        const figs = [
          ...(c.lesson.example.figure ? [{ id: `${u.id}（例題）`, stem: c.lesson.example.problem, figure: c.lesson.example.figure }] : []),
          ...c.questions.filter((q) => q.figure).map((q) => ({ id: q.id, stem: q.stem, figure: q.figure! })),
        ];
        if (figs.length === 0) return null;
        return (
          <section key={u.id} className="stack" data-unit={u.id}>
            <h2 className="section-title">{u.title}</h2>
            {figs.map((f) => (
              <div key={f.id} className="card stack" data-figure={f.id}>
                <p className="eyebrow num">{f.id}</p>
                <Rich text={f.stem} className="small" />
                <FigureView figure={f.figure} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
