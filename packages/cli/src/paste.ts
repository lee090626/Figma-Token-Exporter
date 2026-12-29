import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DesignToken } from "@lee090626/core";
import { applyTokens, readPrevious } from "./applyTokens.js";
import { parsePluginTokens } from "./exportTokens.js";
import { printable } from "./files.js";
import { firstRunSetUp, type FirstRunOptions } from "./firstRun.js";
import { resolveSettings } from "./runDefaultWorkflow.js";

const linuxCommands = [["wl-paste", "--no-newline"], ["xclip", "-selection", "clipboard", "-o"], ["xsel", "-b", "-o"]];
const clipboardCommands: Partial<Record<NodeJS.Platform, string[][]>> = {
  darwin: [["pbpaste"]],
  win32: [["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw"]]
};

const cannotRead = "Cannot read the clipboard. Download tokens.json in the Figma Plugin and run: figma-token";

/** Undefined when a clipboard tool ran but had no text to give, such as after copying an image. */
async function readClipboard(): Promise<string | undefined> {
  let hasTool = false;
  for (const [file, ...args] of clipboardCommands[process.platform] ?? linuxCommands) {
    try {
      // pbpaste drops non-ASCII letters, such as Korean token names, without a UTF-8 locale.
      return (await promisify(execFile)(file, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, LC_ALL: "en_US.UTF-8" } })).stdout;
    } catch (error) {
      // Try the next clipboard tool.
      hasTool ||= (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
  }
  if (!hasTool) throw new Error(cannotRead);
}

class NoTokens extends Error {}

function parseClipboard(copied: string): DesignToken[] {
  let tokens: DesignToken[];
  try {
    tokens = parsePluginTokens(copied.replace(/^\uFEFF/, "").trim(), "clipboard");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Unknown token type")) throw error;
    throw new NoTokens("The clipboard does not hold tokens. Press the copy button in the Figma Plugin and try again.");
  }
  if (!tokens.length) throw new NoTokens("The clipboard holds no tokens.");
  return tokens;
}

export interface PasteOptions extends FirstRunOptions {
  dryRun?: boolean;
  /** Keep running, and save tokens every time they are copied. */
  watch?: boolean;
  cwd?: string;
}

const second = () => new Promise<void>((resolve) => setTimeout(resolve, 1000));

export async function paste({ dryRun, watch, cwd = process.cwd(), ...firstRun }: PasteOptions, read: () => Promise<string | undefined> = readClipboard, log = console.log, wait = second): Promise<void> {
  if (dryRun && (firstRun.init || firstRun.ci)) throw new Error("--dry-run cannot be used with --init or --ci.");
  let print: (message: string) => void = log;
  const setUpOnce = firstRunSetUp(firstRun, cwd, (message) => print(message));
  const save = async (copied: string) => {
    // Before anything is written, so a wrong clipboard leaves no half-finished setup.
    const tokens = parseClipboard(copied);
    const finish = await setUpOnce();
    const settings = await resolveSettings(cwd);
    await applyTokens(await readPrevious(settings.input), tokens, { settings, cwd, dryRun }, print);
    await finish();
  };
  if (!watch) {
    const copied = await read();
    if (copied === undefined) throw new Error(cannotRead);
    return save(copied);
  }

  log("Waiting for tokens. Press the copy button in the Figma Plugin. Stop with Ctrl+C.");
  let last: string | undefined;
  let failure: string | undefined;
  for (;; await wait()) {
    const copied = await read();
    // A failed copy is tried again, since its cause can be fixed in the project. The same failure is told once.
    if (copied === undefined || (copied === last && !failure)) continue;
    const previousFailure = copied === last ? failure : undefined;
    last = copied;
    failure = undefined;
    const lines: string[] = [];
    print = (message) => lines.push(message);
    try {
      await save(copied);
      lines.push("Waiting for the next copy.");
    } catch (error) {
      // People copy other things meanwhile.
      if (error instanceof NoTokens) continue;
      failure = error instanceof Error ? error.message : String(error);
      if (failure === previousFailure) continue;
      lines.push(`Error: ${failure.split("\n").map(printable).join("\n")}\nTrying again until it works or something else is copied.`);
    }
    for (const line of lines) log(line);
  }
}
