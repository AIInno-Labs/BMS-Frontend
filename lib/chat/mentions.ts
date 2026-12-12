import type { MentionableUserDTO } from "@/lib/frp/types";

/**
 * Parsing/formatting for chat mentions, shared by the message renderer, the
 * `@` picker, and tests - kept dependency-free (no React) so the regex
 * cannot drift between the three, and so it can be unit-tested in isolation.
 *
 * Mirrors the server's `MentionParser` (`com.argus.frp.service.chat`)
 * exactly - that class is the authority on what counts as a mention; this
 * file must match it.
 */

/** Same shape as the server's `MENTION_ALL` - see that class for the full rationale. */
export const MENTION_ALL_RE = /(?<![\w./@-])@all\b/gi;

/**
 * `@[Jane Doe](user:42)` - produced only by the picker inserting a selection,
 * never typed by hand, so (like the server) this is an exact match, not
 * case-insensitive. Label excludes `]` and newlines so it cannot swallow the
 * rest of the message; the id is capped at 18 digits to match the server's
 * overflow guard, though the frontend never parses it as more than a string
 * for rendering.
 */
export const MENTION_USER_RE = /@\[([^\]\r\n]{1,120})\]\(user:(\d{1,18})\)/g;

/** Alternation of both, for a single `matchAll` pass over a message body. */
export const MENTION_TOKEN_RE = new RegExp(
  `${MENTION_USER_RE.source}|${MENTION_ALL_RE.source}`,
  "gi"
);

/** The literal markup the picker inserts for a selected user. */
export function formatMentionToken(user: MentionableUserDTO): string {
  return `@[${user.displayName ?? "User " + user.id}](user:${user.id})`;
}

export interface MentionTrigger {
  /** Index into the textarea value where the `@` starts. */
  start: number;
  /** Text typed after the `@` so far, for filtering the picker's results. */
  query: string;
}

/**
 * Whether the caret is sitting inside an "in-progress" `@mention` the picker
 * should offer to complete, and if so, where it starts and what's been typed.
 *
 * Trigger rules, kept strict for the same reason `MentionParser`'s `@all`
 * regex is strict - a stray match opens an unwanted popup, which is annoying
 * but not dangerous (unlike a stray `@all` match, which pages the org), so
 * these are about usability, not safety:
 * - Fires on an `@` that starts a token - preceded by start-of-string or
 *   whitespace - which keeps the popup off email addresses as they're typed.
 * - The query may contain letters, spaces, apostrophes, hyphens and periods
 *   (covers "O'Brien", "Mary-Anne", "J. Smith"), up to 30 chars, no newline.
 * - Not triggered from inside already-completed `@[Name](user:ID)` markup -
 *   the caret there is "inside a mention", not "starting one".
 */
export function findMentionTrigger(
  value: string,
  caret: number,
  /** Names already picked into the draft: an `@Name` of one is finished, not in progress. */
  pickedLabels: string[] = []
): MentionTrigger | null {
  const uptoCaret = value.slice(0, caret);
  const at = uptoCaret.lastIndexOf("@");
  if (at === -1) return null;

  const charBefore = at === 0 ? null : uptoCaret[at - 1];
  if (charBefore !== null && !/\s/.test(charBefore)) return null;

  // The caret is past a picked `@Name`: that mention is complete, so typing
  // on after it must not reopen the picker.
  if (
    pickedLabels.some(
      (label) =>
        value.startsWith(`@${label}`, at) && caret >= at + 1 + label.length
    )
  ) {
    return null;
  }

  const between = uptoCaret.slice(at + 1, caret);
  if (between.includes("\n") || between.length > 30) return null;
  if (!/^[A-Za-z .'-]*$/.test(between)) return null;

  // Already-completed markup: if what follows the caret on this line closes
  // out a `](user:ID)` tail, the caret is inside a finished mention, not
  // starting a new one.
  const afterCaret = value.slice(caret, caret + 200);
  if (/^[^\]\r\n]*\]\(user:\d{1,18}\)/.test(afterCaret) && between.length > 0) {
    return null;
  }

  return { start: at, query: between };
}

/** A user picked into the draft: shown there as `@label`, sent as markup. */
export interface PickedMention {
  label: string;
  id: number;
}

/** The name a picked user shows as in the draft (`@` + this). */
export function mentionLabel(user: MentionableUserDTO): string {
  return user.displayName ?? `User ${user.id}`;
}

/**
 * Splices the selected user in at the trigger as plain `@Name`, replacing the
 * partially-typed `@query`, and returns the caret position just after it
 * (plus a trailing space, so the author can keep typing immediately). The
 * draft only ever shows names; `encodeMentions` turns them into markup on
 * send.
 */
export function insertMention(
  value: string,
  trigger: MentionTrigger,
  user: MentionableUserDTO,
  caret: number
): { value: string; caret: number } {
  const text = `@${mentionLabel(user)} `;
  const before = value.slice(0, trigger.start);
  const after = value.slice(caret);
  return {
    value: before + text + after,
    caret: before.length + text.length,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The draft as sent: every `@Name` of a picked user becomes the server's
 * `@[Name](user:id)` markup. Longer names go first, so "@Ann Lee" is not
 * caught as "@Ann". A picked name the author has since deleted simply is not
 * there to convert; a name typed by hand without picking stays plain text.
 */
export function encodeMentions(draft: string, picked: PickedMention[]): string {
  const byLabel = new Map<string, number>();
  for (const p of picked) byLabel.set(p.label, p.id);
  const labels = [...byLabel.keys()].sort((a, b) => b.length - a.length);
  if (labels.length === 0) return draft;
  // Same start rule as the picker's trigger: `@` at the start or after
  // whitespace; and the name must end at a word boundary.
  const pattern = new RegExp(
    `(^|\\s)@(${labels.map(escapeRegExp).join("|")})(?![\\w'-])`,
    "g"
  );
  return draft.replace(
    pattern,
    (_m, lead: string, label: string) =>
      `${lead}@[${label}](user:${byLabel.get(label)})`
  );
}

/**
 * Mention markup as plain names, for places that show a message as text (the
 * notification preview). The preview is cut at 280 characters, so markup cut
 * short at the very end is reduced to its name too.
 */
export function mentionsToPlainText(text: string): string {
  const plain = text.replace(MENTION_USER_RE, (_m, label: string) => label);
  // A token cut off at the end: `@[Name`, `@[Name](us`, `@[Name](user:4`…
  const cut = /@\[([^\]\r\n]*)(\][^\s]*)?$/.exec(plain);
  if (cut && "](user:".startsWith((cut[2] ?? "").replace(/\d+$/, "").slice(0, 7))) {
    return plain.slice(0, cut.index) + cut[1];
  }
  return plain;
}
