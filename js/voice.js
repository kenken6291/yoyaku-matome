/**
 * 連続音声入力（無音区間許容）
 *  - 話の途中で間（ポーズ）が空いても終了しない
 *  - ブラウザが勝手に認識を終了しても自動で再開し、結果を結合し続ける
 *  - 終了条件：停止ボタン / 長時間の無音（設定秒数）/ 最大録音時間
 */
const Voice = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let active = null; // 現在動作中のセッション

  class Session {
    constructor({ onText, onEnd, onStatus }) {
      this.onText = onText || (() => {});
      this.onEnd = onEnd || (() => {});
      this.onStatus = onStatus || (() => {});
      this.finalText = '';
      this.wantStop = false;
      this.ended = false;
    }
    start() {
      this.startedAt = Date.now();
      this.lastHeard = Date.now();
      this.silenceMs = (Number(Settings.get('silenceTimeoutSec')) || 60) * 1000;
      this.maxMs = (window.APP_CONFIG.VOICE_MAX_DURATION_SEC || 900) * 1000;
      this._spawn();
      this.timer = setInterval(() => {
        const now = Date.now();
        const silentFor = now - this.lastHeard;
        const remain = Math.max(0, Math.ceil((this.silenceMs - silentFor) / 1000));
        this.onStatus({ silentSec: Math.floor(silentFor / 1000), remainSec: remain });
        if (silentFor > this.silenceMs || now - this.startedAt > this.maxMs) this.stop();
      }, 1000);
    }
    _spawn() {
      const rec = new SR();
      rec.lang = window.APP_CONFIG.VOICE_LANG || 'ja-JP';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) this.finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        this.lastHeard = Date.now();
        this.onText(this.finalText, interim);
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') {
          this.wantStop = true;
          App.toast('マイクが使えません。ブラウザのマイク許可を確認してください。', 'error');
        }
        // no-speech / aborted / network は onend で自動再開
      };
      rec.onend = () => {
        if (this.wantStop) return this._finish();
        // 無音で切れても継続：少し待って再開
        setTimeout(() => {
          if (this.wantStop) return this._finish();
          try { this._spawn(); } catch (err) { this._finish(); }
        }, 250);
      };
      this.rec = rec;
      try { rec.start(); } catch (err) { /* 二重start対策 */ }
    }
    stop() {
      this.wantStop = true;
      clearInterval(this.timer);
      try { this.rec && this.rec.stop(); } catch (e) { this._finish(); }
      setTimeout(() => this._finish(), 1500); // onendが来ない環境の保険
    }
    _finish() {
      if (this.ended) return;
      this.ended = true;
      clearInterval(this.timer);
      if (active === this) active = null;
      this.onEnd(this.finalText);
    }
  }

  return {
    supported: !!SR,
    isActive() { return !!active; },
    stopAll() { if (active) active.stop(); },

    /**
     * ボタンと入力欄を結びつける
     * @param {HTMLElement} btn  🎤ボタン
     * @param {HTMLInputElement|HTMLTextAreaElement} target 入力欄
     * @param {Function} [after] 終了後コールバック(text)
     */
    bind(btn, target, after) {
      if (!btn || !target) return;
      btn.addEventListener('click', () => {
        if (!SR) { App.toast('このブラウザは音声入力に対応していません（Chrome / Edge / Safari推奨）', 'error'); return; }
        if (active && active.btn === btn) { active.stop(); return; }
        if (active) active.stop();
        const base = target.value;
        const sep = base && !/[\s。、\n]$/.test(base) ? ' ' : '';
        const label = btn.innerHTML;
        const s = new Session({
          onText: (fin, interim) => {
            target.value = base + sep + fin + interim;
            target.dispatchEvent(new Event('input'));
            if (target.scrollHeight) target.scrollTop = target.scrollHeight;
          },
          onStatus: ({ silentSec, remainSec }) => {
            btn.title = silentSec > 5 ? `無音 ${silentSec}秒（あと${remainSec}秒で自動停止）` : '聞き取り中…タップで停止';
          },
          onEnd: (fin) => {
            target.value = base + (fin ? sep + fin : '');
            target.dispatchEvent(new Event('input'));
            btn.classList.remove('recording');
            btn.innerHTML = label;
            btn.title = '音声入力';
            if (after) after(fin);
          }
        });
        s.btn = btn;
        active = s;
        btn.classList.add('recording');
        btn.innerHTML = '⏹';
        s.start();
        App.toast('🎤 聞き取り中…話し終えたら⏹を押してください（間が空いても続きます）');
      });
    }
  };
})();
