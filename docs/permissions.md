# Phân quyền

Ba vai trò: **Super admin**, **Partner admin**, **Nhân viên**.

Quyền nằm ở `src/lib/auth/roles.ts`. Menu, trang, API và server action phải gọi các hàm đó. Test khóa từng ô ở `src/lib/auth/roles.test.ts`.

Super admin bỏ qua danh sách fanpage. Partner admin dùng fanpage được gán cho chính mình. Nhân viên dùng fanpage của partner. Danh sách grant rỗng nghĩa là không thấy lead, báo cáo hay ads nào.

## Menu

| Hạng mục | Super admin | Partner admin | Nhân viên |
| --- | --- | --- | --- |
| Lead | Có | Có | Có |
| Báo cáo | Có | Có | Không, chuyển về Lead. API trả 403 |
| Marketing | Có | Không, chuyển về Lead | Không, chuyển về Lead |
| Dự án (`/projects`) | Có. `canViewProjects` | Có. Project trong `project_members` | Không, chuyển về Lead |
| Tài khoản | Có | Có. Chỉ nhân viên của mình | Không, chuyển về Lead |
| Cài đặt và đồng bộ Facebook | Có | Không | Không |
| Tự động đồng bộ dữ liệu Facebook (`/api/cron/facebook-sync`, `canSyncFacebook`) | Có (hoặc `CRON_SECRET`) | Không, API trả 403 | Không, API trả 403 |
| Quét vét lịch sử hộp thư tin nhắn cũ trên Fanpage theo đợt (`backfillFacebookMessagesBatchAction`, `canBackfillFacebookMessages`) | Có | Không | Không |
| Đăng ký Fanpage nhận Facebook Messenger Webhook (`subscribeFacebookWebhookAction`, `canManageFacebookWebhook`; cổng `/api/webhooks/facebook` xác thực `FACEBOOK_WEBHOOK_VERIFY_TOKEN` & `X-Hub-Signature-256`) | Có | Không | Không |
| Cron bắn nhắc lịch hẹn & bản tin Push hàng ngày (`/api/cron/push-reminders`, `canTriggerPushCron`) | Có (hoặc `CRON_SECRET`) | Không, API trả 403 | Không, API trả 403 |
| Bật / tắt nhận PWA Push Notification trên thiết bị (`/api/push/subscription`, `canUsePushNotifications`) | Có | Có | Có |
| Danh mục / field phụ trên **Cài đặt** | Có. `canManageCatalogs` / `canManageAttrFields` | Không | Không |
| Danh mục / field phụ trên **Dự án → chi tiết** | Có | Có trên project là thành viên. `canManageCatalogsInProject` | Không |
| Tạo nhanh field phụ từ file dữ liệu mẫu bằng AI (`canSuggestAttrFieldsFromSample`) | Có | Có trên project là thành viên | Không |
| Quản lý project (tạo, thêm fanpage từ danh sách Facebook cấp quyền, bật tắt, gỡ, kiểm tra, gán partner, ads) | Có. `canManageProjects` | Không (xem danh sách read-only) | Không |
| Đổi project đang xem (switcher header) | Có. Cookie `semtop_project_id` | Có. Membership ≥ 1 (hiện cả khi 1 project) | Có khi > 1 membership (kế thừa partner) |
| Đổi mật khẩu khi đã đăng nhập | Có | Có | Có |

## Dữ liệu

| Hạng mục | Super admin | Partner admin | Nhân viên |
| --- | --- | --- | --- |
| Xem lead | Mọi fanpage | Fanpage được gán + lead thủ công trong project | Fanpage của partner + lead thủ công trong project |
| Không có grant | Vẫn thấy hết | Chỉ thấy lead thủ công trong project đang xem | Chỉ thấy lead thủ công trong project đang xem |
| Tạo lead thủ công / Import lead (`canCreateLead`, `canImportLeads`) | Có. Mặc định chưa giao (`resolveManualLeadAssignee`) | Có. Mặc định chưa giao (`resolveManualLeadAssignee`) | Có. Tự động gán phụ trách là chính tài khoản đó (`resolveManualLeadAssignee`) |
| Sửa lead, ghi chú, nhật ký | Mọi lead đang xem | Mọi lead đang xem | Chỉ lead được giao cho mình |
| Sửa tên & số điện thoại lead (`canEditLeadProfile`) | Chỉ lead nguồn `MANUAL` (thủ công / import) | Chỉ lead nguồn `MANUAL` (thủ công / import) | Chỉ lead nguồn `MANUAL` được giao cho mình |
| Bình luận lead (thêm, trả lời) | Mọi lead đang xem | Mọi lead đang xem | Chỉ lead được giao cho mình |
| Lead chưa giao | Sửa được | Sửa được | Chỉ xem |
| Bộ lọc fanpage trên Lead và Báo cáo | Mọi fanpage đang bật | Fanpage được gán | Fanpage của partner |
| Số liệu báo cáo | Mọi fanpage | Cùng phạm vi lead | Không vào màn |
| Ads và chiến dịch marketing | Mọi dòng thuộc fanpage của **project đang xem** (switcher). Không gắn page → ẩn khi đã chọn project | Không vào màn | Không vào màn |
| Liên kết sang màn Marketing & Meta Ads Manager từ chi tiết Lead (`canOpenMarketingLinks`) | Có (`facebookAdAccountId` + link `/marketing` & Ads Manager) | Không (chỉ xem tên chiến dịch/QC và mở bài post Facebook công khai nếu có) | Không (chỉ xem tên chiến dịch/QC và mở bài post Facebook công khai nếu có) |
| Lịch sử đa điểm chạm Chiến dịch & lọc Lead theo Chiến dịch / TKQC (`lead_touchpoints`, `canFilterByAdAccount`) | Xem mọi đợt Chiến dịch + mã TKQC (`act_...`) & lọc theo cả Chiến dịch lẫn TKQC | Xem lịch sử Chiến dịch/Bài QC & lọc theo Chiến dịch trong fanpage được gán (ẩn mã TKQC) | Xem lịch sử Chiến dịch/Bài QC & lọc theo Chiến dịch trong fanpage của partner (ẩn mã TKQC) |
| Sinh tệp khách hàng (Audience), Tệp tương tự (Lookalike 1%–10%), Chân dung đã lưu (Saved Audience) & Phân tích nhân khẩu học Fanpage (`canManageAudiences`) | Có | Không | Không |
| Giao / đổi người phụ trách lead (`canAssignLead`) | Có | Có | Không |
| Người được giao lead | Mọi nhân viên đang hoạt động | Nhân viên cùng partner | Nhân viên cùng partner |
| Nội dung PWA Push Notification (Lead mới FB, giao lead, `@mention`, nhắc lịch gọi `callbackAt`, bản tin hàng ngày — `canReceiveNewFacebookLeadPush`, `canReceiveLeadPush`) | Mọi fanpage & mọi lead | Fanpage được gán + lead thủ công thuộc project thành viên | Chỉ lead được giao cho chính mình (trong phạm vi fanpage/project của partner) |

## Tài khoản

| Hạng mục | Super admin | Partner admin | Nhân viên |
| --- | --- | --- | --- |
| Tạo partner admin | Có. Bắt buộc chọn ít nhất 1 project (`projectIds`), gán fanpage và cờ AI | Không | Không |
| Tạo nhân viên | Có. Bắt buộc chọn partner và dự án phụ trách (`projectIds` thuộc partner). Không grant riêng | Có. Gắn vào mình và chọn dự án phụ trách (`projectIds` thuộc partner). Tắt AI. Không grant riêng | Không |
| Tạo super admin từ màn Tài khoản | Không | Không | Không |
| Sửa tài khoản | Mọi tài khoản | Chỉ nhân viên của mình. Không đổi role, AI, grant | Không |
| Gửi email đặt mật khẩu | Mọi tài khoản có email | Chỉ nhân viên của mình | Không |
| Tự vô hiệu hóa hoặc tự hạ quyền | Không | Không | Không |
| Super admin đang hoạt động cuối cùng | Không được tắt hoặc hạ | — | — |

## Trợ lý AI

| Hạng mục | Super admin | Partner admin | Nhân viên |
| --- | --- | --- | --- |
| Mở trợ lý và gọi `/api/ai/chat`, `/api/ai/mentions`, `/api/ai/lead-copilot` | Luôn bật | Chỉ khi super admin bật cờ AI | Không. API trả 403 |
| Số liệu AI đọc | Mọi fanpage | Fanpage được gán. Hết grant thì không có số | Không gọi được |
| Số liệu Marketing / Ads & gợi ý `@campaign`, `@ad` trong AI (`canViewMarketing`) | Có | Không (chỉ đọc số liệu Lead CRM) | Không |

Lead CRM và số lead trên ads là hai tập khác nhau. Câu trả lời AI phải giữ đúng phạm vi fanpage của người hỏi.

## Ngoài bảng

- Chưa cấu hình Supabase Auth thì app chạy demo với quyền super admin.
- Email nằm trong `ADMIN_EMAILS` được nâng super admin ở lần đăng nhập.
- Đăng ký công khai tạo nhân viên chưa có partner, nên không thấy lead cho đến khi được gán.
- Tài khoản bị tắt thì bị đăng xuất.

## Tính năng mới

Một tính năng chưa xong nếu mới hiện trên UI mà chưa gắn quyền. Làm đủ các bước sau:

1. Thêm hoặc dùng lại một hàm trong `src/lib/auth/roles.ts`. Không so sánh `role` rải trong component.
2. Chặn ở server: page, route handler, server action. Ẩn menu chỉ là lớp hiển thị.
3. Dữ liệu lead, báo cáo, marketing và AI đi qua `dataScope` / `isPageVisible`. Không nhận danh sách fanpage từ client.
4. Thêm một dòng vào bảng trong file này.
5. Thêm một case vào `src/lib/auth/roles.test.ts` cho đúng dòng đó.
