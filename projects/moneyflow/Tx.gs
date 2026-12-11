/**
 * Giao dịch: thêm / sửa / xóa vào thùng rác / khôi phục / điều chỉnh số dư,
 * danh sách có lọc, chi tiết + lịch sử, Dashboard và Báo cáo.
 */
var TX_EDIT_FIELDS = ['datetime', 'type', 'amount', 'category_id', 'scope', 'member_id', 'account_id', 'to_account_id', 'description', 'note', 'status'];

function str_(v, max, label) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (s.length > max) throw fail_(label + ' quá dài (tối đa ' + max + ' ký tự).');
  return s;
}

/* Kiểm tra + chuẩn hóa dữ liệu giao dịch người dùng gửi lên. old = bản cũ khi sửa. */
function normalizeTx_(d, old) {
  var t = {};
  t.type = String(d.type || '');
  if (['INCOME', 'EXPENSE', 'TRANSFER'].indexOf(t.type) < 0) throw fail_('Loại giao dịch không hợp lệ.');
  t.datetime = String(d.datetime || '').replace('T', ' ').slice(0, 16);
  if (!L_validDateTime(t.datetime)) throw fail_('Ngày giờ không hợp lệ.');
  t.amount = L_amount(d.amount, LIMITS.maxAmount);
  if (!t.amount) throw fail_('Số tiền phải là số nguyên dương (VND), tối đa 1.000 tỷ.');

  function usable(table, id, oldId, label) {
    var o = byId_(table, id);
    if (!o) throw fail_(label + ' không tồn tại.');
    if (!o.active && id !== oldId) throw fail_(label + ' "' + o.name + '" đang bị ẩn.');
    return o;
  }
  t.account_id = String(d.account_id || '');
  if (!t.account_id) throw fail_('Chưa chọn tài khoản.');
  usable('Accounts', t.account_id, old && old.account_id, 'Tài khoản');
  t.member_id = String(d.member_id || '');
  if (!t.member_id) throw fail_('Chưa chọn người thực hiện.');
  usable('Members', t.member_id, old && old.member_id, 'Thành viên');

  if (t.type === 'TRANSFER') {
    t.to_account_id = String(d.to_account_id || '');
    if (!t.to_account_id) throw fail_('Chưa chọn tài khoản nhận.');
    if (t.to_account_id === t.account_id) throw fail_('Tài khoản chuyển và tài khoản nhận phải khác nhau.');
    usable('Accounts', t.to_account_id, old && old.to_account_id, 'Tài khoản nhận');
    t.category_id = ''; t.scope = '';
  } else {
    t.to_account_id = '';
    t.category_id = String(d.category_id || '');
    if (!t.category_id) throw fail_('Chưa chọn danh mục.');
    var cat = usable('Categories', t.category_id, old && old.category_id, 'Danh mục');
    if (cat.kind !== t.type) throw fail_('Danh mục "' + cat.name + '" không thuộc loại ' + ENUM.txType[t.type] + '.');
    if (t.type === 'EXPENSE') {
      t.scope = String(d.scope || '');
      if (!ENUM.scope[t.scope]) throw fail_('Chưa chọn phạm vi (Cá nhân / Gia đình).');
    } else t.scope = '';
  }
  t.description = str_(d.description, LIMITS.maxText, 'Nội dung');
  t.note = str_(d.note, LIMITS.maxNote, 'Ghi chú');
  /* Lưu từ biểu mẫu = đã xác nhận đủ thông tin. */
  t.status = 'CONFIRMED';
  return t;
}

function txSave_(me, d) {
  var cache = CacheService.getScriptCache();
  var ck = d.client_key ? 'ck_' + String(d.client_key).slice(0, 64) : '';
  if (!d.id && ck) {
    var prevId = cache.get(ck);
    if (prevId && byId_('Transactions', prevId)) return { tx: pub_(byId_('Transactions', prevId)), duplicate: true };
  }
  var old = d.id ? byId_('Transactions', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy giao dịch.');
  if (old && old.deleted) throw fail_('Giao dịch đang ở Thùng rác. Hãy khôi phục trước khi sửa.');
  if (old && old.type === 'ADJUST') throw fail_('Không sửa được giao dịch điều chỉnh số dư. Có thể xóa rồi điều chỉnh lại.');
  if (old && d.rev !== undefined && Number(d.rev) !== Number(old.rev)) {
    throw fail_('Giao dịch vừa được thay đổi trên máy khác. Vui lòng mở lại để xem bản mới nhất.');
  }
  var t = normalizeTx_(d, old);
  var ts = now_();
  if (!old) {
    t.id = newId_('Transactions');
    t.source = 'MANUAL'; t.deleted = false;
    t.bank_ref = ''; t.fingerprint = ''; t.raw = '';
    t.created_by = me.id; t.created_at = ts; t.updated_by = me.id; t.updated_at = ts; t.rev = 1;
    t.deleted_by = ''; t.deleted_at = ''; t.delete_reason = '';
    var saved = insert_('Transactions', t);
    log_(me.id, 'CREATE', 'TX', t.id, txSnapshot_(saved), '');
    if (ck) cache.put(ck, t.id, 600);
    return { tx: pub_(saved) };
  }
  var changes = {};
  TX_EDIT_FIELDS.forEach(function (f) {
    if (String(old[f]) !== String(t[f])) changes[f] = [old[f], t[f]];
  });
  if (!Object.keys(changes).length) return { tx: pub_(old), unchanged: true };
  var upd = clean_(old); upd._row = old._row;
  TX_EDIT_FIELDS.forEach(function (f) { upd[f] = t[f]; });
  upd.updated_by = me.id; upd.updated_at = ts; upd.rev = (Number(old.rev) || 0) + 1;
  var res = update_('Transactions', upd);
  log_(me.id, 'UPDATE', 'TX', old.id, changes, str_(d.reason, LIMITS.maxText, 'Lý do'));
  /* Giao dịch từ biên lai VCB vừa được phân loại: tự gắn cho các giao dịch còn chờ cùng người nhận. */
  var spread = old.bank_ref ? vcbAutoSpread_(me, res) : 0;
  return { tx: pub_(res), auto_spread: spread };
}

function txSnapshot_(t) {
  var o = {};
  TX_EDIT_FIELDS.concat(['source']).forEach(function (f) { if (t[f] !== '' && t[f] !== undefined) o[f] = t[f]; });
  return o;
}

function reason_(d) {
  var r = str_(d.reason, LIMITS.maxText, 'Lý do');
  if (r.length < 3) throw fail_('Vui lòng nhập lý do (ít nhất 3 ký tự).');
  return r;
}

function txDelete_(me, d) {
  var t = byId_('Transactions', d.id);
  if (!t) throw fail_('Không tìm thấy giao dịch.');
  if (t.deleted) throw fail_('Giao dịch đã ở Thùng rác.');
  var r = reason_(d);
  t.deleted = true; t.deleted_by = me.id; t.deleted_at = now_(); t.delete_reason = r;
  t.updated_by = me.id; t.updated_at = t.deleted_at; t.rev = (Number(t.rev) || 0) + 1;
  update_('Transactions', t);
  log_(me.id, 'DELETE', 'TX', t.id, txSnapshot_(t), r);
  return { id: t.id };
}

function txRestore_(me, d) {
  var t = byId_('Transactions', d.id);
  if (!t) throw fail_('Không tìm thấy giao dịch.');
  if (!t.deleted) throw fail_('Giao dịch không ở Thùng rác.');
  [t.account_id, t.to_account_id].forEach(function (id) { if (id && !byId_('Accounts', id)) throw fail_('Tài khoản của giao dịch không còn tồn tại.'); });
  var prev = { deleted_by: t.deleted_by, deleted_at: t.deleted_at, delete_reason: t.delete_reason };
  t.deleted = false; t.deleted_by = ''; t.deleted_at = ''; t.delete_reason = '';
  t.updated_by = me.id; t.updated_at = now_(); t.rev = (Number(t.rev) || 0) + 1;
  update_('Transactions', t);
  log_(me.id, 'RESTORE', 'TX', t.id, prev, str_(d.reason, LIMITS.maxText, 'Lý do'));
  return { id: t.id };
}

/* Điều chỉnh số dư: tạo giao dịch ADJUST bằng phần chênh lệch, ghi log cũ → mới + lý do. */
function adjustBalance_(me, d) {
  var acc = byId_('Accounts', d.account_id);
  if (!acc) throw fail_('Tài khoản không tồn tại.');
  if (!acc.active) throw fail_('Tài khoản đang bị ẩn.');
  var actual = L_int(d.actual, true);
  if (actual === null) throw fail_('Số dư thực tế phải là số nguyên (VND).');
  if (Math.abs(actual) > LIMITS.maxAmount) throw fail_('Số dư vượt giới hạn.');
  var r = reason_(d);
  var current = L_balances([acc], rows_('Transactions'))[acc.id];
  var delta = actual - current;
  if (delta === 0) throw fail_('Số dư thực tế đã khớp với số dư hệ thống, không cần điều chỉnh.');
  var ts = now_();
  var t = {
    id: newId_('Transactions'), datetime: ts.slice(0, 16), type: 'ADJUST', amount: delta, category_id: '', scope: '',
    member_id: me.id, account_id: acc.id, to_account_id: '', description: 'Điều chỉnh số dư', note: r,
    source: 'MANUAL', status: 'CONFIRMED', deleted: false, bank_ref: '', fingerprint: '', raw: '',
    created_by: me.id, created_at: ts, updated_by: me.id, updated_at: ts, rev: 1, deleted_by: '', deleted_at: '', delete_reason: ''
  };
  insert_('Transactions', t);
  log_(me.id, 'ADJUST', 'TX', t.id, { account: acc.id, balance: [current, actual], delta: delta }, r);
  return { tx: pub_(t), old_balance: current, new_balance: actual };
}

function checkRange_(f) {
  if (f.from && !L_validDay(f.from)) throw fail_('Ngày bắt đầu không hợp lệ.');
  if (f.to && !L_validDay(f.to)) throw fail_('Ngày kết thúc không hợp lệ.');
  if (f.from && f.to && f.from > f.to) throw fail_('Ngày bắt đầu phải trước ngày kết thúc.');
}

function txListItem_(t) { return pub_(t, ['raw', 'fingerprint']); }

function txList_(me, f) {
  f = f || {};
  checkRange_(f);
  var list = L_sortDesc(L_filter(rows_('Transactions'), {
    from: f.from, to: f.to, member: f.member, account: f.account, category: f.category,
    type: f.type, status: f.status, q: f.q, trash: !!f.trash
  }));
  var limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
  var offset = Math.max(Number(f.offset) || 0, 0);
  return {
    total: list.length,
    totals: L_totals(list),
    items: list.slice(offset, offset + limit).map(txListItem_),
    offset: offset, limit: limit
  };
}

function txDetail_(me, d) {
  var t = byId_('Transactions', d.id);
  if (!t) throw fail_('Không tìm thấy giao dịch.');
  var logs = rows_('TransactionLogs').filter(function (l) { return l.entity === 'TX' && l.entity_id === t.id; })
    .map(logItem_).reverse();
  return { tx: pub_(t), logs: logs };
}

function logItem_(l) {
  var ch = null;
  try { ch = l.changes ? JSON.parse(l.changes) : null; } catch (e) { ch = l.changes; }
  return { id: l.id, time: l.time, actor: l.actor, action: l.action, entity: l.entity, entity_id: l.entity_id, changes: ch, reason: l.reason };
}

function logList_(me, d) {
  var all = rows_('TransactionLogs');
  var limit = Math.min(Math.max(Number(d.limit) || 50, 1), 200);
  var offset = Math.max(Number(d.offset) || 0, 0);
  var end = all.length - offset;
  var items = all.slice(Math.max(0, end - limit), Math.max(0, end)).map(logItem_).reverse();
  return { total: all.length, items: items, offset: offset, limit: limit };
}

function todayStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

function dashboard_(me, f) {
  f = f || {};
  checkRange_(f);
  var all = rows_('Transactions');
  var member = f.member || '';
  var inRange = L_filter(all, { from: f.from, to: f.to, member: member });
  var endMonth = (f.to || todayStr_()).slice(0, 7);
  var byCat = L_group(inRange.filter(function (t) { return t.type === 'EXPENSE'; }), function (t) { return t.category_id; })
    .sort(function (a, b) { return b.expense - a.expense; });
  var byMember = L_group(L_filter(all, { from: f.from, to: f.to }), function (t) { return t.member_id; });
  var thisMonth = todayStr_().slice(0, 7);
  return {
    totals: L_totals(inRange),
    monthly: L_monthly(L_filter(all, { member: member }), L_months(endMonth, 6)),
    by_category: byCat.map(function (r) { return { category_id: r.key, amount: r.expense, count: r.count }; }),
    by_member: byMember.map(function (r) { return { member_id: r.key, income: r.income, expense: r.expense }; }),
    recent: L_sortDesc(L_filter(all, { member: member })).slice(0, 8).map(txListItem_),
    budgets: L_budgetUsage(rows_('Budgets'), all, thisMonth, getSetting_('budget_warn_pct'), getSetting_('budget_over_pct')),
    budget_month: thisMonth
  };
}

function report_(me, f) {
  f = f || {};
  checkRange_(f);
  var list = L_filter(rows_('Transactions'), { from: f.from, to: f.to, member: f.member || '' });
  var keyFns = {
    month: function (t) { return String(t.datetime).slice(0, 7); },
    year: function (t) { return String(t.datetime).slice(0, 4); },
    category: function (t) { return t.category_id; },
    member: function (t) { return t.member_id; },
    account: function (t) { return t.account_id; }
  };
  var g = keyFns[f.group] ? f.group : 'month';
  var rows = L_group(list, keyFns[g]);
  if (g === 'month' || g === 'year') rows.sort(function (a, b) { return a.key < b.key ? 1 : -1; });
  else rows.sort(function (a, b) { return (b.expense + b.income) - (a.expense + a.income); });
  return { group: g, rows: rows, totals: L_totals(list) };
}

function budgetStatus_(me, d) {
  var month = String(d.month || todayStr_().slice(0, 7));
  if (!/^\d{4}-\d{2}$/.test(month)) throw fail_('Tháng không hợp lệ.');
  return {
    month: month,
    items: L_budgetUsage(rows_('Budgets'), rows_('Transactions'), month, getSetting_('budget_warn_pct'), getSetting_('budget_over_pct'))
  };
}
