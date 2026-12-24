/** Policies that back up every database of a server: which names count. Shared by the app and the tests; no database in here. */

export const MAX_EXCLUDES = 200;
/** More than this on one server is a mistake somewhere, not a list to queue. */
export const MAX_DATABASES = 2000;

/** A name every step can handle: dumps, file names, restores. */
export const usableName = (name: string) => name.length > 0 && name.length <= 64 && !/[\p{Cc}\\]/u.test(name);

/** "test_*" leaves out every name that starts with test_. Upper and lower case differ, as on a Linux server. */
export function isExcluded(name: string, patterns: string[]) {
  return patterns.some((pattern) => {
    const parts = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${parts.join(".*")}$`, "su").test(name);
  });
}

/** "Nightly (shop, blog, +3)": a policy and the databases something is about. */
export function withDatabases(policy: string, names: Array<string | null | undefined>, show = 3) {
  const known = names.filter((name): name is string => !!name);
  if (known.length === 0) return policy;
  const rest = known.length - show;
  return `${policy} (${known.slice(0, show).join(", ")}${rest > 0 ? `, +${rest}` : ""})`;
}
