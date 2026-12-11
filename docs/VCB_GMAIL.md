# Đọc email Vietcombank từ 2 hộp thư (Chồng và Vợ)

Người gửi: `VCBDigibank@info.vietcombank.com.vn`.

Apps Script chạy bằng tài khoản `appdesktop.admin@gmail.com` nên chỉ đọc được hộp thư của tài khoản này.
Để đọc email của cả Chồng (`vanbaopmdp@gmail.com`) và Vợ (`amilygaming2001@gmail.com`), mỗi người
tự cài **một bộ lọc chuyển tiếp** trong Gmail của mình. Mình (Claude) không thao tác được trong hộp thư của hai bạn.

## Làm trong MỖI hộp thư (Chồng và Vợ), một lần

1. Gmail → bánh răng → **Xem tất cả chế độ cài đặt** → tab **Chuyển tiếp và POP/IMAP** → **Thêm địa chỉ chuyển tiếp** → nhập `appdesktop.admin@gmail.com`.
2. Mở hộp thư `appdesktop.admin@gmail.com`, tìm thư của Gmail gửi mã xác nhận, bấm liên kết xác nhận.
3. Quay lại hộp thư gốc: tab **Bộ lọc và địa chỉ bị chặn** → **Tạo bộ lọc mới**:
   - Từ: `VCBDigibank@info.vietcombank.com.vn` → **Tạo bộ lọc**.
   - Chọn **Chuyển tiếp đến**: `appdesktop.admin@gmail.com` → **Tạo bộ lọc**.
4. Gmail chỉ chuyển tiếp thư mới đến sau khi bộ lọc có hiệu lực. Thư cũ cần **Chuyển tiếp** tay một lần nếu muốn đọc.

## Làm trong tài khoản appdesktop, một lần

1. Chờ workflow Deploy chạy xong sau khi code mới được đẩy lên.
2. Mở project trên script.google.com bằng tài khoản `appdesktop`, chọn hàm **docMailVcb** → **Chạy** → **Xem lại quyền** → **Cho phép** (lần này có thêm quyền đọc Gmail).
   Cần làm bước này ngay, nếu không web app có thể báo lỗi cấp quyền vì danh sách quyền đã đổi.
3. Chọn hàm **caiTrigDocMail** → **Chạy** để bật tự đọc mỗi 10 phút.

## Kết quả

Mỗi email VCB được ghi vào sheet **ImportQueue** (nguyên văn trong cột `raw`, các trường đã tách trong cột `parsed`):
- `READ`: đọc được số lệnh giao dịch và số tiền.
- `PARSE_ERROR`: không nhận dạng được mẫu, cột `error` ghi lý do.

Mỗi giao dịch chỉ ghi một lần (khóa theo số lệnh giao dịch), dù email đến ở cả 2 hộp thư.
Bước này **chưa** tạo giao dịch và **chưa** đổi số dư. Ghép với giao dịch nhập tay, chuyển khoản nội bộ, phí ngân hàng
làm ở bước sau, sau khi bạn xác nhận kết quả đọc.
