import type { OfficialJobCardData, JobCardClipRow } from "@/lib/jobCardPrint";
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
  /** Only set when the item carries a real heading/name field, distinct
   *  from its description - not derived from the description's first line,
   *  so showing it never repeats the text right under it. */
  heading: string;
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
      heading,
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
      const headingHtml = row.heading
        ? `<div class="scope-paragraph-heading">${escapeHtml(row.heading)}</div>`
        : "";
      const descriptionHtml = escapeHtml(description).replace(/\r?\n/g, "<br>");
      const qtyHtml = row.quantity
        ? `<div class="scope-paragraph-qty">Qty: ${escapeHtml(row.quantity)}</div>`
        : "";
      return (
        `<div class="scope-paragraph">` +
        `<div class="scope-paragraph-desc">${headingHtml}${descriptionHtml}</div>${qtyHtml}` +
        `</div>`
      );
    })
    .join("");
}

/**
 * Specifications: the 8 Inventory List columns (Group, Attribute 1-3,
 * Resin / Material, Colour, Qty, Packed by) from the inventory's first row,
 * each its own pill - 8 when there is a row, blank ones shown as "—"; no
 * row (no inventory items) means no pills, not 8 empty boxes.
 */
export function specificationPillsFromInventoryRow(row: JobCardClipRow | undefined): string[] {
  if (!row) return [];
  const values = [
    row.productGroup,
    row.attribute1,
    row.attribute2,
    row.attribute3,
    row.resin,
    row.colour,
    row.qty,
    row.packedBy,
  ];
  return values.map((value) => (value ?? "").trim() || "—");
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
 * Builds Scope of Work from the job itself. Specifications is always the
 * Inventory List's first row, one pill per column, independent of order
 * items or the written List of specifications - never a stand-in for either.
 *
 * Scope of Work is the order items (if any) with the List of specifications
 * appended under them; with no order items, the List of specifications is
 * the whole Scope of Work; with neither, the backend's own lines stay -
 * minus its project-name fallback, which is the job's name rather than its
 * scope.
 */
export function applyOrderItemsToCard(
  data: OfficialJobCardData,
  job: {
    projectName?: string | null;
    selectedItems?: Array<Record<string, unknown>> | null;
    measurements?: { materials?: Record<string, unknown> | null } | null;
  }
): OfficialJobCardData {
  const scopeSpecifications = specificationPillsFromInventoryRow(data.clipRows?.[0]);
  const specLines = specificationLines(job.measurements?.materials?.materialsList);

  const rows = scopeRowsFromOrderItems(job.selectedItems);
  if (rows.length > 0) {
    return {
      ...data,
      scopeItems: rows,
      scopeSpecifications,
      scopeLines: [],
      // The job's own List of specifications, if written, shown under the
      // order items in the Scope of Work box.
      scopeRightLines: specLines,
    };
  }
  if (specLines.length > 0) {
    return {
      ...data,
      scopeItems: [],
      scopeSpecifications,
      scopeLines: specLines,
      scopeRightLines: [],
    };
  }
  const projectName = text(job.projectName);
  return {
    ...data,
    scopeSpecifications,
    scopeLines: data.scopeLines.filter(
      (line) => !projectName || line.trim() !== projectName
    ),
  };
}
