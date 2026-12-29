import { afterEach, expect, it, vi } from "vitest";

type FakeNode = Record<string, unknown> & { id: string; name: string; type: string; parent?: FakeNode; children: FakeNode[] };

const alias = (id: string) => ({ fills: [{ type: "VARIABLE_ALIAS", id }] });

function node(type: string, name: string, boundVariables: unknown, children: FakeNode[] = [], extra = {}): FakeNode {
  const self: FakeNode = { id: name, name, type, boundVariables, children, componentPropertyDefinitions: {}, ...extra };
  for (const child of children) child.parent = self;
  self.findAll = () => children.flatMap((child) => [child, ...(child.findAll as () => FakeNode[])()]);
  return self;
}

async function openPlugin(getLocalVariablesAsync: () => Promise<unknown[]>) {
  const events: string[] = [];
  const posts: Array<Record<string, unknown> & { type: string }> = [];
  const variant = (name: string, id: string) => node("COMPONENT", name, {}, [node("TEXT", `${name}-text`, alias(id))], { variantProperties: { state: name } });
  const set = node("COMPONENT_SET", "Button", alias("shared"), [variant("on", "shared"), variant("off", "other")]);
  const single = node("COMPONENT", "Icon", alias("shared"));
  const frame = node("FRAME", "Home", {}, [node("GROUP", "Row", {}, [node("TEXT", "A", alias("shared")), node("TEXT", "B", alias("shared"))])]);
  const getVariableByIdAsync = vi.fn(async (id: string) => ({ id, name: `color/${id}`, variableCollectionId: "c" }));
  const figma = {
    viewport: { bounds: { height: 640 }, zoom: 1 },
    showUI: () => undefined,
    on: () => undefined,
    ui: { onmessage: (_: unknown) => undefined, postMessage: (message: { type: string }) => { events.push(message.type); posts.push(message); } },
    clientStorage: { getAsync: async () => null },
    root: { getPluginData: () => "" },
    getLocalTextStylesAsync: async () => [],
    getLocalEffectStylesAsync: async () => [],
    getLocalPaintStylesAsync: async () => [],
    currentPage: { name: "Page", selection: [frame], findAllWithCriteria: (): FakeNode[] => { events.push("scan"); return [set, single]; } },
    variables: { getLocalVariableCollectionsAsync: async () => [], getLocalVariablesAsync, getVariableByIdAsync, getVariableCollectionByIdAsync: async () => null }
  };
  vi.stubGlobal("figma", figma);
  vi.stubGlobal("__html__", "");
  vi.resetModules();
  await import("./code.js");
  figma.ui.onmessage({ type: "ui-ready", requestId: 1 });
  await vi.waitFor(() => expect(events).toContain("page-components"));
  return { events, posts, getVariableByIdAsync, figma };
}

afterEach(() => vi.unstubAllGlobals());

it("posts tokens before scanning the page, and reads each variable once per analysis", async () => {
  const { events, posts, getVariableByIdAsync } = await openPlugin(async () => []);
  expect(events.indexOf("exports")).toBeLessThan(events.indexOf("scan"));
  // "shared" for the frame, then "shared" and "other" for the components.
  expect(getVariableByIdAsync).toHaveBeenCalledTimes(3);

  const frames = posts.find((post) => post.type === "manifest")?.files as Record<string, string>;
  expect(JSON.parse(Object.values(frames)[0]).tokens).toEqual({ "color/shared": ["Row / A", "Row / B"] });

  const manifests = posts.find((post) => post.type === "page-components")?.manifests as Array<{ kind: string; file: string }>;
  const [set] = JSON.parse(manifests.find(({ kind }) => kind === "componentSets")?.file ?? "").componentSets;
  expect(set.variables).toEqual(["color/other", "color/shared"]);
  expect(set.component.variants.map((variant: { variables: string[] }) => variant.variables)).toEqual([["color/shared"], ["color/other"]]);
});

it("still analyzes components when reading variables fails", async () => {
  const { events } = await openPlugin(async () => { throw new Error("no access"); });
  expect(events).toContain("error");
  expect(events).toContain("page-components");
});

// Each node's findAll outlasts a scan slice, so the scan pauses before the next component.
function slowComponents(count: number, onScan: (index: number) => void) {
  return Array.from({ length: count }, (_, index) => node("COMPONENT", `C${index}`, {}, [], {})).map((component, index) => Object.assign(component, {
    findAll: () => {
      onScan(index);
      for (const end = Date.now() + 15; Date.now() < end;);
      return [];
    }
  }));
}

it("stops a component scan when a newer request arrives", async () => {
  const { figma, posts } = await openPlugin(async () => []);
  posts.length = 0;
  const scanned: number[] = [];
  const slow = slowComponents(5, (index) => {
    scanned.push(index);
    if (index === 1) setTimeout(() => {
      figma.currentPage.findAllWithCriteria = () => [];
      figma.ui.onmessage({ type: "read-components", requestId: 3 });
    }, 0);
  });
  figma.currentPage.findAllWithCriteria = () => slow;
  figma.ui.onmessage({ type: "read-components", requestId: 2 });
  await vi.waitFor(() => expect(posts.map((post) => post.requestId)).toEqual([3]));
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(scanned.length).toBeLessThan(5);
  expect(posts.map((post) => post.requestId)).toEqual([3]);
});

it("skips a component deleted while the scan is paused", async () => {
  const { figma, posts } = await openPlugin(async () => []);
  posts.length = 0;
  const slow = slowComponents(3, (index) => { if (index === 0) slow[1].removed = true; });
  figma.currentPage.findAllWithCriteria = () => slow;
  figma.ui.onmessage({ type: "read-components", requestId: 2 });
  await vi.waitFor(() => expect(posts).toHaveLength(1));
  const [{ file }] = posts[0].manifests as Array<{ file: string }>;
  expect(JSON.parse(file).components.map(({ component }: { component: { name: string } }) => component.name)).toEqual(["C0", "C2"]);
});

it("resolves aliases into a library, and restores a baseline larger than one plugin data entry", async () => {
  const variable = (id: string, name: string, value: unknown) => ({ id, name, description: "", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { m: value }, scopes: [], remote: false });
  const white = { r: 1, g: 1, b: 1, a: 1 };
  const locals = [variable("link", "color/link", { type: "VARIABLE_ALIAS", id: "lib" }), ...Array.from({ length: 600 }, (_, index) => variable(`v${index}`, `color/n${index}`, white))];
  const { figma, posts, getVariableByIdAsync } = await openPlugin(async () => locals);
  getVariableByIdAsync.mockImplementation(async (id: string) => variable(id, "color/library", white) as never);
  const data = new Map<string, string>();
  Object.assign(figma.root, { getPluginData: (key: string) => data.get(key) ?? "", setPluginData: (key: string, value: string) => data.set(key, value) });
  const refresh = async (requestId: number) => {
    figma.ui.onmessage({ type: "refresh", requestId });
    // The page scan comes last. Leaving it running would outlive the stubbed figma global.
    await vi.waitFor(() => expect(posts.some((post) => post.type === "page-components" && post.requestId === requestId)).toBe(true));
    return vi.waitFor(() => {
      const post = posts.find((candidate) => candidate.type === "exports" && candidate.requestId === requestId);
      if (!post) throw new Error("no exports yet");
      return post as typeof post & { count: number; changes: unknown; files: Record<string, string> };
    });
  };
  const first = await refresh(5);
  expect(first.count).toBe(601);
  expect(first.files["variables.css"]).toContain("--color-link: #ffffff;");
  figma.ui.onmessage({ type: "save-baseline", tokens: first.files["tokens.json"] });
  expect(data.size).toBeGreaterThan(2);
  expect(Math.max(...[...data.values()].map((value) => value.length))).toBeLessThanOrEqual(30_000);
  expect((await refresh(6)).changes).toEqual([]);
});
