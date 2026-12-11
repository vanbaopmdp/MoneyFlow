/**
 * Cổng duy nhất giữa giao diện và máy chủ.
 * Trình duyệt gọi google.script.run.api({token, action, data}).
 * Mọi lệnh (trừ đăng nhập) đều kiểm tra vé đăng nhập; lệnh ghi chạy trong khóa (LockService).
 */
function doGet() {
  return HtmlService.createTemplateFromFile('index').evaluate()
    .setTitle(APP_NAME)
    .setFaviconUrl(FAVICON_URL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

/* auth: cần đăng nhập; write: ghi dữ liệu (chạy trong khóa, trả kèm dữ liệu khởi động mới). */
var ACTIONS = {
  login: { fn: authLogin_, auth: false },
  requestCode: { fn: authRequestCode_, auth: false },
  setPin: { fn: authSetPin_, auth: false },
  unlock: { fn: authUnlock_, auth: false },

  boot: { fn: function (me, d) { var b = bootstrap_(me); b.dashboard = dashboard_(me, d); return b; } },
  dashboard: { fn: dashboard_ },
  txList: { fn: txList_ },
  txDetail: { fn: txDetail_ },
  report: { fn: report_ },
  budgetStatus: { fn: budgetStatus_ },
  planList: { fn: planList_ },
  logList: { fn: logList_ },
  /* Nút tải lại ở Tổng quan: đọc lại email VCB của tháng hiện tại ở cả 2 hộp thư rồi cập nhật giao dịch.
     Không đặt write:true vì phải gọi Gmail (chậm) ngoài khóa; phần ghi dữ liệu bên trong tự lấy khóa. */
  syncMail: { fn: syncMail_ },

  changePin: { fn: authChangePin_, write: true },
  txSave: { fn: txSave_, write: true },
  txDelete: { fn: txDelete_, write: true },
  txRestore: { fn: txRestore_, write: true },
  adjustBalance: { fn: adjustBalance_, write: true },
  accountSave: { fn: accountSave_, write: true },
  categorySave: { fn: categorySave_, write: true },
  categoryDelete: { fn: categoryDelete_, write: true },
  budgetSave: { fn: budgetSave_, write: true },
  budgetDelete: { fn: budgetDelete_, write: true },
  planSave: { fn: planSave_, write: true },
  planDelete: { fn: planDelete_, write: true },
  planBuy: { fn: planBuy_, write: true },
  planUnbuy: { fn: planUnbuy_, write: true },
  planCopyPrev: { fn: planCopyPrev_, write: true },
  memberSave: { fn: memberSave_, write: true },
  memberSendCode: { fn: memberSendCode_, write: true },
  settingsSave: { fn: settingsSave_, write: true },
  backupNow: { fn: backupNow_, write: true }
};

function api(req) {
  req = req || {};
  var name = String(req.action || '');
  var act = ACTIONS[name];
  var actor = '';
  try {
    if (!act) throw fail_('Lệnh không hợp lệ.');
    var data = req.data && typeof req.data === 'object' ? req.data : {};
    var result;
    if (act.auth === false) {
      result = act.fn(data, req.token);
    } else if (act.write) {
      result = withLock_(function () {
        var me = verifyToken_(req.token);
        actor = me.id;
        var r = act.fn(me, data, req.token);
        return { result: r, boot: bootstrap_(byId_('Members', me.id) || me) };
      });
    } else {
      var me = verifyToken_(req.token);
      actor = me.id;
      result = act.fn(me, data, req.token);
    }
    return JSON.parse(JSON.stringify({ ok: true, data: result }));
  } catch (e) {
    if (e && e.userError) return { ok: false, error: e.message, auth: !!e.auth, locked: !!e.locked, me: e.me || null };
    console.error(name, e);
    try { logError_(actor, name, e); } catch (x) { /* bỏ qua */ }
    return { ok: false, error: 'Có lỗi hệ thống. Vui lòng thử lại; nếu vẫn lỗi, báo cho người quản lý.' };
  }
}
