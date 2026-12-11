# Hướng dẫn triển khai MoneyFlow lên Google Apps Script

Mỗi lần code được đẩy vào nhánh `main` (có thay đổi trong `projects/moneyflow/`), GitHub Actions tự:
1. đồng bộ code sang Google Apps Script,
2. tạo version mới và cập nhật bản web app đang chạy (URL không đổi),
3. gửi email kết quả (thành công hoặc thất bại).

Cách làm giống repo `game-than-khu`, nhưng chỉ có 1 project tên `moneyflow`.

## 1. Tạo project Apps Script (làm 1 lần)

1. Vào https://script.google.com bằng tài khoản dùng chung cho app, tạo project mới, đặt tên MoneyFlow.
2. **Project Settings** (bánh răng) → chép **Script ID**.
3. **Deploy → New deployment** → loại **Web app** → Deploy. Sau đó **Deploy → Manage deployments** → chép **Deployment ID** của bản vừa tạo.
4. Điền hai mã này vào `projects.json`:
   ```json
   "moneyflow": { "scriptId": "<Script ID>", "deploymentId": "<Deployment ID>" }
   ```
   Thiếu `deploymentId` thì deploy sẽ báo lỗi chứ không tự tạo URL mới.

## 2. Bật Apps Script API và lấy khóa đăng nhập Google

Dùng chung bộ khóa với `game-than-khu` nếu cùng tài khoản Google:
- Bật **Apps Script API** trong Google Cloud Console, và bật cả "Google Apps Script API" tại https://script.google.com/home/usersettings.
- Refresh token cần đủ 2 scope: `https://www.googleapis.com/auth/script.projects` và `https://www.googleapis.com/auth/script.deployments`.
- Tài khoản đăng nhập phải có quyền sửa project Apps Script ở bước 1.

## 3. GitHub Secrets

Repo → Settings → Secrets and variables → Actions → **New repository secret**. Tạo 5 secret sau (giá trị lấy từ nơi bạn đang giữ khóa, **không bao giờ ghi vào code hay commit**):

| Tên | Dùng để |
|---|---|
| `GAS_CLIENT_ID` | OAuth client ID |
| `GAS_CLIENT_SECRET` | OAuth client secret |
| `GAS_REFRESH_TOKEN` | refresh token đẩy code và deploy |
| `MAIL_USERNAME` | Gmail gửi mail kết quả |
| `MAIL_APP_PASSWORD` | App Password của Gmail đó (không phải mật khẩu thường) |

Biến tùy chọn (Settings → Secrets and variables → Actions → tab **Variables**):
- `MAIL_TO`: người nhận email (mặc định `appdesktop.admin@gmail.com`).
- `GAS_NOTIFY_EMAIL = false`: tắt email.
- `GAS_AUTO_DEPLOY = false`: chỉ đẩy code, không đổi bản đang chạy.

## 4. Lần đầu: kéo code từ GAS về trước

Thư mục `projects/moneyflow/` hiện chưa có code nên pipeline sẽ bỏ qua project này (an toàn, không ghi đè GAS bằng thư mục rỗng).

1. Vào tab **Actions** → **Pull from Google Apps Script** → Run workflow, nhập `moneyflow`.
2. Workflow kéo `appsscript.json` và code mặc định về `projects/moneyflow/` rồi commit.
3. Từ đây, sửa code trong `projects/moneyflow/` và push vào `main` là tự deploy.

Chạy tay một lần deploy: tab **Actions** → **Deploy to Google Apps Script** → Run workflow.

## 5. Các lớp bảo vệ có sẵn

- Chặn xóa file: nếu GAS có file mà repo không có, lệnh push dừng lại và liệt kê file đó. Chỉ bỏ qua khi đặt `GAS_ALLOW_DELETE=1`.
- Không tự tạo URL mới: chỉ tạo deployment mới khi đặt `GAS_ALLOW_NEW_DEPLOYMENT=1`.
- Mỗi lần chạy kiểm tra cấu trúc (`node gas-push.mjs check`) trước khi gọi Google.
- Pull request vào `main` được kiểm tra cấu trúc tự động (`check-pr.yml`), không gọi Google.

## 6. Chạy trên máy cá nhân (tùy chọn)

Tạo `config.json` (đã nằm trong `.gitignore`): `{ "clientId": "...", "clientSecret": "..." }`, rồi:

```
node gas-push.mjs login
node gas-push.mjs pull moneyflow
node gas-push.mjs check
node gas-push.mjs push moneyflow
node gas-push.mjs deploy moneyflow
```

Lệnh `login` dùng redirect `http://localhost:8085`, nên cần thêm URI này vào Authorized redirect URIs của OAuth client (hoặc dùng client loại Desktop app).

## 7. Lưu ý riêng của MoneyFlow

- Script ID, Deployment ID không phải bí mật nhưng đừng đăng công khai nếu repo public.
- Mã bí mật nhận dữ liệu VCB (giai đoạn 6) lưu trong **Script Properties** của GAS, không đặt trong GitHub hay trong code (xem SPEC mục 12).
- Quyền (`oauthScopes`) sẽ chốt trong `appsscript.json` khi làm giai đoạn 2 và 6.

## 8. Link công khai (đã chọn)

Đã chọn mở link cho mọi người, không cần đăng nhập Google. Việc chặn người lạ sẽ do code trong trang xử lý (làm ở giai đoạn sau, chưa có ở thời điểm này). Cho tới khi đó, ai có link đều mở được trang.

Cấu hình tương ứng trong `appsscript.json`:

```json
"webapp": { "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" }
```

Đặt ngay bằng tay trong GAS: Deploy → Manage deployments → biểu tượng bút chì → **Execute as: Me**, **Who has access: Anyone** → Deploy.

Lưu ý: với kiểu này backend không đọc được email người gọi, nên cơ chế kiểm tra email ở mục 3 của `SPEC.md` cần được thay bằng cách khác khi làm giai đoạn 2. Chỉ nên đưa dữ liệu thật vào sau khi lớp bảo vệ trong trang đã chạy.
