/** Modes of one collection. They exclude each other, such as Light and Dark. */
export interface ModeGroup {
  defaultName: string;
  /** Every mode, the default one included. */
  names: string[];
}

interface Combination<T> {
  names: string[];
  value: T;
}

const maxCombinations = 512;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Values that depend on two or more groups at once, such as a shadow with a color from Light/Dark and a blur from Desktop/Mobile.
 * groups holds only the groups that change the value; a block for any other would overwrite them with their default.
 * combinations is empty when one mode at a time is enough.
 * keyOf makes names comparable: a mode name shared by several groups switches all of them.
 */
function readCombinations<T>(groups: ModeGroup[], keyOf: (name: string) => string, read: (names: string[]) => T | undefined): { groups: ModeGroup[]; combinations: Combination<T>[] } {
  if (groups.length < 2 || groups.reduce((count, { names }) => count * names.length, 1) > maxCombinations) return { groups, combinations: [] };
  const product = (items: string[][]) => items.reduce<string[][]>((rows, names) => rows.flatMap((row) => names.map((name) => [...row, name])), [[]]);
  /** Drops repeated and empty names. Undefined when two modes of one group would be on together. */
  const combine = (names: string[]): string[] | undefined => {
    const byKey = new Map(names.filter(Boolean).map((name) => [keyOf(name), name]));
    const isClear = groups.every((group) => new Set(group.names.map(keyOf).filter((key) => byKey.has(key))).size < 2);
    return isClear ? [...byKey.values()] : undefined;
  };
  // An empty name leaves the group in its default mode, which works even when another group uses the same name.
  const choicesOf = ({ names, defaultName }: ModeGroup) => ["", ...names.filter((name) => name !== defaultName)];
  const used = groups.filter((group) => product(groups.filter((other) => other !== group).map(choicesOf)).some((others) => {
    const base = combine(others);
    if (!base) return false;
    const value = read(base);
    return choicesOf(group).some((name) => {
      const names = combine([...others, name]);
      return names !== undefined && !isSame(read(names), value);
    });
  }));
  let subsets: ModeGroup[][] = [[]];
  for (const group of used) subsets = subsets.concat(subsets.map((set) => [...set, group]));
  const sets = new Map<string, string[]>();
  for (const names of subsets.flatMap((set) => product(set.map((group) => group.names)))) {
    const combined = combine(names);
    if (combined && combined.length > 1) sets.set(combined.map(keyOf).sort().join("\0"), combined);
  }
  const combinations = [...sets.values()].sort((a, b) => a.length - b.length).flatMap((names): Combination<T>[] => {
    const value = read(names);
    return value === undefined ? [] : [{ names, value }];
  });
  return { groups: used, combinations };
}

export interface SwitchedModes<T> {
  /** The default mode of the first group that changes the value. */
  defaultName?: string;
  /** Modes that need a value of their own, without defaultName. */
  names: string[];
  combinations: Combination<T>[];
}

/** The modes in which a value must be written again, so it is right in every mode. */
export function switchedModes<T>(groups: ModeGroup[], keyOf: (name: string) => string, read: (names: string[]) => T | undefined): SwitchedModes<T> {
  const { groups: used, combinations } = readCombinations(groups, keyOf, read);
  const defaultName = used[0]?.defaultName || undefined;
  const others = used.flatMap((group) => group.names.filter((name) => name !== group.defaultName));
  // With several groups, every default needs a block too: a "desktop" element can sit inside a "mobile" one.
  const defaults = combinations.length ? used.map((group) => group.defaultName).filter(Boolean) : [];
  const names = new Map<string, string>();
  for (const name of [...others, ...defaults]) if (!names.has(keyOf(name))) names.set(keyOf(name), name);
  if (defaultName) names.delete(keyOf(defaultName));
  return { ...(defaultName ? { defaultName } : {}), names: [...names.values()], combinations };
}
