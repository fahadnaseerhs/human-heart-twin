import { expect, test } from "@playwright/test";

test("lists the built patients and reads each one without errors", async ({ page, request }) => {
  const index = await request.get("/bundles/real_heart/index.json");
  test.skip(!index.ok(), "no built patient files; set HEARTTWIN_BUNDLES");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const sizes: Promise<number>[] = [];
  page.on("requestfinished", (r) => sizes.push(r.sizes().then((s) => s.responseBodySize)));

  await page.goto("/");
  const buttons = page.getByRole("navigation", { name: "Patients" }).getByRole("button");
  await expect(page.getByText(/is loaded\. Heart shape and motion: [\d.]+ MB read/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Bytes over the wire for the first patient, app and font included.
  const bytes = (await Promise.all(sizes)).reduce((a, b) => a + b, 0);
  console.log(`first load: ${(bytes / 1e6).toFixed(2)} MB`);
  expect(bytes).toBeLessThan(12e6);

  for (const button of await buttons.all()) {
    const label = (await button.textContent())!;
    await button.click();
    await expect(page.getByText(`${label} is loaded.`)).toBeVisible();
  }
  expect(errors).toEqual([]);
});
