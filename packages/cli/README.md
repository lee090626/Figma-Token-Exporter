# figma-token

`figma-token` applies a Figma Plugin `tokens.json` export to a project directory.

## Install

```bash
npm install -D figma-token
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

`--check` and `--dry-run` cannot be used together. The old `check` subcommand is not supported.

## Modes And Aliases

CSS and Tailwind output puts the default mode in `:root` / `@theme` and every mode in its own `[data-theme~="dark"]` block. Aliases become `var(--…)`. Use another selector, such as a `.dark` class, with `--mode-selector`, and pass the same option to `--check`:

```bash
npx figma-token --mode-selector '.{mode}'
npx figma-token --check --mode-selector '.{mode}'
```

`theme.ts` also exports `themeModes`, `tokens.scss` adds a `$token-modes` map, and `tokens.dtcg.json` stores modes under `$extensions["figma-token"]`.

## Upgrading From 0.1

Regenerate the files once; `--check` fails until you do. Tailwind font sizes moved from `--font-size-*` to `--text-*`. In 0.1.3, `sync --check` overwrites files instead of checking them, so upgrade if CI uses it.

## Advanced Sync

The hidden `sync` command retains the previous single-format, snapshot, and Figma REST API flow for advanced users. It accepts `--input`, `--output`, `--snapshot`, `--format`, `--export-name`, `--figma-token`, `--file-key`, `--mode-selector`, `--check`, and `--dry-run`.

For Plugin usage and project-wide documentation, see <https://github.com/lee090626/Figma-Token-Exporter>.
