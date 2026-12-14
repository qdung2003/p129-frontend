import { useEffect, useState } from "react";
import {
  describeApiError,
  getApartmentReadings,
  getIncidentHistory,
  getTelemetryHistory,
} from "../api/client";
import type { Incident, IncidentHistoryItem, TelemetryRow } from "../api/types";
import { ActivityLog } from "../components/ActivityLog";
import { ApartmentSearch } from "../components/ApartmentSearch";
import { SafetyGuidance } from "../components/incident";
import { PendingIncidentCard } from "../components/PendingIncidentCard";
import { SensorCard } from "../components/SensorCard";
import { StatusBanner } from "../components/StatusBanner";
import { TelemetryTrend } from "../components/TelemetryTrend";
import {
  EmptyState,
  ErrorState,
  InlineNotice,
  LoadingSkeleton,
} from "../components/states";
import {
  BellIcon,
  ChevronRightIcon,
  DropletIcon,
  FlameIcon,
  GasIcon,
  RefreshIcon,
  ShieldIcon,
  SmokeIcon,
} from "../components/icons";
import { usePolling, type PollingState } from "../hooks/usePolling";
import {
  formatDateTime,
  formatNumber,
  HALLWAY_POSITION,
  isTelemetryStale,
  positionName,
} from "../lib/format";
import { incidentReason, readingEvidence } from "../lib/incidentReason";
import {
  isAlertKey,
  sensorDetectionNote,
  sensorLevel,
  severityForApartment,
  type SensorKey,
} from "../lib/severity";
import { AppLink, navigate } from "../router";
import { useRole } from "../state/role";

const LIVE_INTERVAL = 3000;
const TELEMETRY_LIMIT = 36;
// Cư dân không đọc được số đo hành lang để tự biết nguy hiểm đã hết chưa, nên cảnh báo hành lang còn hiện
// thêm chừng này sau khi BQL duyệt hoặc từ chối.
const HALLWAY_ALERT_KEEP_MS = 15 * 60 * 1000;

/** Cảnh báo hành lang còn hiện cho cư dân: các sự cố đang chờ duyệt; nếu không có thì sự cố BQL quyết định
 * gần nhất, khi quyết định chưa quá HALLWAY_ALERT_KEEP_MS. `items` mới nhất trước (như API lịch sử). */
function hallwayAlerts(items: IncidentHistoryItem[], now: number): IncidentHistoryItem[] {
  const hallway = items.filter((item) => item.can_ho === HALLWAY_POSITION);
  const pending = hallway.filter((item) => item.trang_thai === "cho_phe_duyet");
  if (pending.length) return pending;
  const decided = hallway.find((item) => item.quyet_dinh_luc);
  const decidedAt = decided?.quyet_dinh_luc ? Date.parse(decided.quyet_dinh_luc) : Number.NaN;
  return decided && Number.isFinite(decidedAt) && now - decidedAt < HALLWAY_ALERT_KEEP_MS ? [decided] : [];
}

function hallwayDecisionNote(incident: IncidentHistoryItem): string {
  const at = formatDateTime(incident.quyet_dinh_luc);
  return incident.quyet_dinh === "approve"
    ? `BQL đã duyệt lệnh xử lý lúc ${at}`
    : `BQL đã xem lúc ${at}, không chạy lệnh đề xuất`;
}

// Cùng luật với backend rule_threshold: chạm ngưỡng cảnh báo → theo dõi, ngưỡng nguy hiểm → báo động.
function sensorTone(key: SensorKey, row: TelemetryRow | null) {
  const level = sensorLevel(key, row);
  if (level === null) return "unknown" as const;
  if (isAlertKey(level)) return "alert" as const;
  return level === "an_toan" ? ("neutral" as const) : ("watch" as const);
}

function SensorSkeletons() {
  return (
    <>
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="sensor-card sensor-card--skeleton" aria-hidden="true">
          <span className="skeleton__row skeleton__row--short" />
          <span className="skeleton__row skeleton__row--value" />
          <span className="skeleton__row skeleton__row--tiny" />
        </div>
      ))}
    </>
  );
}

function PendingSkeletons() {
  return (
    <>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="incident-card incident-card--skeleton" aria-hidden="true">
          <span className="skeleton__row skeleton__row--short" />
          <span className="skeleton__row" />
          <span className="skeleton__row skeleton__row--tiny" />
        </div>
      ))}
    </>
  );
}

export function DashboardPage({ incidents }: { incidents: PollingState<Incident[]> }) {
  const { apartment, isBql } = useRole();
  return isBql
    ? <AdminDashboard incidents={incidents} />
    : <ApartmentDashboard key={apartment} apartment={apartment} incidents={incidents} />;
}

function AdminDashboard({ incidents }: { incidents: PollingState<Incident[]> }) {
  const [apartment, setApartment] = useState<string | null>(null);
  const directory = usePolling(getApartmentReadings, LIVE_INTERVAL);
  const allIncidents = incidents.data ?? [];
  return (
    <div className="dashboard">
      <h1>Tổng quan ban quản lý</h1>
      <ApartmentSearch directory={directory} apartment={apartment} onSelect={setApartment} incidents={allIncidents} />
      {apartment ? <ApartmentDashboard key={apartment} apartment={apartment} incidents={incidents} /> : null}
      <PendingAlerts incidents={incidents} />
      <ActivityLog />
    </div>
  );
}

function ApartmentDashboard({ apartment, incidents }: { apartment: string; incidents: PollingState<Incident[]> }) {
  const { isBql } = useRole();
  const telemetry = usePolling(
    (signal) => getTelemetryHistory({ limit: TELEMETRY_LIMIT, apartment }, signal),
    LIVE_INTERVAL,
  );
  const [paused, setPaused] = useState(false);
  const [replay, setReplay] = useState<{ samples: TelemetryRow[]; index: number } | null>(null);
  const [frozen, setFrozen] = useState<{ rows: TelemetryRow[] | null; at: Date | null } | null>(null);
  const liveRows = telemetry.data;
  const rows = paused && frozen ? frozen.rows : liveRows;
  const lastUpdated = paused && frozen ? frozen.at : telemetry.lastUpdated;
  // Đang tạm dừng thì xem bản đã chụp, không báo lỗi tải số đo mới.
  const telemetryError = paused ? null : telemetry.error;

  const replayEnded = Boolean(replay && replay.index === replay.samples.length - 1);
  useEffect(() => {
    if (!replay || paused || replayEnded) return;
    const timer = window.setTimeout(() => {
      setReplay({ ...replay, index: replay.index + 1 });
    }, LIVE_INTERVAL);
    return () => window.clearTimeout(timer);
  }, [paused, replay, replayEnded]);

  const latest: TelemetryRow | null = rows?.[0] ?? null;
  const displayed = replay ? replay.samples[replay.index] : latest;
  const trendRows = replay ? replay.samples.slice(0, replay.index + 1).reverse() : rows ?? [];
  const stale = latest ? isTelemetryStale(latest.thoi_gian) : false;
  const telemetryLive = Boolean(latest && !stale && !telemetryError && !paused && !replay);

  let streamLabel = "Cập nhật mỗi 3 giây";
  if (replay) {
    streamLabel = replayEnded ? "Phát lại hoàn tất" : paused ? "Phát lại đang tạm dừng" : "Phát lại · 3 giây mỗi số đo";
  } else if (paused) {
    streamLabel = "Đã tạm dừng";
  } else if (telemetryError) {
    streamLabel = "Đang thử tải lại";
  } else if (stale) {
    streamLabel = "Đang chờ số đo mới";
  } else if (!latest) {
    streamLabel = rows === null ? "Đang tải số đo" : "Chưa có số đo";
  }

  const recapture = () => {
    setPaused(false);
    telemetry.refresh();
  };

  const apartmentIncidents = (incidents.data ?? []).filter((incident) => incident.can_ho === apartment);
  const newestIncident = apartmentIncidents[0];
  // Cư dân nhận thêm cảnh báo ở hành lang chung (lối đi của mọi căn), đọc từ lịch sử sự cố của vị trí 0 để
  // có cả sự cố BQL vừa quyết định (hallwayAlerts). BQL đã thấy hành lang ở danh sách chờ duyệt.
  const showHallway = !isBql && apartment !== HALLWAY_POSITION;
  const hallwayHistory = usePolling(
    (signal) => getIncidentHistory({ apartment: HALLWAY_POSITION, status: "", from: "", to: "" }, signal, 5),
    LIVE_INTERVAL,
    showHallway,
  );
  const hallwayIncidents = showHallway ? hallwayAlerts(hallwayHistory.data ?? [], Date.now()) : [];
  const liveReading = liveRows?.[0];
  const currentReading = liveReading && !isTelemetryStale(liveReading.thoi_gian) ? liveReading : null;
  const severity = severityForApartment(newestIncident, liveReading);
  const guidance = severity;
  const highTelemetry = isAlertKey(severity.key);
  const critical = guidance.key === "khan_cap";

  let bannerTitle: string;
  let bannerDescription: string;

  if (stale && severity.key !== "an_toan" && severity.key !== "khong_du_du_lieu") {
    bannerTitle = "Mất tín hiệu sau cảnh báo";
    bannerDescription = `Mức cảnh báo cuối: ${severity.label}. Số đo đã quá 30 giây; chưa thể xác nhận tình trạng hiện tại. ${severity.description}`;
  } else if (highTelemetry) {
    bannerTitle = isBql && newestIncident
      ? `${apartmentIncidents.length} cảnh báo đang chờ duyệt`
      : newestIncident && !isBql
        ? `Cảnh báo an toàn tại ${positionName(apartment).toLowerCase()}`
        : "Số đo chạm ngưỡng nguy hiểm";
    bannerDescription = severity.description;
  } else if (newestIncident && severity.fromIncident) {
    bannerTitle = isBql
      ? `${apartmentIncidents.length} cảnh báo đang chờ duyệt`
      : `Cảnh báo an toàn tại ${positionName(apartment).toLowerCase()}`;
    bannerDescription = severity.description;
  } else if (replay || paused) {
    bannerTitle = replay ? "Đang xem lại số đo" : "Đã tạm dừng theo dõi số đo";
    bannerDescription = "Tiếp tục theo dõi trực tiếp để xem trạng thái hiện tại.";
  } else if (telemetryError) {
    bannerTitle = "Không tải được số đo mới";
    bannerDescription = "Hệ thống sẽ tự thử lại. Trạng thái căn hộ đang chờ xác nhận.";
  } else if (!latest) {
    bannerTitle = rows === null ? "Đang tải dữ liệu cảm biến" : "Chưa có dữ liệu cảm biến";
    bannerDescription = "Đang chờ số đo của căn hộ.";
  } else if (stale) {
    bannerTitle = "Chưa nhận được số đo mới";
    bannerDescription = "Số đo gần nhất đã quá 30 giây. Trạng thái căn hộ đang chờ dữ liệu mới từ cảm biến.";
  } else if (severity.key === "an_toan") {
    bannerTitle = `${positionName(apartment)} đang an toàn`;
    bannerDescription = severity.description;
  } else if (severity.key === "thap" || severity.key === "trung_binh") {
    bannerTitle = `${positionName(apartment)} cần theo dõi`;
    bannerDescription = severity.description;
  } else {
    bannerTitle = "Chưa đủ dữ liệu để kết luận";
    bannerDescription = severity.description;
  }

  const telemetryErrorCopy = telemetryError ? describeApiError(telemetryError) : null;
  // Chỉ hiện khung chờ khi căn này chưa từng tải được (vd căn ngoài danh bạ vừa chọn).
  const isInitialTelemetryLoad = rows === null && !telemetryError;

  return (
    <div className={critical ? "dashboard dashboard--emergency" : "dashboard"}>
      <div className="page-head">
        <div>
          {isBql ? <h2>{positionName(apartment)}</h2> : <h1>{positionName(apartment)}</h1>}
          <p className="page-head__subtitle">
            {isBql
              ? "Số đo và diễn biến cảm biến của căn hộ."
              : "Dữ liệu cảm biến mới nhất của căn hộ bạn đang xem."}
          </p>
        </div>
        <div className="section-head__actions stream-actions">
          <div className="page-head__meta">
            {telemetryLive ? <span className="live-dot" /> : null}
            {streamLabel}
          </div>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => {
            if (replay && replayEnded) {
              setReplay({ ...replay, index: 0 });
              setPaused(false);
            } else {
              if (!paused) setFrozen({ rows: liveRows, at: telemetry.lastUpdated });
              setPaused(!paused);
            }
          }}>
            {replayEnded ? "Phát lại từ đầu" : paused ? "Tiếp tục" : "Tạm dừng"}
          </button>
          {replay ? (
            <>
              <button type="button" className="btn btn--secondary btn--sm" disabled={replayEnded}
                onClick={() => setReplay({ ...replay, index: replay.index + 1 })}>Bước +3 giây</button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => {
                setReplay(null);
                recapture();
              }}>Về số đo mới nhất</button>
            </>
          ) : (
            <button type="button" className="btn btn--secondary btn--sm"
              disabled={!rows || rows.length < 2}
              onClick={() => {
                if (!rows) return;
                setReplay({ samples: [...rows].reverse(), index: 0 });
                setPaused(false);
              }}>Phát lại số đo</button>
          )}
        </div>
      </div>

      <StatusBanner
        severity={severity}
        title={bannerTitle}
        description={bannerDescription}
        updatedAt={severity.updatedAt ?? latest?.thoi_gian}
        right={
          isBql && apartmentIncidents.length > 0 ? (
            <span className="status-banner__count">
              <BellIcon size={15} />
              {apartmentIncidents.length} chờ duyệt
            </span>
          ) : !isBql || incidents.error || !incidents.data ? null : (
            <span className="status-banner__count status-banner__count--calm">
              <ShieldIcon size={15} />
              Không có cảnh báo chờ duyệt
            </span>
          )
        }
      />
      {newestIncident && !highTelemetry && !severity.fromIncident ? (
        <InlineNotice
          tone="warning"
          title={isBql ? "Còn sự cố chờ duyệt" : "Còn sự cố chưa xử lý"}
          message="Số đo hiện tại đã về mức an toàn hơn. Sự cố trước đó vẫn chờ BQL xử lý, không còn là trạng thái căn hộ lúc này."
        />
      ) : null}
      {hallwayIncidents.map((incident) => {
        const decided = incident.trang_thai !== "cho_phe_duyet";
        return (
          <InlineNotice
            key={incident.su_kien_id}
            tone={decided ? "warning" : "error"}
            title={decided
              ? `Cảnh báo ở hành lang chung · ${hallwayDecisionNote(incident)}`
              : "Cảnh báo ở hành lang chung"}
            message={incidentReason(incident.phan_tich)}
            actionLabel="Xem hướng dẫn xử lý"
            onAction={() => navigate(`/canh-bao/${incident.su_kien_id}`)}
          />
        );
      })}
      {!isBql && isAlertKey(guidance.key) ? (
        <section aria-label="Cảnh báo an toàn">
          <p className="resident-alert-reason" role="alert">
            {readingEvidence(currentReading) || (newestIncident ? incidentReason(newestIncident.phan_tich) : guidance.description)}
          </p>
          {/* Có sự cố thì dùng hướng dẫn theo loại sự cố backend soạn cho cư dân (gas khác cháy, ngập). */}
          <SafetyGuidance severity={guidance} advice={newestIncident?.tu_van} />
        </section>
      ) : null}

      {telemetryErrorCopy && !replay ? (
        <InlineNotice
          tone="error"
          title={telemetryErrorCopy.title}
          message={telemetryErrorCopy.message}
          actionLabel="Thử lại"
          onAction={recapture}
        />
      ) : null}

      {stale && latest && !paused && !replay ? (
        <InlineNotice
          tone="warning"
          title="Đang hiển thị số đo đã lưu"
          message={`Số đo cuối lúc ${formatDateTime(latest.thoi_gian)}. Dữ liệu sẽ tự cập nhật khi hệ thống nhận số đo mới.`}
          actionLabel="Tải lại"
          onAction={recapture}
        />
      ) : null}

      {!isBql && newestIncident ? (
        <AppLink href={`/canh-bao/${newestIncident.su_kien_id}`} className="btn btn--secondary">
          Xem cảnh báo và hướng dẫn xử lý
          <ChevronRightIcon size={15} />
        </AppLink>
      ) : null}

      <section className="section">
        <div className="section-head">
          <div>
            <p className="eyebrow">{replay ? `Phát lại bản ghi ${replay.index + 1}/${replay.samples.length}` : "Số đo hiện tại"}</p>
            <h2>Cảm biến · {positionName(apartment)}</h2>
          </div>
          <span className="section-head__meta">
            Đo lúc {formatDateTime(displayed?.thoi_gian)}
            {replay ? "" : ` · Tải lúc ${formatDateTime(lastUpdated?.toISOString())}`}
          </span>
        </div>

        <div className="sensor-grid">
          {isInitialTelemetryLoad ? (
            <SensorSkeletons />
          ) : (
            <>
              <SensorCard
                label="Nhiệt độ"
                value={formatNumber(displayed?.nhiet_do, 2)}
                unit="°C"
                icon={<FlameIcon size={20} />}
                tone={sensorTone("nhiet_do", displayed)}
                note={sensorDetectionNote("nhiet_do", displayed)}
              />
              <SensorCard
                label="Khói"
                value={formatNumber(displayed?.khoi)}
                unit="ppm"
                icon={<SmokeIcon size={20} />}
                tone={sensorTone("khoi", displayed)}
                note={sensorDetectionNote("khoi", displayed)}
              />
              <SensorCard
                label="Gas"
                value={formatNumber(displayed?.gas)}
                unit="%LEL"
                icon={<GasIcon size={20} />}
                tone={sensorTone("gas", displayed)}
                note={sensorDetectionNote("gas", displayed)}
              />
              <SensorCard
                label="Mức nước"
                value={formatNumber(displayed?.nuoc)}
                unit="cm"
                icon={<DropletIcon size={20} />}
                tone={sensorTone("nuoc", displayed)}
                note={sensorDetectionNote("nuoc", displayed)}
              />
            </>
          )}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <p className="eyebrow">Xu hướng</p>
            <h2>Diễn biến cảm biến</h2>
          </div>
          <span className="section-head__meta">
            {trendRows.length} số đo gần nhất
          </span>
        </div>

        {isInitialTelemetryLoad ? (
          <div className="panel">
            <LoadingSkeleton label="Đang tải lịch sử cảm biến" rows={4} />
          </div>
        ) : trendRows.length === 0 ? (
          <EmptyState
            title="Chưa có số đo cảm biến"
            message="Backend chưa có số đo cho căn hộ đang xem."
          />
        ) : (
          <div className="panel trend-panel">
            <TelemetryTrend rows={trendRows} samples={24} />
            {telemetryErrorCopy && !replay ? (
              <p className="trend-panel__note">
                Không làm mới được xu hướng. Đang giữ {trendRows.length} số đo của lần tải gần nhất.
              </p>
            ) : null}
          </div>
        )}
      </section>

      {!isBql ? (
        <section className="section">
          <ResidentAlertHistory apartment={apartment} />
          {!isAlertKey(guidance.key) ? <SafetyGuidance severity={guidance} /> : null}
        </section>
      ) : null}

    </div>
  );
}

function PendingAlerts({ incidents }: { incidents: PollingState<Incident[]> }) {
  const [apartmentFilter, setApartmentFilter] = useState("all");
  const byId = new Map<number, Incident>();
  for (const item of incidents.data ?? []) {
    byId.set(item.su_kien_id, item);
  }
  const allIncidents = [...byId.values()];
  const apartments = [...new Set(allIncidents.map((item) => item.can_ho))].sort();
  const filteredIncidents = apartmentFilter === "all"
    ? allIncidents
    : allIncidents.filter((item) => item.can_ho === apartmentFilter);
  const incidentsErrorCopy = incidents.error ? describeApiError(incidents.error) : null;
  const isInitialIncidentLoad = incidents.loading && !incidents.data;
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>Cảnh báo đang chờ duyệt</h2>
        </div>
        <div className="section-head__actions">
            <label className="select-field">
              <span>Lọc vị trí</span>
              <select
                value={apartmentFilter}
                onChange={(event) => setApartmentFilter(event.target.value)}
              >
                <option value="all">Tất cả vị trí</option>
                {apartments.map((item) => (
                  <option key={item} value={item}>
                    {positionName(item)}
                  </option>
                ))}
              </select>
            </label>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={incidents.refresh}
          >
            <RefreshIcon size={15} />
            Làm mới
          </button>
        </div>
      </div>

      {incidentsErrorCopy && !incidents.data ? (
        <ErrorState
          title={incidentsErrorCopy.title}
          message={incidentsErrorCopy.message}
          onRetry={incidents.refresh}
        />
      ) : isInitialIncidentLoad ? (
        <div className="incident-grid">
          <PendingSkeletons />
        </div>
      ) : filteredIncidents.length === 0 ? (
        <EmptyState
          title="Không có cảnh báo đang chờ duyệt"
          message="Danh sách tự cập nhật mỗi 3 giây. Sự cố đã duyệt hoặc từ chối sẽ không còn trong danh sách này."
          icon={<ShieldIcon size={26} />}
        />
      ) : (
        <div className="incident-grid">
          {filteredIncidents.map((incident) => (
            <PendingIncidentCard key={incident.su_kien_id} incident={incident} />
          ))}
        </div>
      )}

      {incidentsErrorCopy && incidents.data ? (
        <InlineNotice
          tone="warning"
          title="Không làm mới được danh sách chờ duyệt"
          message="Đang hiển thị lần tải gần nhất. Thử lại để cập nhật."
          actionLabel="Thử lại"
          onAction={incidents.refresh}
        />
      ) : null}
    </section>

  );
}

function ResidentAlertHistory({ apartment }: { apartment: string }) {
  // Không chỉ định vị trí: backend trả của căn cư dân và hành lang chung.
  const history = usePolling(
    (signal) => getIncidentHistory({ apartment: "", status: "", from: "", to: "" }, signal, 5),
    15000,
  );
  const items = (history.data ?? []).filter(
    (item) => item.can_ho === apartment || item.can_ho === HALLWAY_POSITION,
  );
  return (
    <section className="panel" aria-labelledby="resident-history-title">
      <div className="panel__head">
        <h2 id="resident-history-title">Cảnh báo gần đây · {positionName(apartment)} và hành lang chung</h2>
      </div>
      {history.loading ? <LoadingSkeleton label="Đang tải cảnh báo gần đây" rows={2} /> : null}
      {history.error ? (
        <InlineNotice tone="warning" title="Chưa tải được lịch sử cảnh báo"
          message={describeApiError(history.error).message} actionLabel="Thử lại" onAction={history.refresh} />
      ) : null}
      {items.length ? (
        <ul className="guidance-list">
          {items.map((item) => (
            <li key={item.su_kien_id}>
              <strong>{formatDateTime(item.bang_chung[0]?.thoi_gian)}</strong>
              {" · "}{positionName(item.can_ho)} · {incidentReason(item.phan_tich)}
              {" · "}<AppLink href={`/canh-bao/${item.su_kien_id}`}>
                Xem hướng dẫn
              </AppLink>
            </li>
          ))}
        </ul>
      ) : history.data ? <p className="field-note">Chưa ghi nhận cảnh báo cho căn hộ và hành lang chung.</p> : null}
    </section>
  );
}
