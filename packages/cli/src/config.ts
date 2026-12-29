import { join } from "node:path";
import type { DtcgFormat, LengthUnit } from "@lee090626/core";
import { parseFileNames, type TokenFileName } from "./exportTokens.js";
import { readText } from "./files.js";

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

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const isFilledText = (value: unknown) => typeof value === "string" && value !== "";
const oneOf = (...choices: string[]) => ({ accepts: (value: unknown) => choices.includes(value as string), expected: choices.map((name) => `"${name}"`).join(" or ") });
const text = { accepts: isFilledText, expected: "a non-empty string" };
const rules: Record<keyof Config, { accepts: (value: unknown) => boolean; expected: string }> = {
  input: text,
  out: text,
  modeSelector: text,
  files: { accepts: isTextList, expected: "a list of file names" },
  unit: oneOf("px", "rem"),
  dtcg: oneOf("2025.10", "legacy"),
  exclude: { accepts: isTextList, expected: "a list of collection names" }
};

/** Returns an empty config when the file does not exist. */
export async function readConfig(cwd: string): Promise<Config> {
  const json = await readText(join(cwd, configFileName), `Cannot read ${configFileName}`);
  if (json === undefined) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(`Invalid JSON: ${configFileName}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${configFileName} must hold an object`);

  const { $schema: _, ...config } = raw as Config & { $schema?: unknown };
  const unknown = Object.keys(config).find((key) => !Object.hasOwn(rules, key));
  if (unknown !== undefined) throw new Error(`Unknown option in ${configFileName}: ${unknown}. Choose from ${Object.keys(rules).join(", ")}`);
  for (const [key, { accepts, expected }] of Object.entries(rules)) {
    if (Object.hasOwn(config, key) && !accepts(config[key as keyof Config])) throw new Error(`"${key}" in ${configFileName} must be ${expected}`);
  }
  return config.files ? { ...config, files: parseFileNames(config.files.join(",")) } : config;
}
