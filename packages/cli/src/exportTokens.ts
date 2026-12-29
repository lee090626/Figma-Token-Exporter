import type { Stats } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  isDesignTokenArray,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  unknownTokenType,
  upgradeLegacyTokens,
  type DesignToken
} from "@lee090626/core";
import { writeFilesAtomically } from "./writeFiles.js";

export const tokenFileNames = ["tokens.json", "theme.ts", "variables.css", "tokens.scss", "tailwind.css", "tokens.dtcg.json"] as const;
export type TokenFileName = (typeof tokenFileNames)[number];
type TokenFiles = Partial<Record<TokenFileName, string>>;

export interface ExportTokensOptions {
  input: string;
  output?: string;
  dryRun?: boolean;
  modeSelector?: string;
  /** Files to generate or check. All of them when absent. */
  only?: TokenFileName[];
}

/** Reads a comma-separated list such as "variables.css,theme.ts". */
export function parseFileNames(value: string): TokenFileName[] {
  const names = value.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = names.find((name) => !(tokenFileNames as readonly string[]).includes(name));
  if (unknown !== undefined || !names.length) throw new Error(`Unknown token file: ${unknown ?? value}. Choose from ${tokenFileNames.join(", ")}`);
  return tokenFileNames.filter((name) => names.includes(name));
}

export function defaultOutputDirectory(cwd = process.cwd()): string {
  return resolve(cwd, "figma-token-output");
}

export function defaultInputFile(cwd = process.cwd()): string {
  return resolve(cwd, "tokens.json");
}

interface PreparedTokenFiles {
  inputPath: string;
  outputPath: string;
  files: TokenFiles;
}

const resolveOutputDirectory = (output?: string): string => resolve(output ?? defaultOutputDirectory());

async function readPluginTokens(input: string): Promise<{ inputPath: string; tokens: DesignToken[] }> {
  const inputPath = resolve(input);
  let inputStat: Stats;
  try {
    inputStat = await stat(inputPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`Input file not found: ${inputPath}`);
    throw new Error(`Cannot read input file: ${inputPath}`);
  }
  if (inputStat.isDirectory()) throw new Error(`Input path is a directory: ${inputPath}`);

  let text: string;
  try {
    text = await readFile(inputPath, "utf8");
  } catch {
    throw new Error(`Cannot read input file: ${inputPath}`);
  }
  return { inputPath, tokens: parsePluginTokens(text, inputPath) };
}

/** Reads the text of a Plugin tokens.json. source names where it came from in errors. */
export function parsePluginTokens(text: string, source: string): DesignToken[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON: ${source}`);
  }
  if (isDesignTokenArray(raw)) return raw;
  const legacy = upgradeLegacyTokens(raw);
  const unknownType = legacy ? undefined : unknownTokenType(raw);
  if (unknownType) throw new Error(`Unknown token type "${unknownType}" in ${source}\nUpdate the CLI: npm install -D figma-token@latest`);
  if (!legacy) throw new Error(`Unsupported input: expected Plugin tokens.json: ${source}`);
  return legacy;
}

const renderers: Record<TokenFileName, (tokens: DesignToken[], modeSelector?: string) => string> = {
  "tokens.json": (tokens) => renderTokensJson(tokens),
  "theme.ts": (tokens) => renderTheme(tokens),
  "variables.css": (tokens, modeSelector) => renderCssVariables(tokens, { modeSelector }),
  "tokens.scss": (tokens) => renderScssVariables(tokens),
  "tailwind.css": (tokens, modeSelector) => renderTailwindTheme(tokens, { modeSelector }),
  "tokens.dtcg.json": (tokens) => renderDtcgJson(tokens)
};

export const renderTokenFiles = (tokens: DesignToken[], { modeSelector, only = [...tokenFileNames] }: ExportTokensOptions): TokenFiles =>
  Object.fromEntries(only.map((name) => [name, renderers[name](tokens, modeSelector)]));

const entriesOf = (files: TokenFiles) => Object.entries(files) as Array<[TokenFileName, string]>;

async function prepareTokenFiles(options: ExportTokensOptions): Promise<PreparedTokenFiles> {
  const { inputPath, tokens } = await readPluginTokens(options.input);
  return {
    inputPath,
    outputPath: resolveOutputDirectory(options.output),
    files: renderTokenFiles(tokens, options)
  };
}

async function writeTokenFiles(outputPath: string, files: TokenFiles): Promise<void> {
  try {
    await mkdir(outputPath, { recursive: true });
  } catch {
    throw new Error(`Cannot create output directory: ${outputPath}`);
  }
  await writeFilesAtomically(
    entriesOf(files).map(([filename, contents]) => ({ path: join(outputPath, filename), contents })),
    (path) => new Error(`Cannot write token file: ${path}`)
  );
}

export async function exportTokenFiles(options: ExportTokensOptions, log = console.log) {
  const result = await prepareTokenFiles(options);
  if (options.dryRun) {
    log(`Input: ${result.inputPath}`);
    log(`Output: ${result.outputPath}`);
    log("Would generate:");
    for (const [filename] of entriesOf(result.files)) log(`- ${filename}`);
    return result;
  }
  await writeTokenFiles(result.outputPath, result.files);
  log(`Generated token files in: ${result.outputPath}`);
  return result;
}

export async function checkTokenFiles(options: Omit<ExportTokensOptions, "dryRun">, log = console.log): Promise<0 | 1> {
  const result = await prepareTokenFiles(options);
  const outdated: string[] = [];
  for (const [filename, expected] of entriesOf(result.files)) {
    const path = join(result.outputPath, filename);
    let contents: string;
    try {
      contents = await readFile(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        outdated.push(`- ${filename}: missing`);
        continue;
      }
      throw new Error(`Cannot read token file: ${path}`);
    }
    if (contents !== expected) outdated.push(`- ${filename}: changed`);
  }
  if (outdated.length === 0) {
    log("Token files are up to date.");
    return 0;
  }
  log("Token files are not up to date:");
  for (const message of outdated) log(message);
  return 1;
}
