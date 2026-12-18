// アプリの起動・アダプター選択・画面切り替え。
// どちらの AI アダプター（Chrome AI / ダミーAI）を使うかを決めるのはここだけ。
// core/ は createConversation と ConversationController だけを通して使う。

import "./style.css";

import type { AiAdapter, AiAvailability } from "./ai/adapter";
import { createChromeAdapter } from "./ai/chromeAdapter";
import { createDummyAdapter } from "./ai/dummyAdapter";
import type { ConversationController, ConversationOptions } from "./core/api";
import { createConversation } from "./core/conversation";
import chatModeJson from "./modes/chat.json";
import {
  clearStoredSettings,
  getDefaultConfig,
  getDefaultProfiles,
  loadConfig,
  loadProfiles,
  saveConfig,
  saveProfiles,
} from "./storage";
import type { AppConfig, CharacterId, CharacterProfile, MaxRounds, ModeConfig } from "./types";
import { createChatScreen } from "./ui/chatScreen";
import { createSettingsScreen } from "./ui/settingsScreen";
import { createSetupScreen, type ScreenHandle } from "./ui/setupScreen";

const mode = chatModeJson as ModeConfig;

function mountScreen(
  container: HTMLElement,
  current: ScreenHandle | null,
  next: ScreenHandle,
): ScreenHandle {
  if (current) {
    current.destroy();
  }
  container.textContent = "";
  container.append(next.element);
  return next;
}

function createLoadingElement(): HTMLElement {
  const section = document.createElement("section");
  section.className = "screen loading-screen";

  const title = document.createElement("h1");
  title.className = "setup-title";
  title.textContent = "3人会話AI";

  const text = document.createElement("p");
  text.className = "loading-text";
  text.textContent = "AIの利用状況を確認しています…";

  section.append(title, text);
  return section;
}

async function bootstrap(): Promise<void> {
  const appEl = document.getElementById("app");
  if (!appEl) {
    throw new Error("#app が見つかりません");
  }
  const rootEl: HTMLElement = appEl;

  // 1. localStorage から設定を読み込む（失敗時は chat.json の初期値）
  const profilesLoad = loadProfiles(mode);
  const configLoad = loadConfig(mode);

  let profiles: Record<CharacterId, CharacterProfile> = profilesLoad.profiles;
  let config: AppConfig = configLoad.config;
  let storageAvailable = profilesLoad.storageAvailable && configLoad.storageAvailable;
  let currentMaxRounds: MaxRounds = config.maxRounds;

  let activeAdapter: AiAdapter | null = null;
  let aiBadgeText = "";
  let aiStatusText = "";
  let controller: ConversationController | null = null;
  let currentScreen: ScreenHandle | null = null;

  const chromeAdapter = createChromeAdapter();

  function buildController(adapter: AiAdapter): ConversationController {
    const options: ConversationOptions = {
      adapter,
      mode,
      profiles,
      config,
    };
    return createConversation(options);
  }

  function showChatScreen(): void {
    if (!controller) return;
    const screen = createChatScreen({
      controller,
      profiles,
      initialMaxRounds: currentMaxRounds,
      aiBadgeText,
      onMaxRoundsChange(rounds) {
        currentMaxRounds = rounds;
      },
      onOpenSettings() {
        showSettingsScreen();
      },
    });
    currentScreen = mountScreen(rootEl, currentScreen, screen);
  }

  function showSettingsScreen(): void {
    if (!controller) return;
    const screen = createSettingsScreen({
      profiles,
      config,
      storageAvailable,
      aiStatusText,
      getSnapshot() {
        if (!controller) {
          throw new Error("ConversationController が初期化されていません");
        }
        return controller.getSnapshot();
      },
      onBack() {
        showChatScreen();
      },
      onSave(nextProfiles, nextConfig) {
        const profilesChanged = JSON.stringify(profiles) !== JSON.stringify(nextProfiles);
        const okProfiles = saveProfiles(nextProfiles);
        const okConfig = saveConfig(nextConfig);
        storageAvailable = okProfiles && okConfig;

        profiles = nextProfiles;
        config = nextConfig;
        currentMaxRounds = nextConfig.maxRounds;

        if (controller && activeAdapter) {
          if (profilesChanged) {
            controller.reset();
            controller = buildController(activeAdapter);
          } else {
            controller.setMaxRounds(config.maxRounds);
          }
        }

        return {
          savedToStorage: storageAvailable,
          recreatedConversation: profilesChanged,
        };
      },
      onResetConversation() {
        controller?.reset();
      },
      onResetDefaults() {
        profiles = getDefaultProfiles(mode);
        config = getDefaultConfig(mode);
        currentMaxRounds = config.maxRounds;
        storageAvailable = clearStoredSettings();

        if (controller && activeAdapter) {
          controller.reset();
          controller = buildController(activeAdapter);
        }

        return {
          profiles,
          config,
          savedToStorage: storageAvailable,
        };
      },
    });
    currentScreen = mountScreen(rootEl, currentScreen, screen);
  }

  function startConversationWith(
    adapter: AiAdapter,
    badge: string,
    statusText: string,
  ): void {
    activeAdapter = adapter;
    aiBadgeText = badge;
    aiStatusText = statusText;
    controller = buildController(adapter);
    showChatScreen();
  }

  function showSetupScreen(availability: AiAvailability): void {
    const screen = createSetupScreen({
      initialAvailability: availability,
      onPrepare(onProgress) {
        return chromeAdapter.prepare(onProgress);
      },
      onReady() {
        startConversationWith(chromeAdapter, "Chrome AI", "Chrome内蔵AI（利用可能）");
      },
      onUseDummy() {
        const dummyAdapter = createDummyAdapter();
        startConversationWith(dummyAdapter, "ダミーAI", "ダミーAI（お試しモード）");
      },
    });
    currentScreen = mountScreen(rootEl, currentScreen, screen);
  }

  // 2. 起動時に Chrome AI の利用可否を確認
  rootEl.textContent = "";
  rootEl.append(createLoadingElement());

  const availability = await chromeAdapter.checkAvailability();
  if (availability === "available") {
    try {
      await chromeAdapter.prepare(() => {});
      startConversationWith(chromeAdapter, "Chrome AI", "Chrome内蔵AI（利用可能）");
      return;
    } catch (err) {
      console.warn("[main] 自動準備に失敗したため準備画面を表示します", err);
      showSetupScreen("available");
      return;
    }
  }

  showSetupScreen(availability);
}

void bootstrap().catch((err: unknown) => {
  console.error("[main] 起動に失敗しました", err);
});
