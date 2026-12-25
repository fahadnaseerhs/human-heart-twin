// Serves /bundles to the dev and preview servers, from an allow-list only.
import { createReadStream } from "node:fs";
import { posix, resolve } from "node:path";
import { bundleFile, bundlesFolder } from "./bundle-files.mjs";

const TYPES = { json: "application/json; charset=utf-8", png: "image/png" };

function decode(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

// A file that cannot be opened is not served; the reason belongs in the terminal, not in the browser.
const find = (root, name) =>
  bundleFile(root, name).catch((error) => {
    console.warn(`/bundles/${name}: ${error.message}`);
    return null;
  });

function handler(root) {
  return async (req, res, next) => {
    const path = decode(req.url.split(/[?#]/)[0]);
    const refuse = (code) => res.writeHead(code, { "Content-Type": "text/plain" }).end(code === 404 ? "not found" : "not allowed");
    // The app never asks for these, and the servers behind this one would tidy them into another path.
    if (path === null || path.includes("\\") || path.split("/").includes("..")) return refuse(404);
    if (!/^\/bundles(?:\/|$)/i.test(posix.normalize(path))) return next();
    const file = path.startsWith("/bundles/") ? await find(root, path.slice("/bundles/".length)) : null;
    if (req.method !== "GET" && req.method !== "HEAD") return refuse(405);
    if (!file) return refuse(404);
    // No Content-Encoding for .gz: the app unpacks those itself.
    res.writeHead(200, { "Content-Type": TYPES[file.split(".").pop()] ?? "application/octet-stream", "Cache-Control": "no-store" });
    if (req.method === "HEAD") return res.end();
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  };
}

export function serveBundles() {
  return {
    name: "heart-twin-bundles",
    configureServer(server) {
      server.middlewares.use(handler(bundlesFolder()));
    },
    configurePreviewServer(server) {
      // A preview shows the build, so it reads the files packed into it.
      server.middlewares.use(handler(resolve(server.config.root, server.config.build.outDir, "bundles")));
    },
  };
}
