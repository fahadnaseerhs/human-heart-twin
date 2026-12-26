// The heart renderer on its own test page. The page is served from source, so nothing of it is in the build.
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import type { HeartTest } from "./harness/heart";

const PORT = 5187;
const PATIENTS = ["patient001", "patient021", "patient041", "patient061", "patient081"];
const web = fileURLToPath(new URL("../..", import.meta.url));
test.describe.configure({ timeout: 300_000 }); // the laptop may be busy
let server: ViteDevServer;
let errors: string[];

test.beforeAll(async () => {
  // Naming the page lets Vite prepare its packages before the first visit, not during it.
  server = await createServer({ root: web, logLevel: "error", server: { port: PORT, hmr: false }, optimizeDeps: { entries: ["tests/e2e/harness/heart.html"] } });
  await server.listen();
});
test.afterAll(() => server.close());
test.beforeEach(async ({ page, request }) => {
  const files = await request.get(`http://127.0.0.1:${PORT}/bundles/real_heart/index.json`);
  test.skip(!files.ok(), "no built patient files; set HEARTTWIN_BUNDLES");
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !m.location().url.includes("/bundles/exercise/")) errors.push(m.text()); });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`http://127.0.0.1:${PORT}/tests/e2e/harness/heart.html`);
  await page.waitForFunction(() => window.heartTest?.handle);
});
test.afterEach(() => expect(errors).toEqual([]));

type Row = Parameters<HeartTest["story"]>[1];
const open = (page: Page, id: string, row?: Row) => page.evaluate(async ([id, row]) => {
  const T = window.heartTest;
  await T.open(id, row === "attack" ? "attack" : "rest");
  if (row !== undefined) await T.story(id, row);
}, [id, row] as const);
const state = (page: Page) => page.evaluate(() => window.heartTest.handle!.state);
const zoomTo = async (page: Page, near: number) => {
  for (let i = 0; i < 80 && (await state(page)).near > near + 3; i++) {
    await page.evaluate((z) => { const h = window.heartTest.handle!; if (h.state.near > z + 25) h.zoomBy(0.9); else h.zoomBy(0.97); }, near);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(900);
};
const picture = async (page: Page) => {
  await page.addStyleTag({ content: ".heart-tags { display: none }" });
  return (await page.screenshot()).toString("base64");
};
/** Share of pixels that differ between two pictures, names left out, in the left and right half. */
const compare = (page: Page, a: string, b: string) => page.evaluate(async (both) => {
  const [p, q] = await Promise.all(both.map(async (s) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
    const x = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    x.drawImage(image, 0, 0);
    return x.getImageData(0, 0, image.width, image.height);
  })) as [ImageData, ImageData];
  const half: [number, number] = [0, 0], total = p.data.length / 4;
  for (let i = 0; i < p.data.length; i += 4) {
    const d = [0, 1, 2].reduce((n, k) => n + Math.abs(p.data[i + k]! - q.data[i + k]!), 0);
    if (d > 12) half[(i / 4) % p.width < p.width / 2 ? 0 : 1]++;
  }
  return { left: half[0] / total, right: half[1] / total };
}, [a, b]);
const changed = async (page: Page, wait: () => Promise<unknown>) => {
  const before = await picture(page);
  await wait();
  const { left, right } = await compare(page, before, await picture(page));
  return left + right;
};

/** Once the zoom, the valves and the picture's sharpness have settled, two pictures a second apart are identical. */
const expectStill = (page: Page) =>
  expect.poll(() => changed(page, () => page.waitForTimeout(1000)), { timeout: 40_000 }).toBe(0);

for (const id of PATIENTS) test(`each heart opens and beats at the shown pulse ± 2: ${id}`, async ({ page }) => {
  await open(page, id);
  expect((await state(page)).motion).toBe("still");
  for (const row of [0, 2] as const) {
    const watch = () => page.evaluate(async ([id, row]) => {
      const T = window.heartTest;
      await T.story(id, row);
      const tops: number[] = [], ml: number[] = [], end = performance.now() + 9000;
      let before = 0, last = 0, gap = 0;
      while (performance.now() < end) {
        const now = await new Promise(requestAnimationFrame), s = T.handle!.state;
        if (last) gap = Math.max(gap, now - last);
        ml.push(s.leftMl);
        // One beat is one rise of the squeeze through the middle.
        if (last && before < 0.5 && s.squeeze >= 0.5) tops.push(last + ((now - last) * (0.5 - before)) / (s.squeeze - before));
        before = s.squeeze;
        last = now;
      }
      // Each beat is seen a picture early or late, so the pulse is the best line through all of them.
      const n = tops.length, meanTop = tops.reduce((a, b) => a + b, 0) / n, meanBeat = (n - 1) / 2;
      const beatMs = tops.reduce((a, top, i) => a + (i - meanBeat) * (top - meanTop), 0) / tops.reduce((a, _, i) => a + (i - meanBeat) ** 2, 0);
      const { shape, motion } = T.handle!.state;
      return { pulse: 60000 / beatMs, shown: T.snap.patient!.bpm, full: Math.max(...ml), tight: Math.min(...ml), gap, shape, motion };
    }, [id, row] as const);
    let r = await watch();
    // On a busy computer a whole squeeze can fall between two pictures. That cannot be counted, so watch again.
    for (let i = 0; i < 4 && r.gap > 60000 / r.shown / 4; i++) r = await watch();
    expect(r.gap, "pictures came too slowly to count beats").toBeLessThan(60000 / r.shown / 4);
    expect(r.motion).toBe("beating");
    expect(Math.abs(r.pulse - r.shown)).toBeLessThanOrEqual(2);
    const story = await page.evaluate(async ([id, row]) => (await (await fetch(`/bundles/real_heart/${id}.json`)).json()).story.work[row], [id, row] as const);
    if (r.shape.exact) {
      // The drawn volume is added up from the flow grid's cells, not copied from the numbers.
      expect(Math.abs(r.full - story.full_ml) / story.pumped_ml).toBeLessThan(0.05);
      expect(Math.abs(r.tight - story.left_ml) / story.pumped_ml).toBeLessThan(0.05);
    } else expect(r.shape.note).toMatch(/so the picture stops there/);
    if (row === 0) expect(r.shape.exact).toBe(true);
  }
});

for (const id of PATIENTS) test(`the drawn dots carry the patient's blood: ${id}`, async ({ page }) => {
  await open(page, id, 0);
  await zoomTo(page, 200);
  const r = await page.evaluate(async () => {
    const T = window.heartTest, frame = () => new Promise(requestAnimationFrame);
    T.running = false;
    T.set({ beatPhase: 0 });
    await frame(); await frame(); await frame();
    const before = T.handle!.state.passed, beats = 4;
    for (let i = 1; i <= beats * 60; i++) { T.set({ beatPhase: (i / 60) % 1 }); await frame(); }
    await frame(); await frame();
    const after = T.handle!.state.passed, p = T.snap.patient!;
    return { body: (after.Aorta! - before.Aorta!) / beats, lungs: (after["Lung artery"]! - before["Lung artery"]!) / beats, shown: (p.litresMin * 1000) / p.bpm };
  });
  expect(Math.abs(r.body / r.shown - 1)).toBeLessThan(0.04);
  const right = await page.evaluate(async (id) => (await (await fetch(`/bundles/real_heart/${id}.json`)).json()).card.measured.rv_sv_ml, id);
  expect(Math.abs(r.lungs / right - 1)).toBeLessThan(0.04);
});

test("nothing moves unless the session moves", async ({ page }) => {
  await open(page, "patient001"); // no patient numbers: still
  await zoomTo(page, 100); // deep, where the signal and blood would show
  await expectStill(page);
  await page.evaluate(() => window.heartTest.story("patient001", 0));
  expect(await changed(page, () => page.waitForTimeout(400))).toBeGreaterThan(0.01);
  await page.evaluate(() => { window.heartTest.running = false; });
  await expectStill(page);
});

test("worst case stops the pumping motion", async ({ page }) => {
  await open(page, "patient001", "attack");
  expect(await changed(page, () => page.waitForTimeout(300))).toBeGreaterThan(0.005);
  await page.evaluate(() => window.heartTest.set({ mode: "worst", stage: "chaos" }));
  await page.waitForTimeout(1500);
  const s = await state(page);
  expect([s.motion, s.squeeze, s.rhythm, s.rhythmFrame, s.shape.exact]).toEqual(["stopped", 0, "none", null, false]);
  await expectStill(page); // no rhythm file: no pattern at all
  await zoomTo(page, 100);
  await expectStill(page);
});

test("a rhythm lights the muscle where the file says, outside and on the cut face", async ({ page }) => {
  await open(page, "patient001", "attack");
  // Only cells with x > 0 are active, and only in even frames.
  await page.evaluate(() => {
    window.heartTest.madeUpRhythm((x, _y, _z, frame) => x > 0 && frame % 2 === 0);
    window.heartTest.set({ mode: "worst", stage: "chaos" });
  });
  await page.waitForTimeout(800);
  expect((await state(page)).rhythm).toBe("simulated");
  for (const near of [400, 200]) {
    await zoomTo(page, near);
    // Step the session by hand, then photograph a frame with the pattern and one without it.
    await page.evaluate(() => { window.heartTest.running = false; });
    const at = async (even: boolean) => {
      for (let i = 0; i < 12 && ((await state(page)).rhythmFrame! % 2 === 0) !== even; i++) {
        await page.evaluate(() => window.heartTest.set({ t: window.heartTest.snap.t + 0.1 }));
        await page.waitForTimeout(100);
      }
      return picture(page);
    };
    const sides = await compare(page, await at(true), await at(false));
    await page.evaluate(() => { window.heartTest.running = true; });

    expect(sides.right).toBeGreaterThan(0.01); // +x is on the right when the heart is seen from its front
    expect(sides.left).toBeLessThan(sides.right * 0.35);
  }
  // Leaving the worst case puts the pattern out.
  await page.evaluate(() => { window.heartTest.set({ mode: "attack", stage: "starved" }); });
  await page.waitForTimeout(200);
  expect((await state(page)).rhythmFrame).toBeNull();
});

/** Two pictures: enough for a new snapshot to be read and drawn. */
const drawn = (page: Page) => page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); });
const set = async (page: Page, s: Parameters<HeartTest["set"]>[0]) => { await page.evaluate((s) => window.heartTest.set(s), s); await drawn(page); };
/** Frames 0 to 2 are the onset, 3 to 5 repeat; each lasts 0.1 s. */
const madeUp = (page: Page) => page.evaluate(() => window.heartTest.madeUpRhythm(() => true));

test("the rhythm follows the session's own time, not the moment this view was opened", async ({ page }) => {
  await page.evaluate(() => { window.heartTest.running = false; });
  await set(page, { mode: "worst", stage: "chaos", t: 30 });
  await page.evaluate(() => window.heartTest.open("patient001", "attack")); // the file only: the session stays in its chaos
  await madeUp(page);
  await set(page, { mode: "worst", stage: "chaos", t: 30.02 });
  expect((await state(page)).rhythmFrame).toBeGreaterThanOrEqual(3); // the onset is long past

  // Seen from its start, it plays from its start, also when the drawing was paused while the session began again.
  await set(page, { stage: "starved", t: 0.9 });
  await set(page, { stage: "chaos", t: 1 });
  expect((await state(page)).rhythmFrame).toBe(0);
  await page.evaluate(() => window.heartTest.handle!.setVisible(false));
  await set(page, { stage: "starved", t: 0.1 });
  await set(page, { stage: "starved", t: 2.9 });
  await set(page, { stage: "chaos", t: 3 });
  await page.evaluate(() => window.heartTest.handle!.setVisible(true));
  await drawn(page);
  expect((await state(page)).rhythmFrame).toBe(0);

  // Another patient does not inherit this one's chaos.
  await page.evaluate(() => window.heartTest.open("patient021", "attack"));
  await madeUp(page);
  await drawn(page);
  const s = await state(page);
  expect([s.motion, s.squeeze]).toEqual(["stopped", 0]);
  expect(s.rhythmFrame).toBeGreaterThanOrEqual(3);
});

test("a patient without an exercise simulation is still until the worst case stops the heart", async ({ page }) => {
  await open(page, "patient001", "attack");
  await madeUp(page);
  await set(page, { patient: null, mode: "worst", stage: "starved" });
  let s = await state(page);
  expect([s.motion, s.squeeze, s.rhythmFrame]).toEqual(["still", 0, null]);
  await set(page, { stage: "chaos" });
  s = await state(page);
  expect([s.motion, s.squeeze, s.shape.exact]).toEqual(["stopped", 0, false]);
  expect(s.rhythmFrame).not.toBeNull();
  await expect.poll(async () => (await state(page)).rhythmFrame).toBeGreaterThanOrEqual(3);
});

test("less motion: the heart is still until the reader asks for the beat", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "patient001", 0);
  await drawn(page);
  let s = await state(page);
  expect([s.motion, s.heldStill, s.squeeze]).toEqual(["still", true, 0]);
  await expectStill(page);
  await page.evaluate(() => window.heartTest.handle!.allowMotion(true));
  await drawn(page);
  s = await state(page);
  expect([s.motion, s.heldStill]).toEqual(["beating", false]);
  expect(await changed(page, () => page.waitForTimeout(300))).toBeGreaterThan(0.005);
  await page.evaluate(() => window.heartTest.handle!.allowMotion(false));
  await drawn(page);
  expect((await state(page)).motion).toBe("still");
  // In the worst case the pattern is a single still picture.
  await madeUp(page);
  await set(page, { mode: "worst", stage: "chaos" });
  await page.waitForTimeout(500);
  s = await state(page);
  expect([s.motion, s.heldStill, s.rhythmFrame]).toEqual(["stopped", true, 0]);
});

test("a heart file with a missing part is reported, and the next heart still opens", async ({ page }) => {
  await open(page, "patient001", 0);
  for (const [part, least] of [["heart_s", 1], ["dot_p", 10]] as const) {
    await page.evaluate(() => window.heartTest.close());
    const gone = await page.evaluate((part) => window.heartTest.openBroken("patient021", part), part);
    expect(gone).toBeGreaterThanOrEqual(least); // what had been made was given back
    await expect(page.getByRole("alert")).toHaveText("This patient's heart file is damaged, so the heart cannot be shown.");
    expect(errors.join()).toContain(part);
    errors = [];
    expect((await state(page)).heart).toBeNull();
  }
  // A heart already on screen goes too, instead of standing in for the damaged one.
  await page.evaluate(() => window.heartTest.open("patient001"));
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.evaluate(() => window.heartTest.openBroken("patient021", "heart_s"));
  await drawn(page);
  const s = await state(page);
  expect([s.heart, s.sources.length, s.memory.geometries, await page.locator(".heart-tag").count()]).toEqual([null, 0, 0, 0]);
  expect(errors.join()).toContain("heart_s");
  errors = [];
  await page.evaluate(() => window.heartTest.open("patient021"));
  expect((await state(page)).heart).toBe("patient021");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the patient's computed rhythm plays when it has been built", async ({ page }) => {
  await open(page, "patient001", "attack");
  test.skip(!(await page.evaluate(() => window.heartTest.rhythm("patient001"))), "no rhythm file for patient 001 yet");
  await page.evaluate(() => window.heartTest.set({ mode: "worst", stage: "chaos" }));
  await page.waitForTimeout(1500);
  const s = await state(page);
  expect([s.rhythm, s.motion, s.squeeze]).toEqual(["simulated", "stopped", 0]);
  expect(await changed(page, () => page.waitForTimeout(400))).toBeGreaterThan(0.01);
});

test("zoom goes from outside, through the wall, to the signal, and out of the heart", async ({ page }) => {
  await open(page, "patient001", 0);
  const tags = () => page.locator(".heart-tag").evaluateAll((a) => a.filter((e) => (e as HTMLElement).style.visibility === "visible").map((e) => e.textContent));
  expect((await state(page)).open).toBe(0);
  expect(await tags()).toContain("Aorta: out to the body");
  expect((await state(page)).sources[0]!.text).toMatch(/This patient's MRI.*within \d\.\d mm/);
  await zoomTo(page, 200);
  let s = await state(page);
  expect([s.open > 0.9, s.deep]).toEqual([true, 0]);
  expect(await tags()).toContain("Left ventricle");
  await page.locator(".heart-view").focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("+");
  await expect.poll(async () => (await state(page)).deep).toBeGreaterThan(0.9);
  await page.keyboard.press("0");
  await page.waitForTimeout(300);
  s = await state(page);
  expect([Math.round(s.near), await page.evaluate(() => window.heartTest.zoomedOut)]).toEqual([400, 0]);
  await zoomTo(page, 200);
  await page.evaluate(() => window.heartTest.handle!.goHome());
  await drawn(page);
  s = await state(page);
  expect([Math.round(s.near), s.open]).toEqual([400, 0]);
  await page.keyboard.press("-");
  expect(await page.evaluate(() => window.heartTest.zoomedOut)).toBe(1);
});

test("a picked wall area lights up", async ({ page }) => {
  await open(page, "patient001");
  expect(await changed(page, async () => { await page.evaluate(() => window.heartTest.pick(7)); await page.waitForTimeout(200); })).toBeGreaterThan(0.001);
});

test("opening and closing 20 patients does not grow GPU geometries or textures", async ({ page }) => {
  await open(page, "patient001", 0);
  await zoomTo(page, 200); // everything has been drawn once: cut face, valves, blood
  await page.evaluate(() => window.heartTest.madeUpRhythm(() => true));
  const seen = await page.evaluate(async (ids) => {
    const T = window.heartTest, out: string[] = [];
    for (let i = 0; i < 20; i++) {
      await T.open(ids[i % 5]!, i % 2 ? "attack" : "rest");
      T.handle!.zoomBy(0.5);
      for (let k = 0; k < 40; k++) await new Promise(requestAnimationFrame);
      if (T.handle!.state.open < 0.5) throw Error("not cut open");
      out.push(JSON.stringify(T.handle!.state.memory));
    }
    return out;
  }, PATIENTS);

  expect(new Set(seen.slice(1)).size).toBe(1);
  // Closing the view gives everything back; opening it again starts from the same place.
  const again = await page.evaluate(async () => {
    const T = window.heartTest, out = [];
    for (let i = 0; i < 20; i++) {
      T.close();
      if (document.querySelector("canvas")) throw Error("a canvas was left behind");
      await T.open("patient041");
      out.push(JSON.stringify(T.handle!.state.memory));
    }
    return out;
  });
  expect(new Set(again).size).toBe(1);
});
