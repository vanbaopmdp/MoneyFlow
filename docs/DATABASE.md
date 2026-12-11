# Cấu trúc dữ liệu Google Sheets (giai đoạn 1)

File: "MoneyFlow - Dữ liệu" (ID lưu ở Script Properties `SS_ID`). Mỗi bảng là 1 sheet, dòng 1 là tên cột.
Code đọc/ghi **theo tên cột**, nên thêm cột mới ở cuối không làm hỏng dữ liệu cũ. Cột số định dạng `#,##0`, các cột khác định dạng văn bản (tránh Sheets tự đổi ngày/số).

Quy ước: tiền là số nguyên VND; ngày giờ là chuỗi `yyyy-MM-dd HH:mm` (giao dịch) hoặc `yyyy-MM-dd HH:mm:ss` (thời điểm tạo/sửa), giờ Việt Nam; đúng/sai là `TRUE`/`FALSE`.
Mã: `<TIỀN TỐ>-yyyyMMdd-<6 ký tự>`, ví dụ `TX-20261211-8F3K2A`. Không đổi, không dùng lại.

> Không sửa tay dữ liệu trong Sheets: sửa tay không để lại nhật ký và có thể làm sai số dư. Chỉ chủ tài khoản appdesktop mở được file này.

## Members – thành viên (tối đa 2)
| Cột | Ý nghĩa |
|---|---|
| id | `MEM-…` |
| name | Họ tên (Tô Văn Bảo / Trần Thị Trúc Quỳnh) |
| role | `HUSBAND` / `WIFE` (không trùng) |
| email | Email đăng nhập (chữ thường, không trùng) |
| pin_hash, pin_salt | Mã PIN đã băm (HMAC-SHA256 + muối + khóa bí mật). Không lưu PIN gốc |
| token_ver | Tăng khi đổi PIN/email/khóa → mọi vé đăng nhập cũ hết hiệu lực |
| active | Được đăng nhập |
| bank_holder | Tên người hưởng trên ngân hàng, in hoa không dấu (TO VAN BAO, TRAN THI TRUC QUYNH) |
| created_at, updated_at | |

## Accounts – tài khoản tiền
| Cột | Ý nghĩa |
|---|---|
| id | `ACC-…` |
| name | Tên (không trùng) |
| type | `CASH` Tiền mặt / `BANK` Ngân hàng / `EWALLET` Ví điện tử (mở rộng sau: thẻ tín dụng…) |
| owner | `MEM-…` hoặc `JOINT` (chung) |
| bank, account_no | Ngân hàng/ví, số tài khoản (dùng đối chiếu email VCB) |
| opening_balance | Số dư ban đầu (≥ 0). Đổi phải có lý do, ghi log số dư cũ → mới |
| active | Đang dùng. Chỉ ẩn được khi số dư = 0 |
| sort, note, created_at, updated_at | |

**Số dư = opening_balance + tiền vào − tiền ra** (tính từ Transactions, không lưu cứng).

## Transactions – giao dịch
| Cột | Ý nghĩa |
|---|---|
| id | `TX-…` |
| datetime | Ngày giờ giao dịch `yyyy-MM-dd HH:mm` |
| type | `INCOME` (+account_id) / `EXPENSE` (−account_id) / `TRANSFER` (−account_id, +to_account_id) / `ADJUST` (+amount có dấu vào account_id) |
| amount | Số nguyên > 0; riêng ADJUST có dấu (phần chênh lệch) |
| category_id | `CAT-…` (INCOME/EXPENSE, đúng loại); trống với TRANSFER/ADJUST |
| scope | `FAMILY` / `PERSONAL` (chỉ EXPENSE) |
| member_id | Người thực hiện (tách riêng chủ tài khoản) |
| account_id, to_account_id | Tài khoản (nguồn), tài khoản đích (TRANSFER) |
| description, note | Nội dung, ghi chú (ADJUST: note = lý do điều chỉnh) |
| source | `MANUAL` / `VCB_NOTI` / `VCB_EMAIL` |
| status | `CONFIRMED` / `NEEDS_REVIEW` (vẫn tính số dư) |
| deleted | `TRUE` = trong Thùng rác (không tính số dư, thống kê) |
| bank_ref, fingerprint, raw | Mã lệnh ngân hàng, dấu vân tay chống trùng, nội dung gốc (giai đoạn 6) |
| created_by/at, updated_by/at | |
| deleted_by/at, delete_reason | Ai xóa, lúc nào, lý do (bắt buộc) |
| rev | Số lần sửa – chống ghi đè khi 2 máy cùng sửa |

Thu/chi trong Dashboard, báo cáo, ngân sách chỉ tính INCOME/EXPENSE chưa xóa.

## Categories – danh mục
`id` (`CAT-…`), `name` (không trùng trong cùng loại), `kind` (`INCOME`/`EXPENSE`), `icon` (emoji), `active`, `sort`, `created_at`, `updated_at`.
Đã có giao dịch/ngân sách thì không xóa, không đổi loại được – chỉ ẩn.

## Budgets – ngân sách (theo tháng, lặp lại mỗi tháng)
`id` (`BUD-…`), `name` (tùy chọn), `member_id` (trống = cả nhà), `category_id` (trống = mọi khoản chi), `amount`, `active`, `created_at`, `updated_at`.
Đã dùng = tổng EXPENSE trong tháng khớp thành viên + danh mục. Một khoản chi tính độc lập vào mọi ngân sách khớp. Cảnh báo ≥ budget_warn_pct, vượt > budget_over_pct.

## Settings – cài đặt
`key`, `value`, `updated_by`, `updated_at`. Khóa: `budget_warn_pct` (80), `budget_over_pct` (100), `backup_keep` (30), `last_backup`.

## TransactionLogs – nhật ký thay đổi
`id` (`LOG-…`), `time`, `actor` (`MEM-…` / `SYSTEM`), `action` (CREATE, UPDATE, DELETE, RESTORE, ADJUST, PIN_SET, PIN_CHANGE, SEND_CODE, BACKUP), `entity` (TX, ACC, CAT, BUD, MEM, SET, SYS), `entity_id`, `changes` (JSON `{truong: [cũ, mới]}` hoặc bản chụp), `reason`.

## ImportQueue – hàng chờ nhập VCB (giai đoạn 6)
`id`, `received_at`, `source`, `fingerprint`, `raw`, `parsed`, `result`, `tx_id`, `error`.

## ErrorLogs – lỗi hệ thống
`id`, `time`, `actor`, `action`, `message`, `stack`. Người dùng chỉ thấy thông báo chung.

## Script Properties (không nằm trong Sheets)
`SS_ID` (file dữ liệu), `AUTH_SECRET` (khóa ký vé + băm PIN), `BACKUP_FOLDER_ID`.
