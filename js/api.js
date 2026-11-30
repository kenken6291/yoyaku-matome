/**
 * GAS API 通信 + 認証トークン管理
 * CORSプリフライト回避のため Content-Type: text/plain で POST
 */
const Auth = {
  token() { return localStorage.getItem('ym_token') || ''; },
  user() { try { return JSON.parse(localStorage.getItem('ym_user') || 'null'); } catch (e) { return null; } },
  set(token, user) {
    if (token) localStorage.setItem('ym_token', token);
    if (user) localStorage.setItem('ym_user', JSON.stringify(user));
  },
  clear() { localStorage.removeItem('ym_token'); localStorage.removeItem('ym_user'); }
};

const Api = {
  onAuthError: null, // app.js から設定

  url() { return (Settings.get('gasUrl') || '').trim(); },

  async call(action, data = {}, { timeoutMs = 90000 } = {}) {
    const url = this.url();
    if (!url) {
      const e = new Error('GASのWebアプリURLが未設定です。⚙️設定から入力してください。');
      e.code = 'NO_URL';
      throw e;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res, json;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: Auth.token(), ...data }),
        redirect: 'follow',
        signal: ctrl.signal
      });
      json = await res.json();
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('通信がタイムアウトしました。');
      throw new Error('サーバーに接続できません（GAS URL・デプロイ設定を確認してください）');
    } finally {
      clearTimeout(timer);
    }
    if (!json || !json.ok) {
      const e = new Error((json && json.error) || 'サーバーエラーが発生しました');
      e.code = json && json.code;
      if ((e.code === 'AUTH' || e.code === 'MUST_CHANGE') && typeof this.onAuthError === 'function') {
        this.onAuthError(e.code);
      }
      throw e;
    }
    return json;
  }
};
