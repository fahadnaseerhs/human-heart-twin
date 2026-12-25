import { test,expect } from "@playwright/test";
import { existsSync } from "node:fs";

test("cohort MRI labels require reveal, clear on switch, and reject changed bytes",async({page})=>{
  test.skip(!existsSync("bundles/revision/B.json"),"No local exercise cohort");
  const labels=[];
  page.on("request",r=>{if(/revision\/[AB]\//.test(r.url())) labels.push(r.url());});
  const by=id=>page.locator("#"+id);
  await page.goto("/#effort");
  await expect(by("patientSubtitle")).not.toContainText("Loading");
  await by("study").selectOption("cohort-A");
  await expect(by("reveal")).toBeEnabled();
  await expect(by("origin")).toHaveText("Predicted");
  await by("beatId").selectOption("vol08");
  await expect(by("scanName")).toContainText("vol08");
  expect(labels).toEqual([]);
  await by("reveal").click();
  await expect(by("paired").locator("section")).toHaveCount(4);
  await expect(by("baseline")).toHaveValue("original-0d");
  await expect(page.locator(".flowChecks")).toContainText("Valve correction");
  expect(labels).toHaveLength(1);
  await by("endpoint").selectOption("sv");
  await expect(by("individuals")).toContainText("mL/beat");
  await page.setViewportSize({width:390,height:844});
  await by("study").selectOption("cohort-B");
  await expect(by("paired")).toHaveCount(0);
  await by("reveal").click();
  await by("baseline").selectOption("stage-mean");
  await expect(by("individuals").locator("tbody tr")).toHaveCount(6);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.route("**/revision/A/*.json",r=>r.fulfill({json:{}}));
  await by("study").selectOption("cohort-A");
  await by("reveal").click();
  await expect(by("reason")).toContainText("mismatched");
  await expect(by("individuals")).toHaveCount(0);
  await by("study").selectOption("");
  await expect(by("reveal")).toBeDisabled();
});

test("empty, loading and error states", async ({page})=>{
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/bundles/index.json",r=>r.fulfill({json:{patients:[]}}));
  await page.goto("/#heart");
  await expect(page.locator("#patientSubtitle")).toContainText("No patient bundles");
  await page.route("**/bundles/index.json",r=>r.fulfill({json:{patients:[{pid:"patient001",bundle_url:"missing.json"}]}}));
  let resolve;
  const wait=new Promise(r=>{resolve=r;});
  await page.route("**/missing.json",async r=>{await wait;await r.fulfill({status:404});});
  await page.reload();
  await expect(page.locator("#patientSubtitle")).toContainText("Loading");
  resolve();
  await expect(page.locator("#patientSubtitle")).toContainText("unavailable");
  await expect(page.locator("#values")).toBeEmpty();
  expect(errors).toEqual([]);
});

test("deidentified local M8 case and synchronized views",async({page},testInfo)=>{
  test.skip(!existsSync("bundles/patient001/research/case.json"),"Prepare local development cases first");
  const errors=[];
  page.on("pageerror",e=>{errors.push(e.message);console.log(e.message)});
  page.on("console",msg=>{if(msg.type()==="error")console.log(msg.text().slice(0,130))});
  const by=id=>page.locator("#"+id);
  await page.setViewportSize({width:1380,height:880});
  await page.goto("/?patient=patient001#heart");
  if(existsSync("bundles/real_heart/patient001.json")){
    await expect(by("sceneStatus")).toBeHidden({timeout:60000});
    await expect(by("atlasBody").locator("canvas")).toHaveCount(3);
    await expect(by("frameSlider")).toBeHidden();
    await expect(by("cine")).toBeVisible();
    const snapshot=()=>by("cine").evaluate(c=>c.toDataURL());
    const start=await snapshot();
    await expect.poll(snapshot).not.toEqual(start);
  }
  await page.locator("#inspection>summary").click();
  await expect(by("slice")).toBeVisible();
  await by("region").selectOption("7");
  await expect(by("regionInfo")).toContainText("points");
  await page.locator('[data-phase="es"]').click();
  await expect(by("sliceLabel")).toContainText("frame 11");
  await expect(by("regionInfo")).toContainText("points");
  await expect(by("slice")).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("deidentified-heart.png")});
  for(const view of ["rest","work","attack"]){
    await page.locator('[data-live="'+view+'"]').click();
    await expect(by("frameReadout")).toContainText("t=11");
    await expect(by("anatomy")).toBeVisible();
    await expect(by("measure")).toBeVisible();
    if(view==="work"){
      await page.locator("#referencePanel>summary").click();
      await expect(by("flowData").getByRole("button")).toBeDisabled();
      if(existsSync("bundles/reference-flow.json")){
        await by("section").selectOption("out");
        await expect(by("flowValue")).toContainText("mL/cycle");
      }
    }
    await expect(by("reveal")).toBeDisabled();
    await page.setViewportSize({width:390,height:850});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({path:testInfo.outputPath("deidentified-"+view+"-mobile.png"),fullPage:true});
  }
  await expect(by("frameSlider")).toBeHidden();
  if(existsSync("bundles/patient021/research/case.json")){
    await by("patientSelect").selectOption("patient021");
    await expect(by("context")).toContainText("patient021");
    await expect(by("region")).toHaveValue("");
    await expect(by("values")).not.toContainText("291.8");
  }
  await page.setViewportSize({width:1380,height:880});
  await page.locator('a[href="#creator"]').click();
  await by("modeExpertBtn").click();
  await expect(by("mriNote")).toContainText("expert");
  await expect(by("diagnosisBody")).not.toBeEmpty();
  await expect(by("vtSvg")).not.toBeEmpty();
  expect(errors).toEqual([]);
});

test("a verified forecast stays hidden until reveal and clears on exit",async({page},testInfo)=>{
  const entries=await (await page.request.get("/studies.json")).json();
  const item=entries.find(x=>x.verified);
  test.skip(!item,"No independent verified study");
  const labels=[];
  page.on("request",r=>{if(/verification\.json|target\.json/.test(r.url())) labels.push(r.url());});
  await page.goto("/#effort");
  await expect(page.locator("#patientSubtitle")).not.toContainText("Loading");
  await page.locator("#study").selectOption(item.id);
  await expect(page.locator("#reveal")).toBeEnabled();
  await expect(page.locator("#stage")).toBeHidden();
  expect(labels).toEqual([]);
  await page.locator("#reveal").click();
  await expect(page.locator("#reason")).toContainText("revealed");
  expect(labels).toHaveLength(1);
  await page.screenshot({path:testInfo.outputPath("deidentified-forecast.png"),fullPage:true});
  await page.locator("#study").selectOption("");
  await expect(page.locator("#reveal")).toBeDisabled();
  await expect(page.locator("#resultRows")).toHaveCount(0);
});
