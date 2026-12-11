/**
 * Dữ liệu khởi động + quản lý tài khoản, danh mục, ngân sách, thành viên, cài đặt.
 */
function bootstrap_(me) {
  var accounts = rows_('Accounts');
  var txs = rows_('Transactions');
  var bal = L_balances(accounts, txs);
  var accs = accounts.map(function (a) { var o = pub_(a); o.balance = bal[a.id]; return o; })
    .sort(function (a, b) { return (a.sort - b.sort) || a.name.localeCompare(b.name, 'vi'); });
  var cats = rows_('Categories').map(function (c) { return pub_(c); })
    .sort(function (a, b) { return (a.sort - b.sort) || a.name.localeCompare(b.name, 'vi'); });
  var needs = 0;
  txs.forEach(function (t) { if (!t.deleted && t.status === 'NEEDS_REVIEW') needs++; });
  var nowS = now_();
  return {
    me: meInfo_(me),
    members: rows_('Members').map(function (m) {
      return { id: m.id, name: m.name, role: m.role, email: m.email, bank_holder: m.bank_holder, active: m.active, has_pin: !!m.pin_hash };
    }),
    accounts: accs,
    total_assets: L_totalAssets(bal),
    categories: cats,
    budgets: rows_('Budgets').map(function (b) { return pub_(b); }),
    settings: {
      budget_warn_pct: Number(getSetting_('budget_warn_pct')),
      budget_over_pct: Number(getSetting_('budget_over_pct')),
      backup_keep: Number(getSetting_('backup_keep')),
      last_backup: getSetting_('last_backup')
    },
    needs_review: needs,
    today: nowS.slice(0, 10),
    now: nowS.slice(0, 16)
  };
}

function diff_(old, neu, fields) {
  var ch = {};
  fields.forEach(function (f) { if (String(old[f]) !== String(neu[f])) ch[f] = [old[f], neu[f]]; });
  return ch;
}

function int_(v, label, min, max) {
  var n = L_int(v, true);
  if (n === null) throw fail_(label + ' phải là số nguyên.');
  if (n < min || n > max) throw fail_(label + ' phải trong khoảng ' + min.toLocaleString('vi-VN') + ' – ' + max.toLocaleString('vi-VN') + '.');
  return n;
}

function uniqueName_(table, name, exceptId, extra) {
  var key = L_fold(name);
  rows_(table).forEach(function (r) {
    if (r.id !== exceptId && L_fold(r.name) === key && (!extra || extra(r))) throw fail_('Tên "' + name + '" đã tồn tại.');
  });
}

/* ===== Tài khoản ===== */
var ACC_FIELDS = ['name', 'type', 'owner', 'bank', 'account_no', 'opening_balance', 'active', 'sort', 'note'];

function accountSave_(me, d) {
  var old = d.id ? byId_('Accounts', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy tài khoản.');
  var a = {};
  a.name = str_(d.name, 100, 'Tên tài khoản');
  if (!a.name) throw fail_('Chưa nhập tên tài khoản.');
  uniqueName_('Accounts', a.name, d.id);
  a.type = String(d.type || '');
  if (!ENUM.accountType[a.type]) throw fail_('Loại tài khoản không hợp lệ.');
  a.owner = String(d.owner || '');
  if (a.owner !== OWNER_JOINT && !byId_('Members', a.owner)) throw fail_('Chưa chọn chủ sở hữu.');
  a.bank = str_(d.bank, 100, 'Tên ngân hàng / ví');
  a.account_no = str_(d.account_no, 30, 'Số tài khoản');
  if (a.account_no && !/^[0-9 ]+$/.test(a.account_no)) throw fail_('Số tài khoản chỉ gồm chữ số.');
  a.opening_balance = int_(d.opening_balance === '' ? 0 : d.opening_balance, 'Số dư ban đầu', 0, LIMITS.maxAmount);
  a.active = d.active === undefined ? true : !!d.active;
  a.sort = int_(d.sort === undefined || d.sort === '' ? 0 : d.sort, 'Thứ tự', 0, 9999);
  a.note = str_(d.note, LIMITS.maxText, 'Ghi chú');
  var ts = now_();
  if (!old) {
    if (!a.active) throw fail_('Tài khoản mới phải ở trạng thái đang dùng.');
    a.id = newId_('Accounts'); a.created_at = ts; a.updated_at = ts;
    insert_('Accounts', a);
    log_(me.id, 'CREATE', 'ACC', a.id, a, '');
    return { id: a.id };
  }
  var ch = diff_(old, a, ACC_FIELDS);
  if (!Object.keys(ch).length) return { id: old.id, unchanged: true };
  var reason = String(d.reason || '').trim();
  var bal = L_balances([old], rows_('Transactions'))[old.id];
  if (ch.opening_balance) {
    if (reason.length < 3) throw fail_('Đổi số dư ban đầu phải nhập lý do (ít nhất 3 ký tự).');
    ch.balance = [bal, bal - old.opening_balance + a.opening_balance];
  }
  if (old.active && !a.active) {
    var after = bal - old.opening_balance + a.opening_balance;
    if (after !== 0) throw fail_('Tài khoản còn số dư ' + after.toLocaleString('vi-VN') + ' ₫. Hãy chuyển hết hoặc điều chỉnh về 0 trước khi ẩn.');
  }
  var upd = clean_(old); upd._row = old._row;
  ACC_FIELDS.forEach(function (f) { upd[f] = a[f]; });
  upd.updated_at = ts;
  update_('Accounts', upd);
  log_(me.id, 'UPDATE', 'ACC', old.id, ch, str_(reason, LIMITS.maxText, 'Lý do'));
  return { id: old.id };
}

/* ===== Danh mục ===== */
var CAT_FIELDS = ['name', 'kind', 'icon', 'active', 'sort'];

function categoryUsed_(id) {
  return rows_('Transactions').some(function (t) { return t.category_id === id; }) ||
    rows_('Budgets').some(function (b) { return b.category_id === id; }) ||
    rows_('Plans').some(function (p) { return p.category_id === id; });
}

function categorySave_(me, d) {
  var old = d.id ? byId_('Categories', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy danh mục.');
  var c = {};
  c.name = str_(d.name, 60, 'Tên danh mục');
  if (!c.name) throw fail_('Chưa nhập tên danh mục.');
  c.kind = String(d.kind || '');
  if (!ENUM.catKind[c.kind]) throw fail_('Loại danh mục không hợp lệ.');
  uniqueName_('Categories', c.name, d.id, function (r) { return r.kind === c.kind; });
  c.icon = str_(d.icon, 16, 'Biểu tượng');
  c.active = d.active === undefined ? true : !!d.active;
  c.sort = int_(d.sort === undefined || d.sort === '' ? 0 : d.sort, 'Thứ tự', 0, 9999);
  var ts = now_();
  if (!old) {
    c.id = newId_('Categories'); c.created_at = ts; c.updated_at = ts;
    insert_('Categories', c);
    log_(me.id, 'CREATE', 'CAT', c.id, c, '');
    return { id: c.id };
  }
  if (old.kind !== c.kind && categoryUsed_(old.id)) throw fail_('Danh mục đã có giao dịch hoặc ngân sách, không đổi loại được.');
  var ch = diff_(old, c, CAT_FIELDS);
  if (!Object.keys(ch).length) return { id: old.id, unchanged: true };
  var upd = clean_(old); upd._row = old._row;
  CAT_FIELDS.forEach(function (f) { upd[f] = c[f]; });
  upd.updated_at = ts;
  update_('Categories', upd);
  log_(me.id, 'UPDATE', 'CAT', old.id, ch, '');
  return { id: old.id };
}

function categoryDelete_(me, d) {
  var c = byId_('Categories', d.id);
  if (!c) throw fail_('Không tìm thấy danh mục.');
  if (categoryUsed_(c.id)) throw fail_('Danh mục đã có giao dịch, ngân sách hoặc món dự định mua nên không xóa được, chỉ ẩn được.');
  deleteRow_('Categories', c);
  log_(me.id, 'DELETE', 'CAT', c.id, pub_(c), '');
  return { id: c.id };
}

/* ===== Ngân sách (theo tháng, lặp lại mỗi tháng) ===== */
var BUD_FIELDS = ['name', 'member_id', 'category_id', 'amount', 'active'];

function budgetSave_(me, d) {
  var old = d.id ? byId_('Budgets', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy ngân sách.');
  var b = {};
  b.member_id = String(d.member_id || '');
  if (b.member_id && !byId_('Members', b.member_id)) throw fail_('Thành viên không tồn tại.');
  b.category_id = String(d.category_id || '');
  if (b.category_id) {
    var cat = byId_('Categories', b.category_id);
    if (!cat || cat.kind !== 'EXPENSE') throw fail_('Ngân sách chỉ áp dụng cho danh mục chi tiêu.');
  }
  b.amount = L_amount(d.amount, LIMITS.maxAmount);
  if (!b.amount) throw fail_('Số tiền ngân sách phải là số nguyên dương.');
  b.name = str_(d.name, 100, 'Tên ngân sách');
  b.active = d.active === undefined ? true : !!d.active;
  if (b.active) {
    rows_('Budgets').forEach(function (x) {
      if (x.id !== d.id && x.active && x.member_id === b.member_id && x.category_id === b.category_id) {
        throw fail_('Đã có ngân sách cho cùng thành viên và danh mục này.');
      }
    });
  }
  var ts = now_();
  if (!old) {
    b.id = newId_('Budgets'); b.created_at = ts; b.updated_at = ts;
    insert_('Budgets', b);
    log_(me.id, 'CREATE', 'BUD', b.id, b, '');
    return { id: b.id };
  }
  var ch = diff_(old, b, BUD_FIELDS);
  if (!Object.keys(ch).length) return { id: old.id, unchanged: true };
  var upd = clean_(old); upd._row = old._row;
  BUD_FIELDS.forEach(function (f) { upd[f] = b[f]; });
  upd.updated_at = ts;
  update_('Budgets', upd);
  log_(me.id, 'UPDATE', 'BUD', old.id, ch, '');
  return { id: old.id };
}

function budgetDelete_(me, d) {
  var b = byId_('Budgets', d.id);
  if (!b) throw fail_('Không tìm thấy ngân sách.');
  deleteRow_('Budgets', b);
  log_(me.id, 'DELETE', 'BUD', b.id, pub_(b), '');
  return { id: b.id };
}

/* ===== Thành viên (tối đa 2: Vợ và Chồng) ===== */
var MEM_FIELDS = ['name', 'role', 'email', 'bank_holder', 'active'];

function memberSave_(me, d) {
  var old = d.id ? byId_('Members', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy thành viên.');
  var m = {};
  m.name = str_(d.name, 50, 'Tên');
  if (!m.name) throw fail_('Chưa nhập tên.');
  m.role = String(d.role || '');
  if (!ENUM.role[m.role]) throw fail_('Vai trò phải là Vợ hoặc Chồng.');
  m.email = str_(d.email, 120, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email)) throw fail_('Email không hợp lệ.');
  m.bank_holder = L_fold(str_(d.bank_holder, 80, 'Tên người hưởng')).toUpperCase().replace(/\s+/g, ' ');
  m.active = d.active === undefined ? true : !!d.active;
  var others = rows_('Members').filter(function (x) { return x.id !== d.id; });
  if (!old && others.length >= 2) throw fail_('MoneyFlow chỉ có 2 thành viên (Vợ và Chồng).');
  others.forEach(function (x) {
    if (x.email.toLowerCase() === m.email) throw fail_('Email đã được dùng cho thành viên khác.');
    if (x.role === m.role) throw fail_('Đã có thành viên với vai trò ' + ENUM.role[m.role] + '.');
  });
  if (old && old.id === me.id && !m.active) throw fail_('Không thể tự khóa tài khoản của chính mình.');
  var ts = now_();
  if (!old) {
    m.id = newId_('Members'); m.pin_hash = ''; m.pin_salt = ''; m.token_ver = 0; m.created_at = ts; m.updated_at = ts;
    insert_('Members', m);
    log_(me.id, 'CREATE', 'MEM', m.id, { name: m.name, role: m.role, email: m.email }, '');
    return { id: m.id };
  }
  var ch = diff_(old, m, MEM_FIELDS);
  if (!Object.keys(ch).length) return { id: old.id, unchanged: true };
  var upd = clean_(old); upd._row = old._row;
  MEM_FIELDS.forEach(function (f) { upd[f] = m[f]; });
  if (ch.email || ch.active) upd.token_ver = (Number(old.token_ver) || 0) + 1; /* buộc đăng nhập lại */
  upd.updated_at = ts;
  update_('Members', upd);
  log_(me.id, 'UPDATE', 'MEM', old.id, ch, '');
  return { id: old.id };
}

function memberSendCode_(me, d) {
  var m = byId_('Members', d.id);
  if (!m || !m.active) throw fail_('Thành viên không tồn tại hoặc đã bị khóa.');
  sendCode_(m);
  log_(me.id, 'SEND_CODE', 'MEM', m.id, null, '');
  return { message: 'Đã gửi mã xác nhận tới ' + m.email + '. Người nhận mở MoneyFlow → "Lần đầu / Quên PIN" để đặt mã PIN.' };
}

/* ===== Cài đặt ===== */
function settingsSave_(me, d) {
  var warn = int_(d.budget_warn_pct, 'Mức cảnh báo', 1, 100);
  var over = int_(d.budget_over_pct, 'Mức vượt', 100, 1000);
  var keep = int_(d.backup_keep, 'Số bản sao lưu giữ lại', 1, 100);
  var ch = {};
  [['budget_warn_pct', warn], ['budget_over_pct', over], ['backup_keep', keep]].forEach(function (p) {
    var old = getSetting_(p[0]);
    if (String(old) !== String(p[1])) { ch[p[0]] = [old, p[1]]; setSetting_(p[0], p[1], me.id); }
  });
  if (Object.keys(ch).length) log_(me.id, 'UPDATE', 'SET', 'settings', ch, '');
  return { changed: Object.keys(ch).length };
}
