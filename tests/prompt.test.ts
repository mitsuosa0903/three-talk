import { describe, expect, it } from "vitest";
import { buildRequest, postProcess } from "../src/core/prompt";
import type {
  CharacterProfile,
  CharacterState,
  ConversationMemory,
  ModeConfig,
} from "../src/types";

const SPEAKER_A: CharacterProfile = {
  id: "A",
  name: "Aさん",
  role: "ボケ担当",
  personality: "強気で調子に乗りやすいお調子者",
  reversal: {
    trigger: "selfAssertivenessAtMost",
    threshold: 3,
    behavior: "照れて急に弱気になり、早口でごまかす",
  },
  attitudeToPartner: "Bさんには強気で張り合う",
  attitudeToUser: "「なぁなぁ聞いてや」と甘える",
  speechStyle: {
    firstPerson: "俺",
    endings: ["〜やねん", "〜やろ？"],
    catchphrases: ["ほんまやって！"],
    examples: [
      "なぁなぁ聞いてや、俺きのう天才的なこと思いついてん！",
      "ほんまやって！俺が言うたら間違いないやろ？",
    ],
  },
  forbidden: ["ツッコまない", "2文より長く話さない"],
  baseAssertiveness: 8,
  baseMood: 7,
  voiceName: "",
};

const PARTNER_B: CharacterProfile = {
  id: "B",
  name: "Bさん",
  role: "ツッコミ担当",
  personality: "冷静で普段は控えめで丁寧",
  reversal: {
    trigger: "partnerAssertivenessAtLeast",
    threshold: 9,
    behavior: "普段の控えめさをやめ、鋭くツッコむ",
  },
  attitudeToPartner: "Aさんには呆れつつ面倒を見る",
  attitudeToUser: "敬語まじりで話す",
  speechStyle: {
    firstPerson: "僕",
    endings: ["〜ですやん", "〜ちゃうか"],
    catchphrases: ["いやいやいや"],
    examples: ["いやいやいや、それ前も同じこと言うてましたやん。"],
  },
  forbidden: ["ボケない", "Aさんを本気で傷つける言い方をしない"],
  baseAssertiveness: 3,
  baseMood: 6,
  voiceName: "",
};

const MODE: ModeConfig = {
  id: "chat",
  title: "雑談",
  commonRules: ["関西弁で話す", "1回の発言は2文以内"],
  defaults: { maxRounds: 1, recentMessageLimit: 8 },
  moodRules: {
    maxDelta: 3,
    praised: {
      A: { assertiveness: -3, mood: 2 },
      B: { assertiveness: 1, mood: 2 },
    },
    scolded: { assertiveness: -2, mood: -1 },
    partnerWeak: { assertiveness: 2, mood: 0 },
    calledByUser: { assertiveness: 1, mood: 1 },
    reversedTurns: 2,
  },
  keywords: {
    praise: ["すごい"],
    scold: ["なんでやねん"],
    weak: ["ごめん"],
  },
  characters: [SPEAKER_A, PARTNER_B],
};

const NORMAL_STATE_A: CharacterState = {
  id: "A",
  assertiveness: 8,
  mood: 7,
  reversedTurnsLeft: 0,
};

const MEMORY: ConversationMemory = {
  summary: "昼ごはんの話題で盛り上がった。",
  recent: [
    { id: "m1", speaker: "user", text: "今日のお昼何がいい？", timestamp: 1000 },
    { id: "m2", speaker: "B", text: "カレーなんかどうですやん。", timestamp: 2000 },
  ],
};

describe("prompt（AIへの指示の組み立てと返答の後処理）", () => {
  describe("buildRequest（AIへの依頼の組み立て）", () => {
    it("system に共通ルール・話者の設定・今の気分が入る", () => {
      const req = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: NORMAL_STATE_A,
        memory: MEMORY,
        mode: MODE,
      });

      // 共通ルール
      expect(req.system).toContain("関西弁で話す");
      expect(req.system).toContain("1回の発言は2文以内");

      // 話者の設定（5層）
      expect(req.system).toContain(SPEAKER_A.name);
      expect(req.system).toContain(SPEAKER_A.role);
      expect(req.system).toContain(SPEAKER_A.personality);
      expect(req.system).toContain(SPEAKER_A.attitudeToPartner);
      expect(req.system).toContain(SPEAKER_A.attitudeToUser);
      expect(req.system).toContain(SPEAKER_A.speechStyle.firstPerson);
      expect(req.system).toContain("〜やねん");
      expect(req.system).toContain("ほんまやって！");
      expect(req.system).toContain(SPEAKER_A.speechStyle.examples[0]!);
      expect(req.system).toContain("ツッコまない");

      // 今の気分
      expect(req.system).toContain("8/10");
      expect(req.system).toContain("7/10");
    });

    it("system に相方の設定の中身は入らない", () => {
      const req = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: NORMAL_STATE_A,
        memory: MEMORY,
        mode: MODE,
      });

      expect(req.system).not.toContain(PARTNER_B.role);
      expect(req.system).not.toContain(PARTNER_B.personality);
      expect(req.system).not.toContain(PARTNER_B.attitudeToPartner);
      expect(req.system).not.toContain(PARTNER_B.attitudeToUser);
      expect(req.system).not.toContain(PARTNER_B.reversal.behavior);
      expect(req.system).not.toContain("いやいやいや");
      expect(req.system).not.toContain(PARTNER_B.speechStyle.examples[0]!);
      expect(req.system).not.toContain("ボケない");
    });

    it("逆転中（reversedTurnsLeft > 0）のときだけ逆転のふるまいが system に入る", () => {
      const normalReq = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: { id: "A", assertiveness: 8, mood: 7, reversedTurnsLeft: 0 },
        memory: MEMORY,
        mode: MODE,
      });
      expect(normalReq.system).not.toContain(SPEAKER_A.reversal.behavior);

      const reversedReq = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: { id: "A", assertiveness: 2, mood: 7, reversedTurnsLeft: 2 },
        memory: MEMORY,
        mode: MODE,
      });
      expect(reversedReq.system).toContain(SPEAKER_A.reversal.behavior);
    });

    it("purpose に話者ID付きの reply が正しく入る", () => {
      const reqA = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: NORMAL_STATE_A,
        memory: MEMORY,
        mode: MODE,
      });
      expect(reqA.purpose).toEqual({ kind: "reply", speaker: "A" });

      const reqB = buildRequest({
        speaker: PARTNER_B,
        partner: SPEAKER_A,
        state: { id: "B", assertiveness: 3, mood: 6, reversedTurnsLeft: 0 },
        memory: MEMORY,
        mode: MODE,
      });
      expect(reqB.purpose).toEqual({ kind: "reply", speaker: "B" });
    });

    it("user に要約・直近の会話・次の話者の番の指示が入る", () => {
      const req = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: NORMAL_STATE_A,
        memory: MEMORY,
        mode: MODE,
      });

      expect(req.user).toContain(MEMORY.summary);
      expect(req.user).toContain("今日のお昼何がいい？");
      expect(req.user).toContain("カレーなんかどうですやん。");
      expect(req.user).toContain(SPEAKER_A.name);

      // 要約が空のときは「なし」が入る
      const noSummaryReq = buildRequest({
        speaker: SPEAKER_A,
        partner: PARTNER_B,
        state: NORMAL_STATE_A,
        memory: { summary: "", recent: MEMORY.recent },
        mode: MODE,
      });
      expect(noSummaryReq.user).toContain("なし");
    });
  });

  describe("postProcess（返答の後処理）", () => {
    it("先頭の「名前：」「名前:」を取り除く", () => {
      expect(postProcess("Aさん：ほんまやって！", SPEAKER_A, PARTNER_B)).toBe("ほんまやって！");
      expect(postProcess("Aさん: ほんまやって！", SPEAKER_A, PARTNER_B)).toBe("ほんまやって！");
      expect(postProcess("  Aさん：  俺に任せとき！ ", SPEAKER_A, PARTNER_B)).toBe(
        "俺に任せとき！",
      );
    });

    it("文が2つまでになり、3文目以降が切られる", () => {
      const raw = "1文目やねん。2文目やで！3文目はいらんやろ？";
      expect(postProcess(raw, SPEAKER_A, PARTNER_B)).toBe("1文目やねん。2文目やで！");

      const withQuestion = "ほんまか？そりゃすごい！もう1個話したるわ。";
      expect(postProcess(withQuestion, SPEAKER_A, PARTNER_B)).toBe("ほんまか？そりゃすごい！");

      const twoSentences = "ちょうど1文目。ちょうど2文目！";
      expect(postProcess(twoSentences, SPEAKER_A, PARTNER_B)).toBe("ちょうど1文目。ちょうど2文目！");
    });

    it("相方の名前で始まる行から後が切られる", () => {
      const raw = "俺が天才やねん！\nBさん：いやいやいや、落ち着きましょか。";
      expect(postProcess(raw, SPEAKER_A, PARTNER_B)).toBe("俺が天才やねん！");

      const rawHalfColon = "ほんまやって！\nBさん: なんでやねん！\nAさん：ちゃうねん！";
      expect(postProcess(rawHalfColon, SPEAKER_A, PARTNER_B)).toBe("ほんまやって！");
    });

    it("名前除去・相方行カット・2文制限を同時に処理できる", () => {
      const raw =
        "Aさん：1文目やで。2文目やねん！3文目は切られる。\nBさん：相方のセリフは入らへん。";
      expect(postProcess(raw, SPEAKER_A, PARTNER_B)).toBe("1文目やで。2文目やねん！");
    });

    it("整えた結果が空なら空文字を返す", () => {
      expect(postProcess("", SPEAKER_A, PARTNER_B)).toBe("");
      expect(postProcess("   \n  ", SPEAKER_A, PARTNER_B)).toBe("");
      expect(postProcess("Aさん：", SPEAKER_A, PARTNER_B)).toBe("");
      expect(postProcess("Bさん：相方だけ話した", SPEAKER_A, PARTNER_B)).toBe("");
    });
  });
});
