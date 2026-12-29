import {
  diffTokens,
  normalizeFigmaVariables,
  renderCssVariables,
  renderDtcgJson,
  renderScssVariables,
  renderTailwindTheme,
  renderTheme,
  renderTokensJson,
  skippedMessage,
  tokenTypes,
  type DesignToken,
  type FigmaStyle,
  type SkipReason,
  type TokenType
} from "@lee090626/core";
import { collectVariableIds } from "./componentManifest.js";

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

export interface SkippedVariable { name: string; reason: SkipReason; collection?: string }

/** Ids that variables and styles point to but the list does not contain, such as library variables. */
export function missingAliasIds(variables: PluginVariable[], styles: FigmaStyle[] = []): string[] {
  const ids = new Set<string>();
  collectVariableIds(variables.map(({ valuesByMode }) => valuesByMode), ids);
  collectVariableIds(styles.map(({ boundVariables, effects, paints }) => [boundVariables, effects, paints]), ids);
  for (const { id } of variables) ids.delete(id);
  return [...ids];
}

export function exportVariables(collections: PluginCollection[], variables: PluginVariable[], onWarning = console.warn, onSkip?: (skipped: SkippedVariable) => void, styles: FigmaStyle[] = []): DesignToken[] {
  const skip = (name: string, reason: SkipReason, collection?: string) => {
    onSkip?.({ name, reason, collection });
    onWarning(skippedMessage(name, reason, collection));
  };
  const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((item) => [item.id, item]));
  return normalizeFigmaVariables({ variableCollections: byId(collections), variables: byId(variables), styles }, { onUnsupported: skip, onAliasWarning: skip });
}

/** baseline: tokens from the last saved export; null when nothing was saved yet. */
export function createExports(collections: PluginCollection[], variables: PluginVariable[], baseline: DesignToken[] | null = null, styles: FigmaStyle[] = []) {
  const warnings: string[] = [];
  const skipped: SkippedVariable[] = [];
  const tokens = exportVariables(collections, variables, (message) => {
    warnings.push(message);
    console.warn(message);
  }, (item) => skipped.push(item), styles);
  return {
    count: tokens.length,
    typeCounts: Object.fromEntries(tokenTypes.map((type) => [type, tokens.filter((token) => token.type === type).length])) as Record<TokenType, number>,
    warnings,
    skippedVariables: skipped.map(({ name }) => name),
    skipped,
    changes: baseline && diffTokens(baseline, tokens),
    files: {
      "tokens.json": renderTokensJson(tokens),
      "theme.ts": renderTheme(tokens),
      "variables.css": renderCssVariables(tokens),
      "tokens.scss": renderScssVariables(tokens),
      "tailwind.css": renderTailwindTheme(tokens),
      "tokens.dtcg.json": renderDtcgJson(tokens)
    }
  };
}
