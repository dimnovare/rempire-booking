/**
 * sendEmail(to, subject, body): one small door for every letter, so the
 * provider can change without touching the callers. `body` is plain text,
 * or { text, html, attachments }: the HTML comes from src/lib/letters.ts,
 * and the text part always goes along for clients that show no HTML.
 *
 * Transports, chosen by env only:
 *   RESEND_API_KEY + EMAIL_FROM ⇒ Resend; EMAIL_FROM must be on a domain
 *                                 verified in that Resend account;
 *   EMAIL_TRANSPORT=console     ⇒ printed to the server log, nothing sent;
 *   neither, outside production ⇒ console (a local run);
 *   neither, in production      ⇒ EmailDisabled: callers say «not set up yet»
 *                                 (a key without EMAIL_FROM counts as neither).
 *
 * The console transport prints the text part, login codes included, so it
 * is never the default in production.
 *
 * The sender (Dim, decision page round 19, 12.12.2026): a client's inbox
 * shows «REMPIRE», not a bare address. EMAIL_FROM stays the address; the
 * name in front of it is the salon's (the caller hands it over), «REMPIRE»
 * when nobody says. An EMAIL_FROM that already carries its own name
 * («Name <address>») goes as it is written (fromHeader).
 */

export class EmailDisabled extends Error {
  constructor() {
    super("E-mail is not set up (RESEND_API_KEY).");
  }
}

export type EmailTransport = "resend" | "console" | "disabled";

/** A file sent along: a text one such as the visit's .ics, or bytes such as an invoice PDF (Phase C). */
export type Attachment = { filename: string; content: string | Uint8Array; contentType: string };
/**
 * `headers`: extra header lines nobody reads in the letter itself, such as
 * staging's X-Original-To (src/lib/test-run.ts mailGuard). Names are plain
 * `X-…` words; a value loses its line breaks, so no header is forged.
 */
export type LetterBody = { text: string; html?: string; attachments?: Attachment[]; headers?: Record<string, string> };

/** The extra headers as they may go: X- names only, values on one line, none empty. */
export function cleanHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    // eslint-disable-next-line no-control-regex
    const v = String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);
    if (/^X-[A-Za-z0-9-]+$/.test(name) && v) out[name] = v;
  }
  return out;
}

type Env = Record<string, string | undefined>;

export function emailTransport(env: Env = process.env): EmailTransport {
  // console first, as .env.example promises: it must win over Resend keys
  // that a local .env file or a test server happens to carry
  if (env.EMAIL_TRANSPORT === "console") return "console";
  if (env.RESEND_API_KEY && env.EMAIL_FROM) return "resend";
  if (env.NODE_ENV !== "production") return "console";
  return "disabled";
}

/** The name a letter is from when its caller names none. */
export const DEFAULT_FROM_NAME = "REMPIRE";

/**
 * The From header: the sender's name and the address, `REMPIRE <noreply@…>`.
 *
 * `address` is EMAIL_FROM. One that already has a name of its own (it holds
 * «<») is returned untouched. The name loses its control characters (a line
 * break in a header is how one is forged) and is cut at 80; an empty one is
 * «REMPIRE». Plain words go as they are; anything else (a comma, a dot,
 * quotes, letters outside ASCII) goes as an RFC 5322 quoted string, its
 * quotes and backslashes escaped. Letters outside ASCII stay UTF-8: the
 * provider's API takes JSON and encodes the header itself.
 */
export function fromHeader(address: string | undefined, name?: string | null): string {
  const addr = (address ?? "").trim();
  if (!addr || /[<>]/.test(addr)) return addr;
  // eslint-disable-next-line no-control-regex
  const clean = (name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim() || DEFAULT_FROM_NAME;
  const plain = /^[A-Za-z0-9 !#$%&'*+\-/=?^_`{|}~]+$/.test(clean);
  return `${plain ? clean : `"${clean.replace(/["\\]/g, "\\$&")}"`} <${addr}>`;
}

/** Letters the console transport printed, newest last (tests read it). `from`: the sender as a provider would get it. */
export const sentToConsole: ({ to: string; subject: string; from: string } & LetterBody)[] = [];

export async function sendEmail(
  to: string,
  subject: string,
  body: string | LetterBody,
  env: Env = process.env,
  /** `fromName`: the salon's name, shown as the sender; left out: «REMPIRE» */
  opts: { fromName?: string | null } = {},
): Promise<{ provider: EmailTransport; ref: string | null }> {
  const letter: LetterBody = typeof body === "string" ? { text: body } : body;
  const transport = emailTransport(env);
  if (transport === "disabled") throw new EmailDisabled();
  const from = fromHeader(env.EMAIL_FROM, opts.fromName);
  const headers = cleanHeaders(letter.headers);
  if (transport === "console") {
    sentToConsole.push({ to, subject, from, ...letter, ...(letter.headers ? { headers } : {}) });
    if (sentToConsole.length > 50) sentToConsole.shift();
    if (env.VITEST !== "true") {
      const extra = [letter.html ? "html" : "", ...(letter.attachments ?? []).map((a) => a.filename), ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(", ");
      console.log(`[email:console] to=${to} subject=${JSON.stringify(subject)}${extra ? ` (+ ${extra})` : ""}\n${letter.text}`);
    }
    return { provider: "console", ref: null };
  }
  // Resend's REST API (https://resend.com/docs/api-reference/emails/send-email).
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text: letter.text,
      ...(letter.html ? { html: letter.html } : {}),
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(letter.attachments?.length
        ? {
            attachments: letter.attachments.map((a) => ({
              filename: a.filename,
              content: (typeof a.content === "string" ? Buffer.from(a.content, "utf8") : Buffer.from(a.content)).toString("base64"),
              content_type: a.contentType,
            })),
          }
        : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
  const out = (await res.json().catch(() => ({}))) as { id?: string };
  return { provider: "resend", ref: out.id ?? null };
}
