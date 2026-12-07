"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Download,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  PenLine,
  Plus,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { isPreviewableFile } from "@/components/DocumentPreviewModal";
import { deleteJobDocument } from "@/lib/frp/api";
import {
  JOB_FILE_FOLDERS,
  fileFolder,
  type JobFileFolder,
} from "@/lib/jobFileFolders";
import {
  JOB_FILE_SORT_OPTIONS,
  type JobFileRecord,
  type JobFileSortMode,
} from "@/lib/jobFilesSort";
import {
  fileExtensionLabel,
  getFilePreviewKind,
  getFileThumbnailStyle,
} from "@/lib/jobFileThumbnail";

function isVersionsDocument(file: JobFileRecord): boolean {
  return file.documentType === "PRODUCTION" || file.documentType === "DRAWING";
}

/** PO/drawing cards lose their delete option once reviewed — accepted/
 *  rejected versions are part of the audit trail, same rule as the
 *  Document Versions card. */
function isDeletableFile(file: JobFileRecord): boolean {
  if (!isVersionsDocument(file)) return true;
  return file.reviewStatus !== "ACCEPTED" && file.reviewStatus !== "REJECTED";
}

interface JobFilesDocumentStripProps {
  jobId: string;
  files: JobFileRecord[];
  fileSort: JobFileSortMode;
  onFileSortChange: (mode: JobFileSortMode) => void;
  /** `folder` is the active folder tab (undefined on the All tab), so the upload
   *  dialog can preselect it. */
  onUpload?: (folder?: JobFileFolder) => void;
  onDownload: (file: JobFileRecord) => void;
  /** PO / drawing clicks — parent scrolls to Document Versions. */
  onOpenFile?: (file: JobFileRecord) => void;
  /** Clicking a PDF/image thumbnail — parent opens the in-app preview modal. */
  onPreviewFile?: (file: JobFileRecord) => void;
  /** Detail-panel "Download" for versioned PO/drawing docs — always fetches
   *  the file itself, unlike `onOpenFile` which navigates to Document
   *  Versions. Falls back to `onDownload` if not provided. */
  onDownloadVersionFile?: (file: JobFileRecord) => void;
  /** FAILED SharePoint uploads — tell the user to delete and re-upload. */
  onFailedFile?: (file: JobFileRecord) => void;
  /** Full-width “Project documents” row vs compact Files widget */
  variant?: "full" | "compact";
  /** Called after a document is soft-deleted, so the parent can refetch the file list. */
  onDeleted?: () => void;
}

function PreviewIcon({ kind }: { kind: ReturnType<typeof getFilePreviewKind> }) {
  const className = "h-9 w-9 text-white/95 drop-shadow-sm";
  switch (kind) {
    case "image":
      return <FileImage className={className} aria-hidden />;
    case "drawing":
      return <PenLine className={className} aria-hidden />;
    case "document":
      return <FileSpreadsheet className={className} aria-hidden />;
    default:
      return <FileText className={className} aria-hidden />;
  }
}

function FileThumbnailTile({
  file,
  selected,
  canPreview,
  onSelect,
  onDelete,
}: {
  file: JobFileRecord;
  selected: boolean;
  /** Clicking opens the preview modal rather than downloading/navigating. */
  canPreview: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}) {
  const style = getFileThumbnailStyle(file);
  const ext = fileExtensionLabel(file.name);

  const isFailed = file.storageStatus === "FAILED";
  const isPending = file.storageStatus === "PENDING";

  return (
    <div className="group relative shrink-0">
      <button
        type="button"
        onClick={onSelect}
        className={`relative rounded-xl border p-2.5 text-left transition-all ${
          isFailed
            ? selected
              ? "border-red-400 bg-red-50 ring-2 ring-red-200/80 shadow-md"
              : "border-red-300 bg-red-50 hover:border-red-400 hover:bg-red-100/80 hover:shadow-sm"
            : selected
              ? "border-orange-300 bg-white ring-2 ring-orange-200/70 shadow-md"
              : "border-[#E5E7EB] bg-white hover:border-orange-200 hover:shadow-sm"
        }`}
        aria-pressed={selected}
        aria-label={
          isFailed
            ? `${file.name}, upload failed. Click for delete and re-upload options.`
            : canPreview
              ? `Preview ${file.name}`
              : isVersionsDocument(file)
                ? `Open ${file.name} in Document Versions`
                : `${file.name}, ${file.category}. Click to open.`
        }
      >
        {file.isManualEntry ? (
          <span
            title="Manually entered — no file attached"
            className="absolute left-1 top-1 z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-amber-500 text-xs font-bold leading-none text-white shadow-sm"
          >
            <span aria-hidden>M</span>
            <span className="sr-only">Manually entered — no file attached</span>
          </span>
        ) : null}
        {isPending ? (
          <span className="absolute inset-2 z-10 flex flex-col items-center justify-center rounded-lg bg-white/85 text-[12px] font-semibold text-orange-700">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            Uploading
          </span>
        ) : null}
        {isFailed ? (
          <span
            title={file.remarks?.trim() || "SharePoint upload failed"}
            className="absolute left-1 top-1 z-10 rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white shadow-sm"
          >
            Failed
          </span>
        ) : null}
        <div
          className={`flex h-[88px] w-[88px] flex-col items-center justify-center rounded-lg bg-gradient-to-br shadow-inner ${
            isFailed ? "from-red-100 to-red-50" : style.bg
          }`}
        >
          <div
            className="flex h-12 w-12 items-center justify-center rounded-md shadow-sm"
            style={{ backgroundColor: isFailed ? "#DC2626" : style.accent }}
          >
            <PreviewIcon kind={style.kind} />
          </div>
          <span
            className={`mt-1.5 text-[11px] font-bold tracking-wider ${
              isFailed ? "text-red-700" : "text-slate-600"
            }`}
          >
            {ext}
          </span>
        </div>
        <p
          className={`mt-2 max-w-[88px] truncate text-center text-[12px] font-semibold ${
            isFailed ? "text-red-800" : "text-slate-700"
          }`}
        >
          {file.name}
        </p>
      </button>
      {onDelete ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="absolute right-1 top-1 z-20 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-slate-700/90 text-white opacity-0 shadow-sm transition-opacity duration-150 hover:bg-red-600 group-hover:opacity-100 group-focus-within:opacity-100"
          aria-label={`Delete ${file.name}`}
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function fileKey(file: JobFileRecord): string {
  return file.documentId != null
    ? `doc-${file.documentId}`
    : `${file.name}-${file.uploadedAt ?? file.time}`;
}

export function JobFilesDocumentStrip({
  jobId,
  files,
  fileSort,
  onFileSortChange,
  onUpload,
  onDownload,
  onOpenFile,
  onPreviewFile,
  onDownloadVersionFile,
  onFailedFile,
  variant = "full",
  onDeleted,
}: JobFilesDocumentStripProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<JobFileRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const confirmDelete = async () => {
    if (!deleteTarget || deleteTarget.documentId == null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteJobDocument(deleteTarget.documentId);
      setDeleteTarget(null);
      onDeleted?.();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Could not delete document");
    } finally {
      setDeleteBusy(false);
    }
  };

  // Folder tabs (full variant). The tab shows only the files in that folder; the
  // All tab shows everything. Until the user picks one, the first folder that
  // has files is shown, so the card opens on something useful.
  const [chosenTab, setChosenTab] = useState<JobFileFolder | "all" | null>(null);
  useEffect(() => setChosenTab(null), [jobId]);

  const folderCounts = useMemo(() => {
    const counts: Record<JobFileFolder, number> = {
      site_visit: 0,
      drawing: 0,
      approval: 0,
      production: 0,
      installation: 0,
      qc: 0,
      dispatch: 0,
      others: 0,
    };
    for (const f of files) counts[fileFolder(f)] += 1;
    return counts;
  }, [files]);

  const activeTab: JobFileFolder | "all" =
    chosenTab ?? JOB_FILE_FOLDERS.find((f) => folderCounts[f.key] > 0)?.key ?? "all";
  const activeFolderLabel =
    JOB_FILE_FOLDERS.find((f) => f.key === activeTab)?.label ?? "this folder";

  const visibleFiles = useMemo(
    () =>
      variant === "compact" || activeTab === "all"
        ? files
        : files.filter((f) => fileFolder(f) === activeTab),
    [files, activeTab, variant]
  );

  const selectedFile = useMemo(() => {
    if (visibleFiles.length === 0) return null;
    return visibleFiles.find((f) => fileKey(f) === selectedKey) ?? visibleFiles[0];
  }, [visibleFiles, selectedKey]);

  useEffect(() => {
    if (variant === "compact") return;
    if (visibleFiles.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !visibleFiles.some((f) => fileKey(f) === selectedKey)) {
      setSelectedKey(fileKey(visibleFiles[0]));
    }
  }, [visibleFiles, selectedKey, variant]);

  // The Upload tiles open the dialog on the folder being viewed.
  const uploadFolder = activeTab === "all" ? undefined : activeTab;

  const sortControl = (
    <label className="inline-flex min-w-0 items-center">
      <span className="sr-only">Sort files</span>
      <select
        value={fileSort}
        onChange={(e) => onFileSortChange(e.target.value as JobFileSortMode)}
        className="max-w-[6.5rem] cursor-pointer rounded-md border border-[#E5E7EB] bg-white py-1 pl-2 pr-6 text-[12px] font-semibold uppercase tracking-wide text-slate-600 outline-none hover:border-orange-200 focus:border-orange-300 focus:ring-1 focus:ring-orange-200"
        aria-label="Sort files"
      >
        {JOB_FILE_SORT_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );

  const thumbnailRow = (
    <div className="flex flex-wrap items-start gap-3 overflow-x-auto overscroll-contain pb-1">
      {visibleFiles.map((file) => (
        <FileThumbnailTile
          key={fileKey(file)}
          file={file}
          selected={variant !== "compact" && selectedFile != null && fileKey(selectedFile) === fileKey(file)}
          canPreview={onPreviewFile != null && isPreviewableFile(file)}
          onSelect={() => {
            if (file.storageStatus === "FAILED") {
              if (variant !== "compact") setSelectedKey(fileKey(file));
              onFailedFile?.(file);
              return;
            }
            if (file.storageStatus === "PENDING") {
              if (variant !== "compact") setSelectedKey(fileKey(file));
              return;
            }
            // PDFs and images preview in-app; the Document Versions route for
            // PO/drawing docs stays reachable from the detail panel.
            if (onPreviewFile && isPreviewableFile(file)) {
              if (variant !== "compact") setSelectedKey(fileKey(file));
              onPreviewFile(file);
              return;
            }
            if (isVersionsDocument(file) && onOpenFile) {
              if (variant !== "compact") setSelectedKey(fileKey(file));
              onOpenFile(file);
              return;
            }
            if (variant === "compact") {
              onDownload(file);
              return;
            }
            setSelectedKey(fileKey(file));
          }}
          onDelete={
            variant === "full" && file.documentId != null && isDeletableFile(file)
              ? () => {
                  setDeleteError(null);
                  setDeleteTarget(file);
                }
              : undefined
          }
        />
      ))}
      {onUpload ? (
      <button
        type="button"
        onClick={() => onUpload(uploadFolder)}
        className="flex h-[88px] w-[88px] shrink-0 flex-col items-center justify-center rounded-xl border border-dashed border-orange-200 bg-orange-50/60 text-orange-700 transition-colors hover:border-orange-300 hover:bg-orange-50"
        aria-label={uploadFolder ? `Upload file to ${activeFolderLabel}` : "Upload file"}
      >
        <Plus className="h-6 w-6" aria-hidden />
        <span className="mt-1 text-[12px] font-semibold">Upload</span>
      </button>
      ) : null}
    </div>
  );

  const detailPanel = selectedFile ? (
    <div
      className={`min-w-[200px] flex-1 rounded-xl border p-4 ${
        selectedFile.storageStatus === "FAILED"
          ? "border-red-200 bg-red-50"
          : "border-[#E5E7EB] bg-[#FAFBFC]"
      }`}
    >
      <p
        className={`text-sm font-semibold ${
          selectedFile.storageStatus === "FAILED"
            ? "text-red-900"
            : "text-slate-800"
        }`}
      >
        {selectedFile.name}
      </p>
      <p
        className={`mt-1 text-xs ${
          selectedFile.storageStatus === "FAILED"
            ? "text-red-700"
            : "text-slate-500"
        }`}
      >
        {selectedFile.category} · {selectedFile.time}
      </p>
      {selectedFile.storageStatus === "PENDING" ? (
        <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-orange-700">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Uploading to SharePoint…
        </p>
      ) : null}
      {selectedFile.storageStatus === "FAILED" ? (
        <p className="mt-2 rounded-lg border border-red-200 bg-white/70 px-2.5 py-1.5 text-xs font-semibold text-red-800">
          SharePoint upload failed. Delete this file and upload again.
        </p>
      ) : null}
      <p className="mt-1 text-xs text-slate-500">Job {jobId}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {selectedFile.storageStatus === "FAILED" && onFailedFile ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 transition-colors hover:border-red-300 hover:bg-red-50"
            onClick={() => onFailedFile(selectedFile)}
          >
            Delete file
          </button>
        ) : null}
        {selectedFile.storageStatus !== "PENDING" &&
        selectedFile.storageStatus !== "FAILED" &&
        onPreviewFile &&
        isPreviewableFile(selectedFile) ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:border-orange-200 hover:text-orange-700"
            onClick={() => onPreviewFile(selectedFile)}
          >
            <Eye className="h-4 w-4 text-orange-600" aria-hidden />
            Preview
          </button>
        ) : null}
        {selectedFile.storageStatus === "PENDING" ||
        selectedFile.storageStatus === "FAILED" ? null : isVersionsDocument(selectedFile) && onOpenFile ? (
          <>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:border-orange-200 hover:text-orange-700"
              onClick={() => onOpenFile(selectedFile)}
            >
              View version →
            </button>
            {!selectedFile.isManualEntry ? (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:border-orange-200 hover:text-orange-700"
                onClick={() => (onDownloadVersionFile ?? onDownload)(selectedFile)}
              >
                <Download className="h-4 w-4 text-orange-600" aria-hidden />
                Download
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 transition-colors hover:border-orange-200 hover:text-orange-700"
            onClick={() => onDownload(selectedFile)}
          >
            <Download className="h-4 w-4 text-orange-600" aria-hidden />
            Download
          </button>
        )}
        {onUpload ? (
        <button
          type="button"
          className="text-sm font-semibold text-orange-700 hover:text-orange-800"
          onClick={() => onUpload(uploadFolder)}
        >
          Upload another →
        </button>
        ) : null}
      </div>
    </div>
  ) : (
    <div className="min-w-[200px] flex-1 rounded-xl border border-dashed border-slate-200 bg-slate-50/80 p-4">
      {files.length > 0 ? (
        <>
          <p className="text-sm font-semibold text-slate-700">
            No files in {activeFolderLabel}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Files uploaded to this folder will show here. Use the other tabs to see
            the rest of this job&apos;s documents.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm font-semibold text-slate-700">No files uploaded</p>
          <p className="mt-1 text-xs text-slate-500">
            Add specifications, drawings, POs, or QA documents for this job.
          </p>
        </>
      )}
      {onUpload ? (
      <button
        type="button"
        className="mt-3 text-sm font-semibold text-orange-700 hover:text-orange-800"
        onClick={() => onUpload(uploadFolder)}
      >
        {uploadFolder ? `Upload to ${activeFolderLabel} →` : "Upload file →"}
      </button>
      ) : null}
    </div>
  );

  if (variant === "compact") {
    return thumbnailRow;
  }

  return (
    <article className="app-card-interactive p-4 lg:col-span-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
          <FileText className="h-4 w-4 text-[#F97316]" />
          Project documents
        </p>
        {sortControl}
      </div>
      <div
        role="tablist"
        aria-label="Document folders"
        className="scrollbar-thin mt-3 flex gap-1.5 overflow-x-auto border-b border-[#E5E7EB] pb-2"
      >
        {(
          [
            { key: "all" as const, label: "All", count: files.length },
            ...JOB_FILE_FOLDERS.map((f) => ({
              key: f.key,
              label: f.label,
              count: folderCounts[f.key],
            })),
          ]
        ).map((tab) => {
          const active = tab.key === activeTab;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setChosenTab(tab.key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-semibold transition-colors ${
                active
                  ? "border-orange-300 bg-orange-50 text-orange-800"
                  : tab.count === 0
                    ? "border-transparent text-slate-400 hover:bg-slate-50 hover:text-slate-600"
                    : "border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {tab.label}
              <span
                className={`rounded-full px-1.5 text-[11px] font-bold ${
                  active ? "bg-orange-200/70 text-orange-900" : "bg-slate-100 text-slate-500"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">{thumbnailRow}</div>
        <div className="w-full shrink-0 lg:max-w-sm">{detailPanel}</div>
      </div>

      <ConfirmDialog
        open={deleteTarget != null}
        title="Delete this document?"
        description={`This removes "${deleteTarget?.name ?? "this document"}" from the job's documents. This can't be undone.`}
        confirmLabel="Delete"
        tone="danger"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={confirmDelete}
        onClose={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
      />
    </article>
  );
}
