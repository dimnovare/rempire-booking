/**
 * «Сообщения»: every message the app sends, as a log (decision 29,
 * docs/kickoff.md; the messages report of the tool we follow,
 * docs/altegio-pages.md, «Сообщения»). A row is one row of the outbox
 * (notifications, 004 and the columns added later: user_id 008, client_id
 * 018, opened_at 025): when it was queued, to whom, what it said, its type,
 * its status with the time of it, its channel and the service that carried
 * it (Resend, Messaggio, Meta, Web Push). A reminder that went by WhatsApp
 * first (src/lib/whatsapp.ts, 057_whatsapp.sql) is an SMS row with `via`
 * whatsapp: its `wa` (round 21, board 9) says what Meta last said of it
 * (accepted, sent, delivered, read, failed) and when, and whether its SMS
 * went after it, and why (failed, or not delivered in time): «WhatsApp»
 * alone, or «WhatsApp → SMS».
 *
 * «Содержание» is built here from the row's kind and payload by the same
 * pure builders the outbox sends with (messageContent): an SMS's own text
 * (without its change link), a letter's subject, a notification's title and
 * words, the words written by hand. A login code's row shows nothing but its
 * kind: never the code, whatever its payload holds. The payload itself never
 * leaves the server. A row opened beside the list, its text whole and its
 * way from the queue, is message-detail.ts (round 23, board 2).
 *
 * Not in the log: the confirmation Altegio sent for a visit brought over
 * from it (provider «altegio», tools/import-altegio.mjs). The app did not
 * send it; the visit's window and the client's card name it as Altegio's.
 *
 * Rights (src/lib/auth/rights.ts): «Просматривать детализацию сообщений»
 * (reports.messages) opens it; the phones and e-mails are whole only with
 * «Показывать номера телефонов в сообщениях» (reports.messages.phones),
 * masked otherwise, and only then can they be searched by. A login that sees
 * some barbers' columns only (journal.staff) gets the messages about those
 * barbers' visits only; a message about no visit (a login code, a birthday,
 * an invoice, the evening plan) only a login that sees every barber.
 *
 * No Next.js here: the page, its action and the tests call the same code.
 */
import type { Business } from "../availability";
import type { Querier } from "../db";
import { can, maskEmail, maskPhone, seenStaff, type Holder } from "../auth/rights";
import { isLocale, type Locale } from "../i18n";
import { letterSubject } from "../letters";
import { clientReminderText, messageText } from "../outbox";
import { clientPushText, clientVisitPushText, isClientVisitKind, pushText } from "../push-kinds";
import { addDays, zonedToUtc } from "../tz";
import { seenClientsSql } from "./client-scope";
import type { MessageChannel, MessageChannelFilter, MessageFilter } from "./message-filter";

export type MessageRow = {
  id: string;
  /** when it was queued, ms */
  createdAt: number;
  channel: MessageChannel;
  kind: string;
  /** the outbox's status, or «opened»: a letter sent and then opened */
  status: string;
  /** the status's own time: sent, opened, or due (still to go); null for the others */
  statusAt: number | null;
  /** the phone or the address it went to, masked without the right; null for a notification, and for an anonymised client's */
  contact: string | null;
  /** who it went to: the client's name, or the login's for a notification to the salon's app; null for an anonymised client */
  name: string | null;
  /** the client's card, when the login sees him */
  clientId: string | null;
  /** to a login's phone (a barber's or the salon's app), not to a client */
  toStaff: boolean;
  /** what it said, in short; null: nothing to show but its kind */
  content: string | null;
  /** the visit it is about, and its barber */
  visitAt: number | null;
  staffName: string | null;
  /** resend, messaggio, meta (WhatsApp), webpush, console; null while it has not gone */
  provider: string | null;
  /** an SMS's parts */
  segments: number | null;
  /** WhatsApp went first (an SMS row's reminder, src/lib/whatsapp.ts); null: the row's own channel only */
  wa: MessageWa | null;
};

/**
 * A message that went by WhatsApp first: what Meta last said of it and
 * when (ms), its error when failed («131026 …»), and its SMS after it:
 * why (failed, not delivered in time, asked) and when; null, none went.
 */
export type MessageWa = { status: string | null; at: number | null; error: string | null; fallback: string | null; fallbackAt: number | null };

/** How many rows each channel chip has, for the question as asked but its channel; `all` with none picked. */
export type MessageCounts = Record<"all" | MessageChannelFilter, number>;

export type MessageList = { total: number; page: number; pages: number; rows: MessageRow[]; counts: MessageCounts };

export type MessagesMay = { open: boolean; phones: boolean };

export function messagesMay(who: Holder | null | undefined): MessagesMay {
  const open = can(who, "reports.messages");
  return { open, phones: open && can(who, "reports.messages.phones") };
}

const NO_COUNTS: MessageCounts = { all: 0, sms: 0, whatsapp: 0, email: 0, push: 0 };
const NONE: MessageList = { total: 0, page: 1, pages: 0, rows: [], counts: NO_COUNTS };

/** A message that went WhatsApp first, as its outbox row says (057_whatsapp.sql); over `notifications n`. */
const WA_FIRST_SQL = `(n.via = 'whatsapp')`;
/** Each chip of the channel filter as a WHERE part: fixed words, never a value from the page. */
const CHANNEL_SQL: Record<MessageChannelFilter, string> = {
  sms: "n.channel = 'sms'",
  whatsapp: WA_FIRST_SQL,
  email: "n.channel = 'email'",
  push: "n.channel = 'push'",
};


/** The kinds whose row never shows what it said: a login code's letter carries the code. */
const SECRET = new Set(["login_code"]);
/**
 * A message whose text is never shown, in the log or opened: a login
 * code's, and any other whose payload holds a code (none does today; one
 * that ever does stays hidden without anyone remembering this list).
 */
export const isSecret = (kind: string, payload: Record<string, unknown> | null | undefined): boolean =>
  SECRET.has(kind) || (!!payload && typeof payload === "object" && "code" in payload);
/** The kinds whose words are their own, kept in the payload. */
export const WRITTEN: ReadonlySet<string> = new Set(["manual", "mass"]);
const CONTENT_MAX = 200;

const short = (s: string | null | undefined): string | null => {
  const t = String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  return t.length > CONTENT_MAX ? `${t.slice(0, CONTENT_MAX - 1).trimEnd()}…` : t;
};
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export type ContentInput = {
  kind: string;
  channel: MessageChannel;
  locale: string;
  payload: Record<string, unknown> | null;
  /** the visit the row names, as it is now */
  visit: { startsAt: string; staff: string | null } | null;
  business: Pick<Business, "name" | "timezone">;
  /** an invoice letter's invoice */
  invoice?: { number: string | null; credit: boolean } | null;
};

/**
 * What a message said, in short, in its own language (an SMS is in
 * English for everyone, decision 30): built from its kind and payload by
 * the builders the outbox sends with. Null: nothing to show but its kind,
 * which a login code always is.
 */
export function messageContent(m: ContentInput): string | null {
  if (isSecret(m.kind, m.payload)) return null;
  const L: Locale = isLocale(m.locale) ? m.locale : "ru";
  const p = m.payload && typeof m.payload === "object" ? m.payload : {};
  if (WRITTEN.has(m.kind)) return short(text(p.text));
  const startsAt = text(p.startsAt) ?? m.visit?.startsAt ?? null;
  const tz = text(p.tz) ?? m.business.timezone;
  const business = text(p.business) ?? m.business.name;
  if (m.channel === "sms") {
    // the reminder's change link is minted at send time: none here
    return short(messageText({ kind: m.kind, locale: L, payload: { ...p, startsAt: startsAt ?? undefined, tz, business, staff: text(p.staff) ?? m.visit?.staff ?? undefined } }, ""));
  }
  if (m.channel === "email") return short(letterSubject(m.kind, L, { startsAt, tz, number: m.invoice?.number ?? null, credit: m.invoice?.credit }));
  if (m.kind === "client_reminder") {
    const t = clientReminderText({ locale: L, payload: { ...p, startsAt: startsAt ?? undefined, tz, business, staff: text(p.staff) ?? m.visit?.staff ?? undefined }, appointment_id: null }, "");
    return short(t?.body);
  }
  if (isClientVisitKind(m.kind)) {
    const t = clientVisitPushText(m.kind, { business, startsAt: startsAt ?? undefined, staff: text(p.staff) ?? m.visit?.staff ?? undefined, fromStart: text(p.fromStart) ?? undefined, fromStaff: text(p.fromStaff) ?? undefined, tz }, L);
    return short(t?.body);
  }
  if (m.kind === "birthday" || m.kind === "no_show" || m.kind === "review_request") return short(clientPushText(m.kind, { business, startsAt: startsAt ?? undefined, tz, date: text(p.date) ?? undefined }, L)?.body);
  if (m.kind === "day_plan" || m.kind === "own_plan") {
    // the plan's numbers are counted when it goes and not kept: its title and its day
    const date = text(p.date);
    const t = date ? pushText(m.kind, { ...p, count: 0 }, L) : null;
    return t && date ? `${t.title}: ${date.slice(8, 10)}.${date.slice(5, 7)}` : null;
  }
  const t = pushText(m.kind, p, L);
  return t ? short(`${t.title}: ${t.body}`) : null;
}

/**
 * A WHERE part over `notifications n` left-joined to its visit `a`: empty
 * for a login that sees every barber, else only the messages about the
 * visits of the barbers it sees (one about no visit belongs to no barber,
 * so a limited login does not get it). One message opened from the log
 * (message-detail.ts) is cut by the same words.
 */
export function seenMessagesSql(who: Holder | null | undefined, p: (value: unknown) => string): string {
  const seen = who ? seenStaff(who) : "all";
  if (seen === "all") return "";
  if (!seen.length) return " and false";
  return ` and a.staff_id = any(${p([...seen])}::uuid[])`;
}

const likeText = (s: string) => s.replace(/[%_\\]/g, (m) => "\\" + m);
const ms = (v: Date | string | null) => (v == null ? null : new Date(v).getTime());

// the recipient: the client a row names, or the one of its visit; a notification to a login is that login's
export const MESSAGES_FROM = `notifications n
       left join appointments a on a.id = n.appointment_id
       left join staff s on s.id = a.staff_id
       left join clients c on n.user_id is null and c.id = coalesce(n.client_id, a.client_id)
       left join users u on u.id = n.user_id`;

/** One page of the log for this filter, newest first. `who` null: no cut (the tests). */
export async function listMessageLog(q: Querier, business: Pick<Business, "id" | "name" | "timezone">, f: MessageFilter, who: Holder | null = null): Promise<MessageList> {
  if (who && !can(who, "reports.messages")) return NONE;
  const phones = !who || can(who, "reports.messages.phones");
  const params: unknown[] = [business.id];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  let where = "n.business_id = $1 and n.provider is distinct from 'altegio'";
  if (f.from) where += ` and n.created_at >= ${p(new Date(zonedToUtc(f.from, "00:00", business.timezone)).toISOString())}::timestamptz`;
  if (f.to) where += ` and n.created_at < ${p(new Date(zonedToUtc(addDays(f.to, 1), "00:00", business.timezone)).toISOString())}::timestamptz`;
  if (f.kinds.length) where += ` and n.kind = any(${p(f.kinds)}::text[])`;
  if (f.statuses.length) {
    // any of the statuses picked; «opened» is no status of the outbox's but a letter sent and then opened
    const own = f.statuses.filter((s) => s !== "opened");
    const any: string[] = [];
    if (own.length) any.push(`n.status = any(${p(own)}::text[])`);
    if (f.statuses.includes("opened")) any.push("(n.status = 'sent' and n.opened_at is not null)");
    where += ` and (${any.join(" or ")})`;
  }
  if (f.q) {
    const at = `'%' || ${p(likeText(f.q))} || '%'`;
    let any = `c.name ilike ${at} or u.name ilike ${at}`;
    // a login that sees the contacts masked finds nobody by them
    if (phones) {
      any += ` or (n.channel = 'email' and n.recipient ilike ${at})`;
      const digits = f.q.replace(/\D/g, "").replace(/^00/, "");
      // mostly digits is a phone
      if (digits.length >= 3 && digits.length >= f.q.replace(/[\s+()-]/g, "").length - 1) {
        const d = `'%' || ${p(digits)} || '%'`;
        any += ` or (n.channel = 'sms' and replace(n.recipient, '+', '') like ${d}) or replace(coalesce(c.phone_e164, ''), '+', '') like ${d}`;
      }
    }
    where += ` and (${any})`;
  }
  where += seenMessagesSql(who, p);

  // the channels picked, any of them: fixed words of CHANNEL_SQL, so the values already pushed stay all the question has
  const picked = f.channels.length ? `(${f.channels.map((c) => CHANNEL_SQL[c]).join(" or ")})` : null;
  // every chip's count in one question: the filter as asked, but its channel. The list's own
  // count is apart: the chips overlap (a WhatsApp-first message is an SMS row too), so it is never their sum
  const [head] = await q<{ n_all: number; n_sms: number; n_whatsapp: number; n_email: number; n_push: number; n_picked: number }>(
    `select count(*)::int as n_all,
            count(*) filter (where ${CHANNEL_SQL.sms})::int as n_sms,
            count(*) filter (where ${CHANNEL_SQL.whatsapp})::int as n_whatsapp,
            count(*) filter (where ${CHANNEL_SQL.email})::int as n_email,
            count(*) filter (where ${CHANNEL_SQL.push})::int as n_push,
            count(*) filter (where ${picked ?? "true"})::int as n_picked
       from ${MESSAGES_FROM} where ${where}`,
    params,
  );
  const counts: MessageCounts = {
    all: Number(head?.n_all ?? 0),
    sms: Number(head?.n_sms ?? 0),
    whatsapp: Number(head?.n_whatsapp ?? 0),
    email: Number(head?.n_email ?? 0),
    push: Number(head?.n_push ?? 0),
  };
  if (picked) where += ` and ${picked}`;
  const total = Number(head?.n_picked ?? 0);
  if (!total) return { ...NONE, page: f.page, counts };
  const pages = Math.ceil(total / f.size);
  const page = Math.min(f.page, pages);
  const rows = await q<{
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
    segments: number | null;
    user_id: string | null;
    visit_at: Date | string | null;
    staff_name: string | null;
    client_id: string | null;
    client_name: string | null;
    client_seen: boolean;
    user_name: string | null;
    user_email: string | null;
    invoice_number: string | null;
    invoice_kind: string | null;
    via: string | null;
    wa_status: string | null;
    wa_status_at: Date | string | null;
    wa_error: string | null;
    sms_fallback: string | null;
    sms_fallback_at: Date | string | null;
  }>(
    `select n.id, n.created_at, n.channel, n.kind, n.status, n.send_at, n.sent_at, n.opened_at, n.recipient, n.locale,
            n.payload, n.provider, n.segments, n.user_id,
            n.via, n.wa_status, n.wa_status_at, n.wa_error, n.sms_fallback, n.sms_fallback_at,
            a.starts_at as visit_at, s.display_name as staff_name,
            c.id as client_id, case when c.anonymised_at is null then c.name end as client_name, (c.id is not null${seenClientsSql(who, p)}) as client_seen,
            u.name as user_name, coalesce(u.deleted_was->>'email', u.email) as user_email,
            i.number as invoice_number, i.kind as invoice_kind
       from ${MESSAGES_FROM}
       left join invoices i on n.kind = 'invoice' and i.business_id = n.business_id and i.id::text = n.payload->>'invoiceId'
      where ${where}
      order by n.created_at desc, n.id
      limit ${p(f.size)} offset ${p((page - 1) * f.size)}`,
    params,
  );
  return {
    total,
    page,
    pages,
    counts,
    rows: rows.map((r) => {
      const opened = r.status === "sent" && r.opened_at != null;
      const status = opened ? "opened" : r.status;
      const statusAt = opened ? ms(r.opened_at) : r.status === "sent" ? ms(r.sent_at) : r.status === "queued" || r.status === "sending" ? ms(r.send_at) : null;
      // '' is no contact: the client was anonymised (src/lib/admin/clients.ts, anonymiseClient)
      const contact = !r.recipient ? null : r.channel === "sms" ? (phones ? r.recipient : maskPhone(r.recipient)) : r.channel === "email" ? (phones ? r.recipient : maskEmail(r.recipient)) : null;
      const toStaff = r.user_id != null;
      const visitAt = ms(r.visit_at);
      return {
        id: r.id,
        createdAt: ms(r.created_at)!,
        channel: r.channel,
        kind: r.kind,
        status,
        statusAt,
        contact,
        name: toStaff ? r.user_name || (r.user_email ?? "").split("@")[0] || null : r.client_name,
        clientId: r.client_seen ? r.client_id : null,
        toStaff,
        content: messageContent({
          kind: r.kind,
          channel: r.channel,
          locale: r.locale,
          payload: r.payload,
          visit: r.visit_at ? { startsAt: new Date(r.visit_at).toISOString(), staff: r.staff_name } : null,
          business,
          invoice: r.kind === "invoice" ? { number: r.invoice_number, credit: r.invoice_kind === "credit" } : null,
        }),
        visitAt,
        staffName: r.staff_name,
        provider: r.provider,
        segments: r.segments == null ? null : Number(r.segments),
        wa:
          r.via === "whatsapp"
            ? { status: r.wa_status, at: ms(r.wa_status_at), error: r.wa_status === "failed" ? r.wa_error : null, fallback: r.sms_fallback, fallbackAt: ms(r.sms_fallback_at) }
            : null,
      };
    }),
  };
}
