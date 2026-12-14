import { useState } from "react";
import { describeApiError, getApartmentReadings, getMoPhong, setMoPhong } from "../api/client";
import type { MoPhongStatus } from "../api/client";
import { DropletIcon, FlameIcon, GasIcon, SmokeIcon } from "../components/icons";
import { SensorCard } from "../components/SensorCard";
import { InlineNotice } from "../components/states";
import { usePolling } from "../hooks/usePolling";
import { ALL_POSITIONS, formatDateTime, formatNumber, isTelemetryStale, positionName } from "../lib/format";
import { AppLink } from "../router";
import { useRole } from "../state/role";

const sensors = [
  { key: "nhiet_do", label: "Nhiệt độ", unit: "°C", Icon: FlameIcon },
  { key: "khoi", label: "Khói", unit: "ppm", Icon: SmokeIcon },
  { key: "gas", label: "Gas", unit: "%LEL", Icon: GasIcon },
  { key: "nuoc", label: "Mực nước", unit: "cm", Icon: DropletIcon },
] as const;

const MUC: { key: MoPhongStatus["muc"]; label: string }[] = [
  { key: "thap", label: "Thấp" },
  { key: "trung_binh", label: "Trung bình" },
  { key: "cao", label: "Cao" },
  { key: "khan_cap", label: "Khẩn cấp" },
];

const MUC_LABEL: Record<MoPhongStatus["muc"], string> = {
  thap: "Thấp",
  trung_binh: "Trung bình",
  cao: "Cao",
  khan_cap: "Khẩn cấp",
};

export function MqttDemoPage() {
  const { apartment, isBql } = useRole();
  const positions = isBql ? ALL_POSITIONS : [apartment];
  const [position, setPosition] = useState(apartment);
  const [busy, setBusy] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const { data, error, loading, refresh } = usePolling(getApartmentReadings, 2000);
  const moPhong = usePolling(getMoPhong, 2000);
  const reading = data?.find((row) => row.can_ho === position);
  const live = !error && reading && !isTelemetryStale(reading.thoi_gian);
  const running = moPhong.data?.chay === true;
  const ramping = running && (moPhong.data?.can_ho.length ?? 0) > 0;
  const mucDangChay = ramping ? moPhong.data?.muc : undefined;

  const gui = async (chay: boolean, muc?: MoPhongStatus["muc"]) => {
    setBusy(true);
    setSimError(null);
    try {
      await setMoPhong({
        chay,
        can_ho: chay && muc ? [position] : [],
        muc: muc ?? "thap",
      });
      await moPhong.refresh();
    } catch (err) {
      setSimError(describeApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <AppLink href="/" className="btn btn--secondary btn--sm">Về dashboard</AppLink>
      <h1>Mô phỏng cảm biến</h1>
      <p>Bốn nút mức: Thấp, Trung bình, Cao, Khẩn cấp. Backend gửi số đo mỗi giây.</p>
      <label>
        Vị trí{" "}
        <select value={position} onChange={(event) => setPosition(event.target.value)}>
          {positions.map((value) => <option key={value} value={value}>{positionName(value)}</option>)}
        </select>
      </label>
      {isBql ? (
        <section className="panel" style={{ marginTop: "1rem" }}>
          <div className="panel__head"><h3>Mức mô phỏng</h3></div>
          <p>Chọn mức cho vị trí đang xem. Số đo tăng tới đỉnh rồi giữ.</p>
          <div className="sensor-grid" style={{ margin: "0.75rem 0" }}>
            {MUC.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className={mucDangChay === key ? "btn btn--primary" : "btn btn--secondary"}
                disabled={busy}
                onClick={() => void gui(true, key)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void gui(true)}>
            Trở về số đo nền an toàn
          </button>{" "}
          <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void gui(false)}>
            Dừng
          </button>
          {running ? (
            <p role="status">
              Backend đang gửi{ramping ? ` · ${MUC_LABEL[moPhong.data?.muc ?? "thap"]} ở ${moPhong.data?.can_ho.map(positionName).join(", ")}` : " nền an toàn"}
              {` · ${moPhong.data?.so_ban_tin ?? 0} bản tin`}.
            </p>
          ) : (
            <p role="status">Mô phỏng đang tắt.</p>
          )}
          {simError ? <InlineNotice tone="warning" title="Không điều khiển được mô phỏng" message={simError} /> : null}
        </section>
      ) : (
        <p>Cư dân chỉ xem số đo; BQL chọn mức trên trang này.</p>
      )}
      {loading ? <p role="status">Đang chờ dữ liệu cảm biến…</p> : null}
      {!loading && !live ? (
        <InlineNotice tone="warning" title="Chưa nhận được bản tin mới" actionLabel="Thử lại" onAction={refresh} />
      ) : null}
      {live ? <p>Cập nhật {formatDateTime(reading.thoi_gian)}</p> : null}
      <div className="sensor-grid">
        {sensors.map(({ key, label, unit, Icon }) => (
          <SensorCard key={key} label={label} value={formatNumber(live ? reading[key] : null, 2)} unit={unit} icon={<Icon />} />
        ))}
      </div>
    </div>
  );
}
