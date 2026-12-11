#!/usr/bin/env node
// Ghi deploymentId và URL web app vừa tạo vào projects.json (chỉ khi project đó chưa có deploymentId).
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
if (p.deploymentId) {
  console.log("unchanged (đã có deploymentId)");
  process.exit(0);
}

p.deploymentId = DEPLOYMENT_ID;
if (WEB_URL) p.webAppUrl = WEB_URL;
fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
console.log("changed");
