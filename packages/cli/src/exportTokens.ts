import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  isDesignTokenArray, readVersionedTokens, renderCssVariables, renderDtcgJson, renderScssVariables, renderTailwindTheme, renderTheme, renderTokensJson, unknownTokenType, upgradeLegacyTokens, withoutCollections,
  type DesignToken, type DtcgFormat, type LengthUnit
} from "@lee090626/core";
import { readText, writeFilesAtomically } from "./files.js";

export const tokenFileNames = ["tokens.json", "theme.ts", "variables.css", "tokens.scss", "tailwind.css", "tokens.dtcg.json"] as const;
export type TokenFileName = (typeof tokenFileNames)[number];

export interface ExportTokensOptions {
  input: string;
  output?: string;
  dryRun?: boolean;
  modeSelector?: string;
  /** Unit for sizes, spacing, and text. "px" when absent. */
  unit?: LengthUnit;
  /** Format of tokens.dtcg.json. "2025.10" when absent. */
  dtcg?: DtcgFormat;
  /** Collections to leave out of the generated files. */
  exclude?: string[];
  /** Files to generate or check. All of them when absent. */
  only?: TokenFileName[];
}

const renderers: Record<TokenFileName, (tokens: DesignToken[], options: ExportTokensOptions) => string> = {
  "tokens.json": (tokens) => renderTokensJson(tokens),
  "theme.ts": (tokens, options) => renderTheme(tokens, "theme", options),
  "variables.css": renderCssVariables,
  "tokens.scss": renderScssVariables,
  "tailwind.css": renderTailwindTheme,
  "tokens.dtcg.json": renderDtcgJson
};

export const defaultOutputDirectory = (cwd = process.cwd()) => resolve(cwd, "figma-token-output");
export const defaultInputFile = (cwd = process.cwd()) => resolve(cwd, "tokens.json");

/** Reads a comma-separated list such as "variables.css,theme.ts". */
export function parseFileNames(value: string): TokenFileName[] {
  const names = value.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = names.find((name) => !Object.hasOwn(renderers, name));
  if (unknown !== undefined || !names.length) throw new Error(`Unknown token file: ${unknown ?? value}. Choose from ${tokenFileNames.join(", ")}`);
  return tokenFileNames.filter((name) => names.includes(name));
}

/** Reads the text of a Plugin tokens.json. source names where it came from in errors. */
export function parsePluginTokens(text: string, source: string): DesignToken[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON: ${source}`);
  }
  const tokens = readVersionedTokens(raw) ?? (isDesignTokenArray(raw) ? raw : upgradeLegacyTokens(raw));
  if (tokens) return tokens;
  const unknownType = unknownTokenType(raw);
  throw new Error(unknownType ? `Unknown token type "${unknownType}" in ${source}\nUpdate the CLI: npm install -D figma-token@latest` : `Unsupported input: expected Plugin tokens.json: ${source}`);
}

export async function readPluginTokens(input: string): Promise<DesignToken[]> {
  const path = resolve(input);
  const text = await readText(path, `Cannot read input file: ${path}`, `Input path is a directory: ${path}`);
  if (text === undefined) throw new Error(`Input file not found: ${path}`);
  return parsePluginTokens(text, path);
}

export function renderTokenFiles(tokens: DesignToken[], options: ExportTokensOptions): Array<[TokenFileName, string]> {
  const visible = withoutCollections(tokens, options.exclude);
  // tokens.json keeps every collection: it can be the input of the next run.
  return (options.only ?? tokenFileNames).map((name) => [name, renderers[name](name === "tokens.json" ? tokens : visible, options)]);
}

async function prepareTokenFiles(options: ExportTokensOptions) {
  const tokens = await readPluginTokens(options.input);
  const collections = new Set(tokens.map(({ collection }) => collection));
  // A misspelled name would silently export the collection.
  for (const name of options.exclude ?? []) if (!collections.has(name)) console.warn(`Warning: "exclude" names a collection that tokens.json does not have: ${name}`);
  return { output: resolve(options.output ?? defaultOutputDirectory()), files: renderTokenFiles(tokens, options) };
}

export async function exportTokenFiles(options: ExportTokensOptions, log = console.log): Promise<void> {
  const { output, files } = await prepareTokenFiles(options);
  if (options.dryRun) {
    for (const line of [`Input: ${resolve(options.input)}`, `Output: ${output}`, "Would generate:", ...files.map(([name]) => `- ${name}`)]) log(line);
    return;
  }
  await mkdir(output, { recursive: true }).catch(() => { throw new Error(`Cannot create output directory: ${output}`); });
  await writeFilesAtomically(files.map(([name, contents]) => [join(output, name), contents]));
  log(`Generated token files in: ${output}`);
}

/** Exit code 1 when a file is missing or differs. */
export async function checkTokenFiles(options: ExportTokensOptions, log = console.log): Promise<0 | 1> {
  const { output, files } = await prepareTokenFiles(options);
  const outdated: string[] = [];
  for (const [name, expected] of files) {
    const path = join(output, name);
    const contents = await readText(path, `Cannot read token file: ${path}`);
    if (contents !== expected) outdated.push(`- ${name}: ${contents === undefined ? "missing" : "changed"}`);
  }
  for (const line of outdated.length ? ["Token files are not up to date:", ...outdated] : ["Token files are up to date."]) log(line);
  return outdated.length ? 1 : 0;
}
