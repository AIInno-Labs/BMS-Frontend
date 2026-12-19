import fs from "node:fs";
import path from "node:path";

import type { OfficialJobCardData } from "@/lib/jobCardPrint";
import { officialDataToFieldValues } from "@/lib/jobCardPdfFieldMap";
import { escapeHtml } from "@/lib/escapeHtml";
import {
  scopeParagraphsHtml,
  specificationLinesHtml,
  specificationPillsHtml,
} from "@/lib/jobCardScopeItems";

/** Multi-line fields: escaped like the rest, but their line breaks survive. */
const MULTILINE_FIELD_IDS = new Set(["scopeLines", "notes"]);

const INVENTORY_ROWS_MARKER = "<!--JC_INVENTORY_ROWS-->";
const SPECS_MARKER = "<!--JC_SPECS-->";

let cachedTemplate: string | null = null;

function loadPdfTemplate(): string {
  // Always re-read in development so pdf.html edits show up without a restart.
  if (process.env.NODE_ENV !== "production" || !cachedTemplate) {
    cachedTemplate = fs.readFileSync(
      path.join(process.cwd(), "pdf.html"),
      "utf8"
    );
  }
  return cachedTemplate;
}

let cachedLogoSrc: string | null = null;

/** The logo as a data URL; its public path if the file cannot be read. */
function logoSrc(): string {
  if (!cachedLogoSrc) {
    try {
      const bytes = fs.readFileSync(
        path.join(process.cwd(), "public", "frp-logo-horizontal.png")
      );
      cachedLogoSrc = `data:image/png;base64,${bytes.toString("base64")}`;
    } catch {
      return "/frp-logo-horizontal.png";
    }
  }
  return cachedLogoSrc;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Break points after "@" and "." so a long email wraps at a sensible spot. */
function withEmailBreaks(escaped: string): string {
  return escaped.replace(/([@.])/g, "$1<wbr>");
}

function fillDataJc(html: string, id: string, raw: string): string {
  const value = MULTILINE_FIELD_IDS.has(id)
    ? // The field map joins scope lines with "<br>"; that is the only tag let through.
      escapeHtml(raw).replace(/&lt;br&gt;|\r?\n/g, "<br>")
    : id === "contactEmail"
      ? withEmailBreaks(escapeHtml(raw))
      : escapeHtml(raw);
  const pattern = new RegExp(
    `(<[^>]*\\bdata-jc="${escapeRegex(id)}"[^>]*>)([\\s\\S]*?)(</[^>]+>)`,
    "i"
  );
  // A function, so a "$" in the text is not read as a replacement pattern.
  return html.replace(
    pattern,
    (_match, open: string, _old: string, close: string) => `${open}${value}${close}`
  );
}

/**
 * One row per inventory line - no blank padding rows. Empty descriptive
 * cells show "—"; Qty and Packed By stay blank so they can be written in.
 */
function inventoryRowsHtml(data: OfficialJobCardData): string {
  const rows = data.clipRows ?? [];
  if (rows.length === 0) {
    return `<tr><td colspan="8" class="jc-inventory-empty">No inventory items</td></tr>`;
  }
  const cell = (value: string | undefined | null, dash: boolean) => {
    const text = escapeHtml((value ?? "").trim());
    return `<td>${text || (dash ? "—" : "&nbsp;")}</td>`;
  };
  return rows
    .map((row) =>
      [
        cell(row.productGroup, true),
        cell(row.attribute1, true),
        cell(row.attribute2, true),
        cell(row.attribute3, true),
        cell(row.resin, true),
        cell(row.colour, true),
        cell(row.qty, false),
        cell(row.packedBy, false),
      ].join("")
    )
    .map((cells) => `<tr>${cells}</tr>`)
    .join("\n");
}

export type JobCardPrintHtmlOptions = {
  /** Opens the browser print dialog when the page loads. */
  autoprint?: boolean;
};

/** Fills `pdf.html` bindings from official print data. */
export function buildJobCardPrintHtml(
  data: OfficialJobCardData,
  options?: JobCardPrintHtmlOptions
): string {
  let html = loadPdfTemplate();

  // Embedded, so the print code can redraw it in every page's header.
  html = html.replaceAll("./public/frp-logo-horizontal.png", logoSrc());

  html = html.replace(INVENTORY_ROWS_MARKER, inventoryRowsHtml(data));

  // Always shown: an empty Specifications box prints small.
  html = html.replace(SPECS_MARKER, () =>
    data.scopeItems?.length
      ? specificationPillsHtml(data.scopeSpecifications ?? [])
      : specificationLinesHtml(data.scopeSpecifications ?? [])
  );

  const values = officialDataToFieldValues(data);
  // One Scope of Work box: any lines the backend set aside for a second
  // column follow the others.
  values.scopeLines = [values.scopeLines, values.scopeRightLines]
    .filter((v) => (v ?? "").trim())
    .join("<br>");

  for (const [id, value] of Object.entries(values)) {
    // Inventory rows are injected above — skip legacy clip.* bindings.
    if (id.startsWith("clip.")) continue;
    html = fillDataJc(html, id, value);
  }

  // Filled last: the markup is ready-made (its text already escaped).
  if (data.scopeItems?.length) {
    const paragraphs = scopeParagraphsHtml(data.scopeItems);
    // The job's own List of specifications, if written, follows the order
    // items rather than replacing them.
    const specLines = data.scopeRightLines?.length
      ? `<div class="scope-specification-lines">${specificationLinesHtml(data.scopeRightLines)}</div>`
      : "";
    const content = paragraphs + specLines;
    html = html.replace(
      /(<div[^>]*data-jc="scopeLines"[^>]*>)[\s\S]*?(<\/div>)/i,
      (_match, open: string, close: string) => `${open}${content}${close}`
    );
  }

  if (options?.autoprint) {
    html = html.replace(
      "</body>",
      `<script>
window.addEventListener("load",function(){
  window.focus();
  window.print();
  window.addEventListener("afterprint",function(){window.close();});
});
</script></body>`
    );
  }

  return html;
}
