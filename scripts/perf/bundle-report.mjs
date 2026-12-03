import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDir = path.join(repoRoot, "apps", "web");
const distDir = process.env.NEXT_DIST_DIR ?? ".next";
const statsPath = path.join(webDir, distDir, "diagnostics", "route-bundle-stats.json");
const stats = JSON.parse(await readFile(statsPath, "utf8"));
const routesToReport = new Set(["/home", "/vendors/[slug]", "/checkout", "/dashboard", "/fleet", "/admin", "/login"]);
const reports = [];

for (const route of stats.filter((entry) => routesToReport.has(entry.route))) {
  const chunks = [];
  for (const chunkPath of route.firstLoadChunkPaths) {
    const absolutePath = path.resolve(webDir, chunkPath);
    try {
      const [source, info] = await Promise.all([readFile(absolutePath), stat(absolutePath)]);
      chunks.push({
        path: chunkPath.replace(/^\.next[\\/]/, ""),
        raw_bytes: info.size,
        gzip_bytes: gzipSync(source).byteLength,
        brotli_bytes: brotliCompressSync(source).byteLength,
      });
    } catch {
      // Ignore a chunk removed by a concurrent build; its absence is visible in the totals.
    }
  }
  reports.push({
    route: route.route,
    raw_js_bytes: chunks.reduce((sum, chunk) => sum + chunk.raw_bytes, 0),
    gzip_js_bytes: chunks.reduce((sum, chunk) => sum + chunk.gzip_bytes, 0),
    brotli_js_bytes: chunks.reduce((sum, chunk) => sum + chunk.brotli_bytes, 0),
    chunk_count: chunks.length,
    largest_chunks: chunks.sort((a, b) => b.raw_bytes - a.raw_bytes).slice(0, 5),
  });
}

console.log(JSON.stringify(reports, null, 2));
