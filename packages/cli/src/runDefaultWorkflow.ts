import { relative, resolve } from "node:path";
import { readConfig } from "./config.js";
import { checkTokenFiles, defaultInputFile, defaultOutputDirectory, exportTokenFiles, parseFileNames } from "./exportTokens.js";

export interface DefaultWorkflowOptions {
  out?: string;
  dryRun?: boolean;
  check?: boolean;
  modeSelector?: string;
  only?: string;
}

export function defaultInputError(error: unknown, inputPath: string, cwd: string): never {
  if (!(error instanceof Error && error.message.startsWith("Input file not found:"))) throw error;
  throw new Error(`Expected token file: ./${relative(cwd, inputPath)}\nProvide another file with: figma-token <input>\nOr copy tokens in the Figma Plugin and run: figma-token paste`);
}

export type Settings = Awaited<ReturnType<typeof resolveSettings>>;

/** Options from the command line win over figma-token.config.json, which wins over the defaults. */
export async function resolveSettings(cwd: string, input?: string, options: DefaultWorkflowOptions = {}) {
  const { input: configInput, out, files, ...config } = await readConfig(cwd);
  return {
    ...config,
    input: resolve(cwd, input ?? configInput ?? defaultInputFile(cwd)),
    output: resolve(cwd, options.out ?? out ?? defaultOutputDirectory(cwd)),
    modeSelector: options.modeSelector ?? config.modeSelector,
    only: options.only === undefined ? files : parseFileNames(options.only)
  };
}

export function rejectCheckWithDryRun({ check, dryRun }: DefaultWorkflowOptions): void {
  if (check && dryRun) throw new Error("--check and --dry-run cannot be used together.");
}

export async function runDefaultWorkflow(input: string | undefined, options: DefaultWorkflowOptions, cwd = process.cwd()): Promise<0 | 1 | undefined> {
  rejectCheckWithDryRun(options);
  const settings = await resolveSettings(cwd, input, options);
  try {
    if (options.check) return await checkTokenFiles(settings);
    await exportTokenFiles({ ...settings, dryRun: options.dryRun });
  } catch (error) {
    if (input) throw error;
    defaultInputError(error, settings.input, cwd);
  }
}
