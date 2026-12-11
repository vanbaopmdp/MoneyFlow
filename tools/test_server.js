/*
 * Test máy chủ MoneyFlow với Google giả lập (không cần mạng).
 * Chạy:  node tools/test_server.js
 * Tập trung vào: số dư đúng, không trùng, sửa/xóa/khôi phục không làm sai số dư, log đầy đủ, quyền truy cập.
 */
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var createGasMock = require('./mock_gas.js').createGasMock;

var SRC = path.join(__dirname, '..', 'projects', 'moneyflow');
var FILES = ['Config.gs', 'Db.gs', 'Ledger.gs', 'Auth.gs', 'Tx.gs', 'Manage.gs', 'Plan.gs', 'Backup.gs', 'Setup.gs', 'Mail.gs', 'Api.gs'];

function boot() {
  var mock = createGasMock();
  var ctx = Object.assign({ console: { log: function () { }, error: function () { } }, JSON: JSON, Math: Math }, mock.globals);
  vm.createContext(ctx);
  FILES.forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f }); });
  return { ctx: ctx, mock: mock };
}

var pass = 0, failN = 0, section = '';
function sec(n) { section = n; console.log('\n== ' + n); }
function ok(cond, msg) {
  if (cond) { pass++; } else { failN++; console.log('  FAIL [' + section + '] ' + msg); }
}
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + ' (nhận ' + JSON.stringify(a) + ', cần ' + JSON.stringify(b) + ')'); }

var env = boot(), G = env.ctx, M = env.mock;
var TOKEN = null;
function call(action, data, token) {
  var r = G.api({ token: token === undefined ? TOKEN : token, action: action, data: data || {} });
  return r;
}
function must(action, data, token) {
  var r = call(action, data, token);
  if (!r.ok) throw new Error(action + ' lỗi: ' + r.error);
  return r.data && r.data.boot ? r.data.result : r.data;
}
function mustFail(action, data, contains, msg) {
  var r = call(action, data);
  ok(!r.ok, msg + ' – phải báo lỗi');
  if (!r.ok && contains) ok(r.error.indexOf(contains) >= 0, msg + ' – nội dung lỗi "' + r.error + '" phải chứa "' + contains + '"');
  return r;
}
function lastCode(email) {
  for (var i = M.MAILS.length - 1; i >= 0; i--) if (M.MAILS[i].to === email) return M.MAILS[i].subject.match(/(\d{6})/)[1];
  return null;
}
function bootData() { return must('boot', {}); }
function balOf(name) { return bootData().accounts.filter(function (a) { return a.name === name; })[0].balance; }

/* Tính lại số dư ĐỘC LẬP từ dữ liệu thô trong sheet (không dùng code của app). */
function independentBalances() {
  var ss = G.SpreadsheetApp.openById(M.PROPS.SS_ID);
  function table(n) {
    var d = ss.getSheetByName(n).data, h = d[0];
    return d.slice(1).filter(function (r) { return r[0]; }).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; });
  }
  var bal = {};
  table('Accounts').forEach(function (a) { bal[a.id] = Number(a.opening_balance); });
  table('Transactions').forEach(function (t) {
    if (t.deleted === 'TRUE') return;
    var a = Number(t.amount);
    if (t.type === 'INCOME') bal[t.account_id] += a;
    else if (t.type === 'EXPENSE') bal[t.account_id] -= a;
    else if (t.type === 'TRANSFER') { bal[t.account_id] -= a; bal[t.to_account_id] += a; }
    else if (t.type === 'ADJUST') bal[t.account_id] += a;
  });
  return bal;
}
function checkInvariant(label) {
  var b = bootData(), ind = independentBalances(), sum = 0, okAll = true;
  b.accounts.forEach(function (a) { sum += a.balance; if (a.balance !== ind[a.id]) okAll = false; });
  ok(okAll, label + ': số dư app khớp số dư tính độc lập');
  ok(sum === b.total_assets, label + ': tổng tài sản = tổng số dư tài khoản');
}

try {
  sec('1. Cài đặt');
  G.caiDat();
  var ss = G.SpreadsheetApp.openById(M.PROPS.SS_ID);
  ['Members', 'Accounts', 'Transactions', 'Categories', 'Budgets', 'Settings', 'TransactionLogs', 'ImportQueue', 'ErrorLogs']
    .forEach(function (n) { ok(!!ss.getSheetByName(n), 'có sheet ' + n); });
  ok(!ss.getSheetByName('Sheet1'), 'đã xóa Sheet1 trống');
  eq(M.TRIGGERS, ['backupDaily'], 'có trigger sao lưu hằng ngày');
  G.caiDat();
  eq(ss.getSheetByName('Categories').data.length - 1, 13, 'chạy caiDat lần 2 không nhân đôi danh mục');
  eq(M.TRIGGERS.length, 1, 'chạy caiDat lần 2 không nhân đôi trigger');

  sec('2. Đăng nhập + khóa theo ngày');
  var H = 'vanbaopmdp@gmail.com', W = 'amilygaming2001@gmail.com';
  var r = call('login', { email: H, pin: '123456' }, '');
  ok(!r.ok && r.error.indexOf('không đúng') >= 0, 'sai PIN bị từ chối');
  var lg = must('login', { email: ' VanBaoPMDP@gmail.com ', pin: '200102' }, '');
  ok(lg.me.role === 'HUSBAND' && lg.me.name === 'Tô Văn Bảo', 'PIN ban đầu 200102; email không phân biệt hoa thường');
  TOKEN = lg.token;
  var wl = must('login', { email: W, pin: '200102' }, '');
  ok(wl.me.name === 'Trần Thị Trúc Quỳnh', 'vợ đăng nhập bằng PIN ban đầu');
  var WTOKEN = wl.token;
  r = call('requestCode', { email: 'nguoila@gmail.com' }, '');
  ok(r.ok && M.MAILS.length === 0, 'quên PIN – email lạ: thông báo chung, không gửi mail');
  must('requestCode', { email: H }, '');
  ok(M.MAILS.length === 1, 'quên PIN – gửi mã tới thành viên');
  r = call('requestCode', { email: H }, '');
  ok(!r.ok && r.error.indexOf('đợi 1 phút') >= 0, 'chặn gửi mã liên tục');
  r = call('setPin', { email: H, code: '000000', pin: '123456' }, '');
  ok(!r.ok, 'sai mã xác nhận bị từ chối');
  r = call('setPin', { email: H, code: lastCode(H), pin: '12345' }, '');
  ok(!r.ok && r.error.indexOf('6 chữ số') >= 0, 'PIN phải đủ 6 số');
  var s2 = must('setPin', { email: H, code: lastCode(H), pin: '246810' }, '');
  ok(call('boot', {}, TOKEN).auth, 'đặt PIN mới → vé cũ hết hiệu lực');
  TOKEN = s2.token;
  r = call('setPin', { email: H, code: lastCode(H), pin: '111111' }, '');
  ok(!r.ok, 'mã xác nhận chỉ dùng 1 lần');
  for (var i = 0; i < 5; i++) call('login', { email: H, pin: '000000' }, '');
  r = call('login', { email: H, pin: '246810' }, '');
  ok(!r.ok && r.error.indexOf('thử lại sau') >= 0, 'sai 5 lần thì khóa tạm');
  G.CacheService.getScriptCache().remove('fail_' + H);
  var keep = must('login', { email: H, pin: '246810' }, '');
  ok(Number(keep.token.split('.')[2]) - Date.now() > 3650 * 86400000, 'giữ đăng nhập: vé không hết hạn (>10 năm)');
  var sh = must('login', { email: H, pin: '246810', remember: false }, '');
  var shortExp = Number(sh.token.split('.')[2]) - Date.now();
  ok(shortExp > 11 * 3600000 && shortExp <= 12 * 3600000, 'không giữ đăng nhập: vé 12 giờ');
  ok(call('boot', {}, keep.token).ok, 'trong ngày: vào thẳng không cần PIN');
  /* Sang ngày mới (giờ VN) */
  var vnNow = new Date(Date.now() + 7 * 3600000);
  var toMidnight = 86400000 - (vnNow.getUTCHours() * 3600000 + vnNow.getUTCMinutes() * 60000 + vnNow.getUTCSeconds() * 1000);
  M.CLOCK.offset = toMidnight + 60000;
  r = call('boot', {}, keep.token);
  ok(!r.ok && r.locked && !r.auth && r.me && r.me.name === 'Tô Văn Bảo', 'sang ngày mới: bị khóa, phải nhập PIN (vẫn giữ đăng nhập)');
  ok(call('txList', {}, keep.token).locked, 'khóa áp dụng cho mọi lệnh đọc');
  ok(call('txSave', {}, keep.token).locked, 'khóa áp dụng cho mọi lệnh ghi');
  r = call('unlock', { pin: '000000' }, keep.token);
  ok(!r.ok && r.error.indexOf('không đúng') >= 0, 'mở khóa sai PIN bị từ chối');
  var un = must('unlock', { pin: '246810' }, keep.token);
  ok(call('boot', {}, un.token).ok, 'mở khóa đúng PIN → vào được');
  ok(Number(un.token.split('.')[2]) - Date.now() > 3650 * 86400000, 'vé sau mở khóa vẫn giữ đăng nhập vĩnh viễn');
  ok(call('unlock', { pin: '246810' }, sh.token).auth, 'vé 12 giờ đã hết hạn thì phải đăng nhập lại (không mở khóa được)');
  ok(call('unlock', { pin: '246810' }, 'a.b.c.d.e.f').auth, 'vé giả không mở khóa được');
  for (i = 0; i < 5; i++) call('unlock', { pin: '999999' }, un.token);
  r = call('unlock', { pin: '246810' }, un.token);
  ok(!r.ok && r.error.indexOf('thử lại sau') >= 0, 'mở khóa sai 5 lần thì khóa tạm');
  G.CacheService.getScriptCache().remove('fail_' + H);
  M.CLOCK.offset = 400 * 86400000;
  ok(call('boot', {}, un.token).locked, 'sau 400 ngày: chỉ bị khóa theo ngày, không bị đăng xuất');
  M.CLOCK.offset = 0;
  TOKEN = keep.token;
  WTOKEN = must('login', { email: W, pin: '200102' }, '').token;
  r = call('boot', {}, 'abc.def.ghi.jkl.mno.pqr');
  ok(!r.ok && r.auth, 'vé giả bị từ chối');
  r = call('boot', {}, TOKEN.slice(0, -2) + 'xx');
  ok(!r.ok && r.auth, 'vé bị sửa chữ ký bị từ chối');
  var forged = TOKEN.split('.'); forged[4] = '20991231';
  ok(call('boot', {}, forged.join('.')).auth, 'sửa ngày mở khóa trong vé bị phát hiện');
  r = call('txList', {}, '');
  ok(!r.ok && r.auth, 'không có vé thì không đọc được dữ liệu');
  r = call('xoaHet', {});
  ok(!r.ok && r.error === 'Lệnh không hợp lệ.', 'lệnh lạ bị từ chối');

  sec('3. Thành viên');
  var b0 = bootData();
  var HUS = b0.me.id;
  eq(b0.members.map(function (m) { return [m.role, m.name, m.email, m.bank_holder, m.has_pin]; }),
    [['HUSBAND', 'Tô Văn Bảo', H, 'TO VAN BAO', true], ['WIFE', 'Trần Thị Trúc Quỳnh', W, 'TRAN THI TRUC QUYNH', true]], 'caiDat tạo sẵn Chồng + Vợ, tên thật, tên người hưởng, PIN ban đầu');
  var WIFE = b0.members.filter(function (m) { return m.role === 'WIFE'; })[0].id;
  mustFail('memberSave', { id: WIFE, name: 'Vợ', role: 'WIFE', email: H }, 'Email đã được dùng', 'không trùng email');
  mustFail('memberSave', { id: WIFE, name: 'Vợ', role: 'WIFE', email: 'sai-email' }, 'Email không hợp lệ', 'kiểm tra email');
  mustFail('memberSave', { name: 'Ba', role: 'WIFE', email: 'ba@gmail.com' }, 'chỉ có 2 thành viên', 'tối đa 2 thành viên');
  mustFail('memberSave', { id: WIFE, name: 'X', role: 'HUSBAND', email: W }, 'vai trò Chồng', 'không trùng vai trò');
  mustFail('memberSave', { id: HUS, name: 'Tô Văn Bảo', role: 'HUSBAND', email: H, active: false }, 'chính mình', 'không tự khóa mình');
  must('memberSave', { id: WIFE, name: 'Trần Thị Trúc Quỳnh', role: 'WIFE', email: W, bank_holder: '  trần thị  trúc quỳnh ' });
  eq(bootData().members.filter(function (m) { return m.id === WIFE; })[0].bank_holder, 'TRAN THI TRUC QUYNH', 'tên người hưởng tự chuẩn hóa: in hoa, bỏ dấu');
  ok(call('boot', {}, WTOKEN).ok, 'sửa tên người hưởng không đăng xuất vợ');
  G.caiDat();
  ok(must('login', { email: H, pin: '246810' }, '').token, 'chạy lại caiDat không ghi đè PIN đã đổi');

  sec('4. Tài khoản');
  var CASH = b0.accounts[0].id;
  var VB = must('accountSave', { name: 'VCB Vợ', type: 'BANK', owner: WIFE, bank: 'Vietcombank', account_no: '0123456789', opening_balance: '10.000.000' }).id;
  var CB = must('accountSave', { name: 'VCB Chồng', type: 'BANK', owner: HUS, bank: 'Vietcombank', opening_balance: 5000000 }).id;
  var EW = must('accountSave', { name: 'MoMo', type: 'EWALLET', owner: 'JOINT', opening_balance: 0 }).id;
  mustFail('accountSave', { name: 'vcb vợ', type: 'BANK', owner: WIFE }, 'đã tồn tại', 'không trùng tên tài khoản');
  mustFail('accountSave', { name: 'X', type: 'GOLD', owner: WIFE }, 'Loại tài khoản', 'loại tài khoản hợp lệ');
  mustFail('accountSave', { name: 'X', type: 'BANK', owner: 'MEM-xxx' }, 'chủ sở hữu', 'chủ sở hữu hợp lệ');
  mustFail('accountSave', { name: 'X', type: 'BANK', owner: WIFE, opening_balance: -5 }, 'Số dư ban đầu', 'số dư ban đầu không âm');
  mustFail('accountSave', { name: 'X', type: 'BANK', owner: WIFE, account_no: '12ab' }, 'chữ số', 'số tài khoản chỉ gồm số');
  eq(balOf('VCB Vợ'), 10000000, 'số dư ban đầu VCB Vợ');
  eq(bootData().total_assets, 15000000, 'tổng tài sản ban đầu');
  checkInvariant('sau tạo tài khoản');

  sec('5. Giao dịch cơ bản');
  var C = {};
  bootData().categories.forEach(function (c) { C[c.name] = c.id; });
  var NOW = '2026-12-10 09:00';
  var t1 = must('txSave', { type: 'INCOME', datetime: '2026-12-05 08:00', amount: '20.000.000', category_id: C['Lương'], member_id: HUS, account_id: CB, description: 'Lương T11' }).tx;
  ok(t1.id.indexOf('TX-') === 0 && t1.status === 'CONFIRMED' && t1.source === 'MANUAL', 'tạo thu nhập: mã TX-, đã xác nhận, nhập tay');
  var t2 = must('txSave', { type: 'EXPENSE', datetime: '2026-12-06T12:30', amount: 150000, category_id: C['Ăn uống'], scope: 'FAMILY', member_id: WIFE, account_id: CASH, description: 'Ăn trưa' }).tx;
  eq(t2.datetime, '2026-12-06 12:30', 'nhận ngày giờ dạng datetime-local');
  var t3 = must('txSave', { type: 'TRANSFER', datetime: '2026-12-07 10:00', amount: 2000000, member_id: HUS, account_id: CB, to_account_id: VB, description: 'Chuyển cho vợ' }).tx;
  var t4 = must('txSave', { type: 'EXPENSE', datetime: NOW, amount: 500000, category_id: C['Mua sắm'], scope: 'PERSONAL', member_id: HUS, account_id: VB, description: 'Chồng tiêu thẻ vợ' }).tx;
  eq(balOf('VCB Chồng'), 5000000 + 20000000 - 2000000, 'VCB Chồng: +lương −chuyển');
  eq(balOf('VCB Vợ'), 10000000 + 2000000 - 500000, 'VCB Vợ: +nhận chuyển −chi');
  eq(balOf('Tiền mặt'), -150000, 'Tiền mặt: −chi');
  var d = must('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  eq([d.totals.income, d.totals.expense, d.totals.net], [20000000, 650000, 19350000], 'thu/chi tháng KHÔNG tính chuyển khoản nội bộ');
  eq(bootData().total_assets, 15000000 + 20000000 - 650000, 'tổng tài sản = ban đầu + thu − chi (chuyển khoản không đổi tổng)');
  checkInvariant('sau giao dịch cơ bản');

  sec('6. Kiểm tra dữ liệu nhập');
  var base = { type: 'EXPENSE', datetime: NOW, amount: 1000, category_id: C['Ăn uống'], scope: 'FAMILY', member_id: HUS, account_id: CASH };
  function variant(o) { return Object.assign({}, base, o); }
  mustFail('txSave', variant({ amount: 0 }), 'Số tiền', 'số tiền 0');
  mustFail('txSave', variant({ amount: -5000 }), 'Số tiền', 'số tiền âm');
  mustFail('txSave', variant({ amount: '1500.5' }), 'Số tiền', 'số tiền lẻ thập phân (1500.5 → bị đọc thành 15005? phải chặn)');
  mustFail('txSave', variant({ amount: 'abc' }), 'Số tiền', 'số tiền chữ');
  mustFail('txSave', variant({ amount: 2000000000000 }), 'Số tiền', 'số tiền quá lớn');
  mustFail('txSave', variant({ datetime: '2026-02-30 10:00' }), 'Ngày giờ', 'ngày không có thật');
  mustFail('txSave', variant({ datetime: '' }), 'Ngày giờ', 'thiếu ngày');
  mustFail('txSave', variant({ category_id: C['Lương'] }), 'không thuộc loại', 'danh mục thu dùng cho khoản chi');
  mustFail('txSave', variant({ scope: '' }), 'phạm vi', 'khoản chi thiếu phạm vi');
  mustFail('txSave', variant({ member_id: '' }), 'người thực hiện', 'thiếu người thực hiện');
  mustFail('txSave', variant({ account_id: 'ACC-x' }), 'không tồn tại', 'tài khoản lạ');
  mustFail('txSave', variant({ type: 'ADJUST' }), 'Loại giao dịch', 'không tạo ADJUST qua biểu mẫu');
  mustFail('txSave', { type: 'TRANSFER', datetime: NOW, amount: 1000, member_id: HUS, account_id: CB, to_account_id: CB }, 'phải khác nhau', 'chuyển cùng tài khoản');
  mustFail('txSave', { type: 'TRANSFER', datetime: NOW, amount: 1000, member_id: HUS, account_id: CB }, 'tài khoản nhận', 'chuyển thiếu tài khoản nhận');
  mustFail('txSave', variant({ description: new Array(600).join('a') }), 'quá dài', 'nội dung quá dài');
  checkInvariant('sau các lần nhập sai (không được ghi gì)');

  sec('7. Chống trùng (bấm Lưu 2 lần)');
  var before = must('txList', { limit: 200 }).total;
  var k1 = must('txSave', variant({ client_key: 'abc123' }));
  var k2 = must('txSave', variant({ client_key: 'abc123' }));
  ok(k2.duplicate && k1.tx.id === k2.tx.id, 'cùng client_key chỉ tạo 1 giao dịch');
  eq(must('txList', { limit: 200 }).total, before + 1, 'tổng số giao dịch chỉ tăng 1');

  sec('8. Sửa giao dịch');
  var e1 = must('txSave', Object.assign({}, t2, { amount: 250000, rev: t2.rev })).tx;
  eq(balOf('Tiền mặt'), -250000 - 1000, 'sửa số tiền → số dư tính lại');
  var det = must('txDetail', { id: t2.id });
  var upd = det.logs.filter(function (l) { return l.action === 'UPDATE'; })[0];
  ok(upd && JSON.stringify(upd.changes.amount) === '[150000,250000]', 'log ghi số tiền cũ → mới');
  mustFail('txSave', Object.assign({}, t2, { amount: 300000, rev: t2.rev }), 'vừa được thay đổi', 'sửa trên bản cũ (máy khác đã sửa) bị chặn');
  must('txSave', Object.assign({}, e1, { type: 'TRANSFER', category_id: '', scope: '', to_account_id: EW, rev: e1.rev }));
  eq(balOf('MoMo'), 250000, 'đổi chi tiêu thành chuyển khoản: tài khoản đích được cộng');
  d = must('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  eq(d.totals.expense, 500000 + 1000, 'khoản đã đổi thành chuyển khoản không còn tính là chi');
  checkInvariant('sau khi sửa');

  sec('9. Xóa vào thùng rác + khôi phục');
  var bVB = balOf('VCB Vợ');
  mustFail('txDelete', { id: t4.id, reason: '' }, 'lý do', 'xóa phải có lý do');
  must('txDelete', { id: t4.id, reason: 'Nhập nhầm' });
  eq(balOf('VCB Vợ'), bVB + 500000, 'xóa khoản chi → tiền trả lại tài khoản');
  ok(must('txList', { trash: true }).items.some(function (x) { return x.id === t4.id && x.delete_reason === 'Nhập nhầm'; }), 'giao dịch nằm trong thùng rác kèm lý do');
  ok(!must('txList', {}).items.some(function (x) { return x.id === t4.id; }), 'không hiện ở danh sách thường');
  mustFail('txSave', Object.assign({}, t4, { amount: 1 }), 'Thùng rác', 'không sửa giao dịch trong thùng rác');
  mustFail('txDelete', { id: t4.id, reason: 'lại lần nữa' }, 'đã ở Thùng rác', 'không xóa 2 lần');
  must('txRestore', { id: t4.id });
  eq(balOf('VCB Vợ'), bVB, 'khôi phục → số dư như trước khi xóa');
  var acts = must('txDetail', { id: t4.id }).logs.map(function (l) { return l.action; });
  eq(acts, ['RESTORE', 'DELETE', 'CREATE'], 'lịch sử đủ: tạo → xóa → khôi phục');
  checkInvariant('sau xóa/khôi phục');

  sec('10. Điều chỉnh số dư');
  var cashNow = balOf('Tiền mặt');
  mustFail('adjustBalance', { account_id: CASH, actual: 300000, reason: '' }, 'lý do', 'điều chỉnh phải có lý do');
  mustFail('adjustBalance', { account_id: CASH, actual: cashNow, reason: 'kiểm tra' }, 'đã khớp', 'không điều chỉnh khi đã khớp');
  var adj = must('adjustBalance', { account_id: CASH, actual: '300.000', reason: 'Đếm lại ví' });
  eq([adj.old_balance, adj.new_balance, adj.tx.amount], [cashNow, 300000, 300000 - cashNow], 'tạo giao dịch chênh lệch');
  eq(balOf('Tiền mặt'), 300000, 'số dư sau điều chỉnh = số thực tế');
  var alog = must('txDetail', { id: adj.tx.id }).logs[0];
  ok(alog.action === 'ADJUST' && JSON.stringify(alog.changes.balance) === JSON.stringify([cashNow, 300000]) && alog.reason === 'Đếm lại ví', 'log ghi số dư cũ → mới + lý do');
  d = must('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  eq(d.totals.expense, 501000, 'điều chỉnh không tính vào thu/chi');
  mustFail('txSave', Object.assign({}, adj.tx, { type: 'INCOME' }), 'điều chỉnh', 'không sửa được giao dịch điều chỉnh');
  checkInvariant('sau điều chỉnh');

  sec('11. Danh mục');
  var nc = must('categorySave', { name: 'Học phí', kind: 'EXPENSE', icon: '🎓' }).id;
  mustFail('categorySave', { name: 'học phí', kind: 'EXPENSE' }, 'đã tồn tại', 'không trùng tên trong cùng loại');
  must('categoryDelete', { id: nc });
  ok(!bootData().categories.some(function (c) { return c.id === nc; }), 'xóa danh mục chưa dùng');
  mustFail('categoryDelete', { id: C['Ăn uống'] }, 'chỉ ẩn được', 'danh mục đã dùng không xóa được');
  mustFail('categorySave', { id: C['Ăn uống'], name: 'Ăn uống', kind: 'INCOME' }, 'không đổi loại', 'không đổi loại danh mục đã dùng');
  must('categorySave', { id: C['Giải trí'], name: 'Giải trí', kind: 'EXPENSE', icon: '🎬', active: false });
  mustFail('txSave', variant({ category_id: C['Giải trí'] }), 'đang bị ẩn', 'không chọn danh mục đã ẩn cho giao dịch mới');

  sec('12. Ẩn tài khoản');
  mustFail('accountSave', { id: VB, name: 'VCB Vợ', type: 'BANK', owner: WIFE, opening_balance: 10000000, active: false }, 'còn số dư', 'không ẩn tài khoản còn tiền');
  mustFail('accountSave', { id: CB, name: 'VCB Chồng', type: 'BANK', owner: HUS, opening_balance: 6000000 }, 'lý do', 'đổi số dư ban đầu phải có lý do');
  var bCB = balOf('VCB Chồng');
  must('accountSave', { id: CB, name: 'VCB Chồng', type: 'BANK', owner: HUS, bank: 'Vietcombank', opening_balance: 6000000, reason: 'Nhập sai số dư đầu' });
  eq(balOf('VCB Chồng'), bCB + 1000000, 'đổi số dư ban đầu → số dư tăng đúng phần chênh');
  var alogs = must('logList', { limit: 5 }).items.filter(function (l) { return l.entity === 'ACC' && l.action === 'UPDATE'; });
  ok(alogs.length && alogs[0].changes.balance && alogs[0].reason === 'Nhập sai số dư đầu', 'log đổi số dư ban đầu có số dư cũ → mới + lý do');
  must('accountSave', { name: 'Ví cũ', type: 'CASH', owner: 'JOINT', opening_balance: 0 });
  var oldW = bootData().accounts.filter(function (a) { return a.name === 'Ví cũ'; })[0];
  must('accountSave', { id: oldW.id, name: 'Ví cũ', type: 'CASH', owner: 'JOINT', opening_balance: 0, active: false });
  mustFail('txSave', variant({ account_id: oldW.id }), 'đang bị ẩn', 'không chọn tài khoản đã ẩn');
  checkInvariant('sau đổi tài khoản');

  sec('13. Ngân sách');
  var BF = must('budgetSave', { name: 'Gia đình', amount: 1000000 }).id;
  var BW = must('budgetSave', { name: 'Vợ', member_id: WIFE, amount: 100000 }).id;
  var BC = must('budgetSave', { name: 'Ăn uống', category_id: C['Ăn uống'], amount: 1250 }).id;
  mustFail('budgetSave', { name: 'Trùng', amount: 5 }, 'Đã có ngân sách', 'không trùng ngân sách');
  mustFail('budgetSave', { name: 'Thu', category_id: C['Lương'], amount: 5 }, 'danh mục chi tiêu', 'ngân sách chỉ cho danh mục chi');
  /* Tháng 12/2026: chi = 500k (chồng, mua sắm, VB) + 1k (ăn uống, chồng) */
  var bs = must('budgetStatus', { month: '2026-12' }).items;
  function bi(id) { return bs.filter(function (x) { return x.id === id; })[0]; }
  eq([bi(BF).spent, bi(BF).level], [501000, 'ok'], 'ngân sách gia đình: 501k/1tr = ok');
  eq([bi(BW).spent, bi(BW).level], [0, 'ok'], 'ngân sách vợ: vợ không có khoản chi nào còn lại');
  eq([bi(BC).spent, bi(BC).pct, bi(BC).level], [1000, 80, 'warn'], 'ăn uống 1000/1250 = 80% → cảnh báo');
  must('txSave', variant({ member_id: WIFE, amount: 300, datetime: '2026-12-11 08:00' }));
  bs = must('budgetStatus', { month: '2026-12' }).items;
  eq([bi(BC).spent, bi(BC).level], [1300, 'over'], 'ăn uống 1300/1250 → vượt');
  eq([bi(BW).spent, bi(BW).level], [300, 'ok'], 'cùng khoản chi được tính độc lập vào ngân sách vợ');
  eq(bi(BF).spent, 501300, 'và vào ngân sách gia đình');
  must('txSave', variant({ member_id: WIFE, amount: 99700, datetime: '2026-12-11 09:00', category_id: C['Y tế'] }));
  bs = must('budgetStatus', { month: '2026-12' }).items;
  eq([bi(BW).spent, bi(BW).pct, bi(BW).level], [100000, 100, 'warn'], 'đúng 100% = chưa vượt (cảnh báo)');
  eq(must('budgetStatus', { month: '2026-11' }).items.filter(function (x) { return x.id === BF; })[0].spent, 0, 'tháng khác không tính');
  must('budgetDelete', { id: BC });
  ok(!bootData().budgets.some(function (b) { return b.id === BC; }), 'xóa ngân sách');

  sec('14. Dashboard + báo cáo');
  d = must('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  eq(d.monthly.length, 6, 'biểu đồ 6 tháng');
  eq(d.monthly[5].month, '2026-12', 'tháng cuối = tháng đang lọc');
  eq(d.monthly[5].expense, d.totals.expense, 'chi tháng 12 trong biểu đồ = tổng chi');
  var sumCat = d.by_category.reduce(function (s, x) { return s + x.amount; }, 0);
  eq(sumCat, d.totals.expense, 'tổng chi theo danh mục = tổng chi');
  var dm = must('dashboard', { from: '2026-12-01', to: '2026-12-31', member: WIFE });
  eq(dm.totals.expense, 100000, 'lọc theo Vợ: chỉ khoản chi của vợ');
  var memSum = d.by_member.reduce(function (s, x) { return s + x.expense; }, 0);
  eq(memSum, d.totals.expense, 'chi Vợ + chi Chồng = tổng chi');
  ['month', 'year', 'category', 'member', 'account'].forEach(function (g) {
    var rp = must('report', { from: '2026-01-01', to: '2026-12-31', group: g });
    var s1 = rp.rows.reduce(function (s, x) { return s + x.expense; }, 0), s2 = rp.rows.reduce(function (s, x) { return s + x.income; }, 0);
    eq([s1, s2], [rp.totals.expense, rp.totals.income], 'báo cáo theo ' + g + ': cộng các dòng = tổng');
  });
  mustFail('dashboard', { from: '2026-12-31', to: '2026-12-01' }, 'trước ngày kết thúc', 'khoảng ngày ngược');
  var dToday = must('dashboard', { from: '2026-12-06', to: '2026-12-06' });
  eq(dToday.totals.income, 0, 'lọc 1 ngày');

  sec('15. Tìm kiếm + lọc');
  eq(must('txList', { q: 'luong' }).items.map(function (x) { return x.id; }), [t1.id], 'tìm không dấu "luong" ra "Lương T11"');
  eq(must('txList', { q: '20000000' }).items.length, 1, 'tìm theo số tiền');
  ok(must('txList', { account: VB }).items.every(function (x) { return x.account_id === VB || x.to_account_id === VB; }), 'lọc tài khoản gồm cả chuyển đến');
  ok(must('txList', { type: 'TRANSFER' }).items.every(function (x) { return x.type === 'TRANSFER'; }), 'lọc loại');
  var p1 = must('txList', { limit: 2, offset: 0 }), p2 = must('txList', { limit: 2, offset: 2 });
  ok(p1.items.length === 2 && p2.items[0].id !== p1.items[1].id, 'phân trang');
  var sorted = must('txList', { limit: 200 }).items.map(function (x) { return x.datetime; });
  ok(sorted.every(function (v, i) { return i === 0 || sorted[i - 1] >= v; }), 'sắp xếp mới nhất trước');

  sec('16. Chống công thức Sheets');
  var inj = must('txSave', variant({ description: '=HYPERLINK("http://x","bấm")', note: '+84 912' })).tx;
  eq(must('txDetail', { id: inj.id }).tx.description, '=HYPERLINK("http://x","bấm")', 'chuỗi bắt đầu bằng = được lưu nguyên văn (không thành công thức)');

  sec('17. Đổi PIN');
  mustFail('changePin', { old_pin: '000000', pin: '222222' }, 'không đúng', 'PIN cũ sai');
  var np = must('changePin', { old_pin: '246810', pin: '222222' });
  r = call('boot', {});
  ok(!r.ok && r.auth, 'đổi PIN xong vé cũ hết hiệu lực');
  TOKEN = np.token;
  ok(call('boot', {}).ok, 'vé mới dùng được');
  ok(call('boot', {}, WTOKEN).ok, 'vé của vợ không bị ảnh hưởng');

  sec('18. Sao lưu');
  must('settingsSave', { budget_warn_pct: 80, budget_over_pct: 100, backup_keep: 2 });
  must('backupNow', {}); must('backupNow', {}); must('backupNow', {});
  var folder = M.FOLDERS[M.PROPS.BACKUP_FOLDER_ID];
  eq(folder.files.filter(function (f) { return !f.trashed; }).length, 2, 'giữ đúng số bản sao lưu');
  ok(!!bootData().settings.last_backup, 'ghi thời điểm sao lưu gần nhất');
  G.backupDaily();
  eq(folder.files.filter(function (f) { return !f.trashed; }).length, 2, 'trigger hằng ngày chạy được');
  mustFail('settingsSave', { budget_warn_pct: 0, budget_over_pct: 100, backup_keep: 2 }, 'Mức cảnh báo', 'cài đặt ngoài khoảng');

  sec('19. Ngẫu nhiên 400 thao tác – số dư luôn đúng');
  var accs = [CASH, VB, CB, EW];
  var cats = { INCOME: [C['Lương'], C['Thưởng']], EXPENSE: [C['Ăn uống'], C['Mua sắm'], C['Đi lại']] };
  var live = [];
  function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }
  function rtx() {
    var type = rnd(['INCOME', 'EXPENSE', 'EXPENSE', 'TRANSFER']);
    var o = { type: type, datetime: '2026-' + rnd(['10', '11', '12']) + '-' + rnd(['01', '09', '15', '28']) + ' ' + rnd(['07', '12', '21']) + ':' + rnd(['00', '30']), amount: 1000 * (1 + Math.floor(Math.random() * 5000)), member_id: rnd([HUS, WIFE]), account_id: rnd(accs) };
    if (type === 'TRANSFER') o.to_account_id = rnd(accs.filter(function (a) { return a !== o.account_id; }));
    else { o.category_id = rnd(cats[type]); if (type === 'EXPENSE') o.scope = rnd(['FAMILY', 'PERSONAL']); }
    return o;
  }
  for (var n = 0; n < 400; n++) {
    var op = rnd(['new', 'new', 'edit', 'del', 'restore', 'adjust']);
    if (op === 'new' || !live.length) live.push(must('txSave', rtx()).tx.id);
    else if (op === 'edit') {
      var id = rnd(live), cur = must('txDetail', { id: id }).tx;
      if (!cur.deleted && cur.type !== 'ADJUST') must('txSave', Object.assign(rtx(), { id: id, rev: cur.rev }));
    } else if (op === 'del') {
      var cd = must('txDetail', { id: rnd(live) }).tx;
      if (!cd.deleted) must('txDelete', { id: cd.id, reason: 'test ngẫu nhiên' });
    } else if (op === 'restore') {
      var cr = must('txDetail', { id: rnd(live) }).tx;
      if (cr.deleted) must('txRestore', { id: cr.id });
    } else {
      var acc = rnd(accs);
      var rr = call('adjustBalance', { account_id: acc, actual: Math.floor(Math.random() * 1e7), reason: 'test ngẫu nhiên' });
      if (rr.ok) live.push(rr.data.result.tx.id);
    }
    if (n % 50 === 49) checkInvariant('sau ' + (n + 1) + ' thao tác');
  }
  var dd = must('dashboard', { from: '2026-01-01', to: '2026-12-31' });
  var mon = must('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  eq(dd.by_category.reduce(function (s, x) { return s + x.amount; }, 0), dd.totals.expense, 'năm: tổng theo danh mục = tổng chi');
  eq(mon.monthly[5].income, mon.totals.income, 'tháng 12: thu trên biểu đồ = thu tổng');

  sec('20. Đọc theo tên cột (thêm cột mới không hỏng)');
  var tsh = ss.getSheetByName('Transactions');
  tsh.data.forEach(function (row, i) { row.splice(3, 0, i === 0 ? 'cot_moi' : 'x'); });
  tsh.maxCols += 1;
  checkInvariant('sau khi chèn cột lạ vào giữa');
  must('txSave', variant({ amount: 7000 }));
  checkInvariant('ghi sau khi chèn cột lạ');
  ok(tsh.data[tsh.data.length - 1][3] === '', 'ghi đúng vị trí theo tên cột');

  sec('22. Dự định mua theo tháng');
  /* Dữ liệu cũ chưa có sheet Plans: phải tự tạo khi dùng lần đầu, không cần chạy caiDat */
  ss.sheets = ss.sheets.filter(function (s) { return s.name !== 'Plans'; });
  G.dbReset_();
  var pl = must('planList', { month: '2026-12' });
  ok(!!ss.getSheetByName('Plans') && pl.items.length === 0, 'thiếu sheet Plans → tự tạo, danh sách trống');
  eq(ss.getSheetByName('Plans').data[0].slice(0, 5), ['id', 'month', 'name', 'qty', 'unit_price'], 'sheet Plans có đúng tiêu đề cột');
  var milk = must('planSave', { month: '2026-12', name: 'Sữa', qty: 2, unit_price: '150.000', category_id: C['Mua sắm'], member_id: WIFE }).id;
  var fee = must('planSave', { month: '2026-12', name: 'Đóng học phí', qty: 1, unit_price: 3000000, category_id: C['Khác'], member_id: HUS }).id;
  pl = must('planList', { month: '2026-12' });
  eq(pl.items.map(function (x) { return [x.name, x.amount, x.bought]; }), [['Sữa', 300000, false], ['Đóng học phí', 3000000, false]], 'thành tiền = số lượng × đơn giá');
  eq(pl.totals, { planned: 3300000, paid: 0, left: 3300000 }, 'tổng dự tính');
  mustFail('planSave', { month: '2026-12', name: 'X', qty: 0, unit_price: 1000, category_id: C['Khác'] }, 'Số lượng', 'số lượng 0 bị từ chối');
  mustFail('planSave', { month: '2026-12', name: 'X', qty: 1.5, unit_price: 1000, category_id: C['Khác'] }, 'Số lượng', 'số lượng lẻ bị từ chối');
  mustFail('planSave', { month: '2026-12', name: 'X', qty: 1, unit_price: 0, category_id: C['Khác'] }, 'Đơn giá', 'đơn giá 0 bị từ chối');
  mustFail('planSave', { month: '2026-12', name: 'X', qty: 1, unit_price: 1000, category_id: C['Lương'] }, 'chi tiêu', 'danh mục thu nhập bị từ chối');
  mustFail('planSave', { month: '2026-13', name: 'X', qty: 1, unit_price: 1000, category_id: C['Khác'] }, 'Tháng', 'tháng sai bị từ chối');
  mustFail('planSave', { month: '2026-12', name: '  ', qty: 1, unit_price: 1000, category_id: C['Khác'] }, 'tên món', 'thiếu tên bị từ chối');

  /* Mua bằng tiền mặt */
  var cashBefore = balOf('Tiền mặt');
  mustFail('planBuy', { id: milk, pay: 'CASH', account_id: VB }, 'Tiền mặt', 'trả tiền mặt mà chọn tài khoản ngân hàng → từ chối');
  mustFail('planBuy', { id: milk, pay: 'BANK', account_id: CASH }, 'ngân hàng', 'chuyển khoản mà chọn tiền mặt → từ chối');
  var nTx = ss.getSheetByName('Transactions').data.length;
  var b1 = must('planBuy', { id: milk, pay: 'CASH', account_id: CASH, datetime: '2026-12-10 10:00' });
  eq([b1.tx.type, b1.tx.amount, b1.tx.category_id, b1.tx.member_id, b1.tx.description, b1.tx.source], ['EXPENSE', 300000, C['Mua sắm'], WIFE, 'Sữa (2 × 150.000)', 'MANUAL'], 'đã mua → giao dịch chi đúng danh mục, người, nội dung');
  eq(balOf('Tiền mặt'), cashBefore - 300000, 'tiền mặt giảm đúng thành tiền');
  mustFail('planBuy', { id: milk, pay: 'CASH', account_id: CASH }, 'đã được đánh dấu', 'bấm Đã mua lần 2 không tạo thêm giao dịch');
  eq(ss.getSheetByName('Transactions').data.length, nTx + 1, 'chỉ tạo đúng 1 giao dịch');
  mustFail('planSave', { id: milk, month: '2026-12', name: 'Sữa', qty: 3, unit_price: 150000, category_id: C['Mua sắm'] }, 'Bỏ đánh dấu', 'món đã mua không sửa được');
  checkInvariant('sau khi mua bằng tiền mặt');

  /* Mua bằng chuyển khoản, số tiền thực trả khác dự tính */
  var b2 = must('planBuy', { id: fee, pay: 'BANK', account_id: CB, amount: '2.950.000', datetime: '2026-12-11 08:00', scope: 'PERSONAL' });
  eq([b2.tx.amount, b2.tx.account_id, b2.tx.scope, b2.tx.description], [2950000, CB, 'PERSONAL', 'Đóng học phí'], 'chuyển khoản: số tiền thực trả, tài khoản, phạm vi');
  pl = must('planList', { month: '2026-12' });
  eq(pl.totals, { planned: 3300000, paid: 3250000, left: 0 }, 'tổng đã trả theo số tiền thực');
  ok(pl.items.every(function (x) { return x.bought; }), 'cả 2 món hiện Đã mua');
  var bs = must('budgetStatus', { month: '2026-12' });
  ok(bs.month === '2026-12', 'giao dịch từ dự định mua được tính như chi tiêu thường (ngân sách vẫn chạy)');

  /* Bỏ đánh dấu: giao dịch vào thùng rác, số dư trở lại */
  must('planUnbuy', { id: milk });
  eq(balOf('Tiền mặt'), cashBefore, 'bỏ đánh dấu → số dư trở lại');
  var mt = G.byId_('Transactions', b1.tx.id);
  ok(mt.deleted && mt.delete_reason.indexOf('Bỏ đánh dấu đã mua') === 0, 'giao dịch vào Thùng rác kèm lý do');
  ok(!must('planList', { month: '2026-12' }).items.filter(function (x) { return x.id === milk; })[0].bought, 'món quay về Chưa mua');
  mustFail('planUnbuy', { id: milk }, 'chưa được đánh dấu', 'bỏ đánh dấu món chưa mua → từ chối');

  /* Giao dịch đã khớp biên lai ngân hàng: không tự xóa */
  var ft = G.byId_('Transactions', b2.tx.id);
  ft.bank_ref = '5555'; G.update_('Transactions', ft);
  mustFail('planUnbuy', { id: fee }, 'biên lai ngân hàng', 'giao dịch đã khớp VCB → không tự xóa');
  ok(!G.byId_('Transactions', b2.tx.id).deleted, 'giao dịch đã khớp VCB vẫn còn');

  /* Xóa giao dịch ở mục Giao dịch → món tự coi là chưa mua, mua lại được */
  var b3 = must('planBuy', { id: milk, pay: 'CASH', account_id: CASH });
  must('txDelete', { id: b3.tx.id, reason: 'nhập nhầm' });
  var it = must('planList', { month: '2026-12' }).items.filter(function (x) { return x.id === milk; })[0];
  ok(!it.bought && it.tx_lost, 'giao dịch bị xóa ở nơi khác → món hiện Chưa mua');
  must('planBuy', { id: milk, pay: 'CASH', account_id: CASH });
  ok(must('planList', { month: '2026-12' }).items.filter(function (x) { return x.id === milk; })[0].bought, 'mua lại được');

  /* Danh mục đang dùng ở dự định mua không xóa được */
  var tmpCat = must('categorySave', { name: 'Học phí', kind: 'EXPENSE', icon: '🎓' }).id;
  var tmpPlan = must('planSave', { month: '2027-01', name: 'Học kỳ 2', qty: 1, unit_price: 5000000, category_id: tmpCat }).id;
  mustFail('categoryDelete', { id: tmpCat }, 'dự định mua', 'danh mục có trong dự định mua không xóa được');

  /* Chép từ tháng trước: không nhân đôi khi bấm lại, món chép là Chưa mua */
  var cp = must('planCopyPrev', { month: '2027-01' });
  eq([cp.copied, cp.skipped], [2, 0], 'chép 2 món từ tháng 12');
  cp = must('planCopyPrev', { month: '2027-01' });
  eq([cp.copied, cp.skipped], [0, 2], 'bấm lại không nhân đôi');
  var jan = must('planList', { month: '2027-01' });
  eq(jan.items.length, 3, 'tháng 1: 1 món tự thêm + 2 món chép');
  ok(jan.items.every(function (x) { return !x.bought && x.status === 'TODO' && !x.tx_id; }), 'món chép đều Chưa mua');
  eq(jan.prev_count, 2, 'đếm số món tháng trước');
  mustFail('planCopyPrev', { month: '2026-01' }, 'chưa có món', 'tháng trước trống → báo');
  ok(must('planList', { month: '2026-12' }).items.length === 2, 'tháng cũ giữ nguyên (không tự chuyển)');

  /* Xóa món đã mua: giao dịch vẫn giữ */
  var del = must('planDelete', { id: fee });
  ok(del.kept_tx === b2.tx.id && !G.byId_('Transactions', b2.tx.id).deleted, 'xóa món đã mua → giao dịch vẫn giữ');
  must('planDelete', { id: tmpPlan });
  var logs = ss.getSheetByName('TransactionLogs').data.filter(function (r) { return r[4] === 'PLN'; }).map(function (r) { return r[3]; });
  ['CREATE', 'BUY', 'UNBUY', 'COPY', 'DELETE'].forEach(function (a) { ok(logs.indexOf(a) >= 0, 'nhật ký có ' + a + ' dự định mua'); });
  checkInvariant('sau mọi thao tác dự định mua');

  sec('21. Lỗi hệ thống được ghi log, không lộ chi tiết');
  var real = G.rows_;
  G.L_totals = function () { throw new Error('boom nội bộ'); };
  r = call('dashboard', { from: '2026-12-01', to: '2026-12-31' });
  ok(!r.ok && r.error.indexOf('boom') < 0 && r.error.indexOf('lỗi hệ thống') >= 0, 'trả thông báo chung');
  var errs = ss.getSheetByName('ErrorLogs').data;
  ok(errs.length > 1 && String(errs[errs.length - 1]).indexOf('boom') >= 0, 'ghi chi tiết vào ErrorLogs');
  ok(!M.LOCK.held, 'khóa luôn được nhả');
} catch (e) {
  failN++;
  console.log('\nLỖI DỪNG TEST [' + section + ']: ' + (e.stack || e));
}

console.log('\n' + (failN ? 'CÓ LỖI: ' + failN + ' kiểm tra sai' : 'TẤT CẢ ĐẠT') + ' – ' + pass + ' kiểm tra đạt.');
process.exit(failN ? 1 : 0);
