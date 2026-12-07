"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { ChevronDown, ListChecks, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  applyJobStageSelection,
  listJobStages,
  markJobReady,
  setJobRequirement,
} from "@/lib/frp/api";
import type { FrpJobStageDTO, JobUpdateAuditAction } from "@/lib/frp/job-mapper";
import { isCancelledJob } from "@/lib/frp/job-status";
import { formatShortDate } from "@/lib/mockData";
import {
  STAGE_PATH_REQUIREMENTS,
  type ProjectRequirementKind,
} from "@/lib/frp/project-requirements";
import {
  CONFIGURABLE_TIMELINE_STAGE_IDS,
  TIMELINE_STAGES,
  bySubstageDisplayOrder,
  stageKeysForManualSelection,
} from "@/lib/jobTimelineAnalytics";
import type {
  Job,
  JobCardPrintDetails,
  JobWorkflowExtras,
  ProjectStageRequirements,
} from "@/lib/types";

/**
 * Project Requirements: one collapsible card holding three collapsible
 * sections, each saved by its own button:
 *  - Job Settings: which stages and substages the job goes through - the one
 *    place the timeline is set;
 *  - Extra Settings: the requirements the client listed;
 *  - Other Requirements: the remaining ticks, kept as information only.
 * Everything starts collapsed.
 */

type Section = "stages" | "extra" | "other";

/** Stored as requirement rows only. */
type RowKind =
  | "CASH_PAYMENT_REQUIRED"
  | "DOCUMENTS_REQUIRED"
  | "IGNORE_OVERDUE"
  | "SAMPLE_REQUIRED";

type Flag = keyof ProjectStageRequirements;

/** A row-only requirement, or a flag (kept on the job card and as a row). */
type Tick = { label: string; kind: RowKind } | { label: string; flag: Flag };

const TICKS: Record<"extra" | "other", Tick[]> = {
  extra: [
    { label: "Cash Payment Required", kind: "CASH_PAYMENT_REQUIRED" },
    { label: "Documents Required", kind: "DOCUMENTS_REQUIRED" },
    { label: "Ignore Overdue", kind: "IGNORE_OVERDUE" },
    { label: "Warranty", flag: "warranty" },
    { label: "Sample Required", kind: "SAMPLE_REQUIRED" },
  ],
  other: [
    { label: "Supply only", flag: "supplyOnly" },
    { label: "Order from Supplier – Supply Only", flag: "orderFromSupplierSupplyOnly" },
    { label: "Order from Supplier – Fabrication", flag: "orderFromSupplierFabrication" },
    { label: "Project", flag: "project" },
    { label: "Order Parts (External)", flag: "orderPartsExternal" },
    { label: "Site Visit / Measure", flag: "siteVisitMeasure" },
    { label: "Installation", flag: "installation" },
  ],
};

const tickId = (t: Tick) => ("kind" in t ? t.kind : t.flag);

/** The configurable milestones the job has, in order, as the server holds them. */
function configurableMilestones(tree: FrpJobStageDTO[]): FrpJobStageDTO[] {
  return tree
    .filter((m) =>
      CONFIGURABLE_TIMELINE_STAGE_IDS.includes(
        m.stageKey as (typeof CONFIGURABLE_TIMELINE_STAGE_IDS)[number]
      )
    )
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

function substagesOf(milestone: FrpJobStageDTO): FrpJobStageDTO[] {
  return (milestone.children ?? [])
    .filter((op) => op.stageKey)
    .sort(bySubstageDisplayOrder);
}

/** The keys a milestone can tick; one with no substages stands in for itself. */
function optionKeys(milestone: FrpJobStageDTO): string[] {
  const subs = substagesOf(milestone);
  return subs.length
    ? subs.map((op) => op.stageKey as string)
    : [milestone.stageKey as string];
}

/**
 * Ticks read off the job's real stage tree: a stage is ticked when it is not
 * disabled. This is what the job has, however it got there.
 */
function selectionFromTree(tree: FrpJobStageDTO[]): Record<string, string[]> {
  const selection: Record<string, string[]> = {};
  for (const id of CONFIGURABLE_TIMELINE_STAGE_IDS) selection[id] = [];
  for (const milestone of configurableMilestones(tree)) {
    const key = milestone.stageKey as string;
    if (milestone.disabled) continue;
    const subs = substagesOf(milestone);
    selection[key] = subs.length
      ? subs.filter((op) => !op.disabled).map((op) => op.stageKey as string)
      : [key];
  }
  return selection;
}

function sameKeys(a: string[] = [], b: string[] = []): boolean {
  return a.length === b.length && a.every((k) => b.includes(k));
}

function milestoneTitle(milestone: FrpJobStageDTO): string {
  return (
    TIMELINE_STAGES.find((s) => s.id === milestone.stageKey)?.title ??
    milestone.stageName ??
    milestone.stageKey ??
    ""
  );
}

function Collapsible({
  title,
  icon,
  open,
  onToggle,
  badge,
  level,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  badge?: React.ReactNode;
  level: "card" | "section";
  children: React.ReactNode;
}) {
  const panelId = useId();
  const header = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={panelId}
      className={`flex w-full items-center gap-2 text-left ${
        level === "card"
          ? "text-sm font-semibold text-[#111827]"
          : "px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
      }`}
    >
      {icon}
      <span className="flex-1">{title}</span>
      {badge}
      <ChevronDown
        className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
          open ? "rotate-180" : ""
        }`}
        aria-hidden
      />
    </button>
  );
  if (level === "card") {
    return (
      <article className="app-card-interactive p-4">
        {header}
        {open ? (
          <div id={panelId} className="mt-3 space-y-3">
            {children}
          </div>
        ) : null}
      </article>
    );
  }
  return (
    <section className="overflow-hidden rounded-lg border border-[#E5E7EB] bg-white">
      {header}
      {open ? (
        <div id={panelId} className="border-t border-[#E5E7EB] p-3">
          {children}
        </div>
      ) : null}
    </section>
  );
}

function TickBox({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="h-4 w-4 shrink-0 rounded border-slate-300 text-orange-600"
      />
      {label}
    </label>
  );
}

/** A section's error line and Save button. */
function SectionFooter({
  error,
  onDismissError,
  dirty,
  busy,
  disabled,
  onSave,
}: {
  error: string | null;
  onDismissError: () => void;
  dirty: boolean;
  busy: boolean;
  disabled: boolean;
  onSave: () => void;
}) {
  return (
    <div className="mt-3 space-y-2">
      {error ? (
        <p className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss"
            className="shrink-0 rounded p-0.5 text-red-500 hover:bg-red-100 hover:text-red-700"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </p>
      ) : null}
      <div className="flex justify-end">
        <button
          type="button"
          className={`inline-flex items-center justify-center rounded-lg px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-colors disabled:cursor-not-allowed ${
            dirty
              ? "bg-[#F97316] text-white hover:bg-[#EA580C]"
              : "bg-slate-200 text-slate-400"
          }`}
          onClick={onSave}
          disabled={!dirty || disabled}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

export function ProjectRequirementsCard({
  job,
  pd,
  extras,
  isSaving,
  stagesLocked,
  stagesLockedReason,
  onSavePatch,
  onStagesChanged,
  onJobChanged,
}: {
  job: Job;
  pd: JobCardPrintDetails;
  extras: JobWorkflowExtras;
  isSaving: boolean;
  /** Stages cannot be picked: cancelled, on hold or awaiting cash payment. */
  stagesLocked: boolean;
  stagesLockedReason?: string;
  onSavePatch: (
    patch: Partial<Job>,
    options?: { audit?: JobUpdateAuditAction; auditDetail?: string | null }
  ) => Promise<void>;
  onStagesChanged?: () => void;
  onJobChanged?: () => void | Promise<void>;
}) {
  const cancelled = isCancelledJob(job.status);
  const dbId = job.dbId;

  const [open, setOpen] = useState(false);
  const [sectionOpen, setSectionOpen] = useState<Record<Section, boolean>>({
    stages: false,
    extra: false,
    other: false,
  });

  // --- ticks -------------------------------------------------------------
  // Unsaved changes are kept as edits over the saved values, so saving one
  // section - which reloads the job - leaves the other sections' edits alone.
  const savedFlags = extras.projectStageRequirements ?? {};
  const savedTick = (t: Tick): boolean =>
    "kind" in t
      ? (job.requirements ?? []).find((r) => r.kind === t.kind)?.isRequired === true
      : savedFlags[t.flag] === true;
  const [tickEdits, setTickEdits] = useState<Record<string, boolean>>({});
  const tickValue = (t: Tick) => tickEdits[tickId(t)] ?? savedTick(t);
  const changedTicks = (section: "extra" | "other") =>
    TICKS[section].filter((t) => tickValue(t) !== savedTick(t));

  // --- stages ------------------------------------------------------------
  const [tree, setTree] = useState<FrpJobStageDTO[] | null>(null);
  const [treeError, setTreeError] = useState(false);
  const [stageEdits, setStageEdits] = useState<Record<string, string[]>>({});

  const loadTree = useCallback(async () => {
    if (dbId == null) return;
    try {
      // includeDisabled: switched-off stages must show, to be switched back on.
      setTree(await listJobStages(dbId, true));
      setTreeError(false);
    } catch {
      setTreeError(true);
    }
  }, [dbId]);

  useEffect(() => {
    void loadTree();
  }, [loadTree, job.currentStageKey, job.stageSelectionSource]);

  const savedStages = tree ? selectionFromTree(tree) : null;
  const stageSelection = { ...(savedStages ?? {}), ...stageEdits };
  const milestones = tree ? configurableMilestones(tree) : [];
  const stagesDirty =
    savedStages != null &&
    Object.keys(stageEdits).some((k) => !sameKeys(stageEdits[k], savedStages[k]));

  const dirty: Record<Section, boolean> = {
    stages: stagesDirty,
    extra: changedTicks("extra").length > 0,
    other: changedTicks("other").length > 0,
  };

  // --- save --------------------------------------------------------------
  const [busy, setBusy] = useState<Section | null>(null);
  const [errors, setErrors] = useState<Record<Section, string | null>>({
    stages: null,
    extra: null,
    other: null,
  });
  const [confirmStages, setConfirmStages] = useState(false);

  const saveSection = async (section: Section) => {
    if (dbId == null) return;
    setBusy(section);
    setErrors((prev) => ({ ...prev, [section]: null }));
    try {
      const ticks = section === "stages" ? [] : changedTicks(section);
      // Stages first: the server owns the stage tree, so if this fails nothing
      // else is saved and the page does not claim a pick the job lacks.
      if (section === "stages") {
        await applyJobStageSelection(
          dbId,
          stageKeysForManualSelection(stageSelection),
          "MANUAL"
        );
      }
      // Switching Cash Payment Required on locks the job on the server until
      // payment is in: every later write in this save would be refused. So it
      // goes last, after the job card and Mark Ready.
      const locksJob = (t: Tick) =>
        "kind" in t && t.kind === "CASH_PAYMENT_REQUIRED" && tickValue(t);
      const writeTick = async (t: Tick) => {
        const kind: ProjectRequirementKind | undefined =
          "kind" in t
            ? t.kind
            : STAGE_PATH_REQUIREMENTS.find((p) => p.flag === t.flag)?.kind;
        if (kind) await setJobRequirement(dbId, kind, tickValue(t));
      };
      for (const t of ticks.filter((t) => !locksJob(t))) await writeTick(t);
      // Saving the setup counts as Mark Ready, as it always has.
      if (job.isReady !== true) {
        await markJobReady(dbId);
      }

      // The job card keeps the flags and the stage pick. An older job whose
      // stages were set by the ticks has them written down as the pick they
      // amount to, so the ticks can no longer move them.
      const flagValues = Object.fromEntries(
        ticks.flatMap((t) => ("flag" in t ? [[t.flag, tickValue(t)]] : []))
      );
      const stageExtras =
        section === "stages"
          ? { manualSelectedSubStageIds: stageSelection, stageSelectionSource: "manual" as const }
          : extras.stageSelectionSource === "requirements" && savedStages
            ? { manualSelectedSubStageIds: savedStages, stageSelectionSource: "manual" as const }
            : {};
      await onSavePatch({
        printDetails: {
          ...pd,
          workflowExtras: {
            ...extras,
            projectStageRequirements:
              section === "stages"
                ? savedFlags
                : { ...savedFlags, ...flagValues, confirmed: true },
            ...stageExtras,
          },
        },
      });
      for (const t of ticks.filter(locksJob)) await writeTick(t);

      if (section === "stages") {
        setStageEdits({});
        setConfirmStages(false);
      } else {
        setTickEdits((prev) => {
          const next = { ...prev };
          for (const t of TICKS[section]) delete next[tickId(t)];
          return next;
        });
      }
      await loadTree();
      onStagesChanged?.();
      await onJobChanged?.();
    } catch (e) {
      setErrors((prev) => ({
        ...prev,
        [section]: e instanceof Error ? e.message : "Could not save",
      }));
    } finally {
      setBusy(null);
    }
  };

  const ticksDisabled = isSaving || busy != null || cancelled || dbId == null;
  const stagesDisabled = ticksDisabled || stagesLocked;

  const setStage = (key: string, keys: string[]) =>
    setStageEdits((prev) => ({ ...prev, [key]: keys }));

  const toggleSection = (key: Section) =>
    setSectionOpen((prev) => ({ ...prev, [key]: !prev[key] }));

  const footer = (section: Section, disabled: boolean) => (
    <SectionFooter
      error={errors[section]}
      onDismissError={() => setErrors((prev) => ({ ...prev, [section]: null }))}
      dirty={dirty[section]}
      busy={busy === section}
      disabled={disabled}
      onSave={() =>
        section === "stages" ? setConfirmStages(true) : void saveSection(section)
      }
    />
  );

  const tickGrid = (section: "extra" | "other") => (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {TICKS[section].map((t) => (
          <TickBox
            key={tickId(t)}
            label={t.label}
            checked={tickValue(t)}
            disabled={ticksDisabled}
            onChange={(v) => setTickEdits((prev) => ({ ...prev, [tickId(t)]: v }))}
          />
        ))}
      </div>
      {footer(section, ticksDisabled)}
    </>
  );

  return (
    <>
      <Collapsible
        level="card"
        title="Project Requirements"
        icon={<ListChecks className="h-4 w-4 shrink-0 text-[#F97316]" />}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        badge={
          job.requirementsConfirmedAt == null ? (
            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide text-red-700">
              Select project requirements
            </span>
          ) : null
        }
      >
        <Collapsible
          level="section"
          title="Job Settings"
          open={sectionOpen.stages}
          onToggle={() => toggleSection("stages")}
        >
          <p className="mb-2 text-xs text-slate-500">
            {stagesLocked && stagesLockedReason
              ? stagesLockedReason
              : "Tick the stages and substages this job goes through. This is what the timeline shows."}
          </p>
          {treeError && !tree ? (
            <p className="text-sm text-red-700">
              Stages could not be loaded.{" "}
              <button type="button" className="underline" onClick={() => void loadTree()}>
                Try again
              </button>
            </p>
          ) : !tree ? (
            <p className="text-sm text-slate-500">Loading stages…</p>
          ) : (
            <>
              <div className="space-y-2">
                {milestones.map((milestone) => {
                  const key = milestone.stageKey as string;
                  const options = optionKeys(milestone);
                  const picked = stageSelection[key] ?? [];
                  const subs = substagesOf(milestone);
                  const all = picked.length === options.length;
                  return (
                    <div key={key} className="rounded-lg border border-[#E5E7EB]">
                      <label className="flex cursor-pointer items-center gap-2 px-3 py-2 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={all}
                          ref={(el) => {
                            if (el) el.indeterminate = picked.length > 0 && !all;
                          }}
                          disabled={stagesDisabled}
                          onChange={(e) => setStage(key, e.target.checked ? options : [])}
                          className="h-4 w-4 shrink-0 rounded border-slate-300 text-orange-600"
                        />
                        <span className="flex-1 text-sm font-medium text-slate-800">
                          {milestoneTitle(milestone)}
                        </span>
                        {subs.length ? (
                          <span className="text-xs text-slate-500">
                            {picked.length}/{options.length}
                          </span>
                        ) : null}
                      </label>
                      {subs.length ? (
                        <div className="flex flex-wrap gap-x-5 gap-y-1.5 border-t border-[#E5E7EB] bg-slate-50/60 px-3 py-2 pl-9">
                          {subs.map((op) => {
                            const sub = op.stageKey as string;
                            return (
                              <label
                                key={sub}
                                className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"
                              >
                                <input
                                  type="checkbox"
                                  checked={picked.includes(sub)}
                                  disabled={stagesDisabled}
                                  onChange={(e) =>
                                    setStage(
                                      key,
                                      e.target.checked
                                        ? [...picked, sub]
                                        : picked.filter((s) => s !== sub)
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-orange-600"
                                />
                                {op.stageName ?? sub}
                              </label>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {footer("stages", stagesDisabled)}
            </>
          )}
        </Collapsible>

        <Collapsible
          level="section"
          title="Extra Settings"
          open={sectionOpen.extra}
          onToggle={() => toggleSection("extra")}
        >
          {tickGrid("extra")}
        </Collapsible>

        <Collapsible
          level="section"
          title="Other Requirements"
          open={sectionOpen.other}
          onToggle={() => toggleSection("other")}
        >
          {tickGrid("other")}
        </Collapsible>

        <p className="text-xs text-slate-500">
          Job type:{" "}
          <span className="font-medium text-slate-700">
            {job.jobType || extras.jobType || "—"}
          </span>
          {extras.projectedStartDate
            ? ` · Start: ${formatShortDate(extras.projectedStartDate)}`
            : null}
        </p>
      </Collapsible>

      <ConfirmDialog
        open={confirmStages}
        title="Update this job's stages?"
        description="This changes which stages show on the timeline for this job."
        confirmLabel="Confirm"
        cancelLabel="Cancel"
        tone="default"
        busy={busy === "stages"}
        error={errors.stages}
        onClose={() => {
          if (busy !== "stages") setConfirmStages(false);
        }}
        onConfirm={() => void saveSection("stages")}
      />
    </>
  );
}
