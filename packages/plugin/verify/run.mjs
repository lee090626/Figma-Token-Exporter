// Runs the built plugin the way a person uses it, without the Figma app: the real dist in a stand-in sandbox, the real ui.html in Chrome,
// and the real CLI reading what was copied. Usage: pnpm verify [--shots <dir>] [part of a check's name]

import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { chromium } from "playwright-core";
import { createDocument } from "./document.mjs";
import { openSandbox } from "./figma.mjs";

const exec = promisify(execFile);
const { values: { shots }, positionals: [only = ""] } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== "--"), allowPositionals: true, options: { shots: { type: "string" } } });
const root = fileURLToPath(new URL("..", import.meta.url));
const cli = join(root, "../cli/dist/index.js");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
for (const path of [join(root, manifest.main), cli]) if (!existsSync(path)) fail(`${path} is missing. Run pnpm build first.`);
const code = readFileSync(join(root, manifest.main), "utf8");
const html = readFileSync(join(root, manifest.ui), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "figma-token-verify-"));
const shotDir = shots ? resolve(process.env.INIT_CWD ?? ".", shots) : join(tmpdir(), "figma-token-verify-failures");

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function launch() {
  // In a process of its own, a sandboxed frame gets no mouseleave from simulated mouse moves, and the plugin needs it.
  const args = ["--disable-features=IsolateSandboxedIframes"];
  // Chrome as installed on a Mac or a GitHub runner, then Claude Code's cloud container.
  for (const options of [{ channel: "chrome" }, { executablePath: "/opt/pw-browsers/chromium" }]) {
    try { return await chromium.launch({ ...options, args }); } catch {}
  }
  return fail("Chrome was not found. Install Google Chrome and try again.");
}
const browser = await launch();
const ORIGIN = "http://localhost/";

/** Checks run side by side but share the browser's clipboard, so they take turns with it. */
let clipboardTurn = Promise.resolve();
function withClipboard(use) {
  const result = clipboardTurn.then(use);
  clipboardTurn = result.catch(() => undefined);
  return result;
}

/** Opens the plugin. Pass the previous one's state to open it again in the same file. */
async function openPlugin(opened, { state = { document: createDocument(), clientStorage: new Map(), pluginData: new Map() }, locale = "ko-KR", theme = "light", canEdit = true } = {}) {
  const context = await browser.newContext({ locale, viewport: { width: 1000, height: 800 }, permissions: ["clipboard-read", "clipboard-write"], deviceScaleFactor: shots ? 2 : 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(`ui console: ${message.text()}`); });
  page.on("pageerror", (error) => errors.push(`ui: ${error.stack}`));
  const { promise: uiReady, resolve: setUiReady } = Promise.withResolvers();
  const sandbox = openSandbox({ code, html, ...state, canEdit, toUi: async (message) => {
    await uiReady;
    await page.evaluate((pluginMessage) => document.querySelector("iframe").contentWindow.postMessage({ pluginMessage, pluginId: "0" }, "*"), message).catch(() => undefined);
  } });
  const { width, height, themeColors } = sandbox.window.options;
  // Like Figma: a sandboxed frame with an opaque origin, the theme as a class, and the manifest's networkAccess.
  assert.deepEqual(manifest.networkAccess.allowedDomains, ["none"], "verify/run.mjs only knows plugins without network access");
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">`;
  // The browser's locale option does not reach a sandboxed frame.
  const setLanguage = `<script>Object.defineProperty(navigator, "language", { value: "${locale}" });</script>`;
  const framed = sandbox.window.html.replace("<html", `<html${themeColors ? ` class="figma-${theme}"` : ""}`).replace("<head>", `<head>${policy}${setLanguage}`);
  await page.exposeFunction("toPlugin", (message) => { setUiReady(); sandbox.fromUi(message); });
  const host = `<!doctype html><body style="margin:40px"><script>onmessage = ({ data }) => toPlugin(data.pluginMessage);</script>`;
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === ORIGIN) return route.fulfill({ contentType: "text/html", body: host });
    errors.push(`network request: ${url}`);
    return route.abort();
  });
  await page.goto(ORIGIN);
  await page.evaluate(({ framed, width, height }) => {
    const frame = Object.assign(document.createElement("iframe"), { srcdoc: framed, width, height, style: "border:0" });
    frame.sandbox = "allow-scripts allow-downloads allow-forms allow-popups allow-modals";
    document.body.append(frame);
  }, { framed, width, height });
  const ui = page.frameLocator("iframe");
  const $ = (id) => ui.locator(`#${id}`);
  const plugin = {
    ...sandbox, state, ui, $, page,
    errors: () => [...errors, ...sandbox.errors],
    view: (name) => ui.locator(`.nav [data-view="${name}"]`).click(),
    // biome-ignore lint/performance/useDomNodeTextContent: textContent joins neighboring cells into one word.
    text: async (id) => (await $(id).innerText()).trim(),
    /** Waits until an element shows the text. */
    async shows(id, expected) {
      await $(id).filter({ hasText: expected }).waitFor({ timeout: 4000 }).catch(async () => assert.fail(`#${id} should show ${expected}, but shows: ${await $(id).textContent()}`));
    },
    copy: (id) => withClipboard(async () => {
      await page.evaluate(() => navigator.clipboard.writeText(""));
      await $(id).click();
      let copied = "";
      for (let tries = 0; !copied && tries < 40; tries++) {
        copied = await page.evaluate(async () => { focus(); return navigator.clipboard.readText(); });
        if (!copied) await page.waitForTimeout(50);
      }
      return copied;
    }),
    async download(button) {
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: 4000 }), button.click()]);
      const path = join(mkdtempSync(join(scratch, "download-")), "file");
      await download.saveAs(path);
      return { name: download.suggestedFilename(), path, text: () => readFileSync(path, "utf8") };
    },
    /** Goes to the canvas, edits there, and comes back. */
    async editOnCanvas(edit) {
      await page.mouse.move(5, 5);
      edit(state.document);
      await page.waitForTimeout(1100);
      await page.mouse.move(40 + width / 2, 40 + height / 2);
    },
    async shot(name) {
      mkdirSync(shotDir, { recursive: true });
      const path = join(shotDir, `${name}.png`);
      await page.locator("iframe").screenshot({ path });
      return path;
    },
    async close() {
      sandbox.close();
      await context.close();
    }
  };
  opened.push(plugin);
  await $("view-tokens").or($("error")).filter({ visible: true }).waitFor();
  if (await $("error").isVisible()) assert.fail(`The plugin opened with an error: ${await plugin.text("errorText")}`);
  return plugin;
}

const variableNamed = (document, name) => document.variables.find((variable) => variable.name === name);

/** An independent reader, so a ZIP only our own code can read fails. */
async function unzip(path) {
  await exec("unzip", ["-tqq", path]);
  const { stdout } = await exec("unzip", ["-Z1", path]);
  const names = stdout.trim().split("\n");
  // Wildcards keep this working for names unzip prints in another encoding.
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await exec("unzip", ["-p", path, name.replace(/[^\x20-\x7e]+/g, "*")])).stdout])));
}

/** An empty project, with the CLI reading the clipboard from a file instead of the computer's. */
function createProject() {
  const cwd = mkdtempSync(join(scratch, "project-"));
  const bin = mkdtempSync(join(scratch, "bin-"));
  const clipboard = join(bin, "clipboard.txt");
  for (const tool of ["pbpaste", "wl-paste"]) writeFileSync(join(bin, tool), `#!/bin/sh\ncat "${clipboard}"\n`, { mode: 0o755 });
  writeFileSync(join(cwd, "package.json"), `{"name":"app","private":true}`);
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src/index.css"), "body { margin: 0; }\n");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  let output = "";
  let watcher;
  return {
    setClipboard: (text) => writeFileSync(clipboard, text),
    read: (path) => readFileSync(join(cwd, path), "utf8"),
    run: (...args) => exec(process.execPath, [cli, ...args], { cwd, env }),
    watch(args) {
      watcher = spawn(process.execPath, [cli, ...args], { cwd, env });
      for (const stream of [watcher.stdout, watcher.stderr]) stream.on("data", (data) => { output += data; });
    },
    async prints(expected, times = 1) {
      for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) if (output.split(expected).length > times) return;
      assert.fail(`The CLI should print "${expected}" ${times} time(s), but printed:\n${output}`);
    },
    stop: () => watcher?.kill()
  };
}

const checks = {
  async "names that clash: the rest is exported and Check says why"(open) {
    const plugin = await open();
    assert.equal(await plugin.text("tokenCount"), "11");
    const { tokens } = JSON.parse(await plugin.copy("copyTokens"));
    const names = tokens.map(({ name }) => name);
    for (const name of ["primary", "primary/hover", "Blue/100", "spacing/space-1-5", "spacing/space-15", "배경"]) assert.ok(names.includes(name), `${name} is missing from ${names}`);
    assert.ok(!names.includes("blue-100"));
    await plugin.view("check");
    await plugin.shows("checkGroups", "이름이 겹치는 변수");
    await plugin.shows("checkGroups", "blue-100");
    await plugin.shows("checkGroups", "이름이 겹치는 모드");
    await plugin.shows("checkGroups", "Sunset");
  },

  async "Connect: the copied command and tokens reach the code, and again after an edit"(open) {
    const plugin = await open();
    const project = createProject();
    try {
      await plugin.view("connect");
      const command = await plugin.copy("copyCommand");
      const [, args] = /^npx --yes figma-token@\d+ (.+)$/.exec(command) ?? assert.fail(`Unexpected command: ${command}`);
      project.setClipboard(command);
      project.watch(args.split(" "));
      await project.prints("Waiting for tokens");

      project.setClipboard(await plugin.copy("copyTokensStep"));
      await project.prints("Waiting for the next copy.");
      await plugin.$("celebrate").waitFor();
      assert.match(project.read("src/tokens/variables.css"), /--color-primary: #ff0000;/);
      assert.match(project.read("src/tokens/variables.css"), /--color-배경: #ffffff;/);
      assert.match(project.read("src/index.css"), /@import "\.\/tokens\/variables\.css"/);
      assert.match(project.read(".github/workflows/figma-token.yml"), /--check/);

      await plugin.view("tokens");
      await plugin.editOnCanvas((document) => { variableNamed(document, "primary").valuesByMode["1:0"] = { r: 0, g: 0, b: 1, a: 1 }; });
      await plugin.shows("board", "#0000ff");
      project.setClipboard(await plugin.copy("copyTokens"));
      await project.prints("Waiting for the next copy.", 2);
      assert.match(project.read("src/tokens/variables.css"), /--color-primary: #0000ff;/);
      await project.run("--check");
    } finally {
      project.stop();
    }
  },

  async "downloads: six files one by one, and the same six in the ZIP"(open) {
    const plugin = await open();
    const buttons = plugin.$("individualDownloads").locator("button");
    const files = {};
    for (const button of await buttons.all()) {
      const file = await plugin.download(button);
      files[file.name] = file.text();
    }
    assert.deepEqual(Object.keys(files).sort(), ["tailwind.css", "theme.ts", "tokens.dtcg.json", "tokens.json", "tokens.scss", "variables.css"]);
    for (const [name, text] of Object.entries(files)) assert.ok(text.includes(name === "theme.ts" || name.endsWith(".json") ? "primary" : "color-primary"), `${name} has no primary`);
    const zip = await plugin.download(plugin.$("downloadAll"));
    assert.equal(zip.name, "figma-token-export.zip");
    assert.deepEqual(await unzip(zip.path), files);
  },

  async "Components: lists the page, downloads JSON, and follows a page change"(open) {
    const plugin = await open();
    await plugin.shows("componentsCount", "2");
    await plugin.view("components");
    await plugin.shows("componentsBoard", "Button");
    await plugin.shows("componentsBoard", "Icon");
    const files = {};
    for (const button of await plugin.$("componentsDownloads").locator("button").all()) {
      const file = await plugin.download(button);
      files[file.name] = JSON.parse(file.text());
    }
    assert.deepEqual(files["components.json"].components.map(({ component, variables }) => [component.name, variables]), [["Icon", ["Colors / link"]]]);
    const [button] = files["component-sets.json"].componentSets;
    assert.deepEqual(button.variables, ["Colors / primary", "Colors / primary/hover"]);
    assert.deepEqual(button.component.variants.map(({ properties, variables }) => [properties.State, variables]), [["Default", ["Colors / primary"]], ["Hover", ["Colors / primary/hover"]]]);
    await plugin.view("tokens");
    assert.deepEqual(Object.keys(JSON.parse((await plugin.download(plugin.$("componentsFile").locator("button"))).text())), ["components", "componentSets"]);
    await plugin.view("components");
    plugin.openPage("Empty");
    await plugin.shows("componentsEmptyText", "Empty");
  },

  async "Selection: one frame as JSON, two as a ZIP, and a hint for anything else"(open) {
    const plugin = await open();
    await plugin.view("selection");
    await plugin.shows("selectionEmptyTitle", "선택한 항목이 없어요");
    const result = plugin.$("selectionResults").locator("button");
    plugin.select("Home");
    await plugin.shows("selectionResults", "1개 Frame · 3개 Token · 3회 적용");
    const one = await plugin.download(result);
    assert.equal(one.name, "token-usage-Home.json");
    assert.deepEqual(JSON.parse(one.text()), { frame: "Home", tokens: { "Colors / link": ["Row / Link"], "Colors / primary": ["Row / Title"], "Space / spacing/space-1-5": ["."] } });
    plugin.select("Home", "설정/Settings");
    await plugin.shows("selectionResults", "2개 Frame");
    const two = await plugin.download(result);
    assert.equal(two.name, "figma-frames.zip");
    assert.deepEqual(Object.values(await unzip(two.path)).map((text) => JSON.parse(text).frame), ["Home", "설정/Settings"]);
    plugin.select("Loose text");
    await plugin.shows("selectionEmptyTitle", "분석할 수 없는 항목이에요");
  },

  async "Changes: compares with the saved baseline, also after opening again"(open) {
    const first = await open();
    await first.view("changes");
    await first.$("changesNone").waitFor();
    await first.$("saveBaseline").click();
    await first.$("changesSame").waitFor();
    await first.close();
    const { document } = first.state;
    variableNamed(document, "spacing/1_5").valuesByMode["1:3"] = 10;
    document.variables = document.variables.filter(({ name }) => name !== "link");
    const plugin = await open({ state: first.state });
    await plugin.view("changes");
    assert.equal(await plugin.text("changesTotal"), "2");
    assert.match(await plugin.text("changesList"), /변경\s+spacing\/1_5\s+8\s+→ 10/);
    assert.match(await plugin.text("changesList"), /삭제\s+link/);
  },

  async "a view-only file still exports, and says the baseline was not saved"(open) {
    const plugin = await open({ canEdit: false });
    assert.ok((await plugin.copy("copyTokens")).includes("primary"));
    await plugin.view("changes");
    await plugin.$("saveBaseline").click();
    await plugin.shows("toastText", "기준을 저장하지 못했어요");
  },

  async "an empty file shows how to start"(open) {
    const state = { document: { ...createDocument(), collections: [], variables: [], textStyles: [], effectStyles: [], paintStyles: [] }, clientStorage: new Map(), pluginData: new Map() };
    const plugin = await open({ state });
    await plugin.$("empty").waitFor();
  },

  async "language and Connect progress are kept after opening again"(open) {
    const first = await open();
    await first.view("connect");
    await first.copy("copyCommand");
    await first.$("language").click();
    await first.shows("language", "한국어");
    await first.close();
    const plugin = await open({ state: first.state });
    await plugin.shows("refresh", "Refresh");
    await plugin.shows("doneCount", "2/3");
  },

  async "every view fits the window in both themes and languages"(open) {
    for (const [theme, locale] of [["light", "ko-KR"], ["dark", "en-US"]]) {
      const plugin = await open({ theme, locale });
      plugin.select("Home");
      await plugin.shows("selectionCount", "1");
      for (const button of await plugin.ui.locator(".nav [data-view]").all()) {
        await button.click();
        const name = await button.getAttribute("data-view");
        const wide = await plugin.$(`view-${name}`).evaluate((view) => [document.documentElement, view, ...view.querySelectorAll(":scope > *")]
          .filter((element) => element.id !== "board" && element.scrollWidth > element.clientWidth + 1).map(({ tagName, id, className }) => `${tagName}#${id}.${className}`));
        assert.deepEqual(wide, [], `${name} is wider than the window (${theme}, ${locale})`);
        if (shots) await plugin.shot(`${name}-${theme}-${locale.slice(0, 2)}`);
      }
    }
  }
};

const selected = Object.entries(checks).filter(([name]) => name.toLowerCase().includes(only.toLowerCase()));
if (!selected.length) fail(`No check has "${only}" in its name:\n${Object.keys(checks).join("\n")}`);
let failures = 0;

async function runCheck([name, check]) {
  const opened = [];
  try {
    await check((options) => openPlugin(opened, options));
    assert.deepEqual(opened.flatMap((plugin) => plugin.errors()), [], "No errors in the plugin or its window");
    console.log(`✓ ${name}`);
  } catch (error) {
    failures++;
    const shot = await opened.at(-1)?.shot(`failed-${Object.keys(checks).indexOf(name) + 1}`).catch(() => undefined);
    const errors = opened.flatMap((plugin) => plugin.errors());
    console.log(`✗ ${name}\n${[error.message, ...errors, shot && `Screenshot: ${shot}`].filter(Boolean).join("\n").replace(/^/gm, "  ")}`);
  }
  for (const plugin of opened) await plugin.close().catch(() => undefined);
}

const queue = [...selected];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await runCheck(queue.shift()); }));
await browser.close();
rmSync(scratch, { recursive: true, force: true });
console.log(failures ? `${failures} of ${selected.length} checks failed` : `${selected.length} checks passed${shots ? `. Screenshots: ${shotDir}` : ""}`);
process.exitCode = failures ? 1 : 0;
