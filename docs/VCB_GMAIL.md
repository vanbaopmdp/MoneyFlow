# Đọc email Vietcombank từ 2 hộp thư (đọc riêng từng hộp thư)

Người gửi: `VCBDigibank@info.vietcombank.com.vn`.

Hai hộp thư được đọc **riêng, trực tiếp**, không chuyển tiếp về tài khoản nào khác:

| Hộp thư | Chủ |
|---|---|
| `vanbaopmdp@gmail.com` | Chồng |
| `amilygaming2001@gmail.com` | Vợ |

Danh sách này nằm ở `VCB_MAILBOXES` trong `projects/moneyflow/Config.gs`.

## Cách hoạt động

Apps Script chạy bằng tài khoản `appdesktop`, nên dịch vụ `GmailApp` chỉ thấy hộp thư của tài khoản này.
Để đọc hộp thư của người khác, app gọi **Gmail API** với quyền **chỉ đọc** (`gmail.readonly`) mà từng chủ hộp thư tự cấp một lần.
Mỗi hộp thư có một *refresh token* riêng, lưu trong Script Properties. Mỗi lần đọc, app đổi token đó lấy khóa truy cập ngắn hạn,
kiểm tra khóa đúng của hộp thư cần đọc (dán nhầm token của tài khoản kia sẽ bị chặn), rồi tìm thư từ `info.vietcombank.com.vn`.

Có hai lúc app đọc mail:

- **Nút tải lại ở màn Tổng quan** (biểu tượng hai mũi tên xoay vòng): đọc email VCB từ **ngày 1 của tháng hiện tại** (giờ Việt Nam) ở cả 2 hộp thư,
  tạo hoặc ghép giao dịch từ biên lai mới, rồi tải lại số liệu. Bấm lại bao nhiêu lần cũng không trùng, không trừ tiền 2 lần.
  Nếu một hộp thư lỗi (hết quyền, chưa cấp quyền), thông báo nêu rõ hộp thư nào; hộp thư còn lại vẫn đọc bình thường.
- **Trigger mỗi 10 phút** (`docMailVcb`): đọc từ **ngày 1 của tháng hiện tại** (riêng ngày 1 đọc thêm ngày cuối tháng trước, để mail đến trễ lúc giao tháng không bị sót). Chỉ tự tạo giao dịch khi `Settings.vcb_auto_create = TRUE`.

## Cài đặt một lần

### A. Tạo OAuth client (người quản lý làm, một lần)

1. Vào [Google Cloud Console](https://console.cloud.google.com), chọn project đang dùng cho `clasp` (hoặc tạo project mới).
2. **APIs & Services → Library** → tìm **Gmail API** → **Enable**.
3. **APIs & Services → OAuth consent screen**: thêm phạm vi `.../auth/gmail.readonly`.
   Đặt trạng thái **In production** (nút *Publish app*). Nếu để *Testing*, token chỉ sống 7 ngày rồi hết hạn.
   Ứng dụng chưa được Google xác minh sẽ hiện cảnh báo khi cấp quyền: bấm **Nâng cao → Tiếp tục (không an toàn)**. Dùng riêng trong nhà thì không sao.
4. **Credentials → Create credentials → OAuth client ID**, loại **Desktop app** (dùng lại client `GAS_CLIENT_ID` hiện có cũng được nếu nó là loại Desktop).
   Lưu lại *Client ID* và *Client secret*.

### B. Mỗi chủ hộp thư cấp quyền đọc (Chồng và Vợ, mỗi người một lần)

Trên máy có Node 18 trở lên, trong thư mục repo:

```
GMAIL_CLIENT_ID=<client id> GMAIL_CLIENT_SECRET=<client secret> node tools/gmail-token.mjs vanbaopmdp@gmail.com
GMAIL_CLIENT_ID=<client id> GMAIL_CLIENT_SECRET=<client secret> node tools/gmail-token.mjs amilygaming2001@gmail.com
```

Mỗi lệnh in ra một đường link: **chủ hộp thư đó** mở link, đăng nhập **đúng tài khoản**, bấm **Cho phép**.
Xong, màn hình lệnh in tên và giá trị cần lưu. Nếu đăng nhập nhầm tài khoản, công cụ báo lỗi và không in token.

### C. Lưu vào Apps Script (tài khoản `appdesktop`)

Mở project trên script.google.com → **Project Settings → Script Properties → Add script property**, thêm 4 dòng:

| Tên | Giá trị |
|---|---|
| `GMAIL_CLIENT_ID` | Client ID ở bước A |
| `GMAIL_CLIENT_SECRET` | Client secret ở bước A |
| `GMAIL_RT_vanbaopmdp@gmail.com` | token của hộp thư Chồng (bước B) |
| `GMAIL_RT_amilygaming2001@gmail.com` | token của hộp thư Vợ (bước B) |

### D. Cấp quyền mới cho script và kiểm tra

1. Chờ workflow Deploy chạy xong sau khi code mới được đưa vào `main`.
2. Trong trình soạn thảo Apps Script, chọn hàm **kiemTraGmail** → **Chạy** → **Xem lại quyền** → **Cho phép**
   (danh sách quyền đã đổi: bỏ đọc Gmail của chủ script, thêm quyền gọi dịch vụ bên ngoài). Cần làm bước này ngay,
   nếu không web app có thể báo lỗi cấp quyền.
3. Kết quả mong đợi: mỗi hộp thư một dòng `OK`. Dòng `LỖI – ...` nói rõ thiếu gì.
4. Nếu chưa có trigger tự đọc: chạy hàm **caiTrigDocMail**.

### E. Dọn bộ lọc chuyển tiếp cũ (nếu đã cài)

Cách cũ là mỗi hộp thư chuyển tiếp thư VCB về `appdesktop.admin@gmail.com`. Không còn cần: có thể xóa bộ lọc chuyển tiếp trong Gmail của Chồng và Vợ.
Để lại cũng không gây trùng giao dịch, vì app chỉ đọc hộp thư của hai bạn và mỗi biên lai chỉ ghi một lần theo số lệnh giao dịch.

## Lưu ý an toàn

- Quyền `gmail.readonly` cho phép **đọc toàn bộ hộp thư**; code chỉ tìm thư từ `info.vietcombank.com.vn` và không ghi gì ngoài nội dung biên lai vào sheet `ImportQueue`.
  Vì vậy hãy giữ Script Properties riêng tư: chỉ người sửa được project mới đọc được token, đừng chia sẻ quyền sửa project.
- Muốn dừng: vào <https://myaccount.google.com/permissions> của từng hộp thư và gỡ quyền của ứng dụng; token lập tức vô hiệu. Xóa luôn các dòng `GMAIL_RT_...`.
- Token hết hạn hoặc bị thu hồi: nút tải lại và `kiemTraGmail` báo "cần cấp lại quyền" kèm tên hộp thư; chạy lại bước B và C cho hộp thư đó.

## Kết quả

Mỗi email VCB được ghi vào sheet **ImportQueue** (nguyên văn trong cột `raw`, các trường đã tách trong cột `parsed`, kèm `mailbox` là hộp thư nhận thư):
- `READ`: đọc được số lệnh giao dịch và số tiền.
- `PARSE_ERROR`: không nhận dạng được mẫu, cột `error` ghi lý do.

Mỗi giao dịch chỉ ghi một lần (khóa theo số lệnh giao dịch), dù email đến ở cả 2 hộp thư.
Mã thư Gmail luôn kèm tên hộp thư (`<hộp thư>:<mã thư>`) nên mã trùng giữa 2 hộp thư không đè nhau.

## Tạo giao dịch từ biên lai

Hàm **taoGiaoDichTuMail** (chạy tay trong Apps Script) biến các dòng `READ` chưa có `tx_id` thành giao dịch. Chạy lại bao nhiêu lần cũng không trừ tiền 2 lần.
Công tắc tự động cho trigger 10 phút: trong sheet `Settings` đặt `vcb_auto_create` = `TRUE`; mặc định `FALSE`.
**Nút tải lại trong app luôn tạo giao dịch** từ biên lai của tháng hiện tại, không phụ thuộc công tắc này, vì đó là người dùng chủ động yêu cầu.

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

**Trước khi bấm tải lại lần đầu:** nhập đúng **số dư ban đầu** của từng tài khoản VCB, là số dư tại thời điểm TRƯỚC biên lai cũ nhất của tháng, nếu không số dư hiển thị sẽ sai.
Ngoài ra mỗi tài khoản VCB trong `Accounts` phải có đúng `account_no` (số tài khoản nguồn ghi trên biên lai).

## Biểu tượng trang

Biểu tượng tab trình duyệt là `assets/favicon.png` (tạo bằng `python tools/make_favicon.py`), nạp qua `FAVICON_URL` trong `Config.gs`
(đường link raw của GitHub, nên ảnh chỉ đổi sau khi commit mới vào `main`).
