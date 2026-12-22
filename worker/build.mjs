/**
 * Bundles the worker (worker/worker.ts and the lib/server code it uses) into
 * one ESM file, worker/dist/worker.mjs, so production runs it with plain
 * Node — no tsx. Packages stay in node_modules. Part of `pnpm build`.
 *
 *   node --env-file=.env worker/dist/worker.mjs     (PM2 does this: ecosystem.config.cjs)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [path.join(root, "worker.ts")],
  outfile: path.join(root, "dist", "worker.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  // The generated Prisma client uses import.meta.url: ESM.
  format: "esm",
  packages: "external",
  tsconfig: path.join(root, "..", "tsconfig.json"),
  banner: { js: "// Emanet Backup worker — built by worker/build.mjs, don't edit." },
  logLevel: "warning",
});
console.log("worker: worker/dist/worker.mjs");
