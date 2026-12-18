import { describe, expect, it } from "vitest";
import { nextSpeaker, pickFirstSpeaker } from "../src/core/speaker";
import type { CharacterId } from "../src/types";

const NAMES: Record<CharacterId, string> = {
  A: "Aさん",
  B: "Bさん",
};

describe("speaker（次に話す人の決定）", () => {
  describe("pickFirstSpeaker（ユーザー発言後の1人目）", () => {
    it("名前を呼ばれたキャラが最初に話す", () => {
      expect(pickFirstSpeaker("Aさん、最近どう？", NAMES, "A")).toBe("A");
      expect(pickFirstSpeaker("Bさん、それ教えて", NAMES, "B")).toBe("B");
      expect(pickFirstSpeaker("Bさんに聞きたいことがある", NAMES, null)).toBe("B");
    });

    it("カスタムの名前に変えても正しく判定できる", () => {
      const customNames: Record<CharacterId, string> = { A: "太郎", B: "花子" };
      expect(pickFirstSpeaker("花子はどう思う？", customNames, null)).toBe("B");
      expect(pickFirstSpeaker("太郎に任せるよ", customNames, "A")).toBe("A");
    });

    it("両方の名前があるときは先に出てきた方が話す", () => {
      expect(pickFirstSpeaker("AさんとBさん、どっちが好き？", NAMES, "A")).toBe("A");
      expect(pickFirstSpeaker("BさんとAさん、どっちが好き？", NAMES, "B")).toBe("B");
      expect(pickFirstSpeaker("まずはBさん、次にAさんに聞きたい", NAMES, null)).toBe("B");
    });

    it("名前がなければ直前に話していない方が話し、初回（null）はAが話す", () => {
      expect(pickFirstSpeaker("こんにちは", NAMES, null)).toBe("A");
      expect(pickFirstSpeaker("なるほどね", NAMES, "A")).toBe("B");
      expect(pickFirstSpeaker("そうなんや", NAMES, "B")).toBe("A");
    });
  });

  describe("nextSpeaker（2人目以降は必ず交互）", () => {
    it("Aの次はB、Bの次はAになる", () => {
      expect(nextSpeaker("A")).toBe("B");
      expect(nextSpeaker("B")).toBe("A");
    });

    it("連続して呼ぶと必ず交互に繰り返される", () => {
      const orderFromA: CharacterId[] = ["A"];
      for (let i = 0; i < 5; i++) {
        const current = orderFromA[orderFromA.length - 1]!;
        orderFromA.push(nextSpeaker(current));
      }
      expect(orderFromA).toEqual(["A", "B", "A", "B", "A", "B"]);

      const orderFromB: CharacterId[] = ["B"];
      for (let i = 0; i < 5; i++) {
        const current = orderFromB[orderFromB.length - 1]!;
        orderFromB.push(nextSpeaker(current));
      }
      expect(orderFromB).toEqual(["B", "A", "B", "A", "B", "A"]);
    });
  });
});
