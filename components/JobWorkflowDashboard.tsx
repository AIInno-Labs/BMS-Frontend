"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronUp,
  CircleCheckBig,
  CircleDollarSign,
  MessageSquare,
  Download,
  Loader2,
  History,
  Mail,
  Package,
  PauseCircle,
  Phone,
  Plus,
  Settings,
  Upload,
  StickyNote,
  User,
  UserX,
  X,
} from "lucide-react";
import { ActivityAuditTrail } from "@/components/ActivityAuditTrail";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { InlineLoading } from "@/components/ui/Loading";
import { DocumentPreviewModal } from "@/components/DocumentPreviewModal";
import { JobNotesChatDrawer } from "@/components/JobNotesChatDrawer";
import { RaisedBySelect } from "@/components/RaisedBySelect";
import { JobTimelineAnalytics } from "@/components/JobTimelineAnalytics";
import { JobWorkflowExtrasSection } from "@/components/JobWorkflowExtrasSection";
import { OrderNumberField } from "@/components/OrderNumberField";
import { BackToJobsLink } from "@/components/BackToJobsLink";
import { WidgetCard } from "@/components/JobWidgetCard";
import {
  EditModal,
  ModalCatalogField,
  ModalField,
} from "@/components/JobEditModal";
import { JobStatusCard } from "@/components/JobStatusCard";
import { JobDocumentRevisionsCard } from "@/components/JobDocumentRevisionsCard";
import { ensurePrintDetails } from "@/lib/jobCardFormDefaults";
import {
  CONFIGURABLE_TIMELINE_STAGE_IDS,
  SELECTABLE_SUBSTAGES,
  TIMELINE_STAGES,
  type TimelineStageId,
  selectedTimelineStageIds,
  stageKeysForManualSelection,
} from "@/lib/jobTimelineAnalytics";
import {
  applyJobStageSelection,
  deleteJobDocument,
  markJobReady,
  downloadJobDocument,
  listJobDocuments,
  listJobStages,
  replaceJobInventory,
  updateJobPayment,
  uploadJobDocument,
} from "@/lib/frp/api";
import {
  ensureWorkflowExtras,
  JOB_TYPE_OPTIONS,
} from "@/lib/jobWorkflowExtras";
import { JOB_FILE_FOLDERS, type JobFileFolder } from "@/lib/jobFileFolders";
import {
  normalizeJobFiles,
  sortJobFiles,
  type JobFileRecord,
  type JobFileSortMode,
} from "@/lib/jobFilesSort";
import { isManualPoDocument, poDocumentDisplayName } from "@/lib/poLineItems";
import { formatShortDate, jobPriorities } from "@/lib/mockData";
import { useAuth } from "@/context/AuthContext";
import { ACCESS_KEYS } from "@/lib/frp/access";
import {
  combineCatalogMaterialGrade,
  combineCatalogSize,
  getCatalogColourOptions,
  getCatalogDesc2Options,
  getCatalogDesc3Options,
  getCatalogProductGroups,
  getCatalogProfileTypes,
  getCatalogResinOptions,
  matchingCatalogItems,
  resolveCatalogItem,
  resolveCatalogSizeParts,
  splitCatalogMaterialGrade,
  splitCatalogSize,
  type InventoryCatalogEntry,
  type InventoryCatalogItem,
} from "@/lib/frp/inventory-catalog";
import { useInventoryCatalog } from "@/lib/frp/inventory-catalog-store";
import {
  type FrpJobDocumentDTO,
  type FrpJobStageDTO,
  type JobUpdateAuditAction,
  jobInventoryLineToUi,
} from "@/lib/frp/job-mapper";
import type {
  Job,
  JobInventoryLine,
  JobPriority,
  JobWorkflowExtras,
} from "@/lib/types";
import {
  getAssignableWorkers,
  getWorkerDisplayName,
  resolveWorkerNameFromId,
} from "@/lib/workers";
import { isCancelledJob, isOnHoldJob } from "@/lib/frp/job-status";
import { jobStatusText } from "@/lib/jobDisplayStage";
import {
  CASH_PAYMENT_BLOCK_MESSAGE,
  isJobLockedForCashPayment,
} from "@/lib/frp/job-cash-payment-gate";

interface JobWorkflowDashboardProps {
  job: Job;
  isSaving: boolean;
  isExporting?: boolean;
  isExportingLoc?: boolean;
  saveError: string | null;
  saveSuccess?: boolean;
  /** Export succeeded but something required was still blank — shown amber. */
  saveWarning?: string | null;
  /** Pauses/resumes the success banner's auto-dismiss countdown on hover. */
  onSaveSuccessMouseEnter?: () => void;
  onSaveSuccessMouseLeave?: () => void;
  auditRefreshKey?: number;
  onPrint: () => void;
  onPrintLoc?: () => void;
  /** Dismisses the save error / success banner (the X button). */
  onDismissMessage?: () => void;
  /** Soft-cancel the job (DELETE /jobs/{id}). Prefer over status patch. */
  onCancelJob?: () => Promise<void>;
  /** Un-cancels the job (PUT /jobs/{id}/restore). */
  onRestoreJob?: () => Promise<void>;
  onSavePatch: (
    patch: Partial<Job>,
    options?: { audit?: JobUpdateAuditAction; auditDetail?: string | null }
  ) => Promise<void>;
  /**
   * Change only the job's status (e.g. the "Ready to Manufacture" checkbox).
   * Sends a minimal request instead of resending the whole job through
   * `onSavePatch`, so unrelated bad data elsewhere on the job can't block it.
   */
  onStatusChange: (status: Job["status"]) => Promise<void>;
  /** Refetch the job after a stage change so the page reflects the new status. */
  onJobChanged?: () => void | Promise<void>;
}

/**
 * The checklist comes from the server now, labels and all — it owns the five
 * values its CHECK constraint accepts, so the client keeping a parallel copy
 * could only ever drift from it.
 */

type JobFile = JobFileRecord;

const SHAREPOINT_POLL_INTERVAL_MS = 10_000;
const SHAREPOINT_PENDING_TIMEOUT_MS = 90_000;
const SHAREPOINT_FAILED_HINT =
  "SharePoint did not store this file. Delete it and upload again.";

function formatDocUploadedAt(iso?: string): {
  time: string;
  uploadedAt?: number;
} {
  if (!iso) return { time: "Uploaded" };
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { time: iso.slice(0, 10) };
  return { time: formatShortDate(iso.slice(0, 10)), uploadedAt: ms };
}

function documentTypeLabel(doc: FrpJobDocumentDTO): string {
  if (doc.milestoneStageName?.trim()) return doc.milestoneStageName.trim();
  switch (doc.documentType) {
    case "DRAWING":
      return "Drawing";
    case "PRODUCTION":
      return "Production";
    case "QC":
      return "QC";
    default:
      return "Other";
  }
}

function docToFileRecord(doc: FrpJobDocumentDTO): JobFile {
  const when = formatDocUploadedAt(doc.uploadedAt);
  return {
    name: poDocumentDisplayName(doc, undefined, "Untitled"),
    category: documentTypeLabel(doc),
    time: when.time,
    uploadedAt: when.uploadedAt,
    documentId: doc.id,
    documentType: doc.documentType,
    milestoneStageKey: doc.milestoneStageKey ?? null,
    isManualEntry: isManualPoDocument(doc),
    reviewStatus: doc.status,
    storageStatus: doc.storageStatus,
    remarks: doc.remarks ?? null,
  };
}

type InventoryDraftLine = JobInventoryLine & { localKey: string };

function newInventoryKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyInventoryLine(): InventoryDraftLine {
  return {
    category: "",
    profileType: "",
    size: "",
    materialGrade: "",
    quantity: 1,
    localKey: newInventoryKey(),
  };
}

function toInventoryDraft(lines: JobInventoryLine[]): InventoryDraftLine[] {
  return lines.map((line) => ({
    ...line,
    localKey: line.id != null ? `saved-${line.id}` : newInventoryKey(),
  }));
}

function buildInventoryReplacePayload(
  draft: InventoryDraftLine[],
  catalog: InventoryCatalogItem[]
):
  | {
      ok: true;
      resolved: Array<{ masterInventoryId: number; quantity: number }>;
    }
  | { ok: false; error: string; localKey: string | null } {
  const filled = draft.filter((item) => !isBlankInventoryLine(item));
  const qtyInvalid = filled.find(
    (item) => !isValidInventoryQuantity(item.quantity)
  );
  if (qtyInvalid) {
    return {
      ok: false,
      error: "Quantity must be at least 1.",
      localKey: qtyInvalid.localKey,
    };
  }

  const unmatched = filled.find((item) => {
    if (
      item.masterInventoryId != null &&
      catalog.some((c) => c.id === item.masterInventoryId)
    ) {
      return false;
    }
    return matchingCatalogItems(catalog, item).length !== 1;
  });
  if (unmatched) {
    return {
      ok: false,
      error:
        "Each inventory line must match one catalog item. Finish the dropdowns on the highlighted line.",
      localKey: unmatched.localKey,
    };
  }

  const resolved = filled.map((line) => {
    if (
      line.masterInventoryId != null &&
      catalog.some((c) => c.id === line.masterInventoryId)
    ) {
      return {
        masterInventoryId: line.masterInventoryId,
        quantity: line.quantity!,
      };
    }
    const match = resolveCatalogItem(catalog, line);
    return {
      masterInventoryId: match!.id,
      quantity: line.quantity!,
    };
  });

  const masterIds = resolved.map((row) => row.masterInventoryId);
  if (new Set(masterIds).size !== masterIds.length) {
    return {
      ok: false,
      error:
        "The same catalog item cannot be added twice. Combine the quantities on one line.",
      localKey: null,
    };
  }

  return { ok: true, resolved };
}

function isInventoryLineIncomplete(
  item: JobInventoryLine,
  catalog: {
    productGroup: string;
    profileType: string;
    meshSpec: string;
    dimension: string;
    resin: string;
    colour: string;
  }[]
): boolean {
  if (!isValidInventoryQuantity(item.quantity)) return true;
  return matchingCatalogItems(catalog, item).length !== 1;
}

/** Short label for an inventory row in the add/edit modal — product identity,
 *  not "Line 1". Falls back to resin/material, then placeholders while empty. */
function inventoryLineTitle(item: JobInventoryLine): string {
  const group = item.category?.trim();
  const profile = item.profileType?.trim();
  if (group && profile) return `${group} · ${profile}`;
  if (group) return group;
  if (profile) return profile;
  const { resin } = splitCatalogMaterialGrade(item.materialGrade ?? "");
  if (resin) return resin;
  if (isBlankInventoryLine(item)) return "New item";
  return "Select product";
}

/** One-line summary shown for a collapsed draft row — everything worth
 *  seeing at a glance without expanding it back out. */
function summarizeInventoryLine(item: JobInventoryLine): string {
  const { meshSpec, dimension } = splitCatalogSize(item.size ?? "");
  const { resin, colour } = splitCatalogMaterialGrade(item.materialGrade ?? "");
  const details = [meshSpec, dimension, resin, colour]
    .filter(Boolean)
    .join(" · ");
  const qty =
    item.quantity != null && item.quantity >= 1 ? `Qty ${item.quantity}` : null;
  return [details, qty].filter(Boolean).join(" — ");
}

const INVENTORY_TABLE_HEADERS = [
  "Product Group",
  "Attribute 1",
  "Attribute 2",
  "Attribute 3",
  "Resin / Material",
  "Primary Colour",
  "Qty",
] as const;

function inventoryCell(value: string | number | null | undefined): string {
  if (value == null) return "—";
  const text = String(value)
    .replace(/\s*\(not in catalog\)\s*/gi, "")
    .trim();
  return text || "—";
}

function isBlankInventoryLine(item: JobInventoryLine): boolean {
  return (
    !item.category?.trim() &&
    !item.profileType?.trim() &&
    !item.size?.trim() &&
    !item.materialGrade?.trim()
  );
}

function isValidInventoryQuantity(qty: number | null | undefined): boolean {
  return qty != null && qty >= 1;
}

function parseInventoryQuantity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function patchInventoryLine(
  lines: InventoryDraftLine[],
  localKey: string,
  patch: Partial<JobInventoryLine>
): InventoryDraftLine[] {
  return lines.map((row) =>
    row.localKey === localKey ? { ...row, ...patch } : row
  );
}

/** Fill any empty catalog dropdown that has exactly one option. */
function autoFillInventoryLine(
  item: InventoryDraftLine,
  catalog: InventoryCatalogEntry[]
): InventoryDraftLine {
  let next: InventoryDraftLine = { ...item };
  const group = next.category ?? "";
  const groups = getCatalogProductGroups(catalog);
  if (!group.trim() && groups.length === 1) {
    next = {
      ...next,
      category: groups[0],
      profileType: "",
      size: "",
      materialGrade: "",
      masterInventoryId: undefined,
    };
  }

  const attr1 = getCatalogProfileTypes(catalog, next.category ?? "");
  if (
    (next.category ?? "").trim() &&
    !(next.profileType ?? "").trim() &&
    attr1.length === 1
  ) {
    next = {
      ...next,
      profileType: attr1[0],
      size: "",
      materialGrade: "",
      masterInventoryId: undefined,
    };
  }

  const { meshSpec, dimension } = splitCatalogSize(next.size ?? "");
  const attr2 = getCatalogDesc2Options(
    catalog,
    next.category ?? "",
    next.profileType ?? ""
  );
  if (
    (next.category ?? "").trim() &&
    (next.profileType ?? "").trim() &&
    !meshSpec.trim() &&
    attr2.length === 1
  ) {
    next = {
      ...next,
      size: combineCatalogSize(attr2[0], ""),
      materialGrade: "",
    };
  }

  const sizeAfterAttr2 = resolveCatalogSizeParts(
    catalog,
    next.category ?? "",
    next.profileType ?? "",
    next.size ?? ""
  );
  const attr3 = getCatalogDesc3Options(
    catalog,
    next.category ?? "",
    next.profileType ?? "",
    sizeAfterAttr2.meshSpec
  );
  if (
    (next.category ?? "").trim() &&
    (next.profileType ?? "").trim() &&
    !sizeAfterAttr2.dimension.trim() &&
    attr3.length === 1
  ) {
    next = {
      ...next,
      size: combineCatalogSize(sizeAfterAttr2.meshSpec, attr3[0]),
      materialGrade: "",
    };
  }

  const sizeForMaterial = resolveCatalogSizeParts(
    catalog,
    next.category ?? "",
    next.profileType ?? "",
    next.size ?? ""
  );
  const sizeKey = combineCatalogSize(
    sizeForMaterial.meshSpec,
    sizeForMaterial.dimension
  );
  // Rewrite legacy size encodes so resin/colour lookups and save stay in sync.
  if (sizeKey && sizeKey !== (next.size ?? "")) {
    next = { ...next, size: sizeKey };
  }

  const { resin } = splitCatalogMaterialGrade(next.materialGrade ?? "");
  const resins = getCatalogResinOptions(
    catalog,
    next.category ?? "",
    next.profileType ?? "",
    sizeKey || (next.size ?? "")
  );
  if (!resin.trim() && resins.length === 1) {
    next = { ...next, materialGrade: resins[0] };
  }

  const grade = splitCatalogMaterialGrade(next.materialGrade ?? "");
  const colours = getCatalogColourOptions(
    catalog,
    next.category ?? "",
    next.profileType ?? "",
    sizeKey || (next.size ?? ""),
    grade.resin
  );
  if (!grade.colour.trim() && colours.length === 1) {
    next = {
      ...next,
      materialGrade: combineCatalogMaterialGrade(grade.resin, colours[0]),
    };
  }

  return next;
}

/** A `selectedItems` row's display fields — raw Quotient `selected_items` shape.
 *  `job.selectedItems` starts as the quote's own selected_items for a
 *  quote-derived job (set at creation, QuotientEventProcessor.createJobIfAbsent)
 *  and gets overwritten with the approved PO's line items once one lands
 *  (JobDocumentServiceImpl.applyApprovedPoToJob) — one evolving field, so
 *  reading it directly always shows the current authoritative item list. */
/** Matches PoManualEntryFields.tsx's CURRENCY_OPTIONS. Falls back to the
 *  raw ISO code for anything not in this list. */
const CURRENCY_SYMBOLS: Record<string, string> = {
  AUD: "A$",
  USD: "US$",
  NZD: "NZ$",
  GBP: "£",
  EUR: "€",
  INR: "₹",
  SAR: "SAR",
  AED: "AED",
  CAD: "C$",
};

function orderItemFields(item: Record<string, unknown>): {
  code: string;
  name: string;
  qty: string;
  price: string;
} {
  const str = (v: unknown) =>
    v === null || v === undefined || v === "" ? "—" : String(v);
  // sourceCode: manual/PO-entered rows (lib/poLineItems.ts). item_code/itemCode:
  // Quotient's own selected_items shape.
  const priceRaw = item.unit_price ?? item.unitPrice ?? item.price;
  return {
    code: str(item.sourceCode ?? item.item_code ?? item.itemCode),
    name: str(item.heading ?? item.description),
    qty: str(item.quantity),
    price: typeof priceRaw === "number" ? priceRaw.toFixed(2) : str(priceRaw),
  };
}

/** Top-level milestones only (same set Status Control offers), excluding draft. */
function asMilestones(stages: FrpJobStageDTO[]): FrpJobStageDTO[] {
  return stages
    .filter((m) => m.stageKey !== "draft" && m.id != null)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/**
 * The Job Stage Setting modal's tick state, read off the job's real stage tree.
 *
 * A stage is ticked (enabled) when it is not disabled. Unticked = disabled.
 * Opening the modal reflects what the job actually has — whether that came
 * from this modal or from Project Requirements.
 */
function stageDraftFromTree(
  tree: FrpJobStageDTO[]
): Record<string, string[]> {
  const draft: Record<string, string[]> = {};
  for (const stageId of CONFIGURABLE_TIMELINE_STAGE_IDS) {
    draft[stageId] = [];
  }
  for (const milestone of tree) {
    const key = milestone.stageKey;
    if (!key || !(key in draft)) continue;
    if (milestone.disabled) continue; // whole milestone switched off

    const children = milestone.children ?? [];
    draft[key] = children.length
      ? children
          .filter((op) => !op.disabled && op.stageKey)
          .map((op) => op.stageKey as string)
      : [key];
  }
  return draft;
}

export function JobWorkflowDashboard({
  job,
  isSaving,
  isExporting = false,
  isExportingLoc = false,
  saveError,
  saveSuccess,
  saveWarning,
  onSaveSuccessMouseEnter,
  onSaveSuccessMouseLeave,
  auditRefreshKey = 0,
  onPrint,
  onPrintLoc,
  onDismissMessage,
  onCancelJob,
  onRestoreJob,
  onSavePatch,
  onStatusChange,
  onJobChanged,
}: JobWorkflowDashboardProps) {
  const { can } = useAuth();
  const cancelled = isCancelledJob(job.status);
  const cashPaymentLocked = isJobLockedForCashPayment(job);
  const onHold = isOnHoldJob(job.status);
  const editsBlocked = cancelled || cashPaymentLocked || onHold;
  // Quote-derived jobs land with no documents attached yet — nudge the user
  // to upload them while the job is still in the draft stage. Dismissal is
  // local-only (not persisted), so it reappears on every fresh visit to the
  // job while it's still a quote-origin draft, whether dismissed before or not.
  const isQuoteDraft = job.origin === "QUOTE" && job.currentStageKey === "draft";
  const [draftBannerDismissed, setDraftBannerDismissed] = useState(false);
  // No stage/status condition here on purpose — just whether the job has an
  // assignee. Dismissal is local-only, so it reappears on every fresh visit
  // while the job is still unassigned, whether dismissed before or not.
  const isUnassigned = !job.assignedWorkerId;
  const [unassignedBannerDismissed, setUnassignedBannerDismissed] = useState(false);
  const pd = ensurePrintDetails(job);
  const extras = ensureWorkflowExtras(pd.workflowExtras, job);
  const orderItems = job.selectedItems ?? [];

  const [showJobModal, setShowJobModal] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showInventoryModal, setShowInventoryModal] = useState(false);
  const [showFileModal, setShowFileModal] = useState(false);
  /** Document shown in the in-app PDF/image preview modal. */
  const [previewFile, setPreviewFile] = useState<JobFileRecord | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [showStageModal, setShowStageModal] = useState(false);
  // Keyed by parent stage id — a stage shows on the timeline only if its
  // array here is non-empty. See selectedTimelineStageIds.
  /**
   * The job's whole stage tree, disabled stages included — what the Job Stage
   * Setting modal ticks against. The timeline's own tree omits disabled
   * stages, so it cannot answer "what could be switched back on".
   */
  const [stageTreeAll, setStageTreeAll] = useState<FrpJobStageDTO[]>([]);
  const [stageModalDraft, setStageModalDraft] = useState<
    Record<string, string[]>
  >({});
  const [showStageConfirm, setShowStageConfirm] = useState(false);
  const [readyBusy, setReadyBusy] = useState(false);
  const [readyError, setReadyError] = useState<string | null>(null);

  /**
   * A job nobody has set up yet: never confirmed, and still sitting at its
   * first milestone.
   *
   * <p>The timestamp alone is not enough. Every job that existed before this
   * feature has a null one, including jobs halfway through production - and
   * offering to "mark ready" a job already in fabrication is nonsense. The
   * stage is what says whether the job has actually started; the backend
   * agrees, moving only jobs still at PENDING.
   *
   * <p>Not "no requirements ticked", either: a job none of the path options
   * describe is perfectly ordinary and still has to be startable.
   */
  const jobIsIdle =
    !job.isReady &&
    !cancelled &&
    (job.currentStageKey == null || job.currentStageKey === "draft");

  const handleMarkReady = async () => {
    if (job.dbId == null) return;
    setReadyBusy(true);
    setReadyError(null);
    try {
      await markJobReady(job.dbId);
      // Re-read rather than patching locally: the server decides the resulting
      // status, and it declines to move a job that has already progressed past
      // its first milestone.
      await onJobChanged?.();
    } catch (e) {
      setReadyError(
        e instanceof Error ? e.message : "Could not mark this job ready"
      );
    } finally {
      setReadyBusy(false);
    }
  };
  const [stageSaveBusy, setStageSaveBusy] = useState(false);
  const [stageSaveError, setStageSaveError] = useState<string | null>(null);
  const [documentsRefreshKey, setDocumentsRefreshKey] = useState(0);
  const pendingSharePointSeenAt = useRef<Map<number, number>>(new Map());
  const [sharePointTimedOutIds, setSharePointTimedOutIds] = useState<
    Set<number>
  >(() => new Set());
  const [failedFile, setFailedFile] = useState<JobFile | null>(null);
  const [failedFileBusy, setFailedFileBusy] = useState(false);
  const [versionsFocus, setVersionsFocus] = useState<{
    documentId: number;
    tab: "po" | "drawing";
  } | null>(null);
  const canViewJobChat = can(ACCESS_KEYS.JOB_CHAT_VIEW);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Deep link from a notification (?openChat=1): open the drawer straight
  // away instead of leaving the reader to find the CHAT tab themselves.
  // Gated on canViewJobChat as defense in depth — the backend already never
  // raises a notification for someone without MESSAGE_READ (see
  // ChatRecipientResolver), so this should always be true when the param is
  // present, but a stale/shared link should not conjure a drawer the viewer
  // isn't privileged to see.
  useEffect(() => {
    if (searchParams.get("openChat") !== "1") return;
    if (canViewJobChat) setChatDrawerOpen(true);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("openChat");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // Intentionally only reacting to the param arriving, not to every
    // identity change of router/pathname/searchParams.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, canViewJobChat]);
  const [files, setFiles] = useState<JobFile[]>([]);
  const [fileSort, setFileSort] = useState<JobFileSortMode>("recents");
  const [milestones, setMilestones] = useState<FrpJobStageDTO[]>([]);
  // Letter of Compliance needs the qc milestone to have completed — this
  // just gates the button. (The date/name shown on the document come from
  // the audit log's STAGE_COMPLETED/qc row instead, see getQcSignoff in
  // job-mapper.ts.)
  const qcCompleted = milestones.some(
    (m) => m.stageKey === "qc" && m.completedAt != null
  );
  const [fileUploadDraft, setFileUploadDraft] = useState<{
    file: File | null;
    milestoneId: number | "others" | "";
  }>({ file: null, milestoneId: "" });
  const [fileUploading, setFileUploading] = useState(false);
  const [fileUploadError, setFileUploadError] = useState<string | null>(null);
  const [customerDraft, setCustomerDraft] = useState({
    clientName: job.clientName,
    clientContactName: job.clientContactName ?? "",
    contactPhone: pd.contactPhone ?? "",
    contactEmail: pd.contactEmail ?? "",
  });
  const [jobDraft, setJobDraft] = useState({
    projectName: job.projectName,
    status: job.status,
    dueDate: job.dueDate ?? "",
    priority: job.priority,
    description: job.description ?? job.manualInstructions ?? "",
    assignedWorkerId: job.assignedWorkerId ?? "",
    raisedBy: pd.raisedBy ?? "",
    jobType: job.jobType ?? extras.jobType ?? "",
    projectedStartDate: extras.projectedStartDate ?? "",
  });
  const [inventoryDraft, setInventoryDraft] = useState<InventoryDraftLine[]>(
    () => toInventoryDraft(job.inventory ?? [])
  );
  const [inventoryBusy, setInventoryBusy] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const {
    items: inventoryCatalog,
    loading: catalogLoading,
    error: catalogError,
  } = useInventoryCatalog();
  /** The one line shown expanded for editing; every other line that already
   *  has a category + profile type collapses to a one-line summary, so
   *  adding a 6th, 7th, 8th... line doesn't mean scrolling past five full
   *  field stacks to reach it. */
  const [activeInventoryLine, setActiveInventoryLine] = useState<string | null>(
    null
  );
  const inventoryCascadeKey = inventoryDraft
    .map(
      (line) =>
        `${line.localKey}|${line.category ?? ""}|${line.profileType ?? ""}|${
          line.size ?? ""
        }|${line.materialGrade ?? ""}`
    )
    .join(";");

  useEffect(() => {
    if (!showInventoryModal) return;
    setInventoryDraft((prev) => {
      let changed = false;
      const next = prev.map((row) => {
        const filled = autoFillInventoryLine(row, inventoryCatalog);
        if (
          filled.category !== row.category ||
          filled.profileType !== row.profileType ||
          filled.size !== row.size ||
          filled.materialGrade !== row.materialGrade
        ) {
          changed = true;
          return filled;
        }
        return row;
      });
      return changed ? next : prev;
    });
  }, [showInventoryModal, inventoryCatalog, inventoryCascadeKey]);
  const inventoryLineRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [jobCardNotesDraft, setJobCardNotesDraft] = useState(
    job.notes ?? ""
  );
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const assignableWorkers = getAssignableWorkers();

  useEffect(() => {
    const savedSort = window.localStorage.getItem(`frp-files-sort-${job.id}`);
    if (
      savedSort === "recents" ||
      savedSort === "newest" ||
      savedSort === "name" ||
      savedSort === "category"
    ) {
      setFileSort(savedSort);
    }
  }, [job.id]);

  useEffect(() => {
    let cancelled = false;
    async function loadProjectDocuments() {
      if (!job.dbId) {
        setFiles([]);
        setMilestones([]);
        return;
      }
      try {
        const [docs, stages] = await Promise.all([
          listJobDocuments(job.dbId, { sort: "ALL" }),
          listJobStages(job.dbId),
        ]);
        if (cancelled) return;
        const nextMilestones = asMilestones(stages);
        setMilestones(nextMilestones);
        setFiles(normalizeJobFiles(docs.map(docToFileRecord)));
        setFileUploadDraft((prev) => {
          // "others" is not a stage, so it never appears in nextMilestones —
          // keep it rather than resetting the user's choice out from under them.
          if (prev.milestoneId === "others") {
            return prev;
          }
          if (
            prev.milestoneId !== "" &&
            nextMilestones.some((m) => m.id === prev.milestoneId)
          ) {
            return prev;
          }
          // Deliberately blank, not the job's current stage: the picker leads
          // with "Select folder…" so the upload target is always an explicit
          // choice between a stage folder and "Others".
          return { ...prev, milestoneId: "" };
        });
      } catch {
        if (!cancelled) {
          setFiles([]);
          setMilestones([]);
        }
      }
    }
    void loadProjectDocuments();
    return () => {
      cancelled = true;
    };
  }, [job.dbId, job.currentStageId, job.currentStageKey, documentsRefreshKey]);

  useEffect(() => {
    window.localStorage.setItem(`frp-files-sort-${job.id}`, fileSort);
  }, [job.id, fileSort]);

  useEffect(() => {
    const nextPd = ensurePrintDetails(job);
    setCustomerDraft({
      clientName: job.clientName,
      clientContactName: job.clientContactName ?? "",
      contactPhone: nextPd.contactPhone ?? "",
      contactEmail: nextPd.contactEmail ?? "",
    });
    const nextExtras = ensureWorkflowExtras(nextPd.workflowExtras, job);
    setJobDraft({
      projectName: job.projectName,
      status: job.status,
      dueDate: job.dueDate ?? "",
      priority: job.priority,
      description: job.description ?? job.manualInstructions ?? "",
      assignedWorkerId: job.assignedWorkerId ?? "",
      raisedBy: nextPd.raisedBy ?? "",
      jobType: job.jobType ?? nextExtras.jobType ?? "",
      projectedStartDate: nextExtras.projectedStartDate ?? "",
    });
    if (!showInventoryModal) {
      setInventoryDraft(toInventoryDraft(job.inventory ?? []));
    }
    setJobCardNotesDraft(job.notes ?? "");
  }, [job, showInventoryModal]);

  useEffect(() => {
    if (!activeInventoryLine) return;
    inventoryLineRefs.current
      .get(activeInventoryLine)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [activeInventoryLine]);

  const sortedFiles = useMemo(
    () => sortJobFiles(files, fileSort),
    [files, fileSort]
  );

  // The synthesised "job created" chat line is gone: the thread now shows real
  // messages only. That event already lives in the audit trail (JOB_CREATED),
  // which is where a system event belongs.
  const filesWithSharePointTimeout = useMemo(() => {
    if (sharePointTimedOutIds.size === 0) return sortedFiles;
    return sortedFiles.map((file) =>
      file.documentId != null &&
      sharePointTimedOutIds.has(file.documentId) &&
      file.storageStatus === "PENDING"
        ? {
            ...file,
            storageStatus: "FAILED" as const,
            remarks: SHAREPOINT_FAILED_HINT,
          }
        : file
    );
  }, [sortedFiles, sharePointTimedOutIds]);

  const displayFiles = useMemo(() => {
    const enabledStages = selectedTimelineStageIds(job);
    const showProductionDocs = enabledStages.includes("production");
    const showDrawingDocs = enabledStages.includes("design");
    const visible = filesWithSharePointTimeout.filter((file) => {
      if (file.documentType === "PRODUCTION") return showProductionDocs;
      if (file.documentType === "DRAWING") return showDrawingDocs;
      return true;
    });
    if (!fileUploading || !fileUploadDraft.file) return visible;
    const optimistic: JobFile = {
      name: fileUploadDraft.file.name,
      category: "Uploading",
      time: "just now",
      uploadedAt: Date.now(),
      storageStatus: "PENDING",
      // So the "Uploading" tile appears under the folder it is going into.
      milestoneStageKey:
        typeof fileUploadDraft.milestoneId === "number"
          ? milestones.find((m) => m.id === fileUploadDraft.milestoneId)?.stageKey ?? null
          : null,
    };
    return [
      optimistic,
      ...visible.filter((f) => f.name !== optimistic.name),
    ];
  }, [
    fileUploading,
    fileUploadDraft.file,
    fileUploadDraft.milestoneId,
    filesWithSharePointTimeout,
    job,
    milestones,
  ]);

  useEffect(() => {
    const now = Date.now();
    const seen = pendingSharePointSeenAt.current;
    const pendingIds = new Set<number>();
    for (const file of files) {
      if (file.storageStatus === "PENDING" && file.documentId != null) {
        pendingIds.add(file.documentId);
        if (!seen.has(file.documentId)) seen.set(file.documentId, now);
      }
    }
    for (const id of [...seen.keys()]) {
      if (!pendingIds.has(id)) seen.delete(id);
    }
    setSharePointTimedOutIds((prev) => {
      const next = new Set<number>();
      for (const id of prev) {
        if (pendingIds.has(id)) next.add(id);
      }
      if (next.size === prev.size) {
        let same = true;
        for (const id of prev) {
          if (!next.has(id)) {
            same = false;
            break;
          }
        }
        if (same) return prev;
      }
      return next;
    });
  }, [files]);

  const hasPendingSharePoint = files.some(
    (f) =>
      f.storageStatus === "PENDING" &&
      (f.documentId == null || !sharePointTimedOutIds.has(f.documentId))
  );

  useEffect(() => {
    if (!job.dbId || !hasPendingSharePoint) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      const timedOut: number[] = [];
      let stillWaiting = false;
      for (const [id, startedAt] of pendingSharePointSeenAt.current) {
        if (now - startedAt >= SHAREPOINT_PENDING_TIMEOUT_MS) {
          timedOut.push(id);
        } else {
          stillWaiting = true;
        }
      }
      if (timedOut.length > 0) {
        setSharePointTimedOutIds((prev) => {
          const next = new Set(prev);
          let added = false;
          for (const id of timedOut) {
            if (!next.has(id)) {
              next.add(id);
              added = true;
            }
          }
          return added ? next : prev;
        });
      }
      if (stillWaiting) {
        setDocumentsRefreshKey((k) => k + 1);
      }
    }, SHAREPOINT_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [job.dbId, hasPendingSharePoint]);

  const assignedLabel =
    job.assignedWorkerName || getWorkerDisplayName(job.assignedWorkerId);

  const openFileUploadModal = (folder?: JobFileFolder) => {
    setFileUploadError(null);
    // Opened from a folder tab: preselect that folder. Otherwise (or if the
    // job has no such stage) leave it on "Select folder…".
    const folderDef = JOB_FILE_FOLDERS.find((f) => f.key === folder);
    const preselected =
      folderDef?.key === "others"
        ? ("others" as const)
        : folderDef?.stageKey
          ? milestones.find((m) => m.stageKey === folderDef.stageKey)?.id
          : undefined;
    setFileUploadDraft({
      file: null,
      milestoneId: preselected ?? "",
    });
    setShowFileModal(true);
  };

  const openDocumentVersions = (input: {
    documentId?: number;
    documentType?: FrpJobDocumentDTO["documentType"];
  }) => {
    if (input.documentId == null) return;
    const enabledStages = selectedTimelineStageIds(job);
    const tab =
      input.documentType === "DRAWING"
        ? "drawing"
        : input.documentType === "PRODUCTION"
        ? "po"
        : null;
    if (!tab) return;
    if (tab === "po" && !enabledStages.includes("production")) return;
    if (tab === "drawing" && !enabledStages.includes("design")) return;
    setVersionsFocus({ documentId: input.documentId, tab });
    window.requestAnimationFrame(() => {
      document.getElementById("job-document-versions")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const handleOpenProjectFile = (file: JobFileRecord) => {
    if (file.storageStatus === "PENDING" || file.storageStatus === "FAILED") {
      if (file.storageStatus === "FAILED") setFailedFile(file);
      return;
    }
    openDocumentVersions({
      documentId: file.documentId,
      documentType: file.documentType,
    });
  };

  const handleFailedSharePointFile = (file: JobFileRecord) => {
    setFailedFile(file);
  };

  const handleDeleteFailedSharePointFile = async () => {
    if (failedFile?.documentId == null) return;
    setFailedFileBusy(true);
    try {
      await deleteJobDocument(failedFile.documentId);
      setFailedFile(null);
      setDocumentsRefreshKey((k) => k + 1);
      if (!editsBlocked) openFileUploadModal();
    } catch {
      // Leave the dialog open so the user can retry or close.
    } finally {
      setFailedFileBusy(false);
    }
  };

  const handleDownloadFile = async (file: JobFileRecord) => {
    if (file.storageStatus === "PENDING" || file.storageStatus === "FAILED") {
      return;
    }
    if (
      (file.documentType === "PRODUCTION" || file.documentType === "DRAWING") &&
      file.documentId != null
    ) {
      handleOpenProjectFile(file);
      return;
    }
    if (file.documentId == null) return;
    try {
      const res = await downloadJobDocument(file.documentId);
      if (res.downloadUrl) {
        window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Best-effort download — leave the strip as-is.
    }
  };

  /** Detail-panel "Download" for versioned PO/drawing docs — always fetches
   *  the file itself (unlike `handleDownloadFile`, which redirects those
   *  document types to Document Versions instead). */
  const handleDownloadVersionFile = async (file: JobFileRecord) => {
    if (file.documentId == null) return;
    if (file.storageStatus === "PENDING" || file.storageStatus === "FAILED") {
      return;
    }
    try {
      const res = await downloadJobDocument(file.documentId);
      if (res.downloadUrl) {
        window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Best-effort download — leave the strip as-is.
    }
  };

  const handleUploadProjectDocument = async () => {
    if (!job.dbId || !fileUploadDraft.file) return;
    // "others" attaches to the job itself, so it resolves to no stage — it must
    // skip the stage lookup entirely rather than fail the guard below.
    const attachToJob = fileUploadDraft.milestoneId === "others";
    const jobStageId = milestones.find((m) => m.id === fileUploadDraft.milestoneId)?.id;
    if (!attachToJob && jobStageId == null) {
      setFileUploadError("Choose a folder to attach this file to.");
      return;
    }
    setFileUploading(true);
    setFileUploadError(null);
    try {
      await uploadJobDocument(job.dbId, {
        ...(attachToJob ? { attachToJob: true } : { jobStageId }),
        file: fileUploadDraft.file,
        documentName: fileUploadDraft.file.name,
      });
      setShowFileModal(false);
      setFileUploadDraft({ file: null, milestoneId: "" });
      setDocumentsRefreshKey((k) => k + 1);
    } catch (e) {
      setFileUploadError(
        e instanceof Error ? e.message : "Could not upload document"
      );
    } finally {
      setFileUploading(false);
    }
  };

  const savePayment = async (body: {
    paid?: boolean;
    estimatedDate?: string;
  }) => {
    if (!job.dbId) return;
    setPaymentBusy(true);
    setPaymentError(null);
    try {
      await updateJobPayment(job.dbId, body);
      await onJobChanged?.();
    } catch (e) {
      setPaymentError(
        e instanceof Error ? e.message : "Could not update payment"
      );
    } finally {
      setPaymentBusy(false);
    }
  };

  const handlePaymentReceivedChange = (value: boolean) => {
    void savePayment({ paid: value });
  };

  const handlePaymentDueDateChange = (date: string) => {
    if (!date) return;
    void savePayment({ estimatedDate: date });
  };

  const openInventoryEditor = () => {
    const current = toInventoryDraft(job.inventory ?? []);
    const lines = current.length === 0 ? [emptyInventoryLine()] : current;
    setInventoryDraft(lines);
    setActiveInventoryLine(
      lines.find((line) => isInventoryLineIncomplete(line, inventoryCatalog))
        ?.localKey ?? null
    );
    setInventoryError(null);
    setShowInventoryModal(true);
  };

  const closeInventoryEditor = () => {
    if (inventoryBusy) return;
    setShowInventoryModal(false);
    setInventoryError(null);
    setInventoryDraft(toInventoryDraft(job.inventory ?? []));
  };

  const addInventoryLine = () => {
    const line = emptyInventoryLine();
    setInventoryDraft((prev) => [...prev, line]);
    setActiveInventoryLine(line.localKey);
  };

  const removeInventoryLine = (localKey: string) => {
    setInventoryDraft((prev) =>
      prev.filter((row) => row.localKey !== localKey)
    );
    setInventoryError(null);
    setActiveInventoryLine((prev) => (prev === localKey ? null : prev));
  };

  /** Save inventory, then return to the job page (close the modal). */
  const saveInventory = async () => {
    if (!job.dbId) return;
    const filled = inventoryDraft.filter((item) => !isBlankInventoryLine(item));
    if (
      filled.some((item) => isInventoryLineIncomplete(item, inventoryCatalog))
    ) {
      const bad = filled.find((item) =>
        isInventoryLineIncomplete(item, inventoryCatalog)
      );
      if (bad) setActiveInventoryLine(bad.localKey);
      setInventoryError(
        "Finish the highlighted line (or remove it) before saving."
      );
      return;
    }

    const built = buildInventoryReplacePayload(
      inventoryDraft,
      inventoryCatalog
    );
    if (!built.ok) {
      if (built.localKey) setActiveInventoryLine(built.localKey);
      setInventoryError(built.error);
      return;
    }

    setInventoryBusy(true);
    setInventoryError(null);
    try {
      const saved = await replaceJobInventory(job.dbId, built.resolved);
      await onJobChanged?.();
      setInventoryDraft(toInventoryDraft(saved.map(jobInventoryLineToUi)));
      setShowInventoryModal(false);
    } catch (e) {
      setInventoryError(
        e instanceof Error ? e.message : "Could not save inventory"
      );
    } finally {
      setInventoryBusy(false);
    }
  };

  const jobCardNotesDirty = jobCardNotesDraft !== (job.notes ?? "");

  const saveJobCardNotes = () => {
    if (!jobCardNotesDirty) return;
    void onSavePatch({
      notes: jobCardNotesDraft.trim() || null,
    });
  };

  return (
    <div className="no-print mx-auto w-full max-w-[88rem] px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackToJobsLink className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[13px] font-semibold text-[#374151] shadow-sm transition-colors hover:border-orange-200 hover:bg-orange-50/50 hover:text-[#111827]">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back to Jobs
        </BackToJobsLink>
        <div className="flex flex-wrap items-center gap-1.5">
          {/* The missing-due-date warning lives next to the date itself, in
              JobDetailsView, rather than up here among the page actions. */}
          {onPrintLoc && qcCompleted && (
            <button
              type="button"
              onClick={onPrintLoc}
              disabled={isExportingLoc || isSaving || cancelBusy}
              aria-busy={isExportingLoc}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2C5985] px-2.5 py-1.5 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#234868] disabled:cursor-wait disabled:opacity-80"
            >
              {isExportingLoc ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin"
                  aria-hidden
                />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
              )}
              {isExportingLoc ? "Exporting…" : "Letter of Compliance"}
            </button>
          )}
          <button
            type="button"
            onClick={onPrint}
            disabled={isExporting || isSaving || cancelBusy}
            aria-busy={isExporting}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F97316] px-2.5 py-1.5 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#EA580C] disabled:cursor-wait disabled:opacity-80"
          >
            {isExporting ? (
              <Loader2
                className="h-3.5 w-3.5 shrink-0 animate-spin"
                aria-hidden
              />
            ) : (
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
            )}
            {isExporting ? "Exporting…" : "Export PDF"}
          </button>
          {jobIsIdle ? (
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-lg bg-[#F97316] px-2.5 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#EA580C] disabled:opacity-60"
              title={
                editsBlocked
                  ? CASH_PAYMENT_BLOCK_MESSAGE
                  : "Take this job out of idle so work can start"
              }
              disabled={isSaving || readyBusy || isExporting || editsBlocked}
              onClick={() => void handleMarkReady()}
            >
              {readyBusy ? "Marking…" : "Mark Ready"}
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-[13px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            // editsBlocked too: a job awaiting cash payment, cancelled or on
            // hold may still have its Project Requirements changed, but not
            // its stages picked by hand. The two routes reach the same
            // endpoint, which the server has to allow for the requirements
            // save, so this button is where that distinction is kept.
            title={editsBlocked ? CASH_PAYMENT_BLOCK_MESSAGE : undefined}
            disabled={
              isSaving || cancelBusy || restoreBusy || isExporting || editsBlocked
            }
            onClick={() => {
              // Seeded from the server's tree, not from the saved manual pick.
              // A selection made through Project Requirements never writes
              // manualSelectedSubStageIds, so seeding from that would open the
              // modal showing every stage still on while the job has four of
              // them switched off. The tree is what the job actually has,
              // whichever route switched them off.
              setStageModalDraft(stageDraftFromTree(stageTreeAll));
              setShowStageModal(true);
              if (job.dbId != null) {
                void listJobStages(job.dbId, true)
                  .then((tree) => {
                    setStageTreeAll(tree);
                    setStageModalDraft(stageDraftFromTree(tree));
                  })
                  .catch(() => {
                    // Keep whatever is already on screen: a failed refresh
                    // should not empty the modal under the user.
                  });
              }
            }}
          >
            Job Settings
          </button>
          {cancelled ? (
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-60"
              disabled={isSaving || restoreBusy || isExporting}
              onClick={() => {
                setRestoreError(null);
                setShowRestoreConfirm(true);
              }}
            >
              Restore job
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-60"
              disabled={isSaving || cancelBusy || isExporting || job.status === "Complete"}
              onClick={() => setShowCancelConfirm(true)}
            >
              Cancel job
            </button>
          )}
        </div>
      </div>

      {onHold && (
        <p className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
          <PauseCircle className="h-4 w-4 shrink-0" aria-hidden />
          This job is on hold. Resume it before making changes.
        </p>
      )}

      {isQuoteDraft && !draftBannerDismissed && (
        <div className="mt-3 flex items-start justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-900">
          <span className="flex items-center gap-2">
            <Upload className="h-4 w-4 shrink-0" aria-hidden />
            This job came from a quote — upload the required documents to move it out of Draft.
          </span>
          <button
            type="button"
            onClick={() => setDraftBannerDismissed(true)}
            className="shrink-0 text-blue-500 hover:text-blue-700"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      {isUnassigned && !unassignedBannerDismissed && (
        <div className="mt-3 flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
          <span className="flex items-center gap-2">
            <UserX className="h-4 w-4 shrink-0" aria-hidden />
            This job is not assigned to anyone. Please assign a worker.
          </span>
          <button
            type="button"
            onClick={() => setUnassignedBannerDismissed(true)}
            className="shrink-0 text-amber-600 hover:text-amber-800"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}

      {(saveError || saveWarning || saveSuccess) && (
        <p
          className={`mt-3 flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            saveError
              ? "border-red-200 bg-red-50 text-red-700"
              : saveWarning
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
          }`}
          role="status"
          onMouseEnter={onSaveSuccessMouseEnter}
          onMouseLeave={onSaveSuccessMouseLeave}
        >
          <span>
            {saveError ||
              saveWarning ||
              (job.status === "Cancelled"
                ? "Job cancelled. It remains in the register for audit."
                : "Saved. PDF export reflects updated fields.")}
          </span>
          {onDismissMessage && (
            <button
              type="button"
              onClick={onDismissMessage}
              aria-label="Dismiss"
              className="shrink-0 rounded p-0.5 text-current opacity-70 transition-opacity hover:opacity-100"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </p>
      )}

      <JobTimelineAnalytics job={job} onJobChanged={onJobChanged} />

      {jobIsIdle ? (
        <p
          className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-medium text-sky-900"
          role="status"
        >
          Set the project requirements for this job, then choose{" "}
          <span className="font-semibold">Mark Ready</span>. Until then the job
          stays idle and shows every stage. If none of the requirements apply,
          marking it ready on its own is fine.
        </p>
      ) : null}

      {readyError ? (
        <p
          className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-900"
          role="alert"
        >
          {readyError}
        </p>
      ) : null}

      {cashPaymentLocked && !cancelled ? (
        <p
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900"
          role="status"
        >
          {CASH_PAYMENT_BLOCK_MESSAGE}
        </p>
      ) : null}

      {canViewJobChat && !chatDrawerOpen && (
        <button
          type="button"
          onClick={() => setChatDrawerOpen(true)}
          className="fixed right-0 top-[42%] z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-l-xl border border-r-0 border-[#E5E7EB] bg-white px-2 py-3 text-[12px] font-semibold uppercase tracking-wide text-[#111827] shadow-[-4px_0_16px_rgba(15,23,42,0.08)] transition-colors hover:border-orange-200 hover:bg-orange-50/80 print:hidden"
          aria-label="Open chat"
        >
          <MessageSquare className="h-4 w-4 text-[#F97316]" aria-hidden />
          <span className="flex flex-col items-center gap-0.5 text-[13px] font-bold leading-none text-[#111827]">
            <span>C</span>
            <span>H</span>
            <span>A</span>
            <span>T</span>
          </span>
        </button>
      )}

      {canViewJobChat && (
        <JobNotesChatDrawer
          open={chatDrawerOpen}
          onClose={() => setChatDrawerOpen(false)}
          jobId={job.id}
          dbId={job.dbId}
        />
      )}

      <JobWorkflowExtrasSection
        job={job}
        pd={pd}
        isSaving={isSaving}
        onSavePatch={onSavePatch}
        onJobChanged={onJobChanged}
        files={displayFiles}
        fileSort={fileSort}
        onFileSortChange={setFileSort}
        onUploadFile={editsBlocked ? () => undefined : openFileUploadModal}
        onDownloadFile={handleDownloadFile}
        onPreviewFile={(file) => setPreviewFile(file)}
        onOpenFile={handleOpenProjectFile}
        onDownloadVersionFile={handleDownloadVersionFile}
        onDeletedFile={() => setDocumentsRefreshKey((k) => k + 1)}
        // Saving Project Requirements re-decides which stages apply, so the
        // cards reading that tree have to re-read it.
        onStagesChanged={() => setDocumentsRefreshKey((k) => k + 1)}
        onFailedFile={handleFailedSharePointFile}
      />

      <div className="mt-4 space-y-4">
        <section className="grid gap-4 lg:grid-cols-2">
          <WidgetCard
            title="Customer Details"
            icon={User}
            onEdit={editsBlocked ? undefined : () => setShowCustomerModal(true)}
          >
            <CustomerRow
              icon={User}
              label="Contact"
              value={job.clientContactName || "—"}
            />
            <CustomerRow
              icon={Phone}
              label="Phone"
              value={pd.contactPhone?.trim() || "—"}
            />
            <CustomerRow
              icon={Mail}
              label="Email"
              value={pd.contactEmail?.trim() || "—"}
            />
          </WidgetCard>

          <WidgetCard
            title="Job Details"
            icon={Settings}
            onEdit={editsBlocked ? undefined : () => setShowJobModal(true)}
          >
            <p className="font-medium text-slate-800">{job.projectName}</p>
            <p className="text-sm text-slate-600">
              Assigned:{" "}
              {assignedLabel === "Unassigned" ? "Unassigned" : assignedLabel}
            </p>
            <p className="whitespace-pre-wrap text-sm text-slate-600">
              {job.description?.trim() ||
                job.manualInstructions?.trim() ||
                "No description provided."}
            </p>
            <span className="mt-1 inline-flex rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-slate-700">
              {job.priority}
            </span>
            <p className="text-sm text-slate-500">
              Type: {job.jobType || extras.jobType || "—"} · Stage:{" "}
              {jobStatusText(job)}
            </p>
            <p className="text-sm text-slate-500">
              Due: {job.dueDate ? formatShortDate(job.dueDate) : "Not set"}
              {extras.projectedStartDate
                ? ` · Start: ${formatShortDate(extras.projectedStartDate)}`
                : ""}
            </p>
            <p className="text-sm text-slate-500">
              Raised by: {pd.raisedBy ?? "—"}
            </p>
            <p className="text-sm text-slate-500">
              Order No: {job.orderNumber?.trim() || "—"}
            </p>
            {orderItems.length > 0 && (
              <p className="text-sm text-slate-500">
                Order Items: {orderItems.length}
              </p>
            )}
          </WidgetCard>

          <JobStatusCard
            job={job}
            // Shares the documents key: both cards read the stage tree, and
            // switching a stage off changes what they should show without
            // necessarily changing job.status, which is all they watched
            // before. Without this they stayed on the old list until the page
            // was reloaded.
            refreshKey={documentsRefreshKey}
            onJobChanged={onJobChanged}
            onDocumentsChanged={() => setDocumentsRefreshKey((k) => k + 1)}
            onOpenDocument={(doc) =>
              openDocumentVersions({
                documentId: doc.id,
                documentType: doc.documentType,
              })
            }
            className="lg:col-span-2"
          />

          <JobDocumentRevisionsCard
            job={job}
            refreshKey={documentsRefreshKey}
            focusDocument={versionsFocus}
            onJobChanged={onJobChanged}
            onDocumentsChanged={() => setDocumentsRefreshKey((k) => k + 1)}
            className="lg:col-span-2"
          />

          <div className="grid gap-4 lg:col-span-2 lg:grid-cols-2">
            <WidgetCard title="Manufacturing" icon={CircleCheckBig}>
              <label className="mt-2 inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={
                    job.status === "In Fabrication" ||
                    job.status === "Ready to Manufacture"
                  }
                  disabled={isSaving || editsBlocked}
                  onChange={(e) =>
                    void onStatusChange(
                      e.target.checked ? "In Fabrication" : "Pending"
                    )
                  }
                  className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-300 disabled:opacity-50"
                />
                Ready to Manufacture
              </label>
            </WidgetCard>

            <WidgetCard title="Payment Status" icon={CircleDollarSign}>
              {paymentError ? (
                <p className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {paymentError}
                </p>
              ) : null}
              <fieldset className="mt-2 space-y-2">
                <legend className="text-sm text-slate-700">
                  Payment received
                </legend>
                <div className="flex flex-wrap gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={`payment-received-${job.id}`}
                      checked={extras.paymentReceived === true}
                      disabled={
                        isSaving || paymentBusy || cancelled || !job.dbId
                      }
                      onChange={() => handlePaymentReceivedChange(true)}
                      className="h-4 w-4 border-slate-300 text-orange-600 focus:ring-orange-300 disabled:opacity-50"
                    />
                    Yes
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={`payment-received-${job.id}`}
                      checked={extras.paymentReceived === false}
                      disabled={
                        isSaving || paymentBusy || cancelled || !job.dbId
                      }
                      onChange={() => handlePaymentReceivedChange(false)}
                      className="h-4 w-4 border-slate-300 text-orange-600 focus:ring-orange-300 disabled:opacity-50"
                    />
                    No
                  </label>
                </div>
              </fieldset>
              <label className="mt-3 block text-sm text-slate-700">
                <span className="mb-1 block">
                  Estimated due date for payment
                </span>
                <input
                  type="date"
                  value={extras.paymentDueDate ?? ""}
                  disabled={isSaving || paymentBusy || cancelled || !job.dbId}
                  onChange={(e) => handlePaymentDueDateChange(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-sm text-[#111827] outline-none focus:border-orange-300/60 focus:ring-2 focus:ring-orange-200/40 disabled:opacity-50"
                />
              </label>
            </WidgetCard>
          </div>

          <WidgetCard
            title="Inventory"
            icon={Package}
            onEdit={editsBlocked ? undefined : openInventoryEditor}
            className="lg:col-span-2"
          >
            {(job.inventory ?? []).length === 0 ? (
              <p className="text-sm text-slate-400">No inventory lines yet.</p>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {INVENTORY_TABLE_HEADERS.map((header, headerIndex) => (
                        <th
                          key={`${header}-${headerIndex}`}
                          className="px-2 py-2 font-semibold"
                        >
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(job.inventory ?? []).map((item, index) => (
                      <tr
                        key={item.id ?? index}
                        className="border-b border-[#E5E7EB] last:border-0"
                      >
                        <td className="px-2 py-2 font-medium text-slate-800">
                          {inventoryCell(item.category)}
                        </td>
                        <td className="px-2 py-2">
                          {inventoryCell(item.profileType)}
                        </td>
                        <td className="px-2 py-2">
                          {inventoryCell(
                            splitCatalogSize(item.size ?? "").meshSpec
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {inventoryCell(
                            splitCatalogSize(item.size ?? "").dimension
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {inventoryCell(
                            splitCatalogMaterialGrade(item.materialGrade ?? "")
                              .resin
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {inventoryCell(
                            splitCatalogMaterialGrade(item.materialGrade ?? "")
                              .colour
                          )}
                        </td>
                        <td className="px-2 py-2 tabular-nums">
                          {inventoryCell(item.quantity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </WidgetCard>
        </section>

        <section className="app-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
              <StickyNote className="h-4 w-4 text-[#F97316]" aria-hidden />
              Job Card Notes
            </p>
            <button
              type="button"
              className="inline-flex items-center rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 transition-colors hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={saveJobCardNotes}
              disabled={isSaving || editsBlocked || !jobCardNotesDirty}
            >
              {isSaving ? "Saving…" : "Save notes"}
            </button>
          </div>
          <textarea
            value={jobCardNotesDraft}
            onChange={(e) => setJobCardNotesDraft(e.target.value)}
            rows={5}
            placeholder="Add notes for this job card…"
            className="mt-3 min-h-[8rem] w-full resize-y rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-3 py-2.5 text-sm leading-relaxed text-[#111827] outline-none placeholder:text-slate-400 focus:border-orange-300/60 focus:bg-white focus:ring-2 focus:ring-orange-200/40"
          />
        </section>

        <section>
          <div className="app-card overflow-hidden p-0">
            <div className="border-b border-[#E5E7EB] px-4 py-3 sm:px-5">
              <p className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
                <History className="h-4 w-4 text-[#F97316]" />
                Audit History
              </p>
              <p className="text-xs text-slate-500">
                Recent actions and system events
              </p>
            </div>
            <div className="[&_section]:border-0 [&_section]:shadow-none [&_section]:rounded-none">
              <ActivityAuditTrail
                jobId={job.dbId ?? ""}
                refreshKey={auditRefreshKey}
              />
            </div>
          </div>
        </section>

      </div>

      <ConfirmDialog
        open={failedFile != null}
        title="Upload failed"
        description={SHAREPOINT_FAILED_HINT}
        confirmLabel="Delete file"
        cancelLabel="Close"
        tone="danger"
        busy={failedFileBusy}
        onClose={() => {
          if (!failedFileBusy) setFailedFile(null);
        }}
        onConfirm={() => {
          void handleDeleteFailedSharePointFile();
        }}
      />

      <ConfirmDialog
        open={showCancelConfirm}
        title={`Cancel job ${job.id}?`}
        description="This marks the job as cancelled in the workflow. The record is kept for audit — it is not permanently deleted."
        confirmLabel="Cancel job"
        cancelLabel="Keep job active"
        tone="danger"
        busy={cancelBusy}
        onClose={() => {
          if (!cancelBusy) setShowCancelConfirm(false);
        }}
        onConfirm={async () => {
          setCancelBusy(true);
          try {
            if (onCancelJob) {
              await onCancelJob();
            } else {
              await onSavePatch({ status: "Cancelled" });
            }
            setShowCancelConfirm(false);
          } finally {
            setCancelBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={showRestoreConfirm}
        title={`Restore job ${job.id}?`}
        description="This returns the job to the workflow, picking up wherever it was before it was cancelled."
        confirmLabel="Restore job"
        cancelLabel="Keep cancelled"
        tone="default"
        busy={restoreBusy}
        error={restoreError}
        onClose={() => {
          if (!restoreBusy) setShowRestoreConfirm(false);
        }}
        onConfirm={async () => {
          setRestoreBusy(true);
          setRestoreError(null);
          try {
            await onRestoreJob?.();
            setShowRestoreConfirm(false);
          } catch (e) {
            setRestoreError(
              e instanceof Error ? e.message : "Could not restore job"
            );
          } finally {
            setRestoreBusy(false);
          }
        }}
      />

      <EditModal
        open={showStageModal}
        title="Job Stage Setting"
        onClose={() => setShowStageModal(false)}
      >
        <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
          <p className="text-sm text-slate-600">
            Tick to enable a stage or substage. Untick to disable it.
          </p>
          <div className="space-y-2">
            {CONFIGURABLE_TIMELINE_STAGE_IDS.filter(
              (id) => SELECTABLE_SUBSTAGES[id].length > 0
            ).map((id) => {
              const info = TIMELINE_STAGES.find((s) => s.id === id);
              const selectedIds = stageModalDraft[id] ?? [];
              const substages = SELECTABLE_SUBSTAGES[id];
              const allSelected =
                substages.length > 0 &&
                selectedIds.length === substages.length;
              return (
                <div
                  key={id}
                  className="overflow-hidden rounded-lg border border-[#E5E7EB]"
                >
                  <label className="flex cursor-pointer items-center gap-2 bg-white px-3 py-2 hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) {
                          el.indeterminate =
                            selectedIds.length > 0 && !allSelected;
                        }
                      }}
                      onChange={(e) =>
                        setStageModalDraft((prev) => ({
                          ...prev,
                          [id]: e.target.checked
                            ? substages.map((s) => s.id)
                            : [],
                        }))
                      }
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-orange-600"
                    />
                    <span className="flex-1 text-sm font-medium text-slate-800">
                      {info?.title ?? id}
                    </span>
                    <span className="text-xs text-slate-500">
                      {selectedIds.length}/{substages.length}
                    </span>
                  </label>
                  <div className="space-y-1.5 border-t border-[#E5E7EB] bg-slate-50/60 px-3 py-2 pl-9">
                    {substages.map((sub) => (
                      <label
                        key={sub.id}
                        className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(sub.id)}
                          onChange={(e) =>
                            setStageModalDraft((prev) => {
                              const current = prev[id] ?? [];
                              return {
                                ...prev,
                                [id]: e.target.checked
                                  ? [...current, sub.id]
                                  : current.filter((s) => s !== sub.id),
                              };
                            })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-orange-600"
                        />
                        {sub.title}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() => {
              setShowStageModal(false);
              setStageSaveError(null);
              setShowStageConfirm(true);
            }}
          >
            Save
          </button>
        </div>
      </EditModal>

      <ConfirmDialog
        open={showStageConfirm}
        title="Update this job's stages?"
        description="This changes which stages show on the timeline for this job."
        confirmLabel="Confirm"
        cancelLabel="Cancel"
        tone="default"
        busy={stageSaveBusy}
        error={stageSaveError}
        onClose={() => {
          if (!stageSaveBusy) setShowStageConfirm(false);
        }}
        onConfirm={async () => {
          setStageSaveBusy(true);
          setStageSaveError(null);
          try {
            // The server is told first. It owns what the stage tree is - it
            // stops emailing switched-off stages, drops them out of the job's
            // progress and stops waiting on them to finish - so if this fails
            // the extras below must not be saved either, or the page would
            // show a selection the job does not actually have.
            if (job.dbId != null) {
              await applyJobStageSelection(
                job.dbId,
                stageKeysForManualSelection(stageModalDraft),
                "MANUAL"
              );
              // Saving the stage setup counts as Mark Ready (see the
              // requirements save in JobWorkflowExtrasSection).
              if (job.isReady !== true) {
                await markJobReady(job.dbId);
              }
            }
            await onSavePatch({
              printDetails: {
                ...pd,
                workflowExtras: {
                  ...extras,
                  manualSelectedSubStageIds: stageModalDraft,
                  // This pick is now the authoritative source for the
                  // timeline — even if Project Requirements was confirmed
                  // before, this takes over until that's confirmed again.
                  stageSelectionSource: "manual",
                },
              },
            });
            setDocumentsRefreshKey((k) => k + 1);
            await onJobChanged?.();
            setShowStageConfirm(false);
          } catch (e) {
            setStageSaveError(
              e instanceof Error ? e.message : "Could not save project stages"
            );
          } finally {
            setStageSaveBusy(false);
          }
        }}
      />

      <EditModal
        open={showCustomerModal}
        title="Edit Customer Details"
        onClose={() => setShowCustomerModal(false)}
      >
        <div className="space-y-3">
          <ModalField
            label="Company Name"
            value={customerDraft.clientName}
            onChange={(v) => setCustomerDraft((p) => ({ ...p, clientName: v }))}
          />
          <ModalField
            label="Contact Name"
            value={customerDraft.clientContactName}
            onChange={(v) =>
              setCustomerDraft((p) => ({ ...p, clientContactName: v }))
            }
          />
          <ModalField
            label="Phone"
            value={customerDraft.contactPhone}
            onChange={(v) =>
              setCustomerDraft((p) => ({ ...p, contactPhone: v }))
            }
          />
          <ModalField
            label="Email"
            value={customerDraft.contactEmail}
            onChange={(v) =>
              setCustomerDraft((p) => ({ ...p, contactEmail: v }))
            }
          />
          <button
            className="btn-primary w-full"
            onClick={() =>
              void onSavePatch({
                clientName: customerDraft.clientName.trim() || job.clientName,
                clientContactName: customerDraft.clientContactName.trim(),
                printDetails: {
                  ...ensurePrintDetails(job),
                  contactPhone: customerDraft.contactPhone.trim(),
                  contactEmail: customerDraft.contactEmail.trim(),
                },
              }).then(() => setShowCustomerModal(false))
            }
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </EditModal>

      <EditModal
        open={showJobModal}
        title="Edit Job Details"
        onClose={() => setShowJobModal(false)}
      >
        <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
          <ModalField
            label="Project Name"
            value={jobDraft.projectName}
            onChange={(v) => setJobDraft((p) => ({ ...p, projectName: v }))}
          />
          <label className="block text-sm font-medium text-slate-700">
            Assigned Staff
            <select
              value={jobDraft.assignedWorkerId}
              onChange={(e) =>
                setJobDraft((p) => ({ ...p, assignedWorkerId: e.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            >
              <option value="">Unassigned</option>
              {assignableWorkers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.display_name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Description
            <textarea
              value={jobDraft.description}
              onChange={(e) =>
                setJobDraft((p) => ({ ...p, description: e.target.value }))
              }
              rows={3}
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Priority
            <select
              value={jobDraft.priority}
              onChange={(e) =>
                setJobDraft((p) => ({
                  ...p,
                  priority: e.target.value as JobPriority,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            >
              {jobPriorities.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Raised by
            <RaisedBySelect
              variant="compact"
              value={jobDraft.raisedBy}
              onChange={(name) =>
                setJobDraft((p) => ({ ...p, raisedBy: name }))
              }
            />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Job type
            <select
              value={jobDraft.jobType}
              onChange={(e) =>
                setJobDraft((p) => ({ ...p, jobType: e.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            >
              <option value="">Not set</option>
              {JOB_TYPE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Projected start date
            <input
              type="date"
              value={jobDraft.projectedStartDate}
              onChange={(e) =>
                setJobDraft((p) => ({
                  ...p,
                  projectedStartDate: e.target.value,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Stage / status
            <select
              value={jobDraft.status}
              onChange={(e) =>
                setJobDraft((p) => ({
                  ...p,
                  status: e.target.value as Job["status"],
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            >
              <option value="Pending">Pending</option>
              <option value="Awaiting Manager Approval">
                Awaiting Manager Approval
              </option>
              <option value="Ready to Manufacture">Ready to Manufacture</option>
              <option value="In Fabrication">In Fabrication</option>
              <option value="Complete">Complete</option>
              <option value="On Hold">On Hold</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Due Date
            <input
              type="date"
              value={jobDraft.dueDate}
              onChange={(e) =>
                setJobDraft((p) => ({ ...p, dueDate: e.target.value }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm"
            />
          </label>
          <OrderNumberField job={job} />
          {orderItems.length > 0 && (
            <div className="rounded-lg border border-[#E5E7EB] bg-slate-50/60 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Order Items
              </p>
              <div className="mt-2 max-h-40 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[12px] uppercase text-slate-400">
                    <tr>
                      <th className="pb-1 pr-2 font-medium">Code</th>
                      <th className="pb-1 pr-2 font-medium">Item</th>
                      <th className="pb-1 pr-2 font-medium">Qty</th>
                      <th className="pb-1 font-medium">
                        Price
                        {job.currency
                          ? ` (${
                              CURRENCY_SYMBOLS[job.currency] ?? job.currency
                            })`
                          : ""}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderItems.map((item, i) => {
                      const f = orderItemFields(item);
                      return (
                        <tr key={i} className="border-t border-[#E5E7EB]/70">
                          <td className="py-1 pr-2 font-mono text-slate-600">
                            {f.code}
                          </td>
                          <td className="py-1 pr-2 text-slate-800">{f.name}</td>
                          <td className="py-1 pr-2 text-slate-600">{f.qty}</td>
                          <td className="py-1 text-slate-600">{f.price}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <button
            className="btn-primary w-full"
            onClick={() => {
              const workerId = jobDraft.assignedWorkerId || null;
              void onSavePatch({
                projectName: jobDraft.projectName.trim() || job.projectName,
                status: jobDraft.status,
                dueDate: jobDraft.dueDate.trim() || null,
                priority: jobDraft.priority,
                description: jobDraft.description.trim() || null,
                jobType: jobDraft.jobType.trim() || null,
                assignedWorkerId: workerId,
                assignedWorkerName: resolveWorkerNameFromId(workerId),
                printDetails: {
                  ...ensurePrintDetails(job),
                  raisedBy: jobDraft.raisedBy,
                  workflowExtras: {
                    ...ensureWorkflowExtras(pd.workflowExtras, job),
                    jobType: jobDraft.jobType.trim() || undefined,
                    projectedStartDate: jobDraft.projectedStartDate,
                  },
                },
              }).then(() => setShowJobModal(false));
            }}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </EditModal>

      <EditModal
        open={showInventoryModal}
        title="Add Inventory"
        onClose={closeInventoryEditor}
        panelClassName="max-w-md max-h-[85vh] flex flex-col overflow-visible"
        headerAction={
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-orange-200 hover:text-orange-700 disabled:opacity-50"
            aria-label="Add inventory item"
            disabled={inventoryBusy}
            onClick={addInventoryLine}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Add
          </button>
        }
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {catalogError ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {catalogError}
            </p>
          ) : null}
          {catalogLoading ? (
            <InlineLoading label="Loading catalog…" />
          ) : null}
          {!catalogLoading && !catalogError && inventoryCatalog.length === 0 ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              No catalog items yet. An org admin can add them under Inventory.
            </p>
          ) : null}
          {inventoryError ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {inventoryError}
            </p>
          ) : null}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {inventoryDraft.map((item, index) => {
              const isCollapsed =
                item.localKey !== activeInventoryLine &&
                !isInventoryLineIncomplete(item, inventoryCatalog);
              const group = item.category ?? "";
              const attr1 = item.profileType ?? "";
              const { meshSpec, dimension } = resolveCatalogSizeParts(
                inventoryCatalog,
                group,
                attr1,
                item.size ?? ""
              );
              const { resin } = splitCatalogMaterialGrade(
                item.materialGrade ?? ""
              );
              const desc2Options = getCatalogDesc2Options(
                inventoryCatalog,
                group,
                attr1
              );
              const desc3Options = getCatalogDesc3Options(
                inventoryCatalog,
                group,
                attr1,
                meshSpec
              );
              const colourOptions = getCatalogColourOptions(
                inventoryCatalog,
                group,
                attr1,
                combineCatalogSize(meshSpec, dimension),
                resin
              );
              const resinOptions = getCatalogResinOptions(
                inventoryCatalog,
                group,
                attr1,
                combineCatalogSize(meshSpec, dimension)
              );
              const groupPicked = group.trim().length > 0;
              const attr1Picked = attr1.trim().length > 0;
              const attr2Ready = groupPicked && attr1Picked;
              const attr2Resolved =
                attr2Ready &&
                (desc2Options.length === 0 || meshSpec.trim().length > 0);
              const attr3Ready = attr2Resolved;
              const attr3Resolved =
                attr3Ready &&
                (desc3Options.length === 0 || dimension.trim().length > 0);
              const materialReady = attr3Resolved;
              const colourReady =
                materialReady &&
                (resinOptions.length === 0 || resin.trim().length > 0);

              if (isCollapsed) {
                return (
                  <div
                    key={item.localKey}
                    ref={(el) => {
                      if (el) inventoryLineRefs.current.set(item.localKey, el);
                      else inventoryLineRefs.current.delete(item.localKey);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 hover:border-orange-200"
                  >
                    <button
                      type="button"
                      disabled={inventoryBusy}
                      className="min-w-0 flex-1 text-left disabled:opacity-50"
                      onClick={() => setActiveInventoryLine(item.localKey)}
                    >
                      <p className="truncate text-sm font-semibold text-[#111827]">
                        {inventoryLineTitle(item)}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {summarizeInventoryLine(item) || "No further details"}
                      </p>
                    </button>
                    <button
                      type="button"
                      aria-label="Remove inventory line"
                      disabled={inventoryBusy}
                      className="shrink-0 rounded-lg border border-[#E5E7EB] p-1.5 text-slate-400 hover:border-red-200 hover:text-red-600 disabled:opacity-50"
                      onClick={() => removeInventoryLine(item.localKey)}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                );
              }

              return (
                <div
                  key={item.localKey}
                  ref={(el) => {
                    if (el) inventoryLineRefs.current.set(item.localKey, el);
                    else inventoryLineRefs.current.delete(item.localKey);
                  }}
                  className="space-y-3 rounded-lg border border-[#E5E7EB] p-3"
                >
                  {item.id != null || inventoryDraft.length > 1 ? (
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-[#111827]">
                        {inventoryLineTitle(item)}
                      </p>
                      <div className="flex items-center gap-1.5">
                        {!isInventoryLineIncomplete(item, inventoryCatalog) ? (
                          <button
                            type="button"
                            aria-label="Collapse inventory line"
                            disabled={inventoryBusy}
                            className="rounded-lg border border-[#E5E7EB] p-1.5 text-slate-400 hover:border-orange-200 hover:text-orange-700 disabled:opacity-50"
                            onClick={() => setActiveInventoryLine(null)}
                          >
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          aria-label="Remove inventory line"
                          disabled={inventoryBusy}
                          className="rounded-lg border border-[#E5E7EB] p-1.5 text-slate-400 hover:border-red-200 hover:text-red-600 disabled:opacity-50"
                          onClick={() => removeInventoryLine(item.localKey)}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <ModalCatalogField
                    label="Product Group"
                    value={item.category ?? ""}
                    options={getCatalogProductGroups(inventoryCatalog)}
                    disabled={inventoryBusy}
                    onChange={(category) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          category,
                          profileType: "",
                          size: "",
                          materialGrade: "",
                          masterInventoryId: undefined,
                        })
                      )
                    }
                  />
                  <ModalCatalogField
                    key={`${item.localKey}-profileType-${item.category}`}
                    label="Attribute 1"
                    value={item.profileType ?? ""}
                    options={getCatalogProfileTypes(
                      inventoryCatalog,
                      item.category ?? ""
                    )}
                    disabled={inventoryBusy}
                    onChange={(profileType) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          profileType,
                          size: "",
                          materialGrade: "",
                          masterInventoryId: undefined,
                        })
                      )
                    }
                  />
                  <ModalCatalogField
                    key={`${item.localKey}-desc2-${item.category}-${item.profileType}`}
                    label="Attribute 2"
                    value={meshSpec}
                    options={desc2Options}
                    allowBlank={attr2Ready && desc2Options.length === 0}
                    disabled={inventoryBusy}
                    onChange={(nextMeshSpec) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          size: nextMeshSpec,
                          materialGrade: "",
                        })
                      )
                    }
                  />
                  <ModalCatalogField
                    key={`${item.localKey}-desc3-${item.category}-${item.profileType}-${meshSpec}`}
                    label="Attribute 3"
                    value={dimension}
                    options={desc3Options}
                    allowBlank={attr3Ready && desc3Options.length === 0}
                    disabled={inventoryBusy}
                    onChange={(nextDimension) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          size: combineCatalogSize(meshSpec, nextDimension),
                          materialGrade: "",
                        })
                      )
                    }
                  />
                  <ModalCatalogField
                    key={`${item.localKey}-grade-${item.category}-${item.profileType}-${item.size}`}
                    label="Resin / Material"
                    value={
                      splitCatalogMaterialGrade(item.materialGrade ?? "").resin
                    }
                    options={resinOptions}
                    allowBlank={materialReady && resinOptions.length === 0}
                    disabled={inventoryBusy}
                    onChange={(resin) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          materialGrade: resin,
                        })
                      )
                    }
                  />
                  <ModalCatalogField
                    key={`${item.localKey}-colour-${item.category}-${
                      item.profileType
                    }-${item.size}-${
                      splitCatalogMaterialGrade(item.materialGrade ?? "").resin
                    }`}
                    label="Primary Colour"
                    value={
                      splitCatalogMaterialGrade(item.materialGrade ?? "").colour
                    }
                    options={colourOptions}
                    allowBlank={colourReady && colourOptions.length === 0}
                    disabled={inventoryBusy}
                    onChange={(colour) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          materialGrade: combineCatalogMaterialGrade(
                            splitCatalogMaterialGrade(item.materialGrade ?? "")
                              .resin,
                            colour
                          ),
                        })
                      )
                    }
                  />
                  <ModalField
                    label="Quantity"
                    value={item.quantity != null ? String(item.quantity) : ""}
                    disabled={inventoryBusy}
                    type="number"
                    min={1}
                    step={1}
                    error={
                      item.quantity != null && item.quantity < 1
                        ? "Quantity must be at least 1"
                        : undefined
                    }
                    onChange={(qty) =>
                      setInventoryDraft((prev) =>
                        patchInventoryLine(prev, item.localKey, {
                          quantity: parseInventoryQuantity(qty),
                        })
                      )
                    }
                  />
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="btn-primary w-full"
            disabled={inventoryBusy || !job.dbId}
            onClick={() => void saveInventory()}
          >
            {inventoryBusy ? "Saving…" : "Save"}
          </button>
        </div>
      </EditModal>

      <EditModal
        open={showFileModal}
        title="Upload File"
        onClose={() => {
          if (fileUploading) return;
          setShowFileModal(false);
        }}
      >
        <div className="space-y-3">
          {!job.dbId ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              This job is not linked to the backend yet — documents cannot be
              uploaded.
            </p>
          ) : null}
          <label className="block text-sm font-medium text-slate-700">
            Select File
            <input
              type="file"
              disabled={!job.dbId || fileUploading}
              onChange={(e) =>
                setFileUploadDraft((prev) => ({
                  ...prev,
                  file: e.target.files?.[0] ?? null,
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-orange-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-orange-700 disabled:opacity-60"
            />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Folder
            <select
              value={
                fileUploadDraft.milestoneId === ""
                  ? ""
                  : String(fileUploadDraft.milestoneId)
              }
              // Not gated on milestones.length: "Others" is always a valid
              // target, so the picker stays usable on a job with no stages.
              disabled={!job.dbId || fileUploading}
              onChange={(e) =>
                setFileUploadDraft((prev) => ({
                  ...prev,
                  milestoneId:
                    e.target.value === ""
                      ? ""
                      : e.target.value === "others"
                        ? "others"
                        : Number(e.target.value),
                }))
              }
              className="mt-1 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm disabled:opacity-60"
            >
              <option value="">Select folder…</option>
              <option value="others">Others</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.stageName ?? m.stageKey ?? `Stage ${m.id}`}
                </option>
              ))}
            </select>
          </label>
          {fileUploadError ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {fileUploadError}
            </p>
          ) : null}
          <button
            className="btn-primary inline-flex w-full items-center justify-center gap-2"
            disabled={
              fileUploading ||
              !job.dbId ||
              !fileUploadDraft.file ||
              fileUploadDraft.milestoneId === ""
            }
            onClick={() => void handleUploadProjectDocument()}
          >
            {fileUploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Uploading…
              </>
            ) : (
              "Upload document"
            )}
          </button>
        </div>
      </EditModal>

      <DocumentPreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onDownload={(file) => void handleDownloadVersionFile(file)}
      />
    </div>
  );
}

function CustomerRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">
          {label}
        </p>
        <p className="break-words text-sm text-slate-700">{value}</p>
      </div>
    </div>
  );
}
