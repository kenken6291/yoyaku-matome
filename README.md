# 📮 予約まとめ帳（yoyaku-matome）v1.1.0

予約確認メールや各種予約情報を一か所にまとめ、「どの予約のメールがどこにあるか分からない」を解決するWebアプリです。
GitHub Pages（フロントエンド）＋ Google Apps Script（API）＋ スプレッドシート（DB）＋ Google Drive（ファイル保管）＋ Gemini API（AI）で動きます。

---

## 1. システム全体構成図

```mermaid
flowchart LR
  subgraph Browser["📱 ブラウザ（GitHub Pages）"]
    UI["index.html / css / js<br>config.js（URL・バージョン・キー初期値）"]
    VOICE["🎤 Web Speech API<br>連続音声入力（無音許容）"]
    TTSB["🔊 Web Speech 合成<br>（TTSフォールバック）"]
  end

  subgraph Google["☁️ Google"]
    GAS["Google Apps Script<br>Code.gs（Webアプリ API）"]
    SS[("スプレッドシート<br>Users / Reservations / Logs")]
    DRV[("Google Drive<br>会員別フォルダ")]
    GM["Gmail（任意）<br>転送メール自動取込"]
    MAPS["Maps Geocoder"]
  end

  GEM["✨ Gemini API<br>抽出・検索・チャット・TTS"]
  EARTH["🌍 Google Earth / Earth Studio<br>Googleマップ"]
  LINE["💚 LINE 共有"]

  UI -- "POST text/plain (JSON)" --> GAS
  GAS --> SS
  GAS --> DRV
  GAS --> MAPS
  GM -- "10分トリガー" --> GAS
  UI -- "キー1→2→3 自動切替" --> GEM
  GAS -- "サーバー側キー（プロキシ）" --> GEM
  UI -- "座標・KML・動画埋め込み" --> EARTH
  UI -- "line.me/R/share?text=" --> LINE
```

### データの流れ
1. ブラウザ → GAS へは `Content-Type: text/plain` で POST（CORSプリフライト回避）。
2. 認証はセッショントークン（CacheService・6時間スライディング延長）。
3. Gemini は **ブラウザの第1→第2→第3キー** の順に試行し、全滅または未設定なら **GAS経由（スクリプトプロパティのキー）** で実行。
4. 添付ファイルは Drive の会員別フォルダに **非公開のまま** 保存し、閲覧時は GAS が権限を確認してから返します（Driveの共有リンクは作りません）。

---

## 2. フォルダ構成（GitHubリポジトリ）

```
yoyaku-matome/
├── index.html          … 画面（認証・一覧・登録・詳細・公開管理・AI相談・設定・ガイド）
├── config.js           … ★ 設定ファイル（GAS URL・バージョン・APIキー初期値・モデルID）
├── css/
│   └── style.css       … スタイル（スマホ優先レスポンシブ）
├── js/
│   ├── settings.js     … config.js と画面設定（localStorage）のマージ
│   ├── api.js          … GAS通信・トークン管理
│   ├── gemini.js       … Gemini（キー自動切替・モデル/思考レベル・抽出・検索・チャット・TTS）／読み上げ
│   ├── voice.js        … 連続音声入力（間が空いても止まらない）
│   ├── earth.js        … Google Earth / Earth Studio(KML) / マップ・ルート
│   └── app.js          … 画面制御・各機能
├── gas/
│   ├── Code.gs         … GASバックエンド一式（GitHub Pagesには不要。管理用に同梱）
│   └── appsscript.json … GASマニフェスト
└── README.md           … この手順書
```

---

## 3. セットアップ手順

### STEP 1　GAS プロジェクトを作る
1. [script.google.com](https://script.google.com/) →「新しいプロジェクト」。名前を「予約まとめ帳API」などに変更。
2. 既定の `コード.gs` の中身を全部消し、`gas/Code.gs` を丸ごと貼り付けて保存。
3. 左の ⚙️「プロジェクトの設定」→「『appsscript.json』マニフェスト ファイルをエディタで表示する」にチェック → エディタに出てきた `appsscript.json` を `gas/appsscript.json` の内容に置き換えて保存。

### STEP 2　初期化（スプレッドシート・Driveフォルダの自動作成）
1. エディタ上部の関数選択で **`setup`** を選び「実行」。
2. 権限の確認 →「詳細」→「（安全ではないページ）に移動」→「許可」。
3. 実行ログに **スプレッドシートURL** と **DriveフォルダURL** が表示されれば完了です。
   - スプレッドシートには `Users` / `Reservations` / `Logs` シートが自動で作られます。
   - Driveには「予約まとめ帳_添付ファイル」フォルダが作られ、会員ごとのサブフォルダに保存されます。

> **既存のフォルダを使いたい場合（DriveフォルダIDの設定）**
> フォルダを開いたURL `https://drive.google.com/drive/folders/【ここがID】` の ID を、
> ⚙️プロジェクトの設定 →「スクリプト プロパティ」に `DRIVE_FOLDER_ID` として追加してから `setup` を実行します。
> 既存スプレッドシートを使う場合は同様に `SPREADSHEET_ID` を設定します。

### STEP 3　スクリプトプロパティ（任意）

| プロパティ | 内容 | 例 |
|---|---|---|
| `GEMINI_API_KEYS` | サーバー側Geminiキー（カンマ区切り＝第1,第2,第3優先）。**設定すると家族はキー入力不要** | `AIza...1,AIza...2,AIza...3` |
| `APP_URL` | 仮パスワードメールに載せるアプリURL | `https://kenken6291.github.io/yoyaku-matome/` |
| `SHOW_TEMP_PASSWORD_ON_SCREEN` | `true` で登録時に仮パスワードを画面にも表示（メールが届かない環境向け） | `true` |
| `IMPORT_ADDRESS` | メール転送取込用アドレス（後述） | `yourname+yoyaku@gmail.com` |
| `IMPORT_MODEL` | 取込時のモデルID | `gemini-flash-latest` |
| `DRIVE_FOLDER_ID` / `SPREADSHEET_ID` | 既存のフォルダ/シートを使う場合 | |
| `PEPPER` | 自動生成。**変更・削除すると全員ログインできなくなります** | |

### STEP 4　Webアプリとしてデプロイ
1. 右上「デプロイ」→「新しいデプロイ」→ 種類の選択（⚙️）で **ウェブアプリ**。
2. 次のユーザーとして実行：**自分**　／　アクセスできるユーザー：**全員**
3. 「デプロイ」→ 表示された **ウェブアプリURL（…/exec）** をコピー。

> ⚠ **コードを修正したら必ず新バージョンで再デプロイ**
> 「デプロイ」→「デプロイを管理」→ 鉛筆アイコン → バージョン「**新バージョン**」→「デプロイ」。
> （保存だけでは反映されません。この手順ならURLは変わりません）

### STEP 5　Gemini APIキーの取得・設定
1. [Google AI Studio](https://aistudio.google.com/apikey) で「APIキーを作成」。
2. 設定方法は3通り（上から優先）：
   - **画面の ⚙️設定** の第1〜第3優先欄（そのブラウザだけに保存）
   - **config.js** の `GEMINI_API_KEYS`（⚠ 公開リポジトリでは書かないこと）
   - **GASのスクリプトプロパティ** `GEMINI_API_KEYS`（おすすめ：キーが外部に出ず、家族は設定不要）
3. クォータ超過（429）・無効キー（400/401/403）・一時障害（5xx）が出ると、自動で次の優先キーへ切り替わります。

### STEP 6　GitHub Pages で公開
1. GitHub で新規リポジトリ `yoyaku-matome` を作成（Public）。
2. `index.html` `config.js` `css/` `js/`（`gas/` と README も可）をアップロード。
3. `config.js` の `GAS_URL` に STEP 4 のURLを貼る（または公開後に画面の⚙️設定で入力）。
4. リポジトリの **Settings → Pages** → Source「Deploy from a branch」→ Branch `main` / `/(root)` → Save。
5. 数分後 `https://kenken6291.github.io/yoyaku-matome/` で公開されます。

### STEP 7　動作確認
1. ⚙️設定 →「接続テスト」で `✅ 接続OK` を確認。
2. 新規会員登録 → メールの仮パスワードでログイン → パスワード変更画面になることを確認。
3. 「➕登録」で確認メールを貼り付け →「AIで解析」→ 保存 → 一覧に「🔒非公開」で表示。
4. 別アカウントを登録し、公開範囲で指定 → 相手側の一覧に「📨〇〇さんから共有」と出ることを確認。

---

## 4. 機能と設定のポイント

### バージョン表記
`config.js` の `APP_VERSION` を変えるとヘッダー・フッターに反映。GAS側は `Code.gs` 冒頭の `APP_VERSION`（接続テストで表示）。

### AIモード（モデル）と思考レベル
`config.js` の `MODELS` で表示名と実モデルIDを対応付けています。**モデルIDは Google AI Studio の最新一覧に合わせて書き換えてください**（既定は自動で最新版を指す `-latest` 系のIDです）。

| 画面表示 | 既定モデルID |
|---|---|
| 自動モード | 用途別に自動選択（`AUTO_TASK_MODEL`） |
| 日々の暮らしをサポート（4 Hydrogen） | `gemini-flash-lite-latest` |
| 詳細な分析（New）（4 Neon） | `gemini-flash-latest` |
| コードと複雑な作業（4 Carbon） | `gemini-pro-latest` |

思考レベル（自動／最小／低／中／高）は、2.5系なら `thinkingBudget`、それ以降は `thinkingLevel` に変換して送信。モデルが非対応で400エラーになった場合は、思考設定を外して自動再送します。

### 音声入力（無音区間許容）
`continuous` 認識＋**ブラウザが勝手に終了しても自動再開**して結果を結合し続けます。終了は「⏹ボタン」または「無音が既定60秒続いたとき」（⚙️で変更）と、安全装置の最大15分。

### 音声読み上げ（メタ発言なし）
- 「🔊読み上げ」は **AIを使わず定型文で生成**（前置きが入る余地なし）。
- 「AIで要約して読み上げ」は、原稿生成時に前置き禁止を厳命 → さらに `Narration.sanitize()` で「〜を読み上げます」「以下は〜」等を除去。
- TTSへは **本文テキストだけ** を送信（指示文を混ぜると読まれてしまうため）。Gemini TTS失敗時はブラウザ音声に自動切替。

### Google Earth Studio 連携
- 住所から座標を自動取得（GAS組込のMapsサービス、APIキー不要）。
- 「🌍 Google Earthで3D表示」…空撮風の傾斜視点で Google Earth を起動。
- 「⬇ Earth Studio用KML」… Earth Studio の新規プロジェクトで **Import** すると目的地にピンが立ち、カメラワークを付けて空撮動画を作れます。
- レンダリング動画（Drive／YouTube）のリンクを登録すると詳細画面で再生。Driveの場合は動画ファイルを「リンクを知っている全員」に共有してください。`.esp` プロジェクトのDriveリンクも保存可能。

### 元メールの所在（Gmail / Yahoo!メール / その他）
- 予約ごとに「元メールのサービス」（Gmail／Yahoo!メール（Yahoo! JAPAN）／Yahoo Mail（海外版）／その他）と「メール検索語」「元メールのURL」を保存できます。
- **Gmail**：検索結果画面がそのまま開きます。
- **Yahoo!メール（Yahoo! JAPAN）**：外部から検索結果を直接開く方法が公開されていないため、**検索語を自動コピーしてYahoo!メールを開きます**（検索欄に貼り付け）。
- **Yahoo Mail（海外版）**：検索結果画面を直接開きます。
- **元メールのURL**：ブラウザで該当メールを開いた時のURLを貼っておくと、どのサービスでも1タップで直接開けます。
- ⚙️設定の「いつも使うメール」で新規登録時の初期値を各自変更できます（`config.js` の `DEFAULT_MAIL_SERVICE` が全体の初期値）。

### 共有・公開範囲
- 新規登録は常に **非公開**。公開は「指定した会員」だけ（複数選択可）。
- 権限チェックはすべてGAS側で実施。共有相手の一覧は登録者にしか返しません。
- LINE共有は `https://line.me/R/share?text=` に概要＋専用URL（`?r=予約ID`）を渡します。リンクを開いた人は **ログインして公開対象である場合のみ** 閲覧できます。

### （任意）メール転送で自動取り込み
1. GASを所有するGmailのエイリアス（例 `yourname+yoyaku@gmail.com`）を `IMPORT_ADDRESS` に設定。
2. サーバー側Geminiキー（`GEMINI_API_KEYS`）を設定。
3. エディタで **`setupImportTrigger`** を一度実行（10分ごとに取込、Gmail権限の承認あり）。
4. 会員が **登録メールアドレス、または⚙️設定で登録した「転送元メールアドレス」（Yahoo!メール等・3件まで）から** そのアドレスへ確認メールを転送すると、本文をDriveに保存しAIで解析して「非公開」で自動登録。未登録アドレスからのメールは `予約取込_未登録` ラベルが付きます。
   差出人のドメインから元メールのサービス（Gmail／Yahoo!メール等）も自動設定されます。
   ※ 差出人アドレスで本人を判定する簡易方式です。転送元アドレスは他の会員と重複登録できません。

> **v1.1.0 へ更新する場合**：Code.gs を差し替えて新バージョンで再デプロイするだけで、シートに `mailService` `mailUrl` `altEmails` 列が自動追加されます。

---

## 5. セキュリティについて
- パスワードは SHA-256（ソルト＋ペッパー、500回ストレッチ）で保存。平文は保存しません。
- 5回連続失敗で15分ロック。パスワード再発行は「登録済みか」を答えない応答で、3分以内の連打は無視。
- 再発行しても **現在のパスワードは仮パスワードで変更するまで有効**（第三者のいたずら再発行でログイン不能にならない）。
- スプレッドシートへの書き込みは数式インジェクション対策済み。
- ブラウザに保存したAPIキーはその端末の localStorage に残ります。共用PCでは⚙️設定の「初期値に戻す」で消去してください。

## 6. よくあるトラブル
| 症状 | 対処 |
|---|---|
| 「サーバーに接続できません」 | デプロイのアクセス権が「全員」か、URLが `/exec` で終わるか確認 |
| 修正が反映されない | GASは **新バージョンで再デプロイ**、GitHub Pagesはブラウザのキャッシュ削除（スマホは再読込） |
| 仮パスワードメールが届かない | 迷惑メールフォルダ確認。届かない環境は `SHOW_TEMP_PASSWORD_ON_SCREEN=true` |
| AIが「キーが設定されていません」 | ⚙️設定かスクリプトプロパティ `GEMINI_API_KEYS` を設定 |
| モデルが見つからない（404） | `config.js` の `MODELS` / `TTS_MODEL` を AI Studio の最新IDに更新 |
| 音声入力が途中で止まる | Chrome/Edge/Safari最新版を使用。マイク許可を確認。無音秒数を⚙️で延長 |
