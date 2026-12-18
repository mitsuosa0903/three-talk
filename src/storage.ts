// localStorage の読み書き（キャラ設定とアプリ設定のみ）。
// 会話ログと気分の状態は保存しない。
// 読み書きはすべて try/catch で囲み、失敗時は chat.json（ModeConfig）の初期値で動かす。

import {
  CHARACTER_IDS,
  MAX_ROUNDS_OPTIONS,
  type AppConfig,
  type CharacterId,
  type CharacterProfile,
  type MaxRounds,
  type ModeConfig,
  type ReversalTrigger,
} from "./types";

export const PROFILES_STORAGE_KEY = "threeTalk.profiles.v1";
export const CONFIG_STORAGE_KEY = "threeTalk.config.v1";

export type LoadProfilesResult = {
  profiles: Record<CharacterId, CharacterProfile>;
  /** false のときは localStorage の読み書きに失敗している */
  storageAvailable: boolean;
};

export type LoadConfigResult = {
  config: AppConfig;
  /** false のときは localStorage の読み書きに失敗している */
  storageAvailable: boolean;
};

/** 0〜10 の整数に丸める */
function clampMoodValue(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(10, Math.max(0, Math.round(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReversalTrigger(value: unknown): value is ReversalTrigger {
  return value === "selfAssertivenessAtMost" || value === "partnerAssertivenessAtLeast";
}

function isMaxRounds(value: unknown): value is MaxRounds {
  return (
    typeof value === "number" &&
    (MAX_ROUNDS_OPTIONS as readonly number[]).includes(value)
  );
}

function sanitizeString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function sanitizeNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback];
  return value.filter((item): item is string => typeof item === "string");
}

/** CharacterProfile を安全にディープコピーする */
export function cloneProfile(profile: CharacterProfile): CharacterProfile {
  return {
    id: profile.id,
    name: profile.name,
    role: profile.role,
    personality: profile.personality,
    reversal: {
      trigger: profile.reversal.trigger,
      threshold: profile.reversal.threshold,
      behavior: profile.reversal.behavior,
    },
    attitudeToPartner: profile.attitudeToPartner,
    attitudeToUser: profile.attitudeToUser,
    speechStyle: {
      firstPerson: profile.speechStyle.firstPerson,
      endings: [...profile.speechStyle.endings],
      catchphrases: [...profile.speechStyle.catchphrases],
      examples: [...profile.speechStyle.examples],
    },
    forbidden: [...profile.forbidden],
    baseAssertiveness: profile.baseAssertiveness,
    baseMood: profile.baseMood,
    voiceName: profile.voiceName,
  };
}

/** ModeConfig から A・B の初期キャラ設定を作る */
export function getDefaultProfiles(mode: ModeConfig): Record<CharacterId, CharacterProfile> {
  const profileA = mode.characters.find((c) => c.id === "A");
  const profileB = mode.characters.find((c) => c.id === "B");
  if (!profileA || !profileB) {
    throw new Error("モード設定に A または B のキャラクターが見つかりません");
  }
  return {
    A: cloneProfile(profileA),
    B: cloneProfile(profileB),
  };
}

/** ModeConfig から初期アプリ設定を作る */
export function getDefaultConfig(mode: ModeConfig): AppConfig {
  return {
    maxRounds: isMaxRounds(mode.defaults.maxRounds) ? mode.defaults.maxRounds : 1,
    recentMessageLimit:
      typeof mode.defaults.recentMessageLimit === "number" &&
      Number.isFinite(mode.defaults.recentMessageLimit) &&
      mode.defaults.recentMessageLimit >= 1
        ? Math.round(mode.defaults.recentMessageLimit)
        : 8,
    voiceInputEnabled: false,
    ttsEnabled: false,
  };
}

/** 保存されていた1キャラ分のデータを検証・補完する */
function sanitizeProfile(
  raw: unknown,
  id: CharacterId,
  fallback: CharacterProfile,
): CharacterProfile {
  if (!isRecord(raw)) return cloneProfile(fallback);

  const rawReversal = isRecord(raw.reversal) ? raw.reversal : {};
  const rawSpeech = isRecord(raw.speechStyle) ? raw.speechStyle : {};

  return {
    id,
    name: sanitizeNonEmptyString(raw.name, fallback.name),
    role: sanitizeString(raw.role, fallback.role),
    personality: sanitizeString(raw.personality, fallback.personality),
    reversal: {
      trigger: isReversalTrigger(rawReversal.trigger)
        ? rawReversal.trigger
        : fallback.reversal.trigger,
      threshold: clampMoodValue(rawReversal.threshold, fallback.reversal.threshold),
      behavior: sanitizeString(rawReversal.behavior, fallback.reversal.behavior),
    },
    attitudeToPartner: sanitizeString(raw.attitudeToPartner, fallback.attitudeToPartner),
    attitudeToUser: sanitizeString(raw.attitudeToUser, fallback.attitudeToUser),
    speechStyle: {
      firstPerson: sanitizeString(rawSpeech.firstPerson, fallback.speechStyle.firstPerson),
      endings: sanitizeStringArray(rawSpeech.endings, fallback.speechStyle.endings),
      catchphrases: sanitizeStringArray(rawSpeech.catchphrases, fallback.speechStyle.catchphrases),
      examples: sanitizeStringArray(rawSpeech.examples, fallback.speechStyle.examples),
    },
    forbidden: sanitizeStringArray(raw.forbidden, fallback.forbidden),
    baseAssertiveness: clampMoodValue(raw.baseAssertiveness, fallback.baseAssertiveness),
    baseMood: clampMoodValue(raw.baseMood, fallback.baseMood),
    voiceName: sanitizeString(raw.voiceName, fallback.voiceName),
  };
}

/** キャラ設定を読み込む。失敗時は初期値を返す */
export function loadProfiles(mode: ModeConfig): LoadProfilesResult {
  const defaults = getDefaultProfiles(mode);
  let rawText: string | null;
  try {
    rawText = window.localStorage.getItem(PROFILES_STORAGE_KEY);
  } catch (err) {
    console.error("[storage] profiles の読み込みに失敗しました", err);
    return { profiles: defaults, storageAvailable: false };
  }

  if (rawText === null) {
    return { profiles: defaults, storageAvailable: true };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) {
      return { profiles: defaults, storageAvailable: true };
    }

    const result: Record<CharacterId, CharacterProfile> = {
      A: sanitizeProfile(parsed.A, "A", defaults.A),
      B: sanitizeProfile(parsed.B, "B", defaults.B),
    };
    return { profiles: result, storageAvailable: true };
  } catch (err) {
    console.warn("[storage] profiles の解析に失敗したため初期値を使います", err);
    return { profiles: defaults, storageAvailable: true };
  }
}

/** キャラ設定を保存する。成功なら true、失敗なら false */
export function saveProfiles(profiles: Record<CharacterId, CharacterProfile>): boolean {
  try {
    const toSave: Record<CharacterId, CharacterProfile> = {
      A: cloneProfile(profiles.A),
      B: cloneProfile(profiles.B),
    };
    for (const id of CHARACTER_IDS) {
      toSave[id].id = id;
    }
    window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(toSave));
    return true;
  } catch (err) {
    console.error("[storage] profiles の保存に失敗しました", err);
    return false;
  }
}

/** アプリ設定を読み込む。失敗時は初期値を返す */
export function loadConfig(mode: ModeConfig): LoadConfigResult {
  const defaults = getDefaultConfig(mode);
  let rawText: string | null;
  try {
    rawText = window.localStorage.getItem(CONFIG_STORAGE_KEY);
  } catch (err) {
    console.error("[storage] config の読み込みに失敗しました", err);
    return { config: defaults, storageAvailable: false };
  }

  if (rawText === null) {
    return { config: defaults, storageAvailable: true };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) {
      return { config: defaults, storageAvailable: true };
    }

    const recentLimit =
      typeof parsed.recentMessageLimit === "number" &&
      Number.isFinite(parsed.recentMessageLimit) &&
      parsed.recentMessageLimit >= 1
        ? Math.round(parsed.recentMessageLimit)
        : defaults.recentMessageLimit;

    return {
      config: {
        maxRounds: isMaxRounds(parsed.maxRounds) ? parsed.maxRounds : defaults.maxRounds,
        recentMessageLimit: recentLimit,
        voiceInputEnabled:
          typeof parsed.voiceInputEnabled === "boolean"
            ? parsed.voiceInputEnabled
            : defaults.voiceInputEnabled,
        ttsEnabled:
          typeof parsed.ttsEnabled === "boolean" ? parsed.ttsEnabled : defaults.ttsEnabled,
      },
      storageAvailable: true,
    };
  } catch (err) {
    console.warn("[storage] config の解析に失敗したため初期値を使います", err);
    return { config: defaults, storageAvailable: true };
  }
}

/** アプリ設定を保存する。成功なら true、失敗なら false */
export function saveConfig(config: AppConfig): boolean {
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
    return true;
  } catch (err) {
    console.error("[storage] config の保存に失敗しました", err);
    return false;
  }
}

/** 保存済みの設定を削除して初期状態に戻す。成功なら true、失敗なら false */
export function clearStoredSettings(): boolean {
  try {
    window.localStorage.removeItem(PROFILES_STORAGE_KEY);
    window.localStorage.removeItem(CONFIG_STORAGE_KEY);
    return true;
  } catch (err) {
    console.error("[storage] 設定の削除に失敗しました", err);
    return false;
  }
}
