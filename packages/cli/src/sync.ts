import { appendFile } from "node:fs/promises";
import { relative } from "node:path";
import { diffTokens, keepStyles, normalizeFigmaVariables, skippedMessage, type SkipReason } from "@lee090626/core";
import { applyTokens, readPrevious } from "./applyTokens.js";
import { checkTokenFiles } from "./exportTokens.js";
import { fetchFigmaVariables } from "./figma/fetchFigmaVariables.js";
import { firstRunSetUp, type FirstRunOptions } from "./firstRun.js";
import { rejectCheckWithDryRun, resolveSettings } from "./runDefaultWorkflow.js";

export interface SyncOptions extends FirstRunOptions {
  dryRun?: boolean;
  check?: boolean;
  figmaToken?: string;
  fileKey?: string;
  cwd?: string;
}

/** Reads variables from Figma and does what "paste" does with them. */
export async function sync({ dryRun, check, figmaToken, fileKey, cwd = process.cwd(), ...firstRun }: SyncOptions, log = console.log, warn = console.warn): Promise<0 | 1 | undefined> {
  rejectCheckWithDryRun({ check, dryRun });
  if ((check || dryRun) && (firstRun.init || firstRun.ci)) throw new Error("--check and --dry-run cannot be used with --init or --ci.");
  let settings = await resolveSettings(cwd);
  if (!fileKey || !figmaToken) throw new Error("Set FIGMA_TOKEN and FIGMA_FILE_KEY.");
  const warnSkipped = (name: string, reason: SkipReason, collection?: string) => warn(skippedMessage(name, reason, collection));
  const variables = normalizeFigmaVariables(await fetchFigmaVariables(fileKey, figmaToken), { onUnsupported: warnSkipped, onAliasWarning: warnSkipped });
  const finish = await firstRunSetUp(firstRun, cwd, log, { fromFigma: true })();
  settings = await resolveSettings(cwd);
  const previous = await readPrevious(settings.input);
  const tokens = keepStyles(previous, variables);
  if (!check) {
    await applyTokens(previous, tokens, { settings, cwd, dryRun }, log);
    await finish();
    return undefined;
  }

  const changes = diffTokens(previous, tokens).map(({ type, token }) => ({ type, path: token.path.join("/") }));
  const input = relative(cwd, settings.input);
  const status = changes.length ? `Out of date with Figma: ${input} (${changes.length} token(s) changed)` : `✓ Up to date with Figma: ${input}`;
  log(status);
  for (const { type, path } of changes) log(`- ${type} ${path}`);
  const filesCode = previous.length ? await checkTokenFiles(settings, log) : 1;
  const isOutdated = changes.length > 0 || filesCode === 1;
  const fix = "npx figma-token sync";
  if (isOutdated) log(`Fix: ${fix}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, [
    "### Figma token drift", "", status, "",
    ...(changes.length ? ["| Change | Token |", "| --- | --- |", ...changes.map(({ type, path }) => `| ${type} | \`${path}\` |`), ""] : []),
    ...(isOutdated ? ["Fix:", "", "```bash", fix, "```", ""] : []),
    "<sub>Checked by [figma-token](https://www.npmjs.com/package/figma-token)</sub>", ""
  ].join("\n"));
  return isOutdated ? 1 : 0;
}
