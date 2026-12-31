import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExports } from "./exportVariables.js";

const html = readFileSync(new URL("./ui.html", import.meta.url), "utf8");
const code = readFileSync(new URL("./code.ts", import.meta.url), "utf8");
const uiMessageStart = code.indexOf("type UiMessage");
const uiMessageUnion = code.slice(uiMessageStart, code.indexOf("\n\n", uiMessageStart));

describe("plugin ↔ UI message contract", () => {
  it("UI handles every message type code.ts posts", () => {
    const posted = new Set([...code.replace(uiMessageUnion, "").matchAll(/type: "([a-z-]+)"/g)].map((match) => match[1]));
    expect(posted.size).toBeGreaterThan(0);
    for (const type of posted) expect(html.includes(`message.type === "${type}"`), `ui.html does not handle "${type}"`).toBe(true);
  });

  it("code.ts accepts every message type the UI posts", () => {
    const accepted = new Set([...uiMessageUnion.matchAll(/type: "([a-z-]+)"/g)].map((match) => match[1]));
    const sent = new Set([...html.matchAll(/pluginMessage: \{ type: "([a-z-]+)"/g)].map((match) => match[1]));
    expect(sent.size).toBeGreaterThan(0);
    for (const type of sent) expect(accepted, `code.ts UiMessage lacks "${type}"`).toContain(type);
  });
});

type PluginMessage = { type: string; requestId?: number; [key: string]: unknown };

const doms: JSDOM[] = [];

// Loads ui.html as Figma would host it; parent.postMessage is stubbed so UI → plugin messages are recorded, not looped back.
function openUi(language = "ko-KR") {
  const sent: PluginMessage[] = [];
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window) {
      Object.defineProperty(window.navigator, "language", { value: language });
      Object.defineProperty(window, "parent", { value: { postMessage: (data: { pluginMessage: PluginMessage }) => sent.push(data.pluginMessage) } });
    }
  });
  doms.push(dom);
  const { window } = dom;
  const $ = (id: string) => {
    const element = window.document.getElementById(id);
    if (!element) throw new Error(`#${id} not found`);
    return element;
  };
  const receive = (pluginMessage: PluginMessage) => window.dispatchEvent(new window.MessageEvent("message", { data: { pluginMessage } }));
  const lastSent = (type: string) => sent.filter((message) => message.type === type).at(-1);
  return { window, $, sent, receive, lastSent };
}

const exportsMessage = (requestId: number | undefined) => ({
  type: "exports",
  requestId,
  baselineSavedAt: null,
  ...createExports(
    [{ id: "c", name: "Brand", modes: [{ modeId: "light", name: "Light" }] }],
    [{ id: "v", name: "spacing/base", description: "", variableCollectionId: "c", resolvedType: "FLOAT", valuesByMode: { light: 8 } }]
  )
});

afterEach(() => {
  vi.useRealTimers();
  for (const dom of doms.splice(0)) dom.window.close();
});

describe("plugin UI", () => {
  it("starts loading, asks for data, then shows exported tokens", () => {
    const ui = openUi();
    expect(ui.$("loading").hidden).toBe(false);
    const ready = ui.lastSent("ui-ready");
    expect(ready).toBeDefined();

    ui.receive(exportsMessage(ready?.requestId));

    expect(ui.$("loading").hidden).toBe(true);
    expect(ui.$("error").hidden).toBe(true);
    expect(ui.$("tokenCount").textContent).toBe("1");
    expect(ui.$("view-tokens").hidden).toBe(false);
  });

  it("copies tokens.json and keeps it as the baseline", () => {
    const ui = openUi();
    const message = exportsMessage(ui.lastSent("ui-ready")?.requestId);
    ui.receive(message);
    let copied = "";
    ui.window.document.execCommand = () => {
      copied = ui.window.document.querySelector("textarea")?.value ?? "";
      return true;
    };
    ui.$("copyTokens").click();
    expect(copied).toBe(message.files["tokens.json"]);
    expect(ui.lastSent("save-baseline")?.tokens).toBe(copied);
    expect([...ui.$("individualDownloads").children].map((button) => button.textContent)).toContain("tokens.json");
  });

  const startCopying = (ui: ReturnType<typeof openUi>) => {
    const copied: string[] = [];
    ui.window.document.execCommand = () => {
      copied.push(ui.window.document.querySelector("textarea")?.value ?? "");
      return true;
    };
    return copied;
  };

  it("connects with two copies: the command, then the tokens", () => {
    const ui = openUi();
    const message = exportsMessage(ui.lastSent("ui-ready")?.requestId);
    ui.receive(message);
    const copied = startCopying(ui);
    expect((ui.$("copyTokensStep") as HTMLButtonElement).disabled).toBe(true);
    ui.$("copyCommand").click();
    expect(ui.lastSent("save-progress")?.progress).toEqual({ step2: true, step3: false });
    ui.$("copyTokensStep").click();
    expect(ui.lastSent("save-progress")?.progress).toEqual({ step2: true, step3: true });
    expect(copied).toEqual(["npx --yes figma-token@2 paste --ci --watch", message.files["tokens.json"]]);
    expect(ui.$("celebrate").hidden).toBe(false);
  });

  it("reads the tokens again after a stay on the canvas, and copies the new ones", () => {
    vi.useFakeTimers();
    const ui = openUi();
    const message = exportsMessage(ui.lastSent("ui-ready")?.requestId);
    ui.receive(message);
    const copied = startCopying(ui);
    const move = (type: string) => ui.window.document.documentElement.dispatchEvent(new ui.window.Event(type));
    const now = ui.window.Date.now();
    const clock = vi.spyOn(ui.window.Date, "now").mockReturnValue(now);
    move("mouseleave");
    clock.mockReturnValue(now + 500);
    move("mouseenter");
    expect(ui.lastSent("read-tokens")).toBeUndefined();

    move("mouseleave");
    clock.mockReturnValue(now + 5000);
    move("mouseenter");
    const read = ui.lastSent("read-tokens");
    expect(read?.requestId).toBeGreaterThan(0);
    ui.$("copyTokens").click();
    expect(copied).toEqual([]);
    const files = { ...message.files, "tokens.json": message.files["tokens.json"].replace("8", "10") };
    ui.receive({ ...message, requestId: read?.requestId, files });
    expect(copied).toEqual([files["tokens.json"]]);
  });

  it("offers the selected frame and the page's components as one file each", () => {
    const ui = openUi();
    const requestId = ui.lastSent("ui-ready")?.requestId;
    ui.receive(exportsMessage(requestId));
    const frame = { type: "manifest", requestId, filename: "figma-frames.zip", count: 1, tokenCount: 1, usageCount: 1 };
    ui.receive({ ...frame, files: { "frames/token-usage-Home.json": "{}" } });
    expect(ui.$("selectionFile").textContent).toBe("token-usage-Home.json");
    ui.receive({ ...frame, files: { "frames/a.json": "{}", "frames/b.json": "{}" } });
    expect(ui.$("selectionFile").textContent).toBe("figma-frames.zip");
    const manifest = (kind: string, filename: string) => ({ kind, filename, file: JSON.stringify({ [kind]: [] }), count: 1, variableCount: 0 });
    ui.receive({ type: "page-components", requestId, page: "P", manifests: [manifest("components", "components.json"), manifest("componentSets", "component-sets.json")] });
    expect(ui.$("componentsFile").textContent).toBe("page-components.json");
    ui.receive({ type: "page-components", requestId, page: "P", manifests: [] });
    expect(ui.$("componentsFile").textContent).toBe("");
  });

  it("opens every view from its menu button", () => {
    const ui = openUi();
    ui.receive(exportsMessage(ui.lastSent("ui-ready")?.requestId));
    const buttons = [...ui.window.document.querySelectorAll<HTMLButtonElement>(".nav [data-view]")];
    expect(buttons.map((button) => button.dataset.view)).toContain("patch");
    for (const button of buttons) {
      button.click();
      const visible = [...ui.window.document.querySelectorAll<HTMLElement>(".view")].filter((section) => !section.hidden);
      expect(visible.map((section) => section.id)).toEqual([`view-${button.dataset.view}`]);
    }
  });

  it("shows an export error and retries through refresh", () => {
    const ui = openUi();
    ui.receive({ type: "error", requestId: ui.lastSent("ui-ready")?.requestId, message: "boom" });
    expect(ui.$("error").hidden).toBe(false);
    expect(ui.$("errorText").textContent).toBe("오류: boom");

    ui.$("retry").click();
    const refresh = ui.lastSent("refresh");
    expect(refresh?.requestId).toBeGreaterThan(0);
    expect(ui.$("loading").hidden).toBe(false);

    ui.receive(exportsMessage(refresh?.requestId));
    expect(ui.$("error").hidden).toBe(true);
    expect(ui.$("tokenCount").textContent).toBe("1");
  });

  it("drops replies to a superseded request", () => {
    const ui = openUi();
    const stale = ui.lastSent("ui-ready")?.requestId;
    ui.$("refresh").click();
    ui.receive({ type: "error", requestId: stale, message: "old" });
    expect(ui.$("error").hidden).toBe(true);
  });

  it("selection: analyzing, then none or unsupported from manifest-none", () => {
    vi.useFakeTimers();
    const ui = openUi();
    ui.receive({ type: "selection-changed" });
    vi.advanceTimersByTime(300);
    const read = ui.lastSent("read-selection");
    expect(read).toBeDefined();
    expect(ui.$("selectionEmptyTitle").textContent).toBe("선택한 항목을 분석하고 있어요");

    ui.receive({ type: "manifest-none", requestId: read?.requestId, selected: 1 });
    expect(ui.$("selectionEmptyTitle").textContent).toBe("분석할 수 없는 항목이에요");

    ui.receive({ type: "manifest-none", requestId: read?.requestId, selected: 0 });
    expect(ui.$("selectionEmptyTitle").textContent).toBe("선택한 항목이 없어요");
  });
});

describe("components view", () => {
  const manifest = {
    kind: "componentSets",
    filename: "component-sets.json",
    file: JSON.stringify({ componentSets: [
      { component: { name: "Button", variants: [{}, {}, {}, {}] }, variables: ["a", "b", "c"] },
      { component: { name: "Alert", variants: [{}, {}, {}] }, variables: ["d", "e"] }
    ] }),
    count: 2,
    variableCount: 5
  };

  it("shows page components on open without a selection", () => {
    const ui = openUi();
    expect(ui.$("componentsEmptyTitle").textContent).toBe("컴포넌트를 분석하고 있어요");
    ui.receive({ type: "page-components", requestId: ui.lastSent("ui-ready")?.requestId, page: "Page 1", manifests: [manifest] });

    expect(ui.$("componentsEmpty").hidden).toBe(true);
    expect(ui.$("componentsDownloads").textContent).toBe("component-sets.json");
    expect(ui.$("componentsDownloads").querySelector("button")?.title).toBe("2개 Component Set · 5개 Variable 다운로드");
    expect(ui.$("componentsCount").textContent).toBe("2");
    expect(ui.$("componentsBoard").hidden).toBe(false);
    expect([...ui.$("componentsBoard").querySelectorAll(".token")].map((card) => card.textContent)).toEqual(["Button4 variants", "Alert3 variants"]);
    expect(ui.$("componentsBoard").querySelector(".column-head")?.textContent).toBe("Component Set2");
  });

  it("re-reads on page change and shows the empty and error states", () => {
    const ui = openUi();
    ui.receive({ type: "page-changed" });
    const read = ui.lastSent("read-components");
    expect(read?.requestId).toBeGreaterThan(0);

    ui.receive({ type: "page-components", requestId: read?.requestId, page: "Icons", manifests: [] });
    expect(ui.$("componentsEmptyTitle").textContent).toBe("이 페이지에 컴포넌트가 없어요");
    expect(ui.$("componentsBoard").hidden).toBe(true);
    expect(ui.$("componentsEmptyText").textContent).toContain("\"Icons\" 페이지에");

    ui.receive({ type: "page-components-error", requestId: read?.requestId, message: "boom" });
    expect(ui.$("componentsEmptyTitle").textContent).toBe("컴포넌트를 분석하지 못했어요");
    expect(ui.$("componentsErrors").textContent).toContain("분석 결과를 만들지 못했습니다");
  });

  it("ignores components replies for an older page", () => {
    const ui = openUi();
    const stale = ui.lastSent("ui-ready")?.requestId;
    ui.receive({ type: "page-changed" });
    ui.receive({ type: "page-components", requestId: stale, page: "Old", manifests: [manifest] });
    expect(ui.$("componentsDownloads").children.length).toBe(0);
  });
});

describe("languages", () => {
  const korean = /[가-힣]/;
  const visibleTexts = (window: { document: Document }) => [...window.document.body.querySelectorAll("*")]
    .filter((element) => !["SCRIPT", "STYLE"].includes(element.tagName) && element.id !== "language")
    .flatMap((element) => [element.getAttribute("title"), element.getAttribute("aria-label"), ...[...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent)])
    .filter((text): text is string => Boolean(text?.trim()));

  it("translates every text given to t()", () => {
    const [, dictionary] = /const english = \{\n([\s\S]*?)\n {4}\};/.exec(html) ?? [];
    const english = JSON.parse(`{${dictionary}}`) as Record<string, string>;
    const script = html.slice(html.indexOf("let language ="));
    const strings = [...script.matchAll(/"((?:[^"\\\n]|\\.)*[가-힣](?:[^"\\\n]|\\.)*)"/g)].map((match) => JSON.parse(`"${match[1]}"`));
    expect(strings.length).toBeGreaterThan(50);
    expect(strings.filter((text) => !(text in english) && text !== "한국어")).toEqual([]);
    for (const [key, value] of Object.entries(english)) {
      expect(korean.test(value), value).toBe(false);
      expect(value.match(/\{\d\}/g)?.sort() ?? [], key).toEqual(key.match(/\{\d\}/g)?.sort() ?? []);
    }
  });

  it("starts in English outside Korea and shows no Korean", () => {
    const ui = openUi("en-US");
    const message = exportsMessage(ui.lastSent("ui-ready")?.requestId);
    ui.receive({ ...message, baselineSavedAt: 1, changes: [], skipped: [{ name: "x", reason: "unsupported-type", collection: "c" }] });
    ui.receive({ type: "page-components", requestId: ui.lastSent("ui-ready")?.requestId, page: "Icons", manifests: [] });
    expect(visibleTexts(ui.window).filter((text) => korean.test(text))).toEqual([]);
    expect(ui.$("refresh").textContent).toBe("Refresh");
    expect(ui.$("componentsEmptyText").textContent).toContain('"Icons" has no components');
  });

  it("switches both ways, saves the choice, and reads the data again", () => {
    const ui = openUi();
    const before = visibleTexts(ui.window);
    ui.receive(exportsMessage(ui.lastSent("ui-ready")?.requestId));
    ui.$("language").click();
    expect(ui.lastSent("save-language")?.language).toBe("en");
    ui.receive(exportsMessage(ui.lastSent("refresh")?.requestId));
    expect(ui.window.document.querySelector<HTMLElement>("#board .token")?.title).toContain("Copy name");
    expect(ui.window.document.documentElement.lang).toBe("en");
    ui.$("language").click();
    expect(ui.$("refresh").textContent).toBe("새로고침");
    for (const text of before.filter((item) => korean.test(item) && !/^(선택한 항목이|캔버스에서)/.test(item))) expect(visibleTexts(ui.window)).toContain(text);
  });

  it("reads again when switched on the error screen", () => {
    const ui = openUi();
    ui.receive({ type: "error", requestId: ui.lastSent("ui-ready")?.requestId, message: "boom" });
    expect(ui.$("errorText").textContent).toBe("오류: boom");
    ui.$("language").click();
    ui.receive({ type: "error", requestId: ui.lastSent("refresh")?.requestId, message: "boom" });
    expect(ui.$("errorText").textContent).toBe("Error: boom");
  });

  it("follows a saved choice before the tokens arrive", () => {
    const ui = openUi();
    ui.receive({ type: "language", language: "en" });
    expect(ui.lastSent("refresh")).toBeUndefined();
    ui.receive(exportsMessage(ui.lastSent("ui-ready")?.requestId));
    expect(ui.$("copyTokens").textContent).toBe("Copy tokens");
  });
});
