// core の関数と型の約束事（3ペイン共通）。ここには型だけを書き、処理の中身は書かない。
//
// 実装する側（core）は、次のように型を付けて export する：
//   export const detectEvents: DetectEvents = (msg, dict, names, nextSpeaker) => { ... };
// 使う側（ui / main.ts / tests）は、関数を各ファイルから import する：
//   import { createConversation } from "./core/conversation";
//
// 決まりごと
// - core の関数は画面（DOM）にも AI の種類にも触らない。AI は AiAdapter 経由でだけ使う
// - 引数のオブジェクトは書き換えず、新しいオブジェクトを返す（副作用なし）
// - 強気度・機嫌はいつも 0〜10 の整数に収める

import type { AiAdapter, GenerateRequest } from "../ai/adapter";
import type {
  AppConfig,
  CharacterId,
  CharacterProfile,
  CharacterState,
  ConversationMemory,
  KeywordDict,
  MaxRounds,
  Message,
  ModeConfig,
  MoodEvent,
  MoodRules,
} from "../types";

export type { GenerateRequest };

// ===========================================================================
// mood.ts（気分エンジン）
// ===========================================================================

/**
 * 直前の発言から出来事を見つける。出来事は「言われた側」に効く。
 * - msg：直前の発言（ユーザーかキャラ）
 * - dict：キーワード辞書
 * - names：キャラの名前（ユーザーの発言に名前があれば calledByUser）
 * - nextSpeaker：次に話すキャラ（ユーザーの発言の「褒める」「責める」が効く相手）
 * - 戻り値：見つかった出来事の一覧（なければ空配列）
 */
export type DetectEvents = (
  msg: Message,
  dict: KeywordDict,
  names: Record<CharacterId, string>,
  nextSpeaker: CharacterId,
) => MoodEvent[];

/**
 * 出来事1つ分の変化をキャラの気分に当てる。
 * - state：出来事が効くキャラの今の気分（state.id === ev.target のときだけ呼ぶ）
 * - ev：出来事
 * - rules：変化量（1回の変化は ±rules.maxDelta まで、値は 0〜10）
 * - 戻り値：新しい気分
 */
export type ApplyEvent = (state: CharacterState, ev: MoodEvent, rules: MoodRules) => CharacterState;

/**
 * 出来事がなかったキャラの気分を、基本値へ1ずつ近づける。
 * - state：今の気分
 * - profile：そのキャラの設定（baseAssertiveness / baseMood を使う）
 * - 戻り値：新しい気分
 */
export type Decay = (state: CharacterState, profile: CharacterProfile) => CharacterState;

/**
 * 逆転状態に入るかを判定する。reversedTurnsLeft が 0 のときだけ条件を見て、入るなら rules.reversedTurns を入れる。
 * - self：判定するキャラの気分
 * - partner：相方の気分
 * - profile：判定するキャラの設定（reversal.trigger / threshold を使う）
 * - rules：reversedTurns（何発言続けるか）を使う
 * - 戻り値：新しい気分（reversedTurnsLeft を減らすのは会話側の役目。ここでは減らさない）
 */
export type UpdateReversal = (
  self: CharacterState,
  partner: CharacterState,
  profile: CharacterProfile,
  rules: MoodRules,
) => CharacterState;

// ===========================================================================
// speaker.ts（次に話す人）
// ===========================================================================

/**
 * ユーザーの発言の後に最初に話すキャラを決める。
 * 名前が含まれていればその人（両方なら先に出てきた方）、なければ直前に話していない方
 * （lastAiSpeaker が null なら A）。
 * - 戻り値：最初に話すキャラ
 */
export type PickFirstSpeaker = (
  userText: string,
  names: Record<CharacterId, string>,
  lastAiSpeaker: CharacterId | null,
) => CharacterId;

/**
 * 次に話すキャラを返す（A ↔ B を必ず交互にする）。
 * - 戻り値：current の相方
 */
export type NextSpeaker = (current: CharacterId) => CharacterId;

// ===========================================================================
// prompt.ts（AIへの指示の組み立てと返答の後処理）
// ===========================================================================

/** buildRequest に渡すもの */
export type BuildRequestInput = {
  speaker: CharacterProfile; // 今回話すキャラの設定（system に入れる）
  partner: CharacterProfile; // 相方の設定（名前だけ使う。相方の設定の中身は system に入れない）
  state: CharacterState; // 今回話すキャラの今の気分（逆転中なら reversal.behavior も入れる）
  memory: ConversationMemory; // 要約と直近の会話（user に入れる）
  mode: ModeConfig; // 共通ルール（commonRules）を使う
};

/**
 * 1発言分のAIへの依頼を組み立てる（DESIGN.md の system / user の形）。
 * - 戻り値：GenerateRequest。purpose には必ず { kind: "reply", speaker: speaker.id } を入れる
 */
export type BuildRequest = (input: BuildRequestInput) => GenerateRequest;

/**
 * AIの生の返答を整える。
 * 先頭の「名前：」「名前:」を取る → 相方の名前で始まる行から後を切る → 3文目以降を切る（「。」「！」「？」で数える）。
 * - raw：AIの生の返答（全文）
 * - speaker：話したキャラの設定
 * - partner：相方の設定
 * - 戻り値：整えた文字列。空なら ""（作り直しと「……」への置き換えは会話側の役目）
 */
export type PostProcess = (raw: string, speaker: CharacterProfile, partner: CharacterProfile) => string;

// ===========================================================================
// memory.ts（直近の会話と要約）
// ===========================================================================

/** addMessage の戻り値 */
export type AddMessageResult = {
  memory: ConversationMemory; // メッセージを足した後の記憶（recent は limit 件以下）
  overflow: Message[]; // recent からはみ出した古い発言（古い順）。要約に足す分
};

/**
 * 記憶にメッセージを1件足し、直近 limit 件からはみ出した分を返す。
 * - memory：今の記憶
 * - msg：足すメッセージ
 * - limit：recentMessageLimit（初期値8）
 * - 戻り値：新しい記憶と、はみ出した発言
 */
export type AddMessage = (memory: ConversationMemory, msg: Message, limit: number) => AddMessageResult;

/**
 * 要約を作るための依頼を組み立てる。
 * 指示は「これまでの要約と、新しく加わった発言を合わせて、3行以内で要約して」。
 * - previousSummary：これまでの要約（なければ ""）
 * - overflow：新しく要約に足す発言（古い順）
 * - names：キャラの名前（発言者の表示に使う）
 * - 戻り値：GenerateRequest。purpose には必ず { kind: "summary" } を入れる
 */
export type BuildSummaryRequest = (
  previousSummary: string,
  overflow: Message[],
  names: Record<CharacterId, string>,
) => GenerateRequest;

// ===========================================================================
// conversation.ts（会話の進行）
// ===========================================================================

/**
 * 会話の状態。
 * AIの準備中（preparing）は会話の状態ではなく、画面側（setupScreen と main.ts）で扱う。
 * - idle：ユーザーの入力待ち（送信できる）
 * - aiTalking：A と B が交互に話している（止めるが押せる）
 * - summarizing：古い会話の要約を作っている（終われば idle）
 * - error：想定外の例外で会話を続けられない（reset() で idle に戻す）。
 *          返答作成の失敗・30秒の時間切れ・要約の失敗では error にせず、DESIGN.md どおり idle に戻す
 */
export type ConversationStatus = "idle" | "aiTalking" | "summarizing" | "error";

/** 画面に渡す会話の今の様子。変わるたびに新しいオブジェクトを作る（中身を書き換えない） */
export type ConversationSnapshot = {
  status: ConversationStatus;
  /**
   * 画面に出す全部の発言（古い順。AIに渡す直近分とは別）。
   * speaking が null でないとき、最後の1件は「いま書いている途中」の発言で、text が少しずつ伸びる。
   */
  messages: Message[];
  states: Record<CharacterId, CharacterState>; // A・B の今の気分
  speaking: CharacterId | null; // 話し中のキャラ（いなければ null）
  summary: string; // 古い会話の要約（なければ ""）
  errorMessage: string | null; // 画面に出す案内（なければ null）。返答の失敗時も入れる
};

/** createConversation に渡すもの */
export type ConversationOptions = {
  adapter: AiAdapter; // 使うAI（ダミーかChromeかは main.ts で決める）
  mode: ModeConfig; // 共通ルール・キーワード・変化量
  profiles: Record<CharacterId, CharacterProfile>; // A・B の設定（localStorage の内容を優先して main.ts で決める）
  config: AppConfig; // 往復数の初期値と recentMessageLimit
  timeoutMs?: number; // 1発言の時間切れ（初期値 30000）
  createId?: () => string; // メッセージIDの作り方（テストで固定するため。初期値は連番など）
  now?: () => number; // 現在時刻（テストで固定するため。初期値 Date.now）
};

/** 会話を動かすための操作 */
export type ConversationController = {
  /** 今の様子を返す */
  getSnapshot(): ConversationSnapshot;
  /** 様子が変わるたびに listener を呼ぶ。戻り値は解除関数 */
  subscribe(listener: (snapshot: ConversationSnapshot) => void): () => void;
  /**
   * ユーザーの発言を送り、A・B に往復数×2 回話させる。idle に戻ったら（要約も済んだら）解決する。
   * idle 以外のときと、空白だけの文字のときは何もしない
   */
  send(text: string): Promise<void>;
  /** AIの発言を止める。途中までの文字に「…（中断）」を付けて残し、ユーザーの番に戻す */
  stop(): void;
  /** 往復数を変える。次の send から効く */
  setMaxRounds(n: MaxRounds): void;
  /** 会話を最初からにする（発言・要約を消し、気分を基本値に戻す。話し中なら止める） */
  reset(): void;
};

/**
 * 会話を作る。キャラの設定を変えたときは、作り直す（main.ts の役目）。
 * - 戻り値：ConversationController（status は idle から始まる）
 */
export type CreateConversation = (options: ConversationOptions) => ConversationController;
