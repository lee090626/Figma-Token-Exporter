import { outputNames, withoutCollections, type ColorValue, type DesignToken, type TokenType } from "@lee090626/core";
import { readPluginTokens, tokenFileNames, type TokenFileName } from "./exportTokens.js";
import { typesByUtility } from "./findUsages.js";
import { lineCounter, readSourceFiles, type SourceFile } from "./projectFiles.js";
import { defaultInputError, resolveSettings } from "./runDefaultWorkflow.js";

export interface Suggestion {
  path: string;
  line: number;
  /** The value or class in the code. */
  text: string;
  /** Names that can replace it. */
  names: string[];
}

const box = ["", "-top", "-right", "-bottom", "-left", "-inline", "-inline-start", "-inline-end", "-block", "-block-start", "-block-end"];
const sides = ["", "-top", "-right", "-bottom", "-left"];
/** The property says what a length means: 16px of padding is not a 16px font size. */
const propertiesByType: Partial<Record<TokenType, string[]>> = {
  spacing: ["gap", "row-gap", "column-gap", ...box.flatMap((side) => [`padding${side}`, `margin${side}`, `scroll-margin${side}`, `scroll-padding${side}`])],
  radius: ["border-radius", ...["top-left", "top-right", "bottom-right", "bottom-left", "start-start", "start-end", "end-start", "end-end"].map((corner) => `border-${corner}-radius`)],
  borderWidth: ["outline", "outline-width", ...sides.flatMap((side) => [`border${side}`, `border${side}-width`])],
  size: ["width", "height", "min-width", "min-height", "max-width", "max-height", "inline-size", "block-size", "flex-basis"],
  fontSize: ["font-size"],
  lineHeight: ["line-height"],
  letterSpacing: ["letter-spacing"]
};
const typeByProperty = new Map(Object.entries(propertiesByType).flatMap(([type, names]) => names.map((name) => [name, type as TokenType] as const)));
// A plain number in an object, such as "width: 16", is often not a style.
const typesWithPlainNumbers: TokenType[] = ["spacing", "radius", "borderWidth", "fontSize"];
const pxTypes = new Set(typeByProperty.values());

const styleFile = /^\.(css|scss|sass|less)$/;
// Strings come first, so the "/*" in accept="image/*" does not start a comment.
const stringOrComment = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\*|<!--|(?<=^|\s)\/\/[^\n]*/gm;
const color = /(?<![\p{L}\p{N}_&/#-])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\p{L}\p{N}_-])|\brgba?\(\s{0,9}\d{1,3}\s{0,9}[,\s]\s{0,9}\d{1,3}\s{0,9}[,\s]\s{0,9}\d{1,3}\s{0,9}(?:[,/]\s{0,9}[\d.]{1,9}%?\s{0,9})?\)/giu;
const declaration = /(?<![\w$.-])([a-z][a-zA-Z-]*)\s*:\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`\n$]*)`|([^;,{}\n"'`]+))/g;
const length = /(?<![\w.#-])(\d*\.?\d+)(px|rem)(?![\w-])/g;
const arbitraryClass = /(?<![\p{L}\p{N}_-])([a-z]+(?:-[a-z]+)*)-\[(#[\da-f]+|\d*\.?\d+(?:px|rem))\]/giu;

const colorKey = ({ r, g, b, a }: ColorValue) => [r, g, b, a * 255].map(Math.round).join(",");

function parseColor(text: string): string | undefined {
  if (!text.startsWith("#")) {
    const [r, g, b, alpha = "1"] = text.match(/[\d.]+%?/g) ?? [];
    return colorKey({ r: Number(r), g: Number(g), b: Number(b), a: alpha.endsWith("%") ? Number.parseFloat(alpha) / 100 : Number(alpha) });
  }
  const digits = text.length < 6 ? [...text.slice(1)].map((digit) => digit + digit).join("") : text.slice(1);
  const [r, g, b, a = 255] = (digits.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  return colorKey({ r, g, b, a: a / 255 });
}

/** Replaces comments with spaces, so positions stay the same. */
function blankComments(text: string): string {
  let result = "";
  let done = 0;
  stringOrComment.lastIndex = 0;
  const closers: Record<string, string> = { "/*": "*/", "<!--": "-->" };
  for (let match = stringOrComment.exec(text); match; match = stringOrComment.exec(text)) {
    const [opener] = match;
    if (opener.startsWith('"') || opener.startsWith("'")) continue;
    const closer = closers[opener];
    const close = closer ? text.indexOf(closer, stringOrComment.lastIndex) : 0;
    if (close === -1) {
      // Not a comment after all. Looking for the closer again at every opener would be slow.
      delete closers[opener];
      continue;
    }
    if (closer) stringOrComment.lastIndex = close + closer.length;
    else if (opener === "/*" || opener === "<!--") continue;
    result += text.slice(done, match.index) + text.slice(match.index, stringOrComment.lastIndex).replace(/[^\n]/g, " ");
    done = stringOrComment.lastIndex;
  }
  return result + text.slice(done);
}

const toPx = (value: string, unit: string) => Number((Number(value) * (unit === "rem" ? 16 : 1)).toFixed(4));
const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** Finds values written in code that a token already holds. */
export function valueScanner(tokens: DesignToken[], files: readonly TokenFileName[]): (file: SourceFile) => Suggestion[] {
  const byValue = new Map<string, DesignToken[]>();
  for (const token of tokens) {
    const value = token.type === "color" ? colorKey(token.value as ColorValue) : token.value;
    if (token.type !== "color" && (!pxTypes.has(token.type) || !token.value)) continue;
    const key = `${token.type} ${value}`;
    byValue.set(key, [...(byValue.get(key) ?? []), token]);
  }
  const find = (type: TokenType, value: string | number | undefined) => byValue.get(`${type} ${value}`) ?? [];
  const isStyledWithClasses = files.includes("tailwind.css");

  const nameIn = (token: DesignToken, extension: string): string => {
    const names = outputNames(token);
    if (files.includes("tokens.scss") && /^\.s[ac]ss$/.test(extension)) return `$${names.scss}`;
    if (files.includes("variables.css")) return `var(${names.css[0]})`;
    if (isStyledWithClasses) return `var(${names.tailwind[0]})`;
    if (files.includes("theme.ts")) return ["theme", ...names.theme].join(".");
    return token.path.join("/");
  };

  return ({ path, extension, text: source }) => {
    const found = new Map<number, { text: string; names: string[] }>();
    const text = blankComments(source);
    const isStyle = styleFile.test(extension);
    const add = (index: number, value: string, matches: DesignToken[]) => {
      if (matches.length && !found.has(index)) found.set(index, { text: value, names: [...new Set(matches.map((token) => nameIn(token, extension)))] });
    };

    if (isStyledWithClasses) {
      for (const match of text.matchAll(arbitraryClass)) {
        const [whole, utility, value] = match;
        const types = (typesByUtility.get(utility) ?? []).filter((type) => type !== "lineHeight" || utility === "leading");
        const size = /^([\d.]+)(px|rem)$/.exec(value);
        const matches = types.flatMap((type) => type === "color"
          ? value.startsWith("#") ? find(type, parseColor(value)) : []
          : size ? find(type, toPx(size[1], size[2])) : []);
        // Keyed by the value, so the searches below do not report it again.
        if (matches.length) found.set(match.index + utility.length + 2, { text: whole, names: matches.map((token) => `${utility}-${outputNames(token).utility}`) });
      }
    }

    for (const match of text.matchAll(color)) {
      const before = text.slice(Math.max(0, match.index - 200), match.index);
      // "#add" can also be a link, an SVG reference, or a selector.
      if (/(?:(?:href|to|id|src|path|url)\s*[=:]\s*\{?\s*["'`]?|url\(\s*["']?)$/i.test(before)) continue;
      if (isStyle && !/:[^;{}]*$/.test(before)) continue;
      add(match.index, match[0], find("color", parseColor(match[0].toLowerCase())));
    }

    for (const match of text.matchAll(declaration)) {
      const type = typeByProperty.get(kebab(match[1]));
      // "(max-width: 768px)" is a media query, which cannot read variables.
      if (!type || /\(\s*$/.test(text.slice(Math.max(0, match.index - 20), match.index))) continue;
      const value = match[2] ?? match[3] ?? match[4] ?? match[5] ?? "";
      const start = match.index + match[0].indexOf(value, match[1].length);
      for (const size of value.matchAll(length)) add(start + size.index, size[0], find(type, toPx(size[1], size[2])));
      const plain = isStyle ? null : /^\s*(\d+(?:\.\d+)?)\s*(?=,|\)|$)/.exec(match[5] ?? "");
      if (plain && typesWithPlainNumbers.includes(type)) add(start, plain[1], find(type, Number(plain[1])));
    }

    const lineAt = lineCounter(text);
    return [...found].sort(([a], [b]) => a - b).map(([index, item]) => ({ path, line: lineAt(index + 1), ...item }));
  };
}

const maxNames = 5;

/** Lists the places only: which token fits is a design decision when several hold the same value. */
export async function scan({ cwd = process.cwd() }: { cwd?: string } = {}, log = console.log): Promise<void> {
  const settings = await resolveSettings(undefined, {}, cwd);
  const { tokens } = await readPluginTokens(settings.input).catch((error) => defaultInputError(error, settings.input, cwd));
  const scanFile = valueScanner(withoutCollections(tokens, settings.exclude), settings.only ?? tokenFileNames);
  let count = 0;
  const paths = new Set<string>();
  for await (const file of readSourceFiles(cwd, settings.output)) {
    for (const { path, line, text, names } of scanFile(file)) {
      count += 1;
      paths.add(path);
      const more = names.length > maxNames ? ` and ${names.length - maxNames} more` : "";
      log(`${path}:${line} ${text} -> ${names.slice(0, maxNames).join(", ")}${more}`.replace(/\p{Cc}/gu, ""));
    }
  }
  log(count ? `${count} value(s) in ${paths.size} file(s) match a token.` : "No values in the code match a token.");
}
