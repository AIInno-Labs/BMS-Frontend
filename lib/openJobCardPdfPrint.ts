import { stampExportTimestamp } from "@/lib/exportTimestamp";

const MM_TO_PX = 96 / 25.4;

/**
 * Page margins, in mm. Must match the `@page` rule in `pdf.html`. The top
 * margin holds the page header (see `headerCss`).
 */
const PAGE_MARGIN_MM = { top: 30, right: 11, bottom: 13, left: 11 };

/** Height of the printable area of an A4 portrait page, in CSS px. */
const PAGE_CONTENT_HEIGHT_PX =
  (297 - PAGE_MARGIN_MM.top - PAGE_MARGIN_MM.bottom) * MM_TO_PX;

/**
 * A section (title plus its box) no taller than this moves to the next page
 * whole instead of being split; a taller one flows across the page break.
 */
const KEEP_WHOLE_MAX_PX = PAGE_CONTENT_HEIGHT_PX / 4;

/** Sizes of the page header, matching `.jc-head` in pdf.html. */
const HEADER = {
  numberFont: "800 30px Arial, sans-serif",
  numberHeight: 32,
  numberBaseline: 28,
  logoWidth: 200,
  /** Space between the header and the rule under it. */
  gapPx: 7,
};

export type JobCardPrintLayout = {
  /** Estimated pages the card takes. */
  pages: number;
};

function cssString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\s+/g, " ").trim()}"`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgUrl(svg: string): string {
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

/** The job number as an image, so it can sit in the page margin at full size. */
function jobNumberImage(doc: Document, jobNumber: string): string | null {
  if (!jobNumber) return null;
  const ctx = doc.createElement("canvas").getContext("2d");
  let width = jobNumber.length * 20;
  if (ctx) {
    ctx.font = HEADER.numberFont;
    width = ctx.measureText(jobNumber).width;
  }
  width = Math.ceil(width) + 4;
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEADER.numberHeight}">` +
      `<text x="0" y="${HEADER.numberBaseline}" font-family="Arial, Helvetica, sans-serif" ` +
      `font-weight="800" font-size="30" fill="#1f2228">${escapeXml(jobNumber)}</text></svg>`
  );
}

/** The logo, at its card size, as an image for the page margin. */
function logoImage(doc: Document): string | null {
  const img = doc.querySelector<HTMLImageElement>(".jc-head .jc-logo");
  if (!img || !img.complete || !img.naturalWidth) return null;
  try {
    // The job card HTML embeds the logo; otherwise copy it via a canvas.
    let png = img.getAttribute("src") ?? "";
    if (!png.startsWith("data:")) {
      const canvas = doc.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      png = canvas.toDataURL("image/png");
    }
    const height = Math.round((HEADER.logoWidth * img.naturalHeight) / img.naturalWidth);
    return svgUrl(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
        `width="${HEADER.logoWidth}" height="${height}">` +
        `<image width="${HEADER.logoWidth}" height="${height}" xlink:href="${png}"/></svg>`
    );
  } catch {
    return null;
  }
}

/**
 * The page header - "Job card" (page 1) or "Job card · Page N", the job
 * number under it and the logo beside them - drawn in the top margin of
 * every page. The page margin is the only place the browser numbers pages,
 * and nothing there is ever cut by a page break. The rule under it is the
 * head of the card's frame table (pdf.html), repeated on every page.
 */
function headerCss(doc: Document): string {
  const jobNumber =
    doc.querySelector(".jc-head .jc-number")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const number = jobNumberImage(doc, jobNumber);
  const logo = logoImage(doc);
  // "\A" is a CSS line break: the number goes under the kicker.
  const left = (kicker: string) => `
      @top-left {
        content: ${kicker}${number ? ` "\\A" ${number}` : ""};
        white-space: pre;
        font: 700 11px/1.5 Arial, sans-serif;
        letter-spacing: 0.14em;
        color: #4a4d55;
        vertical-align: bottom;
        padding-bottom: ${HEADER.gapPx}px;
      }`;
  return `
    @page {
      ${left(`"JOB CARD \\00B7  PAGE " counter(page)`)}
      @top-right {
        content: ${logo ?? "none"};
        vertical-align: bottom;
        text-align: right;
        padding-bottom: ${HEADER.gapPx}px;
      }
    }
    @page :first {
      ${left(`"JOB CARD"`)}
    }`;
}

/**
 * Lays the job card out for A4 portrait. The card is one continuous flow -
 * job details, Scope of Work, Specifications, Inventory List, Notes, Pack
 * Dimensions - printed at full size:
 *
 *  - every page carries the header ("Job card · Page N", job number, logo)
 *    and the job number / revision / export time footer;
 *  - empty boxes stay small and grow with their content; nothing is stretched;
 *  - whatever does not fit on a page carries on onto the next one, so an
 *    empty card is one page and a big job takes as many as it needs;
 *  - short sections are kept whole, so a title is never left at the foot of
 *    a page with its box on the next.
 *
 * Sizes live in `pdf.html`; this only measures.
 */
export function fitJobCardForPrint(doc: Document): JobCardPrintLayout | null {
  const root = doc.querySelector<HTMLElement>(".jc-print-root");
  if (!root) return null;

  doc.head.querySelector("[data-jc-fit]")?.remove();

  for (const section of Array.from(doc.querySelectorAll<HTMLElement>(".jc-section"))) {
    section.classList.toggle(
      "jc-section--keep",
      section.getBoundingClientRect().height <= KEEP_WHOLE_MAX_PX
    );
  }

  const footer =
    doc.querySelector(".jc-watermark")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const style = doc.createElement("style");
  style.setAttribute("data-jc-fit", "1");
  style.textContent = `
    @page {
      size: A4 portrait;
      margin: ${PAGE_MARGIN_MM.top}mm ${PAGE_MARGIN_MM.right}mm ${PAGE_MARGIN_MM.bottom}mm ${PAGE_MARGIN_MM.left}mm;
      @bottom-left {
        content: ${cssString(footer)};
        font: 400 10px Arial, sans-serif;
        color: #6b6e76;
        vertical-align: top;
        padding-top: 3mm;
      }
    }
    ${headerCss(doc)}
    html, body { margin: 0 !important; padding: 0 !important; }`;
  doc.head.appendChild(style);

  const height = root.getBoundingClientRect().height;
  return { pages: Math.max(1, Math.ceil((height - 0.5) / PAGE_CONTENT_HEIGHT_PX)) };
}

/**
 * Loads the job card HTML and opens the print dialog in the current tab
 * (hidden iframe — no new tab / pop-up). The card runs onto as many pages as
 * its content needs (see `fitJobCardForPrint`).
 */
export async function printJobCardPdf(jobId: string): Promise<void> {
  const url = `/api/jobs/${encodeURIComponent(jobId)}/job-card-html`;
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("frp_access_token")
      : null;
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Could not load job card for printing.");
  }

  const html = await response.text();

  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", "Job card print");
  iframe.style.cssText =
    "position:fixed;left:0;top:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(iframe);

  const cleanup = () => {
    iframe.remove();
  };

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    cleanup();
    throw new Error("Print frame unavailable.");
  }

  doc.open();
  doc.write(html);
  doc.close();
  stampExportTimestamp(doc, ".jc-watermark");

  await new Promise<void>((resolve) => {
    const done = () => resolve();
    iframe.addEventListener("load", done, { once: true });
    if (doc.readyState === "complete") {
      done();
    } else {
      setTimeout(done, 600);
    }
  });

  const images = Array.from(doc.images);
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        })
    )
  );

  await new Promise<void>((resolve) => {
    win.requestAnimationFrame(() => {
      win.requestAnimationFrame(() => resolve());
    });
  });

  fitJobCardForPrint(doc);

  await new Promise<void>((resolve) => {
    const finish = () => {
      cleanup();
      resolve();
    };
    win.addEventListener("afterprint", finish, { once: true });
    win.focus();
    win.print();
    setTimeout(finish, 120_000);
  });
}

/** @deprecated Use printJobCardPdf */
export function openJobCardPdfPrint(jobId: string): void {
  void printJobCardPdf(jobId).catch((err) => {
    // Callers should prefer async printJobCardPdf + in-app error UI.
    // Avoid window.alert — surface via console for any leftover call sites.
    console.error(
      err instanceof Error ? err.message : "Failed to prepare job card PDF."
    );
  });
}
