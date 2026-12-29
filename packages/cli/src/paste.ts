import { execFile } from "node:child_process";
import type { DesignToken } from "@lee090626/core";
import { applyTokens, readPrevious } from "./applyTokens.js";
import { parsePluginTokens } from "./exportTokens.js";
import { resolveSettings } from "./runDefaultWorkflow.js";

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
  await applyTokens(await readPrevious(settings.input), tokens, { settings, cwd, dryRun }, log);
}
