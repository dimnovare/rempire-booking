/**
 * The outage watcher (tools/watcher/worker.mjs, docs/watcher.md): a
 * Cloudflare Worker that asks the booking's health pages every 5 minutes
 * and sends an SMS through Messaggio when something stays down.
 */
import { describe, expect, it, vi } from "vitest";
import worker, { CHECKS, delivered, due, observe, probe, recipients, run, sendSms, smsText } from "../tools/watcher/worker.mjs";

const at = (iso: string) => new Date(iso);
const allOk = { booking: true, staff: true, cron: true };
const env = {
  BOOKING_URL: "https://booking.example",
  STAFF_URL: "https://staff.example",
  MESSAGGIO_SENDER: "REMPIRE",
  MESSAGGIO_LOGIN: "test-login",
  ALERT_TO: "+372 5000 0001, 37250000002",
};
const cfg = (e: Record<string, string> = env) => ({
  bookingUrl: e.BOOKING_URL,
  staffUrl: e.STAFF_URL,
  sender: e.MESSAGGIO_SENDER,
  login: e.MESSAGGIO_LOGIN,
  to: recipients(e.ALERT_TO),
});

/** A state that already sent its «on» message, so tests see only outages. */
function settled(now = at("2026-12-22T08:00:00Z")) {
  let s = observe(undefined, allOk, now, cfg());
  for (const m of due(s, now, cfg())) s = delivered(s, m.key, now, cfg());
  return s;
}

describe("recipients", () => {
  it("keeps digits only and drops empty parts", () => {
    expect(recipients("+372 5000 0001, 37250000002;; ")).toEqual(["37250000001", "37250000002"]);
    expect(recipients(undefined)).toEqual([]);
  });
});

describe("the state machine", () => {
  it("says nothing about one failed run, and reports the second", () => {
    let s = settled();
    const t1 = at("2026-12-22T08:05:00Z");
    s = observe(s, { ...allOk, booking: false }, t1, cfg());
    expect(due(s, t1, cfg())).toEqual([]);

    const t2 = at("2026-12-22T08:10:00Z");
    s = observe(s, { ...allOk, booking: false }, t2, cfg());
    const msgs = due(s, t2, cfg());
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ key: "down", to: "all" });
    // Tallinn is UTC+2 in December; the outage started at the first failure
    expect(msgs[0].text).toBe("REMPIRE: не работает сайт записи с 10:05.");
  });

  it("names every check that is down in one message", () => {
    let s = settled();
    const down = { booking: false, staff: false, cron: false };
    s = observe(s, down, at("2026-12-22T08:05:00Z"), cfg());
    s = observe(s, down, at("2026-12-22T08:10:00Z"), cfg());
    const [m] = due(s, at("2026-12-22T08:10:00Z"), cfg());
    expect(m.text).toBe("REMPIRE: не работает сайт записи, приложение барберов, SMS и письма клиентам с 10:05.");
  });

  it("repeats an unsent alert and stops once it is delivered", () => {
    let s = settled();
    for (const t of ["08:05", "08:10", "08:15"]) s = observe(s, { ...allOk, staff: false }, at(`2026-12-22T${t}:00Z`), cfg());
    const now = at("2026-12-22T08:15:00Z");
    expect(due(s, now, cfg()).map((m) => m.key)).toEqual(["down"]); // not sent yet: still due
    s = delivered(s, "down", now, cfg());
    expect(due(s, now, cfg())).toEqual([]);
    s = observe(s, { ...allOk, staff: false }, at("2026-12-22T08:20:00Z"), cfg());
    expect(due(s, at("2026-12-22T08:20:00Z"), cfg())).toEqual([]); // no second alert for the same outage
    expect(s.outages).toBe(1);
  });

  it("reports the recovery with the outage's window", () => {
    let s = settled();
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T08:05:00Z"), cfg());
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T08:10:00Z"), cfg());
    s = delivered(s, "down", at("2026-12-22T08:10:00Z"), cfg());
    const back = at("2026-12-22T08:25:00Z");
    s = observe(s, allOk, back, cfg());
    const msgs = due(s, back, cfg());
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ key: "up", to: "all", text: "REMPIRE: снова работает сайт записи (сбой 10:05–10:25)." });
    s = delivered(s, "up", back, cfg());
    expect(due(s, back, cfg())).toEqual([]);
    expect(s.checks.booking).toMatchObject({ fails: 0, since: null, alerted: false });
  });

  it("forgets a single failed run that was never reported", () => {
    let s = settled();
    s = observe(s, { ...allOk, cron: false }, at("2026-12-22T08:05:00Z"), cfg());
    s = observe(s, allOk, at("2026-12-22T08:10:00Z"), cfg());
    expect(s.checks.cron).toMatchObject({ fails: 0, since: null, alerted: false });
    expect(due(s, at("2026-12-22T08:10:00Z"), cfg())).toEqual([]);
  });

  it("shows the date when an outage began on another day", () => {
    let s = settled(at("2026-12-22T21:00:00Z"));
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T21:55:00Z"), cfg());
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T22:00:00Z"), cfg());
    s = delivered(s, "down", at("2026-12-22T22:00:00Z"), cfg());
    s = observe(s, allOk, at("2026-12-22T22:30:00Z"), cfg());
    expect(due(s, at("2026-12-22T22:30:00Z"), cfg())[0].text).toBe("REMPIRE: снова работает сайт записи (сбой 22.12 23:55 – 23.12 00:30).");
  });
});

describe("the «on» message", () => {
  it("is sent once, and again when the addresses or the numbers change", () => {
    const now = at("2026-12-22T08:00:00Z");
    let s = observe(undefined, allOk, now, cfg());
    expect(due(s, now, cfg())).toEqual([{ key: "on", to: "all", text: "REMPIRE: наблюдатель записи включён, проверка каждые 5 минут." }]);
    s = delivered(s, "on", now, cfg());
    expect(due(s, now, cfg())).toEqual([]);

    const more = cfg({ ...env, ALERT_TO: env.ALERT_TO + ", 37250000003" });
    s = observe(s, allOk, now, more);
    expect(due(s, now, more).map((m) => m.key)).toEqual(["on"]);
  });

  it("starts the checks over when the watched addresses change", () => {
    let s = settled();
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T08:05:00Z"), cfg());
    const prod = cfg({ ...env, BOOKING_URL: "https://booking.rempire.example" });
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T08:10:00Z"), prod);
    expect(s.checks.booking.fails).toBe(1); // a new site's first failure, not the old one's second
  });

  it("sends nothing while the Messaggio login or the numbers are missing", () => {
    const bare = cfg({ ...env, MESSAGGIO_LOGIN: "", ALERT_TO: "" });
    let s = observe(undefined, { ...allOk, booking: false }, at("2026-12-22T08:05:00Z"), bare);
    s = observe(s, { ...allOk, booking: false }, at("2026-12-22T08:10:00Z"), bare);
    expect(due(s, at("2026-12-22T08:10:00Z"), bare)).toEqual([]);
    // once both are in, the «on» message and the open outage go out
    expect(due(s, at("2026-12-22T08:10:00Z"), cfg()).map((m) => m.key)).toEqual(["on", "down"]);
  });
});

describe("the monthly «still here» message", () => {
  it("goes to the first number on the 1st from 9:00, once, with last month's outages", () => {
    let s = settled(at("2026-12-29T08:00:00Z"));
    s = observe(s, { ...allOk, booking: false }, at("2026-12-29T08:05:00Z"), cfg());
    s = observe(s, { ...allOk, booking: false }, at("2026-12-29T08:10:00Z"), cfg());
    s = delivered(s, "down", at("2026-12-29T08:10:00Z"), cfg());
    s = observe(s, allOk, at("2026-12-29T08:20:00Z"), cfg());
    s = delivered(s, "up", at("2026-12-29T08:20:00Z"), cfg());

    const early = at("2027-01-01T06:55:00Z"); // 8:55 in Tallinn
    s = observe(s, allOk, early, cfg());
    expect(due(s, early, cfg())).toEqual([]);

    const nine = at("2027-01-01T07:00:00Z");
    s = observe(s, allOk, nine, cfg());
    expect(due(s, nine, cfg())).toEqual([{ key: "alive", to: "first", text: "REMPIRE: наблюдатель записи работает. Сбоев за декабрь: 1." }]);
    s = delivered(s, "alive", nine, cfg());
    s = observe(s, allOk, at("2027-01-01T07:05:00Z"), cfg());
    expect(due(s, at("2027-01-01T07:05:00Z"), cfg())).toEqual([]);
  });
});

describe("probe", () => {
  const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

  it("is ok only for 200 with ok: true", async () => {
    expect(await probe("https://x/api/health", answer(200, { ok: true }))).toBe(true);
    expect(await probe("https://x/api/health", answer(200, { ok: false }))).toBe(false);
    expect(await probe("https://x/api/health", answer(503, { ok: false, db: "down" }))).toBe(false);
    expect(await probe("https://x/api/health", async () => new Response("<html>", { status: 200 }))).toBe(false);
    expect(await probe("https://x/api/health", async () => { throw new Error("offline"); })).toBe(false);
  });
});

describe("sendSms", () => {
  it("posts Messaggio's body with the login header and reads the message id", async () => {
    const f = vi.fn(async () => Response.json({ messages: [{ recipient: "37250000001", message_id: "m1" }] }));
    expect(await sendSms({ login: "test-login", sender: "REMPIRE" }, "37250000001", "hi", f)).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://msg.messaggio.com/api/v1/send");
    expect((init.headers as Record<string, string>)["Messaggio-Login"]).toBe("test-login");
    expect(JSON.parse(String(init.body))).toEqual({
      recipients: [{ phone: "37250000001" }],
      channels: ["sms"],
      sms: { from: "REMPIRE", content: [{ type: "text", text: "hi" }] },
    });
  });

  it("is false when Messaggio refuses or cannot be reached", async () => {
    expect(await sendSms({ login: "l", sender: "REMPIRE" }, "1", "hi", async () => Response.json({ title: "Forbidden" }, { status: 403 }))).toBe(false);
    expect(await sendSms({ login: "l", sender: "REMPIRE" }, "1", "hi", async () => Response.json({ messages: [{ error: { title: "bad number" } }] }))).toBe(false);
    expect(await sendSms({ login: "l", sender: "REMPIRE" }, "1", "hi", async () => { throw new Error("offline"); })).toBe(false);
  });
});

describe("run", () => {
  /** An in-memory stand-in for the KV namespace. */
  const kv = () => {
    const m = new Map<string, string>();
    return { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v), m };
  };

  it("checks the three pages, sends due messages and keeps the state", async () => {
    const store = kv();
    const sent: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://msg.messaggio.com")) {
        const b = JSON.parse(String(init?.body));
        sent.push(`${b.recipients[0].phone}: ${b.sms.content[0].text}`);
        return Response.json({ messages: [{ message_id: "m" }] });
      }
      return Response.json({ ok: !url.endsWith("/api/health/cron") }, { status: url.endsWith("/api/health/cron") ? 503 : 200 });
    });
    const e = { ...env, STATE: store };
    await run(e, at("2026-12-22T08:00:00Z"), f);
    expect(f.mock.calls.map((c) => c[0]).filter((u) => !String(u).includes("messaggio")).sort()).toEqual([
      "https://booking.example/api/health",
      "https://booking.example/api/health/cron",
      "https://staff.example/api/health",
    ]);
    expect(sent).toEqual([
      "37250000001: REMPIRE: наблюдатель записи включён, проверка каждые 5 минут.",
      "37250000002: REMPIRE: наблюдатель записи включён, проверка каждые 5 минут.",
    ]);
    await run(e, at("2026-12-22T08:05:00Z"), f);
    expect(sent.slice(2)).toEqual([
      "37250000001: REMPIRE: не работает SMS и письма клиентам с 10:00.",
      "37250000002: REMPIRE: не работает SMS и письма клиентам с 10:00.",
    ]);
    expect(JSON.parse(store.m.get("state")!).checks.cron.alerted).toBe(true);
  });

  it("keeps an alert due when no number accepted it", async () => {
    const store = kv();
    const f = async (url: string) =>
      url.startsWith("https://msg.messaggio.com") ? Response.json({ title: "no money" }, { status: 402 }) : Response.json({ ok: false }, { status: 503 });
    const e = { ...env, STATE: store };
    await run(e, at("2026-12-22T08:00:00Z"), f);
    await run(e, at("2026-12-22T08:05:00Z"), f);
    const s = JSON.parse(store.m.get("state")!);
    expect(s.checks.booking.alerted).toBe(false);
    expect(due(s, at("2026-12-22T08:05:00Z"), cfg()).map((m: { key: string }) => m.key)).toEqual(["on", "down"]);
  });
});

describe("the status page", () => {
  it("shows the last run and each check, and no phone numbers", async () => {
    const store = { get: async () => JSON.stringify(settled()), put: async () => undefined };
    const res = await worker.fetch(new Request("https://watcher.example/"), { ...env, STATE: store });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toMatchObject({ armed: true, checks: { booking: "ok", staff: "ok", cron: "ok" } });
    expect(body).not.toMatch(/3725/);
  });
});

it("every check has a Russian name and the SMS fits two parts", () => {
  expect(CHECKS.map((c: { id: string }) => c.id)).toEqual(["booking", "staff", "cron"]);
  const longest = smsText("down", CHECKS, "22.12 23:55", "");
  expect(longest.length).toBeLessThanOrEqual(134);
});
