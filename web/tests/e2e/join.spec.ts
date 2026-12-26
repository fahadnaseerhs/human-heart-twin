// The whole page on the real built hearts: they are drawn, move together, and the page still scrolls.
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
  await expect(page.locator(".heart-grid")).toHaveAttribute("data-motion", "beating");
});

const both = async (page: Page) => expect(page.locator(".heart-other")).toBeVisible();
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("this heart is on screen before the healthy one is read", async ({ page }) => {
  await both(page);
  const [own, healthy] = await page.evaluate(() =>
    ["patient001.bin.gz", "patient061.bin.gz"].map((n) => performance.getEntriesByType("resource").find((r) => r.name.endsWith(n)) as PerformanceResourceTiming));
  expect(healthy!.startTime).toBeGreaterThan(own!.responseEnd);
});

for (const [width, height] of [[800, 800], [375, 812], [1280, 720], [1920, 1080]] as const) {
  test(`nothing covers anything at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await both(page);
    expect(await sideways(page)).toBe(0);
    const at = async (s: string) => (await page.locator(s).first().boundingBox())!;
    const own = await at(".heart-own .heart-box"), other = await at(".heart-other .heart-box"), tools = await at(".heart-tools"), words = await at(".heart-words");
    // The same scale: both drawings have the same size on screen.
    expect(Math.abs(own.width - other.width)).toBeLessThan(1);
    expect(Math.abs(own.height - other.height)).toBeLessThan(1);
    expect(own.x + own.width).toBeLessThanOrEqual(other.x);
    expect(own.y + own.height).toBeLessThanOrEqual(tools.y);
    expect(words.x + words.width <= own.x || words.y >= tools.y).toBe(true);
    if (width >= 1000) expect(tools.y + tools.height).toBeLessThanOrEqual((await at("#root > footer")).y);

    await page.getByRole("link", { name: "Heart attack" }).click();
    await page.getByRole("button", { name: /^Front artery/ }).click({ timeout: 60_000 });
    await expect(page.locator(".attack-grid")).toHaveAttribute("data-live", /^[1-9]/);
    await expect(page.getByText("A simulated what-if, not a prediction for this person.")).toBeInViewport({ ratio: 1 });
    expect(await sideways(page)).toBe(0);
  });
}

test("the wheel over a heart scrolls the page, and with Ctrl it zooms the heart", async ({ page }) => {
  await both(page);
  const box = (await page.locator(".heart-own .heart-box").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  const tag = () => page.locator(".heart-grid").getAttribute("data-near");
  const near = Number(await tag());
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(async () => Number(await tag())).toBeLessThan(near - 20);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("the two hearts turn together, whichever is turned", async ({ page }) => {
  await both(page);
  const grid = page.locator(".heart-grid");
  const turned = async (which: string) => ((await grid.getAttribute(which)) ?? "").split(" ").map(Number);
  for (const name of [/^This heart in 3D/, /^Healthy heart in 3D/]) {
    const before = (await turned("data-turned"))[0]!;
    const view = page.getByRole("group", { name });
    await view.focus();
    for (let i = 0; i < 4; i++) await view.press("ArrowRight");
    await expect.poll(async () => (await turned("data-turned"))[0]! - before).toBeGreaterThan(0.4);
    await expect.poll(async () => {
      const a = await turned("data-turned"), b = await turned("data-healthy-turned");
      return Math.max(Math.abs(a[0]! - b[0]!), Math.abs(a[1]! - b[1]!));
    }).toBeLessThan(0.03);
  }
});

test("area 7 reaches the wall shader of this heart", async ({ page }) => {
  await both(page);
  await page.getByText("Touch an area of the wall to find it on the heart").click();
  const area = page.getByRole("button", { name: /^Area 7 / });
  await area.focus();
  await area.press("Enter");
  // The wall material tests abs(area - uPick) < .5. Read back the uniform actually sent to WebGL.
  const pick = () => page.locator(".heart-own canvas").evaluate((canvas: HTMLCanvasElement) => canvas.dataset.pick);
  await page.locator(".heart-own").scrollIntoViewIfNeeded();
  await expect.poll(pick).toBe("7");
});
