/**
 * The business switch (docs/multi-business.md, M2): the session's
 * business, a form from a tab left in the old one, a push from the other
 * one, and who sees the switch at all. Fake people only.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ cookies: {} as Record<string, string>, headers: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.cookies[name] ? { name, value: jar.cookies[name] } : undefined),
    set: (name: string, value: string) => void (jar.cookies[name] = value),
    delete: (name: string) => void delete jar.cookies[name],
  }),
  headers: async () => new Headers({ "user-agent": "vitest", ...jar.headers }),
}));
vi.mock("next/cache", () => ({ refresh: () => {}, updateTag: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {}, after: () => {} }));

import { switchBusinessAction } from "@/app/admin/(app)/switch-actions";
import { whoAmI } from "@/app/admin/(app)/who";
import { COPY } from "@/app/admin/copy";
import { GET as switchRoute } from "@/app/admin/switch/route";
import { createDraftBusiness } from "@/lib/admin/new-business";
import { BIZ_COOKIE, BIZ_HEADER, SESSION_COOKIE } from "@/lib/auth/cookie";
import { currentStaffUser, requireAdmin } from "@/lib/auth/current";
import { backfillRights } from "@/lib/auth/rights-store";
import { createSession, readSession } from "@/lib/auth/sessions";
import { closeDb, query } from "@/lib/db";
import { placeTagged } from "@/lib/push";
import { isStaffPath, sectionStart } from "@/lib/section-start";
import { freshDemo, type Demo } from "./helpers";

afterAll(closeDb);

let demo: Demo;
let owner: string;
let barber: string;
let studio: string;

const add = async (email: string, name: string, role: string, staff: string | null) =>
  (await query<{ id: string }>("insert into users (business_id, email, name, role, staff_id) values ($1, $2, $3, $4, $5) returning id", [demo.business.id, email, name, role, staff]))[0].id;

beforeEach(async () => {
  demo = await freshDemo();
  await query("delete from users where business_id = $1", [demo.business.id]).catch(() => []);
  owner = await add("owner@example.test", "Owner Näidis", "owner", null);
  barber = await add("valentin@example.test", "Valentin Näidis", "staff", demo.staff.valentin);
  await backfillRights(query, demo.business.id);
  const r = await createDraftBusiness(query, owner, demo.business.id, { name: "Test Studio", kind: "tattoo", slug: "test-studio", locales: ["ru"] });
  if (!r.ok) throw new Error(r.field);
  studio = r.id;
  jar.cookies = { [SESSION_COOKIE]: await createSession(query, owner, { businessId: demo.business.id }) };
  jar.headers = {};
});

describe("the session's business", () => {
  it("a login opens in the business it asked for, and the switch moves it", async () => {
    let me = await currentFresh();
    expect(me?.businessId).toBe(demo.business.id);
    expect(me?.businesses.map((m) => m.slug).sort()).toEqual(["rempire", "test-studio"]);
    expect(await switchBusinessAction(studio)).toEqual({ ok: true });
    me = await currentFresh();
    expect(me?.businessId).toBe(studio);
    expect(me?.role).toBe("owner");
    expect(jar.cookies[BIZ_COOKIE]).toBe(studio);
  });

  it("nobody reaches a business by naming it: a barber cannot switch into one he is not in", async () => {
    jar.cookies = { [SESSION_COOKIE]: await createSession(query, barber) };
    expect(await switchBusinessAction(studio)).toEqual({ ok: false });
    expect((await currentFresh())?.businessId).toBe(demo.business.id);
  });

  it("a form from business A is refused after the session moved to B", async () => {
    // the tab was drawn for REMPIRE; another tab switched to the studio
    expect(await switchBusinessAction(studio)).toEqual({ ok: true });
    jar.headers = { [BIZ_HEADER]: demo.business.id };
    await expect(requireAdmin()).rejects.toThrow("REDIRECT /admin?moved=1");
    // the tab drawn for the studio saves into the studio
    jar.headers = { [BIZ_HEADER]: studio };
    expect((await requireAdmin()).business.id).toBe(studio);
    // a page load carries none: it is drawn for the open business
    jar.headers = {};
    expect((await requireAdmin()).business.id).toBe(studio);
  });
});

describe("a push from the other business", () => {
  it("a push link for B switches the session to B, then goes to its address", async () => {
    const res = await switchRoute(new Request(`http://x/admin/switch?biz=test-studio&to=${encodeURIComponent("/admin/records?visit=1")}`));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/admin/records?visit=1");
    expect((await currentFresh())?.businessId).toBe(studio);
  });

  it("a business the login is not in changes nothing, and the address must be the staff app's", async () => {
    jar.cookies = { [SESSION_COOKIE]: await createSession(query, barber) };
    const res = await switchRoute(new Request(`http://x/admin/switch?biz=test-studio&to=${encodeURIComponent("https://evil.example/")}`));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/admin");
    expect((await currentFresh())?.businessId).toBe(demo.business.id);
  });

  it("with two businesses a push carries the business's name and ?biz=; with one it is as it was", async () => {
    const text = { title: "Новая запись", body: "Завтра в 12:00", url: "/admin?visit=abc", tag: "visit-abc" };
    expect(await placeTagged(query, owner, demo.business.id, text)).toEqual({ ...text, title: "REMPIRE · Новая запись", url: "/admin?visit=abc&biz=rempire" });
    expect(await placeTagged(query, barber, demo.business.id, text)).toEqual(text);
    // a client's link is never touched
    expect((await placeTagged(query, owner, demo.business.id, { ...text, url: "/v/xyz" })).url).toBe("/v/xyz");
  });
});

describe("who sees the switch", () => {
  it("an owner always; a barber with one business sees none", async () => {
    const A = COPY.ru;
    const me = await currentFresh();
    const who = await whoAmI(A, me!);
    expect(who.canAdd).toBe(true);
    expect(who.places.map((p) => p.name)).toEqual(["REMPIRE", "Test Studio"]);
    expect(who.places.find((p) => p.id === studio)?.draft).toBe(true);
    jar.cookies = { [SESSION_COOKIE]: await createSession(query, barber) };
    const him = await whoAmI(A, (await currentFresh())!);
    expect(him.canAdd).toBe(false);
    expect(him.places).toHaveLength(1);
  });

  it("a dot for unread bell rows in the other business only", async () => {
    await query("insert into bell (business_id, user_id, kind) values ($1, $2, 'note'), ($3, $2, 'note')", [studio, owner, demo.business.id]);
    const who = await whoAmI(COPY.ru, (await currentFresh())!);
    expect(who.places.find((p) => p.id === studio)?.unread).toBe(1);
    expect(who.places.find((p) => p.id === demo.business.id)?.unread).toBe(0);
  });
});

describe("after a switch, the same section's start page", () => {
  it("cuts the address at its first id", () => {
    expect(sectionStart("/admin/clients/3f2b8c9e-1d2a-4b5c-8d9e-0f1a2b3c4d5e/card")).toBe("/admin/clients");
    expect(sectionStart("/admin/settings/online?x=1")).toBe("/admin/settings/online");
    expect(sectionStart("/admin/invoices/123")).toBe("/admin/invoices");
    expect(sectionStart("/b/week")).toBe("/b/week");
    expect(sectionStart("/ru/about")).toBe("/admin");
  });

  it("only the staff app's own addresses", () => {
    expect(isStaffPath("/admin")).toBe(true);
    expect(isStaffPath("/b/time?x=1")).toBe(true);
    expect(isStaffPath("//evil.example")).toBe(false);
    expect(isStaffPath("/admin//evil.example")).toBe(false);
    expect(isStaffPath("https://evil.example/admin")).toBe(false);
    expect(isStaffPath("/administrator")).toBe(false);
  });
});

/** The login as the next request reads it (currentStaffUser is cached per request in the app). */
async function currentFresh() {
  const token = jar.cookies[SESSION_COOKIE];
  void currentStaffUser;
  return token ? readSession(query, token) : null;
}
