#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const previewUrl = "http://localhost:8081/.sim";
const rawArgs = process.argv.slice(2);

const options = {
  mobileOnly: rawArgs.includes("--mobile-only"),
  device: readOption("--device"),
};

function readOption(name) {
  const index = rawArgs.indexOf(name);
  return index === -1 ? undefined : rawArgs[index + 1];
}

function run(command, args, { allowFailure = false, quiet = false } = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: quiet ? "pipe" : "inherit",
    shell: false,
  });

  if (result.error) {
    if (allowFailure) return result;
    throw result.error;
  }

  if (result.status !== 0 && !allowFailure) {
    throw new Error(`${command} ${args.join(" ")} exited with ${result.status}`);
  }

  return result;
}

function output(command, args) {
  const result = run(command, args, { quiet: true, allowFailure: true });
  if (result.status !== 0) return undefined;
  return result.stdout;
}

function readBundleId() {
  const appJson = JSON.parse(readFileSync(join(repoRoot, "apps/mobile/app.json"), "utf8"));
  const bundleId = appJson.expo?.ios?.bundleIdentifier;
  if (!bundleId) {
    throw new Error("apps/mobile/app.json is missing expo.ios.bundleIdentifier.");
  }
  return bundleId;
}

function deviceRows(jsonText) {
  const parsed = JSON.parse(jsonText);
  const rows = [];

  for (const [runtime, devices] of Object.entries(parsed.devices ?? {})) {
    for (const device of devices) {
      if (device.isAvailable === false) continue;
      rows.push({ ...device, runtime });
    }
  }

  return rows;
}

function findDevice() {
  const booted = deviceRows(output("xcrun", ["simctl", "list", "devices", "booted", "--json"]) ?? "{}");
  const available = deviceRows(output("xcrun", ["simctl", "list", "devices", "available", "--json"]) ?? "{}");
  const candidates = [...booted, ...available].filter((device) => /iphone/i.test(device.name));

  if (options.device) {
    const selected = candidates.find(
      (device) => device.udid === options.device || device.name.toLowerCase() === options.device.toLowerCase()
    );
    if (!selected) throw new Error(`No available iPhone simulator matched "${options.device}".`);
    return selected;
  }

  const bootedIphone = booted.find((device) => /iphone/i.test(device.name));
  if (bootedIphone) return bootedIphone;

  const preferredNames = ["iPhone 16 Pro", "iPhone 17 Pro", "iPhone 16", "iPhone 17"];
  for (const name of preferredNames) {
    const match = candidates.find((device) => device.name === name);
    if (match) return match;
  }

  const fallback = candidates[0];
  if (!fallback) throw new Error("No available iPhone simulator found.");
  return fallback;
}

function ensureBooted(device) {
  if (device.state === "Booted") return;

  console.log(`[dev-mobile-browser] Booting ${device.name} (${device.runtime})...`);
  run("xcrun", ["simctl", "boot", device.udid], { allowFailure: true });
  run("xcrun", ["simctl", "bootstatus", device.udid, "-b"]);
}

function ensureDevClient(device, bundleId) {
  const result = run("xcrun", ["simctl", "get_app_container", device.udid, bundleId, "app"], {
    allowFailure: true,
    quiet: true,
  });

  if (result.status === 0) return;

  console.log(`[dev-mobile-browser] Expo dev client is not installed on ${device.name}; building it once...`);
  run("pnpm", ["--filter", "mobile", "exec", "expo", "run:ios", "--no-bundler"]);
}

async function waitForHttp(url, devProcess) {
  const startedAt = Date.now();
  const timeoutMs = 120_000;

  while (Date.now() - startedAt < timeoutMs) {
    if (devProcess.exitCode !== null) {
      throw new Error("The dev stack exited before Metro became ready.");
    }

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {}

    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  throw new Error(`Timed out waiting for ${url}.`);
}

async function startServeSim(device) {
  const response = await fetch(`${previewUrl}/grid/api/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ udid: device.udid }),
    signal: AbortSignal.timeout(180_000),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`serve-sim start failed: ${body}`);
  }
}

function launchApp(device, bundleId) {
  run("xcrun", ["simctl", "launch", device.udid, bundleId], { allowFailure: true, quiet: true });
}

const bundleId = readBundleId();
const device = findDevice();
ensureBooted(device);
ensureDevClient(device, bundleId);

const devCommand = options.mobileOnly ? ["dev:mobile:sim"] : ["dev"];
const dev = spawn("pnpm", devCommand, {
  cwd: repoRoot,
  stdio: "inherit",
  shell: false,
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  dev.kill("SIGINT");
  run("pnpm", ["--filter", "mobile", "exec", "serve-sim", "--kill", device.udid], {
    allowFailure: true,
    quiet: true,
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => {
  if (!shuttingDown) return;
  run("pnpm", ["--filter", "mobile", "exec", "serve-sim", "--kill", device.udid], {
    allowFailure: true,
    quiet: true,
  });
});

try {
  await waitForHttp(previewUrl, dev);
  await startServeSim(device);
  launchApp(device, bundleId);

  console.log("");
  console.log("[dev-mobile-browser] Mobile app is running for local simulator preview.");
  console.log(`[dev-mobile-browser] Open this in Codex Browser: ${previewUrl}`);
  console.log("[dev-mobile-browser] Keep this command running. Press Ctrl-C to stop the dev stack and serve-sim.");
  console.log("");
} catch (error) {
  shutdown();
  console.error(`[dev-mobile-browser] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

dev.on("exit", (code, signal) => {
  if (!shuttingDown && code !== 0) {
    console.error(`[dev-mobile-browser] dev stack exited with ${signal ?? code}.`);
  }
  process.exit(code ?? (signal ? 1 : 0));
});
