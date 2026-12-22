/** The app's public address (APP_URL), without a trailing slash. */
export function appUrl() {
  return (process.env.APP_URL?.trim() || "http://localhost:3100").replace(/\/+$/, "");
}
