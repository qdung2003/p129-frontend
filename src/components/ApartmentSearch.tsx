import { useState, type FormEvent } from "react";
import { describeApiError, getApartmentReadings } from "../api/client";
import type { Incident, TelemetryRow } from "../api/types";
import { usePolling, type PollingState } from "../hooks/usePolling";
import { ALL_POSITIONS, formatNumber, isTelemetryStale, positionName } from "../lib/format";
import { severityFromTelemetry } from "../lib/severity";
import { ErrorState, LoadingSkeleton } from "./states";

type StatusFilter = "all" | "attention" | "safe";

function searchCode(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase()
    .replace(/^(?:TOA(?:\s+NHA)?|PHONG|CAN\s+HO)\s+/, "")
    .replace(/[\s-]/g, "");
}

interface RoomSelection {
  apartment: string | null;
  onSelect: (apartment: string) => void;
  incidents: Incident[];
}

function RoomResults({
  rows, query, status, apartment, onSelect,
}: RoomSelection & { rows: TelemetryRow[]; query: string; status: StatusFilter }) {
  const severityFor = (row: TelemetryRow) =>
    severityFromTelemetry(isTelemetryStale(row.thoi_gian) ? null : row);
  const results = rows.filter((row) => {
    const code = searchCode(row.can_ho);
    const matches = /^\d/.test(query) ? code.endsWith(query) : code.startsWith(query);
    const tone = severityFor(row).tone;
    return matches && (status === "all" || (status === "safe" ? tone === "safe" : tone === "watch" || tone === "alert"));
  });

  return (
    <>
      <p className="field-note" role="status">
        {results.length ? `${results.length} vị trí` : "Chưa tìm thấy vị trí phù hợp."}
      </p>
      {results.length ? (
        <ul className="room-results">
          {results.map((row) => {
            const severity = severityFor(row);
            const active = apartment === row.can_ho;
            return (
              <li key={row.can_ho}>
                <button type="button" className={`btn ${active ? "btn--primary" : "btn--secondary"}`}
                  aria-pressed={active} onClick={() => onSelect(row.can_ho)}>
                  <strong>{positionName(row.can_ho)}</strong>
                  <span className={`pill pill--${severity.tone} severity--${severity.key}`}>{severity.shortLabel}</span>
                  <small>{formatNumber(row.nhiet_do)} °C · Khói {formatNumber(row.khoi)} ppm · Gas {formatNumber(row.gas)} %LEL · Nước {formatNumber(row.nuoc)} cm</small>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}
function BuildingResults({ prefix, status, ...selection }: RoomSelection & { prefix: string; status: StatusFilter }) {
  const search = usePolling((signal) => getApartmentReadings(signal, prefix), 30000);
  if (!search.data && search.loading) return <LoadingSkeleton label="Đang tìm căn hộ trong tòa" rows={2} />;
  if (search.error) {
    const copy = describeApiError(search.error);
    return <ErrorState title="Chưa tải được số đo theo tòa" message={copy.message} onRetry={search.refresh} />;
  }
  return <RoomResults {...selection} rows={search.data ?? []} query="" status={status} />;
}

export function ApartmentSearch({ directory, ...selection }: RoomSelection & { directory: PollingState<TelemetryRow[]> }) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [building, setBuilding] = useState(false);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [invalid, setInvalid] = useState(false);
  // "0" = hành lang chung của 4 căn: BQL cũng phải thấy trạng thái và sự cố ở đây.
  const byApartment = new Map(directory.data?.map((row) => [row.can_ho, row]));
  const rows = [...new Set([...ALL_POSITIONS, ...byApartment.keys()])].map((number) =>
    byApartment.get(number) ?? { can_ho: number, thoi_gian: "", nhiet_do: null, khoi: null, gas: null, nuoc: null },
  );
  const hasBuilding = rows.some((row) => searchCode(row.can_ho).startsWith(query));

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = searchCode(draft);
    const isInvalid = Boolean(normalized && !/^[A-Z0-9]+$/.test(normalized));
    setInvalid(isInvalid);
    if (isInvalid) return;

    const byBuilding = /^[A-Z]+$/.test(normalized) || /^to[aà]\s/i.test(draft.trim());
    setQuery(normalized);
    setBuilding(byBuilding);
  };

  return (
    <section className="panel location-search" aria-labelledby="location-search-title">
      <div className="panel__head">
        <h2 id="location-search-title">Tất cả vị trí</h2>
      </div>
      <form role="search" className="location-search__form" onSubmit={search}>
        <label className="field">
          <span>Tìm phòng hoặc tòa</span>
          <input type="search" value={draft} maxLength={32} placeholder="Ví dụ 2 (căn hộ) hoặc 0 (hành lang)"
            aria-invalid={invalid} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button type="submit" className="btn btn--primary">Tìm kiếm</button>
        {query ? <button type="button" className="btn btn--ghost" onClick={() => {
          setDraft(""); setQuery(""); setBuilding(false); setInvalid(false);
        }}>Xóa tìm kiếm</button> : null}
          <label className="field">
            <span>Trạng thái số đo</span>
            <select value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
              <option value="all">Tất cả</option>
              <option value="attention">Cần theo dõi</option>
              <option value="safe">Bình thường</option>
            </select>
          </label>
      </form>
      {invalid ? <p className="field-note" role="alert">Nhập mã gồm chữ và số, ví dụ căn hộ 2.</p> : null}
      {building && query && !hasBuilding && !directory.loading ? (
        <BuildingResults {...selection} key={query} prefix={query} status={status} />
      ) : directory.loading && !directory.data ? (
        <LoadingSkeleton label="Đang tải danh sách căn hộ" rows={2} />
      ) : directory.error && !directory.data ? (
        <ErrorState title="Chưa tải được danh sách căn hộ"
          message={describeApiError(directory.error).message} onRetry={directory.refresh} />
      ) : (
        <RoomResults {...selection} rows={rows} query={query} status={status} />
      )}
    </section>
  );
}
