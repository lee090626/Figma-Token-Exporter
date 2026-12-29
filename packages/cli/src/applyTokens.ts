import { mkdir, readFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { diffTokens, outputNames, renderTokensJson, withoutCollections, type DesignToken } from "@lee090626/core";
import { deprecations, warnDeprecations } from "./deprecations.js";
import { exportTokenFiles, parsePluginTokens, renderTokenFiles, tokenFileNames } from "./exportTokens.js";
import { usageFinder, type Usage } from "./findUsages.js";
import { readSourceFiles } from "./projectFiles.js";
import type { Settings } from "./runDefaultWorkflow.js";
import { writeFilesAtomically } from "./writeFiles.js";

/** Tokens of the current tokens.json. Empty when there is none. */
export async function readPrevious(path: string): Promise<DesignToken[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Cannot read input file: ${path}`);
  }
  try {
    return parsePluginTokens(text, path);
  } catch {
    throw new Error(`${path} was not made by the Figma Plugin, so it was not replaced.\nMove it, or set another "input" in figma-token.config.json.`);
  }
}

const maxListed = 20;
const maxUsages = 100;

/** Information only: the design is right even when code still has to follow it. */
async function logUsages(previous: DesignToken[], tokens: DesignToken[], settings: Settings, cwd: string, log: (message: string) => void): Promise<void> {
  // Excluded collections never had names in the generated files.
  const current = withoutCollections(tokens, settings.exclude);
  // By name, because a token can also get a new name when only its type changes.
  const nameOf = (token: DesignToken) => { const { scss, theme } = outputNames(token); return [scss, ...theme].join("\0"); };
  const names = new Set(current.map(nameOf));
  const removed = withoutCollections(previous, settings.exclude).filter((token) => !names.has(nameOf(token)));
  if (!removed.length) return;
  const findUsages = usageFinder(removed, current, settings.only ?? tokenFileNames);
  const usages: Usage[] = [];
  for await (const file of readSourceFiles(cwd, settings.output)) for (const usage of findUsages(file)) usages.push(usage);
  if (!usages.length) {
    log("No code uses the removed tokens. Names built at runtime are not checked.");
    return;
  }
  log(`${usages.length} place(s) still use removed tokens:`);
  for (const { path, line, text } of usages.slice(0, maxUsages)) log(`- ${path}:${line} ${text}`.replace(/\p{Cc}/gu, ""));
  if (usages.length > maxUsages) log(`- and ${usages.length - maxUsages} more`);
}

export interface ApplyOptions {
  settings: Settings;
  cwd: string;
  dryRun?: boolean;
}

/** Shows what changed, then replaces tokens.json and generates the files. */
export async function applyTokens(previous: DesignToken[], tokens: DesignToken[], { settings, cwd, dryRun = false }: ApplyOptions, log: (message: string) => void): Promise<void> {
  const inputPath = settings.input;
  const changes = diffTokens(previous, tokens);
  log(changes.length ? `${changes.length} token(s) changed:` : "No tokens changed.");
  for (const { type, token } of changes.slice(0, maxListed)) log(`- ${type} ${token.path.join("/").replace(/\p{Cc}/gu, "")}`);
  if (changes.length > maxListed) log(`- and ${changes.length - maxListed} more`);
  // Render before writing, so tokens that cannot be exported do not replace a working file.
  renderTokenFiles(tokens, settings);
  warnDeprecations(deprecations(settings));
  if (dryRun) return logUsages(previous, tokens, settings, cwd, log);

  await mkdir(dirname(inputPath), { recursive: true });
  await writeFilesAtomically([{ path: inputPath, contents: renderTokensJson(tokens) }], (path) => new Error(`Cannot write token file: ${path}`));
  log(`Saved ${relative(cwd, inputPath)}`);
  await exportTokenFiles(settings, log);
  await logUsages(previous, tokens, settings, cwd, log);
}
