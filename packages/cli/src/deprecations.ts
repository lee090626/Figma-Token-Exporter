import type { ExportTokensOptions } from "./exportTokens.js";

/** Oldest Node.js that 2.0 runs on. */
export const nextNodeMajor = 22;

/** Things 2.0 changes that this run depends on. Printed to stderr, so output and exit codes stay the same. */
export function deprecations({ only, dtcg }: Pick<ExportTokensOptions, "only" | "dtcg">, nodeVersion = process.versions.node): string[] {
  const messages: string[] = [];
  if (!dtcg && (only === undefined || only.includes("tokens.dtcg.json"))) {
    messages.push('In 2.0, tokens.dtcg.json uses the DTCG 2025.10 format. Set "dtcg" in figma-token.config.json to "2025.10" to switch now, or to "legacy" to keep this format.');
  }
  if (Number.parseInt(nodeVersion, 10) < nextNodeMajor) messages.push(`2.0 needs Node.js ${nextNodeMajor} or later. This is ${nodeVersion}.`);
  return messages;
}

export function warnDeprecations(messages: string[], warn = console.warn): void {
  for (const message of messages) warn(`Deprecated: ${message}`);
  if (messages.length) warn("Prepare the project for 2.0 with: npx figma-token migrate --dry-run");
}
