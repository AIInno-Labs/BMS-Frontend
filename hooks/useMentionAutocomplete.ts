import { useEffect, useMemo, useRef, useState } from "react";

import type { MentionableUserDTO } from "@/lib/frp/types";
import {
  findMentionTrigger,
  insertMention,
  mentionLabel,
  type MentionTrigger,
  type PickedMention,
} from "@/lib/chat/mentions";

export interface MentionDropdownRect {
  bottom: number;
  left: number;
  width: number;
}

const MAX_RESULTS = 8;

/**
 * Caret-triggered `@mention` autocomplete over a single textarea. Keeps all
 * the "is the picker open, what's typed, what's highlighted" state so the
 * composer component only has to render it and forward key/selection events.
 *
 * Opens **upward** — `bottom: window.innerHeight - rect.top + 4` — because
 * this composer sits at the bottom of a drawer, the opposite of
 * `JobEmailRulesEditor`'s downward-opening search dropdown this was adapted
 * from. Easy to miss if copying that pattern verbatim.
 */
export function useMentionAutocomplete(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  draft: string,
  users: MentionableUserDTO[],
  onChange: (next: string, caret: number) => void
) {
  const [trigger, setTrigger] = useState<MentionTrigger | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [rect, setRect] = useState<MentionDropdownRect | null>(null);
  // Users picked into the current draft: the draft shows them as `@Name`, and
  // `encodeMentions` needs their ids to send them as mentions.
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // A sent (cleared) draft starts the next message with nothing picked.
  useEffect(() => {
    if (draft === "") setPicked([]);
  }, [draft]);

  function recompute() {
    const el = textareaRef.current;
    if (!el) {
      setTrigger(null);
      return;
    }
    const caret = el.selectionStart ?? 0;
    const next = findMentionTrigger(
      el.value,
      caret,
      pickedRef.current.map((p) => p.label)
    );
    setTrigger(next);
    setHighlighted(0);
  }

  // Recompute on every draft change (typing) - caret position is already
  // current by the time this effect runs.
  useEffect(() => {
    recompute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  useEffect(() => {
    if (!trigger) {
      setRect(null);
      return;
    }
    function updateRect() {
      const el = textareaRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect({ bottom: window.innerHeight - r.top + 4, left: r.left, width: r.width });
    }
    updateRect();
    window.addEventListener("scroll", updateRect, true);
    window.addEventListener("resize", updateRect);
    return () => {
      window.removeEventListener("scroll", updateRect, true);
      window.removeEventListener("resize", updateRect);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger]);

  const results = useMemo(() => {
    if (!trigger) return [];
    const query = trigger.query.trim().toLowerCase();
    return users
      .filter((u) => !query || (u.displayName ?? "").toLowerCase().includes(query))
      .slice(0, MAX_RESULTS);
  }, [trigger, users]);

  const open = trigger != null && results.length > 0;

  function select(user: MentionableUserDTO) {
    const el = textareaRef.current;
    if (!el || !trigger) return;
    const caret = el.selectionStart ?? draftRef.current.length;
    const { value, caret: nextCaret } = insertMention(draftRef.current, trigger, user, caret);
    const entry = { label: mentionLabel(user), id: user.id };
    pickedRef.current = [...pickedRef.current.filter((p) => p.label !== entry.label), entry];
    setPicked(pickedRef.current);
    onChange(value, nextCaret);
    setTrigger(null);
  }

  /** Returns true when the event was consumed (picker open, nav/accept/dismiss key). */
  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!open) return false;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => (h + 1) % results.length);
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => (h - 1 + results.length) % results.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      select(results[highlighted]);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setTrigger(null);
      return true;
    }
    return false;
  }

  return {
    open,
    results,
    highlighted,
    rect,
    select,
    handleKeyDown,
    onSelectionChange: recompute,
    /** Users picked into the draft, for `encodeMentions` on send. */
    picked,
  };
}
