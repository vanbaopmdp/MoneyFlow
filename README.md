# MoneyFlow

Web App quản lý tài chính gia đình cho 2 thành viên (Vợ và Chồng), chạy trên Google Apps Script, dữ liệu ở Google Sheets, chi phí 0 đồng.

- Đặc tả nghiệp vụ: [docs/SPEC.md](docs/SPEC.md)
- Cấu trúc dữ liệu: [docs/DATABASE.md](docs/DATABASE.md)
- Mẫu email Vietcombank (giai đoạn 6): [docs/VCB_MAU_EMAIL.md](docs/VCB_MAU_EMAIL.md)
- Hướng dẫn triển khai lên Google Apps Script và gửi mail kết quả: [docs/TRIEN_KHAI.md](docs/TRIEN_KHAI.md)

## Thư mục

| Đường dẫn | Nội dung |
|---|---|
| `projects/moneyflow/` | Mã đẩy lên Apps Script (clasp rootDir; push vào `main` là GitHub tự deploy, xem [docs/TRIEN_KHAI.md](docs/TRIEN_KHAI.md)) |
| `projects/moneyflow/*.gs` | Máy chủ: `Config` cấu trúc, `Db` đọc/ghi Sheets, `Ledger` tính số dư (thuần), `Auth` đăng nhập + khóa ngày, `Tx` giao dịch / dashboard / báo cáo, `Manage` tài khoản / danh mục / ngân sách / thành viên / cài đặt, `Backup` sao lưu, `Setup` cài đặt ban đầu, `Api` cổng lệnh |
| `projects/moneyflow/*.html` | Giao diện: `index` khung, `css`, `js_core` lõi, `js_charts` biểu đồ, `js_pages` màn hình, `js_forms` biểu mẫu |
| `assets/` | `favicon.png`: biểu tượng tab của trang (nạp qua `FAVICON_URL`) |
| `tools/` | Test, bản xem thử, `gmail-token.mjs` (cấp quyền đọc Gmail cho từng hộp thư), `make_favicon.py` (không đẩy lên Apps Script) |
| `test/` | Kết quả test, ảnh chụp (không đưa vào git) |

## Kiểm thử trên máy

```
node tools/test_server.js        # nghiệp vụ + số dư (Google giả lập)
node tools/test_vcb.js           # đọc biên lai VCB, tạo giao dịch, chống trừ tiền 2 lần
node tools/test_gmail.js         # đọc riêng 2 hộp thư bằng Gmail API (giả lập), nút tải lại (syncMail)
node tools/build_preview.js      # tạo test/_preview.html (mở bằng trình duyệt để dùng thử)
python tools/test_ui.py          # giao diện điện thoại (Playwright + Edge), ảnh ở test/ui/
```

Bản xem thử đăng nhập bằng `vanbaopmdp@gmail.com` hoặc `amilygaming2001@gmail.com`, PIN `200102`. Dữ liệu mất khi tải lại trang.

## Đẩy lên Apps Script

Tài khoản clasp: `appdesktop`. Dự án: `13kf3Q3UAHCYN-k-2a6PfD5JyGe_a_c3oxNFEprP9ccw-IWzAOCrVukS9`.
Link web (giữ nguyên khi cập nhật): https://script.google.com/macros/s/AKfycbxhTaqZXX-CmbCsSpx7PE12XixDkF5jLPxligBOsrE4wpPTCyhC-I3LVIB5torR9ydS/exec

Trong thư mục `MoneyFlow`:

```
clasp -u appdesktop push --force
clasp -u appdesktop deploy -i AKfycbxhTaqZXX-CmbCsSpx7PE12XixDkF5jLPxligBOsrE4wpPTCyhC-I3LVIB5torR9ydS -d "mô tả"   # giữ nguyên link /exec
```

Không viết `//` trong thẻ `<script>` của file HTML (Apps Script làm hỏng); `build_preview.js` tự chặn.

## Cài đặt lần đầu (chủ tài khoản appdesktop làm 1 lần)

1. Mở dự án Apps Script MoneyFlow (`clasp -u appdesktop open-script`).
2. Chọn hàm `caiDat` → **Run** → cấp quyền (Sheets, Drive, gửi mail, trigger).
3. Hàm tạo file Sheets "MoneyFlow - Dữ liệu", 2 thành viên (PIN ban đầu `200102`), danh mục mặc định, tài khoản Tiền mặt và lịch sao lưu 2 giờ sáng mỗi ngày.

Chạy lại `caiDat` an toàn: chỉ tạo phần còn thiếu, không xóa và không đổi PIN đã đặt.

## Đăng nhập

- Lần đầu trên mỗi máy: email + PIN, bật "Giữ đăng nhập" → không bao giờ bị đăng xuất.
- Mỗi ngày (giờ Việt Nam) lần đầu mở app: nhập PIN 6 số để mở khóa. Máy chủ kiểm tra, không lách được.
- Đổi PIN: Khác → Đổi mã PIN (đăng xuất các máy khác của người đó). Quên PIN: "Lần đầu đăng nhập / Quên mã PIN" → mã gửi qua email.

## Sao lưu và khôi phục

- Tự động: mỗi ngày 2 giờ sáng, chép file Sheets vào thư mục Drive "MoneyFlow - Sao lưu", giữ 30 bản (đổi ở Cài đặt). Có nút "Sao lưu ngay".
- Khôi phục: mở bản sao lưu cần dùng → lấy ID file trong đường link → Apps Script → Project Settings → Script Properties → sửa `SS_ID` thành ID đó. Hoặc chép dữ liệu từng sheet từ bản sao lưu về file chính.

Đọc email Vietcombank riêng từ 2 hộp thư (vanbaopmdp@gmail.com, amilygaming2001@gmail.com) bằng Gmail API; nút tải lại ở Tổng quan đọc lại mail tháng hiện tại: [docs/VCB_GMAIL.md](docs/VCB_GMAIL.md)
