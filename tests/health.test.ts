import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as cronGet } from "@/app/api/cron/outbox/route";
import { GET as healthGet, HEAD as healthHead } from "@/app/api/health/route";
import { GET as cronHealthGet } from "@/app/api/health/cron/route";
import { closeDb, query, type Querier } from "@/lib/db";
import { bookingHealth, cronHealth, HEALTH, messageProblems, stampHeartbeat } from "@/lib/health";
import { freshDemo } from "./helpers";

// the routes ask for a request first (connection()); a test has none
vi.mock("next/server", () => ({ connection: async () => {}, after: () => {} }));

afterAll(closeDb);

const NOW = Date.UTC(2026, 10, 23, 10, 0);

describe("bookingHealth: can the booking take a visit", () => {
  beforeEach(async () => {
    await freshDemo();
  });

  it("ok on a database with the salon in it", async () => {
    expect(await bookingHealth(query, { DB_DRIVER: "pglite" })).toEqual({ ok: true, db: "ok", store: "memory" });
  });

  it("down when the database fails, is slow or holds no salon", async () => {
    const failing: Querier = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    expect(await bookingHealth(failing, { DB_DRIVER: "pglite" })).toMatchObject({ ok: false, db: "down" });
    const empty: Querier = async <T,>() => [{ n: 0 }] as T[];
    expect(await bookingHealth(empty, { DB_DRIVER: "pglite" })).toMatchObject({ ok: false, db: "down" });
    const slow: Querier = <T,>() => new Promise<T[]>((r) => setTimeout(() => r([{ n: 1 }] as T[]), HEALTH.dbTimeoutMs + 500));
    expect(await bookingHealth(slow, { DB_DRIVER: "pglite" })).toMatchObject({ ok: false, db: "down" });
  }, 10_000);

  it("missing without a database; a throwaway one is down on the live site", async () => {
    expect(await bookingHealth(query, { DB_DRIVER: "pg" })).toEqual({ ok: false, db: "missing", store: "postgres" });
    // DB_DRIVER=auto without DATABASE_URL: bookings would be lost
    expect(await bookingHealth(query, { DB_DRIVER: "auto", ALLOW_INDEXING: "yes" })).toMatchObject({ ok: false, db: "ok", store: "memory" });
    // on staging (indexing off) the demo database is the point
    expect(await bookingHealth(query, { DB_DRIVER: "auto" })).toMatchObject({ ok: true, store: "memory" });
  });

  it("/api/health answers 200 or 503, HEAD with no body", async () => {
    // the tests run as the live site (vitest.config.mts) on an in-memory database: that is 503
    const live = await healthGet();
    expect(live.status).toBe(503);
    // and the test run's messages only print: the live site's reasons, as codes
    expect(await live.json()).toMatchObject({ ok: false, db: "ok", store: "memory", problems: expect.arrayContaining(["sms_console", "email_console"]) });
    const saved = process.env.ALLOW_INDEXING;
    try {
      delete process.env.ALLOW_INDEXING;
      const res = await healthGet();
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject({ ok: true, db: "ok" });
      const head = await healthHead();
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");
    } finally {
      process.env.ALLOW_INDEXING = saved;
    }
  });
});

/**
 * The live site on switch night, with test values only (no real key, no
 * real address): both channels live, both addresses on rempire.ee. The
 * database itself is the tests' PGlite; DB_DRIVER and DATABASE_URL here only
 * make it count as a real one.
 */
const LIVE_ENV = {
  ALLOW_INDEXING: "yes",
  NODE_ENV: "production",
  DB_DRIVER: "pg",
  DATABASE_URL: "postgres://health-test.invalid/booking",
  MESSAGGIO_LOGIN: "test-login",
  MESSAGGIO_SENDER: "REMPIRE",
  RESEND_API_KEY: "test-resend-key",
  EMAIL_FROM: "noreply@example.test",
  SITE_URL: "https://booking.rempire.ee",
  STAFF_URL: "https://staff.rempire.ee",
};
const without = (key: keyof typeof LIVE_ENV) => Object.fromEntries(Object.entries(LIVE_ENV).filter(([k]) => k !== key));

describe("messageProblems: can the live site's messages go out", () => {
  it("nothing when both channels are live and both addresses are rempire.ee's", () => {
    expect(messageProblems(LIVE_ENV, [])).toEqual([]);
    expect(messageProblems({ ...LIVE_ENV, SITE_URL: "https://rempire.ee" }, [])).toEqual([]);
  });

  it("a channel that only prints, or cannot send at all", () => {
    expect(messageProblems({ ...LIVE_ENV, SMS_TRANSPORT: "console" }, [])).toEqual(["sms_console"]);
    expect(messageProblems(without("MESSAGGIO_SENDER"), [])).toEqual(["sms_off"]);
    expect(messageProblems({ ...LIVE_ENV, EMAIL_TRANSPORT: "console" }, [])).toEqual(["email_console"]);
    expect(messageProblems(without("RESEND_API_KEY"), [])).toEqual(["email_off"]);
  });

  it("an address that is unset, staging's, a typo, or only looks like rempire.ee", () => {
    expect(messageProblems(without("SITE_URL"), [])).toEqual(["site_url"]);
    expect(messageProblems(without("STAFF_URL"), [])).toEqual(["staff_url"]);
    for (const bad of ["https://rempire-booking.diipsolutions.eu", "booking.rempire.ee", "https://notrempire.ee", "https://rempire.ee.example.test"]) {
      expect(messageProblems({ ...LIVE_ENV, SITE_URL: bad, STAFF_URL: bad }, []), bad).toEqual(["site_url", "staff_url"]);
    }
  });

  it(`an outbox channel with ${HEALTH.outboxFailedMin} failed or more, and more failed than sent`, () => {
    const min = HEALTH.outboxFailedMin;
    expect(messageProblems(LIVE_ENV, [{ channel: "email", failed: min, sent: min - 1 }])).toEqual(["outbox_email_failing"]);
    // a bad day, not a broken provider
    expect(messageProblems(LIVE_ENV, [{ channel: "email", failed: min, sent: min }])).toEqual([]);
    expect(messageProblems(LIVE_ENV, [{ channel: "sms", failed: min - 1, sent: 0 }])).toEqual([]);
    // each channel on its own: the e-mail's many letters do not hide a broken SMS
    expect(
      messageProblems(LIVE_ENV, [
        { channel: "email", failed: 0, sent: 100 },
        { channel: "sms", failed: min, sent: 0 },
      ]),
    ).toEqual(["outbox_sms_failing"]);
  });
});

describe("bookingHealth on the live site: messages too", () => {
  beforeEach(async () => {
    await freshDemo();
  });
  const H = 3_600_000;
  async function note(status: "failed" | "sent", at: number, n: number) {
    for (let i = 0; i < n; i++) {
      await query(
        `insert into notifications (business_id, channel, kind, recipient, status, send_at, sent_at, created_at)
         select id, 'email', 'confirmation', 'client@example.test', $1, $2, $3, $2 from businesses limit 1`,
        [status, new Date(at), status === "sent" ? new Date(at) : null],
      );
    }
  }

  it("ok with nothing in the way; the failing outbox of the last 24 hours makes it down, older failures do not", async () => {
    expect(await bookingHealth(query, LIVE_ENV, NOW)).toEqual({ ok: true, db: "ok", store: "postgres", problems: [] });
    await note("sent", NOW - 2 * H, 1);
    await note("failed", NOW - 3 * H, HEALTH.outboxFailedMin);
    expect(await bookingHealth(query, LIVE_ENV, NOW)).toEqual({ ok: false, db: "ok", store: "postgres", problems: ["outbox_email_failing"] });
    expect(await bookingHealth(query, LIVE_ENV, NOW + (HEALTH.outboxWindowH - 4) * H)).toMatchObject({ ok: false });
    expect(await bookingHealth(query, LIVE_ENV, NOW + HEALTH.outboxWindowH * H)).toEqual({ ok: true, db: "ok", store: "postgres", problems: [] });
  });

  it("an env problem alone makes it down, with the database fine; a missing database still names them", async () => {
    expect(await bookingHealth(query, { ...LIVE_ENV, SMS_TRANSPORT: "console", SITE_URL: "" }, NOW)).toEqual({
      ok: false,
      db: "ok",
      store: "postgres",
      problems: ["sms_console", "site_url"],
    });
    expect(await bookingHealth(query, without("DATABASE_URL"), NOW)).toEqual({ ok: false, db: "missing", store: "postgres", problems: [] });
  });

  it("staging is never asked: the same env without ALLOW_INDEXING answers as before, a failing outbox and all", async () => {
    await note("failed", NOW - H, HEALTH.outboxFailedMin + 1);
    const staging = { ...without("ALLOW_INDEXING"), SMS_TRANSPORT: "console", SITE_URL: "https://rempire-booking.diipsolutions.eu" };
    expect(await bookingHealth(query, staging, NOW)).toEqual({ ok: true, db: "ok", store: "postgres" });
  });
});

describe("cronHealth: did the message job run lately", () => {
  beforeEach(async () => {
    await freshDemo();
  });
  const env = { CRON_SECRET: "x" };

  it("never, then ok, then late after 15 minutes, failed after a failed run", async () => {
    expect(await cronHealth(query, NOW, env)).toMatchObject({ ok: false, state: "never" });
    await stampHeartbeat(query, "cron", true, { sent: 2 }, NOW);
    expect(await cronHealth(query, NOW + 5 * 60_000, env)).toEqual({ ok: true, state: "ok", last: new Date(NOW).toISOString(), minutesAgo: 5 });
    expect(await cronHealth(query, NOW + (HEALTH.cronLateMin + 1) * 60_000, env)).toMatchObject({ ok: false, state: "late" });
    await stampHeartbeat(query, "cron", false, {}, NOW + 60_000);
    expect(await cronHealth(query, NOW + 2 * 60_000, env)).toMatchObject({ ok: false, state: "failed" });
  });

  it("not expected without CRON_SECRET; db_down when the database fails", async () => {
    expect(await cronHealth(query, NOW, {})).toMatchObject({ ok: false, state: "not_configured" });
    const failing: Querier = async () => {
      throw new Error("down");
    };
    expect(await cronHealth(failing, NOW, env)).toMatchObject({ ok: false, state: "db_down" });
  });

  it("a cron run leaves its stamp, and /api/health/cron reads it", async () => {
    const saved = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = "test-cron-secret-value";
      expect((await cronHealthGet()).status).toBe(503);
      const run = await cronGet(new Request("http://localhost/api/cron/outbox", { headers: { authorization: "Bearer test-cron-secret-value" } }));
      expect(run.status).toBe(200);
      const [row] = await query<{ ok: boolean; detail: { sent: number } }>("select ok, detail from heartbeats where name = 'cron'");
      expect(row.ok).toBe(true);
      expect(typeof row.detail.sent).toBe("number");
      const res = await cronHealthGet();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, state: "ok", minutesAgo: 0 });
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
    }
  });
});
