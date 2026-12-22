/**
 * Folders a restore never writes to: the system's, and Emanet's own. The app
 * checks before queueing, and the agent checks again on the server.
 */

/** These folders themselves; most folders inside them are fine. */
const PROTECTED = new Set([
  "/",
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/lib32",
  "/lib64",
  "/opt",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/srv",
  "/sys",
  "/tmp",
  "/usr",
  "/usr/bin",
  "/usr/lib",
  "/usr/lib32",
  "/usr/lib64",
  "/usr/sbin",
  "/var",
  "/var/lib",
  "/var/log",
  "/var/www",
]);

/** People do back up all their sites as one folder: these hold nothing of the system's, so they may be replaced. */
const REPLACEABLE = new Set(["/srv", "/var/www"]);

/** Nothing inside these either, nor any folder that holds one. */
const PROTECTED_TREES = [
  "/proc",
  "/sys",
  "/dev",
  "/run",
  "/boot",
  "/var/lib/mysql",
  "/var/lib/postgresql",
  "/var/lib/pgsql",
  "/var/lib/rossel-bridge",
  "/etc/rossel-bridge",
  "/opt/rossel-bridge",
  "/var/lib/emanet",
  "/etc/emanet",
  "/opt/emanet",
];

export const insideFolder = (child: string, parent: string) => child === parent || child.startsWith(`${parent}/`);

/** `folder` is absolute, without a slash at the end. `replacing`: it is the backup's original, about to be replaced. */
export function isProtectedFolder(folder: string, replacing = false) {
  if (PROTECTED_TREES.some((tree) => insideFolder(folder, tree) || insideFolder(tree, folder))) return true;
  return PROTECTED.has(folder) && !(replacing && REPLACEABLE.has(folder));
}
