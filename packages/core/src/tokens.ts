/** Every token type, in display order. */
export const tokenTypes = ["color", "spacing", "radius", "borderWidth", "size", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "opacity", "typography", "shadow"] as const;
export type TokenType = (typeof tokenTypes)[number];

export interface ColorValue { r: number; g: number; b: number; a: number }

/** A text style. lineHeight and letterSpacing are CSS values: "24px", "1.5", "normal", "-0.02em". */
export interface TypographyValue {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: string;
  letterSpacing: string;
  fontStyle?: "italic";
  textTransform?: "uppercase" | "lowercase" | "capitalize";
}

/** One shadow of an effect style. Lengths are px. */
export interface ShadowLayer { x: number; y: number; blur: number; spread: number; color: ColorValue; inset?: true }

/** Strings are used by fontFamily only; typography and shadow values come from Figma styles. */
export type TokenValue = number | string | ColorValue | TypographyValue | ShadowLayer[];

export interface ModeValue {
  value: TokenValue;
  /** Path (joined with "/") of the token this one points to. The target may be missing from the export. */
  alias?: string;
}
export interface TokenModeValue extends ModeValue { name: string }
/** Value while several modes from different collections are on, such as Dark and Mobile. */
export interface TokenCombination extends ModeValue { names: string[] }

/** value and alias belong to the default mode. value is resolved even when alias is set. */
export interface DesignToken extends ModeValue {
  name: string;
  path: string[];
  type: TokenType;
  collection?: string;
  mode?: string;
  /** Values in the collection's other modes. Absent when the collection has one mode. */
  modes?: TokenModeValue[];
  /** Set only when modes of different collections change the value together. */
  combinations?: TokenCombination[];
  description?: string;
}
export type NamedToken = Pick<DesignToken, "type" | "path">;

export type RecordValue = Record<string, unknown>;
export const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
export const record = (value: unknown): RecordValue => isRecord(value) ? value : {};
export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const isText = (value: unknown): value is string => typeof value === "string";
/** Drops keys without a value, so they do not show up in JSON or comparisons. */
export const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

export function groupBy<K, T>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

const isList = (value: unknown, test: (item: unknown) => boolean): value is unknown[] => Array.isArray(value) && value.every(test);
const isOptional = (value: unknown, test: (item: unknown) => boolean) => value === undefined || test(value);
const isOneOf = (...values: unknown[]) => (value: unknown) => values.includes(value);

export function isTokenValue(type: unknown, value: unknown): value is TokenValue {
  if (type === "color") return isRecord(value) && [value.r, value.g, value.b, value.a].every(isNumber);
  if (type === "fontFamily") return isText(value) && /[^\s,"']/.test(value);
  if (type === "shadow") return isList(value, (layer) => isRecord(layer) && [layer.x, layer.y, layer.blur, layer.spread].every(isNumber) && isTokenValue("color", layer.color) && isOptional(layer.inset, isOneOf(true))) && value.length > 0;
  if (type !== "typography") return isNumber(value);
  return isRecord(value) && isTokenValue("fontFamily", value.fontFamily) && isNumber(value.fontSize) && isNumber(value.fontWeight)
    && isText(value.lineHeight) && /^(normal|-?[\d.]+(px)?)$/.test(value.lineHeight)
    && isText(value.letterSpacing) && /^-?[\d.]+(px|em)?$/.test(value.letterSpacing)
    && isOptional(value.fontStyle, isOneOf("italic")) && isOptional(value.textTransform, isOneOf("uppercase", "lowercase", "capitalize"));
}

export function isDesignTokenArray(value: unknown): value is DesignToken[] {
  return isList(value, (token) => {
    if (!isRecord(token) || !isOneOf(...tokenTypes)(token.type)) return false;
    const holdsValue = (item: unknown): item is RecordValue => isRecord(item) && isTokenValue(token.type, item.value) && isOptional(item.alias, isText);
    return holdsValue(token) && isText(token.name) && isList(token.path, isText) && token.path.length > 0 && isOptional(token.mode, isText)
      && isOptional(token.modes, (modes) => isList(modes, (mode) => holdsValue(mode) && isText(mode.name)))
      && isOptional(token.combinations, (items) => isList(items, (item) => holdsValue(item) && isList(item.names, isText) && item.names.length > 1));
  });
}

/** The first token type this version does not know, which means a newer Plugin wrote the file. */
export function unknownTokenType(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.find((item) => isRecord(item) && Array.isArray(item.path) && isText(item.type) && !isOneOf(...tokenTypes)(item.type))?.type;
}

/** Reads the tokens.json of version 2, { "version": 2, "tokens": [...] }. Undefined for any other shape. */
export function readVersionedTokens(value: unknown): DesignToken[] | undefined {
  if (!isRecord(value) || typeof value.version !== "number" || !Array.isArray(value.tokens)) return undefined;
  const update = "\nUpdate the CLI: npm install -D figma-token@latest";
  if (value.version !== 2) throw new Error(`tokens.json has format version ${value.version}, which this CLI does not know.${update}`);
  if (isDesignTokenArray(value.tokens)) return value.tokens;
  const unknownType = unknownTokenType(value.tokens);
  throw new Error(unknownType ? `Unknown token type "${unknownType}" in tokens.json${update}` : "tokens.json holds a token that is not valid.");
}

/** Format 2. Older CLIs read arrays only; 1.5 and later read both. */
export const renderTokensJson = (tokens: DesignToken[]) => `${JSON.stringify({ version: 2, tokens }, null, 2)}\n`;

// Names repeat across tokens and output formats. Callers must not modify a cached array.
const memoize = <T>(compute: (value: string) => T) => {
  const cache = new Map<string, T>();
  return (value: string): T => {
    if (!cache.has(value)) {
      if (cache.size >= 20_000) cache.clear();
      cache.set(value, compute(value));
    }
    return cache.get(value) as T;
  };
};

export const words = memoize((value): readonly string[] => value
  .replace(/%/g, " percent ")
  .replace(/(^|[^A-Za-z0-9])-([0-9])/g, "$1 negative $2")
  .replace(/([0-9])\.([0-9])/g, "$1 dot $2")
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
/** Lowercase without separators, so "Font Size", "font-size", and "fontSize" match. */
export const nameKey = (value = "") => value.toLowerCase().replace(/[-_\s]/g, "");
export const kebabKey = memoize((value) => words(value).join("-").toLowerCase());
export const themeKey = memoize((value) => {
  const key = words(value).map((word, index) => index ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase()).join("") || "token";
  return /^[\p{L}_$]/u.test(key) ? key : `_${key}`;
});
/** Mode name as used in selectors and keys: "High Contrast" → "high-contrast". Names without letters or digits stay as they are. */
export const modeKey = memoize((name) => kebabKey(name.replace(/</g, " lt ").replace(/>/g, " gt ").replace(/\+/g, " plus ")) || name.replace(/[\s"'\\{}<>]/g, "") || "mode");

export const startsWithType = ({ type, path }: NamedToken) => nameKey(path[0]) === type.toLowerCase();
export const generateVariableName = (token: NamedToken) =>
  [token.type, ...token.path.slice(startsWithType(token) ? 1 : 0)].map(kebabKey).filter(Boolean).join("-");

// Tailwind v4 builds utilities from its own names: text-* from --text-*, leading-* from --leading-*.
const tailwindPrefixes: Partial<Record<TokenType, string>> = { fontSize: "--text", fontFamily: "--font", lineHeight: "--leading", letterSpacing: "--tracking" };

export interface OutputNames {
  /** Variables in variables.css. */
  css: string[];
  /** Variables in tailwind.css. */
  tailwind: string[];
  /** Name of the Tailwind value, such as "brand" for "--color-brand". Empty when the type writes no such name. */
  utility: string;
  scss: string;
}

/** The names a token has in the generated files. Text styles and shadows can write more than one variable. */
export function outputNames(token: NamedToken): OutputNames {
  const scss = generateVariableName(token);
  const type = kebabKey(token.type);
  const prefix = tailwindPrefixes[token.type] ?? `--${type}`;
  const css = [scss, ...(token.type === "typography" ? [`${scss}-letter-spacing`, `${scss}-text-transform`] : [])].map((name) => `--${name}`);
  const tailwind = [...css, ...(token.type === "shadow" ? [`--${scss}-value`] : [])].map((name) => prefix + name.slice(type.length + 2));
  return { css, tailwind, utility: tailwind[0].slice(prefix.length + 1), scss };
}

/** Joins with "_" where camelCase would hide a word boundary, so "space-1-5" and "space-15" become space_1_5 and space_15. */
const clearThemeKey = (part: string) => themeKey(part) === "token" ? "token" : words(part).reduce((key, word) =>
  key + (key && word[0].toUpperCase() === word[0].toLowerCase() ? "_" : "") + (key ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase()), "").replace(/^(?![\p{L}_$])/u, "_");

/**
 * Places for tokens in a nested object, where a key holds either a value or a group.
 * "primary" moves to primary.default when "primary/hover" makes it a group.
 * Paths that only become the same through pathOf use clearPathOf. Depends on the set of tokens, never on their order.
 */
export function nestedPaths(tokens: DesignToken[], pathOf: (token: DesignToken) => string[], clearPathOf: (token: DesignToken) => string[]): Map<DesignToken, string[]> {
  const keyOf = (path: string[]) => path.join("\0");
  const shared = groupBy(tokens, (token) => keyOf(pathOf(token)));
  const paths = new Map(tokens.map((token) => [token, (shared.get(keyOf(pathOf(token))) ?? []).length > 1 ? clearPathOf(token) : pathOf(token)]));
  const values = new Set([...paths.values()].map(keyOf));
  const groups = new Set([...paths.values()].flatMap((path) => path.slice(1).map((_, index) => keyOf(path.slice(0, index + 1)))));
  for (const [token, path] of paths) {
    if (!groups.has(keyOf(path))) continue;
    const isFree = (name: string) => !values.has(keyOf([...path, name])) && !groups.has(keyOf([...path, name]));
    let name = "default";
    for (let count = 2; !isFree(name); count++) name = `default${count}`;
    paths.set(token, [...path, name]);
  }
  return paths;
}

/** Keys that lead to each token in theme.ts. */
export const themePaths = (tokens: DesignToken[]) => nestedPaths(tokens, ({ path }) => path.map(themeKey), ({ path }) => path.map(clearThemeKey));

const dimensionTypes: string[] = ["spacing", "radius", "borderWidth", "size", "fontSize", "lineHeight", "letterSpacing"];
export function unitOf({ type, value }: Pick<DesignToken, "type" | "value">) {
  // Figma reads a line height of 1.5 as 1.5px, which no text uses, so small values are meant as multiples of the font size.
  if (type === "lineHeight" && Math.abs(value as number) < 4) return "ratio";
  return dimensionTypes.includes(type) ? "dimension" : type;
}

/** Finds the exported token an alias points to. Undefined when it is missing, ambiguous, or has another unit; use the resolved value then. */
export function aliasFinder(tokens: DesignToken[]) {
  const byPath = groupBy(tokens, ({ path }) => path.join("/"));
  return (token: DesignToken, alias: string | undefined): DesignToken | undefined => {
    const [target, ...others] = (alias === undefined ? undefined : byPath.get(alias)) ?? [];
    return target && !others.length && target !== token && unitOf(target) === unitOf(token) ? target : undefined;
  };
}

export const compareText = (a: string, b: string) => a === b ? 0 : a.localeCompare(b);
function sortBy<T>(items: T[], keysOf: (item: T) => string[]): T[] {
  return items.map((item) => ({ item, keys: keysOf(item) }))
    .sort((a, b) => a.keys.reduce((order, key, index) => order || compareText(key, b.keys[index]), 0))
    .map(({ item }) => item);
}
const sortKeys = ({ collection = "", mode = "", path }: DesignToken) => [collection, mode, path.join("/")];
export const sortTokens = (tokens: DesignToken[]) => sortBy(tokens, sortKeys);

export interface TokenDiff {
  type: "added" | "removed" | "changed";
  token: DesignToken;
  /** The earlier token, set only for "changed". */
  previous?: DesignToken;
}

export function diffTokens(previous: DesignToken[], current: DesignToken[]): TokenDiff[] {
  const tokenKey = ({ path, collection = "" }: DesignToken) => `${path.join("/")}\0${collection}`;
  const byIdentity = (tokens: DesignToken[]) => new Map(tokens.map((token) => [`${tokenKey(token)}\0${token.mode ?? ""}`, token]));
  const [before, after] = [byIdentity(previous), byIdentity(current)];
  // A token that starts or stops switching by mode gains or loses its mode name, but is still the same token.
  const removed = groupBy([...before].flatMap(([key, token]) => after.has(key) ? [] : [token]), tokenKey);
  const diffs = [...after].flatMap(([key, token]): TokenDiff[] => {
    const old = before.get(key) ?? removed.get(tokenKey(token))?.shift();
    if (!old) return [{ type: "added", token }];
    return JSON.stringify(old) === JSON.stringify(token) ? [] : [{ type: "changed", token, previous: old }];
  });
  for (const token of [...removed.values()].flat()) diffs.push({ type: "removed", token });
  return sortBy(diffs, ({ token, type }) => [...sortKeys(token), type]);
}
