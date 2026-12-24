import { db } from "@/lib/server/db";
import { notify } from "@/lib/server/notifications";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";

const GIB = 1024 ** 3;
/** Agents before 0.8.0 don't report the disk's size. */
const LIMIT_UNKNOWN = 2 * GIB;
/** Reported again only after this much more than the limit was free. */
const CLEAR_FACTOR = 1.5;
/** A backup's file is on the disk until it is uploaded: what an agent said until this long after a run doesn't count. */
const SETTLE_MS = 2 * 60_000;

/** Free space below this is low: a tenth of the disk, but at least 1 GiB and at most 10 GiB. */
export function lowDiskLimit(total: number | null) {
  return total ? Math.min(Math.max(total / 10, GIB), 10 * GIB) : LIMIT_UNKNOWN;
}

/** The worker's look for servers running out of space where the agent works: one alert each, until there is room again. */
export async function flagLowDisks(now = new Date()) {
  const servers = await db.server.findMany({
    where: {
      diskFreeBytes: { not: null },
      lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WINDOW_MS) },
      credentials: { some: { revokedAt: null } },
      jobs: { none: { OR: [{ status: "RUNNING" }, { finishedAt: { gte: new Date(now.getTime() - SETTLE_MS) } }] } },
    },
    select: { id: true, name: true, diskFreeBytes: true, diskTotalBytes: true, diskLowNotifiedAt: true },
  });
  let flagged = 0;
  for (const server of servers) {
    const free = Number(server.diskFreeBytes);
    const total = server.diskTotalBytes === null ? null : Number(server.diskTotalBytes);
    const limit = lowDiskLimit(total);
    if (server.diskLowNotifiedAt) {
      if (free >= limit * CLEAR_FACTOR) await db.server.updateMany({ where: { id: server.id }, data: { diskLowNotifiedAt: null } });
      continue;
    }
    if (free >= limit) continue;
    const marked = await db.server.updateMany({ where: { id: server.id, diskLowNotifiedAt: null }, data: { diskLowNotifiedAt: now } });
    if (marked.count !== 1) continue;
    flagged++;
    await notify("DISK_LOW", { serverId: server.id, serverName: server.name, free, total });
  }
  return flagged;
}
