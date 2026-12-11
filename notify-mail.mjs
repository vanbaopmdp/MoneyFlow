#!/usr/bin/env node
// notify-mail.mjs - Gửi email kết quả deploy qua SMTP của Gmail (dùng curl có sẵn, không cần thư viện).
//
// Biến môi trường:
//   MAIL_USERNAME, MAIL_APP_PASSWORD   tài khoản Gmail gửi + App Password (bắt buộc để gửi)
//   MAIL_TO                            người nhận (mặc định appdesktop.admin@gmail.com)
//   PUSH_RESULT, DEPLOY_RESULT         kết quả các bước: success | failure | cancelled | skipped
//   WEB_URL, WEB_VERSION               link và version web app (nếu có)
//   REPO, BRANCH, SHA, ACTOR, RUN_URL, COMMIT_MSG   thông tin lần chạy
//   DRY_RUN=1                          chỉ in nội dung email, không gửi

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const e = process.env;
const user = e.MAIL_USERNAME;
const pass = e.MAIL_APP_PASSWORD;
const to = e.MAIL_TO || "appdesktop.admin@gmail.com";
const dry = e.DRY_RUN === "1";

if (!dry && (!user || !pass)) {
  console.log("::warning::Chưa cấu hình MAIL_USERNAME / MAIL_APP_PASSWORD. Bỏ qua gửi email.");
  process.exit(0);
}

const EMAIL_RE = /^[^\s<>@,;"]+@[^\s<>@,;"]+$/;
if (!EMAIL_RE.test(to) || (user && !EMAIL_RE.test(user))) {
  console.error("::error::Địa chỉ email không hợp lệ (MAIL_TO hoặc MAIL_USERNAME).");
  process.exit(1);
}

const label = (o) =>
  ({ success: "Thành công", failure: "Thất bại", cancelled: "Đã hủy", skipped: "Bỏ qua" })[o] || o || "Không rõ";
const failed = [e.PUSH_RESULT, e.DEPLOY_RESULT].some((r) => r === "failure" || r === "cancelled");
const short = (e.SHA || "").slice(0, 7) || "unknown";
const firstLine = (e.COMMIT_MSG || "").split(/\r?\n/)[0].slice(0, 200);

const subject = `[${e.REPO || "GAS"}${e.PROJECT ? "/" + e.PROJECT : ""}] Deploy ${failed ? "THẤT BẠI" : "thành công"} (${short})`;

const lines = [
  failed ? "Kết quả: THẤT BẠI" : "Kết quả: THÀNH CÔNG",
  "",
  `Repo: ${e.REPO || "-"}`,
  `Project: ${e.PROJECT || "-"}`,
  `Nhánh: ${e.BRANCH || "-"}`,
  `Commit: ${short}${firstLine ? " - " + firstLine : ""}`,
  `Người thực hiện: ${e.ACTOR || "-"}`,
  "",
  `Đồng bộ code lên GAS: ${label(e.PUSH_RESULT)}`,
  `Deploy web app: ${label(e.DEPLOY_RESULT)}${e.WEB_VERSION ? " (version " + e.WEB_VERSION + ")" : ""}`,
  "",
];
if (e.WEB_URL) lines.push(`Link web app: ${e.WEB_URL}`);
else lines.push("Link web app: (chưa có, deploy không thành công hoặc bị bỏ qua)");
if (e.RUN_URL) lines.push(`Chi tiết lần chạy: ${e.RUN_URL}`);
lines.push("");

const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const wrap = (s) => s.replace(/(.{76})/g, "$1\r\n");

const message =
  [
    `From: GitHub Actions <${user || "noreply@example.com"}>`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(lines.join("\r\n"))),
  ].join("\r\n") + "\r\n";

if (dry) {
  process.stdout.write(message);
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mail-"));
try {
  const msgFile = path.join(tmp, "msg.eml");
  const cfgFile = path.join(tmp, "curl.cfg");
  fs.writeFileSync(msgFile, message);
  // Đưa mật khẩu qua file cấu hình (quyền 600) thay vì tham số dòng lệnh
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  fs.writeFileSync(cfgFile, `user = "${esc(user)}:${esc(pass)}"\n`, { mode: 0o600 });
  execFileSync(
    "curl",
    [
      "--silent", "--show-error", "--fail", "--ssl-reqd",
      "--url", "smtps://smtp.gmail.com:465",
      "--mail-from", user,
      "--mail-rcpt", to,
      "--upload-file", msgFile,
      "--config", cfgFile,
    ],
    { stdio: "inherit" }
  );
  console.log("Đã gửi email tới " + to);
} catch {
  console.error("::error::Gửi email thất bại. Kiểm tra MAIL_USERNAME, MAIL_APP_PASSWORD (phải là App Password, không phải mật khẩu thường).");
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
