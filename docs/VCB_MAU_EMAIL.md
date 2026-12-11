# Mẫu email Vietcombank (dùng cho giai đoạn 6)

Email nhận thông báo ngân hàng: hộp thư của Vợ (amilygaming2001@gmail.com).
Apps Script chạy bằng tài khoản appdesktop nên KHÔNG đọc trực tiếp được hộp thư này.
Giai đoạn 6 cần chọn 1 trong 2 cách: (a) tạo bộ lọc Gmail tự chuyển tiếp email VCB sang appdesktop,
hoặc (b) một script nhỏ chạy trong tài khoản của Vợ gửi nội dung về MoneyFlow.

## 1. Biên lai chuyển tiền qua tài khoản (Payment Receipt) – tiền RA

Mẫu nhận ngày 11/12/2026:

| Trường (VI / EN) | Giá trị mẫu | Dùng để |
|---|---|---|
| Ngày, giờ giao dịch / Trans. Date, Time | `07:44 Thứ Sáu 11/12/2026` | datetime (định dạng `HH:mm <thứ> dd/MM/yyyy`) |
| Số lệnh giao dịch / Order Number | `17469846368` | bank_ref – chống trùng |
| Tài khoản nguồn / Debit Account | `1031364697` | tìm tài khoản trong Accounts.account_no → account_id |
| Tên người chuyển tiền / Remitter's name | `TRAN THI TRUC QUYNH` | đối chiếu Members.bank_holder → member_id |
| Tài khoản người hưởng / Credit Account | `PMC261981630000011` | nếu khớp số TK của thành viên kia → chuyển khoản nội bộ |
| Tên người hưởng / Beneficiary Name | `CAPHE_NGUYEN VAN LINH` | khớp Members.bank_holder của người kia (ví dụ `TRAN THI TRUC QUYNH`, `TO VAN BAO`) → chuyển khoản nội bộ; không khớp → chi tiêu |
| Tên ngân hàng hưởng / Beneficiary Bank Name | `CTCP Dịch Vụ Di Động Trực Tuyến` | ghi chú |
| Số tiền / Amount | `30,000 VND` | amount (dấu phẩy = phân cách nghìn) |
| Loại phí / Charge Code | `Người chuyển trả / Exclude` | |
| Số tiền phí / Charge Amount – Net Income – VAT | `0 VND` – `0 VND` – `0 VND` | > 0 → tạo thêm khoản chi "Phí ngân hàng" |
| Nội dung chuyển tiền / Details of Payment | `TRAN THI TRUC QUYNH chuyen tien` | description |

Ví dụ khác (ảnh người dùng gửi): Tên người hưởng `NGO PHUONG THAO` → người ngoài → Chi tiêu, trạng thái Cần phân loại (chưa rõ danh mục).

## 2. Tiền VÀO – không có email (người dùng xác nhận 11/12/2026)

VCB hiện CHỈ gửi email khi bị trừ tiền, không gửi khi nhận tiền. Vì vậy:
- Tiền vào từ bên ngoài (lương, thưởng, người khác chuyển) → nhập tay trong MoneyFlow.
- Chuyển khoản Chồng ↔ Vợ: biên lai tiền ra của người chuyển có Tên người hưởng = bank_holder của người kia
  → tạo 1 giao dịch Chuyển khoản nội bộ (trừ tài khoản người chuyển, cộng tài khoản người nhận). Không cần nhập tay phía nhận.
  Nếu người kia có NHIỀU tài khoản ngân hàng → giao dịch để "Cần phân loại" cho người dùng chọn tài khoản nhận.
- Khi tự nhập biên lai tiền ra, phải dò giao dịch nhập tay trùng (cùng tài khoản, cùng số tiền, chênh ≤ 2 ngày) để ghép, không tạo trùng.
