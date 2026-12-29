import {
  diffTokens,
  normalizeFigmaVariables,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  type DesignToken,
  type TokenType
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

const skippedMessage = (name: string, reason: "unclassified-float" | "unsupported-type", collection?: string) => {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return reason === "unclassified-float" ? `unclassified FLOAT variable skipped: ${name}${suffix}` : `unsupported type skipped: ${name}${suffix}`;
};
const aliasSkippedMessage = (name: string, reason: "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch", collection?: string) => {
  const suffix = collection ? ` (collection: ${collection})` : "";
  return `alias ${reason.replace(/^alias-/, "").replace(/-/g, " ")} skipped: ${name}${suffix}`;
};
/** Ids that variables point to but the list does not contain, such as library variables. */
export function missingAliasIds(variables: PluginVariable[]): string[] {
  const known = new Set(variables.map(({ id }) => id));
  const missing = new Set<string>();
  for (const { valuesByMode } of variables) {
    for (const value of Object.values(valuesByMode)) {
      if (typeof value !== "object" || value === null || !("type" in value) || value.type !== "VARIABLE_ALIAS") continue;
      if ("id" in value && typeof value.id === "string" && !known.has(value.id)) missing.add(value.id);
    }
  }
  return [...missing];
}

export type SkipReason = "unclassified-float" | "unsupported-type" | "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch";
export interface SkippedVariable { name: string; reason: SkipReason; collection?: string }

const tokenTypes: TokenType[] = ["color", "spacing", "radius", "borderWidth", "size", "fontSize", "opacity"];

export function exportVariables(collections: PluginCollection[], variables: PluginVariable[], onWarning = console.warn, onSkip?: (skipped: SkippedVariable) => void): DesignToken[] {
  return normalizeFigmaVariables({
    variableCollections: Object.fromEntries(collections.map((collection) => [collection.id, collection])),
    variables: Object.fromEntries(variables.map((variable) => [variable.id, variable]))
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
export function createExports(collections: PluginCollection[], variables: PluginVariable[], baseline: DesignToken[] | null = null) {
  const warnings: string[] = [];
  const skipped: SkippedVariable[] = [];
  const tokens = exportVariables(collections, variables, (message) => {
    warnings.push(message);
    console.warn(message);
  }, (item) => skipped.push(item));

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
