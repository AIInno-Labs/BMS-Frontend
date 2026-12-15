import type { OfficialJobCardData } from "@/lib/jobCardPrint";
import { escapeHtml } from "@/lib/escapeHtml";

/**
 * Scope of Work and Specifications on the printed job card:
 *  - Scope of Work: the job's order items as an Item / specification | Qty
 *    table;
 *  - Specifications: the job's List of specifications in one box, a line
 *    each, the section left out when none has been written.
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
    const [firstLine = ""] = description.split("\n");
    const title = heading || firstLine.trim();
    if (!title) continue;
    rows.push({
      quantity: text(item.quantity) || text(item.qty),
      title,
      // The full text as written - the heading (if any) is metadata for the
      // Specifications pill, not part of the scope text, so it is not
      // repeated here.
      details: description.trim(),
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

/** The Scope of Work box: each item's description and quantity, side by side, one row each. */
export function scopeParagraphsHtml(rows: ScopeItemRow[]): string {
  return rows
    .map((row) => {
      const description = row.details || row.title;
      const descriptionHtml = escapeHtml(description).replace(/\r?\n/g, "<br>");
      const qtyHtml = row.quantity
        ? `<div class="scope-paragraph-qty">Qty: ${escapeHtml(row.quantity)}</div>`
        : "";
      return (
        `<div class="scope-paragraph">` +
        `<div class="scope-paragraph-desc">${descriptionHtml}</div>${qtyHtml}` +
        `</div>`
      );
    })
    .join("");
}

const THICKNESS_RE = /\d+(?:\.\d+)?\s*mm\s*thick/i;
const MESH_RE = /\d+\s*(?:square\s*mesh|sq\s*mesh|mesh)/i;
const DIMENSION_RE = /\d+(?:\.\d+)?\s*[x×]\s*\d+(?:\.\d+)?/i;

function titleCase(value: string): string {
  return value.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
}

/**
 * Specifications pulled out of the first selected item's description: the
 * thickness, mesh count and dimensions (numeric patterns, found anywhere in
 * the text) plus whatever other attributes are comma-separated in its first
 * sentence (resin, colour, ...), each its own pill.
 */
export function specificationPillsFromText(value: string): string[] {
  const pills: string[] = [];

  const thickness = value.match(THICKNESS_RE)?.[0];
  if (thickness) pills.push(titleCase(thickness.replace(/\s+/g, " ")));

  const mesh = value.match(MESH_RE)?.[0];
  if (mesh) {
    const normalised = mesh.replace(/\s+/g, " ").toLowerCase();
    // Capitalise the leading word ("square"/"sq"/"mesh"), not the leading digit.
    pills.push(normalised.replace(/[a-z]/, (c) => c.toUpperCase()));
  }

  const dimension = value.match(DIMENSION_RE)?.[0];
  if (dimension) pills.push(dimension.replace(/×/i, "x").replace(/\s+/g, " ").trim());

  const firstSentence = value.split(/[.\n]/, 1)[0] ?? "";
  for (const raw of firstSentence.split(",")) {
    const clause = raw.trim();
    if (!clause || /\d/.test(clause) || /^supply\b/i.test(clause)) continue;
    pills.push(/^[A-Z0-9]+$/.test(clause) ? clause : titleCase(clause));
  }

  return pills;
}

/** The Specifications pills. */
export function specificationPillsHtml(specs: string[]): string {
  return specs
    .map((spec) => `<div class="jc-spec-pill">${escapeHtml(spec)}</div>`)
    .join("");
}

/** The Specifications box content: one line per specification. */
export function specificationLinesHtml(lines: string[]): string {
  return lines.map((line) => `<div>${escapeHtml(line)}</div>`).join("");
}

/**
 * Builds Scope of Work from the job itself. Specifications are parsed out of
 * the first selected item's description; with no order items, the List of
 * specifications stands in instead. When the job has neither, the backend's
 * own lines stay - minus its project-name fallback, which is the job's name
 * rather than its scope.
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
  if (rows.length > 0) {
    const firstItemText = rows[0].details || rows[0].title;
    return {
      ...data,
      scopeItems: rows,
      scopeSpecifications: specificationPillsFromText(firstItemText),
      scopeLines: [],
      scopeRightLines: [],
    };
  }
  const specifications = specificationLines(job.measurements?.materials?.materialsList);
  if (specifications.length > 0) {
    return {
      ...data,
      scopeItems: [],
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
