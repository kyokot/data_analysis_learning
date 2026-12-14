/**
 * コンテンツ（カリキュラム・要点・問題・外部教材リンク）の型定義。
 * 実体は content/ 以下の JSON。スキーマ検証は src/content/schema.ts が行う。
 */

/**
 * 級（出題範囲の段階）。数字が小さいほど上の級で、上の級の範囲は下の級の範囲を含む
 * （統計検定なら 4 と 3。3級の範囲は4級の範囲を含む）。段階が 1 つだけの資格は、すべて同じ数字にする。
 * 使える数字と画面に出す名前は、資格ごとの qualification.json の goals で決める。
 */
export type Grade = number;

/**
 * 簡易マークアップ付きテキスト。
 *  - `$...$`   : インライン数式（KaTeX）
 *  - `$$...$$` : ディスプレイ数式（KaTeX）
 *  - `**...**` : 強調
 *  - 改行      : 段落区切り
 */
export type RichText = string;

/** 分野の id（英小文字で始まる英数字とハイフン）。資格ごとの curriculum.json の domains で決める */
export type DomainId = string;

export interface Domain {
  id: DomainId;
  title: string;
}

export interface Stage {
  id: string;
  title: string;
  description: string;
  /** このステージの主な対象級 */
  grade: Grade;
  /** true のステージは学習ルートに含めない補習（統計検定では数学の学び直し）。必要な単元の直前に案内する */
  support?: boolean;
}

export interface Unit {
  id: string;
  stageId: string;
  title: string;
  /** この単元が出題範囲に入る最も下の級 */
  grade: Grade;
  domain: DomainId;
  /** 先に習得しておくべき単元 */
  prerequisites: string[];
  /** この単元の直前に確認しておくとよい補習単元（support: true のステージの単元） */
  refreshers?: string[];
  /** 「〜できる」の形の到達目標 */
  goals: RichText[];
  /** 外部教材での学習＋確認テストの目安時間（分） */
  minutes: number;
  /** 公式出題範囲表での対応項目（表記の要約） */
  official: string;
}

export interface MockBlueprint {
  grade: Grade;
  /** 画面に出す模試の名前（例: 宅建試験）。無ければ目標の名前を使う */
  label?: string;
  questions: number;
  minutes: number;
  /** 合格基準（正答率 %。100点満点の試験ならそのまま点数） */
  passLine: number;
  /** 安全圏の目安（%） */
  safeLine: number;
  /** 合格基準が年ごとに変わる試験での、合格点の幅（questions 問中の点数） */
  passRange?: { min: number; max: number };
  /** 合格基準についての補足（画面にそのまま出す文） */
  passNote?: string;
  /** 'domain' のとき、模試の問題を domains に書いた分野の順（本試験の出題順）に並べる。無ければ学習順 */
  order?: 'domain';
  /** 分野ごとの出題数（合計が questions と一致する） */
  domains: Record<DomainId, number>;
}

export interface Curriculum {
  domains: Domain[];
  stages: Stage[];
  units: Unit[];
  mocks: MockBlueprint[];
}

/* ---------- 図表 ---------- */

export interface TableFigure {
  type: 'table';
  title?: string;
  columns: string[];
  rows: (string | number)[][];
  /** true のとき各行の先頭セルを行見出しとして表示する */
  headerColumn?: boolean;
  note?: string;
}

export interface Series {
  name?: string;
  values: number[];
}

export interface BarFigure {
  type: 'bar';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  categories: string[];
  series: Series[];
  /** true で積み上げ棒グラフ */
  stacked?: boolean;
  /** true で棒の上に値を表示 */
  showValues?: boolean;
}

/** 帯グラフ（構成比を横向きの 100% 帯で表す） */
export interface BandFigure {
  type: 'band';
  title?: string;
  /** 帯（行）の名前。例: 年度 */
  rows: string[];
  /** 区分ごとの構成比（%）。values[i] が rows[i] の値。各行の合計は 100 */
  segments: Series[];
  showValues?: boolean;
}

export interface PieFigure {
  type: 'pie';
  title?: string;
  slices: { label: string; value: number }[];
  /** true で各扇形に割合（%）を表示 */
  showPercent?: boolean;
}

export interface LineFigure {
  type: 'line';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  /** 横軸の目盛りラベル（年・月など） */
  x: string[];
  series: Series[];
  yMin?: number;
  yMax?: number;
  showValues?: boolean;
}

export interface HistogramFigure {
  type: 'histogram';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  /** 階級の境界値（等間隔・昇順）。長さは counts.length + 1 */
  edges: number[];
  /** 各階級の度数（relative が true のときは相対度数） */
  counts: number[];
  showCounts?: boolean;
  relative?: boolean;
}

export interface BoxSummary {
  label: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  /** 外れ値（ひげの外に点で表示）。min / max はひげの端の値を指す */
  outliers?: number[];
}

export interface BoxplotFigure {
  type: 'boxplot';
  title?: string;
  axisLabel?: string;
  boxes: BoxSummary[];
  axisMin?: number;
  axisMax?: number;
}

export interface ScatterFigure {
  type: 'scatter';
  title?: string;
  xLabel?: string;
  yLabel?: string;
  points: [number, number][];
  /** 回帰直線 y = intercept + slope x を重ねる */
  line?: { slope: number; intercept: number };
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
}

export interface DotplotFigure {
  type: 'dotplot';
  title?: string;
  axisLabel?: string;
  /** 整数値のデータ */
  values: number[];
}

export interface StemLeafFigure {
  type: 'stemleaf';
  title?: string;
  stemLabel?: string;
  leafLabel?: string;
  rows: { stem: string; leaves: string[] }[];
  note?: string;
}

export interface NormalFigure {
  type: 'normal';
  title?: string;
  xLabel?: string;
  mean: number;
  sd: number;
  /** 塗りつぶす区間。from 省略で左端から、to 省略で右端まで */
  shade?: { from?: number; to?: number }[];
  /** 横軸に目盛りとして表示する値（省略時は μ, μ±σ, μ±2σ, μ±3σ） */
  marks?: number[];
}

export type SingleFigure =
  | TableFigure
  | BarFigure
  | BandFigure
  | PieFigure
  | LineFigure
  | HistogramFigure
  | BoxplotFigure
  | ScatterFigure
  | DotplotFigure
  | StemLeafFigure
  | NormalFigure;

/** 複数の図を並べる（「次の①〜④のうち…」形式）。入れ子にはできない */
export interface PanelsFigure {
  type: 'panels';
  title?: string;
  panels: { label: string; figure: SingleFigure }[];
}

export type Figure = SingleFigure | PanelsFigure;

/* ---------- 要点（当サイトのオリジナル解説） ---------- */

export interface Lesson {
  /** この単元を学ぶ理由・全体像（1〜2文） */
  intro: RichText;
  /** figure は、その要点の内容を並べ直した整理の表など（任意）。本文に無い内容を足さない */
  points: { title: string; body: RichText; figure?: Figure }[];
  formulas?: { name: string; tex: string; note?: RichText }[];
  example: {
    problem: RichText;
    figure?: Figure;
    steps: RichText[];
    answer: RichText;
  };
  /** よくある間違い */
  pitfalls: RichText[];
  /** 試験での問われ方 */
  examTips: RichText[];
}

/* ---------- 問題 ---------- */

export type Difficulty = 1 | 2 | 3;

/** practice = 確認テスト・復習用 / exam = 模試専用（初見の実力を測るために取り置く） */
export type QuestionPool = 'practice' | 'exam';

export interface Question {
  id: string;
  /** この問題が出題範囲に入る最も下の級 */
  grade: Grade;
  /** 1 = 基礎の確認, 2 = 本試験の標準, 3 = 本試験のやや難 */
  difficulty: Difficulty;
  pool: QuestionPool;
  /** この問題で問う技能（短い名詞句） */
  skill: string;
  stem: RichText;
  figure?: Figure;
  choices: RichText[];
  /** 正答の添字（0 始まり） */
  answer: number;
  /** 正答の考え方（途中式つき） */
  explanation: RichText;
  /**
   * 選択肢ごとの一言。choices と同じ長さ。
   * 誤答には「どんな取り違えでこの答えになるか」、正答には「正しい」と短く書く。
   */
  choiceNotes: RichText[];
  /** 選択肢ごとの根拠（法令名＋条など。例: 宅建業法35条1項）。choices と同じ長さ。根拠を示す資格だけが書く */
  choiceBasis?: string[];
  /** 問題全体の根拠（法令名＋条など） */
  basis?: string;
  /**
   * 一問一答（○×）に出さない選択肢の添字（0 始まり）。
   * 4 択ではほかの選択肢と比べて誤りと分かるが、1 つだけ読むと字面では正しいとも読める記述に使う
   * （例: 正しくは「2週間以内」なのに「30日以内に届け出なければならない」と書いた誤りの選択肢）。
   */
  statementSkip?: number[];
}

export interface UnitContent {
  unitId: string;
  lesson: Lesson;
  questions: Question[];
}

/* ---------- 暗記カード ---------- */

/** term = 用語→意味 / formula = 名前→式 / rule = 判断のコツ（問い→答え） / pitfall = よくある間違い→正しくは */
export type CardKind = 'term' | 'formula' | 'rule' | 'pitfall';

export interface Card {
  /** <単元id>-c<2桁連番> */
  id: string;
  kind: CardKind;
  /** 表（短い問い・用語）。RichText */
  front: RichText;
  /** 裏（答え・意味）。RichText */
  back: RichText;
  /** 読み上げ用の表（数式を含むときは必須。数式を言葉に直した文） */
  sayFront?: string;
  /** 読み上げ用の裏（数式を含むときは必須） */
  sayBack?: string;
  /** 根拠（法令名＋条など）。裏に小さく添える */
  basis?: string;
}

export interface CardDeck {
  unitId: string;
  cards: Card[];
}

/* ---------- 外部教材 ---------- */

export type ProviderKind =
  | 'official'
  | 'public'
  | 'university'
  | 'textbook'
  | 'math'
  | 'video'
  | 'interactive'
  | 'practice'
  | 'data';

export interface Provider {
  id: string;
  name: string;
  operator: string;
  url: string;
  kind: ProviderKind;
  /** S = 主教材として推奨 / A = 有用な補助 / B = 必要に応じて */
  tier: 'S' | 'A' | 'B';
  description: string;
  free: 'free' | 'freemium' | 'paid';
  loginRequired: 'no' | 'optional' | 'yes';
  /** リンクに関するサイト側の方針の要約（確認できた場合） */
  linkPolicy?: string;
}

export type ResourceType = 'text' | 'video' | 'interactive' | 'practice' | 'mock' | 'official' | 'reference' | 'data';

/** primary = まずこれ / supplement = 別の角度で / math = 数学でつまずいたら / practice = もっと解く */
export type ResourceRole = 'primary' | 'supplement' | 'math' | 'practice';

export interface ResourceLink {
  id: string;
  providerId: string;
  title: string;
  url: string;
  type: ResourceType;
  /** 対応する単元。空配列は試験全体に関わる教材 */
  unitIds: string[];
  role: ResourceRole;
  /** 目安時間（分） */
  minutes?: number;
  /** このページで何を学ぶか・どこを見るか（当サイトの言葉で） */
  focus: string;
  /** 範囲外の内容を含むなどの注意 */
  note?: string;
  /** リンク切れのときにサイト内検索で探すためのキーワード */
  search?: string;
  /** リンク先のページが存在し、タイトルが登録名と合うことを確認した日（npm run check:links の結果による） */
  checkedOn?: string;
  /** 人がリンク先の本文を読み、読みどころの記述と合うことを確認した日。未確認なら省略 */
  verifiedOn?: string;
}

export interface ResourceCatalog {
  providers: Provider[];
  links: ResourceLink[];
}

/* ---------- 受験ガイド ---------- */

export interface ExamGuide {
  checkedOn: string;
  basis: string;
  /** 資料室の一覧に添える、受験ガイドの中身の一言（例: 試験の形式・申込先・当日の持ち物・公式問題集） */
  summary: string;
  /** 試験ごとの表。級のある資格は級ごとに 1 つ。rows は上から順にそのまま出す（例: 形式・問題数・試験時間・合格基準・受験料） */
  exams: { title: string; rows: { label: string; value: string }[] }[];
  links: { title: string; url: string; note?: string }[];
  /** 「買うなら、この本」の前置き */
  booksNote?: string;
  books: { title: string; publisher: string; price: string; note: string }[];
}

/* ---------- 資格 ---------- */

/** 資格の id（content/<id>/ のフォルダ名） */
export type QualificationId = 'toukei' | 'takken';

/** ready = 公開中 / draft = 作成中として公開 / hidden = 公開前（一覧に出さない） */
export type QualificationStatus = 'ready' | 'draft' | 'hidden';

/** 目標にできる級（段階が 1 つだけの資格は 1 つだけ書く） */
export interface QualificationGoal {
  grade: Grade;
  /** 画面に出す名前（例: 4級） */
  label: string;
  /** 目標を選ぶ画面に添える一言（例: 中学卒業程度） */
  hint?: string;
}

/** 資格ごとに変わる画面の文（カリキュラムと受験ガイドに入らないもの） */
export interface QualificationTexts {
  /** 目標の名前の前に付ける言葉（例: 統計検定 →「統計検定3級」）。目標の名前だけで通じる資格では書かない */
  goalPrefix?: string;
  /** 目標の段階の呼び名（例: 級 →「目標の級」）。目標が 1 つだけの資格では書かない */
  gradeWord?: string;
  /** 最初の設定: 目標の選び方の補足（目標が 1 つだけの資格では書かない） */
  goalNote?: string;
  /** 最初の設定: 受験予定日の補足 */
  examDateNote: string;
  /** 最初の設定: 試験の実施団体とは関係がないことを伝える一文 */
  unofficialNote: string;
  /** 最初の設定: 問題と要点の確かめ方と、その限界（「…AIを使って作成しています。」に続ける文） */
  verifyNote: string;
  /** 模試を始める前の注意（時計の注意のあとに並べる） */
  mockTips: string[];
  /** 受験ガイドの「当日までにやっておくこと」 */
  guideTips: string[];
  /** 「このサイトについて」: 単元の分け方のよりどころ（「…、学ぶ内容を小さな単元に分け、」に続ける。例: 公式の出題範囲表をもとに） */
  curriculumBasis: string;
  /** 「このサイトについて」: 作るときの確かめ方（「作成にはAIを使い、」に続ける文） */
  makingNote: string;
  /** 「このサイトについて」: 監修を受けていない専門家（「…による監修も受けていません」に続ける。例: 統計の専門家） */
  reviewer: string;
  /** 「このサイトについて」: 疑問に思ったときに確かめる先（「…で確かめ、」に続ける。例: 公式テキスト） */
  reference: string;
  /** 「このサイトについて」に添える、教材の作りの補足 */
  aboutNotes: string[];
  /** 仕上げに使う外部の問題集などの呼び名（例: 公式問題集）。得点を記録するときの名前の初期値にも使う */
  externalLabel: string;
  /** フッターに出す、商標と非公式であることの一文 */
  trademark: string;
  /** 暗記カードで覚えるもの（「…を1枚ずつめくって覚えます」に続ける）。書かなければ「用語・公式・判断のコツ」 */
  cardTopics?: string;
  /**
   * 解説の下にたたんである、選択肢ごとの説明の見出し。書かなければ「ほかの選択肢はなぜ違う？」。
   * 選択肢が正誤の記述になっている資格（「誤っているものはどれか」では、ほかの選択肢が正しい記述）で書く
   */
  choiceNotesTitle?: string;
  /** 補習をすすめるときの前置き（例: 計算に不安があれば）。補習のある資格だけが書く */
  refresherLead?: string;
  /** 学習ルートの補習の欄に添える説明。補習のある資格だけが書く */
  supportNote?: string;
}

/** 教材の量の決まり（1 単元あたり）。資格ごとに qualification.json の rules で変えられる */
export interface ContentRules {
  /** 通常の単元: 確認テスト・復習用（practice）の問題数の下限 */
  practiceMin: number;
  /** 通常の単元: 模試専用（exam）の問題数の下限。級ごとに変えるときは { "4": 5, "3": 4 } の形 */
  examMin: number | Record<string, number>;
  /** 補習の単元（模試には出さない）: practice の問題数の下限 */
  supportPracticeMin: number;
  /** 暗記カードの枚数の下限と上限 */
  cardMin: number;
  cardMax: number;
}

/** 資格の設定（content/<id>/qualification.json）。小さいので、選ぶ前からアプリ本体に入れておく */
export interface QualificationManifest {
  id: QualificationId;
  /** 資格の名前（例: 統計検定4級・3級） */
  name: string;
  /** 短い名前（例: 統計検定） */
  shortName: string;
  /** この資格を選んでいるときのサイトの名前（例: 統計みちしるべ） */
  appName: string;
  tagline: string;
  status: QualificationStatus;
  /** 作成中（draft）のときに添える説明 */
  draftNote?: string;
  /** 目標にできる級（上の級ほど grade が小さい） */
  goals: QualificationGoal[];
  /** 最初に選ばれている目標 */
  defaultGoal: Grade;
  /** 教材が基づく法令の基準日（法律の試験のみ） */
  lawAsOf?: string;
  /** 非公式であること・商標についての説明（「このサイトについて」に出す） */
  disclaimer: string;
  texts: QualificationTexts;
  /** 教材の量の決まりのうち、既定値と違うもの */
  rules?: Partial<ContentRules>;
}
