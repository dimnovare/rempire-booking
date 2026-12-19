/**
 * «Сообщения»: what the log of the messages the app sends is asked with
 * (decision 29, docs/kickoff.md; the messages report of the tool we follow,
 * docs/altegio-pages.md, «Сообщения»):
 *
 *   from, to  the day it was queued, between two days of the salon; a new
 *             page starts with the last month (`defaultMessages`);
 *   kinds     the types of message picked (MESSAGE_KINDS);
 *   statuses  the statuses picked as the report shows them: the outbox's
 *             own, and «opened» for a letter the reader opened (025);
 *   channels  the channel chips picked: SMS, e-mail or a notification
 *             (push); or «whatsapp»: the SMS that went WhatsApp first (round
 *             21, board 9), told by the row's payload (channels
 *             ["whatsapp", "sms"], src/lib/outbox.ts);
 *   q         the recipient: a part of the client's or the login's name,
 *             or a phone's digits or a part of an e-mail address (these
 *             two only for a login that sees them whole: message-log.ts).
 *
 * Each list takes any number of its values (Dim, 19.12.2026): a message
 * that is any one of them; none picked is every one.
 *
 * The page sends every field as it was typed or picked (`MessageQuery`);
 * `cleanMessages` reads it, and what is not one of the choices is the same
 * as nothing chosen. No database and no Next.js in here: the page in the
 * browser reads the same sizes and choices.
 */
import { listParam } from "../list-param";
import { OWNER_KINDS, STAFF_KINDS } from "../push-kinds";
import { isLocalDate } from "../tz";
import { addMonths } from "./record-filter";

export const MESSAGE_PAGE_SIZES = [25, 50, 100] as const;
export const MESSAGE_PAGE_SIZE = 25;
/** The longest search the field takes. */
export const MESSAGE_Q_MAX = 60;

export const MESSAGE_CHANNELS = ["sms", "email", "push"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/**
 * What the channel filter offers, in the order of its chips: a row's own
 * channel, and «whatsapp», the SMS rows Messaggio was asked to try by
 * WhatsApp first (they are SMS rows too, so «SMS» lists them as well).
 */
export const MESSAGE_CHANNEL_FILTERS = ["sms", "whatsapp", "email", "push"] as const;
export type MessageChannelFilter = (typeof MESSAGE_CHANNEL_FILTERS)[number];

/** The outbox's statuses (004), and «opened»: a letter that was sent and then opened. */
export const MESSAGE_STATUSES = ["queued", "sending", "sent", "opened", "failed", "cancelled", "skipped"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/**
 * Every kind of message the app queues, in the type filter's groups:
 * to the client about his visit, written by hand or to many, to the
 * barbers' and the salon's own phones, and the salon's other letters.
 */
export const MESSAGE_KIND_GROUPS = [
  { key: "client", kinds: ["confirmation", "reminder", "reminder_email", "client_reminder", "moved", "cancelled", "no_show", "review_request", "birthday"] },
  { key: "written", kinds: ["manual", "mass"] },
  { key: "staff", kinds: [...STAFF_KINDS, ...OWNER_KINDS] },
  { key: "other", kinds: ["invoice", "login_code"] },
] as const satisfies readonly { key: string; kinds: readonly string[] }[];
export const MESSAGE_KINDS: readonly string[] = MESSAGE_KIND_GROUPS.flatMap((g) => [...g.kinds]);

/** The most values one list takes from the page: more than any of its choices. */
export const MESSAGE_PICK_MAX = 50;

export type MessageQuery = {
  from?: string;
  to?: string;
  /** the types picked, any of MESSAGE_KINDS; none is every type */
  kinds?: string[];
  /** the statuses picked, any of MESSAGE_STATUSES; none is every status */
  statuses?: string[];
  /** the channel chips picked, any of MESSAGE_CHANNEL_FILTERS; none is «Все» */
  channels?: string[];
  q?: string;
  page?: number;
  size?: number;
};

export type MessageFilter = {
  from: string | null;
  to: string | null;
  kinds: string[];
  statuses: MessageStatus[];
  channels: MessageChannelFilter[];
  q: string;
  page: number;
  size: number;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const day = (v: unknown) => (isLocalDate(str(v)) ? str(v) : null);
/**
 * The values sent that are among `list`, each once; anything else is
 * dropped. An array, or one value alone (an older caller's single pick,
 * read as a list of one).
 */
const picks = <T extends string>(list: readonly T[], v: unknown): T[] => listParam(v, MESSAGE_PICK_MAX).filter((x): x is T => (list as readonly string[]).includes(x));

/** What the page opens with: the last month, every type, status and channel. `today` is the salon's day. */
export function defaultMessages(today: string): Required<MessageQuery> {
  return { from: addMonths(today, -1), to: today, kinds: [], statuses: [], channels: [], q: "", page: 1, size: MESSAGE_PAGE_SIZE };
}

/** A question as it was sent, every part copied by name and checked. */
export function cleanMessages(raw: unknown): MessageFilter {
  const f = (raw && typeof raw === "object" ? raw : {}) as MessageQuery;
  let from = day(f.from);
  let to = day(f.to);
  if (from && to && from > to) [from, to] = [to, from];
  const size = Number(f.size);
  const page = Number(f.page);
  return {
    from,
    to,
    kinds: picks(MESSAGE_KINDS, f.kinds),
    statuses: picks(MESSAGE_STATUSES, f.statuses),
    channels: picks(MESSAGE_CHANNEL_FILTERS, f.channels),
    q: str(f.q).replace(/\s+/g, " ").slice(0, MESSAGE_Q_MAX),
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    size: (MESSAGE_PAGE_SIZES as readonly number[]).includes(size) ? size : MESSAGE_PAGE_SIZE,
  };
}

/** The question, copied by name: what the page's action hands on. */
export function messageQuestion(q: MessageQuery | null | undefined): MessageQuery {
  return {
    from: String(q?.from ?? ""),
    to: String(q?.to ?? ""),
    kinds: listParam(q?.kinds, MESSAGE_PICK_MAX),
    statuses: listParam(q?.statuses, MESSAGE_PICK_MAX),
    channels: listParam(q?.channels, MESSAGE_PICK_MAX),
    q: String(q?.q ?? ""),
    page: Number(q?.page),
    size: Number(q?.size),
  };
}
