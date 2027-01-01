import { switchedModes, type ModeGroup } from "./modes.js";
import { colorBinding, readStyleValue, styleKinds, stylePath, type FigmaStyle, type ReadField } from "./styles.js";
import {
  compareText, defined, generateVariableName, isDesignTokenArray, isNumber, isRecord, isText, isTokenValue, modeKey, nameKey, outputNames, record, sortTokens, startsWithType, themeKey, tokenTypes, words,
  type ColorValue, type DesignToken, type ModeValue, type NamedToken, type RecordValue, type TokenType, type TokenValue
} from "./tokens.js";

export type UnsupportedReason = "unclassified-float" | "unsupported-type" | "unsupported-style" | "duplicate-style" | "duplicate-name" | "duplicate-mode";
export type AliasWarningReason = "alias-target-missing" | "alias-cycle" | "alias-type-mismatch" | "alias-mode-mismatch";
export type SkipReason = UnsupportedReason | AliasWarningReason;

export interface NormalizeOptions {
  modeId?: string;
  onUnsupported?: (name: string, reason: UnsupportedReason, collection?: string) => void;
  onAliasWarning?: (name: string, reason: AliasWarningReason, collection?: string) => void;
}

/** Log line for a variable or style that did not become a token. */
export function skippedMessage(name: string, reason: SkipReason, collection?: string): string {
  const what = reason === "unclassified-float" ? "unclassified FLOAT variable" : reason.startsWith("unsupported") ? "unsupported type" : reason.replaceAll("-", " ");
  return `${what} skipped: ${name}${collection ? ` (collection: ${collection})` : ""}`;
}

// Classification: the type and path a variable gets.

const typographyTypes: TokenType[] = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing"];
const typeByName = new Map(tokenTypes.filter((type) => type !== "typography" && type !== "shadow").map((type) => [nameKey(type), type]));
const typeByScope = new Map<unknown, TokenType>([
  ["CORNER_RADIUS", "radius"], ["GAP", "spacing"], ["WIDTH_HEIGHT", "size"], ["STROKE_FLOAT", "borderWidth"], ["OPACITY", "opacity"],
  ["FONT_SIZE", "fontSize"], ["FONT_FAMILY", "fontFamily"], ["FONT_WEIGHT", "fontWeight"], ["FONT_STYLE", "fontWeight"], ["LINE_HEIGHT", "lineHeight"], ["LETTER_SPACING", "letterSpacing"]
]);
const typeByCommonName = new Map<string, TokenType>([
  ["space", "spacing"], ["gap", "spacing"], ["padding", "spacing"], ["radii", "radius"], ["borderradius", "radius"], ["cornerradius", "radius"], ["strokewidth", "borderWidth"]
]);
// These words have other meanings ("leading" is also a side, "weight" also a stroke), so a clear collection name wins over them.
const typeByLooseName = new Map<string, TokenType>([["typeface", "fontFamily"], ["weight", "fontWeight"], ["leading", "lineHeight"], ["tracking", "letterSpacing"]]);
// Words of a collection name that give its type, first match first.
const typographyWords: Array<[TokenType, string[]]> = [["fontWeight", ["fontweight", "font weight"]], ["lineHeight", ["lineheight", "line height"]], ["letterSpacing", ["letterspacing", "letter spacing"]], ["fontSize", ["fontsize", "size"]]];
const collectionWords: Array<[TokenType, string[]]> = [
  ["spacing", ["spacing", "gap"]], ["radius", ["radius", "corner", "shape"]], ["borderWidth", ["borderwidth", "border width", "stroke"]],
  ["fontSize", ["fontsize", "font size", "text"]], ["size", ["size"]], ["opacity", ["opacity", "alpha"]]
];

function typeFromCollection(collection: string): TokenType | undefined {
  const name = words(collection.toLowerCase());
  const isNamed = ([, options]: [TokenType, string[]]) => options.some((option) => option.split(" ").every((word) => name.includes(word)));
  // Names that list several properties, such as "Font Size & Line Height", do not say which one a number is.
  const [only, ...others] = typographyWords.filter(isNamed);
  return only && only[0] !== "fontSize" && !others.length ? only[0] : collectionWords.find(isNamed)?.[0];
}

/** Font weights can also be strings: Figma binds style names such as "Semi Bold" to text. */
function canHold(type: TokenType, resolvedType: unknown): boolean {
  if (resolvedType === "FLOAT") return type !== "color" && type !== "fontFamily";
  return resolvedType === "STRING" && (type === "fontFamily" || type === "fontWeight");
}

function typeFromFirstPart([first]: string[], resolvedType: unknown): TokenType | undefined {
  if (resolvedType === "COLOR") return "color";
  const type = typeByName.get(nameKey(first));
  return type && canHold(type, resolvedType) ? type : undefined;
}

interface Classified {
  type: TokenType;
  path: string[];
  /** Longer path to use when another variable in the collection has the same name. Set when the type was added to the path. */
  longPath?: string[];
  /** True when type words were dropped from the path. */
  isShort?: boolean;
}

const pathOf = (name: unknown) => isText(name) ? name.split("/").filter(Boolean) : [];

/** Undefined when the variable cannot become a token. */
function classify({ name, resolvedType, scopes }: RecordValue, collection = ""): Classified | undefined {
  const path = pathOf(name);
  const named = typeFromFirstPart(path, resolvedType);
  if (named) return { type: named, path };

  const typographyNamed = (key: string) => typographyTypes.find((type) => nameKey(type) === nameKey(key));
  // Scopes say where Figma lets the variable be used, so they decide only when every scope means the same type.
  const [scoped, ...otherScopes] = new Set(Array.isArray(scopes) ? scopes.map((scope) => typeByScope.get(scope)) : []);
  const first = nameKey(path[0]);
  const loose = typeByLooseName.get(first);
  // "font/size/body" names its type over two folders. Text styles are often grouped by style instead: "body/lineHeight".
  const folders = path.length > 2 ? typographyNamed(path[0] + path[1]) : undefined;
  const last = path.length > 1 ? typographyNamed(path[path.length - 1]) : undefined;
  const fitting = (type: TokenType | undefined) => type && canHold(type, resolvedType) ? type : undefined;
  const type = fitting(otherScopes.length ? undefined : scoped)
    ?? fitting(typeByCommonName.get(first) ?? folders ?? last)
    ?? (resolvedType === "FLOAT" ? typeFromCollection(collection) : undefined)
    ?? fitting(loose);
  if (!type) return undefined;

  // Drop the part that only repeats the type: "font/size/body", "leading/body", and "body/lineHeight" become "body".
  let short = path;
  if (folders === type) short = path.slice(2);
  else if (path.length > 1 && loose === type) short = path.slice(1);
  else if (last === type) short = path.slice(0, -1);
  const isShort = short !== path;
  return { type, path: [type, ...short], isShort, longPath: isShort ? [type, ...path] : [type, collection.replaceAll("/", " "), ...path] };
}

/**
 * Converts the legacy Plugin tokens.json (hex color strings, generic "number" type) into DesignToken[].
 * Legacy exports held every mode, so only the first mode seen in each collection is kept.
 * Returns undefined when the value is not that format; throws when a number token cannot be classified.
 */
export function upgradeLegacyTokens(value: unknown): DesignToken[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tokens: DesignToken[] = [];
  const modeByCollection = new Map<unknown, unknown>();
  for (const token of value) {
    if (!isRecord(token) || !isText(token.name)) return undefined;
    if (!modeByCollection.has(token.collection)) modeByCollection.set(token.collection, token.mode);
    if (modeByCollection.get(token.collection) !== token.mode) continue;
    const upgraded = [{ ...token }];
    if (token.type === "color" && isText(token.value)) {
      const [r, g, b, a = 255] = /^#([\da-f]{2}){3,4}$/i.test(token.value) ? (token.value.match(/[\da-f]{2}/gi) ?? []).map((pair) => Number.parseInt(pair, 16)) : [];
      upgraded[0].value = { r, g, b, a: a / 255 };
    } else if (token.type === "number" && isNumber(token.value)) {
      upgraded[0].type = typeFromFirstPart(pathOf(token.name), "FLOAT") ?? (isText(token.collection) ? typeFromCollection(token.collection) : undefined);
      if (!upgraded[0].type) throw new Error(`Cannot classify legacy number token: ${token.name}`);
    }
    if (!isDesignTokenArray(upgraded)) return undefined;
    tokens.push(...upgraded);
  }
  return tokens;
}

// Values: what a variable or style field is worth.

/** Figma stores 32-bit floats, so 0.4 arrives as 0.4000000059604645. Returns the shortest decimal for the same float. */
function dropFloatNoise(value: number): number {
  if (Number.isInteger(value) || Math.fround(value) !== value) return value;
  const digits = [1, 2, 3, 4, 5, 6, 7, 8].find((count) => Math.fround(Number(value.toPrecision(count))) === value);
  return Number(value.toPrecision(digits ?? 9));
}

const fontWeightByName = new Map(Object.entries({
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900
}));

function normalizeValue(value: unknown, type: TokenType): TokenValue | undefined {
  if (type === "fontFamily") return isTokenValue(type, value) ? String(value).trim() : undefined;
  if (type === "fontWeight" && isText(value)) return fontWeightByName.get(nameKey(value));
  if (type !== "color") return isNumber(value) ? dropFloatNoise(value) : undefined;
  const { r, g, b, a = 1 } = record(value) as Partial<ColorValue>;
  if (!isNumber(r) || !isNumber(g) || !isNumber(b) || !isNumber(a)) return undefined;
  const clamp = (number: number, max: number) => Math.min(max, Math.max(0, number));
  const to255 = (channel: number) => clamp(Math.round(channel <= 1 ? channel * 255 : channel), 255);
  return { r: to255(r), g: to255(g), b: to255(b), a: clamp(dropFloatNoise(a), 1) };
}

/**
 * Figma applies an opacity variable of 50 as 50%, while code needs 0.5.
 * Files that keep every opacity at 1 or below wrote them for code already, so those stay as they are.
 */
function opacityToFraction(tokens: DesignToken[]): DesignToken[] {
  const isPercent = tokens.some((token) => token.type === "opacity" && [token, ...(token.modes ?? [])].some(({ value }) => Number(value) > 1));
  const toFraction = <T extends ModeValue>(item: T): T => ({ ...item, value: Number((Number(item.value) / 100).toPrecision(12)) });
  return isPercent ? tokens.map((token) => token.type === "opacity" ? defined({ ...toFraction(token), modes: token.modes?.map(toFraction) }) : token) : tokens;
}

/** Tells whether a name is free in every output, so a style never makes an export fail. */
function nameRegistry(tokens: DesignToken[]) {
  const taken = new Set<string>();
  const parents = new Set<string>();
  const keysOf = (path: string[]) => [path.join("\0"), path.map(themeKey).join("\0\0")];
  const parentsOf = (path: string[]) => path.slice(1).flatMap((_, index) => keysOf(path.slice(0, index + 1)));
  const claimsOf = (token: NamedToken) => [...outputNames(token).tailwind.map((name) => `\0${name}`), ...keysOf(token.path)];
  const add = (token: NamedToken) => {
    for (const key of claimsOf(token)) taken.add(key);
    for (const key of parentsOf(token.path)) parents.add(key);
  };
  const isFree = (token: NamedToken) =>
    !claimsOf(token).some((key) => taken.has(key) || parents.has(key)) && !parentsOf(token.path).some((key) => taken.has(key));
  for (const token of tokens) add(token);
  return { add, isFree };
}

interface Mode { modeId: string; name: string }
type Warn = (name: string, reason: AliasWarningReason) => void;
const isAlias = (value: unknown): value is { id: string } => isRecord(value) && value.type === "VARIABLE_ALIAS" && isText(value.id);
const valuesOf = (variable: RecordValue) => record(variable.valuesByMode);

export function normalizeFigmaVariables(input: unknown, options: NormalizeOptions = {}): DesignToken[] {
  const root = record(record(input).meta ?? input);
  const variables = record(root.variables);
  const collectionOf = (variable: RecordValue) => record(record(root.variableCollections)[String(variable.variableCollectionId)]);
  const labelOf = (variable: RecordValue) => {
    const { name } = collectionOf(variable);
    return isText(name) ? name : undefined;
  };
  const allModesOf = (collection: RecordValue): Mode[] =>
    Array.isArray(collection.modes) ? collection.modes.filter((mode) => isRecord(mode) && isText(mode.modeId) && isText(mode.name)) : [];
  /** The mode that keeps the name when several modes of a collection become the same one in code, such as "Dark" and "dark". */
  const namedMode = ({ name }: Mode, collection: RecordValue) => {
    const same = allModesOf(collection).filter((other) => modeKey(other.name) === modeKey(name));
    return same.find(({ modeId }) => modeId === (options.modeId ?? collection.defaultModeId)) ?? same[0];
  };
  const modesOf = (variable: RecordValue): Mode[] => {
    const collection = collectionOf(variable);
    return allModesOf(collection).filter((mode) => namedMode(mode, collection) === mode);
  };
  /** The mode that decides a variable: the wanted one, the collection's default, or the first with a value. */
  const pickMode = (variable: RecordValue, wanted?: string): string | undefined => {
    const values = valuesOf(variable);
    const known = [wanted, collectionOf(variable).defaultModeId, ...modesOf(variable).map(({ modeId }) => modeId)];
    return known.filter(isText).find((modeId) => modeId in values) ?? Object.keys(values)[0];
  };
  /** The same while the named modes are on. The exported theme switches every collection with that mode name at once. */
  const pickNamedMode = (variable: RecordValue, on: readonly string[]) => {
    const keys = on.map(modeKey);
    return pickMode(variable, keys.length ? modesOf(variable).find(({ name }) => keys.includes(modeKey(name)))?.modeId : undefined);
  };

  function resolve(variable: RecordValue, modeId: string, on: readonly string[], warn: Warn, seen = new Set<string>()): unknown {
    const values = valuesOf(variable);
    const name = String(variable.name ?? modeId);
    if (!(modeId in values)) return void warn(`${name} (mode: ${modeId})`, "alias-mode-mismatch");
    const value = values[modeId];
    if (!isAlias(value)) return value;
    if (seen.has(value.id)) return void warn(name, "alias-cycle");
    const target = variables[value.id];
    if (!isRecord(target)) return void warn(name, "alias-target-missing");
    // Figma resolves an alias into another collection with that collection's own mode (its default unless set explicitly).
    const targetMode = target.variableCollectionId === variable.variableCollectionId ? modeId : pickNamedMode(target, on);
    return resolve(target, targetMode ?? modeId, on, warn, seen.add(value.id));
  }

  // Library variables are here only so aliases to them resolve; they belong to the library file's own export.
  const locals = Object.values(variables).filter(isRecord).filter((variable) => variable.remote !== true && variable.deletedButReferenced !== true && pathOf(variable.name).length);
  const classified = new Map<unknown, Classified>();
  for (const variable of locals) {
    const token = classify(variable, labelOf(variable));
    if (token) classified.set(variable, token);
  }
  /** Changes the path of variables that share a name with another one, counted by what tells them apart. */
  const renameShared = (scopeOf: (variable: RecordValue) => unknown, memberOf: (variable: RecordValue) => unknown, rename: (token: Classified, variable: RecordValue) => string[] | undefined) => {
    const members = new Map<string, Set<unknown>>();
    const shared = locals.flatMap((variable) => {
      const token = classified.get(variable);
      if (!token) return [];
      const key = `${scopeOf(variable)}\0${generateVariableName(token)}`;
      const group = members.get(key) ?? new Set();
      members.set(key, group.add(memberOf(variable)));
      return [{ variable, token, group }];
    });
    for (const { variable, token, group } of shared) if (group.size > 1) classified.set(variable, { ...token, path: rename(token, variable) ?? token.path });
  };
  const collectionId = (variable: RecordValue) => variable.variableCollectionId;
  // Adding or shortening the type can give variables of one collection the same name. Undo shortened names first, so the others keep theirs.
  renameShared(collectionId, (variable) => variable, ({ isShort, longPath }) => isShort ? longPath : undefined);
  renameShared(collectionId, (variable) => variable, ({ longPath }) => longPath);
  // Names used by several collections get their collection's name, so both can be exported.
  renameShared(() => "", collectionId, (token, variable) => {
    const label = labelOf(variable)?.replaceAll("/", " ");
    const typeLength = startsWithType(token) ? 1 : 0;
    return label ? [...token.path.slice(0, typeLength), label, ...token.path.slice(typeLength)] : undefined;
  });
  /** Undefined for library variables: a local token may share their name. */
  const aliasPath = (value: unknown) => isAlias(value) ? classified.get(variables[value.id])?.path.join("/") : undefined;

  function readVariable(variable: RecordValue): DesignToken[] {
    const name = String(variable.name);
    const collection = labelOf(variable);
    const token = classified.get(variable);
    if (!token) options.onUnsupported?.(name, variable.resolvedType === "FLOAT" ? "unclassified-float" : "unsupported-type", collection);
    const defaultMode = pickMode(variable, options.modeId);
    if (!token || !defaultMode) return [];
    const { type, path } = token;
    const values = valuesOf(variable);
    const warn: Warn = (label, reason) => options.onAliasWarning?.(label, reason, collection);

    const raw = resolve(variable, defaultMode, [], warn);
    const value = normalizeValue(raw, type);
    if (value === undefined) {
      if (raw !== undefined && isAlias(values[defaultMode])) warn(name, "alias-type-mismatch");
      else if (isText(raw)) options.onUnsupported?.(name, "unsupported-type", collection);
      return [];
    }
    const modes = modesOf(variable).filter(({ modeId }) => modeId !== defaultMode && modeId in values).flatMap((mode) => {
      const label = `${name} (mode: ${mode.name})`;
      const modeRaw = resolve(variable, mode.modeId, [mode.name], (_, reason) => warn(label, reason));
      const modeValue = normalizeValue(modeRaw, type);
      if (modeValue === undefined && modeRaw !== undefined) warn(label, "alias-type-mismatch");
      return modeValue === undefined ? [] : [defined({ name: mode.name, value: modeValue, alias: aliasPath(values[mode.modeId]) })];
    });
    return [defined({
      name, path, type, value,
      alias: aliasPath(values[defaultMode]),
      collection,
      mode: modesOf(variable).find(({ modeId }) => modeId === defaultMode)?.name,
      modes: modes.length ? modes : undefined,
      description: isText(variable.description) && variable.description ? variable.description : undefined
    })];
  }

  const styleReader = (on: readonly string[] = []): ReadField => (binding, type, raw) => {
    const target = variables[String(record(binding).id)];
    const modeId = isRecord(target) ? pickNamedMode(target, on) : undefined;
    const bound = isRecord(target) && modeId ? normalizeValue(resolve(target, modeId, on, () => undefined), type) : undefined;
    return bound ?? normalizeValue(raw, type);
  };

  /** Values of a style in every mode its variables can switch to. */
  function styleModes(style: FigmaStyle, type: TokenType, value: TokenValue): Pick<DesignToken, "mode" | "modes" | "combinations"> {
    const groups = new Map<unknown, ModeGroup>();
    const seen = new Set<unknown>();
    const visit = (item: unknown): void => {
      const target = isAlias(item) ? variables[item.id] : undefined;
      if (typeof item !== "object" || item === null || seen.has(target)) return;
      if (!isRecord(target)) {
        if (!isAlias(item)) for (const child of Object.values(item)) visit(child);
        return;
      }
      seen.add(target);
      const values = valuesOf(target);
      const modes = modesOf(target).filter(({ modeId }) => modeId in values);
      const defaultMode = pickMode(target);
      const defaultName = (modes.find(({ modeId }) => modeId === defaultMode) ?? modes[0])?.name;
      if (modes.length > 1) groups.set(collectionOf(target), { defaultName, names: modes.map(({ name }) => name) });
      visit(values);
    };
    visit([style.boundVariables, style.effects, style.paints]);
    const switched = switchedModes([...groups.values()], (on) => {
      const modeValue = readStyleValue(style, styleReader(on));
      return isTokenValue(type, modeValue) ? { value: modeValue } : undefined;
    });
    const isChanged = [...(switched.modes ?? []), ...(switched.combinations ?? [])].some((mode) => JSON.stringify(mode.value) !== JSON.stringify(value));
    return isChanged ? switched : {};
  }

  /** Color, text, and effect styles as tokens. Variables keep their names; a style with the same name gets another one. */
  function readStyles(styles: FigmaStyle[], tokens: DesignToken[]): DesignToken[] {
    const { add, isFree } = nameRegistry(tokens);
    const exported = new Set(tokens.map(({ path }) => path.join("/")));
    // Longer names first: "Blue/100" keeps its name and "Blue" becomes "blue/default".
    const ordered = styles.map((style) => ({ style, path: stylePath(style) })).sort((a, b) => b.path.length - a.path.length || compareText(a.style.name, b.style.name));
    return ordered.flatMap(({ style, path: ownPath }) => {
      const { name, description } = style;
      const { type, collection } = styleKinds[style.type];
      const value = ownPath.length > 1 ? readStyleValue(style, styleReader()) : undefined;
      const other = [type, "style", ...ownPath.slice(1)];
      const path = [ownPath, [...ownPath, "default"], other, [...other, "default"]].find((candidate) => isFree({ type, path: candidate }));
      if (!isTokenValue(type, value) || !path) {
        options.onUnsupported?.(name, isTokenValue(type, value) ? "duplicate-style" : "unsupported-style", collection);
        return [];
      }
      add({ type, path });
      const alias = aliasPath(colorBinding(style));
      const reference = alias !== undefined && exported.has(alias) ? { alias } : styleModes(style, type, value);
      return [defined({ name, path, type, value, collection, ...reference, description: description || undefined })];
    });
  }

  /** Keeps the first of the variables that get the same name in code, so one of them does not stop the whole export. */
  function readVariables(): DesignToken[] {
    const byName = new Map<string, DesignToken>();
    const sharedPaths = new Set<string>();
    const tokens = locals.flatMap(readVariable).filter((token) => {
      const { css, tailwind } = outputNames(token);
      const names = [...css.map((name) => `css ${name}`), ...tailwind.map((name) => `tailwind ${name}`)];
      const other = names.map((name) => byName.get(name)).find(Boolean);
      if (!other) {
        for (const name of names) byName.set(name, token);
        return true;
      }
      if (other.path.join("/") === token.path.join("/")) sharedPaths.add(token.path.join("/"));
      options.onUnsupported?.(`${token.name} (same as ${other.name})`, "duplicate-name", token.collection);
      return false;
    });
    // An alias to such a path can mean either variable, so it is written as its value.
    const withoutShared = <T extends ModeValue>(item: T): T => item.alias !== undefined && sharedPaths.has(item.alias) ? defined({ ...item, alias: undefined }) : item;
    return sharedPaths.size ? tokens.map((token) => defined({ ...withoutShared(token), modes: token.modes?.map(withoutShared) })) : tokens;
  }

  for (const collection of new Set(locals.map(collectionOf))) {
    for (const mode of allModesOf(collection)) {
      const kept = namedMode(mode, collection);
      if (kept !== mode) options.onUnsupported?.(`${mode.name} (same as ${kept.name})`, "duplicate-mode", isText(collection.name) ? collection.name : undefined);
    }
  }
  const tokens = opacityToFraction(readVariables());
  return sortTokens(Array.isArray(root.styles) ? [...tokens, ...readStyles(root.styles, tokens)] : tokens);
}

/** Tokens read from variables only, with the style tokens of an earlier export, which the REST API does not give. */
export function keepStyles(previous: DesignToken[], current: DesignToken[]): DesignToken[] {
  const collections: Array<string | undefined> = Object.values(styleKinds).map(({ collection }) => collection);
  const taken = new Set(current.flatMap((token) => outputNames(token).tailwind));
  const isFree = (token: NamedToken) => !outputNames(token).tailwind.some((name) => taken.has(name));
  // A variable added since then can have the name of a style. The style is renamed the way a new Plugin export would.
  const styles = previous.filter(({ collection }) => collections.includes(collection)).map((token) => {
    const other = [token.type, "style", ...token.path.slice(startsWithType(token) ? 1 : 0)];
    const path = [token.path, other, [...other, "default"]].find((candidate) => isFree({ type: token.type, path: candidate })) ?? token.path;
    for (const name of outputNames({ type: token.type, path }).tailwind) taken.add(name);
    return path === token.path ? token : { ...token, path };
  });
  return sortTokens([...current, ...styles]);
}
