// The Diagnosis part against the real built bundles: every number on the page must be the saved one.
import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundlesFolder } from "../../scripts/bundle-files.mjs";
import { CASES, disease, percent } from "../../src/ui/doctor/words";

const bundles = bundlesFolder();
const json = (path: string) => JSON.parse(readFileSync(join(bundles, path), "utf8"));

test.skip(!existsSync(join(bundles, "patient001/bundle.json")), "no built bundles; set HEARTTWIN_BUNDLES");

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
});
test.afterEach(() => expect(errors).toEqual([]));

const choose = (page: Page, group: string) =>
  page.getByRole("group", { name: "Choose a disease" }).getByRole("button", { name: disease(group) }).click();

test("prediction, chances, reasons and record equal bundle.json for all five hearts", async ({ page }) => {
  for (const [id, group] of CASES) {
    const bundle = json(`${id}/bundle.json`), d = bundle.modes.model.diagnosis;
    expect(bundle.patient.true_group).toBe(group); // the disease a reader chooses is the one the doctors recorded
    await choose(page, group);
    await expect(page.getByTestId("recorded")).toHaveAttribute("data-group", group);
    const answer = page.getByTestId("prediction");
    await answer.scrollIntoViewIfNeeded();
    await expect(answer).toHaveAttribute("data-top", d.top_class);
    for (const [other, p] of Object.entries(d.probabilities as Record<string, number>)) {
      const row = answer.locator(`[data-chance="${other}"]`);
      await expect(row.locator("meter")).toHaveJSProperty("value", p);
      await expect(row.getByTestId("percent")).toHaveText(percent(p));
    }
    const check = page.getByTestId("recorded");
    await expect(check).toContainText(`Our AI predicted${disease(d.top_class)}`);
    await expect(check).toContainText(`doctors diagnosed${disease(group)}`);
    await expect(check).toContainText(d.top_class === group ? "They match" : "They do not match");
    await expect(check).toContainText("was not shown this one before it answered");
    await expect(page.getByText("The saved files disagree")).toHaveCount(0);
  }
});

test("the live heart starts from the scan, changes when an artery shuts, and the saved AI answer equals the heart file", async ({ page }) => {
  for (const [id, group] of CASES) {
    const { story } = json(`real_heart/${id}.json`);
    await choose(page, group);
    await page.getByRole("link", { name: "Heart attack" }).click();
    const front = page.getByRole("button", { name: /^Front artery/ });
    await expect(front).toBeEnabled({ timeout: 60_000 });
    const cells = page.locator(".attack-words .before-after").getByRole("row", { name: /^Pumped out each beat/ }).getByRole("cell");
    await expect.poll(async () => Math.abs(Number(await cells.nth(0).textContent()) - story.work[0].ef_pct)).toBeLessThan(1.5);
    await page.getByRole("button", { name: "5 times faster" }).click();
    await front.click();
    await expect.poll(async () => Number(await cells.nth(1).textContent()) - Number(await cells.nth(0).textContent()), { timeout: 60_000 }).toBeLessThan(-1);
    for (const [other, p] of Object.entries(story.attack.ai as Record<string, number>))
      await expect(page.getByTestId("attack-answer").locator(`[data-chance="${other}"] meter`)).toHaveJSProperty("value", p);
  }
});

/** Coloured pixels of the scan picture: the MRI itself is grey, so any colour is an outline. */
const coloured = (page: Page) =>
  page.getByTestId("scan").evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4)
      if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 40) n++;
    return n;
  });

test("the MRI plays with the AI outline and can hide it", async ({ page }) => {
  await page.getByRole("link", { name: "Diagnosis" }).click();
  const scan = page.getByTestId("scan");
  await expect(scan).toHaveAttribute("data-frame", /\d+/);
  const first = await scan.getAttribute("data-frame");
  await expect.poll(() => scan.getAttribute("data-frame")).not.toBe(first);
  await expect.poll(() => coloured(page)).toBeGreaterThan(200);
  await page.getByRole("checkbox", { name: "Show the AI outline" }).uncheck();
  await expect.poll(() => coloured(page)).toBe(0);
  await page.getByRole("button", { name: "Pause" }).click();
  const still = await scan.getAttribute("data-frame");
  await page.waitForTimeout(400);
  expect(await scan.getAttribute("data-frame")).toBe(still);
});
