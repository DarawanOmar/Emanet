/**
 * Bundles the agent into one file, agent/dist/agent.js, which the app serves
 * at /api/agent/v1/agent.js. Run with `pnpm agent:build` (`pnpm build` does too).
 * Bump VERSION when the agent changes; the server page shows each agent's version.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// AGENT_VERSION overrides it for a test build (e.g. to try self-update locally).
const VERSION = process.env.AGENT_VERSION || "0.9.0";

const root = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(root, "dist", "agent.js");

await build({
  entryPoints: [path.join(root, "src", "main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  // No dependencies: the bundle needs only Node.js 20+.
  packages: "bundle",
  define: { __AGENT_VERSION__: JSON.stringify(VERSION) },
  banner: { js: `#!/usr/bin/env node\n// Emanet agent ${VERSION}` },
  legalComments: "none",
  logLevel: "warning",
});

const code = await readFile(outfile);
const sha256 = createHash("sha256").update(code).digest("hex");
await writeFile(
  path.join(root, "dist", "agent.json"),
  `${JSON.stringify({ version: VERSION, sha256, size: code.length }, null, 2)}\n`,
);
console.log(`agent ${VERSION}: ${path.relative(process.cwd(), outfile)} (${(code.length / 1024).toFixed(0)} KB, sha256 ${sha256.slice(0, 12)}…)`);
