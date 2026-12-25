import { test, expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = p => fileURLToPath(new URL("../bundles/" + p, import.meta.url));
const has = id => existsSync(file(`real_heart/${id}.json`));
const opened = (page, id) => expect(page.locator("#stage")).toHaveAttribute("data-heart", id, { timeout: 60000 });
// Zoom like a person would, then let the picture settle.
const zoomTo = (page, near) => page.evaluate(z => {
  const R = realHeart;
  for (let n = 0; n < 60 && R.state.near > z + 3; n++) { R.zoomBy(.9); R.frame(60); R.frame(60); }
  for (let i = 0; i < 25; i++) R.frame(60);
  return R.state;
}, near);
// Share of pixels that match a colour rule, read straight from the drawn picture.
const share = (page, rule) => page.evaluate(src => {
  const R = realHeart, gl = R.ren.getContext(), ok = eval(src);
  R.frame(0);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, p = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p);
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (ok(p[i], p[i + 1], p[i + 2])) n++;
  return n / (w * h);
}, rule);
const visibleTags = page => page.locator("#stage .tag").evaluateAll(a => a.filter(e => e.style.visibility === "visible").map(e => e.textContent));

test.beforeEach(async ({ page }) => {
  test.skip(!has("patient001") || !has("example"), "Hearts are not built on this computer");
  page.on("pageerror", e => { throw e; });
});

test("zoom alone takes you from the outside, through the wall and blood, to the signal", async ({ page }) => {
  const errors = [];
  page.on("console", m => { if (m.type() === "error" && !/favicon/.test(m.text() + m.location().url)) errors.push(m.text()); });
  await page.goto("/real-heart.html?heart=patient001");
  await opened(page, "patient001");
  await expect(page.locator("button")).toHaveCount(4); // pause, two zoom, back: no view switches
  await page.evaluate(() => { realHeart.setPlaying(false); realHeart.t = 60; });

  expect((await zoomTo(page, 400)).open).toBe(0);
  expect(await visibleTags(page)).toContain("Aorta: out to the body");
  expect(await share(page, "(r,g,b)=>r>60&&r>g*1.4")).toBeGreaterThan(.12);

  const inside = await zoomTo(page, 200);
  expect(inside.open).toBeGreaterThan(.9);
  expect(inside.deep).toBe(0);
  expect(await visibleTags(page)).toContain("Left ventricle");
  const blood = await page.evaluate(() => Object.values(realHeart.heart.blood.count()).reduce((a, b) => a + b, 0));
  expect(blood).toBeGreaterThan(400);
  expect(await page.evaluate(() => realHeart.heart.wires.visible)).toBe(false);

  const deep = await zoomTo(page, 100);
  expect(deep.deep).toBeGreaterThan(.9);
  await page.evaluate(() => { realHeart.t = 200; });
  const lit = await share(page, "(r,g,b)=>r>200&&g>185&&b>110&&b<215&&r-b>25");
  expect(lit).toBeGreaterThan(.004);
  await page.evaluate(() => { realHeart.t = 700; });
  expect(await share(page, "(r,g,b)=>r>200&&g>185&&b>110&&b<215&&r-b>25")).toBeLessThan(lit / 3);
  // The side panel and the controls stay put however close you are.
  await page.evaluate(() => { document.querySelector("aside").scrollTop = 9999; });
  await expect(page.locator("#home")).toBeInViewport({ ratio: 1 });
  const panel = await page.locator("aside").boundingBox(), stage = await page.locator("#stage").boundingBox();
  expect(Math.round(stage.x + stage.width)).toBe(Math.round(panel.x));
  expect(panel.width).toBe(330);
  expect(errors).toEqual([]);
});

test("the example heart's narrow artery turns clear up close and stays uncut", async ({ page }) => {
  await page.goto("/real-heart.html?heart=example");
  await opened(page, "example");
  const state = await page.evaluate(() => {
    const R = realHeart, tag = R.heart.tags.find(t => t.el.textContent === "Narrow spot"), box = document.getElementById("stage").getBoundingClientRect();
    R.setPlaying(false);
    for (let i = 0; i < 5; i++) R.frame(30);
    const m = tag.el.getBoundingClientRect(), x = m.x + m.width / 2 - box.x, y = m.y + m.height / 2 - box.y + 18;
    const shown = tag.el.style.visibility;
    for (let n = 0; n < 60 && R.state.near > 90; n++) { R.zoomBy(.9, x, y); R.frame(60); R.frame(60); }
    for (let i = 0; i < 20; i++) R.frame(60);
    return { shown, ...R.state };
  });
  expect(state.shown).toBe("visible");
  expect(state.focus).toBe("artery");
  expect(state.open).toBe(0);
  expect(state.clear).toBeGreaterThan(.9);
  await expect(page.locator("#card")).toContainText("no machine-learning result");
});

for (const id of ["example", "patient001", "patient021", "patient041", "patient061", "patient081"]) test(`each beat, the dots carry the calculated blood: ${id}`, async ({ page }) => {
  test.skip(!has(id), "This heart is not built");
  await page.goto("/real-heart.html?heart=" + id);
  await opened(page, id);
  await zoomTo(page, 200);
  const r = await page.evaluate(() => {
    const b = realHeart.heart.blood, total = () => Object.values(b.count()).reduce((a, c) => a + c, 0);
    b.fresh = false; b.advance(0, .001, true);
    const start = total(), out = {};
    let t = 0;
    for (let beat = 0; beat < 2; beat++) { for (const k in b.passed) b.passed[k] = 0; for (let i = 0; i < 180; i++, t += 5) b.step(t % 900, 5); }
    for (const p of b.pipes) out[p.name] = b.passed[p.name];
    const held = b.balance(t % 900);
    return { parts: [1, 2, 3, 4, 5].map(k => held(k)).map(([have, want]) => have / want), start, end: total(), out, debt: Math.max(...b.debt.map(Math.abs)) * b.share, m: realHeart.heart.info.card?.measured ?? { lv_sv_ml: 64.44, rv_sv_ml: 64.44 } };
  });
  expect(Math.abs(r.out.Aorta / r.m.lv_sv_ml - 1)).toBeLessThan(.03);
  expect(Math.abs(r.out["Lung artery"] / r.m.rv_sv_ml - 1)).toBeLessThan(.03);
  expect(Math.abs(r.end / r.start - 1)).toBeLessThan(.05);
  expect(r.debt).toBeLessThan(1);
  for (const x of r.parts) expect(Math.abs(x - 1)).toBeLessThan(.1);
});

test("every patient's card repeats the saved result, warnings included", async ({ page }) => {
  await page.goto("/real-heart.html?heart=patient001");
  await opened(page, "patient001");
  const names = { NOR: "Healthy heart", DCM: "Weak, stretched heart", HCM: "Thick heart muscle", MINF: "Old heart attack", ARV: "Right side problem" };
  for (const id of await page.locator("input[name=heart]").evaluateAll(a => a.map(e => e.value).filter(v => v !== "example"))) {
    await page.locator(`input[value=${id}]`).check();
    await opened(page, id);
    const m = JSON.parse(readFileSync(file(`${id}/bundle.json`), "utf8")).modes.model, card = page.locator("#card");
    await expect(card.locator("h2")).toHaveText(names[m.diagnosis.top_class]);
    await expect(card).toContainText(`${Math.round(m.clinical_report.lv_edv_ml)} mL`);
    await expect(card).toContainText(`${Math.round(m.clinical_report.lv_ef_pct)}%`);
    await expect(card).toContainText("not a medical diagnosis");
    const text = await card.innerText();
    expect(text).not.toMatch(/undefined|NaN|null|[A-Z]+_[A-Z]+/);
    const gap = Math.abs(m.clinical_report.lv_sv_ml - m.clinical_report.rv_sv_ml) > .15 * Math.max(m.clinical_report.lv_sv_ml, m.clinical_report.rv_sv_ml);
    expect(/must match over time/.test(text)).toBe(gap);
  }
});

test("quick switching keeps the last choice, and a missing file is explained", async ({ page }) => {
  await page.goto("/real-heart.html?heart=patient001");
  await opened(page, "patient001");
  await page.route("**/real_heart/example.bin", async r => { await new Promise(f => setTimeout(f, 2500)); await r.continue(); });
  await page.locator("input[value=example]").check();
  await page.locator("input[value=patient001]").check();
  await page.waitForTimeout(3500);
  await opened(page, "patient001");
  await expect(page.locator("#card h2")).toHaveText("Weak, stretched heart");
  await page.unroute("**/real_heart/example.bin");
  await page.route("**/real_heart/example.bin", r => r.fulfill({ status: 404 }));
  await page.locator("input[value=example]").check();
  await expect(page.locator("#message")).toContainText("example.bin is missing");
  await expect(page.locator("#card")).toBeHidden();
});

test("keyboard works and a phone-sized window does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/real-heart.html?heart=patient001");
  await opened(page, "patient001");
  await page.locator("#stage").focus();
  const before = await page.evaluate(() => realHeart.state.near);
  for (let i = 0; i < 6; i++) await page.keyboard.press("+");
  await expect.poll(() => page.evaluate(() => realHeart.state.near)).toBeLessThan(before - 80);
  await page.keyboard.press("0");
  await expect.poll(() => page.evaluate(() => realHeart.state.near)).toBeGreaterThan(before - 2);
  const label = await page.locator("#play").innerText();
  await page.keyboard.press("Space");
  await expect(page.locator("#play")).not.toHaveText(label);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.locator("#real summary").click();
  await expect(page.locator("#real")).toContainText("Zenodo 4590294");
});
