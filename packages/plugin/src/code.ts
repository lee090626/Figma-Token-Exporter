/// <reference types="@figma/plugin-typings" />

import { isDesignTokenArray, readVersionedTokens, type DesignToken, type FigmaStyle } from "@lee090626/core";
import { collectVariableIds, createComponentManifest, createFrameManifest, frameManifestFiles } from "./componentManifest.js";
import { createExports, missingAliasIds, type PluginCollection, type PluginVariable } from "./exportVariables.js";

const WAITLIST_URL = "https://github.com/lee090626/Figma-Token-Exporter/issues/new?template=team-waitlist.yml";
const PROGRESS_KEY = "connectProgress";
const LANGUAGE_KEY = "language";
// Stored on the document so everyone editing the file shares the same baseline.
const BASELINE_KEY = "tokenBaseline";
// Figma allows 100 kB per plugin data entry, and one character takes up to 3 bytes.
const BASELINE_CHUNK = 30_000;

// Fixed size: width 880, height matches the visible canvas.
figma.showUI(__html__, { width: 880, height: Math.max(320, Math.round(figma.viewport.bounds.height * figma.viewport.zoom)), themeColors: true });

// UI → plugin messages. ui.html mirrors this list; requestId is echoed so the UI can drop stale replies.
type UiMessage =
  | { type: "ui-ready"; requestId?: number }
  | { type: "refresh"; requestId?: number }
  | { type: "read-tokens"; requestId?: number }
  | { type: "read-selection"; requestId?: number }
  | { type: "read-components"; requestId?: number }
  | { type: "save-progress"; progress?: { step2?: boolean; step3?: boolean } }
  | { type: "save-language"; language: "en" | "ko" }
  | { type: "open-waitlist" }
  | { type: "save-baseline"; tokens: string; explicit?: boolean };

interface Reply { type: string; [key: string]: unknown }
const post = (reply: Reply) => figma.ui.postMessage(reply);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const save = (key: string, value: unknown) => { figma.clientStorage.setAsync(key, value).catch(() => undefined); };

// The UI answers these two by asking for a new analysis.
figma.on("selectionchange", () => post({ type: "selection-changed" }));
figma.on("currentpagechange", () => post({ type: "page-changed" }));

figma.ui.onmessage = (message: UiMessage) => {
  switch (message.type) {
    case "ui-ready": return start(message.requestId);
    case "refresh": return sendAll(message.requestId);
    case "read-tokens": return sendTokens(message.requestId);
    case "read-selection": return sendSelection(message.requestId);
    case "read-components": return sendComponents(message.requestId);
    case "save-progress": return save(PROGRESS_KEY, { step2: Boolean(message.progress?.step2), step3: Boolean(message.progress?.step3) });
    case "save-language": return save(LANGUAGE_KEY, message.language);
    case "open-waitlist": return figma.openExternal(WAITLIST_URL);
    case "save-baseline": return post({ type: "baseline-saved", explicit: Boolean(message.explicit), ...saveBaseline(message.tokens) });
  }
};

async function start(requestId?: number) {
  figma.clientStorage.getAsync(PROGRESS_KEY).then((progress) => post({ type: "progress", progress })).catch(() => undefined);
  // Before the tokens, so they are drawn once. Without a saved choice the UI follows the browser's language.
  const language = await figma.clientStorage.getAsync(LANGUAGE_KEY).catch(() => undefined);
  if (language === "en" || language === "ko") post({ type: "language", language });
  await sendAll(requestId);
}

async function sendTokens(requestId = 0) {
  try {
    post({ type: "exports", requestId, ...await readExports() });
  } catch (error) {
    post({ type: "error", requestId, message: errorMessage(error) });
  }
}

// Tokens go first, then the node scans, which take long on large pages.
async function sendAll(requestId = 0) {
  latest.selection = Math.max(latest.selection, requestId);
  latest.components = Math.max(latest.components, requestId);
  await sendTokens(requestId);
  await pause();
  await sendSelection(requestId);
  await sendComponents(requestId);
}

// Scans share Figma's main thread: work for one slice, then let the canvas and the plugin UI update.
const SLICE_MS = 12;
let sliceEnd = 0;

async function pause() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  sliceEnd = Date.now() + SLICE_MS;
}

// The UI numbers its requests upward and drops replies to old ones, so a scan stops once a newer request arrives.
const latest = { selection: 0, components: 0 };
const superseded = new Error("A newer request arrived");
/** Awaited between nodes. True when it let the canvas run, so nodes may be gone. */
type Tick = () => Promise<boolean>;

async function scan(kind: keyof typeof latest, requestId: number, analyze: (tick: Tick) => Promise<Reply>, failure: Reply) {
  latest[kind] = Math.max(latest[kind], requestId);
  const stopIfOld = () => { if (requestId < latest[kind]) throw superseded; };
  try {
    stopIfOld();
    const reply = await analyze(async () => {
      const isDue = Date.now() >= sliceEnd;
      if (isDue) await pause();
      stopIfOld();
      return isDue;
    });
    stopIfOld();
    post({ ...reply, requestId });
  } catch (error) {
    if (error !== superseded) post({ ...failure, requestId, message: errorMessage(error) });
  }
}

const sendSelection = (requestId = 0) => scan("selection", requestId, analyzeSelection, { type: "manifest-error", kind: "frame" });
const sendComponents = (requestId = 0) => scan("components", requestId, analyzeComponents, { type: "page-components-error" });

function readBaseline(): { tokens: DesignToken[]; savedAt: number } | null {
  try {
    let saved = JSON.parse(figma.root.getPluginData(BASELINE_KEY) || "null");
    // Baselines saved before v0.3.0 hold the tokens in this one entry.
    if (typeof saved?.chunks === "number") {
      const chunks = Array.from({ length: saved.chunks }, (_, index) => figma.root.getPluginData(`${BASELINE_KEY}.${index}`));
      saved = { savedAt: saved.savedAt, tokens: JSON.parse(chunks.join("")) };
    }
    return isDesignTokenArray(saved?.tokens) && typeof saved.savedAt === "number" ? saved : null;
  } catch {
    return null;
  }
}

function saveBaseline(tokensJson: string) {
  try {
    const tokens = readVersionedTokens(JSON.parse(tokensJson));
    if (!tokens) return { ok: false };
    const savedAt = Date.now();
    const json = JSON.stringify(tokens);
    const chunks = Math.ceil(json.length / BASELINE_CHUNK);
    for (let index = 0; index < chunks; index++) figma.root.setPluginData(`${BASELINE_KEY}.${index}`, json.slice(index * BASELINE_CHUNK, (index + 1) * BASELINE_CHUNK));
    figma.root.setPluginData(BASELINE_KEY, JSON.stringify({ savedAt, chunks }));
    return { ok: true, savedAt };
  } catch {
    // View-only files cannot store plugin data.
    return { ok: false };
  }
}

// Figma objects read each property from the document, so the ones needed are copied once.
const pick = <T, K extends keyof T>(source: T, ...keys: K[]) => Object.fromEntries(keys.map((key) => [key, source[key]])) as Pick<T, K>;
const copyCollection = (collection: VariableCollection): PluginCollection => pick(collection, "id", "name", "defaultModeId", "modes");
const copyVariable = (variable: Variable): PluginVariable => pick(variable, "id", "name", "description", "variableCollectionId", "resolvedType", "valuesByMode", "scopes", "remote");

async function loadAll<T>(ids: Iterable<string>, load: (id: string) => Promise<T | null>): Promise<T[]> {
  const loaded = await Promise.all([...new Set(ids)].map(load));
  return loaded.filter((item) => item !== null);
}
const loadVariable = (id: string) => figma.variables.getVariableByIdAsync(id);
const loadCollection = (id: string) => figma.variables.getVariableCollectionByIdAsync(id);

async function readExports() {
  const baseline = readBaseline();
  const [localCollections, localVariables, texts, effects, paints] = await Promise.all([
    figma.variables.getLocalVariableCollectionsAsync(),
    figma.variables.getLocalVariablesAsync(),
    figma.getLocalTextStylesAsync(),
    figma.getLocalEffectStylesAsync(),
    figma.getLocalPaintStylesAsync()
  ]);
  const collections = localCollections.map(copyCollection);
  const variables = localVariables.map(copyVariable);
  const styles: FigmaStyle[] = [
    ...texts.map((style) => pick(style, "type", "name", "description", "fontName", "fontSize", "lineHeight", "letterSpacing", "textCase", "boundVariables")),
    ...effects.map((style) => pick(style, "type", "name", "description", "effects")),
    ...paints.map((style) => pick(style, "type", "name", "description", "paints"))
  ];

  // Adds the library variables that local aliases and styles lead to, and their collections. Ids Figma cannot load stay missing and are reported.
  const tried = new Set<string>();
  for (;;) {
    const ids = missingAliasIds(variables, styles).filter((id) => !tried.has(id));
    if (!ids.length) break;
    for (const id of ids) tried.add(id);
    for (const variable of await loadAll(ids, (id) => loadVariable(id).catch(() => null))) variables.push({ ...copyVariable(variable), remote: true });
  }
  const known = new Set(collections.map(({ id }) => id));
  const missing = variables.map(({ variableCollectionId }) => variableCollectionId).filter((id) => !known.has(id));
  collections.push(...(await loadAll(missing, (id) => loadCollection(id).catch(() => null))).map(copyCollection));

  return { baselineSavedAt: baseline?.savedAt ?? null, ...createExports(collections, variables, baseline?.tokens ?? null, styles) };
}

/** Names as "Collection / variable". Deleted variables have none. */
async function variableNamesById(ids: Iterable<string>) {
  const variables = await loadAll(ids, loadVariable);
  const collections = await loadAll(variables.map(({ variableCollectionId }) => variableCollectionId), loadCollection);
  const collectionNames = new Map(collections.map(({ id, name }) => [id, name]));
  return new Map(variables.map(({ id, name, variableCollectionId }) => {
    const collection = collectionNames.get(variableCollectionId);
    return [id, collection ? `${collection} / ${name}` : name];
  }));
}

async function analyzeSelection(tick: Tick): Promise<Reply> {
  const { selection } = figma.currentPage;
  const frames = selection.filter((node) => node.type === "FRAME");
  if (!frames.length) return { type: "manifest-none", selected: selection.length };

  const scans: FrameScan[] = [];
  for (const frame of frames) scans.push(...await scanFrame(frame, tick));
  const names = await variableNamesById(scans.flatMap(({ usages }) => [...usages.keys()]));
  const manifests = scans.map(({ name, usages }) => createFrameManifest(name, [...usages].flatMap(([id, usedBy]) => {
    const token = names.get(id);
    return token ? [{ name: token, usedBy }] : [];
  })));
  const tokens = manifests.flatMap((manifest) => Object.values(manifest.tokens));
  return { type: "manifest", kind: "frames", filename: "figma-frames.zip", files: frameManifestFiles(manifests), count: manifests.length, tokenCount: tokens.length, usageCount: tokens.flat().length };
}

// Everything the manifests need is copied out of the nodes, since they can be deleted while a scan is paused.
interface FrameScan { name: string; usages: Map<string, string[]> }

/** Returns nothing when the frame was deleted meanwhile. */
async function scanFrame(frame: FrameNode, tick: Tick): Promise<FrameScan[]> {
  await tick();
  if (frame.removed) return [];
  const { name } = frame;
  const usages: FrameScan["usages"] = new Map();
  // Caches every ancestor, so siblings do not walk up the tree again.
  const paths = new Map([[frame.id, name]]);
  const pathOf = (node: BaseNode): string => {
    const path = paths.get(node.id) ?? (node.parent ? `${pathOf(node.parent)} / ${node.name}` : node.name);
    paths.set(node.id, path);
    return path;
  };
  const ids = new Set<string>();
  let paused = false;
  for (const node of [frame, ...frame.findAll()]) {
    paused = await tick() || paused;
    if (paused && frame.removed) return [];
    if (paused && node.removed) continue;
    ids.clear();
    collectVariableIds(node.boundVariables, ids);
    for (const id of ids) {
      const usedBy = usages.get(id);
      if (usedBy) usedBy.push(pathOf(node));
      else usages.set(id, [pathOf(node)]);
    }
  }
  return [{ name, usages }];
}

// Components and component sets on the current page, read without a selection. Variants are covered by their set.
async function analyzeComponents(tick: Tick): Promise<Reply> {
  const page = figma.currentPage;
  const scans: ComponentScan[] = [];
  // Filtered before the first pause: reading the parent of a deleted node throws.
  const components = page.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] }).filter(({ parent }) => parent?.type !== "COMPONENT_SET");
  for (const component of components) scans.push(...await scanComponent(component, tick));
  const names = await variableNamesById(scans.flatMap(({ ids }) => [...ids]));
  const namesOf = (ids: Set<string>) => [...ids].flatMap((id) => names.get(id) || []);
  const file = (kind: string, filename: string, type: ComponentScan["type"]) => {
    const manifests = scans.filter((component) => component.type === type).map(({ ids, variants, ...component }) => createComponentManifest(
      { ...component, variants: variants.map(({ ids, ...variant }) => ({ ...variant, variables: namesOf(ids) })) },
      namesOf(ids)
    ));
    if (!manifests.length) return [];
    return [{ kind, filename, file: `${JSON.stringify({ [kind]: manifests }, null, 2)}\n`, count: manifests.length, variableCount: new Set(manifests.flatMap(({ variables }) => variables)).size }];
  };
  return { type: "page-components", page: page.name, manifests: [...file("components", "components.json", "COMPONENT"), ...file("componentSets", "component-sets.json", "COMPONENT_SET")] };
}

interface ComponentScan {
  name: string;
  nodeId: string;
  type: "COMPONENT" | "COMPONENT_SET";
  ids: Set<string>;
  variants: Array<{ name: string; nodeId: string; properties: Record<string, string>; ids: Set<string> }>;
}

/** Returns nothing when the component was deleted meanwhile. */
async function scanComponent(component: ComponentNode | ComponentSetNode, tick: Tick): Promise<ComponentScan[]> {
  await tick();
  if (component.removed) return [];
  const { name, id: nodeId, type } = component;
  const ids = new Set<string>();
  const variants: ComponentScan["variants"] = [];
  collectVariableIds([component.boundVariables, component.componentPropertyDefinitions], ids);
  if (component.type === "COMPONENT") {
    for (const node of component.findAll()) collectVariableIds(node.boundVariables, ids);
    return [{ name, nodeId, type, ids, variants }];
  }
  // A set's children are all variants, so each node is read once: per variant, then merged into the set.
  for (const variant of component.children) {
    await tick();
    if (component.removed) return [];
    if (variant.removed || variant.type !== "COMPONENT") continue;
    const variantIds = new Set<string>();
    for (const node of [variant, ...variant.findAll()]) collectVariableIds(node.boundVariables, variantIds);
    for (const id of variantIds) ids.add(id);
    variants.push({ name: variant.name, nodeId: variant.id, properties: variant.variantProperties ?? {}, ids: variantIds });
  }
  return [{ name, nodeId, type, ids, variants }];
}
