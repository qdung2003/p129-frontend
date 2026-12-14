# SentinelIoT Frontend

Dashboard cho 2 vai trò Cư dân / BQL. Số đo cảm biến, sự cố chờ duyệt và quyết định HITL đều đi qua backend FastAPI. UI không hard-code số liệu cảm biến, không tự tạo cảnh báo và không giả lập kết quả duyệt.

## Nguồn dữ liệu

- Số đo: `GET /telemetry/moi_nhat?can_ho=<mã>&limit=<n>` và `GET /telemetry/can_ho` (số đo mới nhất mỗi vị trí). Backend trả số đo MQTT vừa nhận trong RAM; RAM trống (vd. backend vừa khởi động) thì đọc bảng `sensor_data_second` trên Supabase — bảng này chỉ được ghi theo lô 20 phút nên có thể trễ 20–40 phút.
- Frontend không đọc Supabase trực tiếp: bảng số đo bật RLS, không có policy cho `anon`.
- Mã vị trí: `0` = hành lang chung, `1`–`4` = căn hộ; mặc định căn hộ `1`. Tìm theo mã (ví dụ `2` hoặc `0`) ngay trên dashboard.
- HITL: `GET /su_co?trang_thai=cho_phe_duyet`, `POST /su_co/{id}/dong_y`, `POST /su_co/{id}/tu_choi`

## Chạy toàn bộ local

Từ gốc repo trên Windows, chạy `run --local`. Launcher khởi động frontend, backend và
Supabase local (PostgreSQL + Auth trên Docker), không dùng Render/Supabase cloud và không
đọc `.env` cloud. Cần Docker Desktop đang chạy, Node 20+ và `.venv` đã cài dependencies.
Xem [hướng dẫn chạy local](../README.md#6-chạy-frontend-backend-và-database-local).
Tài khoản demo: `bql`, `cudan1`–`cudan4`; mật khẩu `SentinelLocal123!` (chỉ local).

## Cấu hình

```powershell
Set-Location frontend
Copy-Item .env.example .env
```

```dotenv
VITE_DEFAULT_APARTMENT=1
VITE_API_URL=/api/v1
API_PROXY_TARGET=http://127.0.0.1:8000
```

| Biến | Ý nghĩa |
| --- | --- |
| `VITE_API_URL` | Đường dẫn API gồm `/api/v1`. Mặc định `/api/v1` dùng proxy/rewrite cùng origin. |
| `API_PROXY_TARGET` | Backend đích của proxy Vite khi chạy `npm run dev`, không gồm `/api/v1`. Chỉ dùng phía Vite. |
| `VITE_DEFAULT_APARTMENT` | Vị trí mặc định: `0` = hành lang chung, `1`–`4` = căn hộ. |

Cấu hình mẫu dùng backend local. Để dùng backend Render thay thế, đặt `API_PROXY_TARGET=https://p-129-backend.onrender.com`; giữ `VITE_API_URL=/api/v1`. `run --local` luôn ghi đè về backend local.

Khi deploy lên Vercel, `/api/v1` được chuyển tiếp theo `frontend/vercel.json`; `API_PROXY_TARGET` chỉ tác động tới dev server. Nếu hosting khác không có proxy/rewrite, đặt `VITE_API_URL=https://p-129-backend.onrender.com/api/v1` và cho phép origin frontend trong CORS của backend. `npm run preview` cũng cần URL API đầy đủ hoặc reverse proxy riêng.

Sau khi đổi `.env`, khởi động lại dev server. Các biến `VITE_*` được nhúng lúc build nên khi deploy phải build lại. Chỉ ghi cấu hình công khai vào các biến này; khóa backend nằm trong `backend/.env`, theo `backend/.env.example`.

Không đặt key Supabase nào (`service_role` hay anon) trong biến `VITE_*`. Các biến cũ `VITE_TELEMETRY_SOURCE`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_TABLE` không còn dùng; `VITE_SUPABASE_APARTMENT` vẫn được đọc nếu chưa đặt `VITE_DEFAULT_APARTMENT`.

## Chạy frontend

```powershell
npm.cmd install
npm.cmd run dev
```

Mở `http://localhost:5173`.

### Tài khoản

- Vào `/login` để đăng nhập bằng tên đăng nhập và mật khẩu. Trang `/sign-up` đang tắt đăng ký; dùng tài khoản có sẵn. Backend tra email theo tên, để Supabase Auth kiểm mật khẩu, rồi cấp phiên 24 giờ.
- Chạy [create_table.sql](../backend/src/sql/create_table.sql) → [alter_table.sql](../backend/src/sql/alter_table.sql) → [function_cron.sql](../backend/src/sql/function_cron.sql) trong Supabase SQL Editor (gồm bảng `public.users` và hàm tra cứu tên đăng nhập). Cấu hình `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` ở backend.
- Thêm `http://localhost:5173/login`, `http://127.0.0.1:5173/login` và URL `/login` của frontend khi triển khai vào danh sách Redirect URLs trong Supabase Auth.
- Tạo tài khoản trong Authentication → Users, rồi quản trị viên ghi UUID của tài khoản vào `public.users.auth_user_id` của hồ sơ tương ứng. Trình duyệt không sửa được liên kết này.
- Hồ sơ được liên kết cung cấp `username`, `role` và `apartment`. Vai trò `admin` mở giao diện BQL; `user` là cư dân và phải có `apartment`. Tài khoản chưa liên kết hoặc hồ sơ không hợp lệ không đăng nhập được.

## Chạy backend

Dashboard cần backend cho cả số đo lẫn sự cố chờ duyệt và duyệt/từ chối:

```powershell
Copy-Item .env.example .env
pip install -r requirements.txt
uvicorn src.main:app --reload --port 8000
```

Backend development tự dùng `data/incidents.sqlite3` khi chưa cấu hình khóa Supabase. Cảnh báo và quyết định được lưu cục bộ. Để dùng kho sự cố chung, điền cấu hình Supabase vào `.env` ở thư mục gốc repo:

```dotenv
SUPABASE_URL=https://vjmkdeskbmeqbxrnjirk.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
```

Kiểm tra nhanh:

- `GET http://localhost:8000/health`
- `GET http://localhost:8000/api/v1/su_co?trang_thai=cho_phe_duyet`
- `GET http://localhost:8000/api/v1/telemetry/moi_nhat?can_ho=2`
- `GET http://localhost:8000/api/v1/telemetry/can_ho?toa=A`
- `GET http://localhost:8000/api/v1/su_co/lich_su`

## Giao diện đã hoàn thiện

- Dashboard tự tải số đo và cảnh báo chờ duyệt mỗi 3 giây. Điều khiển cảm biến hỗ trợ Tạm dừng, Tiếp tục và Phát lại số đo. Chế độ phát lại chiếu từng bản ghi lịch sử cách nhau 3 giây, với nút bước thủ công.
- Xu hướng 24 mẫu gần nhất cho nhiệt độ, khói, gas và mức nước.
- Trạng thái căn hộ ưu tiên `ket_qua_rule.muc_rule` của số đo mới (≤ 30 giây, không cũ hơn bằng chứng cuối sự cố); không tự phân mức từ ngưỡng demo `40 °C` / `20 ppm`. Sự cố chờ duyệt vẫn giữ mức và danh sách xử lý riêng, không ghi đè trạng thái số đo mới; thiếu kết quả rule hoặc số đo cũ thì giữ cảnh báo sự cố.
- **Lịch sử BQL** tại `/lich-su/su-co` đọc sự cố và quyết định đã lưu, lọc theo căn hộ, trạng thái và ngày quyết định (giờ Việt Nam) qua API. Chi tiết chứa bằng chứng, phân tích, người xử lý và kết quả thực thi.
- **Lịch sử cảm biến** tại `/lich-su/cam-bien` (chỉ BQL) đọc `GET /telemetry/lich_su` theo khoảng thời gian:
  - 1 giờ: từng số đo;
  - 24 giờ: mỗi phút;
  - 7 ngày: mỗi 10 phút.

  Ở 24 giờ và 7 ngày, mỗi dòng là giá trị cao nhất trong mốc. `muc_canh_bao` lịch sử hiện lấy max 8 nhãn thô T1/T2 sau khi xét T3; dòng gộp lấy max trong mốc. Mức này **có thể khác `muc_rule` realtime**, vì realtime dùng `s = T1 + T2/2` rồi gộp cháy/gas/nước; lịch sử không tái tạo mức giữ của đầu dò lỗi. Mốc cũ hơn 00:00 hôm qua không còn nhãn nên hiện "—". Bảng hiện 300 dòng mới nhất, còn Xuất CSV lấy đủ, kể cả cột mức. Chi tiết: [logic cảm biến](../docs/detection_architecture.md#31-ba-đại-lượng-t1-t2-t3).
- Chi tiết sự cố hiển thị bằng chứng gốc, nhận định, nguồn phân tích và giới hạn.
- BQL duyệt/từ chối qua API thật. Khi từ chối, nhập lý do để lưu và đối chiếu trong lịch sử.
- Xử lý lỗi mạng và `401/403/404/409/422/500/502/503` của backend.

## Giới hạn còn lại

- Số đo realtime dùng `ket_qua_rule.muc_rule`; sự cố dùng `muc_do` backend trả về. Chỉ bản ghi sự cố cũ thiếu `muc_do` mới lấy mức từ bằng chứng; không dùng cách suy ngưỡng demo thay cho kết quả T1/T2/T3 hiện hành.
- Kho sự cố Supabase cần chạy `backend/src/sql/create_table.sql` → `alter_table.sql` → `function_cron.sql`, và khóa phía backend. Xem [cấu hình Supabase](../docs/supabase.md).
- Nhiệt, khói, gas và nước đều được bộ phát hiện T1/T2/T3 xét; không suy mức từ giá trị tức thời trên UI. Các dòng lịch sử chỉ có `muc_canh_bao` vẫn dùng max nhãn thô, khác phép gộp realtime; dòng có `ket_qua_rule` đầy đủ thì UI ưu tiên kết quả đó.
- Supabase Auth xác thực phiên và phân quyền giao diện theo hồ sơ. Các tuyến FastAPI hiện chưa có lớp RBAC tương ứng.

## Kiểm tra

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd run preview
```
