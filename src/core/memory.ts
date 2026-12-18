// 直近の会話と要約（DESIGN.md「会話の記憶」）。

import type { CharacterId, Message } from "../types";
import type { AddMessage, BuildSummaryRequest } from "./api";

/** 発言者の表示名（ユーザーは「ユーザー」） */
export function speakerLabel(speaker: Message["speaker"], names: Record<CharacterId, string>): string {
  return speaker === "user" ? "ユーザー" : names[speaker];
}

/** 「名前：セリフ」の1行にする */
export function formatMessageLine(msg: Message, names: Record<CharacterId, string>): string {
  return `${speakerLabel(msg.speaker, names)}：${msg.text}`;
}

/**
 * 記憶にメッセージを1件足し、直近 limit 件からはみ出した分（古い順）を返す。
 */
export const addMessage: AddMessage = (memory, msg, limit) => {
  const all = [...memory.recent, msg];
  const keep = Math.max(0, Math.floor(limit));
  const cut = Math.max(0, all.length - keep);
  return {
    memory: { summary: memory.summary, recent: all.slice(cut) },
    overflow: all.slice(0, cut),
  };
};

/**
 * 要約を作るための依頼を組み立てる。purpose は { kind: "summary" }。
 */
export const buildSummaryRequest: BuildSummaryRequest = (previousSummary, overflow, names) => {
  const system = [
    "あなたは会話の記録係です。",
    "ユーザーと2人の登場人物の会話を、短く正確に要約します。",
    "要約だけを書き、前置きや説明は書かないでください。",
  ].join("\n");

  const lines = overflow.map((m) => formatMessageLine(m, names));
  const user = [
    "# これまでの要約",
    previousSummary.trim() || "なし",
    "",
    "# 新しく加わった発言",
    lines.length > 0 ? lines.join("\n") : "なし",
    "",
    "# 指示",
    "これまでの要約と、新しく加わった発言を合わせて、3行以内で要約して",
  ].join("\n");

  return { system, user, purpose: { kind: "summary" } };
};
