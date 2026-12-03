import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseURL = `http://127.0.0.1:${process.env.KIAKIA_FIXTURE_PORT ?? "3212"}`;
const reactProfileBuild = process.env.KIAKIA_FIXTURE_REACT_PROFILE === "1" || process.argv.includes("--react-profile");
const fixtureDistDir = reactProfileBuild
  ? ".next-phase6-profile"
  : process.env.NEXT_DIST_DIR ?? ".next-fixture-performance";
const playwrightArgs = process.argv.slice(2).filter((arg) => arg !== "--react-profile");
const env = {
  ...process.env,
  NEXT_DIST_DIR: fixtureDistDir,
  NEXT_PUBLIC_KIAKIA_REACT_PROFILE: reactProfileBuild ? "1" : "0",
  KIAKIA_FIXTURE_REACT_PROFILE: reactProfileBuild ? "1" : "0",
  NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture-public-key",
  NEXT_PUBLIC_SITE_URL: baseURL,
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role-key",
  MONNIFY_API_KEY: "fixture-api-key",
  MONNIFY_API_SECRET: "fixture-api-secret",
  MONNIFY_CONTRACT_CODE: "fixture-contract-code",
  MONNIFY_BASE_URL: "http://127.0.0.1:58321/api",
  MONNIFY_REDIRECT_BASE_URL: baseURL,
  MESSAGE_UNSUBSCRIBE_SECRET: "fixture-unsubscribe-secret",
  NEXT_PUBLIC_MAPBOX_TOKEN: "pk.fixture-only-dummy-token",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzxkZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
  NEXT_TELEMETRY_DISABLED: "1",
};

const nextCliPath = path.join(webDir, "node_modules", "next", "dist", "bin", "next");
const playwrightCliPath = path.join(webDir, "node_modules", "@playwright", "test", "cli.js");

function run(args) {
  const result = spawnSync(process.execPath, [nextCliPath, ...args], {
    cwd: webDir,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  return result.status ?? 1;
}

function waitForServer(server, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = async () => {
      if (server.exitCode !== null) {
        reject(new Error(`Fixture Next server exited with code ${server.exitCode}`));
        return;
      }
      try {
        const response = await fetch(`${baseURL}/login`);
        if (response.ok) {
          resolve();
          return;
        }
      } catch {
        // The loopback server is still starting.
      }
      if (Date.now() >= deadline) {
        reject(new Error(`Fixture Next server did not become ready at ${baseURL}`));
        return;
      }
      setTimeout(check, 250);
    };
    void check();
  });
}

function runPlaywright(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [playwrightCliPath, "test", "-c", "playwright.fixture.config.ts", ...args], {
      cwd: webDir,
      env: { ...env, KIAKIA_FIXTURE_SERVER_MANAGED: "1" },
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function stopOwnedServer(server) {
  if (server.exitCode !== null) return;
  if (process.platform === "win32") {
    // The PID is the exact `next start` process created above. /T scopes
    // cleanup to its descendants and avoids leaving the server after Playwright.
    try {
      execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {
      // The process may already have stopped between the exit check and kill.
    }
    if (server.exitCode === null) {
      await Promise.race([
        new Promise((resolve) => server.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 5_000)),
      ]);
    }
    server.unref();
    return;
  }

  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    server.kill("SIGTERM");
  }
  await Promise.race([
    new Promise((resolve) => server.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);
  if (server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {
      server.kill("SIGKILL");
    }
  }
}

async function main() {
  if (env.KIAKIA_FIXTURE_SKIP_BUILD === "1") {
    const buildId = path.join(webDir, env.NEXT_DIST_DIR, "BUILD_ID");
    if (!existsSync(buildId)) throw new Error(`Fixture build is missing: ${buildId}`);
  } else {
    const buildStatus = run(["build", ...(reactProfileBuild ? ["--profile"] : [])]);
    if (buildStatus !== 0) return buildStatus;
  }

  const server = spawn(process.execPath, [nextCliPath, "start", "--hostname", "127.0.0.1", "--port", String(process.env.KIAKIA_FIXTURE_PORT ?? "3212")], {
    cwd: webDir,
    env,
    stdio: "inherit",
    windowsHide: true,
    ...(process.platform === "win32" ? {} : { detached: true }),
  });

  try {
    await waitForServer(server);
    return await runPlaywright(playwrightArgs);
  } finally {
    await stopOwnedServer(server);
  }
}

main().then((status) => {
  process.exitCode = status;
}).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
