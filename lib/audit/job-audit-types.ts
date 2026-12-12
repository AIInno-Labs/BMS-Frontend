export type JobAuditIcon = "clock" | "ai" | "check" | "warn";

/**
 * One line of the activity trail, shown as
 * `title — details suffix`: `details` sits behind a "…" toggle.
 */
export interface JobAuditEntry {
  id: string;
  icon: JobAuditIcon;
  /** The event, e.g. "Document uploaded" or "Status changed: Pending → Ready". */
  title: string;
  /** Technical detail of the event; collapsed to "…" until clicked. */
  details?: string;
  /** Who did it, e.g. "(Tony Stark, MANAGER_001)"; shown after the details. */
  suffix?: string;
  timestamp: string;
  /** ISO sort key */
  at: string;
}
