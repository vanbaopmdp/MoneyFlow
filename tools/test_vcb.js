/*
 * Test phần biên lai Vietcombank: đọc nội dung thư, tạo giao dịch, chống trừ tiền 2 lần.
 * Chạy:  node tools/test_vcb.js
 */
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var createGasMock = require('./mock_gas.js').createGasMock;

var SRC = path.join(__dirname, '..', 'projects', 'moneyflow');
var FILES = ['Config.gs', 'Db.gs', 'Ledger.gs', 'Auth.gs', 'Tx.gs', 'Manage.gs', 'Plan.gs', 'Backup.gs', 'Setup.gs', 'Mail.gs', 'Api.gs'];

var mock = createGasMock();
var G = Object.assign({ console: { log: function () { }, error: function () { } }, JSON: JSON, Math: Math }, mock.globals);
vm.createContext(G);
FILES.forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), G, { filename: f }); });

var pass = 0, failN = 0, section = '';
function sec(n) { section = n; console.log('\n== ' + n); }
function ok(c, m) { if (c) pass++; else { failN++; console.log('  FAIL [' + section + '] ' + m); } }
function eq(a, b, m) { ok(JSON.stringify(a) === JSON.stringify(b), m + ' (nhận ' + JSON.stringify(a) + ', cần ' + JSON.stringify(b) + ')'); }

/* Nội dung thư chuyển tiếp giống hệt dạng Gmail trả về (nhãn bọc *, liên kết số điện thoại sau dãy số). */
function mail(o) {
  return ['---------- Forwarded message ---------', 'Từ: <VCBDigibank@info.vietcombank.com.vn>', 'Subject: Biên lai chuyển tiền qua tài khoản', '', '[image: Vietcombank]', '',
    '*Biên lai chuyển tiền qua tài khoản*', '*(Payment Receipt)*', '*Ngày, giờ giao dịch*', '*Trans. Date, Time* ' + o.date,
    '*Số lệnh giao dịch*', '*Order Number* ' + o.order + ' <(732)%20772-5862>', '*Tài khoản nguồn*', '*Debit Account* ' + o.debit,
    '*Tên người chuyển tiền*', '*Remitter’s name* ' + o.remit, '*Tài khoản người hưởng*', '*Credit Account* ' + o.credit,
    '*Tên người hưởng*', '*Beneficiary Name* ' + o.ben, '*Tên ngân hàng hưởng*', '*Beneficiary Bank Name* ' + (o.bank || 'Ngân hàng X'),
    '*Số tiền*', '*Amount* ' + o.amount, '*Loại phí*', '*Charge Code* Người chuyển trả', '*Exclude * *Số tiền phí*', '', '',
    '*Charge AmountNet incomeVAT* ' + (o.fee || '0 VND'), '', '0 VND', '0 VND', '*Nội dung chuyển tiền*', '*Details of Payment* ' + (o.details || 'chuyen tien'), ''].join('\r\n');
}

function withLock(fn) { return G.withLock_(fn); }
var seq = 0;
function addMail(o) {
  var body = mail(o);
  var parsed = G.parseVcb_(body);
  seq++;
  withLock(function () {
    G.insert_('ImportQueue', {
      id: 'IMP-TEST-' + seq, received_at: '2026-12-11 10:3' + (seq % 10) + ':00', source: 'VCB_EMAIL', fingerprint: 'VCB:' + parsed.order,
      raw: body, parsed: JSON.stringify(parsed), result: parsed.order && parsed.amount ? 'READ' : 'PARSE_ERROR', tx_id: '', error: ''
    });
  });
  return parsed;
}
function run() { return withLock(function () { return G.vcbCreateTx_(); }); }
function txs() { return withLock(function () { return G.rows_('Transactions').slice(); }); }
function queue(order) { return withLock(function () { return G.rows_('ImportQueue').filter(function (q) { return q.fingerprint === 'VCB:' + order; })[0]; }); }
function balances() {
  return withLock(function () { return G.L_balances(G.rows_('Accounts'), G.rows_('Transactions')); });
}

try {
  sec('0. Chuẩn bị');
  G.caiDat();
  var members = withLock(function () { return G.rows_('Members').slice(); });
  var H = members.filter(function (m) { return m.role === 'HUSBAND'; })[0];
  var W = members.filter(function (m) { return m.role === 'WIFE'; })[0];
  function acc(id, name, owner, no, opening) {
    withLock(function () {
      G.insert_('Accounts', { id: id, name: name, type: 'BANK', owner: owner, bank: 'Vietcombank', account_no: no, opening_balance: opening, active: true, sort: 20, note: '', created_at: '2026-12-11 10:00:00', updated_at: '2026-12-11 10:00:00' });
    });
  }
  acc('ACC-T-H', 'VCB của Chồng', H.id, '9335056407', 10000000);
  acc('ACC-T-W', 'VCB của Vợ', W.id, '1031364697', 5000000);

  sec('1. Đọc 2 biên lai thật');
  var pa = addMail({ date: '17:31 Thứ Tư 02/12/2026', order: '17327725862', debit: '9335056407', remit: 'TO VAN BAO', credit: '119003077198', ben: 'CONG TY TNHH TRUYEN THONG SO', bank: 'Ngân hàng TMCP Công Thương Việt Nam', amount: '305,000 VND' });
  var pb = addMail({ date: '08:44 Thứ Ba 01/12/2026', order: '17302172550', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '225615454', ben: 'PHAM MINH TRIET', bank: 'Ngân hàng Việt Nam Thịnh Vượng', amount: '28,000 VND' });
  eq([pa.order, pa.amount, pa.fee, pa.debit_account, pa.credit_account], ['17327725862', 305000, 0, '9335056407', '119003077198'], 'biên lai 1 đọc đúng');
  eq([pb.order, pb.amount, pb.beneficiary], ['17302172550', 28000, 'PHAM MINH TRIET'], 'biên lai 2 đọc đúng');

  sec('2. Tạo giao dịch, trừ đúng tài khoản');
  var msg = run();
  ok(msg.indexOf('tạo mới 2') >= 0, 'tạo 2 giao dịch: ' + msg);
  var all = txs();
  eq(all.length, 2, 'có 2 giao dịch');
  var ta = all.filter(function (t) { return t.bank_ref === '17327725862'; })[0];
  eq([ta.type, ta.amount, ta.account_id, ta.member_id, ta.status, ta.source], ['EXPENSE', 305000, 'ACC-T-H', H.id, 'NEEDS_REVIEW', 'VCB_EMAIL'], 'giao dịch 1: chi từ tài khoản chồng, chờ phân loại');
  ok(ta.datetime === '2026-12-02 17:31', 'giờ giao dịch lấy từ biên lai: ' + ta.datetime);
  ok(ta.note.indexOf('17327725862') >= 0 && ta.note.indexOf('CONG TY TNHH TRUYEN THONG SO') >= 0 && ta.note.indexOf('119003077198') >= 0 && ta.note.indexOf('Công Thương') >= 0 && ta.note.indexOf('9335056407') >= 0,
    'ghi chú có đủ số lệnh, tài khoản nguồn, nhận, người hưởng, ngân hàng');
  ok(ta.note.indexOf('02/12/2026 17:31') >= 0 && ta.note.indexOf('2026-12-02') < 0, 'ngày trong ghi chú dạng dd/MM/yyyy: ' + ta.note.slice(0, 40));
  ok(ta.datetime === '2026-12-02 17:31', 'dữ liệu lưu trong Sheet vẫn yyyy-MM-dd (để sắp xếp, lọc theo tháng)');
  ok(ta.raw.indexOf('Order Number') >= 0, 'lưu nội dung thư gốc vào raw');
  var bal = balances();
  eq([bal['ACC-T-H'], bal['ACC-T-W']], [10000000 - 305000, 5000000 - 28000], 'số dư trừ đúng từng tài khoản');
  eq([queue('17327725862').result, queue('17327725862').tx_id], ['CREATED', ta.id], 'ImportQueue ghi tx_id');
  var logs = withLock(function () { return G.rows_('TransactionLogs').filter(function (l) { return l.entity_id === ta.id; }); });
  ok(logs.length === 1 && logs[0].action === 'CREATE', 'có log tạo giao dịch');
  var lc = JSON.parse(logs[0].changes);
  ok(lc.receipt && lc.receipt.order === '17327725862' && lc.receipt.credit_account === '119003077198' && lc.receipt.beneficiary_bank.indexOf('Công Thương') >= 0 && lc.queue_id,
    'log lưu đầy đủ thông tin biên lai');

  sec('3. Chạy lại không trừ tiền 2 lần');
  run(); run();
  eq(txs().length, 2, 'chạy lại 2 lần vẫn 2 giao dịch');
  /* Thư trùng số lệnh (nhận ở cả 2 hộp thư) được script chặn từ bước đọc; ở đây thử cả trường hợp lọt vào ImportQueue */
  seq++;
  withLock(function () { G.insert_('ImportQueue', { id: 'IMP-DUP', received_at: '2026-12-11 11:00:00', source: 'VCB_EMAIL', fingerprint: 'GMAIL:zzz', raw: 'x', parsed: JSON.stringify(pa), result: 'READ', tx_id: '', error: '' }); });
  msg = run();
  eq(txs().length, 2, 'cùng số lệnh xuất hiện lần nữa vẫn không tạo thêm');
  ok(msg.indexOf('đã có sẵn 1') >= 0, 'báo đã có sẵn: ' + msg);
  eq(bal = balances(), balances(), 'số dư không đổi');
  eq(balances()['ACC-T-H'], 10000000 - 305000, 'số dư chồng vẫn đúng');

  sec('4. Giao dịch đã xóa vào thùng rác không bị tạo lại');
  withLock(function () { var t = G.byId_('Transactions', ta.id); t.deleted = true; t.deleted_by = H.id; t.deleted_at = '2026-12-11 11:05:00'; t.delete_reason = 'test'; G.update_('Transactions', t); });
  seq++;
  withLock(function () { G.insert_('ImportQueue', { id: 'IMP-DUP2', received_at: '2026-12-11 11:06:00', source: 'VCB_EMAIL', fingerprint: 'GMAIL:yyy', raw: 'x', parsed: JSON.stringify(pa), result: 'READ', tx_id: '', error: '' }); });
  run();
  eq(txs().length, 2, 'không tạo lại giao dịch đã xóa');
  withLock(function () { var t = G.byId_('Transactions', ta.id); t.deleted = false; G.update_('Transactions', t); });

  sec('5. Chuyển khoản nội bộ vợ ↔ chồng');
  addMail({ date: '09:00 Thứ Năm 03/12/2026', order: '9000000001', debit: '9335056407', remit: 'TO VAN BAO', credit: '1031364697', ben: 'TRAN THI TRUC QUYNH', amount: '1,000,000 VND' });
  addMail({ date: '09:10 Thứ Năm 03/12/2026', order: '9000000002', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '555555', ben: 'TO VAN BAO', amount: '200,000 VND' });
  run();
  var t1 = txs().filter(function (t) { return t.bank_ref === '9000000001'; })[0];
  var t2 = txs().filter(function (t) { return t.bank_ref === '9000000002'; })[0];
  eq([t1.type, t1.account_id, t1.to_account_id, t1.status, t1.category_id], ['TRANSFER', 'ACC-T-H', 'ACC-T-W', 'CONFIRMED', ''], 'khớp theo số tài khoản nhận → chuyển nội bộ');
  eq([t2.type, t2.account_id, t2.to_account_id, t2.status], ['TRANSFER', 'ACC-T-W', 'ACC-T-H', 'CONFIRMED'], 'khớp theo tên người hưởng → chuyển nội bộ');
  bal = balances();
  eq([bal['ACC-T-H'], bal['ACC-T-W']], [10000000 - 305000 - 1000000 + 200000, 5000000 - 28000 + 1000000 - 200000], 'chuyển nội bộ: trừ bên chuyển, cộng bên nhận');
  eq(bal['ACC-T-H'] + bal['ACC-T-W'], 15000000 - 305000 - 28000, 'tổng tài sản chỉ giảm phần chi ra ngoài');
  var totals = withLock(function () { return G.L_totals(G.rows_('Transactions')); });
  eq(totals.expense, 305000 + 28000, 'chuyển nội bộ không tính là chi');

  sec('6. Người kia có nhiều tài khoản → chờ chọn, vẫn trừ tiền bên chuyển');
  acc('ACC-T-W2', 'VCB 2 của Vợ', W.id, '777000111', 0);
  addMail({ date: '10:00 Thứ Năm 03/12/2026', order: '9000000003', debit: '9335056407', remit: 'TO VAN BAO', credit: '888888', ben: 'TRAN THI TRUC QUYNH', amount: '50,000 VND' });
  run();
  var t3 = txs().filter(function (t) { return t.bank_ref === '9000000003'; })[0];
  eq([t3.type, t3.status, t3.to_account_id], ['EXPENSE', 'NEEDS_REVIEW', ''], 'không đoán tài khoản nhận');
  ok(t3.note.indexOf('chuyển khoản nội bộ') >= 0, 'ghi chú nhắc đây có thể là chuyển nội bộ');

  sec('7. Phí ngân hàng');
  addMail({ date: '11:00 Thứ Năm 03/12/2026', order: '9000000004', debit: '9335056407', remit: 'TO VAN BAO', credit: '999', ben: 'NGUOI LA', amount: '100,000 VND', fee: '7,700 VND' });
  msg = run();
  var main4 = txs().filter(function (t) { return t.bank_ref === '9000000004'; })[0];
  var fee4 = txs().filter(function (t) { return t.bank_ref === '9000000004-FEE'; })[0];
  ok(main4 && fee4, 'tạo cả giao dịch chính và khoản phí');
  eq([fee4.type, fee4.amount, fee4.account_id, fee4.status, fee4.scope], ['EXPENSE', 7700, 'ACC-T-H', 'CONFIRMED', 'PERSONAL'], 'khoản phí đúng tài khoản, đã xác nhận');
  var feeCat = withLock(function () { return G.byId_('Categories', fee4.category_id); });
  eq(feeCat && feeCat.name, 'Phí ngân hàng', 'phí vào danh mục Phí ngân hàng');
  var before = txs().length;
  run(); run();
  eq(txs().length, before, 'chạy lại không tạo thêm phí');

  sec('8. Ghép với giao dịch nhập tay (không trừ 2 lần)');
  function manual(id, dt, amount, acc, type) {
    withLock(function () {
      G.insert_('Transactions', { id: id, datetime: dt, type: type || 'EXPENSE', amount: amount, category_id: 'x', scope: 'PERSONAL', member_id: H.id, account_id: acc, to_account_id: '',
        description: 'Cà phê', note: '', source: 'MANUAL', status: 'CONFIRMED', deleted: false, bank_ref: '', fingerprint: '', raw: '', created_by: H.id, created_at: '2026-12-04 08:00:00', updated_by: H.id, updated_at: '2026-12-04 08:00:00', rev: 1, deleted_by: '', deleted_at: '', delete_reason: '' });
    });
  }
  manual('TX-M1', '2026-12-04 20:00', 45000, 'ACC-T-H');
  var balBefore = balances()['ACC-T-H'];
  var cntBefore = txs().length;
  addMail({ date: '20:05 Thứ Sáu 04/12/2026', order: '9000000005', debit: '9335056407', remit: 'TO VAN BAO', credit: '123', ben: 'QUAN CAFE', amount: '45,000 VND' });
  msg = run();
  ok(msg.indexOf('ghép với giao dịch nhập tay 1') >= 0, 'ghép: ' + msg);
  eq(txs().length, cntBefore, 'không tạo giao dịch mới');
  eq(balances()['ACC-T-H'], balBefore, 'số dư không bị trừ thêm');
  var m1 = txs().filter(function (t) { return t.id === 'TX-M1'; })[0];
  eq([m1.bank_ref, m1.rev, m1.category_id, m1.description, m1.status], ['9000000005', 2, 'x', 'Cà phê', 'CONFIRMED'], 'giữ nguyên phân loại người dùng, thêm số lệnh');
  ok(m1.note.indexOf('QUAN CAFE') >= 0 && m1.raw.indexOf('Order Number') >= 0, 'ghi chú và raw có thông tin biên lai');
  eq(queue('9000000005').result, 'MERGED', 'ImportQueue ghi MERGED');
  var lg = withLock(function () { return G.rows_('TransactionLogs').filter(function (l) { return l.entity_id === 'TX-M1' && l.action === 'UPDATE'; }); });
  ok(lg.length === 1 && JSON.parse(lg[0].changes).receipt.order === '9000000005', 'log ghép có đầy đủ biên lai');

  sec('9. Nhiều giao dịch nhập tay trùng → không tự ghép');
  manual('TX-M2', '2026-12-05 12:00', 60000, 'ACC-T-H');
  manual('TX-M3', '2026-12-05 18:00', 60000, 'ACC-T-H');
  cntBefore = txs().length; balBefore = balances()['ACC-T-H'];
  addMail({ date: '19:00 Thứ Bảy 05/12/2026', order: '9000000006', debit: '9335056407', remit: 'TO VAN BAO', credit: '124', ben: 'QUAN AN', amount: '60,000 VND' });
  msg = run();
  eq(txs().length, cntBefore, 'không tạo, không ghép');
  var q6 = queue('9000000006');
  ok(q6.result === 'READ' && !q6.tx_id && q6.error.indexOf('TX-M2') >= 0 && q6.error.indexOf('TX-M3') >= 0, 'báo rõ 2 giao dịch trùng trong cột error');
  eq(balances()['ACC-T-H'], balBefore, 'số dư không đổi');
  withLock(function () { var t = G.byId_('Transactions', 'TX-M3'); t.deleted = true; G.update_('Transactions', t); });
  run();
  eq(queue('9000000006').result, 'MERGED', 'sau khi xóa bớt 1 giao dịch trùng, chạy lại tự ghép');

  sec('10. Không có tài khoản khớp / không đúng chiều');
  addMail({ date: '08:00 Thứ Hai 07/12/2026', order: '9000000007', debit: '0000000000', remit: 'AI DO', credit: '1', ben: 'X', amount: '10,000 VND' });
  cntBefore = txs().length;
  run();
  eq(txs().length, cntBefore, 'không có tài khoản nguồn thì không tạo');
  ok(queue('9000000007').result === 'READ' && queue('9000000007').error.indexOf('0000000000') >= 0, 'báo thiếu tài khoản trong error');
  manual('TX-M4', '2026-12-08 08:00', 11000, 'ACC-T-W');
  withLock(function () { var t = G.byId_('Transactions', 'TX-M4'); t.type = 'INCOME'; G.update_('Transactions', t); });
  addMail({ date: '08:00 Thứ Ba 08/12/2026', order: '9000000008', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '2', ben: 'Y', amount: '11,000 VND' });
  run();
  eq(queue('9000000008').result, 'CREATED', 'giao dịch thu nhập cùng số tiền không bị ghép nhầm với tiền ra');

  sec('11. Công tắc tự động');
  eq(withLock(function () { return G.getSetting_('vcb_auto_create'); }), 'FALSE', 'mặc định tắt: docMailVcb không tự tạo giao dịch');

  sec('13. Tự phân loại theo người nhận');
  var CAT = withLock(function () { var m = {}; G.rows_('Categories').forEach(function (c) { m[c.name] = c.id; }); return m; });
  function byRef(o) { return txs().filter(function (t) { return t.bank_ref === o; })[0]; }
  function userSave(t, cat, scope) {
    return withLock(function () {
      return G.txSave_(H, { id: t.id, rev: t.rev, type: 'EXPENSE', datetime: t.datetime, amount: t.amount, account_id: t.account_id, member_id: t.member_id,
        category_id: cat, scope: scope || 'FAMILY', description: t.description, note: t.note });
    });
  }
  var BUN = { debit: '9335056407', remit: 'TO VAN BAO', credit: '777001', ben: 'BUN BO HUE CO BA' };
  addMail(Object.assign({ date: '07:00 Thứ Tư 09/12/2026', order: '9100000001', amount: '50,000 VND' }, BUN));
  addMail(Object.assign({ date: '07:10 Thứ Năm 10/12/2026', order: '9100000002', amount: '55,000 VND' }, BUN));
  run();
  eq([byRef('9100000001').status, byRef('9100000001').category_id], ['NEEDS_REVIEW', ''], 'người nhận mới (chưa có lịch sử) → vẫn chờ phân loại');
  eq(byRef('9100000002').status, 'NEEDS_REVIEW', 'giao dịch thứ 2 cùng người nhận cũng chờ');
  var sv = userSave(byRef('9100000001'), CAT['Ăn uống'], 'FAMILY');
  eq(sv.auto_spread, 1, 'phân loại 1 giao dịch → tự gắn thêm 1 giao dịch đang chờ cùng người nhận');
  var t2 = byRef('9100000002');
  eq([t2.status, t2.category_id, t2.scope], ['AUTO', CAT['Ăn uống'], 'FAMILY'], 'giao dịch đang chờ được gắn Ăn uống, trạng thái Tự phân loại');
  var lg2 = withLock(function () { return G.rows_('TransactionLogs').filter(function (l) { return l.entity_id === t2.id && l.action === 'UPDATE'; }); });
  ok(lg2.length === 1 && lg2[0].reason.indexOf('Tự phân loại') === 0, 'có nhật ký tự phân loại');
  var nrBefore = withLock(function () { return G.bootstrap_(H).needs_review; });

  addMail(Object.assign({ date: '07:20 Thứ Sáu 11/12/2026', order: '9100000003', amount: '60,000 VND' }, BUN, { ben: 'BUN BO HUE  CÔ BA' }));
  addMail({ date: '07:30 Thứ Sáu 11/12/2026', order: '9100000004', debit: '9335056407', remit: 'TO VAN BAO', credit: '888999', ben: 'Bun Bo Hue Co Ba', amount: '40,000 VND' });
  run();
  var t3 = byRef('9100000003'), t4 = byRef('9100000004');
  eq([t3.status, t3.category_id, t3.scope], ['AUTO', CAT['Ăn uống'], 'FAMILY'], 'giao dịch mới trùng số tài khoản → tự gắn Ăn uống');
  ok(t3.note.indexOf('Tự phân loại: Ăn uống') === 0, 'ghi chú nói rõ vì sao tự gắn');
  eq([t4.status, t4.category_id], ['AUTO', CAT['Ăn uống']], 'khác số tài khoản nhưng trùng tên (không dấu, không phân biệt hoa thường) → tự gắn');
  eq(withLock(function () { return G.bootstrap_(H).needs_review; }), nrBefore, 'giao dịch tự phân loại không tính vào "Cần phân loại"');

  /* Người dùng đổi ý: lần gắn gần nhất được dùng; giao dịch đã xác nhận không bị sửa lại */
  sv = userSave(byRef('9100000001'), CAT['Mua sắm'], 'PERSONAL');
  eq(sv.auto_spread, 0, 'không còn giao dịch chờ → không gắn thêm');
  eq(byRef('9100000003').category_id, CAT['Ăn uống'], 'giao dịch đã tự gắn trước đó không bị đổi theo');
  addMail(Object.assign({ date: '08:00 Thứ Bảy 12/12/2026', order: '9100000005', amount: '70,000 VND' }, BUN));
  run();
  eq([byRef('9100000005').category_id, byRef('9100000005').scope], [CAT['Mua sắm'], 'PERSONAL'], 'dùng danh mục + phạm vi của lần xác nhận gần nhất');

  /* Ưu tiên trùng số tài khoản hơn trùng tên */
  var tn = byRef('9100000004');
  userSave(tn, CAT['Giải trí'], 'FAMILY'); /* tên trùng, TK 888999, mới hơn */
  addMail(Object.assign({ date: '08:10 Thứ Bảy 12/12/2026', order: '9100000006', amount: '20,000 VND' }, BUN));
  run();
  eq(byRef('9100000006').category_id, CAT['Mua sắm'], 'trùng số tài khoản được ưu tiên hơn trùng tên');

  /* Chỉ học từ giao dịch đã xác nhận: xóa các giao dịch xác nhận → không đoán nữa (không học từ giao dịch tự gắn) */
  var delIds = ['9100000001', '9100000004'].map(function (o) { return byRef(o).id; });
  withLock(function () { delIds.forEach(function (id) { var t = G.byId_('Transactions', id); t.deleted = true; G.update_('Transactions', t); }); });
  addMail(Object.assign({ date: '09:00 Chủ Nhật 13/12/2026', order: '9100000007', amount: '30,000 VND' }, BUN));
  run();
  eq([byRef('9100000007').status, byRef('9100000007').category_id], ['NEEDS_REVIEW', ''], 'không học từ giao dịch tự phân loại / đã xóa');

  /* Danh mục bị ẩn thì không dùng để đoán */
  userSave(byRef('9100000007'), CAT['Giải trí'], 'FAMILY');
  withLock(function () { var c = G.byId_('Categories', CAT['Giải trí']); c.active = false; G.update_('Categories', c); });
  addMail(Object.assign({ date: '09:10 Chủ Nhật 13/12/2026', order: '9100000008', amount: '31,000 VND' }, BUN));
  run();
  eq(byRef('9100000008').status, 'NEEDS_REVIEW', 'danh mục đã ẩn → không tự gắn');
  withLock(function () { var c = G.byId_('Categories', CAT['Giải trí']); c.active = true; G.update_('Categories', c); });

  /* Tài khoản chung (chưa biết ai chi): điền sẵn danh mục nhưng vẫn chờ phân loại */
  withLock(function () {
    G.insert_('Accounts', { id: 'ACC-T-J', name: 'VCB chung', type: 'BANK', owner: 'JOINT', bank: 'Vietcombank', account_no: '5550001', opening_balance: 1000000, active: true, sort: 30, note: '', created_at: '2026-12-11 10:00:00', updated_at: '2026-12-11 10:00:00' });
  });
  addMail({ date: '09:20 Chủ Nhật 13/12/2026', order: '9100000009', debit: '5550001', remit: 'CHUNG', credit: '777001', ben: 'BUN BO HUE CO BA', amount: '32,000 VND' });
  run();
  var tj = byRef('9100000009');
  eq([tj.status, tj.category_id, tj.member_id], ['NEEDS_REVIEW', CAT['Giải trí'], ''], 'tài khoản chung: điền sẵn danh mục, vẫn chờ chọn người chi');

  sec('12. Số dư độc lập');
  var ss = G.SpreadsheetApp.openById(mock.PROPS.SS_ID);
  function table(n) { var d = ss.getSheetByName(n).data, h = d[0]; return d.slice(1).filter(function (r) { return r[0]; }).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; }); }
  var ind = {};
  table('Accounts').forEach(function (a) { ind[a.id] = Number(a.opening_balance); });
  table('Transactions').forEach(function (t) {
    if (t.deleted === 'TRUE' || t.deleted === true) return;
    var a = Number(t.amount);
    if (t.type === 'INCOME') ind[t.account_id] += a; else if (t.type === 'EXPENSE') ind[t.account_id] -= a;
    else if (t.type === 'TRANSFER') { ind[t.account_id] -= a; ind[t.to_account_id] += a; }
  });
  var app = balances();
  ok(Object.keys(ind).every(function (k) { return ind[k] === app[k]; }), 'số dư app khớp số dư tính độc lập');
  var refs = table('Transactions').map(function (t) { return t.bank_ref; }).filter(function (r) { return r; });
  eq(refs.length, new Set(refs).size, 'không có 2 giao dịch cùng số lệnh');
} catch (e) {
  failN++;
  console.log('\nLỖI DỪNG TEST [' + section + ']: ' + (e.stack || e));
}

console.log('\n' + (failN ? 'CÓ LỖI: ' + failN + ' kiểm tra sai' : 'TẤT CẢ ĐẠT') + ' – ' + pass + ' kiểm tra đạt.');
process.exit(failN ? 1 : 0);
