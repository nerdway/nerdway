import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export function repoRootOf(dir: string): string {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return top === "" ? dir : resolve(top);
  } catch {
    return dir;
  }
}
