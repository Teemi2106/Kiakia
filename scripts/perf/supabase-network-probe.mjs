import { connect as openTcp } from "node:net";
import { lookup } from "node:dns/promises";
import { connect as openTls } from "node:tls";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDir = path.join(repoRoot, "apps", "web");
const envText = await readFile(path.join(webDir, ".env.local"), "utf8");
for (const line of envText.split(/\r?\n/)) {
  const entry = line.match(/^\s*(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)\s*=\s*(.*)\s*$/);
  if (entry && !process.env[entry[1]]) {
    process.env[entry[1]] = entry[2].replace(/^(?:"([^"]*)"|'([^']*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
  }
}

const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!origin || !publicKey) throw new Error("Supabase public environment is not configured");

const host = new URL(origin).hostname;
const dnsSamples = [];
const tcpSamples = [];
const tlsSamples = [];
const networkErrors = {};

for (let index = 0; index < 5; index += 1) {
  const dnsStarted = performance.now();
  try {
    const address = await lookup(host, { family: 4 });
    dnsSamples.push(round(performance.now() - dnsStarted));

    const tcpStarted = performance.now();
    await connectOnce(openTcp, { host: address.address, port: 443 });
    tcpSamples.push(round(performance.now() - tcpStarted));

    const tlsStarted = performance.now();
    await connectOnce(openTls, { host: address.address, port: 443, servername: host, rejectUnauthorized: true });
    tlsSamples.push(round(performance.now() - tlsStarted));
  } catch (error) {
    const code = typeof error === "object" && error && "code" in error ? String(error.code) : "network_error";
    networkErrors[code] = (networkErrors[code] ?? 0) + 1;
  }
}

const httpSamples = [];
for (let index = 0; index < 10 && networkErrors.EACCES === undefined; index += 1) {
  const started = performance.now();
  try {
    const response = await fetch(`${origin}/rest/v1/vendors?select=id&limit=1`, {
      headers: { apikey: publicKey },
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    const headersAt = performance.now();
    await response.arrayBuffer();
    httpSamples.push({
      status: response.status,
      ttfb_ms: round(headersAt - started),
      total_ms: round(performance.now() - started),
    });
  } catch (error) {
    const code = typeof error === "object" && error && "cause" in error && error.cause && "code" in error.cause
      ? String(error.cause.code)
      : "network_error";
    networkErrors[code] = (networkErrors[code] ?? 0) + 1;
    break;
  }
}

console.log(JSON.stringify({
  target: "configured Supabase public REST endpoint",
  dns_ms: summarize(dnsSamples),
  tcp_connect_ms: summarize(tcpSamples),
  tls_handshake_ms: summarize(tlsSamples),
  rest_samples: httpSamples,
  rest_ttfb_ms: summarize(httpSamples.map((sample) => sample.ttfb_ms)),
  rest_total_ms: summarize(httpSamples.map((sample) => sample.total_ms)),
  network_errors: networkErrors,
}, null, 2));

function connectOnce(connect, options) {
  return new Promise((resolve, reject) => {
    const socket = connect(options, () => {
      socket.end();
      resolve();
    });
    socket.setTimeout(4000, () => socket.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    socket.once("error", reject);
  });
}

function summarize(values) {
  if (values.length === 0) return { count: 0, p50: null, p95: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: sorted[Math.floor((sorted.length - 1) * 0.5)],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

function round(value) {
  return Math.round(value * 10) / 10;
}
