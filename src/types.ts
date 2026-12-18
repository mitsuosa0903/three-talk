// アプリ全体で使う型。core / ai / ui のすべてがここを参照する（3ペイン共通の約束事）。
// DESIGN.md / SPEC.md の「データの型」に、気分エンジンとモード設定の型を足したもの。

/** AIが演じるキャラの識別子 */
export type CharacterId = "A" | "B";

/** 両キャラのID（ループ用） */
export const CHARACTER_IDS: readonly CharacterId[] = ["A", "B"] as const;

/** 往復数の選択肢 */
export type MaxRounds = 1 | 3 | 5 | 10;

/** 往復数の選択肢（画面のセレクト用） */
export const MAX_ROUNDS_OPTIONS: readonly MaxRounds[] = [1, 3, 5, 10] as const;

/** 逆転状態に入る条件の種類 */
export type ReversalTrigger =
  | "selfAssertivenessAtMost" // 自分の強気度が threshold 以下
  | "partnerAssertivenessAtLeast"; // 相方の強気度が threshold 以上

/** キャラの中身（5層）。設定画面で編集し、localStorage に保存 */
export type CharacterProfile = {
  id: CharacterId;
  name: string;
  role: string; // 例：ボケ、ツッコミ
  personality: string; // 1. 基本の性格
  reversal: {
    // 2. 弱点・逆転する条件
    trigger: ReversalTrigger;
    threshold: number; // 例：Aは3、Bは9
    behavior: string; // 逆転中のふるまい
  };
  attitudeToPartner: string; // 3. 相方への態度
  attitudeToUser: string; // 3. ユーザーへの態度
  speechStyle: {
    // 4. 話し方
    firstPerson: string;
    endings: string[];
    catchphrases: string[];
    examples: string[]; // セリフの例を3つ
  };
  forbidden: string[]; // 5. やらないこと
  baseAssertiveness: number; // 強気度の基本値（0〜10）
  baseMood: number; // 機嫌の基本値（0〜10）
  voiceName: string; // 読み上げの声（Step 3 まで空文字でよい）
};

/** 今の気分。会話中に変わる */
export type CharacterState = {
  id: CharacterId;
  assertiveness: number; // 強気度（0〜10）
  mood: number; // 機嫌（0〜10）
  reversedTurnsLeft: number; // 逆転状態があと何発言続くか（0 = 通常）
};

/** 発言者（ユーザーまたはキャラ） */
export type Speaker = "user" | CharacterId;

/** 会話ログの1発言 */
export type Message = {
  id: string;
  speaker: Speaker;
  text: string;
  timestamp: number;
  /** キャラの発言のときだけ、話した時点の気分を残す */
  stateSnapshot?: { assertiveness: number; mood: number; reversed: boolean };
};

/** AIに渡す会話の記憶 */
export type ConversationMemory = {
  summary: string; // 古い会話の要約（なければ空文字）
  recent: Message[]; // そのまま渡す直近の発言（初期値8件）
};

/** アプリの設定。localStorage の threeTalk.config.v1 に保存 */
export type AppConfig = {
  maxRounds: MaxRounds; // 往復数
  recentMessageLimit: number;
  voiceInputEnabled: boolean;
  ttsEnabled: boolean;
};

// ---------------------------------------------------------------------------
// 気分エンジン
// ---------------------------------------------------------------------------

/** 会話の中で起きた出来事。target は「言われた側」（効く相手） */
export type MoodEvent =
  | { kind: "praised"; target: CharacterId } // 褒められた
  | { kind: "scolded"; target: CharacterId } // 責められた・強くツッコまれた
  | { kind: "partnerWeak"; target: CharacterId } // 相方が弱気になった
  | { kind: "calledByUser"; target: CharacterId }; // ユーザーに名前を呼ばれた

/** 出来事の種類 */
export type MoodEventKind = MoodEvent["kind"];

/** 出来事を見つけるためのキーワード辞書 */
export type KeywordDict = {
  praise: string[]; // 褒める
  scold: string[]; // 責める・強くツッコむ
  weak: string[]; // 弱気
};

/** 1つの出来事による数値の変化量 */
export type MoodDelta = {
  assertiveness: number;
  mood: number;
};

/** 出来事ごとの数値の変化量（モード設定で決める） */
export type MoodRules = {
  maxDelta: number; // 1回の変化の上限（±）。初期値3
  praised: Record<CharacterId, MoodDelta>; // 褒められたときはキャラごとに違う
  scolded: MoodDelta;
  partnerWeak: MoodDelta;
  calledByUser: MoodDelta;
  reversedTurns: number; // 逆転状態に入ったら何発言続けるか。初期値2
};

// ---------------------------------------------------------------------------
// モード設定（src/modes/*.json の形）
// ---------------------------------------------------------------------------

/**
 * モード設定ファイルの形。
 * JSON を import すると文字列の型が広がる（"A" が string になる）ので、
 * 読み込む側で `import chat from "./modes/chat.json"; const mode = chat as ModeConfig;` とする。
 */
export type ModeConfig = {
  id: string;
  title: string;
  commonRules: string[];
  defaults: {
    maxRounds: MaxRounds;
    recentMessageLimit: number;
  };
  moodRules: MoodRules;
  keywords: KeywordDict;
  /** A と B を1人ずつ、A → B の順で入れる */
  characters: CharacterProfile[];
};
