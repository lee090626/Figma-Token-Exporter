import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";
import { sync } from "./sync.js";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "figma-token-sync-")); });
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(cwd, { recursive: true, force: true }); });

const write = (name: string, value: unknown) => writeFile(join(cwd, name), JSON.stringify(value));
const read = (name: string) => readFile(join(cwd, name), "utf8");

describe("sync", () => {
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
    await expect(sync({ ...options, check: true }, (line) => logs.push(line))).resolves.toBe(1);
    expect(logs).toContain("- added spacing/md");
    await sync(options, () => undefined);
    expect(await read("src/variables.css")).toBe(":root {\n  --color-link: #000000;\n  --spacing-md: 8px;\n}\n");
    await expect(sync({ ...options, check: true }, () => undefined)).resolves.toBe(0);
    await expect(runDefaultWorkflow(undefined, { check: true }, cwd)).resolves.toBe(0);
    respond(10);
    await expect(sync({ ...options, check: true }, () => undefined)).resolves.toBe(1);
  });

  it("renames a kept style when a new variable has its name", async () => {
    await write("tokens.json", [{ name: "md", path: ["spacing", "md"], type: "spacing", value: 1, collection: "Color styles" }]);
    const options = { cwd, figmaToken: "t", fileKey: "k" };
    respond(8);
    await sync(options, () => undefined);
    expect(await read("figma-token-output/variables.css")).toBe(":root {\n  --spacing-style-md: 1px;\n  --spacing-md: 8px;\n}\n");
    await expect(sync({ ...options, check: true }, () => undefined)).resolves.toBe(0);
  });

  it("warns about skipped variables and writes a summary for GitHub", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ meta: { variables: { v: { name: "ExtraLarge - 28", resolvedType: "FLOAT", valuesByMode: { m: 28 } }, w: { name: "spacing/md", resolvedType: "FLOAT", valuesByMode: { m: 8 } } } } })));
    vi.stubEnv("GITHUB_STEP_SUMMARY", join(cwd, "summary.md"));
    const warnings: string[] = [];
    await sync({ cwd, figmaToken: "t", fileKey: "k", check: true }, () => undefined, (message) => warnings.push(message));
    expect(warnings).toEqual(["unclassified FLOAT variable skipped: ExtraLarge - 28"]);
    expect(await read("summary.md")).toContain("| added | `spacing/md` |");
    expect(await read("summary.md")).toContain("npx figma-token sync");
    await expect(access(join(cwd, "tokens.json"))).rejects.toThrow();
  });

  it("sets up the project and its check with --ci", async () => {
    const options = { cwd, figmaToken: "secret-token", fileKey: "secret-key", version: "2.1.0" };
    vi.stubEnv("FIGMA_TOKEN", options.figmaToken);
    vi.stubEnv("FIGMA_FILE_KEY", options.fileKey);
    respond(8);
    const logs: string[] = [];
    await sync({ ...options, ci: true }, (line) => logs.push(line));
    const workflow = await read(".github/workflows/figma-token.yml");
    expect(workflow).toContain("figma-token@2 sync --check");
    expect(workflow).toContain("{{ secrets.FIGMA_TOKEN }}");
    expect(await read("tokens/variables.css")).toContain("--spacing-md: 8px");
    expect(logs.at(-1)).toContain("FIGMA_FILE_KEY");
    expect(logs.join("\n") + workflow).not.toContain("secret-");
    await expect(sync({ ...options, check: true }, () => undefined)).resolves.toBe(0);
    await expect(sync({ ...options, check: true, ci: true })).rejects.toThrow("cannot be used with");
  });

  it("needs credentials and one mode of running", async () => {
    await expect(sync({ cwd })).rejects.toThrow("Set FIGMA_TOKEN and FIGMA_FILE_KEY.");
    await expect(sync({ cwd, check: true, dryRun: true })).rejects.toThrow("cannot be used together");
  });
});
