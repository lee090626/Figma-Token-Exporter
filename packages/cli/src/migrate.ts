import { access, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { configFileName, readConfig, type Config } from "./config.js";
import { tokenFileNames, type TokenFileName } from "./exportTokens.js";

/** Where sync kept its state in 1.x. */
const defaultSnapshot = ".figma-token/snapshot.json";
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
const anySync = /figma-token(?:@[\w.^~-]+)?[ \t]+sync\b[^\n&;|]*/g;

interface ParsedSync {
  config: Pick<Config, "input" | "out" | "files" | "modeSelector">;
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

/** One config for every sync command, or undefined when they disagree. */
function mergeConfigs(current: Config, parsed: ParsedSync["config"][]): Config | undefined {
  // tokens.json is the input that sync always writes, so it needs no entry next to other files.
  const files = [...new Set([...(current.files ?? []), ...parsed.flatMap((item) => item.files ?? [])])];
  const others = files.filter((name) => name !== "tokens.json");
  const outputs = parsed.filter((item) => others.length === 0 || item.files?.[0] !== "tokens.json");
  const pick = <K extends "input" | "out" | "modeSelector">(key: K, items: ParsedSync["config"][]) => {
    const values = new Set([current[key], ...items.map((item) => item[key])].filter((value) => value !== undefined).map((value) => key === "modeSelector" ? value : posix.normalize(value as string)));
    return values.size > 1 ? null : [...values][0];
  };
  const [input, out, modeSelector] = [pick("input", parsed), pick("out", outputs), pick("modeSelector", outputs)];
  if (input === null || out === null || modeSelector === null) return undefined;
  const chosen = others.length ? others : files;
  return {
    ...current,
    ...(input === undefined ? {} : { input }),
    ...(out === undefined ? {} : { out }),
    files: tokenFileNames.filter((name) => chosen.includes(name)),
    ...(modeSelector === undefined ? {} : { modeSelector })
  };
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

/** A prerelease has no major range on npm, so it is pinned as it is. */
const pinFor = (version: string) => version.includes("-") ? version : version.split(".")[0];

/** Changes the config and workflows so that 2.0 gives the same files as 1.x. */
export async function migrate({ dryRun = false, version, cwd = process.cwd() }: { dryRun?: boolean; version: string; cwd?: string }, log = console.log): Promise<void> {
  const current = await readConfig(cwd);
  const hasConfig = await exists(join(cwd, configFileName));
  const commandFiles = await readCommandFiles(cwd);
  const changes: string[] = [];
  const byHand: string[] = [];

  const commands = commandFiles.flatMap(({ text }) => [...text.matchAll(syncCommand)].map((match) => match[2]));
  const parsed = commands.map(parseSync);
  const total = commandFiles.reduce((count, { text }) => count + (text.match(anySync)?.length ?? 0), 0);
  // Without its own options, sync already reads the config when there is one.
  const readsConfig = hasConfig && !await exists(join(cwd, defaultSnapshot));
  const configs = parsed.flatMap((item, index) => item && !(readsConfig && !/--(?!check|dry-run|figma-token|file-key)/.test(commands[index])) ? [item.config] : []);
  const isClear = parsed.length === total && parsed.every((item) => item !== undefined);
  const merged = isClear && configs.length ? mergeConfigs(current, configs) : undefined;
  if (total && (!isClear || (configs.length && !merged))) {
    byHand.push(`These commands have options that do not fit one config file. Set "input", "out", and "files" in ${configFileName} and run "figma-token sync" alone:`);
    for (const { path, text } of commandFiles) for (const match of text.matchAll(anySync)) byHand.push(`  ${path}: ${match[0].trim()}`);
  }

  const next: Config = { ...(merged ?? current) };
  const writesDtcg = next.files ? next.files.includes("tokens.dtcg.json") : hasConfig || commandFiles.length > 0;
  if (writesDtcg && !next.dtcg) next.dtcg = "legacy";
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

  const removesSnapshot = !byHand.length && (merged !== undefined || hasConfig) && await exists(join(cwd, defaultSnapshot));
  if (removesSnapshot) changes.push(`Delete ${defaultSnapshot}, which sync no longer needs`);

  if (!changes.length && !byHand.length) {
    log("Nothing to change: this project works with 2.0.");
    return;
  }
  if (changes.length) log(dryRun ? "Would change:" : "Changed:");
  for (const change of changes) log(`- ${change}`);
  if (byHand.length) log(["Change by hand:", ...byHand].join("\n"));
  if (dryRun) return;
  for (const { path, contents } of writes) await writeFile(join(cwd, path), contents);
  if (removesSnapshot) await rm(join(cwd, defaultSnapshot));
}
