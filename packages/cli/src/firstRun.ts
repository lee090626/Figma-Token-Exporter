import { join } from "node:path";
import { exists, readText } from "./files.js";
import { addImport, setUp, workflowPath } from "./init.js";
import { resolveSettings } from "./runDefaultWorkflow.js";

export interface FirstRunOptions {
  /** Do what "init" does before saving the tokens. */
  init?: boolean;
  /** Do what "init --ci" does before saving the tokens. */
  ci?: boolean;
  version?: string;
}

/**
 * Sets the project up on the first call only. Call the result once the generated files exist: it imports them.
 * A project that already had tokens and a config decided about the import itself.
 */
export function firstRunSetUp({ init, ci, version = "latest" }: FirstRunOptions, cwd: string, log: (message: string) => void, { fromFigma = false } = {}): () => Promise<() => Promise<void>> {
  let isDone = !init && !ci;
  let needsImport = false;
  return async () => {
    if (isDone) return async () => undefined;
    const newConfig = await setUp({ ci, version, cwd, fromFigma }, log);
    const settings = await resolveSettings(cwd);
    needsImport ||= newConfig !== undefined || !await exists(settings.input);
    return async () => {
      isDone = true;
      if (needsImport) await addImport(settings, cwd, log);
      if (!fromFigma || !ci) return;
      const workflow = await readText(join(cwd, workflowPath), `Cannot read ${workflowPath}`);
      log(workflow?.includes("sync --check") ? secretsHint() : `${workflowPath} does not compare with Figma yet. To do that, delete it and run "figma-token sync --ci" again.`);
    };
  };
}

function secretsHint(): string {
  const names = "Add FIGMA_TOKEN and FIGMA_FILE_KEY to the repository secrets on GitHub (Settings > Secrets and variables > Actions)";
  // The command names the variables, so the values are never printed.
  return process.env.FIGMA_TOKEN && process.env.FIGMA_FILE_KEY && process.platform !== "win32"
    ? `${names}, or run:\n  printf 'FIGMA_TOKEN=%s\\nFIGMA_FILE_KEY=%s\\n' "$FIGMA_TOKEN" "$FIGMA_FILE_KEY" | gh secret set -f -`
    : `${names}.`;
}
