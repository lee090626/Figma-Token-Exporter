import {
  diffTokens,
  normalizeFigmaVariables,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  tokenTypes,
  type DesignToken,
  type FigmaStyle,
  type TokenType,
  type UnsupportedReason
} from "@lee090626/core";

export interface PluginCollection {
  id: string;
  name: string;
  defaultModeId?: string;
  modes: Array<{ modeId: string; name: string }>;
}

export interface PluginVariable {
  id: string;
  name: string;
  description: string;
  variableCollectionId: string;
  resolvedType: "BOOLEAN" | "FLOAT" | "STRING" | "COLOR";
  scopes?: string[];
  /** True for library variables: aliases to them resolve, but they are not exported. */
  remote?: boolean;
  valuesByMode: Record<string, unknown>;
}

const skippedMessage = (name: string, reason: UnsupportedReason, collection?: string) => {
  const suffix = collection ? ` (collection: ${collection})` : "";
  if (reason === "duplicate-style") return `duplicate style skipped: ${name}${suffix}`;
  return reason === "unclassified-float" ? `unclassified FLOAT variable skipped: ${name}${suffix}` : `unsupported type skipped: ${name}${suffix}`;
};
const aliasSkippedMessage = (name: string, reason: "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch", collection?: string) => {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return `alias ${reason.replace(/^alias-/, "").replace(/-/g, " ")} skipped: ${name}${suffix}`;
};
/** Ids that variables and styles point to but the list does not contain, such as library variables. */
export function missingAliasIds(variables: PluginVariable[], styles: FigmaStyle[] = []): string[] {
  const known = new Set(variables.map(({ id }) => id));
  const missing = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    if (!("type" in value) || value.type !== "VARIABLE_ALIAS") {
      for (const child of Object.values(value)) visit(child);
      return;
    }
    if ("id" in value && typeof value.id === "string" && !known.has(value.id)) missing.add(value.id);
  };
  for (const { valuesByMode } of variables) visit(valuesByMode);
  for (const { boundVariables, effects, paints } of styles) visit([boundVariables, effects, paints]);
  return [...missing];
}

export type SkipReason = UnsupportedReason | "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch";
export interface SkippedVariable { name: string; reason: SkipReason; collection?: string }

export function exportVariables(collections: PluginCollection[], variables: PluginVariable[], onWarning = console.warn, onSkip?: (skipped: SkippedVariable) => void, styles: FigmaStyle[] = []): DesignToken[] {
  return normalizeFigmaVariables({
    variableCollections: Object.fromEntries(collections.map((collection) => [collection.id, collection])),
    variables: Object.fromEntries(variables.map((variable) => [variable.id, variable])),
    styles
  }, {
    onUnsupported: (name, reason, collection) => {
      onSkip?.({ name, reason, collection });
      onWarning(skippedMessage(name, reason, collection));
    },
    onAliasWarning: (name, reason, collection) => {
      onSkip?.({ name, reason, collection });
      onWarning(aliasSkippedMessage(name, reason, collection));
    }
  });
}

// baseline: tokens from the last saved export; null when nothing was saved yet.
export function createExports(collections: PluginCollection[], variables: PluginVariable[], baseline: DesignToken[] | null = null, styles: FigmaStyle[] = []) {
  const warnings: string[] = [];
  const skipped: SkippedVariable[] = [];
  const tokens = exportVariables(collections, variables, (message) => {
    warnings.push(message);
    console.warn(message);
  }, (item) => skipped.push(item), styles);

  return {
    count: tokens.length,
    typeCounts: countTokensByType(tokens),
    warnings,
    skippedVariables: skippedVariableNames(warnings),
    skipped,
    changes: baseline ? diffTokens(baseline, tokens) : null,
    files: renderOutputFiles(tokens)
  };
}

function countTokensByType(tokens: DesignToken[]) {
  return Object.fromEntries(tokenTypes.map((type) => [
    type,
    tokens.filter((token) => token.type === type).length
  ])) as Record<TokenType, number>;
}

function skippedVariableNames(warnings: string[]) {
  return warnings.map((warning) => warning
    .replace(/^.* skipped: /, "")
    .replace(/ \(collection: .*?\)$/, ""));
}

function renderOutputFiles(tokens: DesignToken[]) {
  return {
    "tokens.json": renderTokensJson(tokens),
    "theme.ts": renderTheme(tokens),
    "variables.css": renderCssVariables(tokens),
    "tokens.scss": renderScssVariables(tokens),
    "tailwind.css": renderTailwindTheme(tokens),
    "tokens.dtcg.json": renderDtcgJson(tokens)
  };
}
