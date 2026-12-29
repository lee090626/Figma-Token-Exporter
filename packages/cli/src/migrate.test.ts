import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConfig } from "./config.js";
import { deprecations } from "./deprecations.js";
import { parsePluginTokens } from "./exportTokens.js";
import { migrate } from "./migrate.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";
import { syncProject, usesConfig } from "./sync.js";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "figma-token-migrate-")); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await rm(cwd, { recursive: true, force: true }); });

const write = async (name: string, value: unknown) => {
  await mkdir(join(cwd, name, ".."), { recursive: true });
  await writeFile(join(cwd, name), typeof value === "string" ? value : JSON.stringify(value));
};
const read = (name: string) => readFile(join(cwd, name), "utf8");
const token = (name: string, value: number, extra = {}) => ({ name, path: name.split("/"), type: "spacing", value, ...extra });
const run = async (options = {}, version = "1.5.0") => {
  const logs: string[] = [];
  await migrate({ cwd, version, ...options }, (line) => logs.push(line));
  return logs.join("\n");
};

describe("tokens.json version 2", () => {
  it("is read like the array", () => {
    const tokens = [token("spacing/md", 8)];
    expect(parsePluginTokens(JSON.stringify({ version: 2, tokens }), "tokens.json")).toEqual(tokens);
  });

  it("names the problem when it cannot be read", () => {
    const parse = (value: unknown) => () => parsePluginTokens(JSON.stringify(value), "tokens.json");
    expect(parse({ version: 3, tokens: [] })).toThrow("format version 3");
    expect(parse({ version: 2, tokens: [{ ...token("a/b", 1), type: "gradient" }] })).toThrow('Unknown token type "gradient"');
    expect(parse({ version: 2, tokens: [{ name: "a" }] })).toThrow("not valid");
    expect(parse({ version: 2 })).toThrow("Unsupported input");
  });
});

describe("deprecations", () => {
  it("names only what this run depends on", () => {
    expect(deprecations({ only: ["variables.css"] }, "22.1.0")).toEqual([]);
    expect(deprecations({ only: ["tokens.dtcg.json"], dtcg: "legacy" }, "24.0.0")).toEqual([]);
    expect(deprecations({}, "20.11.0").map((message) => message.slice(0, 27))).toEqual(["In 2.0, tokens.dtcg.json us", "2.0 needs Node.js 22 or lat"]);
  });
});

// Not a template literal: GitHub fills it in.
const secret = ["$", "{{ secrets.KEY }}"].join("");

describe("migrate", () => {
  it("leaves a project alone that 2.0 does not change", async () => {
    await write("figma-token.config.json", { out: "src/tokens", files: ["tailwind.css"] });
    expect(await run()).toBe("Nothing to change: this project is ready for 2.0.");
  });

  it("keeps the DTCG format and lets workflows follow the major version", async () => {
    await write("figma-token.config.json", { $schema: "x", out: "tokens" });
    await write(".github/workflows/a.yml", "- run: npx --yes figma-token@0.6.0 --check\n");
    const before = await read("figma-token.config.json");
    expect(await run({ dryRun: true })).toBe('Would change:\n- Update figma-token.config.json: dtcg = "legacy"\n- Update .github/workflows/a.yml');
    expect(await read("figma-token.config.json")).toBe(before);
    await run();
    expect(JSON.parse(await read("figma-token.config.json"))).toEqual({ $schema: "x", out: "tokens", dtcg: "legacy" });
    expect(await read(".github/workflows/a.yml")).toBe("- run: npx --yes figma-token@1 --check\n");
    expect(await run()).toContain("Nothing to change");
    await run({}, "2.0.0-beta.1");
    expect(await read(".github/workflows/a.yml")).toContain("figma-token@2.0.0-beta.1 --check");
  });

  it("moves sync options into the config", async () => {
    await write("package.json", '{\n  "scripts": { "tokens": "figma-token sync --output ./design/tokens.json && figma-token sync --format variables-css --output ./src/variables.css --mode-selector \'.{mode}\'" }\n}\n');
    await write(".github/workflows/a.yml", `- run: npx figma-token@1.0.0 sync --check --format=variables-css --output src/variables.css --mode-selector '.{mode}'\n  env: {}\n`);
    await write(".figma-token/snapshot.json", []);
    expect(await usesConfig(cwd)).toBe(false);
    expect(await run()).toContain("Delete .figma-token/snapshot.json");
    expect(await readConfig(cwd)).toMatchObject({ input: "design/tokens.json", out: "src", files: ["variables.css"], modeSelector: ".{mode}" });
    expect(await read("package.json")).toBe('{\n  "scripts": { "tokens": "figma-token sync" }\n}\n');
    expect(await read(".github/workflows/a.yml")).toBe(`- run: npx figma-token@1 sync --check\n  env: {}\n`);
    await expect(access(join(cwd, ".figma-token/snapshot.json"))).rejects.toThrow();
    expect(await usesConfig(cwd)).toBe(true);
    expect(await run()).toContain("Nothing to change");
  });

  it("keeps credentials in the command", async () => {
    await write(".github/workflows/a.yml", `- run: npx --yes figma-token@1.0.0 ${css.slice(12)} --file-key ${secret}\n`);
    await run();
    expect(await read(".github/workflows/a.yml")).toBe(`- run: npx --yes figma-token@1 sync --file-key ${secret}\n`);
  });

  it("names commands it cannot move and leaves them", async () => {
    const script = '{ "scripts": { "a": "figma-token sync --format theme-ts --output src/colors.ts", "b": "figma-token sync --input \\"$FILE\\"" } }';
    await write("package.json", script);
    const logs = await run();
    expect(logs).toContain("Change by hand:");
    expect(logs).toContain("package.json: figma-token sync --format theme-ts");
    expect(await read("package.json")).toBe(script);
  });

  const byHand = async (files: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(files)) await write(name, value);
    const before = await Promise.all(Object.keys(files).map(read));
    const logs = await run();
    expect(logs).toContain("Change by hand:");
    expect(await Promise.all(Object.keys(files).map(read))).toEqual(before);
    if (!files["figma-token.config.json"]) await expect(access(join(cwd, "figma-token.config.json"))).rejects.toThrow();
    return logs;
  };
  const scripts = (...commands: string[]) => ({ scripts: Object.fromEntries(commands.map((command, index) => [`s${index}`, command])) });
  const css = "figma-token sync --format variables-css --output src/variables.css";

  it.each([
    ["other commands use the defaults", { "package.json": scripts("figma-token sync", "figma-token") }],
    ["only one command sets the selector", { "package.json": scripts(`${css} && figma-token sync --format tailwind-css --output src/tailwind.css --mode-selector '.{mode}'`) }],
    ["the config has a unit that sync did not read", { "package.json": scripts(css), "figma-token.config.json": { out: "src", files: ["variables.css"], unit: "rem" } }],
    ["the config has another folder", { "package.json": scripts(css), "figma-token.config.json": { out: "lib", files: ["variables.css"] } }],
    ["another command names its input", { "package.json": scripts(css, "figma-token design/tokens.json") }],
    ["another command redirects its output", { "package.json": scripts(css, "figma-token > log.txt") }],
    ["tokens.json is not from sync", { "package.json": scripts("figma-token sync --output figma-vars.json"), "tokens.json": [token("a/b", 1)] }],
    ["commands read different Figma files", { "package.json": scripts(`${css} --file-key A`, "figma-token sync --format tailwind-css --output src/tailwind.css --file-key B") }],
    ["a workspace package runs it", { "package.json": scripts(`pnpm --filter web exec ${css}`) }],
    ["npm runs it in a workspace package", { "package.json": scripts(`npm exec -w web -- ${css}`) }],
    ["steps set different Figma files", { ".github/workflows/a.yml": `- run: npx ${css}\n  env:\n    FIGMA_FILE_KEY: A\n- run: npx figma-token sync --format tailwind-css --output src/tailwind.css\n  env:\n    FIGMA_FILE_KEY: B\n` }],
    ["a step runs in another folder", { ".github/workflows/a.yml": `- run: npx ${css}\n  working-directory: web\n` }],
    ["options are on the next lines", { ".github/workflows/a.yml": "- run: >\n    npx figma-token sync\n    --format variables-css\n    --output src/variables.css\n" }],
    ["the installed version is older", { "package.json": { ...scripts(css), devDependencies: { "figma-token": "^1.4.0" } } }]
  ])("leaves everything alone when %s", async (_name, files) => { await byHand(files); });

  it("keeps a config without files, which means all files", async () => {
    await write("figma-token.config.json", { out: "src" });
    await write("package.json", scripts(css));
    await run();
    expect(JSON.parse(await read("figma-token.config.json"))).toEqual({ out: "src", dtcg: "legacy" });
    expect(await read("package.json")).toBe(JSON.stringify(scripts("figma-token sync")));
  });

  it("does not print a token written in a command", async () => {
    expect(await byHand({ "package.json": scripts("figma-token sync --input x.json --figma-token figd_abc", "figma-token sync") })).not.toContain("figd_abc");
  });

  it("keeps sync --check passing by creating tokens.json from the snapshot", async () => {
    await write("package.json", scripts(css));
    await write(".figma-token/snapshot.json", [token("spacing/md", 8)]);
    expect(await run()).toContain("Create tokens.json from .figma-token/snapshot.json");
    expect(parsePluginTokens(await read("tokens.json"), "tokens.json")).toEqual([token("spacing/md", 8)]);
  });

  it("says to sync once when there is no snapshot", async () => {
    await write("package.json", scripts(css));
    expect(await run()).toContain('Then run "npx figma-token sync" once');
  });
});

describe("sync with a config file", () => {
  const respond = (value: number) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ meta: {
    variableCollections: { c: { id: "c", name: "Space", defaultModeId: "m", modes: [{ modeId: "m", name: "Value" }] } },
    variables: { v: { id: "v", name: "spacing/md", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { m: value } } }
  } })));

  it("writes tokens.json and the configured files, and keeps styles", async () => {
    await write("figma-token.config.json", { out: "src", files: ["variables.css"] });
    await write("tokens.json", [{ name: "Link", path: ["color", "Link"], type: "color", value: { r: 0, g: 0, b: 0, a: 1 }, collection: "Color styles" }]);
    const options = { cwd, figmaToken: "t", fileKey: "k" };
    const logs: string[] = [];
    respond(8);
    await expect(syncProject({ ...options, check: true }, (line) => logs.push(line))).resolves.toBe(1);
    expect(logs).toContain("- added spacing/md");
    await syncProject(options, () => undefined);
    expect(await read("src/variables.css")).toBe(":root {\n  --color-link: #000000;\n  --spacing-md: 8px;\n}\n");
    await expect(syncProject({ ...options, check: true }, () => undefined)).resolves.toBe(0);
    await expect(runDefaultWorkflow(undefined, { check: true }, cwd)).resolves.toBe(0);
    respond(10);
    await expect(syncProject({ ...options, check: true }, () => undefined)).resolves.toBe(1);
  });
});
