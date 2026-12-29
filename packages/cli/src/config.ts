import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFileNames, type TokenFileName } from "./exportTokens.js";

export const configFileName = "figma-token.config.json";

/** Paths are relative to the folder that holds the config file. */
export interface Config {
  input?: string;
  out?: string;
  files?: TokenFileName[];
  modeSelector?: string;
}

const stringKeys = ["input", "out", "modeSelector"] as const;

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

  const { $schema: _, files, ...rest } = raw as Record<string, unknown>;
  const config: Config = {};
  for (const [key, value] of Object.entries(rest)) {
    const known = stringKeys.find((name) => name === key);
    if (!known) throw new Error(`Unknown option in ${configFileName}: ${key}. Choose from ${[...stringKeys, "files"].join(", ")}`);
    if (typeof value !== "string" || !value) throw new Error(`"${key}" in ${configFileName} must be a non-empty string`);
    config[known] = value;
  }
  if (files !== undefined) {
    if (!Array.isArray(files) || !files.every((name) => typeof name === "string")) throw new Error(`"files" in ${configFileName} must be a list of file names`);
    config.files = parseFileNames(files.join(","));
  }
  return config;
}
