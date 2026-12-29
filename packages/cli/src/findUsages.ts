import { outputNames, type DesignToken, type OutputNames, type TokenType } from "@lee090626/core";
import type { TokenFileName } from "./exportTokens.js";
import { lineCounter, type SourceFile } from "./projectFiles.js";

export interface Usage {
  path: string;
  line: number;
  text: string;
}

const colorUtilities = ["bg", "text", "border", "border-x", "border-y", "border-s", "border-e", "border-t", "border-r", "border-b", "border-l", "ring", "ring-offset", "inset-ring", "outline", "divide", "decoration", "accent", "caret", "fill", "stroke", "shadow", "inset-shadow", "drop-shadow", "text-shadow", "from", "via", "to", "placeholder"];
const spacingUtilities = ["p", "px", "py", "ps", "pe", "pt", "pr", "pb", "pl", "m", "mx", "my", "ms", "me", "mt", "mr", "mb", "ml", "gap", "gap-x", "gap-y", "space-x", "space-y", "w", "h", "size", "min-w", "min-h", "max-w", "max-h", "inset", "inset-x", "inset-y", "start", "end", "top", "right", "bottom", "left", "basis", "indent", "translate", "translate-x", "translate-y", "translate-z", "border-spacing", "border-spacing-x", "border-spacing-y", "scroll-m", "scroll-mx", "scroll-my", "scroll-ms", "scroll-me", "scroll-mt", "scroll-mr", "scroll-mb", "scroll-ml", "scroll-p", "scroll-px", "scroll-py", "scroll-ps", "scroll-pe", "scroll-pt", "scroll-pr", "scroll-pb", "scroll-pl"];
const utilities: Partial<Record<TokenType, string[]>> = {
  color: colorUtilities,
  spacing: spacingUtilities,
  radius: ["rounded", ...["s", "e", "t", "r", "b", "l", "ss", "se", "ee", "es", "tl", "tr", "br", "bl"].map((side) => `rounded-${side}`)],
  fontSize: ["text"],
  fontFamily: ["font"],
  fontWeight: ["font"],
  lineHeight: ["leading", "text"],
  letterSpacing: ["tracking"],
  opacity: ["opacity"],
  shadow: ["shadow"]
};
/** Tailwind utility → the tokens it reads. */
export const typesByUtility = new Map<string, TokenType[]>();
for (const [type, names] of Object.entries(utilities)) {
  for (const name of names) typesByUtility.set(name, [...(typesByUtility.get(name) ?? []), type as TokenType]);
}

const scriptFile = /^\.([cm]?[jt]sx?|vue|svelte|astro|mdx)$/;
const sassFile = /^\.(scss|sass|vue|svelte|astro)$/;
const word = /[\p{L}\p{M}\p{N}_-]+/gu;
const key = "[\\p{L}_$][\\p{L}\\p{M}\\p{N}_$]*";
const step = `(?:\\s*\\??\\.\\s*${key}|(?:\\?\\.)?\\[\\s*(?:"[^"\\n]*"|'[^'\\n]*')\\s*\\])`;
// The lookbehind keeps long runs of letters, such as embedded data, from being tried at every position.
const chain = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_$])${key}${step}+`, "gu");
const destructuring = new RegExp(`\\{([^{}]*)\\}\\s*=\\s*(${key}${step}*)`, "gu");
const keysOf = (text: string) => [...text.matchAll(new RegExp(`"([^"]*)"|'([^']*)'|(${key})`, "gu"))].map((match) => match[1] ?? match[2] ?? match[3]);

interface NameSets {
  css: Set<string>;
  sass: Set<string>;
  classes: Set<string>;
  /** "type name", such as "color brand". */
  utilities: Set<string>;
  theme: Set<string>;
}

function collectNames(tokens: DesignToken[], files: readonly TokenFileName[]): NameSets {
  const sets: NameSets = { css: new Set(), sass: new Set(), classes: new Set(), utilities: new Set(), theme: new Set() };
  const addAll = (set: Set<string>, names: string[]) => { for (const name of names) set.add(name); };
  for (const token of tokens) {
    const names: OutputNames = outputNames(token);
    if (files.includes("variables.css")) addAll(sets.css, names.css);
    if (files.includes("tokens.scss")) sets.sass.add(names.scss);
    if (files.includes("theme.ts")) sets.theme.add(names.theme.join("\0"));
    if (!files.includes("tailwind.css")) continue;
    addAll(sets.css, names.tailwind);
    if (token.type === "typography") sets.classes.add(names.scss);
    else if (names.utility) sets.utilities.add(`${token.type} ${names.utility}`);
  }
  return sets;
}

/** Every way to read "border-t-brand": the utility "border" with "t-brand", and "border-t" with "brand". */
function utilityKeys(name: string): string[] {
  const result: string[] = [];
  for (let index = name.indexOf("-"); index !== -1; index = name.indexOf("-", index + 1)) {
    const rest = name.slice(index + 1);
    for (const type of typesByUtility.get(name.slice(0, index)) ?? []) result.push(`${type} ${rest}`);
  }
  return result;
}

const maxThemeDepth = 20;

/**
 * True when the keys from start lead to a removed token and not to one that still exists.
 * Code often renames a group with its plural, as in "const colors = theme.color", so that is read as the group.
 */
function leadsToRemoved(keys: string[], removed: Set<string>, current: Set<string>, start: number): boolean {
  if (/^(colors|spacings|shadows|sizes|fontSizes|fontWeights|lineHeights)$/.test(keys[start])) return leadsToRemoved([...keys.slice(0, start), keys[start].slice(0, -1), ...keys.slice(start + 1)], removed, current, start);
  let found = false;
  const last = Math.min(keys.length, start + maxThemeDepth);
  for (let end = start + 1; end <= last; end++) {
    const path = keys.slice(start, end).join("\0");
    if (current.has(path)) return false;
    // A single key, such as "title", names many other things, so it counts only below the theme.
    found ||= removed.has(path) && (end - start > 1 || keys.slice(0, start).some((name) => /theme/i.test(name)));
  }
  return found;
}

/** Finds code that still names removed tokens. Names built at runtime, such as `bg-${name}`, cannot be found. */
export function usageFinder(removedTokens: DesignToken[], currentTokens: DesignToken[], files: readonly TokenFileName[]): (file: SourceFile) => Usage[] {
  const removed = collectNames(removedTokens, files);
  const current = collectNames(currentTokens, files);

  const isRemovedWord = (name: string, before: string, isSass: boolean): boolean => {
    if (before === "$") return isSass && removed.sass.has(name.replaceAll("_", "-")) && !current.sass.has(name.replaceAll("_", "-"));
    if (name.startsWith("--")) return removed.css.has(name) && !current.css.has(name);
    // "/" comes before file names, not classes.
    if (before === "/") return false;
    const utility = name.replace(/^-/, "");
    if (removed.classes.has(utility)) return !current.classes.has(utility);
    const keys = utilityKeys(utility);
    return keys.some((item) => removed.utilities.has(item)) && !keys.some((item) => current.utilities.has(item));
  };

  return ({ path, extension, text }) => {
    const found: Array<{ index: number; text: string }> = [];
    const isSass = sassFile.test(extension);
    for (const match of text.matchAll(word)) {
      const before = text[match.index - 1] ?? "";
      if (match[0].includes("-") || before === "$") {
        if (isRemovedWord(match[0], before, isSass)) found.push({ index: match.index, text: before === "$" ? `$${match[0]}` : match[0] });
      }
    }
    if (removed.theme.size && scriptFile.test(extension)) {
      for (const match of text.matchAll(chain)) {
        const keys = keysOf(match[0]);
        if (keys.some((_, start) => leadsToRemoved(keys, removed.theme, current.theme, start))) found.push({ index: match.index, text: match[0].replace(/\s+/g, "") });
      }
      for (const match of text.matchAll(destructuring)) {
        const root = keysOf(match[2]);
        let index = match.index + 1;
        for (const part of match[1].split(",")) {
          const name = keysOf(part.split(/[:=]/)[0])[0];
          const keys = [...root, name ?? ""];
          if (name && keys.some((_, start) => leadsToRemoved(keys, removed.theme, current.theme, start))) {
            found.push({ index: index + part.length - part.trimStart().length, text: `${match[2].replace(/\s+/g, "")}.${name}` });
          }
          index += part.length + 1;
        }
      }
    }
    const lineAt = lineCounter(text);
    return found.sort((a, b) => a.index - b.index).map((item) => ({ path, line: lineAt(item.index + 1), text: item.text }));
  };
}
