// ダミーAI。決まったセリフを1文字ずつ返す。
// AIが使えない端末で画面や会話の流れを確かめるためと、自動テストのために使う。

import type { CharacterId } from "../types";
import {
  createAbortError,
  type AiAdapter,
  type AiAvailability,
  type GenerateRequest,
} from "./adapter";

export type DummyAdapterOptions = {
  /**
   * 1文字ごとの待ち時間（ミリ秒）。
   * 数値なら固定、関数なら毎回呼ぶ。省略時は 30〜80ms のランダム（画面用）。テストでは 0 を渡す。
   */
  delayMs?: number | (() => number);
  /** true なら generate が必ず失敗する（テスト用） */
  failAlways?: boolean;
  /** true なら generate が何も返さない（空の返答。テスト用） */
  emptyReply?: boolean;
  /** 話者ごとのセリフ。順番に返し、最後まで行ったら最初に戻る */
  lines?: Partial<Record<CharacterId, string[]>>;
  /** 要約の依頼に返す文 */
  summaryText?: string;
  /** checkAvailability が返す値（初期値 "available"） */
  availability?: AiAvailability;
};

const DEFAULT_LINES: Record<CharacterId, string[]> = {
  A: [
    "なぁなぁ聞いてや、それめっちゃおもろいやん！",
    "ほんまやって！俺もそれ考えててん。",
    "え、褒めた？そ、そんなんちゃうねん、たまたまやねん！",
    "よっしゃ、ほな俺がもっとすごい話したるわ。",
  ],
  B: [
    "いやいやいや、ちょっと落ち着きましょか。",
    "それ前も同じこと言うてましたやん。",
    "まあ、僕はええと思いますけどね。",
    "なんでやねん！話盛りすぎちゃうか。",
  ],
};

const DEFAULT_SUMMARY = "ユーザーとAさん・Bさんが雑談をした。";

/** 30〜80ms のランダムな待ち時間 */
function randomDelay(): number {
  return 30 + Math.floor(Math.random() * 51);
}

/** 指定ミリ秒待つ。signal が中断されたらすぐ AbortError で終わる */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class DummyAdapter implements AiAdapter {
  readonly name = "dummy";
  readonly inputLimit = undefined;

  private readonly options: DummyAdapterOptions;
  private readonly lines: Record<CharacterId, string[]>;
  private readonly nextIndex: Record<CharacterId, number> = { A: 0, B: 0 };

  constructor(options: DummyAdapterOptions = {}) {
    this.options = options;
    this.lines = {
      A: options.lines?.A?.length ? options.lines.A : DEFAULT_LINES.A,
      B: options.lines?.B?.length ? options.lines.B : DEFAULT_LINES.B,
    };
  }

  async checkAvailability(): Promise<AiAvailability> {
    return this.options.availability ?? "available";
  }

  async prepare(onProgress: (ratio: number) => void): Promise<void> {
    onProgress(0);
    onProgress(1);
  }

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<string> {
    if (signal.aborted) throw createAbortError();
    if (this.options.failAlways) throw new Error("DummyAdapter: failAlways が指定されています");
    if (this.options.emptyReply) return;

    const text = this.pickText(req);
    for (const ch of text) {
      const ms = this.delay();
      if (ms > 0) {
        await sleep(ms, signal);
      } else if (signal.aborted) {
        throw createAbortError();
      }
      yield ch;
    }
  }

  /** 依頼の種類と話者から、返すセリフを決める */
  private pickText(req: GenerateRequest): string {
    if (req.purpose?.kind === "summary") {
      return this.options.summaryText ?? DEFAULT_SUMMARY;
    }
    // purpose が無いときは A として扱う
    const speaker: CharacterId = req.purpose?.kind === "reply" ? req.purpose.speaker : "A";
    const list = this.lines[speaker];
    const i = this.nextIndex[speaker];
    this.nextIndex[speaker] = (i + 1) % list.length;
    return list[i] ?? "";
  }

  private delay(): number {
    const d = this.options.delayMs;
    if (typeof d === "number") return d;
    if (typeof d === "function") return d();
    return randomDelay();
  }
}

/** ダミーAIを作る（main.ts やテストから使う） */
export function createDummyAdapter(options: DummyAdapterOptions = {}): DummyAdapter {
  return new DummyAdapter(options);
}
