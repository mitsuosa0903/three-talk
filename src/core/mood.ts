// 気分エンジン（DESIGN.md「気分エンジン」）。すべて副作用のない関数。
// 数値の変化量・上限・逆転の継続回数は MoodRules（モード設定）から受け取る。

import type {
  CharacterId,
  CharacterState,
  MoodDelta,
  MoodEvent,
  MoodRules,
} from "../types";
import type { ApplyEvent, Decay, DetectEvents, UpdateReversal } from "./api";
import { nextSpeaker } from "./speaker";

/** 強気度・機嫌の範囲（types.ts / api.ts の約束「0〜10の整数」） */
const MIN_VALUE = 0;
const MAX_VALUE = 10;

/** 0〜10 の整数に収める */
function clampValue(n: number): number {
  return Math.min(MAX_VALUE, Math.max(MIN_VALUE, Math.round(n)));
}

/** 変化量を ±limit に収める */
function clampDelta(d: number, limit: number): number {
  const l = Math.abs(limit);
  return Math.min(l, Math.max(-l, d));
}

function includesAny(text: string, words: readonly string[]): boolean {
  return words.some((w) => w.length > 0 && text.includes(w));
}

/** 出来事の種類とキャラから変化量を引く */
function deltaFor(ev: MoodEvent, id: CharacterId, rules: MoodRules): MoodDelta {
  switch (ev.kind) {
    case "praised":
      return rules.praised[id];
    case "scolded":
      return rules.scolded;
    case "partnerWeak":
      return rules.partnerWeak;
    case "calledByUser":
      return rules.calledByUser;
  }
}

/**
 * 直前の発言から出来事を見つける。出来事は「言われた側」に効く。
 * - キャラの発言：褒める／責める／弱気のキーワードは、発言者の相方に効く
 * - ユーザーの発言：名前を呼ばれたキャラに calledByUser、褒める／責めるは次に話すキャラに効く
 */
export const detectEvents: DetectEvents = (msg, dict, names, next) => {
  const text = msg.text;
  const events: MoodEvent[] = [];

  if (msg.speaker === "user") {
    for (const id of ["A", "B"] as const) {
      const name = names[id];
      if (name && text.includes(name)) events.push({ kind: "calledByUser", target: id });
    }
    if (includesAny(text, dict.praise)) events.push({ kind: "praised", target: next });
    if (includesAny(text, dict.scold)) events.push({ kind: "scolded", target: next });
    return events;
  }

  const target = nextSpeaker(msg.speaker);
  if (includesAny(text, dict.praise)) events.push({ kind: "praised", target });
  if (includesAny(text, dict.scold)) events.push({ kind: "scolded", target });
  if (includesAny(text, dict.weak)) events.push({ kind: "partnerWeak", target });
  return events;
};

/**
 * 出来事1つ分の変化を当てる。変化量は ±rules.maxDelta まで、値は 0〜10。
 */
export const applyEvent: ApplyEvent = (state, ev, rules) => {
  const d = deltaFor(ev, state.id, rules);
  return {
    ...state,
    assertiveness: clampValue(state.assertiveness + clampDelta(d.assertiveness, rules.maxDelta)),
    mood: clampValue(state.mood + clampDelta(d.mood, rules.maxDelta)),
  };
};

/**
 * 1発言の間に同じキャラへ複数の出来事が効いたとき用（api.ts への追加ではなく core 内の補助）。
 * 出来事を順に当てたうえで、その発言での合計の変化も ±rules.maxDelta に収める。
 * ev.target が state.id と違う出来事は無視する。
 */
export function applyEvents(
  state: CharacterState,
  events: readonly MoodEvent[],
  rules: MoodRules,
): CharacterState {
  const mine = events.filter((ev) => ev.target === state.id);
  if (mine.length === 0) return { ...state };
  const after = mine.reduce((s, ev) => applyEvent(s, ev, rules), state);
  return {
    ...after,
    assertiveness: clampValue(
      state.assertiveness + clampDelta(after.assertiveness - state.assertiveness, rules.maxDelta),
    ),
    mood: clampValue(state.mood + clampDelta(after.mood - state.mood, rules.maxDelta)),
  };
}

/** 基本値へ1だけ近づける */
function stepToward(value: number, base: number): number {
  if (value < base) return clampValue(value + 1);
  if (value > base) return clampValue(value - 1);
  return clampValue(value);
}

/**
 * 出来事がなかったキャラの気分を、基本値へ1ずつ近づける。
 */
export const decay: Decay = (state, profile) => ({
  ...state,
  assertiveness: stepToward(state.assertiveness, profile.baseAssertiveness),
  mood: stepToward(state.mood, profile.baseMood),
});

/**
 * 逆転状態に入るかを判定する。reversedTurnsLeft が 0 のときだけ条件を見る。
 * 減らすのは会話側（consumeReversalTurn）。
 */
export const updateReversal: UpdateReversal = (self, partner, profile, rules) => {
  if (self.reversedTurnsLeft > 0) return { ...self };

  const { trigger, threshold } = profile.reversal;
  const hit =
    trigger === "selfAssertivenessAtMost"
      ? self.assertiveness <= threshold
      : partner.assertiveness >= threshold;

  return hit ? { ...self, reversedTurnsLeft: rules.reversedTurns } : { ...self };
};

/**
 * そのキャラが話し終わったときに、逆転状態の残り回数を1減らす（0未満にはしない）。
 */
export function consumeReversalTurn(state: CharacterState): CharacterState {
  return { ...state, reversedTurnsLeft: Math.max(0, state.reversedTurnsLeft - 1) };
}
