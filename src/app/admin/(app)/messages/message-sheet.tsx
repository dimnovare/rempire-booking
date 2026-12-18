"use client";

/**
 * One message opened from «Сообщения» (round 23, board 2): the admin's own
 * sheet (sheet.tsx), from 900px a 400px panel on the right over the page,
 * with a shadow on its left, the list still in use beside it; on a phone
 * the same as a sheet from below. The cross, Escape and Back close it
 * (messages-view.tsx keeps it in the address, ?m=<id>).
 *
 * Top to bottom: its type as the title; its status as a pill that hugs its
 * word; «Текст, как он ушёл»: an SMS in a grey bubble, a letter as a small
 * letter (subject, to, from, then what it said or the visit it is about), a
 * notification as its banner; a login code's text never, only that it is
 * hidden; then the channel, the provider and its number, the SMS parts and
 * the tries; its way: queued, sent, opened, and for an SMS a grey
 * «Доставлено» that says plainly we are not told (Messaggio's delivery
 * reports are not taken); a failure in red with the provider's error word
 * for word; then to whom and the visit, with the client's card and the
 * journal. Nothing here sends it again.
 *
 * Built by src/lib/admin/message-detail.ts with the log's rights: the
 * contact and the error are already masked for a login without the phones'
 * right.
 */
import Link from "next/link";
import type { MessageDetail } from "@/lib/admin/message-detail";
import { useA } from "../../lang";
import { Sheet } from "../sheet";

type Step = { key: string; dot: "ok" | "bad" | "off"; label: string; at?: number | null; right?: string };

/**
 * `detail` undefined: still on its way; null: none the login may open (an
 * unknown id, another barber's); "error": the question failed.
 */
export function MessageSheet({ detail, title, tz, onClose }: { detail: MessageDetail | null | "error" | undefined; title: string; tz: string; onClose: () => void }) {
  const A = useA();
  const V = A.messages;
  const D = V.detail;
  if (detail === undefined || detail === null || detail === "error")
    return (
      <div className="msg-detail">
        <Sheet title={title} onClose={onClose}>
          {detail === undefined ? <p className="adm-wait">{A.loading}</p> : <p className="adm-meta">{detail === null ? D.gone : A.error}</p>}
        </Sheet>
      </div>
    );

  const d = detail;
  const full = new Intl.DateTimeFormat(A.intl, { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const visitAt = new Intl.DateTimeFormat(A.intl, { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const providerOf = (p: string | null) => (p ? (V.providers[p] ?? p) : null);
  const b = d.body;
  // WhatsApp first: the route, as the list says it
  const channel = d.wa ? (d.wa.fallback ? V.waFirst : V.channels.whatsapp) : (V.channels[d.channel] ?? d.channel);
  // a notification's «sent/phones» (src/lib/outbox.ts, deliver)
  const phones = d.channel === "push" && d.providerRef && /^\d+\/\d+$/.test(d.providerRef) ? d.providerRef.split("/").map(Number) : null;

  const steps: Step[] = [{ key: "queued", dot: "ok", label: V.statuses.queued, at: d.createdAt }];
  if (d.wa?.status) steps.push({ key: "wa", dot: d.wa.status === "failed" ? "bad" : "ok", label: `WhatsApp: ${V.waStatus[d.wa.status] ?? d.wa.status}${d.wa.error ? ` (${d.wa.error})` : ""}`, at: d.wa.at });
  if (d.wa?.fallback) steps.push({ key: "fallback", dot: "ok", label: `SMS: ${V.waWhy[d.wa.fallback] ?? d.wa.fallback}`, at: d.wa.fallbackAt });
  if (d.status === "queued" || d.status === "sending") {
    // a try that failed and waits for the next one
    if (d.error) steps.push({ key: "retry", dot: "bad", label: d.error, right: D.attempts(d.attempts) });
    steps.push({ key: "due", dot: "off", label: D.due, at: d.sendAt });
  } else if (d.status === "sent" || d.status === "opened") {
    steps.push({ key: "sent", dot: "ok", label: V.statuses.sent, at: d.sentAt });
    if (d.openedAt != null) steps.push({ key: "opened", dot: "ok", label: V.statuses.opened, at: d.openedAt });
    // we keep no delivery reports of an SMS: say so rather than guess (WhatsApp's own come from Meta, above)
    if (d.channel === "sms" && !(d.wa && !d.wa.fallback)) steps.push({ key: "delivered", dot: "off", label: D.delivered, right: D.noReceipt(d.provider === "messaggio" ? providerOf(d.provider) : null) });
  } else if (d.status === "failed") {
    steps.push({ key: "failed", dot: "bad", label: d.error ?? V.statuses.failed, right: D.attempts(d.attempts) });
  } else {
    // skipped or cancelled: grey, and why when the outbox wrote it, in words (an unknown reason as stored)
    const visit = d.error && /^visit (\w+)$/.exec(d.error);
    const by = d.error && /^sent by (\w+)$/.exec(d.error);
    const why = !d.error ? null : (D.skip[d.error] ?? (visit ? D.skipVisit(A.visit.status[visit[1]] ?? visit[1]) : by ? D.skipSentBy(V.channels[by[1]] ?? by[1]) : d.error));
    steps.push({ key: d.status, dot: "off", label: [V.statuses[d.status] ?? d.status, why].filter(Boolean).join(": ") });
  }

  const who = [d.name || (d.toStaff ? V.someLogin : V.noName), d.contact ?? (d.toStaff ? V.toApp : d.channel === "push" ? V.toPhone : "")].filter(Boolean).join(" · ");

  return (
    <div className="msg-detail">
      <Sheet title={V.kinds[d.kind] ?? d.kind} onClose={onClose}>
        <span className={`md-pill is-${d.status}`}>{V.statuses[d.status] ?? d.status}</span>

        <div className="md-said">
          <p className="md-cap">{D.sent}</p>
          {b.form === "secret" ? (
            <p className="md-secret">{D.secret}</p>
          ) : b.form === "none" ? (
            <p className="md-secret">{D.noText}</p>
          ) : b.form === "sms" ? (
            <>
              <p className={`md-bubble${d.status === "failed" ? " is-dim" : ""}`}>{b.text}</p>
              {b.linkHidden && <p className="md-note">{D.linkHidden}</p>}
              {d.wa && !d.wa.fallback && <p className="md-note">{D.waTemplate}</p>}
            </>
          ) : b.form === "push" ? (
            <div className="md-push">
              <span className="md-push-ic" aria-hidden="true">
                {(d.from.trim().charAt(0) || "R").toUpperCase()}
              </span>
              <div>
                <b>{b.title}</b>
                {b.text && <p>{b.text}</p>}
              </div>
            </div>
          ) : (
            <>
              <div className="md-mail">
                <div className="md-mail-head">
                  <b>{b.subject ?? V.kinds[d.kind] ?? d.kind}</b>
                  <small>
                    {D.to}: {d.contact ?? "—"} · {D.from}: {d.from}
                  </small>
                </div>
                {(b.words || b.lines.length > 0) && (
                  <div className="md-mail-body">
                    {b.words && <p className="md-words">{b.words}</p>}
                    {b.lines.map((l, i) => (i === 0 ? <b key={i}>{l}</b> : <span key={i}>{l}</span>))}
                    {b.button && <span className="md-mail-btn">{b.button}</span>}
                  </div>
                )}
              </div>
              {b.lines.length > 0 && <p className="md-note">{D.visitNow}</p>}
            </>
          )}
        </div>

        <dl className="md-kv">
          <dt>{D.channel}</dt>
          <dd>{channel}</dd>
          {d.provider && (
            <>
              <dt>{D.via}</dt>
              <dd>{providerOf(d.provider)}</dd>
            </>
          )}
          {phones ? (
            <>
              <dt>{D.phones}</dt>
              <dd>{D.phonesOf(phones[0], phones[1])}</dd>
            </>
          ) : (
            d.providerRef && (
              <>
                <dt>{D.ref}</dt>
                <dd className="md-ref">{d.providerRef}</dd>
              </>
            )
          )}
          {d.channel === "sms" && d.segments != null && (
            <>
              <dt>{D.parts}</dt>
              <dd>{d.segments}</dd>
            </>
          )}
          <dt>{D.tries}</dt>
          <dd>{d.attempts}</dd>
        </dl>

        <div className="md-way">
          <ol className="md-tl" aria-label={D.steps}>
            {steps.map((s) => (
              <li key={s.key} className={`is-${s.dot}`}>
                <span className="md-dot" aria-hidden="true" />
                <span className="md-step">{s.label}</span>
                {s.at != null ? <time dateTime={new Date(s.at).toISOString()}>{full.format(s.at)}</time> : <span className="md-right">{s.right ?? ""}</span>}
              </li>
            ))}
          </ol>
          {d.status === "failed" && d.error && <p className="md-note">{D.verbatim}</p>}
        </div>

        <dl className="md-kv">
          <dt>{D.whom}</dt>
          <dd>{who}</dd>
          {d.visit && (
            <>
              <dt>{D.visit}</dt>
              <dd>{[visitAt.format(d.visit.at), d.visit.staffName].filter(Boolean).join(" · ")}</dd>
            </>
          )}
        </dl>

        {(d.clientId || d.visit) && (
          <div className="md-acts">
            {d.clientId && (
              <Link className="adm-btn adm-btn-line adm-btn-sm" href={`/admin/clients/${d.clientId}`} prefetch={false}>
                {D.card}
              </Link>
            )}
            {d.visit && (
              <Link className="adm-btn adm-btn-line adm-btn-sm" href={`/admin?d=${d.visit.date}&s=${d.visit.staffId}`} prefetch={false}>
                {D.journal}
              </Link>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
