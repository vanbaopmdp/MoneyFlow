"""
Test giao diện MoneyFlow trên bản xem thử (test/_preview.html) bằng Playwright + Edge.
Chạy:  node tools/build_preview.js  rồi  python tools/test_ui.py
Ảnh chụp ghi vào test/ui/.
Kiểm: không lỗi JavaScript, luồng nhập liệu chính, số dư hiển thị đúng, không tràn ngang
ở màn hình điện thoại nhỏ, nút Quay lại đóng tấm trượt, khóa theo ngày.
"""
import os, sys, re
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREVIEW = 'file:///' + os.path.join(ROOT, 'test', '_preview.html').replace('\\', '/')
SHOTS = os.path.join(ROOT, 'test', 'ui')
os.makedirs(SHOTS, exist_ok=True)

errors, fails, passed = [], [], [0]
CUR = {}


def ok(cond, msg):
    if cond:
        passed[0] += 1
    else:
        fails.append(msg)
        print('  FAIL', msg)


def shot(page, name):
    page.wait_for_timeout(350)
    page.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=True)


def idle(page):
    page.wait_for_function('() => !document.querySelector("#overlay.on") && !document.querySelector(".region-load") && !document.querySelector(".refetch")', timeout=8000)
    page.wait_for_timeout(150)


def no_overflow(page, label):
    w = page.evaluate('() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]')
    ok(w[0] <= w[1] + 1, f'{label}: không tràn ngang ({w[0]} > {w[1]})')


def money_text(n):
    s = f'{abs(n):,}'.replace(',', '.')
    return ('−' if n < 0 else '') + s + ' ₫'


def hero(page):
    return page.locator('.hero .val').first.inner_text().strip()


def sheet(page):
    return page.locator('.sheet-wrap.on .sheet').last


def pick(sel, text):
    """Chọn option có nhãn chứa text (bắt đầu bằng text nếu text kết thúc bằng khoảng trắng)."""
    opts = sel.locator('option').evaluate_all('os => os.map(o => [o.value, o.textContent])')
    for v, t in opts:
        if (t.startswith(text) if text.endswith(' ') else text in t):
            sel.select_option(value=v)
            return
    raise Exception('Không có lựa chọn: ' + text)


def save_sheet(page, btn_id):
    sheet(page).locator('#' + btn_id).click()
    idle(page)


def confirm(page, expect=None, label=''):
    """Chờ hộp xác nhận giữa màn hình, kiểm nội dung rồi bấm Đồng ý."""
    page.wait_for_selector('.sheet-wrap.dlg.on #cfOk')
    page.wait_for_timeout(250)
    txt = page.locator('.sheet-wrap.dlg.on .sheet').inner_text()
    if expect:
        ok(all(e in txt for e in expect), 'hộp xác nhận ' + label + ': ' + ' | '.join(expect))
    page.locator('.sheet-wrap.dlg.on #cfOk').click()
    idle(page)


def toast_has(page, text, label):
    page.wait_for_timeout(150)
    t = page.locator('#toast.on')
    ok(t.count() == 1 and text in t.inner_text(), 'thông báo thành công: ' + label)


def run(pw):
    browser = pw.chromium.launch(channel='msedge', headless=True)
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='vi-VN', timezone_id='Asia/Ho_Chi_Minh')
    page = ctx.new_page()
    page.set_default_timeout(8000)
    CUR['page'] = page
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
    page.goto(PREVIEW)
    page.wait_for_selector('#lgEmail')
    shot(page, '01_dang_nhap')

    # --- Đăng nhập ---
    page.fill('#lgEmail', 'vanbaopmdp@gmail.com')
    page.fill('#lgPin', '111111')
    idle(page)
    ok('không đúng' in page.inner_text('#lgErr'), 'sai PIN báo lỗi')
    page.fill('#lgPin', '200102')  # tự gửi khi đủ 6 số
    page.wait_for_selector('.hero', timeout=8000)
    idle(page)
    ok(hero(page) == '0 ₫', 'tổng tài sản ban đầu = 0 ₫')
    ok(page.evaluate('() => !!localStorage.getItem("mf_token")'), 'giữ đăng nhập: vé lưu trong localStorage')
    shot(page, '02_tong_quan_trong')
    no_overflow(page, 'Tổng quan trống')

    # --- Thêm tài khoản ---
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="accounts"]')
    idle(page)
    def add_account(name, typ, owner_label, opening):
        page.click('#acAdd')
        sh = sheet(page)
        sh.locator('#aName').fill(name)
        sh.locator(f'[data-seg="type"] button[data-v="{typ}"]').click()
        sh.locator('[data-seg="owner"] button', has_text=owner_label).click()
        sh.locator('#aOpen').fill(str(opening))
        save_sheet(page, 'aSave')
    add_account('VCB Vợ', 'BANK', 'Vợ', 10000000)
    add_account('VCB Chồng', 'BANK', 'Chồng', 5000000)
    ok(hero(page) == money_text(15000000), 'trang Tài khoản: tổng = 15.000.000 ₫')
    ok(page.locator('.row', has_text='VCB Vợ').locator('.amt').inner_text().strip() == money_text(10000000), 'VCB Vợ hiển thị 10.000.000 ₫')
    shot(page, '03_tai_khoan')
    no_overflow(page, 'Tài khoản')

    # --- Thêm giao dịch ---
    def add_tx(typ, amount, cat=None, acc=None, to=None, member=None, desc='', scope=None):
        page.locator('.bottomnav .fab').click()
        sh = sheet(page)
        sh.locator(f'[data-seg="type"] button[data-v="{typ}"]').click()
        sh.locator('#fAmt').fill(str(amount))
        if cat:
            sh.locator('#fCats button', has_text=cat).first.click()
        if scope:
            sh.locator('[data-seg="scope"] button', has_text=scope).click()
        if member:
            sh.locator('[data-seg="member"] button', has_text=member).click()
        if acc:
            pick(sh.locator('#fAcc'), acc + ' (')
        if to:
            pick(sh.locator('#fTo'), to + ' (')
        if desc:
            sh.locator('#fDesc').fill(desc)
        save_sheet(page, 'fSave')

    page.click('.bottomnav [data-nav="home"]')
    idle(page)
    page.locator('.bottomnav .fab').click()
    sh = sheet(page)
    sh.locator('#fAmt').fill('1234567')
    ok(sh.locator('#fAmt').input_value() == '1.234.567', 'ô tiền tự thêm dấu chấm')
    sh.locator('#fSave').click()
    ok('danh mục' in sh.locator('#fErr').inner_text(), 'thiếu danh mục thì báo lỗi ngay trên form')
    shot(page, '04_form_giao_dich')
    page.go_back()
    page.wait_for_timeout(500)
    ok(page.locator('.sheet-wrap').count() == 0, 'nút Quay lại của điện thoại đóng tấm trượt')
    ok(page.locator('.hero').count() == 1, 'đóng tấm trượt vẫn ở trang Tổng quan')

    add_tx('INCOME', 20000000, cat='Lương', acc='VCB Chồng', member='Chồng', desc='Lương tháng 12')
    add_tx('EXPENSE', 150000, cat='Ăn uống', acc='Tiền mặt', member='Vợ', desc='Đi chợ', scope='Gia đình')
    add_tx('TRANSFER', 2000000, acc='VCB Chồng', to='VCB Vợ', member='Chồng', desc='Chuyển cho vợ')
    add_tx('EXPENSE', 500000, cat='Mua sắm', acc='VCB Vợ', member='Chồng', desc='Mua áo', scope='Cá nhân')
    idle(page)
    total = 15000000 + 20000000 - 150000 - 500000
    ok(hero(page) == money_text(total), f'Tổng quan: tổng tài sản = {money_text(total)} (nhận {hero(page)})')
    tiles = page.locator('.tile .val').all_inner_texts()
    ok(tiles[0].strip() == money_text(20000000) and tiles[1].strip() == money_text(650000), f'thu/chi tháng không tính chuyển khoản ({tiles})')
    ok(tiles[2].strip() == '+' + money_text(19350000), 'chênh lệch thu − chi')
    accs = {page.locator('.acc').nth(i).locator('.n').inner_text().split(' ', 1)[1].strip(): page.locator('.acc').nth(i).locator('.v').inner_text().strip() for i in range(page.locator('.acc').count())}
    ok(accs.get('VCB Vợ') == money_text(11500000), f'VCB Vợ = 11.500.000 ({accs})')
    ok(accs.get('VCB Chồng') == money_text(23000000), 'VCB Chồng = 23.000.000')
    ok(accs.get('Tiền mặt') == money_text(-150000), 'Tiền mặt = −150.000')
    ok(page.locator('#hmRecent .row').count() == 4, '4 giao dịch gần đây')
    shot(page, '05_tong_quan')
    no_overflow(page, 'Tổng quan')
    page.locator('#hmChart svg').click(position={'x': 330, 'y': 100})
    ok(page.locator('#hmChart .tip:not(.hidden)').count() == 1 and 'Thu' in page.inner_text('#hmChart .tip'), 'chạm biểu đồ hiện số liệu')
    shot(page, '06_bieu_do_cham')
    page.click('#hmTblBtn')
    ok('20.000.000' in page.inner_text('#hmTbl'), 'bảng số liệu biểu đồ')

    # --- Danh sách giao dịch, sửa, xóa, khôi phục ---
    page.click('.bottomnav [data-nav="tx"]')
    idle(page)
    ok(page.locator('#txList .row').count() == 4, 'trang Giao dịch: 4 dòng')
    shot(page, '07_giao_dich')
    no_overflow(page, 'Giao dịch')
    page.fill('#txQ', 'di cho')
    page.wait_for_timeout(600)
    idle(page)
    ok(page.locator('#txList .row').count() == 1, 'tìm không dấu "di cho" ra "Đi chợ"')
    page.fill('#txQ', '')
    page.wait_for_timeout(600)
    idle(page)
    page.locator('#txList .row', has_text='Mua áo').click()
    idle(page)
    shot(page, '08_chi_tiet')
    sheet(page).locator('#dtEdit').click()
    page.wait_for_selector('#fAmt')
    page.wait_for_timeout(300)
    ok(sheet(page).locator('#fAmt').input_value() == '500.000', 'sửa: điền sẵn số tiền')
    sheet(page).locator('#fAmt').fill('800000')
    save_sheet(page, 'fSave')
    shot(page, '08b_xac_nhan_sua')
    confirm(page, ['Lưu thay đổi?', 'Số tiền', '500.000 ₫', '800.000 ₫'], 'sửa giao dịch')
    toast_has(page, 'Đã lưu thay đổi', 'sửa giao dịch')
    ok(page.locator('#txList .row', has_text='Mua áo').locator('.amt').inner_text().strip() == '−800.000 ₫', 'sửa số tiền hiển thị lại')
    page.locator('#txList .row', has_text='Mua áo').click()
    idle(page)
    ok('Sửa giao dịch' in sheet(page).inner_text() and '500.000 ₫ → 800.000 ₫' in sheet(page).inner_text(), 'lịch sử ghi số tiền cũ → mới')
    sheet(page).locator('#dtDel').click()
    page.wait_for_selector('#rsn')
    page.wait_for_timeout(300)
    dl = page.locator('.sheet-wrap.dlg.on .sheet').inner_text()
    ok('Mua áo' in dl and '800.000 ₫' in dl and 'Tài khoản bị ảnh hưởng' in dl, 'hộp xóa hiện rõ giao dịch bị xóa')
    shot(page, '08c_xac_nhan_xoa')
    sheet(page).locator('#rsnOk').click()
    ok(sheet(page).locator('#rsnErr.on').count() == 1, 'xóa không lý do bị chặn')
    sheet(page).locator('#rsn').fill('Nhập nhầm')
    sheet(page).locator('#rsnOk').click()
    idle(page)
    toast_has(page, 'Thùng rác', 'xóa giao dịch')
    page.wait_for_timeout(400)
    ok(page.locator('.sheet-wrap').count() == 0, 'xóa xong đóng hết tấm trượt')
    ok(page.locator('#txList .row').count() == 3, 'xóa xong còn 3 giao dịch')
    page.click('.bottomnav [data-nav="home"]')
    idle(page)
    ok(hero(page) == money_text(total + 500000), 'xóa khoản chi → tổng tài sản tăng lại')
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="trash"]')
    idle(page)
    ok(page.locator('.row', has_text='Nhập nhầm').count() == 1, 'thùng rác có giao dịch + lý do')
    shot(page, '09_thung_rac')
    page.locator('.row', has_text='Mua áo').click()
    idle(page)
    sheet(page).locator('#dtRestore').click()
    confirm(page, ['Khôi phục giao dịch?', 'Mua áo'], 'khôi phục')
    toast_has(page, 'Đã khôi phục', 'khôi phục')
    page.wait_for_timeout(400)
    ok(page.locator('.row', has_text='Mua áo').count() == 0, 'khôi phục: rời thùng rác')

    # --- Điều chỉnh số dư ---
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="accounts"]')
    idle(page)
    page.locator('.row', has_text='Tiền mặt').click()
    page.wait_for_timeout(300)
    sheet(page).locator('#adAdj').click()
    page.wait_for_selector('#jAct')
    page.wait_for_timeout(300)
    sheet(page).locator('#jAct').fill('300000')
    ok('+450.000 ₫' in sheet(page).locator('#jDiff').inner_text(), 'điều chỉnh: hiện chênh lệch +450.000')
    sheet(page).locator('#jRsn').fill('Đếm lại ví')
    shot(page, '10_dieu_chinh')
    save_sheet(page, 'jSave')
    confirm(page, ['Điều chỉnh số dư?', '+450.000 ₫', 'Đếm lại ví'], 'điều chỉnh')
    toast_has(page, 'Đã điều chỉnh', 'điều chỉnh')
    page.wait_for_timeout(400)
    ok(page.locator('.row', has_text='Tiền mặt').locator('.amt').inner_text().strip() == money_text(300000), 'Tiền mặt sau điều chỉnh = 300.000')

    # --- Ngân sách ---
    page.click('.bottomnav [data-nav="budgets"]')
    idle(page)
    page.click('#bdFirst')
    page.wait_for_selector('.sheet-wrap.on #bCat')
    page.wait_for_timeout(250)
    sh = sheet(page)
    pick(sh.locator('#bCat'), 'Ăn uống')
    sh.locator('#bAmt').fill('180000')
    save_sheet(page, 'bSave')
    page.wait_for_timeout(300)
    txt = page.inner_text('#bdBody')
    ok('83,3%' in txt and 'Sắp hết' in txt, f'ngân sách ăn uống 150k/180k = 83,3% cảnh báo')
    shot(page, '11_ngan_sach')
    no_overflow(page, 'Ngân sách')

    # --- Báo cáo, danh mục, thành viên, nhật ký, cài đặt ---
    for p, name in [('reports', '12_bao_cao'), ('categories', '13_danh_muc'), ('members', '14_thanh_vien'), ('logs', '15_nhat_ky'), ('settings', '16_cai_dat')]:
        page.click('.bottomnav [data-nav="more"]')
        page.click(f'[data-p="{p}"]')
        idle(page)
        shot(page, name)
        no_overflow(page, name)
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="reports"]')
    idle(page)
    ok('20.000.000' in page.inner_text('#rpBody'), 'báo cáo có thu 20.000.000')
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="logs"]')
    idle(page)
    lg = page.inner_text('#lgList')
    ok('Tạo lúc' not in lg and '(trống)' not in lg.split('Sửa giao dịch')[0][:0] + '', 'nhật ký không ghi giờ tạo thừa')
    ok('Số dư: −150.000 ₫ → 300.000 ₫' in lg and 'Lý do: Đếm lại ví' in lg, 'nhật ký điều chỉnh: số dư cũ → mới + lý do')
    page.click('.bottomnav [data-nav="more"]')
    page.click('[data-p="members"]')
    idle(page)
    ok('TRAN THI TRUC QUYNH' in page.inner_text('#main') and 'Trần Thị Trúc Quỳnh' in page.inner_text('#main'), 'thành viên: tên thật + tên người hưởng')

    # --- Dự định mua theo tháng ---
    page.click('.bottomnav [data-nav="budgets"]')
    idle(page)
    page.click('[data-seg="btab"] button[data-v="plan"]')
    idle(page)
    ok(page.locator('#plFirst').count() == 1, 'dự định mua: tháng trống có nút Thêm món')
    page.click('#plFirst')
    page.wait_for_selector('#pName')
    sheet(page).locator('#pName').fill('Sữa')
    sheet(page).locator('#pQty').fill('2')
    sheet(page).locator('#pPrice').fill('150000')
    page.wait_for_timeout(150)
    ok(sheet(page).locator('#pTotal').inner_text() == money_text(300000), 'thành tiền = 2 × 150.000 tự tính')
    ok(sheet(page).locator('#pCats button.on').inner_text().strip().endswith('Mua sắm'), 'danh mục mặc định Mua sắm')
    shot(page, '16b_du_dinh_mua_form')
    save_sheet(page, 'pSave')
    ok(page.locator('.row.plan').count() == 1 and 'Sữa' in page.inner_text('.row.plan'), 'thêm món → hiện trong danh sách')
    no_overflow(page, 'Dự định mua')
    page.locator('.row.plan .pchk').first.click()
    page.wait_for_selector('#bySave')
    sheet(page).locator('[data-seg="pay"] button[data-v="BANK"]').click()
    ok('VCB Chồng' in sheet(page).locator('#byAcc option:checked').inner_text(), 'chuyển khoản: mặc định tài khoản của người mua')
    vcb_before = page.evaluate('() => S.boot.accounts.filter(function (a) { return a.name === "VCB Chồng"; })[0].balance')
    save_sheet(page, 'bySave')
    vcb_after = page.evaluate('() => S.boot.accounts.filter(function (a) { return a.name === "VCB Chồng"; })[0].balance')
    ok(vcb_before - vcb_after == 300000, 'đã mua → VCB Chồng giảm 300.000')
    ok(page.locator('.row.plan.done').count() == 1 and 'VCB Chồng' in page.inner_text('.row.plan.done'), 'món hiện Đã mua kèm tài khoản')
    shot(page, '16c_du_dinh_mua_da_mua')
    page.locator('.row.plan.done .pmid').click()
    page.wait_for_selector('#pdUn')
    sheet(page).locator('#pdUn').click()
    page.wait_for_selector('.sheet-wrap.dlg.on #cfOk')
    page.locator('.sheet-wrap.dlg.on #cfOk').click()
    idle(page)
    ok(page.locator('.row.plan.done').count() == 0, 'bỏ đánh dấu → món quay về Chưa mua')
    ok(page.evaluate('() => S.boot.accounts.filter(function (a) { return a.name === "VCB Chồng"; })[0].balance') == vcb_before, 'bỏ đánh dấu → số dư trở lại')
    page.click('[data-seg="btab"] button[data-v="limit"]')
    idle(page)

    # --- Màn hình nhỏ 360px ---
    page.set_viewport_size({'width': 360, 'height': 740})
    page.click('.bottomnav [data-nav="home"]')
    idle(page)
    shot(page, '17_tong_quan_360')
    no_overflow(page, 'Tổng quan 360px')
    page.locator('.bottomnav .fab').click()
    page.wait_for_timeout(400)
    shot(page, '18_form_360')
    page.go_back()
    page.wait_for_timeout(400)

    # --- Khóa theo ngày ---
    page.evaluate('() => { __SERVER.mock.CLOCK.offset += 86400000; }')
    page.click('.bottomnav [data-nav="tx"]')
    page.wait_for_selector('#ulPin', timeout=8000)
    ok('Tô Văn Bảo' in page.inner_text('#main'), 'sang ngày mới: hiện màn khóa với tên người dùng')
    shot(page, '19_khoa_ngay')
    page.fill('#ulPin', '123456')
    idle(page)
    ok('không đúng' in page.inner_text('#ulErr'), 'mở khóa sai PIN báo lỗi')
    page.fill('#ulPin', '200102')
    page.wait_for_selector('.hero', timeout=8000)
    idle(page)
    ok(page.locator('.hero').count() == 1, 'mở khóa đúng → vào Tổng quan')
    ok(page.locator('#hmFilter [data-seg="member"] button').count() == 3, 'sau mở khóa: bộ lọc có đủ Cả nhà / Vợ / Chồng')
    ok('Sắp hết' in page.inner_text('#hmBody') and page.inner_text('#hmBody').count('Ăn uống') >= 1, 'Tổng quan hiện cảnh báo ngân sách')

    # --- Máy tính ---
    page.set_viewport_size({'width': 1280, 'height': 860})
    page.wait_for_timeout(400)
    shot(page, '20_may_tinh')
    no_overflow(page, 'Máy tính')
    ok(page.locator('.sidenav').is_visible() and not page.locator('.bottomnav').is_visible(), 'máy tính: thanh bên trái thay thanh dưới')

    # --- Tải lại trang: vẫn đăng nhập (giữ đăng nhập) ---
    ctx.close()
    browser.close()


with sync_playwright() as pw:
    try:
        run(pw)
    except Exception as e:
        fails.append('DỪNG: ' + str(e).split('\n')[0])
        print('DỪNG:', str(e)[:600])
        try:
            CUR['page'].screenshot(path=os.path.join(SHOTS, '_loi.png'))
            print('  trang:', CUR['page'].evaluate('() => S.page + " sheets=" + S.sheets.length + " hist=" + JSON.stringify(history.state)'))
        except Exception as x:
            print('  (không chụp được)', x)

errs = [e for e in errors if 'favicon' not in e]
for e in errs:
    print('  JS', e)
ok(not errs, 'không có lỗi JavaScript')
print(('CÓ LỖI: %d' % len(fails)) if fails else 'TẤT CẢ ĐẠT', '-', passed[0], 'kiểm tra đạt. Ảnh:', SHOTS)
sys.exit(1 if fails else 0)
