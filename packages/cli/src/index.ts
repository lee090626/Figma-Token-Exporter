#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command, InvalidArgumentError } from "commander";
import { init } from "./init.js";
import { paste } from "./paste.js";
import { runDefaultWorkflow } from "./runDefaultWorkflow.js";
import { sync } from "./sync.js";

// package.json is the single version source; the release workflow bumps only that file.
const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
const syncFormats = ["tokens-json", "theme-ts", "variables-css", "tokens-scss", "tailwind-css", "tokens-dtcg-json"];

function parseSyncFormat(value: string): string {
  if (!syncFormats.includes(value)) throw new InvalidArgumentError(`format은 ${syncFormats.join(", ")} 중 하나여야 합니다.`);
  return value;
}

// "figma-token --dry-run paste" would otherwise ignore the option and write files.
function rejectParentOptions(command: Command): void {
  if (Object.keys(command.parent?.opts() ?? {}).length) throw new Error(`Put options after the command: figma-token ${command.name()} --help`);
}

const program = new Command()
  .name("figma-token")
  .description("Plugin tokens.json을 프로젝트 토큰 파일로 적용합니다.")
  .version(version)
  .enablePositionalOptions()
  .argument("[input]", "Figma Plugin에서 다운로드한 tokens.json (default: ./tokens.json)")
  .option("--out <directory>", "출력 폴더 (default: ./figma-token-output)")
  .option("--dry-run", "파일을 쓰지 않고 생성 결과를 확인")
  .option("--check", "현재 토큰 파일이 최신인지 확인")
  .option("--only <files>", "만들거나 확인할 파일, 쉼표로 구분 (예: variables.css,theme.ts)")
  .option("--mode-selector <selector>", "mode별 CSS 선택자, {mode} 자리에 mode 이름 (default: [data-theme~=\"{mode}\"])")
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

program.command("sync", { hidden: true })
  .option("--input <path>", "로컬 Figma Variables JSON")
  .option("--output <path>", "출력 파일", "./tokens.json")
  .option("--snapshot <path>", "snapshot 파일", ".figma-token/snapshot.json")
  .option("--format <format>", "출력 포맷", parseSyncFormat, "tokens-json")
  .option("--export-name <name>", "theme.ts export 이름", "theme")
  .option("--figma-token <token>", "Figma token")
  .option("--file-key <key>", "Figma file key")
  .option("--dry-run", "파일을 쓰지 않고 diff만 출력", false)
  .option("--check", "출력 파일이 Figma 최신 상태인지 확인 (다르면 exit 1)", false)
  .option("--mode-selector <selector>", "mode별 CSS 선택자, {mode} 자리에 mode 이름 (default: [data-theme~=\"{mode}\"])")
  .action(async (options) => {
    const exitCode = await sync({
      ...options,
      figmaToken: options.figmaToken ?? process.env.FIGMA_TOKEN,
      fileKey: options.fileKey ?? process.env.FIGMA_FILE_KEY
    });
    if (exitCode === 1) process.exitCode = exitCode;
  });

program.parseAsync().catch((error: unknown) => {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
