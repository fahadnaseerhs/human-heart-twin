import { expect, test } from "@playwright/test";

test("opens each built patient without errors", async ({ page, request }) => {
  const index = await request.get("/bundles/real_heart/index.json");
  test.skip(!index.ok(), "no built patient files; set HEARTTWIN_BUNDLES");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const sizes: Promise<number>[] = [];
  page.on("requestfinished", (r) => sizes.push(r.sizes().then((s) => s.responseBodySize)));

  await page.goto("/");
  const picker = page.getByRole("combobox", { name: "Patient" });
  const pumped = page.getByRole("group", { name: /^Pumped/ });
  await expect(pumped).toContainText(/\d+ %/);
  await page.waitForLoadState("networkidle");
  // Bytes over the wire for the first patient, app and font included.
  const bytes = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
  console.log(`first load: ${(bytes / 1e6).toFixed(2)} MB`);
  expect(bytes).toBeLessThan(12e6);
  if (process.env.HT_PICTURES) await page.screenshot({ path: `${process.env.HT_PICTURES}/real-now.png` });

  for (const id of await picker.locator("option").evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))) {
    await picker.selectOption(id);
    const { card } = await (await request.get(`/bundles/real_heart/${id}.json`)).json();
    await expect(pumped).toContainText(`${Math.round(card.measured.lv_ef_pct)} %`);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await expect(page.getByText("Made-up test numbers")).toHaveCount(0);
  expect(errors).toEqual([]);
});
