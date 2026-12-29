import { appendFile } from "node:fs/promises";
import { relative } from "node:path";
import { diffTokens, keepStyles, normalizeFigmaVariables, type DesignToken, type UnsupportedReason } from "@lee090626/core";
import { applyTokens, readPrevious } from "./applyTokens.js";
import { checkTokenFiles } from "./exportTokens.js";
import { fetchFigmaVariables } from "./figma/fetchFigmaVariables.js";
import { resolveSettings } from "./runDefaultWorkflow.js";

export interface SyncOptions {
  dryRun?: boolean;
  check?: boolean;
  figmaToken?: string;
  fileKey?: string;
  cwd?: string;
}

function skippedMessage(name: string, reason: UnsupportedReason, collection?: string): string {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return reason === "unclassified-float" ? `unclassified FLOAT variable skipped: ${name}${suffix}` : `unsupported type skipped: ${name}${suffix}`;
}

function aliasSkippedMessage(name: string, reason: "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch", collection?: string): string {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return `alias ${reason.replace(/^alias-/, "").replace(/-/g, " ")} skipped: ${name}${suffix}`;
}

async function readVariables({ fileKey, figmaToken }: Pick<SyncOptions, "fileKey" | "figmaToken">, warn: (message: string) => void): Promise<DesignToken[]> {
  if (!fileKey || !figmaToken) throw new Error("Set FIGMA_TOKEN and FIGMA_FILE_KEY.");
  return normalizeFigmaVariables(await fetchFigmaVariables(fileKey, figmaToken), {
    onUnsupported: (name, reason, collection) => warn(skippedMessage(name, reason, collection)),
    onAliasWarning: (name, reason, collection) => warn(aliasSkippedMessage(name, reason, collection))
  });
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

/** Reads variables from Figma and does what "paste" does with them. */
export async function sync({ dryRun, check, cwd = process.cwd(), ...source }: SyncOptions, log = console.log, warn = console.warn): Promise<0 | 1 | undefined> {
  if (check && dryRun) throw new Error("--check and --dry-run cannot be used together.");
  const settings = await resolveSettings(undefined, {}, cwd);
  const variables = await readVariables(source, warn);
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
