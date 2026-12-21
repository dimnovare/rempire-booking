/**
 * The demo seed refuses the live site (tools/seed-demo.mjs, demoSeedRefusal):
 * the demo salon has REMPIRE's own slug, so on the live database its rows
 * would merge into the real salon's. Staging's own variables must still pass.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { demoSeedRefusal } from "../tools/seed-demo.mjs";

// staging as CI deploys it (.github/workflows/ci.yml), the two trial addresses included
const STAGING = {
  SEED_DEMO: "yes",
  SEED_BUSY: "yes",
  DB_DRIVER: "auto",
  SITE_URL: "https://book-rempire.diipsolutions.eu",
  STAFF_URL: "https://staff-rempire.diipsolutions.eu",
};

describe("demoSeedRefusal", () => {
  it("lets staging, a local run and a run with no addresses seed", () => {
    expect(demoSeedRefusal(STAGING)).toBeNull();
    expect(demoSeedRefusal({ SEED_DEMO: "yes" })).toBeNull();
    expect(demoSeedRefusal({ SEED_DEMO: "yes", SITE_URL: "http://localhost:3400", ALLOW_INDEXING: "" })).toBeNull();
    // ALLOW_INDEXING is the live switch only when it is exactly «yes» (src/lib/indexing.ts)
    expect(demoSeedRefusal({ ...STAGING, ALLOW_INDEXING: "true" })).toBeNull();
  });

  it("without SEED_DEMO=yes there is nothing to refuse", () => {
    for (const SEED_DEMO of [undefined, "", "no", "true"]) {
      expect(demoSeedRefusal({ SEED_DEMO, ALLOW_INDEXING: "yes", SITE_URL: "https://booking.rempire.ee" })).toBeNull();
    }
  });

  it("refuses once ALLOW_INDEXING is yes", () => {
    expect(demoSeedRefusal({ ...STAGING, ALLOW_INDEXING: "yes" })).toMatch(/ALLOW_INDEXING/);
  });

  it("refuses a client or staff address on rempire.ee, however it is written", () => {
    for (const [key, value] of [
      ["SITE_URL", "https://booking.rempire.ee"],
      ["SITE_URL", "https://BOOKING.rempire.ee/ru"],
      ["SITE_URL", "booking.rempire.ee"],
      ["SITE_URL", "https://rempire.ee."],
      ["STAFF_URL", "https://staff.rempire.ee"],
      ["STAFF_URL", " https://staff.rempire.ee:443/b "],
    ]) {
      const why = demoSeedRefusal({ ...STAGING, [key]: value });
      expect(why, `${key}=${value}`).toMatch(new RegExp(`^${key} is on rempire\\.ee`));
    }
    // rempire.ee in the path or a query is no rempire.ee host
    expect(demoSeedRefusal({ ...STAGING, SITE_URL: "https://book-rempire.diipsolutions.eu/rempire.ee" })).toBeNull();
  });

  it("the command line exits 1 before it asks for a database, so the build fails", () => {
    const env = { ...process.env, SEED_DEMO: "yes", ALLOW_INDEXING: "", SITE_URL: "https://booking.rempire.ee", STAFF_URL: "", DATABASE_URL: "" };
    const r = spawnSync(process.execPath, ["tools/seed-demo.mjs", "--if-enabled"], { env, encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Demo seed REFUSED: SITE_URL is on rempire\.ee/);
    // staging's variables with no database: skipped as before, not refused
    const staging = spawnSync(process.execPath, ["tools/seed-demo.mjs", "--if-enabled"], { env: { ...process.env, ...STAGING, ALLOW_INDEXING: "", DATABASE_URL: "" }, encoding: "utf8" });
    expect(staging.status).toBe(0);
    expect(staging.stdout).toMatch(/Demo seed skipped \(DATABASE_URL is not set\)/);
  });
});
