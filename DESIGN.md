# 3人会話AIアプリ 設計書（v1.0）

Dec 18, 2026 · @Mitsunobu Osatani

仕様書 v1.1 の Step 1〜2（動作確認とMVP）を作るための設計。TypeScriptだけで書き、サーバーは持たない。

## 前提と使う道具

フレームワークは使わず、TypeScriptと素のDOM操作で作る。部品が少ないほど、メンターに設計の意図を説明しやすいため。

| 用途 | 使うもの |
| --- | --- |
| 言語 | TypeScript |
| 開発・ビルド | Vite（開発時だけNode.jsを使う） |
| テスト | Vitest |
| ChromeのAIの型 | @types/dom-chromium-ai |
| 配信 | GitHub Pages（静的ページ） |
| 対象ブラウザ | パソコン版Chrome 148以降 |

**大原則**：`core/` フォルダの処理は、画面もAIも直接触らない。入力を受け取って結果を返すだけの関数にして、テストしやすくする。

## フォルダとファイルの構成

```text
three-talk/
├─ index.html
├─ src/
│  ├─ main.ts              起動、画面の切り替え
│  ├─ types.ts             型をまとめて置く
│  ├─ ai/
│  │  ├─ adapter.ts        AIアダプターの共通の形
│  │  ├─ dummyAdapter.ts   ダミーAI
│  │  └─ chromeAdapter.ts  ChromeのAI
│  ├─ core/
│  │  ├─ conversation.ts   会話の進行（ターン、往復数、止める）
│  │  ├─ speaker.ts        次に話す人を決める
│  │  ├─ mood.ts           気分エンジン
│  │  ├─ prompt.ts         AIへの指示の組み立て、返答の後処理
│  │  └─ memory.ts         直近の会話と要約
│  ├─ modes/
│  │  └─ chat.json         雑談モードの設定
│  ├─ ui/
│  │  ├─ setupScreen.ts    初回のAI準備画面
│  │  ├─ chatScreen.ts     会話画面
│  │  └─ settingsScreen.ts 設定画面
│  ├─ storage.ts           localStorage の読み書き
│  └─ style.css
└─ tests/
   ├─ mood.test.ts
   ├─ speaker.test.ts
   ├─ prompt.test.ts
   └─ conversation.test.ts
```

依存の向きは一方通行にする：`ui` → `core` → `ai/adapter.ts`（共通の形）。`core` は `dummyAdapter` と `chromeAdapter` のどちらが使われているかを知らない。どちらを使うかは `main.ts` で決めて渡す。

## AIアダプター

AIの呼び出しは、すべてこの共通の形を通す。ダミーAIとChromeのAIは同じ形を持つので、`main.ts` の1行で差し替えられる。

```typescript
// src/ai/adapter.ts
export type AiAvailability =
  | "available" | "downloadable" | "downloading" | "unavailable";

export type GenerateRequest = {
  system: string; // 共通ルール＋話者の設定＋今の気分
  user: string;   // 要約＋直近の会話＋「次は〇〇の番です」
};

export interface AiAdapter {
  readonly name: string;
  readonly inputLimit?: number; // 一度に渡せる量の上限（分かる場合）
  checkAvailability(): Promise<AiAvailability>;
  // 初回ダウンロードのため、必ずボタンのクリックから呼ぶ
  prepare(onProgress: (ratio: number) => void): Promise<void>;
  // 1発言ぶんの返答を少しずつ返す。signal で中断できる
  generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<string>;
  // 入力量を測る（上限チェック用）。測れないAIは用意しない
  measure?(req: GenerateRequest): Promise<number>;
}
```

### ダミーAI（dummyAdapter.ts）

- 話者ごとに用意した決まりのセリフを順番に返す
- 1文字ずつ、30〜80ミリ秒の間隔で返して、少しずつ表示される様子を再現する
- `signal` が中断されたら、すぐに止まる
- テスト用に「必ず失敗する」「空の返答を返す」設定を持つ

### ChromeのAI（chromeAdapter.ts）

- `LanguageModel.availability()` で使えるか確かめる
- `prepare()` の中で `LanguageModel.create()` を呼び、`monitor` でダウンロードの進み具合を受け取る
- 1発言ごとに、`system` を最初の指示として渡したセッションを作り、`promptStreaming(user, { signal })` で返答を受け取り、終わったらセッションを破棄する
- 毎回セッションを作ると遅い場合（Step 1で測る）は、話者ごとのセッションを1つ用意して `clone()` で使い回す形に変える

細かい関数名や、少しずつ返ってくる文字が「差分」か「それまで全部」かは、実装時に[Chromeの公式ドキュメント](https://developer.chrome.com/docs/ai/prompt-api)で確かめる。

## 会話の進行（conversation.ts / speaker.ts）

会話はいつも5つの状態のどれかにあり、画面はその状態を見てボタンの有効・無効を切り替える。

| 状態 | していること | 次の状態へ進む条件 |
| --- | --- | --- |
| preparing | AIの準備（初回ダウンロード） | 準備完了 → idle。使えない → error |
| idle | ユーザーの入力待ち。送信ボタンが有効 | 送信 → aiTalking |
| aiTalking | AさんとBさんが交互に話す。止めるボタンが有効、送信は無効 | 残りの発言数が0、または止める → summarizing |
| summarizing | 古い会話の要約を作る（必要なときだけ） | 完了または失敗 → idle |
| error | 案内を表示する | 再試行 → preparing |

### aiTalking の中の1発言の流れ

1. 次に話す人を決める（下記）
2. 前の発言の出来事から気分を更新する（気分エンジン）
3. AIへの指示を組み立てる
4. アダプターで返答を作り、少しずつ吹き出しに表示する
5. 返答を後処理して会話ログに加える
6. 残りの発言数を1減らす

残りの発言数の初期値は「往復数 × 2」。止めるボタンが押されたら `AbortController.abort()` を呼ぶ。途中まで出ていた文字は残し、末尾に「…（中断）」を付けてログに加える。

### 次に話す人の決め方（speaker.ts）

- ユーザーの発言の後の1人目：ユーザーの発言にAさんかBさんの名前が含まれていればその人。両方の名前があれば先に出てきた方。どちらもなければ、直前に話していない方
- 2人目以降：AさんとBさんが必ず交互に話す

```typescript
function pickFirstSpeaker(
  userText: string, names: Record<CharacterId, string>, lastAiSpeaker: CharacterId | null
): CharacterId
function nextSpeaker(current: CharacterId): CharacterId // A ↔ B
```

MVPでは、AIが話している間は送信できないようにする。話している途中に割り込めるのはStep 4から。

## 気分エンジン（mood.ts）

気分の計算は、すべて副作用のない関数にする。同じ入力なら必ず同じ結果になるので、テストで確かめられる。

```typescript
type MoodEvent =
  | { kind: "praised"; target: CharacterId }    // 褒められた
  | { kind: "scolded"; target: CharacterId }    // 責められた・強くツッコまれた
  | { kind: "partnerWeak"; target: CharacterId } // 相方が弱気になった
  | { kind: "calledByUser"; target: CharacterId }; // ユーザーに名前を呼ばれた

function detectEvents(msg: Message, dict: KeywordDict, names: Record<CharacterId, string>): MoodEvent[]
function applyEvent(state: CharacterState, ev: MoodEvent): CharacterState
function decay(state: CharacterState, profile: CharacterProfile): CharacterState
function updateReversal(self: CharacterState, partner: CharacterState, profile: CharacterProfile): CharacterState
```

### 出来事の向き

キーワードは発言した人ではなく、**言われた側**に効く。

| 直前の発言 | 出来事 | 効く相手 |
| --- | --- | --- |
| AかBの発言に「褒める」キーワード | praised | 発言者の相方 |
| AかBの発言に「責める」キーワード | scolded | 発言者の相方 |
| AかBの発言に「弱気」キーワード | partnerWeak | 発言者の相方 |
| ユーザーの発言にキャラの名前 | calledByUser | 名前を呼ばれたキャラ |
| ユーザーの発言に「褒める」「責める」キーワード | praised / scolded | 次に話すキャラ |

### 数値の変化

| 出来事 | 強気度 | 機嫌 |
| --- | --- | --- |
| praised | Aさん −3、Bさん +1（モード設定で決める） | +2 |
| scolded | −2 | −1 |
| partnerWeak | +2 | 0 |
| calledByUser | +1 | +1 |
| 出来事なし | 基本値へ1近づける | 基本値へ1近づける |

1回の変化は ±3 まで、値は 0〜10 に収める。

### 1発言ごとの更新の順番

1. 直前の発言から出来事を見つける
2. 出来事があったキャラに `applyEvent`、なかったキャラに `decay`
3. 両方のキャラに `updateReversal`
4. 次の話者の状態を指示に入れる。話し終わったら、その話者の `reversedTurnsLeft` を1減らす

### 逆転状態

`reversedTurnsLeft` が0のときだけ、条件を見て逆転状態に入る（2を入れる）。

- Aさん：自分の強気度が3以下（`selfAssertivenessAtMost: 3`）
- Bさん：相方の強気度が9以上（`partnerAssertivenessAtLeast: 9`）

## AIへの指示の組み立てと会話の記憶（prompt.ts / memory.ts）

### system（毎回、話す人に合わせて作る）

```text
あなたは会話劇の登場人物「{name}」を演じます。

# 共通ルール
{commonRules を1行ずつ}
- 自分のセリフだけを書く。名前や「：」を頭に付けない
- 他の人のセリフは書かない

# {name}の設定
役割：{role}
性格：{personality}
{partnerName}への態度：{attitudeToPartner}
ユーザーへの態度：{attitudeToUser}
話し方：一人称「{firstPerson}」、語尾「{endings}」、口癖「{catchphrases}」
セリフの例：
{examples を1行ずつ}
やらないこと：
{forbidden を1行ずつ}

# 今の気分
強気度 {assertiveness}/10、機嫌 {mood}/10
{逆転中なら「今は普段と違う状態：{reversal.behavior}」}
```

### user（会話の内容）

```text
# これまでの会話の要約
{summary。なければ「なし」}

# 直近の会話
ユーザー：…
{Aの名前}：…
{Bの名前}：…

# 指示
次は{name}の番です。{name}のセリフだけを書いてください。
```

### 返答の後処理

- 先頭に付いた「名前：」「名前:」を取り除く
- 3文目以降を切る（「。」「！」「？」で数える）
- 相手の名前で始まる行が出てきたら、そこから後を切る（相手のセリフまで書いてしまった場合）
- 空になったら1回だけ作り直す。それでも空なら「……」とする

### 会話の記憶

- 直近 `recentMessageLimit` 件（初期値8）はそのまま渡す
- そこからはみ出した発言は、idle に戻る前の summarizing で要約に足す。指示は「これまでの要約と、新しく加わった発言を合わせて、3行以内で要約して」
- 要約に失敗したら、前の要約をそのまま使う（会話は止めない）
- `measure` が使えるアダプターでは、渡す前に量を測る。上限の8割を超えたら、古い発言から1件ずつ外す

## モード設定ファイル（modes/chat.json）

キャラ設定、共通ルール、キーワード辞書、数値の変化量はプログラムに書き込まず、このファイルに外出しする。将来の研修版（警備1号・2号など）は、別のモードファイルを足すだけで作れるようにする。

```json
{
  "id": "chat",
  "title": "雑談",
  "commonRules": ["関西弁で話す", "1回の発言は2文以内"],
  "defaults": { "maxRounds": 1, "recentMessageLimit": 8 },
  "moodRules": {
    "maxDelta": 3,
    "praised":     { "A": { "assertiveness": -3, "mood": 2 }, "B": { "assertiveness": 1, "mood": 2 } },
    "scolded":     { "assertiveness": -2, "mood": -1 },
    "partnerWeak": { "assertiveness": 2, "mood": 0 },
    "calledByUser":{ "assertiveness": 1, "mood": 1 },
    "reversedTurns": 2
  },
  "keywords": {
    "praise": ["すごい", "さすが", "ええやん", "天才", "うまい"],
    "scold":  ["なんでやねん", "アホか", "ちゃうやろ", "ええ加減にしい"],
    "weak":   ["ごめん", "すんまよ", "もうええわ", "無理や"]
  },
  "characters": [
    { "id": "A", "name": "Aさん", "role": "ボケ", "...": "CharacterProfile の残りの項目" },
    { "id": "B", "name": "Bさん", "role": "ツッコミ", "...": "CharacterProfile の残りの項目" }
  ]
}
```

設定画面で変えたキャラ設定は localStorage に保存し、このファイルの内容より優先する。「初期値に戻す」でこのファイルの内容に戻る。

## 画面と保存

すべて縦長の1列レイアウト（最大幅 480px、パソコンでは中央寄せ）で作る。

| 画面 | 置くもの | 主な動き |
| --- | --- | --- |
| AI準備（setupScreen） | 状態の表示、「AIを準備する」ボタン、進み具合バー | 使えるなら会話画面へ自動で進む。使えないなら案内と「ダミーAIで試す」ボタン |
| 会話（chatScreen） | 上：A・Bの名前と強気度・機嫌、話し中の印。中：吹き出し。下：入力欄、送信、往復数（1・3・5・10）、止める。最下部：注意書き | 状態に合わせて送信と止めるを切り替える。新しい吹き出しが出たら一番下へスクロール |
| 設定（settingsScreen） | A・Bの5層の設定、気分の基本値、往復数の初期値、書き出し、リセット、初期値に戻す | 保存で localStorage に書く |

### localStorage に保存するもの

| キー | 中身 |
| --- | --- |
| `threeTalk.profiles.v1` | A・Bの CharacterProfile |
| `threeTalk.config.v1` | AppConfig（往復数の初期値など） |

会話ログと気分の状態は保存しない。読み書きは必ず try/catch で囲み、失敗したらモードファイルの内容で動かす。キー末尾の `v1` は、将来型を変えたときに古いデータと区別するため。

## エラー時の動き

会話中のエラーでアプリが止まらないようにし、必ずユーザーの番に戻す。

| 起きたこと | 動き |
| --- | --- |
| この端末ではAIが使えない | 理由（ブラウザ、容量、メモリ）の案内と、「ダミーAIで試す」ボタンを出す |
| ダウンロードに失敗した | 「もう一度試す」ボタンを出す |
| 返答の作成中にエラー | その発言を「（言葉に詰まった）」と表示し、残りの発言をやめてユーザーの番に戻す。エラー内容はコンソールに残す |
| 30秒たっても返答が終わらない | 自動で中断し、上と同じ扱いにする |
| 返答が空だった | 1回だけ作り直す。それでも空なら「……」 |
| 止めるボタン | 途中までの文字に「…（中断）」を付けて残し、ユーザーの番に戻す |
| 要約に失敗した | 前の要約をそのまま使う |
| localStorage が使えない | モードファイルの内容で動かし、設定画面に「保存できません」と出す |

## テスト

Vitestで、`core/` の関数と、ダミーAIを使った会話の進行を確かめる。ChromeのAIを使うテストは自動化せず、Step 5の計測で確かめる。

| ファイル | 確かめること |
| --- | --- |
| mood.test.ts | 値が0〜10に収まる、1回の変化が±3以内、出来事がないと基本値に戻る、逆転状態に入る条件と、発言2回で抜けること、出来事が相方に効くこと |
| speaker.test.ts | 名前を呼ばれた人が先に話す、名前がなければ直前に話していない方、必ず交互になる |
| prompt.test.ts | 指示に話者の設定と今の気分が入る、相方の設定は入らない、後処理で名前が取れて文が2つまでになる |
| conversation.test.ts | 往復数3でAIの発言が6回、止めるとすぐユーザーの番に戻る、エラーでもユーザーの番に戻る、上限を超えたら要約が作られる |

## 実装タスク（Step 1〜2）

上から順に進める。Step 2の前半はダミーAIだけで動かし、ChromeのAIは最後に差し替える。

### Step 1：動作確認

- [ ] Chromeのバージョンが148以降か確かめる
- [ ] コンソールで `LanguageModel.availability()` を実行する
- [ ] ボタンから `LanguageModel.create()` を呼んでダウンロードし、関西弁で1回返答させる
- [ ] 1回の返答にかかる秒数と、毎回セッションを作る場合の秒数を測る
- [ ] 一度に渡せる量の上限を確かめ、`recentMessageLimit` を決める

### Step 2：MVP

- [ ] Vite＋TypeScript＋Vitest の雛形を作る
- [ ] `types.ts` と `modes/chat.json`
- [ ] `mood.ts` とテスト
- [ ] `speaker.ts` とテスト
- [ ] `prompt.ts` とテスト
- [ ] `ai/adapter.ts` と `dummyAdapter.ts`
- [ ] `conversation.ts` とテスト（ダミーAIで）
- [ ] 会話画面（吹き出し、入力欄、往復数、止める、気分の表示）
- [ ] `memory.ts`（直近の会話と要約）
- [ ] 設定画面と `storage.ts`
- [ ] `chromeAdapter.ts` を作って差し替え、動きを確かめる
- [ ] AI準備画面（準備ボタンと進み具合）
- [ ] GitHub Pages に置いて、別のパソコンから開けるか確かめる
