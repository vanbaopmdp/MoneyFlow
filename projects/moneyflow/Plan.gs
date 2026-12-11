/**
 * Dự định mua theo tháng (bảng Plans).
 * Mỗi món thuộc một tháng: tên, số lượng × đơn giá, danh mục chi, người mua.
 * Bấm "Đã mua" (tiền mặt hoặc chuyển khoản) → tạo giao dịch CHI thật như nhập tay (txSave_),
 * nên tự tính vào số dư, báo cáo, ngân sách tháng; mail VCB về sau sẽ ghép vào giao dịch này (cơ chế ghép sẵn có).
 * Món chưa mua cuối tháng vẫn nằm ở tháng cũ. Nút "Chép từ tháng trước" chép các món sang tháng mới (dạng chưa mua).
 */
var PLAN_FIELDS = ['month', 'name', 'qty', 'unit_price', 'category_id', 'member_id', 'note'];

function planMonth_(m) {
  m = String(m || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw fail_('Tháng không hợp lệ.');
  return m;
}
function planPrevMonth_(m) {
  var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1;
  if (mo < 1) { mo = 12; y--; }
  return y + '-' + (mo < 10 ? '0' : '') + mo;
}
function planAmount_(p) { return (Number(p.qty) || 0) * (Number(p.unit_price) || 0); }
function planGroup_(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }

/* Giao dịch của món đã mua; null nếu chưa mua, hoặc giao dịch đã bị xóa (khi đó món được coi là chưa mua). */
function planTx_(p) {
  if (p.status !== 'BOUGHT' || !p.tx_id) return null;
  var t = byId_('Transactions', p.tx_id);
  return t && !t.deleted ? t : null;
}

function planList_(me, d) {
  var month = planMonth_(d.month || todayStr_().slice(0, 7));
  var prev = planPrevMonth_(month);
  var txById = {};
  rows_('Transactions').forEach(function (t) { txById[t.id] = t; });
  var prevCount = 0, items = [];
  rows_('Plans').forEach(function (p) {
    if (p.month === prev) prevCount++;
    if (p.month !== month) return;
    var o = pub_(p), t = p.status === 'BOUGHT' && p.tx_id ? txById[p.tx_id] : null;
    o.amount = planAmount_(p);
    o.bought = !!(t && !t.deleted);
    o.tx_lost = p.status === 'BOUGHT' && !o.bought; /* giao dịch đã bị xóa ở mục Giao dịch */
    if (o.bought) o.tx = { id: t.id, amount: t.amount, account_id: t.account_id, datetime: t.datetime, bank_ref: t.bank_ref };
    items.push(o);
  });
  items.sort(function (a, b) { return (a.bought - b.bought) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0); });
  var planned = 0, paid = 0, left = 0;
  items.forEach(function (o) {
    planned += o.amount;
    if (o.bought) paid += Number(o.tx.amount) || 0; else left += o.amount;
  });
  return { month: month, items: items, prev_month: prev, prev_count: prevCount, totals: { planned: planned, paid: paid, left: left } };
}

function planSave_(me, d) {
  var old = d.id ? byId_('Plans', d.id) : null;
  if (d.id && !old) throw fail_('Không tìm thấy món.');
  if (old && planTx_(old)) throw fail_('Món này đã mua. Bỏ đánh dấu "Đã mua" trước khi sửa.');
  var p = {};
  p.month = planMonth_(d.month || (old && old.month));
  p.name = str_(d.name, 100, 'Tên món');
  if (!p.name) throw fail_('Chưa nhập tên món.');
  p.qty = L_int(d.qty, false);
  if (!(p.qty >= 1) || p.qty > LIMITS.maxQty) throw fail_('Số lượng phải là số nguyên từ 1 đến ' + LIMITS.maxQty + '.');
  p.unit_price = L_amount(d.unit_price, LIMITS.maxAmount);
  if (!p.unit_price) throw fail_('Đơn giá phải là số nguyên dương (VND).');
  if (planAmount_(p) > LIMITS.maxAmount) throw fail_('Thành tiền vượt giới hạn.');
  p.category_id = String(d.category_id || '');
  var cat = byId_('Categories', p.category_id);
  if (!cat || cat.kind !== 'EXPENSE') throw fail_('Vui lòng chọn danh mục chi tiêu.');
  if (!cat.active && !(old && old.category_id === p.category_id)) throw fail_('Danh mục "' + cat.name + '" đang bị ẩn.');
  p.member_id = String(d.member_id || '');
  if (p.member_id && !byId_('Members', p.member_id)) throw fail_('Thành viên không tồn tại.');
  p.note = str_(d.note, LIMITS.maxText, 'Ghi chú');
  var ts = now_();
  if (!old) {
    p.id = newId_('Plans'); p.status = 'TODO'; p.tx_id = '';
    p.created_by = me.id; p.created_at = ts; p.updated_at = ts;
    insert_('Plans', p);
    log_(me.id, 'CREATE', 'PLN', p.id, p, '');
    return { id: p.id };
  }
  var ch = diff_(old, p, PLAN_FIELDS);
  if (!Object.keys(ch).length) return { id: old.id, unchanged: true };
  var upd = clean_(old); upd._row = old._row;
  PLAN_FIELDS.forEach(function (f) { upd[f] = p[f]; });
  upd.status = 'TODO'; upd.tx_id = ''; /* món "đã mua" mà giao dịch đã bị xóa: sửa xong là chưa mua */
  upd.updated_at = ts;
  update_('Plans', upd);
  log_(me.id, 'UPDATE', 'PLN', old.id, ch, '');
  return { id: old.id };
}

/* Xóa món khỏi danh sách. Giao dịch đã tạo (nếu có) vẫn giữ nguyên. */
function planDelete_(me, d) {
  var p = byId_('Plans', d.id);
  if (!p) throw fail_('Không tìm thấy món.');
  var t = planTx_(p);
  deleteRow_('Plans', p);
  log_(me.id, 'DELETE', 'PLN', p.id, pub_(p), '');
  return { id: p.id, kept_tx: t ? t.id : '' };
}

/* Đánh dấu đã mua: pay = CASH (tài khoản tiền mặt) hoặc BANK (ngân hàng / ví điện tử). Tạo giao dịch chi. */
function planBuy_(me, d) {
  var p = byId_('Plans', d.id);
  if (!p) throw fail_('Không tìm thấy món.');
  if (planTx_(p)) throw fail_('Món này đã được đánh dấu mua.');
  var pay = String(d.pay || '');
  if (pay !== 'CASH' && pay !== 'BANK') throw fail_('Chưa chọn cách trả: tiền mặt hoặc chuyển khoản.');
  var acc = byId_('Accounts', String(d.account_id || ''));
  if (!acc) throw fail_('Chưa chọn tài khoản trả tiền.');
  if (pay === 'CASH' ? acc.type !== 'CASH' : acc.type === 'CASH') {
    throw fail_(pay === 'CASH' ? 'Trả tiền mặt thì chọn tài khoản Tiền mặt.' : 'Chuyển khoản thì chọn tài khoản ngân hàng hoặc ví điện tử.');
  }
  var qty = Number(p.qty) || 1;
  var desc = p.name + (qty > 1 ? ' (' + qty + ' × ' + planGroup_(p.unit_price) + ')' : '');
  var res = txSave_(me, {
    type: 'EXPENSE',
    amount: d.amount === undefined || d.amount === '' ? planAmount_(p) : d.amount,
    datetime: d.datetime || now_().slice(0, 16),
    category_id: p.category_id,
    scope: d.scope || 'FAMILY',
    member_id: d.member_id || p.member_id || me.id,
    account_id: acc.id,
    description: desc.slice(0, LIMITS.maxText),
    note: ('Từ dự định mua tháng ' + Number(p.month.slice(5, 7)) + '/' + p.month.slice(0, 4) + (p.note ? '. ' + p.note : '')).slice(0, LIMITS.maxNote)
  });
  var upd = clean_(p); upd._row = p._row;
  upd.status = 'BOUGHT'; upd.tx_id = res.tx.id; upd.updated_at = now_();
  update_('Plans', upd);
  log_(me.id, 'BUY', 'PLN', p.id, { tx_id: res.tx.id, pay: pay, account_id: acc.id, amount: res.tx.amount }, '');
  return { id: p.id, tx: res.tx };
}

/* Bỏ đánh dấu đã mua: giao dịch chuyển vào Thùng rác (khôi phục được), món quay về chưa mua.
   Giao dịch đã khớp biên lai ngân hàng thì không tự xóa (tiền đã thật sự ra khỏi tài khoản). */
function planUnbuy_(me, d) {
  var p = byId_('Plans', d.id);
  if (!p) throw fail_('Không tìm thấy món.');
  if (p.status !== 'BOUGHT') throw fail_('Món này chưa được đánh dấu mua.');
  var t = planTx_(p);
  if (t && t.bank_ref) {
    throw fail_('Giao dịch của món này đã khớp với biên lai ngân hàng (số lệnh ' + t.bank_ref + '), không tự xóa được. ' +
      'Nếu cần, sửa hoặc xóa giao dịch ở mục Giao dịch.');
  }
  if (t) txDelete_(me, { id: t.id, reason: ('Bỏ đánh dấu đã mua: ' + p.name).slice(0, LIMITS.maxText) });
  var upd = clean_(p); upd._row = p._row;
  upd.status = 'TODO'; upd.tx_id = ''; upd.updated_at = now_();
  update_('Plans', upd);
  log_(me.id, 'UNBUY', 'PLN', p.id, { tx_id: p.tx_id }, '');
  return { id: p.id, deleted_tx: t ? t.id : '' };
}

/* Chép các món của tháng trước sang tháng này (dạng chưa mua). Món trùng tên đã có ở tháng này thì bỏ qua,
   nên bấm lại nhiều lần không bị nhân đôi. */
function planCopyPrev_(me, d) {
  var month = planMonth_(d.month);
  var prev = planPrevMonth_(month);
  var all = rows_('Plans');
  var have = {};
  all.forEach(function (p) { if (p.month === month) have[p.name.toLowerCase()] = true; });
  var src = all.filter(function (p) { return p.month === prev; });
  if (!src.length) throw fail_('Tháng trước chưa có món nào.');
  var ts = now_(), copied = 0, skipped = 0;
  src.forEach(function (s) {
    var key = s.name.toLowerCase();
    if (have[key]) { skipped++; return; }
    have[key] = true;
    var p = {
      id: newId_('Plans'), month: month, name: s.name, qty: s.qty, unit_price: s.unit_price, category_id: s.category_id,
      member_id: s.member_id, note: s.note, status: 'TODO', tx_id: '', created_by: me.id, created_at: ts, updated_at: ts
    };
    insert_('Plans', p);
    copied++;
  });
  log_(me.id, 'COPY', 'PLN', '', { from: prev, to: month, copied: copied, skipped: skipped }, '');
  return { copied: copied, skipped: skipped };
}
