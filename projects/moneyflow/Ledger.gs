/**
 * Nghiệp vụ tính toán THUẦN (không đọc/ghi Sheets) – dễ kiểm thử.
 * Ngày giờ giao dịch là chuỗi 'yyyy-MM-dd HH:mm' theo giờ Việt Nam.
 *
 * Quy tắc số dư:
 *   INCOME   : +amount vào account_id
 *   EXPENSE  : −amount khỏi account_id
 *   TRANSFER : −amount khỏi account_id, +amount vào to_account_id
 *   ADJUST   : +amount (có dấu) vào account_id
 *   Giao dịch đã xóa (thùng rác) không tính.
 */
var L_DT_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

function L_effects(tx) {
  if (tx.deleted) return [];
  var a = Number(tx.amount) || 0;
  switch (tx.type) {
    case 'INCOME': return [{ acc: tx.account_id, delta: a }];
    case 'EXPENSE': return [{ acc: tx.account_id, delta: -a }];
    case 'TRANSFER': return [{ acc: tx.account_id, delta: -a }, { acc: tx.to_account_id, delta: a }];
    case 'ADJUST': return [{ acc: tx.account_id, delta: a }];
  }
  return [];
}

/* Số dư từng tài khoản = số dư ban đầu + tiền vào − tiền ra. */
function L_balances(accounts, txs) {
  var bal = {};
  accounts.forEach(function (a) { bal[a.id] = Number(a.opening_balance) || 0; });
  txs.forEach(function (t) {
    L_effects(t).forEach(function (e) { if (e.acc in bal) bal[e.acc] += e.delta; });
  });
  return bal;
}

/* Tổng tài sản = tổng số dư mọi tài khoản. */
function L_totalAssets(bal) {
  return Object.keys(bal).reduce(function (s, k) { return s + bal[k]; }, 0);
}

function L_day(tx) { return String(tx.datetime).slice(0, 10); }

function L_inRange(tx, from, to) {
  var d = L_day(tx);
  return (!from || d >= from) && (!to || d <= to);
}

/* Lọc giao dịch. f: {from,to,member,account,category,type,status,q,trash} */
function L_filter(txs, f) {
  f = f || {};
  var q = f.q ? L_fold(f.q) : '';
  var qNum = f.q ? String(f.q).replace(/[^\d]/g, '') : '';
  return txs.filter(function (t) {
    if (f.trash ? !t.deleted : t.deleted) return false;
    if (!L_inRange(t, f.from, f.to)) return false;
    if (f.member && t.member_id !== f.member) return false;
    if (f.account && t.account_id !== f.account && t.to_account_id !== f.account) return false;
    if (f.category && t.category_id !== f.category) return false;
    if (f.type && t.type !== f.type) return false;
    if (f.status && t.status !== f.status) return false;
    if (q) {
      var hay = L_fold([t.description, t.note, t.id].join(' '));
      var hit = hay.indexOf(q) >= 0 || (qNum.length >= 3 && String(t.amount).indexOf(qNum) >= 0);
      if (!hit) return false;
    }
    return true;
  });
}

/* Bỏ dấu tiếng Việt + chữ thường để tìm kiếm. */
function L_fold(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
}

function L_sortDesc(txs) {
  return txs.slice().sort(function (a, b) {
    if (a.datetime !== b.datetime) return a.datetime < b.datetime ? 1 : -1;
    return String(a.created_at) < String(b.created_at) ? 1 : String(a.created_at) > String(b.created_at) ? -1 : 0;
  });
}

/* Thu / chi: chỉ tính INCOME và EXPENSE, không tính chuyển khoản nội bộ và điều chỉnh. */
function L_totals(txs) {
  var r = { income: 0, expense: 0, net: 0 };
  txs.forEach(function (t) {
    if (t.deleted) return;
    if (t.type === 'INCOME') r.income += Number(t.amount) || 0;
    else if (t.type === 'EXPENSE') r.expense += Number(t.amount) || 0;
  });
  r.net = r.income - r.expense;
  return r;
}

/* Gom thu/chi theo khóa. keyFn(tx) → chuỗi. Trả mảng {key, income, expense, net, count}. */
function L_group(txs, keyFn) {
  var map = {}, order = [];
  txs.forEach(function (t) {
    if (t.deleted || (t.type !== 'INCOME' && t.type !== 'EXPENSE')) return;
    var k = keyFn(t) || '';
    if (!map[k]) { map[k] = { key: k, income: 0, expense: 0, net: 0, count: 0 }; order.push(k); }
    var a = Number(t.amount) || 0;
    if (t.type === 'INCOME') map[k].income += a; else map[k].expense += a;
    map[k].net = map[k].income - map[k].expense;
    map[k].count++;
  });
  return order.map(function (k) { return map[k]; });
}

/* Danh sách n tháng 'yyyy-MM' kết thúc ở endMonth. */
function L_months(endMonth, n) {
  var y = Number(endMonth.slice(0, 4)), m = Number(endMonth.slice(5, 7));
  var out = [];
  for (var i = n - 1; i >= 0; i--) {
    var mm = m - i, yy = y;
    while (mm < 1) { mm += 12; yy--; }
    out.push(yy + '-' + (mm < 10 ? '0' : '') + mm);
  }
  return out;
}

/* Thu/chi theo từng tháng trong danh sách months. */
function L_monthly(txs, months) {
  var g = {};
  L_group(txs, function (t) { return String(t.datetime).slice(0, 7); }).forEach(function (r) { g[r.key] = r; });
  return months.map(function (m) {
    var r = g[m] || { income: 0, expense: 0 };
    return { month: m, income: r.income, expense: r.expense, net: r.income - r.expense };
  });
}

/* Ngân sách tháng. Một khoản chi được tính độc lập vào MỌI ngân sách phù hợp. */
function L_budgetUsage(budgets, txs, month, warnPct, overPct) {
  warnPct = Number(warnPct) || 80; overPct = Number(overPct) || 100;
  return budgets.filter(function (b) { return b.active; }).map(function (b) {
    var spent = 0;
    txs.forEach(function (t) {
      if (t.deleted || t.type !== 'EXPENSE') return;
      if (String(t.datetime).slice(0, 7) !== month) return;
      if (b.member_id && t.member_id !== b.member_id) return;
      if (b.category_id && t.category_id !== b.category_id) return;
      spent += Number(t.amount) || 0;
    });
    var amount = Number(b.amount) || 0;
    var pct = amount > 0 ? spent * 100 / amount : (spent > 0 ? 100 : 0);
    var level = 'ok';
    if (amount > 0 ? spent * 100 > amount * overPct : spent > 0) level = 'over';
    else if (pct >= warnPct) level = 'warn';
    return {
      id: b.id, name: b.name, member_id: b.member_id, category_id: b.category_id,
      amount: amount, spent: spent, remaining: amount - spent, pct: Math.round(pct * 10) / 10, level: level
    };
  });
}

/* Đọc số nguyên VND. Nhận "1500000", "1.500.000", "1,500,000", "1 500 000" (có thể kèm ₫/đ).
   Từ chối số lẻ ("1500.5") và dấu phân cách sai nhóm ("15.00") để không đọc nhầm. */
function L_int(v, allowNeg) {
  var s = String(v === undefined || v === null ? '' : v).trim().replace(/\s*(₫|đ|vnd)$/i, '').replace(/\s/g, ' ');
  var re = allowNeg ? /^-?(\d+|\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+|\d{1,3}( \d{3})+)$/ : /^(\d+|\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+|\d{1,3}( \d{3})+)$/;
  if (!re.test(s)) return null;
  var n = Number(s.replace(/[., ]/g, ''));
  return isFinite(n) ? n : null;
}

/* Số tiền giao dịch: số nguyên dương, không quá giới hạn. */
function L_amount(v, max) {
  var n = L_int(v, false);
  if (n === null || !(n > 0) || n > (max || 1e12)) return null;
  return n;
}

/* Kiểm tra ngày giờ 'yyyy-MM-dd HH:mm' có thật. */
function L_validDateTime(s) {
  if (!L_DT_RE.test(s)) return false;
  var y = +s.slice(0, 4), mo = +s.slice(5, 7), d = +s.slice(8, 10), h = +s.slice(11, 13), mi = +s.slice(14, 16);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || h > 23 || mi > 59 || d < 1) return false;
  var dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= dim;
}

function L_validDay(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && L_validDateTime(s + ' 00:00');
}
