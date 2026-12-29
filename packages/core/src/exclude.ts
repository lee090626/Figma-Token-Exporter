import { switchedModes, type ModeGroup } from "./modes.js";

interface Reference<V> {
  value: V;
  alias?: string;
}

/** The parts of a design token that excluding reads or changes. */
interface Token<V> extends Reference<V> {
  collection?: string;
  mode?: string;
  modes?: Array<Reference<V> & { name: string }>;
  combinations?: Array<Reference<V> & { names: string[] }>;
}

export interface ExcludeHelpers<T> {
  modeKey: (name: string) => string;
  /** The token an alias points to, or undefined when only its value can be used. */
  findAlias: (token: T, alias: string | undefined) => T | undefined;
}

/** The token's value while the named modes are on. Tokens keep their default for modes that are not named. */
function entryFor<V>(token: Token<V>, keys: ReadonlySet<string>, modeKey: (name: string) => string): Reference<V> {
  if (token.mode !== undefined && keys.has(modeKey(token.mode))) return token;
  return token.modes?.find(({ name }) => keys.has(modeKey(name))) ?? token;
}

/**
 * Drops collections. A token that pointed to a dropped one gets what it pointed to:
 * the next token in the chain, or the value in every mode of the dropped collection.
 */
export function excludeCollections<V, T extends Token<V>>(tokens: T[], names: readonly string[], { modeKey, findAlias }: ExcludeHelpers<T>): T[] {
  const isExcluded = ({ collection }: T) => collection !== undefined && names.includes(collection);
  const kept = tokens.filter((token) => !isExcluded(token));
  if (kept.length === tokens.length) return tokens;

  /** Excluded tokens this one leads to in any mode. */
  const excludedTargets = (token: T, found = new Set<T>()): Set<T> => {
    for (const { alias } of [token, ...(token.modes ?? [])]) {
      const target = findAlias(token, alias);
      if (!target || !isExcluded(target) || found.has(target)) continue;
      found.add(target);
      excludedTargets(target, found);
    }
    return found;
  };

  return kept.map((token): T => {
    const targets = excludedTargets(token);
    if (!targets.size) return token;

    const read = (modeNames: string[]): Reference<V> => {
      const keys = new Set(modeNames.map(modeKey));
      let current = token;
      let entry = entryFor(token, keys, modeKey);
      // The size of targets limits the chain, so an alias cycle ends.
      for (let step = 0; step <= targets.size; step++) {
        const target = findAlias(current, entry.alias);
        if (!target || !isExcluded(target)) break;
        current = target;
        entry = entryFor(target, keys, modeKey);
      }
      return { value: entry.value, ...(entry.alias === undefined ? {} : { alias: entry.alias }) };
    };
    const groups = new Map<string, ModeGroup>();
    for (const { mode = "", modes } of [token, ...targets]) {
      if (!modes?.length) continue;
      const modeNames = [mode, ...modes.map(({ name }) => name)].filter(Boolean);
      groups.set(modeNames.map(modeKey).join("\0"), { defaultName: mode, names: modeNames });
    }
    const { alias: _alias, modes: _modes, combinations: _combinations, ...rest } = token;
    const base = { ...rest, ...read([]) } as T;
    const { defaultName, names: modeNames, combinations } = switchedModes([...groups.values()], modeKey, read);
    if (!modeNames.length) return base;
    return {
      ...base,
      ...(defaultName ? { mode: defaultName } : {}),
      modes: modeNames.map((name) => ({ name, ...read([name]) })),
      ...(combinations.length ? { combinations: combinations.map(({ names: on, value }) => ({ names: on, ...value })) } : {})
    };
  });
}
