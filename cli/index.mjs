#!/usr/bin/env node
// designsystem: sets up and keeps Sarvagna products on the locked shadcn Create settings.
//   init [code] [--theme <name>] [--chart <name>] [--yes] [--force]
//   sync [--yes] [--force]
//   check
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as p from "@clack/prompts";
import { encodePreset, decodePreset, isPresetCode } from "shadcn/preset";
import {
  SetupError, detectProject, gitIsDirty, runShadcn, installedStyle,
  fixFonts, setupDarkMode, pinPackages, copyLogos, readRecord, writeRecord, weakAsText,
} from "./setup.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const preset = JSON.parse(readFileSync(join(root, "preset.json"), "utf8"));
const VERSION = `v${pkg.version}`;
const PINNED = { shadcn: preset.shadcn, geist: pkg.productDependencies.geist, "next-themes": pkg.productDependencies["next-themes"] };
const label = (name) => name[0].toUpperCase() + name.slice(1);
const createUrl = (code) => `https://ui.shadcn.com/create?preset=${code}`;

// ---------- arguments ----------

const [command, ...rest] = process.argv.slice(2);
const flags = { yes: false, force: false };
const positional = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === "--yes" || a === "-y") flags.yes = true;
  else if (a === "--force") flags.force = true;
  else if (a === "--theme") flags.theme = rest[++i];
  else if (a === "--chart") flags.chart = rest[++i];
  else if (a.startsWith("--")) fail(`Unknown option ${a}.`);
  else positional.push(a);
}

function fail(message) {
  p.log.error(message);
  process.exit(1);
}

// ---------- the locked settings ----------

function codeFor(theme, chartColor) {
  return encodePreset({ ...preset.locked, theme, chartColor });
}

// Refuse to run if shadcn's encoder no longer gives the codes the Create page gives.
function selfCheck() {
  if (pkg.dependencies.shadcn !== preset.shadcn)
    throw new SetupError(`preset.json says shadcn ${preset.shadcn} but package.json installs ${pkg.dependencies.shadcn}. Fix the design system repo before using it.`);
  for (const [key, want] of Object.entries(preset.check)) {
    if (key.startsWith("$")) continue;
    const [theme, chart] = key.split("/");
    if (codeFor(theme, chart) !== want)
      throw new SetupError(`shadcn's preset codes changed (${key} should be ${want}). This design system version can't be trusted with shadcn ${preset.shadcn}; nothing was changed.`);
  }
}

// A code pasted from the Create page is fine only if just Theme and Chart Color differ.
function fromCode(code) {
  if (!isPresetCode(code)) throw new SetupError(`"${code}" isn't a shadcn preset code.`);
  const decoded = decodePreset(code);
  const changed = Object.entries(preset.locked).filter(([k, v]) => decoded[k] !== v).map(([k]) => k);
  if (changed.length)
    throw new SetupError(`That code changes locked Sarvagna settings: ${changed.join(", ")}. In Create, start from ${createUrl(codeFor("neutral", "neutral"))} and change only Theme and Chart Color.`);
  return { theme: decoded.theme, chartColor: decoded.chartColor };
}

function validChoice(kind, value) {
  if (!preset.choices[kind].includes(value))
    throw new SetupError(`"${value}" isn't one of Create's ${kind === "theme" ? "themes" : "chart colours"}: ${preset.choices[kind].join(", ")}.`);
  return value;
}

async function choose(kind, message, initial) {
  if (!process.stdin.isTTY) throw new SetupError(`No terminal to ask in. Pass --theme and --chart, e.g. --theme lime --chart neutral.`);
  const value = await p.select({
    message,
    initialValue: initial,
    maxItems: 10,
    options: preset.choices[kind].map((v) => ({ value: v, label: label(v) })),
  });
  if (p.isCancel(value)) {
    p.cancel("Nothing was changed.");
    process.exit(0);
  }
  return value;
}

// ---------- the shared pipeline for init and sync ----------

async function apply(project, { theme, chartColor }, { previous }) {
  const code = codeFor(theme, chartColor);
  const wantedStyle = `${preset.componentLibrary}-${preset.locked.style}`;
  const style = installedStyle(project);
  const lockedChanged = previous?.preset && Object.entries(preset.locked).some(([k, v]) => decodePreset(previous.preset)[k] !== v);

  p.note(
    [
      `Style       ${label(preset.locked.style)} · ${label(preset.locked.baseColor)} · Geist · Lucide`,
      `Theme       ${label(theme)}`,
      `Chart       ${label(chartColor)}`,
      `Preset      ${code}`,
      `Preview     ${createUrl(code)}`,
    ].join("\n"),
    "Sarvagna design system " + VERSION,
  );

  let mode;
  if (!project.hasShadcn) mode = "init";
  else if (style !== wantedStyle || lockedChanged) mode = "full";
  else mode = "theme";

  if (mode === "full")
    p.log.warn("The locked settings changed since this app was set up (style, font, icons, radius or menus). shadcn will rewrite the components in components/ui to match. Review the diff before committing.");

  if (!flags.yes) {
    if (!process.stdin.isTTY) throw new SetupError("No terminal to confirm in. Pass --yes.");
    const ok = await p.confirm({ message: "Apply?" });
    if (p.isCancel(ok) || !ok) {
      p.cancel("Nothing was changed.");
      process.exit(0);
    }
  }

  p.log.step(mode === "init" ? "Setting up shadcn with the Sarvagna preset…" : mode === "full" ? "Re-applying the full preset…" : "Applying the theme…");
  if (mode === "init") runShadcn(project.cwd, ["init", "--preset", code, "--base", preset.componentLibrary, "--yes", "--no-monorepo"]);
  else if (mode === "full") runShadcn(project.cwd, ["apply", "--preset", code, "--yes"]);
  // Always finish with a theme apply: it moves a few variables in globals.css, so doing it here
  // means a later `sync` with nothing new leaves the file untouched.
  runShadcn(project.cwd, ["apply", "--preset", code, "--only", "theme", "--yes"]);
  project = detectProject(project.cwd);

  p.log.step("Pinning shadcn, Geist and next-themes to exact versions…");
  pinPackages(project, PINNED);

  const notes = [...fixFonts(project), ...setupDarkMode(project)];
  const logos = copyLogos(project, join(root, "brand", "logo"));
  writeRecord(project.cwd, {
    $comment: "Written by the Sarvagna design system. Change the theme with `init`, update with `sync`; don't edit by hand.",
    designsystem: VERSION,
    theme,
    chartColor,
    preset: code,
  });

  p.log.success(`globals.css themed · Geist loaded locally · dark mode follows the system · ${logos} Sarvagna logo files in public/sarvagna/ · sarvagna.json saved`);
  for (const n of notes) p.log.warn(n);
  for (const w of weakAsText(project))
    p.log.warn(`${label(theme)} is hard to read as text in ${w.mode} mode (${w.ratio}:1). Use it for buttons and fills there, not for text or links.`);
}

// ---------- commands ----------

async function init() {
  p.intro(`designsystem init · ${VERSION}`);
  selfCheck();
  const project = detectProject(process.cwd());
  if (gitIsDirty(project.cwd) && !flags.force) throw new SetupError("You have uncommitted changes. Commit them first so this command's changes are easy to review (or pass --force).");
  const previous = readRecord(project.cwd);

  let choice;
  if (positional[0]) choice = fromCode(positional[0]);
  else {
    const theme = flags.theme ? validChoice("theme", flags.theme) : await choose("theme", "Theme?", previous?.theme ?? preset.default.theme);
    const chartColor = flags.chart ? validChoice("chartColor", flags.chart) : await choose("chartColor", "Chart colour?", previous?.chartColor ?? preset.default.chartColor);
    choice = { theme, chartColor };
  }
  await apply(project, choice, { previous });
  p.outro("Done. Review with `git diff`, then `pnpm dev`.");
}

async function sync() {
  p.intro(`designsystem sync · ${VERSION}`);
  selfCheck();
  const project = detectProject(process.cwd());
  const previous = readRecord(project.cwd);
  if (!previous) throw new SetupError("No sarvagna.json here. Run `init` first.");
  if (gitIsDirty(project.cwd) && !flags.force) throw new SetupError("You have uncommitted changes. Commit them first so this command's changes are easy to review (or pass --force).");
  p.log.info(`This app is on ${previous.designsystem}; updating to ${VERSION}.`);
  await apply(project, { theme: validChoice("theme", previous.theme), chartColor: validChoice("chartColor", previous.chartColor) }, { previous });
  p.outro("Done. Review with `git diff`, then commit.");
}

async function check() {
  p.intro(`designsystem check · ${VERSION}`);
  const project = detectProject(process.cwd());
  const record = readRecord(project.cwd);
  if (!record) throw new SetupError("No sarvagna.json here. Run `init` first.");
  const resolved = JSON.parse(runShadcn(project.cwd, ["preset", "resolve", "--json"], { quiet: true }));
  const expected = { ...preset.locked, theme: record.theme, chartColor: record.chartColor };
  const skip = new Set(resolved.fallbacks ?? []); // values shadcn couldn't read from the app (e.g. font loaded via the geist package)
  const drift = Object.entries(expected).filter(([k, v]) => !skip.has(k) && resolved.values[k] !== undefined && resolved.values[k] !== v);
  if (record.designsystem !== VERSION) p.log.info(`App is on ${record.designsystem}; the latest you ran is ${VERSION}.`);
  if (drift.length) {
    for (const [k, v] of drift) p.log.warn(`${k} is "${resolved.values[k]}", expected "${v}".`);
    p.outro("Out of line with the design system. Run `sync` to fix.");
    process.exit(1);
  }
  p.outro("In line with the design system.");
}

const commands = { init, sync, check };
if (command === "--version" || command === "-v") console.log(VERSION);
else if (!commands[command]) {
  console.log(`designsystem ${VERSION}

  init [code]   Set up this Next.js app (asks for theme and chart colour, or takes a Create code)
                --theme <name> --chart <name> to skip the questions
  sync          Update this app to this version of the design system
  check         Report anything that has drifted from the design system

  --yes         Don't ask for confirmation
  --force       Run even with uncommitted changes`);
  process.exit(command ? 1 : 0);
} else {
  commands[command]().catch((error) => {
    if (error instanceof SetupError) fail(error.message);
    throw error;
  });
}
