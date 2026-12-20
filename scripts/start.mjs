import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const LOCAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/?/;

function stripAnsi(text) {
  return text.replace(ANSI_ESCAPE_RE, "");
}

/**
 * 依存パッケージと現在OS向けネイティブバイナリが揃っているか確認し、
 * 不足していれば自動で npm install を実行する。
 * （Mac <-> Windows 間でフォルダをそのままコピーした場合にも対応）
 */
async function ensureDependencies() {
  const viteBin = path.join(rootDir, "node_modules", "vite", "bin", "vite.js");
  const esbuildPlatformPkg = path.join(
    rootDir,
    "node_modules",
    "@esbuild",
    `${process.platform}-${process.arch}`,
  );

  const hasVite = fs.existsSync(viteBin);
  const hasEsbuildForCurrentOs = fs.existsSync(esbuildPlatformPkg);

  if (hasVite && hasEsbuildForCurrentOs) {
    return viteBin;
  }

  console.log("初回セットアップ（依存パッケージのインストール）を実行します...");
  console.log("しばらくお待ちください...");

  await new Promise((resolve, reject) => {
    const isWin = process.platform === "win32";
    const command = isWin ? "cmd.exe" : "npm";
    const args = isWin ? ["/d", "/s", "/c", "npm install"] : ["install"];

    const child = spawn(command, args, {
      cwd: rootDir,
      stdio: "inherit",
    });

    child.on("error", (err) => reject(err));
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`npm install が失敗しました (exit code: ${code ?? "unknown"})`));
      }
    });
  });

  if (!fs.existsSync(viteBin)) {
    throw new Error("依存パッケージのインストール後も Vite が見つかりませんでした。");
  }

  return viteBin;
}

function findMacChromeApp() {
  const home = os.homedir();
  const candidates = [
    "/Applications/Google Chrome.app",
    path.join(home, "Applications", "Google Chrome.app"),
    "/Applications/Google Chrome Canary.app",
    path.join(home, "Applications", "Google Chrome Canary.app"),
    "/Applications/Google Chrome Beta.app",
    path.join(home, "Applications", "Google Chrome Beta.app"),
    "/Applications/Google Chrome Dev.app",
    path.join(home, "Applications", "Google Chrome Dev.app"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function findWindowsChromeExe() {
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
  const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");

  const candidates = [
    path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(localAppData, "Google", "Chrome SxS", "Application", "chrome.exe"),
    path.join(programFiles, "Google", "Chrome Beta", "Application", "chrome.exe"),
    path.join(programFiles, "Google", "Chrome Dev", "Application", "chrome.exe"),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function spawnChecked(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

function spawnDetached(command, args) {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
    child.on("spawn", () => {
      child.unref();
      if (!settled) {
        settled = true;
        resolve(true);
      }
    });
  });
}

async function openInChrome(url) {
  if (process.platform === "darwin") {
    const appPath = findMacChromeApp();
    if (appPath) {
      const ok = await spawnChecked("open", ["-a", appPath, url]);
      if (ok) return { usedChrome: true, appName: path.basename(appPath, ".app") };
    }

    const okByName = await spawnChecked("open", ["-a", "Google Chrome", url]);
    if (okByName) return { usedChrome: true, appName: "Google Chrome" };

    await spawnChecked("open", [url]);
    return { usedChrome: false, appName: null };
  }

  if (process.platform === "win32") {
    const chromeExe = findWindowsChromeExe();
    if (chromeExe) {
      const ok = await spawnDetached(chromeExe, [url]);
      if (ok) return { usedChrome: true, appName: "Google Chrome" };
    }

    const okByAppPath = await spawnChecked("cmd.exe", ["/d", "/c", "start", "", "chrome", url]);
    if (okByAppPath) return { usedChrome: true, appName: "Google Chrome" };

    await spawnChecked("cmd.exe", ["/d", "/c", "start", "", url]);
    return { usedChrome: false, appName: null };
  }

  // Linux などその他の環境
  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const ok = await spawnDetached(bin, [url]);
    if (ok) return { usedChrome: true, appName: bin };
  }
  await spawnDetached("xdg-open", [url]);
  return { usedChrome: false, appName: null };
}

function printBanner(url, browserResult) {
  console.log("");
  console.log("==================================================");
  console.log(" 3人会話AI（three-talk）を起動しました");
  console.log(` URL: ${url}`);
  if (browserResult.usedChrome) {
    console.log(` ブラウザ: ${browserResult.appName} で開きました`);
  } else {
    console.log(" [注意] Google Chrome が見つからなかったため既定のブラウザで開きました。");
    console.log(`        Google Chrome（148以降）で ${url} を開いてください。`);
  }
  console.log(" 終了するには Ctrl+C を押すか、このウィンドウを閉じてください。");
  console.log("==================================================");
  console.log("");
}

async function main() {
  const noOpen = process.argv.includes("--no-open");
  const viteBin = await ensureDependencies();

  console.log("3人会話AI（three-talk）サーバーを起動しています...");

  const vite = spawn(process.execPath, [viteBin, "--host", "localhost"], {
    cwd: rootDir,
    stdio: ["inherit", "pipe", "pipe"],
  });

  let opened = false;
  let stopping = false;

  const handleOutput = (chunk, targetStream) => {
    targetStream.write(chunk);
    if (opened) return;

    const clean = stripAnsi(chunk.toString("utf8"));
    const match = clean.match(LOCAL_URL_RE);
    if (match) {
      opened = true;
      const url = match[0];
      if (noOpen) {
        console.log(`\nURL: ${url}`);
        return;
      }
      void openInChrome(url).then((result) => {
        printBanner(url, result);
      });
    }
  };

  vite.stdout.on("data", (chunk) => handleOutput(chunk, process.stdout));
  vite.stderr.on("data", (chunk) => handleOutput(chunk, process.stderr));

  const stopVite = () => {
    if (stopping) return;
    stopping = true;
    vite.kill("SIGTERM");
  };

  process.on("SIGINT", stopVite);
  process.on("SIGTERM", stopVite);

  vite.on("error", (err) => {
    console.error("サーバーの起動に失敗しました:", err.message);
    process.exit(1);
  });

  vite.on("exit", (code, signal) => {
    if (stopping || signal === "SIGINT" || signal === "SIGTERM") {
      console.log("\nサーバーを終了しました。");
      process.exit(0);
    }
    process.exit(code ?? 1);
  });
}

main().catch((err) => {
  console.error("\n起動エラー:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
