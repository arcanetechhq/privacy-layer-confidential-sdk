export function signedEntries(
  authorization: string | undefined,
  expected: number,
): string[] | undefined {
  if (expected === 0) {
    return [];
  }
  if (authorization === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(authorization);
    if (
      Array.isArray(parsed) &&
      parsed.length === expected &&
      parsed.every((entry) => typeof entry === 'string')
    ) {
      return parsed as string[];
    }
  } catch {
    return undefined;
  }
  return undefined;
}
