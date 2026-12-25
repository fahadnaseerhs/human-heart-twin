import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pack } from "../../scripts/pack.mjs";

const fixtures = fileURLToPath(new URL("../fixtures/made-up/", import.meta.url));
let tmp: string, src: string, out: string;
const list = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(folder.length + 1).replaceAll("\\", "/"))
    .sort();

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "hearttwin-pack-"));
  src = join(tmp, "src");
  out = join(tmp, "out");
  cpSync(fixtures, src, { recursive: true });
  for (const extra of ["studies/a.json", "physiology/A.json", "real_heart/example.bin", "real_heart/patient101.json", "patient001/frame_00.glb", "atlas.glb"]) {
    mkdirSync(join(src, extra, ".."), { recursive: true });
    writeFileSync(join(src, extra), "made up, not read by the app");
  }
  await pack(src, out);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

it("copies only the files the app reads", () => {
  expect(list(out)).toEqual([
    "exercise/healthy.json",
    "exercise/patient001-rhythm.bin.gz",
    "exercise/patient001-rhythm.json",
    "exercise/patient001.json",
    "real_heart/index.json",
    "real_heart/patient001.bin.gz",
    "real_heart/patient001.json",
    "real_heart/patient002.bin.gz",
    "real_heart/patient002.json",
  ]);
});

it("gzips the heart files without changing them", () => {
  const plain = readFileSync(join(src, "real_heart/patient001.bin"));
  expect(gunzipSync(readFileSync(join(out, "real_heart/patient001.bin.gz")))).toEqual(plain);
});

it("copies nothing when there are no bundles", async () => {
  const empty = join(tmp, "empty-out");
  expect((await pack(join(tmp, "nothing-here"), empty)).files).toEqual([]);
  expect(existsSync(empty)).toBe(false);
});
