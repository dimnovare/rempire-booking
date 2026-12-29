import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { OUT } from "./env";
import { A, asOwner, demoId, expect, hydrated, postBooking, still, tallinnDate, test } from "./helpers";

/**
 * «Сообщения»: a row opens its message (round 23, board 2;
 * src/app/admin/(app)/messages/message-sheet.tsx, src/lib/admin/message-detail.ts).
 * A fake client books online with an e-mail, so its confirmation goes at
 * once (the e2e server only prints letters) and is a row to open. From
 * 900px: a click, or Enter, opens a 400px panel on the right; the row is
 * marked; the pill hugs its word; the letter, the provider's rows and the
 * way it went are there; Escape closes it; the address keeps it (?m=), so
 * Back closes it and a reload opens it again; another row shows that one.
 * On a phone: the same as a sheet from below. Each phone its own number
 * and address, so the two projects never meet.
 */
const M = A.messages;
const D = M.detail;
const CLIENT = "E2E Message Detail";
const who = (project: string) => {
  const n = project === "iphone" ? 2 : 1;
  return { phone: `+3725555065${n}`, email: `e2e-message-detail-${n}@example.test` };
};

/** One online booking with an e-mail, through the booking's own API: its confirmation is the row. `from`: days ahead, one per test. */
async function bookWithLetter(page: Page, project: string, tag: string, from: number): Promise<void> {
  const staff = demoId("staff", "milena");
  const service = demoId("service", "clip");
  const res = await page.request.get(`/api/slots?services=${service}&staff=${staff}&from=${tallinnDate(from)}&days=16`);
  expect(res.ok()).toBe(true);
  const day = ((await res.json()) as { days: { d: string; s: [number, string, number][] }[] }).days.find((d) => d.s.length > 0);
  expect(day).toBeTruthy();
  const slot = day!.s[Math.floor(day!.s.length / 2)];
  const { phone, email } = who(project);
  const r = await postBooking(page.request, `e2e-msg-detail-${project}-${tag}-0000`, {
    serviceIds: [service],
    staffId: staff,
    startsAt: new Date(slot[0]).toISOString(),
    extraCents: slot[2],
    name: CLIENT,
    phone,
    email,
    locale: "ru",
    smsReminder: false,
  });
  expect([200, 201]).toContain(r.status());
}

/** The page, once the confirmation went (it goes right after the booking's answer, so a reload or two at most). */
async function openList(page: Page, row: Locator): Promise<void> {
  await expect(async () => {
    await page.goto("/admin/messages");
    await expect(row).toHaveAttribute("data-status", "sent", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await hydrated(page);
}

test.describe("«Сообщения»: a row opens its message", () => {
  test.use(asOwner);

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("a panel on the right: the pill, the letter, the provider, the way it went; Escape, Back, a reload, another row", async ({ page }, info) => {
      test.skip(info.project.name !== "android", "one wide run is enough");
      const { email } = who(info.project.name);
      await bookWithLetter(page, info.project.name, "wide", 20);
      const row = page.locator(".msg-table tbody tr[data-kind='confirmation']", { hasText: CLIENT }).first();
      await openList(page, row);
      const id = (await row.getAttribute("data-id"))!;
      const panel = page.getByRole("dialog", { name: M.kinds.confirmation });

      /* ---- a click on the row (not on the client's link) opens it ---- */
      await row.locator("td[data-col='date']").click();
      await expect(panel).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`[?&]m=${id}(&|$)`));
      await expect(row).toHaveClass(/\bis-open\b/);
      await expect(row).toHaveAttribute("aria-current", "true");
      // 400px on the right (against the window's edge, a scrollbar's width at most from it)
      const box = (await panel.boundingBox())!;
      expect(Math.round(box.width)).toBe(400);
      expect(box.x + box.width).toBeGreaterThan(1440 - 20);
      // over the page, with a shadow on its left
      expect(await panel.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");

      // the status pill hugs its word: far narrower than the panel's body
      const pill = panel.locator(".md-pill");
      await expect(pill).toHaveText(M.statuses.sent);
      const body = (await panel.locator(".adm-sheet-body").boundingBox())!;
      expect((await pill.boundingBox())!.width).toBeLessThan(body.width / 2);

      // «Текст, как он ушёл»: a small letter, its subject, to whom (the owner sees it whole) and from the salon
      await expect(panel.getByText(D.sent, { exact: true })).toBeVisible();
      const mail = panel.locator(".md-mail");
      await expect(mail.locator(".md-mail-head b")).toHaveText(/^Вы записаны в /);
      await expect(mail.locator(".md-mail-head small")).toContainText(`${D.to}: ${email}`);
      await expect(mail.locator(".md-mail-head small")).toContainText(`${D.from}: `);
      await expect(mail.locator(".md-mail-btn")).toHaveText("Перенести или отменить");

      // the channel, the provider (the e2e server's printing one), the tries
      const facts = panel.locator(".md-kv").first();
      await expect(facts.locator("dt")).toContainText([D.channel, D.via, D.tries]);
      await expect(facts.locator("dd")).toContainText([M.channels.email, M.providers.console, "1"]);
      // the way it went: queued, then sent, each with its time
      const way = panel.getByRole("list", { name: D.steps }).getByRole("listitem");
      await expect(way).toContainText([M.statuses.queued, M.statuses.sent]);
      await expect(way.first().locator("time")).toHaveText(/\d\d\.\d\d.*\d\d:\d\d:\d\d/);
      // to whom and the visit, with the client's card and the journal
      await expect(panel.locator(".md-kv").last()).toContainText(CLIENT);
      await expect(panel.getByRole("link", { name: D.card })).toHaveAttribute("href", /^\/admin\/clients\/[0-9a-f-]{36}$/);
      await expect(panel.getByRole("link", { name: D.journal })).toHaveAttribute("href", /^\/admin\?d=\d{4}-\d\d-\d\d&s=[0-9a-f-]{36}$/);
      // nothing sends it again
      await expect(panel.getByRole("button")).toHaveCount(1);
      await page.screenshot({ path: path.join(OUT, "screens", "pc-message-panel.png") });

      /* ---- Escape closes it, and the address forgets it ---- */
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]m=/);
      await expect(row).not.toHaveClass(/\bis-open\b/);

      /* ---- Enter on the row opens it; Back closes it ---- */
      await row.focus();
      await page.keyboard.press("Enter");
      await expect(panel).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`[?&]m=${id}`));
      await page.goBack();
      await expect(panel).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]m=/);

      /* ---- a reload opens it again, with the page ---- */
      await row.locator("td[data-col='date']").click();
      await expect(panel).toBeVisible();
      await page.reload();
      await expect(panel).toBeVisible();
      await expect(panel.locator(".md-pill")).toHaveText(M.statuses.sent);
      await expect(row).toHaveClass(/\bis-open\b/);
      await hydrated(page);
      await page.getByRole("dialog").getByRole("button", { name: A.close }).click();
      await expect(panel).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]m=/);

      /* ---- another row shows that one in its place; Back still closes it ---- */
      const rows = page.locator(".msg-table tbody tr");
      if ((await rows.count()) > 1) {
        await row.locator("td[data-col='date']").click();
        await expect(panel).toBeVisible();
        const other = page.locator(`.msg-table tbody tr:not([data-id='${id}'])`).first();
        const otherId = (await other.getAttribute("data-id"))!;
        await other.locator("td[data-col='date']").click();
        await expect(page).toHaveURL(new RegExp(`[?&]m=${otherId}`));
        await expect(other).toHaveClass(/\bis-open\b/);
        await expect(row).not.toHaveClass(/\bis-open\b/);
        await expect(page.getByRole("dialog")).toHaveCount(1);
        await page.goBack();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(page).not.toHaveURL(/[?&]m=/);
      }
    });
  });

  test("on a phone: a tap on the card, the same as a sheet from below", async ({ page }, info) => {
    await bookWithLetter(page, info.project.name, "phone", 40);
    const card = page.locator(".msg-rows li[data-kind='confirmation']", { hasText: CLIENT }).first();
    await openList(page, card);
    const id = (await card.getAttribute("data-id"))!;
    await card.locator(".msg-line").click();
    const sheet = page.getByRole("dialog", { name: M.kinds.confirmation });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]m=${id}`));
    // from below, across the phone
    const vp = page.viewportSize()!;
    await still(page);
    const box = (await sheet.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(vp.height);
    expect(box.width).toBeGreaterThan(vp.width - 2);
    // the same content: the pill hugs its word, the letter, the way it went
    const pill = sheet.locator(".md-pill");
    await expect(pill).toHaveText(M.statuses.sent);
    expect((await pill.boundingBox())!.width).toBeLessThan(box.width / 2);
    await expect(sheet.locator(".md-mail")).toBeVisible();
    await expect(sheet.getByRole("list", { name: D.steps }).getByRole("listitem")).toContainText([M.statuses.queued, M.statuses.sent]);
    await page.screenshot({ path: path.join(OUT, "screens", `${info.project.name}-message-sheet.png`) });
    // the cross closes it, and the address forgets it
    await sheet.getByRole("button", { name: A.close }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]m=/);
  });
});
