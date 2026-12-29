import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { configFileName, type Config } from "./config.js";
import { readSourceFiles } from "./projectFiles.js";

const exists = (path: string) => access(path).then(() => true, () => false);

async function readDependencies(cwd: string): Promise<Map<string, string>> {
  try {
    const { dependencies, devDependencies } = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
    return new Map(Object.entries({ ...dependencies, ...devDependencies }).map(([name, range]) => [name, String(range)]));
  } catch {
    return new Map();
  }
}

/** Picks the files the project's styling tools can use. */
export async function detectConfig(cwd: string): Promise<Config> {
  const packages = await readDependencies(cwd);
  const files: Config["files"] = [];
  // tailwind.css uses @theme, which came with version 4. A range without a number, such as "latest", means a newer version.
  const tailwindMajor = packages.has("tailwindcss") ? Number(/\d+/.exec(packages.get("tailwindcss") ?? "")?.[0] ?? 4) : 0;
  if (tailwindMajor >= 4) files.push("tailwind.css");
  else if (!packages.has("react-native")) files.push("variables.css");
  if (packages.has("sass") || packages.has("sass-embedded")) files.push("tokens.scss");
  if (["styled-components", "@emotion/react", "@emotion/styled", "@vanilla-extract/css", "react-native"].some((name) => packages.has(name))) files.push("theme.ts");

  const inSource = await exists(join(cwd, "src"));
  // components.json belongs to shadcn/ui, which switches themes with a ".dark" class.
  const usesClass = await exists(join(cwd, "components.json"));
  return {
    input: "tokens.json",
    out: inSource ? "src/tokens" : "tokens",
    files,
    ...(usesClass ? { modeSelector: ".{mode}" } : {})
  };
}

const tailwindImport = /@import\s+(?:url\(\s*)?["']tailwindcss["']/;
const mainCssNames = ["index.css", "globals.css", "global.css", "main.css", "app.css", "style.css", "styles.css"];

/** Tells where to import the generated CSS, with a path that works from that file. */
async function importHint({ out = "", files = [] }: Config, cwd: string): Promise<string | undefined> {
  const file = (["tailwind.css", "variables.css"] as const).find((name) => files.includes(name));
  if (!file) return undefined;
  const isTailwind = file === "tailwind.css";
  const matches: Array<{ path: string; text: string }> = [];
  for await (const { path, extension, text } of readSourceFiles(cwd, join(cwd, out))) {
    if (path.startsWith("..") || extension !== ".css") continue;
    if (isTailwind ? tailwindImport.test(text) : mainCssNames.includes(basename(path).toLowerCase())) matches.push({ path, text });
  }
  const depth = ({ path }: { path: string }) => path.split(sep).length;
  const [main] = matches.sort((a, b) => depth(a) - depth(b));
  if (!main) return isTailwind ? `Import ${out}/tailwind.css after "tailwindcss" in your main CSS file.` : `Import ${out}/${file} in your main CSS file.`;
  const target = relative(dirname(main.path), join(out, file)).split(sep).join("/");
  if (main.text.includes(target)) return undefined;
  const line = `@import "${target.startsWith(".") ? target : `./${target}`}";`;
  const place = isTailwind ? 'after the "tailwindcss" import' : "at the top";
  return `Add this line to ${main.path.split(sep).join("/")}, ${place}:\n  ${line}`;
}

/** The major version only, so fixes and new token types arrive without editing the workflow. npm has no such range for a prerelease. */
export const pinFor = (version: string) => version.includes("-") ? version : version.split(".")[0];

export const workflowFor = (version: string) => `name: Figma token check
on: [pull_request]
permissions:
  contents: read
jobs:
  figma-token:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # Fails when tokens.json changed but the generated files did not.
      - run: npx --yes figma-token@${pinFor(version)} --check
`;

export async function init({ ci = false, version, cwd = process.cwd() }: { ci?: boolean; version: string; cwd?: string }, log = console.log): Promise<void> {
  const configPath = join(cwd, configFileName);
  if (await exists(configPath)) {
    log(`${configFileName} already exists, so it was left as it is.`);
  } else {
    const config = await detectConfig(cwd);
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx" });
    log(`Created ${configFileName}: ${config.files?.join(", ")} in ${config.out}`);
    const hint = await importHint(config, cwd);
    if (hint) log(hint);
  }
  if (ci) {
    const workflowPath = join(cwd, ".github", "workflows", "figma-token.yml");
    if (await exists(workflowPath)) {
      log(".github/workflows/figma-token.yml already exists, so it was left as it is.");
    } else {
      await mkdir(dirname(workflowPath), { recursive: true });
      await writeFile(workflowPath, workflowFor(version), { flag: "wx" });
      log("Created .github/workflows/figma-token.yml");
    }
  }
  log("Next: copy tokens in the Figma Plugin, then run: npx figma-token paste");
}
