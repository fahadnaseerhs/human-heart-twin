// The built page in a real browser. Every patient file is made up and answered from tests/made-up.ts, never from a build.
import { expect, test, type Page } from "@playwright/test";
import { bodyOf, madeUpFiles } from "../made-up";

const SIZES = [[1280, 720], [1920, 1080], [375, 812]] as const;
const RESEARCH_LINE = "Research use only. Not for diagnosis or exercise advice.";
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
  await page.addInitScript(() => localStorage.setItem("heart-twin-body", "on"));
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
    // The research line and the parts of the page stay in view wherever the page is scrolled to.
    for (const part of ["heart", "diagnosis", "attack", "body"]) {
      await page.evaluate((id) => document.getElementById(id)!.scrollIntoView({ behavior: "instant" }), part);
      await expect(page.getByText(RESEARCH_LINE)).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("navigation")).toBeInViewport({ ratio: 1 });
      await picture(page, `page-${width}-${part}`);
    }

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
    await expect(page.getByText("A simulated what-if, not a prediction for this person.")).toBeInViewport({ ratio: 1 });
    expect(await wide()).toBe(0);
    await page.getByRole("button", { name: "Patient 002" }).click();
    await expect(page.getByText("Not ready yet")).toBeAttached();
    await expect(slider(page)).toHaveCount(0);
    expect(await wide()).toBe(0);
  });
}

test("the keyboard alone reaches and works every control", async ({ page }) => {
  const press = (key: string) => page.keyboard.press(key);
  const focused = () => page.evaluate(() => {
    const e = document.activeElement as HTMLElement;
    return e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent;
  });
  const seen: (string | null)[] = [];
  for (let i = 0; i < 60; i++) {
    await press("Tab");
    seen.push(await focused());
  }
  for (const name of ["Heart", "Diagnosis", "Settings", "Patient 002", "Shut the front artery", "Age", "Resting pulse", "Sex", "Rest", "Speed", "Assumed", "Measured", "About and sources"])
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

  for (const [button, dialog] of [["Settings", "Settings"], ["About and sources", /about and sources/]] as const) {
    await page.getByRole("button", { name: button }).focus();
    await press("Enter");
    await expect(page.getByRole("dialog", { name: dialog })).toBeFocused();
    await press("Escape");
    await page.clock.runFor(100);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: button })).toBeFocused();
  }
});

/** Words fainter than 4.5 to 1 on black. White buttons carry black words and are left to the eye. */
const faint = (page: Page) => page.evaluate(() => {
  const light = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const out: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>("body *:not(.action)")) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    const [r, g, b] = getComputedStyle(e).color.match(/[\d.]+/g)!.map(Number);
    const ratio = (0.2126 * light(r!) + 0.7152 * light(g!) + 0.0722 * light(b!) + 0.05) / 0.05;
    if (ratio < 4.5) out.push(`${e.textContent} ${ratio.toFixed(1)}`);
  }
  return out;
});

test("all words have a contrast of at least 4.5 to 1", async ({ page }) => {
  for (const mode of ["Rest", "Exercise", "Worst case"]) {
    await page.getByRole("radio", { name: mode, exact: true }).check({ force: true });
    await page.clock.runFor(15_000);
    expect(await faint(page)).toEqual([]);
  }
  await page.getByRole("button", { name: "Patient 002" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About and sources" }).click();
  await expect(page.getByRole("dialog", { name: /about and sources/ })).toBeVisible();
  expect(await faint(page)).toEqual([]);
});
