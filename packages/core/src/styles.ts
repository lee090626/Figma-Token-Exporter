import { isNumber, isRecord, isText, record, type ColorValue, type RecordValue, type ShadowLayer, type TokenType, type TokenValue, type TypographyValue } from "./tokens.js";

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

/** Value of a field: the bound variable's when there is one, otherwise the raw value from the style. */
export type ReadField = (binding: unknown, type: TokenType, raw?: unknown) => TokenValue | undefined;

/** What each kind of style becomes. word is the part of a name that only repeats the type: "Shadow/Card" and "shadow-card". */
export const styleKinds = {
  TEXT: { type: "typography", collection: "Text styles", word: /^typography(?=$|[-_\s])[-_\s]*/i },
  EFFECT: { type: "shadow", collection: "Effect styles", word: /^shadows?(?=$|[-_\s])[-_\s]*/i },
  PAINT: { type: "color", collection: "Color styles", word: /^colou?rs?(?=$|[-_\s])[-_\s]*/i }
} as const;

const round = (value: number) => Number(value.toFixed(4));
const isVisible = (item: unknown): item is RecordValue => isRecord(item) && item.visible !== false;
const italic = /italic|oblique/i;
const textTransforms = new Map<unknown, TypographyValue["textTransform"]>([["UPPER", "uppercase"], ["LOWER", "lowercase"], ["TITLE", "capitalize"]]);

/** "Shadow/Card", "shadow-card", and "Card" all become shadow/card. */
export function stylePath({ type, name }: FigmaStyle): string[] {
  const parts = name.split("/").map((part) => part.trim()).filter(Boolean);
  const short = parts.map((part, index) => index ? part : part.replace(styleKinds[type].word, "")).filter(Boolean);
  return [styleKinds[type].type, ...(short.length ? short : parts)];
}

function weightOf(style: string, variationSettings: unknown, read: ReadField): number {
  const name = style.replace(italic, "").trim() || "Regular";
  // The weight can be anywhere: "Condensed Semi Bold", "Bold SemiCondensed". Two-word weights go first, so "Semi Bold" is not read as "Bold".
  const parts = name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[\s-]+/);
  const pairs = parts.slice(1).map((part, index) => `${parts[index]} ${part}`);
  const weights = [read(undefined, "fontWeight", name), record(variationSettings).wght, ...[...pairs, ...parts].map((part) => read(undefined, "fontWeight", part))];
  return weights.find(isNumber) ?? 400;
}

function readTypography(style: FigmaStyle, read: ReadField): TypographyValue | undefined {
  const bound = record(style.boundVariables);
  const font = record(style.fontName);
  const fontStyle = isText(font.style) ? font.style : "";
  const fontFamily = read(bound.fontFamily, "fontFamily", font.family);
  const fontSize = read(bound.fontSize, "size", style.fontSize);
  const fontWeight = read(bound.fontWeight ?? bound.fontStyle, "fontWeight", weightOf(fontStyle, font.variationSettings, read));
  if (!isText(fontFamily) || !isNumber(fontSize) || !isNumber(fontWeight)) return undefined;

  /** A length as a CSS value. Undefined when the style has none, such as an automatic line height. */
  const cssLength = (field: "lineHeight" | "letterSpacing", percentUnit: string) => {
    const boundValue = read(bound[field], "size");
    if (isNumber(boundValue)) return field === "lineHeight" && Math.abs(boundValue) < 4 ? String(boundValue) : `${boundValue}px`;
    const { unit, value } = record(style[field]);
    if (!isNumber(value)) return undefined;
    return unit === "PERCENT" ? `${round(value / 100)}${percentUnit}` : `${round(value)}px`;
  };
  const letterSpacing = cssLength("letterSpacing", "em") ?? "0";
  const textTransform = textTransforms.get(style.textCase);
  return {
    fontFamily, fontSize, fontWeight, lineHeight: cssLength("lineHeight", "") ?? "normal",
    letterSpacing: Number.parseFloat(letterSpacing) ? letterSpacing : "0",
    ...(italic.test(fontStyle) ? { fontStyle: "italic" } : {}),
    ...(textTransform ? { textTransform } : {})
  };
}

function readShadows(style: FigmaStyle, read: ReadField): ShadowLayer[] {
  const shadows = (style.effects ?? []).filter(isVisible).filter(({ type }) => type === "DROP_SHADOW" || type === "INNER_SHADOW");
  return shadows.map((effect) => {
    const bound = record(effect.boundVariables);
    const offset = record(effect.offset);
    return {
      x: read(bound.offsetX, "size", offset.x),
      y: read(bound.offsetY, "size", offset.y),
      blur: read(bound.radius, "size", effect.radius),
      spread: read(bound.spread, "size", effect.spread ?? 0),
      color: read(bound.color, "color", effect.color),
      ...(effect.type === "INNER_SHADOW" ? { inset: true } : {})
    } as ShadowLayer;
  });
}

const solidPaint = (style: FigmaStyle): RecordValue | undefined => {
  const [paint, ...others] = (style.paints ?? []).filter(isVisible);
  return paint?.type === "SOLID" && !others.length ? paint : undefined;
};

function readColor(style: FigmaStyle, read: ReadField): ColorValue | undefined {
  const paint = solidPaint(style);
  const color = paint && read(record(paint.boundVariables).color, "color", paint.color) as ColorValue | undefined;
  const opacity = read(undefined, "opacity", paint?.opacity ?? 1);
  return color && isNumber(opacity) ? { ...color, a: round(color.a * opacity) } : undefined;
}

/** Not a valid token value when the style has no CSS counterpart here: gradients, images, blurs, and mixed paints. */
export const readStyleValue = (style: FigmaStyle, read: ReadField) =>
  ({ TEXT: readTypography, EFFECT: readShadows, PAINT: readColor })[style.type](style, read);

/** The variable that alone decides a color style, so the style can refer to it. */
export function colorBinding(style: FigmaStyle): unknown {
  const paint = solidPaint(style);
  return (paint?.opacity ?? 1) === 1 ? record(paint?.boundVariables).color : undefined;
}
