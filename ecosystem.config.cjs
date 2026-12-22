/**
 * PM2: the web app and the worker, on the app's server (README.md).
 *
 *   pnpm build
 *   pm2 start ecosystem.config.cjs
 *   pm2 save && pm2 startup        # start both again after a reboot
 *
 * The web app listens on 127.0.0.1:3100 only: Nginx in front serves HTTPS.
 * Both read .env (Next.js loads it itself; the worker through --env-file).
 */
const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "emanet-web",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3100 -H 127.0.0.1",
      env: { NODE_ENV: "production" },
      max_memory_restart: "800M",
      time: true,
    },
    {
      name: "emanet-worker",
      cwd: __dirname,
      script: "worker/dist/worker.mjs",
      // A full path: Node reads --env-file before PM2 moves into `cwd`, so a
      // relative ".env" would be looked for in PM2's own folder (and the
      // worker would exit at once with ".env: not found"). A list, because
      // PM2 splits a string at spaces.
      node_args: [`--env-file=${path.join(__dirname, ".env")}`],
      env: { NODE_ENV: "production" },
      // One plain process. Cluster mode (what `instances` alone turns on)
      // is for web servers sharing a port; the worker has no port.
      exec_mode: "fork",
      instances: 1,
      // It finishes the current tick on SIGINT; give it time before SIGKILL.
      kill_timeout: 15000,
      max_memory_restart: "400M",
      time: true,
    },
  ],
};
