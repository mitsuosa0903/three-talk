// 初回のAI準備画面。
// 利用可否の表示、「AIを準備する」ボタン（クリック内で prepare を呼ぶ）、進み具合バー（％）、
// 使えないときの理由案内と「ダミーAIで試す」ボタン、失敗時の「もう一度試す」を提供する。

import type { AiAvailability } from "../ai/adapter";

export type SetupScreenOptions = {
  initialAvailability: AiAvailability;
  /** ボタンのクリック内から直接呼ぶ */
  onPrepare: (onProgress: (ratio: number) => void) => Promise<void>;
  /** 準備完了時に会話画面へ進む */
  onReady: () => void;
  /** 「ダミーAIで試す」選択時 */
  onUseDummy: () => void;
};

export type ScreenHandle = {
  element: HTMLElement;
  destroy: () => void;
};

type SetupViewState = "idle" | "preparing" | "failed";

function availabilityLabel(availability: AiAvailability): string {
  switch (availability) {
    case "available":
      return "この端末でChromeのAIを利用できます";
    case "downloadable":
      return "AIモデルの初回ダウンロードが必要です";
    case "downloading":
      return "AIモデルをダウンロード中です";
    case "unavailable":
      return "この端末ではAIを使えません";
  }
}

function availabilityDescription(availability: AiAvailability): string {
  switch (availability) {
    case "available":
      return "下のボタンを押すとAIのセッションを準備して会話を始めます。";
    case "downloadable":
      return "下の「AIを準備する」ボタンを押すと、Chrome内蔵のAI（Gemini Nano）のダウンロードが始まります。";
    case "downloading":
      return "現在ダウンロードが進行中です。「AIを準備する」ボタンを押すと進み具合を表示し、完了後に会話画面へ進みます。";
    case "unavailable":
      return "お使いのブラウザまたは端末がChrome内蔵AIの条件を満たしていないようです。ダミーAIでお試しいただけます。";
  }
}

export function createSetupScreen(options: SetupScreenOptions): ScreenHandle {
  const root = document.createElement("section");
  root.className = "screen setup-screen";

  const header = document.createElement("header");
  header.className = "setup-header";

  const title = document.createElement("h1");
  title.className = "setup-title";
  title.textContent = "3人会話AI";

  const subtitle = document.createElement("p");
  subtitle.className = "setup-subtitle";
  subtitle.textContent = "AIの準備";

  header.append(title, subtitle);

  const card = document.createElement("div");
  card.className = "setup-card";

  const statusBadge = document.createElement("div");
  statusBadge.className = "status-pill";

  const statusHeading = document.createElement("h2");
  statusHeading.className = "setup-status-heading";

  const statusDesc = document.createElement("p");
  statusDesc.className = "setup-status-desc";

  // 進み具合バー
  const progressBox = document.createElement("div");
  progressBox.className = "progress-box";
  progressBox.hidden = true;

  const progressHeader = document.createElement("div");
  progressHeader.className = "progress-header";

  const progressLabel = document.createElement("span");
  progressLabel.textContent = "ダウンロードの進み具合";

  const progressPercent = document.createElement("span");
  progressPercent.className = "progress-percent";
  progressPercent.textContent = "0%";

  progressHeader.append(progressLabel, progressPercent);

  const progressTrack = document.createElement("div");
  progressTrack.className = "progress-track";
  progressTrack.setAttribute("role", "progressbar");
  progressTrack.setAttribute("aria-valuemin", "0");
  progressTrack.setAttribute("aria-valuemax", "100");
  progressTrack.setAttribute("aria-valuenow", "0");

  const progressFill = document.createElement("div");
  progressFill.className = "progress-fill";
  progressFill.style.width = "0%";
  progressTrack.append(progressFill);

  progressBox.append(progressHeader, progressTrack);

  // エラー表示
  const errorBox = document.createElement("p");
  errorBox.className = "setup-error";
  errorBox.hidden = true;

  // 使えないときの理由・条件案内
  const guideBox = document.createElement("div");
  guideBox.className = "setup-guide";
  guideBox.hidden = options.initialAvailability !== "unavailable";

  const guideTitle = document.createElement("h3");
  guideTitle.className = "setup-guide-title";
  guideTitle.textContent = "Chrome内蔵AIを使うための条件";

  const guideList = document.createElement("ul");
  guideList.className = "setup-guide-list";

  const requirements = [
    "ブラウザ：パソコン版 Chrome 148以降（スマホ版では動作しません）",
    "空き容量：Chromeのプロフィールがあるドライブに 22GB 以上",
    "メモリ：GPUメモリ 4GB超、または CPUメモリ 16GB以上（4コア以上）",
    "通信：初回ダウンロード時は従量制でない回線",
  ];
  for (const itemText of requirements) {
    const li = document.createElement("li");
    li.textContent = itemText;
    guideList.append(li);
  }
  guideBox.append(guideTitle, guideList);

  // ボタン群
  const actions = document.createElement("div");
  actions.className = "setup-actions";

  const prepareBtn = document.createElement("button");
  prepareBtn.type = "button";
  prepareBtn.className = "btn btn-primary";
  prepareBtn.textContent = "AIを準備する";

  const dummyBtn = document.createElement("button");
  dummyBtn.type = "button";
  dummyBtn.className =
    options.initialAvailability === "unavailable" ? "btn btn-primary" : "btn btn-secondary";
  dummyBtn.textContent = "ダミーAIで試す";

  if (options.initialAvailability !== "unavailable") {
    actions.append(prepareBtn, dummyBtn);
  } else {
    actions.append(dummyBtn);
  }

  card.append(statusBadge, statusHeading, statusDesc, progressBox, errorBox, guideBox, actions);

  const footer = document.createElement("footer");
  footer.className = "setup-footer";
  const disclaimer = document.createElement("p");
  disclaimer.className = "disclaimer";
  disclaimer.textContent = "AIの返答の内容や正確さは保証しません。";
  footer.append(disclaimer);

  root.append(header, card, footer);

  let destroyed = false;
  let viewState: SetupViewState = "idle";

  function setProgress(ratio: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
    const percent = Math.round(clamped * 100);
    progressFill.style.width = `${percent}%`;
    progressPercent.textContent = `${percent}%`;
    progressTrack.setAttribute("aria-valuenow", String(percent));
  }

  function updateView(errorDetail?: string): void {
    if (viewState === "preparing") {
      statusBadge.textContent = "準備中";
      statusBadge.className = "status-pill status-pill--working";
      statusHeading.textContent = "AIを準備しています…";
      statusDesc.textContent =
        "初回はモデルのダウンロードに時間がかかることがあります。このまましばらくお待ちください。";
      progressBox.hidden = false;
      errorBox.hidden = true;
      prepareBtn.disabled = true;
      prepareBtn.textContent = "準備中…";
      dummyBtn.disabled = true;
      return;
    }

    if (viewState === "failed") {
      statusBadge.textContent = "失敗";
      statusBadge.className = "status-pill status-pill--error";
      statusHeading.textContent = "AIの準備に失敗しました";
      statusDesc.textContent =
        "通信状態や空き容量をご確認のうえ、「もう一度試す」を押してください。";
      progressBox.hidden = false;
      errorBox.hidden = false;
      errorBox.textContent = errorDetail
        ? `エラー内容：${errorDetail}`
        : "ダウンロードまたは初期化を完了できませんでした。";
      prepareBtn.disabled = false;
      prepareBtn.textContent = "もう一度試す";
      dummyBtn.disabled = false;
      return;
    }

    // idle
    if (options.initialAvailability === "unavailable") {
      statusBadge.textContent = "利用不可";
      statusBadge.className = "status-pill status-pill--error";
    } else if (options.initialAvailability === "available") {
      statusBadge.textContent = "利用可能";
      statusBadge.className = "status-pill status-pill--ok";
    } else {
      statusBadge.textContent = "準備が必要";
      statusBadge.className = "status-pill status-pill--warn";
    }
    statusHeading.textContent = availabilityLabel(options.initialAvailability);
    statusDesc.textContent = availabilityDescription(options.initialAvailability);
    progressBox.hidden = true;
    errorBox.hidden = true;
    prepareBtn.disabled = false;
    prepareBtn.textContent = "AIを準備する";
    dummyBtn.disabled = false;
  }

  function handlePrepareClick(): void {
    if (viewState === "preparing") return;
    viewState = "preparing";
    setProgress(0);
    updateView();

    // クリックイベント内で同期的に prepare() を開始し、ユーザー操作の文脈を保つ
    let preparePromise: Promise<void>;
    try {
      preparePromise = options.onPrepare((ratio) => {
        if (destroyed) return;
        setProgress(ratio);
      });
    } catch (err) {
      console.error("[setupScreen] prepare() の開始に失敗しました", err);
      viewState = "failed";
      updateView(err instanceof Error ? err.message : undefined);
      return;
    }

    preparePromise
      .then(() => {
        if (destroyed) return;
        setProgress(1);
        options.onReady();
      })
      .catch((err: unknown) => {
        if (destroyed) return;
        console.error("[setupScreen] prepare() に失敗しました", err);
        viewState = "failed";
        updateView(err instanceof Error ? err.message : undefined);
      });
  }

  function handleDummyClick(): void {
    if (viewState === "preparing") return;
    options.onUseDummy();
  }

  prepareBtn.addEventListener("click", handlePrepareClick);
  dummyBtn.addEventListener("click", handleDummyClick);

  updateView();

  return {
    element: root,
    destroy(): void {
      destroyed = true;
      prepareBtn.removeEventListener("click", handlePrepareClick);
      dummyBtn.removeEventListener("click", handleDummyClick);
    },
  };
}
