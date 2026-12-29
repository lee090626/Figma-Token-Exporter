import { excludeCollections } from "./exclude.js";
import { switchedModes, type ModeGroup } from "./modes.js";
import {
  colorBinding, isShadowValue, isTypographyValue, readStyleValue, styleCollections, stylePath, styleTokenTypes, typographyEntries,
  type ColorValue, type FigmaStyle, type ReadField, type ShadowLayer, type TypographyValue
} from "./styles.js";

export type { ColorValue, FigmaStyle, ShadowLayer, TypographyValue } from "./styles.js";

/** Every token type, in display order. */
export const tokenTypes = ["color", "spacing", "radius", "borderWidth", "size", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "opacity", "typography", "shadow"] as const;
export type TokenType = (typeof tokenTypes)[number];

/** Strings are used by fontFamily only; typography and shadow values come from Figma styles. */
export type TokenValue = number | string | ColorValue | TypographyValue | ShadowLayer[];

export interface TokenModeValue {
  name: string;
  value: TokenValue;
  /** See DesignToken.alias. */
  alias?: string;
}

/** Value while several modes from different collections are on, such as Dark and Mobile. */
export interface TokenCombination {
  names: string[];
  value: TokenValue;
  /** See DesignToken.alias. */
  alias?: string;
}

export interface DesignToken {
  name: string;
  path: string[];
  type: TokenType;
  /** Resolved value in the default mode, even when alias is set. */
  value: TokenValue;
  /** Path (joined with "/") of the token this one points to in the default mode. The target may be missing from the export. */
  alias?: string;
  collection?: string;
  mode?: string;
  /** Values in the collection's other modes. Absent when the collection has one mode. */
  modes?: TokenModeValue[];
  /** Set only when modes of different collections change the value together. */
  combinations?: TokenCombination[];
  description?: string;
}

export interface TokenDiff {
  type: "added" | "removed" | "changed";
  token: DesignToken;
  /** The earlier token, set only for "changed". */
  previous?: DesignToken;
}

export type UnsupportedReason = "unclassified-float" | "unsupported-type" | "unsupported-style" | "duplicate-style";
type AliasWarningReason = "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch";

export interface NormalizeOptions {
  modeId?: string;
  onUnsupported?: (name: string, reason: UnsupportedReason, collection?: string) => void;
  onAliasWarning?: (name: string, reason: AliasWarningReason, collection?: string) => void;
}

type RecordValue = Record<string, unknown>;
const dimensionTypes: TokenType[] = ["spacing", "radius", "borderWidth", "size", "fontSize", "lineHeight", "letterSpacing"];

const isRecord = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const isColorValue = (value: unknown): value is ColorValue =>
  isRecord(value) &&
  ["r", "g", "b", "a"].every((key) => isFiniteNumber(value[key]));

const hasFamily = (value: string) => /[^\s,"']/.test(value);

const isTokenValue = (type: unknown, value: unknown): boolean => {
  if (type === "color") return isColorValue(value);
  if (type === "fontFamily") return typeof value === "string" && hasFamily(value);
  if (type === "typography") return isTypographyValue(value) && hasFamily(value.fontFamily);
  if (type === "shadow") return isShadowValue(value, isColorValue);
  return isFiniteNumber(value);
};

const isOptionalString = (value: unknown) => value === undefined || typeof value === "string";

const isModeValueArray = (type: unknown, value: unknown): boolean =>
  Array.isArray(value) && value.every((mode) =>
    isRecord(mode) && typeof mode.name === "string" && isTokenValue(type, mode.value) && isOptionalString(mode.alias));

const isCombinationArray = (type: unknown, value: unknown): boolean =>
  Array.isArray(value) && value.every((item) =>
    isRecord(item) && Array.isArray(item.names) && item.names.length > 1 && item.names.every((name) => typeof name === "string") && isTokenValue(type, item.value) && isOptionalString(item.alias));

// Path parts repeat across tokens and output formats. Callers must not modify a cached array.
const memoize = <T>(compute: (value: string) => T) => {
  const cache = new Map<string, T>();
  return (value: string): T => {
    let result = cache.get(value);
    if (result === undefined) {
      result = compute(value);
      if (cache.size >= 20_000) cache.clear();
      cache.set(value, result);
    }
    return result;
  };
};

const words = memoize((value): readonly string[] => value
  .replace(/%/g, " percent ")
  .replace(/(^|[^A-Za-z0-9])-([0-9])/g, "$1 negative $2")
  .replace(/([0-9])\.([0-9])/g, "$1 dot $2")
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);

/** The first token type this version does not know, which means a newer Plugin wrote the file. */
export function unknownTokenType(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const token = value.find((item) => isRecord(item) && Array.isArray(item.path) && typeof item.type === "string" && !tokenTypes.includes(item.type as TokenType));
  return token?.type;
}

export function isDesignTokenArray(value: unknown): value is DesignToken[] {
  return Array.isArray(value) && value.every((token) =>
    isRecord(token) &&
    typeof token.name === "string" &&
    Array.isArray(token.path) && token.path.length > 0 && token.path.every((part) => typeof part === "string") &&
    tokenTypes.includes(token.type as TokenType) &&
    isTokenValue(token.type, token.value) &&
    isOptionalString(token.alias) && isOptionalString(token.mode) &&
    (token.modes === undefined || isModeValueArray(token.type, token.modes)) &&
    (token.combinations === undefined || isCombinationArray(token.type, token.combinations))
  );
}

/** Reads the tokens.json of version 2, { "version": 2, "tokens": [...] }. Undefined for any other shape. */
export function readVersionedTokens(value: unknown): DesignToken[] | undefined {
  if (!isRecord(value) || typeof value.version !== "number" || !Array.isArray(value.tokens)) return undefined;
  if (value.version !== 2) throw new Error(`tokens.json has format version ${value.version}, which this CLI does not know.\nUpdate the CLI: npm install -D figma-token@latest`);
  if (isDesignTokenArray(value.tokens)) return value.tokens;
  const unknownType = unknownTokenType(value.tokens);
  throw new Error(unknownType ? `Unknown token type "${unknownType}" in tokens.json\nUpdate the CLI: npm install -D figma-token@latest` : "tokens.json holds a token that is not valid.");
}

/** Lowercase without separators, so "Font Size", "font-size", and "fontSize" match. */
const nameKey = (value = "") => value.toLowerCase().replace(/[-_\s]/g, "");
const styleOnlyTypes: TokenType[] = ["typography", "shadow"];
const typeByName = new Map(tokenTypes.filter((type) => !styleOnlyTypes.includes(type)).map((type) => [nameKey(type), type]));

// Font weights can also be strings: Figma binds style names such as "Semi Bold" to text.
const canHoldType = (type: TokenType | undefined, resolvedType: unknown): TokenType | undefined => {
  if (type === "color") return undefined;
  if (resolvedType === "FLOAT") return type === "fontFamily" ? undefined : type;
  return resolvedType === "STRING" && (type === "fontFamily" || type === "fontWeight") ? type : undefined;
};

const tokenTypeFromName = (name: string, resolvedType: unknown): TokenType | undefined => {
  if (resolvedType === "COLOR") return "color";
  return canHoldType(typeByName.get(nameKey(name.split("/").filter(Boolean)[0])), resolvedType);
};

const typeByScope: Record<string, TokenType> = {
  CORNER_RADIUS: "radius",
  GAP: "spacing",
  WIDTH_HEIGHT: "size",
  STROKE_FLOAT: "borderWidth",
  OPACITY: "opacity",
  FONT_SIZE: "fontSize",
  FONT_FAMILY: "fontFamily",
  FONT_WEIGHT: "fontWeight",
  FONT_STYLE: "fontWeight",
  LINE_HEIGHT: "lineHeight",
  LETTER_SPACING: "letterSpacing"
};

// Scopes say where Figma lets the variable be used, so they decide only when every scope means the same type.
const tokenTypeFromScopes = (scopes: unknown): TokenType | undefined => {
  if (!Array.isArray(scopes) || !scopes.length) return undefined;
  const types = new Set(scopes.map((scope) => Object.hasOwn(typeByScope, scope) ? typeByScope[scope] : undefined));
  return types.size === 1 ? [...types][0] : undefined;
};

const typeByCommonName: Record<string, TokenType> = {
  space: "spacing",
  gap: "spacing",
  padding: "spacing",
  radii: "radius",
  borderradius: "radius",
  cornerradius: "radius",
  strokewidth: "borderWidth"
};
// These words have other meanings ("leading" is also a side, "weight" also a stroke), so a clear collection name wins over them.
const typeByLooseName: Record<string, TokenType> = {
  typeface: "fontFamily",
  weight: "fontWeight",
  leading: "lineHeight",
  tracking: "letterSpacing"
};
const tokenTypeFromLooseName = (path: string[]): TokenType | undefined => {
  const first = nameKey(path[0]);
  return Object.hasOwn(typeByLooseName, first) ? typeByLooseName[first] : undefined;
};
const typographyTypes: TokenType[] = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing"];

/** Matches a type written over two folders, such as "font/size/body". */
const typeFromFolders = (path: string[]): TokenType | undefined => {
  const type = path.length > 2 ? typeByName.get(nameKey(path[0] + path[1])) : undefined;
  return type && typographyTypes.includes(type) ? type : undefined;
};

/** Text styles are often grouped by style: "body/lineHeight". */
const typeFromLastPart = (path: string[]): TokenType | undefined => {
  const type = path.length > 1 ? typeByName.get(nameKey(path[path.length - 1])) : undefined;
  return type && typographyTypes.includes(type) ? type : undefined;
};

/** Drops the part of a typography name that only repeats its type: "font/size/body", "leading/body", and "body/lineHeight" become "body". */
const withoutTypeWords = (path: string[], type: TokenType): string[] => {
  if (typeFromFolders(path) === type) return path.slice(2);
  if (path.length > 1 && tokenTypeFromLooseName(path) === type) return path.slice(1);
  return typeFromLastPart(path) === type ? path.slice(0, -1) : path;
};

const tokenTypeFromCommonName = (name: string): TokenType | undefined => {
  const path = name.split("/").filter(Boolean);
  const first = nameKey(path[0]);
  if (Object.hasOwn(typeByCommonName, first)) return typeByCommonName[first];
  return typeFromFolders(path) ?? typeFromLastPart(path);
};

const tokenTypeFromCollection = (collection: RecordValue | undefined, resolvedType: unknown): TokenType | undefined => {
  if (resolvedType !== "FLOAT" || typeof collection?.name !== "string") return undefined;
  const name = words(collection.name.toLowerCase());
  // Names that list several properties, such as "Font Size & Line Height", do not say which one a number is.
  const typography: Array<TokenType | false> = [
    (name.includes("fontweight") || (name.includes("font") && name.includes("weight"))) && "fontWeight",
    (name.includes("lineheight") || (name.includes("line") && name.includes("height"))) && "lineHeight",
    (name.includes("letterspacing") || (name.includes("letter") && name.includes("spacing"))) && "letterSpacing",
    (name.includes("fontsize") || name.includes("size")) && "fontSize"
  ];
  const [only, ...others] = typography.filter((type) => type !== false);
  if (only && only !== "fontSize" && !others.length) return only;
  if (name.includes("spacing") || name.includes("gap")) return "spacing";
  if (name.includes("radius") || name.includes("corner") || name.includes("shape")) return "radius";
  if (name.includes("borderwidth") || (name.includes("border") && name.includes("width")) || name.includes("stroke")) return "borderWidth";
  if (name.includes("fontsize") || (name.includes("font") && name.includes("size")) || name.includes("text")) return "fontSize";
  if (name.includes("size")) return "size";
  if (name.includes("opacity") || name.includes("alpha")) return "opacity";
  return undefined;
};

const parseHexColor = (value: string): ColorValue | undefined => {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
  if (!match) return undefined;
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(match[1].slice(offset, offset + 2), 16));
  return { r, g, b, a: match[2] ? Number.parseInt(match[2], 16) / 255 : 1 };
};

/**
 * Converts the legacy Plugin tokens.json (hex color strings, generic "number" type) into DesignToken[].
 * Keeps only the first mode seen in each collection, matching the current Plugin export.
 * Returns undefined when the value is not that format; throws when a number token cannot be classified.
 */
export function upgradeLegacyTokens(value: unknown): DesignToken[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tokens: DesignToken[] = [];
  // Legacy exports held every mode; the current Plugin exports one mode per collection, so keep the first seen.
  const modeByCollection = new Map<unknown, unknown>();
  for (const token of value) {
    if (!isRecord(token) || typeof token.name !== "string") return undefined;
    if (!modeByCollection.has(token.collection)) modeByCollection.set(token.collection, token.mode);
    if (modeByCollection.get(token.collection) !== token.mode) continue;
    if (isDesignTokenArray([token])) {
      tokens.push(token as unknown as DesignToken);
      continue;
    }
    const collection = typeof token.collection === "string" ? token.collection : undefined;
    let type: TokenType | undefined;
    let tokenValue: DesignToken["value"] | undefined;
    if (token.type === "color" && typeof token.value === "string") {
      type = "color";
      tokenValue = parseHexColor(token.value);
    } else if (token.type === "number" && isFiniteNumber(token.value)) {
      type = tokenTypeFromName(token.name, "FLOAT") ?? tokenTypeFromCollection(collection ? { name: collection } : undefined, "FLOAT");
      if (!type) throw new Error(`Cannot classify legacy number token: ${token.name}`);
      tokenValue = token.value;
    }
    if (!type || tokenValue === undefined || !isDesignTokenArray([{ ...token, type, value: tokenValue }])) return undefined;
    tokens.push({ ...(token as unknown as DesignToken), type, value: tokenValue });
  }
  return tokens;
}

const to255 = (value: number) => Math.round(value <= 1 ? value * 255 : value);
const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));

function pickModeId(collection: RecordValue | undefined, values: RecordValue, wanted?: string) {
  if (wanted && wanted in values) return wanted;
  const defaultModeId = typeof collection?.defaultModeId === "string" ? collection.defaultModeId : undefined;
  if (defaultModeId && defaultModeId in values) return defaultModeId;
  const modes = Array.isArray(collection?.modes) ? collection.modes.filter(isRecord) : [];
  const firstModeId = modes.map((mode) => mode.modeId).find((modeId): modeId is string => typeof modeId === "string" && modeId in values);
  return firstModeId ?? Object.keys(values)[0];
}

function collectionModes(collection: RecordValue | undefined): RecordValue[] {
  return Array.isArray(collection?.modes) ? collection.modes.filter(isRecord) : [];
}

function modeIdNamed(collection: RecordValue | undefined, names: readonly string[]): string | undefined {
  const keys = names.map(modeKey);
  const modeId = collectionModes(collection).find((mode) => typeof mode.name === "string" && keys.includes(modeKey(mode.name)))?.modeId;
  return typeof modeId === "string" ? modeId : undefined;
}

function collectionName(collection: RecordValue | undefined): string | undefined {
  return typeof collection?.name === "string" ? collection.name : undefined;
}

function collectionFor(variable: RecordValue, collections: RecordValue): RecordValue | undefined {
  const collectionId = variable.variableCollectionId;
  return typeof collectionId === "string" && isRecord(collections[collectionId])
    ? collections[collectionId] as RecordValue
    : undefined;
}

function resolveValue(variables: RecordValue, collections: RecordValue, variable: RecordValue, modeId: string, onWarning?: (name: string, reason: Exclude<AliasWarningReason, "alias-type-mismatch">) => void, modeNames: readonly string[] = [], seen = new Set<unknown>()): unknown {
  const values = isRecord(variable.valuesByMode) ? variable.valuesByMode : {};
  const name = typeof variable.name === "string" ? variable.name : modeId;
  if (!(modeId in values)) {
    onWarning?.(`${name} (mode: ${modeId})`, "alias-mode-mismatch");
    return undefined;
  }
  const value = values[modeId];
  if (!isRecord(value) || value.type !== "VARIABLE_ALIAS" || typeof value.id !== "string") return value;
  if (seen.has(value.id)) {
    onWarning?.(name, "alias-cycle");
    return undefined;
  }
  seen.add(value.id);
  const target = variables[value.id];
  if (!isRecord(target)) {
    onWarning?.(name, "alias-target-missing");
    return undefined;
  }
  // modeNames holds the modes that are on, except for defaults: the exported theme switches every collection with that mode name at once.
  // Figma resolves an alias into another collection with that collection's own mode (its default unless set explicitly).
  const targetValues = isRecord(target.valuesByMode) ? target.valuesByMode : {};
  const targetCollection = collectionFor(target, collections);
  const targetModeId = target.variableCollectionId === variable.variableCollectionId
    ? modeId
    : pickModeId(targetCollection, targetValues, modeIdNamed(targetCollection, modeNames));
  return resolveValue(variables, collections, target, targetModeId ?? modeId, onWarning, modeNames, seen);
}

interface ClassifiedVariable {
  type: TokenType;
  path: string[];
  /** Longer path to use when another variable in the collection has the same name. Set when the type was added to the path. */
  longPath?: string[];
  /** True when type words were dropped from the path. */
  shortened?: boolean;
}

/** Type and export path of a variable, or undefined when it cannot become a token. */
function classifyVariable(variable: RecordValue, collection: RecordValue | undefined): ClassifiedVariable | undefined {
  if (typeof variable.name !== "string") return undefined;
  const path = variable.name.split("/").filter(Boolean);
  if (!path.length) return undefined;
  const typeFromName = tokenTypeFromName(variable.name, variable.resolvedType);
  if (typeFromName) return { type: typeFromName, path };
  const { name, resolvedType, scopes } = variable;
  const type = canHoldType(tokenTypeFromScopes(scopes), resolvedType)
    ?? canHoldType(tokenTypeFromCommonName(name), resolvedType)
    ?? tokenTypeFromCollection(collection, resolvedType)
    ?? canHoldType(tokenTypeFromLooseName(path), resolvedType);
  if (!type) return undefined;
  const short = withoutTypeWords(path, type);
  const label = collectionName(collection)?.replaceAll("/", " ") ?? "";
  const shortened = short !== path;
  return { type, path: [type, ...short], shortened, longPath: shortened ? [type, ...path] : [type, label, ...path] };
}

type Classified = Map<unknown, ClassifiedVariable>;

/** Keeps variables of one collection apart when adding or shortening the type gave them the same name. */
function useLongPaths(classified: Classified, shortenedOnly: boolean): void {
  const counts = new Map<string, number>();
  const keyOf = (variable: unknown, token: ClassifiedVariable) => `${(variable as RecordValue).variableCollectionId}\0${generateVariableName(token)}`;
  const keys = new Map([...classified].map(([variable, token]) => [variable, keyOf(variable, token)]));
  for (const key of keys.values()) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const [variable, { type, longPath, shortened }] of classified) {
    if (longPath && (shortened || !shortenedOnly) && (counts.get(keys.get(variable) ?? "") ?? 0) > 1) classified.set(variable, { type, path: longPath });
  }
}

/** Classifies every exported variable. Names used by several collections get their collection's name, so both can be exported. */
function classifyVariables(variables: RecordValue, collections: RecordValue): Classified {
  const result: Classified = new Map();
  const byName = new Map<string, Set<unknown>>();
  for (const variable of Object.values(variables)) {
    if (!isRecord(variable) || variable.remote === true || variable.deletedButReferenced === true) continue;
    const token = classifyVariable(variable, collectionFor(variable, collections));
    if (!token) continue;
    result.set(variable, token);
  }
  // Undo shortened names first, so a variable that was not shortened keeps its name.
  useLongPaths(result, true);
  useLongPaths(result, false);
  for (const [variable, token] of result) {
    const name = generateVariableName(token);
    byName.set(name, (byName.get(name) ?? new Set()).add((variable as RecordValue).variableCollectionId));
  }
  for (const [variable, token] of result) {
    if ((byName.get(generateVariableName(token))?.size ?? 0) < 2) continue;
    const collection = collectionName(collectionFor(variable as RecordValue, collections))?.replaceAll("/", " ");
    if (!collection) continue;
    const typeLength = startsWithType(token) ? 1 : 0;
    result.set(variable, { type: token.type, path: [...token.path.slice(0, typeLength), collection, ...token.path.slice(typeLength)] });
  }
  return result;
}

/** Undefined for library variables: they are not exported here, and a local token may share their name. */
function aliasPath(value: unknown, variables: RecordValue, classified: Classified): string | undefined {
  if (!isRecord(value) || value.type !== "VARIABLE_ALIAS" || typeof value.id !== "string") return undefined;
  return classified.get(variables[value.id])?.path.join("/");
}

// Figma stores 32-bit floats, so 0.4 arrives as 0.4000000059604645. Returns the shortest decimal for the same float.
function dropFloatNoise(value: number): number {
  if (Math.fround(value) !== value) return value;
  for (let digits = 1; digits < 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) return short;
  }
  return Number(value.toPrecision(9));
}

const fontWeightByName: Record<string, number> = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900
};

function normalizeValue(value: unknown, type: TokenType): TokenValue | undefined {
  if (type === "fontFamily") return typeof value === "string" && hasFamily(value) ? value.trim() : undefined;
  if (type === "fontWeight" && typeof value === "string") {
    const name = nameKey(value);
    return Object.hasOwn(fontWeightByName, name) ? fontWeightByName[name] : undefined;
  }
  if (type === "color" && isRecord(value) && ["r", "g", "b"].every((key) => isFiniteNumber(value[key])) && (value.a === undefined || isFiniteNumber(value.a))) {
    return {
      r: clamp(0, to255(value.r as number), 255),
      g: clamp(0, to255(value.g as number), 255),
      b: clamp(0, to255(value.b as number), 255),
      a: clamp(0, typeof value.a === "number" ? dropFloatNoise(value.a) : 1, 1)
    };
  }
  if (type !== "color" && isFiniteNumber(value)) return Number.isInteger(value) ? value : dropFloatNoise(value);
  return undefined;
}

function normalizeVariable(variable: RecordValue, variables: RecordValue, collections: RecordValue, classifiedVariables: Classified, options: NormalizeOptions): DesignToken | undefined {
  // Library variables are here only so aliases to them resolve; they belong to the library file's own export.
  if (typeof variable.name !== "string" || variable.deletedButReferenced === true || variable.remote === true) return undefined;

  const collection = collectionFor(variable, collections);
  const collectionLabel = collectionName(collection);
  if (!variable.name.split("/").some(Boolean)) return undefined;
  const classified = classifiedVariables.get(variable);
  if (!classified) {
    options.onUnsupported?.(variable.name, variable.resolvedType === "FLOAT" ? "unclassified-float" : "unsupported-type", collectionLabel);
    return undefined;
  }
  const { type, path } = classified;

  const values = isRecord(variable.valuesByMode) ? variable.valuesByMode : {};
  const modeId = pickModeId(collection, values, options.modeId);
  if (!modeId) return undefined;

  const warnAlias = (name: string, reason: AliasWarningReason) => options.onAliasWarning?.(name, reason, collectionLabel);
  const selectedValue = values[modeId];
  const rawValue = resolveValue(variables, collections, variable, modeId, warnAlias);
  const value = normalizeValue(rawValue, type);
  if (value === undefined) {
    if (isRecord(selectedValue) && selectedValue.type === "VARIABLE_ALIAS" && rawValue !== undefined) {
      warnAlias(variable.name, "alias-type-mismatch");
    } else if (typeof rawValue === "string") {
      options.onUnsupported?.(variable.name, "unsupported-type", collectionLabel);
    }
    return undefined;
  }

  const mode = collectionModes(collection).find((candidate) => candidate.modeId === modeId);
  const alias = aliasPath(selectedValue, variables, classifiedVariables);
  const modes = otherModeValues(variable.name, type, variable, values, modeId, variables, collections, classifiedVariables, warnAlias);
  return {
    name: variable.name,
    path,
    type,
    value,
    ...(alias !== undefined ? { alias } : {}),
    ...(collectionLabel !== undefined ? { collection: collectionLabel } : {}),
    ...(typeof mode?.name === "string" ? { mode: mode.name } : {}),
    ...(modes.length ? { modes } : {}),
    ...(typeof variable.description === "string" && variable.description ? { description: variable.description } : {})
  };
}

function otherModeValues(name: string, type: TokenType, variable: RecordValue, values: RecordValue, defaultModeId: string, variables: RecordValue, collections: RecordValue, classified: Classified, warnAlias: (name: string, reason: AliasWarningReason) => void): TokenModeValue[] {
  const result: TokenModeValue[] = [];
  for (const { modeId, name: modeName } of collectionModes(collectionFor(variable, collections))) {
    if (typeof modeId !== "string" || typeof modeName !== "string" || modeId === defaultModeId || !(modeId in values)) continue;
    const label = `${name} (mode: ${modeName})`;
    const rawValue = resolveValue(variables, collections, variable, modeId, (_, reason) => warnAlias(label, reason), [modeName]);
    const value = normalizeValue(rawValue, type);
    if (value === undefined) {
      if (rawValue !== undefined) warnAlias(label, "alias-type-mismatch");
      continue;
    }
    const alias = aliasPath(values[modeId], variables, classified);
    result.push({ name: modeName, value, ...(alias !== undefined ? { alias } : {}) });
  }
  return result;
}

export function normalizeFigmaVariables(input: unknown, options: NormalizeOptions = {}): DesignToken[] {
  if (!isRecord(input)) return [];
  const root = isRecord(input.meta) ? input.meta : input;
  const variables = isRecord(root.variables) ? root.variables : {};
  const collections = isRecord(root.variableCollections) ? root.variableCollections : {};
  const classified = classifyVariables(variables, collections);
  const result: DesignToken[] = [];

  for (const variable of Object.values(variables)) {
    if (!isRecord(variable)) continue;
    const token = normalizeVariable(variable, variables, collections, classified, options);
    if (token) result.push(token);
  }
  const tokens = opacityToFraction(result);
  if (Array.isArray(root.styles)) tokens.push(...normalizeStyles(root.styles as FigmaStyle[], tokens, variables, collections, classified, options));
  return sortTokens(tokens);
}

/** Variable names of a token. Some types write more than one, see renderCss and tailwindName. */
function namesOf(token: Pick<DesignToken, "type" | "path">): string[] {
  const name = generateVariableName(token);
  if (token.type === "typography") return [name, `${name}-letter-spacing`, `${name}-text-transform`];
  return token.type === "shadow" ? [name, `${name}-value`] : [name];
}

/** Names in every output a token appears in, so a style never makes an export fail. */
function nameRegistry(tokens: DesignToken[]) {
  const names = new Set<string>();
  const paths = new Set<string>();
  const parents = new Set<string>();
  const keysOf = (path: string[]) => [path.join("\0"), path.map(themeKey).join("\0\0")];
  const parentsOf = (path: string[]) => path.slice(1).flatMap((_, index) => keysOf(path.slice(0, index + 1)));
  const add = (token: Pick<DesignToken, "type" | "path">) => {
    for (const name of namesOf(token)) names.add(name);
    for (const key of keysOf(token.path)) paths.add(key);
    for (const key of parentsOf(token.path)) parents.add(key);
  };
  for (const token of tokens) add(token);
  const isFree = (token: Pick<DesignToken, "type" | "path">) =>
    !namesOf(token).some((name) => names.has(name)) &&
    !keysOf(token.path).some((key) => paths.has(key) || parents.has(key)) &&
    !parentsOf(token.path).some((key) => paths.has(key));
  return { add, isFree };
}

/** Color, text, and effect styles as tokens. Variables keep their names; a style with the same name gets another one. */
function normalizeStyles(styles: FigmaStyle[], tokens: DesignToken[], variables: RecordValue, collections: RecordValue, classified: Classified, options: NormalizeOptions): DesignToken[] {
  const { add, isFree } = nameRegistry(tokens);
  const exported = new Set(tokens.map((token) => token.path.join("/")));
  const result: DesignToken[] = [];
  // Longer names first: "Blue/100" keeps its name and "Blue" becomes "blue/default".
  const ordered = styles.map((style) => ({ style, path: stylePath(style) })).sort((a, b) => b.path.length - a.path.length || compareText(a.style.name, b.style.name));
  for (const { style, path } of ordered) {
    const type = styleTokenTypes[style.type];
    const collection = styleCollections[style.type];
    const candidates = [path, [...path, "default"], [type, "style", ...path.slice(1)], [type, "style", ...path.slice(1), "default"]];
    const value = path.length > 1 ? readStyleValue(style, styleReader(variables, collections)) : undefined;
    if (!isTokenValue(type, value)) {
      options.onUnsupported?.(style.name, "unsupported-style", collection);
      continue;
    }
    const freePath = candidates.find((candidate) => isFree({ type, path: candidate }));
    if (!freePath) {
      options.onUnsupported?.(style.name, "duplicate-style", collection);
      continue;
    }
    add({ type, path: freePath });
    const alias = aliasPath(colorBinding(style), variables, classified);
    const reference = alias !== undefined && exported.has(alias) ? { alias } : styleModes(style, type, value as TokenValue, variables, collections);
    result.push({ name: style.name, path: freePath, type, value: value as TokenValue, collection, ...reference, ...(style.description ? { description: style.description } : {}) });
  }
  return result;
}

const styleReader = (variables: RecordValue, collections: RecordValue, modeNames: readonly string[] = []): ReadField => (binding, type, raw) => {
  const target = isRecord(binding) && typeof binding.id === "string" ? variables[binding.id] : undefined;
  if (isRecord(target)) {
    const collection = collectionFor(target, collections);
    const values = isRecord(target.valuesByMode) ? target.valuesByMode : {};
    const modeId = pickModeId(collection, values, modeIdNamed(collection, modeNames));
    const value = modeId ? normalizeValue(resolveValue(variables, collections, target, modeId, undefined, modeNames), type) : undefined;
    if (value !== undefined) return value;
  }
  return normalizeValue(raw, type);
};

/** Values of a style in every mode its variables can switch to. */
function styleModes(style: FigmaStyle, type: TokenType, value: TokenValue, variables: RecordValue, collections: RecordValue): Pick<DesignToken, "mode" | "modes" | "combinations"> {
  const groups = new Map<unknown, ModeGroup>();
  const seen = new Set<unknown>();
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) { for (const child of item) visit(child); return; }
    if (!isRecord(item)) return;
    if (item.type !== "VARIABLE_ALIAS") { for (const child of Object.values(item)) visit(child); return; }
    const target = variables[item.id as string];
    if (!isRecord(target) || seen.has(target)) return;
    seen.add(target);
    const collection = collectionFor(target, collections);
    const values = isRecord(target.valuesByMode) ? target.valuesByMode : {};
    const modes = collectionModes(collection).filter((mode) => typeof mode.name === "string" && typeof mode.modeId === "string" && mode.modeId in values);
    if (modes.length > 1) {
      const defaultId = pickModeId(collection, values);
      const modeNames = modes.map((mode) => mode.name as string);
      groups.set(collection, { defaultName: modeNames[modes.findIndex((mode) => mode.modeId === defaultId)] ?? modeNames[0], names: modeNames });
    }
    visit(Object.values(values));
  };
  visit([style.boundVariables, style.effects, style.paints]);
  const readModes = (modeNames: string[]): TokenValue | undefined => {
    const modeValue = readStyleValue(style, styleReader(variables, collections, modeNames));
    return isTokenValue(type, modeValue) ? modeValue as TokenValue : undefined;
  };
  const { defaultName, names, combinations } = switchedModes([...groups.values()], modeKey, readModes);
  const modes = names.flatMap((name): TokenModeValue[] => {
    const modeValue = readModes([name]);
    return modeValue === undefined ? [] : [{ name, value: modeValue }];
  });
  const changes = [...modes, ...combinations].some((mode) => JSON.stringify(mode.value) !== JSON.stringify(value));
  return changes ? { ...(defaultName === undefined ? {} : { mode: defaultName }), modes, ...(combinations.length ? { combinations } : {}) } : {};
}

/**
 * Figma applies an opacity variable of 50 as 50%, while code needs 0.5.
 * Files that keep every opacity at 1 or below wrote them for code already, so those stay as they are.
 */
function opacityToFraction(tokens: DesignToken[]): DesignToken[] {
  const isPercent = tokens.some(({ type, value, modes = [] }) => type === "opacity" && [value, ...modes.map((mode) => mode.value)].some((item) => (item as number) > 1));
  if (!isPercent) return tokens;
  const toFraction = <T extends { value: TokenValue }>(item: T): T => ({ ...item, value: Number(((item.value as number) / 100).toPrecision(12)) });
  return tokens.map((token) => token.type === "opacity"
    ? { ...toFraction(token), ...(token.modes ? { modes: token.modes.map(toFraction) } : {}) }
    : token);
}

const tokenKey = (token: DesignToken) => `${token.path.join("/")}\0${token.collection ?? ""}`;
const identity = (token: DesignToken) => `${tokenKey(token)}\0${token.mode ?? ""}`;
const compareText = (a: string, b: string) => a === b ? 0 : a.localeCompare(b);

function sortBy<T>(items: T[], tokenOf: (item: T) => DesignToken, tieBreak: (a: T, b: T) => number = () => 0): T[] {
  return items
    .map((item) => {
      const token = tokenOf(item);
      return { item, collection: token.collection ?? "", mode: token.mode ?? "", path: token.path.join("/") };
    })
    .sort((a, b) =>
      compareText(a.collection, b.collection) || compareText(a.mode, b.mode) || compareText(a.path, b.path) || tieBreak(a.item, b.item))
    .map(({ item }) => item);
}
const sortTokens = (tokens: DesignToken[]) => sortBy(tokens, (token) => token);

/** Tokens read from variables only, with the style tokens of an earlier export, which the REST API does not give. */
export function keepStyles(previous: DesignToken[], current: DesignToken[]): DesignToken[] {
  const collections: readonly string[] = Object.values(styleCollections);
  return sortTokens([...current, ...previous.filter(({ collection }) => collection !== undefined && collections.includes(collection))]);
}

export function diffTokens(previous: DesignToken[], current: DesignToken[]): TokenDiff[] {
  const before = new Map(previous.map((token) => [identity(token), token]));
  const after = new Map(current.map((token) => [identity(token), token]));
  const diffs: TokenDiff[] = [];
  // A token that starts or stops switching by mode gains or loses its mode name, but is still the same token.
  const removed = new Map<string, DesignToken[]>();
  for (const [key, token] of before) if (!after.has(key)) removed.set(tokenKey(token), [...(removed.get(tokenKey(token)) ?? []), token]);
  for (const [key, token] of after) {
    const old = before.get(key) ?? removed.get(tokenKey(token))?.shift();
    if (!old) diffs.push({ type: "added", token });
    else if (JSON.stringify(old) !== JSON.stringify(token)) diffs.push({ type: "changed", token, previous: old });
  }
  for (const token of [...removed.values()].flat()) diffs.push({ type: "removed", token });
  const order = { added: 0, changed: 1, removed: 2 };
  return sortBy(diffs, (diff) => diff.token, (a, b) => order[a.type] - order[b.type]);
}

/** Format 2. Older CLIs read arrays only; 1.5 and later read both. */
export const renderTokensJson = (tokens: DesignToken[]) => `${JSON.stringify({ version: 2, tokens }, null, 2)}\n`;

const camelKey = (value: string, fallback = "default") => {
  let key = words(value).map((word, index) => index ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase()).join("") || fallback;
  if (!/^[\p{L}_$]/u.test(key)) key = `_${key}`;
  return key;
};
const kebabKey = memoize((value) => words(value).map((word) => word.toLowerCase()).join("-"));
const themeKey = memoize((value) => camelKey(value, "token"));
const startsWithType = ({ type, path }: Pick<DesignToken, "type" | "path">) => path[0]?.toLowerCase().replace(/[-_\s]/g, "") === type.toLowerCase();
export const generateVariableName = (token: Pick<DesignToken, "type" | "path">) => {
  const prefix = kebabKey(token.type);
  const rest = token.path.slice(startsWithType(token) ? 1 : 0).map(kebabKey).filter(Boolean).join("-");
  return `${prefix}${rest ? `-${rest}` : ""}`;
};
const hex = (value: number) => clamp(0, Math.round(value), 255).toString(16).padStart(2, "0");
const colorHex = (value: ColorValue) => `#${hex(value.r)}${hex(value.g)}${hex(value.b)}${value.a < 1 ? hex(value.a * 255) : ""}`;
type ModeValue = Pick<TokenModeValue, "value" | "alias">;

// Figma reads a line height of 1.5 as 1.5px, which no text uses, so small values are meant as multiples of the font size.
const isLineHeightRatio = (type: TokenType, value: TokenValue) => type === "lineHeight" && Math.abs(value as number) < 4;

const fontFamilies = (value: string) => value.split(",").map((name) => name.trim().replace(/^(["'])(.*)\1$/, "$2")).filter(Boolean);
// "#{" would start an interpolation in SCSS strings; CSS reads "\#" as "#".
const quoteFamily = (name: string) => /^-?[A-Za-z][\w-]*$/.test(name)
  ? name
  : `"${name.replace(/\s+/g, " ").replace(/["\\]/g, "\\$&").replaceAll("#{", "\\#{")}"`;

const formatFamilies = (value: string) => fontFamilies(value).map(quoteFamily).join(", ");
const formatShadow = (layers: ShadowLayer[]) => layers
  .map(({ x, y, blur, spread, color, inset }) => `${inset ? "inset " : ""}${x}px ${y}px ${blur}px ${spread}px ${colorHex(color)}`).join(", ");

/** Unit for sizes, spacing, and text. Borders and shadows are always px, so they stay thin when users enlarge text. */
export type LengthUnit = "px" | "rem";
const pxTypes: TokenType[] = ["borderWidth", "shadow"];
const toRem = (value: number) => Number((value / 16).toFixed(5));
const formatLength = (value: number, unit: LengthUnit) => unit === "rem" ? `${toRem(value)}rem` : `${value}px`;
const convertLength = (value: string, unit: LengthUnit) => value.endsWith("px") ? formatLength(Number.parseFloat(value), unit) : value;
const typographyIn = (value: TypographyValue, unit: LengthUnit) =>
  ({ ...value, fontSize: formatLength(value.fontSize, unit), lineHeight: convertLength(value.lineHeight, unit), letterSpacing: convertLength(value.letterSpacing, unit) });

/** Value of the CSS "font" property, which holds everything except letter spacing and case. */
const formatFont = (value: TypographyValue, unit: LengthUnit) => {
  const { fontFamily, fontSize, fontWeight, lineHeight, fontStyle } = typographyIn(value, unit);
  return `${fontStyle ? `${fontStyle} ` : ""}${fontWeight} ${fontSize}/${lineHeight} ${formatFamilies(fontFamily)}`;
};

const formatValue = (token: DesignToken, value: TokenValue, unit: LengthUnit): string => {
  if (token.type === "color") return colorHex(value as ColorValue);
  if (token.type === "fontFamily") return formatFamilies(value as string);
  if (token.type === "typography") return formatFont(value as TypographyValue, unit);
  if (token.type === "shadow") return formatShadow(value as ShadowLayer[]);
  if (isLineHeightRatio(token.type, value)) return String(value);
  if (dimensionTypes.includes(token.type)) return formatLength(value as number, pxTypes.includes(token.type) ? "px" : unit);
  return String(value);
};
const formatThemeValue = (token: DesignToken, value: TokenValue, unit: LengthUnit) => token.type === "typography" ? themeTypography(value as TypographyValue, unit) : token.type === "opacity" || token.type === "fontWeight" || isLineHeightRatio(token.type, value) ? value : formatValue(token, value, unit);

// Keys and values match CSS-in-JS, so the object can be spread into a style.
const themeTypography = (value: TypographyValue, unit: LengthUnit) => Object.fromEntries(typographyEntries(typographyIn(value, unit), formatFamilies(value.fontFamily)).map((entry) => [entry.key, entry.value]));

/** Mode name as used in selectors and keys: "High Contrast" → "high-contrast". Names without letters or digits stay as they are. */
const modeKey = memoize((name) => kebabKey(name.replace(/</g, " lt ").replace(/>/g, " gt ").replace(/\+/g, " plus ")) || name.replace(/[\s"'\\{}<>]/g, "") || "mode");

const unitOf = ({ type, value }: DesignToken) => {
  if (isLineHeightRatio(type, value)) return "ratio";
  return dimensionTypes.includes(type) ? "dimension" : type;
};

/** Finds the exported token an alias points to. Undefined when it is missing, ambiguous, or has another unit; use the resolved value then. */
function aliasFinder(tokens: DesignToken[]) {
  const byPath = new Map<string, DesignToken | undefined>();
  for (const token of tokens) {
    const path = token.path.join("/");
    byPath.set(path, byPath.has(path) ? undefined : token);
  }
  return (token: DesignToken, alias: string | undefined): DesignToken | undefined => {
    const target = alias === undefined ? undefined : byPath.get(alias);
    return target && target !== token && unitOf(target) === unitOf(token) ? target : undefined;
  };
}

/**
 * Mode key → each token's value in that mode, default modes included.
 * A token that leads to a switched token through aliases switches with it, so it is listed too.
 */
function groupByMode(tokens: DesignToken[]): Map<string, Map<DesignToken, ModeValue>> {
  const switched = new Map<string, Map<DesignToken, ModeValue>>();
  for (const token of tokens) {
    if (!token.modes?.length) continue;
    const values = [...(token.mode === undefined ? [] : [{ name: token.mode, value: token.value, alias: token.alias }]), ...token.modes];
    for (const { name, value, alias } of values) {
      const key = modeKey(name);
      const group = switched.get(key) ?? new Map<DesignToken, ModeValue>();
      if (group.has(token)) throw new Error(`Duplicate mode name: ${name} (${token.name})`);
      group.set(token, { value, alias });
      switched.set(key, group);
    }
  }
  if (!switched.size) return switched;

  const findAlias = aliasFinder(tokens);
  const valueInMode = (token: DesignToken, group: Map<DesignToken, ModeValue>): ModeValue | undefined => {
    const seen = new Set<DesignToken>();
    let current: DesignToken | undefined = token;
    while (current && !seen.has(current)) {
      const found = group.get(current);
      if (found) return current === token ? found : { value: found.value, alias: token.alias };
      seen.add(current);
      // A token with its own modes follows only when they all point to the same target; otherwise the value depends on both themes.
      const { alias, modes = [] }: DesignToken = current;
      current = modes.every((mode) => mode.alias === alias) ? findAlias(current, alias) : undefined;
    }
    return undefined;
  };
  return new Map([...switched].map(([key, group]) => [key, new Map(tokens.flatMap((token): Array<[DesignToken, ModeValue]> => {
    const value = valueInMode(token, group);
    return value ? [[token, value]] : [];
  }))]));
}

/** Mode keys joined with a space → token values while all of those modes are on. Fewer modes come first, so more specific values win. */
function groupByCombination(tokens: DesignToken[]): Map<string, { keys: string[]; group: Map<DesignToken, ModeValue> }> {
  const result = new Map<string, { keys: string[]; group: Map<DesignToken, ModeValue> }>();
  for (const token of tokens) {
    for (const { names, value, alias } of token.combinations ?? []) {
      const keys = names.map(modeKey).sort(compareText);
      const id = keys.join(" ");
      const entry = result.get(id) ?? { keys, group: new Map<DesignToken, ModeValue>() };
      entry.group.set(token, { value, alias });
      result.set(id, entry);
    }
  }
  return new Map([...result].sort(([, a], [, b]) => a.keys.length - b.keys.length));
}

/** Every mode and combination, for outputs that list values by name. */
const namedGroups = (tokens: DesignToken[]): Array<[string, Map<DesignToken, ModeValue>]> =>
  [...groupByMode(tokens), ...[...groupByCombination(tokens)].map(([id, { group }]): [string, Map<DesignToken, ModeValue>] => [id, group])];

function assertUniqueNames(tokens: DesignToken[], nameFor: (token: DesignToken) => string) {
  const seen = new Map<string, DesignToken>();
  for (const token of tokens) {
    const name = nameFor(token);
    const other = seen.get(name);
    if (other) throw new Error(`Duplicate variable name ${name}: ${other.name}, ${token.name}`);
    seen.set(name, token);
  }
}

export const defaultModeSelector = '[data-theme~="{mode}"]';

export interface UnitOptions {
  /** "rem" writes 16px as 1rem. Defaults to "px". */
  unit?: LengthUnit;
}

/** Leaves out collections. Tokens that pointed to them keep their values. */
export const withoutCollections = (tokens: DesignToken[], names: readonly string[] = []): DesignToken[] =>
  names.length ? excludeCollections<TokenValue, DesignToken>(tokens, names, { modeKey, findAlias: aliasFinder(tokens) }) : tokens;

export interface CssOptions extends UnitOptions {
  /** Selector or "@media" query for each mode's block; "{mode}" becomes the mode key. */
  modeSelector?: string;
}

function selectorFor(template: string, key: string) {
  // A bare identifier cannot start with a digit; inside quotes it can.
  return template.replaceAll("{mode}", () => /["']/.test(template) ? key : key.replace(/^[0-9]/, "\\3$& "));
}

function renderCss(tokens: DesignToken[], root: string, nameFor: (token: DesignToken) => string, { modeSelector = defaultModeSelector, unit = "px" }: CssOptions) {
  if (!modeSelector.includes("{mode}")) throw new Error(`Mode selector must contain {mode}: ${modeSelector}`);
  assertUniqueNames(tokens, nameFor);
  const findAlias = aliasFinder(tokens);
  const line = (token: DesignToken, { value, alias }: ModeValue) => {
    const target = findAlias(token, alias);
    const declaration = `  ${nameFor(token)}: ${target ? `var(${nameFor(target)})` : formatValue(token, value, unit)};`;
    if (token.type !== "typography") return declaration;
    const { letterSpacing, textTransform } = typographyIn(value as TypographyValue, unit);
    return [declaration, `  ${nameFor(token)}-letter-spacing: ${letterSpacing};`, ...(textTransform ? [`  ${nameFor(token)}-text-transform: ${textTransform};`] : [])].join("\n");
  };
  const block = (selector: string, lines: string[]) => `${selector} {\n${lines.join("\n")}\n}\n`;
  const conditionFor = (key: string): { media?: string; selector?: string } => {
    if (!modeSelector.trim().startsWith("@media")) return { selector: selectorFor(modeSelector, key) };
    // Systems only report light and dark, so other modes, such as "compact", still need an attribute.
    const scheme = /^(light|dark)(-mode|-theme)?$/.exec(key)?.[1];
    const isScheme = modeSelector.includes("prefers-color-scheme");
    if (isScheme && !scheme) return { selector: selectorFor(defaultModeSelector, key) };
    return { media: modeSelector.trim().replaceAll("{mode}", () => isScheme && scheme ? scheme : key) };
  };
  const modeBlock = (keys: string[], lines: string[]) => {
    const conditions = keys.map(conditionFor);
    const selectors = conditions.flatMap(({ selector }) => selector ?? []);
    const media = conditions.flatMap((condition) => condition.media ?? []);
    // Selectors such as "[data-theme]" can follow each other; :is() joins any others, such as "html.dark".
    const canFollow = selectors.every((selector) => /^(\[[^\]]+\]|[.:][^\s,>+~]+)$/.test(selector.trim()));
    const selector = selectors.length < 2 ? selectors[0] ?? ":root" : selectors.map((item) => canFollow ? item.trim() : `:is(${item.trim()})`).join("");
    const indent = (text: string) => text.replace(/^(?=.)/gm, "  ");
    return media.reduceRight((inner, query) => `${query} {\n${indent(inner)}}\n`, block(selector, lines));
  };
  const blocks = [block(root, tokens.map((token) => line(token, token)))];

  for (const [key, group] of groupByMode(tokens)) {
    // var() is computed where it is declared, so tokens that only point to a switched token must be declared again here.
    // Without this, a nested element with its own mode would inherit the outer mode's value.
    blocks.push(modeBlock([key], [...group].map(([token, value]) => line(token, value))));
  }
  for (const { keys, group } of groupByCombination(tokens).values()) {
    blocks.push(modeBlock(keys, [...group].map(([token, value]) => line(token, value))));
  }
  return blocks.join("\n");
}

const cssName = (token: DesignToken) => `--${generateVariableName(token)}`;
// Tailwind v4 builds utilities from its own names: text-* from --text-*, leading-* from --leading-*.
const tailwindPrefixes: Partial<Record<TokenType, string>> = { fontSize: "--text", fontFamily: "--font", lineHeight: "--leading", letterSpacing: "--tracking" };
// Tailwind copies shadow values into the utility, which would freeze the default mode there. Pointing it to a second variable keeps it switchable.
const isSwitchedShadow = (token: DesignToken) => token.type === "shadow" && Boolean(token.modes?.length);
const tailwindName = (token: DesignToken) => {
  if (isSwitchedShadow(token)) return `${cssName(token)}-value`;
  const prefix = tailwindPrefixes[token.type];
  return prefix ? cssName(token).replace(`--${kebabKey(token.type)}`, prefix) : cssName(token);
};

export interface OutputNames {
  /** Variables in variables.css. */
  css: string[];
  /** Variables in tailwind.css. */
  tailwind: string[];
  /** Name of the Tailwind value, such as "brand" for "--color-brand". Empty when the type writes no such name. */
  utility: string;
  scss: string;
  /** Keys that lead to the token in theme.ts. */
  theme: string[];
}

/** The names a token has in the generated files. */
export function outputNames(token: DesignToken): OutputNames {
  const names = namesOf(token);
  const prefix = tailwindPrefixes[token.type] ?? `--${kebabKey(token.type)}`;
  const tailwind = names.map((name) => name.replace(kebabKey(token.type), prefix));
  return {
    css: (token.type === "shadow" ? names.slice(0, 1) : names).map((name) => `--${name}`),
    tailwind,
    utility: tailwind[0].slice(prefix.length + 1),
    scss: names[0],
    theme: token.path.map(themeKey)
  };
}

export const renderCssVariables = (tokens: DesignToken[], options: CssOptions = {}) => renderCss(tokens, ":root", cssName, options);
export function renderTailwindTheme(tokens: DesignToken[], options: CssOptions = {}): string {
  const utilities = tokens.filter(({ type }) => type === "typography").map((token) => {
    const name = cssName(token);
    const { textTransform } = token.value as TypographyValue;
    const lines = [`font: var(${name});`, `letter-spacing: var(${name}-letter-spacing);`, ...(textTransform ? [`text-transform: var(${name}-text-transform);`] : [])];
    // Tailwind fails the whole build on utility names with other letters, such as Korean. A plain class works, without variants like "md:".
    return /^[a-z0-9-]+$/.test(name.slice(2))
      ? `@utility ${name.slice(2)} {\n  ${lines.join("\n  ")}\n}\n`
      : `@layer utilities {\n  .${name.slice(2)} {\n    ${lines.join("\n    ")}\n  }\n}\n`;
  });
  const shadows = tokens.filter(isSwitchedShadow).map((token) => `  ${cssName(token)}: var(${tailwindName(token)});`);
  return [renderCss(tokens, "@theme", tailwindName, options), ...(shadows.length ? [`@theme {\n${shadows.join("\n")}\n}\n`] : []), ...utilities].join("\n");
}

// Sass would read the "/" of a font shorthand as a division, so typography is a map.
const scssTypography = (value: TypographyValue, unit: LengthUnit) =>
  `(${typographyEntries(typographyIn(value, unit), `(${formatFamilies(value.fontFamily)})`).map((entry) => `"${entry.property}": ${entry.value}`).join(", ")})`;

export function renderScssVariables(tokens: DesignToken[], { unit = "px" }: UnitOptions = {}): string {
  assertUniqueNames(tokens, generateVariableName);
  const format = (token: DesignToken, value = token.value) => token.type === "typography" ? scssTypography(value as TypographyValue, unit) : formatValue(token, value, unit);
  const lines = tokens.map((token) => `$${generateVariableName(token)}: ${format(token)};`);
  if (tokens.some(({ type }) => type === "typography")) {
    lines.push("", "@mixin typography($style) {", "  @each $property, $value in $style {", "    #{$property}: $value;", "  }", "}");
  }
  const groups = namedGroups(tokens);
  // A comma would end the map entry, so font lists need parentheses.
  const mapValue = (value: string) => value.includes(",") ? `(${value})` : value;
  if (groups.length) {
    lines.push("", "$token-modes: (");
    for (const [key, group] of groups) {
      lines.push(`  "${key}": (`, ...[...group].map(([token, { value }]) => `    "${generateVariableName(token)}": ${mapValue(format(token, value))},`), "  ),");
    }
    lines.push(");");
  }
  return `${lines.join("\n")}\n`;
}

type DtcgValue = string | string[] | number | { value: number; unit: LengthUnit } | RecordValue | RecordValue[];

function createRecord(): RecordValue {
  return Object.create(null) as RecordValue;
}

const dtcgTypes: Record<string, string> = { color: "color", dimension: "dimension", opacity: "number", ratio: "number", fontFamily: "fontFamily", fontWeight: "fontWeight", typography: "typography", shadow: "shadow" };

const px = (value: number) => ({ value, unit: "px" as const });
const dtcgFamily = (value: string) => {
  const families = fontFamilies(value);
  return families.length === 1 ? families[0] : families;
};
const dtcgLength = (value: number, unit: LengthUnit) => unit === "rem" ? { value: toRem(value), unit } : px(value);
function dtcgTypography({ fontFamily, fontSize, fontWeight, lineHeight, letterSpacing }: TypographyValue, unit: LengthUnit): RecordValue {
  const line = Number.parseFloat(lineHeight);
  const spacing = Number.parseFloat(letterSpacing);
  const round = (value: number) => Number(value.toFixed(4));
  return {
    fontFamily: dtcgFamily(fontFamily),
    fontSize: dtcgLength(fontSize, unit),
    fontWeight,
    letterSpacing: dtcgLength(letterSpacing.endsWith("em") ? round(spacing * fontSize) : spacing, unit),
    // DTCG wants a multiple of the font size and has no "normal"; browsers use about 1.2 for it.
    lineHeight: Number.isNaN(line) ? 1.2 : lineHeight.endsWith("px") ? round(line / fontSize) : line
  };
}

/** "legacy" writes colors as hex strings. "2025.10" follows the first stable version of the DTCG format. */
export type DtcgFormat = "legacy" | "2025.10";

export interface DtcgOptions extends UnitOptions {
  /** Defaults to "2025.10". */
  dtcg?: DtcgFormat;
}

const dtcgColor = (color: ColorValue): RecordValue => {
  const { r, g, b, a } = color;
  return {
    colorSpace: "srgb",
    components: [r, g, b].map((value) => Number((Math.round(value) / 255).toFixed(5))),
    ...(a < 1 ? { alpha: a } : {}),
    hex: colorHex({ ...color, a: 1 })
  };
};

function dtcgValue(token: DesignToken, value: DesignToken["value"], unit: LengthUnit, format: DtcgFormat): DtcgValue {
  const formatColor = format === "legacy" ? colorHex : dtcgColor;
  if (token.type === "color") return formatColor(value as ColorValue);
  if (token.type === "fontFamily") return dtcgFamily(value as string);
  if (token.type === "typography") return dtcgTypography(value as TypographyValue, unit);
  if (token.type === "shadow") {
    const layers = (value as ShadowLayer[]).map(({ x, y, blur, spread, color, inset }) =>
      ({ color: formatColor(color), offsetX: px(x), offsetY: px(y), blur: px(blur), spread: px(spread), ...(inset ? { inset } : {}) }));
    return layers.length === 1 ? layers[0] : layers;
  }
  if (isLineHeightRatio(token.type, value)) return value as number;
  if (dimensionTypes.includes(token.type)) return dtcgLength(value as number, pxTypes.includes(token.type) ? "px" : unit);
  return value as number;
}

// DTCG references join names with "." inside "{}", so names holding those characters cannot be referenced.
const isDtcgReferable = (path: string[]) => path.every((part) => !/^\$|[.{}]/.test(part));
/** The standard forbids those characters in names. */
const dtcgPath = (path: string[], format: DtcgFormat) =>
  format === "legacy" ? path : path.map((part) => part.replace(/[.{}]/g, "_").replace(/^\$+/, "") || "token");

function dtcgToken(token: DesignToken, findAlias: ReturnType<typeof aliasFinder>, unit: LengthUnit, format: DtcgFormat): RecordValue {
  const render = ({ value, alias }: ModeValue): DtcgValue => {
    const target = findAlias(token, alias);
    const path = target && dtcgPath(target.path, format);
    return path && isDtcgReferable(path) ? `{${path.join(".")}}` : dtcgValue(token, value, unit, format);
  };
  const result: RecordValue = {
    $type: dtcgTypes[unitOf(token)],
    $value: render(token),
    ...(format !== "legacy" && token.description ? { $description: token.description } : {})
  };
  if (token.modes?.length) {
    const modes = createRecord();
    for (const mode of token.modes) modes[mode.name] = render(mode);
    const combinations = token.combinations?.map(({ names, ...entry }) => ({ modes: names, value: render(entry) }));
    result.$extensions = { "figma-token": { ...(token.mode === undefined ? {} : { mode: token.mode }), modes, ...(combinations?.length ? { combinations } : {}) } };
  }
  return result;
}

function assignNestedValue(root: RecordValue, path: string[], value: unknown, errorPrefix: string): void {
  let cursor = root;
  path.forEach((part, index) => {
    if (index === path.length - 1) {
      if (Object.hasOwn(cursor, part)) throw new Error(`${errorPrefix}: ${path.join(".")}`);
      cursor[part] = value;
      return;
    }
    if (Object.hasOwn(cursor, part) && !isRecord(cursor[part])) throw new Error(`${errorPrefix}: ${path.join(".")}`);
    if (!Object.hasOwn(cursor, part)) cursor[part] = createRecord();
    cursor = cursor[part] as RecordValue;
  });
}

export function renderDtcgJson(tokens: DesignToken[], { unit = "px", dtcg = "2025.10" }: DtcgOptions = {}): string {
  const root = createRecord();
  const paths = new Set<string>();
  const findAlias = aliasFinder(tokens);
  for (const token of tokens) {
    const path = dtcgPath(token.path, dtcg);
    for (let index = 1; index < path.length; index++) {
      if (paths.has(path.slice(0, index).join("\0"))) throw new Error(`Duplicate DTCG path: ${path.join(".")}`);
    }
    assignNestedValue(root, path, dtcgToken(token, findAlias, unit, dtcg), "Duplicate DTCG path");
    paths.add(path.join("\0"));
  }
  return `${JSON.stringify(root, null, 2)}\n`;
}

export function renderTheme(tokens: DesignToken[], exportName = "theme", { unit = "px" }: UnitOptions = {}): string {
  if (!/^[A-Za-z_$][\w$]*$/.test(exportName)) throw new Error(`Invalid TypeScript export name: ${exportName}`);
  const nest = (entries: Iterable<[DesignToken, ModeValue]>) => {
    const root = createRecord();
    for (const [token, { value }] of entries) {
      assignNestedValue(root, token.path.map(themeKey), formatThemeValue(token, value, unit), "Duplicate theme path");
    }
    return root;
  };
  const constant = (name: string, value: RecordValue) => `export const ${name} = ${JSON.stringify(value, null, 2)} as const;\n`;
  const theme = constant(exportName, nest(tokens.map((token) => [token, token])));
  const groups = namedGroups(tokens);
  if (!groups.length) return theme;
  const modes = createRecord();
  for (const [key, group] of groups) modes[key] = nest(group);
  return `${theme}\n${constant(`${exportName}Modes`, modes)}`;
}
