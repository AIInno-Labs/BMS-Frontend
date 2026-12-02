import type { FrpJobDocumentDTO } from "@/lib/frp/job-mapper";

/**
 * Works out where a job's order number came from. The backend stores only the
 * number, so it is matched against the approved purchase orders and the
 * quote's events - the places that write it.
 */

export type OrderNumberPoSource = {
  documentName: string;
  version: number | null;
  typedByHand: boolean;
};

export type OrderNumberQuoteSource = {
  quoteNumber: string;
  /** ISO timestamp of the first quote event carrying this number, if known. */
  receivedAt: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

/** The PO data the backend applies on approval: edited when present, else extracted. */
function effectivePoData(doc: FrpJobDocumentDTO): Record<string, unknown> {
  const edited = asRecord(doc.editedDocumentData);
  return Object.keys(edited).length > 0 ? edited : asRecord(doc.documentData);
}

/** Approved purchase orders carrying this order number, newest version first. */
export function poSourcesFor(
  orderNumber: string,
  documents: FrpJobDocumentDTO[]
): OrderNumberPoSource[] {
  return documents
    .filter(
      (doc) =>
        doc.documentType === "PRODUCTION" &&
        doc.status === "ACCEPTED" &&
        text(effectivePoData(doc).orderNo) === orderNumber
    )
    .sort((a, b) => (b.documentVersion ?? 0) - (a.documentVersion ?? 0))
    .map((doc) => ({
      documentName: doc.documentName?.trim() || "Purchase order",
      version: doc.documentVersion ?? null,
      typedByHand:
        doc.extractionStatus === "SKIPPED" ||
        effectivePoData(doc).entrySource === "MANUAL",
    }));
}

function payloadOrderNumber(payload: unknown): string {
  return text(asRecord(asRecord(payload).accepted).order_number);
}

/** The quote, if any of its events carried this order number. */
export function quoteSourceFor(
  orderNumber: string,
  quoteNumber: string,
  quote: Record<string, unknown> | null
): OrderNumberQuoteSource | null {
  if (!quote) return null;
  const events = Array.isArray(quote.events) ? quote.events.map(asRecord) : [];
  const matches = events.filter(
    (event) => payloadOrderNumber(event.payload) === orderNumber
  );
  if (matches.length > 0) {
    const dates = matches
      .map((event) => text(event.occurredAt))
      .filter(Boolean)
      .sort();
    return { quoteNumber, receivedAt: dates[0] ?? null };
  }
  return payloadOrderNumber(quote.payload) === orderNumber
    ? { quoteNumber, receivedAt: null }
    : null;
}
