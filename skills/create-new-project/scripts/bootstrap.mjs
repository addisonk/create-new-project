#!/usr/bin/env node
// Bootstrap a cross-platform monorepo. One command, deterministic.
//
// Usage:
//   node bootstrap.mjs \
//     --name <project-name> \
//     --parent <parent-dir> \
//     --platform both|web|mobile \
//     --preset <shadcn-preset-id>
//
// The agent's job is to ask the user for --name / --platform / --preset / --parent
// and then invoke this script. Everything else is shell + node.

import {
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { execSync, spawnSync } from "node:child_process";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES = resolve(SKILL_DIR, "templates");
const SCRIPTS = resolve(SKILL_DIR, "scripts");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, arg, i, arr) => {
    if (arg.startsWith("--")) {
      const k = arg.slice(2);
      const next = arr[i + 1];
      acc.push([k, next && !next.startsWith("--") ? next : true]);
    }
    return acc;
  }, [])
);

const name = args.name;
const parentRaw = args.parent || resolve(process.env.HOME, "Projects");
const parent = resolve(parentRaw.replace(/^~/, process.env.HOME));
const platform = (args.platform || "both").toLowerCase();
const preset = args.preset || "b0";

if (!name) {
  console.error("--name is required");
  process.exit(1);
}
if (!["both", "web", "mobile"].includes(platform)) {
  console.error(`--platform must be one of: both, web, mobile (got ${platform})`);
  process.exit(1);
}

const project = resolve(parent, name);
if (existsSync(project)) {
  console.error(`target already exists: ${project}`);
  process.exit(1);
}

function run(cmd, opts = {}) {
  console.log(`\n→ ${cmd}`);
  execSync(cmd, { stdio: "inherit", ...opts });
}

function runIn(cwd, cmd) {
  run(cmd, { cwd });
}

function copyRootTemplates() {
  cpSync(join(TEMPLATES, "root"), project, { recursive: true, force: true });
}

// ───────────────────────────────────────────────────────────────────────────
// WEB (includes the monorepo scaffolding for both "web" and "both")
// ───────────────────────────────────────────────────────────────────────────
if (platform === "both" || platform === "web") {
  // 1. shadcn init --monorepo (pipe project name to its interactive prompt).
  //    Its internal `pnpm install` must use shamefully-hoist=true to match the
  //    .npmrc we copy immediately afterward; otherwise the next pnpm op fails
  //    with ERR_PNPM_PUBLIC_HOIST_PATTERN_DIFF. We pass the setting through the
  //    environment because current shadcn refuses to scaffold into a pre-created
  //    destination directory.
  run(
    `echo ${JSON.stringify(name)} | pnpm dlx shadcn@latest init --preset ${preset} --template next --monorepo`,
    {
      cwd: parent,
      env: {
        ...process.env,
        npm_config_shamefully_hoist: "true",
        PNPM_CONFIG_SHAMEFULLY_HOIST: "true",
      },
    }
  );

  // 1b. Copy root templates after shadcn creates the project. Idempotent —
  //     same source, same destination, and includes hidden paths like
  //     .github/workflows.
  copyRootTemplates();

  // 2. Install all shadcn components into packages/ui
  runIn(project, `pnpm dlx shadcn@latest add --all -c packages/ui`);

  // 3. Clone design-system viewer
  runIn(project, `gh repo clone addisonk/create-new-project apps/design-system -- --depth 1`);
  rmSync(join(project, "apps/design-system/.git"), { recursive: true, force: true });

  // 4. Patch design-system (style sync + font sync + sleep 2)
  runIn(project, `node ${JSON.stringify(join(SCRIPTS, "patch-design-system.mjs"))} --root .`);

  // 5. Append the design-system viewer's CSS dependencies to packages/ui
  //    globals.css — the Tailwind color grid needs the `@source inline(...)`
  //    safelist or every bg-* gets purged; the color picker needs the
  //    `.ds-color-picker` overrides or @uiw's Sketch wrapper hijacks padding.
  runIn(project, `node ${JSON.stringify(join(SCRIPTS, "patch-ui-globals.mjs"))} --root .`);
}

// ───────────────────────────────────────────────────────────────────────────
// MOBILE-ONLY branch (standalone, no monorepo)
// ───────────────────────────────────────────────────────────────────────────
if (platform === "mobile") {
  console.error("mobile-only path: not yet orchestrated by bootstrap.mjs. Use platform=both.");
  process.exit(1);
}

// ───────────────────────────────────────────────────────────────────────────
// MOBILE (add to the monorepo for "both")
// ───────────────────────────────────────────────────────────────────────────
if (platform === "both") {
  const appsDir = join(project, "apps");
  const mobile = join(appsDir, "mobile");

  // 1. Scaffold the Expo app (default template, then pin SDK 55)
  runIn(appsDir, `npx create-expo-app@latest mobile --template default`);
  runIn(mobile, `rm -f package-lock.json`);
  runIn(mobile, `npx expo install expo@~55.0.0`);
  runIn(mobile, `npx expo install --fix`);

  // 2. Install NativeWind v5 + Tailwind v4 + CSS deps + connect (hoisting fix)
  runIn(
    mobile,
    `npx expo install tailwindcss@^4 nativewind@5.0.0-preview.3 react-native-css@^3.0.7 @tailwindcss/postcss tailwind-merge clsx class-variance-authority`
  );
  runIn(mobile, `pnpm add connect buffer`);

  // 3. Bulk install ALL reusables components
  runIn(mobile, `yes | npx @react-native-reusables/cli@latest add -a -y -o || true`);

  // 4. Install @expo/ui, lucide-react-native, react-native-svg, expo-dev-client.
  //    expo-dev-client is required for `expo start --dev-client` to work —
  //    without it, running `pnpm dev` before ever running `expo run:ios`
  //    fails with "Unable to determine the default URI scheme for deep
  //    linking into the app".
  runIn(mobile, `npx expo install @expo/ui lucide-react-native react-native-svg expo-dev-client`);
  runIn(mobile, `pnpm add -D serve-sim`);

  // 5. Overlay mobile templates (tw, metro.config, welcome screens, etc.)
  runIn(project, `node ${JSON.stringify(join(SCRIPTS, "install-mobile-templates.mjs"))} --root .`);

  // 6. Preset ios.bundleIdentifier + android.package in app.json so
  //    `expo start --dev-client` doesn't bail before Metro starts. Users can
  //    rename to their real bundle ID later; `expo run:ios` respects whatever
  //    is already in app.json.
  const appJsonPath = join(mobile, "app.json");
  if (existsSync(appJsonPath)) {
    const appJson = JSON.parse(readFileSync(appJsonPath, "utf-8"));
    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    appJson.expo = appJson.expo || {};
    appJson.expo.ios = { ...(appJson.expo.ios || {}), bundleIdentifier: `com.${slug}.dev` };
    appJson.expo.android = { ...(appJson.expo.android || {}), package: `com.${slug}.dev` };
    writeFileSync(appJsonPath, JSON.stringify(appJson, null, 2) + "\n");
    console.log(`set ios.bundleIdentifier + android.package to com.${slug}.dev`);
  }
}

// ───────────────────────────────────────────────────────────────────────────
// SHARED PACKAGE + ROOT CONFIG
// ───────────────────────────────────────────────────────────────────────────

// Root templates are copied again after all generators have run so template
// files remain the final source of truth.
copyRootTemplates();

// packages/shared placeholder (both-only)
if (platform === "both") {
  const shared = join(project, "packages/shared");
  mkdirSync(join(shared, "src"), { recursive: true });
  cpSync(join(TEMPLATES, "shared/package.json"), join(shared, "package.json"));
  cpSync(join(TEMPLATES, "shared/src/index.ts"), join(shared, "src/index.ts"));
}

// Vendor sync-mobile-tokens.mjs into the project's scripts/
if (platform === "both") {
  mkdirSync(join(project, "scripts"), { recursive: true });
  cpSync(
    join(SCRIPTS, "sync-mobile-tokens.mjs"),
    join(project, "scripts/sync-mobile-tokens.mjs")
  );
  cpSync(
    join(SCRIPTS, "dev-mobile-browser.mjs"),
    join(project, "scripts/dev-mobile-browser.mjs")
  );
}

// Patch the root package.json (add scripts + pnpm config + culori devDep).
// culori is declared here rather than via a separate `pnpm add -Dw` because
// running `pnpm add` mid-bootstrap against a partially-installed tree was a
// reliable source of hoisting mismatches.
const includeMobile = platform === "both" ? "--include-mobile" : "";
runIn(project, `node ${JSON.stringify(join(SCRIPTS, "patch-root-package.mjs"))} --root . ${includeMobile}`);

// Full install with overrides — this resolves culori (and every other dep)
// under the shamefully-hoist .npmrc already in place.
runIn(project, `CI=true pnpm install --no-frozen-lockfile`);

// Generate mobile/global.css (both only)
if (platform === "both") {
  runIn(project, `pnpm sync:tokens`);
}

// Make the first commit pass the non-mutating format check. CI never runs this
// write-mode command; it is scaffold-time cleanup only.
runIn(project, `pnpm format:fix`);

// ───────────────────────────────────────────────────────────────────────────
// BUILD THE iOS DEV CLIENT (mobile paths)
// ───────────────────────────────────────────────────────────────────────────
// @expo/ui requires a custom dev client — Expo Go won't do. Running
// `expo run:ios` here compiles the native project, installs it on a booted
// simulator, and leaves it ready for `pnpm dev` to attach Metro to later.
// `--no-bundler` prevents run:ios from starting its own Metro (we don't want
// a persistent foreground process mid-bootstrap; the user's `pnpm dev` will
// start Metro fresh).
if (platform === "both") {
  console.log("\n" + "═".repeat(72));
  console.log("  Building iOS dev client — this takes ~15 min, grab coffee ☕");
  console.log("═".repeat(72));
  try {
    runIn(join(project, "apps/mobile"), `npx expo run:ios --no-bundler`);
  } catch (err) {
    console.warn("\n⚠  iOS dev client build failed. You can retry with:");
    console.warn(`     cd ${project}/apps/mobile && npx expo run:ios`);
    console.warn("   The rest of the scaffold is fine — web + design-system work already.");
  }
}

// ───────────────────────────────────────────────────────────────────────────
// GIT
// ───────────────────────────────────────────────────────────────────────────
if (!existsSync(join(project, ".git"))) {
  runIn(project, `git init -q`);
}
runIn(project, `git add -A`);
try {
  runIn(project, `git commit -q -m "chore: scaffold cross-platform shadcn + expo monorepo"`);
} catch {
  console.log("(nothing to commit)");
}

console.log(`\n✓ scaffold complete: ${project}`);
console.log("\nQuality baseline:");
console.log("  GitHub Actions runs PR quality checks from .github/workflows/quality.yml.");
console.log("  Vercel still owns build/deploy checks; Actions owns lint, format, types, workspace sanity, and tests.");
console.log("  Use pnpm quality for the CI-equivalent local check.");
console.log("  Use pnpm lint:fix or pnpm format:fix only for local cleanup, never in CI.");
