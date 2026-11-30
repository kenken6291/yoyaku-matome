/**
 * 設定管理：config.js の初期値 + ブラウザ保存値（localStorage）をマージ
 */
const Settings = (() => {
  const KEY = 'ym_settings_v1';
  const C = window.APP_CONFIG;

  const defaults = () => ({
    gasUrl: C.GAS_URL || '',
    geminiKeys: [...(C.GEMINI_API_KEYS || []), '', '', ''].slice(0, 3),
    modelMode: C.DEFAULT_MODEL_MODE || 'auto',
    thinkingLevel: C.DEFAULT_THINKING_LEVEL || 'auto',
    ttsEngine: C.TTS_ENGINE || 'gemini',
    ttsModel: C.TTS_MODEL || '',
    ttsVoice: C.TTS_VOICE || 'Kore',
    silenceTimeoutSec: C.VOICE_SILENCE_TIMEOUT_SEC || 60,
    mailService: C.DEFAULT_MAIL_SERVICE || 'gmail'
  });

  let cache = null;

  function load() {
    const d = defaults();
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { saved = {}; }
    const merged = { ...d };
    Object.keys(saved).forEach(k => {
      const v = saved[k];
      if (k === 'geminiKeys' && Array.isArray(v)) {
        // ブラウザ側で空欄の場合は config.js の値を使う
        merged.geminiKeys = [0, 1, 2].map(i => (v[i] || '').trim() || d.geminiKeys[i] || '');
      } else if (v !== '' && v !== null && v !== undefined) {
        merged[k] = v;
      }
    });
    cache = merged;
    return merged;
  }

  return {
    all() { return cache || load(); },
    get(k) { return (cache || load())[k]; },
    save(obj) {
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { saved = {}; }
      const next = { ...saved, ...obj };
      localStorage.setItem(KEY, JSON.stringify(next));
      cache = null;
      return load();
    },
    reset() { localStorage.removeItem(KEY); cache = null; return load(); }
  };
})();
