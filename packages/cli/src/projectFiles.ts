import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { configFileName } from "./config.js";
import { tokenFileNames } from "./exportTokens.js";

export interface SourceFile {
  /** Relative to the folder the command runs in. */
  path: string;
  extension: string;
  text: string;
}

const extensions = new Set([".css", ".scss", ".sass", ".less", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro", ".html", ".mdx"]);
const maxFileSize = 1024 * 1024;
const skippedFolders = /^(\..*|node_modules|dist|build|out|coverage)$/;
const isInside = (path: string, folder: string) => path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

async function walk(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const paths = await Promise.all(entries.map((entry) => {
    if (entry.isDirectory()) return skippedFolders.test(entry.name) ? [] : walk(join(folder, entry.name));
    return entry.isFile() ? [join(folder, entry.name)] : [];
  }));
  return paths.flat();
}

/** Every file of the repository that Git does not ignore. Without Git, every file below cwd. */
async function listFiles(cwd: string): Promise<string[]> {
  const git = async (folder: string, ...args: string[]) => (await promisify(execFile)("git", ["-C", folder, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })).stdout;
  try {
    const root = (await git(cwd, "rev-parse", "--show-toplevel")).replace(/\r?\n$/, "");
    const names = await git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
    const paths = [...new Set(names.split("\0").filter(Boolean))].map((name) => resolve(root, name));
    // Git can ignore the whole project, such as a home folder kept in a repository.
    if (paths.some((path) => isInside(path, cwd))) return paths;
  } catch {
    // No Git, or not a repository.
  }
  return walk(cwd);
}

/** Reads style and script files, without the token files this CLI generates and packages with their own config, which use their own tokens. */
export async function* readSourceFiles(folder: string, outputFolder: string): AsyncGenerator<SourceFile> {
  const cwd = resolve(folder);
  const files = await listFiles(cwd);
  const generated = new Set(tokenFileNames.map((name) => resolve(outputFolder, name)));
  const others = files.filter((path) => basename(path) === configFileName).map(dirname).filter((other) => other !== cwd && !isInside(cwd, other));
  for (const path of files.sort()) {
    const extension = extname(path).toLowerCase();
    if (!extensions.has(extension) || generated.has(path) || others.some((other) => isInside(path, other))) continue;
    try {
      const info = await lstat(path);
      if (info.isFile() && info.size <= maxFileSize) yield { path: relative(cwd, path), extension, text: await readFile(path, "utf8") };
    } catch {
      // Deleted or unreadable files hold nothing to report.
    }
  }
}

/** Sorts what was found in a file by position and adds the line numbers. */
export function withLines<T extends { index: number }>(text: string, found: T[]): Array<T & { line: number }> {
  let line = 1;
  let position = 0;
  return found.sort((a, b) => a.index - b.index).map((item) => {
    for (let next = text.indexOf("\n", position); next !== -1 && next <= item.index; next = text.indexOf("\n", position)) {
      line += 1;
      position = next + 1;
    }
    return { ...item, line };
  });
}
