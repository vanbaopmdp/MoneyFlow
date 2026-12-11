#!/usr/bin/env node
/*
 * Cấp quyền ĐỌC (chỉ đọc) Gmail cho MỘT hộp thư và in ra refresh token để dán vào Script Properties của Apps Script.
 * Chạy 1 lần cho mỗi hộp thư, do CHÍNH CHỦ hộp thư đăng nhập (vanbaopm01@gmail.com, amilygaming2001@gmail.com).
 *
 *   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... node tools/gmail-token.mjs vanbaopm01@gmail.com
 *
 * Cách làm: mở link Google in ra → đăng nhập đúng hộp thư → Cho phép → script nhận mã ở http://127.0.0.1 và đổi lấy token.
 * Token không được ghi ra file; chỉ in ra màn hình. Xem docs/VCB_GMAIL.md.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
/* Chỉ để test trên máy: có thể trỏ sang máy chủ giả. */
const AUTH_URL = process.env.OAUTH_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const PROFILE_URL = process.env.GMAIL_PROFILE_URL || 'https://gmail.googleapis.com/gmail/v1/users/me/profile';

const args = process.argv.slice(2);
const noOpen = args.includes('--no-open');
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;

if (!clientId || !clientSecret || !email.includes('@')) {
  console.error('Cách dùng:  GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... node tools/gmail-token.mjs <địa chỉ gmail> [--no-open]');
  process.exit(2);
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const verifier = b64url(crypto.randomBytes(32));
const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
const state = b64url(crypto.randomBytes(16));

const server = http.createServer();
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const redirect = `http://127.0.0.1:${server.address().port}`;

const url = AUTH_URL + '?' + new URLSearchParams({
  client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
  access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256', login_hint: email,
});

console.log(`Mở link này, đăng nhập ĐÚNG hộp thư ${email} rồi bấm Cho phép:\n\n${url}\n`);
if (!noOpen) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => { /* không mở được thì dùng link ở trên */ });
}

const code = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Hết 5 phút chờ đăng nhập.')), 5 * 60 * 1000);
  server.on('request', (req, res) => {
    const u = new URL(req.url, redirect);
    if (u.pathname !== '/') { res.writeHead(404).end(); return; }
    const done = (status, msg, err) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(msg);
      clearTimeout(timer);
      err ? reject(err) : resolve(u.searchParams.get('code'));
    };
    if (u.searchParams.get('error')) return done(400, 'Bị từ chối: ' + u.searchParams.get('error'), new Error('Google báo: ' + u.searchParams.get('error')));
    if (u.searchParams.get('state') !== state) return done(400, 'Sai state.', new Error('Sai state (có thể là yêu cầu lạ).'));
    if (!u.searchParams.get('code')) return done(400, 'Thiếu mã.', new Error('Không nhận được mã xác nhận.'));
    done(200, 'Xong. Có thể đóng tab này và quay lại cửa sổ dòng lệnh.');
  });
}).finally(() => server.close());

const tokRes = await fetch(TOKEN_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier,
  }),
});
const tok = await tokRes.json().catch(() => ({}));
if (!tokRes.ok || !tok.access_token) {
  console.error('Đổi mã lấy token thất bại:', tok.error_description || tok.error || tokRes.status);
  process.exit(1);
}
if (!tok.refresh_token) {
  console.error('Google không trả refresh token. Vào https://myaccount.google.com/permissions gỡ quyền của ứng dụng này rồi chạy lại.');
  process.exit(1);
}

const prof = await (await fetch(PROFILE_URL, { headers: { Authorization: 'Bearer ' + tok.access_token } })).json().catch(() => ({}));
const who = String(prof.emailAddress || '').toLowerCase();
if (who !== email) {
  console.error(`Sai tài khoản: bạn đã đăng nhập ${who || '(không đọc được)'} thay vì ${email}. Chạy lại và chọn đúng tài khoản. Token này KHÔNG được in ra.`);
  process.exit(1);
}

console.log(`Đã cấp quyền đọc cho ${who}. Trong Apps Script → Project Settings → Script Properties thêm:\n`);
console.log(`  Tên:    GMAIL_RT_${who}`);
console.log(`  Giá trị: ${tok.refresh_token}\n`);
console.log('Không gửi token này cho ai và không đưa lên GitHub.');
