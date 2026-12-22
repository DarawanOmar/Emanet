import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE, NEXT_COOKIE, SESSION_COOKIE } from "@/lib/cookies";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/i18n/config";

const PUBLIC_PATHS = ["/login", "/setup"];
const ONE_YEAR = 60 * 60 * 24 * 365;

/** Cookie from a previous visit, else the browser's language, else English. */
function pickLocale(request: NextRequest): Locale {
  const remembered = request.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(remembered)) return remembered;
  const header = request.headers.get("accept-language")?.toLowerCase() ?? "";
  for (const part of header.split(",")) {
    const tag = part.split(";")[0].trim();
    if (tag.startsWith("ckb") || tag.startsWith("ku")) return "ckb";
    if (tag.startsWith("ar")) return "ar";
    if (tag.startsWith("en")) return "en";
  }
  return DEFAULT_LOCALE;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, first, ...restParts] = pathname.split("/");

  // No locale in the URL yet: add one.
  if (!isLocale(first)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${pickLocale(request)}${pathname === "/" ? "" : pathname}`;
    return NextResponse.redirect(url);
  }

  // Optimistic check only (cookie present?). Pages verify the session themselves.
  const rest = `/${restParts.join("/")}`;
  const isPublic = PUBLIC_PATHS.some((p) => rest === p || rest.startsWith(`${p}/`));
  if (!isPublic && !request.cookies.has(SESSION_COOKIE)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${first}/login`;
    url.search = "";
    const response = NextResponse.redirect(url);
    // Remember the page (an alert email's button, say), so signing in opens it instead of the dashboard.
    if (request.method === "GET" && rest !== "/") {
      response.cookies.set(NEXT_COOKIE, `${pathname}${request.nextUrl.search}`, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 15,
      });
    }
    return response;
  }

  const response = NextResponse.next();
  if (request.cookies.get(LOCALE_COOKIE)?.value !== first) {
    response.cookies.set(LOCALE_COOKIE, first, { path: "/", maxAge: ONE_YEAR, sameSite: "lax" });
  }
  return response;
}

export const config = {
  // Skip Next internals, the agent API and every static file (anything with a dot).
  matcher: ["/((?!_next/|api/|.*\\..*).*)"],
};
