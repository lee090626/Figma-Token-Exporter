export interface ColorValue {
  r: number;
  g: number;
  b: number;
  a: number;
}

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
export interface ShadowLayer {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: ColorValue;
  inset?: true;
}

/** The parts of a Figma style object that exports read. */
export interface FigmaStyle {
  type: "TEXT" | "EFFECT" | "PAINT";
  name: string;
  description?: string;
  fontName?: unknown;
  fontSize?: unknown;
  lineHeight?: unknown;
  letterSpacing?: unknown;
  textCase?: unknown;
  boundVariables?: unknown;
  effects?: readonly unknown[];
  paints?: readonly unknown[];
}

type FieldType = "color" | "fontFamily" | "fontWeight" | "size" | "opacity";
/** Value of a field: the bound variable's when there is one, otherwise the raw value from the style. */
export type ReadField = (binding: unknown, type: FieldType, raw: unknown) => unknown;

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const record = (value: unknown): RecordValue => isRecord(value) ? value : {};
const round = (value: number) => Number(value.toFixed(4));
const isVisible = (item: unknown): item is RecordValue => isRecord(item) && item.visible !== false;

const textTransforms: Record<string, TypographyValue["textTransform"]> = { UPPER: "uppercase", LOWER: "lowercase", TITLE: "capitalize" };
const italic = /italic|oblique/i;

export const styleTokenTypes = { TEXT: "typography", EFFECT: "shadow", PAINT: "color" } as const;
export const styleCollections = { TEXT: "Text styles", EFFECT: "Effect styles", PAINT: "Color styles" } as const;

export const isTypographyValue = (value: unknown): value is TypographyValue =>
  isRecord(value) && typeof value.fontFamily === "string" && isNumber(value.fontSize) && isNumber(value.fontWeight) &&
  typeof value.lineHeight === "string" && /^(normal|-?[\d.]+(px)?)$/.test(value.lineHeight) &&
  typeof value.letterSpacing === "string" && /^-?[\d.]+(px|em)?$/.test(value.letterSpacing) &&
  (value.fontStyle === undefined || value.fontStyle === "italic") &&
  (value.textTransform === undefined || Object.values(textTransforms).includes(value.textTransform as TypographyValue["textTransform"]));

export const isShadowValue = (value: unknown, isColor: (color: unknown) => boolean): value is ShadowLayer[] =>
  Array.isArray(value) && value.length > 0 && value.every((layer) =>
    isRecord(layer) && [layer.x, layer.y, layer.blur, layer.spread].every(isNumber) && isColor(layer.color) && (layer.inset === undefined || layer.inset === true));

function weightOf(style: string, fontName: RecordValue, read: ReadField): number {
  const name = style.replace(italic, "").trim() || "Regular";
  const byName = read(undefined, "fontWeight", name);
  if (isNumber(byName)) return byName;
  const axis = record(fontName.variationSettings).wght;
  if (isNumber(axis)) return axis;
  // The weight can be anywhere: "Condensed Semi Bold", "Bold SemiCondensed". Two-word weights go first, so "Semi Bold" is not read as "Bold".
  const parts = name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s-]+/);
  for (const length of [2, 1]) {
    for (let index = 0; index + length <= parts.length; index++) {
      const weight = read(undefined, "fontWeight", parts.slice(index, index + length).join(" "));
      if (isNumber(weight)) return weight;
    }
  }
  return 400;
}

function readTypography(style: FigmaStyle, read: ReadField): TypographyValue | undefined {
  const bound = record(style.boundVariables);
  const fontName = record(style.fontName);
  const fontStyle = typeof fontName.style === "string" ? fontName.style : "";
  const fontFamily = read(bound.fontFamily, "fontFamily", fontName.family);
  const fontSize = read(bound.fontSize, "size", style.fontSize);
  const fontWeight = read(bound.fontWeight ?? bound.fontStyle, "fontWeight", weightOf(fontStyle, fontName, read));
  if (typeof fontFamily !== "string" || !isNumber(fontSize) || !isNumber(fontWeight)) return undefined;

  const { unit: lineUnit, value: lineValue } = record(style.lineHeight);
  const boundLine = bound.lineHeight === undefined ? undefined : read(bound.lineHeight, "size", undefined);
  let lineHeight = "normal";
  if (isNumber(boundLine)) lineHeight = Math.abs(boundLine) < 4 ? String(boundLine) : `${boundLine}px`;
  else if (isNumber(lineValue)) lineHeight = lineUnit === "PERCENT" ? String(round(lineValue / 100)) : `${round(lineValue)}px`;

  const { unit: spacingUnit, value: spacingValue } = record(style.letterSpacing);
  const boundSpacing = bound.letterSpacing === undefined ? undefined : read(bound.letterSpacing, "size", undefined);
  let letterSpacing = "0";
  if (isNumber(boundSpacing)) letterSpacing = boundSpacing ? `${boundSpacing}px` : "0";
  else if (isNumber(spacingValue) && round(spacingValue)) letterSpacing = spacingUnit === "PERCENT" ? `${round(spacingValue / 100)}em` : `${round(spacingValue)}px`;

  const textTransform = typeof style.textCase === "string" && Object.hasOwn(textTransforms, style.textCase) ? textTransforms[style.textCase] : undefined;
  return {
    fontFamily, fontSize, fontWeight, lineHeight, letterSpacing,
    ...(italic.test(fontStyle) ? { fontStyle: "italic" as const } : {}),
    ...(textTransform ? { textTransform } : {})
  };
}

function readShadows(style: FigmaStyle, read: ReadField): ShadowLayer[] | undefined {
  const layers: ShadowLayer[] = [];
  for (const effect of style.effects ?? []) {
    if (!isVisible(effect) || (effect.type !== "DROP_SHADOW" && effect.type !== "INNER_SHADOW")) continue;
    const bound = record(effect.boundVariables);
    const offset = record(effect.offset);
    const color = read(bound.color, "color", effect.color) as ColorValue | undefined;
    const [x, y, blur, spread] = [
      read(bound.offsetX, "size", offset.x), read(bound.offsetY, "size", offset.y),
      read(bound.radius, "size", effect.radius), read(bound.spread, "size", effect.spread ?? 0)
    ];
    if (!color || !isNumber(x) || !isNumber(y) || !isNumber(blur) || !isNumber(spread)) return undefined;
    layers.push({ x, y, blur, spread, color, ...(effect.type === "INNER_SHADOW" ? { inset: true as const } : {}) });
  }
  return layers.length ? layers : undefined;
}

const solidPaint = (style: FigmaStyle): RecordValue | undefined => {
  const paints = (style.paints ?? []).filter(isVisible);
  return paints.length === 1 && paints[0].type === "SOLID" ? paints[0] : undefined;
};

function readColor(style: FigmaStyle, read: ReadField): ColorValue | undefined {
  const paint = solidPaint(style);
  if (!paint) return undefined;
  const color = read(record(paint.boundVariables).color, "color", paint.color) as ColorValue | undefined;
  const opacity = read(undefined, "opacity", paint.opacity ?? 1);
  return color && isNumber(opacity) ? { ...color, a: round(color.a * opacity) } : undefined;
}

/** Undefined when the style has no CSS counterpart here: gradients, images, blurs, and mixed paints. */
export function readStyleValue(style: FigmaStyle, read: ReadField): TypographyValue | ShadowLayer[] | ColorValue | undefined {
  if (style.type === "TEXT") return readTypography(style, read);
  return style.type === "EFFECT" ? readShadows(style, read) : readColor(style, read);
}

/** The variable that alone decides a color style, so the style can refer to it. */
export function colorBinding(style: FigmaStyle): unknown {
  const paint = style.type === "PAINT" ? solidPaint(style) : undefined;
  return paint && (paint.opacity ?? 1) === 1 ? record(paint.boundVariables).color : undefined;
}

const typeWord = { TEXT: /^typography(?=$|[-_\s])[-_\s]*/i, EFFECT: /^shadows?(?=$|[-_\s])[-_\s]*/i, PAINT: /^colou?rs?(?=$|[-_\s])[-_\s]*/i };

/** "Shadow/Card", "shadow-card", and "Card" all become shadow/card. */
export function stylePath({ type, name }: FigmaStyle): string[] {
  const parts = name.split("/").map((part) => part.trim()).filter(Boolean);
  const [first = "", ...rest] = parts;
  const short = [first.replace(typeWord[type], ""), ...rest].filter(Boolean);
  return [styleTokenTypes[type], ...(short.length ? short : parts)];
}

const typographyProperties = { fontFamily: "font-family", fontSize: "font-size", fontWeight: "font-weight", lineHeight: "line-height", letterSpacing: "letter-spacing", fontStyle: "font-style", textTransform: "text-transform" } as const;

/** CSS property → value, in a fixed order. */
export const typographyEntries = (value: TypographyValue, fontFamily: string) =>
  (Object.keys(typographyProperties) as Array<keyof typeof typographyProperties>)
    .filter((key) => value[key] !== undefined)
    .map((key) => ({ key, property: typographyProperties[key], value: key === "fontFamily" ? fontFamily : key === "fontSize" ? `${value.fontSize}px` : value[key] as string | number }));
