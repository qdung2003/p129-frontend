import type { Incident } from "../api/types";
import { formatProposals, positionName } from "../lib/format";
import { incidentReason, readingEvidence } from "../lib/incidentReason";
import { pendingIncidentTiming, severityFromIncident } from "../lib/severity";
import { AppLink } from "../router";
import { ChevronRightIcon } from "./icons";
import { HitlDeadline } from "./incident";

export function PendingIncidentCard({ incident }: { incident: Incident }) {
  const severity = severityFromIncident(incident);

  return (
    <AppLink
      href={`/canh-bao/${incident.su_kien_id}`}
      className={`incident-card incident-card--${severity.tone}`}
      aria-label={`Xem sự cố ${incident.su_kien_id} ở ${positionName(incident.can_ho).toLowerCase()}`}
    >
      <div className="incident-card__top">
        <span className={`pill pill--${severity.tone} severity--${severity.key}`}>{severity.label}</span>
        <span className="incident-card__id">#{incident.su_kien_id}</span>
      </div>
      <h3>{positionName(incident.can_ho)}</h3>
      <p className="incident-card__reason">
        {incident.bang_chung.map(readingEvidence).find(Boolean) || incidentReason(incident.phan_tich)}
      </p>
      <div className="incident-card__meta">
        <span>{pendingIncidentTiming(incident)}</span>
        <span>{formatProposals(incident.hanh_dong_de_xuat)}</span>
      </div>
      <HitlDeadline incident={incident} />
      <span className="incident-card__cta">
        Xem và duyệt
        <ChevronRightIcon size={16} />
      </span>
    </AppLink>
  );
}
