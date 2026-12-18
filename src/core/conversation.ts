// 会話の進行（DESIGN.md「会話の進行」「エラー時の動き」）。
// 画面にも AI の種類にも触らない。AI は options.adapter（AiAdapter）経由でだけ使う。

import { createAbortError, isAbortError, type AiAdapter, type GenerateRequest } from "../ai/adapter";
import type {
  CharacterId,
  CharacterProfile,
  CharacterState,
  ConversationMemory,
  Message,
} from "../types";
import type {
  BuildRequestInput,
  ConversationController,
  ConversationSnapshot,
  CreateConversation,
} from "./api";
import { addMessage, buildSummaryRequest } from "./memory";
import { applyEvents, consumeReversalTurn, decay, detectEvents, updateReversal } from "./mood";
import { buildRequest, postProcess } from "./prompt";
import { nextSpeaker, pickFirstSpeaker } from "./speaker";

/** options.timeoutMs を省略したときの値（api.ts「初期値 30000」） */
const DEFAULT_TIMEOUT_MS = 30_000;
/** 空の返答を作り直す回数（DESIGN.md「1回だけ作り直す」） */
const EMPTY_REPLY_RETRIES = 1;
/** measure が使えるとき、inputLimit のこの割合を超えたら古い発言を外す（DESIGN.md「上限の8割」） */
const INPUT_LIMIT_RATIO = 0.8;

const TEXT_INTERRUPTED = "…（中断）";
const TEXT_STUCK = "（言葉に詰まった）";
const TEXT_EMPTY = "……";

const MSG_REPLY_FAILED = "返事をうまく作れませんでした。もう一度送ってみてください。";
const MSG_REPLY_TIMEOUT = "返事に時間がかかりすぎたので止めました。もう一度送ってみてください。";
const MSG_SUMMARY_FAILED = "古い会話の要約を作れなかったので、前の要約のまま続けます。";
const MSG_UNEXPECTED = "思わぬエラーで会話を続けられません。リセットして最初からやり直してください。";

type AbortReason = "stop" | "timeout" | "reset";

/** いま動いている AI への依頼（1発言、または要約） */
type Active = { controller: AbortController; reason: AbortReason | null };

type SpeakOutcome = "ok" | "stopped" | "failed" | "cancelled";

function initialState(profile: CharacterProfile): CharacterState {
  return {
    id: profile.id,
    assertiveness: profile.baseAssertiveness,
    mood: profile.baseMood,
    reversedTurnsLeft: 0,
  };
}

function withState(
  states: Record<CharacterId, CharacterState>,
  id: CharacterId,
  s: CharacterState,
): Record<CharacterId, CharacterState> {
  return id === "A" ? { A: s, B: states.B } : { A: states.A, B: s };
}

/**
 * アダプターの返答を少しずつ受け取り、全文を返す。
 * signal が中断されたら、アダプターの応答を待たずにすぐ AbortError を投げる。
 */
async function collect(
  adapter: AiAdapter,
  req: GenerateRequest,
  signal: AbortSignal,
  onText: (soFar: string) => void,
): Promise<string> {
  if (signal.aborted) throw createAbortError();

  let onAbort: (() => void) | null = null;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  aborted.catch(() => {});

  const it = adapter.generate(req, signal)[Symbol.asyncIterator]();
  let raw = "";
  try {
    for (;;) {
      const next = it.next();
      next.catch(() => {});
      const r = await Promise.race([next, aborted]);
      if (r.done) break;
      raw += r.value;
      onText(raw);
    }
    return raw;
  } catch (err) {
    // 途中で終わったときは、アダプター側の後片付けを頼む（待たない）
    try {
      void Promise.resolve(it.return?.()).catch(() => {});
    } catch {
      // 無視
    }
    throw err;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export const createConversation: CreateConversation = (options) => {
  const { adapter, mode, profiles } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  let idCounter = 0;
  const createId = options.createId ?? (() => `msg-${++idCounter}`);
  const recentLimit = options.config.recentMessageLimit;
  const names: Record<CharacterId, string> = { A: profiles.A.name, B: profiles.B.name };

  let maxRounds = options.config.maxRounds;
  let memory: ConversationMemory = { summary: "", recent: [] };
  /** まだ要約に入れていない、はみ出した発言（古い順） */
  let pendingOverflow: Message[] = [];
  let lastAiSpeaker: CharacterId | null = null;
  /** reset のたびに増やす。古い send の続きが状態を書き換えないようにする */
  let runToken = 0;
  let active: Active | null = null;
  let stopRequested = false;

  const listeners = new Set<(snapshot: ConversationSnapshot) => void>();

  function initialSnapshot(): ConversationSnapshot {
    return {
      status: "idle",
      messages: [],
      states: { A: initialState(profiles.A), B: initialState(profiles.B) },
      speaking: null,
      summary: "",
      errorMessage: null,
    };
  }

  let snapshot: ConversationSnapshot = initialSnapshot();

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error("[conversation] listener でエラー", err);
      }
    }
  }

  function update(patch: Partial<ConversationSnapshot>): void {
    snapshot = { ...snapshot, ...patch };
    notify();
  }

  function remember(msg: Message): void {
    const r = addMessage(memory, msg, recentLimit);
    memory = r.memory;
    if (r.overflow.length > 0) pendingOverflow = [...pendingOverflow, ...r.overflow];
  }

  function startActive(): Active {
    const a: Active = { controller: new AbortController(), reason: null };
    active = a;
    return a;
  }

  function endActive(a: Active): void {
    if (active === a) active = null;
  }

  /** timeoutMs たったら a を中断する */
  async function withTimeout<T>(a: Active, fn: () => Promise<T>): Promise<T> {
    const timer = setTimeout(() => {
      if (!a.controller.signal.aborted) {
        a.reason = "timeout";
        a.controller.abort();
      }
    }, timeoutMs);
    try {
      return await fn();
    } finally {
      clearTimeout(timer);
    }
  }

  /** measure が使えるアダプターでは、上限の割合を超えないよう古い発言から外す */
  async function fitToLimit(input: BuildRequestInput): Promise<GenerateRequest> {
    let req = buildRequest(input);
    const limit = adapter.inputLimit;
    if (!adapter.measure || limit === undefined || limit <= 0) return req;

    let recent = input.memory.recent;
    try {
      while (recent.length > 0 && (await adapter.measure(req)) > limit * INPUT_LIMIT_RATIO) {
        recent = recent.slice(1);
        req = buildRequest({ ...input, memory: { ...input.memory, recent } });
      }
    } catch (err) {
      console.warn("[conversation] 入力量を測れませんでした。そのまま渡します", err);
    }
    return req;
  }

  /** 1発言：気分更新 → 指示の組み立て → 生成 → 後処理 → ログに追加 */
  async function speakOne(
    speaker: CharacterId,
    prev: Message,
    alive: () => boolean,
  ): Promise<{ outcome: SpeakOutcome; message: Message }> {
    const partner = nextSpeaker(speaker);
    const rules = mode.moodRules;

    // 気分の更新（出来事があったキャラに applyEvents、なかったキャラに decay → 両方に updateReversal）
    const events = detectEvents(prev, mode.keywords, names, speaker);
    const step = (id: CharacterId): CharacterState => {
      const s = snapshot.states[id];
      return events.some((ev) => ev.target === id)
        ? applyEvents(s, events, rules)
        : decay(s, profiles[id]);
    };
    const moved = { A: step("A"), B: step("B") };
    const states: Record<CharacterId, CharacterState> = {
      A: updateReversal(moved.A, moved.B, profiles.A, rules),
      B: updateReversal(moved.B, moved.A, profiles.B, rules),
    };
    const me = states[speaker];

    const draft: Message = {
      id: createId(),
      speaker,
      text: "",
      timestamp: now(),
      stateSnapshot: {
        assertiveness: me.assertiveness,
        mood: me.mood,
        reversed: me.reversedTurnsLeft > 0,
      },
    };
    const base = snapshot.messages;
    update({ states, speaking: speaker, messages: [...base, draft] });

    let shown = "";
    const show = (t: string): void => {
      if (!alive() || t === shown) return;
      shown = t;
      update({ messages: [...base, { ...draft, text: t }] });
    };

    const a = startActive();
    let text: string;
    let outcome: SpeakOutcome;
    let errorMessage: string | null = null;
    try {
      const req = await fitToLimit({
        speaker: profiles[speaker],
        partner: profiles[partner],
        state: me,
        memory,
        mode,
      });
      if (!alive()) return { outcome: "cancelled", message: draft };

      try {
        const final = await withTimeout(a, async () => {
          for (let attempt = 0; attempt <= EMPTY_REPLY_RETRIES; attempt++) {
            const raw = await collect(adapter, req, a.controller.signal, (soFar) =>
              show(postProcess(soFar, profiles[speaker], profiles[partner])),
            );
            const t = postProcess(raw, profiles[speaker], profiles[partner]);
            if (t.length > 0) return t;
            show("");
          }
          return "";
        });
        text = final.length > 0 ? final : TEXT_EMPTY;
        outcome = "ok";
      } catch (err) {
        if (!alive() || a.reason === "reset") return { outcome: "cancelled", message: draft };
        if (isAbortError(err) && a.reason === "stop") {
          text = shown + TEXT_INTERRUPTED;
          outcome = "stopped";
        } else {
          if (a.reason === "timeout") {
            console.error(`[conversation] ${timeoutMs}ms で返答が終わらなかったため中断しました`);
            errorMessage = MSG_REPLY_TIMEOUT;
          } else {
            console.error("[conversation] 返答の作成に失敗しました", err);
            errorMessage = MSG_REPLY_FAILED;
          }
          text = TEXT_STUCK;
          outcome = "failed";
        }
      }
    } finally {
      endActive(a);
    }

    if (!alive()) return { outcome: "cancelled", message: draft };

    const message: Message = { ...draft, text };
    remember(message);
    lastAiSpeaker = speaker;
    update({
      messages: [...base, message],
      states: withState(snapshot.states, speaker, consumeReversalTurn(snapshot.states[speaker])),
      speaking: null,
      ...(errorMessage !== null ? { errorMessage } : {}),
    });
    return { outcome, message };
  }

  /** はみ出した発言があれば要約を作る。失敗したら前の要約のまま */
  async function summarizeIfNeeded(alive: () => boolean): Promise<void> {
    if (pendingOverflow.length === 0) return;
    const overflow = pendingOverflow;
    update({ status: "summarizing", speaking: null });

    const a = startActive();
    try {
      const req = buildSummaryRequest(memory.summary, overflow, names);
      const raw = await withTimeout(a, () => collect(adapter, req, a.controller.signal, () => {}));
      if (!alive()) return;
      const summary = raw.trim();
      if (summary.length === 0) throw new Error("要約が空でした");
      memory = { ...memory, summary };
      pendingOverflow = pendingOverflow.slice(overflow.length);
      update({ summary });
    } catch (err) {
      if (!alive()) return;
      console.error("[conversation] 要約に失敗しました。前の要約を使います", err);
      // 前の要約をそのまま使い、今回の分は捨てる（失敗が続いても溜まり続けないように）
      pendingOverflow = pendingOverflow.slice(overflow.length);
      update({
        errorMessage: snapshot.errorMessage
          ? `${snapshot.errorMessage} ${MSG_SUMMARY_FAILED}`
          : MSG_SUMMARY_FAILED,
      });
    } finally {
      endActive(a);
    }
  }

  const controller: ConversationController = {
    getSnapshot() {
      return snapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async send(text) {
      if (snapshot.status !== "idle") return;
      const trimmed = text.trim();
      if (trimmed.length === 0) return;

      const token = ++runToken;
      const alive = () => token === runToken;
      stopRequested = false;

      try {
        const userMsg: Message = { id: createId(), speaker: "user", text: trimmed, timestamp: now() };
        remember(userMsg);
        update({
          status: "aiTalking",
          messages: [...snapshot.messages, userMsg],
          speaking: null,
          errorMessage: null,
        });

        const total = maxRounds * 2;
        let speaker = pickFirstSpeaker(trimmed, names, lastAiSpeaker);
        let prev: Message = userMsg;
        for (let i = 0; i < total; i++) {
          if (stopRequested) break;
          if (i > 0) speaker = nextSpeaker(speaker);
          const { outcome, message } = await speakOne(speaker, prev, alive);
          if (!alive() || outcome === "cancelled") return;
          prev = message;
          if (outcome !== "ok") break;
        }

        await summarizeIfNeeded(alive);
        if (!alive()) return;
        update({ status: "idle", speaking: null });
      } catch (err) {
        if (!alive()) return;
        console.error("[conversation] 想定外のエラー", err);
        if (active) {
          active.controller.abort();
          active = null;
        }
        update({ status: "error", speaking: null, errorMessage: MSG_UNEXPECTED });
      } finally {
        if (alive()) stopRequested = false;
      }
    },

    stop() {
      if (snapshot.status !== "aiTalking") return;
      stopRequested = true;
      if (active && !active.controller.signal.aborted) {
        active.reason = "stop";
        active.controller.abort();
      }
    },

    setMaxRounds(n) {
      maxRounds = n;
    },

    reset() {
      runToken++;
      stopRequested = false;
      if (active) {
        active.reason = "reset";
        active.controller.abort();
        active = null;
      }
      memory = { summary: "", recent: [] };
      pendingOverflow = [];
      lastAiSpeaker = null;
      snapshot = initialSnapshot();
      notify();
    },
  };

  return controller;
};
