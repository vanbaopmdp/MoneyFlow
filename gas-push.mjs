#!/usr/bin/env node
// gas-push.mjs - Đẩy / kéo / deploy code Google Apps Script cho nhiều project (repo MoneyFlow).
// Yêu cầu: Node 18+. Không cần thư viện ngoài.
//
// Lệnh:
//   node gas-push.mjs login                 đăng nhập Google (làm 1 lần, chạy trên máy bạn)
//   node gas-push.mjs check [project...]    kiểm tra cấu trúc, không gọi mạng
//   node gas-push.mjs pull <project>        kéo code từ GAS về projects/<project>/
//   node gas-push.mjs push <project>        đẩy projects/<project>/ lên GAS
//   node gas-push.mjs deploy <project>      tạo version mới và cập nhật deployment web app đang chạy
//
// Project được khai báo trong projects.json: { "projects": { "moneyflow": { "scriptId", "deploymentId" } } }
// Thông tin đăng nhập lấy từ biến môi trường GAS_CLIENT_ID, GAS_CLIENT_SECRET, GAS_REFRESH_TOKEN
// hoặc từ config.json (chỉ dùng trên máy bạn, đã nằm trong .gitignore):
//   { "clientId": "...", "clientSecret": "..." }

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { exec } from "node:child_process";

const CONFIG_FILE = "config.json";
const PROJECTS_FILE = "projects.json";
const PROJECTS_DIR = "projects";
const TOKEN_FILE = ".gas-token.json"; // KHÔNG commit file này lên git
const PORT = 8085;
const REDIRECT = `http://localhost:${PORT}`;
const SCOPE = [
  "https://www.googleapis.com/auth/script.projects",
  "https://www.googleapis.com/auth/script.deployments",
].join(" ");

function die(msg) {
  console.error("Lỗi: " + msg);
  process.exit(1);
}

function loadProjects() {
  if (!fs.existsSync(PROJECTS_FILE)) die(`Không thấy ${PROJECTS_FILE}`);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(PROJECTS_FILE, "utf8"));
  } catch (e) {
    die(`${PROJECTS_FILE} không phải JSON hợp lệ: ${e.message}`);
  }
  if (!data.projects || typeof data.projects !== "object") die(`${PROJECTS_FILE} thiếu mục "projects"`);
  return data.projects;
}

function loadAuth() {
  const env = process.env;
  let c = {};
  if (fs.existsSync(CONFIG_FILE)) c = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  const clientId = env.GAS_CLIENT_ID || c.clientId;
  const clientSecret = env.GAS_CLIENT_SECRET || c.clientSecret;
  if (!clientId || !clientSecret) die("Thiếu clientId / clientSecret (biến GAS_CLIENT_ID, GAS_CLIENT_SECRET hoặc config.json).");
  return { clientId, clientSecret };
}

function loadProject(name) {
  if (!name) die("Thiếu tên project. Ví dụ: node gas-push.mjs push moneyflow");
  const projects = loadProjects();
  const p = projects[name];
  if (!p) die(`Project "${name}" không có trong ${PROJECTS_FILE}. Các project: ${Object.keys(projects).join(", ")}`);
  const scriptId = (process.env.GAS_SCRIPT_ID || p.scriptId || "").trim();
  if (!scriptId) die(`Project "${name}" chưa có scriptId trong ${PROJECTS_FILE}.`);
  return {
    name,
    scriptId,
    deploymentId: (process.env.GAS_DEPLOYMENT_ID || p.deploymentId || "").trim(),
    srcDir: path.join(PROJECTS_DIR, name),
  };
}

async function tokenRequest(params) {
  // Google đôi khi trả lỗi tạm thời (5xx / "internal_failure"): thử lại tối đa 3 lần, chờ 5s rồi 10s.
  for (let lan = 1; ; lan++) {
    let res, data;
    try {
      res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params),
      });
      data = await res.json().catch(() => ({}));
    } catch (err) {
      data = { error: "network", message: String(err) };
    }
    if (res && res.ok) return data;
    const tamThoi = !res || res.status >= 500 || data.error === "internal_failure" || data.error === "network";
    if (!tamThoi || lan >= 3) die("OAuth: " + JSON.stringify(data));
    console.log(`OAuth lỗi tạm thời (${data.error || res.status}), thử lại lần ${lan + 1} sau ${5 * lan}s...`);
    await new Promise((r) => setTimeout(r, 5000 * lan));
  }
}

async function login() {
  const auth = loadAuth();
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: auth.clientId,
      redirect_uri: REDIRECT,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent",
    });

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, REDIRECT);
      const c = url.searchParams.get("code");
      const err = url.searchParams.get("error");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(c ? "Đăng nhập xong, bạn có thể đóng tab này." : "Đăng nhập thất bại.");
      server.close();
      c ? resolve(c) : reject(new Error(err || "no code"));
    });
    server.listen(PORT, () => {
      console.log("Mở link sau trong trình duyệt để đăng nhập:\n\n" + authUrl + "\n");
      const open = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
      exec(`${open} "${authUrl}"`, () => {});
    });
  });

  const t = await tokenRequest({
    code,
    client_id: auth.clientId,
    client_secret: auth.clientSecret,
    redirect_uri: REDIRECT,
    grant_type: "authorization_code",
  });
  if (!t.refresh_token) die("Không nhận được refresh_token. Thử lại lệnh login.");
  fs.writeFileSync(TOKEN_FILE, JSON.stringify({ refresh_token: t.refresh_token }, null, 2), { mode: 0o600 });
  console.log("Đã lưu token vào " + TOKEN_FILE);
}

let cachedToken;
async function accessToken() {
  if (cachedToken) return cachedToken;
  const auth = loadAuth();
  let refresh_token = process.env.GAS_REFRESH_TOKEN;
  if (!refresh_token) {
    if (!fs.existsSync(TOKEN_FILE)) die("Chưa đăng nhập. Chạy: node gas-push.mjs login (hoặc đặt GAS_REFRESH_TOKEN)");
    refresh_token = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8")).refresh_token;
  }
  const t = await tokenRequest({
    refresh_token,
    client_id: auth.clientId,
    client_secret: auth.clientSecret,
    grant_type: "refresh_token",
  });
  cachedToken = t.access_token;
  return cachedToken;
}

const EXT_TO_TYPE = { ".gs": "SERVER_JS", ".js": "SERVER_JS", ".html": "HTML", ".json": "JSON" };

function collectFiles(srcDir) {
  if (!fs.existsSync(srcDir)) die(`Không thấy thư mục ${srcDir}/`);
  const files = [];
  for (const f of fs.readdirSync(srcDir)) {
    const ext = path.extname(f).toLowerCase();
    const type = EXT_TO_TYPE[ext];
    if (!type) continue;
    if (type === "JSON" && f !== "appsscript.json") continue;
    files.push({
      name: path.basename(f, path.extname(f)),
      type,
      source: fs.readFileSync(path.join(srcDir, f), "utf8"),
    });
  }
  if (!files.some((x) => x.name === "appsscript" && x.type === "JSON")) {
    die(`Thiếu appsscript.json (manifest) trong ${srcDir}/. API bắt buộc phải có. Chạy "pull" trước để lấy từ GAS.`);
  }
  return files;
}

// Gọi Apps Script API cho một project. suffix: "/content", "/versions", "/deployments"...
async function call(p, method, suffix, body) {
  const token = await accessToken();
  const res = await fetch(`https://script.googleapis.com/v1/projects/${p.scriptId}${suffix}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const hint =
      res.status === 403
        ? "\nGợi ý: refresh token cần đủ 2 scope script.projects và script.deployments, và tài khoản phải có quyền sửa project này."
        : "";
    die(`Apps Script API ${res.status} (${p.name}): ${JSON.stringify(data.error || data)}${hint}`);
  }
  return data;
}

async function push(p) {
  const files = collectFiles(p.srcDir);
  console.log(`[${p.name}] Sẽ đẩy: ` + files.map((f) => f.name).join(", "));

  // An toàn: push ghi đè toàn bộ project. Không cho xóa file đang có trên GAS nếu chưa cho phép.
  const remote = await call(p, "GET", "/content");
  const local = new Set(files.map((f) => `${f.type}:${f.name}`));
  const missing = (remote.files || []).filter((f) => !local.has(`${f.type}:${f.name}`));
  if (missing.length && process.env.GAS_ALLOW_DELETE !== "1") {
    die(
      `[${p.name}] Trên GAS đang có file không có trong ${p.srcDir}/ và sẽ bị XÓA: ` +
        missing.map((f) => f.name).join(", ") +
        `.\nHãy chạy "pull ${p.name}" để lấy đủ code về, hoặc đặt GAS_ALLOW_DELETE=1 nếu thật sự muốn xóa.`
    );
  }

  await call(p, "PUT", "/content", { files });
  console.log(`[${p.name}] Xong. Đã cập nhật project ${p.scriptId}`);
}

async function pull(p) {
  const data = await call(p, "GET", "/content");
  fs.mkdirSync(p.srcDir, { recursive: true });
  for (const f of data.files || []) {
    const ext = f.type === "SERVER_JS" ? ".gs" : f.type === "HTML" ? ".html" : ".json";
    fs.writeFileSync(path.join(p.srcDir, f.name + ext), f.source || "");
    console.log("  " + f.name + ext);
  }
  console.log(`[${p.name}] Đã kéo về ${p.srcDir}/`);
}

// Mô tả cố định để nhận ra deployment do công cụ này tạo.
const DEPLOY_MARKER = "GitHub auto-deploy";

async function findManagedDeployment(p) {
  let pageToken = "";
  do {
    const qs = "?pageSize=50" + (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : "");
    const data = await call(p, "GET", "/deployments" + qs);
    const hit = (data.deployments || []).find((d) => d.deploymentConfig?.description === DEPLOY_MARKER);
    if (hit) return hit;
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return null;
}

// Tạo version mới từ code hiện tại rồi trỏ deployment web app vào version đó.
// Deployment lấy từ deploymentId trong projects.json (chính là bản đang chạy, URL giữ nguyên).
async function deploy(p) {
  const desc = process.env.GAS_DEPLOY_DESC || "Deploy " + new Date().toISOString();

  // Xác định deployment đích TRƯỚC khi tạo version, để lỗi cấu hình không tốn một version.
  let deploymentId = p.deploymentId;
  if (!deploymentId) deploymentId = (await findManagedDeployment(p))?.deploymentId || "";
  if (!deploymentId && process.env.GAS_ALLOW_NEW_DEPLOYMENT !== "1") {
    die(
      `[${p.name}] Chưa có deploymentId trong ${PROJECTS_FILE}, nên sẽ phải tạo deployment MỚI với URL mới, ` +
        `không phải bản đang chạy. Điền deploymentId của bản đang chạy, hoặc đặt GAS_ALLOW_NEW_DEPLOYMENT=1 nếu muốn tạo mới.`
    );
  }

  const config = { manifestFileName: "appsscript", description: DEPLOY_MARKER };

  const ver = await call(p, "POST", "/versions", { description: desc });
  console.log(`[${p.name}] Đã tạo version ${ver.versionNumber}`);
  config.versionNumber = ver.versionNumber;
  // Deployment cố định (deploymentId): mô tả "@<version> <dòng đầu commit>" giống cách đặt khi đẩy bằng clasp.
  // Deployment do công cụ tự tạo giữ DEPLOY_MARKER để còn tìm lại được.
  if (p.deploymentId) config.description = `@${ver.versionNumber} ${desc}`.slice(0, 100);

  let dep;
  if (deploymentId) {
    dep = await call(p, "PUT", `/deployments/${deploymentId}`, { deploymentConfig: config });
    console.log(`[${p.name}] Đã cập nhật deployment ${deploymentId} lên version ${ver.versionNumber}`);
  } else {
    dep = await call(p, "POST", "/deployments", config);
    console.log(`[${p.name}] Đã tạo deployment mới ${dep.deploymentId}`);
  }

  const id = dep.deploymentId || deploymentId;
  const entry = (dep.entryPoints || []).find((e) => e.entryPointType === "WEB_APP");
  if (!entry?.webApp?.url) {
    die(
      `[${p.name}] Deployment ${id} không phải web app (không có URL). ` +
        `Kiểm tra projects/${p.name}/appsscript.json có mục "webapp" (executeAs, access). ` +
        `Nếu deployment này đã tạo sai kiểu, vào GAS > Deploy > Manage deployments để lưu trữ nó, xóa deploymentId trong ${PROJECTS_FILE} rồi chạy lại.`
    );
  }
  const url = entry.webApp.url;
  console.log(`[${p.name}] URL web app: ${url}`);

  console.log(`::notice title=${p.name} web app::${url}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `url=${url}\nversion=${ver.versionNumber}\ndeployment_id=${id}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${p.name}: đã deploy\n\n- **URL:** ${url}\n- **Version:** ${ver.versionNumber}\n- **Commit:** ${desc}\n`
    );
  }
}

// Kiểm tra cấu trúc, không gọi mạng. Dùng cho Pull Request.
function check(names) {
  const projects = loadProjects();
  const list = names.length ? names : Object.keys(projects);
  let errors = 0;
  for (const name of list) {
    const p = projects[name];
    if (!p) {
      console.error(`::error::Project "${name}" không có trong ${PROJECTS_FILE}`);
      errors++;
      continue;
    }
    const dir = path.join(PROJECTS_DIR, name);
    if (!fs.existsSync(dir)) {
      console.error(`::error::Thiếu thư mục ${dir}/`);
      errors++;
      continue;
    }
    const manifest = path.join(dir, "appsscript.json");
    const hasCode = fs.readdirSync(dir).some((f) => EXT_TO_TYPE[path.extname(f).toLowerCase()]);
    if (!hasCode) {
      console.log(`[${name}] chưa có code, bỏ qua`);
      continue;
    }
    if (!fs.existsSync(manifest)) {
      console.error(`::error::${dir}/ có code nhưng thiếu appsscript.json`);
      errors++;
      continue;
    }
    try {
      JSON.parse(fs.readFileSync(manifest, "utf8"));
    } catch (e) {
      console.error(`::error::${manifest} không phải JSON hợp lệ: ${e.message}`);
      errors++;
      continue;
    }
    if (!p.scriptId) console.log(`::warning::[${name}] chưa có scriptId, sẽ không được deploy`);
    else if (!p.deploymentId) console.log(`::warning::[${name}] chưa có deploymentId, deploy sẽ bị chặn cho tới khi điền`);
    console.log(`[${name}] OK`);
  }
  if (errors) process.exit(1);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "login") await login();
else if (cmd === "check") check(args);
else if (cmd === "push") await push(loadProject(args[0]));
else if (cmd === "pull") await pull(loadProject(args[0]));
else if (cmd === "deploy") await deploy(loadProject(args[0]));
else console.log("Dùng: node gas-push.mjs <login|check|pull|push|deploy> [project]");
