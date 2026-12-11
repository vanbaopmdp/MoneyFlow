/**
 * Đăng nhập bằng email + mã PIN 6 số.
 * - PIN lưu dạng băm HMAC-SHA256 (muối riêng từng người + khóa bí mật trong Script Properties).
 * - Vé đăng nhập (token) ký HMAC, gồm: thành viên, token_ver, hạn, giữ đăng nhập, NGÀY MỞ KHÓA.
 *   "Giữ đăng nhập": vé không hết hạn; không giữ: hạn 12 giờ.
 * - Khóa theo ngày: vé chỉ dùng được trong ngày (giờ VN) đã mở khóa. Sang ngày mới, máy chủ
 *   từ chối (locked) cho tới khi nhập lại mã PIN (lệnh unlock) → cấp vé mới cho ngày hôm nay.
 * - Đổi PIN / khóa thành viên / đổi email → mọi vé cũ hết hiệu lực (token_ver).
 * - Sai PIN 5 lần → khóa 15 phút (áp dụng cả đăng nhập lẫn mở khóa).
 * - Quên PIN: mã 6 số gửi tới email thành viên, hạn 10 phút.
 */
function secret_() {
  var p = PropertiesService.getScriptProperties();
  var s = p.getProperty('AUTH_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('AUTH_SECRET', s); }
  return s;
}

function hmac_(text) {
  var bytes = Utilities.computeHmacSha256Signature(text, secret_());
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function hashPin_(pin, salt) { return hmac_('pin|' + salt + '|' + pin); }

function memberByEmail_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return null;
  var rs = rows_('Members');
  for (var i = 0; i < rs.length; i++) if (rs[i].email.toLowerCase() === email && rs[i].active) return rs[i];
  return null;
}

function dayKey_() { return Utilities.formatDate(new Date(), TZ, 'yyyyMMdd'); }

function makeToken_(m, remember) {
  var ms = remember ? LIMITS.rememberDays * 86400000 : LIMITS.shortHours * 3600000;
  var payload = [m.id, m.token_ver || 0, Date.now() + ms, remember ? 1 : 0, dayKey_()].join('.');
  return payload + '.' + hmac_('tok|' + payload);
}

function tokenParts_(token) {
  var parts = String(token || '').split('.');
  if (parts.length !== 6) throw authFail_();
  var payload = parts.slice(0, 5).join('.');
  if (hmac_('tok|' + payload) !== parts[5]) throw authFail_();
  if (Number(parts[2]) < Date.now()) throw authFail_();
  return { id: parts[0], ver: parts[1], exp: Number(parts[2]), remember: parts[3] === '1', day: parts[4] };
}

/* Thành viên của vé (chưa xét ngày mở khóa). */
function tokenMember_(p) {
  var m = byId_('Members', p.id);
  if (!m || !m.active || String(m.token_ver || 0) !== p.ver) throw authFail_();
  return m;
}

/* Trả thành viên nếu vé hợp lệ VÀ đã mở khóa hôm nay. */
function verifyToken_(token) {
  var p = tokenParts_(token);
  var m = tokenMember_(p);
  if (p.day !== dayKey_()) throw lockFail_(m);
  return m;
}

function lockFail_(m) {
  var e = fail_('Nhập mã PIN để mở khóa MoneyFlow hôm nay.');
  e.locked = true; e.me = meInfo_(m);
  return e;
}

function authFail_() { var e = fail_('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'); e.auth = true; return e; }

function checkPin_(pin) {
  if (!new RegExp('^\\d{' + LIMITS.pinLen + '}$').test(String(pin || ''))) throw fail_('Mã PIN phải gồm đúng ' + LIMITS.pinLen + ' chữ số.');
}

function meInfo_(m) { return { id: m.id, name: m.name, role: m.role, email: m.email }; }

/* ===== Các lệnh không cần đăng nhập ===== */

function authLogin_(d) {
  var email = String(d.email || '').trim().toLowerCase();
  var cache = CacheService.getScriptCache();
  var failKey = 'fail_' + email;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= LIMITS.loginFails) throw fail_('Nhập sai quá ' + LIMITS.loginFails + ' lần. Vui lòng thử lại sau ' + LIMITS.lockMinutes + ' phút.');
  var m = memberByEmail_(email);
  var ok = m && m.pin_hash && hashPin_(String(d.pin || ''), m.pin_salt) === m.pin_hash;
  if (!ok) {
    cache.put(failKey, String(fails + 1), LIMITS.lockMinutes * 60);
    if (m && !m.pin_hash) throw fail_('Tài khoản chưa có mã PIN. Bấm "Lần đầu / Quên PIN" để nhận mã qua email.');
    throw fail_('Email hoặc mã PIN không đúng.');
  }
  cache.remove(failKey);
  return { token: makeToken_(m, d.remember !== false), me: meInfo_(m) };
}

/* Mở khóa trong ngày: vé cũ (đúng chữ ký, chưa bị thu hồi) + mã PIN → vé mới cho hôm nay. */
function authUnlock_(d, token) {
  var p = tokenParts_(token);
  var m = tokenMember_(p);
  var cache = CacheService.getScriptCache();
  var failKey = 'fail_' + m.email.toLowerCase();
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= LIMITS.loginFails) throw fail_('Nhập sai quá ' + LIMITS.loginFails + ' lần. Vui lòng thử lại sau ' + LIMITS.lockMinutes + ' phút.');
  if (!m.pin_hash || hashPin_(String(d.pin || ''), m.pin_salt) !== m.pin_hash) {
    cache.put(failKey, String(fails + 1), LIMITS.lockMinutes * 60);
    throw fail_('Mã PIN không đúng.' + (fails + 1 >= 3 ? ' Còn ' + (LIMITS.loginFails - fails - 1) + ' lần thử.' : ''));
  }
  cache.remove(failKey);
  return { token: makeToken_(m, p.remember), me: meInfo_(m) };
}

function authRequestCode_(d) {
  var email = String(d.email || '').trim().toLowerCase();
  var generic = { sent: true, message: 'Nếu email thuộc thành viên MoneyFlow, mã xác nhận đã được gửi. Kiểm tra hộp thư (cả mục Spam).' };
  var m = memberByEmail_(email);
  if (!m) return generic;
  sendCode_(m);
  return generic;
}

function sendCode_(m) {
  var cache = CacheService.getScriptCache();
  var email = m.email.toLowerCase();
  if (cache.get('codewait_' + email)) throw fail_('Vừa gửi mã. Vui lòng đợi 1 phút rồi thử lại.');
  var dayKey = 'codeday_' + email + '_' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
  var n = Number(cache.get(dayKey) || 0);
  if (n >= LIMITS.codesPerDay) throw fail_('Đã gửi quá ' + LIMITS.codesPerDay + ' mã trong hôm nay. Vui lòng thử lại vào ngày mai.');
  var code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('code_' + email, JSON.stringify({ h: hmac_('code|' + email + '|' + code), tries: 0 }), LIMITS.codeMinutes * 60);
  cache.put('codewait_' + email, '1', 60);
  cache.put(dayKey, String(n + 1), 86400);
  MailApp.sendEmail({
    to: m.email,
    subject: 'MoneyFlow – mã xác nhận ' + code,
    htmlBody: '<p>Xin chào ' + escHtml_(m.name) + ',</p><p>Mã xác nhận đặt mã PIN MoneyFlow của bạn là:</p>' +
      '<p style="font-size:28px;font-weight:700;letter-spacing:4px">' + code + '</p>' +
      '<p>Mã có hiệu lực trong ' + LIMITS.codeMinutes + ' phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>',
    name: APP_NAME
  });
}

function authSetPin_(d) {
  var email = String(d.email || '').trim().toLowerCase();
  checkPin_(d.pin);
  var cache = CacheService.getScriptCache();
  var raw = cache.get('code_' + email);
  if (!raw) throw fail_('Mã xác nhận đã hết hạn hoặc chưa được gửi. Vui lòng gửi lại mã.');
  var c = JSON.parse(raw);
  if (c.tries >= 5) { cache.remove('code_' + email); throw fail_('Nhập sai mã quá nhiều lần. Vui lòng gửi lại mã.'); }
  if (hmac_('code|' + email + '|' + String(d.code || '').trim()) !== c.h) {
    c.tries++;
    cache.put('code_' + email, JSON.stringify(c), LIMITS.codeMinutes * 60);
    throw fail_('Mã xác nhận không đúng.');
  }
  return withLock_(function () {
    var m = memberByEmail_(email);
    if (!m) throw fail_('Không tìm thấy thành viên.');
    cache.remove('code_' + email);
    cache.remove('fail_' + email);
    setPin_(m, String(d.pin), m.id, 'PIN_SET');
    return { token: makeToken_(byId_('Members', m.id), d.remember !== false), me: meInfo_(m) };
  });
}

function setPin_(m, pin, actor, action) {
  var salt = Utilities.getUuid();
  m.pin_salt = salt;
  m.pin_hash = hashPin_(pin, salt);
  m.token_ver = (Number(m.token_ver) || 0) + 1;
  m.updated_at = now_();
  update_('Members', m);
  log_(actor, action, 'MEM', m.id, null, '');
}

/* ===== Lệnh cần đăng nhập ===== */

function authChangePin_(me, d, token) {
  checkPin_(d.pin);
  if (hashPin_(String(d.old_pin || ''), me.pin_salt) !== me.pin_hash) throw fail_('Mã PIN hiện tại không đúng.');
  setPin_(me, String(d.pin), me.id, 'PIN_CHANGE');
  return { token: makeToken_(byId_('Members', me.id), tokenParts_(token).remember) };
}

function escHtml_(s) {
  return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
