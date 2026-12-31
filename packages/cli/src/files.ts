import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export const exists = (path: string) => stat(path).then(() => true, () => false);
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
/** Log lines hold names from Figma and code, which must not control the terminal. */
export const printable = (text: string) => text.replace(/\p{Cc}/gu, "");

/** Undefined when the file does not exist. */
export async function readText(path: string, failure: string, folderFailure = failure): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw new Error(codeOf(error) === "EISDIR" ? folderFailure : failure);
  }
}

/** Replaces every file or none: all are written next to their target first, and moved back when one cannot be replaced. */
export async function writeFilesAtomically(files: Array<[path: string, contents: string]>): Promise<void> {
  const staged: Array<{ path: string; folder: string; isNew: boolean }> = [];
  const undo: Array<() => Promise<void>> = [];
  let current = "";
  try {
    for (const [path, contents] of files) {
      current = path;
      const target = await stat(path).catch((error) => { if (codeOf(error) !== "ENOENT") throw error; });
      if (target?.isDirectory()) throw new Error();
      const folder = await mkdtemp(join(dirname(path), ".figma-token-"));
      staged.push({ path, folder, isNew: !target });
      await writeFile(join(folder, basename(path)), contents);
    }
    for (const { path, folder, isNew } of staged) {
      current = path;
      const backup = join(folder, `${basename(path)}.backup`);
      if (!isNew) await rename(path, backup);
      undo.unshift(() => isNew ? rm(path, { force: true }) : rename(backup, path));
      await rename(join(folder, basename(path)), path);
    }
  } catch {
    // The write error matters more than a failing rollback.
    for (const restore of undo) await restore().catch(() => undefined);
    throw new Error(`Cannot write token file: ${current}`);
  } finally {
    await Promise.all(staged.map(({ folder }) => rm(folder, { recursive: true, force: true })));
  }
}
