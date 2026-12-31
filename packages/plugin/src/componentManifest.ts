import { groupBy } from "@lee090626/core";

export interface ComponentVariant {
  name: string;
  nodeId: string;
  properties: Record<string, string>;
  variables: string[];
}

export interface ComponentManifest {
  component: {
    name: string;
    nodeId: string;
    type: "COMPONENT" | "COMPONENT_SET";
    variantProperties: Record<string, string[]>;
    variants: ComponentVariant[];
  };
  variables: string[];
}

export interface FrameManifest {
  frame: string;
  tokens: Record<string, string[]>;
}

const uniqueSorted = (values: Iterable<string>) => [...new Set(values)].sort();
const sortedRecord = <T>(entries: Iterable<[string, T]>) => Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));

// Adds to a shared set: this runs for every node on the page, most of which have no bindings.
export function collectVariableIds(value: unknown, ids: Set<string>): void {
  if (!value || typeof value !== "object") return;
  const { type, id } = value as Record<string, unknown>;
  if (type === "VARIABLE_ALIAS" && typeof id === "string") ids.add(id);
  else for (const child of Object.values(value)) collectVariableIds(child, ids);
}

export function createComponentManifest(component: Omit<ComponentManifest["component"], "variantProperties">, variables: string[]): ComponentManifest {
  const variants = component.variants.map((variant) => ({
    ...variant,
    properties: sortedRecord(Object.entries(variant.properties)),
    variables: uniqueSorted(variant.variables)
  }));
  const byProperty = groupBy(variants.flatMap(({ properties }) => Object.entries(properties)), ([name]) => name);
  const variantProperties = sortedRecord([...byProperty].map(([name, entries]) => [name, uniqueSorted(entries.map(([, value]) => value))]));
  return { component: { ...component, variants, variantProperties }, variables: uniqueSorted(variables) };
}

/** Paths in usedBy start with the frame's name. The manifest leaves that part out. */
export function createFrameManifest(frame: string, tokenUsages: Array<{ name: string; usedBy: string[] }>): FrameManifest {
  const relativePath = (path: string) => path === frame ? "." : path.startsWith(`${frame} / `) ? path.slice(frame.length + 3) : path;
  const byName = groupBy(tokenUsages, ({ name }) => name);
  return { frame, tokens: sortedRecord([...byName].map(([name, usages]) => [name, usages.flatMap(({ usedBy }) => usedBy.map(relativePath)).sort()])) };
}

export function frameManifestFiles(manifests: FrameManifest[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const manifest of manifests) {
    const name = `frames/token-usage-${manifest.frame.replace(/[\\/:*?"<>|]/g, "-")}`;
    let path = `${name}.json`;
    for (let suffix = 2; path in files; suffix++) path = `${name}-${suffix}.json`;
    files[path] = `${JSON.stringify(manifest, null, 2)}\n`;
  }
  return files;
}
