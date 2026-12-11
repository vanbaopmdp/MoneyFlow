/*
 * Tạo bản xem thử test/_preview.html: giao diện thật + máy chủ thật chạy trong trình duyệt
 * với Google giả lập (tools/mock_gas.js). Dùng cho test_ui.py và để tự mở xem.
 * Chạy: node tools/build_preview.js
 */
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
var SRC = path.join(ROOT, 'projects', 'moneyflow');
var OUT = path.join(ROOT, 'test');
var SERVER_FILES = ['Config.gs', 'Db.gs', 'Ledger.gs', 'Auth.gs', 'Tx.gs', 'Manage.gs', 'Plan.gs', 'Backup.gs', 'Setup.gs', 'Mail.gs', 'Api.gs'];

/* Apps Script làm hỏng mã có hai dấu gạch chéo liền nhau trong thẻ script → chặn ngay khi build. */
var htmlFiles = fs.readdirSync(SRC).filter(function (f) { return /\.html$/.test(f); });
var bad = [];
htmlFiles.forEach(function (f) {
  var txt = fs.readFileSync(path.join(SRC, f), 'utf8');
  var re = /<script[^>]*>([\s\S]*?)<\/script>/g, m;
  while ((m = re.exec(txt))) {
    m[1].split('\n').forEach(function (line, i) { if (line.indexOf('//') >= 0) bad.push(f + ': ' + line.trim().slice(0, 100)); });
  }
});
if (bad.length) { console.error('Có "//" trong <script> (Apps Script sẽ làm hỏng):\n' + bad.join('\n')); process.exit(1); }

var index = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
index = index.replace(/<\?!=\s*include\('([^']+)'\);\s*\?>/g, function (_, name) {
  return fs.readFileSync(path.join(SRC, name + '.html'), 'utf8');
});
var mock = fs.readFileSync(path.join(__dirname, 'mock_gas.js'), 'utf8');
var server = SERVER_FILES.map(function (f) { return '/* ==== ' + f + ' ==== */\n' + fs.readFileSync(path.join(SRC, f), 'utf8'); }).join('\n');
var globals = ['SpreadsheetApp', 'PropertiesService', 'CacheService', 'LockService', 'MailApp', 'DriveApp', 'ScriptApp', 'Utilities', 'UrlFetchApp', 'Date'];

var harness = '<script>\n' + mock + '\n' +
  'var __SERVER = (function () {\n' +
  '  var __m = createGasMock();\n' +
  globals.map(function (g) { return '  var ' + g + ' = __m.globals.' + g + ';'; }).join('\n') + '\n' +
  '  var HtmlService = {};\n' +
  server + '\n' +
  '  caiDat();\n' +
  '  return { api: api, mock: __m };\n' +
  '})();\n' +
  'window.__DELAY = 120;\n' +
  'window.google = { script: { run: (function () {\n' +
  '  function runner(ok, fail) {\n' +
  '    return {\n' +
  '      withSuccessHandler: function (f) { return runner(f, fail); },\n' +
  '      withFailureHandler: function (f) { return runner(ok, f); },\n' +
  '      api: function (req) {\n' +
  '        var copy = JSON.parse(JSON.stringify(req));\n' +
  '        setTimeout(function () {\n' +
  '          if (window.__OFFLINE) { if (fail) fail(new Error("offline")); return; }\n' +
  '          var res; try { res = __SERVER.api(copy); } catch (e) { console.error(e); if (fail) fail(e); return; }\n' +
  '          if (ok) ok(JSON.parse(JSON.stringify(res)));\n' +
  '        }, window.__DELAY);\n' +
  '      }\n' +
  '    };\n' +
  '  }\n' +
  '  return runner(null, null);\n' +
  '})() } };\n' +
  '</script>\n';

/* Dùng hàm thay thế: chuỗi thường sẽ hiểu sai các ký hiệu $' $` có trong mã. */
var out = index.replace('<body>', function () { return '<body>\n' + harness; });
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);
fs.writeFileSync(path.join(OUT, '_preview.html'), out, 'utf8');
console.log('Đã tạo ' + path.join(OUT, '_preview.html'));
