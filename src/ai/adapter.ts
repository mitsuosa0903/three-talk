// AIアダプターの共通の形。core はこのファイルだけを知り、
// ダミーAIとChromeのAIのどちらが使われているかは知らない（main.ts で決めて渡す）。

import type { CharacterId } from "../types";

/** AIが使えるかどうか（Chrome の LanguageModel.availability() と同じ4値） */
export type AiAvailability = "available" | "downloadable" | "downloading" | "unavailable";

/** AIに渡す1回分の依頼 */
export type GenerateRequest = {
  system: string; // 共通ルール＋話者の設定＋今の気分
  user: string; // 要約＋直近の会話＋「次は〇〇の番です」
  /**
   * 何のための依頼か（DESIGN.md への追加）。
   * 本物のAIは見ない。ダミーAIが「誰のセリフを返すか」を決めるためと、ログ・計測用。
   * prompt.ts の buildRequest は { kind: "reply", speaker }、
   * memory.ts の buildSummaryRequest は { kind: "summary" } を必ず入れる。
   */
  purpose?: { kind: "reply"; speaker: CharacterId } | { kind: "summary" };
};

export interface AiAdapter {
  readonly name: string;
  /** 一度に渡せる量の上限（分かる場合）。Chrome では prepare() の後に分かる */
  readonly inputLimit?: number;
  /** 使えるかどうかを確かめる。例外は投げず、使えなければ "unavailable" を返す */
  checkAvailability(): Promise<AiAvailability>;
  /** 初回ダウンロードのため、必ずボタンのクリックから呼ぶ。ratio は 0〜1 */
  prepare(onProgress: (ratio: number) => void): Promise<void>;
  /**
   * 1発言ぶんの返答を少しずつ返す。
   * - 1つ1つのチャンクは必ず「差分」（新しく増えた文字だけ）。足し合わせると全文になる
   * - signal が中断されたら、すぐに name が "AbortError" の DOMException を投げて終わる
   * - それ以外の失敗は普通の例外として投げる
   */
  generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<string>;
  /** 入力量を測る（上限チェック用、単位は inputLimit と同じ）。測れないAIは用意しない */
  measure?(req: GenerateRequest): Promise<number>;
}

/** 中断を表す例外を作る（アダプター共通） */
export function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

/** 例外が中断によるものかどうか */
export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}
