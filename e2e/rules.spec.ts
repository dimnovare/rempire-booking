import type { Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { addDays, DEMO, demoHours } from "../tools/demo-structure.mjs";
import { A, asOwner, demoId, expect, hydrated, logMark, postBooking, savedNow, tallinnDate, test, waitBookingCode } from "./helpers";
import { png } from "./png";

/*
 * The salon's rules, set in the admin, seen where the client meets them (Dim, 18.12.2026: «were all
 * of the notifications and restrictions tested … in the browser?»). Each test changes one rule in
 * the admin as Renat would, then opens the client's own page or asks the booking API, and puts the
 * rule back as it was:
 *   «Перенос и отмена» above 0 — the visit page has no «Перенести»/«Отменить» inside the window;
 *   a barber's photo — uploaded on his page, shown on the booking page; a broken file refused;
 *   «Работает» and «Онлайн-запись» off — the barber is gone from the booking page and its times;
 *   «Запретить записываться через онлайн-запись» on a client's card — his booking is refused;
 *   «Отключить услугу» and the service's online switch — the service is gone and refused.
 */

const c = COPY.ru;
const O = A.online;
const nameOf = (slug: string) => (DEMO.staff as { slug: string; name: string }[]).find((s) => s.slug === slug)!.name;
const serviceRu = (slug: string) => (DEMO.services as { slug: string; name: { ru: string } }[]).find((s) => s.slug === slug)!.name.ru;
const CLIP = serviceRu("clip");
const GREY = serviceRu("grey");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PHOTO = png(480, 480, (x, y) => [40 + Math.round((x / 480) * 180), 90, 60 + Math.round((y / 480) * 150)]);

type Day = { d: string; s: [number, string, number][] };
/** The free times the booking page itself is offered. */
async function freeDays(page: Page, q: { service: string; staff?: string; from: number; days: number }): Promise<Day[]> {
  const res = await page.request.get(`/api/slots?services=${q.service}${q.staff ? `&staff=${q.staff}` : ""}&from=${tallinnDate(q.from)}&days=${q.days}`);
  if (!res.ok()) return [];
  return ((await res.json()) as { days?: Day[] }).days?.filter((d) => d.s.length > 0) ?? [];
}

/** A visit booked through the booking API, as the client page books it; its own page's path. */
async function bookVia(page: Page, key: string, o: { service: string; staff: string; slot: [number, string, number]; name: string; phone: string }): Promise<string> {
  const r = await postBooking(page.request, key, {
    serviceIds: [o.service],
    staffId: o.staff,
    startsAt: new Date(o.slot[0]).toISOString(),
    extraCents: o.slot[2],
    name: o.name,
    phone: o.phone,
    locale: "ru",
    smsReminder: false,
  });
  expect([200, 201]).toContain(r.status());
  const url = ((await r.json()) as { manageUrl: string | null }).manageUrl;
  expect(url).toBeTruthy();
  return new URL(url!, "http://x").pathname;
}

/** The visit's own page, cancelled from there; so the barber's day is as the other specs expect it. */
async function cancelOnPage(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
  await page.getByRole("button", { name: c.cancel }).click();
  await page.getByRole("button", { name: c.cancelYes }).click();
  await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
}

/** «Перенос и отмена онлайн» on /admin/settings/online, set to `min` minutes; what it was before. */
async function setCutoff(page: Page, min: number): Promise<number> {
  await page.goto("/admin/settings/online");
  await expect(page.locator("h1.adm-h1:visible", { hasText: A.nav.online })).toBeVisible();
  await hydrated(page);
  const sel = page.locator("#onl-cutoff");
  const was = Number(await sel.inputValue());
  if (was !== min) {
    await sel.selectOption(String(min));
    await savedNow(page);
  }
  return was;
}

/** The first screen's barbers, as the client sees them. */
const barberRow = (page: Page, name: string) => page.getByRole("radio", { name: new RegExp(`^${esc(name)}`) });
const cont = (page: Page) => page.getByRole("button", { name: new RegExp(`^${c.cont}`) });
const svc = (page: Page, name: string) => page.locator(".svc").filter({ has: page.locator(".svc-txt > span:first-child", { hasText: new RegExp(`^${esc(name)}$`) }) });

function dayWhere(from: string, on: string[]): string {
  for (let i = 0, d = from; i < 40; i++, d = addDays(d, 1)) if (on.every((s) => demoHours(s, d).length > 0)) return d;
  throw new Error(`no day from ${from} with ${on.join(", ")} at work`);
}
async function pickDate(page: Page, date: string) {
  const label = await page.evaluate((d) => new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)), date);
  const month = page.locator(".cal-month");
  await expect(month).toBeVisible();
  if ((await month.getAttribute("aria-expanded")) !== "true") await month.click();
  const day = page.locator(".cal-grid").getByRole("button", { name: label, exact: true });
  for (let i = 0; i < 3 && (await day.count()) === 0; i++) await page.getByRole("button", { name: c.nextMonth }).click();
  await expect(day).toBeEnabled();
  await day.click();
  await expect(day).toHaveAttribute("aria-pressed", "true");
}
/** The client's own way to the details step: barber, service, day, the first free time. */
async function toDetails(page: Page, o: { b: string; service: string; date: string }) {
  await page.goto(`/ru?b=${o.b}`);
  await hydrated(page);
  await cont(page).click();
  await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
  await svc(page, o.service).click();
  await cont(page).click();
  await pickDate(page, o.date);
  await page.locator(".slots .slot:not([disabled])").first().click();
  await cont(page).click();
  await expect(page.getByRole("heading", { level: 1, name: c.visitDetails })).toBeVisible();
}
async function fillDetails(page: Page, name: string, phone: string) {
  await page.locator("#f-name").fill(name);
  await page.locator("#f-phone").fill(phone);
  await page.locator("#f-email").fill("rules@example.test");
  await page.locator("#f-consent").click();
  await expect(page.locator("#f-consent")).toHaveAttribute("aria-checked", "true");
}

test.describe("the salon's rules, where the client meets them", () => {
  test.use(asOwner);

  test("«Перенос и отмена» at 72 hours: a visit inside the window has no «Перенести»/«Отменить», its /move goes back; one outside keeps them; at 0 both do", async ({ page }, info) => {
    const phone = `+372 5555 09${info.project.name === "iphone" ? "62" : "61"}`;
    const service = demoId("service", "clip");
    // one visit inside 72 hours (tomorrow or the day after: whoever works then), one far outside it
    let staff = "";
    let near: Day | undefined;
    for (const slug of ["milena", "jevgeni", "renat", "slava", "valentin"]) {
      near = (await freeDays(page, { service, staff: demoId("staff", slug), from: 1, days: 2 }))[0];
      if (near) {
        staff = demoId("staff", slug);
        break;
      }
    }
    const far = (await freeDays(page, { service, staff, from: 12, days: 10 }))[0];
    expect(near && far).toBeTruthy();
    if (!near) return;
    const nearPath = await bookVia(page, `e2e-rules-near-${info.project.name}-${near.d}`, { service, staff, slot: near.s[Math.floor(near.s.length / 2)], name: "Rules Cutoff Client", phone });
    const farPath = await bookVia(page, `e2e-rules-far-${info.project.name}-${far.d}`, { service, staff, slot: far.s[Math.floor(far.s.length / 2)], name: "Rules Cutoff Client", phone });
    const buttons = async (path: string) => {
      await page.goto(path);
      await hydrated(page);
      return {
        move: page.getByRole("link", { name: c.moveBtn, exact: true }),
        cancel: page.getByRole("button", { name: c.cancel, exact: true }),
        note: page.locator(".vp-card.btns .note"),
      };
    };

    const was = await setCutoff(page, 72 * 60);
    try {
      // inside the window: no buttons, the salon's phone instead, and its /move sends back to the visit
      let b = await buttons(nearPath);
      await expect(b.note).toHaveText(c.tooLate(72));
      await expect(b.move).toHaveCount(0);
      await expect(b.cancel).toHaveCount(0);
      await expect(page.getByRole("link", { name: c.callSalon })).toBeVisible();
      await page.goto(`${nearPath}/move`);
      await page.waitForURL((u) => u.pathname === nearPath);
      await expect(page.getByRole("button", { name: c.cancel, exact: true })).toHaveCount(0);
      // outside it: both, and the note names the 72 hours
      b = await buttons(farPath);
      await expect(b.move).toBeVisible();
      await expect(b.cancel).toBeVisible();
      await expect(b.note).toHaveText(c.cutoff(72));
    } finally {
      await setCutoff(page, was);
    }
    // back at «Без ограничений»: the near one may be changed again (so it was the rule, not the visit)
    if (was === 0) {
      const b = await buttons(nearPath);
      await expect(b.move).toBeVisible();
      await expect(b.note).toHaveText(c.anyTime);
    }
    await cancelOnPage(page, nearPath);
    await cancelOnPage(page, farPath);
  });

  test("a barber's photo: a broken file is refused; a picture is uploaded on his page and is his face on the booking page; «Вернуть» puts the old one back", async ({ page, context }, info) => {
    const slug = info.project.name === "iphone" ? "renat" : "slava";
    const id = demoId("staff", slug);
    const name = nameOf(slug);
    // the booking page, open beside: reloaded once the photo is saved
    const client = await context.newPage();
    await client.goto("/ru");
    await hydrated(client);
    const face = barberRow(client, name).locator("img");
    const before = await face.getAttribute("src");

    await page.goto(`/admin/staff/${id}`);
    await hydrated(page);
    // «О нём»: on a phone a sheet, on a computer beside the list
    const about = page.locator(`section.adm-pane[aria-label="${A.staff.about}"]`);
    if (!(await about.isVisible())) await page.locator(".adm-sumrow", { hasText: A.staff.about }).click();
    await expect(about).toBeVisible();
    const saved = about.locator(".adm-auto-st [role=status]");
    const box = about.locator(".adm-photo");
    const input = box.locator('input[type="file"]');
    const own = box.locator(".adm-ava img");
    await expect(own).toHaveAttribute("src", before ?? "");
    // not a picture: said under it, and nothing changes
    await input.setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a picture at all") });
    await expect(about.getByText(A.staff.photoBad)).toBeVisible();
    await expect(own).toHaveAttribute("src", before ?? "");

    await input.setInputFiles({ name: "face.png", mimeType: "image/png", buffer: PHOTO });
    await expect(own).toHaveAttribute("src", new RegExp(`^/api/staff-photo/${id}\\?v=`));
    await expect(saved).toHaveText(A.saved);
    const src = (await own.getAttribute("src"))!;
    await expect(about.getByText(A.staff.photoBad)).toHaveCount(0);

    // the booking page: his row's face is the new photo, drawn (the file is served and decodes)
    await client.reload();
    await hydrated(client);
    await expect(face).toHaveAttribute("src", src);
    await expect.poll(() => face.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    const served = await client.request.get(src);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toMatch(/^image\//);
    await client.close();

    // «Вернуть как было»: the photo of before, on his page and the booking page
    await about.getByRole("button", { name: A.auto.undo, exact: true }).click();
    // already «Сохранено» from the upload: through «Сохраняется…» first, so the old link is written
    await expect(saved).toHaveText(A.auto.saving, { timeout: 2000 }).catch(() => undefined);
    await expect(saved).toHaveText(A.saved);
    await expect(own).toHaveAttribute("src", before ?? "");
    await page.goto("/ru");
    await hydrated(page);
    await expect(barberRow(page, name).locator("img")).toHaveAttribute("src", before ?? "");
  });

  for (const sw of ["active", "bookable"] as const) {
    test(`«${A.staff[sw]}» off: the barber is gone from the booking page, his own page and his free times; on again, back`, async ({ page }) => {
      const slug = "valentin";
      const id = demoId("staff", slug);
      const name = nameOf(slug);
      const service = demoId("service", "clip");
      const flip = async (on: boolean) => {
        await page.goto(`/admin/staff/${id}`);
        await hydrated(page);
        const s = page.getByRole("switch", { name: A.staff[sw], exact: true });
        if ((await s.isChecked()) === on) return;
        await s.setChecked(on);
        await savedNow(page);
      };
      expect((await freeDays(page, { service, staff: id, from: 3, days: 14 })).length).toBeGreaterThan(0);
      await flip(false);
      try {
        await page.goto("/ru");
        await hydrated(page);
        await expect(barberRow(page, nameOf("milena"))).toBeVisible();
        await expect(barberRow(page, name)).toHaveCount(0);
        // his own address goes to the salon's page
        await page.goto(`/ru/barber/${slug}`);
        await page.waitForURL((u) => u.pathname === "/ru");
        // no free times for him, and a booking asked for straight is refused
        expect(await freeDays(page, { service, staff: id, from: 3, days: 14 })).toEqual([]);
        const r = await page.request.post("/api/bookings", {
          headers: { "idempotency-key": `e2e-rules-off-${sw}-${Date.now()}` },
          data: { serviceIds: [service], staffId: id, startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), extraCents: 0, name: "Rules Off", phone: "+372 5555 0967", locale: "ru", smsReminder: false },
        });
        expect([200, 201]).not.toContain(r.status());
      } finally {
        await flip(true);
      }
      await page.goto("/ru");
      await hydrated(page);
      await expect(barberRow(page, name)).toBeVisible();
      expect((await freeDays(page, { service, staff: id, from: 3, days: 14 })).length).toBeGreaterThan(0);
    });
  }

  test("«Запретить записываться через онлайн-запись» on a client's card: his booking on the page is refused, as any refused one; switched off, the same booking goes", async ({ page }, info) => {
    const phone = `+372 5555 09${info.project.name === "iphone" ? "64" : "63"}`;
    const digits = phone.replace("+372 ", "");
    const who = `Rules Ban ${info.project.name}`;
    const staff = demoId("staff", "milena");
    const service = demoId("service", "clip");
    // the client exists: once booked online, then cancelled
    const first = (await freeDays(page, { service, staff, from: 25, days: 10 }))[0];
    expect(first).toBeTruthy();
    await cancelOnPage(page, await bookVia(page, `e2e-rules-ban-${info.project.name}-${first.d}`, { service, staff, slot: first.s[0], name: who, phone }));

    const ban = async (on: boolean) => {
      await page.goto("/admin/clients");
      await hydrated(page);
      await page.getByRole("searchbox", { name: A.clients.search }).fill(digits);
      const wide = page.locator(".cl-table tbody tr:visible").filter({ hasText: who });
      const narrow = page.locator(".cl-item:visible").filter({ hasText: who });
      await expect(wide.or(narrow)).toHaveCount(1);
      if (await wide.count()) await wide.getByRole("link", { name: who, exact: true }).click();
      else await narrow.click();
      const card = page.getByRole("dialog", { name: who, exact: true });
      await expect(card).toBeVisible();
      await hydrated(page);
      const s = card.getByRole("switch", { name: A.clients.card.noOnline });
      if ((await s.isChecked()) === on) return;
      await s.setChecked(on);
      await savedNow(page);
    };
    const tryBooking = async () => {
      await toDetails(page, { b: "milena", service: CLIP, date: dayWhere(tallinnDate(18), ["milena"]) });
      await fillDetails(page, who, phone);
      const from = logMark();
      await page.getByRole("button", { name: c.book, exact: true }).click();
      const code = page.locator("#f-code");
      const refused = page.getByText(c.errGeneric);
      const booked = page.getByRole("heading", { level: 1, name: c.booked });
      await expect(code.or(refused).or(booked)).toBeVisible();
      if (await code.isVisible()) await code.fill(await waitBookingCode(phone, from));
      await expect(refused.or(booked)).toBeVisible();
      return { refused, booked };
    };

    await ban(true);
    try {
      const r = await tryBooking();
      // the same words any refused booking gets: nothing tells him why, nothing is booked
      await expect(r.refused).toBeVisible();
      await expect(r.booked).toHaveCount(0);
    } finally {
      await ban(false);
    }
    // without the ban the very same booking goes through; then cancelled again
    const r = await tryBooking();
    await expect(r.booked).toBeVisible();
    await page.getByRole("button", { name: c.cancel }).click();
    await page.getByRole("button", { name: c.cancelYes }).click();
    await expect(page.locator(".vb.off .vb-chip")).toHaveText(c.cancelled);
  });

  test.describe("services, on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("«Отключить услугу» and the service's online switch: gone from the booking page, no free times, a booking for it refused; on again, back", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
      const S = A.services;
      const service = demoId("service", "grey");
      const offered = async (yes: boolean) => {
        await page.goto("/ru");
        await hydrated(page);
        await cont(page).click();
        await expect(page.getByRole("heading", { level: 1, name: c.chooseServices })).toBeVisible();
        await expect(svc(page, CLIP)).toHaveCount(1);
        await expect(svc(page, GREY)).toHaveCount(yes ? 1 : 0);
        const days = await freeDays(page, { service, from: 3, days: 14 });
        if (yes) expect(days.length).toBeGreaterThan(0);
        else expect(days).toEqual([]);
      };
      const slot = (await freeDays(page, { service, from: 3, days: 14 }))[0]?.s[0];
      expect(slot).toBeTruthy();
      const refused = async (sw: string) => {
        const r = await page.request.post("/api/bookings", {
          headers: { "idempotency-key": `e2e-rules-svc-${sw}-${Date.now()}` },
          data: { serviceIds: [service], staffId: null, startsAt: new Date(slot![0]).toISOString(), extraCents: slot![2], name: "Rules Service", phone: "+372 5555 0968", locale: "ru", smsReminder: false },
        });
        expect([200, 201]).not.toContain(r.status());
      };
      await offered(true);

      // «Отключить услугу» in its window, saved
      const windowSave = async (button: string) => {
        await page.goto(`/admin/services?open=${service}`);
        await hydrated(page);
        const w = page.locator(".sv-win").and(page.getByRole("dialog", { name: GREY, exact: true }));
        await expect(w).toBeVisible();
        await w.getByRole("button", { name: button, exact: true }).click();
        await w.getByRole("button", { name: A.save, exact: true }).click();
        await expect(w).toHaveCount(0);
      };
      await windowSave(S.disable);
      try {
        await offered(false);
        await refused("disabled");
      } finally {
        await windowSave(S.enable);
      }
      await offered(true);

      // the switch in its row: off online only
      const flip = async (on: boolean) => {
        await page.goto("/admin/services");
        await hydrated(page);
        const s = page.getByRole("switch", { name: S.onlineOf(GREY) });
        if ((await s.isChecked()) === on) return;
        await s.click();
        await expect(s).toBeChecked({ checked: on });
      };
      await flip(false);
      try {
        // the write lands before the page is asked again
        await expect.poll(async () => (await freeDays(page, { service, from: 3, days: 14 })).length).toBe(0);
        await offered(false);
        await refused("offline");
      } finally {
        await flip(true);
      }
      await expect.poll(async () => (await freeDays(page, { service, from: 3, days: 14 })).length).toBeGreaterThan(0);
      await offered(true);
    });
  });
});
