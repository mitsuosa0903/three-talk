import { describe, expect, it } from "vitest";
import { addMessage, buildSummaryRequest } from "../src/core/memory";
import type { CharacterId, ConversationMemory, Message } from "../src/types";

const NAMES: Record<CharacterId, string> = {
  A: "Aさん",
  B: "Bさん",
};

function makeMsg(index: number, speaker: Message["speaker"] = "user", text?: string): Message {
  return {
    id: `m${index}`,
    speaker,
    text: text ?? `発言${index}`,
    timestamp: index * 1000,
  };
}

describe("memory（直近の会話と要約）", () => {
  describe("addMessage（直近の保持とはみ出し）", () => {
    it("直近の件数（limit）以内ならはみ出さずに追加される", () => {
      const initial: ConversationMemory = {
        summary: "前の要約",
        recent: [makeMsg(1), makeMsg(2)],
      };
      const added = makeMsg(3, "A", "3件目やで");

      const result = addMessage(initial, added, 4);

      expect(result.overflow).toEqual([]);
      expect(result.memory.summary).toBe("前の要約");
      expect(result.memory.recent).toEqual([makeMsg(1), makeMsg(2), added]);
      // 引数の memory を書き換えない
      expect(initial.recent).toHaveLength(2);
    });

    it("ちょうど limit 件になるときはまだはみ出ない", () => {
      const initial: ConversationMemory = {
        summary: "",
        recent: [makeMsg(1), makeMsg(2), makeMsg(3)],
      };

      const result = addMessage(initial, makeMsg(4), 4);

      expect(result.overflow).toEqual([]);
      expect(result.memory.recent.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
    });

    it("limit を超えた分は古い順にはみ出し、recent には直近 limit 件だけが残る", () => {
      const initial: ConversationMemory = {
        summary: "これまでの話",
        recent: [makeMsg(1), makeMsg(2), makeMsg(3), makeMsg(4)],
      };

      const result = addMessage(initial, makeMsg(5), 4);

      expect(result.memory.summary).toBe("これまでの話");
      expect(result.overflow.map((m) => m.id)).toEqual(["m1"]);
      expect(result.memory.recent.map((m) => m.id)).toEqual(["m2", "m3", "m4", "m5"]);
    });

    it("複数件はみ出る場合も古い順で overflow に入る", () => {
      const initial: ConversationMemory = {
        summary: "",
        recent: [makeMsg(1), makeMsg(2), makeMsg(3), makeMsg(4)],
      };

      const result = addMessage(initial, makeMsg(5), 2);

      expect(result.overflow.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
      expect(result.memory.recent.map((m) => m.id)).toEqual(["m4", "m5"]);
    });
  });

  describe("buildSummaryRequest（要約の依頼の組み立て）", () => {
    it("前の要約・はみ出た発言・話者名・3行以内の指示が入り、purpose が summary になる", () => {
      const previousSummary = "ラーメンの話で盛り上がった。";
      const overflow: Message[] = [
        makeMsg(1, "user", "次はデザートの話をしよう"),
        makeMsg(2, "A", "プリンが最強やねん！"),
        makeMsg(3, "B", "僕は抹茶パフェ推しですやん。"),
      ];

      const req = buildSummaryRequest(previousSummary, overflow, NAMES);

      expect(req.purpose).toEqual({ kind: "summary" });

      const combined = `${req.system}\n${req.user}`;
      expect(combined).toContain("3行以内");
      expect(combined).toContain(previousSummary);
      expect(combined).toContain("次はデザートの話をしよう");
      expect(combined).toContain("プリンが最強やねん！");
      expect(combined).toContain("僕は抹茶パフェ推しですやん。");
      expect(combined).toContain("ユーザー");
      expect(combined).toContain("Aさん");
      expect(combined).toContain("Bさん");
    });

    it("前の要約が空でもはみ出た発言を含めた要約依頼を作れる", () => {
      const overflow: Message[] = [
        makeMsg(1, "user", "こんにちは"),
        makeMsg(2, "A", "やっほー！"),
      ];

      const req = buildSummaryRequest("", overflow, NAMES);

      expect(req.purpose).toEqual({ kind: "summary" });
      const combined = `${req.system}\n${req.user}`;
      expect(combined).toContain("こんにちは");
      expect(combined).toContain("やっほー！");
    });
  });
});
