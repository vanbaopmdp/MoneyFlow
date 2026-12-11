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
Thư chuyển tiếp (tự động hoặc bấm Chuyển tiếp tay) đều đọc được: truy vấn tìm theo địa chỉ `info.vietcombank.com.vn` trong 30 ngày gần nhất.

## Tạo giao dịch từ biên lai

Hàm **taoGiaoDichTuMail** (chạy tay trong Apps Script) biến các dòng `READ` chưa có `tx_id` thành giao dịch. Chạy lại bao nhiêu lần cũng không trừ tiền 2 lần.
Công tắc tự động: trong sheet `Settings` đặt `vcb_auto_create` = `TRUE` thì mỗi lần đọc mail (mỗi 10 phút) tự tạo giao dịch; mặc định `FALSE`.

Với mỗi biên lai, lần lượt:
1. Đã có giao dịch mang `bank_ref` = số lệnh (kể cả đã vào thùng rác) → bỏ qua (`result = DUPLICATE`).
2. Tìm tài khoản nguồn theo `account_no` = Debit Account. Chưa có → giữ `READ`, cột `error` báo thiếu tài khoản.
3. Có **đúng 1** giao dịch nhập tay trùng (cùng tài khoản, cùng số tiền, tiền ra, chênh ≤ 2 ngày) → ghép vào đó, giữ nguyên phân loại của bạn (`result = MERGED`).
   Có **từ 2** giao dịch trùng → không tự ghép, cột `error` liệt kê mã giao dịch; xóa bớt rồi chạy lại.
4. Không có giao dịch nhập tay → tạo mới (`result = CREATED`):
   - Số tài khoản nhận khớp tài khoản khác trong `Accounts`, hoặc tên người hưởng khớp `bank_holder` của người kia (và người đó có đúng 1 tài khoản ngân hàng) → **Chuyển khoản nội bộ**, trạng thái Đã xác nhận.
   - Ngược lại → **Chi tiêu**, trạng thái Cần phân loại (danh mục để trống), tiền vẫn trừ khỏi tài khoản nguồn. Người thực hiện = chủ tài khoản.
5. Phí > 0 → tạo thêm 1 khoản chi danh mục "Phí ngân hàng" (`bank_ref` = số lệnh + `-FEE`).

Thông tin biên lai được lưu đầy đủ: tóm tắt trong `note`, nội dung thư gốc trong `raw`, toàn bộ trường đã tách (số lệnh, tài khoản nguồn / nhận, người chuyển / hưởng, ngân hàng, số tiền, phí, nội dung) trong `TransactionLogs`.

**Trước khi chạy:** nhập đúng **số dư ban đầu** của từng tài khoản VCB, là số dư tại thời điểm TRƯỚC biên lai cũ nhất sẽ được nhập, nếu không số dư hiển thị sẽ sai.
