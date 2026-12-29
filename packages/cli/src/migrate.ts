import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { renderTokensJson } from "@lee090626/core";
import { configFileName, readConfig, type Config } from "./config.js";
import { pinFor } from "./init.js";
import { parsePluginTokens, tokenFileNames, type TokenFileName } from "./exportTokens.js";

/** Where sync kept its state in 1.x. */
const defaultSnapshot = ".figma-token/snapshot.json";
const defaultOut = "figma-token-output";
const exists = (path: string) => access(path).then(() => true, () => false);

const fileByFormat: Record<string, TokenFileName> = {
  "tokens-json": "tokens.json",
  "theme-ts": "theme.ts",
  "variables-css": "variables.css",
  "tokens-scss": "tokens.scss",
  "tailwind-css": "tailwind.css",
  "tokens-dtcg-json": "tokens.dtcg.json"
};

const argument = String.raw`(?:"?\$\{\{[^}\n]*\}\}"?|'[^'\n]*'|[\w./:@=,-]+)`;
const syncCommand = new RegExp(String.raw`(figma-token(?:@[\w.^~-]+)?[ \t]+sync)((?:[ \t]+${argument})*)(?=[ \t]*(?:$|["&|;\n\r]))`, "gm");
const anySync = /figma-token(?:@[\w.^~-]+)?[ \t]+sync\b[^\n&;|"]*/g;
/** Commands in another folder, or with options on the next lines, cannot be moved from here. */
const elsewhere = /working-directory:|\b(?:cd|pushd)[ \t]|figma-token[^\n]*[ \t]sync\b[^\n]*\n[ \t]*--\w/;
/** Anything else in front, such as "pnpm --filter web exec", may run the command somewhere else. */
const runsHere = /(?:^[ \t]*-?|[:"&|;])[ \t]*(?:(?:npx|bunx|yarn(?: dlx)?|pnpm(?: exec| dlx)?)(?: --yes| -y)?[ \t]+)?$/;
/** Commands that write files by the config or its defaults. */
const otherCommand = /figma-token(?:@[\w.^~-]+)?(?![\w./-])(?![ \t]+(?:scan|migrate)\b)/;

interface ParsedSync {
  config: { input?: string; out: string; files: [TokenFileName]; modeSelector?: string };
  /** Options that sync keeps. */
  rest: string[];
}

/** Undefined when the options have no counterpart in the config file. */
function parseSync(text: string): ParsedSync | undefined {
  const words = text.match(new RegExp(argument, "g")) ?? [];
  const options = new Map<string, string>();
  const rest: string[] = [];
  for (let index = 0; index < words.length; index++) {
    const [name, inline] = words[index].split(/=(.*)/s);
    if (name === "--check" || name === "--dry-run") { rest.push(name); continue; }
    const value = inline ?? words[++index];
    if (!name.startsWith("--") || value === undefined) return undefined;
    if (name === "--figma-token" || name === "--file-key") rest.push(name, value);
    else options.set(name, value.replace(/^'(.*)'$/, "$1"));
  }
  const known = ["--format", "--output", "--mode-selector", "--export-name", "--snapshot"];
  if ([...options.keys()].some((name) => !known.includes(name)) || (options.get("--export-name") ?? "theme") !== "theme") return undefined;
  const file = fileByFormat[options.get("--format") ?? "tokens-json"];
  const output = posix.normalize(options.get("--output") ?? "./tokens.json");
  if (!file || (file !== "tokens.json" && basename(output) !== file)) return undefined;
  const modeSelector = options.get("--mode-selector");
  return {
    config: { ...(file === "tokens.json" ? { input: output } : {}), out: dirname(output), files: [file], ...(modeSelector === undefined ? {} : { modeSelector }) },
    rest
  };
}

/** One config that gives the same files as the sync commands, or undefined when there is none. */
function mergeConfigs(current: Config, hasConfig: boolean, parsed: ParsedSync["config"][]): Config | undefined {
  const same = (values: Array<string | undefined>) => new Set(values).size <= 1;
  const writesTokens = parsed.filter((item) => item.input !== undefined);
  // tokens.json is the input that sync always writes, so it needs no entry next to other files.
  const outputs = parsed.filter((item) => item.input === undefined);
  if (hasConfig) {
    // The config already decides what other commands write, so the sync commands have to agree with it.
    const input = posix.normalize(current.input ?? "tokens.json");
    const out = posix.normalize(current.out ?? defaultOut);
    const agrees = writesTokens.every((item) => item.input === input)
      && outputs.every((item) => item.out === out && item.modeSelector === current.modeSelector && (!current.files || current.files.includes(item.files[0])))
      // sync did not read these before.
      && (outputs.length === 0 || ((current.unit ?? "px") === "px" && !current.exclude?.length && current.dtcg !== "2025.10"));
    return agrees ? current : undefined;
  }
  const decisive = outputs.length ? outputs : writesTokens;
  if (!same(writesTokens.map((item) => item.input)) || !same(decisive.map((item) => item.out)) || !same(decisive.map((item) => item.modeSelector))) return undefined;
  const [{ out, modeSelector }] = decisive;
  return {
    ...(writesTokens.length ? { input: writesTokens[0].input } : {}),
    out,
    files: tokenFileNames.filter((name) => decisive.some((item) => item.files[0] === name)),
    ...(modeSelector === undefined ? {} : { modeSelector })
  };
}

/** True when package.json asks for a figma-token that does not know a config in sync yet. */
function hasOldDependency(text: string): boolean {
  const { dependencies, devDependencies } = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
  const numbers = /^[~^]?(\d+)(?:\.(\d+))?/.exec(devDependencies?.["figma-token"] ?? dependencies?.["figma-token"] ?? "");
  if (!numbers) return false;
  const [major, minor] = [Number(numbers[1]), Number(numbers[2] ?? 0)];
  return major < 1 || (major === 1 && minor < 5);
}

/** Workflows and package.json, the places where a project runs the CLI. */
async function readCommandFiles(cwd: string): Promise<Array<{ path: string; text: string }>> {
  const folder = join(".github", "workflows");
  const workflows = (await readdir(join(cwd, folder)).catch(() => [] as string[])).filter((name) => /\.ya?ml$/.test(name)).sort();
  const files: Array<{ path: string; text: string }> = [];
  for (const path of ["package.json", ...workflows.map((name) => join(folder, name))]) {
    const text = await readFile(join(cwd, path), "utf8").catch(() => undefined);
    if (text?.includes("figma-token")) files.push({ path, text });
  }
  return files;
}

/** Changes the config and workflows so that 2.0 gives the same files as 1.x. */
export async function migrate({ dryRun = false, version, cwd = process.cwd() }: { dryRun?: boolean; version: string; cwd?: string }, log = console.log): Promise<void> {
  const current = await readConfig(cwd);
  const hasConfig = await exists(join(cwd, configFileName));
  const commandFiles = await readCommandFiles(cwd);
  const changes: string[] = [];
  const byHand: string[] = [];

  const syncFiles = commandFiles.filter(({ text }) => text.match(anySync));
  const commands = syncFiles.flatMap(({ text }) => [...text.matchAll(syncCommand)].map((match) => match[2]));
  const parsed = commands.map(parseSync);
  const total = syncFiles.reduce((count, { text }) => count + (text.match(anySync)?.length ?? 0), 0);
  const hasSnapshot = await exists(join(cwd, defaultSnapshot));
  // Without its own options, sync already reads the config when there is one.
  const readsConfig = hasConfig && !hasSnapshot;
  const configs = parsed.flatMap((item, index) => item && !(readsConfig && !/--(?!check|dry-run|figma-token|file-key)/.test(commands[index])) ? [item.config] : []);
  const packageText = commandFiles.find(({ path }) => path === "package.json")?.text;
  let merged: Config | undefined;
  if (configs.length || parsed.length !== total || parsed.includes(undefined)) {
    const plain = commandFiles.some(({ text }) => text.replace(anySync, "").replace(/"figma-token"\s*:/g, "").match(otherCommand));
    const ownTokens = await exists(join(cwd, "tokens.json")) && !configs.some((item) => item.input === "tokens.json");
    const sources = new Set(parsed.map((item) => item?.rest.filter((word) => word !== "--check" && word !== "--dry-run").join(" ")));
    const fileKeys = new Set(syncFiles.flatMap(({ text }) => [...text.matchAll(/FIGMA_FILE_KEY["']?[ \t]*[:=][ \t]*([^\n]*)/g)].map((match) => match[1].trim())));
    if (packageText && syncFiles.length && hasOldDependency(packageText)) {
      byHand.push("package.json has an older figma-token. Run npm install -D figma-token@latest, then migrate again.");
    } else if (
      parsed.length === total && !parsed.includes(undefined)
      && !syncFiles.some(({ text }) => elsewhere.test(text) || [...text.matchAll(anySync)].some(({ index }) => !runsHere.test(text.slice(text.lastIndexOf("\n", index) + 1, index))))
      // One command now writes every file, so all have to read the same Figma file.
      && sources.size === 1 && fileKeys.size <= 1
      // Without a config, these use the defaults and another tokens.json, which a new config would change.
      && (hasConfig || (!plain && !ownTokens))
    ) merged = mergeConfigs(current, hasConfig, configs);
    if (!merged) {
      byHand.push(`These commands do not fit one config file. Set "input", "out", and "files" in ${configFileName}, run "figma-token sync" without them, then migrate again:`);
      for (const { path, text } of syncFiles) for (const [command] of text.matchAll(anySync)) {
        byHand.push(`  ${path}: ${command.replace(/(--figma-token[= ]+)[^\s$"]+/g, "$1***").trim()}`);
      }
    }
  }

  const next: Config = { ...(merged ?? current) };
  const writesDtcg = next.files ? next.files.includes("tokens.dtcg.json") : hasConfig || commandFiles.length > 0 || await exists(join(cwd, defaultOut, "tokens.dtcg.json"));
  // A new config would change what the commands left for the user do.
  if (writesDtcg && !next.dtcg && (hasConfig || !byHand.length)) next.dtcg = "legacy";
  const configText = hasConfig ? await readFile(join(cwd, configFileName), "utf8") : undefined;
  const raw = configText === undefined ? {} : JSON.parse(configText) as Record<string, unknown>;
  const defined = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
  const newConfig = { ...raw, ...defined };
  const writes: Array<{ path: string; contents: string }> = [];
  if (JSON.stringify(newConfig) !== JSON.stringify(raw)) {
    writes.push({ path: configFileName, contents: `${JSON.stringify(newConfig, null, 2)}\n` });
    const changed = Object.keys(newConfig).filter((key) => JSON.stringify(newConfig[key]) !== JSON.stringify(raw[key]));
    changes.push(`${hasConfig ? "Update" : "Create"} ${configFileName}: ${changed.map((key) => `${key} = ${JSON.stringify(newConfig[key])}`).join(", ")}`);
  }

  for (const { path, text } of commandFiles) {
    let contents = text;
    if (merged) {
      contents = contents.replace(syncCommand, (_whole, command: string, options: string) => [command, ...(parseSync(options)?.rest ?? [])].join(" "));
      // Several commands that wrote one file each are now the same command.
      contents = contents.replace(/((?:npx (?:--yes |-y )?)?figma-token(?:@[\w.^~-]+)? sync[^&|;"\n]*?)(?:\s*&&\s*\1)+(?=\s*(?:$|[&|;"\n]))/gm, "$1");
    }
    // A newer version would no longer know the options that are left.
    if (path !== "package.json" && !byHand.length) contents = contents.replace(/(npx (?:--yes |-y )?figma-token)@[\^~]?(\d+)[\w.-]*/g, (whole, command: string, major: string) =>
      Number(major) > Number.parseInt(version, 10) ? whole : `${command}@${pinFor(version)}`);
    if (contents === text) continue;
    writes.push({ path, contents });
    changes.push(`Update ${path}`);
  }

  const removesSnapshot = !byHand.length && (merged !== undefined || hasConfig) && hasSnapshot;
  // sync now compares with tokens.json, which commands for other files never wrote. The snapshot holds the same tokens.
  const input = next.input ?? "tokens.json";
  const needsTokens = merged !== undefined && !await exists(join(cwd, input));
  if (needsTokens && hasSnapshot) {
    writes.push({ path: input, contents: renderTokensJson(parsePluginTokens(await readFile(join(cwd, defaultSnapshot), "utf8"), defaultSnapshot)) });
    changes.push(`Create ${input} from ${defaultSnapshot}`);
  }
  if (removesSnapshot) changes.push(`Delete ${defaultSnapshot}, which sync no longer needs`);

  if (!changes.length && !byHand.length) {
    log("Nothing to change: this project works with 2.0.");
    return;
  }
  if (changes.length) log(dryRun ? "Would change:" : "Changed:");
  for (const change of changes) log(`- ${change}`);
  if (byHand.length) log(["Change by hand:", ...byHand].join("\n"));
  if (needsTokens && !hasSnapshot) log(`Then run "npx figma-token sync" once and commit ${input}, which "sync --check" now compares with Figma.`);
  else if (!byHand.length) log('Then run "npx figma-token" once and commit the result. A generated tokens.json gets the 2.0 format.');
  if (dryRun) return;
  for (const { path, contents } of writes) {
    await mkdir(dirname(join(cwd, path)), { recursive: true });
    await writeFile(join(cwd, path), contents);
  }
  if (removesSnapshot) await rm(join(cwd, defaultSnapshot));
}
