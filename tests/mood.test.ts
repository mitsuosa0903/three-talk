import { describe, expect, it } from "vitest";
import { applyEvent, decay, detectEvents, updateReversal } from "../src/core/mood";
import type {
  CharacterId,
  CharacterProfile,
  CharacterState,
  KeywordDict,
  Message,
  MoodEvent,
  MoodRules,
} from "../src/types";

const NAMES: Record<CharacterId, string> = {
  A: "Aさん",
  B: "Bさん",
};

const KEYWORDS: KeywordDict = {
  praise: ["すごい", "さすが", "ええやん", "天才", "うまい"],
  scold: ["なんでやねん", "アホか", "ちゃうやろ", "ええ加減にしい"],
  weak: ["ごめん", "すんまへん", "すまん", "もうええわ", "無理や"],
};

const RULES: MoodRules = {
  maxDelta: 3,
  praised: {
    A: { assertiveness: -3, mood: 2 },
    B: { assertiveness: 1, mood: 2 },
  },
  scolded: { assertiveness: -2, mood: -1 },
  partnerWeak: { assertiveness: 2, mood: 0 },
  calledByUser: { assertiveness: 1, mood: 1 },
  reversedTurns: 2,
};

const PROFILE_A: CharacterProfile = {
  id: "A",
  name: "Aさん",
  role: "ボケ",
  personality: "調子に乗りやすいお調子者",
  reversal: {
    trigger: "selfAssertivenessAtMost",
    threshold: 3,
    behavior: "照れて急に弱気になり、早口でごまかす",
  },
  attitudeToPartner: "Bさんには強気で張り合う",
  attitudeToUser: "甘える",
  speechStyle: {
    firstPerson: "俺",
    endings: ["〜やねん"],
    catchphrases: ["ほんまやって！"],
    examples: ["なぁなぁ聞いてや！"],
  },
  forbidden: ["ツッコまない"],
  baseAssertiveness: 8,
  baseMood: 7,
  voiceName: "",
};

const PROFILE_B: CharacterProfile = {
  id: "B",
  name: "Bさん",
  role: "ツッコミ",
  personality: "普段は控えめで丁寧",
  reversal: {
    trigger: "partnerAssertivenessAtLeast",
    threshold: 9,
    behavior: "普段の控えめさをやめ、鋭くツッコむ",
  },
  attitudeToPartner: "Aさんには呆れつつ面倒を見る",
  attitudeToUser: "敬語まじりで話す",
  speechStyle: {
    firstPerson: "僕",
    endings: ["〜ですやん"],
    catchphrases: ["いやいやいや"],
    examples: ["いやいやいや、落ち着きましょか。"],
  },
  forbidden: ["ボケない"],
  baseAssertiveness: 3,
  baseMood: 6,
  voiceName: "",
};

function makeMessage(speaker: Message["speaker"], text: string): Message {
  return {
    id: "m1",
    speaker,
    text,
    timestamp: 1000,
  };
}

function makeState(
  id: CharacterId,
  assertiveness: number,
  mood: number,
  reversedTurnsLeft = 0,
): CharacterState {
  return { id, assertiveness, mood, reversedTurnsLeft };
}

describe("mood（気分エンジン）", () => {
  describe("applyEvent（出来事による数値変化・範囲・上限）", () => {
    it("褒められるとAとBでそれぞれの変化量が適用される", () => {
      const stateA = makeState("A", 8, 7);
      const nextA = applyEvent(stateA, { kind: "praised", target: "A" }, RULES);
      expect(nextA).toEqual(makeState("A", 5, 9));
      // 引数のオブジェクトを書き換えない
      expect(stateA).toEqual(makeState("A", 8, 7));

      const stateB = makeState("B", 3, 6);
      const nextB = applyEvent(stateB, { kind: "praised", target: "B" }, RULES);
      expect(nextB).toEqual(makeState("B", 4, 8));
    });

    it("責められる・相方が弱気・ユーザーに呼ばれるの変化量が正しく適用される", () => {
      const scolded = applyEvent(makeState("A", 5, 5), { kind: "scolded", target: "A" }, RULES);
      expect(scolded).toEqual(makeState("A", 3, 4));

      const partnerWeak = applyEvent(
        makeState("B", 5, 5),
        { kind: "partnerWeak", target: "B" },
        RULES,
      );
      expect(partnerWeak).toEqual(makeState("B", 7, 5));

      const called = applyEvent(makeState("A", 5, 5), { kind: "calledByUser", target: "A" }, RULES);
      expect(called).toEqual(makeState("A", 6, 6));
    });

    it("強気度と機嫌は必ず 0〜10 の範囲に収まる", () => {
      const upper = applyEvent(makeState("B", 10, 9), { kind: "praised", target: "B" }, RULES);
      expect(upper.assertiveness).toBe(10);
      expect(upper.mood).toBe(10);

      const lowerA = applyEvent(makeState("A", 1, 0), { kind: "praised", target: "A" }, RULES);
      expect(lowerA.assertiveness).toBe(0);
      expect(lowerA.mood).toBe(2);

      const lowerScold = applyEvent(makeState("B", 1, 0), { kind: "scolded", target: "B" }, RULES);
      expect(lowerScold.assertiveness).toBe(0);
      expect(lowerScold.mood).toBe(0);
    });

    it("1回の変化量は ±maxDelta（初期値 ±3）以内に制限される", () => {
      const extremeRules: MoodRules = {
        ...RULES,
        maxDelta: 3,
        praised: {
          A: { assertiveness: -6, mood: 5 },
          B: { assertiveness: 7, mood: -5 },
        },
      };

      const nextA = applyEvent(makeState("A", 5, 5), { kind: "praised", target: "A" }, extremeRules);
      expect(nextA.assertiveness).toBe(2); // -6 ではなく -3 まで
      expect(nextA.mood).toBe(8); // +5 ではなく +3 まで

      const nextB = applyEvent(makeState("B", 5, 5), { kind: "praised", target: "B" }, extremeRules);
      expect(nextB.assertiveness).toBe(8); // +7 ではなく +3 まで
      expect(nextB.mood).toBe(2); // -5 ではなく -3 まで
    });

    it("maxDelta が別の値のときもその上限に従う", () => {
      const narrowRules: MoodRules = {
        ...RULES,
        maxDelta: 2,
      };
      const nextA = applyEvent(makeState("A", 8, 7), { kind: "praised", target: "A" }, narrowRules);
      expect(nextA.assertiveness).toBe(6); // -3 ではなく -2 まで
      expect(nextA.mood).toBe(9);
    });
  });

  describe("decay（出来事なしで基本値へ1近づく）", () => {
    it("基本値より高い値は1下がり、低い値は1上がる", () => {
      const high = makeState("A", 10, 9, 1);
      const decayedHigh = decay(high, PROFILE_A);
      expect(decayedHigh).toEqual(makeState("A", 9, 8, 1));
      expect(high).toEqual(makeState("A", 10, 9, 1));

      const low = makeState("A", 4, 3, 0);
      const decayedLow = decay(low, PROFILE_A);
      expect(decayedLow).toEqual(makeState("A", 5, 4, 0));
    });

    it("すでに基本値と同じなら変わらない", () => {
      const base = makeState("B", PROFILE_B.baseAssertiveness, PROFILE_B.baseMood);
      expect(decay(base, PROFILE_B)).toEqual(base);
    });
  });

  describe("updateReversal（逆転状態に入る条件と継続回数）", () => {
    it("Aは自分の強気度が3以下のとき逆転状態に入り、4以上では入らない", () => {
      const partner = makeState("B", 3, 6);

      const atThreshold = updateReversal(makeState("A", 3, 7, 0), partner, PROFILE_A, RULES);
      expect(atThreshold.reversedTurnsLeft).toBe(RULES.reversedTurns);

      const belowThreshold = updateReversal(makeState("A", 1, 7, 0), partner, PROFILE_A, RULES);
      expect(belowThreshold.reversedTurnsLeft).toBe(RULES.reversedTurns);

      const aboveThreshold = updateReversal(makeState("A", 4, 7, 0), partner, PROFILE_A, RULES);
      expect(aboveThreshold.reversedTurnsLeft).toBe(0);
    });

    it("Bは相方の強気度が9以上のとき逆転状態に入り、8以下では入らない", () => {
      const selfB = makeState("B", 3, 6, 0);

      const atThreshold = updateReversal(selfB, makeState("A", 9, 7), PROFILE_B, RULES);
      expect(atThreshold.reversedTurnsLeft).toBe(RULES.reversedTurns);

      const aboveThreshold = updateReversal(selfB, makeState("A", 10, 7), PROFILE_B, RULES);
      expect(aboveThreshold.reversedTurnsLeft).toBe(RULES.reversedTurns);

      const belowThreshold = updateReversal(selfB, makeState("A", 8, 7), PROFILE_B, RULES);
      expect(belowThreshold.reversedTurnsLeft).toBe(0);
    });

    it("逆転中（reversedTurnsLeft > 0）は上書きせず、MoodRules.reversedTurns の回数だけ話すと抜ける", () => {
      const customRules: MoodRules = { ...RULES, reversedTurns: 3 };
      const partner = makeState("B", 3, 6);

      // 条件を満たして逆転に入る（残り3発言）
      let stateA = updateReversal(makeState("A", 2, 7, 0), partner, PROFILE_A, customRules);
      expect(stateA.reversedTurnsLeft).toBe(3);

      // 逆転中は updateReversal を呼んでも減らしたり再設定したりしない
      const stillSame = updateReversal(
        { ...stateA, reversedTurnsLeft: 1 },
        partner,
        PROFILE_A,
        customRules,
      );
      expect(stillSame.reversedTurnsLeft).toBe(1);

      // 強気度が戻った状態で reversedTurns 回ぶん話す（発言ごとに1減る）と抜ける
      stateA = { ...stateA, assertiveness: 5 };
      for (let i = 0; i < customRules.reversedTurns; i++) {
        stateA = updateReversal(stateA, partner, PROFILE_A, customRules);
        expect(stateA.reversedTurnsLeft).toBe(customRules.reversedTurns - i);
        stateA = { ...stateA, reversedTurnsLeft: stateA.reversedTurnsLeft - 1 };
      }

      expect(stateA.reversedTurnsLeft).toBe(0);
      // 抜けた後、条件を満たしていなければ通常状態のまま
      expect(updateReversal(stateA, partner, PROFILE_A, customRules).reversedTurnsLeft).toBe(0);
    });
  });

  describe("detectEvents（出来事の検出と効く相手）", () => {
    it("Aの発言のキーワードは相方Bに効く", () => {
      expect(detectEvents(makeMessage("A", "Bさんすごいな！"), KEYWORDS, NAMES, "B")).toEqual<
        MoodEvent[]
      >([{ kind: "praised", target: "B" }]);

      expect(detectEvents(makeMessage("A", "なんでやねん！"), KEYWORDS, NAMES, "B")).toEqual<
        MoodEvent[]
      >([{ kind: "scolded", target: "B" }]);

      expect(detectEvents(makeMessage("A", "ごめん、ちょっと厳しいわ"), KEYWORDS, NAMES, "B")).toEqual<
        MoodEvent[]
      >([{ kind: "partnerWeak", target: "B" }]);
    });

    it("Bの発言のキーワードは相方Aに効く", () => {
      expect(detectEvents(makeMessage("B", "さすがですね"), KEYWORDS, NAMES, "A")).toEqual<
        MoodEvent[]
      >([{ kind: "praised", target: "A" }]);

      expect(detectEvents(makeMessage("B", "ちゃうやろ！"), KEYWORDS, NAMES, "A")).toEqual<
        MoodEvent[]
      >([{ kind: "scolded", target: "A" }]);

      expect(detectEvents(makeMessage("B", "すんまへん"), KEYWORDS, NAMES, "A")).toEqual<
        MoodEvent[]
      >([{ kind: "partnerWeak", target: "A" }]);
    });

    it("ユーザーの発言の褒める・責めるは nextSpeaker に効く", () => {
      const praiseToA = detectEvents(makeMessage("user", "すごいね！"), KEYWORDS, NAMES, "A");
      expect(praiseToA).toEqual<MoodEvent[]>([{ kind: "praised", target: "A" }]);

      const praiseToB = detectEvents(makeMessage("user", "すごいね！"), KEYWORDS, NAMES, "B");
      expect(praiseToB).toEqual<MoodEvent[]>([{ kind: "praised", target: "B" }]);

      const scoldToB = detectEvents(makeMessage("user", "アホか"), KEYWORDS, NAMES, "B");
      expect(scoldToB).toEqual<MoodEvent[]>([{ kind: "scolded", target: "B" }]);

      const scoldToA = detectEvents(makeMessage("user", "アホか"), KEYWORDS, NAMES, "A");
      expect(scoldToA).toEqual<MoodEvent[]>([{ kind: "scolded", target: "A" }]);
    });

    it("ユーザーの発言にキャラの名前があると calledByUser がそのキャラに効く", () => {
      const callA = detectEvents(makeMessage("user", "Aさん、どう思う？"), KEYWORDS, NAMES, "A");
      expect(callA).toEqual<MoodEvent[]>([{ kind: "calledByUser", target: "A" }]);

      const callBoth = detectEvents(
        makeMessage("user", "AさんもBさんも聞いて"),
        KEYWORDS,
        NAMES,
        "A",
      );
      expect(callBoth).toContainEqual<MoodEvent>({ kind: "calledByUser", target: "A" });
      expect(callBoth).toContainEqual<MoodEvent>({ kind: "calledByUser", target: "B" });
    });

    it("ユーザーの発言で名前を呼んで褒めると calledByUser と praised の両方が検出される", () => {
      const events = detectEvents(makeMessage("user", "Bさん、天才やな"), KEYWORDS, NAMES, "B");
      expect(events).toContainEqual<MoodEvent>({ kind: "calledByUser", target: "B" });
      expect(events).toContainEqual<MoodEvent>({ kind: "praised", target: "B" });
    });

    it("当てはまるキーワードも名前もなければ空配列を返す", () => {
      expect(detectEvents(makeMessage("user", "今日は晴れですね"), KEYWORDS, NAMES, "A")).toEqual(
        [],
      );
      expect(detectEvents(makeMessage("A", "今日の昼ごはん何にする？"), KEYWORDS, NAMES, "B")).toEqual(
        [],
      );
    });
  });
});
