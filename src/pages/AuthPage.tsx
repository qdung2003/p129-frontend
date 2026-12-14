import { useState, type FormEvent } from "react";
import { signInByUsername } from "../api/auth";
import { ShieldIcon } from "../components/icons";
import { AppLink } from "../router";

const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: "Tên đăng nhập hoặc mật khẩu không đúng.",
  email_not_confirmed: "Hãy xác nhận địa chỉ email trước khi đăng nhập.",
  weak_password: "Mật khẩu chưa đáp ứng yêu cầu của Supabase.",
  over_email_send_rate_limit: "Đã gửi quá nhiều email. Hãy thử lại sau.",
  over_request_rate_limit: "Đã gửi quá nhiều yêu cầu. Hãy thử lại sau.",
  signup_disabled: "Đăng ký hiện chưa được bật.",
  username_auth_unavailable: "Dịch vụ đăng nhập bằng tên tài khoản chưa sẵn sàng. Hãy thử lại sau.",
  username_auth_missing_config: import.meta.env.DEV
    ? "FastAPI thiếu cấu hình Supabase. Kiểm tra SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong tệp .env của backend."
    : "Dịch vụ tài khoản chưa được cấu hình. Vui lòng liên hệ quản trị viên.",
  username_auth_migration_missing: import.meta.env.DEV
    ? "Supabase chưa có hàm tra cứu tên đăng nhập. Chạy backend/src/sql/function_cron.sql trong Supabase SQL Editor."
    : "Dữ liệu đăng nhập chưa được thiết lập. Vui lòng liên hệ quản trị viên.",
  username_auth_permission_denied: import.meta.env.DEV
    ? "Supabase từ chối quyền tra cứu. Kiểm tra khóa service role của backend và quyền thực thi trong backend/src/sql/function_cron.sql."
    : "Dịch vụ tài khoản chưa có quyền truy cập. Vui lòng liên hệ quản trị viên.",
};

export function AuthPage({ signup }: { signup: boolean }) {
  const [pending, setPending] = useState(false);
  const [submittedEmail] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    return query.has("error") || fragment.has("error")
      ? "Liên kết xác nhận email không hợp lệ hoặc đã hết hạn."
      : "";
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setError("");
    const fields = new FormData(event.currentTarget);
    const username = String(fields.get("username") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    const name = String(fields.get("name") ?? "").trim();

    if (signup && !name) {
      setError("Nhập họ và tên của bạn.");
      return;
    }
    if (signup && !/^[a-z0-9][a-z0-9_.-]{2,31}$/i.test(username)) {
      setError("Tên đăng nhập cần 3–32 ký tự. Dùng chữ, số, dấu chấm, gạch dưới hoặc gạch nối.");
      return;
    }
    if (signup && password !== fields.get("confirm")) {
      setError("Mật khẩu nhập lại chưa khớp.");
      return;
    }

    setPending(true);
    try {
      if (!signup) {
        const failure = await signInByUsername(username, password);
        if (failure) setError(AUTH_ERRORS[failure] ?? "Chưa thể xác thực. Vui lòng thử lại.");
        return;
      }
      setError("Đăng ký đã tắt. Hãy dùng tài khoản có sẵn trong hệ thống.");
    } catch {
      setError("Không kết nối được dịch vụ tài khoản. Vui lòng thử lại.");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="brand auth-brand">
          <span className="brand__mark"><ShieldIcon size={23} /></span>
          <span className="brand__text"><strong>SentinelIoT</strong><small>Giám sát an toàn căn hộ</small></span>
        </div>
        {submittedEmail ? (
          <>
            <h1>Xác nhận email</h1>
            <p className="auth-intro" role="status">Nếu đăng ký thành công, Supabase sẽ gửi liên kết xác nhận tới <strong>{submittedEmail}</strong>.</p>
            <AppLink className="btn btn--primary btn--block" href="/login">Về đăng nhập</AppLink>
          </>
        ) : (
          <>
            <h1>{signup ? "Tạo tài khoản" : "Đăng nhập"}</h1>
            <form className="auth-form" onSubmit={submit}>
              {signup ? <label className="field"><span>Họ và tên</span>
                <input name="name" autoComplete="name" maxLength={80} required />
              </label> : null}
              <label className="field"><span>Tên đăng nhập</span>
                <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                  maxLength={signup ? 32 : 80} required />
              </label>
              {signup ? <label className="field"><span>Email xác nhận</span>
                <input name="email" type="email" autoComplete="email" required />
              </label> : null}
              <label className="field"><span>Mật khẩu</span>
                <input name="password" type={showPassword ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  minLength={signup ? 8 : undefined} required />
              </label>
              {signup ? <label className="field"><span>Nhập lại mật khẩu</span>
                <input name="confirm" type={showPassword ? "text" : "password"} autoComplete="new-password" required />
              </label> : null}
              <label className="auth-show-password">
                <input type="checkbox" checked={showPassword} onChange={(event) => setShowPassword(event.target.checked)} />
                Hiện mật khẩu
              </label>
              {error ? (
                <p className="auth-error" role="alert">{error}</p>
              ) : null}
              <button className="btn btn--primary btn--block" type="submit" disabled={pending}>
                {pending ? "Đang xử lý…" : signup ? "Đăng ký" : "Đăng nhập"}
              </button>
            </form>
            {signup ? <p className="auth-switch">Đăng ký hiện đã tắt. <AppLink href="/login">Đăng nhập</AppLink></p> : null}
          </>
        )}
      </div>
    </main>
  );
}
