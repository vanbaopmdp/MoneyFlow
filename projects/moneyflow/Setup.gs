/**
 * CÀI ĐẶT BAN ĐẦU – chủ tài khoản chạy hàm caiDat() MỘT LẦN trong trình soạn thảo
 * Apps Script (chọn hàm caiDat → Run → cấp quyền). Chạy lại nhiều lần vẫn an toàn:
 * chỉ tạo phần còn thiếu, không xóa dữ liệu.
 */
function caiDat() {
  var p = PropertiesService.getScriptProperties();
  var ss = null;
  var id = p.getProperty('SS_ID');
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(APP_NAME + ' - Dữ liệu');
    ss.setSpreadsheetTimeZone(TZ);
    p.setProperty('SS_ID', ss.getId());
  }
  SS_ = ss;
  Object.keys(SCHEMA).forEach(function (name) { ensureSheet_(ss, name); });
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Trang tính1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  secret_();
  dbReset_();
  withLock_(function () { seed_(); });
  installTriggers_();
  var msg = 'MoneyFlow đã sẵn sàng. File dữ liệu: ' + ss.getUrl();
  console.log(msg);
  return msg;
}

function ensureSheet_(ss, name) {
  var def = SCHEMA[name];
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  if (!head[0]) head = [];
  def.cols.forEach(function (c) { if (head.indexOf(c) < 0) head.push(c); });
  if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  /* Định dạng cột: số → #,##0 ; còn lại → văn bản thuần (tránh Sheets tự đổi ngày/số). */
  var rows = sh.getMaxRows();
  head.forEach(function (c, i) {
    var rng = sh.getRange(2, i + 1, Math.max(rows - 1, 1), 1);
    rng.setNumberFormat(def.num.indexOf(c) >= 0 ? '#,##0' : '@');
  });
  return sh;
}

function seed_() {
  var ts = now_();
  FIRST_MEMBERS.forEach(function (fm) {
    var ms = rows_('Members');
    var email = fm.email.toLowerCase();
    var taken = ms.some(function (m) { return m.email.toLowerCase() === email || m.role === fm.role; });
    if (taken || ms.length >= 2) return;
    insert_('Members', {
      id: newId_('Members'), name: fm.name, role: fm.role, email: email, bank_holder: fm.bank_holder || '',
      pin_hash: '', pin_salt: '', token_ver: 0, active: true, created_at: ts, updated_at: ts
    });
  });
  /* Thành viên chưa có PIN → đặt PIN ban đầu. */
  rows_('Members').forEach(function (m) {
    if (m.pin_hash || !INITIAL_PIN) return;
    var salt = Utilities.getUuid();
    m.pin_salt = salt; m.pin_hash = hashPin_(INITIAL_PIN, salt); m.updated_at = ts;
    update_('Members', m);
    log_('SYSTEM', 'PIN_SET', 'MEM', m.id, null, 'Mã PIN ban đầu');
  });
  if (!rows_('Categories').length) {
    SEED_CATEGORIES.forEach(function (c, i) {
      insert_('Categories', { id: newId_('Categories'), name: c[0], kind: c[1], icon: c[2], active: true, sort: (i + 1) * 10, created_at: ts, updated_at: ts });
    });
  }
  if (!rows_('Accounts').length) {
    insert_('Accounts', {
      id: newId_('Accounts'), name: 'Tiền mặt', type: 'CASH', owner: OWNER_JOINT, bank: '', account_no: '',
      opening_balance: 0, active: true, sort: 10, note: '', created_at: ts, updated_at: ts
    });
  }
  Object.keys(SETTING_DEFAULTS).forEach(function (k) {
    var exists = rows_('Settings').some(function (s) { return s.key === k; });
    if (!exists) setSetting_(k, SETTING_DEFAULTS[k], 'SYSTEM');
  });
}

function installTriggers_() {
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'backupDaily'; });
  if (!has) ScriptApp.newTrigger('backupDaily').timeBased().everyDays(1).atHour(2).inTimezone(TZ).create();
}
