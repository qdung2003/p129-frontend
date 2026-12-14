import type {
  Analysis,
  Evidence,
  HandledAction,
  IncidentAdvice,
  Incident,
  ProposedAction,
} from "../api/types";
import {
  formatAction,
  deadlineStatus,
  formatDateTime,
  formatIncidentTypes,
  formatNumber,
  formatSource,
} from "../lib/format";
import { evidenceLabels, type SeverityInfo } from "../lib/severity";
import { useNow } from "../hooks/useNow";
import { AlertTriangleIcon, InfoIcon, ShieldIcon } from "./icons";

export function EvidenceTable({ evidence }: { evidence: Evidence[] }) {
  if (!evidence.length) {
    return (
      <p className="empty-inline">
        Chưa có số đo liên quan đến sự cố này.
      </p>
    );
  }

  return (
    <div
      className={evidence.length > 15 ? "table-wrap table-wrap--scroll" : "table-wrap"}
      role="region"
      aria-label="Bảng dữ liệu gốc của sự cố"
      tabIndex={0}
    >
      <table className="data-table">
        <caption className="sr-only">Dữ liệu gốc của sự cố</caption>
        <thead>
          <tr>
            <th scope="col">Thời gian</th>
            <th scope="col">Nhiệt độ</th>
            <th scope="col">Khói</th>
            <th scope="col">Gas</th>
            <th scope="col">Nước</th>
            <th scope="col">Ghi chú</th>
          </tr>
        </thead>
        <tbody>
          {evidence.map((row, index) => (
            <EvidenceRow key={`${row.thoi_gian}-${index}`} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EvidenceRow({ row }: { row: Evidence }) {
  // Mẫu từ bộ phát hiện mang 8 nhãn T1/T2; mẫu BQL tự nhập (sự cố mở tay) chỉ có ly_do.
  const labels = evidenceLabels(row);
  return (
    <tr>
      <td className="nowrap">{formatDateTime(row.thoi_gian)}</td>
      <td className="nowrap">
        <strong>{formatNumber(row.nhiet_do)}</strong> °C
      </td>
      <td className="nowrap">
        <strong>{formatNumber(row.khoi)}</strong> ppm
      </td>
      <td className="nowrap">
        <strong>{formatNumber(row.gas)}</strong> %LEL
      </td>
      <td className="nowrap">
        <strong>{formatNumber(row.nuoc)}</strong> cm
      </td>
      <td className="table-note">{row.ly_do || labels.join("; ") || "—"}</td>
    </tr>
  );
}

export function AnalysisCard({ analysis }: { analysis?: Analysis | null }) {
  if (!analysis) {
    return (
      <div className="panel">
        <div className="panel__head">
          <h2>Lý do phân tích</h2>
        </div>
        <p className="empty-inline">Chưa có nhận định cho sự cố.</p>
      </div>
    );
  }

  const sourceTone =
    analysis.nguon === "llm"
      ? "brand"
      : analysis.nguon === "local_du_phong"
        ? "warning"
        : "muted";

  return (
    <div className="panel">
      <div className="panel__head">
        <h2>Lý do phân tích</h2>
        <span className={`chip chip--${sourceTone}`}>
          Nguồn: {formatSource(analysis.nguon)}
        </span>
      </div>
      <blockquote className="analysis-quote">
        {analysis.nhan_dinh || "Chưa có nhận định."}
      </blockquote>
      <p className="analysis-meta">
        Dựa trên <strong>{analysis.so_mau}</strong> số đo.
      </p>
      {analysis.gioi_han ? (
        <div className="callout callout--warning">
          <AlertTriangleIcon size={18} />
          <div>
            <strong>Giới hạn của phân tích</strong>
            <p>{analysis.gioi_han}</p>
          </div>
        </div>
      ) : null}
      {analysis.do_la ? (
        <div className="callout callout--info">
          <InfoIcon size={18} />
          <div>
            <strong>So với chính vị trí này</strong>
            <p>{analysis.do_la}</p>
          </div>
        </div>
      ) : null}
      {analysis.nguon === "local_du_phong" ? (
        <div className="callout callout--info">
          <InfoIcon size={18} />
          <div>
            <strong>Chưa có kết quả từ mô hình ngôn ngữ</strong>
            <p>Hệ thống hiển thị kết quả phân tích dự phòng.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const GUIDANCE: Record<
  SeverityInfo["key"],
  { title: string; items: string[] }
> = {
  an_toan: {
    title: "Không cần hành động ngay",
    items: [
      "Tiếp tục theo dõi cảm biến nhiệt độ, khói, gas và mực nước.",
      "Báo BQL nếu chỉ số tăng bất thường dù chưa chạm ngưỡng cảnh báo.",
    ],
  },
  thap: {
    title: "Theo dõi thêm trước khi kết luận",
    items: [
      "Quan sát chỉ số trong 1–2 phút tiếp theo.",
      "Kiểm tra nguồn nhiệt hoặc khói gần khu vực căn hộ.",
      "Liên hệ BQL nếu chỉ số tiếp tục tăng.",
    ],
  },
  trung_binh: {
    title: "Có chỉ số chạm ngưỡng cảnh báo",
    items: [
      "Kiểm tra số đo, thời điểm cập nhật và căn hộ liên quan.",
      "Theo dõi thêm cảm biến còn lại để đánh giá dấu hiệu tương quan.",
      "Thông báo BQL kiểm tra; chưa tự động thực thi lệnh thiết bị ở mức này.",
    ],
  },
  cao: {
    title: "Ưu tiên an toàn cho người trong căn hộ",
    items: [
      "Khi phát hiện cháy, báo động cho người xung quanh và gọi 114.",
      "Nếu lối thoát còn an toàn, di chuyển bằng cầu thang bộ thoát hiểm. Tránh dùng thang máy.",
      "Nếu bị kẹt, gọi 114 và báo vị trí chính xác để lực lượng cứu hộ tiếp cận.",
    ],
  },
  khan_cap: {
    title: "Rời khỏi khu vực nguy hiểm ngay",
    items: [
      "Báo động cho người xung quanh và gọi 114.",
      "Nghi rò gas: không bật/tắt thiết bị điện, không dùng lửa; mở cửa thông gió nếu còn an toàn.",
      "Di chuyển bằng cầu thang bộ thoát hiểm, tránh dùng thang máy; nếu bị kẹt, báo vị trí chính xác cho 114.",
    ],
  },
  khong_du_du_lieu: {
    title: "Chưa thể đưa ra hướng dẫn theo mức",
    items: [
      "Không kết luận an toàn hay nguy hiểm khi thiếu số đo.",
      "Kiểm tra cảm biến hoặc đường truyền dữ liệu.",
    ],
  },
};

/** Danh sách lệnh (mô phỏng): đề xuất chờ duyệt, lệnh đã tự chạy, hoặc kết quả sau khi duyệt. */
export function ActionList({
  actions,
  emptyText,
}: {
  actions: (ProposedAction | HandledAction)[];
  emptyText: string;
}) {
  if (!actions.length) return <p className="empty-inline">{emptyText}</p>;
  return (
    <ul className="guidance-list action-list">
      {actions.map((action) => (
        <li key={action.ten_hanh_dong}>
          <div>
            <strong>{formatAction(action.ten_hanh_dong)}</strong>
            {"ket_qua" in action ? (
              <span className={`chip chip--${action.ket_qua === "da_thuc_thi" ? "brand" : "muted"}`}>
                {action.ket_qua === "da_thuc_thi" ? "Đã thực thi" : "Bỏ qua"}
              </span>
            ) : null}
            {action.ly_do ? <span className="action-list__reason">{action.ly_do}</span> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Lệnh backend đã tự chạy ở mức Khẩn cấp theo loại sự cố, không chờ BQL. */
export function AutoActions({ actions }: { actions?: HandledAction[] | null }) {
  if (!actions?.length) return null;
  return (
    <div className="callout callout--error" role="status">
      <AlertTriangleIcon size={18} />
      <div>
        <strong>Đã tự chạy ở mức Khẩn cấp (mô phỏng, không chờ BQL)</strong>
        <ActionList actions={actions} emptyText="" />
      </div>
    </div>
  );
}

/** Giải thích vì sao nguy hiểm, chỉ BQL nhận (cư dân: backend trả giai_thich = null). */
export function AdviceCard({ advice }: { advice?: IncidentAdvice | null }) {
  if (!advice?.giai_thich) return null;
  return (
    <div className="panel">
      <div className="panel__head">
        <h2>Vì sao nguy hiểm</h2>
        <span className={`chip chip--${advice.nguon === "llm" ? "brand" : "muted"}`}>
          {advice.nguon === "llm" ? "Gợi ý của AI" : "Soạn sẵn theo luật"}
        </span>
      </div>
      <p className="analysis-meta">
        Loại sự cố: <strong>{formatIncidentTypes(advice.loai_su_co)}</strong>
      </p>
      <blockquote className="analysis-quote">{advice.giai_thich}</blockquote>
    </div>
  );
}

export function HitlDeadline({ incident }: { incident: Incident }) {
  const deadline = incident.han_duyet_luc ? Date.parse(incident.han_duyet_luc) : NaN;
  const pending = incident.trang_thai === "cho_phe_duyet";
  const now = useNow(1000, pending && Number.isFinite(deadline));
  if (!pending) return null;
  const status = deadlineStatus(incident.han_duyet_luc, incident.qua_han_duyet, now);
  const priority = incident.muc_uu_tien === "khan_cap" && incident.muc_do !== "khan_cap";
  if (!status && !priority && !incident.thong_bao_bql) return null;
  return <div className="callout callout--warning" role="status">
    <div>
      {priority ? <strong>Ưu tiên Khẩn cấp · </strong> : null}
      {status ? <strong>{status}</strong> : null}
      {incident.thong_bao_bql ? <p>{incident.thong_bao_bql}</p> : null}
    </div>
  </div>;
}

export function SafetyGuidance({
  severity,
  advice,
}: {
  severity: SeverityInfo;
  advice?: IncidentAdvice | null;
}) {
  // Có tư vấn theo loại sự cố thì dùng hướng dẫn soạn sẵn của loại đó, không dùng bản chung theo mức.
  const byType = Boolean(advice?.huong_dan_cu_dan.length);
  const guidance = byType && advice
    ? { title: `Hướng dẫn cho sự cố ${formatIncidentTypes(advice.loai_su_co).toLowerCase()}`, items: advice.huong_dan_cu_dan }
    : GUIDANCE[severity.key];
  const extra = advice?.huong_dan_bo_sung ?? [];

  return (
    <div className="panel">
      <div className="panel__head">
        <h2>Hướng dẫn xử lý</h2>
        <span className="chip chip--muted">{byType ? "Theo loại sự cố" : severity.key === "khong_du_du_lieu" ? "Thiếu dữ liệu" : "Theo mức cảnh báo"}</span>
      </div>
      <div className="guidance-head">
        <span className="guidance-head__icon">
          <ShieldIcon size={20} />
        </span>
        <strong>{guidance.title}</strong>
      </div>
      <ul className="guidance-list">
        {guidance.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {extra.length ? (
        <>
          <div className="guidance-head">
            <span className={`chip chip--${advice?.nguon === "llm" ? "brand" : "muted"}`}>{advice?.nguon === "llm" ? "Gợi ý của AI" : "Soạn sẵn theo luật"}</span>
            <strong>Hướng dẫn bổ sung</strong>
          </div>
          <ul className="guidance-list">
            {extra.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="analysis-meta">
        <a href="https://hocvienpccc.bocongan.gov.vn/blog/an-toan-phong-chay-chua-chay-va-thoat-nan-doi-voi-nha-chung-cu_7654"
          target="_blank" rel="noreferrer">Hướng dẫn thoát nạn của Học viện PCCC</a>
      </p>
    </div>
  );
}
