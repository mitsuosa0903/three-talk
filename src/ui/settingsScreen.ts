// 設定画面。
// A・B の5層の設定、気分の基本値、往復数の初期値、会話のテキスト書き出し、
// 会話のリセット、初期値に戻すを提供する。

import type { ConversationSnapshot } from "../core/api";
import {
  CHARACTER_IDS,
  MAX_ROUNDS_OPTIONS,
  type AppConfig,
  type CharacterId,
  type CharacterProfile,
  type MaxRounds,
  type ReversalTrigger,
} from "../types";
import type { ScreenHandle } from "./setupScreen";

export type SaveSettingsResult = {
  savedToStorage: boolean;
  recreatedConversation: boolean;
};

export type ResetDefaultsResult = {
  profiles: Record<CharacterId, CharacterProfile>;
  config: AppConfig;
  savedToStorage: boolean;
};

export type SettingsScreenOptions = {
  profiles: Record<CharacterId, CharacterProfile>;
  config: AppConfig;
  storageAvailable: boolean;
  aiStatusText: string;
  getSnapshot: () => ConversationSnapshot;
  onBack: () => void;
  onSave: (
    profiles: Record<CharacterId, CharacterProfile>,
    config: AppConfig,
  ) => SaveSettingsResult;
  onResetConversation: () => void;
  onResetDefaults: () => ResetDefaultsResult;
};

type CharacterFormRefs = {
  panel: HTMLDivElement;
  name: HTMLInputElement;
  role: HTMLInputElement;
  personality: HTMLTextAreaElement;
  baseAssertiveness: HTMLInputElement;
  baseAssertValue: HTMLSpanElement;
  baseMood: HTMLInputElement;
  baseMoodValue: HTMLSpanElement;
  reversalTrigger: HTMLSelectElement;
  reversalThreshold: HTMLInputElement;
  reversalThresholdValue: HTMLSpanElement;
  reversalBehavior: HTMLTextAreaElement;
  attitudeToPartner: HTMLTextAreaElement;
  attitudeToUser: HTMLTextAreaElement;
  firstPerson: HTMLInputElement;
  endings: HTMLTextAreaElement;
  catchphrases: HTMLTextAreaElement;
  examples: HTMLTextAreaElement;
  forbidden: HTMLTextAreaElement;
};

function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function clamp0To10(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(10, Math.max(0, Math.round(value)));
}

function formatDateTimeForText(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

function formatDateTimeForFile(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

function buildExportText(
  snapshot: ConversationSnapshot,
  profiles: Record<CharacterId, CharacterProfile>,
): string {
  const now = new Date();
  const lines: string[] = [
    "3人会話AI 会話ログ",
    `書き出し日時: ${formatDateTimeForText(now)}`,
    "",
  ];

  if (snapshot.summary.trim().length > 0) {
    lines.push("--- これまでの要約 ---");
    lines.push(snapshot.summary.trim());
    lines.push("");
  }

  lines.push("--- 会話 ---");
  for (const msg of snapshot.messages) {
    const time = formatDateTimeForText(new Date(msg.timestamp)).slice(11);
    const speakerLabel =
      msg.speaker === "user" ? "あなた" : profiles[msg.speaker].name;
    let moodSuffix = "";
    if (msg.stateSnapshot) {
      const { assertiveness, mood, reversed } = msg.stateSnapshot;
      moodSuffix = ` (強気${assertiveness}/機嫌${mood}${reversed ? "/逆転" : ""})`;
    }
    lines.push(`[${time}] ${speakerLabel}${moodSuffix}: ${msg.text}`);
  }

  return `${lines.join("\n")}\n`;
}

function createFieldWrapper(
  labelText: string,
  control: HTMLElement,
  hintText?: string,
): HTMLDivElement {
  const wrap = document.createElement("div");
  wrap.className = "form-field";

  const label = document.createElement("label");
  label.className = "form-label";
  label.textContent = labelText;

  wrap.append(label, control);

  if (hintText) {
    const hint = document.createElement("p");
    hint.className = "form-hint";
    hint.textContent = hintText;
    wrap.append(hint);
  }
  return wrap;
}

function createRangeField(
  labelText: string,
  initialValue: number,
): {
  wrapper: HTMLDivElement;
  input: HTMLInputElement;
  valueSpan: HTMLSpanElement;
} {
  const wrapper = document.createElement("div");
  wrapper.className = "form-field";

  const header = document.createElement("div");
  header.className = "range-header";

  const label = document.createElement("span");
  label.className = "form-label";
  label.textContent = labelText;

  const valueSpan = document.createElement("span");
  valueSpan.className = "range-value";
  valueSpan.textContent = `${initialValue}/10`;

  header.append(label, valueSpan);

  const input = document.createElement("input");
  input.type = "range";
  input.min = "0";
  input.max = "10";
  input.step = "1";
  input.value = String(initialValue);
  input.className = "form-range";

  input.addEventListener("input", () => {
    valueSpan.textContent = `${input.value}/10`;
  });

  wrapper.append(header, input);
  return { wrapper, input, valueSpan };
}

function createCharacterPanel(id: CharacterId, profile: CharacterProfile): CharacterFormRefs {
  const panel = document.createElement("div");
  panel.className = "char-form-panel";
  panel.dataset.charId = id;

  // 基本情報
  const basicGroup = document.createElement("fieldset");
  basicGroup.className = "form-group";
  const basicLegend = document.createElement("legend");
  basicLegend.textContent = "基本情報";
  basicGroup.append(basicLegend);

  const name = document.createElement("input");
  name.type = "text";
  name.className = "form-input";
  name.required = true;

  const role = document.createElement("input");
  role.type = "text";
  role.className = "form-input";

  basicGroup.append(
    createFieldWrapper("名前", name),
    createFieldWrapper("役割（例：ボケ、ツッコミ）", role),
  );

  // 1. 基本の性格・気分の基本値
  const layer1Group = document.createElement("fieldset");
  layer1Group.className = "form-group";
  const layer1Legend = document.createElement("legend");
  layer1Legend.textContent = "1. 基本の性格・気分の基本値";
  layer1Group.append(layer1Legend);

  const personality = document.createElement("textarea");
  personality.className = "form-textarea";
  personality.rows = 2;

  const assertField = createRangeField("強気度の基本値（0〜10）", profile.baseAssertiveness);
  const moodField = createRangeField("機嫌の基本値（0〜10）", profile.baseMood);

  layer1Group.append(
    createFieldWrapper("性格", personality),
    assertField.wrapper,
    moodField.wrapper,
  );

  // 2. 弱点・逆転する条件
  const layer2Group = document.createElement("fieldset");
  layer2Group.className = "form-group";
  const layer2Legend = document.createElement("legend");
  layer2Legend.textContent = "2. 弱点・逆転する条件";
  layer2Group.append(layer2Legend);

  const reversalTrigger = document.createElement("select");
  reversalTrigger.className = "form-select";
  const trigSelf = document.createElement("option");
  trigSelf.value = "selfAssertivenessAtMost";
  trigSelf.textContent = "自分の強気度が指定値以下";
  const trigPartner = document.createElement("option");
  trigPartner.value = "partnerAssertivenessAtLeast";
  trigPartner.textContent = "相方の強気度が指定値以上";
  reversalTrigger.append(trigSelf, trigPartner);

  const thresholdField = createRangeField(
    "逆転するしきい値（0〜10）",
    profile.reversal.threshold,
  );

  const reversalBehavior = document.createElement("textarea");
  reversalBehavior.className = "form-textarea";
  reversalBehavior.rows = 2;

  layer2Group.append(
    createFieldWrapper("逆転の条件", reversalTrigger),
    thresholdField.wrapper,
    createFieldWrapper("逆転のふるまい", reversalBehavior),
  );

  // 3. 相手ごとの態度
  const layer3Group = document.createElement("fieldset");
  layer3Group.className = "form-group";
  const layer3Legend = document.createElement("legend");
  layer3Legend.textContent = "3. 相手ごとの態度";
  layer3Group.append(layer3Legend);

  const attitudeToPartner = document.createElement("textarea");
  attitudeToPartner.className = "form-textarea";
  attitudeToPartner.rows = 2;

  const attitudeToUser = document.createElement("textarea");
  attitudeToUser.className = "form-textarea";
  attitudeToUser.rows = 2;

  layer3Group.append(
    createFieldWrapper("相方への態度", attitudeToPartner),
    createFieldWrapper("ユーザーへの態度", attitudeToUser),
  );

  // 4. 話し方
  const layer4Group = document.createElement("fieldset");
  layer4Group.className = "form-group";
  const layer4Legend = document.createElement("legend");
  layer4Legend.textContent = "4. 話し方";
  layer4Group.append(layer4Legend);

  const firstPerson = document.createElement("input");
  firstPerson.type = "text";
  firstPerson.className = "form-input";

  const endings = document.createElement("textarea");
  endings.className = "form-textarea";
  endings.rows = 2;

  const catchphrases = document.createElement("textarea");
  catchphrases.className = "form-textarea";
  catchphrases.rows = 2;

  const examples = document.createElement("textarea");
  examples.className = "form-textarea";
  examples.rows = 4;

  layer4Group.append(
    createFieldWrapper("一人称", firstPerson),
    createFieldWrapper("語尾", endings, "1行に1つずつ入力"),
    createFieldWrapper("口癖", catchphrases, "1行に1つずつ入力"),
    createFieldWrapper("セリフ例", examples, "1行に1つずつ入力（3つ目安）"),
  );

  // 5. やらないこと
  const layer5Group = document.createElement("fieldset");
  layer5Group.className = "form-group";
  const layer5Legend = document.createElement("legend");
  layer5Legend.textContent = "5. やらないこと";
  layer5Group.append(layer5Legend);

  const forbidden = document.createElement("textarea");
  forbidden.className = "form-textarea";
  forbidden.rows = 3;

  layer5Group.append(createFieldWrapper("やらないこと", forbidden, "1行に1つずつ入力"));

  panel.append(basicGroup, layer1Group, layer2Group, layer3Group, layer4Group, layer5Group);

  return {
    panel,
    name,
    role,
    personality,
    baseAssertiveness: assertField.input,
    baseAssertValue: assertField.valueSpan,
    baseMood: moodField.input,
    baseMoodValue: moodField.valueSpan,
    reversalTrigger,
    reversalThreshold: thresholdField.input,
    reversalThresholdValue: thresholdField.valueSpan,
    reversalBehavior,
    attitudeToPartner,
    attitudeToUser,
    firstPerson,
    endings,
    catchphrases,
    examples,
    forbidden,
  };
}

export function createSettingsScreen(options: SettingsScreenOptions): ScreenHandle {
  let currentProfiles: Record<CharacterId, CharacterProfile> = options.profiles;
  let currentConfig: AppConfig = options.config;

  const root = document.createElement("section");
  root.className = "screen settings-screen";

  // -------------------------------------------------------------------------
  // 上部ナビゲーションバー
  // -------------------------------------------------------------------------
  const header = document.createElement("header");
  header.className = "settings-header";

  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "btn btn-ghost btn-sm";
  backBtn.textContent = "← 会話に戻る";

  const title = document.createElement("h1");
  title.className = "settings-title";
  title.textContent = "設定";

  const spacer = document.createElement("div");
  spacer.className = "settings-header-spacer";

  header.append(backBtn, title, spacer);

  // -------------------------------------------------------------------------
  // 本体スクロール領域
  // -------------------------------------------------------------------------
  const body = document.createElement("div");
  body.className = "settings-body";

  // localStorage 保存不可の警告バナー
  const storageWarning = document.createElement("div");
  storageWarning.className = "settings-warning";
  storageWarning.textContent =
    "保存できません（ブラウザの保存領域が使えないため、ページを閉じると初期値に戻ります）";
  storageWarning.hidden = options.storageAvailable;

  // 操作フィードバックメッセージ
  const notice = document.createElement("div");
  notice.className = "settings-notice";
  notice.hidden = true;

  // AIの利用状況カード
  const aiCard = document.createElement("div");
  aiCard.className = "settings-card";
  const aiLabel = document.createElement("div");
  aiLabel.className = "settings-card-label";
  aiLabel.textContent = "AIの利用状況";
  const aiValue = document.createElement("div");
  aiValue.className = "settings-card-value";
  aiValue.textContent = options.aiStatusText;
  aiCard.append(aiLabel, aiValue);

  // 設定フォーム
  const form = document.createElement("form");
  form.className = "settings-form";

  // アプリ全般設定（往復数の初期値）
  const appGroup = document.createElement("fieldset");
  appGroup.className = "form-group";
  const appLegend = document.createElement("legend");
  appLegend.textContent = "会話の初期設定";
  appGroup.append(appLegend);

  const defaultRoundsSelect = document.createElement("select");
  defaultRoundsSelect.className = "form-select";
  for (const opt of MAX_ROUNDS_OPTIONS) {
    const optionEl = document.createElement("option");
    optionEl.value = String(opt);
    optionEl.textContent = `${opt}往復（${opt * 2}発言）`;
    defaultRoundsSelect.append(optionEl);
  }
  appGroup.append(createFieldWrapper("往復数の初期値", defaultRoundsSelect));

  // キャラ切り替えタブ（A / B）
  const tabBar = document.createElement("div");
  tabBar.className = "settings-tabs";
  tabBar.setAttribute("role", "tablist");

  const tabButtons: Record<CharacterId, HTMLButtonElement> = {} as Record<
    CharacterId,
    HTMLButtonElement
  >;
  const charForms: Record<CharacterId, CharacterFormRefs> = {} as Record<
    CharacterId,
    CharacterFormRefs
  >;

  const panelsWrap = document.createElement("div");
  panelsWrap.className = "settings-panels";

  let activeTab: CharacterId = "A";

  function setActiveTab(id: CharacterId): void {
    activeTab = id;
    for (const cid of CHARACTER_IDS) {
      const isSelected = cid === activeTab;
      tabButtons[cid].classList.toggle("is-active", isSelected);
      tabButtons[cid].setAttribute("aria-selected", String(isSelected));
      charForms[cid].panel.hidden = !isSelected;
    }
  }

  for (const id of CHARACTER_IDS) {
    const tabBtn = document.createElement("button");
    tabBtn.type = "button";
    tabBtn.className = `settings-tab settings-tab--${id}`;
    tabBtn.setAttribute("role", "tab");
    tabBtn.textContent = `${id}: ${currentProfiles[id].name}`;
    tabBtn.addEventListener("click", () => setActiveTab(id));
    tabButtons[id] = tabBtn;
    tabBar.append(tabBtn);

    const refs = createCharacterPanel(id, currentProfiles[id]);
    charForms[id] = refs;
    panelsWrap.append(refs.panel);
  }

  const saveRow = document.createElement("div");
  saveRow.className = "settings-save-row";

  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "btn btn-primary btn-full";
  saveBtn.textContent = "設定を保存する";

  const saveHint = document.createElement("p");
  saveHint.className = "form-hint";
  saveHint.textContent = "※キャラ設定を変更して保存すると、会話が新しく開始されます。";

  saveRow.append(saveBtn, saveHint);

  form.append(appGroup, tabBar, panelsWrap, saveRow);

  // 会話・データの操作セクション
  const toolsSection = document.createElement("div");
  toolsSection.className = "settings-tools";

  const toolsTitle = document.createElement("h2");
  toolsTitle.className = "settings-section-title";
  toolsTitle.textContent = "会話とデータの操作";

  const exportBtn = document.createElement("button");
  exportBtn.type = "button";
  exportBtn.className = "btn btn-secondary btn-full";
  exportBtn.textContent = "会話をテキストで書き出す";

  const resetConvBtn = document.createElement("button");
  resetConvBtn.type = "button";
  resetConvBtn.className = "btn btn-secondary btn-full";
  resetConvBtn.textContent = "会話をリセット";

  const resetDefaultsBtn = document.createElement("button");
  resetDefaultsBtn.type = "button";
  resetDefaultsBtn.className = "btn btn-danger-outline btn-full";
  resetDefaultsBtn.textContent = "初期値に戻す";

  toolsSection.append(toolsTitle, exportBtn, resetConvBtn, resetDefaultsBtn);

  const disclaimer = document.createElement("p");
  disclaimer.className = "disclaimer";
  disclaimer.textContent = "AIの返答の内容や正確さは保証しません。";

  body.append(storageWarning, notice, aiCard, form, toolsSection, disclaimer);
  root.append(header, body);

  // -------------------------------------------------------------------------
  // フォーム値の流し込み・読み取り
  // -------------------------------------------------------------------------
  function showNotice(message: string, kind: "ok" | "error" = "ok"): void {
    notice.hidden = false;
    notice.textContent = message;
    notice.className = `settings-notice settings-notice--${kind}`;
  }

  function populateForm(
    profiles: Record<CharacterId, CharacterProfile>,
    config: AppConfig,
  ): void {
    defaultRoundsSelect.value = String(config.maxRounds);

    for (const id of CHARACTER_IDS) {
      const p = profiles[id];
      const refs = charForms[id];
      tabButtons[id].textContent = `${id}: ${p.name}`;

      refs.name.value = p.name;
      refs.role.value = p.role;
      refs.personality.value = p.personality;

      refs.baseAssertiveness.value = String(p.baseAssertiveness);
      refs.baseAssertValue.textContent = `${p.baseAssertiveness}/10`;
      refs.baseMood.value = String(p.baseMood);
      refs.baseMoodValue.textContent = `${p.baseMood}/10`;

      refs.reversalTrigger.value = p.reversal.trigger;
      refs.reversalThreshold.value = String(p.reversal.threshold);
      refs.reversalThresholdValue.textContent = `${p.reversal.threshold}/10`;
      refs.reversalBehavior.value = p.reversal.behavior;

      refs.attitudeToPartner.value = p.attitudeToPartner;
      refs.attitudeToUser.value = p.attitudeToUser;

      refs.firstPerson.value = p.speechStyle.firstPerson;
      refs.endings.value = p.speechStyle.endings.join("\n");
      refs.catchphrases.value = p.speechStyle.catchphrases.join("\n");
      refs.examples.value = p.speechStyle.examples.join("\n");
      refs.forbidden.value = p.forbidden.join("\n");
    }
  }

  function readFormValues(): {
    profiles: Record<CharacterId, CharacterProfile>;
    config: AppConfig;
  } {
    const roundsNum = Number(defaultRoundsSelect.value);
    const maxRounds: MaxRounds = (MAX_ROUNDS_OPTIONS as readonly number[]).includes(roundsNum)
      ? (roundsNum as MaxRounds)
      : currentConfig.maxRounds;

    const nextConfig: AppConfig = {
      ...currentConfig,
      maxRounds,
    };

    const nextProfiles: Record<CharacterId, CharacterProfile> = {} as Record<
      CharacterId,
      CharacterProfile
    >;

    for (const id of CHARACTER_IDS) {
      const prev = currentProfiles[id];
      const refs = charForms[id];
      const trimmedName = refs.name.value.trim();
      const triggerVal = refs.reversalTrigger.value;
      const trigger: ReversalTrigger =
        triggerVal === "selfAssertivenessAtMost" || triggerVal === "partnerAssertivenessAtLeast"
          ? triggerVal
          : prev.reversal.trigger;

      nextProfiles[id] = {
        id,
        name: trimmedName.length > 0 ? trimmedName : prev.name,
        role: refs.role.value.trim(),
        personality: refs.personality.value.trim(),
        reversal: {
          trigger,
          threshold: clamp0To10(Number(refs.reversalThreshold.value), prev.reversal.threshold),
          behavior: refs.reversalBehavior.value.trim(),
        },
        attitudeToPartner: refs.attitudeToPartner.value.trim(),
        attitudeToUser: refs.attitudeToUser.value.trim(),
        speechStyle: {
          firstPerson: refs.firstPerson.value.trim(),
          endings: parseLines(refs.endings.value),
          catchphrases: parseLines(refs.catchphrases.value),
          examples: parseLines(refs.examples.value),
        },
        forbidden: parseLines(refs.forbidden.value),
        baseAssertiveness: clamp0To10(
          Number(refs.baseAssertiveness.value),
          prev.baseAssertiveness,
        ),
        baseMood: clamp0To10(Number(refs.baseMood.value), prev.baseMood),
        voiceName: prev.voiceName,
      };
    }

    return { profiles: nextProfiles, config: nextConfig };
  }

  // -------------------------------------------------------------------------
  // イベント処理
  // -------------------------------------------------------------------------
  function handleFormSubmit(e: SubmitEvent): void {
    e.preventDefault();
    const { profiles: nextProfiles, config: nextConfig } = readFormValues();
    const result = options.onSave(nextProfiles, nextConfig);

    currentProfiles = nextProfiles;
    currentConfig = nextConfig;
    populateForm(currentProfiles, currentConfig);

    storageWarning.hidden = result.savedToStorage;
    if (!result.savedToStorage) {
      showNotice("保存できません（この画面でのみ反映しました）", "error");
    } else if (result.recreatedConversation) {
      showNotice("設定を保存し、キャラ設定を反映して会話を新しくしました", "ok");
    } else {
      showNotice("設定を保存しました", "ok");
    }
    body.scrollTop = 0;
  }

  function handleExportClick(): void {
    const snapshot = options.getSnapshot();
    if (snapshot.messages.length === 0 && snapshot.summary.trim().length === 0) {
      showNotice("書き出す会話がまだありません", "error");
      body.scrollTop = 0;
      return;
    }

    const content = buildExportText(snapshot, currentProfiles);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `three-talk-${formatDateTimeForFile(new Date())}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    showNotice("会話ログをテキストファイルで書き出しました", "ok");
    body.scrollTop = 0;
  }

  function handleResetConversationClick(): void {
    options.onResetConversation();
    showNotice("会話をリセットしました", "ok");
    body.scrollTop = 0;
  }

  function handleResetDefaultsClick(): void {
    const result = options.onResetDefaults();
    currentProfiles = result.profiles;
    currentConfig = result.config;
    populateForm(currentProfiles, currentConfig);
    storageWarning.hidden = result.savedToStorage;

    if (!result.savedToStorage) {
      showNotice("初期値に戻しましたが、保存できませんでした", "error");
    } else {
      showNotice("すべての設定を初期値に戻しました", "ok");
    }
    body.scrollTop = 0;
  }

  function handleBackClick(): void {
    options.onBack();
  }

  form.addEventListener("submit", handleFormSubmit);
  exportBtn.addEventListener("click", handleExportClick);
  resetConvBtn.addEventListener("click", handleResetConversationClick);
  resetDefaultsBtn.addEventListener("click", handleResetDefaultsClick);
  backBtn.addEventListener("click", handleBackClick);

  populateForm(currentProfiles, currentConfig);
  setActiveTab("A");

  return {
    element: root,
    destroy(): void {
      form.removeEventListener("submit", handleFormSubmit);
      exportBtn.removeEventListener("click", handleExportClick);
      resetConvBtn.removeEventListener("click", handleResetConversationClick);
      resetDefaultsBtn.removeEventListener("click", handleResetDefaultsClick);
      backBtn.removeEventListener("click", handleBackClick);
    },
  };
}
