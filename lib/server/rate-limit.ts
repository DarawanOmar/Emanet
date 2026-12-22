/**
 * A small in-memory limiter for sign-in attempts. One app process serves the
 * dashboard (PM2 runs a single instance), so memory is enough; a restart
 * simply clears the counters.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

/** Records one attempt for `key`; false once `limit` attempts were made within `windowMs`. */
export function allowAttempt(key: string, limit = 8, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}
