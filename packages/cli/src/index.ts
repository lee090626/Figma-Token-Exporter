#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command } from "commander";
import { init } from "./init.js";
import { migrate } from "./migrate.js";
import { paste } from "./paste.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";
import { scan } from "./scan.js";
import { sync } from "./sync.js";

// package.json is the single version source; the release workflow bumps only that file.
const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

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
  .action(async (input, options) => { process.exitCode = await runDefaultWorkflow(input, options); })
  // "figma-token --dry-run paste" would otherwise ignore the option and write files.
  .hook("preAction", (_, command) => {
    if (command.parent && Object.keys(command.parent.opts()).length) throw new Error(`Put options after the command: figma-token ${command.name()} --help`);
  });

program.command("init")
  .description("Create figma-token.config.json for this project")
  .option("--ci", "also add a GitHub Actions workflow that runs --check on pull requests")
  .action((options) => init({ ...options, version }));

program.command("paste")
  .description("Save the tokens copied in the Figma Plugin and generate files")
  .option("--dry-run", "show what would change without writing files")
  .option("--init", "first create figma-token.config.json and import the CSS")
  .option("--ci", "like --init, and add a GitHub Actions workflow that runs --check on pull requests")
  .option("--watch", "keep running and save tokens each time they are copied")
  .action((options) => paste({ ...options, version }));

program.command("scan")
  .description("List values in the code that match a token, without changing files")
  .action(() => scan());

program.command("migrate")
  .description("Update figma-token.config.json and workflows from 1.x")
  .option("--dry-run", "show what would change without writing files")
  .option("--generate", "then generate the files again, unless something is left to change by hand")
  .action((options) => migrate({ ...options, version }));

program.command("sync")
  .description("Update tokens.json and the generated files from the Figma REST API (Enterprise plan)")
  .option("--figma-token <token>", "Figma token (default: FIGMA_TOKEN)")
  .option("--file-key <key>", "Figma file key (default: FIGMA_FILE_KEY)")
  .option("--dry-run", "show changes without writing files")
  .option("--check", "exit with 1 when the project differs from Figma")
  .option("--init", "first create figma-token.config.json and import the CSS")
  .option("--ci", "like --init, and add a GitHub Actions workflow that runs sync --check on pull requests")
  .showHelpAfterError("2.0 moved the other options to figma-token.config.json. Move them with: npx figma-token migrate")
  .action(async (options) => { process.exitCode = await sync({ figmaToken: process.env.FIGMA_TOKEN, fileKey: process.env.FIGMA_FILE_KEY, ...options, version }); });

program.parseAsync().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
