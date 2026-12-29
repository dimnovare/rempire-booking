/**
 * «Уведомления»: a type switched off for the whole salon really stops its
 * message. The switch is the one on /admin/notifications, saved by
 * saveType (src/lib/admin/notification-store.ts) as saveTypeAction does.
 * These are the nine types no other test switched off one by one: the
 * client's «moved» and «cancelled» letters, the salon's own_client,
 * own_barber, own_request, own_review and own_plan pushes, and the barbers'
 * visit_moved and visit_cancelled pushes.
 *
 * Each event is the real one: the client moves or cancels from his link, a
 * barber moves or cancels his own visit in the barber app, a barber asks
 * for days off, a client writes a review, the evening run. With every type
 * on, the event makes what its `on` list says. With one type off, it makes
 * exactly that list less the type's own kind: nothing else is touched.
 *
 * Where the salon's switch acts (src/lib/admin/notifications.ts sendsKind):
 *   - a letter or a push the event queued is skipped when it goes
 *     (src/lib/outbox.ts compose: «switched off»). The row is written, the
 *     message never leaves;
 *   - the evening plan is not planned at all (outbox.ts planDue);
 *   - the bell (src/lib/bell.ts) gets the push's row anyway and leaves the
 *     kind out when it is read.
 * Every push type here has two effects, the push and the bell row. The
 * switch governs both, and both are checked (`push:` and `bell:` below).
 * The two letters have one effect, the e-mail (`email:`).
 *
 * The real clock, as the moves need it (adminUpdateVisit asks Date.now()
 * for the letter and the push): the visits are on a free day of Jevgeni's
 * at most three weeks ahead. Fake people, addresses and phones only;
 * letters go to the console transport, pushes to a fake sender.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveType } from "@/lib/admin/notification-store";
import { typeDef, type TypeKey } from "@/lib/admin/notifications";
import { adminCancelVisit, adminUpdateVisit } from "@/lib/admin/visits";
import { backfillRights, loadHolder } from "@/lib/auth/rights-store";
import { loadAvailability } from "@/lib/availability";
import { barberTimeOff } from "@/lib/barber/requests";
import { bellFeed } from "@/lib/bell";
import { book, CHANGE_LETTER_DELAY_MS } from "@/lib/booking";
import { moveByClient } from "@/lib/client-move";
import { closeDb, query } from "@/lib/db";
import { sendEmail, sentToConsole } from "@/lib/email";
import { runOutbox, sendForVisit, type Senders } from "@/lib/outbox";
import { saveSubscription, setNotify } from "@/lib/push";
import type { PushText } from "@/lib/push-kinds";
import { submitReview } from "@/lib/reviews";
import { sendSms } from "@/lib/sms";
import { addDays, todayIn, zonedToUtc } from "@/lib/tz";
import { cancelByClient } from "@/lib/visits";
import { freshDemo, type Demo } from "./helpers";

const TZ = "Europe/Tallinn";
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
// test values only: pushConfigured() needs both, the phones are a fake sender
const KEYS = { VAPID_PUBLIC_KEY: "test-public-key", VAPID_PRIVATE_KEY: "test-private-key" };
const ENV = { NODE_ENV: "test", VITEST: "true", ALLOW_INDEXING: "yes", ...KEYS };
const CLIENT_MAIL = "salon-off-client@example.test";

let demo: Demo;
type Login = "owner" | "jevgeni" | "valentin";
let ids: Record<Login, string>;

/** The pushes that left, to which login. */
const pushed: { userId: string; msg: PushText }[] = [];
const senders: Senders = {
  sms: sendSms,
  email: sendEmail,
  push: async (_q, userId, msg) => {
    pushed.push({ userId, msg });
    return { devices: 1, sent: 1, failed: 0, gone: 0 };
  },
};

async function login(email: string, role: string, staff: string | null): Promise<string> {
  const [u] = await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id, locale) values ($1, $2, $3, $4, $5, 'ru') returning id", [
    demo.business.id,
    email,
    email.split("@")[0],
    role,
    staff ? demo.staff[staff] : null,
  ]);
  await saveSubscription(query, u.id, { endpoint: `https://push.example.test/${email}`, p256dh: "p256", auth: "auth", label: "test" });
  return u.id;
}

beforeEach(async () => {
  demo = await freshDemo();
  Object.assign(process.env, KEYS);
  sentToConsole.length = 0;
  pushed.length = 0;
  // Renat (no column of his own here) and two barbers, each with a phone
  ids = {
    owner: await login("owner@example.test", "owner", null),
    jevgeni: await login("jevgeni@example.test", "staff", "jevgeni"),
    valentin: await login("valentin@example.test", "staff", "valentin"),
  };
  await backfillRights(query, demo.business.id);
  // each login's own switches all on, so that only the salon's decides: these
  // three are off for a login until he switches them on (push-kinds.ts DEFAULT_ON)
  for (const kind of ["own_barber", "own_request", "own_plan"]) await setNotify(query, demo.business.id, ids.owner, kind, true);
});
afterEach(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
});
afterAll(closeDb);

const owner = async () => (await loadHolder(query, demo.business.id, ids.owner))!;
const nameOf = (userId: string | null) => Object.entries(ids).find(([, id]) => id === userId)?.[0] ?? "?";

/** The kind an effect is about: «push:own_client>owner» → own_client. */
const kindOfEffect = (e: string) => e.slice(e.indexOf(":") + 1, e.indexOf(">"));

/**
 * What reached anyone, of the kinds this sort of event can make: each row
 * that went out (`email:` to the client, `push:` to a login's phone) and
 * each row a login's bell shows (`bell:`, read as the bell reads it).
 */
async function effects(family: readonly string[]): Promise<string[]> {
  const went = await query<{ channel: string; kind: string; recipient: string; user_id: string | null }>(
    "select channel, kind, recipient, user_id from notifications where status = 'sent' and kind = any($1::text[])",
    [family],
  );
  const out = went.map((r) => `${r.channel}:${r.kind}>${r.channel === "push" ? nameOf(r.user_id) : r.recipient === CLIENT_MAIL ? "client" : r.recipient}`);
  for (const [who, id] of Object.entries(ids)) {
    const items = await bellFeed(query, id, demo.business.id, "ru");
    const shown = await query<{ kind: string }>("select kind from bell where id = any($1::bigint[]) and kind = any($2::text[])", [items.map((i) => i.id), family]);
    out.push(...shown.map((r) => `bell:${r.kind}>${who}`));
  }
  // the fake phone got exactly the pushes the outbox marked as sent
  expect(pushed.length).toBe((await query("select 1 from notifications where status = 'sent' and channel = 'push'")).length);
  return out.sort();
}

/** Drop what the set-up made (the booking's own pushes and bell rows), keeping the confirmation the change letters need. */
async function cleanSlate() {
  await query("delete from bell");
  await query("delete from notifications where kind <> 'confirmation'");
  sentToConsole.length = 0;
  pushed.length = 0;
}

let nBook = 0;
type Prepared = { id: string; token: string; date: string; from: number; to: number };

/** Jevgeni's first day ahead with two free starts at least two hours apart, on the real clock. */
async function freeDay(): Promise<{ date: string; from: number; to: number }> {
  const ahead = await loadAvailability(query, {
    business: demo.business,
    serviceIds: [demo.services.clip],
    staffId: demo.staff.jevgeni,
    from: addDays(todayIn(TZ), 3),
    days: 21,
    now: Date.now(),
  });
  const day = ahead.days.find((d) => d.slots.length && d.slots.some((s) => s.start >= d.slots[0].start + 2 * HOUR));
  if (!day) throw new Error("Jevgeni has no free day in three weeks");
  const from = day.slots[0].start;
  return { date: day.date, from, to: day.slots.find((s) => s.start >= from + 2 * HOUR)!.start };
}

/**
 * A client's online booking with Jevgeni whose confirmation letter went
 * (the «moved» and «cancelled» letters go only to that address), then a
 * clean slate: what the event makes is all there is.
 */
async function bookedVisit(): Promise<Prepared> {
  const slot = await freeDay();
  const r = await book(
    query,
    demo.business,
    {
      serviceIds: [demo.services.clip],
      staffId: demo.staff.jevgeni,
      startsAt: iso(slot.from),
      name: "Test Client",
      phone: "+372 5555 0871",
      email: CLIENT_MAIL,
      comment: "",
      locale: "ru",
      smsReminder: false,
      idempotencyKey: `notify-salon-off-${++nBook}-${Math.random()}`,
    },
    { now: Date.now() },
  );
  if (!r.ok || !r.manageToken) throw new Error(`book: ${JSON.stringify(r)}`);
  await sendForVisit(query, r.visit.id, Date.now(), ENV, senders);
  const [conf] = await query<{ status: string }>("select status from notifications where appointment_id = $1 and kind = 'confirmation'", [r.visit.id]);
  expect(conf?.status).toBe("sent");
  await cleanSlate();
  return { id: r.visit.id, token: r.manageToken, ...slot };
}

/** The cron's run once a moved letter's two minutes are up. */
const runSoon = () => runOutbox(query, Date.now() + CHANGE_LETTER_DELAY_MS + MIN, ENV, senders);

/** Every kind a change to a visit can make: the client's two letters, the barbers' and the salon's pushes. */
const VISIT_FAMILY = ["moved", "cancelled", "visit_new", "visit_moved", "visit_cancelled", "own_online", "own_client", "own_barber"] as const;

type Scenario = {
  event: string;
  family: readonly string[];
  prepare: () => Promise<Prepared>;
  /** the event itself, and the cron's run after it */
  act: (v: Prepared) => Promise<void>;
  /** what it makes with every type on */
  on: string[];
};

const SCENARIOS = {
  clientMoves: {
    event: "the client moves his visit online",
    family: VISIT_FAMILY,
    prepare: bookedVisit,
    act: async (v) => {
      expect(await moveByClient(demo.business, v.token, { startsAt: iso(v.to) }, Date.now())).toMatchObject({ ok: true, startsAt: iso(v.to) });
      await runSoon();
    },
    on: ["bell:own_client>owner", "bell:visit_moved>jevgeni", "email:moved>client", "push:own_client>owner", "push:visit_moved>jevgeni"],
  },
  clientCancels: {
    event: "the client cancels his visit online",
    family: VISIT_FAMILY,
    prepare: bookedVisit,
    act: async (v) => {
      expect(await cancelByClient(demo.business, v.token, Date.now())).toBe("cancelled");
      await runSoon();
    },
    on: ["bell:own_client>owner", "bell:visit_cancelled>jevgeni", "email:cancelled>client", "push:own_client>owner", "push:visit_cancelled>jevgeni"],
  },
  barberMoves: {
    event: "a barber moves his own visit in the barber app",
    family: VISIT_FAMILY,
    prepare: bookedVisit,
    act: async (v) => {
      expect(await adminUpdateVisit(demo.business, v.id, { start: v.to }, ids.jevgeni, { onlyStaffId: demo.staff.jevgeni })).toMatchObject({ ok: true });
      await runSoon();
    },
    // the barber himself hears nothing of his own move
    on: ["bell:own_barber>owner", "email:moved>client", "push:own_barber>owner"],
  },
  barberCancels: {
    event: "a barber cancels his own visit in the barber app",
    family: VISIT_FAMILY,
    prepare: bookedVisit,
    act: async (v) => {
      expect(await adminCancelVisit(demo.business, v.id, ids.jevgeni, { onlyStaffId: demo.staff.jevgeni, reason: "заболел" })).toBe("cancelled");
      await runSoon();
    },
    on: ["bell:own_barber>owner", "email:cancelled>client", "push:own_barber>owner"],
  },
  barberAsks: {
    event: "a barber asks for a day off",
    family: ["own_request", "request_answer"],
    prepare: async () => ({ id: "", token: "", ...(await freeDay()) }),
    act: async (v) => {
      const jev = { userId: ids.jevgeni, staffId: demo.staff.jevgeni, staffName: "Jevgeni", viewing: false, time: "ask" as const, price: "no" as const };
      expect(await barberTimeOff(demo.business, jev, { offKind: "vacation", fromDate: v.date, toDate: v.date }, Date.now())).toMatchObject({ ok: true, status: "requested" });
      await runSoon();
    },
    on: ["bell:own_request>owner", "push:own_request>owner"],
  },
  review: {
    event: "a client writes a review on the salon's page",
    family: ["own_review"],
    prepare: async () => ({ id: "", token: "", date: "", from: 0, to: 0 }),
    act: async () => {
      expect(await submitReview(query, demo.business, { rating: 5, staffId: "", name: "Тест Клиент", text: "Всё понравилось.", website: "", ms: 30_000 }, { ip: "192.0.2.61", now: Date.now() })).toEqual({ ok: true });
      await runSoon();
    },
    on: ["bell:own_review>owner", "push:own_review>owner"],
  },
  eveningRun: {
    event: "the evening run before a day with a visit",
    family: ["own_plan", "day_plan"],
    prepare: bookedVisit,
    act: async (v) => {
      // 20:05 the evening before, on the salon's clock: tomorrow's plans are planned, rung and sent in one run
      await runOutbox(query, zonedToUtc(addDays(v.date, -1), "20:05", TZ), ENV, senders);
    },
    // every barber's own day (Valentin's empty), the salon's to Renat
    on: ["bell:day_plan>jevgeni", "bell:day_plan>valentin", "bell:own_plan>owner", "push:day_plan>jevgeni", "push:day_plan>valentin", "push:own_plan>owner"],
  },
} satisfies Record<string, Scenario>;

/** Each of the nine types, by every event here that makes it. */
const CASES: [TypeKey, keyof typeof SCENARIOS][] = [
  ["moved", "clientMoves"],
  ["moved", "barberMoves"],
  ["cancelled", "clientCancels"],
  ["cancelled", "barberCancels"],
  ["own_client", "clientMoves"],
  ["own_client", "clientCancels"],
  ["own_barber", "barberMoves"],
  ["own_barber", "barberCancels"],
  ["own_request", "barberAsks"],
  ["own_review", "review"],
  ["own_plan", "eveningRun"],
  ["visit_moved", "clientMoves"],
  ["visit_cancelled", "clientCancels"],
];

describe("every type on: the event makes its messages", () => {
  for (const s of Object.values(SCENARIOS)) {
    it(`${s.event}: ${s.on.join(", ")}`, async () => {
      const v = await s.prepare();
      await s.act(v);
      expect(await effects(s.family)).toEqual(s.on);
    });
  }
});

describe("one type off for the salon: that message stops, nothing else", () => {
  it("the nine types are covered, each channel's outbox kind is the type's own name", () => {
    const types = [...new Set(CASES.map(([t]) => t))].sort();
    expect(types).toEqual(["cancelled", "moved", "own_barber", "own_client", "own_plan", "own_request", "own_review", "visit_cancelled", "visit_moved"]);
    for (const t of types) {
      const def = typeDef(t);
      expect(def.channels, t).toEqual(t === "moved" || t === "cancelled" ? ["email", "push"] : ["push"]);
      expect(new Set(Object.values(def.kinds)), t).toEqual(new Set([t]));
    }
  });

  for (const [type, key] of CASES) {
    const s = SCENARIOS[key];
    it(`${type} off: ${s.event} makes everything but ${type}`, async () => {
      // with every type on, this event does make it (the list above)
      expect(s.on.filter((e) => kindOfEffect(e) === type).length).toBeGreaterThan(0);
      const v = await s.prepare();
      // the switch on «Уведомления», as the page saves it
      expect(await saveType(demo.business, await owner(), type, { on: false })).toEqual({ ok: true, changed: ["on"] });
      await s.act(v);
      expect(await effects(s.family)).toEqual(s.on.filter((e) => kindOfEffect(e) !== type));
      // none of it went. Today each type but own_plan is queued by the event and stopped by the shared check when
      // it is to go (src/lib/outbox.ts compose, sendsKind); the evening plan is not planned at all (planDue)
      const rows = await query<{ status: string; last_error: string | null }>("select status, last_error from notifications where kind = $1", [type]);
      for (const r of rows) expect(r).toEqual({ status: "skipped", last_error: "switched off" });
      if (typeDef(type).channels.includes("email")) expect(sentToConsole.filter((l) => l.to === CLIENT_MAIL)).toEqual([]);
    });
  }
});
