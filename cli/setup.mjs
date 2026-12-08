// Project checks and the setup fixes `init` and `sync` apply on top of shadcn.
// Every edit here is safe to run twice: it checks before it changes anything.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const read = (file) => readFileSync(file, "utf8");
const readJson = (file) => JSON.parse(read(file));

export class SetupError extends Error {}

// ---------- the Next.js app we're running in ----------

export function detectProject(cwd) {
  const pkgFile = join(cwd, "package.json");
  if (!existsSync(pkgFile)) throw new SetupError("No package.json here. Run this inside a Next.js app, e.g. right after `pnpm create next-app`.");
  const pkg = readJson(pkgFile);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (!deps.next) throw new SetupError("This isn't a Next.js app (no `next` in package.json).");
  if (!deps.tailwindcss || !/^[\^~]?4\./.test(deps.tailwindcss)) throw new SetupError("Tailwind CSS v4 is required. Create the app with `pnpm create next-app` and keep Tailwind switched on.");
  if (existsSync(join(cwd, "package-lock.json")) || existsSync(join(cwd, "yarn.lock")) || existsSync(join(cwd, "bun.lock")) || existsSync(join(cwd, "bun.lockb")))
    throw new SetupError("This app wasn't installed with pnpm. Sarvagna products use pnpm: `pnpm create next-app@latest <name>`.");

  const srcDir = existsSync(join(cwd, "src", "app"));
  const appDir = join(cwd, srcDir ? "src/app" : "app");
  if (!existsSync(appDir)) throw new SetupError("No `app/` folder found. Sarvagna products use the Next.js App Router.");
  const globalsCss = join(appDir, "globals.css");
  if (!existsSync(globalsCss)) throw new SetupError(`No globals.css in ${srcDir ? "src/app" : "app"}/.`);
  const layout = ["layout.tsx", "layout.jsx", "layout.js", "layout.ts"].map((f) => join(appDir, f)).find(existsSync);
  if (!layout) throw new SetupError("No root layout file in the app folder.");

  return {
    cwd,
    srcDir,
    appDir,
    globalsCss,
    layout,
    typescript: layout.endsWith(".tsx") || layout.endsWith(".ts"),
    hasShadcn: existsSync(join(cwd, "components.json")),
  };
}

export function gitIsDirty(cwd) {
  const inside = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd, encoding: "utf8" });
  if (inside.status !== 0) return false; // not a git repo: nothing to protect
  const status = spawnSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" });
  return status.stdout.trim().length > 0;
}

// ---------- shadcn, always the exact version this design system pins ----------

function shadcnBin() {
  // shadcn's package.json isn't exported, so find the package folder from its main entry.
  let dir = dirname(require.resolve("shadcn"));
  while (!existsSync(join(dir, "package.json")) || readJson(join(dir, "package.json")).name !== "shadcn") {
    const up = dirname(dir);
    if (up === dir) throw new SetupError("Couldn't locate the shadcn package.");
    dir = up;
  }
  const pkg = readJson(join(dir, "package.json"));
  return join(dir, typeof pkg.bin === "string" ? pkg.bin : pkg.bin.shadcn);
}

export function runShadcn(cwd, args, { quiet = false } = {}) {
  const result = spawnSync(process.execPath, [shadcnBin(), ...args], {
    cwd,
    stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
  if (result.status !== 0) throw new SetupError(`shadcn ${args[0]} failed.${quiet ? "\n" + (result.stderr || result.stdout) : ""}`);
  return result.stdout;
}

export function runPnpm(cwd, args) {
  const result = spawnSync("pnpm", args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new SetupError(`pnpm ${args.join(" ")} failed.`);
}

// The style shadcn wrote into components.json, e.g. "base-rhea".
export function installedStyle(project) {
  if (!project.hasShadcn) return null;
  return readJson(join(project.cwd, "components.json")).style ?? null;
}

// ---------- fix 1: Geist from the local `geist` package ----------
// shadcn's setup leaves `--font-sans: var(--font-sans)` (a variable pointing at itself) in a
// create-next-app project, so Geist never loads. We point it at Geist and load the font files
// from the `geist` package instead of Google Fonts, so builds never fetch fonts from outside.

export function fixFonts(project) {
  const notes = [];
  let css = read(project.globalsCss);
  const fixedCss = css
    .replace(/--font-sans:\s*var\(--font-sans\);/, "--font-sans: var(--font-geist-sans);")
    .replace(/--font-mono:\s*var\(--font-mono\);/, "--font-mono: var(--font-geist-mono);");
  if (fixedCss !== css) writeFileSync(project.globalsCss, fixedCss);

  // Both create-next-app and shadcn's `apply` load Geist from Google (`next/font/google`).
  // Swap every Google Geist for the local package, and drop duplicates.
  const original = read(project.layout);
  let layout = original;
  const googleFonts = [...layout.matchAll(/const\s+(\w+)\s*=\s*(Geist_Mono|Geist)\(\{[\s\S]*?\}\);[ \t]*\n?/g)];
  for (const [declaration, name, font] of googleFonts) {
    const local = font === "Geist" ? "GeistSans.variable" : "GeistMono.variable";
    layout = layout.replace(declaration, "");
    const uses = new RegExp(`\\$\\{${name}\\.variable\\}|\\b${name}\\.variable\\b`, "g");
    layout = layout.replace(uses, (match) => (layout.includes(local) ? "\u0000" : match.startsWith("${") ? `\${${local}}` : local));
    layout = layout.replace(/,\s*\u0000|\u0000\s*,\s*|\s*\u0000/g, ""); // remove a duplicate and its separator
  }
  layout = layout.replace(/import\s*\{\s*(?:Geist|Geist_Mono)(?:\s*,\s*(?:Geist|Geist_Mono))?\s*\}\s*from\s*["']next\/font\/google["'];?[ \t]*\n?/g, "");
  if (!layout.includes('"geist/font/sans"')) {
    const imports = [...layout.matchAll(/^import[^;]*;/gm)];
    const at = imports.length ? imports.at(-1).index + imports.at(-1)[0].length : 0;
    layout = layout.slice(0, at) + '\nimport { GeistSans } from "geist/font/sans";\nimport { GeistMono } from "geist/font/mono";' + layout.slice(at);
  }
  if (layout.includes("next/font/google"))
    notes.push("The layout still loads a font from Google (next/font/google), so builds need Google to be reachable. Sarvagna products use Geist from the local `geist` package.");
  if (!layout.includes("GeistSans.variable") || !layout.includes("GeistMono.variable"))
    notes.push("Add `GeistSans.variable` and `GeistMono.variable` to the className on <html> in the layout so Geist loads.");
  if (layout !== original) writeFileSync(project.layout, layout.replace(/\n{3,}/g, "\n\n"));
  return notes;
}

// ---------- fix 2: dark mode that follows the system ----------
// shadcn switches to dark with a `.dark` class, but nothing in a fresh app sets it.
// next-themes (shadcn's documented approach) sets it from the system setting.

const PROVIDER_TS = `"use client";

import type { ComponentProps } from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";

export function ThemeProvider({ children, ...props }: ComponentProps<typeof NextThemesProvider>) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
`;

const PROVIDER_JS = `"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

export function ThemeProvider({ children, ...props }) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
`;

export function setupDarkMode(project) {
  const notes = [];
  const componentsDir = join(project.cwd, project.srcDir ? "src/components" : "components");
  const providerFile = join(componentsDir, project.typescript ? "theme-provider.tsx" : "theme-provider.jsx");
  if (!existsSync(providerFile)) {
    mkdirSync(componentsDir, { recursive: true });
    writeFileSync(providerFile, project.typescript ? PROVIDER_TS : PROVIDER_JS);
  }

  let layout = read(project.layout);
  if (layout.includes("<ThemeProvider")) return notes; // already done
  const body = /(<body[^>]*>)([\s\S]*?)(\s*<\/body>)/;
  if (!body.test(layout) || !/<html[\s>]/.test(layout)) {
    notes.push("Couldn't find <html> and <body> in the layout, so dark mode wasn't wired. Wrap the body's children in <ThemeProvider attribute=\"class\" defaultTheme=\"system\" enableSystem disableTransitionOnChange> and add suppressHydrationWarning to <html>.");
    return notes;
  }
  const imports = [...layout.matchAll(/^import[^;]*;/gm)];
  const insertAt = imports.length ? imports.at(-1).index + imports.at(-1)[0].length : 0;
  layout = layout.slice(0, insertAt) + '\nimport { ThemeProvider } from "@/components/theme-provider";' + layout.slice(insertAt);
  if (!layout.includes("suppressHydrationWarning"))
    layout = layout.replace(/<html(\s+)/, (_, space) => `<html${space}suppressHydrationWarning${space}`).replace(/<html>/, "<html suppressHydrationWarning>");
  const indent = layout.match(/^([ \t]*)<body/m)?.[1] ?? "      ";
  layout = layout.replace(body, (_, open, children) =>
    `${open}\n${indent}  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>\n${indent}    ${children.trim()}\n${indent}  </ThemeProvider>\n${indent}</body>`,
  );
  writeFileSync(project.layout, layout);
  return notes;
}

// ---------- pin the packages this design system depends on ----------

export function pinPackages(project, versions) {
  runPnpm(project.cwd, ["add", "--save-exact", ...Object.entries(versions).map(([name, v]) => `${name}@${v}`)]);
}

// ---------- the Sarvagna logo, for a "by Sarvagna" line ----------

export function copyLogos(project, logoDir) {
  const target = join(project.cwd, "public", "sarvagna");
  mkdirSync(target, { recursive: true });
  const files = readdirSync(logoDir).filter((f) => f.endsWith(".svg"));
  for (const f of files) copyFileSync(join(logoDir, f), join(target, f));
  // public/sarvagna/ belongs to the design system: drop logo files a newer release removed.
  for (const f of readdirSync(target)) if (f.endsWith(".svg") && !files.includes(f)) rmSync(join(target, f));
  return files.length;
}

// ---------- the product's own record ----------

export function readRecord(cwd) {
  const file = join(cwd, "sarvagna.json");
  return existsSync(file) ? readJson(file) : null;
}

export function writeRecord(cwd, record) {
  writeFileSync(join(cwd, "sarvagna.json"), JSON.stringify(record, null, 2) + "\n");
}

// ---------- contrast warning (advice only, never changes colours) ----------

function oklchToHex(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((v) => Math.min(1, Math.max(0, v))); // linear sRGB
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);

function cssVar(block, name) {
  const m = block.match(new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\)`));
  return m ? luminance(oklchToHex(+m[1], +m[2], +m[3])) : null;
}

export function weakAsText(project) {
  const css = read(project.globalsCss);
  const blocks = { light: css.match(/:root\s*\{([\s\S]*?)\}/)?.[1], dark: css.match(/\.dark\s*\{([\s\S]*?)\}/)?.[1] };
  const weak = [];
  for (const [mode, block] of Object.entries(blocks)) {
    if (!block) continue;
    const primary = cssVar(block, "primary"), background = cssVar(block, "background");
    if (primary === null || background === null) continue;
    const r = ratio(primary, background);
    if (r < 4.5) weak.push({ mode, ratio: r.toFixed(1) });
  }
  return weak;
}
