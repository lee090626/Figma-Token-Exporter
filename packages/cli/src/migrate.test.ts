import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readConfig } from "./config.js";
import { parsePluginTokens } from "./exportTokens.js";
import { migrate } from "./migrate.js";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "figma-token-migrate-")); });
afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });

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

// Not a template literal: GitHub fills it in.
const secret = ["$", "{{ secrets.KEY }}"].join("");

describe("migrate", () => {
  it("leaves a project alone that 2.0 does not change", async () => {
    await write("figma-token.config.json", { out: "src/tokens", files: ["tailwind.css"] });
    expect(await run()).toBe("Nothing to change: this project works with 2.0.");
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
    await write(".github/workflows/a.yml", `- run: npx figma-token@1.0.0 sync --check --format=variables-css --output src/variables.css --file-key ${secret}\n  env: {}\n`);
    await write(".figma-token/snapshot.json", []);
    expect(await run()).toContain("Delete .figma-token/snapshot.json");
    // The workflow did not set the selector, but the config now does for both.
    expect(await readConfig(cwd)).toMatchObject({ input: "design/tokens.json", out: "src", files: ["variables.css"], modeSelector: ".{mode}" });
    expect(await read("package.json")).toBe('{\n  "scripts": { "tokens": "figma-token sync" }\n}\n');
    expect(await read(".github/workflows/a.yml")).toBe(`- run: npx figma-token@1 sync --check --file-key ${secret}\n  env: {}\n`);
    await expect(access(join(cwd, ".figma-token/snapshot.json"))).rejects.toThrow();
    expect(await run()).toContain("Nothing to change");
  });

  it("names commands it cannot move and leaves them", async () => {
    const script = '{ "scripts": { "a": "figma-token sync --format theme-ts --output src/colors.ts", "b": "figma-token sync --input \\"$FILE\\"" } }';
    await write("package.json", script);
    const logs = await run();
    expect(logs).toContain("Change by hand:");
    expect(logs).toContain("package.json: figma-token sync --format theme-ts");
    expect(await read("package.json")).toBe(script);
  });
});
