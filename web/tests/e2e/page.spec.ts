// The built page in a real browser. Every patient file is made up and answered from tests/made-up.ts, never from a build.
import { expect, test, type Page } from "@playwright/test";
import { bodyOf, madeUpFiles } from "../made-up";

const SIZES = [[1280, 720], [1920, 1080], [375, 812]] as const;
/** Where to put pictures for a person to look at. */
const PICTURES = process.env.HT_PICTURES;
const picture = (page: Page, name: string) => (PICTURES ? page.screenshot({ path: `${PICTURES}/${name}.png` }) : undefined);

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/404/.test(m.text())) errors.push(m.text());
  });
  const files = madeUpFiles();
  await page.route("**/bundles/**", (route) => {
    const file = files[new URL(route.request().url()).pathname.slice("/bundles/".length)];
    return file === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: "application/json", body: bodyOf(file) });
  });
  // The page's time follows screen frames, so a test can let minutes pass at once.
  await page.clock.install();
  await page.goto("/");
  await expect(page.getByText("This heart is at rest.")).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

const slider = (page: Page) => page.getByRole("slider", { name: "Speed" });

for (const [width, height] of SIZES) {
  test(`everything fits at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await slider(page).fill("7");
    await page.clock.runFor(100_000);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await wide()).toBe(0);
    // On a desk the whole page is one screen; on a phone the numbers and the research line stay while the rest scrolls.
    const tall = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
    if (width >= 1000) expect(tall).toBe(0);
    await picture(page, `page-${width}`);
    await page.evaluate(() => scrollTo(0, 1e6));
    await expect(page.getByRole("group", { name: "Pulse", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("Research use only. Not for diagnosis or exercise advice.")).toBeInViewport({ ratio: 1 });
    await picture(page, `page-${width}-end`);

    for (const tag of await page.locator(".tag button").all()) {
      await tag.click();
      const box = (await page.locator(".tag-note").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      await tag.press("Escape");
    }
    await page.getByRole("radio", { name: "Worst case" }).check({ force: true });
    await page.clock.runFor(20_000);
    await expect(page.getByText("The rhythm is chaos. The heart pumps no blood.")).toBeVisible();
    await expect(page.getByText("A what-if. It does not predict when this heart would fail.")).toBeInViewport({ ratio: 1 });
    expect(await wide()).toBe(0);
    await picture(page, `page-${width}-worst`);
    await page.getByRole("combobox", { name: "Patient" }).selectOption("patient002");
    await expect(page.getByText("Exercise simulation not available for this patient")).toBeVisible();
    await picture(page, `page-${width}-none`);
  });
}

test("the keyboard alone reaches and works every control", async ({ page }) => {
  const press = (key: string) => page.keyboard.press(key);
  const focused = () => page.evaluate(() => {
    const e = document.activeElement as HTMLElement;
    return e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent;
  });
  const seen: (string | null)[] = [];
  for (let i = 0; i < 22; i++) {
    await press("Tab");
    seen.push(await focused());
  }
  for (const name of ["Patient", "For doctors", "Age", "Resting pulse", "Sex", "Rest", "Speed", "Assumed", "Measured"])
    expect(seen).toContain(name);

  await page.getByRole("radio", { name: "Rest", exact: true }).focus();
  await press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Exercise" })).toBeChecked();
  await press("Tab");
  await press("ArrowRight");
  await expect(slider(page)).toHaveValue("5.5");
  await page.clock.runFor(60_000);

  const tag = page.getByRole("group", { name: "Pulse", exact: true }).getByRole("button");
  await tag.focus();
  await press("Enter");
  await expect(page.locator(".tag-note")).toContainText("heart and lung model");
  await press("Escape");
  await expect(page.locator(".tag-note")).toHaveCount(0);

  const graph = page.getByRole("group", { name: /^Pulse, beats a minute/ });
  await graph.focus();
  await press("ArrowLeft");
  await expect(page.locator(".graph output").first()).toContainText(/0:\d\d\s+patient \d+, healthy \d+/);
  await expect(page.locator(".graph output").nth(2)).toContainText(/patient \d+\.\d/); // the three read the same moment

  await page.getByRole("button", { name: "For doctors" }).focus();
  await press("Enter");
  await expect(page.getByRole("region", { name: "For doctors" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Pulse", exact: true })).toBeInViewport();
  await picture(page, "page-doctor");
  await press("Escape");
  await expect(page.getByRole("button", { name: "For doctors" })).toBeFocused();
});

test("all words have a contrast of at least 4.5 to 1", async ({ page }) => {
  for (const mode of ["Rest", "Exercise", "Worst case"]) {
    await page.getByRole("radio", { name: mode, exact: true }).check({ force: true });
    await page.clock.runFor(15_000);
    const weak = await page.evaluate(() => {
      const light = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const out: string[] = [];
      for (const e of document.querySelectorAll<HTMLElement>("body *")) {
        if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
        const [r, g, b] = getComputedStyle(e).color.match(/[\d.]+/g)!.map(Number);
        const ratio = (0.2126 * light(r!) + 0.7152 * light(g!) + 0.0722 * light(b!) + 0.05) / 0.05; // on black
        if (ratio < 4.5) out.push(`${e.textContent} ${ratio.toFixed(1)}`);
      }
      return out;
    });
    expect(weak).toEqual([]);
  }
});
