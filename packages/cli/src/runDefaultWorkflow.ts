import { relative, resolve } from "node:path";
import { readConfig } from "./config.js";
import { deprecations, warnDeprecations } from "./deprecations.js";
import {
  checkTokenFiles,
  defaultInputFile,
  defaultOutputDirectory,
  exportTokenFiles,
  parseFileNames
} from "./exportTokens.js";

export interface DefaultWorkflowOptions {
  out?: string;
  dryRun?: boolean;
  check?: boolean;
  modeSelector?: string;
  only?: string;
}

export function defaultInputError(error: unknown, inputPath: string, cwd: string): never {
  const path = relative(cwd, inputPath);
  if (error instanceof Error && error.message.startsWith("Input file not found:")) {
    throw new Error(`Expected token file: ./${path}\nProvide another file with: figma-token <input>\nOr copy tokens in the Figma Plugin and run: figma-token paste`);
  }
  throw error;
}

export type Settings = Awaited<ReturnType<typeof resolveSettings>>;

/** Options from the command line win over figma-token.config.json, which wins over the defaults. */
export async function resolveSettings(input: string | undefined, options: DefaultWorkflowOptions, cwd: string) {
  const config = await readConfig(cwd);
  return {
    input: resolve(cwd, input ?? config.input ?? defaultInputFile(cwd)),
    output: resolve(cwd, options.out ?? config.out ?? defaultOutputDirectory(cwd)),
    modeSelector: options.modeSelector ?? config.modeSelector,
    unit: config.unit,
    dtcg: config.dtcg,
    exclude: config.exclude,
    only: options.only === undefined ? config.files : parseFileNames(options.only)
  };
}

export async function runDefaultWorkflow(input: string | undefined, options: DefaultWorkflowOptions, cwd = process.cwd()): Promise<0 | 1 | undefined> {
  if (options.check && options.dryRun) {
    throw new Error("--check and --dry-run cannot be used together.");
  }

  const settings = await resolveSettings(input, options, cwd);

  warnDeprecations(deprecations(settings));
  try {
    if (options.check) return await checkTokenFiles(settings);
    await exportTokenFiles({ ...settings, dryRun: options.dryRun });
  } catch (error) {
    if (!input) return defaultInputError(error, settings.input, cwd);
    throw error;
  }
}
