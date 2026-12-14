import type {
  DetectionStatus,
  Evidence,
  Incident,
  SensorColumn,
  TelemetryRow,
} from "../api/types";
import { formatDateTime, isTelemetryStale } from "./format";

/**
 * Mốc Thấp/Cao của T1 chỉ để chú thích biểu đồ. Mức phát hiện lấy từ backend,
 * nơi xét đủ lịch sử T1/T2/T3; không phân mức từ một số đo tức thời.
 */
export const NGUONG = {
  nhiet_do: { ten: "Nhiệt độ", donVi: "°C", canhBao: 45, nguyHiem: 54 },
  khoi: { ten: "Khói", donVi: "ppm", canhBao: 15, nguyHiem: 200 },
  gas: { ten: "Gas", donVi: "%LEL", canhBao: 3, nguyHiem: 8 },
  nuoc: { ten: "Mực nước", donVi: "cm", canhBao: 0.3, nguyHiem: 2 },
} as const;

export type SensorKey = keyof typeof NGUONG;
const SENSOR_KEYS = Object.keys(NGUONG) as SensorKey[];

export const NGUONG_NHIET = NGUONG.nhiet_do.canhBao;
export const NGUONG_KHOI = NGUONG.khoi.canhBao;

export type SeverityKey =
  | "an_toan"
  | "thap"
  | "trung_binh"
  | "cao"
  | "khan_cap"
  | "khong_du_du_lieu";
export type SeverityTone = "safe" | "watch" | "alert" | "unknown";

export interface SeverityInfo {
  key: SeverityKey;
  label: string;
  shortLabel: string;
  tone: SeverityTone;
  description: string;
  inferred: boolean;
}

type LevelInfo = Omit<SeverityInfo, "inferred">;

const LEVELS: Record<SeverityKey, LevelInfo> = {
  an_toan: {
    key: "an_toan",
    label: "An toàn",
    shortLabel: "An toàn",
    tone: "safe",
    description: "Chưa đủ điều kiện cảnh báo theo cửa sổ T1/T2/T3. Tiếp tục theo dõi.",
  },
  thap: {
    key: "thap",
    label: "Thấp",
    shortLabel: "Thấp",
    tone: "watch",
    description: "Bộ phát hiện ghi nhận mức Thấp theo giá trị hoặc tốc độ tăng trong cửa sổ T3.",
  },
  trung_binh: {
    key: "trung_binh",
    label: "Trung bình",
    shortLabel: "Trung bình",
    tone: "watch",
    description: "Có chỉ số chạm ngưỡng cảnh báo. Hãy theo dõi các số đo tiếp theo.",
  },
  cao: {
    key: "cao",
    label: "Cao",
    shortLabel: "Cao",
    tone: "alert",
    description:
      "Các số đo cho thấy nguy cơ cao. Hãy xem hướng dẫn xử lý.",
  },
  khan_cap: {
    key: "khan_cap",
    label: "Khẩn cấp",
    shortLabel: "Khẩn cấp",
    tone: "alert",
    description:
      "Có chỉ số chạm ngưỡng nguy hiểm. Hãy xem hướng dẫn xử lý ngay.",
  },
  khong_du_du_lieu: {
    key: "khong_du_du_lieu",
    label: "Không đủ dữ liệu",
    shortLabel: "Thiếu dữ liệu",
    tone: "unknown",
    description: "Thiếu số đo nhiệt độ hoặc khói. Không kết luận an toàn hay nguy hiểm.",
  },
};

const RANK: Record<SeverityKey, number> = {
  khong_du_du_lieu: -1,
  an_toan: 0,
  thap: 1,
  trung_binh: 2,
  cao: 3,
  khan_cap: 4,
};

/** Mức cần BQL chú ý ngay (Cao hoặc Khẩn cấp). */
export function isAlertKey(key: SeverityKey): boolean {
  return key === "cao" || key === "khan_cap";
}

const SEVERITY_BY_STATUS: Record<DetectionStatus, LevelInfo> = {
  binh_thuong: LEVELS.an_toan,
  theo_doi: LEVELS.trung_binh,
  canh_bao: {
    ...LEVELS.cao,
    description: "Bộ phát hiện ghi nhận cảnh báo. BQL cần xem bằng chứng trước khi duyệt hành động.",
  },
  thieu_du_lieu: LEVELS.khong_du_du_lieu,
};

const UNKNOWN: LevelInfo = {
  ...LEVELS.khong_du_du_lieu,
  description: "Chưa có bản ghi cảm biến để đánh giá trạng thái.",
};

export function severityFromStatus(
  status?: DetectionStatus | null,
): SeverityInfo {
  if (!status) return { ...UNKNOWN, inferred: true };
  return { ...SEVERITY_BY_STATUS[status], inferred: false };
}

const COT_CAM_BIEN: Record<SensorKey, SensorColumn> = {
  nhiet_do: "nhiet_do_C", khoi: "khoi_ppm", gas: "gas_pct_lel", nuoc: "muc_nuoc_cm",
};
const MUC_THEO_SO: SeverityKey[] = ["an_toan", "thap", "trung_binh", "cao", "khan_cap"];

export function sensorLevel(key: SensorKey, row?: TelemetryRow | null): SeverityKey | null {
  const result = row?.ket_qua_rule;
  const column = COT_CAM_BIEN[key];
  if (!result || result.du_du_lieu_tung_cam_bien?.[column] === false) return null;
  return MUC_THEO_SO[result.muc_tung_cam_bien[column]] ?? null;
}

/** Mức của một cảm biến trong mẫu bằng chứng: mức cao hơn giữa nhãn T1 (giá trị) và T2 (tốc độ tăng). */
export function evidenceSensorLevel(key: SensorKey, evidence: Evidence): SeverityKey | null {
  let level: SeverityKey | null = null;
  for (const suffix of ["threshold", "speed"] as const) {
    const value = evidence[`${key}_${suffix}`];
    const sensor = value == null ? undefined : MUC_THEO_SO[value];
    if (sensor && (level === null || RANK[sensor] > RANK[level])) level = sensor;
  }
  return level;
}

export function sensorDetectionNote(key: SensorKey, row?: TelemetryRow | null): string {
  const result = row?.ket_qua_rule;
  const column = COT_CAM_BIEN[key];
  if (!result) return "Chưa có kết quả phát hiện cho số đo này.";
  if (result.du_du_lieu_tung_cam_bien?.[column] === false) return "Đang tích lũy dữ liệu cho cửa sổ T3.";
  const label = (level: number) => LEVELS[MUC_THEO_SO[level] ?? "khong_du_du_lieu"].shortLabel;
  const muc = `T1: ${label(result.muc_threshold_tung_cam_bien[column])} · T2: ${label(result.muc_speed_tung_cam_bien[column])}`;
  return result.cam_bien_giu_muc?.includes(column) ? `Mất đầu dò, giữ mức cuối · ${muc}` : muc;
}

export function severityFromEvidence(
  evidence?: Evidence | null,
): SeverityInfo {
  if (!evidence) return { ...UNKNOWN, inferred: true };

  let level: SeverityKey = "an_toan";
  let coNhan = false;
  for (const key of SENSOR_KEYS) {
    for (const suffix of ["threshold", "speed"] as const) {
      const value = evidence[`${key}_${suffix}`];
      if (value == null || !MUC_THEO_SO[value]) continue;
      coNhan = true;
      const sensor = MUC_THEO_SO[value];
      if (RANK[sensor] > RANK[level]) level = sensor;
    }
  }
  if (coNhan) return { ...LEVELS[level], inferred: false };
  return evidence.trang_thai ? severityFromStatus(evidence.trang_thai) : { ...UNKNOWN, inferred: true };
}

/** Nhãn từ mức Thấp trở lên của một mẫu bằng chứng: giá trị = T1, tốc độ tăng = T2 (vd "Gas: giá trị Cao"). */
export function evidenceLabels(evidence: Evidence): string[] {
  const labels: string[] = [];
  for (const key of SENSOR_KEYS) {
    const parts: string[] = [];
    for (const [suffix, name] of [["threshold", "giá trị"], ["speed", "tốc độ tăng"]] as const) {
      const value = evidence[`${key}_${suffix}`];
      const level = value == null ? undefined : MUC_THEO_SO[value];
      if (level && level !== "an_toan") parts.push(`${name} ${LEVELS[level].shortLabel}`);
    }
    if (parts.length) labels.push(`${NGUONG[key].ten}: ${parts.join(", ")}`);
  }
  return labels;
}

function strongestEvidence(evidence: Evidence[]): SeverityInfo {
  let strongest: SeverityInfo = { ...UNKNOWN, inferred: true };
  for (const item of evidence) {
    const current = severityFromEvidence(item);
    if (RANK[current.key] > RANK[strongest.key]) strongest = current;
  }
  return strongest;
}

/**
 * Bằng chứng cuối cũ hơn chừng này thì sự cố là sự cố cũ chưa xử lý, không phải cảnh báo vừa phát
 * sinh. Mốc hiển thị 10 phút, bằng giá trị mặc định noi_tiep_dot_canh_bao_toi_da_giay của backend;
 * không quyết định việc gộp sự cố (backend có thể cấu hình khoảng nối tiếp khác).
 */
export const SU_CO_CU_SAU_GIAY = 600;

/** Thời điểm mẫu bằng chứng mới nhất của sự cố (ISO 8601), hoặc null. */
export function lastEvidenceTime(incident: Incident): string | null {
  let last: string | null = null;
  for (const sample of incident.bang_chung ?? []) {
    const time = Date.parse(sample.thoi_gian);
    if (Number.isFinite(time) && (!last || time > Date.parse(last))) last = sample.thoi_gian;
  }
  return last;
}

export function isStaleIncident(incident: Incident, now: number = Date.now()): boolean {
  const last = lastEvidenceTime(incident);
  const time = last ? Date.parse(last) : Number.NaN;
  return !Number.isNaN(time) && now - time > SU_CO_CU_SAU_GIAY * 1000;
}

export function pendingIncidentTiming(incident: Incident): string {
  const last = lastEvidenceTime(incident);
  if (!last) return "Sự cố chưa xử lý · Chưa có thời điểm bằng chứng hợp lệ.";
  const status = isStaleIncident(incident) ? "Sự cố cũ chưa xử lý" : "Sự cố đang chờ xử lý";
  return `${status} · Bằng chứng cuối lúc ${formatDateTime(last)}.`;
}

export function severityFromIncident(
  incident?: Incident | null,
): SeverityInfo {
  if (!incident) return { ...UNKNOWN, inferred: true };

  switch (incident.muc_do) {
    case "thap":
      return { ...LEVELS.thap, inferred: false };

    case "trung_binh":
      return { ...LEVELS.trung_binh, inferred: false };

    case "cao":
      return {
        ...LEVELS.cao,
        description:
          "Bộ phát hiện ghi nhận nguy cơ cao từ các số đo.",
        inferred: false,
      };

    case "khan_cap":
      return {
        ...LEVELS.khan_cap,
        description:
          "Bộ phát hiện ghi nhận nguy cơ khẩn cấp từ các số đo.",
        inferred: false,
      };

    default:
      // Bản ghi cũ chưa có mức từ backend: lấy mẫu nặng nhất trong bằng chứng.
      return strongestEvidence(incident.bang_chung ?? []);
  }
}

export function severityFromTelemetry(
  row?: TelemetryRow | null,
): SeverityInfo {
  const result = row?.ket_qua_rule;
  if (!result) return { ...UNKNOWN, inferred: true, description: "Chưa có kết quả phát hiện cho số đo này." };
  const muc = Number(result.muc_rule);
  return { ...LEVELS[MUC_THEO_SO[muc] ?? "khong_du_du_lieu"], inferred: false };
}

/**
 * Mức của một dòng trang Lịch sử cảm biến: số đo vừa nhận có ket_qua_rule đầy đủ (phân biệt được
 * "Thiếu dữ liệu"); các dòng khác theo muc_canh_bao (nhãn T1/T2/T3 cao nhất, không có nhãn = An toàn).
 * null khi mốc không còn nhãn.
 */
export function severityFromHistoryRow(row: TelemetryRow): SeverityInfo | null {
  if (row.ket_qua_rule) return severityFromTelemetry(row);
  const key = row.muc_canh_bao == null ? undefined : MUC_THEO_SO[row.muc_canh_bao];
  if (!key) return null;
  return {
    ...LEVELS[key],
    inferred: false,
    description: key === "an_toan"
      ? "Không có nhãn T1/T2/T3 nào từ mức Thấp trở lên."
      : `Nhãn T1/T2/T3 cao nhất: ${LEVELS[key].label}.`,
  };
}

/** Trạng thái hiện tại lấy từ nhãn mới; sự cố chờ xử lý là dữ liệu riêng, không khóa mức căn hộ. */
export function severityForApartment(
  incident?: Incident | null, reading?: TelemetryRow | null,
): SeverityInfo & { updatedAt: string | null; fromIncident: boolean } {
  const current = isTelemetryStale(reading?.thoi_gian) ? null : reading;
  const severity = severityFromTelemetry(current);
  const evidenceAt = incident ? lastEvidenceTime(incident) : null;
  if (current && severity.key !== "khong_du_du_lieu"
    && (!evidenceAt || Date.parse(current.thoi_gian) >= Date.parse(evidenceAt))) {
    return { ...severity, updatedAt: current.thoi_gian, fromIncident: false };
  }
  const previous = reading && !current ? severityFromTelemetry(reading) : null;
  const incidentSeverity = incident ? severityFromIncident(incident) : null;
  const rank: Record<SeverityKey, number> = { khong_du_du_lieu: -1, an_toan: 0, thap: 1, trung_binh: 2, cao: 3, khan_cap: 4 };
  if (previous && rank[previous.key] > 0 && (!incidentSeverity || rank[previous.key] > rank[incidentSeverity.key])) {
    return { ...previous, updatedAt: reading!.thoi_gian, fromIncident: false };
  }
  return incidentSeverity
    ? { ...incidentSeverity, updatedAt: evidenceAt, fromIncident: true }
    : { ...severity, updatedAt: current?.thoi_gian ?? null, fromIncident: false };
}
