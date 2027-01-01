import { groupBy, outputNames, themePaths, withoutCollections, type ColorValue, type DesignToken, type TokenType } from "@lee090626/core";
import { readPluginTokens, tokenFileNames, type TokenFileName } from "./exportTokens.js";
import { printable } from "./files.js";
import { utilityTypes } from "./findUsages.js";
import { readSourceFiles, withLines, type SourceFile } from "./projectFiles.js";
import { defaultInputError, resolveSettings } from "./runDefaultWorkflow.js";

const sides = ["", "-top", "-right", "-bottom", "-left"];
const logicalSides = ["-inline", "-inline-start", "-inline-end", "-block", "-block-start", "-block-end"];
/** The property says what a length means: 16px of padding is not a 16px font size. */
const propertiesByType: Partial<Record<TokenType, string[]>> = {
  spacing: ["gap", "row-gap", "column-gap", ...["padding", "margin", "scroll-margin", "scroll-padding"].flatMap((name) => [...sides, ...logicalSides].map((side) => name + side))],
  radius: ["", "-top-left", "-top-right", "-bottom-right", "-bottom-left", "-start-start", "-start-end", "-end-start", "-end-end"].map((corner) => `border${corner}-radius`),
  borderWidth: ["outline", "outline-width", ...sides.flatMap((side) => [`border${side}`, `border${side}-width`])],
  size: ["width", "height", "min-width", "min-height", "max-width", "max-height", "inline-size", "block-size", "flex-basis"],
  fontSize: ["font-size"],
  lineHeight: ["line-height"],
  letterSpacing: ["letter-spacing"]
};
const typeByProperty = new Map(Object.entries(propertiesByType).flatMap(([type, names]) => names.map((name) => [name, type as TokenType])));
// A plain number in an object, such as "width: 16", is often not a style.
const typesWithPlainNumbers: TokenType[] = ["spacing", "radius", "borderWidth", "fontSize"];

const styleFile = /^\.(css|scss|sass|less)$/;
// Strings come first, so the "/*" in accept="image/*" does not start a comment.
const stringOrComment = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\*|<!--|(?<=^|\s)\/\/[^\n]*/gm;
const color = /(?<![\p{L}\p{N}_&/#-])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\p{L}\p{N}_-])|\brgba?\(\s{0,9}\d{1,3}\s{0,9}[,\s]\s{0,9}\d{1,3}\s{0,9}[,\s]\s{0,9}\d{1,3}\s{0,9}(?:[,/]\s{0,9}[\d.]{1,9}%?\s{0,9})?\)/giu;
// "#add" can also be a link, an SVG reference, or a selector.
const linkStart = /(?:(?:href|to|id|src|path|url)\s*[=:]\s*\{?\s*["'`]?|url\(\s*["']?)$/i;
const declaration = /(?<![\w$.-])([a-z][a-zA-Z-]*)\s*:\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`\n$]*)`|([^;,{}\n"'`]+))/g;
const length = /(?<![\w.#-])(\d*\.?\d+)(px|rem)(?![\w-])/g;
const arbitraryClass = /(?<![\p{L}\p{N}_-])([a-z]+(?:-[a-z]+)*)-\[(?:(#[\da-fA-F]+)|(\d*\.?\d+)(px|rem))\]/gu;

const colorKey = ({ r, g, b, a }: ColorValue) => [r, g, b, a * 255].map(Math.round).join(",");
const pxKey = (value: string, unit: string) => String(Number((Number(value) * (unit === "rem" ? 16 : 1)).toFixed(4)));

function parseColor(text: string): string {
  if (!text.startsWith("#")) {
    const [r, g, b, alpha = "1"] = text.match(/[\d.]+%?/g) ?? [];
    return colorKey({ r: Number(r), g: Number(g), b: Number(b), a: Number.parseFloat(alpha) / (alpha.endsWith("%") ? 100 : 1) });
  }
  const digits = text.length < 6 ? text.slice(1).replace(/./g, "$&$&") : text.slice(1);
  const [r, g, b, a = 255] = (digits.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  return colorKey({ r, g, b, a: a / 255 });
}

/** Replaces comments with spaces, so positions stay the same. */
function blankComments(text: string): string {
  const closers = new Map([["/*", "*/"], ["<!--", "-->"]].map(([opener, closer]) => [opener, { closer, last: text.lastIndexOf(closer) }]));
  let result = "";
  let done = 0;
  stringOrComment.lastIndex = 0;
  for (let match = stringOrComment.exec(text); match; match = stringOrComment.exec(text)) {
    const block = closers.get(match[0]);
    // Strings stay, and an opener that is never closed is not a comment after all.
    if (block ? block.last < stringOrComment.lastIndex : !match[0].startsWith("//")) continue;
    if (block) stringOrComment.lastIndex = text.indexOf(block.closer, stringOrComment.lastIndex) + block.closer.length;
    result += text.slice(done, match.index) + text.slice(match.index, stringOrComment.lastIndex).replace(/[^\n]/g, " ");
    done = stringOrComment.lastIndex;
  }
  return result + text.slice(done);
}

/** Finds values written in code that a token already holds, with the names that can replace them. */
function valueScanner(tokens: DesignToken[], files: readonly TokenFileName[]) {
  const lengthTypes = new Set(typeByProperty.values());
  const byValue = groupBy(tokens.filter(({ type, value }) => type === "color" || (lengthTypes.has(type) && value)), ({ type, value }) => `${type} ${type === "color" ? colorKey(value as ColorValue) : value}`);
  const find = (type: TokenType, value: string) => byValue.get(`${type} ${value}`) ?? [];

  const themes = themePaths(tokens);
  const nameIn = (token: DesignToken, extension: string): string => {
    const names = outputNames(token);
    if (files.includes("tokens.scss") && /^\.s[ac]ss$/.test(extension)) return `$${names.scss}`;
    if (files.includes("variables.css")) return `var(${names.css[0]})`;
    if (files.includes("tailwind.css")) return `var(${names.tailwind[0]})`;
    return files.includes("theme.ts") ? ["theme", ...(themes.get(token) ?? [])].join(".") : token.path.join("/");
  };

  return ({ extension, text: source }: SourceFile) => {
    const text = blankComments(source);
    const isStyle = styleFile.test(extension);
    const found = new Map<number, { index: number; text: string; names: string[] }>();
    const add = (index: number, value: string, matches: DesignToken[], nameOf = (token: DesignToken) => nameIn(token, extension)) => {
      if (matches.length && !found.has(index)) found.set(index, { index, text: value, names: [...new Set(matches.map(nameOf))] });
    };

    // Classes come first and are kept by the position of the value, so the searches below do not report it again.
    if (files.includes("tailwind.css")) for (const { 0: whole, 1: utility, 2: hex, 3: size, 4: unit, index } of text.matchAll(arbitraryClass)) {
      const types = utilityTypes(utility).filter((type) => (type === "color") === Boolean(hex) && (type !== "lineHeight" || utility === "leading"));
      add(index + utility.length + 2, whole, types.flatMap((type) => find(type, hex ? parseColor(hex) : pxKey(size, unit))), (token) => `${utility}-${outputNames(token).utility}`);
    }
    for (const { 0: value, index } of text.matchAll(color)) {
      const before = text.slice(Math.max(0, index - 200), index);
      if (!linkStart.test(before) && (!isStyle || /:[^;{}]*$/.test(before))) add(index, value, find("color", parseColor(value.toLowerCase())));
    }
    for (const match of text.matchAll(declaration)) {
      const type = typeByProperty.get(match[1].replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
      // "(max-width: 768px)" is a media query, which cannot read variables.
      if (!type || /\(\s*$/.test(text.slice(Math.max(0, match.index - 20), match.index))) continue;
      const value = match[2] ?? match[3] ?? match[4] ?? match[5] ?? "";
      const start = match.index + match[0].indexOf(value, match[1].length);
      for (const { 0: whole, 1: size, 2: unit, index } of value.matchAll(length)) add(start + index, whole, find(type, pxKey(size, unit)));
      const plain = isStyle || !typesWithPlainNumbers.includes(type) ? null : /^\s*(\d+(?:\.\d+)?)\s*(?=,|\)|$)/.exec(match[5] ?? "");
      if (plain) add(start, plain[1], find(type, String(Number(plain[1]))));
    }
    return withLines(text, [...found.values()]);
  };
}

const maxNames = 5;

/** Lists the places only: which token fits is a design decision when several hold the same value. */
export async function scan({ cwd = process.cwd() }: { cwd?: string } = {}, log = console.log): Promise<void> {
  const settings = await resolveSettings(cwd);
  const tokens = await readPluginTokens(settings.input).catch((error) => defaultInputError(error, settings.input, cwd));
  const scanFile = valueScanner(withoutCollections(tokens, settings.exclude), settings.only ?? tokenFileNames);
  let count = 0;
  let files = 0;
  for await (const file of readSourceFiles(cwd, settings.output)) {
    const matches = scanFile(file);
    count += matches.length;
    if (matches.length) files += 1;
    for (const { line, text, names } of matches) {
      const more = names.length > maxNames ? ` and ${names.length - maxNames} more` : "";
      log(printable(`${file.path}:${line} ${text} -> ${names.slice(0, maxNames).join(", ")}${more}`));
    }
  }
  log(count ? `${count} value(s) in ${files} file(s) match a token.` : "No values in the code match a token.");
}
