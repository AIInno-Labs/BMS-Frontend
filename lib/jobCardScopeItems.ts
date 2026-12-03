import type { OfficialJobCardData } from "@/lib/jobCardPrint";
import { escapeHtml } from "@/lib/escapeHtml";

/**
 * Scope of Work on the printed job card:
 *  1. the job's order items as an Item / specification | Qty table, and
 *  2. under it, the job's List of specifications as its own table - only
 *     when one has been written.
 * Everything prints as entered - nothing is filtered, reworded or moved.
 */

export type ScopeItemRow = {
  quantity: string;
  title: string;
  /** The item's description as written, line breaks kept. */
  details: string;
};

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

export function scopeRowsFromOrderItems(
  items: Array<Record<string, unknown>> | null | undefined
): ScopeItemRow[] {
  const rows: ScopeItemRow[] = [];
  for (const item of items ?? []) {
    if (!item) continue;
    const heading = text(item.heading) || text(item.name) || text(item.item);
    const description = text(item.description).replace(/\r\n?/g, "\n");
    // Purchase order lines carry no title: their first line stands in for it.
    const [firstLine = "", ...restLines] = description.split("\n");
    const title = heading || firstLine.trim();
    if (!title) continue;
    rows.push({
      quantity: text(item.quantity) || text(item.qty),
      title,
      details: (heading ? description : restLines.join("\n")).trim(),
    });
  }
  return rows;
}

/** One row per line of the List of specifications; blank lines dropped. */
export function specificationLines(value: unknown): string[] {
  return text(value)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function itemsTableHtml(rows: ScopeItemRow[]): string {
  const body = rows
    .map(
      (row) =>
        `<tr><td><div class="scope-items-title">${escapeHtml(row.title)}</div>` +
        (row.details
          ? `<div class="scope-items-details">${escapeHtml(row.details)}</div>`
          : "") +
        `</td><td class="scope-items-qty">${escapeHtml(row.quantity) || "&nbsp;"}</td></tr>`
    )
    .join("");
  return (
    `<table class="scope-items">` +
    `<thead><tr><th>Item / specification</th><th class="scope-items-qty">Qty</th></tr></thead>` +
    `<tbody>${body}</tbody></table>`
  );
}

function specificationsTableHtml(lines: string[]): string {
  const body = lines
    .map((line) => `<tr><td>${escapeHtml(line)}</td></tr>`)
    .join("");
  return (
    `<table class="scope-specs">` +
    `<thead><tr><th>List of specifications</th></tr></thead>` +
    `<tbody>${body}</tbody></table>`
  );
}

/** The Scope of Work body: items table, then the specifications table. */
export function scopeContentHtml(
  rows: ScopeItemRow[],
  specifications: string[]
): string {
  return (
    (rows.length ? itemsTableHtml(rows) : "") +
    (specifications.length ? specificationsTableHtml(specifications) : "")
  );
}

/**
 * Builds Scope of Work from the job itself. When the job has neither order
 * items nor a List of specifications, the backend's own lines stay - minus
 * its project-name fallback, which is the job's name rather than its scope.
 */
export function applyOrderItemsToCard(
  data: OfficialJobCardData,
  job: {
    projectName?: string | null;
    selectedItems?: Array<Record<string, unknown>> | null;
    measurements?: { materials?: Record<string, unknown> | null } | null;
  }
): OfficialJobCardData {
  const rows = scopeRowsFromOrderItems(job.selectedItems);
  const specifications = specificationLines(job.measurements?.materials?.materialsList);
  if (rows.length > 0 || specifications.length > 0) {
    return {
      ...data,
      scopeItems: rows,
      scopeSpecifications: specifications,
      scopeLines: [],
      scopeRightLines: [],
    };
  }
  const projectName = text(job.projectName);
  return {
    ...data,
    scopeLines: data.scopeLines.filter(
      (line) => !projectName || line.trim() !== projectName
    ),
  };
}
