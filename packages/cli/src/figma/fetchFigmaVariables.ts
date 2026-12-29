const FIGMA_API = "https://api.figma.com/v1";

const variablesUrl = (fileKey: string): string => `${FIGMA_API}/files/${encodeURIComponent(fileKey)}/variables/local`;

async function parseResponse(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("The Figma API did not return JSON.");
  }
}

function responseError(status: number): Error {
  if (status === 403) return new Error("Figma refused access to variables. This API needs an Enterprise plan, access to the file, and the file_variables:read scope.");
  if (status === 429) return new Error("Figma API rate limit reached. Try again in a moment.");
  return new Error(`Figma API request failed (status ${status}).`);
}

export async function fetchFigmaVariables(fileKey: string, token: string): Promise<unknown> {
  // Only this file knows the endpoint.
  const response = await fetch(variablesUrl(fileKey), {
    headers: { "X-Figma-Token": token }
  });
  if (response.ok) return parseResponse(response);
  throw responseError(response.status);
}
