import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readConfig } from "./config.js";
import { detectConfig, init } from "./init.js";
import { paste } from "./paste.js";
import { scan } from "./scan.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "figma-token-project-")); });
afterEach(() => rm(cwd, { recursive: true, force: true }));

const write = (name: string, value: unknown) => writeFile(join(cwd, name), typeof value === "string" ? value : JSON.stringify(value));
const token = (name: string, value: number) => ({ name, path: name.split("/"), type: "spacing", value });
const silent = () => undefined;

describe("config file", () => {
  it("sets input, folder, files, and selector, and flags win over it", async () => {
    await write("figma-token.config.json", { input: "design/tokens.json", out: "src/tokens", files: ["variables.css"] });
    await mkdir(join(cwd, "design"));
    await write("design/tokens.json", [token("spacing/base", 8)]);

    await runDefaultWorkflow(undefined, {}, cwd);
    expect(await readdir(join(cwd, "src/tokens"))).toEqual(["variables.css"]);
    await expect(runDefaultWorkflow(undefined, { check: true }, cwd)).resolves.toBe(0);

    await runDefaultWorkflow(undefined, { out: "other", only: "theme.ts" }, cwd);
    expect(await readdir(join(cwd, "other"))).toEqual(["theme.ts"]);
  });

  it("rejects unknown keys, wrong values, and broken JSON", async () => {
    await write("figma-token.config.json", { output: "src" });
    await expect(readConfig(cwd)).rejects.toThrow("Unknown option in figma-token.config.json: output");
    await write("figma-token.config.json", { files: ["nope.css"] });
    await expect(readConfig(cwd)).rejects.toThrow("Unknown token file: nope.css");
    await write("figma-token.config.json", { out: 3 });
    await expect(readConfig(cwd)).rejects.toThrow("must be a non-empty string");
    await write("figma-token.config.json", "{");
    await expect(readConfig(cwd)).rejects.toThrow("Invalid JSON");
  });

  it("sets the unit and leaves out collections, but keeps them in tokens.json", async () => {
    await write("figma-token.config.json", { out: ".", files: ["tokens.json", "variables.css"], unit: "rem", exclude: ["Base"] });
    await write("tokens.json", [{ ...token("spacing/base", 8), collection: "Base" }, { ...token("spacing/md", 8), alias: "spacing/base", collection: "Space" }]);
    await runDefaultWorkflow(undefined, {}, cwd);
    expect(await readFile(join(cwd, "variables.css"), "utf8")).toBe(":root {\n  --spacing-md: 0.5rem;\n}\n");
    expect(JSON.parse(await readFile(join(cwd, "tokens.json"), "utf8"))).toMatchObject({ version: 2, tokens: [{}, {}] });
    await write("figma-token.config.json", { unit: "em" });
    await expect(readConfig(cwd)).rejects.toThrow('"unit" in figma-token.config.json must be "px" or "rem"');
    await write("figma-token.config.json", { exclude: "Base" });
    await expect(readConfig(cwd)).rejects.toThrow("must be a list of collection names");
  });

  it("names the configured input when it is missing", async () => {
    await write("figma-token.config.json", { input: "design/tokens.json" });
    await expect(runDefaultWorkflow(undefined, {}, cwd)).rejects.toThrow("Expected token file: ./design/tokens.json");
  });
});

describe("init", () => {
  it("picks files from the project's packages", async () => {
    expect((await detectConfig(cwd)).files).toEqual(["variables.css"]);
    await write("package.json", { dependencies: { "@emotion/react": "11" }, devDependencies: { tailwindcss: "4", sass: "1" } });
    await write("components.json", {});
    await mkdir(join(cwd, "src"));
    expect(await detectConfig(cwd)).toEqual({ input: "tokens.json", out: "src/tokens", files: ["tailwind.css", "tokens.scss", "theme.ts"], modeSelector: ".{mode}" });
  });

  it("does not pick tailwind.css for version 3, which has no @theme", async () => {
    await write("package.json", { devDependencies: { tailwindcss: "^3.4.0" } });
    expect((await detectConfig(cwd)).files).toEqual(["variables.css"]);
  });

  it("prints the import line for the main CSS file", async () => {
    await write("package.json", { devDependencies: { tailwindcss: "4" } });
    await mkdir(join(cwd, "src/app"), { recursive: true });
    await write("src/app/globals.css", '@import "tailwindcss";\n');
    await write("src/other.css", "a {}");
    const logs: string[] = [];
    await init({ version: "1.2.3", cwd }, (line) => logs.push(line));
    expect(logs[1]).toBe('Add this line to src/app/globals.css, after the "tailwindcss" import:\n  @import "../tokens/tailwind.css";');
  });

  it("writes a config the CLI can read and never replaces existing files", async () => {
    await init({ ci: true, version: "1.2.3", cwd }, silent);
    expect(await readConfig(cwd)).toEqual({ input: "tokens.json", out: "tokens", files: ["variables.css"] });
    expect(await readFile(join(cwd, ".github/workflows/figma-token.yml"), "utf8")).toContain("figma-token@1 --check");

    await write("figma-token.config.json", { out: "mine" });
    await init({ ci: true, version: "9.9.9", cwd }, silent);
    expect(await readConfig(cwd)).toEqual({ out: "mine" });
    expect(await readFile(join(cwd, ".github/workflows/figma-token.yml"), "utf8")).toContain("figma-token@1 --check");
  });
});

describe("paste", () => {
  it("saves the clipboard, reports changes, and generates files", async () => {
    await write("figma-token.config.json", { out: "src/tokens", files: ["variables.css"] });
    await write("tokens.json", [token("spacing/base", 8), token("spacing/old", 1)]);
    const logs: string[] = [];
    const clipboard = async () => `\uFEFF${JSON.stringify([token("spacing/base", 10), token("spacing/간격", 2)])}\r\n`;

    await paste({ dryRun: true, cwd }, clipboard, (line) => logs.push(line));
    expect(logs).toEqual(["3 token(s) changed:", "- changed spacing/base", "- removed spacing/old", "- added spacing/간격", "No code uses the removed tokens. Names built at runtime are not checked."]);
    expect(await readFile(join(cwd, "tokens.json"), "utf8")).toContain("spacing/old");

    await paste({ cwd }, clipboard, silent);
    expect(await readFile(join(cwd, "src/tokens/variables.css"), "utf8")).toContain("--spacing-간격: 2px;");
    await expect(runDefaultWorkflow(undefined, { check: true }, cwd)).resolves.toBe(0);
  });

  it("shows code that still uses removed tokens", async () => {
    const color = (name: string) => ({ name, path: name.split("/"), type: "color", value: { r: 0, g: 0, b: 0, a: 1 } });
    const kept = [color("color/brand/strong"), token("spacing/md", 8)];
    await write("tokens.json", [...kept, token("spacing/2xl", 40), { ...token("fontSize/body", 16), type: "fontSize" }]);
    await mkdir(join(cwd, "src"));
    await write("src/app.css", ".a { color: var(--spacing-2xl); margin: var(--spacing-2xl-wide); font-size: var(--text-body); }\n");
    await write("src/app.scss", "\n.a { margin: $spacing_2xl; padding: t.$spacing-md; }\n");
    await write("src/App.tsx", [
      'import x from "./gap-2xl";',
      '<p className="md:-mt-2xl hover:text-body/50 p-md bg-brand-strong" />',
      "const { md, _2xl: big } = theme.spacing;",
      'theme.spacing._2xl + theme.spacing?.["_2xl"] + theme.spacing.md + theme',
      "  .fontSize.body;"
    ].join("\n"));
    await mkdir(join(cwd, "node_modules"));
    await write("node_modules/a.css", "a { margin: var(--spacing-2xl) }");
    const logs: string[] = [];
    await paste({ dryRun: true, cwd }, async () => JSON.stringify(kept), (line) => logs.push(line));
    expect(logs.slice(logs.findIndex((line) => line.includes("place(s)")))).toEqual([
      "9 place(s) still use removed tokens:",
      "- src/App.tsx:2 -mt-2xl",
      "- src/App.tsx:2 text-body",
      "- src/App.tsx:3 theme.spacing._2xl",
      "- src/App.tsx:4 theme.spacing._2xl",
      '- src/App.tsx:4 theme.spacing?.["_2xl"]',
      "- src/App.tsx:4 theme.fontSize.body",
      "- src/app.css:1 --spacing-2xl",
      "- src/app.css:1 --text-body",
      "- src/app.scss:2 $spacing_2xl"
    ]);
  });

  it("shows theme paths that moved because the token became a group", async () => {
    await write("tokens.json", [token("spacing/md", 8)]);
    await write("a.ts", "theme.spacing.md;");
    const logs: string[] = [];
    await paste({ dryRun: true, cwd }, async () => JSON.stringify([token("spacing/md", 8), token("spacing/md/wide", 9)]), (line) => logs.push(line));
    expect(logs.slice(-2)).toEqual(["1 place(s) still use removed tokens:", "- a.ts:1 theme.spacing.md"]);
  });

  it("ignores other objects, other packages, and long data", async () => {
    const color = (name: string) => ({ name, path: name.split("/"), type: "color", value: { r: 0, g: 0, b: 0, a: 1 } });
    await write("tokens.json", [color("title"), color("color/old"), token("spacing/md", 8)]);
    await write("a.ts", `props.title; theme.title; const data = "${"a".repeat(200_000)}"; ${"a.b".repeat(5_000)};`);
    await mkdir(join(cwd, "other"));
    await write("other/figma-token.config.json", {});
    await write("other/a.css", "a { color: var(--color-old) }");
    const logs: string[] = [];
    await paste({ dryRun: true, cwd }, async () => JSON.stringify([token("spacing/md", 8)]), (line) => logs.push(line));
    expect(logs.slice(-2)).toEqual(["1 place(s) still use removed tokens:", "- a.ts:1 theme.title"]);
  });

  it("does not replace a tokens.json that another tool wrote", async () => {
    const other = JSON.stringify({ color: { brand: { $value: "#fff" } } });
    await write("tokens.json", other);
    await expect(paste({ cwd }, async () => JSON.stringify([token("spacing/md", 8)]), silent)).rejects.toThrow("was not made by the Figma Plugin");
    expect(await readFile(join(cwd, "tokens.json"), "utf8")).toBe(other);
  });

  it("keeps the current file when the clipboard holds something else or cannot be exported", async () => {
    await write("tokens.json", [token("spacing/base", 8)]);
    const before = await readFile(join(cwd, "tokens.json"), "utf8");
    for (const [text, message] of [["hello", "does not hold tokens"], ["[]", "holds no tokens"], [JSON.stringify([token("spacing/a b", 1), token("spacing/a-b", 2)]), "Duplicate theme path"]]) {
      await expect(paste({ cwd }, async () => text, silent)).rejects.toThrow(message);
    }
    expect(await readFile(join(cwd, "tokens.json"), "utf8")).toBe(before);
  });
});

describe("paste --init, --ci, and --watch", () => {
  const copied = (value: number) => JSON.stringify([token("spacing/md", value)]);
  const read = (name: string) => readFile(join(cwd, name), "utf8");
  const exists = (name: string) => read(name).then(() => true, () => false);

  it("sets the project up, generates the files, and imports the CSS once", async () => {
    await write("package.json", { devDependencies: { tailwindcss: "4" } });
    await mkdir(join(cwd, "src"));
    await write("src/app.css", '@import "tailwindcss" prefix(tw);\r\n\r\na {}\r\n');
    const logs: string[] = [];
    const run = (value: number) => paste({ ci: true, version: "2.1.0", cwd }, async () => copied(value), (line) => logs.push(line));
    await run(8);
    expect(await read("src/app.css")).toBe('@import "tailwindcss" prefix(tw);\r\n@import "./tokens/tailwind.css";\r\n\r\na {}\r\n');
    expect(await read("src/tokens/tailwind.css")).toContain("--spacing-md: 8px");
    expect(await read(".github/workflows/figma-token.yml")).toContain("figma-token@2 --check");
    expect(logs.at(-1)).toBe('Added to src/app.css: @import "./tokens/tailwind.css";');
    await expect(runDefaultWorkflow(undefined, { check: true }, cwd)).resolves.toBe(0);

    // The project decided to import it elsewhere.
    await write("src/app.css", '@import "tailwindcss";\n');
    await run(10);
    expect(await read("src/app.css")).toBe('@import "tailwindcss";\n');
  });

  it("only tells where to import the CSS when the place is not certain", async () => {
    for (const [index, text] of ['/*\n@import "tailwindcss";\n*/', '@import "tailwindcss"', '@import "tailwindcss";\n\uFFFD'].entries()) {
      const folder = join(cwd, String(index));
      await mkdir(folder);
      await write(`${index}/package.json`, { devDependencies: { tailwindcss: "4" } });
      await write(`${index}/app.css`, text);
      const logs: string[] = [];
      await paste({ init: true, cwd: folder }, async () => copied(8), (line) => logs.push(line));
      expect(await read(`${index}/app.css`)).toBe(text);
      expect(logs.at(-1)).toContain("Add this line to app.css");
    }
  });

  it("leaves two possible CSS files alone", async () => {
    await mkdir(join(cwd, "a"));
    await write("index.css", "a {}");
    await write("a/main.css", "b {}");
    await paste({ init: true, cwd }, async () => copied(8), silent);
    expect([await read("index.css"), await read("a/main.css")]).toEqual(["a {}", "b {}"]);
  });

  it("writes nothing when the clipboard is wrong or with --dry-run", async () => {
    await expect(paste({ ci: true, cwd }, async () => "hello", silent)).rejects.toThrow("does not hold tokens");
    await expect(paste({ ci: true, dryRun: true, cwd }, async () => copied(8), silent)).rejects.toThrow("cannot be used with");
    expect(await readdir(cwd)).toEqual([]);
  });

  it("does not set the project up unless asked", async () => {
    await paste({ cwd }, async () => copied(8), silent);
    expect(await exists("figma-token.config.json")).toBe(false);
    expect((await readdir(cwd)).sort()).toEqual(["figma-token-output", "tokens.json"]);
  });

  it("saves the same copy once the project is fixed", async () => {
    await write("tokens.json", { other: 1 });
    const logs: string[] = [];
    let turn = 0;
    const wait = async () => {
      if (++turn === 3) await rm(join(cwd, "tokens.json"));
      if (turn === 6) throw new Error("stop");
    };
    await expect(paste({ ci: true, watch: true, cwd }, async () => copied(8), (line) => logs.push(line), wait)).rejects.toThrow("stop");
    expect(logs.filter((line) => line.startsWith("Error:"))).toHaveLength(1);
    expect(logs.filter((line) => line === "Saved tokens.json")).toHaveLength(1);
  });

  it("saves every new copy while watching, and ignores everything else", async () => {
    const clipboard = ["npx --yes figma-token@2 paste", undefined, copied(8), copied(8), "[]", JSON.stringify([token("spacing/a b", 1), token("spacing/a-b", 2)]), copied(10)];
    const logs: string[] = [];
    let turn = 0;
    const wait = async () => { if (++turn === clipboard.length) throw new Error("stop"); };
    await expect(paste({ init: true, watch: true, cwd }, async () => clipboard[turn], (line) => logs.push(line), wait)).rejects.toThrow("stop");
    expect(logs.filter((line) => line === "Saved tokens.json")).toHaveLength(2);
    expect(logs.filter((line) => line.startsWith("Created"))).toHaveLength(1);
    expect(logs.filter((line) => line.startsWith("Error:"))).toHaveLength(1);
    expect(await read("tokens/variables.css")).toContain("--spacing-md: 10px");
  });
});

describe("scan", () => {
  const color = (name: string, r: number, a = 1) => ({ name, path: name.split("/"), type: "color", value: { r, g: 0, b: 0, a } });
  const run = async () => {
    const logs: string[] = [];
    await scan({ cwd }, (line) => logs.push(line));
    return logs;
  };

  it("lists values a token already holds, by what the property means", async () => {
    await write("figma-token.config.json", { files: ["tailwind.css"] });
    await write("tokens.json", [color("color/brand", 255), color("color/link", 255), color("color/veil", 0, 0.5), token("spacing/md", 16), { ...token("fontSize/body", 16), type: "fontSize" }, { ...token("radius/card", 12), type: "radius" }]);
    await write("a.css", [
      "/* #ff0000 */ #f00 { padding: 1rem 8px; }",
      "a { color: #F00; background: url(#f00); font-size: 16px; width: 16px; margin: -16px; }",
      "@media (max-width: 16px) { b { border-radius: 12px; background: rgba(0, 0, 0, 50%) } }"
    ].join("\n"));
    await write("b.tsx", [
      '<a href="#f00" className="hover:bg-[#ff0000] p-[16px] text-[1rem]" style={{ padding: 16, fontSize: "16px", width: 16 }} />',
      "// color: #ff0000"
    ].join("\n"));
    expect(await run()).toEqual([
      "a.css:1 1rem -> var(--spacing-md)",
      "a.css:2 #F00 -> var(--color-brand), var(--color-link)",
      "a.css:2 16px -> var(--text-body)",
      "a.css:3 12px -> var(--radius-card)",
      "a.css:3 rgba(0, 0, 0, 50%) -> var(--color-veil)",
      "b.tsx:1 bg-[#ff0000] -> bg-brand, bg-link",
      "b.tsx:1 p-[16px] -> p-md",
      "b.tsx:1 text-[1rem] -> text-body",
      "b.tsx:1 16 -> var(--spacing-md)",
      "b.tsx:1 16px -> var(--text-body)",
      "10 value(s) in 2 file(s) match a token."
    ]);
  });

  it("does not take part of a string for a comment", async () => {
    await write("figma-token.config.json", { files: ["variables.css"] });
    await write("tokens.json", [token("spacing/md", 16)]);
    await write("a.tsx", '<input accept="image/*" style={{ padding: 16 }} />;\n{/* padding: 16px */}\nconst url = "https://a.b"; const b = { gap: 16 }; // gap: 16\n');
    expect(await run()).toEqual(["a.tsx:1 16 -> var(--spacing-md)", "a.tsx:3 16 -> var(--spacing-md)", "2 value(s) in 1 file(s) match a token."]);
    await write("a.tsx", `${"<!-- ".repeat(50_000)}${'"a/*" '.repeat(50_000)}${"/* ".repeat(50_000)}${`rgb(1${" ".repeat(50)}`.repeat(5_000)}`);
    expect(await run()).toEqual(["No values in the code match a token."]);
  });

  it("says when nothing matches or tokens.json is missing", async () => {
    await expect(run()).rejects.toThrow("Expected token file: ./tokens.json");
    await write("tokens.json", [token("spacing/md", 16)]);
    expect(await run()).toEqual(["No values in the code match a token."]);
  });
});
