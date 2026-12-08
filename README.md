# designsystem

The base for every Sarvagna product.

It holds three things and nothing else:

- **The locked shadcn Create settings.** Rhea style, Neutral base colour, Geist, Lucide icons, default radius, default menus with a subtle accent, and Base UI components.
- **The Sarvagna logo** and app icons.
- **One command**, which sets up a Next.js app with all of the above.

Each product chooses only two things: its **theme** and its **chart colour**. Both come from the 18 options in [shadcn Create](https://ui.shadcn.com/create), with the values exactly as Create makes them.

## Start a product

You need Node 20 or newer, pnpm and git.

```bash
pnpm create next-app@latest my-product
cd my-product
pnpm dlx github:sarvagnasystems/designsystem#v1.0.0 init
```

`init` asks for a theme and a chart colour. It shows the preset code and a Create preview link, then asks before changing anything. It then:

- sets up shadcn with the Sarvagna preset and themes `globals.css`
- loads Geist from the `geist` package, so there are no Google Fonts requests
- adds dark mode that follows the system (`next-themes`)
- copies the logo files to `public/sarvagna/`
- pins shadcn, Geist and next-themes to exact versions
- writes `sarvagna.json`, which records the version, theme, chart colour and preset code

Review the changes with `git diff`, then commit.

To skip the questions:

```bash
pnpm dlx github:sarvagnasystems/designsystem#v1.0.0 init --theme lime --chart neutral --yes
```

You can also pass a Create code. If any locked setting in it differs, the command refuses it.

```bash
pnpm dlx github:sarvagnasystems/designsystem#v1.0.0 init b27JkUXg
```

To change a product's theme later, run `init` again. Only `globals.css` and `sarvagna.json` change.

## Update a product

When a new version is released:

```bash
pnpm dlx github:sarvagnasystems/designsystem#v1.1.0 sync
```

`sync` keeps the product's theme and chart colour and applies everything else from the new version. If a locked setting changed (style, font, icons, radius or menus), shadcn rewrites `components/ui` to match. The command warns you first.

Nothing updates on its own. A product only changes when someone runs `sync` with a newer tag, so builds never depend on GitHub.

## Check a product

```bash
pnpm dlx github:sarvagnasystems/designsystem#v1.0.0 check
```

`check` reports anything that has drifted from the design system. If anything has drifted, it exits with code 1, so you can run it in CI.

## Rules

- **Always use a tag** (`#v1.0.0`), never a branch. Tags never move once they're published.
- **Always use this exact address:** `github:sarvagnasystems/designsystem`.
- **Don't edit `globals.css` theme values, `sarvagna.json` or `public/sarvagna/` by hand.** Run `init` to change the theme and `sync` to update. `sync` replaces the logo files in `public/sarvagna/`, so keep your own files elsewhere.
- **Commit before running a command.** `init` and `sync` refuse to run on uncommitted changes (`--force` overrides this), so their changes are easy to review.
- **Some themes are weak as text.** Lime, for example, is hard to read as text in light mode. The command warns you when this happens. Use those colours for buttons and fills, not for text or links.

## The logo

| File | Use |
|---|---|
| `brand/logo/sarvagna-logo-{black,white}.svg` | The full logo: the mark with "sarvagna systems" |
| `brand/logo/sarvagna-mark-{black,white}.svg` | The mark on its own, for small spaces |
| `brand/icons/` | Favicon, app icons, social avatar and the link-share image |

PNG copies sit next to each SVG.

- The name is always "sarvagna systems": lowercase, both words in Geist SemiBold. Never show "sarvagna" on its own, and never set "systems" lighter than "sarvagna".
- Use black on light backgrounds and white on dark ones. Pure black (#000) is for the logo and brand images only. The app UI uses Create's Neutral colours.
- Don't recolour, stretch or redraw the logo.

## What's inside

| Path | What it is |
|---|---|
| `preset.json` | The locked settings and the 18 theme and chart choices |
| `cli/` | The `init`, `sync` and `check` command |
| `brand/` | The logo, icons and `pronunciation.mp3` |
| `.github/workflows/test.yml` | Builds a fresh app with the command, every week and on every push |
| `CHANGELOG.md` | One line per release |
| `LICENSE` | Code is MIT. Everything in `brand/` belongs to Sarvagna Systems and is not for reuse. |

## Releasing a version

1. Make the change. If you're upgrading shadcn, change it in `package.json` and `preset.json` together, then update the codes under `check` in `preset.json` (the command refuses to run if they don't match).
2. Set `version` in `package.json` to the new version.
3. Add one line to `CHANGELOG.md`.
4. Run `pnpm install` and commit.
5. Wait for the test workflow to pass.
6. Tag it and push the tag:

   ```bash
   git tag v1.1.0
   ```

   ```bash
   git push origin v1.1.0
   ```

7. Run `sync` with the new tag in each product, and review the diff there.

Never move or delete a published tag. If a release is broken, release a fixed version.
