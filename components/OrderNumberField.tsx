"use client";

import { useEffect, useId, useState } from "react";
import { Info } from "lucide-react";
import { getQuote, listJobDocuments } from "@/lib/frp/api";
import {
  poSourcesFor,
  quoteSourceFor,
  type OrderNumberPoSource,
  type OrderNumberQuoteSource,
} from "@/lib/orderNumberSource";
import type { Job } from "@/lib/types";

type SourceLookup = {
  /** Order number the result belongs to, so a changed number is looked up again. */
  orderNumber: string;
  pos: OrderNumberPoSource[];
  quote: OrderNumberQuoteSource | null;
  poFailed: boolean;
  quoteFailed: boolean;
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
}

function SourceDetails({ job, result }: { job: Job; result: SourceLookup }) {
  const { pos, quote, poFailed, quoteFailed } = result;
  const latestPo = pos[0];
  const nothingFound = !latestPo && !quote;
  const lookupFailed = poFailed || quoteFailed;

  return (
    <div className="space-y-2">
      {latestPo ? (
        <p>
          <span className="font-semibold text-slate-800">
            From purchase order
          </span>
          <br />
          {latestPo.documentName}
          {latestPo.version != null ? ` (v${latestPo.version})` : ""} · approved
          {latestPo.typedByHand ? " · entered by hand" : ""}
          {pos.length > 1
            ? ` · also on ${pos.length - 1} earlier approved version${
                pos.length > 2 ? "s" : ""
              }`
            : ""}
        </p>
      ) : null}
      {quote ? (
        <p>
          <span className="font-semibold text-slate-800">From quote</span>
          <br />
          Quote {quote.quoteNumber}
          {quote.receivedAt && formatDate(quote.receivedAt)
            ? ` · received ${formatDate(quote.receivedAt)}`
            : ""}
        </p>
      ) : null}
      {nothingFound && !lookupFailed ? (
        <p>
          {job.origin === "FACTORY"
            ? "Entered when the job was created."
            : "Source not available. No approved purchase order or quote event carries this number."}
        </p>
      ) : null}
      {poFailed ? <p>Purchase order details could not be loaded.</p> : null}
      {quoteFailed ? <p>Quote details are not available.</p> : null}
    </div>
  );
}

/** Read-only order number with an info button explaining where it came from. */
export function OrderNumberField({ job }: { job: Job }) {
  const orderNumber = job.orderNumber?.trim() ?? "";
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [result, setResult] = useState<SourceLookup | null>(null);
  const open = hovered || pinned;
  const inputId = useId();
  const popoverId = useId();
  const current = result?.orderNumber === orderNumber ? result : null;
  const { dbId, quoteNumber } = job;

  // Looked up only once the info is asked for, so opening the form costs nothing.
  useEffect(() => {
    if (!open || !orderNumber || current) return;
    let cancelled = false;
    void (async () => {
      const [docs, quote] = await Promise.allSettled([
        dbId
          ? listJobDocuments(dbId, { type: "PRODUCTION", sort: "ALL" })
          : Promise.resolve([]),
        quoteNumber ? getQuote(quoteNumber) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      setResult({
        orderNumber,
        pos:
          docs.status === "fulfilled"
            ? poSourcesFor(orderNumber, docs.value)
            : [],
        quote:
          quote.status === "fulfilled" && quoteNumber
            ? quoteSourceFor(orderNumber, quoteNumber, quote.value)
            : null,
        poFailed: docs.status === "rejected",
        quoteFailed: quote.status === "rejected",
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [open, orderNumber, current, dbId, quoteNumber]);

  return (
    <div className="text-sm font-medium text-slate-700">
      <div
        className="relative inline-flex items-center gap-1.5"
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHovered(true);
        }}
        onPointerLeave={() => setHovered(false)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setPinned(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setPinned(false);
            setHovered(false);
          }
        }}
      >
        <label htmlFor={inputId}>Order No</label>
        <button
          type="button"
          onClick={() => setPinned((v) => !v)}
          aria-label="Where this order number came from"
          aria-expanded={open}
          aria-controls={popoverId}
          className="rounded-full p-0.5 text-slate-400 hover:text-orange-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-400"
        >
          <Info className="h-4 w-4" aria-hidden />
        </button>
        {open ? (
          <div
            id={popoverId}
            role="status"
            // top-full with padding rather than a margin: no gap for the
            // pointer to fall through on its way into the popover.
            className="absolute left-0 top-full z-20 w-72 pt-1"
          >
            <div className="rounded-lg border border-[#E5E7EB] bg-white p-3 text-xs font-normal text-slate-600 shadow-lg">
              {!orderNumber ? (
                <p>
                  No order number yet. It is filled in from the quote, or when a
                  purchase order is approved.
                </p>
              ) : current ? (
                <SourceDetails job={job} result={current} />
              ) : (
                <p>Checking where this number came from…</p>
              )}
              {orderNumber ? (
                <p className="mt-2 border-t border-[#E5E7EB] pt-2 text-slate-500">
                  It changes if a new purchase order or quote update carries a
                  different number.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <input
        id={inputId}
        type="text"
        value={orderNumber || "—"}
        readOnly
        className="mt-1 w-full cursor-default rounded-lg border border-[#E5E7EB] bg-slate-50 px-3 py-2 text-sm font-normal text-slate-600 outline-none"
      />
    </div>
  );
}
