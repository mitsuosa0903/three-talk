// 会話画面。
// ConversationController の getSnapshot() と subscribe() だけで表示を更新し、
// 画面側で会話の状態を別に持たない。

import type { ConversationController, ConversationSnapshot } from "../core/api";
import {
  CHARACTER_IDS,
  MAX_ROUNDS_OPTIONS,
  type CharacterId,
  type CharacterProfile,
  type MaxRounds,
  type Message,
} from "../types";
import type { ScreenHandle } from "./setupScreen";

export type ChatScreenOptions = {
  controller: ConversationController;
  profiles: Record<CharacterId, CharacterProfile>;
  initialMaxRounds: MaxRounds;
  aiBadgeText: string;
  onMaxRoundsChange?: (rounds: MaxRounds) => void;
  onOpenSettings: () => void;
};

type CharacterHeaderNodes = {
  card: HTMLDivElement;
  speakingBadge: HTMLSpanElement;
  reversedBadge: HTMLSpanElement;
  assertValue: HTMLSpanElement;
  assertFill: HTMLDivElement;
  moodValue: HTMLSpanElement;
  moodFill: HTMLDivElement;
};

type BubbleNodes = {
  row: HTMLDivElement;
  bubble: HTMLDivElement;
  textEl: HTMLParagraphElement;
  metaEl: HTMLSpanElement;
};

function formatTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatMoodMeta(msg: Message): string {
  const time = formatTime(msg.timestamp);
  if (!msg.stateSnapshot) return time;
  const { assertiveness, mood, reversed } = msg.stateSnapshot;
  const revText = reversed ? "・逆転" : "";
  return `${time} / 強気${assertiveness} 機嫌${mood}${revText}`;
}

function createMeter(labelText: string, kindClass: string): {
  row: HTMLDivElement;
  valueEl: HTMLSpanElement;
  fillEl: HTMLDivElement;
} {
  const row = document.createElement("div");
  row.className = "meter-row";

  const label = document.createElement("span");
  label.className = "meter-label";
  label.textContent = labelText;

  const track = document.createElement("div");
  track.className = "meter-track";

  const fillEl = document.createElement("div");
  fillEl.className = `meter-fill ${kindClass}`;
  track.append(fillEl);

  const valueEl = document.createElement("span");
  valueEl.className = "meter-value";

  row.append(label, track, valueEl);
  return { row, valueEl, fillEl };
}

export function createChatScreen(options: ChatScreenOptions): ScreenHandle {
  const { controller, profiles } = options;

  const root = document.createElement("section");
  root.className = "screen chat-screen";

  // -------------------------------------------------------------------------
  // 上部：タイトルバー + A・B の状態カード
  // -------------------------------------------------------------------------
  const header = document.createElement("header");
  header.className = "chat-header";

  const topBar = document.createElement("div");
  topBar.className = "chat-topbar";

  const titleGroup = document.createElement("div");
  titleGroup.className = "chat-title-group";

  const title = document.createElement("h1");
  title.className = "chat-title";
  title.textContent = "3人会話AI";

  const aiBadge = document.createElement("span");
  aiBadge.className = "ai-badge";
  aiBadge.textContent = options.aiBadgeText;

  const statusChip = document.createElement("span");
  statusChip.className = "status-chip";
  statusChip.hidden = true;

  titleGroup.append(title, aiBadge, statusChip);

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "btn btn-ghost btn-sm";
  settingsBtn.textContent = "設定";

  topBar.append(titleGroup, settingsBtn);

  const charGrid = document.createElement("div");
  charGrid.className = "char-status-grid";

  const charNodes: Record<CharacterId, CharacterHeaderNodes> = {} as Record<
    CharacterId,
    CharacterHeaderNodes
  >;

  for (const id of CHARACTER_IDS) {
    const profile = profiles[id];
    const card = document.createElement("div");
    card.className = `char-card char-card--${id}`;

    const headRow = document.createElement("div");
    headRow.className = "char-card-head";

    const nameWrap = document.createElement("div");
    nameWrap.className = "char-name-wrap";

    const nameEl = document.createElement("span");
    nameEl.className = "char-name";
    nameEl.textContent = profile.name;

    const roleEl = document.createElement("span");
    roleEl.className = "char-role";
    roleEl.textContent = profile.role;

    nameWrap.append(nameEl, roleEl);

    const badgeWrap = document.createElement("div");
    badgeWrap.className = "char-badges";

    const speakingBadge = document.createElement("span");
    speakingBadge.className = "badge badge--speaking";
    speakingBadge.textContent = "話し中";
    speakingBadge.hidden = true;

    const reversedBadge = document.createElement("span");
    reversedBadge.className = "badge badge--reversed";
    reversedBadge.textContent = "逆転";
    reversedBadge.hidden = true;

    badgeWrap.append(speakingBadge, reversedBadge);
    headRow.append(nameWrap, badgeWrap);

    const assertMeter = createMeter("強気", "meter-fill--assert");
    const moodMeter = createMeter("機嫌", "meter-fill--mood");

    card.append(headRow, assertMeter.row, moodMeter.row);
    charGrid.append(card);

    charNodes[id] = {
      card,
      speakingBadge,
      reversedBadge,
      assertValue: assertMeter.valueEl,
      assertFill: assertMeter.fillEl,
      moodValue: moodMeter.valueEl,
      moodFill: moodMeter.fillEl,
    };
  }

  header.append(topBar, charGrid);

  // -------------------------------------------------------------------------
  // 中央：会話ログ（吹き出し）
  // -------------------------------------------------------------------------
  const logArea = document.createElement("main");
  logArea.className = "chat-log";
  logArea.setAttribute("aria-live", "polite");

  const emptyHint = document.createElement("div");
  emptyHint.className = "chat-empty";
  emptyHint.textContent = `${profiles.A.name}と${profiles.B.name}に話しかけてみましょう。名前を呼ぶとその人から答えます。`;

  const messageList = document.createElement("div");
  messageList.className = "message-list";

  logArea.append(emptyHint, messageList);

  // -------------------------------------------------------------------------
  // 下部：エラー表示、往復数、止める、入力欄、送信、注意書き
  // -------------------------------------------------------------------------
  const footer = document.createElement("footer");
  footer.className = "chat-footer";

  // snapshot.errorMessage 表示エリア（入力欄の上）
  const errorBar = document.createElement("div");
  errorBar.className = "chat-error-bar";
  errorBar.hidden = true;

  const errorText = document.createElement("p");
  errorText.className = "chat-error-text";

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "btn btn-danger btn-xs";
  resetBtn.textContent = "リセット";
  resetBtn.hidden = true;

  errorBar.append(errorText, resetBtn);

  // 往復数・止めるボタン行
  const toolbar = document.createElement("div");
  toolbar.className = "chat-toolbar";

  const roundsLabel = document.createElement("label");
  roundsLabel.className = "rounds-label";

  const roundsLabelText = document.createElement("span");
  roundsLabelText.textContent = "往復数";

  const roundsSelect = document.createElement("select");
  roundsSelect.className = "rounds-select";
  roundsSelect.setAttribute("aria-label", "往復数");

  for (const opt of MAX_ROUNDS_OPTIONS) {
    const optionEl = document.createElement("option");
    optionEl.value = String(opt);
    optionEl.textContent = `${opt}往復（${opt * 2}発言）`;
    if (opt === options.initialMaxRounds) {
      optionEl.selected = true;
    }
    roundsSelect.append(optionEl);
  }
  roundsLabel.append(roundsLabelText, roundsSelect);

  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "btn btn-stop btn-sm";
  stopBtn.textContent = "止める";
  stopBtn.disabled = true;

  toolbar.append(roundsLabel, stopBtn);

  // 入力フォーム
  const form = document.createElement("form");
  form.className = "chat-form";

  const input = document.createElement("textarea");
  input.className = "chat-input";
  input.rows = 2;
  input.placeholder = "メッセージを入力…（Enterで送信 / Shift+Enterで改行）";
  input.setAttribute("aria-label", "メッセージ入力");

  const sendBtn = document.createElement("button");
  sendBtn.type = "submit";
  sendBtn.className = "btn btn-primary chat-send-btn";
  sendBtn.textContent = "送信";

  form.append(input, sendBtn);

  // 最下部：注意書き
  const disclaimer = document.createElement("p");
  disclaimer.className = "disclaimer";
  disclaimer.textContent = "AIの返答の内容や正確さは保証しません。";

  footer.append(errorBar, toolbar, form, disclaimer);
  root.append(header, logArea, footer);

  // -------------------------------------------------------------------------
  // 吹き出しのDOM生成・差分反映（会話状態は持たず、DOMノード参照のみ管理）
  // -------------------------------------------------------------------------
  const renderedIds: string[] = [];
  const bubbleMap = new Map<string, BubbleNodes>();
  let lastRenderedId: string | null = null;
  let lastRenderedTextLen = 0;

  function createBubbleElement(msg: Message): BubbleNodes {
    const row = document.createElement("div");
    row.className = `bubble-row bubble-row--${msg.speaker}`;
    row.dataset.messageId = msg.id;

    const bubbleWrap = document.createElement("div");
    bubbleWrap.className = "bubble-wrap";

    if (msg.speaker !== "user") {
      const speakerName = document.createElement("div");
      speakerName.className = `bubble-speaker bubble-speaker--${msg.speaker}`;
      speakerName.textContent = profiles[msg.speaker].name;
      bubbleWrap.append(speakerName);
    }

    const bubble = document.createElement("div");
    bubble.className = `bubble bubble--${msg.speaker}`;

    const textEl = document.createElement("p");
    textEl.className = "bubble-text";
    textEl.textContent = msg.text;
    bubble.append(textEl);

    const metaEl = document.createElement("span");
    metaEl.className = "bubble-meta";
    metaEl.textContent = formatMoodMeta(msg);

    bubbleWrap.append(bubble, metaEl);
    row.append(bubbleWrap);

    return { row, bubble, textEl, metaEl };
  }

  function syncMessages(snapshot: ConversationSnapshot): void {
    const { messages, speaking } = snapshot;
    emptyHint.hidden = messages.length > 0;

    // 既存リストの先頭と一致するか確認（リセット時や差し替え時は作り直す）
    let canAppendOrUpdate = messages.length >= renderedIds.length;
    if (canAppendOrUpdate) {
      for (let i = 0; i < renderedIds.length; i += 1) {
        if (messages[i]?.id !== renderedIds[i]) {
          canAppendOrUpdate = false;
          break;
        }
      }
    }

    if (!canAppendOrUpdate) {
      messageList.textContent = "";
      renderedIds.length = 0;
      bubbleMap.clear();
    }

    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i];
      if (!msg) continue;

      const existing = bubbleMap.get(msg.id);
      if (existing) {
        if (existing.textEl.textContent !== msg.text) {
          existing.textEl.textContent = msg.text;
        }
        const nextMeta = formatMoodMeta(msg);
        if (existing.metaEl.textContent !== nextMeta) {
          existing.metaEl.textContent = nextMeta;
        }
      } else {
        const nodes = createBubbleElement(msg);
        bubbleMap.set(msg.id, nodes);
        renderedIds.push(msg.id);
        messageList.append(nodes.row);
      }

      const isLast = i === messages.length - 1;
      const isStreaming = isLast && speaking !== null && msg.speaker === speaking;
      const nodes = bubbleMap.get(msg.id);
      if (nodes) {
        nodes.bubble.classList.toggle("is-streaming", isStreaming);
      }
    }

    // 新しい吹き出しの追加、または末尾のテキスト伸長で一番下へスクロール
    const lastMsg = messages[messages.length - 1];
    const currentLastId = lastMsg ? lastMsg.id : null;
    const currentLastLen = lastMsg ? lastMsg.text.length : 0;

    if (
      currentLastId !== null &&
      (currentLastId !== lastRenderedId || currentLastLen > lastRenderedTextLen)
    ) {
      logArea.scrollTop = logArea.scrollHeight;
    }

    lastRenderedId = currentLastId;
    lastRenderedTextLen = currentLastLen;
  }

  function render(snapshot: ConversationSnapshot): void {
    // 1. キャラの状態カード更新
    for (const id of CHARACTER_IDS) {
      const state = snapshot.states[id];
      const nodes = charNodes[id];
      const isSpeaking = snapshot.speaking === id;
      const isReversed = state.reversedTurnsLeft > 0;

      nodes.card.classList.toggle("is-speaking", isSpeaking);
      nodes.card.classList.toggle("is-reversed", isReversed);
      nodes.speakingBadge.hidden = !isSpeaking;
      nodes.reversedBadge.hidden = !isReversed;

      nodes.assertValue.textContent = `${state.assertiveness}/10`;
      nodes.assertFill.style.width = `${Math.min(10, Math.max(0, state.assertiveness)) * 10}%`;

      nodes.moodValue.textContent = `${state.mood}/10`;
      nodes.moodFill.style.width = `${Math.min(10, Math.max(0, state.mood)) * 10}%`;
    }

    // 2. ステータス表示（要約中・エラー）
    if (snapshot.status === "summarizing") {
      statusChip.hidden = false;
      statusChip.textContent = "要約中…";
      statusChip.className = "status-chip status-chip--working";
    } else if (snapshot.status === "error") {
      statusChip.hidden = false;
      statusChip.textContent = "エラー";
      statusChip.className = "status-chip status-chip--error";
    } else {
      statusChip.hidden = true;
    }

    // 3. 吹き出し同期
    syncMessages(snapshot);

    // 4. ボタン・入力の有効／無効切り替え
    const isIdle = snapshot.status === "idle";
    const isAiTalking = snapshot.status === "aiTalking";
    const isError = snapshot.status === "error";

    sendBtn.disabled = !isIdle;
    stopBtn.disabled = !isAiTalking;
    input.disabled = isError;

    // 5. エラー案内とリセットボタン
    const hasErrorMessage = Boolean(snapshot.errorMessage);
    errorBar.hidden = !hasErrorMessage && !isError;
    if (hasErrorMessage && snapshot.errorMessage) {
      errorText.textContent = snapshot.errorMessage;
    } else if (isError) {
      errorText.textContent = "想定外のエラーが発生しました。リセットしてやり直してください。";
    } else {
      errorText.textContent = "";
    }
    resetBtn.hidden = !isError;
  }

  // -------------------------------------------------------------------------
  // イベント処理
  // -------------------------------------------------------------------------
  function submitMessage(): void {
    if (controller.getSnapshot().status !== "idle") return;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    void controller.send(text).catch((err: unknown) => {
      console.error("[chatScreen] send() で予期しないエラー", err);
    });
  }

  function handleFormSubmit(e: SubmitEvent): void {
    e.preventDefault();
    submitMessage();
  }

  function handleInputKeyDown(e: KeyboardEvent): void {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submitMessage();
    }
  }

  function handleRoundsChange(): void {
    const num = Number(roundsSelect.value);
    if ((MAX_ROUNDS_OPTIONS as readonly number[]).includes(num)) {
      const rounds = num as MaxRounds;
      controller.setMaxRounds(rounds);
      options.onMaxRoundsChange?.(rounds);
    }
  }

  function handleStopClick(): void {
    controller.stop();
  }

  function handleResetClick(): void {
    controller.reset();
  }

  function handleSettingsClick(): void {
    options.onOpenSettings();
  }

  form.addEventListener("submit", handleFormSubmit);
  input.addEventListener("keydown", handleInputKeyDown);
  roundsSelect.addEventListener("change", handleRoundsChange);
  stopBtn.addEventListener("click", handleStopClick);
  resetBtn.addEventListener("click", handleResetClick);
  settingsBtn.addEventListener("click", handleSettingsClick);

  const unsubscribe = controller.subscribe(render);
  render(controller.getSnapshot());

  return {
    element: root,
    destroy(): void {
      unsubscribe();
      form.removeEventListener("submit", handleFormSubmit);
      input.removeEventListener("keydown", handleInputKeyDown);
      roundsSelect.removeEventListener("change", handleRoundsChange);
      stopBtn.removeEventListener("click", handleStopClick);
      resetBtn.removeEventListener("click", handleResetClick);
      settingsBtn.removeEventListener("click", handleSettingsClick);
    },
  };
}
