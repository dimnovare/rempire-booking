/**
 * «Сообщения»: one message opened from the log (round 23, board 2; the
 * log is message-log.ts). What it said as it went, who carried it and its
 * number there, its SMS parts and tries, its way from the queue (queued,
 * sent, opened; the provider's error word for word when it failed), to
 * whom and about which visit. Nothing here sends it again.
 *
 * The text is built again from the row's payload by the builders the
 * outbox sends with (src/lib/outbox.ts), never by words of our own:
 *   - an SMS: messageText, with the link it had. The birthday's, the
 *     invitation's and the review request's are the salon's pages and are
 *     built again whole; the reminder's own short link (/v/…) is minted at
 *     send time and only its hash is kept, so it shows as stars of the
 *     same length, and the words the one SMS part had room for come out
 *     the same;
 *   - a notification: its title and words (pushText, clientPushText,
 *     clientReminderText; the hand-written one its own);
 *   - a letter: its subject (letterSubject, messageLetter) and what it is
 *     about. A letter about a visit is built from the visit when it goes
 *     and is not kept, so it shows the visit as it is now; a hand-written
 *     one its words.
 * A login code's text never shows: not its words, not its code, not in
 * the provider's error (message-log.ts isSecret).
 *
 * The rights and the cut are the log's: the log's own right opens it, the
 * phones' right shows the contact whole (in the provider's error too), a
 * login limited to some barbers gets only their visits' messages. An id
 * outside that is the same as one that does not exist: null. The payload
 * never leaves the server.
 *
 * No Next.js here: the page, its action and the tests call the same code.
 */
import type { Business } from "../availability";
import type { Querier } from "../db";
import { can, maskEmail, maskPhone, type Holder } from "../auth/rights";
import { COPY, eur, INTL, isLocale, pick, type Locale } from "../i18n";
import { clientHome, letterSubject, messageLetter, reviewFormUrl } from "../letters";
import { clientReminderText, messageText } from "../outbox";
import { clientPushText, clientVisitPushText, isClientVisitKind, pushText, type ClientPushKind } from "../push-kinds";
import { siteUrl } from "../site";
import { localParts } from "../tz";
import { seenClientsSql } from "./client-scope";
import type { MessageChannel } from "./message-filter";
import { isSecret, MESSAGES_FROM, seenMessagesSql, WRITTEN, type MessageWa } from "./message-log";

/**
 * What a message said, as it went:
 *   secret  a login code's: never shown;
 *   none    nothing to build it from any more (a letter about a visit with
 *           no time kept, an invoice with no number);
 *   sms     its words; `linkHidden`: the reminder's own link, as stars;
 *   letter  its subject, then the words written by hand or the visit it is
 *           about (`lines`, in the letter's language) with the letter's
 *           main button;
 *   push    the banner: its title and words.
 */
export type MessageBody =
  | { form: "secret" }
  | { form: "none" }
  | { form: "sms"; text: string; linkHidden: boolean }
  | { form: "letter"; subject: string | null; words: string | null; lines: string[]; button: string | null }
  | { form: "push"; title: string; text: string | null };

export type MessageDetail = {
  id: string;
  kind: string;
  channel: MessageChannel;
  /** the outbox's status, or «opened»: a letter sent and then opened (as the log has it) */
  status: string;
  body: MessageBody;
  /** queued, due (moves on a retry), sent, opened: ms */
  createdAt: number;
  sendAt: number;
  sentAt: number | null;
  openedAt: number | null;
  /** resend, messaggio, meta, webpush, console; null while it has not gone */
  provider: string | null;
  /** the provider's own number of it; a notification's «sent/phones» («2/2») */
  providerRef: string | null;
  segments: number | null;
  attempts: number;
  /** why it failed or was not sent, as the provider or the outbox wrote it; null while nothing went wrong */
  error: string | null;
  /** the phone or the address, masked without the right; null for a notification or an anonymised client */
  contact: string | null;
  name: string | null;
  toStaff: boolean;
  /** the client's card, when the login sees him */
  clientId: string | null;
  /** the visit it is about, and its day on the salon's clock (the journal's address) */
  visit: { at: number; date: string; staffId: string; staffName: string | null } | null;
  /** who a letter is from: the salon's name (src/lib/outbox.ts, fromName) */
  from: string;
  wa: MessageWa | null;
};

type Biz = Pick<Business, "id" | "name" | "timezone"> & Partial<Pick<Business, "slug" | "kind">>;

export type BodyInput = {
  kind: string;
  channel: MessageChannel;
  locale: string;
  payload: Record<string, unknown> | null;
  /** the visit the row names, as it is now */
  visit: { startsAt: string; staff: string | null; services: { ru?: string; et?: string; en?: string }[]; totalCents: number; address: string | null } | null;
  business: Biz;
  /** the client pages' address, as the outbox builds its links (src/lib/site.ts) */
  origin: string;
  /** an invoice letter's invoice */
  invoice?: { number: string | null; credit: boolean } | null;
};

/** The reminder's token: 12 random bytes in base64url (outbox.ts, mintVisitLink(…, 12)). In GSM-7, as the token is. */
const STARS = "*".repeat(16);
/** The letters about one visit: built from the visit when they go. */
const VISIT_LETTERS = new Set(["confirmation", "reminder_email", "moved", "cancelled"]);
const CLIENT_PUSH: readonly ClientPushKind[] = ["birthday", "no_show", "review_request"];
const isClientPush = (k: string): k is ClientPushKind => (CLIENT_PUSH as readonly string[]).includes(k);
const NONE: MessageBody = { form: "none" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const ms = (v: Date | string | null) => (v == null ? null : new Date(v).getTime());

/** The link an SMS of ours had (outbox.ts compose, composeClientMessage). */
function smsLink(m: BodyInput, L: Locale): string {
  const home = clientHome(m.origin, { name: m.business.name, slug: m.business.slug, kind: m.business.kind });
  if (m.kind === "reminder") return m.visit ? `${m.origin}/v/${STARS}` : "";
  if (m.kind === "birthday" || m.kind === "no_show") return `${home}/${L}`;
  // the SMS is in English: the salon's page in English
  if (m.kind === "review_request") return reviewFormUrl(home, "en");
  return "";
}

/** A letter's visit in its own language: the day and time, the services · barber · total, the place. */
function visitLines(v: NonNullable<BodyInput["visit"]>, kind: string, L: Locale, tz: string): string[] {
  const at = new Intl.DateTimeFormat(INTL[L], { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(Date.parse(v.startsAt));
  // a cancelled visit's letter names no total (letters.ts visitLetter)
  const what = [v.services.map((s) => pick(s, L)).filter(Boolean).join(" + "), v.staff ?? "", kind === "cancelled" ? "" : eur(v.totalCents)].filter(Boolean).join(" · ");
  return [at, what, v.address ?? ""].filter(Boolean);
}

/** What a message said, whole, built as it went (see the top of this file). */
export function messageBody(m: BodyInput): MessageBody {
  const p = m.payload && typeof m.payload === "object" ? m.payload : {};
  if (isSecret(m.kind, p)) return { form: "secret" };
  const L: Locale = isLocale(m.locale) ? m.locale : "ru";
  const startsAt = str(p.startsAt) ?? m.visit?.startsAt ?? null;
  const tz = str(p.tz) ?? m.business.timezone;
  const business = str(p.business) ?? m.business.name;
  const staff = str(p.staff) ?? m.visit?.staff ?? undefined;
  const filled = { ...p, startsAt: startsAt ?? undefined, tz, business, staff };
  const words = WRITTEN.has(m.kind) ? str(p.text) : null;

  if (m.channel === "sms") {
    if (WRITTEN.has(m.kind)) return words ? { form: "sms", text: words, linkHidden: false } : NONE;
    const link = smsLink(m, L);
    const text = messageText({ kind: m.kind, locale: L, payload: filled }, link);
    return text ? { form: "sms", text, linkHidden: link.endsWith(STARS) && text.includes(STARS) } : NONE;
  }

  if (m.channel === "email") {
    if (WRITTEN.has(m.kind)) {
      if (!words) return NONE;
      // the sender's own subject; the salon's name there is none of his (outbox.ts composeWritten)
      const given = str(p.subject);
      const letter = messageLetter({
        locale: L,
        origin: m.origin,
        text: words,
        subject: given && given !== m.business.name.trim() ? given : null,
        business: { name: m.business.name, slug: m.business.slug, kind: m.business.kind },
      });
      return { form: "letter", subject: letter.subject, words, lines: [], button: null };
    }
    const subject = letterSubject(m.kind, L, { startsAt, tz, number: m.invoice?.number ?? null, credit: m.invoice?.credit });
    const v = VISIT_LETTERS.has(m.kind) ? m.visit : null;
    const lines = v ? visitLines(v, m.kind, L, m.business.timezone) : [];
    if (!subject && !lines.length) return NONE;
    const c = COPY[L];
    return { form: "letter", subject, words: null, lines, button: v ? (m.kind === "cancelled" ? c.again : c.changeCancel) : null };
  }

  // a notification: the banner as the phone showed it (outbox.ts composePush, composeClientMessage)
  if (WRITTEN.has(m.kind)) return words ? { form: "push", title: str(p.subject) ?? "REMPIRE", text: words } : NONE;
  if (m.kind === "client_reminder") {
    const t = clientReminderText({ locale: L, payload: filled, appointment_id: null }, "");
    return t ? { form: "push", title: t.title, text: t.body } : NONE;
  }
  if (isClientVisitKind(m.kind)) {
    const t = clientVisitPushText(m.kind, { business, startsAt: startsAt ?? undefined, staff, fromStart: str(p.fromStart) ?? undefined, fromStaff: str(p.fromStaff) ?? undefined, tz }, L);
    return t ? { form: "push", title: t.title, text: t.body } : NONE;
  }
  if (isClientPush(m.kind)) {
    const t = clientPushText(m.kind, { business, startsAt: startsAt ?? undefined, tz, date: str(p.date) ?? undefined }, L);
    return t ? { form: "push", title: t.title, text: t.body } : NONE;
  }
  if (m.kind === "day_plan" || m.kind === "own_plan") {
    // the plan's numbers are counted when it goes and not kept: its title and its day
    const date = str(p.date);
    const t = date ? pushText(m.kind, { ...p, count: 0 }, L) : null;
    return t && date ? { form: "push", title: t.title, text: `${date.slice(8, 10)}.${date.slice(5, 7)}` } : NONE;
  }
  const t = pushText(m.kind, p, L);
  return t ? { form: "push", title: t.title, text: t.body } : NONE;
}

/**
 * The provider's error as it wrote it, but for what this login may not
 * read: a login code anywhere in it, and the number or the address whole
 * without the phones' right.
 */
function scrub(s: string | null, o: { recipient: string; channel: MessageChannel; phones: boolean; payload: Record<string, unknown> }): string | null {
  if (!s) return null;
  let t = s;
  const code = o.payload.code;
  if ((typeof code === "string" || typeof code === "number") && String(code).length >= 3) t = t.split(String(code)).join("•".repeat(String(code).length));
  if (!o.phones && o.recipient) {
    const masked = (o.channel === "email" ? maskEmail(o.recipient) : maskPhone(o.recipient)) ?? "•••";
    for (const whole of [o.recipient, o.recipient.replace(/\D/g, "")]) if (whole.length >= 5) t = t.split(whole).join(masked);
  }
  return t;
}

/**
 * One message of the log, for this login: null when it does not exist, is
 * not this business's, is Altegio's, or is outside what the login sees.
 * `who` null: no cut (the tests). `origin`: the client pages' address the
 * outbox built its links on.
 */
export async function messageDetail(q: Querier, business: Biz, id: string, who: Holder | null = null, origin: string = siteUrl().origin): Promise<MessageDetail | null> {
  if (who && !can(who, "reports.messages")) return null;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const phones = !who || can(who, "reports.messages.phones");
  const params: unknown[] = [business.id, id];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const where = `n.business_id = $1 and n.id = $2 and n.provider is distinct from 'altegio'${seenMessagesSql(who, p)}`;
  const [r] = await q<{
    id: string;
    created_at: Date | string;
    channel: MessageChannel;
    kind: string;
    status: string;
    send_at: Date | string;
    sent_at: Date | string | null;
    opened_at: Date | string | null;
    recipient: string;
    locale: string;
    payload: Record<string, unknown> | null;
    provider: string | null;
    provider_ref: string | null;
    segments: number | null;
    attempts: number;
    last_error: string | null;
    user_id: string | null;
    via: string | null;
    wa_id: string | null;
    wa_status: string | null;
    wa_status_at: Date | string | null;
    wa_error: string | null;
    sms_fallback: string | null;
    sms_fallback_at: Date | string | null;
    visit_at: Date | string | null;
    staff_id: string | null;
    staff_name: string | null;
    total_cents: number | null;
    address: string | null;
    services: { ru?: string; et?: string; en?: string }[] | null;
    client_id: string | null;
    client_name: string | null;
    client_seen: boolean;
    user_name: string | null;
    user_email: string | null;
    invoice_number: string | null;
    invoice_kind: string | null;
  }>(
    `select n.id, n.created_at, n.channel, n.kind, n.status, n.send_at, n.sent_at, n.opened_at, n.recipient, n.locale,
            n.payload, n.provider, n.provider_ref, n.segments, n.attempts, n.last_error, n.user_id,
            n.via, n.wa_id, n.wa_status, n.wa_status_at, n.wa_error, n.sms_fallback, n.sms_fallback_at,
            a.starts_at as visit_at, a.staff_id, s.display_name as staff_name, a.total_cents, l.address,
            (select coalesce(jsonb_agg(x.name order by x.position), '[]'::jsonb) from appointment_services x where x.appointment_id = a.id) as services,
            c.id as client_id, case when c.anonymised_at is null then c.name end as client_name, (c.id is not null${seenClientsSql(who, p)}) as client_seen,
            u.name as user_name, coalesce(u.deleted_was->>'email', u.email) as user_email,
            i.number as invoice_number, i.kind as invoice_kind
       from ${MESSAGES_FROM}
       left join locations l on l.id = a.location_id
       left join invoices i on n.kind = 'invoice' and i.business_id = n.business_id and i.id::text = n.payload->>'invoiceId'
      where ${where}`,
    params,
  );
  if (!r) return null;
  const payload = r.payload && typeof r.payload === "object" ? r.payload : {};
  const opened = r.status === "sent" && r.opened_at != null;
  const toStaff = r.user_id != null;
  const visitAt = ms(r.visit_at);
  // '' is no contact: the client was anonymised (src/lib/admin/clients.ts, anonymiseClient)
  const contact = !r.recipient ? null : r.channel === "sms" ? (phones ? r.recipient : maskPhone(r.recipient)) : r.channel === "email" ? (phones ? r.recipient : maskEmail(r.recipient)) : null;
  const clean = (s: string | null) => scrub(s, { recipient: r.recipient, channel: r.channel, phones, payload });
  return {
    id: r.id,
    kind: r.kind,
    channel: r.channel,
    status: opened ? "opened" : r.status,
    body: messageBody({
      kind: r.kind,
      channel: r.channel,
      locale: r.locale,
      payload,
      visit:
        r.visit_at != null
          ? { startsAt: new Date(r.visit_at).toISOString(), staff: r.staff_name, services: Array.isArray(r.services) ? r.services : [], totalCents: Number(r.total_cents ?? 0), address: r.address }
          : null,
      business,
      origin,
      invoice: r.kind === "invoice" ? { number: r.invoice_number, credit: r.invoice_kind === "credit" } : null,
    }),
    createdAt: ms(r.created_at)!,
    sendAt: ms(r.send_at)!,
    sentAt: ms(r.sent_at),
    openedAt: ms(r.opened_at),
    provider: r.provider,
    // a WhatsApp's own number is Meta's (wamid); its SMS after it has the SMS provider's
    providerRef: r.provider_ref ?? r.wa_id ?? null,
    segments: r.segments == null ? null : Number(r.segments),
    attempts: Number(r.attempts ?? 0),
    // a sent message keeps no error: an earlier try's, put right, is not this message's story
    error: r.status === "sent" ? null : clean(r.last_error),
    contact,
    name: toStaff ? r.user_name || (r.user_email ?? "").split("@")[0] || null : r.client_name,
    clientId: r.client_seen ? r.client_id : null,
    toStaff,
    visit: visitAt != null && r.staff_id ? { at: visitAt, date: localParts(visitAt, business.timezone).date, staffId: r.staff_id, staffName: r.staff_name } : null,
    from: business.name,
    wa:
      r.via === "whatsapp"
        ? { status: r.wa_status, at: ms(r.wa_status_at), error: r.wa_status === "failed" ? clean(r.wa_error) : null, fallback: r.sms_fallback, fallbackAt: ms(r.sms_fallback_at) }
        : null,
  };
}
