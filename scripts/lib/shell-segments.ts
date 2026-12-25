const SEPARATORS = new Set([";", "&", "|", "\n", "(", ")", "`"]);

export function shellSegments(command: string): string[][] {
  const segments: string[][] = [];
  let tokens: string[] = [];
  let token = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  const endToken = () => {
    if (started) tokens.push(token);
    token = "";
    started = false;
  };
  const endSegment = () => {
    endToken();
    if (tokens.length > 0) segments.push(tokens);
    tokens = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < command.length) {
        index += 1;
        token += command[index];
      } else token += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < command.length) {
      index += 1;
      if (command[index] !== "\n") {
        token += command[index];
        started = true;
      }
    } else if (char === "$" && command[index + 1] === "(") {
      endSegment();
      index += 1;
    } else if (SEPARATORS.has(char)) {
      endSegment();
    } else if (char === " " || char === "\t" || char === "\r") {
      endToken();
    } else {
      token += char;
      started = true;
    }
  }
  endSegment();
  return segments;
}
