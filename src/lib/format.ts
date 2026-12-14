import type { AnalysisSource, Decision, DetectionStatus } from "../api/types";

const TIME_ZONE = "Asia/Ho_Chi_Minh";

const dateTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const timeFormatter = new Intl.DateTimeFormat("vi-VN", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const numberFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 1,
});

const temperatureFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 2,
});

function toDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Mã vị trí hành lang chung (topic building/0/sensors); cư dân mọi căn đều nhận cảnh báo ở đây. */
export const HALLWAY_POSITION = "0";

/** Mọi vị trí có cảm biến: hành lang chung rồi căn hộ 1-4 (khớp backend sensor_data_second). */
export const ALL_POSITIONS = [HALLWAY_POSITION, "1", "2", "3", "4"];

/** Tên vị trí cho người đọc: "0" là hành lang chung của 4 căn, "1"-"4" là căn hộ. */
export function positionName(code: string): string {
  return code === HALLWAY_POSITION ? "Hành lang chung" : `Căn hộ ${code}`;
}

export function formatDateTime(value?: string | null): string {
  const date = toDate(value);
  return date ? dateTimeFormatter.format(date) : "—";
}

export function formatTime(value?: string | null): string {
  const date = toDate(value);
  return date ? timeFormatter.format(date) : "—";
}

export function formatNumber(value?: number | null, precision: 1 | 2 = 1): string {
  const formatter = precision === 2 ? temperatureFormatter : numberFormatter;
  return value == null || Number.isNaN(value) ? "—" : formatter.format(value);
}

export function formatRelative(date: Date | null): string {
  if (!date) return "chưa có";
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 5) return "vừa xong";
  if (seconds < 60) return `${seconds} giây trước`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

export function formatSource(source?: AnalysisSource | null): string {
  switch (source) {
    case "llm":
      return "Đã phân tích bằng mô hình ngôn ngữ";
    case "local_du_phong":
      return "Phân tích dự phòng";
    case "local":
      return "Phân tích theo quy tắc";
    default:
      return "Chưa xác định";
  }
}

// Tên lệnh theo action_policy.ACTIONS của backend; "khu" là một căn hộ.
const ACTION_LABELS: Record<string, string> = {
  kich_chuong_khu: "Kích chuông báo động căn hộ",
  kich_chuong_toan_khu_mo_phong: "Kích chuông toàn khu (mô phỏng)",
  dong_van_gas_khu: "Đóng van gas căn hộ",
  dong_van_nuoc_khu: "Đóng van nước căn hộ",
  ngat_dien_khu: "Ngắt điện căn hộ",
  kich_quat_thong_gio_khu: "Bật quạt thông gió căn hộ",
};

export function formatAction(name: string): string {
  return ACTION_LABELS[name] ?? name;
}

/** Danh sách lệnh chờ duyệt trên một dòng (thẻ, bảng lịch sử). */
export function formatProposals(actions?: { ten_hanh_dong: string }[] | null): string {
  if (!actions?.length) return "Không còn lệnh chờ duyệt";
  return actions.map((action) => formatAction(action.ten_hanh_dong)).join(", ");
}

const INCIDENT_TYPES: Record<string, string> = { fire: "Cháy", gas: "Rò gas", flood: "Ngập nước" };

export function formatIncidentTypes(types?: string[] | null): string {
  if (!types?.length) return "Chưa xác định";
  return types.map((type) => INCIDENT_TYPES[type] ?? type).join(", ");
}

export function formatDecision(decision?: Decision | null): string {
  if (decision === "approve") return "Đã duyệt";
  if (decision === "reject") return "Đã từ chối";
  return "Chưa có quyết định";
}

export function detectionStatusLabel(status?: DetectionStatus | null): string {
  switch (status) {
    case "binh_thuong":
      return "Bình thường";
    case "theo_doi":
      return "Theo dõi";
    case "canh_bao":
      return "Cảnh báo";
    case "thieu_du_lieu":
      return "Thiếu dữ liệu";
    default:
      return "—";
  }
}

export function deadlineStatus(deadlineAt?: string | null, markedOverdue = false, now = Date.now()): string | null {
  const deadline = deadlineAt ? Date.parse(deadlineAt) : NaN;
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  if (markedOverdue || (Number.isFinite(deadline) && remaining === 0)) return "Đã quá hạn duyệt · Vẫn chờ BQL quyết định";
  return Number.isFinite(deadline) ? `Còn ${Math.floor(remaining / 60)} phút ${remaining % 60} giây để duyệt` : null;
}

export function isTelemetryStale(
  measuredAt?: string | null,
  now = Date.now(),
): boolean {
  const date = toDate(measuredAt);
  // Không đọc được thời điểm đo thì không thể coi số đo là còn mới.
  if (!date) return true;
  return now - date.getTime() > 30_000;
}
