#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command, InvalidArgumentError } from "commander";
import { init } from "./init.js";
import { warnDeprecations } from "./deprecations.js";
import { migrate } from "./migrate.js";
import { paste } from "./paste.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";
import { scan } from "./scan.js";
import { defaultSnapshot, sync, syncProject, usesConfig } from "./sync.js";

// package.json is the single version source; the release workflow bumps only that file.
const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
const syncFormats = ["tokens-json", "theme-ts", "variables-css", "tokens-scss", "tailwind-css", "tokens-dtcg-json"];

function parseSyncFormat(value: string): string {
  if (!syncFormats.includes(value)) throw new InvalidArgumentError(`Choose from ${syncFormats.join(", ")}.`);
  return value;
}

// "figma-token --dry-run paste" would otherwise ignore the option and write files.
function rejectParentOptions(command: Command): void {
  if (Object.keys(command.parent?.opts() ?? {}).length) throw new Error(`Put options after the command: figma-token ${command.name()} --help`);
}

const program = new Command()
  .name("figma-token")
  .description("Turn tokens from the Figma Token Exporter plugin into project files")
  .version(version)
  .enablePositionalOptions()
  .argument("[input]", "tokens.json from the Figma Plugin (default: ./tokens.json)")
  .option("--out <directory>", "output folder (default: ./figma-token-output)")
  .option("--dry-run", "show what would be generated without writing files")
  .option("--check", "exit with 1 when the generated files are out of date")
  .option("--only <files>", "files to generate or check, separated by commas (variables.css,theme.ts)")
  .option("--mode-selector <selector>", "CSS selector or @media query for each mode (default: [data-theme~=\"{mode}\"])")
  .action(async (input, options) => {
    const exitCode = await runDefaultWorkflow(input, options);
    if (exitCode === 1) process.exitCode = exitCode;
  });

program.command("init")
  .description("Create figma-token.config.json for this project")
  .option("--ci", "also add a GitHub Actions workflow that runs --check on pull requests")
  .action(async (options, command) => {
    rejectParentOptions(command);
    await init({ ...options, version });
  });

program.command("paste")
  .description("Save the tokens copied in the Figma Plugin and generate files")
  .option("--dry-run", "show what would change without writing files")
  .action(async (options, command) => {
    rejectParentOptions(command);
    await paste(options);
  });

program.command("scan")
  .description("List values in the code that match a token, without changing files")
  .action(async (_options, command) => {
    rejectParentOptions(command);
    await scan();
  });

program.command("migrate")
  .description("Prepare figma-token.config.json and workflows for 2.0")
  .option("--dry-run", "show what would change without writing files")
  .action(async (options, command) => {
    rejectParentOptions(command);
    await migrate({ ...options, version });
  });

program.command("sync", { hidden: true })
  .option("--input <path>", "local Figma variables JSON")
  .option("--output <path>", "output file", "./tokens.json")
  .option("--snapshot <path>", "snapshot file", defaultSnapshot)
  .option("--format <format>", "output format", parseSyncFormat, "tokens-json")
  .option("--export-name <name>", "export name in theme.ts", "theme")
  .option("--figma-token <token>", "Figma token")
  .option("--file-key <key>", "Figma file key")
  .option("--dry-run", "show changes without writing files", false)
  .option("--check", "exit with 1 when the output differs from Figma", false)
  .option("--mode-selector <selector>", "CSS selector or @media query for each mode (default: [data-theme~=\"{mode}\"])")
  .action(async (options, command: Command) => {
    const source = { figmaToken: options.figmaToken ?? process.env.FIGMA_TOKEN, fileKey: options.fileKey ?? process.env.FIGMA_FILE_KEY };
    const ownOptions = ["input", "output", "snapshot", "format", "exportName", "modeSelector"].filter((name) => command.getOptionValueSource(name) === "cli");
    const project = !ownOptions.length && await usesConfig();
    if (!project) warnDeprecations(["In 2.0, sync reads figma-token.config.json and has no --input, --output, --snapshot, --format, --export-name, or --mode-selector."]);
    const exitCode = project ? await syncProject({ ...source, dryRun: options.dryRun, check: options.check }) : await sync({ ...options, ...source });
    if (exitCode === 1) process.exitCode = exitCode;
  });

program.parseAsync().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
