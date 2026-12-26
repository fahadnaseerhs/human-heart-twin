import { expect, test } from "@playwright/test";
import { CASES, disease } from "../../src/ui/doctor/words";

test("opens each built heart without errors", async ({ page, request }) => {
  const index = await request.get("/bundles/real_heart/index.json");
  test.skip(!index.ok(), "no built patient files; set HEARTTWIN_BUNDLES");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const read = new Map<string, Promise<number>>();
  page.on("requestfinished", (r) => read.set(r.url(), r.sizes().then((s) => s.responseBodySize)));

  await page.goto("/");
  const pumped = page.locator(".heart-words").getByRole("group", { name: /^Pumped out each beat/ });
  await expect(page.locator(".heart-grid")).toHaveAttribute("data-motion", "beating");
  await expect(page.locator(".heart-other")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Bytes over the wire for the first heart, app and font included. The healthy heart is read once that one beats
  // (join.spec.ts checks the order), so it is counted apart.
  let bytes = 0, beside = 0;
  for (const [url, size] of read) {
    if (/patient061\.(json|bin\.gz)$/.test(url)) beside += await size;
    else bytes += await size;
  }
  console.log(`first heart: ${(bytes / 1e6).toFixed(2)} MB, then the healthy heart: ${(beside / 1e6).toFixed(2)} MB`);
  expect(bytes).toBeLessThan(12e6);

  for (const [id, group] of CASES) {
    await page.getByRole("button", { name: disease(group), exact: true }).click();
    const { card } = await (await request.get(`/bundles/real_heart/${id}.json`)).json();
    await expect(pumped).toContainText(`${Math.round(group === "ARV" ? card.measured.rv_ef_pct : card.measured.lv_ef_pct)} %`);
    await expect(page.locator(".heart-grid")).toHaveAttribute("data-heart", id);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await expect(page.getByText("Made-up test numbers")).toHaveCount(0);
  expect(errors).toEqual([]);
});
