// 次に話す人を決める（DESIGN.md「次に話す人の決め方」）。

import type { NextSpeaker, PickFirstSpeaker } from "./api";

/**
 * 次に話すキャラ（相方）を返す。A ↔ B を必ず交互にする。
 */
export const nextSpeaker: NextSpeaker = (current) => (current === "A" ? "B" : "A");

/**
 * ユーザーの発言の後に最初に話すキャラを決める。
 * 名前が含まれていればその人（両方なら先に出てきた方）、なければ直前に話していない方。
 */
export const pickFirstSpeaker: PickFirstSpeaker = (userText, names, lastAiSpeaker) => {
  const posA = names.A ? userText.indexOf(names.A) : -1;
  const posB = names.B ? userText.indexOf(names.B) : -1;

  if (posA >= 0 && posB >= 0) return posA <= posB ? "A" : "B";
  if (posA >= 0) return "A";
  if (posB >= 0) return "B";

  return lastAiSpeaker === null ? "A" : nextSpeaker(lastAiSpeaker);
};
