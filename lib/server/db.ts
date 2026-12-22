import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/lib/generated/prisma/client";

/**
 * The database, shared by the Next.js app and the worker process.
 *
 * lib/server/* holds the app's logic as plain TypeScript (no Next.js imports),
 * so the worker can use it too and a later move to NestJS can lift it as is.
 * Don't import "server-only" here: it throws outside Next.js.
 */

/** DATABASE_URL (mysql://user:pass@host:port/db) as the driver's pool settings. */
function poolConfig(url: string | undefined) {
  if (!url) throw new Error("DATABASE_URL is not set.");
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: u.password ? decodeURIComponent(u.password) : undefined,
    database: decodeURIComponent(u.pathname.slice(1)),
    connectionLimit: 10,
    // MySQL 8's default sign-in (caching_sha2_password) over a plain local connection.
    allowPublicKeyRetrieval: true,
  };
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const adapter = new PrismaMariaDb(poolConfig(process.env.DATABASE_URL));
  return new PrismaClient({ adapter });
}

export const db = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
