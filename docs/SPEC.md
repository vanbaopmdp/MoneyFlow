# MONEYFLOW – HỆ THỐNG QUẢN LÝ TÀI CHÍNH GIA ĐÌNH

## 1. Mục tiêu
Web App quản lý tài chính cho 2 thành viên: Vợ và Chồng.
- Backend: Google Apps Script (GAS). Database: Google Sheets. Frontend: HTML/CSS/JS. Triển khai: GAS Web App.
- Chi phí vận hành: 0 đồng. Không dùng API trả phí, không dùng AI API trả phí.
- Ưu tiên số 1: số dư chính xác, không trùng dữ liệu, dễ dùng.

## 2. Quy ước chung [MỚI]
- Tiền tệ: chỉ VND, số nguyên, không có số thập phân.
- Múi giờ: Asia/Ho_Chi_Minh (GMT+7), dùng cho mọi ngày giờ và mọi bộ lọc thời gian.
- Mã định danh: mỗi bảng có tiền tố riêng + chuỗi duy nhất, ví dụ TX-20261211-8F3K2A (giao dịch), ACC-xxx (tài khoản), CAT-xxx (danh mục). Mã đã cấp thì không đổi, không dùng lại.

## 3. Thành viên và quyền truy cập
- 2 thành viên: Vợ, Chồng. Mỗi người gắn với 1 tài khoản Google (email).
- Chỉ 2 email trong bảng Members được dùng app. Việc kiểm tra quyền phải làm ở backend: mọi hàm phía máy chủ đều kiểm tra email người gọi.
- Cả hai được xem, thêm, sửa, xóa mọi giao dịch. Mọi thay đổi đều ghi log: ai làm, lúc nào. [MỚI]
- Lọc và thống kê theo Vợ, theo Chồng, hoặc cả gia đình.

## 4. Tài khoản và số dư
Loại tài khoản: Tiền mặt, Ngân hàng (chủ sở hữu Vợ / Chồng / Chung), Ví điện tử.
Bảng Accounts có cột "Loại" để sau này mở rộng (ví dụ thẻ tín dụng). Giai đoạn này chưa làm thẻ tín dụng.

Quy tắc:
- Thu nhập: cộng vào tài khoản nhận.
- Chi tiêu: trừ từ tài khoản thanh toán.
- Chuyển khoản nội bộ (kể cả rút tiền ATM, tức chuyển từ ngân hàng sang Tiền mặt): trừ tài khoản nguồn, cộng tài khoản đích. KHÔNG tính là thu hay chi.
- Số dư tài khoản = Số dư ban đầu + Tổng tiền vào − Tổng tiền ra (chỉ tính giao dịch chưa bị xóa).
- Tổng tài sản gia đình = Tổng số dư mọi tài khoản đang dùng.
- Số dư luôn được tính từ lịch sử giao dịch, không lưu cứng thành một con số rồi sửa trực tiếp.

### Điều chỉnh số dư bằng tay [MỚI]
- Dùng khi số dư trên app lệch số dư thật (ví dụ quên ghi tiền mặt).
- Người dùng nhập "số dư thực tế" và lý do (bắt buộc). Hệ thống tự tính phần chênh lệch và tạo một giao dịch loại "Điều chỉnh số dư".
- Giao dịch Điều chỉnh không tính là thu hay chi.
- Log ghi đủ: số dư cũ → số dư mới, chênh lệch, lý do, người sửa, thời điểm.

## 5. Giao dịch
Loại giao dịch: Thu nhập | Chi tiêu | Chuyển khoản nội bộ | Điều chỉnh số dư.

Danh mục thu: Lương, Thưởng, Tiền được chuyển khoản (từ người ngoài gia đình), Thu nhập khác.
Danh mục chi: Ăn uống, Mua sắm, Đi lại, Điện nước, Nhà cửa, Y tế, Giải trí, Phí ngân hàng [MỚI], Khác.

Phạm vi [MỚI], là cột riêng, không gộp vào danh mục: Cá nhân | Gia đình.
(Bản gốc có các danh mục "Chi tiêu cá nhân Vợ/Chồng" và "Chi tiêu gia đình". Nay thay bằng: Phạm vi + Người thực hiện.)

Trường dữ liệu: Mã, Ngày giờ, Loại, Số tiền, Danh mục, Phạm vi, Người thực hiện, Tài khoản (nguồn), Tài khoản đích (nếu chuyển khoản), Nội dung, Ghi chú, Nguồn dữ liệu (Nhập tay / VCB thông báo / VCB email), Trạng thái, Mã tham chiếu ngân hàng, Nội dung gốc, Người tạo, Thời điểm tạo, Người sửa cuối, Thời điểm sửa cuối.

Người thực hiện tách riêng với chủ tài khoản: chồng tiêu bằng thẻ của vợ thì Người thực hiện = Chồng, Tài khoản = ngân hàng của Vợ.

Trạng thái:
- Đã xác nhận.
- Cần phân loại: tiền đã thực sự đi hoặc đến nên VẪN tính vào số dư, nhưng chưa rõ danh mục hoặc người thực hiện.
- Đã xóa (trong thùng rác).

Chức năng: thêm, sửa, xóa, tìm kiếm, lọc theo thời gian / thành viên / danh mục / tài khoản / trạng thái.

### Sửa và xóa [MỚI]
- Sửa: log ghi giá trị cũ → giá trị mới của từng trường bị đổi. Số dư tự tính lại.
- Xóa: chuyển vào Thùng rác, bắt buộc nhập lý do. Giao dịch trong thùng rác không tính vào số dư hay thống kê. Có thể khôi phục (ghi log). Không có chức năng xóa vĩnh viễn trên giao diện.

## 6. Danh mục [MỚI]
- Thêm, sửa tên, ẩn danh mục.
- Danh mục đã có giao dịch thì không xóa được, chỉ ẩn được. Ẩn rồi thì không hiện khi nhập mới, nhưng giao dịch cũ giữ nguyên.

## 7. Ngân sách
- Kỳ ngân sách: theo tháng dương lịch. [MỚI]
- Các loại:
  - Gia đình: mọi khoản chi.
  - Của Vợ / của Chồng: các khoản chi có Người thực hiện tương ứng.
  - Theo danh mục: có thể kèm thành viên.
- Một khoản chi được tính độc lập vào MỌI ngân sách phù hợp với nó. Không cộng dồn chéo giữa các ngân sách.
- Chỉ tính khoản chi ở trạng thái Đã xác nhận và Cần phân loại. Không tính Chuyển khoản nội bộ, Điều chỉnh, hay giao dịch Đã xóa.
- Hiển thị: ngân sách, đã dùng, còn lại, % đã dùng. Cảnh báo ở mức 80% và khi vượt 100% (2 mức này chỉnh được trong Cài đặt).

## 8. Dashboard
- Tổng tài sản gia đình, số dư từng tài khoản.
- Trong kỳ đang lọc: Tổng thu, Tổng chi, "Chênh lệch thu − chi" [đổi tên từ "Số dư còn lại" để không nhầm với tổng tài sản].
- Số giao dịch "Cần phân loại" (bấm vào thì mở danh sách để phân loại). [MỚI]
- Biểu đồ: thu / chi theo tháng, chi theo danh mục, chi của Vợ và của Chồng, so sánh thu với chi.
- Giao dịch gần đây: nội dung, số tiền, danh mục, người thực hiện, ngày.
- Bộ lọc thời gian: Hôm nay, Tuần này, Tháng này, Tháng trước, Năm nay, Tùy chỉnh.
- Thu và chi chỉ tính loại Thu nhập / Chi tiêu. Chuyển khoản nội bộ và Điều chỉnh không tính.

## 9. Báo cáo và Cài đặt [MỚI]
- Báo cáo: bảng thu / chi theo tháng và theo năm; theo danh mục, thành viên, tài khoản; có lọc thời gian. Chỉ để xem, chưa làm xuất file.
- Cài đặt: danh sách email được phép, ngưỡng cảnh báo ngân sách, cấu hình sao lưu, mã bí mật nhận dữ liệu VCB, mẫu nhận dạng thông báo VCB.

## 10. Cấu trúc Google Sheets
Các sheet: Members, Accounts, Transactions, Categories, Budgets, Settings, TransactionLogs, ImportQueue [MỚI: lưu nội dung gốc mọi thông báo / email VCB nhận được, kèm kết quả xử lý].
Mỗi sheet có dòng tiêu đề cố định, cột mã định danh duy nhất. Thiết kế để thêm cột mới không làm hỏng dữ liệu cũ.

## 11. Tích hợp Vietcombank (giai đoạn 6)
Nguồn dữ liệu (cập nhật 11/12/2026: VCB chỉ gửi email khi TRỪ tiền; tiền vào nhập tay – xem docs/VCB_MAU_EMAIL.md):
- (a) Thông báo biến động số dư VCB Digibank trên Android. Chuyển tiếp bằng app miễn phí (ví dụ MacroDroid) tới địa chỉ web của GAS (doPost), có kèm mã bí mật.
- (b) Email biên lai VCB. GAS đọc Gmail theo lịch tự chạy (trigger). Cần kiểm chứng VCB có gửi email này cho tài khoản của gia đình hay không.

Quy tắc xử lý:
1. Thông báo biến động số dư (nguồn a) cho biết số tiền, hướng (vào/ra), tài khoản, thời gian và số dư sau giao dịch.
   - Tiền ra chưa có thông tin chi tiết: ghi ngay vào đúng tài khoản dưới dạng "Chuyển tiền / Rút tiền", trạng thái Cần phân loại. Tiền đã thực sự đi nên VẪN tính vào số dư.
   - Tiền vào: tương tự, trạng thái Cần phân loại.
2. Email biên lai (nguồn b) có tên người nhận, nội dung, phí:
   - Nếu khớp với giao dịch đã có từ nguồn (a) thì CẬP NHẬT giao dịch đó, không tạo giao dịch mới.
   - Tên người nhận / số tài khoản nhận khớp tài khoản của thành viên kia: chuyển thành Chuyển khoản nội bộ (trừ tài khoản bên chuyển, cộng tài khoản bên nhận). Không tính thu hay chi.
   - Có phí chuyển khoản: tạo thêm 1 khoản chi danh mục "Phí ngân hàng".
3. Người thực hiện mặc định = chủ tài khoản. Tài khoản Chung thì để Cần phân loại.

Chống trùng:
- Mỗi thông báo / email nhận được lưu một "dấu vân tay" (mã tham chiếu ngân hàng nếu có; nếu không có thì dùng tài khoản + số tiền + thời gian + số dư sau giao dịch). Nhận lại thông báo đã có thì bỏ qua.
- Khớp với giao dịch nhập tay: cùng tài khoản, cùng số tiền, cùng hướng, chênh nhau không quá 2 ngày, chưa được ghép → GHÉP vào giao dịch nhập tay, không tạo mới. Có từ 2 giao dịch phù hợp trở lên → không tự ghép, đưa vào danh sách cho người dùng chọn.
- Thông báo không đọc được (mẫu VCB thay đổi): lưu vào ImportQueue với lỗi, báo trên Dashboard. Không bỏ qua trong im lặng.

Đối soát: thông báo VCB có số dư sau giao dịch. Nếu số này khác số dư hệ thống đang tính → hiện cảnh báo lệch. KHÔNG tự điều chỉnh.

Không lưu mật khẩu ngân hàng, OTP, mã PIN.

## 12. Yêu cầu kỹ thuật
- Tách frontend và backend rõ ràng. Mọi kiểm tra dữ liệu làm lại ở backend.
- Dùng LockService cho mọi thao tác ghi.
- Đọc Sheets theo khối (cả vùng một lần), hạn chế đọc / ghi lặt vặt.
- Xử lý lỗi, ghi log lỗi.
- Sao lưu [MỚI]: trigger chạy mỗi ngày, sao chép file Sheets vào 1 thư mục Drive riêng, giữ 30 bản gần nhất. Có hướng dẫn khôi phục.
- Mã bí mật nhận dữ liệu VCB lưu trong Script Properties, không ghi trong code.

## 13. Nguyên tắc bắt buộc
1. Tiền vào cộng đúng tài khoản; tiền ra trừ đúng tài khoản.
2. Chuyển khoản nội bộ và Điều chỉnh số dư không tính là thu hay chi.
3. Mỗi giao dịch thực tế chỉ ghi một lần.
4. Mỗi giao dịch có Người thực hiện (giao dịch Cần phân loại được tạm để trống).
5. Sửa / xóa / khôi phục không làm sai số dư; số dư luôn tính lại từ lịch sử.
6. Tổng tài sản = tổng số dư mọi tài khoản.
7. Mọi thay đổi đều có log: ai, lúc nào, cũ → mới, lý do (bắt buộc với xóa và điều chỉnh).

## 14. Giai đoạn
1. Thiết kế database và Google Sheets.
2. Backend GAS: nghiệp vụ thu / chi / chuyển khoản / điều chỉnh / thùng rác / log.
3. Quản lý tài khoản, thành viên, danh mục, ngân sách. [đổi chỗ với giai đoạn 4 cũ]
4. Frontend và Dashboard, báo cáo.
5. Kiểm thử tổng thể. Riêng bộ kiểm tra số dư phải chạy sau MỖI giai đoạn, từ giai đoạn 2 trở đi.
6. Tích hợp VCB.

Sau mỗi giai đoạn: báo cáo việc đã xong, kết quả kiểm thử, rồi chờ xác nhận mới làm tiếp. Không tự đổi nghiệp vụ, không thêm chức năng ngoài phạm vi.

## 15. Ngoài phạm vi (chưa làm)
Thẻ tín dụng, khoản vay / cho vay, sổ tiết kiệm, giao dịch lặp lại hằng tháng, xuất file, nhiều loại tiền tệ.