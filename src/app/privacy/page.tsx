import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Chính sách quyền riêng tư & Xóa dữ liệu — SEMTOP Marketing CRM",
  description:
    "Chính sách bảo mật, quyền riêng tư và hướng dẫn yêu cầu xóa dữ liệu người dùng của hệ thống SEMTOP Marketing CRM.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10 text-sm leading-relaxed text-slate-700 sm:px-6">
      <header className="space-y-2 border-b border-slate-200 pb-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          SEMTOP Marketing CRM
        </p>
        <h1 className="text-2xl font-bold text-slate-900">
          Chính sách quyền riêng tư &amp; Bảo vệ dữ liệu (Privacy Policy)
        </h1>
        <p className="text-xs text-slate-500">Cập nhật lần cuối: 01/12/2026</p>
      </header>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-slate-900">
          1. Mục đích thu thập và xử lý thông tin
        </h2>
        <p>
          <strong>SEMTOP Marketing CRM</strong> là hệ thống quản trị quan hệ khách hàng nội bộ giúp
          doanh nghiệp tiếp nhận, phân bổ và phản hồi yêu cầu tư vấn của khách hàng từ các kênh
          chính thức của doanh nghiệp trên nền tảng Meta (Facebook Lead Ads, Facebook Messenger và
          bình luận trên Trang Facebook doanh nghiệp).
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-slate-900">2. Phạm vi dữ liệu thu thập</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Thông tin liên hệ do khách hàng chủ động cung cấp qua biểu mẫu đăng ký hoặc tin nhắn tư
            vấn (họ tên, số điện thoại, email, sản phẩm/dịch vụ quan tâm).
          </li>
          <li>
            Định danh hội thoại trên Trang doanh nghiệp (Page-Scoped User ID — PSID), nội dung tin
            nhắn yêu cầu tư vấn và mã bài quảng cáo liên kết (nếu khách hàng tương tác từ quảng cáo
            của doanh nghiệp).
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-slate-900">
          3. Cam kết bảo mật và chia sẻ dữ liệu
        </h2>
        <p>
          Dữ liệu chỉ được lưu trữ trên cơ sở dữ liệu bảo mật của hệ thống và chỉ cấp quyền truy cập
          cho nhân sự phụ trách tư vấn của đúng dự án/Trang Facebook tương ứng. Chúng tôi tuyệt đối
          không bán, trao đổi hoặc chia sẻ dữ liệu cá nhân của khách hàng cho bên thứ ba trái phép.
        </p>
      </section>

      <section id="data-deletion" className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <h2 className="text-base font-semibold text-slate-900">
          4. Hướng dẫn yêu cầu xóa dữ liệu người dùng (User Data Deletion Instructions)
        </h2>
        <p>
          Người dùng có toàn quyền yêu cầu kiểm tra, chỉnh sửa hoặc xóa toàn bộ dữ liệu liên hệ và
          lịch sử tương tác của mình khỏi hệ thống SEMTOP Marketing CRM bất kỳ lúc nào bằng một
          trong hai cách sau:
        </p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            Nhắn tin trực tiếp vào Fanpage Facebook nơi bạn đã gửi thông tin với nội dung:{" "}
            <em>&ldquo;Yêu cầu xóa dữ liệu cá nhân&rdquo;</em> kèm số điện thoại đã đăng ký.
          </li>
          <li>
            Liên hệ quản trị viên hệ thống qua tên miền chính thức{" "}
            <strong>crm.semtop.vn</strong> để yêu cầu xóa vĩnh viễn hồ sơ liên hệ trong vòng tối đa
            72 giờ làm việc.
          </li>
        </ol>
      </section>
    </main>
  );
}
