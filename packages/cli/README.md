# figma-token

`figma-token` applies a Figma Plugin `tokens.json` export to a project directory.

## Set Up

Press the copy button in the Plugin, then run this in your project root. Nothing has to be installed first.

```bash
npx --yes figma-token@2 paste --ci
```

`--ci` is for the first run. It reads `package.json`, writes a `figma-token.config.json` with files for Tailwind, Sass, or CSS-in-JS, adds a GitHub Actions check, and adds one import line to your main CSS file. An existing config or workflow stays as it is, and when the CSS file is not certain, it only prints the line. Use `--init` to leave out the check, or `npx figma-token init --ci` to only create the files.

## Update

Keep this running, and each press of the copy button updates your code. It ignores a clipboard without tokens.

```bash
npx figma-token@2 paste --watch
```

Or run `npx figma-token paste` after each copy. `paste` lists the changed tokens, saves `tokens.json`, and generates the files. Add `--dry-run` to only see the changes.

When tokens were removed, `paste` also lists the code that still uses them: CSS variables, SCSS variables, Tailwind classes, and `theme.ts` paths. This never changes the exit code. Files ignored by Git are skipped, and names built at runtime, such as `` `bg-${name}` ``, are not found.

`figma-token.config.json` applies to every run, including `--check`. Command line options win over it.

```json
{
  "input": "tokens.json",
  "out": "src/tokens",
  "files": ["tailwind.css"],
  "modeSelector": ".{mode}",
  "unit": "rem",
  "exclude": ["Primitives"],
  "dtcg": "legacy"
}
```

`"unit": "rem"` writes sizes, spacing, and text as rem with a 16px base; borders and shadows stay px. `exclude` leaves Figma collections out of the generated files, and tokens that pointed to them get their values. `tokens.json` keeps every collection.

`tokens.dtcg.json` uses the stable [DTCG 2025.10 format](https://www.designtokens.org/tr/2025.10/format/), which tools such as Style Dictionary read directly. `.`, `{`, and `}` in names become `_`. The format has no place for italics or text case, and an automatic line height becomes 1.2. Set `"dtcg": "legacy"` for the 1.x format, which writes colors as strings.

Find values written by hand that a token already holds. `scan` compares colors by value and lengths by value and CSS property, lists every token that fits, and changes nothing:

```bash
npx figma-token scan
# src/App.tsx:12 bg-[#3182f6] -> bg-primary
# src/app.css:8 16px -> var(--spacing-lg)
```

The Figma Plugin can download a ZIP or all six formats directly. Use this optional CLI when a project needs those files written to a predictable folder and checked for changes.

## Apply Plugin Tokens

```bash
npx figma-token
```

Without an input path, the CLI reads `./tokens.json` from the current project and creates the following files in `./figma-token-output/`:

```text
tokens.json
theme.ts
variables.css
tokens.scss
tailwind.css
tokens.dtcg.json
```

Choose a project directory with `--out`:

```bash
npx figma-token --out ./src/tokens
npx figma-token ./figma-export.json
```

Preview all generated files without writing anything:

```bash
npx figma-token --dry-run
```

Check whether generated files are current:

```bash
npx figma-token --check
npx figma-token --check --out ./src/tokens
```

Generate or check only the files you use:

```bash
npx figma-token --only variables.css,theme.ts
npx figma-token --check --only variables.css,theme.ts
```

`--check` and `--dry-run` cannot be used together. The old `check` subcommand is not supported.

## Modes And Aliases

CSS and Tailwind output puts the default mode in `:root` / `@theme` and every mode in its own `[data-theme~="dark"]` block. Turn on modes of several collections on the same element, as in `data-theme="dark mobile"`. Aliases become `var(--…)`. Use another selector, such as a `.dark` class, with `--mode-selector`, and pass the same option to `--check`:

```bash
npx figma-token --mode-selector '.{mode}'
npx figma-token --check --mode-selector '.{mode}'
```

Use `@media (prefers-color-scheme: {mode})` to follow the system setting. Modes other than light and dark stay on `data-theme`.

`theme.ts` also exports `themeModes`, `tokens.scss` adds a `$token-modes` map, and `tokens.dtcg.json` stores modes under `$extensions["figma-token"]`.

## Typography And Opacity

`fontFamily`, `fontWeight`, `lineHeight`, and `letterSpacing` are exported next to `fontSize`. Tailwind output uses `--font-*`, `--font-weight-*`, `--leading-*`, and `--tracking-*`. Line heights are px; values below 4, such as `1.5`, stay unitless. Figma opacity values such as `50` become `0.5`; when every opacity in the file is 1 or below, they stay unchanged.

## Color, Text, And Effect Styles

The Plugin exports styles next to variables. The `sync` command reads variables only. Update the CLI to 0.6 before using such a `tokens.json`.

| Style | CSS | Tailwind |
|---|---|---|
| Color style (solid) | `--color-brand-primary` | `bg-brand-primary` |
| Text style | `font: var(--typography-body)` and `letter-spacing: var(--typography-body-letter-spacing)` | `typography-body` |
| Effect style (shadows) | `box-shadow: var(--shadow-card)` | `shadow-card` |

In Sass, use `@include typography($typography-body)`. A style whose bound variables differ by mode switches with the mode. A style that shares its name with a variable becomes `--color-style-primary`. Gradients, images, blurs, and layered paints are skipped.

## Upgrading To 2.0

```bash
npx figma-token@2 migrate --generate   # then review and commit
```

Add `--dry-run` to only see the changes. When something is left to change by hand, or the output folder is not known, it does not generate and says what to do.

`migrate` updates the config, `sync` commands in `package.json`, and GitHub Actions workflows, and lists what it cannot move. CSS, Tailwind, SCSS, and `theme.ts` output stays the same.

- `tokens.dtcg.json` uses DTCG 2025.10. `"dtcg": "legacy"` keeps the old format.
- `tokens.json` is `{ "version": 2, "tokens": [...] }`. The CLI reads both forms; versions before 1.5 read only the old one, so update the CLI before copying tokens from Plugin 2.0.
- `sync` uses `figma-token.config.json` and has no `--input`, `--output`, `--snapshot`, `--format`, `--export-name`, or `--mode-selector`.
- Node.js 22 or later is required.

## Upgrading To 0.4

Update the CLI before using a `tokens.json` from Plugin 0.4: older versions reject typography tokens. After a new Plugin export, `font/size/body` and `body/fontSize` become `--font-size-body` unless that name is taken, and opacity values above 1 are divided by 100. The CLI skipped 0.3 to share one version number with the Plugin.

## Upgrading From 0.1

Regenerate the files once; `--check` fails until you do. Tailwind font sizes moved from `--font-size-*` to `--text-*`. In 0.1.3, `sync --check` overwrites files instead of checking them, so upgrade if CI uses it.

## Advanced Sync

`sync` reads variables from the Figma REST API, which needs an Enterprise plan. With a `figma-token.config.json` it updates `tokens.json` and the configured files, and keeps the styles already in `tokens.json`. Pass the credentials as `FIGMA_TOKEN` and `FIGMA_FILE_KEY`, or with `--figma-token` and `--file-key`; `--check` and `--dry-run` work as usual. For the first run, `npx figma-token sync --ci` also writes the config and a workflow that runs `sync --check`, and prints the command that adds the two repository secrets.

## Compatibility

Throughout 2.x, the same `tokens.json` gives the same token names, file names, and value formats, and commands, options, exit codes, and config fields keep their meaning. New token types may need a newer CLI, which then says so. A fix for a wrong value can change output and is listed in the release notes.

Requires Node.js 22 or later.
