/*
 * Test phần ĐỌC Gmail của 2 hộp thư riêng bằng Gmail API (UrlFetchApp giả lập) và lệnh syncMail của nút tải lại.
 * Chạy:  node tools/test_gmail.js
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
function withLock(fn) { return G.withLock_(fn); }

var BOX_H = 'vanbaopmdp@gmail.com', BOX_W = 'amilygaming2001@gmail.com';

/* ---------- Gmail giả: mỗi hộp thư có danh sách thư riêng ---------- */
var MAILBOX = {};          /* box -> [{id, date(ms), body, html}] */
var REFRESH = {};          /* refresh token -> box (token hợp lệ) */
var PROFILE_OVERRIDE = {}; /* box -> email trả về ở /profile (giả lập dán nhầm token) */
var LIST_QUERIES = [];
function b64url(s) { return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function boxOfToken(opt) { var m = /^Bearer AT-(.+)$/.exec((opt.headers || {}).Authorization || ''); return m ? m[1] : null; }

mock.FETCH.handler = function (url, opt) {
  var m;
  if (url === 'https://oauth2.googleapis.com/token') {
    var rt = opt.payload.refresh_token;
    if (!REFRESH[rt]) return { code: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    return { code: 200, body: { access_token: 'AT-' + REFRESH[rt], expires_in: 3599 } };
  }
  var box = boxOfToken(opt);
  if (!box) return { code: 401, body: { error: { message: 'Invalid Credentials' } } };
  if (/\/users\/me\/profile$/.test(url)) return { code: 200, body: { emailAddress: PROFILE_OVERRIDE[box] || box } };
  if ((m = /\/users\/me\/messages\?(.*)$/.exec(url))) {
    var qs = {};
    m[1].split('&').forEach(function (kv) { var p = kv.split('='); qs[p[0]] = decodeURIComponent(p[1] || ''); });
    LIST_QUERIES.push({ box: box, q: qs.q });
    var all = (MAILBOX[box] || []);
    var start = qs.pageToken ? Number(qs.pageToken) : 0, size = 2; /* trang nhỏ để thử phân trang */
    var page = all.slice(start, start + size).map(function (x) { return { id: x.id, threadId: x.id }; });
    var body = { messages: page };
    if (start + size < all.length) body.nextPageToken = String(start + size);
    return { code: 200, body: body };
  }
  if ((m = /\/users\/me\/messages\/([^?]+)\?format=full$/.exec(url))) {
    var msg = (MAILBOX[box] || []).filter(function (x) { return x.id === m[1]; })[0];
    if (!msg) return { code: 404, body: { error: { message: 'Not Found' } } };
    var parts = msg.html
      ? [{ mimeType: 'text/html', body: { data: b64url(msg.html) } }]
      : [{ mimeType: 'text/plain', body: { data: b64url(msg.body) } }, { mimeType: 'text/html', body: { data: b64url('<p>bỏ qua</p>') } }];
    return {
      code: 200, body: {
        id: msg.id, internalDate: String(msg.date),
        payload: {
          mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Vietcombank <VCBDigibank@info.vietcombank.com.vn>' }, { name: 'To', value: box }, { name: 'Subject', value: 'Biên lai chuyển tiền' }],
          parts: [{ mimeType: 'multipart/alternative', parts: parts }]
        }
      }
    };
  }
  return { code: 404, body: '' };
};

function receipt(o) {
  return ['Biên lai chuyển tiền qua tài khoản', '(Payment Receipt)', 'Ngày, giờ giao dịch', 'Trans. Date, Time ' + o.date,
    'Số lệnh giao dịch', 'Order Number ' + o.order, 'Tài khoản nguồn', 'Debit Account ' + o.debit,
    'Tên người chuyển tiền', 'Remitter’s name ' + o.remit, 'Tài khoản người hưởng', 'Credit Account ' + o.credit,
    'Tên người hưởng', 'Beneficiary Name ' + o.ben, 'Tên ngân hàng hưởng', 'Beneficiary Bank Name Ngân hàng X',
    'Số tiền', 'Amount ' + o.amount, 'Nội dung chuyển tiền', 'Details of Payment ' + (o.details || 'chuyen tien'), ''].join('\r\n');
}
function ms(y, mo, d, h, mi) { return Date.UTC(y, mo - 1, d, h - 7, mi); } /* giờ Việt Nam -> epoch ms */
function connect(box, rt) { mock.PROPS['GMAIL_RT_' + box] = rt; REFRESH[rt] = box; }
function queue() { return withLock(function () { return G.rows_('ImportQueue').slice(); }); }
function txs() { return withLock(function () { return G.rows_('Transactions').slice(); }); }
function sync() { return G.syncMail_(); }

try {
  /* Giả lập "hôm nay" là 11/12/2026 13:00 giờ Việt Nam */
  mock.CLOCK.offset = ms(2026, 12, 11, 13, 0) - Date.now();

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
  eq(G.VCB_MAILBOXES, [BOX_H, BOX_W], 'đọc đúng 2 hộp thư vanbaopmdp và amilygaming2001 (không còn appdesktop)');
  eq(G.Utilities.formatDate(new G.Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm'), '2026-12-11 13:00', 'đồng hồ giả lập đặt đúng');

  sec('1. Chưa cấu hình: báo lỗi thân thiện, không gọi Gmail, không làm hỏng app');
  var r = sync();
  eq([r.connected, r.errors.length, r.new_mails], [0, 2, 0], 'không hộp thư nào đọc được, 2 lỗi, không ném lỗi hệ thống');
  ok(r.errors[0].indexOf('GMAIL_CLIENT_ID') >= 0, 'báo thiếu GMAIL_CLIENT_ID');
  eq(mock.FETCH.calls.length, 0, 'chưa cấu hình thì không gọi mạng');
  mock.PROPS.GMAIL_CLIENT_ID = 'cid'; mock.PROPS.GMAIL_CLIENT_SECRET = 'secret';
  r = sync();
  ok(r.errors.length === 2 && r.errors[0].indexOf('GMAIL_RT_' + BOX_H) >= 0 && r.errors[1].indexOf('GMAIL_RT_' + BOX_W) >= 0, 'báo rõ hộp thư nào chưa kết nối');
  var threw = false; try { G.docMailVcb(); } catch (e) { threw = true; }
  ok(threw, 'trigger docMailVcb báo lỗi khi không đọc được hộp thư nào');

  sec('2. Đọc riêng từng hộp thư, chỉ tháng hiện tại');
  connect(BOX_H, 'rt-h'); connect(BOX_W, 'rt-w');
  /* Hộp thư Chồng: 3 thư (phân trang 2+1), trong đó 1 thư từ tháng trước (server lọc theo after: nên giả lập chỉ trả thư tháng này) */
  MAILBOX[BOX_H] = [
    { id: 'm1', date: ms(2026, 12, 2, 17, 31), body: receipt({ date: '17:31 Thứ Tư 02/12/2026', order: '1001', debit: '9335056407', remit: 'TO VAN BAO', credit: '119003077198', ben: 'CONG TY A', amount: '305,000 VND' }) },
    { id: 'm2', date: ms(2026, 12, 5, 9, 0), body: receipt({ date: '09:00 Thứ Bảy 05/12/2026', order: '1002', debit: '9335056407', remit: 'TO VAN BAO', credit: '555', ben: 'QUAN CAFE', amount: '45,000 VND' }) },
    { id: 'm3', date: ms(2026, 12, 9, 20, 15), html: '<div>' + receipt({ date: '20:15 Thứ Tư 09/12/2026', order: '1003', debit: '9335056407', remit: 'TO VAN BAO', credit: '777', ben: 'SIEU THI', amount: '120,000 VND' }).replace(/\r\n/g, '<br>') + '</div>' }
  ];
  /* Hộp thư Vợ: mã thư 'm1' TRÙNG mã của hộp thư Chồng (hai hộp thư độc lập nên mã có thể trùng) */
  MAILBOX[BOX_W] = [
    { id: 'm1', date: ms(2026, 12, 1, 8, 44), body: receipt({ date: '08:44 Thứ Ba 01/12/2026', order: '2001', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '225615454', ben: 'PHAM MINH TRIET', amount: '28,000 VND' }) }
  ];
  mock.FETCH.calls.length = 0; LIST_QUERIES.length = 0;
  r = sync();
  eq([r.connected, r.errors.length], [2, 0], 'đọc được cả 2 hộp thư');
  eq(LIST_QUERIES.map(function (x) { return x.box; }).filter(function (b, i, a) { return a.indexOf(b) === i; }).sort(), [BOX_W, BOX_H].sort(), 'tìm riêng trên từng hộp thư');
  var epochDec1 = Math.floor(ms(2026, 12, 1, 0, 0) / 1000);
  ok(LIST_QUERIES.every(function (x) { return x.q === 'from:info.vietcombank.com.vn after:' + epochDec1; }), 'truy vấn lấy từ 00:00 ngày 1 của tháng hiện tại (giờ Việt Nam): after:' + epochDec1);
  LIST_QUERIES.length = 0;
  try { G.docMailVcb(); } catch (e) { /* chỉ cần xem truy vấn */ }
  ok(LIST_QUERIES.length && LIST_QUERIES.every(function (x) { return x.q === 'from:info.vietcombank.com.vn after:' + epochDec1; }), 'trigger 10 phút cũng chỉ đọc từ ngày 1 tháng hiện tại (không còn 30 ngày)');
  function startOf(y, mo, d, h, mi) { return Math.floor(G.vcbMonthStart_(new Date(ms(y, mo, d, h, mi))).getTime() / 1000); }
  eq(startOf(2026, 12, 2, 0, 30), Math.floor(ms(2026, 12, 1, 0, 0) / 1000), 'ngày 2: đọc từ 00:00 ngày 1');
  eq(startOf(2026, 12, 31, 23, 59), Math.floor(ms(2026, 12, 1, 0, 0) / 1000), 'cuối tháng: vẫn đọc từ 00:00 ngày 1');
  eq(startOf(2027, 1, 1, 0, 5), Math.floor(ms(2026, 12, 31, 0, 0) / 1000), 'ngày 1/1: đọc thêm ngày 31/12 (không sót mail đến trễ)');
  eq(startOf(2026, 3, 1, 6, 0), Math.floor(ms(2026, 2, 28, 0, 0) / 1000), 'ngày 1/3: đọc thêm ngày cuối tháng 2');
  eq([G.vcbDmy_('2026-12-02 17:31'), G.vcbDmy_('2026-12-02'), G.vcbDmy_('')], ['02/12/2026 17:31', '02/12/2026', ''], 'đổi ngày sang dd/MM/yyyy');
  ok(mock.FETCH.calls.every(function (c) { return /^Bearer AT-/.test(c.headers.Authorization || '') || /oauth2/.test(c.url); }), 'mọi lệnh gọi Gmail đều kèm token');
  ok(mock.FETCH.calls.some(function (c) { return /pageToken=2/.test(c.url); }), 'đọc hết các trang kết quả');
  eq([r.new_mails, r.created, r.merged], [4, 4, 0], '4 email mới → tạo 4 giao dịch');
  var q = queue();
  eq(q.length, 4, 'ImportQueue có 4 dòng (mã thư m1 của 2 hộp thư không đè nhau)');
  var byOrder = {};
  q.forEach(function (x) { byOrder[x.fingerprint] = JSON.parse(x.parsed); });
  eq([byOrder['VCB:1001'].mailbox, byOrder['VCB:2001'].mailbox], [BOX_H, BOX_W], 'mỗi dòng ghi rõ hộp thư nguồn');
  eq([byOrder['VCB:1001'].gmail_id, byOrder['VCB:2001'].gmail_id], [BOX_H + ':m1', BOX_W + ':m1'], 'mã thư kèm hộp thư');
  eq(byOrder['VCB:1003'].amount, 120000, 'thư chỉ có HTML vẫn đọc được số tiền');
  ok(q.every(function (x) { return x.result === 'CREATED'; }), 'cả 4 biên lai đã thành giao dịch');
  var t = txs();
  eq(t.filter(function (x) { return x.account_id === 'ACC-T-H'; }).reduce(function (a, x) { return a + Number(x.amount); }, 0), 470000, 'tài khoản Chồng: chi 305.000 + 45.000 + 120.000');
  eq(t.filter(function (x) { return x.account_id === 'ACC-T-W'; }).reduce(function (a, x) { return a + Number(x.amount); }, 0), 28000, 'tài khoản Vợ: chi 28.000');
  ok(/4 giao dịch/.test(r.message), 'thông báo cho người dùng: ' + r.message);

  sec('3. Bấm tải lại lần nữa: không trùng, không trừ tiền 2 lần');
  r = sync();
  eq([queue().length, txs().length, r.created, r.errors.length], [4, 4, 0, 0], 'không thêm dòng / giao dịch');
  ok(/không có giao dịch VCB mới/.test(r.message), 'thông báo không có gì mới: ' + r.message);

  sec('4. Cùng một giao dịch ở cả 2 hộp thư chỉ ghi một lần');
  MAILBOX[BOX_W].push({ id: 'm9', date: ms(2026, 12, 2, 17, 32), body: MAILBOX[BOX_H][0].body });
  r = sync();
  eq([queue().length, txs().length], [4, 4], 'cùng số lệnh 1001 ở hộp thư Vợ bị bỏ qua');

  sec('5. Một hộp thư lỗi không chặn hộp thư kia');
  MAILBOX[BOX_H].push({ id: 'm4', date: ms(2026, 12, 10, 8, 0), body: receipt({ date: '08:00 Thứ Năm 10/12/2026', order: '1004', debit: '9335056407', remit: 'TO VAN BAO', credit: '888', ben: 'CHO', amount: '60,000 VND' }) });
  MAILBOX[BOX_W].push({ id: 'm5', date: ms(2026, 12, 10, 9, 0), body: receipt({ date: '09:00 Thứ Năm 10/12/2026', order: '2002', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '999', ben: 'TIEM BANH', amount: '90,000 VND' }) });
  delete REFRESH['rt-w']; /* quyền hộp thư Vợ bị thu hồi */
  delete mock.CACHE['gmail_at_' + BOX_W];
  r = sync();
  eq([r.connected, r.errors.length], [1, 1], 'đọc được 1 hộp thư, 1 lỗi');
  ok(r.errors[0].indexOf(BOX_W) >= 0 && /cấp lại quyền/.test(r.errors[0]), 'lỗi nêu đúng hộp thư và cách xử lý: ' + r.errors[0]);
  ok(queue().some(function (x) { return x.fingerprint === 'VCB:1004'; }) && !queue().some(function (x) { return x.fingerprint === 'VCB:2002'; }), 'thư hộp thư Chồng vẫn được lưu, hộp thư Vợ chưa');
  threw = false; try { G.docMailVcb(); } catch (e) { threw = true; }
  ok(!threw, 'trigger không ném lỗi khi chỉ hỏng một hộp thư');
  ok(withLock(function () { return G.rows_('ErrorLogs'); }).some(function (e) { return e.action === 'docMailVcb' && e.message.indexOf(BOX_W) >= 0; }), 'lỗi một phần được ghi vào ErrorLogs');
  connect(BOX_W, 'rt-w'); /* cấp lại quyền */
  r = sync();
  eq([r.connected, r.errors.length], [2, 0], 'cấp lại quyền: đọc lại được cả 2');
  ok(queue().some(function (x) { return x.fingerprint === 'VCB:2002'; }), 'thư hộp thư Vợ được lưu sau khi cấp lại quyền');

  sec('5b. Mail đã đọc rồi bị xóa khỏi Gmail: dữ liệu không bị xóa');
  function snap() {
    return JSON.stringify([queue().map(function (x) { return [x.id, x.fingerprint, x.tx_id, x.result]; }),
      txs().map(function (t) { return [t.id, t.amount, t.deleted, t.category_id, t.status]; })]);
  }
  var beforeDel = snap(), nTx = txs().length, nQ = queue().length;
  ok(nQ > 0 && nTx > 0, 'đã có thư và giao dịch trước khi xóa mail');
  var savedBoxes = { h: MAILBOX[BOX_H].slice(), w: MAILBOX[BOX_W].slice() };
  MAILBOX[BOX_H] = []; MAILBOX[BOX_W] = []; /* xóa hết mail VCB trong cả 2 hộp thư */
  r = sync();
  eq([r.connected, r.errors.length], [2, 0], 'đọc lại bình thường khi hộp thư trống');
  eq(snap(), beforeDel, 'ImportQueue và giao dịch giữ nguyên (không xóa, không sửa) khi mail biến mất');
  MAILBOX[BOX_H] = savedBoxes.h; MAILBOX[BOX_W] = savedBoxes.w;
  r = sync();
  eq([queue().length, txs().length], [nQ, nTx], 'mail xuất hiện lại cũng không tạo trùng');

  sec('6. Token dán nhầm tài khoản bị chặn');
  PROFILE_OVERRIDE[BOX_W] = BOX_H;
  delete mock.CACHE['gmail_at_' + BOX_W];
  var before = queue().length;
  MAILBOX[BOX_W].push({ id: 'm6', date: ms(2026, 12, 11, 10, 0), body: receipt({ date: '10:00 Thứ Sáu 11/12/2026', order: '2003', debit: '1031364697', remit: 'TRAN THI TRUC QUYNH', credit: '1', ben: 'X', amount: '11,000 VND' }) });
  r = sync();
  ok(r.errors.length === 1 && r.errors[0].indexOf('đang là của tài khoản ' + BOX_H) >= 0, 'báo token đang là của tài khoản khác: ' + (r.errors[0] || ''));
  eq(queue().length, before, 'không đọc thư bằng token sai tài khoản');
  delete PROFILE_OVERRIDE[BOX_W];
  r = sync();
  eq(r.errors.length, 0, 'sửa lại thì đọc bình thường');

  sec('7. Lệnh syncMail qua cổng API');
  var res = G.api({ action: 'syncMail', token: '', data: {} });
  ok(!res.ok && res.auth, 'chưa đăng nhập thì không gọi được');
  var lg = G.api({ action: 'login', data: { email: 'vanbaopmdp@gmail.com', pin: '200102' } });
  ok(lg.ok, 'đăng nhập');
  MAILBOX[BOX_H].push({ id: 'm7', date: ms(2026, 12, 11, 11, 30), body: receipt({ date: '11:30 Thứ Sáu 11/12/2026', order: '1005', debit: '9335056407', remit: 'TO VAN BAO', credit: '4', ben: 'Z', amount: '15,000 VND' }) });
  res = G.api({ action: 'syncMail', token: lg.data.token, data: {} });
  ok(res.ok && res.data.created === 1 && res.data.errors.length === 0 && res.data.mailboxes === 2, 'đăng nhập rồi: đọc 2 hộp thư, tạo 1 giao dịch mới');
  var dash = G.api({ action: 'boot', token: lg.data.token, data: {} });
  ok(dash.ok, 'boot sau khi đọc mail vẫn chạy');
  var hb = dash.data.accounts.filter(function (a) { return a.id === 'ACC-T-H'; })[0];
  eq(hb.balance, 10000000 - 470000 - 60000 - 15000, 'số dư tài khoản Chồng đã trừ đủ các biên lai tháng này');

  sec('8. Cấu hình');
  var manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'appsscript.json'), 'utf8'));
  ok(manifest.oauthScopes.indexOf('https://www.googleapis.com/auth/script.external_request') >= 0, 'có quyền gọi URL ngoài (Gmail API)');
  ok(manifest.oauthScopes.indexOf('https://www.googleapis.com/auth/gmail.readonly') < 0, 'không còn dùng GmailApp (đọc hộp thư của chủ script)');
  ok(!/GmailApp/.test(fs.readFileSync(path.join(SRC, 'Mail.gs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), 'code không còn gọi GmailApp');
  ok(/setFaviconUrl\(FAVICON_URL\)/.test(fs.readFileSync(path.join(SRC, 'Api.gs'), 'utf8')), 'trang có biểu tượng riêng (setFaviconUrl)');
  ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'favicon.png')), 'có file assets/favicon.png');
} catch (e) {
  failN++;
  console.log('\nLỖI DỪNG TEST [' + section + ']: ' + (e.stack || e));
}

console.log('\n' + (failN ? 'CÓ LỖI: ' + failN + ' kiểm tra sai' : 'TẤT CẢ ĐẠT') + ' – ' + pass + ' kiểm tra đạt.');
process.exit(failN ? 1 : 0);
