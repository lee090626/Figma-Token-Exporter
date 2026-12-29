import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DtcgFormat, LengthUnit } from "@lee090626/core";
import { parseFileNames, type TokenFileName } from "./exportTokens.js";

export const configFileName = "figma-token.config.json";

/** Paths are relative to the folder that holds the config file. */
export interface Config {
  input?: string;
  out?: string;
  files?: TokenFileName[];
  modeSelector?: string;
  /** Unit for sizes, spacing, and text. Borders and shadows stay px. */
  unit?: LengthUnit;
  /** Format of tokens.dtcg.json. */
  dtcg?: DtcgFormat;
  /** Figma collections to leave out of the generated files. */
  exclude?: string[];
}

const stringKeys = ["input", "out", "modeSelector"] as const;
const units: readonly LengthUnit[] = ["px", "rem"];
const dtcgFormats: readonly DtcgFormat[] = ["2025.10", "legacy"];
const optionNames = [...stringKeys, "files", "unit", "dtcg", "exclude"];

function parseChoice<T extends string>(key: string, value: unknown, choices: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  const choice = choices.find((name) => name === value);
  if (!choice) throw new Error(`"${key}" in ${configFileName} must be ${choices.map((name) => `"${name}"`).join(" or ")}`);
  return choice;
}

/** Returns an empty config when the file does not exist. */
export async function readConfig(cwd: string): Promise<Config> {
  let text: string;
  try {
    text = await readFile(join(cwd, configFileName), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`Cannot read ${configFileName}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON: ${configFileName}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${configFileName} must hold an object`);

  const { $schema: _, files, unit, dtcg, exclude, ...rest } = raw as Record<string, unknown>;
  const config: Config = {};
  for (const [key, value] of Object.entries(rest)) {
    const known = stringKeys.find((name) => name === key);
    if (!known) throw new Error(`Unknown option in ${configFileName}: ${key}. Choose from ${optionNames.join(", ")}`);
    if (typeof value !== "string" || !value) throw new Error(`"${key}" in ${configFileName} must be a non-empty string`);
    config[known] = value;
  }
  if (files !== undefined) {
    if (!Array.isArray(files) || !files.every((name) => typeof name === "string")) throw new Error(`"files" in ${configFileName} must be a list of file names`);
    config.files = parseFileNames(files.join(","));
  }
  config.unit = parseChoice("unit", unit, units);
  config.dtcg = parseChoice("dtcg", dtcg, dtcgFormats);
  if (exclude !== undefined) {
    if (!Array.isArray(exclude) || !exclude.every((name) => typeof name === "string")) throw new Error(`"exclude" in ${configFileName} must be a list of collection names`);
    config.exclude = exclude;
  }
  return config;
}
