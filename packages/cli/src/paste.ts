import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { diffTokens, renderTokensJson, type DesignToken } from "@lee090626/core";
import { exportTokenFiles, parsePluginTokens, renderTokenFiles } from "./exportTokens.js";
import { resolveSettings } from "./runDefaultWorkflow.js";
import { writeFilesAtomically } from "./writeFiles.js";

type ClipboardCommand = [file: string, ...args: string[]];

export const clipboardCommands = (platform: NodeJS.Platform): ClipboardCommand[] => {
  if (platform === "darwin") return [["pbpaste"]];
  if (platform === "win32") return [["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw"]];
  return [["wl-paste", "--no-newline"], ["xclip", "-selection", "clipboard", "-o"], ["xsel", "-b", "-o"]];
};

const run = ([file, ...args]: ClipboardCommand) => new Promise<string>((done, fail) => {
  // pbpaste drops non-ASCII letters, such as Korean token names, without a UTF-8 locale.
  execFile(file, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, LC_ALL: "en_US.UTF-8" } }, (error, stdout) => error ? fail(error) : done(stdout));
});

async function readClipboard(): Promise<string> {
  for (const command of clipboardCommands(process.platform)) {
    try {
      return await run(command);
    } catch {
      // Try the next clipboard tool.
    }
  }
  throw new Error("Cannot read the clipboard. Download tokens.json in the Figma Plugin and run: figma-token");
}

async function readPrevious(path: string): Promise<DesignToken[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Cannot read input file: ${path}`);
  }
  try {
    return parsePluginTokens(text, path);
  } catch {
    throw new Error(`${path} was not made by the Figma Plugin, so it was not replaced.\nMove it, or set another "input" in figma-token.config.json.`);
  }
}

const maxListed = 20;

export async function paste({ dryRun = false, cwd = process.cwd() }: { dryRun?: boolean; cwd?: string }, read = readClipboard, log = console.log): Promise<void> {
  const text = (await read()).replace(/^\uFEFF/, "").trim();
  let tokens: DesignToken[];
  try {
    tokens = parsePluginTokens(text, "clipboard");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Unknown token type")) throw error;
    throw new Error("The clipboard does not hold tokens. Press the copy button in the Figma Plugin and try again.");
  }
  if (!tokens.length) throw new Error("The clipboard holds no tokens.");

  const settings = await resolveSettings(undefined, {}, cwd);
  const inputPath = settings.input;
  const changes = diffTokens(await readPrevious(inputPath), tokens);
  log(changes.length ? `${changes.length} token(s) changed:` : "No tokens changed.");
  for (const { type, token } of changes.slice(0, maxListed)) log(`- ${type} ${token.path.join("/").replace(/\p{Cc}/gu, "")}`);
  if (changes.length > maxListed) log(`- and ${changes.length - maxListed} more`);
  // Render before writing, so tokens that cannot be exported do not replace a working file.
  renderTokenFiles(tokens, settings);
  if (dryRun) return;

  await mkdir(dirname(inputPath), { recursive: true });
  await writeFilesAtomically([{ path: inputPath, contents: renderTokensJson(tokens) }], (path) => new Error(`Cannot write token file: ${path}`));
  log(`Saved ${relative(cwd, inputPath)}`);
  await exportTokenFiles(settings, log);
}
