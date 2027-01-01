import {
  aliasFinder, compareText, defined, generateVariableName, isRecord, kebabKey, modeKey, nestedPaths, outputNames, themePaths, unitOf,
  type ColorValue, type DesignToken, type ModeValue, type RecordValue, type ShadowLayer, type TokenType, type TokenValue, type TypographyValue
} from "./tokens.js";

/** Unit for sizes, spacing, and text. Borders and shadows are always px, so they stay thin when users enlarge text. */
export type LengthUnit = "px" | "rem";
/** "legacy" writes colors as hex strings. "2025.10" follows the first stable version of the DTCG format. */
export type DtcgFormat = "legacy" | "2025.10";
export interface UnitOptions {
  /** "rem" writes 16px as 1rem. Defaults to "px". */
  unit?: LengthUnit;
}
export interface DtcgOptions extends UnitOptions {
  /** Defaults to "2025.10". */
  dtcg?: DtcgFormat;
}
export interface CssOptions extends UnitOptions {
  /** Selector or "@media" query for each mode's block; "{mode}" becomes the mode key. */
  modeSelector?: string;
}

// Values

const hex = (value: number) => Math.min(255, Math.max(0, Math.round(value))).toString(16).padStart(2, "0");
const hexColor = ({ r, g, b, a }: ColorValue) => `#${[r, g, b, ...(a < 1 ? [a * 255] : [])].map(hex).join("")}`;
const families = (value: string) => value.split(",").map((name) => name.trim().replace(/^(["'])(.*)\1$/, "$2")).filter(Boolean);
// "#{" would start an interpolation in SCSS strings; CSS reads "\#" as "#".
const cssFamilies = (value: string) => families(value).map((name) => /^-?[A-Za-z][\w-]*$/.test(name)
  ? name
  : `"${name.replace(/\s+/g, " ").replace(/["\\]/g, "\\$&").replaceAll("#{", "\\#{")}"`).join(", ");

const dimension = (px: number, unit: LengthUnit) => ({ value: unit === "rem" ? Number((px / 16).toFixed(5)) : px, unit });
const cssLength = (px: number, unit: LengthUnit) => `${dimension(px, unit).value}${unit}`;
/** Lengths of a type other than text styles and shadows. */
const typeUnit = (type: TokenType, unit: LengthUnit) => type === "borderWidth" ? "px" : unit;

/** A text style as CSS-in-JS, so the object can be spread into a style. */
function cssTypography({ fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, fontStyle, textTransform }: TypographyValue, unit: LengthUnit) {
  const convert = (value: string) => value.endsWith("px") ? cssLength(Number.parseFloat(value), unit) : value;
  return defined({ fontFamily: cssFamilies(fontFamily), fontSize: cssLength(fontSize, unit), fontWeight, lineHeight: convert(lineHeight), letterSpacing: convert(letterSpacing), fontStyle, textTransform });
}

function cssValue(type: TokenType, value: TokenValue, unit: LengthUnit): string {
  if (type === "color") return hexColor(value as ColorValue);
  if (type === "fontFamily") return cssFamilies(value as string);
  if (type === "shadow") return (value as ShadowLayer[]).map(({ x, y, blur, spread, color, inset }) => `${inset ? "inset " : ""}${x}px ${y}px ${blur}px ${spread}px ${hexColor(color)}`).join(", ");
  if (type === "typography") {
    // The "font" property holds everything except letter spacing and case.
    const { fontFamily, fontSize, fontWeight, lineHeight, fontStyle } = cssTypography(value as TypographyValue, unit);
    return `${fontStyle ? `${fontStyle} ` : ""}${fontWeight} ${fontSize}/${lineHeight} ${fontFamily}`;
  }
  return unitOf({ type, value }) === "dimension" ? cssLength(value as number, typeUnit(type, unit)) : String(value);
}

/** Like CSS, but numbers without a unit stay numbers and text styles are objects. */
function themeValue(type: TokenType, value: TokenValue, unit: LengthUnit) {
  if (type === "typography") return cssTypography(value as TypographyValue, unit);
  return typeof value === "number" && unitOf({ type, value }) !== "dimension" ? value : cssValue(type, value, unit);
}

/** Sass would read the "/" of a font shorthand as a division, so typography is a map. */
function scssValue(type: TokenType, value: TokenValue, unit: LengthUnit): string {
  if (type !== "typography") return cssValue(type, value, unit);
  const entries = Object.entries(cssTypography(value as TypographyValue, unit));
  return `(${entries.map(([key, item]) => `"${kebabKey(key)}": ${key === "fontFamily" ? `(${item})` : item}`).join(", ")})`;
}

function dtcgValue(type: TokenType, value: TokenValue, unit: LengthUnit, format: DtcgFormat): unknown {
  const single = <T>(items: T[]) => items.length === 1 ? items[0] : items;
  if (type === "color") {
    if (format === "legacy") return hexColor(value as ColorValue);
    const { r, g, b, a } = value as ColorValue;
    return defined({ colorSpace: "srgb", components: [r, g, b].map((item) => Number((Math.round(item) / 255).toFixed(5))), alpha: a < 1 ? a : undefined, hex: hexColor({ r, g, b, a: 1 }) });
  }
  if (type === "fontFamily") return single(families(value as string));
  if (type === "shadow") return single((value as ShadowLayer[]).map(({ x, y, blur, spread, color, inset }) =>
    defined({ color: dtcgValue("color", color, unit, format), offsetX: dimension(x, "px"), offsetY: dimension(y, "px"), blur: dimension(blur, "px"), spread: dimension(spread, "px"), inset })));
  if (type !== "typography") return unitOf({ type, value }) === "dimension" ? dimension(value as number, typeUnit(type, unit)) : value;

  const { fontFamily, fontSize, fontWeight, lineHeight, letterSpacing } = value as TypographyValue;
  const [line, spacing] = [lineHeight, letterSpacing].map(Number.parseFloat);
  const round = (item: number) => Number(item.toFixed(4));
  return {
    fontFamily: dtcgValue("fontFamily", fontFamily, unit, format),
    fontSize: dimension(fontSize, unit),
    fontWeight,
    letterSpacing: dimension(letterSpacing.endsWith("em") ? round(spacing * fontSize) : spacing, unit),
    // DTCG wants a multiple of the font size and has no "normal"; browsers use about 1.2 for it.
    lineHeight: Number.isNaN(line) ? 1.2 : lineHeight.endsWith("px") ? round(line / fontSize) : line
  };
}

// Modes

interface ModeBlock {
  /** Modes that are on together. */
  keys: string[];
  values: Map<DesignToken, ModeValue>;
}

/**
 * Values for each mode, default modes included, then for each combination, fewer modes first, so more specific values win.
 * A token that leads to a switched token through aliases switches with it, so it is listed too.
 */
function modeBlocks(tokens: DesignToken[]): ModeBlock[] {
  const blocksOf = (entries: Array<{ names: string[]; token: DesignToken; entry: ModeValue }>) => {
    const blocks = new Map<string, ModeBlock>();
    for (const { names, token, entry: { value, alias } } of entries) {
      const keys = names.map(modeKey).sort(compareText);
      const block = blocks.get(keys.join(" ")) ?? { keys, values: new Map() };
      if (names.length === 1 && block.values.has(token)) throw new Error(`Duplicate mode name: ${names[0]} (${token.name})`);
      block.values.set(token, { value, alias });
      blocks.set(keys.join(" "), block);
    }
    return [...blocks.values()];
  };
  const switched = blocksOf(tokens.flatMap((token) => token.modes?.length
    ? [...(token.mode === undefined ? [] : [{ ...token, name: token.mode }]), ...token.modes].map((entry) => ({ names: [entry.name], token, entry }))
    : []));
  const combined = blocksOf(tokens.flatMap((token) => (token.combinations ?? []).map((entry) => ({ names: entry.names, token, entry }))));

  const findAlias = switched.length ? aliasFinder(tokens) : () => undefined;
  const follow = (token: DesignToken, values: ModeBlock["values"]): ModeValue | undefined => {
    const seen = new Set<DesignToken>();
    let current: DesignToken | undefined = token;
    while (current && !seen.has(current)) {
      const found = values.get(current);
      if (found) return current === token ? found : { value: found.value, alias: token.alias };
      seen.add(current);
      // A token with its own modes follows only when they all point to the same target; otherwise the value depends on both themes.
      const { alias, modes = [] }: DesignToken = current;
      current = modes.every((mode) => mode.alias === alias) ? findAlias(current, alias) : undefined;
    }
    return undefined;
  };
  return [
    ...switched.map(({ keys, values }) => ({ keys, values: new Map(tokens.flatMap((token): Array<[DesignToken, ModeValue]> => {
      const value = follow(token, values);
      return value ? [[token, value]] : [];
    })) })),
    ...combined.sort((a, b) => a.keys.length - b.keys.length)
  ];
}

// Files

/** The name of each token. Throws when two tokens would get the same one. */
function uniqueNames(tokens: DesignToken[], nameOf: (token: DesignToken) => string): (token: DesignToken) => string {
  const byName = new Map<string, DesignToken>();
  const names = new Map<DesignToken, string>();
  for (const token of tokens) {
    const name = nameOf(token);
    const other = byName.get(name);
    if (other) throw new Error(`Duplicate variable name ${name}: ${other.name}, ${token.name}`);
    byName.set(name, token);
    names.set(token, name);
  }
  return (token) => names.get(token) ?? nameOf(token);
}

const defaultModeSelector = '[data-theme~="{mode}"]';

/** Where the values of some modes apply. */
function wrapInModes(keys: string[], template: string, block: (selector: string) => string): string {
  const media: string[] = [];
  const selectors: string[] = [];
  for (const key of keys) {
    // Systems only report light and dark, so other modes, such as "compact", still need an attribute.
    const scheme = template.includes("prefers-color-scheme") ? /^(light|dark)(-mode|-theme)?$/.exec(key)?.[1] : key;
    if (template.trim().startsWith("@media") && scheme) media.push(template.trim().replaceAll("{mode}", () => scheme));
    else {
      const selector = template.trim().startsWith("@media") ? defaultModeSelector : template;
      // A bare identifier cannot start with a digit; inside quotes it can.
      selectors.push(selector.replaceAll("{mode}", () => /["']/.test(selector) ? key : key.replace(/^[0-9]/, "\\3$& ")));
    }
  }
  // Selectors such as "[data-theme]" can follow each other; :is() joins any others, such as "html.dark".
  const canFollow = selectors.every((selector) => /^(\[[^\]]+\]|[.:][^\s,>+~]+)$/.test(selector.trim()));
  const selector = selectors.length < 2 ? selectors[0] ?? ":root" : selectors.map((item) => canFollow ? item.trim() : `:is(${item.trim()})`).join("");
  return media.reduceRight((inner, query) => `${query} {\n${inner.replace(/^(?=.)/gm, "  ")}}\n`, block(selector));
}

function renderCss(tokens: DesignToken[], root: string, nameOf: (token: DesignToken) => string, { modeSelector = defaultModeSelector, unit = "px" }: CssOptions) {
  if (!modeSelector.includes("{mode}")) throw new Error(`Mode selector must contain {mode}: ${modeSelector}`);
  const name = uniqueNames(tokens, nameOf);
  const findAlias = aliasFinder(tokens);
  const lines = (token: DesignToken, { value, alias }: ModeValue): string[] => {
    const target = findAlias(token, alias);
    const line = `  ${name(token)}: ${target ? `var(${name(target)})` : cssValue(token.type, value, unit)};`;
    if (token.type !== "typography") return [line];
    const { letterSpacing, textTransform } = cssTypography(value as TypographyValue, unit);
    return [line, `  ${name(token)}-letter-spacing: ${letterSpacing};`, ...(textTransform ? [`  ${name(token)}-text-transform: ${textTransform};`] : [])];
  };
  const block = (selector: string, values: Iterable<[DesignToken, ModeValue]>) => `${selector} {\n${[...values].flatMap(([token, value]) => lines(token, value)).join("\n")}\n}\n`;
  // var() is computed where it is declared, so tokens that only point to a switched token must be declared again for each mode.
  // Without this, a nested element with its own mode would inherit the outer mode's value.
  return [
    block(root, tokens.map((token) => [token, token])),
    ...modeBlocks(tokens).map(({ keys, values }) => wrapInModes(keys, modeSelector, (selector) => block(selector, values)))
  ].join("\n");
}

export const renderCssVariables = (tokens: DesignToken[], options: CssOptions = {}) => renderCss(tokens, ":root", (token) => outputNames(token).css[0], options);

export function renderTailwindTheme(tokens: DesignToken[], options: CssOptions = {}): string {
  // Tailwind copies shadow values into the utility, which would freeze the default mode there. Pointing it to a second variable keeps it switchable.
  const isSwitchedShadow = (token: DesignToken) => token.type === "shadow" && Boolean(token.modes?.length);
  const shadows = tokens.filter(isSwitchedShadow).map((token) => outputNames(token).tailwind).map(([name, value]) => `  ${name}: var(${value});`);
  const utilities = tokens.filter(({ type }) => type === "typography").map((token) => {
    const name = generateVariableName(token);
    const { textTransform } = token.value as TypographyValue;
    const lines = [`font: var(--${name});`, `letter-spacing: var(--${name}-letter-spacing);`, ...(textTransform ? [`text-transform: var(--${name}-text-transform);`] : [])];
    // Tailwind fails the whole build on utility names with other letters, such as Korean. A plain class works, without variants like "md:".
    return /^[a-z0-9-]+$/.test(name)
      ? `@utility ${name} {\n  ${lines.join("\n  ")}\n}\n`
      : `@layer utilities {\n  .${name} {\n    ${lines.join("\n    ")}\n  }\n}\n`;
  });
  return [
    renderCss(tokens, "@theme", (token) => outputNames(token).tailwind[isSwitchedShadow(token) ? 1 : 0], options),
    ...(shadows.length ? [`@theme {\n${shadows.join("\n")}\n}\n`] : []),
    ...utilities
  ].join("\n");
}

export function renderScssVariables(tokens: DesignToken[], { unit = "px" }: UnitOptions = {}): string {
  const name = uniqueNames(tokens, generateVariableName);
  const lines = tokens.map((token) => `$${name(token)}: ${scssValue(token.type, token.value, unit)};`);
  if (tokens.some(({ type }) => type === "typography")) {
    lines.push("", "@mixin typography($style) {", "  @each $property, $value in $style {", "    #{$property}: $value;", "  }", "}");
  }
  const blocks = modeBlocks(tokens).flatMap(({ keys, values }) => [`  "${keys.join(" ")}": (`, ...[...values].map(([token, entry]) => {
    const value = scssValue(token.type, entry.value, unit);
    // A comma would end the map entry, so font lists need parentheses.
    return `    "${name(token)}": ${value.includes(",") ? `(${value})` : value},`;
  }), "  ),"]);
  if (blocks.length) lines.push("", "$token-modes: (", ...blocks, ");");
  return `${lines.join("\n")}\n`;
}

/** Objects without a prototype, so a token can be named "__proto__". */
const createRecord = (): RecordValue => Object.create(null);

function nest(entries: Array<[path: string[], value: unknown]>, format: string): RecordValue {
  const root = createRecord();
  const leaves = new Set<unknown>();
  for (const [path, value] of entries) {
    const fail = () => { throw new Error(`Duplicate ${format} path: ${path.join(".")}`); };
    const key = path[path.length - 1];
    let parent = root;
    for (const part of path.slice(0, -1)) {
      parent[part] ??= createRecord();
      const next = parent[part];
      if (!isRecord(next) || leaves.has(next)) return fail();
      parent = next;
    }
    if (Object.hasOwn(parent, key)) return fail();
    parent[key] = value;
    leaves.add(value);
  }
  return root;
}

export function renderTheme(tokens: DesignToken[], exportName = "theme", { unit = "px" }: UnitOptions = {}): string {
  if (!/^[A-Za-z_$][\w$]*$/.test(exportName)) throw new Error(`Invalid TypeScript export name: ${exportName}`);
  const paths = themePaths(tokens);
  const nestValues = (values: Array<[DesignToken, ModeValue]>) => nest(values.map(([token, { value }]) => [paths.get(token) ?? token.path, themeValue(token.type, value, unit)]), "theme");
  const constant = (name: string, value: RecordValue) => `export const ${name} = ${JSON.stringify(value, null, 2)} as const;\n`;
  const theme = constant(exportName, nestValues(tokens.map((token) => [token, token])));
  const modes = createRecord();
  for (const { keys, values } of modeBlocks(tokens)) modes[keys.join(" ")] = nestValues([...values]);
  return Object.keys(modes).length ? `${theme}\n${constant(`${exportName}Modes`, modes)}` : theme;
}

export function renderDtcgJson(tokens: DesignToken[], { unit = "px", dtcg = "2025.10" }: DtcgOptions = {}): string {
  const findAlias = aliasFinder(tokens);
  /** The standard forbids "." and "{}" in names, and "$" in front of them. */
  const standardPart = (part: string) => part.replace(/[.{}]/g, "_").replace(/^\$+/, "") || "token";
  const paths = nestedPaths(tokens, ({ path }) => dtcg === "legacy" ? path : path.map(standardPart),
    // "1.5" and "1_5" would both be "1_5", so the name that had to change is spelled out: "1-dot-5".
    ({ path }) => dtcg === "legacy" ? path : path.map((part) => standardPart(part) === part ? part : kebabKey(part) || "token"));
  const pathOf = (token: DesignToken) => paths.get(token) ?? token.path;
  const types: Record<string, string> = { opacity: "number", ratio: "number" };
  return `${JSON.stringify(nest(tokens.map((token) => {
    const render = ({ value, alias }: ModeValue) => {
      const target = findAlias(token, alias);
      // References join names with "." inside "{}", so names holding those characters cannot be referenced.
      const canRefer = target && pathOf(target).every((part) => !/^\$|[.{}]/.test(part));
      return canRefer ? `{${pathOf(target).join(".")}}` : dtcgValue(token.type, value, unit, dtcg);
    };
    const { mode, modes, combinations = [], description } = token;
    const extension = modes?.length ? defined({
      mode,
      modes: modes.reduce((all, item) => { all[item.name] = render(item); return all; }, createRecord()),
      combinations: combinations.length ? combinations.map((item) => ({ modes: item.names, value: render(item) })) : undefined
    }) : undefined;
    return [pathOf(token), defined({
      $type: types[unitOf(token)] ?? unitOf(token),
      $value: render(token),
      $description: dtcg === "legacy" ? undefined : description || undefined,
      $extensions: extension && { "figma-token": extension }
    })];
  }), "DTCG"), null, 2)}\n`;
}
