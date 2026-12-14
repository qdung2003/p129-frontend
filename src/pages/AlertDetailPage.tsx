import { useEffect, useState } from "react";
import {
  ApiError,
  canUnlockDecision,
  describeApiError,
  getIncident,
  isDecisionLocked,
  UNCONFIRMED_DECISION,
  UNLOCKABLE_DECISION,
  unlockDecision,
} from "../api/client";
import type { DecisionResponse, IncidentHistoryItem } from "../api/types";
import { HitlModal } from "../components/HitlModal";
import {
  ActionList,
  AdviceCard,
  AnalysisCard,
  AutoActions,
  EvidenceTable,
  HitlDeadline,
  SafetyGuidance,
} from "../components/incident";
import { StatusBanner } from "../components/StatusBanner";
import {
  EmptyState,
  ErrorState,
  InlineNotice,
  LoadingSkeleton,
} from "../components/states";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  ClockIcon,
  InfoIcon,
  XIcon,
} from "../components/icons";
import { usePolling } from "../hooks/usePolling";
import {
  formatDateTime,
  formatDecision,
  formatProposals,
  formatSource,
  HALLWAY_POSITION,
  positionName,
} from "../lib/format";
import { decisionToast } from "../lib/decisionToast";
import { incidentReason } from "../lib/incidentReason";
import { severityFromIncident } from "../lib/severity";
import { AppLink, matchAlertRoute, navigate, usePathname } from "../router";
import { useRole } from "../state/role";
import { useToast } from "../state/toast";

function DecisionOutcome({ result }: { result: DecisionResponse }) {
  const rejected = result.quyet_dinh === "reject";
  const skipped = result.ket_qua_thuc_thi === "bo_qua";
  const executed = result.ket_qua_thuc_thi === "da_thuc_thi";
  const tone = rejected ? "neutral" : executed ? "success" : "warning";
  const title = rejected
    ? "Đã từ chối hành động"
    : skipped
      ? "Đã duyệt — hành động đã được thực thi trước đó"
      : result.ket_qua_thuc_thi === "da_thuc_thi"
        ? "Đã duyệt và thực thi hành động"
        : "Đã duyệt, cần đối soát thực thi";
  const message =
    result.ly_do_thuc_thi ??
    (rejected
      ? "Backend đã ghi nhận từ chối và không thực thi hành động."
      : executed ? "Backend đã thực thi (mô phỏng) các lệnh đã duyệt." : "Kiểm tra kết quả trên màn Cần đối soát.");
  const resultLabel = rejected
    ? "Không thực thi"
    : result.ket_qua_thuc_thi === "da_thuc_thi"
      ? "Đã thực thi"
      : skipped
        ? "Bỏ qua"
        : "Chưa rõ";

  return (
    <section className={`outcome outcome--${tone}`} role="status">
      <span className="outcome__icon">
        {rejected ? <XIcon size={24} /> : skipped ? <AlertTriangleIcon size={24} /> : <CheckIcon size={24} />}
      </span>
      <div className="outcome__body">
        <p className="eyebrow">Kết quả xử lý</p>
        <h2>{title}</h2>
        <p>{message}</p>
        {result.ket_qua_hanh_dong?.length ? (
          <ActionList actions={result.ket_qua_hanh_dong} emptyText="" />
        ) : null}
        <dl className="fact-grid fact-grid--compact">
          <div>
            <dt>Mã sự cố</dt>
            <dd>#{result.su_kien_id}</dd>
          </div>
          <div>
            <dt>Quyết định</dt>
            <dd>{formatDecision(result.quyet_dinh)}</dd>
          </div>
          <div>
            <dt>Thực thi</dt>
            <dd>{resultLabel}</dd>
          </div>
          {result.ly_do_quyet_dinh ? (
            <div><dt>Lý do quyết định</dt><dd>{result.ly_do_quyet_dinh}</dd></div>
          ) : null}
        </dl>
        <AppLink href="/" className="btn btn--secondary">
          Về tổng quan
          <ChevronRightIcon size={16} />
        </AppLink>
      </div>
    </section>
  );
}

export function AlertDetailPage() {
  const pathname = usePathname();
  const id = matchAlertRoute(pathname);
  const { isBql, apartment } = useRole();
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [selected, setSelected] = useState<IncidentHistoryItem | null>(null);
  const [decision, setDecision] = useState<DecisionResponse | null>(null);
  const [conflict, setConflict] = useState<{ title: string; message: string } | null>(null);
  // Khóa quyết định nằm trong sessionStorage, không phải state: tăng số này để vẽ lại sau khi mở khóa.
  const [, setLockVersion] = useState(0);

  // Đọc đúng sự cố theo mã (kể cả sự cố cũ ngoài lịch sử gần đây). Cư dân: backend chỉ trả sự cố của căn
  // trong token và hành lang chung, vị trí khác coi như không có.
  const incidents = usePolling(
    (signal) => id === null ? Promise.resolve(null) : getIncident(id, signal),
    3000,
    !modalOpen && id !== null,
  );
  const found = incidents.data;
  const isPending = found?.trang_thai === "cho_phe_duyet";

  useEffect(() => {
    if (found) setSelected(found);
  }, [found]);

  const incident = found ?? selected;
  const severity = severityFromIncident(incident);
  const errorCopy = incidents.error ? describeApiError(incidents.error) : null;

  const handleDecided = (result: DecisionResponse) => {
    setDecision(result);
    setConflict(null);
    setModalOpen(false);
    incidents.refresh();

    showToast(decisionToast(result));
  };

  // Danh sách tải định kỳ tạm dừng khi hộp thoại mở: đóng hộp thoại để tải đề xuất mới.
  const handleProposalsChanged = () => {
    setModalOpen(false);
    incidents.refresh();
    showToast({
      tone: "warning",
      title: "Đề xuất vừa được cập nhật",
      message: "Chưa có hành động nào được thực thi. Mở lại yêu cầu duyệt để xem danh sách mới.",
      duration: 8000,
    });
  };

  const handleConflict = (error: ApiError) => {
    const copy = describeApiError(error);
    setConflict({ title: copy.title, message: copy.message });
    setModalOpen(false);
    incidents.refresh();
    showToast({
      tone: "warning",
      title: copy.title,
      message: copy.message,
      duration: 8000,
    });
  };

  if (id === null) {
    return (
      <EmptyState
        title="Đường dẫn sự cố không hợp lệ"
        message="Mã sự cố phải là một số nguyên dương."
        action={
          <AppLink href="/" className="btn btn--secondary">
            Về tổng quan
          </AppLink>
        }
      />
    );
  }

  if (!incident) {
    if (incidents.loading && !incidents.data) {
      return (
        <div className="detail-page">
          <LoadingSkeleton label="Đang tải sự cố" rows={5} />
        </div>
      );
    }

    if (errorCopy) {
      return (
        <ErrorState
          title={errorCopy.title}
          message={errorCopy.message}
          onRetry={incidents.refresh}
        />
      );
    }

    return (
      <EmptyState
        title="Chưa tìm thấy sự cố"
        message="Chưa có thông tin cho mã sự cố này."
        icon={<InfoIcon size={26} />}
        action={
          <AppLink href="/" className="btn btn--secondary">
            Về tổng quan
          </AppLink>
        }
      />
    );
  }

  if (!isBql && incident.can_ho !== apartment && incident.can_ho !== HALLWAY_POSITION) {
    return (
      <EmptyState
        title="Không có quyền xem căn hộ này"
        message={`Cư dân đang xem dữ liệu căn hộ ${apartment}.`}
        action={
          <AppLink href="/" className="btn btn--secondary">
            Về tổng quan
          </AppLink>
        }
      />
    );
  }

  const evidence = incident.bang_chung?.[0];
  if (!isBql) {
    return (
      <div className="detail-page">
        <AppLink href="/" className="back-link"><ArrowLeftIcon size={16} /> Tổng quan</AppLink>
        <h1>Cảnh báo · {positionName(incident.can_ho)}</h1>
        <StatusBanner severity={severity} title={severity.shortLabel}
          description={incidentReason(incident.phan_tich)} updatedAt={evidence?.thoi_gian} />
        {/* Hướng dẫn theo loại sự cố (gas, cháy, ngập) backend soạn cho cư dân; Khẩn cấp có thêm phần AI. */}
        <SafetyGuidance severity={severity} advice={incident.tu_van} />
        <section className="panel">
          <div className="panel__head"><h2>Số đo liên quan</h2></div>
          <EvidenceTable evidence={incident.bang_chung ?? []} />
        </section>
      </div>
    );
  }

  const decisionLocked = isPending && isDecisionLocked(incident.su_kien_id);
  // lastUpdated: lúc tải được dữ liệu đang hiển thị, tức lúc thấy sự cố vẫn chờ duyệt.
  const unlockable = decisionLocked && canUnlockDecision(incident.su_kien_id, incidents.lastUpdated);
  const unlock = () => {
    unlockDecision(incident.su_kien_id);
    setLockVersion((version) => version + 1);
    incidents.refresh();
  };
  const actionDisabled = Boolean(decision || conflict || !isPending || decisionLocked);
  const needsReconciliation = decisionLocked
    || (decision?.quyet_dinh === "approve" && !decision.ket_qua_thuc_thi)
    || (incident.trang_thai === "da_duyet" && !incident.ket_qua_thuc_thi && !decision);
  const statusLabel = decision ? "Đã xử lý"
    : incident.trang_thai === "da_duyet" ? "Đã duyệt"
    : incident.trang_thai === "tu_choi" ? "Đã từ chối"
    : isPending ? "Chờ duyệt" : "Đã thay đổi";

  return (
    <div className="detail-page">
      <AppLink href="/" className="back-link">
        <ArrowLeftIcon size={16} />
        Tổng quan
      </AppLink>

      <div className="page-head">
        <div>
          <p className="eyebrow">{isBql && isPending ? "Sự cố chờ duyệt" : "Cảnh báo an toàn"}</p>
          <h1>
            Sự cố #{incident.su_kien_id} · {positionName(incident.can_ho)}
          </h1>
          <p className="page-head__subtitle">
            Phát hiện lúc {formatDateTime(evidence?.thoi_gian)} ·{" "}
            {formatSource(incident.phan_tich?.nguon)}
          </p>
        </div>
        <span className={`pill pill--${decision ? "safe" : actionDisabled ? "watch" : "alert"}`}>
          {isBql ? statusLabel : severity.shortLabel}
        </span>
      </div>

      {decision ? <DecisionOutcome result={decision} /> : null}

      {isBql && needsReconciliation ? (
        unlockable ? (
          <InlineNotice
            tone="warning"
            title={UNLOCKABLE_DECISION.title}
            message={UNLOCKABLE_DECISION.message}
            actionLabel="Mở khóa để thử lại"
            onAction={unlock}
          />
        ) : (
          <InlineNotice
            tone="warning"
            title={decisionLocked ? UNCONFIRMED_DECISION.title : "Chưa xác nhận thực thi"}
            message={decisionLocked ? UNCONFIRMED_DECISION.message : "Backend đã ghi nhận duyệt. Cần kiểm tra kết quả thực thi."}
            actionLabel="Mở màn Cần đối soát"
            onAction={() => navigate("/can-doi-soat")}
          />
        )
      ) : null}

      {conflict || (!found && !decision) ? (
        <InlineNotice
          tone="warning"
          title={conflict?.title ?? "Sự cố không còn trong danh sách"}
          message={conflict?.message ?? "Danh sách chờ đã thay đổi."}
          actionLabel="Về tổng quan"
          onAction={() => navigate("/")}
        />
      ) : null}

      <StatusBanner
        severity={severity}
        title={severity.shortLabel}
        description={severity.description}
        updatedAt={evidence?.thoi_gian}
        right={
          <span className="status-banner__count">
            <BellIcon size={15} />
            {isBql ? (isPending && !decision ? "Chờ BQL duyệt" : statusLabel) : severity.shortLabel}
          </span>
        }
      />

      <div className="detail-grid">
        <div className="detail-main">
          {isBql && !decision ? <HitlDeadline incident={incident} /> : null}
          <div className="panel">
            <div className="panel__head">
              <h2>Dấu hiệu phát hiện</h2>
              <span className="chip chip--warning">Dữ liệu gốc</span>
            </div>
            <EvidenceTable evidence={incident.bang_chung ?? []} />
          </div>

          <AutoActions actions={incident.hanh_dong_tu_dong} />
          <AdviceCard advice={incident.tu_van} />
          <AnalysisCard analysis={incident.phan_tich} />
          <SafetyGuidance severity={severity} advice={incident.tu_van} />
        </div>

        <aside className="detail-side">
          <section className="panel action-panel">
            <div className="action-panel__icon">
              <BellIcon size={22} />
            </div>
            <p className="eyebrow">Hành động đề xuất</p>
            <ActionList
              actions={incident.hanh_dong_de_xuat ?? []}
              emptyText="Không còn lệnh chờ duyệt: các lệnh an toàn đã tự chạy ở mức Khẩn cấp."
            />
            <p className="action-panel__copy">
              {isBql ? "Xem bằng chứng và quyết định hành động đề xuất." : "Xem hướng dẫn xử lý và theo dõi số đo mới nhất."}
            </p>


            {isBql ? (
              <button
                type="button"
                className="btn btn--primary btn--block"
                onClick={() => setModalOpen(true)}
                disabled={actionDisabled}
              >
                <BellIcon size={16} />
                {decisionLocked ? "Đang chờ đối soát" : actionDisabled ? "Sự cố đã được xử lý" : "Duyệt hoặc từ chối"}
              </button>
            ) : (
              <div className="callout callout--info">
                <InfoIcon size={18} />
                <div>
                  <strong>Chế độ cư dân</strong>
                  <p>Cư dân chỉ xem, không thực hiện hành động điều khiển.</p>
                </div>
              </div>
            )}

            <ul className="check-list">
              <li>
                <CheckIcon size={15} />
                Dữ liệu gốc hiển thị đầy đủ
              </li>
              <li>
                <CheckIcon size={15} />
                Không duyệt hàng loạt
              </li>
              <li>
                <CheckIcon size={15} />
                {incident.muc_do === "khan_cap"
                  ? "Chỉ lệnh an toàn theo loại sự cố được tự chạy"
                  : "Mức Cao không tự động thực thi"}
              </li>
            </ul>
          </section>

          <section className="panel meta-panel">
            <div className="panel__head">
              <h2>Thông tin sự cố</h2>
              <ClockIcon size={18} />
            </div>
            <dl className="fact-list">
              <div>
                <dt>Mã sự cố</dt>
                <dd>#{incident.su_kien_id}</dd>
              </div>
              <div>
                <dt>Vị trí</dt>
                <dd>{positionName(incident.can_ho)}</dd>
              </div>
              <div>
                <dt>Thời điểm đo</dt>
                <dd>{formatDateTime(evidence?.thoi_gian)}</dd>
              </div>
              <div>
                <dt>Nguồn phân tích</dt>
                <dd>{formatSource(incident.phan_tich?.nguon)}</dd>
              </div>
              <div>
                <dt>Số đo liên quan</dt>
                <dd>{incident.phan_tich?.so_mau ?? incident.bang_chung?.length ?? 0}</dd>
              </div>
              <div>
                <dt>Đề xuất</dt>
                <dd>{formatProposals(incident.hanh_dong_de_xuat)}</dd>
              </div>
            </dl>
            {!isPending && !decision && found?.ket_qua_hanh_dong?.length ? (
              <ActionList actions={found.ket_qua_hanh_dong} emptyText="" />
            ) : null}
            {!isPending && !decision && found ? (
              <dl className="fact-list">
                <div><dt>Kết quả thực thi</dt><dd>{found.ket_qua_thuc_thi === "da_thuc_thi" ? "Đã thực thi" : found.ket_qua_thuc_thi === "bo_qua" ? "Bỏ qua thực thi" : "Chưa có kết quả"}</dd></div>
                {found.ly_do_thuc_thi ? <div><dt>Lý do thực thi</dt><dd>{found.ly_do_thuc_thi}</dd></div> : null}
                {found.quyet_dinh_boi ? <div><dt>Người xử lý</dt><dd>{found.quyet_dinh_boi}</dd></div> : null}
                {found.quyet_dinh_luc ? <div><dt>Thời điểm quyết định</dt><dd>{formatDateTime(found.quyet_dinh_luc)}</dd></div> : null}
                {found.ly_do_quyet_dinh ? <div><dt>Lý do quyết định</dt><dd>{found.ly_do_quyet_dinh}</dd></div> : null}
              </dl>
            ) : null}
            {isBql ? <AppLink href="/lich-su/su-co" className="btn btn--ghost">Xem lịch sử sự cố</AppLink> : null}
          </section>
        </aside>
      </div>

      {modalOpen && isBql && isPending ? (
        <HitlModal
          incident={incident}
          onClose={() => setModalOpen(false)}
          onDecided={handleDecided}
          onConflict={handleConflict}
          onProposalsChanged={handleProposalsChanged}
        />
      ) : null}
    </div>
  );
}
