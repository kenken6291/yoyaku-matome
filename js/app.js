/**
 * 予約まとめ帳 - メインアプリ
 */
const App = (() => {
  const C = window.APP_CONFIG;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const State = {
    user: null,
    items: [],
    members: [],
    filter: 'upcoming',
    aiIds: null,
    editingId: null,
    pendingFile: null,
    shareTargetId: null,
    chat: [],
    serverConfig: {},
    openAfterLogin: null
  };

  const AUTH_VIEWS = ['login', 'register', 'forgot', 'change-pw'];

  // ============================================================
  // 共通UI
  // ============================================================
  function show(view) {
    $$('.view').forEach(v => v.classList.add('hidden'));
    const el = $('#view-' + view);
    if (el) el.classList.remove('hidden');
    const isAuth = AUTH_VIEWS.includes(view);
    $('#mainNav').classList.toggle('hidden', isAuth);
    $('#btnLogout').classList.toggle('hidden', isAuth);
    $('#btnChangePw').classList.toggle('hidden', isAuth);
    $('#userBadge').classList.toggle('hidden', isAuth);
    $$('#mainNav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    window.scrollTo({ top: 0 });
    if (Voice.isActive()) Voice.stopAll();
  }

  let toastTimer;
  function toast(msg, type = 'info') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast ' + type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), type === 'error' ? 6000 : 3500);
  }

  function loading(on, text = '処理中…') {
    $('#loadingText').textContent = text;
    $('#loading').classList.toggle('hidden', !on);
  }

  async function run(fn, text) {
    loading(true, text);
    try { return await fn(); }
    catch (e) { console.error(e); toast(e.message || String(e), 'error'); return undefined; }
    finally { loading(false); }
  }

  function openModal(id) { $('#' + id).classList.remove('hidden'); }
  function closeModal(id) { $('#' + id).classList.add('hidden'); }

  // 日付ユーティリティ
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function fmt(iso, withTime = true) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return esc(iso);
    const w = '日月火水木金土'[d.getDay()];
    const t = (d.getHours() || d.getMinutes()) ? ` ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}(${w})${withTime ? t : ''}`;
  }
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function daysUntil(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return null;
    return Math.ceil((d - new Date()) / 86400000);
  }
  const yen = (v, cur) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? '' :
    (cur && cur !== 'JPY' ? `${Number(v).toLocaleString()} ${esc(cur)}` : `¥${Number(v).toLocaleString('ja-JP')}`);

  function shareUrl(id) {
    const base = C.SHARE_BASE_URL || (location.origin + location.pathname);
    return `${base}?r=${encodeURIComponent(id)}`;
  }

  // ===== 元メールの所在（Gmail / Yahoo!メール / その他）=====
  const MAIL_SERVICES = {
    gmail: { name: 'Gmail', icon: '📧' },
    yahoo_jp: { name: 'Yahoo!メール', icon: '🟣', top: 'https://mail.yahoo.co.jp/' },
    yahoo_com: { name: 'Yahoo Mail', icon: '🟣', top: 'https://mail.yahoo.com/' },
    other: { name: 'メール', icon: '✉️' }
  };
  const safeUrl = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';

  function gmailUrl(q) {
    return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(q)}`;
  }
  function yahooComSearchUrl(q) {
    return `https://mail.yahoo.com/d/search/keyword=${encodeURIComponent(q)}`;
  }

  /** 詳細画面用：元メールを開くボタン群 */
  function mailButtonsHtml(r, q) {
    const svc = MAIL_SERVICES[r.mailService] ? r.mailService : 'gmail';
    const S = MAIL_SERVICES[svc];
    const direct = safeUrl(r.mailUrl);
    const out = [];
    if (direct) out.push(`<a class="btn small primary" href="${esc(direct)}" target="_blank" rel="noopener">${S.icon} 元メールを直接開く</a>`);
    if (q) {
      if (svc === 'gmail') out.push(`<a class="btn small" href="${gmailUrl(q)}" target="_blank" rel="noopener">📧 Gmailで検索して開く</a>`);
      if (svc === 'yahoo_jp') out.push(`<button class="btn small" data-mail-open="${esc(S.top)}" data-mail-q="${esc(q)}">🟣 Yahoo!メールを開く（検索語をコピー）</button>`);
      if (svc === 'yahoo_com') out.push(`<a class="btn small" href="${yahooComSearchUrl(q)}" target="_blank" rel="noopener">🟣 Yahoo Mailで検索して開く</a>`);
      out.push(`<button class="btn small ghost" data-copy="${esc(q)}">📋 検索語をコピー</button>`);
    } else if (S.top && !direct) {
      out.push(`<a class="btn small" href="${S.top}" target="_blank" rel="noopener">${S.icon} ${S.name}を開く</a>`);
    }
    return out.join('');
  }

  // ============================================================
  // 認証
  // ============================================================
  async function bootAuth() {
    if (!Api.url()) {
      show('login');
      openSettings();
      toast('最初に GAS WebアプリURL を設定してください', 'error');
      return;
    }
    Api.call('config').then(r => { State.serverConfig = r.config || {}; renderForwardInfo(); }).catch(() => {});
    if (!Auth.token()) { show('login'); return; }
    try {
      const r = await Api.call('me');
      State.user = r.user;
      Auth.set(null, r.user);
      if (r.user.mustChange) { showChangePw(true); return; }
      await enterApp();
    } catch (e) {
      if (e.code !== 'MUST_CHANGE') { Auth.clear(); show('login'); }
    }
  }

  function showChangePw(forced) {
    $('#changePwNote').textContent = forced
      ? '仮パスワードでログインしました。安全のため、本パスワードを設定してください。'
      : '現在のパスワードを入力し、新しいパスワードを設定してください。';
    $('#cpCurrentLabel').textContent = forced ? '現在のパスワード（仮パスワード）' : '現在のパスワード';
    $('#cpCancel').classList.toggle('hidden', forced);
    $('#formChangePw').reset();
    show('change-pw');
  }

  async function enterApp() {
    $('#userBadge').textContent = `👤 ${State.user.nickname}`;
    show('list');
    await Promise.all([loadItems(), loadMembers()]);
    if (State.openAfterLogin) {
      const id = State.openAfterLogin;
      State.openAfterLogin = null;
      history.replaceState(null, '', location.pathname);
      openDetail(id);
    }
  }

  function onAuthError(code) {
    if (code === 'MUST_CHANGE') { showChangePw(true); return; }
    Auth.clear();
    State.user = null;
    show('login');
    toast('ログインの有効期限が切れました。再度ログインしてください。', 'error');
  }

  function bindAuth() {
    $$('[data-goto]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); show(a.dataset.goto); }));

    // 規約同意チェックで登録ボタン有効化
    $('#agreeTerms').addEventListener('change', e => { $('#btnRegister').disabled = !e.target.checked; });

    $('#formLogin').addEventListener('submit', async e => {
      e.preventDefault();
      const r = await run(() => Api.call('login', { email: $('#loginEmail').value.trim(), password: $('#loginPassword').value }), 'ログイン中…');
      if (!r) return;
      Auth.set(r.token, r.user);
      State.user = r.user;
      $('#loginPassword').value = '';
      if (r.user.mustChange) showChangePw(true);
      else await enterApp();
    });

    $('#formRegister').addEventListener('submit', async e => {
      e.preventDefault();
      if (!$('#agreeTerms').checked) { toast('利用規約への同意が必要です', 'error'); return; }
      const r = await run(() => Api.call('register', {
        nickname: $('#regNickname').value.trim(),
        email: $('#regEmail').value.trim(),
        agree: true
      }), '登録中…');
      if (!r) return;
      const box = $('#registerResult');
      box.classList.remove('hidden');
      box.innerHTML = `<p>✅ ${esc(r.message)}</p>` + (r.tempPassword
        ? `<p>仮パスワード：<code class="temp-pw">${esc(r.tempPassword)}</code> <button class="btn small" id="copyTemp">コピー</button></p><p class="muted small">この画面を閉じると再表示できません。</p>` : '') +
        `<button class="btn primary" data-goto-login>ログイン画面へ</button>`;
      const cp = $('#copyTemp');
      if (cp) cp.onclick = () => copyText(r.tempPassword);
      $('[data-goto-login]', box).onclick = () => { $('#loginEmail').value = $('#regEmail').value.trim(); show('login'); };
      $('#formRegister').reset();
      $('#btnRegister').disabled = true;
    });

    $('#formForgot').addEventListener('submit', async e => {
      e.preventDefault();
      const r = await run(() => Api.call('resetPassword', { email: $('#forgotEmail').value.trim() }), '送信中…');
      if (!r) return;
      toast(r.message, 'success');
      $('#loginEmail').value = $('#forgotEmail').value.trim();
      show('login');
    });

    $('#formChangePw').addEventListener('submit', async e => {
      e.preventDefault();
      const cur = $('#cpCurrent').value, nw = $('#cpNew').value, cf = $('#cpConfirm').value;
      if (nw !== cf) { toast('確認用パスワードが一致しません', 'error'); return; }
      if (nw.length < 8 || !/[A-Za-z]/.test(nw) || !/\d/.test(nw)) { toast('8文字以上で英字と数字を含めてください', 'error'); return; }
      const r = await run(() => Api.call('changePassword', { currentPassword: cur, newPassword: nw }), '変更中…');
      if (!r) return;
      State.user = r.user;
      Auth.set(r.token || null, r.user);
      toast('パスワードを変更しました', 'success');
      await enterApp();
    });
    $('#cpCancel').addEventListener('click', e => { e.preventDefault(); show('list'); });
    // ログイン中にいつでもパスワード変更
    $('#btnChangePw').addEventListener('click', () => { if (State.user) showChangePw(false); });

    $('#btnLogout').addEventListener('click', async () => {
      if (!confirm('ログアウトしますか？')) return;
      try { await Api.call('logout'); } catch (e) { /* ignore */ }
      Auth.clear();
      State.user = null; State.items = []; State.chat = [];
      show('login');
    });
  }

  // パスワード表示/非表示（全欄共通）
  function bindPwToggles() {
    document.addEventListener('click', e => {
      const b = e.target.closest('.pw-toggle');
      if (!b) return;
      const input = b.parentElement.querySelector('input');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      b.textContent = showing ? '👁️' : '🙈';
      b.setAttribute('aria-label', showing ? 'パスワードを表示' : 'パスワードを隠す');
    });
  }

  // ============================================================
  // データ読み込み
  // ============================================================
  async function loadItems() {
    const r = await run(() => Api.call('listReservations'), '予約を読み込み中…');
    if (!r) return;
    State.items = r.items || [];
    renderList();
    renderSharing();
  }

  async function loadMembers() {
    try { const r = await Api.call('listMembers'); State.members = r.members || []; }
    catch (e) { State.members = []; }
  }

  function memberName(id) {
    const m = State.members.find(x => x.userId === id);
    return m ? m.nickname : '（退会済み）';
  }

  // ============================================================
  // 一覧
  // ============================================================
  function filtered() {
    const now = new Date();
    const today = ymd(now);
    const q = $('#searchInput').value.trim().toLowerCase();
    let list = State.items.slice();
    const f = State.filter;
    if (f === 'upcoming') list = list.filter(r => !r.startAt || new Date(r.endAt || r.startAt) >= new Date(today));
    if (f === 'today') list = list.filter(r => r.startAt && ymd(new Date(r.startAt)) === today);
    if (f === 'past') list = list.filter(r => r.startAt && new Date(r.endAt || r.startAt) < new Date(today));
    if (f === 'mine') list = list.filter(r => r.isOwner);
    if (f === 'shared') list = list.filter(r => !r.isOwner);
    if (State.aiIds) {
      const set = new Set(State.aiIds);
      list = list.filter(r => set.has(r.id));
    } else if (q) {
      list = list.filter(r => [r.title, r.place, r.address, r.reservationNo, r.memo, r.provider, r.category, r.ownerNickname]
        .some(v => String(v || '').toLowerCase().includes(q)));
    }
    list.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
    if (f === 'past') list.reverse();
    return list;
  }

  const CAT_ICON = { 宿泊: '🏨', 飲食: '🍽️', 交通: '🚄', イベント: '🎫', 観光: '🗺️', 医療: '🏥', 美容: '💇', 買い物: '🛍️', その他: '📌' };

  function visBadge(r) {
    if (!r.isOwner) return `<span class="badge from">📨 ${esc(r.ownerNickname)}さんから共有</span>`;
    if (r.visibility === 'shared' && r.sharedWith.length) {
      return `<button class="badge shared" data-share="${esc(r.id)}" title="公開範囲を変更">👥 ${r.sharedWith.length}人に公開</button>`;
    }
    return `<button class="badge private" data-share="${esc(r.id)}" title="公開範囲を変更">🔒 非公開</button>`;
  }

  function renderList() {
    const list = filtered();
    const box = $('#resList');
    if (!list.length) {
      box.innerHTML = `<div class="empty">${State.items.length ? '該当する予約がありません' : 'まだ予約がありません。<br>「➕登録」から確認メールを取り込んでみましょう。'}</div>`;
      return;
    }
    box.innerHTML = list.map(r => {
      const d = r.startAt ? new Date(r.startAt) : null;
      const dl = r.cancelDeadline ? daysUntil(r.cancelDeadline) : null;
      const warn = dl !== null && dl >= 0 && dl <= 3 ? `<span class="badge warn">⚠ キャンセル期限 ${dl === 0 ? '今日' : 'あと' + dl + '日'}</span>` : '';
      return `<article class="res-card" data-id="${esc(r.id)}">
        <div class="date-block">${d && !isNaN(d) ? `<span class="m">${d.getMonth() + 1}月</span><span class="d">${d.getDate()}</span><span class="w">${'日月火水木金土'[d.getDay()]}</span>` : '<span class="d">-</span>'}</div>
        <div class="res-main">
          <h3>${CAT_ICON[r.category] || '📌'} ${esc(r.title)}</h3>
          <p class="meta">${d ? fmt(r.startAt) : ''}${r.place ? ' ・ ' + esc(r.place) : ''}</p>
          <p class="meta small">${r.reservationNo ? '予約番号 ' + esc(r.reservationNo) : ''} ${yen(r.amount, r.currency)}</p>
          <div class="badges">${visBadge(r)}${warn}${r.driveFileId ? '<span class="badge">📎</span>' : ''}</div>
        </div>
      </article>`;
    }).join('');
  }

  function bindList() {
    $('#resList').addEventListener('click', e => {
      const sb = e.target.closest('[data-share]');
      if (sb) { e.stopPropagation(); openShareModal(sb.dataset.share); return; }
      const card = e.target.closest('.res-card');
      if (card) openDetail(card.dataset.id);
    });
    $('#filterChips').addEventListener('click', e => {
      const b = e.target.closest('[data-filter]');
      if (!b) return;
      State.filter = b.dataset.filter;
      $$('#filterChips .chip').forEach(c => c.classList.toggle('active', c === b));
      renderList();
    });
    $('#searchInput').addEventListener('input', () => { if (State.aiIds) clearAi(); renderList(); });
    $('#searchInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); aiSearch(); } });
    $('#btnAiSearch').addEventListener('click', aiSearch);
    $('#btnReload').addEventListener('click', loadItems);
    $('#btnReadToday').addEventListener('click', () => {
      const today = ymd(new Date());
      const items = State.items.filter(r => r.startAt && ymd(new Date(r.startAt)) === today)
        .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      speak(Narration.forDay(items, '今日'));
    });
    $('#btnReadUpcoming').addEventListener('click', async () => {
      const now = new Date();
      const items = State.items.filter(r => r.startAt && new Date(r.startAt) >= new Date(ymd(now)))
        .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt))).slice(0, 8);
      if (!items.length) { speak('今後の予約はありません。'); return; }
      const text = await run(() => Gemini.narrate(items, '直近の予定を、日付順に分かりやすく案内する。キャンセル期限が近いものは注意を促す。'), 'AIが要約中…');
      if (text) speak(text);
    });
    $('#btnDayRoute').addEventListener('click', () => {
      const today = ymd(new Date());
      const items = State.items.filter(r => r.startAt && ymd(new Date(r.startAt)) === today)
        .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      const url = Earth.dayRouteUrl(items);
      if (!url) { toast('今日の予約に場所が登録されていません'); return; }
      window.open(url, '_blank', 'noopener');
    });
    Voice.bind($('#micSearch'), $('#searchInput'), text => { if (text) aiSearch(); });
  }

  async function aiSearch() {
    const q = $('#searchInput').value.trim();
    if (!q) { toast('検索したい内容を入力してください'); return; }
    if (!State.items.length) { toast('予約がまだありません'); return; }
    const r = await run(() => Gemini.search(q, State.items), 'AIが検索中…');
    if (!r) return;
    State.aiIds = r.ids;
    State.filter = 'all';
    $$('#filterChips .chip').forEach(c => c.classList.toggle('active', c.dataset.filter === 'all'));
    const box = $('#aiAnswer');
    box.innerHTML = `✨ ${esc(r.answer || (r.ids.length + '件見つかりました'))} <button class="btn small ghost" id="btnClearAi">解除</button> <button class="btn small ghost" id="btnSpeakAi">🔊</button>`;
    box.classList.remove('hidden');
    $('#btnClearAi').onclick = () => { clearAi(); renderList(); };
    $('#btnSpeakAi').onclick = () => speak(r.answer);
    renderList();
  }
  function clearAi() { State.aiIds = null; $('#aiAnswer').classList.add('hidden'); }

  // ============================================================
  // 詳細
  // ============================================================
  async function openDetail(id) {
    let r = State.items.find(x => x.id === id);
    const full = await run(() => Api.call('getReservation', { id }), '読み込み中…');
    if (full && full.item) {
      r = full.item;
      const i = State.items.findIndex(x => x.id === id);
      if (i >= 0) State.items[i] = { ...State.items[i], ...r }; else State.items.push(r);
    }
    if (!r) { toast('予約が見つからないか、閲覧権限がありません', 'error'); show('list'); return; }
    renderDetail(r);
    show('detail');
  }

  function row(label, val) { return val ? `<tr><th>${label}</th><td>${val}</td></tr>` : ''; }

  function renderDetail(r) {
    const hasCoord = Earth.hasCoord(r);
    const embed = Earth.embedUrl(r.earthVideoUrl);
    const gq = r.gmailQuery || r.reservationNo || r.title;
    const dl = r.cancelDeadline ? daysUntil(r.cancelDeadline) : null;
    const sharedNames = r.isOwner && r.visibility === 'shared' ? r.sharedWith.map(memberName) : [];
    $('#detailBody').innerHTML = `
      <div class="detail-head">
        <button class="btn small ghost" id="dBack">← 一覧</button>
        <div class="badges">${visBadge(r)}</div>
      </div>
      <h2>${CAT_ICON[r.category] || '📌'} ${esc(r.title)}</h2>
      ${dl !== null && dl >= 0 && dl <= 3 ? `<div class="alert">⚠ 無料キャンセル期限まで ${dl === 0 ? '今日中' : 'あと' + dl + '日'}（${fmt(r.cancelDeadline)}）</div>` : ''}
      <div class="card">
        <table class="detail-table">
          ${row('日時', fmt(r.startAt) + (r.endAt ? ' 〜 ' + fmt(r.endAt) : ''))}
          ${row('場所', esc(r.place))}
          ${row('住所', esc(r.address))}
          ${row('予約番号', r.reservationNo ? `<b class="mono">${esc(r.reservationNo)}</b> <button class="btn tiny" data-copy="${esc(r.reservationNo)}">コピー</button>` : '')}
          ${row('金額', yen(r.amount, r.currency))}
          ${row('キャンセル期限', fmt(r.cancelDeadline))}
          ${row('提供元', esc(r.provider))}
          ${row('問い合わせ', r.contact ? (/^[\d\-+() ]+$/.test(r.contact) ? `<a href="tel:${esc(r.contact.replace(/[^\d+]/g, ''))}">${esc(r.contact)}</a>` : esc(r.contact)) : '')}
          ${row('カテゴリ', esc(r.category))}
          ${row('登録者', r.isOwner ? 'あなた' : esc(r.ownerNickname) + 'さん')}
          ${sharedNames.length ? row('公開先', sharedNames.map(n => `<span class="chip-s">${esc(n)}</span>`).join(' ')) : ''}
        </table>
        ${r.memo ? `<div class="memo">${esc(r.memo).replace(/\n/g, '<br>')}</div>` : ''}
        <div class="btn-row">
          <button class="btn small" id="dSpeak">🔊 読み上げ</button>
          <button class="btn small" id="dSpeakAi">🔊 AIで要約して読み上げ</button>
        </div>
      </div>

      <div class="card">
        <h3>📂 元のメール・ファイルの所在</h3>
        <p class="small">受信サービス：<b>${esc((MAIL_SERVICES[r.mailService] || MAIL_SERVICES.gmail).name)}</b></p>
        <div class="btn-row">
          ${mailButtonsHtml(r, gq)}
          ${r.driveFileId ? `<button class="btn small" id="dOpenFile">📎 保存ファイルを開く（${esc(r.driveFileName || 'ファイル')}）</button>` : ''}
        </div>
        ${gq ? `<p class="muted small">検索語：<code>${esc(gq)}</code>（${r.mailService === 'yahoo_jp' ? 'Yahoo!メールの検索欄に貼り付けてください' : '自分のメールで検索されます'}）</p>` : ''}
        ${r.isOwner && !safeUrl(r.mailUrl) && r.mailService && r.mailService !== 'gmail' ? '<p class="muted small">💡 編集画面で「元メールのURL」を登録すると、次回から1タップで直接開けます。</p>' : ''}
        ${r.isOwner && r.rawText ? `<details><summary>取り込んだメール本文を表示</summary><pre class="raw">${esc(r.rawText)}</pre></details>` : ''}
      </div>

      <div class="card">
        <h3>🌍 地図・3Dビュー（Google Earth / Earth Studio）</h3>
        ${embed ? `<div class="video-wrap"><iframe src="${esc(embed)}" allow="autoplay; fullscreen" allowfullscreen loading="lazy"></iframe></div>` : ''}
        <div class="btn-row">
          ${hasCoord ? `<a class="btn small" href="${Earth.earthUrl(r)}" target="_blank" rel="noopener">🌍 Google Earthで3D表示</a>` : ''}
          ${hasCoord ? `<a class="btn small" href="${Earth.maps3dUrl(r)}" target="_blank" rel="noopener">🛰️ 航空写真3D</a>` : ''}
          ${(hasCoord || r.address || r.place) ? `<a class="btn small" href="${Earth.mapsUrl(r)}" target="_blank" rel="noopener">📍 Googleマップ</a>
          <a class="btn small" href="${Earth.dirUrl(r)}" target="_blank" rel="noopener">🧭 ルート</a>` : ''}
          ${hasCoord ? `<button class="btn small" id="dKml">⬇ Earth Studio用KML</button>
          <button class="btn small" data-copy="${esc(r.lat + ', ' + r.lng)}">座標コピー</button>` : ''}
          <a class="btn small ghost" href="${Earth.STUDIO_URL}" target="_blank" rel="noopener">🎬 Earth Studioを開く</a>
          ${r.earthEspUrl ? `<a class="btn small" href="${esc(r.earthEspUrl)}" target="_blank" rel="noopener">📁 .espプロジェクト</a>` : ''}
        </div>
        ${!hasCoord ? `<p class="muted small">住所を登録すると座標が自動取得され、3D表示が使えるようになります。</p>` : ''}
      </div>

      <div class="card">
        <h3>📤 共有</h3>
        <div class="btn-row">
          <button class="btn line" id="dLine">💚 LINEで送る</button>
          <button class="btn small" id="dCopyLink">🔗 共有リンクをコピー</button>
          ${navigator.share ? '<button class="btn small" id="dWebShare">📱 その他のアプリ</button>' : ''}
          ${r.isOwner ? '<button class="btn small" id="dShare">👥 公開範囲</button>' : ''}
        </div>
        <p class="muted small">リンクはログインした公開相手（と本人）だけが見られます。${r.isOwner && r.visibility !== 'shared' ? '<b>現在は非公開のため、送った相手は開けません。</b>' : ''}</p>
      </div>

      ${r.isOwner ? `<div class="form-actions"><button class="btn primary" id="dEdit">✏️ 編集</button><button class="btn danger" id="dDelete">🗑 削除</button></div>` : ''}
    `;

    $('#dBack').onclick = () => show('list');
    $('#dSpeak').onclick = () => speak(Narration.forItem(r));
    $('#dSpeakAi').onclick = async () => {
      const t = await run(() => Gemini.narrate([r], 'この予約1件の内容を、出かける前の確認として案内する。'), 'AIが要約中…');
      if (t) speak(t);
    };
    const of = $('#dOpenFile'); if (of) of.onclick = () => openFile(r);
    const kml = $('#dKml'); if (kml) kml.onclick = () => { Earth.downloadKml(r); toast('KMLを書き出しました。Earth StudioのImportで読み込めます'); };
    $('#dLine').onclick = () => shareLine(r);
    $('#dCopyLink').onclick = () => copyText(shareUrl(r.id), '共有リンクをコピーしました');
    const ws = $('#dWebShare'); if (ws) ws.onclick = () => navigator.share({ title: r.title, text: shareText(r), url: shareUrl(r.id) }).catch(() => {});
    const sh = $('#dShare'); if (sh) sh.onclick = () => openShareModal(r.id);
    const ed = $('#dEdit'); if (ed) ed.onclick = () => openEdit(r.id);
    const del = $('#dDelete'); if (del) del.onclick = () => deleteItem(r.id);
    $$('#detailBody [data-copy]').forEach(b => b.onclick = () => copyText(b.dataset.copy));
    $$('#detailBody [data-mail-open]').forEach(b => b.onclick = () => {
      copyText(b.dataset.mailQ, '検索語をコピーしました。Yahoo!メールの検索欄に貼り付けてください');
      const w = window.open(b.dataset.mailOpen, '_blank');
      if (w) w.opener = null;
      else setTimeout(() => { location.href = b.dataset.mailOpen; }, 800); // ポップアップがブロックされた場合
    });
    $$('#detailBody [data-share]').forEach(b => b.onclick = () => openShareModal(b.dataset.share));
  }

  function shareText(r) {
    return [`【予約】${r.title}`, r.startAt ? `📅 ${fmt(r.startAt)}${r.endAt ? '〜' + fmt(r.endAt) : ''}` : '', r.place ? `📍 ${r.place}` : '',
      r.reservationNo ? `🔢 予約番号 ${r.reservationNo}` : ''].filter(Boolean).join('\n');
  }

  function shareLine(r) {
    const text = `${shareText(r)}\n▼詳細（${C.APP_NAME}）\n${shareUrl(r.id)}`;
    const url = `https://line.me/R/share?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener');
  }

  async function openFile(r) {
    const f = await run(() => Api.call('getFile', { fileId: r.driveFileId }, { timeoutMs: 120000 }), 'ファイルを取得中…');
    if (!f) return;
    const bin = atob(f.data); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const blob = new Blob([u8], { type: f.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) { // ポップアップブロック時はダウンロード
      const a = document.createElement('a'); a.href = url; a.download = f.name || 'file'; a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function copyText(t, msg = 'コピーしました') {
    try { await navigator.clipboard.writeText(t); toast(msg, 'success'); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); toast(msg, 'success');
    }
  }

  async function deleteItem(id) {
    const r = State.items.find(x => x.id === id);
    if (!confirm(`「${r ? r.title : ''}」を削除します。添付ファイルもゴミ箱に移動します。よろしいですか？`)) return;
    const res = await run(() => Api.call('deleteReservation', { id }), '削除中…');
    if (!res) return;
    State.items = State.items.filter(x => x.id !== id);
    toast('削除しました', 'success');
    renderList(); renderSharing(); show('list');
  }

  // ============================================================
  // 登録・編集
  // ============================================================
  const FIELDS = ['title', 'category', 'startAt', 'endAt', 'place', 'address', 'lat', 'lng', 'reservationNo', 'amount', 'currency',
    'cancelDeadline', 'provider', 'contact', 'mailService', 'gmailQuery', 'mailUrl', 'earthVideoUrl', 'earthEspUrl', 'memo'];
  const DT_FIELDS = ['startAt', 'endAt', 'cancelDeadline'];

  function openEdit(id) {
    const f = $('#formRes');
    f.reset();
    $('#rawText').value = '';
    clearFile();
    State.editingId = id || null;
    $('#editHeading').textContent = id ? '予約を編集' : '予約を登録';
    $('#btnDelete').classList.toggle('hidden', !id);
    if (id) {
      const r = State.items.find(x => x.id === id);
      if (r) {
        FIELDS.forEach(k => { if (f[k]) f[k].value = DT_FIELDS.includes(k) ? toLocalInput(r[k]) : (r[k] ?? ''); });
        $('#rawText').value = r.rawText || '';
      }
    }
    if (!MAIL_SERVICES[f.mailService.value]) {
      const def = id ? 'gmail' : Settings.get('mailService');
      f.mailService.value = MAIL_SERVICES[def] ? def : 'gmail';
    }
    renderForwardInfo();
    show('edit');
  }

  function fillForm(data) {
    const f = $('#formRes');
    let n = 0;
    FIELDS.forEach(k => {
      const v = data[k];
      if (v === undefined || v === null || v === '') return;
      if (!f[k]) return;
      if (k === 'category') {
        const ok = [...f.category.options].some(o => o.value === v);
        f.category.value = ok ? v : 'その他';
      } else if (k === 'mailService') {
        if (!MAIL_SERVICES[v]) return; // 判別できない場合は現在の選択を維持
        f.mailService.value = v;
      } else if (DT_FIELDS.includes(k)) {
        f[k].value = toLocalInput(v);
      } else {
        f[k].value = v;
      }
      f[k].classList.add('ai-filled');
      setTimeout(() => f[k].classList.remove('ai-filled'), 2500);
      n++;
    });
    return n;
  }

  function collectForm() {
    const f = $('#formRes');
    const o = {};
    FIELDS.forEach(k => { o[k] = f[k] ? f[k].value.trim() : ''; });
    DT_FIELDS.forEach(k => { if (o[k]) o[k] = o[k].length === 16 ? o[k] + ':00' : o[k]; });
    return o;
  }

  function clearFile() {
    State.pendingFile = null;
    $('#fileInput').value = '';
    $('#fileInfo').textContent = '未選択（保存時にGoogleドライブへ保存されます）';
    $('#btnClearFile').classList.add('hidden');
    $('#filePreview').classList.add('hidden');
    $('#filePreview').innerHTML = '';
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = () => reject(new Error('ファイルを読み込めませんでした'));
      fr.readAsDataURL(file);
    });
  }
  function readText(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('ファイルを読み込めませんでした'));
      fr.readAsText(file);
    });
  }

  function renderForwardInfo() {
    const addr = State.serverConfig && State.serverConfig.importAddress;
    const box = $('#forwardInfo');
    if (!box) return;
    if (addr) {
      box.innerHTML = `📨 <b>メール転送でも登録できます</b>：登録メールアドレス（またはYahoo!メール等、⚙️設定で登録した転送元アドレス）から <code>${esc(addr)}</code> へ確認メールを転送すると、約10分以内に自動で取り込まれます。`;
      box.classList.remove('hidden');
    } else box.classList.add('hidden');
  }

  function bindEdit() {
    $('#navAdd').addEventListener('click', () => openEdit(null), true);

    $('#fileInput').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      const maxMb = C.MAX_UPLOAD_MB || 15;
      if (file.size > maxMb * 1024 * 1024) { toast(`ファイルは${maxMb}MB以下にしてください`, 'error'); clearFile(); return; }
      const isText = /^text\//.test(file.type) || /\.(eml|txt)$/i.test(file.name);
      const base64 = await readFile(file);
      let mime = file.type || (isText ? 'text/plain' : 'application/octet-stream');
      if (/\.eml$/i.test(file.name)) mime = 'message/rfc822';
      State.pendingFile = { name: file.name, mimeType: mime, base64, size: file.size };
      $('#fileInfo').textContent = `${file.name}（${Math.round(file.size / 1024)}KB）`;
      $('#btnClearFile').classList.remove('hidden');
      const pv = $('#filePreview');
      if (/^image\//.test(mime)) {
        pv.innerHTML = `<img src="data:${mime};base64,${base64}" alt="プレビュー">`;
        pv.classList.remove('hidden');
      } else if (mime === 'application/pdf') {
        pv.innerHTML = `📄 PDF を選択しました`;
        pv.classList.remove('hidden');
      } else if (isText) {
        const txt = await readText(file);
        if (!$('#rawText').value.trim()) $('#rawText').value = txt.slice(0, 50000);
        pv.innerHTML = `📝 テキストを本文欄に読み込みました`;
        pv.classList.remove('hidden');
      }
    });
    $('#btnClearFile').addEventListener('click', clearFile);

    $('#btnAnalyze').addEventListener('click', async () => {
      const text = $('#rawText').value.trim();
      const pf = State.pendingFile;
      const fileForAi = pf && /^(image\/|application\/pdf)/.test(pf.mimeType) ? pf : null;
      if (!text && !fileForAi) { toast('メール本文を貼り付けるか、画像/PDFを選択してください', 'error'); return; }
      const data = await run(() => Gemini.extract(text, fileForAi), 'AIがメールを解析中…');
      if (!data) return;
      const n = fillForm(data);
      toast(`${n}項目を自動入力しました。内容を確認して保存してください`, 'success');
      $('#formRes').scrollIntoView({ behavior: 'smooth' });
    });

    $('#btnGeocode').addEventListener('click', async () => {
      const f = $('#formRes');
      const q = f.address.value.trim() || f.place.value.trim();
      if (!q) { toast('住所または場所を入力してください'); return; }
      const r = await run(() => Api.call('geocode', { query: q }), '座標を取得中…');
      if (!r) return;
      if (!r.found) { toast('座標が見つかりませんでした', 'error'); return; }
      f.lat.value = r.lat; f.lng.value = r.lng;
      if (!f.address.value && r.formattedAddress) f.address.value = r.formattedAddress;
      toast('座標を取得しました', 'success');
    });

    $('#formRes').addEventListener('submit', async e => {
      e.preventDefault();
      const item = collectForm();
      if (!item.title || !item.startAt) { toast('タイトルと開始日時は必須です', 'error'); return; }
      item.rawText = $('#rawText').value.slice(0, 20000);
      if (State.editingId) item.id = State.editingId;
      const saved = await run(async () => {
        if (State.pendingFile) {
          loading(true, 'Googleドライブへ保存中…');
          const up = await Api.call('uploadFile', {
            name: State.pendingFile.name, mimeType: State.pendingFile.mimeType, data: State.pendingFile.base64
          }, { timeoutMs: 180000 });
          item.driveFileId = up.fileId;
          item.driveFileName = up.name;
          item.driveFileMime = up.mimeType;
          item.sourceType = 'file';
        } else if (!State.editingId) {
          item.sourceType = item.rawText ? 'paste' : 'manual';
        }
        loading(true, '保存中…');
        return Api.call('saveReservation', { item });
      }, '保存中…');
      if (!saved) return;
      const r = saved.item;
      const i = State.items.findIndex(x => x.id === r.id);
      if (i >= 0) State.items[i] = r; else State.items.push(r);
      clearFile();
      toast(State.editingId ? '更新しました' : '登録しました（非公開）', 'success');
      renderList(); renderSharing();
      renderDetail(r); show('detail');
    });

    $('#btnCancelEdit').addEventListener('click', () => {
      if (State.editingId) openDetail(State.editingId); else show('list');
    });
    $('#btnDelete').addEventListener('click', () => { if (State.editingId) deleteItem(State.editingId); });

    Voice.bind($('#micRaw'), $('#rawText'));
    Voice.bind($('#micMemo'), $('#memoInput'));
  }

  // ============================================================
  // 共有モーダル
  // ============================================================
  function openShareModal(id) {
    const r = State.items.find(x => x.id === id);
    if (!r || !r.isOwner) { toast('公開範囲は登録者のみ変更できます', 'error'); return; }
    State.shareTargetId = id;
    $('#shareTitle').textContent = `「${r.title}」 ${fmt(r.startAt)}`;
    const vis = r.visibility === 'shared' && r.sharedWith.length ? 'shared' : 'private';
    $$('input[name="vis"]').forEach(x => { x.checked = x.value === vis; });
    $('#memberFilter').value = '';
    State.shareSel = new Set(r.sharedWith);
    renderMemberList();
    toggleMemberBox();
    openModal('modal-share');
  }

  function renderMemberList() {
    const q = $('#memberFilter').value.trim().toLowerCase();
    const list = State.members.filter(m => !q || m.nickname.toLowerCase().includes(q));
    if (!State.members.length) {
      $('#memberList').innerHTML = '<p class="muted small">他の会員がまだいません。家族や友人に会員登録してもらうと、ここに表示されます。</p>';
      return;
    }
    const cur = State.shareSel || new Set();
    $('#memberList').innerHTML = list.map(m => `
      <label class="member-row"><input type="checkbox" value="${esc(m.userId)}" ${cur.has(m.userId) ? 'checked' : ''}>
      <span class="avatar">${esc(m.nickname.slice(0, 1))}</span><span>${esc(m.nickname)} <span class="muted small">${esc(m.emailMasked || '')}</span></span></label>`).join('');
  }

  function toggleMemberBox() {
    const shared = $('input[name="vis"]:checked')?.value === 'shared';
    $('#shareMembersBox').classList.toggle('disabled', !shared);
    $$('#memberList input').forEach(x => { x.disabled = !shared; });
  }

  async function saveSharing(id, visibility, sharedWith) {
    const r = await run(() => Api.call('setSharing', { id, visibility, sharedWith }), '公開設定を保存中…');
    if (!r) return null;
    const i = State.items.findIndex(x => x.id === id);
    if (i >= 0) State.items[i] = { ...State.items[i], ...r.item };
    renderList(); renderSharing();
    if (!$('#view-detail').classList.contains('hidden')) renderDetail(State.items[i]);
    return r.item;
  }

  function bindShare() {
    $$('input[name="vis"]').forEach(x => x.addEventListener('change', toggleMemberBox));
    $('#memberFilter').addEventListener('input', () => { renderMemberList(); toggleMemberBox(); });
    $('#memberList').addEventListener('change', e => {
      const cb = e.target;
      if (cb.type !== 'checkbox') return;
      if (cb.checked) State.shareSel.add(cb.value); else State.shareSel.delete(cb.value);
    });
    $('#btnClearMembers').addEventListener('click', () => {
      State.shareSel = new Set();
      $$('#memberList input').forEach(x => { x.checked = false; });
    });
    $('#btnSaveShare').addEventListener('click', async () => {
      const vis = $('input[name="vis"]:checked')?.value || 'private';
      const ids = [...(State.shareSel || [])];
      if (vis === 'shared' && !ids.length) { toast('公開する会員を1人以上選んでください', 'error'); return; }
      const it = await saveSharing(State.shareTargetId, vis, vis === 'shared' ? ids : []);
      if (it) {
        closeModal('modal-share');
        toast(it.visibility === 'shared' ? `${it.sharedWith.length}人に公開しました` : '非公開にしました', 'success');
      }
    });
  }

  // ============================================================
  // 公開管理一覧
  // ============================================================
  function renderSharing() {
    const box = $('#sharingList');
    if (!box) return;
    const q = ($('#sharingFilter').value || '').trim().toLowerCase();
    const mine = State.items.filter(r => r.isOwner && (!q || String(r.title).toLowerCase().includes(q)))
      .sort((a, b) => String(b.startAt).localeCompare(String(a.startAt)));
    if (!mine.length) { box.innerHTML = '<div class="empty">自分が登録した予約がありません</div>'; return; }
    box.innerHTML = mine.map(r => {
      const on = r.visibility === 'shared' && r.sharedWith.length > 0;
      return `<div class="share-row" data-id="${esc(r.id)}">
        <div class="share-info">
          <b class="link" data-open="${esc(r.id)}">${esc(r.title)}</b>
          <span class="muted small">${fmt(r.startAt)}</span>
        </div>
        <label class="switch" title="${on ? '公開中' : '非公開'}">
          <input type="checkbox" data-toggle="${esc(r.id)}" ${on ? 'checked' : ''}><span class="slider"></span>
        </label>
        <span class="state ${on ? 'on' : 'off'}">${on ? '👥 公開' : '🔒 非公開'}</span>
        <div class="share-chips">
          ${r.sharedWith.map(uid => `<span class="chip-s">${esc(memberName(uid))}<button data-remove="${esc(r.id)}" data-uid="${esc(uid)}" title="公開を解除">×</button></span>`).join('')}
          <button class="btn tiny" data-add="${esc(r.id)}">＋追加</button>
        </div>
      </div>`;
    }).join('');
  }

  function bindSharing() {
    $('#sharingFilter').addEventListener('input', renderSharing);
    $('#sharingList').addEventListener('click', async e => {
      const t = e.target;
      if (t.dataset.open) { openDetail(t.dataset.open); return; }
      if (t.dataset.add) { openShareModal(t.dataset.add); return; }
      if (t.dataset.remove) {
        const r = State.items.find(x => x.id === t.dataset.remove);
        const left = r.sharedWith.filter(u => u !== t.dataset.uid);
        await saveSharing(r.id, left.length ? 'shared' : 'private', left);
        toast(left.length ? '公開を解除しました' : '公開相手がいなくなったため非公開にしました', 'success');
      }
    });
    $('#sharingList').addEventListener('change', async e => {
      const id = e.target.dataset.toggle;
      if (!id) return;
      const r = State.items.find(x => x.id === id);
      if (e.target.checked) {
        if (!r.sharedWith.length) { e.target.checked = false; openShareModal(id); $$('input[name="vis"]').forEach(x => { x.checked = x.value === 'shared'; }); toggleMemberBox(); return; }
        await saveSharing(id, 'shared', r.sharedWith);
      } else {
        await saveSharing(id, 'private', []);
      }
    });
  }

  // ============================================================
  // AIチャット
  // ============================================================
  function renderChat() {
    const log = $('#chatLog');
    if (!State.chat.length) {
      log.innerHTML = `<div class="chat-msg model"><div class="bubble">こんにちは！予約の確認や準備、アプリの使い方など、お気軽にどうぞ。</div></div>`;
      return;
    }
    log.innerHTML = State.chat.map((m, i) => `<div class="chat-msg ${m.role}"><div class="bubble">${esc(m.text).replace(/\n/g, '<br>')}</div>
      ${m.role === 'model' ? `<button class="icon-btn tiny-ic" data-say="${i}" title="読み上げ">🔊</button>` : ''}</div>`).join('');
    log.scrollTop = log.scrollHeight;
  }

  function bindChat() {
    $('#formChat').addEventListener('submit', async e => {
      e.preventDefault();
      const text = $('#chatInput').value.trim();
      if (!text) return;
      if (Voice.isActive()) Voice.stopAll();
      State.chat.push({ role: 'user', text });
      $('#chatInput').value = '';
      renderChat();
      const reply = await run(() => Gemini.chat(State.chat.slice(-20), State.items), 'AIが考え中…');
      State.chat.push({ role: 'model', text: reply || '（応答を取得できませんでした）' });
      renderChat();
    });
    $('#chatInput').addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('#formChat').requestSubmit();
    });
    $('#chatLog').addEventListener('click', e => {
      const b = e.target.closest('[data-say]');
      if (b) speak(State.chat[Number(b.dataset.say)].text);
    });
    Voice.bind($('#micChat'), $('#chatInput'));
  }

  // ============================================================
  // 読み上げ
  // ============================================================
  function speak(text) {
    if (!text) return;
    Tts.speak(text).catch(e => toast(e.message, 'error'));
  }

  function bindTts() {
    Tts.setListener((on, phase) => {
      $('#ttsBar').classList.toggle('hidden', !on);
      $('#ttsLabel').textContent = phase === 'loading' ? '🔊 音声を生成中…' : '🔊 読み上げ中…';
    });
    $('#btnTtsStop').addEventListener('click', () => Tts.stop());
  }

  // ============================================================
  // 設定
  // ============================================================
  function openSettings() {
    const s = Settings.all();
    $('#setGasUrl').value = s.gasUrl;
    $('#setKey1').value = s.geminiKeys[0] || '';
    $('#setKey2').value = s.geminiKeys[1] || '';
    $('#setKey3').value = s.geminiKeys[2] || '';
    $('#modelOptions').innerHTML = Object.entries(C.MODELS).map(([k, m]) => `
      <label class="model-opt"><input type="radio" name="modelMode" value="${k}" ${s.modelMode === k ? 'checked' : ''}>
        <span><b>${esc(m.label)}</b><small>${esc(m.name)}${m.id ? ' ・ ' + esc(m.id) : ''}</small></span></label>`).join('');
    $('#setThinking').value = s.thinkingLevel;
    $('#setTtsEngine').value = s.ttsEngine;
    $('#setTtsVoice').value = s.ttsVoice;
    $('#setTtsModel').value = s.ttsModel;
    $('#setSilence').value = s.silenceTimeoutSec;
    $('#setMailService').value = MAIL_SERVICES[s.mailService] ? s.mailService : 'gmail';
    $('#altEmailBox').classList.toggle('hidden', !State.user);
    $('#setAltEmails').value = State.user && State.user.altEmails ? State.user.altEmails.join(', ') : '';
    $('#gasTestResult').textContent = '';
    openModal('modal-settings');
  }

  function collectSettings() {
    return {
      gasUrl: $('#setGasUrl').value.trim(),
      geminiKeys: [$('#setKey1').value.trim(), $('#setKey2').value.trim(), $('#setKey3').value.trim()],
      modelMode: $('input[name="modelMode"]:checked')?.value || 'auto',
      thinkingLevel: $('#setThinking').value,
      ttsEngine: $('#setTtsEngine').value,
      ttsVoice: $('#setTtsVoice').value,
      ttsModel: $('#setTtsModel').value.trim(),
      silenceTimeoutSec: Math.max(10, Number($('#setSilence').value) || 60),
      mailService: $('#setMailService').value
    };
  }

  function bindSettings() {
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnSaveSettings').addEventListener('click', () => {
      const before = Api.url();
      Settings.save(collectSettings());
      closeModal('modal-settings');
      toast('設定を保存しました', 'success');
      if (Api.url() !== before) bootAuth();
    });
    $('#btnResetSettings').addEventListener('click', () => {
      if (!confirm('このブラウザに保存した設定（GAS URL・APIキー等）を消去し、config.js の初期値に戻します。')) return;
      Settings.reset(); openSettings(); toast('初期値に戻しました');
    });
    $('#btnSaveAltEmails').addEventListener('click', async () => {
      const list = $('#setAltEmails').value.split(/[,、\s]+/).map(s => s.trim()).filter(Boolean);
      if (list.length > 3) { toast('転送元アドレスは3件までです', 'error'); return; }
      const bad = list.find(s => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
      if (bad) { toast(`メールアドレスの形式が正しくありません：${bad}`, 'error'); return; }
      const r = await run(() => Api.call('updateProfile', { altEmails: list }), '保存中…');
      if (!r) return;
      State.user = r.user;
      Auth.set(null, r.user);
      $('#setAltEmails').value = (r.user.altEmails || []).join(', ');
      toast('転送元メールアドレスを保存しました', 'success');
    });
    $('#btnTestGas').addEventListener('click', async () => {
      const url = $('#setGasUrl').value.trim();
      const out = $('#gasTestResult');
      if (!url) { out.textContent = 'URLを入力してください'; return; }
      out.textContent = '接続中…';
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'config' }) });
        const j = await res.json();
        out.textContent = j.ok ? `✅ 接続OK（サーバー ${j.config.version}）` : '❌ ' + j.error;
      } catch (e) { out.textContent = '❌ 接続できません（URL・デプロイのアクセス権「全員」を確認）'; }
    });
    $('#btnTestTts').addEventListener('click', () => {
      Settings.save(collectSettings());
      speak('こんにちは。予約まとめ帳です。明日の予定は二件あります。');
    });
  }

  // ============================================================
  // ガイド・モーダル共通
  // ============================================================
  function bindModals() {
    document.addEventListener('click', e => {
      if (e.target.matches('[data-close]')) e.target.closest('.modal').classList.add('hidden');
      if (e.target.classList.contains('modal')) e.target.classList.add('hidden');
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(m => m.classList.add('hidden')); });
    const openGuide = e => { if (e) e.preventDefault(); openModal('modal-guide'); };
    $('#btnGuide').addEventListener('click', openGuide);
    $('#footerGuide').addEventListener('click', openGuide);
    $('#guideTabs').addEventListener('click', e => {
      const b = e.target.closest('[data-tab]');
      if (!b) return;
      $$('#guideTabs button').forEach(x => x.classList.toggle('active', x === b));
      $$('.guide-pane').forEach(p => p.classList.toggle('hidden', p.id !== b.dataset.tab));
    });
  }

  function bindNav() {
    $('#mainNav').addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      const v = b.dataset.view;
      if (v === 'edit') return; // openEdit で処理
      show(v);
      if (v === 'chat') renderChat();
      if (v === 'sharing') renderSharing();
    });
  }

  // ============================================================
  // 起動
  // ============================================================
  function init() {
    $$('[data-app-name]').forEach(el => { el.textContent = C.APP_NAME; });
    $$('[data-app-version]').forEach(el => { el.textContent = C.APP_VERSION; });
    document.title = C.APP_NAME;

    const rid = new URLSearchParams(location.search).get('r');
    if (rid) State.openAfterLogin = rid;

    Api.onAuthError = onAuthError;
    bindPwToggles(); bindAuth(); bindNav(); bindList(); bindEdit(); bindShare(); bindSharing();
    bindChat(); bindTts(); bindSettings(); bindModals();

    // 初回訪問時はガイドを表示
    if (!localStorage.getItem('ym_guide_seen')) {
      localStorage.setItem('ym_guide_seen', '1');
      setTimeout(() => openModal('modal-guide'), 600);
    }
    bootAuth();
  }

  document.addEventListener('DOMContentLoaded', init);

  return { toast, State };
})();
