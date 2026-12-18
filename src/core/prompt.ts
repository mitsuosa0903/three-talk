// AIへの指示の組み立てと、返答の後処理（DESIGN.md「AIへの指示の組み立てと会話の記憶」）。

import type { CharacterId } from "../types";
import type { BuildRequest, PostProcess } from "./api";
import { formatMessageLine } from "./memory";

/** 残す文の数（api.ts「3文目以降を切る」） */
const MAX_SENTENCES = 2;

/** 文の終わりとして数える記号（全角に加え、念のため半角も） */
const SENTENCE_END = new Set(["。", "！", "？", "!", "?"]);
/** 文の終わりの直後に付いていたら、その文に含める閉じ括弧 */
const CLOSERS = new Set(["」", "』", "）", ")", "】"]);

function bulletLines(items: readonly string[]): string {
  const list = items.map((s) => s.trim()).filter((s) => s.length > 0);
  return list.length > 0 ? list.map((s) => `- ${s}`).join("\n") : "- なし";
}

function joinList(items: readonly string[]): string {
  const list = items.map((s) => s.trim()).filter((s) => s.length > 0);
  return list.length > 0 ? list.join("、") : "なし";
}

/**
 * 1発言分のAIへの依頼を組み立てる。相方の設定は名前以外入れない。
 */
export const buildRequest: BuildRequest = ({ speaker, partner, state, memory, mode }) => {
  const name = speaker.name;
  const reversed = state.reversedTurnsLeft > 0;

  const systemLines = [
    `あなたは会話劇の登場人物「${name}」を演じます。`,
    "",
    "# 共通ルール",
    ...mode.commonRules.map((r) => r.trim()).filter((r) => r.length > 0).map((r) => `- ${r}`),
    "- 自分のセリフだけを書く。名前や「：」を頭に付けない",
    "- 他の人のセリフは書かない",
    "",
    `# ${name}の設定`,
    `役割：${speaker.role}`,
    `性格：${speaker.personality}`,
    `${partner.name}への態度：${speaker.attitudeToPartner}`,
    `ユーザーへの態度：${speaker.attitudeToUser}`,
    `話し方：一人称「${speaker.speechStyle.firstPerson}」、語尾「${joinList(
      speaker.speechStyle.endings,
    )}」、口癖「${joinList(speaker.speechStyle.catchphrases)}」`,
    "セリフの例：",
    bulletLines(speaker.speechStyle.examples),
    "やらないこと：",
    bulletLines(speaker.forbidden),
    "",
    "# 今の気分",
    `強気度 ${state.assertiveness}/10、機嫌 ${state.mood}/10`,
  ];
  if (reversed) systemLines.push(`今は普段と違う状態：${speaker.reversal.behavior}`);

  const names: Record<CharacterId, string> =
    speaker.id === "A"
      ? { A: speaker.name, B: partner.name }
      : { A: partner.name, B: speaker.name };

  const recentLines = memory.recent.map((m) => formatMessageLine(m, names));
  const userLines = [
    "# これまでの会話の要約",
    memory.summary.trim() || "なし",
    "",
    "# 直近の会話",
    recentLines.length > 0 ? recentLines.join("\n") : "なし",
    "",
    "# 指示",
    `次は${name}の番です。${name}のセリフだけを書いてください。`,
  ];

  return {
    system: systemLines.join("\n"),
    user: userLines.join("\n"),
    purpose: { kind: "reply", speaker: speaker.id },
  };
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 先頭の「名前：」「名前:」を（繰り返し付いていても）取り除く */
function stripNamePrefix(text: string, name: string): string {
  if (!name) return text;
  const re = new RegExp(`^\\s*${escapeRegExp(name)}\\s*[：:]\\s*`);
  let out = text;
  while (re.test(out)) out = out.replace(re, "");
  return out;
}

/**
 * 相方の名前で始まる行から後を切る。
 * ただし1行目は「相方の名前＋：」のときだけ切る（「Bさん、聞いてや」のような呼びかけは残す）。
 */
function cutAtPartnerLine(text: string, partnerName: string): string {
  if (!partnerName) return text;
  const labeled = new RegExp(`^${escapeRegExp(partnerName)}\\s*[：:]`);
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((line, i) => {
    const t = line.trimStart();
    return i === 0 ? labeled.test(t) : t.startsWith(partnerName);
  });
  return idx < 0 ? text : lines.slice(0, idx).join("\n");
}

/** 「。」「！」「？」で文を数え、MAX_SENTENCES 文までにする。続く記号（「！？」など）と閉じ括弧は1つの終わりとして含める */
function limitSentences(text: string, max: number): string {
  const chars = Array.from(text);
  let count = 0;
  let i = 0;
  while (i < chars.length) {
    if (SENTENCE_END.has(chars[i] ?? "")) {
      let j = i + 1;
      while (j < chars.length && (SENTENCE_END.has(chars[j] ?? "") || CLOSERS.has(chars[j] ?? ""))) j++;
      count++;
      if (count >= max) return chars.slice(0, j).join("");
      i = j;
    } else {
      i++;
    }
  }
  return text;
}

/**
 * AIの生の返答を整える。
 * 「名前：」を取る → 相方の名前で始まる行から後を切る → 3文目以降を切る。
 */
export const postProcess: PostProcess = (raw, speaker, partner) => {
  let text = stripNamePrefix(raw, speaker.name);
  text = cutAtPartnerLine(text, partner.name);
  text = limitSentences(text, MAX_SENTENCES);
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join("\n")
    .trim();
};
