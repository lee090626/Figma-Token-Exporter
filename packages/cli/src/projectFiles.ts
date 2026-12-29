import { execFile } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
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
const skippedFolders = new Set(["node_modules", "dist", "build", "out", "coverage"]);

const git = (cwd: string, args: string[]) => new Promise<string | undefined>((done) => {
  execFile("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => done(error ? undefined : stdout));
});

async function walk(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(entries.map((entry): Promise<string[]> | string[] => {
    if (entry.isFile()) return [join(folder, entry.name)];
    return entry.isDirectory() && !entry.name.startsWith(".") && !skippedFolders.has(entry.name) ? walk(join(folder, entry.name)) : [];
  }));
  return nested.flat();
}

/** Every file of the repository that Git does not ignore. Without Git, every file below cwd. */
async function listFiles(cwd: string): Promise<string[]> {
  const root = (await git(cwd, ["rev-parse", "--show-toplevel"]))?.replace(/\r?\n$/, "");
  const names = root ? await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]) : undefined;
  if (!root || names === undefined) return walk(cwd);
  const paths = [...new Set(names.split("\0").filter(Boolean))].map((name) => resolve(root, name));
  // Git can ignore the whole project, such as a home folder kept in a repository.
  return paths.some((path) => isInside(path, cwd)) ? paths : walk(cwd);
}

const isInside = (path: string, folder: string) => path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** Leaves out packages with their own config, which use their own tokens. */
function withoutOtherProjects(paths: string[], cwd: string): string[] {
  const others = paths.filter((path) => basename(path) === configFileName).map(dirname).filter((folder) => folder !== cwd && !isInside(cwd, folder));
  return others.length ? paths.filter((path) => !others.some((folder) => isInside(path, folder))) : paths;
}

/** Reads style and script files, without the token files this CLI generates. */
export async function* readSourceFiles(folder: string, outputFolder: string): AsyncGenerator<SourceFile> {
  const cwd = resolve(folder);
  const generated = new Set<string>(tokenFileNames.map((name) => resolve(outputFolder, name)));
  const paths = withoutOtherProjects(await listFiles(cwd), cwd).filter((path) => extensions.has(extname(path).toLowerCase()) && !generated.has(path)).sort();
  for (const path of paths) {
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.size > maxFileSize) continue;
      yield { path: relative(cwd, path), extension: extname(path).toLowerCase(), text: await readFile(path, "utf8") };
    } catch {
      // Deleted or unreadable files hold nothing to report.
    }
  }
}

/** Returns a function that turns an index into a line number. Indexes must not decrease between calls. */
export function lineCounter(text: string): (index: number) => number {
  let line = 1;
  let position = 0;
  return (index) => {
    for (let next = text.indexOf("\n", position); next !== -1 && next < index; next = text.indexOf("\n", position)) {
      line += 1;
      position = next + 1;
    }
    return line;
  };
}
