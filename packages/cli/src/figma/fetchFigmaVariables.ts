const failures: Record<number, string> = {
  403: "Figma refused access to variables. This API needs an Enterprise plan, access to the file, and the file_variables:read scope.",
  429: "Figma API rate limit reached. Try again in a moment."
};

export async function fetchFigmaVariables(fileKey: string, token: string): Promise<unknown> {
  const response = await fetch(`https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}/variables/local`, { headers: { "X-Figma-Token": token } });
  if (!response.ok) throw new Error(failures[response.status] ?? `Figma API request failed (status ${response.status}).`);
  return response.json().catch(() => { throw new Error("The Figma API did not return JSON."); });
}
