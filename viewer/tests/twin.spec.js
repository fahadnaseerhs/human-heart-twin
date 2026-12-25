import { test, expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = p => fileURLToPath(new URL("../bundles/" + p, import.meta.url));
const NAMES = { NOR: "Healthy heart", DCM: "Weak, stretched heart", HCM: "Thick heart muscle", MINF: "Old heart attack", ARV: "Right side problem" };
const story = id => JSON.parse(readFileSync(file(`real_heart/${id}.json`), "utf8")).story;
const inHeart = (page, fn, arg) => page.frames().find(f => f.url().includes("real-heart.html")).evaluate(fn, arg);
const opened = (page, id) => expect(page.frameLocator("#heartFrame").locator("#stage")).toHaveAttribute("data-heart", id, { timeout: 60000 });
// Let the simulation run on without waiting for the clock.
const later = (page, seconds) => inHeart(page, s => { for (let i = 0; i < s * 20; i++) realHeart.frame(50); }, seconds);

test.beforeEach(async ({ page }) => {
  test.skip(!existsSync(file("real_heart/patient001-attack.json")), "Hearts are not built on this computer");
  page.on("pageerror", e => { throw e; });
});

test("one page: the patient's own heart, the AI's answer, vital signs and the MRI", async ({ page }) => {
  await page.goto("/?patient=patient001");
  await opened(page, "patient001");
  await expect(page.locator('a[href="real-heart.html"]')).toHaveCount(0);
  await expect(page.locator("#aiAnswer h3")).toHaveText(NAMES.DCM);
  await expect(page.locator("#aiAnswer")).toContainText("67% sure");
  await expect(page.locator("#aiScores")).toContainText("89 of 100");
  await expect(page.locator("#aiScores")).toContainText("no measurable gain");
  await expect(page.locator("#v-press")).toHaveText("120/80");
  await expect(page.locator("#v-bpm")).toHaveText("67");
  await expect(page.locator("#monitor")).toContainText("Simulated");
  await expect(page.locator("#wallMap path")).toHaveCount(16);
  await expect(page.locator("#primaryMetrics")).toContainText("291.8");
  for (const id of ["patient021", "patient041", "patient061", "patient081"]) {
    await page.locator("#patientSelect").selectOption(id);
    await opened(page, id);
    const d = JSON.parse(readFileSync(file(`${id}/bundle.json`), "utf8")).modes.model.diagnosis;
    await expect(page.locator("#aiAnswer h3")).toHaveText(NAMES[d.top_class]);
    expect(await page.locator("#live").innerText()).not.toMatch(/undefined|NaN|null|[A-Z]+_[A-Z]+/);
  }
});

test("exercise speeds the heart up, and the drawn blood follows the numbers", async ({ page }) => {
  await page.goto("/?patient=patient061");
  await opened(page, "patient061");
  const s = story("patient061");
  await page.locator('[data-live="work"]').click();
  await page.locator("#effortLevel").fill("2");
  await later(page, 9);
  await expect(page.locator("#v-bpm")).toHaveText(String(Math.round(s.work[2].bpm)));
  await expect(page.locator("#v-ef")).toHaveText(`${Math.round(s.work[2].ef_pct)}%`);
  const r = await inHeart(page, () => {
    const R = realHeart, b = R.heart.blood; R.setPlaying(false); R.frame(0);
    let time = 0; for (let t = 0; t < 900; t += 1) time += 1 / R.life.pace(t);
    b.seed(0); for (let t = 0; t < 900; t += 5) b.step(t, 5);
    for (const k in b.passed) b.passed[k] = 0;
    for (let t = 0; t < 900; t += 5) b.step(t, 5);
    return { time, out: b.passed.Aorta };
  });
  expect(Math.abs(60000 / r.time - s.work[2].bpm)).toBeLessThan(2);
  expect(Math.abs(r.out / s.work[2].pumped_ml - 1)).toBeLessThan(.05);
});

test("a heart attack weakens this heart, and the AI is asked again", async ({ page }) => {
  await page.goto("/?patient=patient061");
  await opened(page, "patient061");
  const s = story("patient061");
  await page.locator('[data-live="attack"]').click();
  await opened(page, "patient061-attack");
  await later(page, 9);
  await expect(page.locator("#v-ef")).toHaveText(`${Math.round(s.attack.ef_pct)}%`);
  const best = Object.entries(s.attack.ai).sort((a, b) => b[1] - a[1])[0][0];
  await expect(page.locator("#aiAnswer h3")).toHaveText(NAMES[best]);
  await expect(page.locator("#aiAnswer")).toContainText("only a test");
  const r = await inHeart(page, () => {
    const R = realHeart, b = R.heart.blood; R.setPlaying(false); R.frame(0);
    b.seed(0); for (let t = 0; t < 900; t += 5) b.step(t, 5);
    for (const k in b.passed) b.passed[k] = 0;
    for (let t = 0; t < 900; t += 5) b.step(t, 5);
    return { out: b.passed.Aorta, hurt: R.life.hurt, stuck: b.small.filter(d => d.at >= 0 && b.past[d.i]).length };
  });
  expect(Math.abs(r.out / s.attack.pumped_ml - 1)).toBeLessThan(.05);
  expect(r.hurt).toBe(1);
  expect(r.stuck).toBe(0);
});

test("in the worst case blood stops, and rest brings the heart back", async ({ page }) => {
  await page.goto("/?patient=patient001");
  await opened(page, "patient001");
  await page.locator('[data-live="worst"]').click();
  await opened(page, "patient001-attack");
  await later(page, 25);
  await expect(page.locator("#v-bpm")).toHaveText("none");
  await expect(page.locator("#v-flow")).toHaveText("0.0");
  expect(+(await page.locator("#v-press").innerText())).toBeLessThan(20);
  await expect(page.locator("#aiAnswer h3")).toHaveText("No answer");
  await page.locator('[data-live="rest"]').click();
  await opened(page, "patient001");
  await later(page, 9);
  await expect(page.locator("#v-press")).toHaveText("120/80");
  await expect(page.locator("#aiAnswer h3")).toHaveText(NAMES.DCM);
});

test("touching a wall area lights it up on the heart; the wheel opens the heart without scrolling the page", async ({ page }) => {
  await page.setViewportSize({ width: 1380, height: 900 });
  await page.goto("/?patient=patient041");
  await opened(page, "patient041");
  await page.locator('#wallMap path[data-area="7"]').focus();
  await expect(page.locator("#wallText")).toContainText("Area 7 (middle, front)");
  await page.evaluate(() => scrollTo(0, 0));
  const box = await page.locator("#heartFrame").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await expect.poll(() => inHeart(page, () => realHeart.state.open)).toBeGreaterThan(.6);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
