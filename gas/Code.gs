/**
 * 予約まとめ帳 - Google Apps Script バックエンド
 * ------------------------------------------------------------
 * 機能：会員認証（仮パスワード発行・初回変更強制・再発行・ロック）
 *       予約CRUD / Google Drive保存・取得 / 公開権限（指定会員限定公開）
 *       スプレッドシート自動初期化 / ジオコーディング / Geminiプロキシ
 *       （任意）メール転送による自動取り込み
 *
 * スクリプトプロパティ（すべて任意。未設定なら自動作成・既定値）
 *   SPREADSHEET_ID   … DBスプレッドシートID（未設定なら自動作成）
 *   DRIVE_FOLDER_ID  … 添付保存先フォルダID（未設定なら自動作成）
 *   GEMINI_API_KEYS  … サーバー側Geminiキー（カンマ区切りで第1,第2,第3優先）
 *   APP_URL          … GitHub PagesのURL（メール本文に記載）
 *   SHOW_TEMP_PASSWORD_ON_SCREEN … 'true' で登録時に仮パスワードを画面にも表示
 *   IMPORT_ADDRESS   … メール転送取込用アドレス（例 yourname+yoyaku@gmail.com）
 *   IMPORT_MODEL     … 取込時のGeminiモデル（既定 gemini-flash-latest）
 *   PEPPER           … パスワードハッシュ用（自動生成。変更すると全員ログイン不可になるので注意）
 *
 * ⚠ コードを変更したら「デプロイ」→「デプロイを管理」→ 編集（鉛筆）→
 *    バージョン「新バージョン」→「デプロイ」で必ず新しいバージョンを発行してください。
 */

const APP_VERSION = 'v1.1.0';
const APP_NAME = '予約まとめ帳';

const SHEETS = {
  Users: ['userId', 'email', 'nickname', 'passHash', 'salt', 'tempHash', 'tempExpiresAt', 'mustChange',
    'status', 'failCount', 'lockedUntil', 'createdAt', 'updatedAt', 'lastLoginAt', 'altEmails'],
  Reservations: ['id', 'ownerId', 'title', 'category', 'startAt', 'endAt', 'place', 'address', 'lat', 'lng',
    'reservationNo', 'amount', 'currency', 'cancelDeadline', 'provider', 'contact', 'gmailQuery', 'sourceType',
    'driveFileId', 'driveFileName', 'driveFileMime', 'earthVideoUrl', 'earthEspUrl', 'memo', 'rawText',
    'visibility', 'sharedWith', 'createdAt', 'updatedAt', 'mailService', 'mailUrl'],
  Logs: ['at', 'userId', 'action', 'detail']
};

const EDITABLE_FIELDS = ['title', 'category', 'startAt', 'endAt', 'place', 'address', 'lat', 'lng', 'reservationNo',
  'amount', 'currency', 'cancelDeadline', 'provider', 'contact', 'gmailQuery', 'mailService', 'mailUrl', 'sourceType', 'driveFileId',
  'driveFileName', 'driveFileMime', 'earthVideoUrl', 'earthEspUrl', 'memo', 'rawText'];

const MAIL_SERVICES = ['gmail', 'yahoo_jp', 'yahoo_com', 'other'];
const SESSION_TTL_SEC = 21600;        // 6時間（CacheServiceの上限）
const MAX_FAIL = 5;                   // ログイン失敗でロックする回数
const LOCK_MINUTES = 15;
const TEMP_PW_HOURS_REGISTER = 24 * 7; // 登録時の仮パスワード有効期限
const TEMP_PW_HOURS_RESET = 24;        // 再発行時の仮パスワード有効期限
const HASH_ROUNDS = 500;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const PROPS = PropertiesService.getScriptProperties();
const CACHE = CacheService.getScriptCache();

// ============================================================
// エントリーポイント
// ============================================================
function doGet() {
  return json_({ ok: true, app: APP_NAME, version: APP_VERSION, message: 'API is running. Use POST.' });
}

function doPost(e) {
  let req = {};
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    ensureInit_();
    const fn = ROUTES[req.action];
    if (!fn) throw err_('不明な操作です: ' + req.action);
    return json_(Object.assign({ ok: true }, fn(req) || {}));
  } catch (ex) {
    console.error(req.action, ex && ex.stack || ex);
    return json_({ ok: false, error: (ex && ex.message) || String(ex), code: ex && ex.code });
  }
}

const ROUTES = {
  config: () => ({
    config: {
      version: APP_VERSION,
      importAddress: PROPS.getProperty('IMPORT_ADDRESS') || '',
      serverGemini: getServerKeys_().length > 0
    }
  }),
  register: register_,
  login: login_,
  logout: logout_,
  resetPassword: resetPassword_,
  changePassword: changePassword_,
  updateProfile: updateProfile_,
  me: req => { const u = requireUser_(req, true); return { user: publicUser_(u) }; },
  listMembers: listMembers_,
  listReservations: listReservations_,
  getReservation: getReservation_,
  saveReservation: saveReservation_,
  deleteReservation: deleteReservation_,
  setSharing: setSharing_,
  uploadFile: uploadFile_,
  getFile: getFile_,
  geocode: req => { requireUser_(req); return geocode_(String(req.query || '')); },
  geminiProxy: geminiProxy_
};

// ============================================================
// 初期化（スプレッドシート・フォルダ・ペッパー自動作成）
// ============================================================
/** エディタから一度実行すると権限承認と初期化が行われます */
function setup() {
  ensureInit_(true);
  Logger.log('スプレッドシート: ' + getSS_().getUrl());
  Logger.log('Driveフォルダ: ' + getRootFolder_().getUrl());
  Logger.log('初期化完了。続けて「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」で公開してください。');
}

let initDone_ = false;
function ensureInit_(force) {
  if (initDone_ && !force) return;
  if (!force && CACHE.get('init_ok_' + APP_VERSION)) { initDone_ = true; return; }
  Object.keys(SHEETS).forEach(getSheet_);
  getRootFolder_();
  getPepper_();
  CACHE.put('init_ok_' + APP_VERSION, '1', 3600);
  initDone_ = true;
}

function getSS_() {
  const id = PROPS.getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (!ss) ss = SpreadsheetApp.create(APP_NAME + '_DB');
  PROPS.setProperty('SPREADSHEET_ID', ss.getId());
  return ss;
}

const sheetCache_ = {};
function getSheet_(name) {
  if (sheetCache_[name]) return sheetCache_[name];
  const ss = getSS_();
  let sh = ss.getSheetByName(name);
  const headers = SHEETS[name];
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), Math.max(headers.length, 30)).setNumberFormat('@'); // すべて文字列で保存
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#ccfbf1');
    sh.setFrozenRows(1);
    const def = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
    if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  } else {
    const lastCol = sh.getLastColumn();
    const head = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0] : [];
    const missing = headers.filter(h => head.indexOf(h) < 0);
    if (missing.length) {
      sh.getRange(1, head.length + 1, sh.getMaxRows(), missing.length).setNumberFormat('@');
      sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground('#ccfbf1');
    }
  }
  sheetCache_[name] = sh;
  return sh;
}

function getRootFolder_() {
  const id = PROPS.getProperty('DRIVE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { throw err_('DRIVE_FOLDER_ID のフォルダにアクセスできません'); }
  }
  const f = DriveApp.createFolder(APP_NAME + '_添付ファイル');
  PROPS.setProperty('DRIVE_FOLDER_ID', f.getId());
  return f;
}

function getUserFolder_(userId) {
  const root = getRootFolder_();
  const it = root.getFoldersByName(userId);
  return it.hasNext() ? it.next() : root.createFolder(userId);
}

function getPepper_() {
  let p = PROPS.getProperty('PEPPER');
  if (!p) { p = Utilities.getUuid() + Utilities.getUuid(); PROPS.setProperty('PEPPER', p); }
  return p;
}

// ============================================================
// シート汎用
// ============================================================
function readAll_(name) {
  const sh = getSheet_(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const lastCol = sh.getLastColumn();
  const values = sh.getRange(1, 1, last, lastCol).getValues();
  const head = values[0];
  const out = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i].every(v => v === '')) continue;
    const o = { _row: i + 1 };
    head.forEach((h, j) => { o[h] = values[i][j] instanceof Date ? values[i][j].toISOString() : String(values[i][j]); });
    out.push(o);
  }
  return out;
}

function headerOf_(name) {
  const sh = getSheet_(name);
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
}

function safeCell_(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+@]/.test(s) || /^-[^\d]/.test(s)) s = "'" + s; // 数式インジェクション対策
  return s;
}

function writeRow_(name, obj, row) {
  const sh = getSheet_(name);
  const head = headerOf_(name);
  const values = [head.map(h => safeCell_(obj[h]))];
  const range = sh.getRange(row || sh.getLastRow() + 1, 1, 1, head.length);
  range.setNumberFormat('@').setValues(values); // 日付・番号の自動変換を防ぐ
}

function log_(userId, action, detail) {
  try { writeRow_('Logs', { at: nowIso_(), userId: userId || '', action: action, detail: detail || '' }); } catch (e) { /* ignore */ }
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw err_('サーバーが混み合っています。少し待って再度お試しください。');
  try { return fn(); } finally { lock.releaseLock(); }
}

// ============================================================
// 認証
// ============================================================
function hash_(password, salt) {
  const pepper = getPepper_();
  let s = salt + ':' + password + ':' + pepper;
  let bytes = null;
  for (let i = 0; i < HASH_ROUNDS; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
    s = Utilities.base64Encode(bytes) + salt;
  }
  return Utilities.base64Encode(bytes);
}

function randomString_(len, chars) {
  chars = chars || 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  while (out.length < len) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Math.random() + Date.now());
    for (let i = 0; i < bytes.length && out.length < len; i++) {
      const b = (bytes[i] + 256) % 256;
      if (b < Math.floor(256 / chars.length) * chars.length) out += chars[b % chars.length];
    }
  }
  return out;
}

function genTempPassword_() {
  let pw;
  do { pw = randomString_(10); } while (!/\d/.test(pw) || !/[A-Za-z]/.test(pw));
  return pw;
}

function findUserByEmail_(email) {
  email = String(email || '').trim().toLowerCase();
  return readAll_('Users').find(u => u.email === email) || null;
}
function parseAlt_(s) {
  return String(s || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
}

/** 転送取り込み用：ログイン用メール または 転送元アドレス（Yahoo!メール等）で会員を特定 */
function findUserBySender_(email) {
  email = String(email || '').trim().toLowerCase();
  const users = readAll_('Users');
  return users.find(u => u.email === email) || users.find(u => parseAlt_(u.altEmails).indexOf(email) >= 0) || null;
}

function findUserById_(id) { return readAll_('Users').find(u => u.userId === id) || null; }

function publicUser_(u) {
  return { userId: u.userId, email: u.email, nickname: u.nickname, mustChange: u.mustChange === 'TRUE', altEmails: parseAlt_(u.altEmails) };
}

function issueToken_(userId) {
  const token = Utilities.getUuid().replace(/-/g, '') + randomString_(16);
  CACHE.put('sess_' + token, userId, SESSION_TTL_SEC);
  return token;
}

/** セッション確認。allowMustChange=false の場合、仮パスワード状態では操作不可 */
function requireUser_(req, allowMustChange) {
  const token = String(req.token || '');
  if (!token) throw err_('ログインしてください', 'AUTH');
  const userId = CACHE.get('sess_' + token);
  if (!userId) throw err_('ログインの有効期限が切れました', 'AUTH');
  CACHE.put('sess_' + token, userId, SESSION_TTL_SEC); // スライディング延長
  const u = findUserById_(userId);
  if (!u || u.status !== 'active') throw err_('アカウントが無効です', 'AUTH');
  if (!allowMustChange && u.mustChange === 'TRUE') throw err_('パスワードの変更が必要です', 'MUST_CHANGE');
  return u;
}

function validEmail_(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254; }
function validPassword_(p) { return typeof p === 'string' && p.length >= 8 && p.length <= 128 && /[A-Za-z]/.test(p) && /\d/.test(p); }

function register_(req) {
  const email = String(req.email || '').trim().toLowerCase();
  const nickname = String(req.nickname || '').trim().slice(0, 30);
  if (req.agree !== true) throw err_('利用規約・免責事項への同意が必要です');
  if (!validEmail_(email)) throw err_('メールアドレスの形式が正しくありません');
  if (!nickname) throw err_('ニックネームを入力してください');

  return withLock_(() => {
    if (findUserByEmail_(email)) throw err_('このメールアドレスは既に登録されています。パスワードを忘れた場合は再発行してください。');
    const temp = genTempPassword_();
    const salt = randomString_(16);
    const now = nowIso_();
    const user = {
      userId: 'U' + Utilities.getUuid().replace(/-/g, '').slice(0, 12),
      email: email, nickname: nickname, passHash: '', salt: salt,
      tempHash: hash_(temp, salt),
      tempExpiresAt: new Date(Date.now() + TEMP_PW_HOURS_REGISTER * 3600000).toISOString(),
      mustChange: 'TRUE', status: 'active', failCount: '0', lockedUntil: '',
      createdAt: now, updatedAt: now, lastLoginAt: ''
    };
    writeRow_('Users', user);
    log_(user.userId, 'register', email);

    const mailed = sendTempPasswordMail_(email, nickname, temp, '会員登録ありがとうございます。', TEMP_PW_HOURS_REGISTER);
    const showOnScreen = PROPS.getProperty('SHOW_TEMP_PASSWORD_ON_SCREEN') === 'true';
    const res = {
      message: mailed
        ? '登録しました。仮パスワードをメールでお送りしました（迷惑メールフォルダもご確認ください）。'
        : '登録しました。' + (showOnScreen ? '' : 'ただしメール送信に失敗しました。管理者にお問い合わせください。')
    };
    if (showOnScreen) res.tempPassword = temp;
    return res;
  });
}

function sendTempPasswordMail_(email, nickname, temp, lead, hours) {
  const appUrl = PROPS.getProperty('APP_URL') || '';
  const body = [
    nickname + ' 様', '', lead, '', '仮パスワード： ' + temp,
    '（有効期限：' + (hours >= 48 ? Math.round(hours / 24) + '日' : hours + '時間') + '）', '',
    '仮パスワードでログインすると、パスワード変更画面が表示されます。新しいパスワードを設定してください。',
    appUrl ? 'ログイン：' + appUrl : '', '',
    '※ このメールに心当たりがない場合は破棄してください。', '— ' + APP_NAME
  ].join('\n');
  try {
    MailApp.sendEmail({ to: email, subject: '【' + APP_NAME + '】仮パスワードのお知らせ', body: body, name: APP_NAME });
    return true;
  } catch (e) {
    console.error('mail failed', e);
    return false;
  }
}

function login_(req) {
  const email = String(req.email || '').trim().toLowerCase();
  const password = String(req.password || '');
  return withLock_(() => {
    const u = findUserByEmail_(email);
    if (!u || u.status !== 'active') {
      Utilities.sleep(400);
      throw err_('メールアドレスまたはパスワードが正しくありません');
    }
    if (u.lockedUntil && new Date(u.lockedUntil) > new Date()) {
      const min = Math.ceil((new Date(u.lockedUntil) - new Date()) / 60000);
      throw err_('ログイン失敗が続いたためロック中です。約' + min + '分後に再度お試しください。');
    }
    const h = hash_(password, u.salt);
    let ok = false, viaTemp = false;
    if (u.passHash && h === u.passHash) ok = true;
    else if (u.tempHash && h === u.tempHash && u.tempExpiresAt && new Date(u.tempExpiresAt) > new Date()) { ok = true; viaTemp = true; }

    if (!ok) {
      const fc = (Number(u.failCount) || 0) + 1;
      u.failCount = String(fc);
      if (fc >= MAX_FAIL) { u.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString(); u.failCount = '0'; }
      u.updatedAt = nowIso_();
      writeRow_('Users', u, u._row);
      log_(u.userId, 'login_fail', '');
      throw err_('メールアドレスまたはパスワードが正しくありません' + (fc >= MAX_FAIL ? '（' + LOCK_MINUTES + '分間ロックしました）' : ''));
    }
    u.failCount = '0'; u.lockedUntil = ''; u.lastLoginAt = nowIso_(); u.updatedAt = nowIso_();
    if (viaTemp) u.mustChange = 'TRUE';
    writeRow_('Users', u, u._row);
    log_(u.userId, 'login', viaTemp ? 'temp' : '');
    return { token: issueToken_(u.userId), user: publicUser_(u) };
  });
}

function logout_(req) {
  if (req.token) CACHE.remove('sess_' + req.token);
  return {};
}

function resetPassword_(req) {
  const email = String(req.email || '').trim().toLowerCase();
  const generic = { message: '登録されているメールアドレスの場合、仮パスワードをお送りしました。メールをご確認ください。' };
  if (!validEmail_(email)) return generic;
  if (CACHE.get('rp_' + email)) return generic; // 3分以内の連打は無視
  CACHE.put('rp_' + email, '1', 180);
  return withLock_(() => {
    const u = findUserByEmail_(email);
    if (!u || u.status !== 'active') return generic;
    const temp = genTempPassword_();
    u.tempHash = hash_(temp, u.salt);
    u.tempExpiresAt = new Date(Date.now() + TEMP_PW_HOURS_RESET * 3600000).toISOString();
    u.lockedUntil = ''; u.failCount = '0'; u.updatedAt = nowIso_();
    // ※ 現在のパスワードは仮パスワードで変更するまで有効（第三者による嫌がらせ再発行対策）
    writeRow_('Users', u, u._row);
    sendTempPasswordMail_(u.email, u.nickname, temp, 'パスワード再発行のご依頼を受け付けました。', TEMP_PW_HOURS_RESET);
    log_(u.userId, 'reset_password', '');
    return generic;
  });
}

function changePassword_(req) {
  const u0 = requireUser_(req, true);
  const cur = String(req.currentPassword || '');
  const nw = String(req.newPassword || '');
  if (!validPassword_(nw)) throw err_('新しいパスワードは8文字以上で、英字と数字を含めてください');
  if (cur === nw) throw err_('現在と異なるパスワードを設定してください');
  return withLock_(() => {
    const u = findUserById_(u0.userId);
    const h = hash_(cur, u.salt);
    const okMain = u.passHash && h === u.passHash;
    const okTemp = u.tempHash && h === u.tempHash && new Date(u.tempExpiresAt) > new Date();
    if (!okMain && !okTemp) throw err_('現在のパスワード（仮パスワード）が正しくありません');
    u.passHash = hash_(nw, u.salt);
    u.tempHash = ''; u.tempExpiresAt = ''; u.mustChange = 'FALSE'; u.updatedAt = nowIso_();
    writeRow_('Users', u, u._row);
    log_(u.userId, 'change_password', '');
    return { user: publicUser_(u) };
  });
}

/** 転送元メールアドレス（Yahoo!メール等）の登録 */
function updateProfile_(req) {
  const me = requireUser_(req);
  let list = Array.isArray(req.altEmails) ? req.altEmails.map(x => String(x).trim().toLowerCase()).filter(Boolean) : [];
  list = list.filter((x, i) => list.indexOf(x) === i);
  if (list.length > 3) throw err_('転送元アドレスは3件までです');
  list.forEach(x => { if (!validEmail_(x)) throw err_('メールアドレスの形式が正しくありません：' + x); });
  return withLock_(() => {
    const users = readAll_('Users');
    list.forEach(x => {
      const dup = users.find(u => u.userId !== me.userId && (u.email === x || parseAlt_(u.altEmails).indexOf(x) >= 0));
      if (dup) throw err_(x + ' は他の会員が使用しています');
    });
    const u = users.find(x => x.userId === me.userId);
    u.altEmails = list.join(',');
    u.updatedAt = nowIso_();
    writeRow_('Users', u, u._row);
    log_(me.userId, 'update_profile', u.altEmails);
    return { user: publicUser_(u) };
  });
}

function maskEmail_(e) {
  const p = String(e).split('@');
  if (p.length !== 2) return '';
  return p[0].slice(0, 1) + '***@' + p[1];
}

function listMembers_(req) {
  const me = requireUser_(req);
  const members = readAll_('Users')
    .filter(u => u.status === 'active' && u.userId !== me.userId)
    .map(u => ({ userId: u.userId, nickname: u.nickname, emailMasked: maskEmail_(u.email) }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, 'ja'));
  return { members: members };
}

// ============================================================
// 予約 CRUD ・ 公開権限
// ============================================================
function parseShared_(s) {
  try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function canView_(r, userId) {
  if (r.ownerId === userId) return true;
  return r.visibility === 'shared' && parseShared_(r.sharedWith).indexOf(userId) >= 0;
}

function toClient_(r, me, nickMap, full) {
  const isOwner = r.ownerId === me.userId;
  const o = {};
  SHEETS.Reservations.forEach(h => { if (h !== 'rawText' && h !== 'sharedWith') o[h] = r[h] || ''; });
  o.isOwner = isOwner;
  o.ownerNickname = nickMap[r.ownerId] || '';
  o.sharedWith = isOwner ? parseShared_(r.sharedWith) : []; // 共有相手の一覧は登録者のみ参照可
  if (full && isOwner) o.rawText = r.rawText || '';
  return o;
}

function nickMap_() {
  const m = {};
  readAll_('Users').forEach(u => { m[u.userId] = u.nickname; });
  return m;
}

function listReservations_(req) {
  const me = requireUser_(req);
  const nm = nickMap_();
  const items = readAll_('Reservations').filter(r => canView_(r, me.userId)).map(r => toClient_(r, me, nm, false));
  return { items: items };
}

function getReservation_(req) {
  const me = requireUser_(req);
  const r = readAll_('Reservations').find(x => x.id === String(req.id || ''));
  if (!r || !canView_(r, me.userId)) throw err_('予約が見つからないか、閲覧権限がありません');
  return { item: toClient_(r, me, nickMap_(), true) };
}

function saveReservation_(req) {
  const me = requireUser_(req);
  const input = req.item || {};
  if (!String(input.title || '').trim()) throw err_('タイトルは必須です');
  if (!String(input.startAt || '').trim()) throw err_('開始日時は必須です');

  return withLock_(() => {
    const now = nowIso_();
    let r, row = null, isNew = false;
    if (input.id) {
      r = readAll_('Reservations').find(x => x.id === String(input.id));
      if (!r) throw err_('予約が見つかりません');
      if (r.ownerId !== me.userId) throw err_('この予約を編集する権限がありません');
      row = r._row;
    } else {
      isNew = true;
      r = {
        id: 'R' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyMMddHHmmss') + randomString_(4),
        ownerId: me.userId, visibility: 'private', sharedWith: '[]', createdAt: now // デフォルト非公開
      };
    }
    const addrBefore = (r.address || '') + '|' + (r.place || '');
    const coordBefore = (r.lat || '') + ',' + (r.lng || '');
    EDITABLE_FIELDS.forEach(k => {
      if (input[k] === undefined) return;
      let v = String(input[k] === null ? '' : input[k]);
      v = k === 'rawText' ? v.slice(0, 20000) : v.slice(0, 2000);
      r[k] = v;
    });
    if (r.mailService && MAIL_SERVICES.indexOf(r.mailService) < 0) r.mailService = 'other';
    if (r.mailUrl && !/^https?:\/\//i.test(r.mailUrl)) r.mailUrl = ''; // javascript: 等を拒否
    // 添付ファイルIDは本人のフォルダ内のものだけ許可
    if (input.driveFileId && !isNew && input.driveFileId !== r.driveFileId) assertOwnFile_(input.driveFileId, me.userId);
    if (input.driveFileId && isNew) assertOwnFile_(input.driveFileId, me.userId);

    // 住所が変わった／座標が空 → 自動ジオコーディング
    const addrChanged = ((r.address || '') + '|' + (r.place || '')) !== addrBefore;
    const coordEditedByUser = !isNew && ((r.lat || '') + ',' + (r.lng || '')) !== coordBefore;
    const noCoord = !r.lat || !r.lng;
    if ((r.address || r.place) && (noCoord || (addrChanged && !coordEditedByUser && !isNew))) {
      const g = geocode_(r.address || r.place);
      if (g.found) { r.lat = String(g.lat); r.lng = String(g.lng); }
    }
    r.updatedAt = now;
    writeRow_('Reservations', r, row);
    log_(me.userId, isNew ? 'create' : 'update', r.id);
    const nm = {}; nm[me.userId] = me.nickname;
    return { item: toClient_(r, me, nm, true) };
  });
}

function assertOwnFile_(fileId, userId) {
  try {
    const f = DriveApp.getFileById(fileId);
    const parents = f.getParents();
    while (parents.hasNext()) { if (parents.next().getName() === userId) return; }
  } catch (e) { /* fallthrough */ }
  throw err_('添付ファイルが不正です');
}

function deleteReservation_(req) {
  const me = requireUser_(req);
  return withLock_(() => {
    const r = readAll_('Reservations').find(x => x.id === String(req.id || ''));
    if (!r) throw err_('予約が見つかりません');
    if (r.ownerId !== me.userId) throw err_('この予約を削除する権限がありません');
    if (r.driveFileId) { try { DriveApp.getFileById(r.driveFileId).setTrashed(true); } catch (e) { /* ignore */ } }
    getSheet_('Reservations').deleteRow(r._row);
    log_(me.userId, 'delete', r.id);
    return {};
  });
}

function setSharing_(req) {
  const me = requireUser_(req);
  return withLock_(() => {
    const r = readAll_('Reservations').find(x => x.id === String(req.id || ''));
    if (!r) throw err_('予約が見つかりません');
    if (r.ownerId !== me.userId) throw err_('公開範囲は登録者のみ変更できます');
    const active = {};
    readAll_('Users').forEach(u => { if (u.status === 'active') active[u.userId] = true; });
    let ids = Array.isArray(req.sharedWith) ? req.sharedWith.map(String) : [];
    ids = ids.filter((id, i) => active[id] && id !== me.userId && ids.indexOf(id) === i).slice(0, 100);
    const vis = req.visibility === 'shared' && ids.length ? 'shared' : 'private';
    r.visibility = vis;
    r.sharedWith = JSON.stringify(vis === 'shared' ? ids : []);
    r.updatedAt = nowIso_();
    writeRow_('Reservations', r, r._row);
    log_(me.userId, 'share', r.id + ' ' + vis + ' ' + r.sharedWith);
    return { item: toClient_(r, me, nickMap_(), false) };
  });
}

// ============================================================
// Google Drive
// ============================================================
function uploadFile_(req) {
  const me = requireUser_(req);
  const data = String(req.data || '');
  if (!data) throw err_('ファイルが空です');
  const bytes = Utilities.base64Decode(data);
  if (bytes.length > MAX_FILE_BYTES) throw err_('ファイルが大きすぎます（20MBまで）');
  const name = String(req.name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  const mime = String(req.mimeType || 'application/octet-stream');
  const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss');
  const file = getUserFolder_(me.userId).createFile(Utilities.newBlob(bytes, mime, stamp + '_' + name));
  // 共有設定は変更しない（スクリプト所有者のみ）。閲覧はアプリ経由（getFile）で権限チェックして返す
  log_(me.userId, 'upload', file.getId());
  return { fileId: file.getId(), name: name, mimeType: mime };
}

function getFile_(req) {
  const me = requireUser_(req);
  const fileId = String(req.fileId || '');
  const r = readAll_('Reservations').find(x => x.driveFileId === fileId);
  if (!r || !canView_(r, me.userId)) throw err_('ファイルを閲覧する権限がありません');
  const file = DriveApp.getFileById(fileId);
  if (file.getSize() > MAX_FILE_BYTES) throw err_('ファイルが大きすぎて表示できません');
  const blob = file.getBlob();
  return { name: r.driveFileName || file.getName(), mimeType: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// ============================================================
// ジオコーディング（Apps Script 組み込み Maps サービス）
// ============================================================
function geocode_(query) {
  query = String(query || '').trim();
  if (!query) return { found: false };
  const key = 'geo_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, query, Utilities.Charset.UTF_8));
  const c = CACHE.get(key);
  if (c) return JSON.parse(c);
  let out = { found: false };
  try {
    const res = Maps.newGeocoder().setLanguage('ja').setRegion('jp').geocode(query);
    if (res.status === 'OK' && res.results && res.results.length) {
      const loc = res.results[0].geometry.location;
      out = { found: true, lat: loc.lat, lng: loc.lng, formattedAddress: res.results[0].formatted_address };
    }
  } catch (e) { console.warn('geocode failed', e); }
  CACHE.put(key, JSON.stringify(out), 21600);
  return out;
}

// ============================================================
// Gemini（サーバー側キー：第1→第2→第3 フォールバック）
// ============================================================
function getServerKeys_() {
  const list = (PROPS.getProperty('GEMINI_API_KEYS') || '').split(',').map(s => s.trim()).filter(Boolean);
  ['GEMINI_API_KEY_1', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY'].forEach(k => {
    const v = (PROPS.getProperty(k) || '').trim();
    if (v && list.indexOf(v) < 0) list.push(v);
  });
  return list;
}

function callGemini_(model, body) {
  if (!/^[\w.\-]+$/.test(model)) throw err_('モデル名が不正です');
  const keys = getServerKeys_();
  if (!keys.length) throw err_('Gemini APIキーが設定されていません（⚙️設定 または GASのスクリプトプロパティ GEMINI_API_KEYS）');
  let lastErr = '';
  for (let i = 0; i < keys.length; i++) {
    let b = body;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-goog-api-key': keys[i] }, payload: JSON.stringify(b)
      });
      const code = res.getResponseCode();
      const text = res.getContentText();
      if (code === 200) return JSON.parse(text);
      let msg = text;
      try { msg = JSON.parse(text).error.message; } catch (e) { /* raw */ }
      lastErr = 'Gemini ' + code + ': ' + msg;
      const keyProblem = /api key|api_key|permission|quota|billing|exhausted|expired/i.test(msg);
      // 思考設定非対応 → 外して同じキーで再送
      if (code === 400 && !keyProblem && b.generationConfig && b.generationConfig.thinkingConfig && attempt === 0) {
        b = JSON.parse(JSON.stringify(b));
        delete b.generationConfig.thinkingConfig;
        continue;
      }
      const retryable = [401, 403, 429, 500, 502, 503, 504].indexOf(code) >= 0 || (code === 400 && keyProblem);
      if (!retryable) throw err_(lastErr);
      console.warn('サーバーキー第' + (i + 1) + '優先で失敗 → 次へ: ' + lastErr);
      break;
    }
  }
  throw err_(lastErr || 'Gemini呼び出しに失敗しました');
}

function geminiProxy_(req) {
  requireUser_(req);
  // 簡易レート制限：1ユーザー1分あたり30回
  const k = 'gq_' + String(req.token).slice(0, 20) + '_' + Math.floor(Date.now() / 60000);
  const n = Number(CACHE.get(k) || 0) + 1;
  CACHE.put(k, String(n), 120);
  if (n > 30) throw err_('AIの利用回数が多すぎます。1分ほど待ってください。');
  return { data: callGemini_(String(req.model || ''), req.body || {}) };
}

// ============================================================
// （任意）メール転送による自動取り込み
//   1) スクリプトプロパティ IMPORT_ADDRESS に、このGASの所有者Gmailの
//      エイリアス（例 yourname+yoyaku@gmail.com）を設定
//   2) エディタで setupImportTrigger を一度実行（10分ごとに取込）
//   3) 会員は「登録メールアドレス」または⚙️設定で登録した「転送元アドレス」
//      （Yahoo!メール等）から IMPORT_ADDRESS 宛に確認メールを転送
// ============================================================
function setupImportTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'importForwardedMails') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('importForwardedMails').timeBased().everyMinutes(10).create();
  Logger.log('メール取り込みトリガーを設定しました（10分ごと）');
}

function importForwardedMails() {
  const addr = PROPS.getProperty('IMPORT_ADDRESS');
  if (!addr) { Logger.log('IMPORT_ADDRESS が未設定です'); return; }
  ensureInit_();
  const doneLabel = GmailApp.getUserLabelByName('予約取込_済') || GmailApp.createLabel('予約取込_済');
  const ngLabel = GmailApp.getUserLabelByName('予約取込_未登録') || GmailApp.createLabel('予約取込_未登録');
  const threads = GmailApp.search('to:' + addr + ' is:unread newer_than:14d', 0, 20);
  const model = PROPS.getProperty('IMPORT_MODEL') || 'gemini-flash-latest';

  threads.forEach(th => {
    th.getMessages().forEach(m => {
      if (!m.isUnread()) return;
      const from = (String(m.getFrom()).match(/<([^>]+)>/) || [null, m.getFrom()])[1].trim().toLowerCase();
      const user = findUserBySender_(from);
      if (!user || user.status !== 'active') { m.markRead(); th.addLabel(ngLabel); return; }
      try {
        const subject = m.getSubject();
        const body = m.getPlainBody().slice(0, 30000);
        const data = extractOnServer_(model, subject + '\n' + body);
        const file = getUserFolder_(user.userId).createFile(
          Utilities.newBlob('件名: ' + subject + '\n差出人: ' + m.getFrom() + '\n日時: ' + m.getDate() + '\n\n' + body,
            'text/plain', Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss') + '_mail.txt'));
        const now = nowIso_();
        const r = {
          id: 'R' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyMMddHHmmss') + randomString_(4),
          ownerId: user.userId, visibility: 'private', sharedWith: '[]', createdAt: now, updatedAt: now,
          sourceType: 'mail-forward', driveFileId: file.getId(), driveFileName: file.getName(), driveFileMime: 'text/plain',
          rawText: body.slice(0, 20000)
        };
        ['title', 'category', 'startAt', 'endAt', 'place', 'address', 'reservationNo', 'amount', 'currency',
          'cancelDeadline', 'provider', 'contact', 'gmailQuery', 'memo'].forEach(k => {
          if (data[k] !== undefined && data[k] !== null) r[k] = String(data[k]).slice(0, 2000);
        });
        r.mailService = guessMailService_(from);
        if (!r.title) r.title = subject.slice(0, 120) || '転送された予約';
        if (!r.gmailQuery) r.gmailQuery = subject.replace(/^(fwd?|転送)\s*[:：]\s*/i, '').slice(0, 60);
        if (r.address || r.place) {
          const g = geocode_(r.address || r.place);
          if (g.found) { r.lat = String(g.lat); r.lng = String(g.lng); }
        }
        withLock_(() => writeRow_('Reservations', r));
        log_(user.userId, 'import_mail', r.id);
        m.markRead();
        th.addLabel(doneLabel);
      } catch (e) {
        console.error('import failed', e);
      }
    });
  });
}

function guessMailService_(addr) {
  const d = String(addr).split('@')[1] || '';
  if (/^(gmail\.com|googlemail\.com)$/.test(d)) return 'gmail';
  if (/(^|\.)(yahoo\.co\.jp|ymail\.ne\.jp)$/.test(d)) return 'yahoo_jp';
  if (/(^|\.)(yahoo\.com|ymail\.com|rocketmail\.com)$/.test(d) || /^yahoo\./.test(d)) return 'yahoo_com';
  return 'other';
}

function extractOnServer_(model, text) {
  const d = new Date();
  const today = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd');
  const prompt = '予約確認メールから情報を抽出し、次のキーを持つJSONのみを出力してください（説明不要、不明は空文字）。' +
    'title, category(宿泊|飲食|交通|イベント|観光|医療|美容|買い物|その他), startAt(YYYY-MM-DDTHH:mm), endAt, place, address, ' +
    'reservationNo, amount(数値), currency, cancelDeadline(YYYY-MM-DDTHH:mm), provider, contact, gmailQuery, memo(100字以内)。' +
    '年が無い日付は今日(' + today + ')以降で最も近い日付と解釈。\n--- メール ---\n' + text;
  const res = callGemini_(model, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
  });
  const parts = (((res.candidates || [])[0] || {}).content || {}).parts || [];
  const out = parts.filter(p => p.text && !p.thought).map(p => p.text).join('').replace(/^```(?:json)?|```$/g, '').trim();
  try { return JSON.parse(out); } catch (e) { const m = out.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : {}; }
}

// ============================================================
// ユーティリティ
// ============================================================
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function err_(msg, code) { const e = new Error(msg); if (code) e.code = code; return e; }
function nowIso_() { return new Date().toISOString(); }

/** 管理用：会員を利用停止にする（エディタで email を書き換えて実行） */
function adminSuspendUser() {
  const email = 'someone@example.com';
  const u = findUserByEmail_(email);
  if (!u) { Logger.log('見つかりません'); return; }
  u.status = 'suspended'; u.updatedAt = nowIso_();
  writeRow_('Users', u, u._row);
  Logger.log(email + ' を利用停止にしました');
}
