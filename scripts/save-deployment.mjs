#!/usr/bin/env node
// Ghi deploymentId và URL web app vừa tạo vào projects.json.
// - Project chưa có deploymentId: ghi cả deploymentId và webAppUrl.
// - Project đã có đúng deploymentId đó: chỉ cập nhật webAppUrl nếu khác.
// - Project đang có deploymentId khác: không đụng vào.
// Biến môi trường: PROJECT, DEPLOYMENT_ID, WEB_URL. In "changed" nếu có sửa file, "unchanged" nếu không.

import fs from "node:fs";

const { PROJECT, DEPLOYMENT_ID, WEB_URL } = process.env;
const FILE = "projects.json";

if (!PROJECT || !DEPLOYMENT_ID) {
  console.log("unchanged (thiếu PROJECT hoặc DEPLOYMENT_ID)");
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
const p = data.projects?.[PROJECT];
if (!p) {
  console.log(`unchanged (không có project ${PROJECT})`);
  process.exit(0);
}
if (p.deploymentId && p.deploymentId !== DEPLOYMENT_ID) {
  console.log("unchanged (đang có deploymentId khác)");
  process.exit(0);
}

let changed = false;
if (!p.deploymentId) {
  p.deploymentId = DEPLOYMENT_ID;
  changed = true;
}
if (WEB_URL && p.webAppUrl !== WEB_URL) {
  p.webAppUrl = WEB_URL;
  changed = true;
}
if (!changed) {
  console.log("unchanged");
  process.exit(0);
}
fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
console.log("changed");
