import { mkdir } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { diffTokens, outputNames, renderTokensJson, withoutCollections, type DesignToken } from "@lee090626/core";
import { exportTokenFiles, parsePluginTokens, renderTokenFiles, tokenFileNames } from "./exportTokens.js";
import { printable, readText, writeFilesAtomically } from "./files.js";
import { usageFinder } from "./findUsages.js";
import { readSourceFiles } from "./projectFiles.js";
import type { Settings } from "./runDefaultWorkflow.js";

type Log = (message: string) => void;

/** Tokens of the current tokens.json. Empty when there is none. */
export async function readPrevious(path: string): Promise<DesignToken[]> {
  const text = await readText(path, `Cannot read input file: ${path}`);
  if (text === undefined) return [];
  try {
    return parsePluginTokens(text, path);
  } catch {
    throw new Error(`${path} was not made by the Figma Plugin, so it was not replaced.\nMove it, or set another "input" in figma-token.config.json.`);
  }
}

function logList(lines: string[], max: number, log: Log): void {
  for (const line of lines.slice(0, max)) log(`- ${printable(line)}`);
  if (lines.length > max) log(`- and ${lines.length - max} more`);
}

/** Information only: the design is right even when code still has to follow it. */
async function logUsages(before: DesignToken[], after: DesignToken[], settings: Settings, cwd: string, log: Log): Promise<void> {
  // Excluded collections never had names in the generated files.
  const [previous, current] = [before, after].map((tokens) => withoutCollections(tokens, settings.exclude));
  // By name, because a token can also get a new name when only its type changes.
  const nameOf = (token: DesignToken) => { const { scss, theme } = outputNames(token); return [scss, ...theme].join("\0"); };
  const names = new Set(current.map(nameOf));
  const removed = previous.filter((token) => !names.has(nameOf(token)));
  if (!removed.length) return;
  const findUsages = usageFinder(removed, current, settings.only ?? tokenFileNames);
  const usages: string[] = [];
  for await (const file of readSourceFiles(cwd, settings.output)) for (const { line, text } of findUsages(file)) usages.push(`${file.path}:${line} ${text}`);
  log(usages.length ? `${usages.length} place(s) still use removed tokens:` : "No code uses the removed tokens. Names built at runtime are not checked.");
  logList(usages, 100, log);
}

/** Shows what changed, then replaces tokens.json and generates the files. */
export async function applyTokens(previous: DesignToken[], tokens: DesignToken[], { settings, cwd, dryRun }: { settings: Settings; cwd: string; dryRun?: boolean }, log: Log): Promise<void> {
  const changes = diffTokens(previous, tokens);
  log(changes.length ? `${changes.length} token(s) changed:` : "No tokens changed.");
  logList(changes.map(({ type, token }) => `${type} ${token.path.join("/")}`), 20, log);
  // Render before writing, so tokens that cannot be exported do not replace a working file.
  renderTokenFiles(tokens, settings);
  if (!dryRun) {
    await mkdir(dirname(settings.input), { recursive: true });
    await writeFilesAtomically([[settings.input, renderTokensJson(tokens)]]);
    log(`Saved ${relative(cwd, settings.input)}`);
    await exportTokenFiles(settings, log);
  }
  await logUsages(previous, tokens, settings, cwd, log);
}
