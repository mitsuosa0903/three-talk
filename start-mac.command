#!/usr/bin/env bash

cd "$(dirname "$0")" || exit 1

# Finder からのダブルクリック起動でも Node.js が見つかるよう代表的なパスを補完
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.nodenv/shims:$HOME/.asdf/shims:$HOME/.fnm:$PATH"

if ! command -v node >/dev/null 2>&1; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  if command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env)" >/dev/null 2>&1
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[エラー] Node.js が見つかりませんでした。"
  echo "https://nodejs.org/ から Node.js（LTS版）をインストールしてから、もう一度実行してください。"
  echo ""
  read -r -p "Enterキーを押すと閉じます..."
  exit 1
fi

node scripts/start.mjs "$@"
EXIT_CODE=$?

if [ "$EXIT_CODE" -ne 0 ]; then
  echo ""
  echo "エラーで終了しました（コード: $EXIT_CODE）。"
  read -r -p "Enterキーを押すと閉じます..."
fi

exit "$EXIT_CODE"
