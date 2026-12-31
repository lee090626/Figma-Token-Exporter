import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { renderTokensJson } from "@lee090626/core";
import { configFileName, readConfig, type Config } from "./config.js";
import { parsePluginTokens, tokenFileNames, type TokenFileName } from "./exportTokens.js";
import { exists, readText } from "./files.js";
import { pinFor } from "./init.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";

/** Where sync kept its state in 1.x. */
const snapshotPath = ".figma-token/snapshot.json";

const cli = String.raw`figma-token(?:@[\w.^~-]+)?`;
const argument = String.raw`(?:"?\$\{\{[^}\n]*\}\}"?|'[^'\n]*'|[\w./:@=,-]+)`;
const movableSync = new RegExp(String.raw`(${cli}[ \t]+sync)((?:[ \t]+${argument})*)(?=[ \t]*(?:$|["&|;\n\r]))`, "gm");
const anySync = new RegExp(String.raw`${cli}[ \t]+sync\b[^\n&;|"]*`, "g");
/** Commands in another folder, or with options on the next lines, cannot be moved from here. */
const elsewhere = /working-directory:|\b(?:cd|pushd)[ \t]|figma-token[^\n]*[ \t]sync\b[^\n]*\n[ \t]*--\w/;
/** An input file or an option that changes the generated files, which a config does not tell. */
const ownOptions = new RegExp(String.raw`${cli}[ \t]+(?:(?!(?:init|paste|scan|migrate)\b)[\w./"'$]|[^\n&|;]*--(?:out|only|mode-selector)\b)`);
/** Anything else in front, such as "pnpm --filter web exec", may run the command somewhere else. */
const runsHere = /(?:^[ \t]*-?|[:"&|;])[ \t]*(?:(?:npx|bunx|yarn(?: dlx)?|pnpm(?: exec| dlx)?)(?: --yes| -y)?[ \t]+)?$/;
/** Commands that write files by the config or its defaults. */
const otherCommand = new RegExp(String.raw`${cli}(?![\w./-])(?![ \t]+(?:scan|migrate)\b)`);

interface SyncCommand {
  input?: string;
  out: string;
  file: TokenFileName;
  modeSelector?: string;
  /** False when the command names no file, folder, or selector. */
  hasOptions: boolean;
  /** Options that sync keeps. */
  kept: string[];
  /** Those that tell which Figma file it reads. */
  source: string;
}

/** Undefined when the options have no counterpart in the config file. */
function parseSync(text: string): SyncCommand | undefined {
  const words = text.match(new RegExp(argument, "g")) ?? [];
  const options: Record<string, string> = { "--format": "tokens-json", "--output": "tokens.json", "--export-name": "theme" };
  const known = [...Object.keys(options), "--mode-selector", "--snapshot"];
  const kept: string[] = [];
  const credentials: string[] = [];
  let hasOptions = false;
  for (let index = 0; index < words.length; index++) {
    const [name, inline] = words[index].split(/=(.*)/s);
    if (name === "--check" || name === "--dry-run") { kept.push(name); continue; }
    const value = inline ?? words[++index];
    if (value === undefined) return undefined;
    if (name === "--figma-token" || name === "--file-key") {
      kept.push(name, value);
      credentials.push(name, value);
    } else if (known.includes(name)) {
      hasOptions = true;
      options[name] = value.replace(/^'(.*)'$/, "$1");
    } else return undefined;
  }
  // "variables-css" writes variables.css.
  const file = tokenFileNames.find((name) => name.replaceAll(".", "-") === options["--format"]);
  const output = posix.normalize(options["--output"]);
  if (!file || options["--export-name"] !== "theme" || (file !== "tokens.json" && basename(output) !== file)) return undefined;
  return { ...(file === "tokens.json" ? { input: output } : {}), out: dirname(output), file, modeSelector: options["--mode-selector"], hasOptions, kept, source: credentials.join(" ") };
}

/** One config that gives the same files as the sync commands, or undefined when there is none. */
function mergeConfigs(current: Config | undefined, commands: SyncCommand[]): Config | undefined {
  const writesTokens = commands.filter(({ input }) => input !== undefined);
  // tokens.json is the input that sync always writes, so it needs no entry next to other files.
  const outputs = commands.filter(({ input }) => input === undefined);
  if (current) {
    // The config already decides what other commands write, so the sync commands have to agree with it.
    const input = posix.normalize(current.input ?? "tokens.json");
    const out = posix.normalize(current.out ?? "figma-token-output");
    const agrees = writesTokens.every((item) => item.input === input)
      && outputs.every((item) => item.out === out && item.modeSelector === current.modeSelector && (current.files ?? tokenFileNames).includes(item.file))
      // sync did not read these before.
      && (!outputs.length || ((current.unit ?? "px") === "px" && !current.exclude?.length && current.dtcg !== "2025.10"));
    return agrees ? current : undefined;
  }
  const decisive = outputs.length ? outputs : writesTokens;
  const isSame = (values: unknown[]) => new Set(values).size <= 1;
  if (![writesTokens.map(({ input }) => input), decisive.map(({ out }) => out), decisive.map(({ modeSelector }) => modeSelector)].every(isSame)) return undefined;
  const [{ out, modeSelector }] = decisive;
  const files = tokenFileNames.filter((name) => decisive.some(({ file }) => file === name));
  return { ...(writesTokens.length ? { input: writesTokens[0].input } : {}), out, files, ...(modeSelector === undefined ? {} : { modeSelector }) };
}

/** True when package.json asks for a figma-token that does not know a config in sync yet, which came with 1.5. */
function hasOldDependency(text: string): boolean {
  const { dependencies, devDependencies } = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
  const [, major, minor = 0] = /^[~^]?(\d+)(?:\.(\d+))?/.exec(devDependencies?.["figma-token"] ?? dependencies?.["figma-token"] ?? "") ?? [];
  return major !== undefined && (Number(major) < 1 || (Number(major) === 1 && Number(minor) < 5));
}

/** Changes the config and workflows so that 2.0 gives the same files as 1.x. */
export async function migrate({ dryRun, generate, version, cwd = process.cwd() }: { dryRun?: boolean; generate?: boolean; version: string; cwd?: string }, log = console.log): Promise<void> {
  const read = (path: string) => readText(join(cwd, path), `Cannot read ${path}`);
  const isThere = (path: string) => exists(join(cwd, path));
  const current = await readConfig(cwd);
  const configText = await read(configFileName);
  const hasConfig = configText !== undefined;
  const hasSnapshot = await isThere(snapshotPath);

  // Workflows and package.json are the places where a project runs the CLI.
  const workflows = (await readdir(join(cwd, ".github", "workflows")).catch(() => [])).filter((name) => /\.ya?ml$/.test(name)).sort();
  const commandFiles: Array<{ path: string; text: string }> = [];
  for (const path of ["package.json", ...workflows.map((name) => join(".github", "workflows", name))]) {
    const text = await read(path).catch(() => undefined);
    if (text?.includes("figma-token")) commandFiles.push({ path, text });
  }

  // 1. One config for all sync commands, or the reason to leave them to the user.
  const syncs = commandFiles.flatMap(({ path, text }) => [...text.matchAll(anySync)].map((match) => ({ path, text, command: match[0], before: text.slice(text.lastIndexOf("\n", match.index) + 1, match.index) })));
  const syncFiles = commandFiles.filter(({ path }) => syncs.some((item) => item.path === path));
  const parsed = syncFiles.flatMap(({ text }) => [...text.matchAll(movableSync)].map((match) => parseSync(match[2])));
  const commands = parsed.filter((item) => item !== undefined);
  const areAllKnown = commands.length === syncs.length;
  // Without its own options, sync already reads the config when there is one.
  const toMove = commands.filter(({ hasOptions }) => hasOptions || !hasConfig || hasSnapshot);
  const byHand: string[] = [];
  let merged: Config | undefined;
  if (toMove.length || !areAllKnown) {
    const packageText = syncFiles.length ? commandFiles.find(({ path }) => path === "package.json")?.text : undefined;
    const usesDefaults = commandFiles.some(({ text }) => otherCommand.test(text.replace(anySync, "").replace(/"figma-token"\s*:/g, "")));
    const hasOwnTokens = await isThere("tokens.json") && !toMove.some(({ input }) => input === "tokens.json");
    const fileKeys = new Set(syncFiles.flatMap(({ text }) => [...text.matchAll(/FIGMA_FILE_KEY["']?[ \t]*[:=][ \t]*([^\n]*)/g)].map((match) => match[1].trim())));
    const canMove = areAllKnown
      && syncs.every(({ text, before }) => !elsewhere.test(text) && runsHere.test(before))
      // One command now writes every file, so all have to read the same Figma file.
      && new Set(commands.map(({ source }) => source)).size === 1 && fileKeys.size <= 1
      // Without a config, these use the defaults and another tokens.json, which a new config would change.
      && (hasConfig || (!usesDefaults && !hasOwnTokens));
    if (packageText && hasOldDependency(packageText)) byHand.push("package.json has an older figma-token. Run npm install -D figma-token@latest, then migrate again.");
    else if (canMove) merged = mergeConfigs(hasConfig ? current : undefined, toMove);
    if (!merged) byHand.push(
      `These commands do not fit one config file. Set "input", "out", and "files" in ${configFileName}, run "figma-token sync" without them, then migrate again:`,
      ...syncs.map(({ path, command }) => `  ${path}: ${command.replace(/(--figma-token[= ]+)[^\s$"]+/g, "$1***").trim()}`)
    );
  }

  // 2. The config itself.
  const changes: string[] = [];
  const writes: Array<[path: string, contents: string]> = [];
  const next: Config = { ...(merged ?? current) };
  const writesDtcg = next.files ? next.files.includes("tokens.dtcg.json") : hasConfig || commandFiles.length > 0 || await isThere("figma-token-output/tokens.dtcg.json");
  // A new config would change what the commands left for the user do.
  if (writesDtcg && (hasConfig || !byHand.length)) next.dtcg ??= "legacy";
  const raw: Record<string, unknown> = JSON.parse(configText ?? "{}");
  const changed = Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(raw[key]));
  if (changed.length) {
    writes.push([configFileName, `${JSON.stringify({ ...raw, ...next }, null, 2)}\n`]);
    changes.push(`${hasConfig ? "Update" : "Create"} ${configFileName}: ${changed.map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(", ")}`);
  }

  // 3. The commands.
  for (const { path, text } of commandFiles) {
    let contents = text;
    if (merged) contents = contents
      .replace(movableSync, (_, command: string, options: string) => [command, ...(parseSync(options)?.kept ?? [])].join(" "))
      // Several commands that wrote one file each are now the same command.
      .replace(/((?:npx (?:--yes |-y )?)?figma-token(?:@[\w.^~-]+)? sync[^&|;"\n]*?)(?:\s*&&\s*\1)+(?=\s*(?:$|[&|;"\n]))/gm, "$1");
    // A newer version would no longer know the options that are left.
    if (path !== "package.json" && !byHand.length) contents = contents.replace(/(npx (?:--yes |-y )?figma-token)@[\^~]?(\d+)[\w.-]*/g, (whole, command: string, major: string) =>
      Number(major) > Number.parseInt(version, 10) ? whole : `${command}@${pinFor(version)}`);
    if (contents === text) continue;
    writes.push([path, contents]);
    changes.push(`Update ${path}`);
  }

  // 4. sync now compares with tokens.json, which commands for other files never wrote. The snapshot holds the same tokens.
  const input = next.input ?? "tokens.json";
  const needsTokens = merged !== undefined && !await isThere(input);
  if (needsTokens && hasSnapshot) {
    writes.push([input, renderTokensJson(parsePluginTokens(await read(snapshotPath) ?? "", snapshotPath))]);
    changes.push(`Create ${input} from ${snapshotPath}`);
  }
  const removesSnapshot = !byHand.length && (merged !== undefined || hasConfig) && hasSnapshot;
  if (removesSnapshot) changes.push(`Delete ${snapshotPath}, which sync no longer needs`);

  // The tokens are there once the files below are written. Without them, only sync can create them.
  const hasTokens = await isThere(input) || (needsTokens && hasSnapshot);
  // Without a folder in the config, the project may name it in its own command.
  const hasFolder = next.out !== undefined || await isThere("figma-token-output");
  const hasOwnOptions = commandFiles.some(({ text }) => ownOptions.test(text.replace(anySync, "")));
  const generates = Boolean(generate) && !byHand.length && hasTokens && hasFolder && !hasOwnOptions;
  if (!changes.length && !byHand.length) {
    log("Nothing to change: this project works with 2.0.");
    if (!generate) return;
  }
  if (changes.length) log([dryRun ? "Would change:" : "Changed:", ...changes.map((change) => `- ${change}`)].join("\n"));
  if (byHand.length) log(["Change by hand:", ...byHand].join("\n"));
  if (needsTokens && !hasSnapshot) log(`Then run "npx figma-token sync" once and commit ${input}, which "sync --check" now compares with Figma.`);
  else if (generates) log(dryRun ? "Would generate the files again." : "Generating the files again. Commit the result.");
  else if (generate && hasOwnOptions && !byHand.length) log("Not generated, because this project passes its own options to figma-token. Run that command once and commit the result.");
  else if (!byHand.length) log('Then run "npx figma-token" once and commit the result. A generated tokens.json gets the 2.0 format.');
  if (dryRun) return;
  for (const [path, contents] of writes) {
    await mkdir(dirname(join(cwd, path)), { recursive: true });
    await writeFile(join(cwd, path), contents);
  }
  if (removesSnapshot) await rm(join(cwd, snapshotPath));
  if (generates) await runDefaultWorkflow(undefined, {}, cwd);
}
