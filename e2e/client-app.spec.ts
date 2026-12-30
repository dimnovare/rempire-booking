import path from "node:path";
import type { Page } from "@playwright/test";
import { COPY } from "../src/lib/i18n";
import { OUT } from "./env";
import {
  cutTexts,
  demoId,
  edgeTexts,
  expect,
  expectNoSideScroll,
  hydrated,
  logMark,
  postBooking,
  smallTargets,
  squeezedIcons,
  tallinnDate,
  test,
  waitSignInCode,
} from "./helpers";

/**
 * «Мои записи» (docs/client-app.md): the way in from the first screen, the
 * sign-in by a code, the list with its two buttons, this phone's
 * notifications and «Выйти». What a session may reach is asked by
 * tests/client-session.test.ts; here it is the pages.
 *
 * One phone books with Milena far ahead, by a number of its own, and
 * cancels at the end. No phone is subscribed: that needs a real push
 * service (and keys: E2E_VAPID=yes).
 */
const c = COPY.ru;

async function looksRight(page: Page, name: string) {
  await expectNoSideScroll(page);
  expect.soft(await cutTexts(page), `${name}: cut texts`).toEqual([]);
  expect.soft(await edgeTexts(page), `${name}: texts at an edge`).toEqual([]);
  expect.soft(await squeezedIcons(page), `${name}: squeezed icons`).toEqual([]);
  // the map's own credit is a small link, and OpenStreetMap asks for it as it is
  expect.soft((await smallTargets(page)).filter((t) => !t.includes("OpenStreetMap")), `${name}: small targets`).toEqual([]);
  const body = await page.screenshot({ fullPage: true, path: path.join(OUT, "screens", `${test.info().project.name}-me-${name}.png`) });
  await test.info().attach(`me-${name}`, { body, contentType: "image/png" });
}

/** A visit booked online with Milena, by the page's own request; the browser gets its cookies. */
async function bookFar(page: Page, phone: string, from: number): Promise<void> {
  const staff = demoId("staff", "milena");
  const service = demoId("service", "clip");
  const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(from)}&days=20`);
  const { days } = (await res.json()) as { days: { s: [number, string, number][] }[] };
  const [at, , extraCents] = days.flatMap((d) => d.s)[0];
  const booked = await postBooking(page.request, `client-app-${phone.replace(/\D/g, "")}-${Date.now()}`, {
    serviceIds: [service],
    staffId: staff,
    startsAt: new Date(at).toISOString(),
    extraCents,
    name: "App Test Client",
    phone,
    email: "",
    comment: "",
    locale: "ru",
  });
  expect(booked.status()).toBe(201);
}

test("«Мои записи»: a code signs him in, his visits with two buttons, «Выйти» forgets him", async ({ page }, info) => {
  const phone = `+372 5555 04${info.project.name === "iphone" ? "72" : "71"}`;
  await bookFar(page, phone, info.project.name === "iphone" ? 34 : 30);

  // the booking's own code proved the number: he is signed in already, and his visit is on the first screen
  await page.goto("/ru");
  await hydrated(page);
  await expect(page.locator(".next")).toContainText(c.yourVisit);
  await page.getByRole("link", { name: c.me.title }).click();
  await page.waitForURL(/\/ru\/me$/);
  const visit = page.locator("section.blk");
  await expect(visit).toHaveCount(1);
  await expect(visit).toContainText("Milena");
  await looksRight(page, "list");

  // his visit opens its own page, and the arrow there leads back (Dim, 30.12.2026)
  await visit.getByRole("link", { name: /Milena/ }).click();
  await page.waitForURL(/\/ru\/visit\/[\w-]+$/);
  await hydrated(page);
  // «Добавить в календарь»: Google Calendar itself on an Android phone, the file where it is not and on an iPhone
  const add = page.getByRole("link", { name: c.addCal });
  const token = page.url().split("/").pop()!;
  if (test.info().project.name === "android") {
    await expect(add).toHaveAttribute("href", /^intent:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=REMPIRE/);
    const back = /S\.browser_fallback_url=([^;]+);end$/.exec((await add.getAttribute("href"))!)![1];
    expect(decodeURIComponent(back)).toBe(`${new URL(page.url()).origin}/api/ics/${token}?lang=ru`);
  } else await expect(add).toHaveAttribute("href", `/api/ics/${token}?lang=ru`);
  await looksRight(page, "visit");
  await page.locator(".vb-top").getByRole("link", { name: c.me.title, exact: true }).click();
  await page.waitForURL(/\/ru\/me$/);

  // «Выйти»: the list, the card and the number are gone from this phone
  await page.goto("/ru/me/notifications");
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1, name: c.remind.title })).toBeVisible();
  await expect(page.locator(".me-signed")).toContainText(phone);
  await looksRight(page, "notifications");
  await page.getByRole("button", { name: c.me.signOut, exact: true }).click();
  await page.waitForURL(/\/ru$/);
  await hydrated(page);
  await expect(page.getByRole("radio", { name: c.anyBarber })).toBeVisible();
  await expect(page.locator(".next")).toHaveCount(0);
  await page.goto("/ru/me/notifications");
  await hydrated(page);
  await expect(page.getByRole("link", { name: new RegExp(c.me.signIn) })).toBeVisible();
  await looksRight(page, "notifications-out");

  // in again, by the number: a wrong number, a wrong code, the right one
  await page.goto("/ru/me");
  await hydrated(page);
  const field = page.getByLabel(c.phone, { exact: true });
  await expect(field).toHaveValue("+372 ");
  await looksRight(page, "number");
  await field.fill("+372 12");
  await page.getByRole("button", { name: c.me.getCode }).click();
  await expect(page.getByRole("alert").filter({ hasText: c.errPhone })).toBeVisible();
  await field.fill(phone);
  const from = logMark();
  await page.getByRole("button", { name: c.me.getCode }).click();
  const input = page.locator("#me-code");
  await expect(input).toBeFocused();
  await looksRight(page, "code");
  const code = await waitSignInCode(phone, from);
  await input.fill(String((Number(code) + 1) % 10_000).padStart(4, "0"));
  await expect(page.getByRole("alert").filter({ hasText: c.codeWrong(2) })).toBeVisible();
  // the boxes empty themselves, the line stays
  await expect(input).toHaveValue("");
  await expect(page.getByRole("alert").filter({ hasText: c.codeWrong(2) })).toBeVisible();
  await input.fill(code);
  await expect(visit).toHaveCount(1);
  await hydrated(page);

  // no visit of this browser's own any more: the first screen's card opens his nearest visit's page, not the list
  await page.context().clearCookies({ name: "__Host-rb_visit" });
  await page.evaluate(() => localStorage.removeItem("rempire-booking:visit"));
  await page.goto("/ru");
  await hydrated(page);
  await page.locator(".next").click();
  await page.waitForURL(/\/ru\/visit\/[\w-]+$/);
  await expect(page.locator(".vb-top").getByRole("link", { name: c.me.title, exact: true })).toBeVisible();
  await page.goto("/ru/me");
  await hydrated(page);

  // «Перенести» opens the visit's own time step
  await visit.getByRole("link", { name: c.me.move }).click();
  await page.waitForURL(/\/ru\/visit\/[\w-]+\/move$/);
  await page.goto("/ru/me");
  await hydrated(page);

  // «Отменить» asks once, over the whole width, and the list comes back without it
  await visit.getByRole("button", { name: c.me.cancel, exact: true }).click();
  await looksRight(page, "cancel");
  await visit.getByRole("button", { name: c.cancelYes }).click();
  await expect(page.getByText(c.me.none)).toBeVisible();
  // his own calendar keeps the visit: only he can delete it there
  await expect(page.getByRole("status").filter({ hasText: c.calOff })).toBeVisible();
  await expect(page.getByRole("link", { name: c.me.book, exact: true })).toBeVisible();
  await looksRight(page, "empty");
});

test("«Мои записи» fits the narrowest phone and a computer, in the three languages", async ({ page }, info) => {
  test.skip(info.project.name !== "android", "sizes, not engines");
  for (const l of ["ru", "et", "en"] as const) {
    for (const size of [
      { width: 320, height: 640 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize(size);
      for (const p of ["me", "me/notifications"]) {
        await page.goto(`/${l}/${p}`);
        await hydrated(page);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(p === "me" ? COPY[l].me.title : COPY[l].remind.title);
        await looksRight(page, `${l}-${size.width}-${p.replace("/", "-")}`);
      }
    }
  }
});

test("«Повторить» opens the times with the same barber and services; a wrong address opens the first step", async ({ page }) => {
  const service = demoId("service", "clip");
  await page.goto(`/ru?b=milena&s=${service}`);
  await hydrated(page);
  await expect(page.locator(".cal-d").first()).toBeVisible();
  await expect(page.locator(".slots .slot").first()).toBeVisible();
  // a service he does not do (any more), or none at all: from the start, with him chosen
  for (const s of ["00000000-0000-4000-8000-000000000000", "x"]) {
    await page.goto(`/ru?b=milena&s=${s}`);
    await hydrated(page);
    await expect(page.getByRole("radio", { name: /Milena/ })).toHaveAttribute("aria-checked", "true");
  }
});
