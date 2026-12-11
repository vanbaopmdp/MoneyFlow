/*
 * Giả lập các dịch vụ Google Apps Script dùng trong MoneyFlow (chỉ để test).
 * Chạy được cả trong Node (test_server.js) lẫn trình duyệt (bản xem thử _preview.html).
 * createGasMock() trả về đối tượng chứa các biến toàn cục giả: SpreadsheetApp, Utilities, ...
 */
function createGasMock() {
  var MAILS = [];
  var CLOCK = { offset: 0 };
  var realNow = Date.now;

  /* ---------- SHA-256 + HMAC thuần JS (đồng bộ) ---------- */
  function utf8(str) {
    var out = [], s = unescape(encodeURIComponent(str));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(bytes) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length, m = bytes.slice();
    m.push(0x80);
    while (m.length % 64 !== 56) m.push(0);
    var bits = l * 8;
    for (var i = 7; i >= 0; i--) m.push(i >= 4 ? 0 : (bits >>> (i * 8)) & 255);
    var w = new Array(64);
    for (var o = 0; o < m.length; o += 64) {
      for (var t = 0; t < 16; t++) w[t] = (m[o + t * 4] << 24) | (m[o + t * 4 + 1] << 16) | (m[o + t * 4 + 2] << 8) | m[o + t * 4 + 3];
      for (t = 16; t < 64; t++) {
        var x = w[t - 15], y = w[t - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = [];
    H.forEach(function (v) { out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); });
    return out;
  }
  function hmac(text, key) {
    var k = utf8(key);
    if (k.length > 64) k = sha256(k);
    while (k.length < 64) k.push(0);
    var ip = k.map(function (b) { return b ^ 0x36; }), op = k.map(function (b) { return b ^ 0x5c; });
    return sha256(op.concat(sha256(ip.concat(utf8(text))))).map(function (b) { return b > 127 ? b - 256 : b; });
  }
  function b64(bytes) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', out = '';
    var u = bytes.map(function (b) { return b & 255; });
    for (var i = 0; i < u.length; i += 3) {
      var n = (u[i] << 16) | ((u[i + 1] || 0) << 8) | (u[i + 2] || 0);
      out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (i + 1 < u.length ? chars[(n >> 6) & 63] : '=') + (i + 2 < u.length ? chars[n & 63] : '=');
    }
    return out;
  }

  /* ---------- Thời gian (giờ Việt Nam, có thể "tua" để test) ---------- */
  function nowMs() { return realNow() + CLOCK.offset; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function formatDate(date, tz, fmt) {
    var d = new Date(date.getTime() + 7 * 3600000);
    return fmt.replace('yyyy', d.getUTCFullYear()).replace('MM', pad(d.getUTCMonth() + 1)).replace('dd', pad(d.getUTCDate()))
      .replace('HH', pad(d.getUTCHours())).replace('mm', pad(d.getUTCMinutes())).replace('ss', pad(d.getUTCSeconds()));
  }

  /* ---------- Sheets ---------- */
  var FILES = {};
  var seq = 0;
  function Sheet(name) { this.name = name; this.data = []; this.maxCols = 26; }
  Sheet.prototype.getName = function () { return this.name; };
  Sheet.prototype.getLastRow = function () {
    for (var r = this.data.length - 1; r >= 0; r--) if ((this.data[r] || []).some(function (v) { return v !== '' && v !== null && v !== undefined; })) return r + 1;
    return 0;
  };
  Sheet.prototype.getLastColumn = function () {
    var m = 0;
    this.data.forEach(function (row) { for (var c = row.length - 1; c >= 0; c--) if (row[c] !== '' && row[c] !== undefined) { m = Math.max(m, c + 1); break; } });
    return m;
  };
  Sheet.prototype.getMaxRows = function () { return Math.max(1000, this.data.length); };
  Sheet.prototype.getMaxColumns = function () { return this.maxCols; };
  Sheet.prototype.insertColumnsAfter = function (after, n) { this.maxCols += n; };
  Sheet.prototype.setFrozenRows = function () { };
  Sheet.prototype.deleteRow = function (r) { this.data.splice(r - 1, 1); };
  Sheet.prototype.getRange = function (r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); };
  function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  Range.prototype.getValues = function () {
    var out = [];
    for (var i = 0; i < this.nr; i++) {
      var row = this.sh.data[this.r - 1 + i] || [], line = [];
      for (var j = 0; j < this.nc; j++) { var v = row[this.c - 1 + j]; line.push(v === undefined ? '' : v); }
      out.push(line);
    }
    return out;
  };
  Range.prototype.setValues = function (vals) {
    if (vals.length !== this.nr || vals[0].length !== this.nc) throw new Error('setValues: sai kích thước');
    if (this.c - 1 + this.nc > this.sh.maxCols) throw new Error('setValues: vượt số cột');
    for (var i = 0; i < this.nr; i++) {
      var idx = this.r - 1 + i;
      while (this.sh.data.length <= idx) this.sh.data.push([]);
      for (var j = 0; j < this.nc; j++) {
        var v = vals[i][j];
        if (typeof v === 'string' && v.charAt(0) === "'") v = v.slice(1);
        else if (typeof v === 'string' && /^[=+@]/.test(v)) throw new Error('Công thức lọt vào Sheets: ' + v);
        this.sh.data[idx][this.c - 1 + j] = v;
      }
    }
    return this;
  };
  Range.prototype.setFontWeight = function () { return this; };
  Range.prototype.setBackground = function () { return this; };
  Range.prototype.setNumberFormat = function () { return this; };

  function Spreadsheet(name) { this.id = 'SS' + (++seq); this.name = name; this.sheets = [new Sheet('Sheet1')]; FILES[this.id] = this; }
  Spreadsheet.prototype.getId = function () { return this.id; };
  Spreadsheet.prototype.getUrl = function () { return 'https://docs.google.com/spreadsheets/d/' + this.id; };
  Spreadsheet.prototype.getSheetByName = function (n) { return this.sheets.filter(function (s) { return s.name === n; })[0] || null; };
  Spreadsheet.prototype.insertSheet = function (n) { var s = new Sheet(n); this.sheets.push(s); return s; };
  Spreadsheet.prototype.getSheets = function () { return this.sheets.slice(); };
  Spreadsheet.prototype.deleteSheet = function (s) { this.sheets.splice(this.sheets.indexOf(s), 1); };
  Spreadsheet.prototype.setSpreadsheetTimeZone = function () { };

  var SpreadsheetApp = {
    create: function (n) { return new Spreadsheet(n); },
    openById: function (id) { if (!FILES[id]) throw new Error('Không mở được file ' + id); return FILES[id]; },
    flush: function () { }
  };

  /* ---------- Properties / Cache / Lock / Mail ---------- */
  var PROPS = {};
  var PropertiesService = {
    getScriptProperties: function () {
      return {
        getProperty: function (k) { return k in PROPS ? PROPS[k] : null; },
        setProperty: function (k, v) { PROPS[k] = String(v); return this; },
        deleteProperty: function (k) { delete PROPS[k]; return this; }
      };
    }
  };
  var CACHE = {};
  var cacheObj = {
    get: function (k) { var e = CACHE[k]; if (!e || e.exp < nowMs()) return null; return e.v; },
    put: function (k, v, ttl) { CACHE[k] = { v: String(v), exp: nowMs() + (ttl || 600) * 1000 }; },
    remove: function (k) { delete CACHE[k]; }
  };
  var CacheService = { getScriptCache: function () { return cacheObj; } };
  var LOCK = { held: false };
  var LockService = {
    getScriptLock: function () {
      return {
        tryLock: function () { if (LOCK.held) throw new Error('Khóa đang bị giữ (gọi lồng withLock_)'); LOCK.held = true; return true; },
        waitLock: function () { LOCK.held = true; },
        releaseLock: function () { LOCK.held = false; }
      };
    }
  };
  var MailApp = { sendEmail: function (o) { MAILS.push(o); } };

  /* ---------- Drive (cho sao lưu) ---------- */
  var FOLDERS = {};
  function DFile(id, name) { this.id = id; this.name = name; this.created = new Date(nowMs()); this.trashed = false; }
  DFile.prototype.getId = function () { return this.id; };
  DFile.prototype.getName = function () { return this.name; };
  DFile.prototype.getDateCreated = function () { return this.created; };
  DFile.prototype.setTrashed = function (v) { this.trashed = v; };
  DFile.prototype.makeCopy = function (name, folder) {
    var src = FILES[this.id], ss = new Spreadsheet(name);
    ss.sheets = src.sheets.map(function (s) { var n = new Sheet(s.name); n.data = JSON.parse(JSON.stringify(s.data)); n.maxCols = s.maxCols; return n; });
    var f = new DFile(ss.id, name);
    CLOCK.offset += 1;
    folder.files.push(f);
    return f;
  };
  function Folder(name) { this.id = 'F' + (++seq); this.name = name; this.files = []; FOLDERS[this.id] = this; }
  Folder.prototype.getId = function () { return this.id; };
  Folder.prototype.getFiles = function () {
    var list = this.files.filter(function (f) { return !f.trashed; }), i = 0;
    return { hasNext: function () { return i < list.length; }, next: function () { return list[i++]; } };
  };
  var DriveApp = {
    getFileById: function (id) { if (!FILES[id]) throw new Error('no file'); return new DFile(id, FILES[id].name); },
    createFolder: function (n) { return new Folder(n); },
    getFolderById: function (id) { if (!FOLDERS[id]) throw new Error('no folder'); return FOLDERS[id]; }
  };

  var TRIGGERS = [];
  var ScriptApp = {
    getProjectTriggers: function () { return TRIGGERS.map(function (t) { return { getHandlerFunction: function () { return t; } }; }); },
    newTrigger: function (fn) {
      var b = { timeBased: function () { return b; }, everyDays: function () { return b; }, atHour: function () { return b; }, inTimezone: function () { return b; }, create: function () { TRIGGERS.push(fn); } };
      return b;
    }
  };

  /* base64 (cả dạng web-safe, có hoặc không có dấu =) -> mảng byte có dấu như Apps Script. */
  function b64decode(str) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = [], bits = 0, acc = 0;
    String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '').split('').forEach(function (c) {
      var v = chars.indexOf(c);
      if (v < 0) throw new Error('base64 không hợp lệ');
      acc = (acc << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; var b = (acc >> bits) & 255; out.push(b > 127 ? b - 256 : b); }
    });
    return out;
  }
  function parseDate(str, tz, fmt) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/.exec(String(str));
    if (!m || fmt.indexOf('yyyy-MM-dd') !== 0) throw new Error('mock parseDate chỉ hỗ trợ yyyy-MM-dd [HH:mm:ss]');
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - 7 * 3600000);
  }

  /* ---------- UrlFetchApp giả (Gmail API / OAuth) ----------
     FETCH.handler(url, options) trả {code, body}; body là chuỗi hoặc đối tượng (tự chuyển JSON). FETCH.calls ghi lại các lần gọi. */
  var FETCH = { handler: function () { return { code: 404, body: '' }; }, calls: [] };
  function fetchOne(url, opt) {
    opt = opt || {};
    FETCH.calls.push({ url: url, method: opt.method || 'get', headers: opt.headers || {}, payload: opt.payload || null });
    var r = FETCH.handler(url, opt) || { code: 500, body: '' };
    var text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return { getResponseCode: function () { return r.code; }, getContentText: function () { return text; } };
  }
  var UrlFetchApp = {
    fetch: function (url, opt) { return fetchOne(url, opt); },
    fetchAll: function (reqs) { return reqs.map(function (q) { return fetchOne(q.url, q); }); }
  };

  var Utilities = {
    formatDate: function (d, tz, fmt) { return formatDate(d, tz, fmt); },
    parseDate: parseDate,
    base64DecodeWebSafe: function (s) { return b64decode(s); },
    newBlob: function (bytes) {
      return { getDataAsString: function () { return decodeURIComponent(escape(bytes.map(function (b) { return String.fromCharCode(b & 255); }).join(''))); } };
    },
    computeHmacSha256Signature: function (text, key) { return hmac(text, key); },
    base64EncodeWebSafe: function (bytes) { return b64(bytes); },
    getUuid: function () {
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
    }
  };

  /* Date giả: new Date() và Date.now() theo đồng hồ có thể tua. */
  var RealDate = Date;
  function FakeDate(a, b, c, d, e, f, g) {
    if (!(this instanceof FakeDate)) return new RealDate(nowMs()).toString();
    if (arguments.length === 0) return new RealDate(nowMs());
    if (arguments.length === 1) return new RealDate(a);
    return new RealDate(a, b, c || 1, d || 0, e || 0, f || 0, g || 0);
  }
  FakeDate.now = nowMs;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  FakeDate.prototype = RealDate.prototype;

  return {
    globals: {
      SpreadsheetApp: SpreadsheetApp, PropertiesService: PropertiesService, CacheService: CacheService,
      LockService: LockService, MailApp: MailApp, DriveApp: DriveApp, ScriptApp: ScriptApp, Utilities: Utilities, UrlFetchApp: UrlFetchApp,
      Date: FakeDate
    },
    MAILS: MAILS, CLOCK: CLOCK, PROPS: PROPS, FETCH: FETCH, CACHE: CACHE, FILES: FILES, FOLDERS: FOLDERS, LOCK: LOCK, TRIGGERS: TRIGGERS
  };
}
if (typeof module !== 'undefined') module.exports = { createGasMock: createGasMock };
