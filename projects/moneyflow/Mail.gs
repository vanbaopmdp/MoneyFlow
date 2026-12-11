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
    if (!found.length) { console.log('Không có email VCB mới.'); return 'Không có email VCB mới.'; }
    var msg = withLock_(function () { return vcbSave_(found); });
    console.log(msg);
    return msg;
  } catch (e) {
    console.error(e);
    try { withLock_(function () { logError_('SYSTEM', 'docMailVcb', e); }); } catch (e2) { console.error(e2); }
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
