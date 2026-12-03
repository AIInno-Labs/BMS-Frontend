import fs from "node:fs";
import path from "node:path";

import type { OfficialJobCardData } from "@/lib/jobCardPrint";
import { padInventoryRowsForPrint } from "@/lib/jobCardPrint";
import { officialDataToFieldValues } from "@/lib/jobCardPdfFieldMap";
import { escapeHtml } from "@/lib/escapeHtml";
import { scopeContentHtml } from "@/lib/jobCardScopeItems";

/** Multi-line fields: escaped like the rest, but their line breaks survive. */
const MULTILINE_FIELD_IDS = new Set([
  "scopeLines",
  "scopeRightLines",
  "notes",
  "deliveryInstructions",
]);

const INVENTORY_ROWS_MARKER = "<!--JC_INVENTORY_ROWS-->";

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

function inventoryRowsHtml(data: OfficialJobCardData): string {
  const { rows, blankStartIndex } = padInventoryRowsForPrint(data.clipRows);
  return rows
    .map((row, index) => {
      const blankClass =
        index >= blankStartIndex ? ' class="inventory-blank"' : "";
      const cells = [
        row.productGroup || "",
        row.attribute1 || "",
        row.attribute2 || "",
        row.attribute3 || "",
        row.resin || "",
        row.colour || "",
        (row.qty ?? "").trim(),
        (row.packedBy ?? "").trim(),
      ].map((value) => {
        const escaped = escapeHtml(value.trim());
        return `<td>${escaped || "&nbsp;"}</td>`;
      });
      return `<tr${blankClass}>${cells.join("")}</tr>`;
    })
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

  const logoSrc = "/frp-logo-lockup-trimmed.png";
  html = html.replace(
    "./public/frp-logo-lockup-trimmed.png",
    logoSrc
  );

  html = html.replace(INVENTORY_ROWS_MARKER, inventoryRowsHtml(data));

  const values = officialDataToFieldValues(data);

  // The right-hand Scope column only exists for commercial / add-on lines.
  // With none, drop it so the scope text uses the full width of the card.
  if (!(values.scopeRightLines ?? "").trim()) {
    html = html
      .replace(
        /<td[^>]*data-jc="scopeRightLines"[^>]*>[\s\S]*?<\/td>/i,
        ""
      )
      .replace(
        /<td width="62%"([^>]*data-jc="scopeLines")/i,
        '<td width="100%"$1'
      );
  }

  for (const [id, value] of Object.entries(values)) {
    // Inventory rows are injected above — skip legacy clip.* bindings.
    if (id.startsWith("clip.")) continue;
    html = fillDataJc(html, id, value);
  }

  // Filled last: the tables are ready-made markup (their text already escaped).
  if (data.scopeItems?.length || data.scopeSpecifications?.length) {
    const table = scopeContentHtml(
      data.scopeItems ?? [],
      data.scopeSpecifications ?? []
    );
    html = html.replace(
      /(<td[^>]*data-jc="scopeLines"[^>]*>)[\s\S]*?(<\/td>)/i,
      (_match, open: string, close: string) => `${open}${table}${close}`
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
