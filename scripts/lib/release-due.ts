import { compareVersions } from "./version.ts";

export type ReleaseBase = { sha: string; version: string };
export type ReleaseDecision = { due: boolean; reason: string };

export function nearestPassed(earlier: readonly string[], passed: ReadonlySet<string>): string | null {
  return earlier.find((sha) => passed.has(sha)) ?? null;
}

export function releaseDecision(input: { version: string; newestRelease: string | null; base: ReleaseBase | null }): ReleaseDecision {
  const { version, newestRelease, base } = input;
  if (newestRelease !== null && compareVersions(version, newestRelease) <= 0) {
    return { due: false, reason: `${version} is not higher than the newest release ${newestRelease}` };
  }
  if (base !== null && compareVersions(version, base.version) <= 0) {
    return { due: false, reason: `${version} is not higher than ${base.version} at ${base.sha.slice(0, 7)}, the last commit that passed the checks` };
  }
  return { due: true, reason: `${version} is raised and not released yet` };
}
