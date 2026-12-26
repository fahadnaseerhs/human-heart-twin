import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page, request }) => {
  test.skip(!(await request.get("/bundles/real_heart/index.json")).ok(), "Set HEARTTWIN_BUNDLES to test the joined page.");
  await page.addInitScript(() => {
    const api = WebGL2RenderingContext.prototype;
    const locate = api.getUniformLocation, set = api.uniform1f;
    const picks = new WeakSet<WebGLUniformLocation>();
    api.getUniformLocation = function (program, name) {
      const loc = locate.call(this, program, name);
      if (loc && name === "uPick") picks.add(loc);
      return loc;
    };
    api.uniform1f = function (loc, value) {
      set.call(this, loc, value);
      if (loc && picks.has(loc) && this.canvas instanceof HTMLCanvasElement)
        this.canvas.dataset.pick = String(this.getUniform(this.getParameter(this.CURRENT_PROGRAM), loc));
    };
  });
  await page.goto("/");
  await expect(page.locator(".stage canvas").first()).toBeVisible();
});

async function fits(page: Page) {
  const gaps = await page.evaluate(() => {
    const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const drawing = rect(".layer:not(.away)");
    const label = document.querySelector(".stage-label");
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      centre: Math.abs(drawing.left + drawing.width / 2 - innerWidth / 2),
      above: drawing.top - (label ?? document.querySelector(".vitals")!).getBoundingClientRect().bottom,
      below: rect(".stage-foot").top - drawing.bottom,
    };
  });
  expect(gaps.overflow).toBe(0);
  expect(gaps.centre).toBeLessThan(1);
  expect(gaps.above).toBeGreaterThanOrEqual(0);
  expect(gaps.below).toBeGreaterThanOrEqual(0);
}

test("the body gets the first frame before loading the hidden heart", async ({ page }) => {
  await expect(page.locator('.stage[data-body="ready"]')).toBeVisible();
  expect(await page.evaluate(() => {
    const first = performance.getEntriesByName("body-drawn")[0]!.startTime;
    const heart = performance.getEntriesByType("resource").find((r) => r.name.endsWith(".bin.gz"));
    return !heart || first <= heart.startTime;
  })).toBe(true);
});

for (const [width, height] of [[800, 800], [375, 812], [1280, 720], [1920, 1080]] as const) {
  test(`the joined page keeps controls clear of the drawing at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await fits(page);
    await page.getByRole("slider", { name: "Speed" }).fill("8");
    await fits(page);
    await page.getByRole("radio", { name: "Heart attack" }).check();
    await fits(page);
    await page.getByRole("button", { name: "Go to the heart" }).click();
    await expect(page.locator(".stage")).toHaveAttribute("data-heart", /-attack$/);
    await fits(page);
    await page.getByRole("button", { name: "For doctors" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator(".page > footer p:last-child")).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/^A what-if/)).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".heart-view canvas")).toBeInViewport({ ratio: 1 });
    const panel = (await page.getByRole("dialog").boundingBox())!;
    const drawing = (await page.locator(".drawing").boundingBox())!;
    expect(drawing.x + drawing.width <= panel.x || drawing.y + drawing.height <= panel.y).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
}

test("area 7 reaches the wall shader in the joined page", async ({ page }) => {
  await expect(page.locator('.stage[data-body="ready"]')).toBeVisible();
  await page.getByRole("button", { name: "For doctors" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText(/Quaternius/)).toBeAttached();
  const area = drawer.getByRole("button", { name: /^Area 7 / });
  await area.focus();
  await area.press("Enter");
  await expect(page.locator(".stage")).toHaveAttribute("data-view", "heart");
  await expect(drawer.getByText(/Quaternius/)).toHaveCount(0);
  await expect.poll(() => page.locator(".heart-view canvas").evaluate((canvas: HTMLCanvasElement) => {
    // The wall material tests abs(area - uPick) < .5. Read back the uniform actually sent to WebGL.
    return canvas.dataset.pick;
  })).toBe("7");
});
