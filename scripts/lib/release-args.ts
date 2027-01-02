export function option(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

export function versionAfter(argv: readonly string[]): string | null {
  return (option(argv, "--after") ?? "").replace(/^v/, "") || null;
}
