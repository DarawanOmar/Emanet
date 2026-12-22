/** One line per event on stdout/stderr; under systemd, journald keeps them. */
export function log(level: "INFO" | "WARN" | "ERROR", message: string) {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${message}`;
  if (level === "ERROR") console.error(line);
  else console.log(line);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 1536 → "1.5 KiB" */
export function bytes(value: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? n.toFixed(0) : n.toFixed(1)} ${units[i]}`;
}
