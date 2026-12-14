import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  approveIncident,
  canUnlockDecision,
  describeApiError,
  isDecisionLocked,
  isIncidentBusy,
  isProposalsChanged,
  rejectIncident,
  UNCONFIRMED_DECISION,
  UNLOCKABLE_DECISION,
  unlockDecision,
  type ErrorCopy,
} from "../api/client";
import type { Decision, DecisionResponse, Incident, ProposedAction } from "../api/types";
import {
  formatDateTime,
  formatSource,
  positionName,
} from "../lib/format";
import { severityFromIncident } from "../lib/severity";
import {
  ActionList,
  AdviceCard,
  AnalysisCard,
  AutoActions,
  EvidenceTable,
  HitlDeadline,
  SafetyGuidance,
} from "./incident";
import {
  AlertTriangleIcon,
  BellIcon,
  CheckIcon,
  InfoIcon,
  XIcon,
} from "./icons";
import { navigate } from "../router";

/** Cùng tập tên lệnh (backend so sánh như tập hợp, không xét thứ tự). */
function sameActionNames(a: ProposedAction[], b: ProposedAction[]): boolean {
  const names = new Set(a.map((item) => item.ten_hanh_dong));
  const other = new Set(b.map((item) => item.ten_hanh_dong));
  return names.size === other.size && [...other].every((name) => names.has(name));
}

export function HitlModal({
  incident,
  incoming = false,
  readOnly = false,
  onClose,
  onDecided,
  onConflict,
  onProposalsChanged,
  pendingSeenAt,
}: {
  incident: Incident;
  /** Hộp thoại tự bật khi có sự cố chờ duyệt (không phải do người dùng mở). */
  incoming?: boolean;
  /** Lúc tải được `incident` và thấy nó còn chờ duyệt; có thì hộp thoại cho mở khóa quyết định đã đủ lâu. */
  pendingSeenAt?: Date | null;
  /** Cư dân: xem cảnh báo, không có quyền quyết định. */
  readOnly?: boolean;
  onClose: () => void;
  onDecided: (result: DecisionResponse) => void;
  onConflict: (error: ApiError) => void;
  /** Backend từ chối lần duyệt vì danh sách lệnh vừa đổi (LLM cập nhật): tải lại sự cố. */
  onProposalsChanged?: () => void;
}) {
  const [pending, setPending] = useState<Decision | null>(null);
  const [error, setError] = useState<ErrorCopy | null>(null);
  // proposal → (confirm | reject): duyệt luôn qua bước xác nhận, không gửi chỉ bằng một lần bấm.
  const [step, setStep] = useState<"proposal" | "confirm" | "reject">("proposal");
  const [reason, setReason] = useState("");
  // Danh sách lệnh lúc BQL bấm "Duyệt hành động". Bước xác nhận hiện và gửi đúng danh sách này: hộp thoại tự
  // bật vẫn tải lại sự cố mỗi 3 giây, danh sách đổi ngay trước khi bấm thì không được duyệt thay cho bản đã xem.
  const [reviewed, setReviewed] = useState<ProposedAction[]>([]);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const cancelConfirm = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const pendingRef = useRef<Decision | null>(null);
  // Khóa quyết định nằm trong sessionStorage, không phải state: tăng số này để vẽ lại sau khi mở khóa.
  const [, setLockVersion] = useState(0);
  const decisionLocked = !readOnly && pending === null && isDecisionLocked(incident.su_kien_id);
  const unlockable = decisionLocked && canUnlockDecision(incident.su_kien_id, pendingSeenAt);
  const severity = severityFromIncident(incident);
  const proposals = incident.hanh_dong_de_xuat ?? [];
  const proposalsChanged = step === "confirm" && !sameActionNames(reviewed, proposals);
  const evidenceRows = [...(incident.bang_chung ?? [])].sort(
    (a, b) => Date.parse(a.thoi_gian) - Date.parse(b.thoi_gian),
  );
  const firstTime = evidenceRows[0]?.thoi_gian;
  const lastTime = evidenceRows[evidenceRows.length - 1]?.thoi_gian;
  const evidenceTimeLabel = !firstTime
    ? "Chưa có thời điểm đo"
    : evidenceRows.length === 1
      ? formatDateTime(firstTime)
      : `${formatDateTime(firstTime)} → ${formatDateTime(lastTime)}`;

  // <dialog>.showModal(): trình duyệt giữ focus trong hộp thoại và khoá nền.
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  // Focus mặc định KHÔNG đặt trên nút duyệt: Enter vô ý không thể bật chuông.
  useEffect(() => {
    if (decisionLocked) closeButton.current?.focus();
    else if (step === "confirm") cancelConfirm.current?.focus();
    else if (step === "reject") reasonRef.current?.focus();
    else closeButton.current?.focus();
  }, [decisionLocked, step]);

  const decide = async (decision: Decision) => {
    if (pendingRef.current || readOnly || decisionLocked || (decision === "reject" && !reason.trim())) return;
    pendingRef.current = decision;
    setPending(decision);
    setError(null);

    try {
      // Gửi đúng danh sách BQL đã xác nhận: backend chỉ duyệt khi danh sách này còn khớp.
      const result =
        decision === "approve"
          ? await approveIncident(incident.su_kien_id, reviewed.map((action) => action.ten_hanh_dong))
          : await rejectIncident(incident.su_kien_id, reason.trim());
      onDecided(result);
    } catch (caught) {
      if (isProposalsChanged(caught)) {
        setStep("proposal");
        setError({
          title: "Đề xuất vừa được cập nhật",
          message: "Danh sách hành động đã thay đổi nên chưa có gì được thực thi. Xem lại danh sách mới rồi duyệt lại.",
          retryable: true,
        });
        onProposalsChanged?.();
        return;
      }
      if (isIncidentBusy(caught)) {
        // Không phải người khác đã quyết định: sự cố vừa được hệ thống cập nhật, quyết định chưa được ghi.
        setStep("proposal");
        setError({
          title: "Sự cố vừa được cập nhật",
          message: "Hệ thống đang cập nhật sự cố này nên quyết định chưa được ghi. Xem lại thông tin rồi thử lại.",
          retryable: true,
        });
        return;
      }
      if (
        caught instanceof ApiError &&
        (caught.status === 404 || caught.status === 409)
      ) {
        onConflict(caught);
        return;
      }
      setError(isDecisionLocked(incident.su_kien_id) ? null : describeApiError(caught));
    } finally {
      pendingRef.current = null;
      setPending(null);
    }
  };

  return createPortal(
    <dialog
      ref={dialog}
      className={incoming ? "modal modal--incoming" : "modal"}
      aria-labelledby={!decisionLocked && step === "confirm" ? "hitl-confirm-title" : "hitl-title"}
      aria-busy={pending !== null}
      onCancel={(event) => {
        // Esc: lùi một bước, hoặc đóng khi đang ở bước đầu; không đóng giữa lúc đang gửi.
        event.preventDefault();
        if (pendingRef.current) return;
        if (step !== "proposal") setStep("proposal");
        else onClose();
      }}
    >
        <header className="modal__head">
          <div>
            <p className="eyebrow">{incoming ? "Cảnh báo sự cố" : "Ban quản lý"}</p>
            <h2 id="hitl-title">
              Phê duyệt hành động · Sự cố #{incident.su_kien_id}
            </h2>
            <p className="modal__subtitle">
              {positionName(incident.can_ho)} · {evidenceRows.length} số đo liên quan
            </p>
          </div>
          <button
            type="button"
            ref={closeButton}
            className="icon-btn"
            aria-label="Đóng hộp thoại"
            onClick={onClose}
            disabled={pending !== null}
          >
            <XIcon size={18} />
          </button>
        </header>

        <div className="modal__body">
          {!readOnly ? <HitlDeadline incident={incident} /> : null}
          {decisionLocked ? (
            <div className="callout callout--warning" role="status">
              <strong>{(unlockable ? UNLOCKABLE_DECISION : UNCONFIRMED_DECISION).title}</strong>
              <p>{(unlockable ? UNLOCKABLE_DECISION : UNCONFIRMED_DECISION).message}</p>
            </div>
          ) : step === "confirm" ? (
            <div>
              <h3 id="hitl-confirm-title">
                {reviewed.length ? "Bạn có chắc muốn duyệt các hành động này?" : "Xác nhận đã xem sự cố?"}
              </h3>
              <p>{positionName(incident.can_ho)} · mô phỏng, không điều khiển thiết bị thật</p>
              <ActionList
                actions={reviewed}
                emptyText="Không còn lệnh chờ duyệt: các lệnh an toàn đã tự chạy ở mức Khẩn cấp."
              />
              {proposalsChanged ? (
                <div className="callout callout--warning" role="alert">
                  <AlertTriangleIcon size={18} />
                  <div>
                    <strong>Đề xuất vừa được cập nhật</strong>
                    <p>Danh sách hành động đã đổi so với danh sách trên. Quay lại để xem danh sách mới rồi duyệt.</p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : step === "reject" ? (
            <label className="field">
              <span>Lý do từ chối (bắt buộc)</span>
              <textarea ref={reasonRef} rows={3} maxLength={500}
                disabled={pending !== null} value={reason}
                onChange={(event) => setReason(event.target.value)} />
            </label>
          ) : (
            <>
          <div className={`severity-strip severity-strip--${severity.tone}`}>
            <span className="severity-strip__dot" />
            <strong>{severity.label}</strong>
            <span>{severity.description}</span>
          </div>


          <dl className="fact-grid">
            <div>
              <dt>Mã sự cố</dt>
              <dd>#{incident.su_kien_id}</dd>
            </div>
            <div>
              <dt>Vị trí</dt>
              <dd>{positionName(incident.can_ho)}</dd>
            </div>
            <div>
              <dt>Thời gian bằng chứng</dt>
              <dd>{evidenceTimeLabel}</dd>
            </div>
            <div>
              <dt>Nguồn phân tích</dt>
              <dd>{formatSource(incident.phan_tich?.nguon)}</dd>
            </div>
          </dl>

          <section className="modal__section">
            <div className="panel__head">
              <h3>Dữ liệu gốc</h3>
              <span className="chip chip--warning">Bắt buộc hiển thị</span>
            </div>
            <p>
              Mỗi dòng là một số đo. Các dấu hiệu có thể xuất hiện ở
              những thời điểm khác nhau trong cửa sổ tương quan.
            </p>
            <EvidenceTable evidence={evidenceRows} />
          </section>

          <AutoActions actions={incident.hanh_dong_tu_dong} />

          <AdviceCard advice={incident.tu_van} />

          <AnalysisCard analysis={incident.phan_tich} />

          {readOnly ? <SafetyGuidance severity={severity} advice={incident.tu_van} /> : null}

          <section className="proposal-card">
            <span className="proposal-card__icon">
              <BellIcon size={22} />
            </span>
            <div>
              <p className="eyebrow">Hành động đề xuất · chờ BQL duyệt</p>
              <ActionList
                actions={proposals}
                emptyText="Không còn lệnh chờ duyệt: các lệnh an toàn đã tự chạy ở mức Khẩn cấp."
              />
              <p>
                {incident.muc_do === "khan_cap"
                  ? "BQL cần xem xét cảnh báo khẩn cấp và quyết định hành động."
                  : "BQL cần xem xét bằng chứng và quyết định hành động."}
              </p>
            </div>
          </section>

          <div className="callout callout--info">
            <InfoIcon size={18} />
            <div>
              <strong>Kiểm tra trước khi quyết định</strong>
              <p>
                Đối chiếu dữ liệu gốc, nhận định và giới hạn phân tích ở trên.
                Không có thao tác duyệt hàng loạt.
              </p>
            </div>
          </div>

            </>
          )}

          {error ? (
            <div className="callout callout--error" role="alert">
              <AlertTriangleIcon size={18} />
              <div>
                <strong>{error.title}</strong>
                <p>{error.message}</p>
              </div>
            </div>
          ) : null}
        </div>

        <footer className="modal__foot">
          <p className="modal__foot-note">
            {readOnly
              ? "Ban quản lý phụ trách quyết định."
              : "Hệ thống sẽ lưu quyết định của bạn."}
          </p>
          <div className="modal__actions">
            {readOnly ? (
              <button type="button" className="btn btn--primary" onClick={onClose}>Đóng</button>
            ) : decisionLocked ? (
              <>
                {unlockable ? (
                  <button type="button" className="btn btn--secondary" onClick={() => {
                    unlockDecision(incident.su_kien_id);
                    setStep("proposal");
                    setLockVersion((version) => version + 1);
                  }}>Mở khóa để thử lại</button>
                ) : null}
                <button type="button" className="btn btn--primary" onClick={() => {
                  onClose();
                  navigate("/can-doi-soat");
                }}>Cần đối soát</button>
              </>
            ) : step === "proposal" ? (
              <>
                <button type="button" className="btn btn--secondary"
                  onClick={() => { setError(null); setStep("reject"); }}>
                  <XIcon size={16} /> Không đồng ý
                </button>
                <button type="button" className="btn btn--success"
                  onClick={() => { setError(null); setReviewed(proposals); setStep("confirm"); }}>
                  <CheckIcon size={16} /> {proposals.length ? "Đồng ý" : "Duyệt hành động"}
                </button>
              </>
            ) : (
              <>
                <button ref={cancelConfirm} type="button" className="btn btn--secondary"
                  disabled={pending !== null}
                  onClick={() => { setError(null); setStep("proposal"); }}>
                  Quay lại
                </button>
                <button type="button" className={`btn ${step === "confirm" ? "btn--success" : "btn--primary"}`}
                  disabled={pending !== null || proposalsChanged || (step === "reject" && !reason.trim())}
                  onClick={() => void decide(step === "confirm" ? "approve" : "reject")}>
                  {pending ? <span className="spinner" aria-hidden="true" /> : step === "confirm" ? <CheckIcon size={16} /> : null}
                  <span>
                    {pending
                      ? "Đang gửi..."
                      : step === "confirm" ? "Đồng ý" : "Xác nhận từ chối"}
                  </span>
                </button>
              </>
            )}
          </div>
        </footer>
    </dialog>,
    document.body,
  );
}
