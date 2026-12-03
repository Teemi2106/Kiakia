#!/usr/bin/env node

const url = process.env.KIAKIA_PERF_URL ?? "http://localhost:3100/home";
const count = Number(process.env.KIAKIA_PERF_COUNT ?? 20);

if (!Number.isInteger(count) || count < 1) {
  throw new Error("KIAKIA_PERF_COUNT must be a positive integer");
}

const samples = [];
for (let index = 0; index < count; index += 1) {
  const startedAt = performance.now();
  const response = await fetch(url, { cache: "no-store" });
  const headersAt = performance.now();
  const body = await response.arrayBuffer();
  const finishedAt = performance.now();
  samples.push({
    status: response.status,
    ttfb_ms: round(headersAt - startedAt),
    total_ms: round(finishedAt - startedAt),
    bytes: body.byteLength,
    content_type: response.headers.get("content-type")?.split(";")[0] ?? "unknown",
    server_timing: response.headers.get("server-timing"),
  });
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}

function round(value) {
  return Math.round(value * 10) / 10;
}

const summarize = (key) => ({
  p50: percentile(samples.map((sample) => sample[key]), 0.5),
  p95: percentile(samples.map((sample) => sample[key]), 0.95),
});

console.log(JSON.stringify({
  url: new URL(url).origin + new URL(url).pathname,
  count,
  status_codes: [...new Set(samples.map((sample) => sample.status))],
  first_sample: samples[0],
  ttfb_ms: summarize("ttfb_ms"),
  total_ms: summarize("total_ms"),
  response_bytes: summarize("bytes"),
  samples,
}, null, 2));
