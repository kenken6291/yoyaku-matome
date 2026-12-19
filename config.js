/**
 * 予約まとめ帳 - 設定ファイル
 * ここを書き換えるだけで、全ユーザーの初期値を一元管理できます。
 * （画面の ⚙️設定 で保存した値は、各ブラウザでこのファイルより優先されます）
 */
window.APP_CONFIG = {
  // ===== アプリ情報 =====
  APP_NAME: '予約まとめ帳',
  APP_VERSION: 'v1.2.0', // ← ヘッダー・フッター・ログイン画面に表示されるバージョン

  // ===== GAS WebアプリURL =====
  // 例: 'https://script.google.com/macros/s/XXXXXXXX/exec'
  GAS_URL: 'https://script.google.com/macros/s/AKfycbz6oHWHMvakZTyhbEAEQSxENb9_eIB31WPeR9ntGp3MjrRGPtB1efHicOOcM9lBgqYZ/exec',

  // ===== Gemini APIキー（第1〜第3優先）=====
  // ⚠ GitHub公開リポジトリにキーを書くと誰でも見られます。
  //    公開リポジトリでは空のままにし、画面の⚙️設定から入力するか、
  //    GASのスクリプトプロパティ（GEMINI_API_KEYS）に設定してください。
  GEMINI_API_KEYS: ['', '', ''],

  // ブラウザ側キーが全滅/未設定のとき、GAS経由（サーバー側キー）で呼び出す
  USE_GAS_GEMINI_PROXY: true,

  // ===== Geminiモデル（表示名 → 実モデルID）=====
  // モデルIDは Google AI Studio の最新一覧に合わせて書き換えてください。
  MODELS: {
    auto:     { name: '自動モード',            label: 'ユーザーのニーズに適応', id: null },
    hydrogen: { name: '4 Hydrogen',          label: '日々の暮らしをサポート', id: 'gemini-flash-lite-latest' },
    neon:     { name: '4 Neon（New）',        label: '詳細な分析',             id: 'gemini-flash-latest' },
    carbon:   { name: '4 Carbon',            label: 'コードと複雑な作業',     id: 'gemini-pro-latest' }
  },
  // 自動モード時：用途ごとに使うモデル
  AUTO_TASK_MODEL: {
    extract: 'neon',   // メール解析（精度重視）
    search: 'hydrogen',// 自然言語検索（速度重視）
    chat: 'neon',      // チャットサポート
    narrate: 'hydrogen'// 読み上げ用要約
  },
  DEFAULT_MODEL_MODE: 'auto',     // auto / hydrogen / neon / carbon
  DEFAULT_THINKING_LEVEL: 'auto', // auto / off / low / medium / high

  // ===== 音声読み上げ =====
  TTS_ENGINE: 'gemini',                    // gemini / browser
  TTS_MODEL: 'gemini-2.5-flash-preview-tts',
  TTS_VOICE: 'Kore',                       // Kore / Aoede / Puck / Charon / Leda など

  // ===== 音声入力 =====
  VOICE_LANG: 'ja-JP',
  VOICE_SILENCE_TIMEOUT_SEC: 60, // この秒数まったく声が無ければ自動終了
  VOICE_MAX_DURATION_SEC: 900,   // 1回の最大録音時間（安全装置）

  // ===== 共有 =====
  // 共有リンクのベースURL（空なら現在のページURL）
  SHARE_BASE_URL: '',

  // ===== 元メールのサービス =====
  // 新規登録時の初期値：gmail / yahoo_jp / yahoo_com / other（各自⚙️設定で変更可）
  DEFAULT_MAIL_SERVICE: 'gmail',

  // ===== アップロード =====
  MAX_UPLOAD_MB: 15
};
