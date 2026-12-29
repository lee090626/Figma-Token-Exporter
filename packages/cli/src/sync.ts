import { access, appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import {
  diffTokens,
  isDesignTokenArray,
  keepStyles,
  normalizeFigmaVariables,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  type DesignToken,
  type UnsupportedReason
} from "@lee090626/core";
import { applyTokens, readPrevious } from "./applyTokens.js";
import { configFileName } from "./config.js";
import { checkTokenFiles } from "./exportTokens.js";
import { fetchFigmaVariables } from "./figma/fetchFigmaVariables.js";
import { resolveSettings } from "./runDefaultWorkflow.js";
import { writeFilesAtomically } from "./writeFiles.js";

export interface SyncOptions {
  input?: string;
  output: string;
  snapshot: string;
  format: "tokens-json" | "theme-ts" | "variables-css" | "tokens-scss" | "tailwind-css" | "tokens-dtcg-json";
  exportName: string;
  dryRun: boolean;
  check?: boolean;
  modeSelector?: string;
  figmaToken?: string;
  fileKey?: string;
}

type SyncFormat = SyncOptions["format"];
type TokenRenderer = (tokens: DesignToken[], options: SyncOptions) => string;

const renderers: Record<SyncFormat, TokenRenderer> = {
  "tokens-json": (tokens) => renderTokensJson(tokens),
  "theme-ts": (tokens, { exportName }) => renderTheme(tokens, exportName),
  "variables-css": (tokens, { modeSelector }) => renderCssVariables(tokens, { modeSelector }),
  "tokens-scss": (tokens) => renderScssVariables(tokens),
  "tailwind-css": (tokens, { modeSelector }) => renderTailwindTheme(tokens, { modeSelector }),
  "tokens-dtcg-json": (tokens) => renderDtcgJson(tokens)
};

const changeTypes = ["added", "changed", "removed"] as const;

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`Invalid JSON: ${path}`);
    throw error;
  }
}

async function readSnapshot(path: string): Promise<DesignToken[]> {
  try {
    const value = await readJson(path);
    if (!isDesignTokenArray(value)) throw new Error("The snapshot must hold a token array.");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function save(files: Array<{ path: string; contents: string }>): Promise<void> {
  await Promise.all(files.map((file) => mkdir(dirname(file.path), { recursive: true })));
  await writeFilesAtomically(files, (path) => new Error(`Cannot write output file: ${path}`));
}

function render(tokens: DesignToken[], options: SyncOptions): string {
  return renderers[options.format](tokens, options);
}

function skippedMessage(name: string, reason: UnsupportedReason, collection?: string): string {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return reason === "unclassified-float" ? `unclassified FLOAT variable skipped: ${name}${suffix}` : `unsupported type skipped: ${name}${suffix}`;
}

function aliasSkippedMessage(name: string, reason: "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch", collection?: string): string {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return `alias ${reason.replace(/^alias-/, "").replace(/-/g, " ")} skipped: ${name}${suffix}`;
}

async function readCurrentTokens(options: Pick<SyncOptions, "input" | "fileKey" | "figmaToken">, warn: (message: string) => void): Promise<DesignToken[]> {
  const { input, fileKey, figmaToken } = options;
  let source: unknown;
  if (input) source = await readJson(input);
  else if (fileKey && figmaToken) source = await fetchFigmaVariables(fileKey, figmaToken);
  else throw new Error("Set FIGMA_TOKEN and FIGMA_FILE_KEY, or pass --input.");

  if (isDesignTokenArray(source)) return source;

  return normalizeFigmaVariables(source, {
    onUnsupported: (name, reason, collection) => warn(skippedMessage(name, reason, collection)),
    onAliasWarning: (name, reason, collection) => warn(aliasSkippedMessage(name, reason, collection))
  });
}

function logDiffSummary(tokens: DesignToken[], snapshot: DesignToken[], log: (message: string) => void): void {
  const diffs = diffTokens(snapshot, tokens);
  for (const type of changeTypes) {
    log(`${type[0].toUpperCase()}${type.slice(1)}: ${diffs.filter((diff) => diff.type === type).length}`);
  }
  for (const diff of diffs) log(`${diff.type} ${diff.token.path.join("/")}`);
}

async function readOutput(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`Cannot read output file: ${path}`);
  }
}

async function writeStepSummary(status: string, fix: string | undefined, diffs: ReturnType<typeof diffTokens>): Promise<void> {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  const lines = ["### Figma token drift", "", status, ""];
  if (diffs.length) lines.push("| Change | Token |", "| --- | --- |", ...diffs.map((diff) => `| ${diff.type} | \`${diff.token.path.join("/")}\` |`), "");
  if (fix) lines.push("Fix:", "", "```bash", fix, "```", "");
  lines.push("<sub>Checked by [figma-token](https://www.npmjs.com/package/figma-token)</sub>", "");
  await appendFile(path, lines.join("\n"));
}

// Repeats every option that changes the output, so running it makes the check pass.
function fixCommand({ input, format, output, exportName, modeSelector }: SyncOptions): string {
  const quote = (value: string) => /^[\w./:@=-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
  return [
    `npx figma-token sync${input ? ` --input ${quote(input)}` : ""} --format ${format} --output ${quote(output)}`,
    ...(exportName === "theme" ? [] : [`--export-name ${quote(exportName)}`]),
    ...(modeSelector === undefined ? [] : [`--mode-selector ${quote(modeSelector)}`])
  ].join(" ");
}

export async function sync(options: SyncOptions, log = console.log, warn = console.warn): Promise<0 | 1 | undefined> {
  if (options.check && options.dryRun) throw new Error("--check and --dry-run cannot be used together.");
  if (!options.input && (!options.figmaToken || !options.fileKey)) throw new Error("Set FIGMA_TOKEN and FIGMA_FILE_KEY, or pass --input.");
  const current = await readCurrentTokens(options, warn);
  const snapshot = await readSnapshot(options.snapshot);
  logDiffSummary(current, snapshot, log);
  if (options.check) {
    const output = await readOutput(options.output);
    const upToDate = output === render(current, options);
    const status = upToDate ? `✓ Up to date with Figma: ${options.output}` : `Out of date with Figma: ${options.output} (${output === undefined ? "missing" : "changed"})`;
    const fix = fixCommand(options);
    log(status);
    if (!upToDate) log(`Fix: ${fix}`);
    await writeStepSummary(status, upToDate ? undefined : fix, diffTokens(snapshot, current));
    return upToDate ? 0 : 1;
  }
  if (options.dryRun) return;
  await save([
    { path: options.output, contents: render(current, options) },
    { path: options.snapshot, contents: renderTokensJson(current) }
  ]);
}

export const defaultSnapshot = ".figma-token/snapshot.json";

/** Projects with a config file use it, unless they already keep a snapshot from the options sync had before. */
export async function usesConfig(cwd = process.cwd()): Promise<boolean> {
  const exists = (path: string) => access(join(cwd, path)).then(() => true, () => false);
  return await exists(configFileName) && !await exists(defaultSnapshot);
}

export interface ConfigSyncOptions {
  dryRun?: boolean;
  check?: boolean;
  figmaToken?: string;
  fileKey?: string;
  cwd?: string;
}

/** Reads variables from Figma and does what "paste" does with them. */
export async function syncProject({ dryRun, check, cwd = process.cwd(), ...source }: ConfigSyncOptions, log = console.log, warn = console.warn): Promise<0 | 1 | undefined> {
  if (check && dryRun) throw new Error("--check and --dry-run cannot be used together.");
  const settings = await resolveSettings(undefined, {}, cwd);
  const variables = await readCurrentTokens(source, warn);
  const previous = await readPrevious(settings.input);
  const tokens = keepStyles(previous, variables);
  if (!check) {
    await applyTokens(previous, tokens, { settings, cwd, dryRun }, log);
    return undefined;
  }
  const diffs = diffTokens(previous, tokens);
  const input = relative(cwd, settings.input);
  const status = diffs.length ? `Out of date with Figma: ${input} (${diffs.length} token(s) changed)` : `✓ Up to date with Figma: ${input}`;
  log(status);
  for (const { type, token } of diffs) log(`- ${type} ${token.path.join("/")}`);
  const filesCode = previous.length ? await checkTokenFiles(settings, log) : 1;
  const isOutdated = diffs.length > 0 || filesCode === 1;
  const fix = "npx figma-token sync";
  if (isOutdated) log(`Fix: ${fix}`);
  await writeStepSummary(status, isOutdated ? fix : undefined, diffs);
  return isOutdated ? 1 : 0;
}
