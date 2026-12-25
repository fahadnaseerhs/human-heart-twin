// After `vite build`: copies the files the app reads into dist/bundles and gzips the heart arrays.
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { bundleFile, bundlesFolder } from "./bundle-files.mjs";

async function names(src) {
  let listed;
  try {
    const index = JSON.parse(await readFile(join(src, "real_heart/index.json"), "utf8"));
    listed = new Set(index.hearts.map((h) => h.id));
  } catch {
    return [];
  }
  const out = [];
  for (const folder of ["real_heart", "exercise", ...listed]) {
    for (const file of await readdir(join(src, folder)).catch(() => [])) {
      const name = `${folder}/${file}`;
      const patient = /patient\d{3}/.exec(name)?.[0];
      if (patient && !listed.has(patient)) continue;
      // The plain rhythm and already packed heart files are not what the app asks for.
      if (name.startsWith("real_heart/") && name.endsWith(".bin.gz")) continue;
      if (await bundleFile(src, name)) out.push(name);
    }
  }
  return out.sort();
}

/** Returns what was written and each file's size in the build. */
export async function pack(src, out) {
  const files = [];
  for (const name of await names(src)) {
    const from = await bundleFile(src, name);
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

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dist = fileURLToPath(new URL("../dist", import.meta.url));
  const src = bundlesFolder();
  const { files } = await pack(src, join(dist, "bundles"));
  if (!files.length) console.warn(`No patient list in ${src}: the build holds the app only.`);
  else {
    const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
    console.log(`Packed ${files.length} files, ${mb(files.reduce((s, f) => s + f.bytes, 0))}, from ${src}`);
    for (const { pid, bytes } of await firstLoads(dist, files)) console.log(`  first load ${pid}: ${mb(bytes)}`);
  }
}
