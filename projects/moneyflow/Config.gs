/**
 * MoneyFlow – cấu hình chung và cấu trúc dữ liệu (Google Sheets).
 * Mỗi bảng: tên sheet, tiền tố mã, danh sách cột (đọc/ghi THEO TÊN CỘT,
 * nên thêm cột mới ở cuối không làm hỏng dữ liệu cũ).
 */
var APP_NAME = 'MoneyFlow';
var TZ = 'Asia/Ho_Chi_Minh';

/* Biểu tượng tab trình duyệt (PNG trong thư mục assets/, tạo bằng tools/make_favicon.py).
   Link raw của GitHub (repo công khai): đổi ảnh = commit lại assets/favicon.png vào main. */
var FAVICON_URL = 'https://raw.githubusercontent.com/vanbaopmdp/moneyflow/main/assets/favicon.png';

/* Hai hộp thư Gmail được đọc RIÊNG (Gmail API, mỗi hộp thư một refresh token trong Script Properties).
   Xem docs/VCB_GMAIL.md. Thêm / đổi hộp thư ở đây rồi cấp quyền lại cho hộp thư đó. */
var VCB_MAILBOXES = ['vanbaopmdp@gmail.com', 'amilygaming2001@gmail.com'];

/* Hai thành viên được tạo sẵn khi chạy caiDat() (nếu chưa có email đó).
   bank_holder = tên người hưởng trên ngân hàng (in hoa, không dấu) – dùng ở giai đoạn 6
   để nhận ra chuyển khoản giữa vợ và chồng là chuyển khoản nội bộ. */
var FIRST_MEMBERS = [
  { name: 'Tô Văn Bảo', role: 'HUSBAND', email: 'vanbaopmdp@gmail.com', bank_holder: 'TO VAN BAO' },
  { name: 'Trần Thị Trúc Quỳnh', role: 'WIFE', email: 'amilygaming2001@gmail.com', bank_holder: 'TRAN THI TRUC QUYNH' }
];
/* Mã PIN ban đầu cho thành viên chưa có PIN (đổi được trong app: Khác → Đổi mã PIN). */
var INITIAL_PIN = '200102';

var SCHEMA = {
  Members: {
    prefix: 'MEM',
    cols: ['id', 'name', 'role', 'email', 'pin_hash', 'pin_salt', 'token_ver', 'active', 'created_at', 'updated_at', 'bank_holder'],
    num: ['token_ver'], bool: ['active']
  },
  Accounts: {
    prefix: 'ACC',
    cols: ['id', 'name', 'type', 'owner', 'bank', 'account_no', 'opening_balance', 'active', 'sort', 'note', 'created_at', 'updated_at'],
    num: ['opening_balance', 'sort'], bool: ['active']
  },
  Categories: {
    prefix: 'CAT',
    cols: ['id', 'name', 'kind', 'icon', 'active', 'sort', 'created_at', 'updated_at'],
    num: ['sort'], bool: ['active']
  },
  Transactions: {
    prefix: 'TX',
    cols: ['id', 'datetime', 'type', 'amount', 'category_id', 'scope', 'member_id', 'account_id', 'to_account_id',
      'description', 'note', 'source', 'status', 'deleted', 'bank_ref', 'fingerprint', 'raw',
      'created_by', 'created_at', 'updated_by', 'updated_at', 'deleted_by', 'deleted_at', 'delete_reason', 'rev'],
    num: ['amount', 'rev'], bool: ['deleted']
  },
  Budgets: {
    prefix: 'BUD',
    cols: ['id', 'name', 'member_id', 'category_id', 'amount', 'active', 'created_at', 'updated_at'],
    num: ['amount'], bool: ['active']
  },
  /* Dự định mua theo tháng. Sheet tự tạo khi dùng lần đầu (auto), không cần chạy lại caiDat. */
  Plans: {
    prefix: 'PLN', auto: true,
    cols: ['id', 'month', 'name', 'qty', 'unit_price', 'category_id', 'member_id', 'note', 'status', 'tx_id',
      'created_by', 'created_at', 'updated_at'],
    num: ['qty', 'unit_price'], bool: []
  },
  Settings: {
    prefix: '',
    cols: ['key', 'value', 'updated_by', 'updated_at'],
    num: [], bool: []
  },
  TransactionLogs: {
    prefix: 'LOG',
    cols: ['id', 'time', 'actor', 'action', 'entity', 'entity_id', 'changes', 'reason'],
    num: [], bool: []
  },
  ImportQueue: {
    prefix: 'IMP',
    cols: ['id', 'received_at', 'source', 'fingerprint', 'raw', 'parsed', 'result', 'tx_id', 'error'],
    num: [], bool: []
  },
  ErrorLogs: {
    prefix: 'ERR',
    cols: ['id', 'time', 'actor', 'action', 'message', 'stack'],
    num: [], bool: []
  }
};

/* Giá trị hợp lệ (mã lưu trong Sheets → nhãn hiển thị). */
var ENUM = {
  role: { WIFE: 'Vợ', HUSBAND: 'Chồng' },
  accountType: { CASH: 'Tiền mặt', BANK: 'Ngân hàng', EWALLET: 'Ví điện tử' },
  txType: { INCOME: 'Thu nhập', EXPENSE: 'Chi tiêu', TRANSFER: 'Chuyển khoản nội bộ', ADJUST: 'Điều chỉnh số dư' },
  catKind: { INCOME: 'Thu nhập', EXPENSE: 'Chi tiêu' },
  scope: { PERSONAL: 'Cá nhân', FAMILY: 'Gia đình' },
  source: { MANUAL: 'Nhập tay', VCB_NOTI: 'VCB thông báo', VCB_EMAIL: 'VCB email' },
  status: { CONFIRMED: 'Đã xác nhận', NEEDS_REVIEW: 'Cần phân loại', AUTO: 'Tự phân loại' },
  planStatus: { TODO: 'Chưa mua', BOUGHT: 'Đã mua' }
};

/* Chủ sở hữu tài khoản dùng chung. */
var OWNER_JOINT = 'JOINT';

/* Cài đặt mặc định (bảng Settings). */
var SETTING_DEFAULTS = {
  budget_warn_pct: 80,
  budget_over_pct: 100,
  backup_keep: 30,
  vcb_auto_create: 'FALSE' /* TRUE: mỗi lần đọc mail VCB tự tạo giao dịch; FALSE: chỉ chạy tay taoGiaoDichTuMail() */
};

var SEED_CATEGORIES = [
  ['Lương', 'INCOME', '💼'], ['Thưởng', 'INCOME', '🎁'], ['Tiền được chuyển khoản', 'INCOME', '📥'], ['Thu nhập khác', 'INCOME', '➕'],
  ['Ăn uống', 'EXPENSE', '🍜'], ['Mua sắm', 'EXPENSE', '🛍️'], ['Đi lại', 'EXPENSE', '🛵'], ['Điện nước', 'EXPENSE', '💡'],
  ['Nhà cửa', 'EXPENSE', '🏠'], ['Y tế', 'EXPENSE', '💊'], ['Giải trí', 'EXPENSE', '🎬'], ['Phí ngân hàng', 'EXPENSE', '🏦'],
  ['Khác', 'EXPENSE', '📦']
];

var LIMITS = {
  maxAmount: 1000000000000,  /* 1.000 tỷ */
  maxText: 500,
  maxNote: 2000,
  maxQty: 9999,
  pinLen: 6,
  loginFails: 5,
  lockMinutes: 15,
  codeMinutes: 10,
  codesPerDay: 5,
  rememberDays: 36500, /* giữ đăng nhập = không hết hạn (100 năm) */
  shortHours: 12
};
