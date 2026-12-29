import { aliasFinder, defined, groupBy, modeKey, type DesignToken, type ModeValue } from "./tokens.js";

/** Modes of one collection. They exclude each other, such as Light and Dark. */
export interface ModeGroup {
  defaultName: string;
  /** Every mode, the default one included. */
  names: string[];
}

const maxCombinations = 512;
const product = (items: string[][]) => items.reduce<string[][]>((rows, names) => rows.flatMap((row) => names.map((name) => [...row, name])), [[]]);

/**
 * The modes in which a value must be written again, so it is right in every mode.
 * A value can depend on two or more groups at once, such as a shadow with a color from Light/Dark and a blur from Desktop/Mobile.
 * Then combinations holds its value in each pair or larger set, and groups that never change the value are left out:
 * a block for them would overwrite the others with their default. A mode name shared by several groups switches all of them.
 */
export function switchedModes<T extends ModeValue>(groups: ModeGroup[], read: (names: string[]) => T | undefined): Pick<DesignToken, "mode" | "modes" | "combinations"> {
  const canCombine = groups.length > 1 && groups.reduce((count, { names }) => count * names.length, 1) <= maxCombinations;
  /** Drops repeated and empty names. Undefined when two modes of one group would be on together. */
  const combine = (names: string[]): string[] | undefined => {
    const byKey = new Map(names.filter(Boolean).map((name) => [modeKey(name), name]));
    const isClear = groups.every((group) => new Set(group.names.map(modeKey).filter((key) => byKey.has(key))).size < 2);
    return isClear ? [...byKey.values()] : undefined;
  };
  // An empty name leaves the group in its default mode, which works even when another group uses the same name.
  const choicesOf = ({ names, defaultName }: ModeGroup) => ["", ...names.filter((name) => name !== defaultName)];
  const changesValue = (group: ModeGroup) => product(groups.filter((other) => other !== group).map(choicesOf)).some((others) => {
    const results = choicesOf(group).map((name) => combine([...others, name]));
    return results[0] && new Set(results.flatMap((names) => names ? [JSON.stringify(read(names))] : [])).size > 1;
  });
  const used = canCombine ? groups.filter(changesValue) : groups;

  const subsets: ModeGroup[][] = [[]];
  if (canCombine) for (const group of used) subsets.push(...subsets.map((set) => [...set, group]));
  const sets = new Map<string, string[]>();
  for (const names of subsets.flatMap((set) => product(set.map((group) => group.names)))) {
    const combined = combine(names);
    if (combined && combined.length > 1) sets.set(combined.map(modeKey).sort().join("\0"), combined);
  }
  const combinations = [...sets.values()].sort((a, b) => a.length - b.length).flatMap((names) => {
    const value = read(names);
    return value ? [{ names, ...value }] : [];
  });

  const mode = used[0]?.defaultName || undefined;
  const others = used.flatMap(({ names, defaultName }) => names.filter((name) => name !== defaultName));
  // With several groups, every default needs a block too: a "desktop" element can sit inside a "mobile" one.
  const defaults = combinations.length ? used.map(({ defaultName }) => defaultName).filter(Boolean) : [];
  const byKey = groupBy([...others, ...defaults], modeKey);
  if (mode) byKey.delete(modeKey(mode));
  const modes = [...byKey.values()].flatMap(([name]) => {
    const value = read([name]);
    return value ? [{ name, ...value }] : [];
  });
  return defined({ mode, modes, combinations: combinations.length ? combinations : undefined });
}

/**
 * Leaves out collections. A token that pointed to a dropped one gets what it pointed to:
 * the next token in the chain, or the value in every mode of the dropped collection.
 */
export function withoutCollections(tokens: DesignToken[], names: readonly string[] = []): DesignToken[] {
  const isExcluded = ({ collection }: DesignToken) => collection !== undefined && names.includes(collection);
  const kept = tokens.filter((token) => !isExcluded(token));
  if (kept.length === tokens.length) return tokens;
  const findAlias = aliasFinder(tokens);
  const excludedTarget = (token: DesignToken, alias?: string) => {
    const target = findAlias(token, alias);
    return target && isExcluded(target) ? target : undefined;
  };

  return kept.map((token) => {
    /** This token and every excluded token it leads to in any mode. */
    const chain = new Set([token]);
    const follow = (item: DesignToken): void => {
      for (const { alias } of [item, ...(item.modes ?? [])]) {
        const target = excludedTarget(item, alias);
        if (!target || chain.has(target)) continue;
        chain.add(target);
        follow(target);
      }
    };
    follow(token);
    if (chain.size === 1) return token;

    /** The value while the named modes are on. Tokens keep their default for modes that are not named. */
    const read = (on: string[]): ModeValue => {
      const keys = on.map(modeKey);
      const isOn = (name: string | undefined) => name !== undefined && keys.includes(modeKey(name));
      const entryOf = (item: DesignToken): ModeValue => isOn(item.mode) ? item : item.modes?.find(({ name }) => isOn(name)) ?? item;
      let entry = entryOf(token);
      let current = token;
      // The size of the chain limits the steps, so an alias cycle ends.
      for (let step = 0; step < chain.size; step++) {
        const target = excludedTarget(current, entry.alias);
        if (!target) break;
        current = target;
        entry = entryOf(target);
      }
      return defined({ value: entry.value, alias: entry.alias });
    };
    const groups = new Map([...chain].filter(({ modes }) => modes?.length).map(({ mode: defaultName = "", modes = [] }): [string, ModeGroup] => {
      const all = [defaultName, ...modes.map(({ name }) => name)].filter(Boolean);
      return [all.map(modeKey).join("\0"), { defaultName, names: all }];
    }));
    const { alias: _alias, modes: _modes, combinations: _combinations, ...rest } = token;
    const switched = switchedModes([...groups.values()], read);
    return { ...rest, ...read([]), ...(switched.modes?.length ? switched : {}) };
  });
}
