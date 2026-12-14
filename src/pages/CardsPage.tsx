/** 暗記カード: 選ぶ（ハブ）→ めくる（手でめくる／流し見）→ 結果 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { course, qualification } from '../content/index.ts';
import { plainText } from '../content/richtext.ts';
import type { Card, Grade } from '../content/types.ts';
import { buildCardSession, cardCounts, gradeCard, markCardSeen, startedUnitIds, type CardScope } from '../engine/cards.ts';
import { RULES, isSupportUnit } from '../engine/model.ts';
import { update, useProgress } from '../store/store.ts';
import { rng } from '../ui/common.tsx';
import { useToday } from '../ui/hooks.ts';
import { Rich } from '../ui/RichText.tsx';
import { cameBack, Link, navigate } from '../ui/router.tsx';
import { speak, speechAvailable, stopSpeaking } from '../ui/speech.ts';
import { cardTopics, goalLabel, hasGoalChoice } from '../ui/wording.ts';

/* ---------- 設定（この端末だけに保存する好み） ---------- */

interface Prefs {
  mode: 'flip' | 'auto';
  seconds: number;
  speech: boolean;
  rate: number;
}

const PREFS_KEY = 'toukei-michishirube.cardprefs';
const defaultPrefs: Prefs = { mode: 'flip', seconds: 5, speech: false, rate: 1 };

function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<Prefs> | null;
    return { ...defaultPrefs, ...(v ?? {}) };
  } catch {
    return defaultPrefs;
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // 保存できなくても動く
  }
}

/**
 * ハブで選んだ内容を、めくる画面に渡す（画面の再読み込みでは消える）。
 * どの資格のカードかも覚えておく（資格を切り替えたあとに「戻る」でめくる画面へ来ても、前の資格のカードを出さないため）。
 */
let pending: { cards: Card[]; label: string; prefs: Prefs; qualificationId: string } | null = null;

const KIND_LABEL: Record<Card['kind'], string> = { term: '用語', formula: '公式', rule: 'コツ', pitfall: '間違えやすい' };

/* ---------- ハブ ---------- */

export function CardsHub({ unitId }: { unitId?: string }) {
  const p = useProgress();
  const today = useToday();
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const canSpeak = speechAvailable();
  const set = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    savePrefs(next);
  };
  const started = startedUnitIds(course, p);
  const todayCounts = cardCounts(course, p, started, today);
  const todaySession = useMemo(() => buildCardSession(course, p, today, { kind: 'today' }, () => 0.5), [p, today]);
  const goal: Grade = p.settings.goal;
  const units = course.curriculum.units.filter((u) => course.decks.has(u.id) && (u.grade >= goal || isSupportUnit(course, u)));
  // 「3級の全範囲から」のように、目標の名前を添える（目標が 1 つだけの資格では「全範囲から」）
  const whole = `${hasGoalChoice(qualification) ? `${goalLabel(qualification, goal)}の` : ''}全範囲から`;

  const start = (scope: CardScope, label: string, size?: number) => {
    const cards = buildCardSession(course, p, today, scope, rng, size);
    if (cards.length === 0) return;
    pending = { cards, label, prefs, qualificationId: qualification.id };
    navigate({ name: 'flash' });
  };

  // 単元のページから来たときは、その単元の束まで動かす（「戻る」「進む」で来たときは、前に見ていた位置に戻るので動かさない）
  useEffect(() => {
    if (unitId && !cameBack()) document.getElementById(`deck-${unitId}`)?.scrollIntoView({ block: 'center' });
  }, [unitId]);

  // 覚えるものの言い方は、資格ごとに変えられる（法律の試験に「公式」は合わない）
  const lead = <p className="muted small">{`読む時間がないときに。${cardTopics(qualification)}を1枚ずつめくって覚えます。覚えたカードは1日→3日→7日→16日→35日と間をあけて出し直します。`}</p>;

  // カードが 1 枚もまだ無い資格（教材を作っている途中）では、めくる入口を出さない
  if (course.decks.size === 0) {
    return (
      <div className="stack stack--lg">
        <div className="stack">
          <h1 className="page-title">暗記カード</h1>
          {lead}
        </div>
        <p className="notice">暗記カードは準備中です。カードができた単元から、順にめくれるようになります。</p>
      </div>
    );
  }

  return (
    <div className="stack stack--lg">
      <div className="stack">
        <h1 className="page-title">暗記カード</h1>
        {lead}
      </div>

      <section className="step-card" aria-labelledby="today-cards">
        <p className="eyebrow">今日のカード</p>
        <h2 className="step-card__title" id="today-cards">
          {todaySession.length > 0 ? `${todaySession.length}枚` : '今日の分は終わりました'}
        </h2>
        <p className="small">
          学習を始めた単元から。復習 {todayCounts.due}枚・まだ見ていないカード {todayCounts.fresh}枚（1回に新しいカードは{RULES.cardNewPerSession}枚まで）。
        </p>
        <button type="button" className="btn btn--primary btn--block" disabled={todaySession.length === 0} onClick={() => start({ kind: 'today' }, '今日のカード')}>
          {prefs.mode === 'auto' ? '流し見をはじめる' : 'めくってはじめる'}
        </button>
      </section>

      <section className="card stack" aria-labelledby="card-mode">
        <h2 className="section-title" id="card-mode">
          めくり方
        </h2>
        <div className="segmented" role="radiogroup" aria-label="めくり方">
          <label>
            <input type="radio" name="card-mode" id="card-mode-flip" checked={prefs.mode === 'flip'} onChange={() => set({ mode: 'flip' })} />
            <span>
              めくって覚える
              <small>表を見て思い出してから、めくって「覚えた／もう一度」</small>
            </span>
          </label>
          <label>
            <input type="radio" name="card-mode" id="card-mode-auto" checked={prefs.mode === 'auto'} onChange={() => set({ mode: 'auto' })} />
            <span>
              流し見（ながら用）
              <small>自動でめくって次へ。読み上げもできる</small>
            </span>
          </label>
        </div>
        {prefs.mode === 'auto' ? (
          <div className="stack">
            <div className="field">
              <span className="label">めくる間隔{prefs.speech ? '（読み上げ中は読み終わるまで待つ）' : ''}</span>
              <div className="segmented" role="radiogroup" aria-label="めくる間隔">
                {[3, 5, 8].map((s) => (
                  <label key={s}>
                    <input type="radio" name="card-sec" id={`card-sec-${s}`} checked={prefs.seconds === s} onChange={() => set({ seconds: s })} />
                    <span>{s}秒</span>
                  </label>
                ))}
              </div>
            </div>
            {canSpeak ? (
              <label className="row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" id="card-speech" checked={prefs.speech} onChange={(e) => set({ speech: e.target.checked })} />
                読み上げる（表と裏を声で読む。イヤホンで聞き流せる）
              </label>
            ) : (
              <p className="small muted">このブラウザでは読み上げを使えません。</p>
            )}
            <p className="small muted">流し見は「見ただけ」なので、覚えた記録は進めません。初めて見たカードは、翌日の「今日のカード」で思い出せるかを確かめます。気になったカードは「あやしい」を押すと、もう一度出ます。</p>
          </div>
        ) : null}
      </section>

      <section className="stack" aria-labelledby="decks">
        <h2 className="section-title" id="decks">
          単元を選んでめくる
        </h2>
        <p className="small muted">「定着」は、3回続けて「覚えた」にしたカードの枚数です。</p>
        <ul className="stack">
          {units.map((u) => {
            const c = cardCounts(course, p, [u.id], today);
            return (
              <li key={u.id} id={`deck-${u.id}`} className={`card row row--between${u.id === unitId ? ' resource--primary' : ''}`} style={{ padding: '12px 14px' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontWeight: 700 }}>{u.title}</p>
                  <p className="small muted num">
                    {c.total}枚・定着 {c.solid}・今日 {c.due}
                    {c.fresh ? `・未学習 ${c.fresh}` : ''}
                  </p>
                </div>
                <button type="button" className="btn" style={{ minHeight: 44, padding: '6px 14px' }} onClick={() => start({ kind: 'unit', unitId: u.id }, u.title, 40)}>
                  めくる
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="btn btn--block" onClick={() => start({ kind: 'grade', grade: goal }, whole, 20)}>
          {whole}20枚
        </button>
      </section>
    </div>
  );
}

/* ---------- めくる ---------- */

export function FlashRun() {
  const today = useToday();
  const [session] = useState(() => (pending?.qualificationId === qualification.id ? pending : null));
  const [queue, setQueue] = useState<Card[]>(() => session?.cards ?? []);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [paused, setPaused] = useState(false);
  const [tally, setTally] = useState({ good: 0, again: 0, seen: 0 });
  const requeued = useRef(new Set<string>());
  const prefs = session?.prefs ?? defaultPrefs;
  const auto = prefs.mode === 'auto';
  const card = queue[index];
  const finished = !!session && index >= queue.length;

  const advance = useCallback(() => {
    setFlipped(false);
    setIndex((i) => i + 1);
  }, []);

  const grade = useCallback(
    (good: boolean) => {
      if (!card) return;
      update((p) => gradeCard(p, card.id, good, today));
      setTally((t) => ({ ...t, good: t.good + (good ? 1 : 0), again: t.again + (good ? 0 : 1) }));
      // 「もう一度」のカードは、この回の最後にもう一度出す（1 回だけ）
      if (!good && !requeued.current.has(card.id)) {
        requeued.current.add(card.id);
        setQueue((q) => [...q, card]);
      }
      advance();
    },
    [card, today, advance],
  );

  const passiveNext = useCallback(() => {
    if (!card) return;
    update((p) => markCardSeen(p, card.id, today));
    setTally((t) => ({ ...t, seen: t.seen + 1 }));
    advance();
  }, [card, today, advance]);

  // 流し見: 表 → （読み上げ）→ 裏 → （読み上げ）→ 次へ
  useEffect(() => {
    if (!auto || paused || !card || finished) return;
    let cancelled = false;
    const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
    (async () => {
      if (!flipped) {
        if (prefs.speech) await speak(card.sayFront ?? plainText(card.front), prefs.rate);
        await wait(prefs.speech ? 1200 : prefs.seconds * 1000);
        if (!cancelled) setFlipped(true);
      } else {
        if (prefs.speech) await speak(card.sayBack ?? plainText(card.back), prefs.rate);
        await wait(prefs.speech ? 1500 : prefs.seconds * 1000);
        if (!cancelled) passiveNext();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auto, paused, card, flipped, finished, prefs, passiveNext]);

  // 流し見の間は画面を消さない（使える環境だけ）
  useEffect(() => {
    if (!auto || paused || finished) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    return () => {
      lock?.release().catch(() => undefined);
    };
  }, [auto, paused, finished]);

  useEffect(() => () => stopSpeaking(), []);
  useEffect(() => {
    if (paused || finished) stopSpeaking();
  }, [paused, finished]);

  // キーボード: スペースでめくる、→ 覚えた、← もう一度
  useEffect(() => {
    if (auto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === ' ') {
        // ボタンやリンクにフォーカスがあるときは、そのボタンを押す（「覚えた」の上でスペースを押したら、「覚えた」になる）
        if (e.target instanceof Element && e.target.closest('button, a, select, textarea, summary')) return;
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && e.key === 'ArrowRight') grade(true);
      else if (flipped && e.key === 'ArrowLeft') grade(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [auto, flipped, grade]);

  if (!session) {
    return (
      <div className="stack">
        <p className="notice">カードが選ばれていません。</p>
        <Link to={{ name: 'cards' }} className="btn btn--primary">
          暗記カードへ
        </Link>
      </div>
    );
  }

  if (finished || !card) {
    return (
      <div className="stack stack--lg">
        <div>
          <p className="eyebrow">{session.label}</p>
          <h1 className="page-title">おつかれさまでした</h1>
        </div>
        <div className="card stack">
          {auto ? (
            <p>
              <b className="num">{tally.seen}</b>枚を流し見しました。{tally.again ? `「あやしい」にした${tally.again}枚は、今日のうちにもう一度出ます。` : ''}初めて見たカードは、明日の「今日のカード」で思い出せるか確かめます。
            </p>
          ) : (
            <p>
              覚えた <b className="num">{tally.good}</b>枚・もう一度 <b className="num">{tally.again}</b>枚。覚えたカードは間をあけて、もう一度のカードは今日のうちにまた出ます。
            </p>
          )}
        </div>
        <div className="stack">
          <Link to={{ name: 'cards' }} className="btn btn--primary btn--block">
            暗記カードへ戻る
          </Link>
          <Link to={{ name: 'home' }} className="btn btn--block">
            今日の一歩へ
          </Link>
        </div>
      </div>
    );
  }

  const unitTitle = course.units.get(course.cards.get(card.id)?.unitId ?? '')?.title ?? '';
  return (
    <div className="stack stack--lg">
      <div className="quiz-head">
        <span className="num small">
          {Math.min(index + 1, queue.length)} / {queue.length}
        </span>
        <div className="meter" aria-hidden="true">
          <span className="meter__a" style={{ width: `${(index / queue.length) * 100}%` }} />
        </div>
      </div>
      <p className="row small muted">
        <span className="chip chip--accent">{KIND_LABEL[card.kind]}</span>
        <span>{unitTitle}</span>
        {auto ? <span>流し見{prefs.speech ? '・読み上げ' : ''}</span> : null}
      </p>
      <button
        type="button"
        className={`flashcard${flipped ? ' flashcard--back' : ''}`}
        onClick={() => (auto ? setPaused((x) => !x) : setFlipped((f) => !f))}
        aria-label={auto ? (paused ? '再開する' : '一時停止する') : flipped ? '表に戻す' : 'めくる'}
      >
        <span className="flashcard__side">{flipped ? 'うら' : 'おもて'}</span>
        <span className="flashcard__front">
          <Rich text={card.front} />
        </span>
        {flipped ? (
          <span className="flashcard__back">
            <Rich text={card.back} />
            {card.basis ? <span className="basis">根拠: {card.basis}</span> : null}
          </span>
        ) : (
          <span className="flashcard__hint small muted">{auto ? '' : 'タップしてめくる'}</span>
        )}
      </button>
      <div className="sticky-actions">
        {auto ? (
          <>
            <button type="button" className="btn" onClick={() => setPaused((x) => !x)}>
              {paused ? '再開' : '一時停止'}
            </button>
            <button type="button" className="btn" onClick={() => grade(false)}>
              あやしい
            </button>
            <button type="button" className="btn" onClick={passiveNext}>
              次へ
            </button>
          </>
        ) : flipped ? (
          <>
            <button type="button" className="btn" onClick={() => grade(false)}>
              もう一度
            </button>
            <button type="button" className="btn btn--primary" onClick={() => grade(true)}>
              覚えた
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => setFlipped(true)}>
            めくる
          </button>
        )}
      </div>
    </div>
  );
}
