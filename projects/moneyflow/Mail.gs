/**
 * Giai đoạn 6 – phần ĐỌC email thông báo Vietcombank (VCBDigibank@info.vietcombank.com.vn).
 *
 * Đọc RIÊNG từng hộp thư (VCB_MAILBOXES: vanbaopmdp@gmail.com và amilygaming2001@gmail.com) bằng Gmail API.
 * Apps Script chỉ có GmailApp cho hộp thư của chủ script, nên mỗi hộp thư được cấp quyền đọc (gmail.readonly)
 * một lần, lưu refresh token trong Script Properties (xem docs/VCB_GMAIL.md):
 *   GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET   OAuth client dùng chung
 *   GMAIL_RT_<địa chỉ gmail>               refresh token của từng hộp thư
 *
 * Mỗi email lưu vào bảng ImportQueue (nguyên văn trong raw, trường đã tách trong parsed, hộp thư trong parsed.mailbox).
 * Giao dịch được tạo ở bước vcbCreateTx_ (chạy tay, theo Settings.vcb_auto_create, hoặc khi bấm tải lại trong app).
 *
 * Chống trùng: mỗi email chỉ ghi một lần (theo số lệnh giao dịch, nếu không đọc được thì theo mã thư Gmail kèm hộp thư).
 */
var VCB_FROM = 'from:info.vietcombank.com.vn';
var VCB_MAX_MESSAGES = 300;                           /* tối đa mỗi hộp thư mỗi lần đọc */
var VCB_RAW_MAX = 20000;
var GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/* Trigger mỗi 10 phút, hoặc chạy tay trong trình soạn thảo: đọc email VCB từ ngày 1 của THÁNG HIỆN TẠI ở cả 2 hộp thư
   (riêng ngày 1 đọc thêm ngày cuối tháng trước để không sót mail đến trễ lúc giao tháng). */
function docMailVcb() {
  try {
    var r = vcbSync_(vcbMonthQuery_(), String(getSetting_('vcb_auto_create')).toUpperCase() === 'TRUE');
    console.log(r.message);
    if (r.errors.length && !r.connected) throw new Error(r.errors.join(' | ')); /* không đọc được hộp thư nào: để lần chạy báo lỗi */
    if (r.errors.length) vcbWarn_(r.errors.join(' | '));                        /* một hộp thư hỏng: ghi ErrorLogs (giới hạn tần suất) */
    return r.message;
  } catch (e) {
    console.error(e);
    try { withLock_(function () { logError_('SYSTEM', 'docMailVcb', e); }); } catch (e2) { console.error(e2); }
    throw e;
  }
}

/* Nút tải lại ở Tổng quan: đọc email VCB từ ngày 1 của THÁNG HIỆN TẠI (giờ Việt Nam) ở cả 2 hộp thư (ngày 1 đọc thêm ngày cuối tháng trước),
   rồi tạo / ghép giao dịch từ các biên lai mới. Lỗi một hộp thư không chặn hộp thư kia. */
function syncMail_() {
  var r = vcbSync_(vcbMonthQuery_(), true);
  return {
    message: r.summary, errors: r.errors, connected: r.connected, mailboxes: VCB_MAILBOXES.length,
    month: Utilities.formatDate(new Date(), TZ, 'MM/yyyy'),
    new_mails: r.saved, created: r.created, merged: r.merged
  };
}

/* Mốc bắt đầu đọc mail: 0h ngày 1 tháng hiện tại (giờ VN). Riêng ngày 1: lùi về 0h ngày cuối tháng trước,
   để mail của giao dịch cuối tháng đến trễ (sau 0h) không bị sót. Đọc lại không sợ trùng (chống trùng theo số lệnh). */
function vcbMonthStart_(now) {
  now = now || new Date();
  var first = Utilities.parseDate(Utilities.formatDate(now, TZ, 'yyyy-MM') + '-01 00:00:00', TZ, 'yyyy-MM-dd HH:mm:ss');
  if (Utilities.formatDate(now, TZ, 'dd') === '01') first = new Date(first.getTime() - 86400000);
  return first;
}
function vcbMonthQuery_(now) {
  return VCB_FROM + ' after:' + Math.floor(vcbMonthStart_(now).getTime() / 1000);
}
/* "2026-12-02 17:31" → "02/12/2026 17:31" (chữ hiển thị; dữ liệu lưu trong Sheet vẫn yyyy-MM-dd để sắp xếp, lọc). */
function vcbDmy_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(String(s || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] + m[4] : String(s || '');
}

/* Đọc mail (ngoài khóa, chậm) → ghi ImportQueue và (nếu create) tạo giao dịch (trong khóa).
   Trả {message, summary, errors[], connected, saved, created, merged}. */
function vcbSync_(query, create) {
  var f = vcbFetchAll_(query, vcbKnown_());
  var saved = { saved: 0, errors: 0, skipped: 0 }, made = { created: 0, merged: 0, dup: 0, wait: 0, fee: 0 };
  if (f.found.length) saved = withLock_(function () { return vcbSaveCount_(f.found); });
  if (create && f.connected) made = withLock_(vcbCreateCount_);
  var msg = f.found.length ? vcbSaveText_(saved) : 'Không có email VCB mới.';
  if (create && f.connected) msg += ' ' + vcbCreateText_(made);
  if (f.errors.length) msg += ' Lỗi: ' + f.errors.join(' | ');
  return {
    message: msg, summary: vcbSummaryText_(saved, made), errors: f.errors, connected: f.connected,
    saved: saved.saved, created: made.created, merged: made.merged
  };
}

/* Ghi lỗi một phần (một hộp thư hỏng) vào ErrorLogs, tối đa 1 lần / 6 giờ cho cùng nội dung (tránh đầy log do trigger). */
function vcbWarn_(text) {
  try {
    var c = CacheService.getScriptCache();
    if (c.get('vcb_warn') === text) return;
    c.put('vcb_warn', text, 21600);
    withLock_(function () { logError_('SYSTEM', 'docMailVcb', new Error(text)); });
  } catch (e) { console.error(e); }
}

/* Câu ngắn hiện ở thông báo trên app. */
function vcbSummaryText_(s, m) {
  var parts = [];
  var n = (m.created || 0) + (m.merged || 0);
  if (n) parts.push(n + ' giao dịch từ email VCB' + (m.merged ? ' (' + m.merged + ' ghép với giao dịch nhập tay)' : ''));
  if (s.errors) parts.push(s.errors + ' email chưa đọc được');
  if (m.wait) parts.push(m.wait + ' biên lai chưa xử lý được');
  return parts.length ? 'Đã cập nhật: ' + parts.join(', ') + '.' : 'Đã cập nhật, không có giao dịch VCB mới.';
}

/* Chạy tay trong trình soạn thảo để thử, hoặc để trigger gọi. */
function taoGiaoDichTuMail() {
  try {
    var msg = withLock_(vcbCreateTx_);
    console.log(msg);
    return msg;
  } catch (e) {
    console.error(e);
    try { withLock_(function () { logError_('SYSTEM', 'taoGiaoDichTuMail', e); }); } catch (e2) { console.error(e2); }
    throw e;
  }
}

/* Tạo trigger đọc email mỗi 10 phút (chủ tài khoản chạy 1 lần; chạy lại không tạo thêm). */
function caiTrigDocMail() {
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'docMailVcb'; });
  if (!has) ScriptApp.newTrigger('docMailVcb').timeBased().everyMinutes(10).create();
  return has ? 'Trigger đọc email VCB đã có sẵn.' : 'Đã tạo trigger đọc email VCB mỗi 10 phút.';
}

/* Chạy tay để kiểm tra đã kết nối đủ 2 hộp thư chưa (không ghi gì vào dữ liệu). */
function kiemTraGmail() {
  var out = VCB_MAILBOXES.map(function (box) {
    try {
      var token = gmailToken_(box);
      gmailCheckBox_(box, token);
      return box + ': OK';
    } catch (e) { return box + ': LỖI – ' + e.message; }
  }).join('\n');
  console.log(out);
  return out;
}

/* ---------- Gmail API (mỗi hộp thư một token) ---------- */

/* Access token của một hộp thư, lấy từ refresh token; giữ trong cache ~50 phút. */
function gmailToken_(box) {
  var cache = CacheService.getScriptCache(), ck = 'gmail_at_' + box;
  var cached = cache.get(ck);
  if (cached) return cached;
  var p = PropertiesService.getScriptProperties();
  var cid = p.getProperty('GMAIL_CLIENT_ID'), cs = p.getProperty('GMAIL_CLIENT_SECRET'), rt = p.getProperty('GMAIL_RT_' + box);
  if (!cid || !cs) throw new Error('Chưa cấu hình GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET trong Script Properties');
  if (!rt) throw new Error('Chưa kết nối hộp thư ' + box + ' (thiếu GMAIL_RT_' + box + ' trong Script Properties)');
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post', muteHttpExceptions: true,
    payload: { client_id: cid, client_secret: cs, refresh_token: rt, grant_type: 'refresh_token' }
  });
  var j = {};
  try { j = JSON.parse(res.getContentText() || '{}'); } catch (e) { j = {}; }
  if (res.getResponseCode() !== 200 || !j.access_token) {
    throw new Error('Hộp thư ' + box + ' chưa được cấp quyền hoặc quyền đã hết hạn (' + (j.error_description || j.error || 'HTTP ' + res.getResponseCode()) + '), cần cấp lại quyền');
  }
  cache.put(ck, j.access_token, Math.max(60, Math.min(3000, (Number(j.expires_in) || 3600) - 300)));
  return j.access_token;
}

function gmailFail_(box, res) {
  var m = '';
  try { m = (JSON.parse(res.getContentText()).error || {}).message || ''; } catch (e) { m = ''; }
  return new Error('Gmail ' + box + ' trả lỗi ' + res.getResponseCode() + (m ? ': ' + m : ''));
}

function gmailJson_(box, token, url) {
  var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    if (res.getResponseCode() === 401) CacheService.getScriptCache().remove('gmail_at_' + box); /* token hỏng: lần sau xin lại */
    throw gmailFail_(box, res);
  }
  return JSON.parse(res.getContentText());
}

/* Chắc chắn token này đúng là của hộp thư cần đọc (tránh dán nhầm token của tài khoản kia). */
function gmailCheckBox_(box, token) {
  var who = String(gmailJson_(box, token, GMAIL_API + '/profile').emailAddress || '').toLowerCase();
  if (who !== box.toLowerCase()) throw new Error('Token GMAIL_RT_' + box + ' đang là của tài khoản ' + (who || '?') + ', cần cấp quyền lại bằng đúng tài khoản ' + box);
}

function vcbListIds_(box, token, query) {
  var ids = [], page = '';
  do {
    var j = gmailJson_(box, token, GMAIL_API + '/messages?maxResults=100&q=' + encodeURIComponent(query) + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (j.messages || []).forEach(function (m) { ids.push(m.id); });
    page = j.nextPageToken || '';
  } while (page && ids.length < VCB_MAX_MESSAGES);
  return ids.slice(0, VCB_MAX_MESSAGES);
}

function vcbB64_(s) {
  s = String(s || '').replace(/\s+/g, '');
  while (s.length % 4) s += '=';
  return Utilities.newBlob(Utilities.base64DecodeWebSafe(s)).getDataAsString('UTF-8');
}

function vcbParts_(part, mime, acc) {
  if (!part) return;
  if (part.mimeType === mime && part.body && part.body.data) acc.push(vcbB64_(part.body.data));
  (part.parts || []).forEach(function (p) { vcbParts_(p, mime, acc); });
}

/* Đổi một thư Gmail API (format=full) sang dạng {id, date, from, to, subject, body}.
   id = "<hộp thư>:<mã thư>" để mã thư của 2 hộp thư không bao giờ đè nhau. */
function vcbMsgFromApi_(box, g) {
  var h = {};
  ((g.payload && g.payload.headers) || []).forEach(function (x) { h[String(x.name).toLowerCase()] = x.value; });
  var plain = [], html = [];
  vcbParts_(g.payload, 'text/plain', plain);
  var body = plain.join('\n');
  if (!body.trim()) { vcbParts_(g.payload, 'text/html', html); body = vcbStripHtml_(html.join('\n')); }
  return {
    id: box + ':' + g.id, mailbox: box, date: new Date(Number(g.internalDate) || Date.now()),
    from: h.from || '', to: h.to || '', subject: h.subject || '', body: String(body || '')
  };
}

function vcbGetMessages_(box, token, ids) {
  var out = [];
  for (var i = 0; i < ids.length; i += 20) {
    var reqs = ids.slice(i, i + 20).map(function (id) {
      return { url: GMAIL_API + '/messages/' + id + '?format=full', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true };
    });
    UrlFetchApp.fetchAll(reqs).forEach(function (res) {
      if (res.getResponseCode() !== 200) throw gmailFail_(box, res);
      out.push(vcbMsgFromApi_(box, JSON.parse(res.getContentText())));
    });
  }
  return out;
}

/* Đọc cả 2 hộp thư. Trả {found: các thư chưa có, errors: lỗi theo từng hộp thư, connected: số hộp thư đọc được}. */
function vcbFetchAll_(query, known) {
  var found = [], errors = [], connected = 0;
  VCB_MAILBOXES.forEach(function (box) {
    try {
      var token = gmailToken_(box);
      gmailCheckBox_(box, token);
      var ids = vcbListIds_(box, token, query).filter(function (id) {
        return !known.gmail[box + ':' + id] && !known.fp['GMAIL:' + box + ':' + id];
      });
      vcbGetMessages_(box, token, ids).forEach(function (m) { found.push(m); });
      connected++;
    } catch (e) { errors.push(String(e && e.message ? e.message : e)); }
  });
  found.sort(function (a, b) { return a.date - b.date; });
  return { found: found, errors: errors, connected: connected };
}

function vcbKnown_() {
  var k = { fp: {}, gmail: {} };
  rows_('ImportQueue').forEach(function (r) {
    if (r.fingerprint) k.fp[r.fingerprint] = true;
    try { var p = JSON.parse(r.parsed || '{}'); if (p.gmail_id) k.gmail[p.gmail_id] = true; } catch (e) { /* bỏ qua */ }
  });
  return k;
}

function vcbSaveCount_(found) {
  var known = vcbKnown_();
  var saved = 0, errors = 0, skipped = 0;
  found.forEach(function (m) {
    if (known.gmail[m.id]) { skipped++; return; }
    var parsed = parseVcb_(m.body);
    var ok = !!(parsed.order && parsed.amount);
    var fp = parsed.order ? 'VCB:' + parsed.order : 'GMAIL:' + m.id;
    known.gmail[m.id] = true;
    if (known.fp[fp]) { skipped++; return; } /* cùng một giao dịch đã có (ví dụ nhận ở 2 hộp thư) */
    known.fp[fp] = true;
    parsed.gmail_id = m.id;
    parsed.mailbox = m.mailbox || '';
    parsed.mail_to = m.to;
    parsed.subject = m.subject;
    insert_('ImportQueue', {
      id: newId_('ImportQueue'),
      received_at: Utilities.formatDate(m.date, TZ, 'yyyy-MM-dd HH:mm:ss'),
      source: 'VCB_EMAIL',
      fingerprint: fp,
      raw: m.body.slice(0, VCB_RAW_MAX),
      parsed: JSON.stringify(parsed),
      result: ok ? 'READ' : 'PARSE_ERROR',
      tx_id: '',
      error: ok ? '' : 'Không nhận dạng được mẫu email (thiếu số lệnh giao dịch hoặc số tiền)'
    });
    if (ok) saved++; else errors++;
  });
  return { saved: saved, errors: errors, skipped: skipped };
}
function vcbSaveText_(c) {
  return 'Đã lưu ' + c.saved + ' email VCB, ' + c.errors + ' email không đọc được, bỏ qua ' + c.skipped + ' email trùng.';
}
function vcbSave_(found) { return vcbSaveText_(vcbSaveCount_(found)); }

/* ---------- Tạo giao dịch từ biên lai (luôn chạy trong withLock_) ----------
 * Mỗi biên lai (số lệnh giao dịch) chỉ trừ tiền MỘT lần:
 *  - đã có giao dịch mang bank_ref = số lệnh (kể cả đã vào thùng rác) → không tạo lại;
 *  - có đúng 1 giao dịch nhập tay trùng (cùng tài khoản, cùng số tiền, chênh ≤ 2 ngày) → ghép vào đó;
 *  - có từ 2 giao dịch nhập tay trùng → không tự ghép, báo trong cột error của ImportQueue;
 *  - còn lại → tạo giao dịch mới. Mọi thông tin biên lai được lưu vào note, raw và TransactionLogs. */

function vcbDigits_(s) { return String(s || '').replace(/\D/g, ''); }
function vcbName_(s) { return L_fold(s).replace(/\s+/g, ' ').trim(); }
function vcbDayNum_(s) { s = String(s); return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000; }
function vcbMoneyText_(n) { return String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' ₫'; }

/* Tóm tắt đầy đủ biên lai, ghi vào ghi chú giao dịch. */
function vcbSummary_(p) {
  return 'VCB số lệnh ' + p.order + ' · ' + vcbDmy_(p.datetime) +
    ' · Từ ' + (p.remitter || '?') + ' (TK ' + (p.debit_account || '?') + ')' +
    ' → ' + (p.beneficiary || '?') + ' (TK ' + (p.credit_account || '?') + (p.beneficiary_bank ? ', ' + p.beneficiary_bank : '') + ')' +
    ' · Số tiền ' + vcbMoneyText_(p.amount) + ' · Phí ' + vcbMoneyText_(p.fee) + (p.details ? ' · Nội dung: ' + p.details : '');
}

function vcbFindRef_(ref) {
  var rs = rows_('Transactions');
  for (var i = 0; i < rs.length; i++) if (rs[i].bank_ref === ref) return rs[i];
  return null;
}

/* Tìm nơi nhận nếu là chuyển khoản nội bộ: theo số tài khoản nhận, hoặc theo tên người hưởng của thành viên kia. */
function vcbFindDest_(p, src, owner, accounts, members) {
  var cn = vcbDigits_(p.credit_account);
  var byNo = null;
  if (cn) accounts.forEach(function (a) { if (!byNo && a.active && a.id !== src.id && vcbDigits_(a.account_no) === cn) byNo = a; });
  if (byNo) return { to: byNo, member: byNo.owner !== OWNER_JOINT ? byId_('Members', byNo.owner) : null };
  var bn = vcbName_(p.beneficiary), other = null;
  if (bn) members.forEach(function (m) { if (!other && m.active && (!owner || m.id !== owner.id) && vcbName_(m.bank_holder) === bn) other = m; });
  if (!other) return null;
  var mine = accounts.filter(function (a) { return a.active && a.owner === other.id && a.type === 'BANK'; });
  return { to: mine.length === 1 ? mine[0] : null, member: other };
}

function vcbNewTx_(p, q, src, owner) {
  var ts = now_();
  var dt = L_validDateTime(String(p.datetime || '')) ? p.datetime : String(q.received_at || '').slice(0, 16);
  return {
    id: newId_('Transactions'), datetime: dt, type: 'EXPENSE', amount: p.amount, category_id: '', scope: '',
    member_id: owner ? owner.id : '', account_id: src.id, to_account_id: '', description: '', note: vcbSummary_(p).slice(0, LIMITS.maxNote),
    source: 'VCB_EMAIL', status: 'NEEDS_REVIEW', deleted: false, bank_ref: p.order, fingerprint: 'VCB:' + p.order,
    raw: String(q.raw || '').slice(0, VCB_RAW_MAX),
    created_by: '', created_at: ts, updated_by: '', updated_at: ts, rev: 1, deleted_by: '', deleted_at: '', delete_reason: ''
  };
}

function vcbLogCreate_(t, p, q, why) {
  var snap = txSnapshot_(t);
  snap.bank_ref = t.bank_ref; snap.queue_id = q.id; snap.receipt = p;
  log_('SYSTEM', 'CREATE', 'TX', t.id, snap, why);
}

function vcbCreateFee_(p, q, src, owner) {
  var ref = p.order + '-FEE';
  if (vcbFindRef_(ref)) return false;
  var cat = null;
  rows_('Categories').forEach(function (c) { if (!cat && c.active && c.kind === 'EXPENSE' && c.name === 'Phí ngân hàng') cat = c; });
  var f = vcbNewTx_(p, q, src, owner);
  f.amount = p.fee; f.bank_ref = ref; f.fingerprint = 'VCB:' + p.order + ':FEE'; f.raw = '';
  f.description = 'Phí chuyển khoản VCB';
  f.note = ('Phí của biên lai ' + p.order + '. ' + vcbSummary_(p)).slice(0, LIMITS.maxNote);
  f.category_id = cat ? cat.id : '';
  f.scope = owner ? 'PERSONAL' : '';
  f.status = cat && owner ? 'CONFIRMED' : 'NEEDS_REVIEW';
  insert_('Transactions', f);
  vcbLogCreate_(f, p, q, 'Phí ngân hàng của biên lai VCB số lệnh ' + p.order);
  return true;
}

/* ---------- Tự phân loại theo người nhận ----------
   Học từ chính các lần người dùng đã phân loại: người nhận (số tài khoản hoặc tên) đã từng được gắn danh mục nào
   thì giao dịch mới tới người đó tự gắn danh mục đó (lần gắn gần nhất). Chỉ học từ giao dịch ĐÃ XÁC NHẬN,
   không học từ giao dịch tự phân loại (để một lần đoán sai không tự lan ra). */
function vcbPayeeOf_(p) {
  var k = { acct: vcbDigits_(p.credit_account), name: vcbName_(p.beneficiary) };
  return k.acct || k.name ? k : null;
}
/* {tx_id: người nhận} của mọi giao dịch được tạo hoặc ghép từ biên lai VCB. */
function vcbPayees_() {
  var m = {};
  rows_('ImportQueue').forEach(function (q) {
    if (!q.tx_id) return;
    var p;
    try { p = JSON.parse(q.parsed || '{}'); } catch (e) { return; }
    var k = vcbPayeeOf_(p);
    if (k) m[q.tx_id] = k;
  });
  return m;
}
function vcbSamePayee_(a, b) { return !!(a && b && ((a.acct && a.acct === b.acct) || (a.name && a.name === b.name))); }

/* Danh mục đoán cho người nhận: ưu tiên trùng số tài khoản, rồi tới trùng tên; cùng mức thì lấy giao dịch mới nhất. */
function vcbGuessCat_(payee, payees, exceptId) {
  if (!payee) return null;
  var best = null, bestAcct = false, bestCat = null;
  rows_('Transactions').forEach(function (t) {
    if (t.deleted || t.id === exceptId || t.type !== 'EXPENSE' || t.status !== 'CONFIRMED' || !t.category_id) return;
    var k = payees[t.id];
    if (!vcbSamePayee_(payee, k)) return;
    var c = byId_('Categories', t.category_id);
    if (!c || !c.active || c.kind !== 'EXPENSE') return;
    var acct = !!(payee.acct && payee.acct === k.acct);
    if (!best || (acct && !bestAcct) || (acct === bestAcct && String(t.datetime) > String(best.datetime))) { best = t; bestAcct = acct; bestCat = c; }
  });
  return best ? { category_id: best.category_id, scope: best.scope || 'FAMILY', cat_name: bestCat.name, from: best } : null;
}

/* Người dùng vừa xác nhận danh mục cho giao dịch t (từ biên lai VCB): gắn theo cho các giao dịch CÒN CHỜ phân loại
   của cùng người nhận (chỉ giao dịch chi đang trống danh mục và đã biết người chi). Trả số giao dịch được gắn. */
function vcbAutoSpread_(me, t) {
  if (t.deleted || t.type !== 'EXPENSE' || !t.category_id) return 0;
  var payees = vcbPayees_(), k = payees[t.id];
  if (!k) return 0;
  var n = 0, ts = now_();
  rows_('Transactions').forEach(function (x) {
    if (x.deleted || x.id === t.id || x.status !== 'NEEDS_REVIEW' || x.type !== 'EXPENSE' || x.category_id || !x.member_id) return;
    if (!vcbSamePayee_(k, payees[x.id])) return;
    var upd = clean_(x); upd._row = x._row;
    upd.category_id = t.category_id; upd.scope = t.scope || 'FAMILY'; upd.status = 'AUTO';
    upd.updated_by = me.id; upd.updated_at = ts; upd.rev = (Number(x.rev) || 0) + 1;
    update_('Transactions', upd);
    log_(me.id, 'UPDATE', 'TX', x.id, { category_id: ['', upd.category_id], scope: [x.scope, upd.scope], status: ['NEEDS_REVIEW', 'AUTO'] },
      'Tự phân loại theo giao dịch ' + t.id + ' cùng người nhận');
    n++;
  });
  return n;
}

/* Xử lý một dòng ImportQueue. Trả {kind: created|merged|dup|wait, fee: bool}. */
function vcbProcessOne_(q, p, accounts, members) {
  var src = null, dno = vcbDigits_(p.debit_account);
  if (dno) accounts.forEach(function (a) { if (!src && vcbDigits_(a.account_no) === dno) src = a; });
  var owner = src && src.owner !== OWNER_JOINT ? byId_('Members', src.owner) : null;
  var main = vcbFindRef_(p.order), kind = 'dup';

  if (!main) {
    if (!src) {
      q.error = 'Chưa có tài khoản số ' + (p.debit_account || '?') + ' trong sheet Accounts (cột account_no). Thêm tài khoản rồi chạy lại.';
      update_('ImportQueue', q);
      return { kind: 'wait', fee: false };
    }
    var dt = L_validDateTime(String(p.datetime || '')) ? p.datetime : String(q.received_at || '').slice(0, 16);
    var cands = rows_('Transactions').filter(function (t) {
      return !t.deleted && t.source === 'MANUAL' && !t.bank_ref && t.account_id === src.id && Number(t.amount) === p.amount &&
        (t.type === 'EXPENSE' || t.type === 'TRANSFER') && Math.abs(vcbDayNum_(t.datetime) - vcbDayNum_(dt)) <= 2;
    });
    if (cands.length > 1) {
      q.error = 'Có ' + cands.length + ' giao dịch nhập tay trùng khớp (' + cands.map(function (t) { return t.id; }).join(', ') +
        '). Chưa tự ghép: xóa hoặc sửa các giao dịch trùng rồi chạy lại.';
      update_('ImportQueue', q);
      return { kind: 'wait', fee: false };
    }
    if (cands.length === 1) {
      var m = cands[0], upd = clean_(m);
      upd._row = m._row;
      upd.bank_ref = p.order; upd.fingerprint = 'VCB:' + p.order; upd.raw = String(q.raw || '').slice(0, VCB_RAW_MAX);
      upd.note = ((m.note ? m.note + '\n' : '') + vcbSummary_(p)).slice(0, LIMITS.maxNote);
      upd.updated_by = ''; upd.updated_at = now_(); upd.rev = (Number(m.rev) || 0) + 1;
      main = update_('Transactions', upd);
      log_('SYSTEM', 'UPDATE', 'TX', m.id, {
        bank_ref: ['', p.order], fingerprint: ['', 'VCB:' + p.order], note: [m.note, upd.note], queue_id: q.id, receipt: p
      }, 'Ghép với biên lai VCB số lệnh ' + p.order);
      kind = 'merged';
    } else {
      var dest = vcbFindDest_(p, src, owner, accounts, members);
      var t = vcbNewTx_(p, q, src, owner);
      if (dest && dest.to) {
        t.type = 'TRANSFER'; t.to_account_id = dest.to.id;
        t.description = 'Chuyển khoản nội bộ → ' + dest.to.name;
        t.status = owner ? 'CONFIRMED' : 'NEEDS_REVIEW';
      } else {
        t.description = 'Chuyển tiền: ' + (p.beneficiary || '?');
        if (dest && dest.member) {
          t.note = ('Có thể là chuyển khoản nội bộ cho ' + dest.member.name + ' (chưa xác định tài khoản nhận): sửa loại thành Chuyển khoản nội bộ và chọn tài khoản nhận. ' + t.note).slice(0, LIMITS.maxNote);
        } else {
          var guess = vcbGuessCat_(vcbPayeeOf_(p), vcbPayees_(), '');
          if (guess) {
            t.category_id = guess.category_id; t.scope = guess.scope;
            t.status = t.member_id ? 'AUTO' : 'NEEDS_REVIEW'; /* chưa biết người chi thì vẫn chờ phân loại */
            t.note = ('Tự phân loại: ' + guess.cat_name + ' (như giao dịch ngày ' + vcbDmy_(String(guess.from.datetime).slice(0, 10)) + ' cùng người nhận). ' + t.note).slice(0, LIMITS.maxNote);
          }
        }
      }
      t.description = t.description.slice(0, LIMITS.maxText);
      main = insert_('Transactions', t);
      vcbLogCreate_(main, p, q, 'Tạo từ biên lai VCB số lệnh ' + p.order);
      kind = 'created';
    }
  }

  var fee = false;
  if (src && Number(p.fee) > 0) fee = vcbCreateFee_(p, q, src, owner);
  q.tx_id = main.id; q.error = '';
  q.result = kind === 'created' ? 'CREATED' : kind === 'merged' ? 'MERGED' : 'DUPLICATE';
  update_('ImportQueue', q);
  return { kind: kind, fee: fee };
}

function vcbCreateCount_() {
  var accounts = rows_('Accounts'), members = rows_('Members');
  var pending = rows_('ImportQueue').filter(function (q) { return q.result === 'READ' && !q.tx_id; });
  pending.sort(function (a, b) { return String(a.received_at) < String(b.received_at) ? -1 : 1; });
  var c = { created: 0, merged: 0, dup: 0, wait: 0, fee: 0 };
  pending.forEach(function (q) {
    var p = {};
    try { p = JSON.parse(q.parsed || '{}'); } catch (e) { p = {}; }
    if (!p.order || !(Number(p.amount) > 0)) return;
    p.amount = Number(p.amount); p.fee = Number(p.fee) || 0;
    var r = vcbProcessOne_(q, p, accounts, members);
    c[r.kind]++;
    if (r.fee) c.fee++;
  });
  return c;
}
function vcbCreateText_(c) {
  return 'Giao dịch từ biên lai: tạo mới ' + c.created + ', ghép với giao dịch nhập tay ' + c.merged + ', đã có sẵn ' + c.dup +
    ', chưa xử lý được ' + c.wait + (c.wait ? ' (xem cột error trong ImportQueue)' : '') + '; phí ngân hàng tạo thêm ' + c.fee + '.';
}
function vcbCreateTx_() { return vcbCreateText_(vcbCreateCount_()); }

/* ---------- Phân tích nội dung (hàm thuần, không gọi dịch vụ Google) ---------- */

/* Bỏ dấu tiếng Việt nhưng GIỮ NGUYÊN độ dài chuỗi để cắt giá trị từ bản gốc theo vị trí. */
function vcbFold_(s) {
  return String(s).replace(/[^\x00-\x7F]/g, function (c) {
    if (c === 'đ') return 'd';
    if (c === 'Đ') return 'D';
    var b = c.normalize('NFD').charAt(0);
    return b.charCodeAt(0) < 128 ? b : c;
  }).toLowerCase();
}

function vcbStripHtml_(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

/* Mỗi nhãn nhận cả dạng tiếng Việt ("Số tiền"), cả dạng tiếng Anh ("Amount") và dạng ghép "VI / EN".
   Email gốc ghi nhãn VI và EN ở 2 dòng liền nhau, giá trị nằm cuối dòng EN; thư chuyển tiếp của Gmail
   còn bọc nhãn trong dấu * (đã được bỏ trước khi so khớp). */
var VCB_LABELS = [
  ['datetime', /^(?:ngay,?\s*gio\s*giao\s*dich(?:\s*\/\s*trans\.?\s*date,?\s*time)?|trans\.?\s*date,?\s*time)/],
  ['order', /^(?:so\s*lenh\s*giao\s*dich(?:\s*\/\s*order\s*number)?|order\s*number)/],
  ['debit_account', /^(?:tai\s*khoan\s*nguon(?:\s*\/\s*debit\s*account)?|debit\s*account)/],
  ['remitter', /^(?:ten\s*nguoi\s*chuyen\s*tien(?:\s*\/\s*remitter\S?s?\s*name)?|remitter\S?s?\s*name)/],
  ['credit_account', /^(?:tai\s*khoan\s*nguoi\s*huong(?:\s*\/\s*credit\s*account)?|credit\s*account)/],
  ['beneficiary', /^(?:ten\s*nguoi\s*huong(?:\s*\/\s*beneficiary\s*name)?|beneficiary\s*name)/],
  ['beneficiary_bank', /^(?:ten\s*ngan\s*hang\s*huong(?:\s*\/\s*beneficiary\s*bank\s*name)?|beneficiary\s*bank\s*name)/],
  ['fee', /^(?:(?:exclude|include)?\s*so\s*tien\s*phi(?:\s*\/\s*charge\s*amount)?|charge\s*amount(?:\s*net\s*income\s*vat)?)/],
  ['amount', /^(?:so\s*tien(?!\s*phi)(?:\s*\/\s*amount)?|amount)/],
  ['details', /^(?:noi\s*dung\s*chuyen\s*tien(?:\s*\/\s*details\s*of\s*payment)?|details\s*of\s*payment)/]
];

/* Trả về { datetime, order, debit_account, remitter, credit_account, beneficiary,
   beneficiary_bank, amount (số nguyên VND), fee (số nguyên VND), details }. Trường không thấy thì bỏ trống. */
function parseVcb_(text) {
  /* B\u1ecf d\u1ea5u * (Gmail b\u1ecdc nh\u00e3n in \u0111\u1eadm) v\u00e0 ph\u1ea7n <...> (Gmail t\u1ef1 th\u00eam li\u00ean k\u1ebft s\u1ed1 \u0111i\u1ec7n tho\u1ea1i sau d\u00e3y s\u1ed1). */
  var lines = String(text || '').replace(/\r/g, '').replace(/<[^>\n]*>/g, '').replace(/\*/g, '').split('\n')
    .map(function (l) { return l.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim(); })
    .filter(function (l) { return l.length > 0; });
  var raw = {};
  for (var i = 0; i < lines.length; i++) {
    var folded = vcbFold_(lines[i]);
    for (var k = 0; k < VCB_LABELS.length; k++) {
      var key = VCB_LABELS[k][0];
      if (raw[key] !== undefined) continue;
      var m = VCB_LABELS[k][1].exec(folded);
      if (!m) continue;
      var rest = lines[i].slice(m[0].length).replace(/^[\s:\-\u2013|\t]+/, '');
      if (!rest && i + 1 < lines.length && !vcbIsLabel_(lines[i + 1])) rest = lines[i + 1];
      /* Nhãn VI đứng riêng một dòng, dòng kế là nhãn EN mang giá trị: để trống, dòng EN sẽ gán giá trị. */
      if (rest) raw[key] = rest;
      break;
    }
  }
  var out = {
    datetime: vcbDate_(raw.datetime),
    order: String(raw.order || '').replace(/[^0-9A-Za-z]/g, ''),
    debit_account: String(raw.debit_account || '').replace(/\s+/g, ''),
    remitter: String(raw.remitter || '').trim(),
    credit_account: String(raw.credit_account || '').replace(/\s+/g, ''),
    beneficiary: String(raw.beneficiary || '').trim(),
    beneficiary_bank: String(raw.beneficiary_bank || '').trim(),
    amount: vcbMoney_(raw.amount),
    fee: vcbMoney_(raw.fee),
    details: String(raw.details || '').trim()
  };
  return out;
}

function vcbIsLabel_(line) {
  var f = vcbFold_(line);
  for (var k = 0; k < VCB_LABELS.length; k++) if (VCB_LABELS[k][1].test(f)) return true;
  return false;
}

/* "30,000 VND" -> 30000. Lấy số tiền đứng đầu (trước chữ VND). */
function vcbMoney_(s) {
  var m = /(\d[\d.,]*)\s*vnd/i.exec(String(s || ''));
  if (!m) return 0;
  var n = Number(m[1].replace(/[^\d]/g, ''));
  return isFinite(n) ? n : 0;
}

/* "07:44 Thứ Sáu 11/12/2026" -> "2026-12-11 07:44" (giờ Việt Nam). */
function vcbDate_(s) {
  var m = /(\d{1,2}):(\d{2})[^\d]*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || ''));
  if (!m) return '';
  function p(n) { return ('0' + n).slice(-2); }
  return m[5] + '-' + p(m[4]) + '-' + p(m[3]) + ' ' + p(m[1]) + ':' + m[2];
}
