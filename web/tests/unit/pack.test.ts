import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pack, run } from "../../scripts/pack.mjs";

const fixtures = fileURLToPath(new URL("../fixtures/made-up/", import.meta.url));
let tmp: string, src: string, out: string;
const list = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(folder.length + 1).replaceAll("\\", "/"))
    .sort();

const put = (root: string, path: string, data: string | Uint8Array) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), data);
};
/** A fresh copy of the fixtures that no longer says it is made up, so that the command line accepts it. */
const bundles = (name: string) => {
  const folder = join(tmp, name);
  cpSync(fixtures, folder, { recursive: true });
  for (const pid of ["patient001", "patient002"]) {
    const file = join(folder, "real_heart", `${pid}.json`);
    writeFileSync(file, readFileSync(file, "utf8").replaceAll('"made-up"', '"stand-in"'));
  }
  return folder;
};
/** A stand-in for what `vite build` leaves behind. */
const built = (name: string) => {
  const dist = join(tmp, name);
  put(dist, "index.html", "<p></p>");
  put(dist, "assets/app.js", "");
  return dist;
};

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "hearttwin-pack-"));
  src = join(tmp, "src");
  out = join(tmp, "out");
  cpSync(fixtures, src, { recursive: true });
  for (const extra of ["studies/a.json", "physiology/A.json", "real_heart/example.bin", "patient001/frame_00.glb", "atlas.glb"]) {
    put(src, extra, "made up, not read by the app");
  }
  // A held-out test patient that is listed and has every file a patient can have.
  put(src, "real_heart/index.json", JSON.stringify({ hearts: [{ id: "patient001" }, { id: "patient002" }, { id: "patient101" }] }));
  for (const file of ["real_heart/patient101.json", "real_heart/patient101.bin", "patient101/bundle.json", "exercise/patient101.json"]) {
    put(src, file, "{}");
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

it("copies nothing of a held-out test patient, even when the list names it", () => {
  expect(list(out).filter((f) => f.includes("patient101"))).toEqual([]);
});

it("the command line packs good files", async () => {
  const dist = built("dist-good");
  await run(bundles("good"), dist);
  expect(list(join(dist, "bundles"))).toContain("real_heart/patient001.bin.gz");
});

it("the command line refuses the made-up fixtures", async () => {
  const dist = built("dist-fixtures");
  await expect(run(fixtures, dist)).rejects.toThrow("web/tests");
  expect(existsSync(join(dist, "bundles"))).toBe(false);
});

it("the command line refuses made-up results wherever they have been copied", async () => {
  const dist = built("dist-copied");
  await expect(run(src, dist)).rejects.toThrow("made up");
  expect(existsSync(join(dist, "bundles"))).toBe(false);
});

const cut = (folder: string, path: string) => {
  const data = readFileSync(join(folder, path));
  writeFileSync(join(folder, path), data.subarray(0, data.length >> 1));
};
const png = Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex");

it.each([
  ["a half-written patient list", "real_heart/index.json", (f: string) => cut(f, "real_heart/index.json")],
  ["a half-written heart description", "real_heart/patient001.json", (f: string) => cut(f, "real_heart/patient001.json")],
  ["a half-written heart array file", "real_heart/patient001.bin", (f: string) => cut(f, "real_heart/patient001.bin")],
  ["a half-written exercise table", "exercise/patient001.json", (f: string) => cut(f, "exercise/patient001.json")],
  ["half-written rhythm frames", "patient001-rhythm.bin.gz", (f: string) => cut(f, "exercise/patient001-rhythm.bin.gz")],
  ["a half-written picture", "patient001/cine.png", (f: string) => put(f, "patient001/cine.png", png.subarray(0, 12))],
  ["a folder where a file should be", "exercise/healthy.json", (f: string) => {
    rmSync(join(f, "exercise/healthy.json"));
    mkdirSync(join(f, "exercise/healthy.json"));
  }],
  ["a patient list that cannot be read", "index.json", (f: string) => {
    rmSync(join(f, "real_heart/index.json"));
    mkdirSync(join(f, "real_heart/index.json"));
  }],
  ["a linked patient folder", "patient001/bundle.json", (f: string) => {
    put(f, "elsewhere/bundle.json", "{}");
    symlinkSync(join(f, "elsewhere"), join(f, "patient001"), "junction");
  }],
])("fails the build on %s", async (what, named, spoil) => {
  const folder = bundles(what.replaceAll(" ", "-"));
  spoil(folder);
  await expect(run(folder, built(`dist-${what.replaceAll(" ", "-")}`))).rejects.toThrow(named);
});

it("accepts a whole picture", async () => {
  const folder = bundles("with-picture");
  put(folder, "patient001/cine.png", png);
  await run(folder, built("dist-with-picture"));
});

it("fails the build when a first visit would read 12 MB or more", async () => {
  const folder = bundles("heavy");
  writeFileSync(join(folder, "real_heart/patient001.bin"), randomBytes(12_000_000));
  await expect(run(folder, built("dist-heavy"))).rejects.toThrow(/patient001.*12 MB/);
});
