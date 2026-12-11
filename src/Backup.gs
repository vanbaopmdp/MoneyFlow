/**
 * Sao lưu: chép nguyên file Sheets vào thư mục "MoneyFlow - Sao lưu" trên Drive,
 * giữ N bản mới nhất (Cài đặt → backup_keep, mặc định 30). Trigger chạy mỗi ngày.
 *
 * Khôi phục: mở bản sao lưu trong Drive → sao chép ID file → Script Properties
 * đổi SS_ID sang ID đó (hoặc chép dữ liệu các sheet về file chính).
 */
function backupFolder_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* thư mục bị xóa → tạo lại */ } }
  var f = DriveApp.createFolder(APP_NAME + ' - Sao lưu');
  p.setProperty('BACKUP_FOLDER_ID', f.getId());
  return f;
}

function backupRun_(actor) {
  var file = DriveApp.getFileById(ss_().getId());
  var folder = backupFolder_();
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HHmm');
  var copy = file.makeCopy(APP_NAME + ' - Sao lưu ' + stamp, folder);
  var keep = Number(getSetting_('backup_keep')) || 30;
  var files = [], it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  var removed = 0;
  files.slice(keep).forEach(function (f) { f.setTrashed(true); removed++; });
  setSetting_('last_backup', now_(), actor || 'SYSTEM');
  log_(actor || 'SYSTEM', 'BACKUP', 'SYS', copy.getId(), { name: copy.getName(), removed: removed }, '');
  return { name: copy.getName(), removed: removed };
}

/* Hàm cho trigger hằng ngày (không có dấu _ để trigger gọi được). */
function backupDaily() {
  try {
    withLock_(function () { return backupRun_('SYSTEM'); });
  } catch (e) {
    try { logError_('SYSTEM', 'backupDaily', e); } catch (x) { /* bỏ qua */ }
    throw e;
  }
}

function backupNow_(me) { return backupRun_(me.id); }
