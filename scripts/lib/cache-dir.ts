import { join } from "node:path";

/** The hooks' cache directory: `NERDWAY_CACHE_DIR`, else `CLAUDE_PLUGIN_DATA`, else `~/.cache/nerdway`. */
export function cacheDir(env: NodeJS.ProcessEnv, home: string): string {
  return env.NERDWAY_CACHE_DIR || env.CLAUDE_PLUGIN_DATA || join(home, ".cache", "nerdway");
}
