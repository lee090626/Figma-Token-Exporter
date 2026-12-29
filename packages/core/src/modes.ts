/** Modes that exclude each other, such as Light and Dark. Collections that share a mode name switch together, so they form one group. */
export interface ModeGroup {
  defaultName: string;
  /** Every mode, the default one included. */
  names: string[];
}

export interface Combination<T> {
  names: string[];
  value: T;
}

const maxCombinations = 512;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Joins groups that share a mode name. keyOf makes names comparable. */
export function mergeModeGroups(groups: ModeGroup[], keyOf: (name: string) => string): ModeGroup[] {
  const result: ModeGroup[] = [];
  for (const group of groups) {
    const keys = new Set(group.names.map(keyOf));
    const related = result.filter(({ names }) => names.some((name) => keys.has(keyOf(name))));
    const names = new Map([...related.flatMap((item) => item.names), ...group.names].reverse().map((name) => [keyOf(name), name]));
    const merged = { defaultName: related[0]?.defaultName ?? group.defaultName, names: [...names.values()].reverse() };
    const index = related.length ? result.indexOf(related[0]) : result.length;
    result.splice(index, 1, merged);
    for (const item of related.slice(1)) result.splice(result.indexOf(item), 1);
  }
  return result;
}

/**
 * Values that depend on two or more groups at once, such as a shadow with a color from Light/Dark and a blur from Desktop/Mobile.
 * groups holds only the groups that change the value. Both are empty when one mode at a time is enough.
 */
export function readCombinations<T>(groups: ModeGroup[], read: (names: string[]) => T | undefined): { groups: ModeGroup[]; combinations: Combination<T>[] } {
  const none = { groups: [], combinations: [] };
  if (groups.length < 2 || groups.reduce((count, { names }) => count * names.length, 1) > maxCombinations) return none;
  const product = (items: ModeGroup[]) => items.reduce<string[][]>((rows, { names }) => rows.flatMap((row) => names.map((name) => [...row, name])), [[]]);
  const used = groups.filter((group) => product(groups.filter((other) => other !== group)).some((others) => {
    const value = read([...others, group.defaultName]);
    return group.names.some((name) => !isSame(read([...others, name]), value));
  }));
  if (used.length < 2) return none;
  let subsets: ModeGroup[][] = [[]];
  for (const group of used) subsets = subsets.concat(subsets.map((set) => [...set, group]));
  const combinations = subsets
    .filter((set) => set.length > 1)
    .sort((a, b) => a.length - b.length)
    .flatMap(product)
    .flatMap((names): Combination<T>[] => {
      const value = read(names);
      return value === undefined ? [] : [{ names, value }];
    });
  return { groups: used, combinations };
}
