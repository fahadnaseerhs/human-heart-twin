// After `vite build`: copies the files the app reads into dist/bundles and gzips the heart arrays.
// A file that is missing is left out. A file that is there but unreadable, linked or half-written fails the build.
import { copyFile, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { bundleFile, bundlesFolder, isAllowed } from "./bundle-files.mjs";

const TESTS = fileURLToPath(new URL("../tests", import.meta.url));
/** A first visit to a patient must read less than this. */
const FIRST_LOAD_LIMIT = 12e6;
const SIZES = { "<f4": 4, "<i2": 2, i1: 1, u1: 1, "<u4": 4 };
const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

/** The result of `read`, or `otherwise` when the file is not there. Every other failure names the file. */
async function present(name, read, otherwise) {
  try {
    return await read();
  } catch (error) {
    if (error.code === "ENOENT") return otherwise;
    throw new Error(`${name}: ${error.message}`, { cause: error });
  }
}

function parse(name, data) {
  try {
    return JSON.parse(data.toString("utf8"));
  } catch (error) {
    throw new Error(`${name} is damaged or only partly written: ${error.message}`, { cause: error });
  }
}

const readJson = (src, name) => present(name, async () => parse(name, await readFile(join(src, name))), null);

/** The names to pack: allowed files of the patients in the list. */
async function names(src) {
  const index = await readJson(src, "real_heart/index.json");
  if (!index) return [];
  if (!Array.isArray(index.hearts)) throw new Error("real_heart/index.json holds no list of hearts");
  const listed = new Set(index.hearts.map((h) => h.id).filter((id) => /^patient\d{3}$/.test(id)));
  const out = [];
  for (const folder of ["real_heart", "exercise", ...listed]) {
    for (const file of await present(folder, () => readdir(join(src, folder)), [])) {
      const name = `${folder}/${file}`;
      const patient = /patient\d{3}/.exec(name)?.[0];
      if (!isAllowed(name) || (patient && !listed.has(patient))) continue;
      // Already packed heart arrays are not what gets packed.
      if (name.startsWith("real_heart/") && name.endsWith(".bin.gz")) continue;
      out.push(name);
    }
  }
  return out.sort();
}

/** Throws unless the file is a real file that is whole. */
async function check(src, name) {
  const file = await present(name, () => bundleFile(src, name), null);
  if (!file) throw new Error(`${name} is a link or not a file`);
  const data = await present(name, () => readFile(file), null);
  const broken = () => new Error(`${name} is damaged or only partly written`);
  if (name.endsWith(".json")) parse(name, data);
  else if (name.endsWith(".png")) {
    if (!data.subarray(-PNG_END.length).equals(PNG_END)) throw broken();
  } else if (name.endsWith(".bin")) {
    const info = await readJson(src, name.replace(/bin$/, "json"));
    for (const [offset, count, type] of Object.values(info?.meta ?? {})) {
      if (!(offset + count * SIZES[type] <= data.length)) throw broken();
    }
  } else if (name.endsWith("-rhythm.bin.gz")) {
    let frames;
    try {
      frames = gunzipSync(data);
    } catch {
      throw broken();
    }
    const info = await readJson(src, name.replace(/bin\.gz$/, "json"));
    if (info && frames.length !== info.frames * info.dim?.[0] * info.dim?.[1] * info.dim?.[2]) throw broken();
  }
}

/** Returns what was written and each file's size in the build. Nothing is written unless every file passes. */
export async function pack(src, out) {
  const wanted = await names(src);
  for (const name of wanted) await check(src, name);
  const files = [];
  for (const name of wanted) {
    const from = join(src, name);
    const gzip = name.endsWith(".bin");
    const to = join(out, gzip ? `${name}.gz` : name);
    await mkdir(dirname(to), { recursive: true });
    if (gzip) {
      const data = gzipSync(await readFile(from), { level: 6 });
      await writeFile(to, data);
      files.push({ name: `${name}.gz`, bytes: data.length });
    } else {
      await copyFile(from, to);
      files.push({ name, bytes: (await readFile(to)).length });
    }
  }
  return { files };
}

/** Made-up numbers must never reach a build that could be shown. */
async function refuseMadeUp(src) {
  const real = await present(src, () => realpath(src), resolve(src));
  const inside = relative(TESTS, real);
  if (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) {
    throw new Error(`${src} is inside web/tests; test fixtures are not packed`);
  }
  for (const name of await names(src)) {
    if (!/^real_heart\/[^/]+\.json$/.test(name)) continue;
    if ((await readJson(src, name))?.card?.source === "made-up") {
      throw new Error(`the card in ${name} is made up (source "made-up"); it is not packed`);
    }
  }
}

/** Bytes a first visit reads for one patient: the app itself, then that patient at rest. */
async function firstLoads(dist, files) {
  const size = new Map(files.map((f) => [f.name, f.bytes]));
  let app = (await readFile(join(dist, "index.html"))).length;
  for (const file of await readdir(join(dist, "assets"))) {
    // Fonts for other alphabets are only fetched if the page shows them.
    if (!file.endsWith(".woff2") || file.startsWith("inter-latin-wght")) app += (await readFile(join(dist, "assets", file))).length;
  }
  const patients = [...size.keys()].map((n) => /^real_heart\/(patient\d{3})\.json$/.exec(n)?.[1]).filter(Boolean);
  return patients.map((pid) => {
    const read = ["real_heart/index.json", "exercise/healthy.json", `real_heart/${pid}.json`, `real_heart/${pid}.bin.gz`,
      `exercise/${pid}.json`, `exercise/${pid}-rhythm.json`];
    return { pid, bytes: read.reduce((sum, n) => sum + (size.get(n) ?? 0), app) };
  });
}

/** What `npm run build` does after Vite. Throws, with a sentence, when the build must not be used. */
export async function run(src, dist) {
  await refuseMadeUp(src);
  const { files } = await pack(src, join(dist, "bundles"));
  if (!files.length) return console.warn(`No patient list in ${src}: the build holds the app only.`);
  console.log(`Packed ${files.length} files, ${mb(files.reduce((s, f) => s + f.bytes, 0))}, from ${src}`);
  const loads = await firstLoads(dist, files);
  for (const { pid, bytes } of loads) console.log(`  first load ${pid}: ${mb(bytes)}`);
  const heavy = loads.filter((l) => l.bytes >= FIRST_LOAD_LIMIT);
  if (heavy.length) {
    throw new Error(`a first visit to ${heavy.map((l) => `${l.pid} (${mb(l.bytes)})`).join(", ")} reaches the 12 MB limit`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await run(bundlesFolder(), fileURLToPath(new URL("../dist", import.meta.url)));
  } catch (error) {
    console.error(`Packing failed: ${error.message}`);
    process.exitCode = 1;
  }
}
