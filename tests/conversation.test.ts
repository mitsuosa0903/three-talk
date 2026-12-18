import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiAdapter, GenerateRequest } from "../src/ai/adapter";
import { createDummyAdapter } from "../src/ai/dummyAdapter";
import type { ConversationStatus } from "../src/core/api";
import { createConversation } from "../src/core/conversation";
import chatModeJson from "../src/modes/chat.json";
import type { AppConfig, CharacterId, CharacterProfile, ModeConfig } from "../src/types";

const BASE_MODE = chatModeJson as ModeConfig;

function makeProfiles(
  overrides?: Partial<Record<CharacterId, Partial<CharacterProfile>>>,
): Record<CharacterId, CharacterProfile> {
  const a = BASE_MODE.characters.find((c) => c.id === "A");
  const b = BASE_MODE.characters.find((c) => c.id === "B");
  if (!a || !b) {
    throw new Error("chat.json に A・B のキャラ設定がありません");
  }
  return {
    A: { ...a, ...overrides?.A },
    B: { ...b, ...overrides?.B },
  };
}

function makeConfig(overrides?: Partial<AppConfig>): AppConfig {
  return {
    maxRounds: 1,
    recentMessageLimit: 8,
    voiceInputEnabled: false,
    ttsEnabled: false,
    ...overrides,
  };
}

function makeIdGenerator(): () => string {
  let seq = 0;
  return () => `msg-${++seq}`;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("conversation（会話の進行）", () => {
  it("往復数3でAIの発言が6回、往復数1で2回行われる", async () => {
    const profiles = makeProfiles();

    const conv3 = createConversation({
      adapter: createDummyAdapter({ delayMs: 0 }),
      mode: BASE_MODE,
      profiles,
      config: makeConfig({ maxRounds: 3 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv3.send("こんにちは");
    const snap3 = conv3.getSnapshot();
    const aiMsgs3 = snap3.messages.filter((m) => m.speaker !== "user");

    expect(snap3.status).toBe("idle");
    expect(snap3.speaking).toBeNull();
    expect(snap3.errorMessage).toBeNull();
    expect(aiMsgs3).toHaveLength(6);
    expect(aiMsgs3.map((m) => m.speaker)).toEqual(["A", "B", "A", "B", "A", "B"]);

    const conv1 = createConversation({
      adapter: createDummyAdapter({ delayMs: 0 }),
      mode: BASE_MODE,
      profiles,
      config: makeConfig({ maxRounds: 1 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv1.send("こんにちは");
    const snap1 = conv1.getSnapshot();
    const aiMsgs1 = snap1.messages.filter((m) => m.speaker !== "user");

    expect(snap1.status).toBe("idle");
    expect(aiMsgs1).toHaveLength(2);
    expect(aiMsgs1.map((m) => m.speaker)).toEqual(["A", "B"]);
  });

  it("setMaxRounds で往復数を変えると次の send から反映される", async () => {
    const conv = createConversation({
      adapter: createDummyAdapter({ delayMs: 0 }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 1 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    conv.setMaxRounds(3);
    await conv.send("よろしく");

    const aiMsgs = conv.getSnapshot().messages.filter((m) => m.speaker !== "user");
    expect(aiMsgs).toHaveLength(6);
  });

  it("空白だけの送信は何もしない", async () => {
    const conv = createConversation({
      adapter: createDummyAdapter({ delayMs: 0 }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 1 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv.send("   \n\t  ");

    expect(conv.getSnapshot().status).toBe("idle");
    expect(conv.getSnapshot().messages).toHaveLength(0);
  });

  it("途中で stop() すると idle に戻り、途中までの発言に「…（中断）」が付く", async () => {
    const conv = createConversation({
      adapter: createDummyAdapter({
        delayMs: 0,
        lines: {
          A: ["あいうえおかきくけこさしすせそ"],
          B: ["たちつてとなにぬねのはひふへほ"],
        },
      }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 3 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    let stopped = false;
    const unsubscribe = conv.subscribe((snap) => {
      const last = snap.messages[snap.messages.length - 1];
      if (
        !stopped &&
        snap.status === "aiTalking" &&
        snap.speaking !== null &&
        last &&
        last.speaker !== "user" &&
        last.text.length >= 3
      ) {
        stopped = true;
        conv.stop();
      }
    });

    await conv.send("何か話して");
    unsubscribe();

    expect(stopped).toBe(true);
    const snap = conv.getSnapshot();
    const aiMsgs = snap.messages.filter((m) => m.speaker !== "user");

    expect(snap.status).toBe("idle");
    expect(snap.speaking).toBeNull();
    expect(aiMsgs).toHaveLength(1);
    expect(aiMsgs[0]?.text.endsWith("…（中断）")).toBe(true);
    expect(aiMsgs[0]?.text.length).toBeGreaterThan("…（中断）".length);
  });

  it("failAlways でエラーになっても idle に戻り、errorMessage が入り「（言葉に詰まった）」になる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const conv = createConversation({
      adapter: createDummyAdapter({ delayMs: 0, failAlways: true }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 3 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv.send("こんにちは");

    const snap = conv.getSnapshot();
    const aiMsgs = snap.messages.filter((m) => m.speaker !== "user");

    expect(snap.status).toBe("idle");
    expect(snap.speaking).toBeNull();
    expect(snap.errorMessage).toBeTruthy();
    expect(aiMsgs).toHaveLength(1);
    expect(aiMsgs[0]?.text).toBe("（言葉に詰まった）");
  });

  it("emptyReply のときは1回だけ作り直し、それでも空なら「……」になる", async () => {
    const adapter = createDummyAdapter({ delayMs: 0, emptyReply: true });
    const generateSpy = vi.spyOn(adapter, "generate");

    const conv = createConversation({
      adapter,
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 1, recentMessageLimit: 8 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv.send("こんにちは");

    const snap = conv.getSnapshot();
    const aiMsgs = snap.messages.filter((m) => m.speaker !== "user");

    expect(snap.status).toBe("idle");
    expect(aiMsgs).toHaveLength(2);
    expect(aiMsgs[0]?.text).toBe("……");
    expect(aiMsgs[1]?.text).toBe("……");

    // 各発言につき初回 + 作り直し1回 = 2回ずつ、合計4回呼ばれる
    const replyCalls = generateSpy.mock.calls.filter(([req]) => req.purpose?.kind === "reply");
    expect(replyCalls).toHaveLength(4);
  });

  it("タイムアウト（偽のタイマー）で自動中断され、idle に戻る", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const adapter = createDummyAdapter({
      delayMs: 40_000,
      lines: {
        A: ["あいうえお"],
        B: ["かきくけこ"],
      },
    });

    const conv = createConversation({
      adapter,
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 3 }),
      timeoutMs: 30_000,
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    const sendPromise = conv.send("ゆっくり話して");

    // 29秒時点ではまだ話し中
    await vi.advanceTimersByTimeAsync(29_000);
    expect(conv.getSnapshot().status).toBe("aiTalking");

    // 30秒を超えるとタイムアウトして中断される
    await vi.advanceTimersByTimeAsync(2_000);
    await sendPromise;

    const snap = conv.getSnapshot();
    const aiMsgs = snap.messages.filter((m) => m.speaker !== "user");

    expect(snap.status).toBe("idle");
    expect(snap.speaking).toBeNull();
    expect(snap.errorMessage).toBeTruthy();
    expect(aiMsgs).toHaveLength(1);
    expect(aiMsgs[0]?.text).toBe("（言葉に詰まった）");
  });

  it("直近メッセージ数の上限を超えると summarizing を通って要約が更新される", async () => {
    const statuses: ConversationStatus[] = [];

    const conv = createConversation({
      adapter: createDummyAdapter({
        delayMs: 0,
        summaryText: "これまでの会話の要約です。",
      }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 3, recentMessageLimit: 4 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    const unsubscribe = conv.subscribe((snap) => {
      statuses.push(snap.status);
    });

    await conv.send("たくさん話そう");
    unsubscribe();

    expect(statuses).toContain("aiTalking");
    expect(statuses).toContain("summarizing");
    expect(statuses[statuses.length - 1]).toBe("idle");
    expect(conv.getSnapshot().status).toBe("idle");
    expect(conv.getSnapshot().summary).toBe("これまでの会話の要約です。");
  });

  it("上限を超えていないときは summarizing を通らず、要約に失敗しても前の要約を保って idle に戻る", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    // 上限以内（1 + 2 = 3件 <= 8件）
    const shortStatuses: ConversationStatus[] = [];
    const shortConv = createConversation({
      adapter: createDummyAdapter({ delayMs: 0, summaryText: "呼ばれないはず" }),
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 1, recentMessageLimit: 8 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });
    const unsubShort = shortConv.subscribe((s) => shortStatuses.push(s.status));
    await shortConv.send("ひとこと");
    unsubShort();

    expect(shortStatuses).not.toContain("summarizing");
    expect(shortConv.getSnapshot().summary).toBe("");

    // 要約だけ失敗するアダプターでも idle に戻り、前の要約をそのまま使う
    const baseDummy = createDummyAdapter({ delayMs: 0 });
    let summaryAttempt = 0;
    const flakySummaryAdapter: AiAdapter = {
      name: "flaky-summary",
      checkAvailability: () => baseDummy.checkAvailability(),
      prepare: (onProgress) => baseDummy.prepare(onProgress),
      async *generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<string> {
        if (req.purpose?.kind === "summary") {
          summaryAttempt++;
          if (summaryAttempt === 1) {
            yield "最初の要約";
            return;
          }
          throw new Error("要約失敗テスト");
        }
        yield* baseDummy.generate(req, signal);
      },
    };

    const conv = createConversation({
      adapter: flakySummaryAdapter,
      mode: BASE_MODE,
      profiles: makeProfiles(),
      config: makeConfig({ maxRounds: 3, recentMessageLimit: 4 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv.send("1回目の会話");
    expect(conv.getSnapshot().summary).toBe("最初の要約");

    await conv.send("2回目の会話");
    expect(conv.getSnapshot().status).toBe("idle");
    expect(conv.getSnapshot().summary).toBe("最初の要約");
  });

  it("逆転状態に入ったキャラは MoodRules.reversedTurns の回数だけ話すと通常に戻る", async () => {
    const profiles = makeProfiles({
      A: { baseAssertiveness: 6 },
    });
    const mode: ModeConfig = {
      ...BASE_MODE,
      moodRules: {
        ...BASE_MODE.moodRules,
        reversedTurns: 2,
      },
    };
    // キーワードを含まない中立なセリフで自然減衰させる
    const adapter = createDummyAdapter({
      delayMs: 0,
      lines: {
        A: ["ふつうの話やで。"],
        B: ["なるほどですね。"],
      },
    });

    const conv = createConversation({
      adapter,
      mode,
      profiles,
      config: makeConfig({ maxRounds: 3, recentMessageLimit: 12 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    // ユーザーが褒めると A の強気度が 6 - 3 = 3 になり逆転に入る（reversedTurns = 2）
    await conv.send("すごい！");

    const aMsgs = conv.getSnapshot().messages.filter((m) => m.speaker === "A");
    expect(aMsgs).toHaveLength(3);
    expect(aMsgs[0]?.stateSnapshot?.reversed).toBe(true);
    expect(aMsgs[1]?.stateSnapshot?.reversed).toBe(true);
    expect(aMsgs[2]?.stateSnapshot?.reversed).toBe(false);
    expect(conv.getSnapshot().states.A.reversedTurnsLeft).toBe(0);
  });

  it("reset() で発言・要約・気分・エラーが初期状態に戻る", async () => {
    const profiles = makeProfiles();
    const conv = createConversation({
      adapter: createDummyAdapter({
        delayMs: 0,
        summaryText: "リセット前の要約",
      }),
      mode: BASE_MODE,
      profiles,
      config: makeConfig({ maxRounds: 3, recentMessageLimit: 4 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    await conv.send("Aさんすごいね！");
    expect(conv.getSnapshot().messages.length).toBeGreaterThan(0);
    expect(conv.getSnapshot().summary).toBe("リセット前の要約");

    conv.reset();
    const snap = conv.getSnapshot();

    expect(snap.status).toBe("idle");
    expect(snap.messages).toEqual([]);
    expect(snap.summary).toBe("");
    expect(snap.speaking).toBeNull();
    expect(snap.errorMessage).toBeNull();
    expect(snap.states).toEqual({
      A: {
        id: "A",
        assertiveness: profiles.A.baseAssertiveness,
        mood: profiles.A.baseMood,
        reversedTurnsLeft: 0,
      },
      B: {
        id: "B",
        assertiveness: profiles.B.baseAssertiveness,
        mood: profiles.B.baseMood,
        reversedTurnsLeft: 0,
      },
    });
  });

  it("話し中に reset() を呼ぶと中断して初期状態に戻る", async () => {
    const profiles = makeProfiles();
    const conv = createConversation({
      adapter: createDummyAdapter({
        delayMs: 0,
        lines: {
          A: ["あいうえおかきくけこさしすせそ"],
          B: ["たちつてとなにぬねのはひふへほ"],
        },
      }),
      mode: BASE_MODE,
      profiles,
      config: makeConfig({ maxRounds: 3 }),
      createId: makeIdGenerator(),
      now: () => 1000,
    });

    let resetCalled = false;
    const unsubscribe = conv.subscribe((snap) => {
      const last = snap.messages[snap.messages.length - 1];
      if (
        !resetCalled &&
        snap.status === "aiTalking" &&
        snap.speaking !== null &&
        last &&
        last.speaker !== "user" &&
        last.text.length >= 2
      ) {
        resetCalled = true;
        conv.reset();
      }
    });

    await conv.send("話して");
    unsubscribe();

    expect(resetCalled).toBe(true);
    const snap = conv.getSnapshot();
    expect(snap.status).toBe("idle");
    expect(snap.messages).toEqual([]);
    expect(snap.summary).toBe("");
    expect(snap.speaking).toBeNull();
    expect(snap.errorMessage).toBeNull();
  });
});
