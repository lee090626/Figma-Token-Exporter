import { groupBy, outputNames, themePaths, type DesignToken, type TokenType } from "@lee090626/core";
import type { TokenFileName } from "./exportTokens.js";
import { withLines, type SourceFile } from "./projectFiles.js";

/** "p" with "x y" becomes p, px, and py; "gap" with "-x -y" becomes gap, gap-x, and gap-y. */
const withSides = (names: string, sides: string) => names.split(" ").flatMap((name) => ["", ...sides.split(" ")].map((side) => name + side));
const utilities: Array<[TokenType, string[]]> = [
  ["color", [..."bg text ring ring-offset inset-ring outline divide decoration accent caret fill stroke shadow inset-shadow drop-shadow text-shadow from via to placeholder".split(" "), ...withSides("border", "-x -y -s -e -t -r -b -l")]],
  ["spacing", [
    ..."space-x space-y w h size min-w min-h max-w max-h start end top right bottom left basis indent translate-z".split(" "),
    ...withSides("gap inset translate border-spacing", "-x -y"), ...withSides("p m scroll-p scroll-m", "x y s e t r b l")
  ]],
  ["radius", withSides("rounded", "-s -e -t -r -b -l -ss -se -ee -es -tl -tr -br -bl")],
  ["fontSize", ["text"]],
  ["fontFamily", ["font"]],
  ["fontWeight", ["font"]],
  ["lineHeight", ["leading", "text"]],
  ["letterSpacing", ["tracking"]],
  ["opacity", ["opacity"]],
  ["shadow", ["shadow"]]
];
const typesByUtility = groupBy(utilities.flatMap(([type, names]) => names.map((name) => ({ type, name }))), ({ name }) => name);
/** The token types a Tailwind utility reads. */
export const utilityTypes = (utility: string): TokenType[] => (typesByUtility.get(utility) ?? []).map(({ type }) => type);

const scriptFile = /^\.([cm]?[jt]sx?|vue|svelte|astro|mdx)$/;
const sassFile = /^\.(scss|sass|vue|svelte|astro)$/;
const word = /[\p{L}\p{M}\p{N}_-]+/gu;
const key = "[\\p{L}_$][\\p{L}\\p{M}\\p{N}_$]*";
const step = `(?:\\s*\\??\\.\\s*${key}|(?:\\?\\.)?\\[\\s*(?:"[^"\\n]*"|'[^'\\n]*')\\s*\\])`;
// The lookbehind keeps long runs of letters, such as embedded data, from being tried at every position.
const chain = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_$])${key}${step}+`, "gu");
const destructuring = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*(${key}${step}*)`, "gu");
const keysOf = (text: string) => [...text.matchAll(new RegExp(`"([^"]*)"|'([^']*)'|(${key})`, "gu"))].map((match) => match[1] ?? match[2] ?? match[3]);
const compact = (text: string) => text.replace(/\s+/g, "");
const themeName = (keys: string[]) => `theme ${keys.join("\0")}`;

/** Every name the tokens have in the files, with its kind in front: "css --color-brand", "utility color brand". */
function collectNames(tokens: DesignToken[], files: readonly TokenFileName[]): Set<string> {
  const themes = themePaths(tokens);
  return new Set(tokens.flatMap((token) => {
    const { css, tailwind, utility, scss } = outputNames(token);
    const names: Record<string, string[]> = {
      "variables.css": css.map((name) => `css ${name}`),
      "tokens.scss": [`sass ${scss}`],
      "theme.ts": [themeName(themes.get(token) ?? [])],
      "tailwind.css": [...tailwind.map((name) => `css ${name}`), ...(token.type === "typography" ? [`class ${scss}`] : utility ? [`utility ${token.type} ${utility}`] : [])]
    };
    return files.flatMap((file) => names[file] ?? []);
  }));
}

/** Every way to read "border-t-brand": the utility "border" with "t-brand", and "border-t" with "brand". */
const utilityNames = (name: string) => [...name.matchAll(/-/g)].flatMap(({ index }) => utilityTypes(name.slice(0, index)).map((type) => `utility ${type} ${name.slice(index + 1)}`));

/** Finds code that still names removed tokens. Names built at runtime, such as `bg-${name}`, cannot be found. */
export function usageFinder(previousTokens: DesignToken[], currentTokens: DesignToken[], files: readonly TokenFileName[]) {
  const [removed, current] = [previousTokens, currentTokens].map((tokens) => collectNames(tokens, files));
  for (const name of current) removed.delete(name);
  const isRemoved = (names: string[]) => names.some((name) => removed.has(name)) && !names.some((name) => current.has(name));

  const isRemovedWord = (name: string, before: string, extension: string): boolean => {
    if (before === "$") return sassFile.test(extension) && isRemoved([`sass ${name.replaceAll("_", "-")}`]);
    if (name.startsWith("--")) return isRemoved([`css ${name}`]);
    // "/" comes before file names, not classes.
    if (before === "/" || !name.includes("-")) return false;
    const utility = name.replace(/^-/, "");
    return isRemoved([`class ${utility}`, ...utilityNames(utility)]);
  };

  /** True when some of the keys lead to a removed token and not to one that still exists. */
  const leadsToRemoved = (keys: string[]) => keys.some((first, start) => {
    // Code often renames a group with its plural, as in "const colors = theme.color", so that is read as the group.
    const group = first.replace(/^(color|spacing|shadow|size|fontSize|fontWeight|lineHeight)s$/, "$1");
    const paths = keys.slice(start, start + 20).map((_, index) => themeName([group, ...keys.slice(start + 1, start + index + 1)]));
    // A single key, such as "title", names many other things, so it counts only below the theme.
    const isClear = (index: number) => index > 0 || keys.slice(0, start).some((name) => /theme/i.test(name));
    return !paths.some((path) => current.has(path)) && paths.some((path, index) => removed.has(path) && isClear(index));
  });
  const hasTheme = [...removed].some((name) => name.startsWith("theme "));

  return ({ extension, text }: SourceFile) => {
    const found: Array<{ index: number; text: string }> = [];
    for (const { 0: name, index } of text.matchAll(word)) {
      const before = text[index - 1] ?? "";
      if (isRemovedWord(name, before, extension)) found.push({ index, text: before === "$" ? `$${name}` : name });
    }
    if (!hasTheme || !scriptFile.test(extension)) return withLines(text, found);
    for (const { 0: match, index } of text.matchAll(chain)) if (leadsToRemoved(keysOf(match))) found.push({ index, text: compact(match) });
    for (const { 1: names, 2: source, index: start } of text.matchAll(destructuring)) {
      let index = start + 1;
      for (const part of names.split(",")) {
        const [name] = keysOf(part.split(/[:=]/)[0]);
        if (name && leadsToRemoved([...keysOf(source), name])) found.push({ index: index + part.length - part.trimStart().length, text: `${compact(source)}.${name}` });
        index += part.length + 1;
      }
    }
    return withLines(text, found);
  };
}
