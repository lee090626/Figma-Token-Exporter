/// <reference types="@figma/plugin-typings" />

import { isDesignTokenArray, readVersionedTokens, type DesignToken, type FigmaStyle } from "@lee090626/core";
import { createComponentManifest, collectVariableIds, createFrameManifest, frameManifestFiles } from "./componentManifest.js";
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
  | { type: "read-selection"; requestId?: number }
  | { type: "read-components"; requestId?: number }
  | { type: "save-progress"; progress?: { step2?: boolean; step3?: boolean } }
  | { type: "save-language"; language: "en" | "ko" }
  | { type: "open-waitlist" }
  | { type: "save-baseline"; tokens: string; explicit?: boolean };

// Plugin → UI: "manifest-none" means no Frame is selected. "selection-changed" asks the UI to request a fresh selection analysis (it debounces).
// "page-changed" asks the UI to re-read the page's components.
figma.on("selectionchange", () => figma.ui.postMessage({ type: "selection-changed" }));
figma.on("currentpagechange", () => figma.ui.postMessage({ type: "page-changed" }));

figma.ui.onmessage = (message: UiMessage) => {
  if (message.type === "open-waitlist") {
    figma.openExternal(WAITLIST_URL);
    return;
  }
  if (message.type === "save-progress") {
    figma.clientStorage.setAsync(PROGRESS_KEY, { step2: Boolean(message.progress?.step2), step3: Boolean(message.progress?.step3) }).catch(() => undefined);
    return;
  }
  if (message.type === "save-language") {
    figma.clientStorage.setAsync(LANGUAGE_KEY, message.language).catch(() => undefined);
    return;
  }
  if (message.type === "refresh") {
    sendAll(message.requestId);
    return;
  }
  if (message.type === "save-baseline") {
    figma.ui.postMessage({ type: "baseline-saved", explicit: Boolean(message.explicit), ...saveBaseline(message.tokens) });
    return;
  }
  if (message.type === "read-selection") {
    sendSelectionManifests(message.requestId);
    return;
  }
  if (message.type === "read-components") {
    sendPageComponents(message.requestId);
    return;
  }
  if (message.type !== "ui-ready") return;

  figma.clientStorage.getAsync(PROGRESS_KEY)
    .then((progress) => figma.ui.postMessage({ type: "progress", progress }))
    .catch(() => undefined);
  // Before the tokens, so they are drawn once. Without a saved choice the UI follows the browser's language.
  figma.clientStorage.getAsync(LANGUAGE_KEY)
    .then((language) => { if (language === "en" || language === "ko") figma.ui.postMessage({ type: "language", language }); })
    .catch(() => undefined)
    .then(() => sendAll(message.requestId));
};

// Tokens go first, then the node scans, which take long on large pages.
async function sendAll(requestId = 0) {
  latestSelectionId = Math.max(latestSelectionId, requestId);
  latestComponentsId = Math.max(latestComponentsId, requestId);
  await sendVariables(requestId).catch((error: unknown) => sendExportError(error, requestId));
  await pause();
  await sendSelectionManifests(requestId);
  await sendPageComponents(requestId);
}

// The UI numbers its requests upward and drops replies to old ones, so a scan stops once a newer request arrives.
let latestSelectionId = 0;
let latestComponentsId = 0;

// Scans share Figma's main thread: work for one slice, then let the canvas and the plugin UI update.
const SLICE_MS = 12;
let sliceEnd = 0;

async function pause() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  sliceEnd = Date.now() + SLICE_MS;
}

function readBaseline(): { tokens: DesignToken[]; savedAt: number } | null {
  try {
    let saved = JSON.parse(figma.root.getPluginData(BASELINE_KEY) || "null");
    // Baselines saved before v0.3.0 hold the tokens in this one entry.
    if (saved && typeof saved.chunks === "number") {
      const chunks = Array.from({ length: saved.chunks }, (_, index) => figma.root.getPluginData(`${BASELINE_KEY}.${index}`));
      saved = { savedAt: saved.savedAt, tokens: JSON.parse(chunks.join("")) };
    }
    return saved && isDesignTokenArray(saved.tokens) && typeof saved.savedAt === "number" ? saved : null;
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
    for (let index = 0; index < chunks; index++) {
      figma.root.setPluginData(`${BASELINE_KEY}.${index}`, json.slice(index * BASELINE_CHUNK, (index + 1) * BASELINE_CHUNK));
    }
    figma.root.setPluginData(BASELINE_KEY, JSON.stringify({ savedAt, chunks }));
    return { ok: true, savedAt };
  } catch {
    // View-only files cannot store plugin data.
    return { ok: false };
  }
}

function sendExportError(error: unknown, requestId?: number) {
  figma.ui.postMessage({ type: "error", requestId, message: errorMessage(error) });
}

function sendManifestError(kind: string, error: unknown, requestId?: number) {
  figma.ui.postMessage({ type: "manifest-error", requestId, kind, message: errorMessage(error) });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function sendVariables(requestId?: number) {
  const baseline = readBaseline();
  const [localCollections, localVariables, styles] = await Promise.all([
    figma.variables.getLocalVariableCollectionsAsync(),
    figma.variables.getLocalVariablesAsync(),
    readStyles()
  ]);
  const { collections, variables } = await withLibraryTargets(localCollections.map(copyCollection), localVariables.map(copyVariable), styles);
  const exports = createExports(collections, variables, baseline?.tokens ?? null, styles);
  figma.ui.postMessage({ type: "exports", requestId, baselineSavedAt: baseline?.savedAt ?? null, ...exports });
}

async function readStyles(): Promise<FigmaStyle[]> {
  const [texts, effects, paints] = await Promise.all([figma.getLocalTextStylesAsync(), figma.getLocalEffectStylesAsync(), figma.getLocalPaintStylesAsync()]);
  return [
    ...texts.map(({ type, name, description, fontName, fontSize, lineHeight, letterSpacing, textCase, boundVariables }) =>
      ({ type, name, description, fontName, fontSize, lineHeight, letterSpacing, textCase, boundVariables })),
    ...effects.map(({ type, name, description, effects }) => ({ type, name, description, effects })),
    ...paints.map(({ type, name, description, paints }) => ({ type, name, description, paints }))
  ];
}

const copyCollection = ({ id, name, defaultModeId, modes }: VariableCollection): PluginCollection => ({ id, name, defaultModeId, modes });
const copyVariable = ({ id, name, description, variableCollectionId, resolvedType, valuesByMode, scopes, remote }: Variable): PluginVariable =>
  ({ id, name, description, variableCollectionId, resolvedType, valuesByMode, scopes, remote });

// Adds the library variables that local aliases and styles lead to, and their collections. Ids Figma cannot load stay missing and are reported.
async function withLibraryTargets(collections: PluginCollection[], variables: PluginVariable[], styles: FigmaStyle[]) {
  const tried = new Set<string>();
  const allVariables = [...variables];
  for (;;) {
    const ids = missingAliasIds(allVariables, styles).filter((id) => !tried.has(id));
    if (!ids.length) break;
    for (const id of ids) tried.add(id);
    const loaded = await Promise.all(ids.map((id) => figma.variables.getVariableByIdAsync(id).catch(() => null)));
    allVariables.push(...loaded.filter((variable) => variable !== null).map((variable) => ({ ...copyVariable(variable), remote: true })));
  }
  const known = new Set(collections.map(({ id }) => id));
  const collectionIds = [...new Set(allVariables.map((variable) => variable.variableCollectionId))].filter((id) => !known.has(id));
  const loaded = await Promise.all(collectionIds.map((id) => figma.variables.getVariableCollectionByIdAsync(id).catch(() => null)));
  return { collections: [...collections, ...loaded.filter((collection) => collection !== null).map(copyCollection)], variables: allVariables };
}

async function sendSelectionManifests(requestId = 0) {
  latestSelectionId = Math.max(latestSelectionId, requestId);
  if (requestId < latestSelectionId) return;
  const selectedFrames = figma.currentPage.selection.filter((node): node is FrameNode => node.type === "FRAME");
  if (!selectedFrames.length) {
    figma.ui.postMessage({ type: "manifest-none", requestId, selected: figma.currentPage.selection.length });
    return;
  }
  await sendFrameManifests(selectedFrames, requestId).catch((error: unknown) => sendManifestError("frame", error, requestId));
}

// Components and component sets on the current page, read without a selection. Variants are covered by their set.
async function sendPageComponents(requestId = 0) {
  latestComponentsId = Math.max(latestComponentsId, requestId);
  const isStale = () => requestId < latestComponentsId;
  if (isStale()) return;
  try {
    const page = figma.currentPage;
    const nodes = page.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })
      .filter((node) => node.parent?.type !== "COMPONENT_SET");
    const scans: ComponentScan[] = [];
    for (const node of nodes) {
      const scan = await scanComponent(node, isStale);
      if (isStale()) return;
      if (scan) scans.push(scan);
    }
    const variableNames = await variableNamesById(new Set(scans.flatMap((scan) => [...scan.variableIds])));
    if (isStale()) return;
    const manifests = [
      componentManifestFile("components", scans.filter(({ type }) => type === "COMPONENT"), variableNames),
      componentManifestFile("componentSets", scans.filter(({ type }) => type === "COMPONENT_SET"), variableNames)
    ];
    figma.ui.postMessage({ type: "page-components", requestId, page: page.name, manifests: manifests.filter(Boolean) });
  } catch (error) {
    figma.ui.postMessage({ type: "page-components-error", requestId, message: errorMessage(error) });
  }
}

async function variableNamesById(ids: Iterable<string>) {
  const variables = await loadVariables(ids);
  const collectionNames = await loadCollectionNames(variables);

  return new Map(variables.map((variable) => [
    variable.id,
    formatVariableName(variable, collectionNames.get(variable.variableCollectionId))
  ]));
}

async function loadVariables(ids: Iterable<string>) {
  const variables = await Promise.all([...ids].map((id) => figma.variables.getVariableByIdAsync(id)));
  return variables.filter((variable): variable is Variable => Boolean(variable));
}

async function loadCollectionNames(variables: Variable[]) {
  const collectionIds = [...new Set(variables.map((variable) => variable.variableCollectionId))];
  const collections = await Promise.all(collectionIds.map((id) => figma.variables.getVariableCollectionByIdAsync(id)));
  const collectionNames = new Map<string, string>();
  collections.forEach((collection, index) => {
    if (collection) collectionNames.set(collectionIds[index], collection.name);
  });
  return collectionNames;
}

function formatVariableName(variable: Variable, collectionName?: string) {
  return collectionName ? `${collectionName} / ${variable.name}` : variable.name;
}

// Everything the manifest needs is copied out of the nodes, since they can be deleted while a scan is paused.
interface ComponentScan {
  name: string;
  nodeId: string;
  type: "COMPONENT" | "COMPONENT_SET";
  variableIds: Set<string>;
  variants: Array<{ name: string; nodeId: string; properties: Record<string, string>; variableIds: Set<string> }>;
}

function componentManifestFile(kind: "components" | "componentSets", scans: ComponentScan[], variableNames: Map<string, string>) {
  if (!scans.length) return null;
  const manifests = scans.map((scan) => componentManifestFor(scan, variableNames));
  return {
    kind,
    filename: kind === "components" ? "components.json" : "component-sets.json",
    file: `${JSON.stringify({ [kind]: manifests }, null, 2)}\n`,
    count: manifests.length,
    variableCount: new Set(manifests.flatMap((manifest) => manifest.variables)).size
  };
}

function componentManifestFor({ name, nodeId, type, variableIds, variants }: ComponentScan, variableNames: Map<string, string>) {
  return createComponentManifest({
    name,
    nodeId,
    type,
    variants: variants.map((variant) => ({
      name: variant.name,
      nodeId: variant.nodeId,
      properties: variant.properties,
      variables: namesForIds(variant.variableIds, variableNames)
    }))
  }, namesForIds(variableIds, variableNames));
}

// A set's children are all variants, so each node is read once: per variant, then merged into the set.
// Returns null when the scan went stale or the component was deleted meanwhile.
async function scanComponent(component: ComponentNode | ComponentSetNode, isStale: () => boolean): Promise<ComponentScan | null> {
  if (Date.now() >= sliceEnd) await pause();
  if (isStale() || component.removed) return null;
  const scan: ComponentScan = { name: component.name, nodeId: component.id, type: component.type, variableIds: new Set(), variants: [] };
  collectVariableIds(component.boundVariables, scan.variableIds);
  collectVariableIds(component.componentPropertyDefinitions, scan.variableIds);
  if (component.type === "COMPONENT") {
    collectDescendantVariableIds(component, scan.variableIds);
    return scan;
  }
  for (const variant of component.children) {
    if (Date.now() >= sliceEnd) await pause();
    if (isStale() || component.removed) return null;
    if (variant.removed || variant.type !== "COMPONENT") continue;
    const variableIds = new Set<string>();
    collectVariableIds(variant.boundVariables, variableIds);
    collectDescendantVariableIds(variant, variableIds);
    for (const id of variableIds) scan.variableIds.add(id);
    scan.variants.push({ name: variant.name, nodeId: variant.id, properties: variant.variantProperties ?? {}, variableIds });
  }
  return scan;
}

function collectDescendantVariableIds(component: ComponentNode, ids: Set<string>) {
  for (const node of component.findAll()) collectVariableIds(node.boundVariables, ids);
}

function namesForIds(ids: Iterable<string>, variableNames: Map<string, string>) {
  return [...ids].map((id) => variableNames.get(id)).filter((name): name is string => Boolean(name));
}

async function sendFrameManifests(frames: FrameNode[], requestId: number) {
  const isStale = () => requestId < latestSelectionId;
  const scans: FrameScan[] = [];
  for (const frame of frames) {
    const scan = await scanFrame(frame, isStale);
    if (isStale()) return;
    if (scan) scans.push(scan);
  }
  const variableNames = await variableNamesById(new Set(scans.flatMap(({ usages }) => [...usages.keys()])));
  if (isStale()) return;
  const manifests = scans.map((scan) => frameManifestFor(scan, variableNames));
  const files = frameManifestFiles(manifests);

  figma.ui.postMessage({
    type: "manifest",
    requestId,
    kind: "frames",
    filename: "figma-frames.zip",
    files,
    count: manifests.length,
    tokenCount: manifests.reduce((count, manifest) => count + Object.keys(manifest.tokens).length, 0),
    usageCount: manifests.reduce((count, manifest) => count + countTokenUses(manifest.tokens), 0)
  });
}

interface FrameScan {
  name: string;
  usages: Map<string, string[]>;
}

function frameManifestFor({ name: frameName, usages }: FrameScan, variableNames: Map<string, string>) {
  const tokens = [...usages].flatMap(([id, usedBy]) => {
    const name = variableNames.get(id);
    return name ? [{ name, usedBy }] : [];
  });
  return createFrameManifest(frameName, tokens);
}

// Returns null when the scan went stale or the frame was deleted meanwhile.
async function scanFrame(frame: FrameNode, isStale: () => boolean): Promise<FrameScan | null> {
  if (Date.now() >= sliceEnd) await pause();
  if (isStale() || frame.removed) return null;
  const name = frame.name;
  const usages = new Map<string, string[]>();
  const paths = new Map([[frame.id, name]]);
  const variableIds = new Set<string>();
  let paused = false;
  for (const node of [frame, ...frame.findAll()]) {
    if (Date.now() >= sliceEnd) {
      await pause();
      if (isStale() || frame.removed) return null;
      paused = true;
    }
    if (paused && node.removed) continue;
    variableIds.clear();
    collectVariableIds(node.boundVariables, variableIds);
    if (!variableIds.size) continue;
    const path = nodePath(node, paths);
    for (const variableId of variableIds) {
      const usedBy = usages.get(variableId);
      if (usedBy) usedBy.push(path);
      else usages.set(variableId, [path]);
    }
  }
  return { name, usages };
}

function countTokenUses(tokens: Record<string, string[]>) {
  return Object.values(tokens).reduce((count, paths) => count + paths.length, 0);
}

// paths starts with the frame itself and caches every ancestor, so siblings do not walk up the tree again.
function nodePath(node: BaseNode, paths: Map<string, string>): string {
  const cached = paths.get(node.id);
  if (cached !== undefined) return cached;
  const path = node.parent ? `${nodePath(node.parent, paths)} / ${node.name}` : node.name;
  paths.set(node.id, path);
  return path;
}
