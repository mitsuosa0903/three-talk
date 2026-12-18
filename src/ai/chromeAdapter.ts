// ChromeのAI（Gemini Nano / Prompt API）を使うアダプター。
// 参考：https://developer.chrome.com/docs/ai/prompt-api （2026-10-21 更新版を 2026-12-18 に確認）
//
// ■ promptStreaming() のチャンクは「差分」か「それまで全部」か
//   公式ドキュメントには明記がない（for await でチャンクを console.log する例だけ）。
//   以前の Chrome（〜130前後）は「それまで全部」を返し、その後の版で「差分」に変わったと
//   理解しているが、公式ドキュメントでは確かめられなかった。
//   そのため初期値は「差分」とし、オプション streamMode で切り替えられるようにした。
//   さらに「差分」扱いのときに、それまで全部を返しているように見えたら console.warn で知らせる。
//   TODO(Step 1): Chrome 148 の実機で、チャンクをそのまま console.log して確かめ、
//                 このコメントと streamMode の初期値を確定させる。
//
// ■ 入力量の測り方
//   Web 版では measureInputUsage() / inputQuota は廃止。measureContextUsage() / contextWindow を使う
//   （@types/dom-chromium-ai 0.0.18 の注記より）。

import {
  createAbortError,
  type AiAdapter,
  type AiAvailability,
  type GenerateRequest,
} from "./adapter";

export type ChromeStreamMode = "delta" | "cumulative";

export type ChromeAdapterOptions = {
  /** promptStreaming のチャンクの扱い。初期値 "delta"（上の TODO 参照） */
  streamMode?: ChromeStreamMode;
};

/** 入力・出力とも日本語のテキスト（availability と create で同じ指定にする） */
const CORE_OPTIONS: LanguageModelCreateCoreOptions = {
  expectedInputs: [{ type: "text", languages: ["ja"] }],
  expectedOutputs: [{ type: "text", languages: ["ja"] }],
};

/** このブラウザに LanguageModel があるか */
function hasLanguageModel(): boolean {
  return typeof globalThis !== "undefined" && "LanguageModel" in globalThis;
}

export class ChromeAdapter implements AiAdapter {
  readonly name = "chrome";

  private readonly streamMode: ChromeStreamMode;
  /** prepare() で作るセッション。入力量を測るのと contextWindow を知るために使う */
  private baseSession: LanguageModel | null = null;

  constructor(options: ChromeAdapterOptions = {}) {
    this.streamMode = options.streamMode ?? "delta";
  }

  get inputLimit(): number | undefined {
    return this.baseSession?.contextWindow;
  }

  async checkAvailability(): Promise<AiAvailability> {
    if (!hasLanguageModel()) return "unavailable";
    try {
      return await LanguageModel.availability(CORE_OPTIONS);
    } catch (err) {
      console.error("[ChromeAdapter] availability() に失敗", err);
      return "unavailable";
    }
  }

  async prepare(onProgress: (ratio: number) => void): Promise<void> {
    if (!hasLanguageModel()) throw new Error("このブラウザでは LanguageModel が使えません");
    if (this.baseSession) {
      onProgress(1);
      return;
    }
    onProgress(0);
    this.baseSession = await LanguageModel.create({
      ...CORE_OPTIONS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          // 公式の例は `e.loaded * 100` で％表示しているので、loaded は 0〜1 の割合とみなす。
          // TODO(Step 1): 実機で e.total も見て、割合で来ることを確かめる。
          const ratio = e.total > 0 ? e.loaded / e.total : e.loaded;
          onProgress(Math.min(1, Math.max(0, ratio)));
        });
      },
    });
    onProgress(1);
  }

  async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<string> {
    if (signal.aborted) throw createAbortError();
    if (!hasLanguageModel()) throw new Error("このブラウザでは LanguageModel が使えません");

    // 1発言ごとに、system を最初の指示にしたセッションを作り、終わったら破棄する（DESIGN.md）。
    // TODO(Step 1): 毎回作ると遅い場合は、話者ごとのセッションを clone() で使い回す形に変える。
    const session = await LanguageModel.create({
      ...CORE_OPTIONS,
      initialPrompts: [{ role: "system", content: req.system }],
      signal,
    });
    try {
      const stream = session.promptStreaming(req.user, { signal });
      let full = "";
      let warned = false;
      for await (const chunk of stream) {
        if (signal.aborted) throw createAbortError();
        let delta: string;
        if (this.streamMode === "cumulative") {
          // それまで全部が来る：前回までの続きだけを取り出す
          delta = chunk.startsWith(full) ? chunk.slice(full.length) : chunk;
          full = chunk.startsWith(full) ? chunk : full + chunk;
        } else {
          // 差分が来る：そのまま返す
          if (!warned && full.length >= 5 && chunk.startsWith(full)) {
            warned = true;
            console.warn(
              "[ChromeAdapter] チャンクが「それまで全部」のように見えます。streamMode: \"cumulative\" を検討してください。",
            );
          }
          delta = chunk;
          full += chunk;
        }
        if (delta) yield delta;
      }
    } finally {
      session.destroy();
    }
  }

  async measure(req: GenerateRequest): Promise<number> {
    if (!this.baseSession) throw new Error("prepare() の前に measure() は使えません");
    // system は initialPrompts として渡すが、measureContextUsage は user/assistant しか受け取れないため、
    // system と user をつないだ文字列で近似して測る。
    // TODO(Step 1): 実際のセッションの contextUsage と比べて、近似のずれが小さいか確かめる。
    return this.baseSession.measureContextUsage(`${req.system}\n\n${req.user}`);
  }
}

/** ChromeのAIのアダプターを作る（main.ts から使う） */
export function createChromeAdapter(options: ChromeAdapterOptions = {}): ChromeAdapter {
  return new ChromeAdapter(options);
}
