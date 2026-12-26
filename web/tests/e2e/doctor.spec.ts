// The doctor drawer against the real built bundles, on its own dev-only page (tests/e2e/doctor/).
import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { bundlesFolder } from "../../scripts/bundle-files.mjs";
import { ASSUMPTIONS } from "../../src/sim/assumptions";
import { percent } from "../../src/ui/doctor/words";

const web = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = join(web, "tests/fixtures/made-up");
const bundles = bundlesFolder();
const PATIENTS = ["patient001", "patient021", "patient041", "patient061", "patient081"];
const OLD_PAGE = "http://127.0.0.1:5173/**";
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test.skip(!existsSync(join(bundles, "patient001/bundle.json")), "no built bundles; set HEARTTWIN_BUNDLES");

let server: ViteDevServer;
let base: string;
test.beforeAll(async () => {
  server = await createServer({ root: web, configFile: join(web, "vite.config.ts"), server: { port: 5314, strictPort: false } });
  await server.listen();
  base = server.resolvedUrls!.local[0]!;
});
test.afterAll(async () => {
  await server?.close();
});

let errors: string[];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(OLD_PAGE, (route) => route.abort());
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page, id = "patient001") {
  await page.goto(`${base}tests/e2e/doctor/index.html?patient=${id}`);
  await page.getByRole("button", { name: "For doctors" }).click();
  const drawer = page.getByRole("dialog", { name: /For doctors/ });
  await expect(drawer.getByTestId("ai-answer")).toBeVisible();
  return drawer;
}

test("AI answer and chances equal bundle.json for all five patients", async ({ page }) => {
  for (const id of PATIENTS) {
    const bundle = json(join(bundles, id, "bundle.json"));
    const d = bundle.modes.model.diagnosis;
    const drawer = await open(page, id);
    const answer = drawer.getByTestId("ai-answer");
    await expect(answer).toHaveAttribute("data-top", d.top_class);
    for (const [group, p] of Object.entries(d.probabilities as Record<string, number>)) {
      const row = drawer.locator(`[data-chance="${group}"]`);
      await expect(row.locator("meter")).toHaveJSProperty("value", p);
      await expect(row.getByTestId("percent")).toHaveText(percent(p));
    }
    await expect(drawer.getByTestId("low-confidence")).toContainText(d.low_confidence ? "Raised" : "Not raised");
    await expect(drawer.getByTestId("unseen")).toContainText(`part ${bundle.patient.holdout_fold} `);
    await expect(drawer.getByTestId("unseen")).toContainText("had not seen this patient");
    await expect(drawer.getByTestId("doctors")).toHaveAttribute("data-group", bundle.patient.true_group);
    for (const flag of bundle.temporal.qc_flags as string[])
      await expect(drawer.getByTestId("weak-points")).toContainText(flag.startsWith("ED_SHIFT") ? "fullest moment" : "jumps between");
    await expect(drawer.getByText("disagrees with the result file")).toHaveCount(0);
  }
});

// The store correctly refuses worst case on a real patient with no exercise table.
async function provideTestTable(page: Page) {
  const table = json(join(fixtures, "exercise/patient001.json"));
  await page.route("**/bundles/exercise/patient001.json", (route) => route.fulfill({ json: table }));
}

test("in a heart attack the drawer shows the what-if answer, and none in the worst case", async ({ page }) => {
  await provideTestTable(page);
  const heart = json(join(bundles, "real_heart/patient001.json"));
  await page.goto(`${base}tests/e2e/doctor/index.html`);
  await page.getByRole("button", { name: "attack", exact: true }).click();
  await page.getByRole("button", { name: "For doctors" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("If this attack happened, our AI would say")).toBeVisible();
  for (const [group, p] of Object.entries(heart.story.attack.ai as Record<string, number>))
    await expect(drawer.locator(`[data-chance="${group}"] meter`)).toHaveJSProperty("value", p);
  await page.getByRole("button", { name: "worst", exact: true }).click();
  await expect(page.getByRole("button", { name: "worst", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(drawer.getByTestId("ai-answer")).toContainText("No answer");
});

test("touching wall area 7 lights area 7 on the heart", async ({ page }) => {
  const card = json(join(bundles, "real_heart/patient001.json")).card;
  const area = card.wall.find((w: { id: number }) => w.id === 7);
  const drawer = await open(page);
  await drawer.getByRole("button", { name: /^Area 7 / }).click();
  await expect(page.getByTestId("picks")).toHaveText(/(^| )7$/);
  await expect(drawer.getByTestId("wall-text")).toContainText(`${area.mm.toFixed(1)} mm thick`);
  // By keyboard, with the mouse still resting over the map: the focused area must stay lit.
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("picks")).toHaveText(/(^| )8$/);
  for (let area = 9; area <= 13; area++) await page.keyboard.press("Tab");
  await expect(page.getByTestId("picks")).toHaveText(/(^| )13$/);
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("picks")).toHaveText(/(^| )0$/);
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
  const drawer = await open(page);
  const scan = drawer.getByTestId("scan");
  await expect(scan).toHaveAttribute("data-frame", /\d+/);
  const first = await scan.getAttribute("data-frame");
  await expect.poll(() => scan.getAttribute("data-frame")).not.toBe(first);
  await expect.poll(() => coloured(page)).toBeGreaterThan(200);
  await drawer.getByRole("checkbox", { name: "Show the AI outline" }).uncheck();
  await expect.poll(() => coloured(page)).toBe(0);
  await drawer.getByRole("button", { name: "Pause" }).click();
  const still = await scan.getAttribute("data-frame");
  await page.waitForTimeout(400);
  expect(await scan.getAttribute("data-frame")).toBe(still);
});

test("Method lists engine, fit error, healthy model error, and every assumed value", async ({ page }) => {
  // The exercise table and healthy model are not built yet, so made-up ones stand in for this test.
  const table = json(join(fixtures, "exercise/patient001.json"));
  const signal = (error: number) => ({
    people: 40,
    mean_abs_error: error,
    averaged_curve_error: 9.5,
    beats_averaged_curve: error < 9,
    by_group: { female: { people: 6, mean_abs_error: 8.1 }, "over 45": { people: "under 10", mean_abs_error: null } },
  });
  const healthy = {
    ...json(join(fixtures, "exercise/healthy-response.json")),
    model: "made-up equation",
    meaning: { rise_s: "Made-up note: the rise time is assumed." },
    errors: { validation: { bpm: signal(7.25), breaths_min: signal(9.75) }, test: { bpm: signal(8.5), breaths_min: signal(9.25) } },
  };
  await page.route("**/bundles/exercise/patient001.json", (route) => route.fulfill({ json: table }));
  await page.route("**/bundles/exercise/healthy.json", (route) => route.fulfill({ json: healthy }));
  const drawer = await open(page);
  const method = drawer.getByTestId("method");
  await expect(method).toContainText(table.engine);
  await expect(method).toContainText(`${table.fit.full_error_pct}%`);
  await expect(method).toContainText(`${table.fit.ef_error_points} points`);
  const errorsTable = method.getByTestId("healthy-errors");
  for (const text of ["7.25", "9.75", "8.5", "9.25", "9.5"]) await expect(errorsTable).toContainText(text);
  await expect(method).toContainText("made-up equation");
  await expect(method).toContainText(healthy.meaning.rise_s);
  await expect(method).toContainText("6 of 40");
  await expect(method).toContainText("Breathing, on unseen people: no better than");
  await expect(method.getByTestId("peak-compare")).toContainText("published");
  await expect(method.locator("[data-assumption]")).toHaveCount(ASSUMPTIONS.length);
  for (const a of ASSUMPTIONS) await expect(method).toContainText(a.text);
  await expect(method).toContainText("120/80");
  for (const part of ["Upper chambers", "valves", "Arteries", "wires"]) await expect(method).toContainText(part);
  for (const who of ["ACDC", "Rodero", "Riebel", "ImageCAS-X", "Mongin", "OpenCRS", "Non-commercial"])
    await expect(method).toContainText(who);
  // This harness has no body. join.spec.ts also checks the credit on the real body and its removal on zoom.
  await expect(method).not.toContainText("Quaternius");
});

test("without an exercise table it says so, and never shows a dead link to the old page", async ({ page }) => {
  await page.route("**/bundles/exercise/**", (route) => route.fulfill({ status: 404, body: "" }));
  const drawer = await open(page);
  await expect(drawer.getByTestId("method")).toContainText("Exercise simulation not available for this patient");
  await expect(drawer.getByTestId("method")).toContainText("Healthy comparison not available");
  await expect(drawer.getByRole("link", { name: "Advanced tools" })).toHaveCount(0);
  await expect(drawer.getByTestId("advanced")).toContainText("node viewer/serve.mjs");
});

test("with the built healthy.json: its errors and notes as written, and no patient exercise value", async ({ page }) => {
  const file = join(bundles, "exercise/healthy.json");
  test.skip(!existsSync(file) || existsSync(join(bundles, "exercise/patient001.json")), "needs healthy.json and no exercise table");
  const healthy = json(file);
  const drawer = await open(page);
  const method = drawer.getByTestId("method");
  await expect(method).toContainText("Exercise simulation not available for this patient");
  await expect(method).toContainText("No exercise value is shown for this patient");
  await expect(method.getByTestId("peak-compare")).toHaveCount(0);
  await expect(method).toContainText(healthy.meaning.rise_s);
  await expect(method).toContainText("The healthy line's rise time is assumed, not measured.");
  const errorsTable = method.getByTestId("healthy-errors");
  for (const signal of ["bpm", "breaths_min"] as const) {
    await expect(errorsTable).toContainText(String(healthy.errors.validation[signal].mean_abs_error));
    const name = signal === "bpm" ? "Pulse" : "Breathing";
    const verdict = healthy.errors.validation[signal].beats_averaged_curve ? "clearly better than" : "no better than";
    await expect(method).toContainText(`${name}, on the people used to choose the model: ${verdict}`);
  }
  if (!healthy.errors.test) await expect(errorsTable).toContainText("not run yet");
});

test("links to the old page when it answers", async ({ page }) => {
  await page.route(OLD_PAGE, (route) => route.fulfill({ body: "old page", contentType: "text/html" }));
  const drawer = await open(page);
  await expect(drawer.getByRole("link", { name: "Advanced tools" })).toHaveAttribute("href", "http://127.0.0.1:5173/");
});

test("keyboard: focus moves in, Escape closes, focus returns", async ({ page }) => {
  await page.goto(`${base}tests/e2e/doctor/index.html`);
  const opener = page.getByRole("button", { name: "For doctors" });
  await expect(opener).toBeEnabled();
  await opener.focus();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(opener).toBeFocused();
});

const SIZES = [["1280", 1280, 720], ["375", 375, 812]] as const;
const RESEARCH_LINE = "Research use only. Not for diagnosis or exercise advice.";

for (const [name, width, height] of SIZES)
  test(`the research-use line stays on screen at ${width}px in every mode, top and bottom`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await provideTestTable(page);
    const drawer = await open(page);
    const line = drawer.getByText(RESEARCH_LINE);
    await expect(line).toHaveCount(1);
    for (const mode of ["rest", "attack", "worst"]) {
      const control = page.getByRole("button", { name: mode, exact: true });
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", "true");
      for (const end of [0, 1]) {
        await drawer.locator(".dd-body").evaluate((el, to) => el.scrollTo(0, to * el.scrollHeight), end);
        await expect(line, `${name} ${mode} ${end ? "bottom" : "top"}`).toBeInViewport({ ratio: 1 });
      }
    }
  });

for (const [name, width, height] of SIZES)
  test(`fits ${width}px, readable`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const drawer = await open(page);
    await expect(drawer.getByTestId("scan")).toHaveAttribute("data-frame", /\d+/);
    // Nothing sticks out sideways.
    expect(await drawer.locator(".dd-body").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // Every piece of text has at least 4.5:1 against black.
    const faint = await drawer.evaluate((root) => {
      const bad: string[] = [];
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!own || el.closest("svg")) continue;
        const rgb = getComputedStyle(el).color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
        const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        if ((0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05) / 0.05 < 4.5) bad.push(el.textContent!.slice(0, 40));
      }
      return bad;
    });
    expect(faint).toEqual([]);
    const shots = process.env.HT_SHOTS;
    if (shots) await page.screenshot({ path: join(shots, `doctor-${name}.png`) });
  });
