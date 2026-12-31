import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { configFileName, type Config } from "./config.js";
import { tokenFileNames, type TokenFileName } from "./exportTokens.js";
import { exists, printable } from "./files.js";
import { readSourceFiles } from "./projectFiles.js";
import type { Settings } from "./runDefaultWorkflow.js";

/** Picks the files the project's styling tools can use. */
export async function detectConfig(cwd: string): Promise<Config> {
  const { dependencies, devDependencies } = await readFile(join(cwd, "package.json"), "utf8").then(JSON.parse).catch(() => ({})) ?? {};
  const packages: Record<string, unknown> = { ...dependencies, ...devDependencies };
  const hasAny = (...names: string[]) => names.some((name) => Object.hasOwn(packages, name));
  // tailwind.css uses @theme, which came with version 4. A range without a number, such as "latest", means a newer version.
  const hasTheme = hasAny("tailwindcss") && Number(/\d+/.exec(String(packages.tailwindcss))?.[0] ?? 4) >= 4;
  const files: Config["files"] = [];
  if (hasTheme) files.push("tailwind.css");
  else if (!hasAny("react-native")) files.push("variables.css");
  if (hasAny("sass", "sass-embedded")) files.push("tokens.scss");
  if (hasAny("styled-components", "@emotion/react", "@emotion/styled", "@vanilla-extract/css", "react-native")) files.push("theme.ts");
  return {
    input: "tokens.json",
    out: await exists(join(cwd, "src")) ? "src/tokens" : "tokens",
    files,
    // components.json belongs to shadcn/ui, which switches themes with a ".dark" class.
    ...(await exists(join(cwd, "components.json")) ? { modeSelector: ".{mode}" } : {})
  };
}

const tailwindImport = /@import\s+(?:url\(\s*)?["']tailwindcss["']/;
const mainCssName = /^(index|globals?|main|app|styles?)\.css$/i;

interface MainCss { path: string; text: string; line: string; isImported: boolean; isTailwind: boolean; isOnlyMatch: boolean }

/** The CSS file that should import the generated one, and the line for it with a path that works from that file. */
async function findMainCss(file: string, out: string, cwd: string): Promise<MainCss | undefined> {
  const isTailwind = file === "tailwind.css";
  const matches: Array<{ path: string; text: string; depth: number }> = [];
  for await (const { path, extension, text } of readSourceFiles(cwd, join(cwd, out))) {
    if (path.startsWith("..") || extension !== ".css") continue;
    if (isTailwind ? tailwindImport.test(text) : mainCssName.test(basename(path))) matches.push({ path, text, depth: path.split(sep).length });
  }
  const [main] = matches.sort((a, b) => a.depth - b.depth);
  if (!main) return undefined;
  const target = relative(dirname(main.path), join(out, file)).split(sep).join("/");
  return { ...main, isImported: main.text.includes(target), line: `@import "${target.startsWith(".") ? target : `./${target}`}";`, isTailwind, isOnlyMatch: matches.length === 1 };
}

const cssFileOf = (files: readonly TokenFileName[] = tokenFileNames) => files.find((name) => name.endsWith(".css"));
const slashes = (path: string) => printable(path.split(sep).join("/"));

/** Tells where to import the generated CSS. */
function importHint(file: TokenFileName, out: string, main?: MainCss): string {
  if (!main) return `Import ${slashes(out)}/${file} ${file === "tailwind.css" ? 'after "tailwindcss" ' : ""}in your main CSS file.`;
  return `Add this line to ${slashes(main.path)}, ${main.isTailwind ? 'after the "tailwindcss" import' : "at the top"}:\n  ${main.line}`;
}

/** Where the import can go without a person looking at the file. Undefined when that is not certain. */
function importPosition({ text, isTailwind, isOnlyMatch }: MainCss): number | undefined {
  // Text that is not UTF-8 would not survive being written back.
  if (!isOnlyMatch || text.includes("\uFFFD")) return undefined;
  // "@charset" has to stay first.
  if (!isTailwind) return /^\uFEFF|@charset/i.test(text) ? undefined : 0;
  const statement = /^[ \t]*@import\s+(?:url\(\s*)?["']tailwindcss["'][^;\n{]*;[ \t]*(?:\r?\n|$)/m.exec(text);
  if (!statement) return undefined;
  const before = text.slice(0, statement.index);
  return before.lastIndexOf("/*") > before.lastIndexOf("*/") ? undefined : statement.index + statement[0].length;
}

type Log = (message: string) => void;

/** Imports the generated CSS in the project's main CSS file, or tells where to do it. */
export async function addImport({ output, only }: Settings, cwd: string, log: Log): Promise<void> {
  const file = cssFileOf(only);
  if (!file) return;
  const out = relative(cwd, output);
  const main = await findMainCss(file, out, cwd);
  if (main?.isImported) return;
  const position = main && importPosition(main);
  if (!main || position === undefined) return log(importHint(file, out, main));
  const newline = main.text.includes("\r\n") ? "\r\n" : "\n";
  const before = main.text.slice(0, position);
  await writeFile(join(cwd, main.path), `${before}${before && !before.endsWith("\n") ? newline : ""}${main.line}${newline}${main.text.slice(position)}`);
  log(`Added to ${slashes(main.path)}: ${main.line}`);
}

/** The major version only, so fixes and new token types arrive without editing the workflow. npm has no such range for a prerelease. */
export const pinFor = (version: string) => version.includes("-") ? version : version.split(".")[0];

const checkStep = (version: string) => `      # Fails when tokens.json changed but the generated files did not.
      - run: npx --yes figma-token@${pinFor(version)} --check
`;
const syncStep = (version: string) => `      # Fails when the variables in Figma changed but this repository did not.
      - run: npx --yes figma-token@${pinFor(version)} sync --check
        env:
          FIGMA_TOKEN: \${{ secrets.FIGMA_TOKEN }}
          FIGMA_FILE_KEY: \${{ secrets.FIGMA_FILE_KEY }}
`;
export const workflowPath = ".github/workflows/figma-token.yml";
const workflowFor = (step: string) => `name: Figma token check
on: [pull_request]
permissions:
  contents: read
jobs:
  figma-token:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
${step}`;

export interface SetUpOptions { ci?: boolean; version: string; cwd: string; fromFigma?: boolean }

/** Creates the config and, with ci, the workflow. Files that are already there stay as they are. Returns the config when it is new. */
export async function setUp({ ci, version, cwd, fromFigma }: SetUpOptions, log: Log, onNewConfig?: (config: Config) => Promise<void>): Promise<Config | undefined> {
  /** False when the file was already there. */
  const create = async (name: string, contents: string, details = ""): Promise<boolean> => {
    if (await exists(join(cwd, name))) {
      log(`${name} already exists, so it was left as it is.`);
      return false;
    }
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await writeFile(join(cwd, name), contents, { flag: "wx" });
    log(`Created ${name}${details}`);
    return true;
  };
  const config = await detectConfig(cwd);
  const hasNewConfig = await create(configFileName, `${JSON.stringify(config, null, 2)}\n`, `: ${config.files?.join(", ")} in ${config.out}`);
  if (hasNewConfig) await onNewConfig?.(config);
  if (ci) await create(workflowPath, workflowFor((fromFigma ? syncStep : checkStep)(version)));
  return hasNewConfig ? config : undefined;
}

export async function init({ ci, version, cwd = process.cwd() }: { ci?: boolean; version: string; cwd?: string }, log: Log = console.log): Promise<void> {
  await setUp({ ci, version, cwd }, log, async ({ out = "", files }) => {
    const file = cssFileOf(files);
    const main = file && await findMainCss(file, out, cwd);
    if (file && !main?.isImported) log(importHint(file, out, main));
  });
  log("Next: copy tokens in the Figma Plugin, then run: npx figma-token paste");
}
