#!/usr/bin/env node
// Xác định project nào cần deploy, in ra JSON cho GitHub Actions matrix.
// - Khi push vào main: các thư mục projects/<tên>/ có thay đổi giữa BEFORE và SHA.
// - Khi chạy tay: theo ô nhập PROJECT ("all" hoặc một tên project).
// Chỉ trả về project đã có scriptId trong projects.json và đã có code (appsscript.json) trong thư mục.

import fs from "node:fs";
import { execFileSync } from "node:child_process";

const { BEFORE = "", SHA = "HEAD", PROJECT = "", GITHUB_OUTPUT } = process.env;
const projects = JSON.parse(fs.readFileSync("projects.json", "utf8")).projects || {};
const all = Object.keys(projects);

let wanted;
if (PROJECT) {
  wanted = PROJECT === "all" ? all : [PROJECT];
} else if (!BEFORE || /^0+$/.test(BEFORE)) {
  wanted = all; // lần push đầu tiên của nhánh
} else {
  let changed = "";
  try {
    changed = execFileSync("git", ["diff", "--name-only", BEFORE, SHA], { encoding: "utf8" });
  } catch {
    wanted = all; // không so sánh được (ví dụ force push): chọn tất cả
  }
  if (!wanted) {
    const dirs = new Set(
      changed
        .split("\n")
        .map((l) => l.match(/^projects\/([^/]+)\//)?.[1])
        .filter(Boolean)
    );
    wanted = all.filter((n) => dirs.has(n));
  }
}

const unknown = wanted.filter((n) => !projects[n]);
if (unknown.length) {
  console.error(`::error::Project không có trong projects.json: ${unknown.join(", ")}`);
  process.exit(1);
}

const ready = wanted.filter((n) => {
  if (!projects[n].scriptId) {
    console.log(`::warning::[${n}] chưa có scriptId trong projects.json, bỏ qua`);
    return false;
  }
  // Thư mục chưa có code (chỉ .gitkeep) thì không deploy, tránh ghi đè project đang chạy bằng thư mục rỗng.
  if (!fs.existsSync(`projects/${n}/appsscript.json`)) {
    console.log(`::warning::[${n}] chưa có projects/${n}/appsscript.json (chưa pull code về), bỏ qua`);
    return false;
  }
  return true;
});

const out = JSON.stringify(ready);
console.log("Project cần deploy: " + out);
if (GITHUB_OUTPUT) fs.appendFileSync(GITHUB_OUTPUT, `projects=${out}\n`);
