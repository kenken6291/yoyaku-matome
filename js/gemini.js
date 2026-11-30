/**
 * Gemini API 連携
 *  - APIキー 第1→第2→第3 自動フォールバック（クォータ超過・無効キー・レート制限・一時障害）
 *  - 全滅/未設定時は GAS プロキシ（サーバー側キー）へフォールバック
 *  - モデル（自動/4 Hydrogen/4 Neon/4 Carbon）と思考レベルの切替
 *  - 予約情報抽出・自然言語検索・チャット・読み上げ用ナレーション・TTS
 */
const Gemini = (() => {
  const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const C = window.APP_CONFIG;

  function keys() { return (Settings.get('geminiKeys') || []).map(k => (k || '').trim()).filter(Boolean); }

  function modelFor(task) {
    const mode = Settings.get('modelMode') || 'auto';
    const M = C.MODELS;
    if (mode === 'auto' || !M[mode] || !M[mode].id) {
      const k = (C.AUTO_TASK_MODEL || {})[task] || 'hydrogen';
      return { id: M[k].id, key: k };
    }
    return { id: M[mode].id, key: mode };
  }

  /** 思考レベル → generationConfig.thinkingConfig */
  function thinkingConfig(modelId, modelKey, task) {
    let level = Settings.get('thinkingLevel') || 'auto';
    if (level === 'auto') {
      // 自動：軽い用途は低、Carbonは高
      level = modelKey === 'carbon' ? 'high' : (task === 'chat' || task === 'extract') ? 'medium' : 'low';
    }
    const is25 = /2\.5/.test(modelId);
    const isPro = /pro/.test(modelId);
    if (is25) {
      const budget = { off: isPro ? 128 : 0, low: 1024, medium: 4096, high: 16384 }[level];
      return budget === undefined ? null : { thinkingBudget: budget };
    }
    // Gemini 3 系以降：thinkingLevel（未対応モデルは400→自動で外して再送）
    if (level === 'low' || level === 'off') return { thinkingLevel: 'low' };
    if (level === 'high') return { thinkingLevel: 'high' };
    return null; // medium はモデル既定（動的思考）
  }

  async function fetchOnce(model, body, key) {
    const res = await fetch(`${BASE}${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (j.error && j.error.message) || res.statusText || 'unknown';
      const err = new Error(`Gemini ${res.status}: ${msg}`);
      err.status = res.status;
      err.keyProblem = /api key|api_key|permission|quota|billing|exhausted|expired/i.test(msg);
      err.retryable = [401, 403, 429, 500, 502, 503, 504].includes(res.status) || (res.status === 400 && err.keyProblem);
      throw err;
    }
    return j;
  }

  /** キーフォールバック付きリクエスト */
  async function request(model, body) {
    const ks = keys();
    let lastErr = null;
    for (let i = 0; i < ks.length; i++) {
      try {
        return await fetchOnce(model, body, ks[i]);
      } catch (e) {
        lastErr = e;
        // 思考設定非対応の400 → 同じキーで thinkingConfig を外して再送
        if (e.status === 400 && !e.keyProblem && body.generationConfig && body.generationConfig.thinkingConfig) {
          const b2 = JSON.parse(JSON.stringify(body));
          delete b2.generationConfig.thinkingConfig;
          try { return await fetchOnce(model, b2, ks[i]); } catch (e2) { lastErr = e2; if (!e2.retryable) throw e2; }
        } else if (!e.retryable) {
          throw e;
        }
        console.warn(`[Gemini] 第${i + 1}優先キーで失敗 → 次のキーへ切替`, e.message);
      }
    }
    // GAS プロキシ（サーバー側キー）
    if (C.USE_GAS_GEMINI_PROXY && Api.url() && Auth.token()) {
      try {
        const r = await Api.call('geminiProxy', { model, body });
        return r.data;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Gemini APIキーが設定されていません（⚙️設定 または GASのスクリプトプロパティ）');
  }

  async function generate(task, body) {
    const m = modelFor(task);
    const b = JSON.parse(JSON.stringify(body));
    const tc = thinkingConfig(m.id, m.key, task);
    if (tc) b.generationConfig = { ...(b.generationConfig || {}), thinkingConfig: tc };
    return request(m.id, b);
  }

  function textOf(j) {
    const parts = (((j || {}).candidates || [])[0] || {}).content?.parts || [];
    return parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
  }

  function parseJson(t) {
    const s = String(t || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    try { return JSON.parse(s); } catch (e) {
      const m = s.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      throw new Error('AIの応答を解析できませんでした');
    }
  }

  function today() {
    const d = new Date();
    const w = '日月火水木金土'[d.getDay()];
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}（${w}）`;
  }

  const EXTRACT_PROMPT = `あなたは予約確認メールから情報を抽出するアシスタントです。
次のJSONだけを出力してください（説明文・前置きは禁止）。不明な項目は空文字 "" または null。
{
 "title": "予約の短いタイトル（例：〇〇ホテル 宿泊、△△レストラン ディナー）",
 "category": "宿泊|飲食|交通|イベント|観光|医療|美容|買い物|その他 のいずれか",
 "startAt": "開始日時 YYYY-MM-DDTHH:mm（時刻不明なら T00:00）",
 "endAt": "終了日時 YYYY-MM-DDTHH:mm または空",
 "place": "施設名・店舗名・会場名",
 "address": "住所（分かる範囲で）",
 "reservationNo": "予約番号・確認番号",
 "amount": 金額の数値（円なら整数）または null,
 "currency": "JPY など",
 "cancelDeadline": "無料キャンセル期限 YYYY-MM-DDTHH:mm または空",
 "provider": "予約サイト・提供元（例：楽天トラベル、じゃらん、食べログ）",
 "contact": "問い合わせ電話番号など",
 "gmailQuery": "メールソフトで元メールを探すための検索語（予約番号、または件名の特徴的な語。演算子は使わず語句のみ）",
 "mailService": "本文・ヘッダーから受信メールサービスが判別できれば gmail|yahoo_jp|yahoo_com|other、不明なら空",
 "memo": "注意事項・持ち物・チェックイン時刻などの要点（100字以内）"
}
年が書かれていない日付は、今日（${'{TODAY}'}）以降で最も近い日付と解釈してください。`;

  return {
    modelFor, textOf, today,

    /** 予約情報抽出（テキスト＋画像/PDF） */
    async extract(text, file) {
      const parts = [{ text: EXTRACT_PROMPT.replace('{TODAY}', today()) }];
      if (file && file.base64 && /^(image\/|application\/pdf)/.test(file.mimeType)) {
        parts.push({ inline_data: { mime_type: file.mimeType, data: file.base64 } });
      }
      if (text) parts.push({ text: '--- メール本文 ---\n' + text.slice(0, 30000) });
      const j = await generate('extract', {
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
      });
      return parseJson(textOf(j));
    },

    /** 自然言語検索 */
    async search(query, items) {
      const compact = items.map(r => ({
        id: r.id, title: r.title, category: r.category, startAt: r.startAt, endAt: r.endAt,
        place: r.place, address: r.address, reservationNo: r.reservationNo, amount: r.amount,
        cancelDeadline: r.cancelDeadline, provider: r.provider, memo: (r.memo || '').slice(0, 120),
        owner: r.isOwner ? '自分' : r.ownerNickname
      }));
      const j = await generate('search', {
        systemInstruction: { parts: [{ text: `今日は${today()}。ユーザーの予約一覧から質問に合う予約を探します。JSONのみ出力：{"ids":["該当ID",...],"answer":"日本語で簡潔な回答（2文以内）"}。該当なしは ids を空配列に。` }] },
        contents: [{ role: 'user', parts: [{ text: `予約一覧:${JSON.stringify(compact)}\n\n質問:${query}` }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
      });
      const r = parseJson(textOf(j));
      return { ids: Array.isArray(r.ids) ? r.ids : [], answer: r.answer || '' };
    },

    /** チャットサポート */
    async chat(history, items) {
      const compact = items.slice(0, 200).map(r => ({
        id: r.id, title: r.title, startAt: r.startAt, place: r.place, address: r.address,
        reservationNo: r.reservationNo, amount: r.amount, cancelDeadline: r.cancelDeadline,
        provider: r.provider, contact: r.contact, memo: (r.memo || '').slice(0, 150)
      }));
      const sys = `あなたは「${C.APP_NAME}」のサポートAIです。今日は${today()}。
ユーザーの予約データ（JSON）を参照して、予定確認・準備物・移動・キャンセル期限などの相談に日本語で簡潔に答えます。
アプリの使い方の質問にも答えます（メールを貼り付けて「AIで解析」、⚙️設定でAPIキー、👥公開管理で家族へ共有、🎤音声入力は停止ボタンを押すまで聞き取り続ける 等）。
予約の変更・キャンセル手続きは代行できないため、提供元へ連絡するよう案内してください。データに無いことは推測で断定しないこと。
予約データ:${JSON.stringify(compact)}`;
      const contents = history.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
      const j = await generate('chat', { systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { temperature: 0.5 } });
      return textOf(j);
    },

    /** 読み上げ用ナレーション本文（メタ発言なし） */
    async narrate(items, purpose) {
      const sys = `あなたはナレーション原稿だけを書くライターです。
厳守事項：
・出力は読み上げる本文そのものだけ。前置き・後書き・挨拶の定型句は禁止。
・「〜を読み上げます」「以下は」「ナレーション：」「原稿」等のメタ表現は絶対に書かない。
・記号（*、#、-、括弧書きの注釈）、URL、絵文字は使わない。
・日時は「12月5日 金曜日 午後3時」のように耳で分かる表現にする。
・自然な話し言葉で、全体で400字以内。`;
      const compact = items.map(r => ({ title: r.title, startAt: r.startAt, endAt: r.endAt, place: r.place, reservationNo: r.reservationNo, amount: r.amount, cancelDeadline: r.cancelDeadline, memo: r.memo }));
      const j = await generate('narrate', {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: `今日は${today()}。目的：${purpose}\nデータ:${JSON.stringify(compact)}` }] }],
        generationConfig: { temperature: 0.4 }
      });
      return Narration.sanitize(textOf(j));
    },

    /** Gemini TTS → WAV Blob */
    async tts(text) {
      const model = Settings.get('ttsModel') || C.TTS_MODEL;
      const body = {
        contents: [{ role: 'user', parts: [{ text }] }], // 本文のみ送る（指示文を混ぜない＝前置き発話を防止）
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: Settings.get('ttsVoice') || C.TTS_VOICE || 'Kore' } } }
        }
      };
      const j = await request(model, body);
      const part = ((((j.candidates || [])[0] || {}).content || {}).parts || []).find(p => p.inlineData || p.inline_data);
      if (!part) throw new Error('音声データを取得できませんでした');
      const inl = part.inlineData || part.inline_data;
      const mime = inl.mimeType || inl.mime_type || '';
      const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
      if (/wav|mpeg|mp3|ogg/.test(mime)) return b64ToBlob(inl.data, mime);
      return pcmToWav(inl.data, rate);
    }
  };

  function b64ToBlob(b64, mime) {
    const bin = atob(b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  function pcmToWav(b64, sampleRate) {
    const bin = atob(b64); const len = bin.length;
    const buf = new ArrayBuffer(44 + len); const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + len, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len, true);
    const u8 = new Uint8Array(buf, 44);
    for (let i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: 'audio/wav' });
  }
})();

/**
 * 読み上げテキスト生成・サニタイズ（メタ発言を除去）
 */
const Narration = {
  META_PATTERNS: [
    /^(はい|では|それでは|了解しました|かしこまりました)[、。,!！\s]*/,
    /^[^。\n]{0,40}(読み上げ|お読み|ナレーション|原稿|朗読)[^。\n]{0,20}[。：:\n]\s*/,
    /^(以下|次)(は|の|が)[^。\n]{0,40}[。：:\n]\s*/,
    /^(ナレーション|本文|原稿|テキスト)\s*[：:]\s*/
  ],
  sanitize(t) {
    let s = String(t || '').trim();
    s = s.replace(/[*#_`>|]/g, '').replace(/https?:\/\/\S+/g, '').replace(/^\s*[-・]\s*/gm, '');
    let prev;
    do {
      prev = s;
      this.META_PATTERNS.forEach(p => { s = s.replace(p, '').trim(); });
      s = s.replace(/^[「『"]([\s\S]*)[」』"]$/, '$1').trim();
    } while (s !== prev);
    s = s.replace(/(以上(です|となります)?。?)$/, '').trim();
    return s.replace(/\n{2,}/g, '\n');
  },
  jpDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    const w = '日月火水木金土'[d.getDay()];
    const h = d.getHours(), m = d.getMinutes();
    const time = (h === 0 && m === 0) ? '' : ` ${h < 12 ? '午前' : '午後'}${h % 12 === 0 ? 12 : h % 12}時${m ? m + '分' : ''}`;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${w}曜日${time}`;
  },
  /** AIを使わない確定的なナレーション（メタ発言が入りようがない） */
  forItem(r) {
    const a = [];
    a.push(`${this.jpDate(r.startAt)}、${r.title || '予約'}。`);
    if (r.place) a.push(`場所は${r.place}。`);
    if (r.reservationNo) a.push(`予約番号は${String(r.reservationNo).split('').join(' ')}。`);
    if (r.amount) a.push(`金額は${Number(r.amount).toLocaleString('ja-JP')}円。`);
    if (r.cancelDeadline) a.push(`無料キャンセルの期限は${this.jpDate(r.cancelDeadline)}です。`);
    if (r.memo) a.push(r.memo);
    return this.sanitize(a.join(''));
  },
  forDay(items, label) {
    if (!items.length) return `${label}の予約はありません。`;
    const a = [`${label}の予約は${items.length}件です。`];
    items.forEach((r, i) => {
      const d = new Date(r.startAt);
      const h = d.getHours(), m = d.getMinutes();
      const t = (h || m) ? `${h < 12 ? '午前' : '午後'}${h % 12 === 0 ? 12 : h % 12}時${m ? m + '分' : ''}、` : '';
      a.push(`${i + 1}件目、${t}${r.title || '予約'}${r.place ? '。場所は' + r.place : ''}。`);
    });
    return this.sanitize(a.join(''));
  }
};

/**
 * 読み上げ再生（Gemini TTS → 失敗時 Web Speech API）
 */
const Tts = (() => {
  let audio = null;
  let onState = () => {};
  function stop() {
    if (audio) { audio.pause(); audio = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    onState(false);
  }
  function browserSpeak(text) {
    return new Promise((resolve, reject) => {
      if (!('speechSynthesis' in window)) return reject(new Error('このブラウザは音声合成に対応していません'));
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP'; u.rate = 1.0;
      const ja = speechSynthesis.getVoices().find(v => /ja/i.test(v.lang));
      if (ja) u.voice = ja;
      u.onend = () => { onState(false); resolve(); };
      u.onerror = () => { onState(false); resolve(); };
      onState(true);
      speechSynthesis.speak(u);
    });
  }
  return {
    setListener(fn) { onState = fn; },
    stop,
    async speak(text) {
      stop();
      const clean = Narration.sanitize(text);
      if (!clean) return;
      if (Settings.get('ttsEngine') === 'gemini') {
        try {
          onState(true, 'loading');
          const blob = await Gemini.tts(clean);
          const url = URL.createObjectURL(blob);
          audio = new Audio(url);
          audio.onended = () => { URL.revokeObjectURL(url); onState(false); audio = null; };
          onState(true);
          await audio.play();
          return;
        } catch (e) {
          console.warn('[TTS] Gemini TTS失敗 → ブラウザ音声へフォールバック', e);
        }
      }
      return browserSpeak(clean);
    }
  };
})();
