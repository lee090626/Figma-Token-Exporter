// A stand-in for Figma's plugin sandbox. It follows the rules Figma enforces, and throws on any API it does not know:
// add that API here as https://developers.figma.com/docs/plugins/api/ documents it, never as the plugin expects it.

import { createContext, runInContext } from "node:vm";

/** Throws on unknown properties, so a typo or a new API never reads as undefined. */
function strict(target, label) {
  return new Proxy(target, {
    get(object, key) {
      if (typeof key === "symbol" || key === "then" || key === "toJSON" || key in object) return object[key];
      throw new Error(`${label}.${key} is not in verify/figma.mjs`);
    }
  });
}

const MAX_PLUGIN_DATA = 100_000;

/**
 * clientStorage and pluginData are Maps the caller keeps, so the plugin can be closed and opened again.
 * toUi receives what the plugin posts.
 */
export function openSandbox({ code, html, document, clientStorage, pluginData, canEdit = true, height = 720, toUi }) {
  const errors = [];
  const handlers = new Map();
  let page = document.pages[0];
  let selection = [];
  let isOpen = true;

  const nodes = new Map();
  function nodeOf(data, parent) {
    if (nodes.has(data)) return nodes.get(data);
    const node = { get id() { return data.id; }, get type() { return data.type; }, get name() { return data.name; }, get boundVariables() { return structuredClone(data.boundVariables); }, removed: false, parent };
    const self = strict(node, data.type);
    nodes.set(data, self);
    const isVariant = parent.type === "COMPONENT_SET";
    if (data.type !== "TEXT") {
      Object.defineProperty(node, "children", { get: () => data.children.map((child) => nodeOf(child, self)) });
      node.findAll = (matches = () => true) => node.children.flatMap((child) => [child, ...("findAll" in child ? child.findAll() : [])]).filter((child) => matches(child));
    }
    if (data.type === "COMPONENT") node.variantProperties = data.variantProperties;
    if (data.type.startsWith("COMPONENT")) Object.defineProperty(node, "componentPropertyDefinitions", { get() {
      if (isVariant) throw new Error("in get_componentPropertyDefinitions: Can only get component property definitions of a component set or non-variant component");
      return structuredClone(data.componentPropertyDefinitions);
    } });
    return self;
  }
  const pageNodes = new Map();
  function pageOf(data) {
    if (!pageNodes.has(data)) {
      const node = { type: "PAGE", get name() { return data.name; } };
      const self = strict(node, "PAGE");
      Object.defineProperty(node, "children", { get: () => data.children.map((child) => nodeOf(child, self)) });
      Object.defineProperty(node, "selection", { get: () => selection.map((child) => nodeOf(child, self)) });
      node.findAllWithCriteria = ({ types }) => node.children.flatMap((child) => [child, ...("findAll" in child ? child.findAll() : [])]).filter(({ type }) => types.includes(type));
      pageNodes.set(data, self);
    }
    return pageNodes.get(data);
  }

  // Figma returns objects whose properties read the document, and copies values on each read.
  const live = (label) => (data) => strict(Object.defineProperties({}, Object.fromEntries(Object.keys(data).map((key) => [key, { enumerable: true, get: () => structuredClone(data[key]) }]))), label);
  const list = (label, items) => async () => items().map(live(label));
  const find = (label, items) => async (id) => {
    const found = items().find((item) => item.id === id);
    return found ? live(label)(found) : null;
  };

  const ui = {
    onmessage: undefined,
    postMessage(message) {
      // Throws on functions and symbols, which Figma cannot send either.
      const copy = structuredClone(message);
      if (isOpen) toUi(copy);
    }
  };
  const window = {};
  const figma = strict({
    showUI: (shown, options) => Object.assign(window, { html: shown, options }),
    viewport: strict({ bounds: { x: 0, y: 0, width: 1200, height }, zoom: 1 }, "figma.viewport"),
    ui,
    on(type, handler) {
      if (!["selectionchange", "currentpagechange", "close", "run"].includes(type)) throw new Error(`figma.on("${type}") is not in verify/figma.mjs`);
      handlers.set(type, [...handlers.get(type) ?? [], handler]);
    },
    openExternal: (url) => { window.opened = url; },
    clientStorage: strict({
      getAsync: async (key) => structuredClone(clientStorage.get(key)),
      setAsync: async (key, value) => { clientStorage.set(key, structuredClone(value)); }
    }, "figma.clientStorage"),
    root: strict({
      getPluginData: (key) => pluginData.get(key) ?? "",
      setPluginData(key, value) {
        if (!canEdit) throw new Error("in setPluginData: Cannot write to a view-only file");
        if (Buffer.byteLength(key) + Buffer.byteLength(value) > MAX_PLUGIN_DATA) throw new Error("in setPluginData: entry exceeds 100 kB");
        pluginData.set(key, value);
      }
    }, "figma.root"),
    get currentPage() { return pageOf(page); },
    // With "documentAccess": "dynamic-page", Figma throws on the versions without Async, as strict() does here.
    getLocalTextStylesAsync: list("TextStyle", () => document.textStyles),
    getLocalEffectStylesAsync: list("EffectStyle", () => document.effectStyles),
    getLocalPaintStylesAsync: list("PaintStyle", () => document.paintStyles),
    variables: strict({
      getLocalVariableCollectionsAsync: list("VariableCollection", () => document.collections),
      getLocalVariablesAsync: list("Variable", () => document.variables),
      getVariableByIdAsync: find("Variable", () => [...document.variables, ...document.libraryVariables]),
      getVariableCollectionByIdAsync: find("VariableCollection", () => [...document.collections, ...document.libraryCollections])
    }, "figma.variables")
  }, "figma");

  const timers = new Set();
  const report = (error) => errors.push(`plugin: ${error?.stack ?? error}`);
  const guard = (run) => { try { Promise.resolve(run()).catch(report); } catch (error) { report(error); } };
  // Nothing else exists in Figma's sandbox: no DOM, URL, TextEncoder, or structuredClone.
  const context = createContext({
    figma,
    __html__: html,
    console: { log() {}, warn() {}, error: (...parts) => errors.push(`plugin console: ${parts.join(" ")}`) },
    setTimeout(run, delay) {
      const timer = setTimeout(() => { timers.delete(timer); guard(run); }, delay);
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => { clearTimeout(timer); timers.delete(timer); }
  });
  runInContext(code, context, { filename: "code.global.js" });

  const emit = (type) => { for (const handler of handlers.get(type) ?? []) guard(handler); };
  const nodeNamed = (name) => page.children.find((child) => child.name === name) ?? (() => { throw new Error(`No "${name}" on the page`); })();
  return {
    errors,
    window,
    fromUi: (message) => guard(() => ui.onmessage(structuredClone(message))),
    select(...names) { selection = names.map(nodeNamed); emit("selectionchange"); },
    openPage(name) { page = document.pages.find((item) => item.name === name); selection = []; emit("currentpagechange"); },
    close() { isOpen = false; for (const timer of timers) clearTimeout(timer); }
  };
}
