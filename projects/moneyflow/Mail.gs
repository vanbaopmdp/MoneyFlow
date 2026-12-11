/**
 * Giai đoạn 6 – phần ĐỌC email thông báo Vietcombank (VCBDigibank@info.vietcombank.com.vn).
 *
 * Đọc hộp thư của tài khoản chạy script (appdesktop). Email của Chồng và Vợ phải được
 * chuyển tiếp về hộp thư này bằng bộ lọc Gmail (xem docs/VCB_GMAIL.md).
 *
 * Phần này CHỈ lưu nội dung gốc và các trường đã tách vào bảng ImportQueue.
 * CHƯA tạo giao dịch, CHƯA đổi số dư. Việc ghép / tạo giao dịch làm ở bước sau, sau khi người dùng xác nhận.
 *
 * Chống trùng: mỗi email chỉ ghi một lần (theo số lệnh giao dịch, nếu không đọc được thì theo mã thư Gmail).
 */
/* Không dùng "from:" vì thư chuyển tiếp tay có người gửi là Gmail của vợ/chồng; địa chỉ VCB vẫn nằm trong nội dung thư. */
var VCB_QUERY = 'info.vietcombank.com.vn newer_than:30d';
var VCB_MAX_THREADS = 50;
var VCB_RAW_MAX = 20000;

/* Chạy tay trong trình soạn thảo để thử, hoặc để trigger gọi. */
function docMailVcb() {
  try {
    var known = vcbKnown_();
    var found = vcbFetch_(known);
    var msg = found.length ? withLock_(function () { return vcbSave_(found); }) : 'Không có email VCB mới.';
    /* Chỉ tự tạo giao dịch khi đã bật công tắc vcb_auto_create = TRUE trong sheet Settings. */
    if (String(getSetting_('vcb_auto_create')).toUpperCase() === 'TRUE') msg += ' ' + withLock_(vcbCreateTx_);
    console.log(msg);
    return msg;
  } catch (e) {
    console.error(e);
    try { withLock_(function () { logError_('SYSTEM', 'docMailVcb', e); }); } catch (e2) { console.error(e2); }
    throw e;
  }
}

/* Tạo giao dịch từ các biên lai đã đọc (result = READ, chưa có tx_id). Chạy tay trong trình soạn thảo,
   hoặc tự chạy sau mỗi lần đọc mail nếu Settings.vcb_auto_create = TRUE. An toàn khi chạy lại nhiều lần. */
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

function vcbKnown_() {
  var k = { fp: {}, gmail: {} };
  rows_('ImportQueue').forEach(function (r) {
    if (r.fingerprint) k.fp[r.fingerprint] = true;
    try { var p = JSON.parse(r.parsed || '{}'); if (p.gmail_id) k.gmail[p.gmail_id] = true; } catch (e) { /* bỏ qua */ }
  });
  return k;
}

function vcbFetch_(known) {
  var out = [];
  GmailApp.search(VCB_QUERY, 0, VCB_MAX_THREADS).forEach(function (th) {
    th.getMessages().forEach(function (m) {
      var id = m.getId();
      if (known.gmail[id] || known.fp['GMAIL:' + id]) return;
      var body = m.getPlainBody() || vcbStripHtml_(m.getBody());
      out.push({
        id: id, date: m.getDate(), from: m.getFrom(), to: m.getTo(), subject: m.getSubject(), body: String(body || '')
      });
    });
  });
  out.sort(function (a, b) { return a.date - b.date; });
  return out;
}

function vcbSave_(found) {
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
  return 'Đã lưu ' + saved + ' email VCB, ' + errors + ' email không đọc được, bỏ qua ' + skipped + ' email trùng.';
}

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
  return 'VCB số lệnh ' + p.order + ' · ' + (p.datetime || '') +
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

function vcbCreateTx_() {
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
  return 'Giao dịch từ biên lai: tạo mới ' + c.created + ', ghép với giao dịch nhập tay ' + c.merged + ', đã có sẵn ' + c.dup +
    ', chưa xử lý được ' + c.wait + (c.wait ? ' (xem cột error trong ImportQueue)' : '') + '; phí ngân hàng tạo thêm ' + c.fee + '.';
}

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
