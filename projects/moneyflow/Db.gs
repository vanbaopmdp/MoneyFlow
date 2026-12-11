/**
 * Truy cập Google Sheets.
 * - Mỗi lượt chạy đọc mỗi bảng tối đa 1 lần (cả vùng), giữ trong DB_.
 * - Ghi đúng dòng cần ghi; cập nhật luôn bản trong DB_ để các bước sau
 *   trong cùng lượt chạy thấy dữ liệu mới mà không phải đọc lại.
 * - Mọi thao tác ghi phải nằm trong withLock_().
 */
var DB_ = {};
var SS_ = null;

function ss_() {
  if (SS_) return SS_;
  var id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (!id) throw fail_('Hệ thống chưa được cài đặt. Chủ tài khoản cần chạy hàm caiDat() một lần.');
  SS_ = SpreadsheetApp.openById(id);
  return SS_;
}

function dbReset_() { DB_ = {}; }

function tbl_(name) {
  if (DB_[name]) return DB_[name];
  var def = SCHEMA[name];
  var sh = ss_().getSheetByName(name);
  if (!sh && def.auto) sh = ensureSheet_(ss_(), name); /* bảng mới thêm sau: tự tạo, không cần chạy caiDat */
  if (!sh) throw new Error('Thiếu sheet ' + name);
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var values = lastRow > 0 && lastCol > 0 ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  var head = values[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  head.forEach(function (h, i) { if (h) idx[h] = i; });
  def.cols.forEach(function (c) { if (!(c in idx)) throw new Error('Sheet ' + name + ' thiếu cột ' + c); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var line = values[r];
    var key = line[idx[def.cols[0]]];
    if (key === '' || key === null) continue;
    var o = { _row: r + 1 };
    def.cols.forEach(function (c) { o[c] = fromCell_(def, c, line[idx[c]]); });
    rows.push(o);
  }
  DB_[name] = { sheet: sh, head: head, idx: idx, rows: rows };
  return DB_[name];
}

function rows_(name) { return tbl_(name).rows; }

function byId_(name, id) {
  if (!id) return null;
  var rs = rows_(name);
  for (var i = 0; i < rs.length; i++) if (rs[i].id === id) return rs[i];
  return null;
}

function fromCell_(def, col, v) {
  if (def.num.indexOf(col) >= 0) { var n = Number(v); return isFinite(n) ? n : 0; }
  if (def.bool.indexOf(col) >= 0) return v === true || String(v).toUpperCase() === 'TRUE';
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm');
  return v === null || v === undefined ? '' : String(v);
}

function toCell_(def, col, v) {
  if (def.num.indexOf(col) >= 0) return Number(v) || 0;
  if (def.bool.indexOf(col) >= 0) return v ? 'TRUE' : 'FALSE';
  var s = v === null || v === undefined ? '' : String(v);
  /* Chặn chuỗi bị Sheets hiểu thành công thức. */
  if (/^[=+@]/.test(s) || /^-[^\d]/.test(s)) s = "'" + s;
  return s;
}

function rowArray_(t, def, obj) {
  var arr = [];
  for (var i = 0; i < t.head.length; i++) arr.push('');
  def.cols.forEach(function (c) { arr[t.idx[c]] = toCell_(def, c, obj[c]); });
  return arr;
}

function insert_(name, obj) {
  var t = tbl_(name), def = SCHEMA[name];
  var rowNo = t.sheet.getLastRow() + 1;
  t.sheet.getRange(rowNo, 1, 1, t.head.length).setValues([rowArray_(t, def, obj)]);
  var copy = clean_(obj);
  copy._row = rowNo;
  t.rows.push(copy);
  return copy;
}

function update_(name, obj) {
  var t = tbl_(name), def = SCHEMA[name];
  if (!obj._row) throw new Error('update_ thiếu _row');
  t.sheet.getRange(obj._row, 1, 1, t.head.length).setValues([rowArray_(t, def, obj)]);
  for (var i = 0; i < t.rows.length; i++) {
    if (t.rows[i]._row === obj._row) { var copy = clean_(obj); copy._row = obj._row; t.rows[i] = copy; return copy; }
  }
  return obj;
}

function deleteRow_(name, obj) {
  var t = tbl_(name);
  t.sheet.deleteRow(obj._row);
  delete DB_[name];
}

function clean_(obj) {
  var o = {};
  Object.keys(obj).forEach(function (k) { if (k !== '_row') o[k] = obj[k]; });
  return o;
}

/* Bỏ cột nội bộ trước khi gửi cho trình duyệt. */
function pub_(obj, hide) {
  var o = {};
  Object.keys(obj).forEach(function (k) { if (k !== '_row' && (!hide || hide.indexOf(k) < 0)) o[k] = obj[k]; });
  return o;
}

function newId_(name) {
  var prefix = SCHEMA[name].prefix;
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var day = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
  for (var tries = 0; tries < 20; tries++) {
    var s = '';
    for (var i = 0; i < 6; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    var id = prefix + '-' + day + '-' + s;
    if (name === 'TransactionLogs' || name === 'ErrorLogs' || !byId_(name, id)) return id;
  }
  throw new Error('Không tạo được mã mới');
}

function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('Hệ thống đang bận, vui lòng thử lại sau vài giây.');
  try {
    dbReset_(); /* luôn đọc dữ liệu mới nhất sau khi giữ khóa */
    return fn();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/* Ghi lịch sử thay đổi. changes: {truong: [cũ, mới]} hoặc đối tượng bất kỳ. */
function log_(actor, action, entity, entityId, changes, reason) {
  insert_('TransactionLogs', {
    id: newId_('TransactionLogs'), time: now_(), actor: actor || '', action: action, entity: entity,
    entity_id: entityId || '', changes: changes ? JSON.stringify(changes) : '', reason: reason || ''
  });
}

function logError_(actor, action, err) {
  try {
    insert_('ErrorLogs', {
      id: newId_('ErrorLogs'), time: now_(), actor: actor || '', action: action || '',
      message: String(err && err.message || err).slice(0, 1000), stack: String(err && err.stack || '').slice(0, 3000)
    });
  } catch (e) { console.error(e); }
}

/* Lỗi do người dùng nhập sai: thông báo được hiện nguyên văn. */
function fail_(msg) { var e = new Error(msg); e.userError = true; return e; }

function getSetting_(key) {
  var rs = rows_('Settings');
  for (var i = 0; i < rs.length; i++) if (rs[i].key === key) return rs[i].value;
  return SETTING_DEFAULTS[key] !== undefined ? String(SETTING_DEFAULTS[key]) : '';
}

function setSetting_(key, value, actor) {
  var rs = rows_('Settings');
  for (var i = 0; i < rs.length; i++) {
    if (rs[i].key === key) {
      var o = rs[i];
      o.value = String(value); o.updated_by = actor || ''; o.updated_at = now_();
      return update_('Settings', o);
    }
  }
  return insert_('Settings', { key: key, value: String(value), updated_by: actor || '', updated_at: now_() });
}
